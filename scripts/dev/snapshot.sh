#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.dev.yml"
SEED_DIR="$ROOT_DIR/testdata/seed"
BACKUP_DIR="$ROOT_DIR/.snapshots/$(date -u +%Y%m%dT%H%M%SZ)"
SCRATCH_DB=spraywall_snapshot
scratch_created=0

if [[ ! -f .env ]]; then
    echo "Missing .env; copy .env.example to .env before snapshotting." >&2
    exit 1
fi
if ! command -v mise >/dev/null 2>&1; then
    echo "mise is required; install mise and run 'mise install'." >&2
    exit 1
fi
MISE_PYTHON="$(mise which python)"

cleanup() {
    if (( scratch_created )); then
        $COMPOSE exec -T postgres sh -c 'dropdb --if-exists --force -U "$POSTGRES_USER" spraywall_snapshot' >/dev/null || true
    fi
}
trap cleanup EXIT

mkdir -p .snapshots "$SEED_DIR"
if ! mkdir "$BACKUP_DIR"; then
    echo "Backup directory already exists: $BACKUP_DIR" >&2
    exit 1
fi
echo "Saving unsanitized local backup to $BACKUP_DIR"
$COMPOSE exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip -c > "$BACKUP_DIR/db.sql.gz"
mise exec -- uv run --python "$MISE_PYTHON" --with boto3 python scripts/dev/minio_sync.py backup "$BACKUP_DIR/minio"

$COMPOSE exec -T postgres sh -c 'dropdb --if-exists --force -U "$POSTGRES_USER" spraywall_snapshot'
scratch_created=1
$COMPOSE exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" spraywall_snapshot'
$COMPOSE exec -T postgres sh -c 'exec pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' \
    | $COMPOSE exec -T postgres sh -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d spraywall_snapshot'
$COMPOSE exec -T postgres sh -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d spraywall_snapshot' \
    < scripts/dev/sanitize.sql
$COMPOSE exec -T postgres sh -c 'exec psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d spraywall_snapshot' \
    > "$BACKUP_DIR/wall-image-keys.json" <<'SQL'
SELECT COALESCE(json_agg(storage_key ORDER BY storage_key), '[]'::json)
FROM (SELECT DISTINCT storage_key FROM wall_images) AS image_keys;
SQL
# Keep pg_dump's random restriction key; normalize only that envelope for stable fixture bytes.
$COMPOSE exec -T postgres sh -c 'exec pg_dump --clean --if-exists --no-owner --no-privileges -U "$POSTGRES_USER" -d spraywall_snapshot' \
    | mise exec -- python scripts/dev/normalize_pgdump.py \
    | gzip -n -c > "$BACKUP_DIR/seed-db.sql.gz"
gzip -t "$BACKUP_DIR/seed-db.sql.gz"
mise exec -- uv run --python "$MISE_PYTHON" --with boto3 python scripts/dev/minio_sync.py dump \
    "$SEED_DIR/minio" --keys-file "$BACKUP_DIR/wall-image-keys.json"
mv "$BACKUP_DIR/seed-db.sql.gz" "$SEED_DIR/db.sql.gz"

$COMPOSE exec -T postgres sh -c 'dropdb --if-exists --force -U "$POSTGRES_USER" spraywall_snapshot'
scratch_created=0
echo "Sanitized fixture written to testdata/seed/ (raw backup: ${BACKUP_DIR#"$ROOT_DIR/"})"

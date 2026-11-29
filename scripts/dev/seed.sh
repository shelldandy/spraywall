#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.dev.yml"
SEED_DIR="$ROOT_DIR/testdata/seed"

if [[ ! -f .env ]]; then
    echo "Missing .env; run 'make setup' first." >&2
    exit 1
fi
if [[ ! -s "$SEED_DIR/db.sql.gz" ]] || ! gzip -t "$SEED_DIR/db.sql.gz"; then
    echo "Missing or invalid database fixture: testdata/seed/db.sql.gz" >&2
    exit 1
fi
if [[ -z "$(find "$SEED_DIR/minio" -type f ! -name .minio-sync.json -print -quit 2>/dev/null)" ]]; then
    echo "Missing MinIO fixture files in testdata/seed/minio/." >&2
    exit 1
fi
if ! command -v mise >/dev/null 2>&1; then
    echo "mise is required; install it and run 'mise install'." >&2
    exit 1
fi

MISE_PYTHON="$(mise which python)"
run_minio_sync() {
    mise exec -- uv run --python "$MISE_PYTHON" --with boto3 python scripts/dev/minio_sync.py "$@"
}

mkdir -p .snapshots
umask 077
BACKUP_DIR="$(mktemp -d "$ROOT_DIR/.snapshots/seed.XXXXXXXX")"
MINIO_BACKUP="$BACKUP_DIR/minio-overlaps"
stack_stopped=0
minio_prepared=0
db_restored=0

cleanup() {
    status=$?
    trap - EXIT
    if (( minio_prepared && !db_restored )); then
        if ! run_minio_sync rollback "$SEED_DIR/minio" --backup-directory "$MINIO_BACKUP"; then
            echo "Automatic MinIO rollback failed; recover originals from $MINIO_BACKUP" >&2
        fi
    fi
    if (( stack_stopped )); then
        if ! $COMPOSE up -d --wait server worker; then
            echo "Could not restart server and worker after seeding failed." >&2
        fi
    fi
    if (( status != 0 )) && [[ -d "$BACKUP_DIR" ]]; then
        echo "Seed recovery backup retained at $BACKUP_DIR" >&2
        if (( db_restored )); then
            echo "Database restore succeeded but MinIO pruning did not; rerun 'make seed' to finish." >&2
        elif [[ -d "$MINIO_BACKUP" ]]; then
            printf 'To restore overwritten MinIO objects, run:\n  mise exec -- uv run --python %q --with boto3 python scripts/dev/minio_sync.py rollback %q --backup-directory %q\n' "$MISE_PYTHON" "$SEED_DIR/minio" "$MINIO_BACKUP" >&2
        fi
    fi
    exit "$status"
}
trap cleanup EXIT

echo "Saving overwritten MinIO fixture objects under ${BACKUP_DIR#"$ROOT_DIR/"}"
stack_stopped=1
$COMPOSE stop server worker
run_minio_sync prepare "$SEED_DIR/minio" --backup-directory "$MINIO_BACKUP"
minio_prepared=1
gzip -dc "$SEED_DIR/db.sql.gz" | $COMPOSE exec -T postgres sh -c 'exec psql -X -v ON_ERROR_STOP=1 --single-transaction --file=- -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
db_restored=1

run_minio_sync prune "$SEED_DIR/minio"
rm -rf "$BACKUP_DIR"
minio_prepared=0
$COMPOSE up -d --wait server worker
stack_stopped=0
make migrate

echo "Development data restored from testdata/seed/."

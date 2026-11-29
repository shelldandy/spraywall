import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import minio_sync


class FakeS3:
    def __init__(self, objects: dict[str, tuple[bytes, str]]):
        self.objects = objects
        self.upload_count = 0
        self.fail_upload_at: int | None = None
        self.bad_content_types: set[str] = set()
        self.fail_deletes: set[str] = set()
        self.deleted: list[str] = []

    def get_paginator(self, operation: str):
        assert operation == "list_objects_v2"
        return self

    def paginate(self, *, Bucket: str):
        return [{"Contents": [{"Key": key} for key in reversed(self.objects)]}]

    def download_file(self, bucket: str, key: str, destination: str) -> None:
        if key not in self.objects:
            raise KeyError(key)
        Path(destination).write_bytes(self.objects[key][0])

    def head_bucket(self, *, Bucket: str) -> None:
        return None

    def head_object(self, *, Bucket: str, Key: str) -> dict[str, str | int]:
        if Key not in self.objects:
            raise KeyError(Key)
        body, content_type = self.objects[Key]
        return {
            "ContentLength": len(body),
            "ContentType": "application/octet-stream" if Key in self.bad_content_types else content_type,
        }

    def upload_file(self, filename: str, bucket: str, key: str, ExtraArgs=None) -> None:
        self.upload_count += 1
        if self.upload_count == self.fail_upload_at:
            raise RuntimeError("simulated upload failure")
        content_type = (ExtraArgs or {}).get("ContentType", "application/octet-stream")
        self.objects[key] = (Path(filename).read_bytes(), content_type)

    def delete_objects(self, *, Bucket: str, Delete: dict) -> dict:
        keys = [item["Key"] for item in Delete["Objects"]]
        self.deleted.extend(keys)
        errors = []
        for key in keys:
            if key in self.fail_deletes:
                errors.append({"Key": key, "Code": "AccessDenied"})
            else:
                self.objects.pop(key, None)
        return {"Errors": errors}


def dump_with_client(monkeypatch, client: FakeS3) -> None:
    monkeypatch.setattr(minio_sync, "client_and_bucket", lambda: (client, "test"))


def tree_bytes(directory: Path) -> dict[str, bytes]:
    return {
        path.relative_to(directory).as_posix(): path.read_bytes()
        for path in directory.rglob("*")
        if path.is_file()
    }


def test_fixture_dump_filters_keys_and_backup_keeps_full_bucket(tmp_path: Path, monkeypatch) -> None:
    wall_key = "walls/wall-id/image.jpg"
    avatar_key = "avatars/user.jpg"
    orphan_key = "walls/old-wall/orphan.jpg"
    client = FakeS3({
        wall_key: (b"wall image", "image/jpeg"),
        avatar_key: (b"private avatar", "image/jpeg"),
        orphan_key: (b"orphan image", "image/jpeg"),
    })
    dump_with_client(monkeypatch, client)
    keys_file = tmp_path / "keys.json"
    keys_file.write_text(json.dumps([wall_key]))

    backup = tmp_path / "backup"
    fixture = tmp_path / "fixture"
    minio_sync.backup(backup)
    minio_sync.dump(fixture, keys_file)
    first_fixture = tree_bytes(fixture)
    minio_sync.dump(fixture, keys_file)

    assert set(tree_bytes(backup)) == {wall_key, avatar_key, orphan_key, minio_sync.MANIFEST}
    assert tree_bytes(fixture) == first_fixture
    assert set(first_fixture) == {wall_key, minio_sync.MANIFEST}
    assert json.loads((fixture / minio_sync.MANIFEST).read_text()) == {
        "content_types": {wall_key: "image/jpeg"}
    }


def test_missing_fixture_object_preserves_previous_dump(tmp_path: Path, monkeypatch) -> None:
    client = FakeS3({})
    dump_with_client(monkeypatch, client)
    keys_file = tmp_path / "keys.json"
    keys_file.write_text(json.dumps(["walls/wall-id/missing.jpg"]))
    fixture = tmp_path / "fixture"
    fixture.mkdir()
    (fixture / "previous.txt").write_text("keep")

    with pytest.raises(KeyError):
        minio_sync.dump(fixture, keys_file)

    assert tree_bytes(fixture) == {"previous.txt": b"keep"}


@pytest.mark.parametrize(
    "contents",
    ["[]", "{}", "not json", '["avatars/private.jpg"]', '["walls/../private.jpg"]', '["walls/wall-id/image.jpg", 4]'],
)
def test_invalid_fixture_keys_preserve_previous_dump(tmp_path: Path, monkeypatch, contents: str) -> None:
    dump_with_client(monkeypatch, FakeS3({}))
    keys_file = tmp_path / "keys.json"
    keys_file.write_text(contents)
    fixture = tmp_path / "fixture"
    fixture.mkdir()
    (fixture / "previous.txt").write_text("keep")

    with pytest.raises(ValueError):
        minio_sync.dump(fixture, keys_file)

    assert tree_bytes(fixture) == {"previous.txt": b"keep"}


def write_fixture(directory: Path) -> Path:
    files = {
        "walls/a-wall/a.jpg": b"fixture a",
        "walls/b-wall/b.jpg": b"fixture b",
    }
    for key, content in files.items():
        path = directory / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    (directory / minio_sync.MANIFEST).write_text(json.dumps({
        "content_types": {key: "image/jpeg" for key in files}
    }))
    return directory


def test_prepare_aborts_before_overwriting_if_backup_size_mismatches(tmp_path: Path, monkeypatch) -> None:
    key = "walls/a-wall/a.jpg"
    client = FakeS3({key: (b"original", "image/png")})
    dump_with_client(monkeypatch, client)
    fixture = write_fixture(tmp_path / "fixture")
    backup = tmp_path / "backup"
    actual_head = client.head_object

    def mismatch_backup_size(*, Bucket: str, Key: str):
        result = actual_head(Bucket=Bucket, Key=Key)
        return {**result, "ContentLength": result["ContentLength"] + 1} if Key == key else result

    monkeypatch.setattr(client, "head_object", mismatch_backup_size)

    with pytest.raises(RuntimeError, match="backup size did not verify"):
        minio_sync.prepare_restore(fixture, backup)

    assert client.upload_count == 0
    assert client.objects[key] == (b"original", "image/png")
    assert client.deleted == []
    assert not backup.exists()


def test_failed_upload_restores_overwritten_objects_without_deleting(tmp_path: Path, monkeypatch) -> None:
    first_key = "walls/a-wall/a.jpg"
    client = FakeS3({first_key: (b"original a", "image/png"), "avatars/keep.jpg": (b"private", "image/jpeg")})
    client.fail_upload_at = 2
    dump_with_client(monkeypatch, client)
    fixture = write_fixture(tmp_path / "fixture")
    backup = tmp_path / "backup"

    with pytest.raises(RuntimeError, match="simulated upload failure"):
        minio_sync.prepare_restore(fixture, backup)

    assert client.objects[first_key] == (b"original a", "image/png")
    assert client.objects["avatars/keep.jpg"] == (b"private", "image/jpeg")
    assert client.deleted == []
    assert tree_bytes(backup) == {
        first_key: b"original a",
        minio_sync.MANIFEST: b'{\n  "content_types": {\n    "walls/a-wall/a.jpg": "image/png"\n  }\n}\n',
    }


def test_failed_verification_restores_overwritten_objects_without_deleting(tmp_path: Path, monkeypatch) -> None:
    key = "walls/a-wall/a.jpg"
    client = FakeS3({key: (b"original", "image/png")})
    dump_with_client(monkeypatch, client)
    fixture = write_fixture(tmp_path / "fixture")
    backup = tmp_path / "backup"
    actual_head = client.head_object
    mismatch_pending = True

    def mismatch_fixture_once(*, Bucket: str, Key: str):
        nonlocal mismatch_pending
        result = actual_head(Bucket=Bucket, Key=Key)
        if Key == key and client.objects[key][0] == b"fixture a" and mismatch_pending:
            mismatch_pending = False
            return {**result, "ContentType": "text/plain"}
        return result

    monkeypatch.setattr(client, "head_object", mismatch_fixture_once)

    with pytest.raises(RuntimeError, match="content type did not verify"):
        minio_sync.prepare_restore(fixture, backup)

    assert client.objects[key] == (b"original", "image/png")
    assert client.deleted == []


def test_prune_runs_only_after_verified_upload_and_preserves_fixture_keys(tmp_path: Path, monkeypatch) -> None:
    first_key = "walls/a-wall/a.jpg"
    stale_key = "walls/old-wall/orphan.jpg"
    client = FakeS3({first_key: (b"original", "image/png"), stale_key: (b"old", "image/jpeg"), "avatars/old.jpg": (b"avatar", "image/jpeg")})
    dump_with_client(monkeypatch, client)
    fixture = write_fixture(tmp_path / "fixture")
    backup = tmp_path / "backup"

    minio_sync.prepare_restore(fixture, backup)
    assert set(client.objects) == {first_key, stale_key, "avatars/old.jpg", "walls/b-wall/b.jpg"}
    assert client.deleted == []
    assert (backup / first_key).read_bytes() == b"original"

    minio_sync.prune(fixture)

    assert set(client.objects) == {"walls/a-wall/a.jpg", "walls/b-wall/b.jpg"}
    assert set(client.deleted) == {stale_key, "avatars/old.jpg"}
    assert first_key not in client.deleted


def test_prune_surfaces_delete_errors_and_keeps_fixture_objects(tmp_path: Path, monkeypatch) -> None:
    stale_key = "avatars/old.jpg"
    client = FakeS3({stale_key: (b"avatar", "image/jpeg")})
    client.fail_deletes.add(stale_key)
    dump_with_client(monkeypatch, client)
    fixture = write_fixture(tmp_path / "fixture")

    with pytest.raises(RuntimeError, match="Failed to prune MinIO bucket"):
        minio_sync.prune(fixture)

    assert stale_key in client.objects
    assert "walls/a-wall/a.jpg" not in client.deleted

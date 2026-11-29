import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import minio_sync  # noqa: E402


class FakeS3:
    def __init__(self, objects: dict[str, tuple[bytes, str]]):
        self.objects = objects

    def get_paginator(self, operation: str):
        assert operation == "list_objects_v2"
        return self

    def paginate(self, *, Bucket: str):
        return [{"Contents": [{"Key": key} for key in reversed(self.objects)]}]

    def download_file(self, bucket: str, key: str, destination: str) -> None:
        if key not in self.objects:
            raise KeyError(key)
        Path(destination).write_bytes(self.objects[key][0])

    def head_object(self, *, Bucket: str, Key: str) -> dict[str, str]:
        if Key not in self.objects:
            raise KeyError(Key)
        return {"ContentType": self.objects[Key][1]}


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

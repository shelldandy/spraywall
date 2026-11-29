#!/usr/bin/env python3
"""Back up and synchronize the configured MinIO bucket."""

import argparse
import json
import os
import shutil
import tempfile
from collections.abc import Iterable
from pathlib import Path, PurePosixPath

import boto3
from boto3.exceptions import S3UploadFailedError
from botocore.exceptions import BotoCoreError, ClientError

ROOT_DIR = Path(__file__).resolve().parents[2]
MANIFEST = ".minio-sync.json"


def credentials() -> tuple[str, str, str]:
    values: dict[str, str] = {}
    env_file = ROOT_DIR / ".env"
    if env_file.exists():
        for line in env_file.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            key, separator, raw_value = line.partition("=")
            if separator:
                key = key.removeprefix("export ").strip()
                raw_value = raw_value.strip()
                if len(raw_value) >= 2 and raw_value[0] == raw_value[-1] and raw_value[0] in "'\"":
                    raw_value = raw_value[1:-1]
                else:
                    raw_value = raw_value.split(" #", 1)[0].rstrip()
                values[key] = raw_value

    def value(name: str) -> str:
        result = os.environ.get(name, values.get(name, ""))
        if not result:
            raise ValueError(f"{name} must be set in .env or the environment")
        return result

    return value("MINIO_ROOT_USER"), value("MINIO_ROOT_PASSWORD"), value("MINIO_BUCKET")


def client_and_bucket():
    access_key, secret_key, bucket = credentials()
    client = boto3.client(
        "s3",
        endpoint_url="http://127.0.0.1:9000",
        aws_access_key_id=access_key,
        aws_secret_access_key=secret_key,
        region_name="us-east-1",
    )
    return client, bucket


def local_path(root: Path, key: str) -> Path:
    relative = PurePosixPath(key)
    if relative.is_absolute() or ".." in relative.parts:
        raise ValueError(f"Unsafe MinIO object key: {key!r}")
    root = root.resolve()
    path = root.joinpath(*relative.parts)
    if not path.resolve().is_relative_to(root):
        raise ValueError(f"Unsafe MinIO object key: {key!r}")
    return path


def object_keys(client, bucket: str):
    pages = client.get_paginator("list_objects_v2").paginate(Bucket=bucket)
    for page in pages:
        for item in page.get("Contents", []):
            yield item["Key"]


def fixture_keys(path: Path) -> list[str]:
    keys = json.loads(path.read_text())
    if not isinstance(keys, list) or not keys:
        raise ValueError("Fixture key file must contain a nonempty JSON array")
    for key in keys:
        if (
            not isinstance(key, str)
            or key.endswith("/")
            or len(PurePosixPath(key).parts) < 3
            or not key.startswith("walls/")
        ):
            raise ValueError(f"Fixture key is not a wall image: {key!r}")
        local_path(ROOT_DIR, key)
    return sorted(set(keys))


def write_dump(client, bucket: str, directory: Path, keys: Iterable[str]) -> None:
    if directory.is_symlink():
        raise ValueError(f"Refusing to replace symlink dump directory: {directory}")
    directory = directory.resolve()
    if directory in (Path("/"), ROOT_DIR, Path.home()):
        raise ValueError(f"Refusing to replace unsafe dump directory: {directory}")
    if directory.exists() and not directory.is_dir():
        raise ValueError(f"Dump destination is not a directory: {directory}")
    directory.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix=f".{directory.name}.", dir=directory.parent) as temp:
        staging = Path(temp) / "dump"
        staging.mkdir()
        content_types: dict[str, str] = {}
        count = 0
        for key in sorted(keys):
            destination = local_path(staging, key)
            destination.parent.mkdir(parents=True, exist_ok=True)
            client.download_file(bucket, key, str(destination))
            metadata = client.head_object(Bucket=bucket, Key=key)
            if destination.stat().st_size != metadata.get("ContentLength"):
                raise RuntimeError(f"MinIO backup size did not verify for {key!r}")
            content_type = metadata.get("ContentType")
            if content_type:
                content_types[key] = content_type
            count += 1
        if count == 0:
            raise ValueError(f"MinIO bucket {bucket!r} is empty; refusing to write an empty dump")
        manifest = {"content_types": dict(sorted(content_types.items()))}
        (staging / MANIFEST).write_text(json.dumps(manifest, indent=2) + "\n")

        old_directory = directory.with_name(f".{directory.name}.old")
        if old_directory.exists():
            shutil.rmtree(old_directory)
        if directory.exists():
            directory.rename(old_directory)
        try:
            staging.rename(directory)
        except Exception:
            if old_directory.exists() and not directory.exists():
                old_directory.rename(directory)
            raise
        if old_directory.exists():
            shutil.rmtree(old_directory)
    print(f"Dumped {count} objects from bucket {bucket!r} to {directory}")


def backup(directory: Path) -> None:
    client, bucket = client_and_bucket()
    write_dump(client, bucket, directory, object_keys(client, bucket))


def dump(directory: Path, keys_file: Path) -> None:
    keys = fixture_keys(keys_file)
    client, bucket = client_and_bucket()
    write_dump(client, bucket, directory, keys)


def fixture_data(directory: Path) -> tuple[dict[str, Path], dict[str, str]]:
    if directory.is_symlink():
        raise ValueError(f"Refusing to use symlink fixture directory: {directory}")
    directory = directory.resolve()
    if not directory.is_dir():
        raise ValueError(f"MinIO fixture directory does not exist: {directory}")
    paths = sorted(directory.rglob("*"))
    if any(path.is_symlink() for path in paths):
        raise ValueError("MinIO fixture must not contain symbolic links")
    files = {
        path.relative_to(directory).as_posix(): path
        for path in paths
        if path.is_file() and path.name != MANIFEST
    }
    if not files:
        raise ValueError(f"MinIO fixture directory is empty: {directory}")
    for key in files:
        if not key.startswith("walls/") or len(PurePosixPath(key).parts) < 3:
            raise ValueError(f"Fixture key is not a wall image: {key!r}")
        local_path(ROOT_DIR, key)

    manifest_path = directory / MANIFEST
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    content_types = manifest.get("content_types", {}) if isinstance(manifest, dict) else None
    if not isinstance(content_types, dict) or any(
        key not in files or not isinstance(value, str) or not value
        for key, value in content_types.items()
    ):
        raise ValueError("Invalid MinIO fixture content types")
    return files, content_types


def ensure_bucket(client, bucket: str) -> None:
    try:
        client.head_bucket(Bucket=bucket)
    except ClientError as error:
        if error.response.get("Error", {}).get("Code") not in {"404", "NoSuchBucket", "NotFound"}:
            raise
        client.create_bucket(Bucket=bucket)


def upload_objects(client, bucket: str, files: dict[str, Path], content_types: dict[str, str]) -> None:
    for key, path in files.items():
        extra_args = {"ContentType": content_types[key]} if key in content_types else None
        if extra_args:
            client.upload_file(str(path), bucket, key, ExtraArgs=extra_args)
        else:
            client.upload_file(str(path), bucket, key)

    available = set(object_keys(client, bucket))
    missing = files.keys() - available
    if missing:
        raise RuntimeError(f"MinIO upload is missing fixture objects: {sorted(missing)}")
    for key, path in files.items():
        head = client.head_object(Bucket=bucket, Key=key)
        if head.get("ContentLength") != path.stat().st_size:
            raise RuntimeError(f"MinIO upload size did not verify for {key!r}")
        if key in content_types and head.get("ContentType") != content_types[key]:
            raise RuntimeError(f"MinIO upload content type did not verify for {key!r}")


def delete_keys(client, bucket: str, keys: Iterable[str]) -> None:
    pending: list[dict[str, str]] = []
    for key in keys:
        pending.append({"Key": key})
        if len(pending) == 1000:
            response = client.delete_objects(Bucket=bucket, Delete={"Objects": pending, "Quiet": True})
            if response.get("Errors"):
                raise RuntimeError(f"Failed to prune MinIO bucket {bucket!r}: {response['Errors']}")
            pending.clear()
    if pending:
        response = client.delete_objects(Bucket=bucket, Delete={"Objects": pending, "Quiet": True})
        if response.get("Errors"):
            raise RuntimeError(f"Failed to prune MinIO bucket {bucket!r}: {response['Errors']}")


def prepare_restore(directory: Path, backup_directory: Path) -> None:
    files, content_types = fixture_data(directory)
    if backup_directory.exists() or backup_directory.is_symlink():
        raise ValueError(f"Refusing to replace existing seed backup: {backup_directory}")
    client, bucket = client_and_bucket()
    ensure_bucket(client, bucket)
    overlap = files.keys() & set(object_keys(client, bucket))
    if overlap:
        write_dump(client, bucket, backup_directory, overlap)
    else:
        backup_directory.mkdir(parents=True)

    try:
        upload_objects(client, bucket, files, content_types)
    except (Exception, KeyboardInterrupt) as error:
        # Any upload or verification failure must attempt to restore overwritten objects.
        try:
            restore_overlaps(client, bucket, files.keys(), backup_directory)
        except (
            BotoCoreError,
            KeyError,
            OSError,
            RuntimeError,
            S3UploadFailedError,
            ValueError,
        ) as rollback_error:
            raise RuntimeError(
                f"MinIO fixture upload failed and rollback also failed; originals are backed up at "
                f"{backup_directory}: {rollback_error}"
            ) from error
        raise
    print(f"Uploaded and verified {len(files)} fixture objects; originals backed up at {backup_directory}")


def restore_overlaps(client, bucket: str, fixture_keys: Iterable[str], backup_directory: Path) -> None:
    if backup_directory.is_symlink() or not backup_directory.is_dir():
        raise ValueError(f"MinIO seed backup directory is missing or unsafe: {backup_directory}")
    paths = sorted(backup_directory.rglob("*"))
    if any(path.is_symlink() for path in paths):
        raise ValueError("MinIO seed backup must not contain symbolic links")
    files = {
        path.relative_to(backup_directory).as_posix(): path
        for path in paths
        if path.is_file() and path.name != MANIFEST
    }
    if not files:
        return
    if not files.keys() <= set(fixture_keys):
        raise ValueError("MinIO seed backup contains keys outside the fixture")
    manifest_path = backup_directory / MANIFEST
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    content_types = manifest.get("content_types", {}) if isinstance(manifest, dict) else None
    if not isinstance(content_types, dict) or any(
        key not in files or not isinstance(value, str) or not value
        for key, value in content_types.items()
    ):
        raise ValueError("Invalid MinIO seed backup content types")
    upload_objects(client, bucket, files, content_types)


def rollback(directory: Path, backup_directory: Path) -> None:
    files, _ = fixture_data(directory)
    client, bucket = client_and_bucket()
    restore_overlaps(client, bucket, files.keys(), backup_directory)
    print(f"Restored original overlapping MinIO objects from {backup_directory}; no objects were deleted")


def prune(directory: Path) -> None:
    files, _ = fixture_data(directory)
    client, bucket = client_and_bucket()
    ensure_bucket(client, bucket)
    delete_keys(client, bucket, sorted(set(object_keys(client, bucket)) - files.keys()))
    print(f"Pruned MinIO bucket {bucket!r} to {len(files)} fixture objects")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("backup", "dump", "prepare", "rollback", "prune"))
    parser.add_argument("directory", type=Path)
    parser.add_argument("--keys-file", type=Path)
    parser.add_argument("--backup-directory", type=Path)
    args = parser.parse_args()
    if args.mode == "dump":
        if args.keys_file is None:
            parser.error("dump requires --keys-file")
        dump(args.directory, args.keys_file)
    elif args.keys_file is not None:
        parser.error("--keys-file is only valid with dump")
    elif args.mode in {"prepare", "rollback"}:
        if args.backup_directory is None:
            parser.error(f"{args.mode} requires --backup-directory")
        if args.mode == "prepare":
            prepare_restore(args.directory, args.backup_directory)
        else:
            rollback(args.directory, args.backup_directory)
    elif args.backup_directory is not None:
        parser.error("--backup-directory is only valid with prepare or rollback")
    elif args.mode == "backup":
        backup(args.directory)
    elif args.mode == "prune":
        prune(args.directory)


if __name__ == "__main__":
    main()

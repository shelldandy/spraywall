import gzip
import hashlib
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import normalize_pgdump


def dump_with_key(key: bytes) -> bytes:
    return (
        b"--\n-- PostgreSQL database dump\n--\n\n"
        + b"\\restrict "
        + key
        + b"\n\n-- Dumped from database version 16.15\n"
        + b"-- Dumped by pg_dump version 16.15\n\n"
        + b"COPY public.example (value) FROM stdin;\n"
        + b"\\restrict marker-like body text\n\\.\n"
        + b"\n--\n-- PostgreSQL database dump complete\n--\n\n"
        + b"\\unrestrict "
        + key
        + b"\n\n"
    )


def test_random_keys_normalize_identically_without_changing_body() -> None:
    first = normalize_pgdump.normalize(dump_with_key(b"a" * 64))
    second = normalize_pgdump.normalize(dump_with_key(b"b" * 64))

    assert first == second
    assert gzip.compress(first, mtime=0) == gzip.compress(second, mtime=0)
    assert b"\\restrict marker-like body text\n" in first
    key = hashlib.sha256(dump_with_key(b"")).hexdigest().encode()
    assert first == dump_with_key(b"a" * 64).replace(b"a" * 64, key)


@pytest.mark.parametrize(
    "dump",
    [
        b"not a pg_dump",
        dump_with_key(b"a" * 64).replace(b"pg_dump version 16.15", b"other version"),
        dump_with_key(b"a" * 64).replace(b"\\unrestrict " + b"a" * 64, b"\\unrestrict " + b"b" * 64),
        dump_with_key(b"bad key"),
        dump_with_key(b"a" * 64)[:-20],
    ],
)
def test_invalid_dump_envelopes_are_rejected(dump: bytes) -> None:
    with pytest.raises(ValueError):
        normalize_pgdump.normalize(dump)

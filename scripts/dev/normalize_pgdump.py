"""Normalize only pg_dump's psql restriction keys for deterministic fixtures."""

import hashlib
import re
import sys

HEADER = b"--\n-- PostgreSQL database dump\n--\n\n"
RESTRICT = re.compile(rb"\\restrict ([A-Za-z0-9]+)")
VERSIONS = re.compile(
    rb"\n-- Dumped from database version [^\r\n]+\n"
    rb"-- Dumped by pg_dump version [^\r\n]+\n\n"
)
FOOTER = re.compile(
    rb"\n--\n-- PostgreSQL database dump complete\n--\n\n"
    rb"\\unrestrict ([A-Za-z0-9]+)\n\n\Z"
)


def normalize(dump: bytes) -> bytes:
    if not dump.startswith(HEADER):
        raise ValueError("input does not have the expected pg_dump header")

    key_line, separator, after_key = dump[len(HEADER) :].partition(b"\n")
    restrict = RESTRICT.fullmatch(key_line)
    if not separator or not restrict or not after_key.startswith(b"\n"):
        raise ValueError("input does not start with a pg_dump restriction key")
    if not VERSIONS.match(after_key):
        raise ValueError("input does not have the expected pg_dump version header")

    footer = FOOTER.search(dump)
    if not footer:
        raise ValueError("input does not end with a pg_dump footer and restriction key")
    restrict_key = restrict.group(1)
    unrestrict_key = footer.group(1)
    if restrict_key != unrestrict_key:
        raise ValueError("pg_dump restriction keys do not match")

    first_start = len(HEADER) + len(b"\\restrict ")
    first_end = first_start + len(restrict_key)
    last_start, last_end = footer.span(1)
    if first_end > last_start:
        raise ValueError("invalid pg_dump restriction envelope")

    content = dump[:first_start] + dump[first_end:last_start] + dump[last_end:]
    stable_key = hashlib.sha256(content).hexdigest().encode("ascii")
    if stable_key in content:
        raise ValueError("derived restriction key already occurs in the dump")
    return dump[:first_start] + stable_key + dump[first_end:last_start] + stable_key + dump[last_end:]


def main() -> None:
    try:
        sys.stdout.buffer.write(normalize(sys.stdin.buffer.read()))
    except ValueError as error:
        raise SystemExit(f"pg_dump normalization failed: {error}") from error


if __name__ == "__main__":
    main()

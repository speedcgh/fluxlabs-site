#!/usr/bin/env python3
"""Sign config.json with an Ed25519 private key from CONFIG_ED25519_PRIVATE_KEY."""

from __future__ import annotations

import argparse
import base64
import binascii
import os
import sys
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

ENV_PRIVATE_KEY = "CONFIG_ED25519_PRIVATE_KEY"


def load_private_key(raw_value: str) -> Ed25519PrivateKey:
    """Load an Ed25519 private key from PEM PKCS#8 or Base64 raw 32-byte seed."""
    stripped = raw_value.strip()
    if stripped.startswith("-----BEGIN "):
        try:
            key = serialization.load_pem_private_key(
                stripped.encode("utf-8"),
                password=None,
            )
        except Exception as exc:
            raise ValueError(
                "Invalid PEM private key format in CONFIG_ED25519_PRIVATE_KEY."
            ) from exc
        if not isinstance(key, Ed25519PrivateKey):
            raise ValueError(
                "PEM key in CONFIG_ED25519_PRIVATE_KEY is not an Ed25519 private key."
            )
        return key

    try:
        seed = base64.b64decode(stripped, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError(
            "Invalid CONFIG_ED25519_PRIVATE_KEY: expected PEM PKCS#8 or strict Base64 32-byte seed."
        ) from exc

    if len(seed) != 32:
        raise ValueError(
            f"Invalid CONFIG_ED25519_PRIVATE_KEY raw seed length: expected 32 bytes, got {len(seed)}."
        )

    return Ed25519PrivateKey.from_private_bytes(seed)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Sign a config JSON file with Ed25519."
    )
    parser.add_argument(
        "--config",
        default="config.json",
        help="Path to the config file to sign (default: config.json).",
    )
    parser.add_argument(
        "--out",
        default="config.json.sig",
        help="Output path for the Base64 signature file (default: config.json.sig).",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    raw_key = os.environ.get(ENV_PRIVATE_KEY, "").strip()
    if not raw_key:
        print("CONFIG_ED25519_PRIVATE_KEY secret이 설정되지 않아 서명을 건너뜁니다.")
        return 0

    try:
        private_key = load_private_key(raw_key)
    except ValueError as err:
        print(f"ERROR: {err}", file=sys.stderr)
        return 1

    config_path = Path(args.config)
    if not config_path.is_file():
        print(f"ERROR: Config file not found: {args.config}", file=sys.stderr)
        return 1

    payload = config_path.read_bytes()
    signature = private_key.sign(payload)
    if len(signature) != 64:
        print(
            f"ERROR: Unexpected Ed25519 signature length: {len(signature)} bytes.",
            file=sys.stderr,
        )
        return 1

    sig_b64 = base64.b64encode(signature).decode("ascii")
    out_path = Path(args.out)
    out_path.write_text(f"{sig_b64}\n", encoding="ascii")

    public_key = private_key.public_key()
    pub_raw = public_key.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    pub_b64 = base64.b64encode(pub_raw).decode("ascii")

    # Self-verify the written signature file against the exact config bytes.
    try:
        written_sig = base64.b64decode(
            out_path.read_text(encoding="ascii").strip(),
            validate=True,
        )
        public_key.verify(written_sig, payload)
    except (binascii.Error, ValueError, InvalidSignature):
        print(
            "ERROR: Self-verification of generated signature failed.",
            file=sys.stderr,
        )
        return 1

    print(f"PUBLIC_KEY_B64={pub_b64}")
    print(f"signature written: {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Verify an Ed25519 detached Base64 signature for config.json."""

from __future__ import annotations

import argparse
import base64
import binascii
import os
import sys
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

ENV_PUBLIC_KEY = "CONFIG_ED25519_PUBLIC_KEY_B64"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Verify an Ed25519 Base64 signature for a config file."
    )
    parser.add_argument(
        "--config",
        default="config.json",
        help="Path to the signed config file (default: config.json).",
    )
    parser.add_argument(
        "--sig",
        default="config.json.sig",
        help="Path to the Base64 signature file (default: config.json.sig).",
    )
    parser.add_argument(
        "--pubkey",
        default=None,
        help=(
            "Base64-encoded raw 32-byte Ed25519 public key "
            f"(default: ${ENV_PUBLIC_KEY})."
        ),
    )
    return parser.parse_args(argv)


def fail(reason: str) -> int:
    print(f"FAIL: {reason}", file=sys.stderr)
    return 1


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    config_path = Path(args.config)
    if not config_path.is_file():
        return fail(f"Config file not found: {args.config}")

    sig_path = Path(args.sig)
    if not sig_path.is_file():
        return fail(f"Signature file not found: {args.sig}")

    pubkey_b64 = (
        args.pubkey if args.pubkey is not None else os.environ.get(ENV_PUBLIC_KEY, "")
    ).strip()
    if not pubkey_b64:
        return fail(
            f"Public key not provided via --pubkey or {ENV_PUBLIC_KEY}."
        )

    try:
        pubkey_bytes = base64.b64decode(pubkey_b64, validate=True)
    except (binascii.Error, ValueError):
        return fail("Public key is not valid Base64.")

    if len(pubkey_bytes) != 32:
        return fail(
            f"Public key must be exactly 32 bytes after Base64 decode, got {len(pubkey_bytes)}."
        )

    try:
        sig_text = sig_path.read_text(encoding="utf-8").strip()
    except UnicodeDecodeError:
        return fail("Signature file is not valid UTF-8 text.")

    if not sig_text:
        return fail("Signature file is empty.")

    try:
        sig_bytes = base64.b64decode(sig_text, validate=True)
    except (binascii.Error, ValueError):
        return fail("Signature is not valid Base64.")

    if len(sig_bytes) != 64:
        return fail(
            f"Signature must be exactly 64 bytes after Base64 decode, got {len(sig_bytes)}."
        )

    try:
        public_key = Ed25519PublicKey.from_public_bytes(pubkey_bytes)
    except ValueError:
        return fail("Invalid Ed25519 public key bytes.")

    payload = config_path.read_bytes()
    try:
        public_key.verify(sig_bytes, payload)
    except InvalidSignature:
        return fail(f"Ed25519 signature verification failed for {args.config}.")

    print(
        f"OK: Ed25519 signature valid for {args.config} "
        f"(64-byte signature, pubkey {pubkey_b64[:8]}...)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

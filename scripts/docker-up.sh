#!/bin/sh
set -eu
cd -- "$(dirname -- "$0")/.."
# AppleDouble metadata can make Docker's build-context xattr scan fail on ExFAT.
find . -type f -name '._*' -delete
exec docker compose up -d --build "$@"

#!/bin/sh
# Wraps ultra-app's Ed25519-signed .udiff A/B rollback update tooling without committing secrets.
# Usage:
#   integrations/ultra/release.sh keygen <out-dir> [--force]
#   integrations/ultra/release.sh release <old.upak> <new.upak> <version> <version-code> <base-url> <out-dir>
#   integrations/ultra/release.sh verify <manifest.json> <manifest.json.sig> <pubkey> [old.upak patch.udiff]
# Set ULTRA_UPDATE_SIGNING_KEY to the private Ed25519 key path (never commit private keys).
set -eu

here=$(CDPATH= cd "$(dirname "$0")" && pwd)
root=$(CDPATH= cd "$here/../.." && pwd)
ultra_root="${ULTRA_APP_ROOT:-$root/../ultra-app}"
ultra_cli="$ultra_root/target/release/ultra"

if [ ! -x "$ultra_cli" ]; then
  echo "Missing ultra CLI at $ultra_cli (set ULTRA_APP_ROOT or build ../ultra-app)" >&2
  exit 1
fi

cmd="${1:-}"
[ -n "$cmd" ] || { echo "Usage: $0 <keygen|release|verify> ..." >&2; exit 2; }
shift

case "$cmd" in
  keygen)
    out_dir="${1:-}"
    [ -n "$out_dir" ] || { echo "Usage: $0 keygen <out-dir> [--force]" >&2; exit 2; }
    shift
    exec "$ultra_cli" keygen -o "$out_dir" "$@"
    ;;
  release)
    [ "$#" -eq 6 ] || {
      echo "Usage: $0 release <old.upak> <new.upak> <version> <version-code> <base-url> <out-dir>" >&2
      exit 2
    }
    key="${ULTRA_UPDATE_SIGNING_KEY:-}"
    [ -n "$key" ] && [ -f "$key" ] || {
      echo "Set ULTRA_UPDATE_SIGNING_KEY to an existing Ed25519 private key file." >&2
      exit 2
    }
    old_pak="$1"
    new_pak="$2"
    version="$3"
    version_code="$4"
    base_url="$5"
    out_dir="$6"
    case "$base_url" in
      https://*) ;;
      *) echo "base-url must use https://" >&2; exit 2 ;;
    esac
    exec "$ultra_cli" release "$old_pak" "$new_pak" \
      --key "$key" \
      --version "$version" \
      --version-code "$version_code" \
      --base-url "$base_url" \
      --app-id io.makio.theoffice.desktop \
      --channel stable \
      -o "$out_dir" \
      --json
    ;;
  verify)
    [ "$#" -eq 3 ] || [ "$#" -eq 5 ] || {
      echo "Usage: $0 verify <manifest.json> <manifest.json.sig> <pubkey> [old.upak patch.udiff]" >&2
      exit 2
    }
    manifest="$1"
    sig="$2"
    pubkey="$3"
    if [ "$#" -eq 5 ]; then
      exec "$ultra_cli" verify-update "$manifest" --sig "$sig" --pubkey "$pubkey" \
        --old "$4" --patch "$5" --json
    fi
    exec "$ultra_cli" verify-update "$manifest" --sig "$sig" --pubkey "$pubkey" --json
    ;;
  *)
    echo "Usage: $0 <keygen|release|verify> ..." >&2
    exit 2
    ;;
esac

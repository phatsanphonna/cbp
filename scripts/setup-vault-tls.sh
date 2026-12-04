#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

# Publish the pair together. Never replace an installation's existing trust anchor.
stage=$(mktemp -d ./.cbp-vault-tls.XXXXXXXX)
trap 'rm -f -- "$stage/vault.key" "$stage/vault.pem"; rmdir -- "$stage" 2>/dev/null || true' EXIT
openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 365 \
  -subj '/CN=vault' -addext 'subjectAltName=DNS:vault,IP:127.0.0.1' \
  -addext 'basicConstraints=critical,CA:FALSE' -addext 'extendedKeyUsage=serverAuth' \
  -keyout "$stage/vault.key" -out "$stage/vault.pem"
# The host directory is 0700. Each container receives only its individual read-only file mounts.
chmod 0444 "$stage/vault.key" "$stage/vault.pem"
mv -nT -- "$stage" vault-tls
[[ ! -d $stage ]] || { printf 'vault-tls already exists; existing keys were kept.\n' >&2; exit 1; }

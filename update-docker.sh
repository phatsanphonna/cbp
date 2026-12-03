#!/usr/bin/env bash
# Rebuilds and restarts CBP after a code update. Vault is left running so it stays unsealed;
# update it deliberately with "docker compose up -d --build vault", then unseal it.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
[[ -f .env ]] || { printf 'No .env found. Run bash setup-docker.sh first.\n' >&2; exit 1; }

# Compose passes HTTP(S)_PROXY and NO_PROXY to builds and the web app, from this shell or .env.
shell_proxy=${HTTPS_PROXY:-${https_proxy:-${HTTP_PROXY:-${http_proxy:-}}}}
if [[ -n $shell_proxy ]] && ! grep -Eq '^HTTPS?_PROXY=.+' .env; then
  printf 'Using the proxy from this shell (%s). Add HTTP_PROXY, HTTPS_PROXY and NO_PROXY to .env\n' "$shell_proxy"
  printf 'so updates also work without it, for example under sudo.\n'
fi

# Respects COMPOSE_PROFILES and COMPOSE_FILE from .env (for example the HTTPS overlay).
mapfile -t services < <(docker compose config --services | grep -vx vault)
# The runner restarts in a loop without a token of at least 43 characters.
if [[ " ${services[*]} " == *' ansible '* && -z ${CBP_ANSIBLE_TOKEN:-} ]] &&
   ! grep -Eq '^CBP_ANSIBLE_TOKEN=.{43}' .env; then
  printf 'Ansible is enabled but CBP_ANSIBLE_TOKEN is missing or too short. Add the output of\n'
  printf '"openssl rand -hex 32" to .env as CBP_ANSIBLE_TOKEN, then run this script again.\n'
  exit 1
fi
docker compose build "${services[@]}"
docker compose up -d "${services[@]}"
docker compose ps

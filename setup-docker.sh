#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

ask() {
  local reply
  read -r -p "$1${2:+ [$2]}: " reply
  printf '%s' "${reply:-$2}"
}

if [[ $# -gt 2 || ($# -eq 0 && ! -t 0) ]]; then
  fail 'Usage: bash setup-docker.sh [CONTROLLER_HOST:PORT [WEB_ORIGIN]] (no arguments asks interactively)'
fi
command -v openssl >/dev/null || fail 'Install OpenSSL before running this script.'
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
[[ ! -e .env && ! -L .env ]] || fail '.env already exists. Keep it to preserve the deployment secrets.'

ipv4='^([0-9]{1,3}\.){3}[0-9]{1,3}$'
admin_emails=
profiles=
controller_bind=127.0.0.1
web_tls=
# Proxy defaults come from the current shell; non-interactive runs save them as found.
proxy=${HTTPS_PROXY:-${https_proxy:-${HTTP_PROXY:-${http_proxy:-}}}}
no_proxy_list=${NO_PROXY:-${no_proxy:-}}
if [[ $# -eq 0 ]]; then
  printf 'CBP setup. Press Enter to accept the value in brackets.\n\n'
  printf 'How will browsers reach CBP?\n'
  printf '  1) HTTPS through a reverse proxy on this host (Nginx, Caddy, ...)\n'
  printf '  2) Direct HTTPS from the web container, using your certificate files\n'
  printf '  3) Local HTTP test at http://127.0.0.1:3000\n'
  case $(ask 'Choose' 1) in
    1)
      web_origin=$(ask 'Public HTTPS URL' "https://$(hostname)")
      ;;
    2)
      web_origin=$(ask 'Public HTTPS URL, with port if not 443' "https://$(hostname):3000")
      web_cert=$(ask 'Web certificate chain (PEM) path' ./web-fullchain.pem)
      web_key=$(ask 'Web private key path' ./web.key)
      [[ -f $web_cert && -r $web_cert && -f $web_key && -r $web_key ]] ||
        fail "Provide both readable web TLS files ($web_cert and $web_key)."
      [[ $web_cert$web_key != *"'"* ]] || fail 'TLS paths cannot contain single quotes.'
      origin_port=${web_origin##*:}
      [[ $origin_port =~ ^[0-9]+$ ]] || origin_port=443
      web_port=$(ask 'Host port to publish the web app on' "$origin_port")
      web_bind=$(ask 'Host IP address to listen on (0.0.0.0 for all)' 0.0.0.0)
      [[ $web_bind =~ $ipv4 && $web_port =~ ^[1-9][0-9]{0,4}$ ]] || fail 'Use an IPv4 address and a port number.'
      web_tls=yes
      ;;
    3)
      web_origin=http://127.0.0.1:3000
      ;;
    *) fail 'Choose 1, 2 or 3.' ;;
  esac
  printf '\nAgents on your Linux hosts connect to the controller over gRPC with TLS.\n'
  address=$(ask 'Controller address agents will dial (host:port)' "$(hostname):50051")
  default_bind=127.0.0.1
  [[ ${address%:*} =~ $ipv4 ]] && default_bind=${address%:*}
  controller_bind=$(ask 'Host IP address the controller listens on (127.0.0.1 = this host only, 0.0.0.0 = all)' "$default_bind")
  [[ $controller_bind =~ $ipv4 ]] || fail 'Use an IPv4 address for the controller listener.'
  existing_cert=$(ask 'Existing controller certificate chain path (blank to generate a self-signed one)' '')
  if [[ -n $existing_cert ]]; then
    CBP_CONTROLLER_TLS_CERT=$existing_cert
    CBP_CONTROLLER_TLS_KEY=$(ask 'Controller private key path' '')
  fi
  printf '\n'
  admin_emails=$(ask 'Administrator emails, comma-separated' '')
  [[ $admin_emails =~ ^[^\'[:space:]]*$ ]] || fail 'Separate emails with commas only, without spaces or quotes.'
  [[ $(ask 'Run the bundled Vault for saved credentials? (y/N)' n) == [Yy]* ]] && profiles=vault
  [[ $(ask 'Run the Ansible worker for agentless Nginx hosts? (y/N)' n) == [Yy]* ]] &&
    profiles=${profiles:+$profiles,}ansible
  if [[ -n $proxy ]]; then printf 'A proxy is configured in the environment.\n'; fi
  read -rs -p 'Proxy URL (hidden; Enter keeps the current setting): ' replacement_proxy
  printf '\n'
  proxy=${replacement_proxy:-$proxy}
else
  address=$1
  web_origin=${2:-http://127.0.0.1:3000}
fi
if [[ -n $proxy ]]; then
  [[ $proxy =~ ^https?://[^\'[:space:]]+$ ]] || fail 'Use a proxy URL such as http://proxy.example.com:3128.'
  # Keep traffic between Compose services off the proxy.
  for name in localhost 127.0.0.1 db vault; do
    [[ ,$no_proxy_list, == *,$name,* ]] || no_proxy_list=${no_proxy_list:+$no_proxy_list,}$name
  done
  [[ $no_proxy_list =~ ^[^\'[:space:]]*$ ]] || fail 'NO_PROXY cannot contain spaces or quotes.'
fi
if [[ $address =~ ^\[([0-9A-Fa-f:.]+)\]:([1-9][0-9]{0,4})$ ]]; then
  host=${BASH_REMATCH[1]}
  port=${BASH_REMATCH[2]}
  san_type=IP
elif [[ $address =~ ^([A-Za-z0-9][A-Za-z0-9.-]*):([1-9][0-9]{0,4})$ ]]; then
  host=${BASH_REMATCH[1]}
  port=${BASH_REMATCH[2]}
  san_type=DNS
  if [[ $host =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    san_type=IP
  fi
else
  fail 'Use a DNS name or IPv4 address followed by :PORT, or [IPv6]:PORT.'
fi
(( port <= 65535 )) || fail 'The controller port must be between 1 and 65535.'
[[ $web_origin =~ ^https?://([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(:[0-9]+)?$ ]] ||
  fail 'Use a web origin such as https://cbp.example.com, without a trailing slash.'
if [[ $web_origin != https://* && ! $web_origin =~ ^http://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]]; then
  fail 'Use HTTPS for a web origin outside loopback development.'
fi

default_cert=./controller-fullchain.pem
default_key=./controller.key
cert=${CBP_CONTROLLER_TLS_CERT:-$default_cert}
key=${CBP_CONTROLLER_TLS_KEY:-$default_key}
agent_ca=${CBP_AGENT_CA_FILE:-}
download_ca=${CBP_AGENT_CA_DOWNLOAD_FILE:-}
for path in "$cert" "$key" "$agent_ca" "$download_ca"; do
  [[ $path != *"'"* && $path != *$'\n'* && $path != *$'\r'* ]] ||
    fail 'TLS paths cannot contain single quotes or line breaks.'
done

stage=$(mktemp -d ./.cbp-setup.XXXXXXXX)
trap 'rm -f -- "$stage/.env" "$stage/controller.pem" "$stage/controller.key"; rmdir -- "$stage"' EXIT
cert_to_check=$cert
key_to_check=$key
trust_file=
if [[ ! -e $cert && ! -L $cert && ! -e $key && ! -L $key && $cert == "$default_cert" && $key == "$default_key" ]]; then
  printf 'Generating a self-signed controller certificate for %s.\n' "$host"
  cert_to_check=$stage/controller.pem
  key_to_check=$stage/controller.key
  MSYS2_ARG_CONV_EXCL='/CN=' openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes \
    -subj '/CN=CBP Controller' -addext "subjectAltName=$san_type:$host" \
    -addext 'basicConstraints=critical,CA:FALSE' -addext 'extendedKeyUsage=serverAuth' \
    -out "$cert_to_check" -keyout "$key_to_check"
  trust_file=$cert
  chmod 0644 -- "$cert_to_check"
elif [[ ! -f $cert || ! -r $cert || ! -f $key || ! -r $key ]]; then
  fail "Provide both readable TLS files ($cert and $key)."
elif [[ $cert == "$default_cert" ]] &&
     openssl verify -CAfile ./controller-ca.pem -untrusted "$cert" "$cert" >/dev/null 2>&1; then
  trust_file=./controller-ca.pem
fi

san=$(openssl x509 -in "$cert_to_check" -noout -ext subjectAltName)
if [[ $san_type == IP ]]; then
  [[ $san == *'IP Address:'* ]] || fail 'The controller certificate needs an IP subject alternative name.'
  verify_name=(-verify_ip "$host")
else
  [[ $san == *'DNS:'* ]] || fail 'The controller certificate needs a DNS subject alternative name.'
  verify_name=(-verify_hostname "$host")
fi
openssl verify -partial_chain -trusted "$cert_to_check" -purpose sslserver \
  "${verify_name[@]}" "$cert_to_check" >/dev/null ||
  fail "Use a valid TLS certificate that covers $host."
cert_pubkey=$(openssl x509 -in "$cert_to_check" -noout -pubkey)
key_pubkey=$(openssl pkey -in "$key_to_check" -passin pass: -pubout)
[[ $cert_pubkey == "$key_pubkey" ]] || fail 'The controller certificate and private key do not match.'

download_ca=${download_ca:-$trust_file}
if [[ -n $download_ca ]]; then
  agent_ca=${agent_ca:-/etc/cbp/controller-ca.pem}
fi
postgres_password=$(openssl rand -hex 32)
database_web_password=$(openssl rand -hex 32)
auth_secret=$(openssl rand -hex 32)
controller_token=$(openssl rand -hex 32)
ansible_token=$(openssl rand -hex 32)
proxy_token=
if [[ $web_origin == https://* ]]; then
  proxy_token=$(openssl rand -hex 32)
fi
cat > "$stage/.env" <<EOF
POSTGRES_PASSWORD=$postgres_password
CBP_DATABASE_WEB_PASSWORD=$database_web_password
BETTER_AUTH_SECRET=$auth_secret
BETTER_AUTH_URL=$web_origin
CBP_TRUSTED_PROXY_TOKEN=$proxy_token
CBP_CONTROLLER_TOKEN=$controller_token
CBP_ANSIBLE_TOKEN=$ansible_token
CBP_AGENT_CONTROLLER_ADDRESS=$address
CBP_CONTROLLER_BIND=$controller_bind
CBP_CONTROLLER_PORT=$port
CBP_CONTROLLER_TLS_CERT='$cert'
CBP_CONTROLLER_TLS_KEY='$key'
CBP_AGENT_CA_FILE='$agent_ca'
CBP_AGENT_CA_DOWNLOAD_FILE='$download_ca'
CBP_ADMIN_EMAILS='$admin_emails'
# Docker Compose reads this, so plain "docker compose" commands include these services.
COMPOSE_PROFILES=$profiles
EOF
if [[ -n $web_tls ]]; then
  cat >> "$stage/.env" <<EOF
CBP_WEB_BIND=$web_bind
CBP_WEB_PORT=$web_port
CBP_WEB_TLS_CERT='$web_cert'
CBP_WEB_TLS_KEY='$web_key'
# Direct HTTPS needs both Compose files; plain "docker compose" commands read this.
COMPOSE_FILE=compose.yaml:compose.https.yaml
EOF
fi
if [[ -n $proxy ]]; then
  cat >> "$stage/.env" <<EOF
# Used for image builds and the web app's outbound requests (ACME, alerts).
HTTP_PROXY='$proxy'
HTTPS_PROXY='$proxy'
NO_PROXY='$no_proxy_list'
EOF
fi

if [[ $profiles == *vault* ]]; then
  bash scripts/setup-vault-tls.sh
  printf 'CBP_VAULT_CA_FILE=./vault-tls/vault.pem\n' >> "$stage/.env"
fi
if [[ $cert_to_check != "$cert" ]]; then
  ln -T -- "$key_to_check" "$key"
  ln -T -- "$cert_to_check" "$cert"
fi
ln -T -- "$stage/.env" .env
printf 'Created .env. Keep a protected copy with your database backups.\n'
if [[ -n $download_ca ]]; then
  printf 'Download the public CA from Agent enrollment, or copy %s to %s on each agent host.\n' "$download_ca" "$agent_ca"
elif [[ -n $agent_ca ]]; then
  printf 'Install the controller CA certificate at %s on each agent host.\n' "$agent_ca"
fi
if [[ -n $web_tls ]]; then
  printf 'The web container runs as the bun user (UID 1000); make %s readable by it.\n' "$web_key"
fi
if [[ $controller_bind != 127.0.0.1 ]]; then
  printf 'Allow port %s on %s only from your agent networks with a firewall.\n' "$port" "$controller_bind"
fi
if [[ $profiles == *ansible* ]]; then
  # umask 077 would otherwise hide the folder from the runner (UID 10001).
  mkdir -p -- ansible-config
  chmod 0755 -- ansible-config
  printf 'Ansible installs to /etc/cbp/tls/<domain>[/port]/fullchain.pem and privkey.pem on each host.\n'
  printf 'Point Nginx at those files, or override hosts in ansible-config/inventory.yml (scripts/ansible/README.md).\n'
fi
if [[ $profiles == *vault* ]]; then
  printf 'Start with "docker compose up -d --build", then initialize Vault (README: Vault deployment secrets)\n'
  printf 'and add CBP_VAULT_ADDR=https://vault:8200 and CBP_VAULT_TOKEN to .env.\n'
else
  printf 'Start with "docker compose up -d --build". Later updates: bash update-docker.sh\n'
fi

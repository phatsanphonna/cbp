# CBP

CBP is a web application for managing TLS certificates and deploying them to Linux hosts. It tracks certificates, expiration dates, host check-ins, deployment results, and audit events. Administrators can enroll hosts and deploy certificates from the web interface.

## Deploy with Docker Compose

The Compose stack runs the Bun web app, Go controller, and PostgreSQL. Use a Linux host with Docker Engine, Docker Compose, Bash, and OpenSSL. Choose direct HTTPS if the web container will serve TLS, or use a reverse proxy to serve HTTPS in front of the container.

Before upgrading, keep your `.env` and controller TLS files and back up the database. If you use bundled Vault, complete its TLS migration before running `bash update-docker.sh`. [Vault upgrade](#upgrading-vault) · [Database backup and upgrade](apps/controller/README.md#upgrade-an-existing-deployment)

### Set up

From the repository root on the Docker host, run the guided setup and answer its questions:

```sh
bash setup-docker.sh
```

It asks how browsers will reach CBP (HTTPS through a reverse proxy, direct HTTPS with your certificate files, or a local HTTP test), the controller address agents will dial and the host IP it listens on, an existing controller certificate or none to generate a self-signed one, the administrator emails, whether to run Vault and the Ansible worker, and your HTTP proxy. It writes `.env` with fresh secrets and your answers, including `COMPOSE_PROFILES` and, for direct HTTPS, `COMPOSE_FILE`, so plain `docker compose` commands pick up the right files and services. Press Enter to accept each suggested value.

Then start the stack:

```sh
docker compose config --quiet
docker compose up -d --build
docker compose ps --all
```

After pulling new code, run `bash update-docker.sh`. It rebuilds and restarts every enabled service except Vault, which keeps running and stays unsealed. Use it, or `docker compose up -d --build`, rather than `up` alone: the web healthcheck runs a script that must be in the image. With Ansible enabled, the script stops if `CBP_ANSIBLE_TOKEN` is missing.

Wildcard DNS issuance and manual renewal require Sudo. A sudo user must manually renew an existing wildcard certificate once to authorize scheduled DNS renewals. Replacing or restoring its chain clears that approval.

After upgrading, review ownerless hosts, certificates, and Ansible profiles with a sudo account. Assign owners or select **Everyone** for assets intended to be shared. Existing explicit sharing is preserved. Save the verified SSH public keys on the Ansible host pages before deployment ([instructions](scripts/ansible/README.md#verify-ssh-host-keys-before-deployment)).

For scripted installs, pass the answers as arguments instead: `bash setup-docker.sh CONTROLLER_HOST:PORT [WEB_ORIGIN]`. This mode keeps the controller on `127.0.0.1` and does not configure direct HTTPS, profiles, or administrators; edit `.env` afterwards as described in the [Compose configuration guide](apps/controller/README.md#1-configure-the-deployment).

### Refresh release pins

Review multi-platform image digests when updating Dockerfile base images and the PostgreSQL image in both Compose files. Regenerate the Python wheel lock, review dependency changes, and build the amd64 and arm64 images before rollout. Packages installed with apt follow the configured Debian repositories.

```sh
printf '%s\n' 'ansible-core~=2.20.0' | uv pip compile - --upgrade --python-version 3.13 --python-platform linux --generate-hashes --only-binary :all: --default-index https://pypi.org/simple --no-header -o scripts/ansible/requirements.txt
```

### Proxy

The setup script saves your proxy (asked, or taken from `HTTPS_PROXY`/`HTTP_PROXY` in the shell) as `HTTP_PROXY`, `HTTPS_PROXY`, and `NO_PROXY` in `.env`, adding `localhost,127.0.0.1,db,vault` to `NO_PROXY`. Compose passes them to the image builds for Go, Bun, pip, and apt downloads, and the web app uses them for outbound requests. When they are set in neither the shell nor `.env`, builds fall back to the proxy in Docker's client configuration (`~/.docker/config.json` or Docker Desktop), so `--build-arg` is not needed. Docker's own image pulls use the Docker daemon's proxy settings instead.

### Browser access notes

- **Reverse proxy:** configure the proxy with a browser-trusted certificate and forward requests to `http://127.0.0.1:3000`. Have it set `X-Forwarded-Proto` to `https`, `X-CBP-Client-IP` to the client IP, and `X-CBP-Proxy-Token` to `CBP_TRUSTED_PROXY_TOKEN` from `.env`. [Nginx configuration example](apps/controller/README.md#https-reverse-proxy)
- **Direct HTTPS:** the certificate must be trusted by your browser and cover the URL's IP address or hostname. The web container's `bun` user (UID 1000) needs read access to the private key. [Direct HTTPS setup](apps/controller/README.md#direct-https-with-compose)
- **Local HTTP test:** HTTP requires the app to see a loopback peer. If Docker presents the connection as coming from a bridge address, use one of the HTTPS options.
- **Remote agents:** the controller listens on the host IP you chose. Allow its port only from your agent networks with a firewall.

### After startup

Create the first administrator, then open `BETTER_AUTH_URL` and verify enrollment and certificate delivery. [Docker deployment guide](apps/controller/README.md#4-create-the-first-administrator)

### Ansible runner (optional)

The runner deploys certificates over SSH to Nginx hosts that have no agent. `setup-docker.sh` offers to enable it. To enable it later, edit these lines in `.env`, adding them only if absent (use `COMPOSE_PROFILES=vault,ansible` if you also run Vault):

```dotenv
CBP_ANSIBLE_TOKEN=<output of: openssl rand -hex 32>
COMPOSE_PROFILES=ansible
```

Keep an existing `CBP_ANSIBLE_TOKEN`. Then run `docker compose up -d --build`.

The runner gets targets and verified SSH host keys from CBP. On each Ansible host page, use **SSH host public key** to save the server’s public key. Point Nginx on each host at `/etc/cbp/tls/<domain>/fullchain.pem` and `privkey.pem` in the same folder (the agent's layout; other ports than 443 add a port subfolder). To use other paths or an SSH key, add an override to `ansible-config/inventory.yml`. [Ansible runner guide](scripts/ansible/README.md)

## Vault deployment secrets

CBP can store temporary deployment private keys and Ansible credentials in a Vault KV v2 engine mounted at `cbp`. Compose includes an optional single-node HashiCorp Vault service. It stores data in the `cbp-vault` volume, serves its API at `https://vault:8200` on the Compose network without publishing a host port, and is started with the `vault` profile. Vault runs in its own container, so rebuilding or restarting the web app does not restart or reseal it.

Vault is optional. Without it, deployments still work and hold each private key in web memory until a worker claims it. Saved credentials need Vault: the **Ansible credentials** page, host credential bindings, and saved certificate keys. Set `CBP_VAULT_ADDR` and `CBP_VAULT_TOKEN` together or not at all.

The commands below use the base Compose file. With direct HTTPS, add `-f compose.yaml -f compose.https.yaml` to each one. Keep `--profile vault` on every later `up`, `ps`, and `logs`, or Compose leaves Vault out.

Guided Vault setup generates a one-year TLS certificate for `vault`. For an existing installation, run `bash scripts/setup-vault-tls.sh` once and add `CBP_VAULT_CA_FILE=./vault-tls/vault.pem` to `.env`. Keep the host directory `vault-tls` mode 0700. Only Vault receives the private key mount.

On a **new Vault volume**, start Vault and initialize it once:

```sh
docker compose --profile vault up -d --build vault
docker compose --profile vault exec vault vault operator init
```

Save the five unseal keys and initial root token somewhere secure and offline. Run the following command three times, entering a different unseal key each time. Vault starts sealed again after a restart, so repeat this unseal step then.

```sh
docker compose --profile vault exec vault vault operator unseal
```

Provision the app token inside one temporary shell. The CLI prompts for the initial root token with hidden input. Exiting the shell discards the root token from its environment.

```sh
docker compose --profile vault exec vault sh
set -e
VAULT_TOKEN=$(vault login -no-store -token-only)
export VAULT_TOKEN
vault secrets enable -path=cbp kv-v2
vault policy write cbp /vault/policies/cbp.hcl
vault token create -orphan -policy=cbp -ttl=720h
exit
```

Copy the generated service token into `.env` and start the full stack. Keep the token out of Git and rotate it monthly before it expires.

```dotenv
CBP_VAULT_ADDR=https://vault:8200
CBP_VAULT_TOKEN=<generated-service-token>
CBP_VAULT_CA_FILE=./vault-tls/vault.pem
```

```sh
docker compose --profile vault up -d --build
```

Verify CBP can save, use and delete a disposable credential. Confirm operators hold the unseal-key quorum needed for root-token recovery. Then open a fresh `docker compose --profile vault exec vault sh` session and revoke the initial root token. The orphan app token survives revocation.

```sh
set -e
VAULT_TOKEN=$(vault login -no-store -token-only)
export VAULT_TOKEN
vault token revoke -self
exit
```

For installations previously bootstrapped using plain `vault login`, also remove the cached `~/.vault-token` from the CLI account used for bootstrap after revocation. An external Vault can use a publicly trusted HTTPS certificate or its own CA via `CBP_VAULT_CA_FILE`.

Create a dedicated Vault policy for the app token:

```hcl
path "cbp/data/deployments/*" {
  capabilities = ["create", "read", "update"]
}
path "cbp/metadata/deployments" {
  capabilities = ["list"]
}
path "cbp/metadata/deployments/*" {
  capabilities = ["read", "delete"]
}
path "cbp/data/credentials/*" {
  capabilities = ["create", "read", "update"]
}
path "cbp/metadata/credentials/*" {
  capabilities = ["create", "read", "update", "delete"]
}
path "cbp/metadata/credentials/ansible-profile" {
  capabilities = ["list"]
}
```

The Compose image installs this policy from `vault/cbp-policy.hcl`.

If Vault logs `open /vault/config/cbp.hcl: permission denied`, the image was built from a checkout whose files are readable only by root, such as one cloned with `umask 077`. Rebuild from a Dockerfile that copies the files with `--chmod`, or run `chmod 0644 vault/*.hcl` and rebuild with `docker compose --profile vault up -d --build vault`.

The web app removes temporary credentials when a worker claims a job or an administrator cancels it. It also cleans up temporary entries older than one hour, including entries left by interrupted requests. Administrators can save a private key and shared Ansible credentials per certificate, or create named Ansible credentials and bind them to hosts. Bound host credentials are used for deployments unless a host-specific override is supplied. Saved credentials retain one Vault version. Saved keys are checked against the current certificate before use. Unbind host credentials before deleting them or their hosts, and delete saved certificate credentials before removing a certificate. Vault must remain available and unsealed for cleanup and deployments. Job expiration remains ten minutes, and this integration does not add approvals or staged rollouts.

### Upgrading Vault

Verify your unseal-key quorum and a recoverable backup of the Vault file storage before recreating the container. For a consistent file backup, stop Vault while taking the volume snapshot and plan to unseal it after restart. Generate the TLS pair, set `CBP_VAULT_ADDR=https://vault:8200` and the CA file in `.env`, and run `docker compose --profile vault up -d --build vault` with the existing volume. Unseal Vault, check `docker compose exec vault vault status`, then rebuild web and the workers. Validate a disposable credential through CBP. Use the same backup, unseal and credential checks for Vault image upgrades. Renew the certificate before expiry, then recreate Vault and web to refresh the individual file mounts.

## Alert notifications

As an administrator, open **Alerts → Notification channels** to add, edit, pause, or remove destinations for Slack, LINE, Telegram, Resend email, HTTPS webhooks, Microsoft Teams, or Discord. Enter the provider credentials or webhook URL in the form. For Teams, use an incoming webhook URL from a Teams Workflows workflow configured to post to the destination channel. **Docs → Alert** has provider instructions.

CBP encrypts saved credentials using a key derived from the existing `BETTER_AUTH_SECRET`. If that secret changes, remove and recreate affected channels with their credentials.

An enabled channel receives matching open alerts, including ones already open when the channel is enabled. CBP records one successful delivery per alert, severity, and channel, and retries failed deliveries up to five attempts in total, five minutes apart. Webhook receivers get a JSON payload with `event`, `alertId`, `severity`, `message`, and `target` and can use the `Idempotency-Key` header to deduplicate retries.

For an existing local database, run `bun --filter @cbp/database db:setup-controller` with the database owner connection before restarting the web app. Compose applies the schema through its database setup service.

## Users, groups, and permissions

Emails in `CBP_ADMIN_EMAILS` remain full-access administrators. The **Sudo** permission also grants full administrator access and can be assigned directly to a user or through a group. Users with permission management access can assign individual permissions under **Users**; group permissions are managed under **Groups** and combine with direct user permissions. Existing deployments apply the access-control tables and role grants when `db:setup-controller` runs.

### LDAP and Active Directory sign-in

Set `CBP_LDAP_URL` to let directory users sign in with their directory password. CBP searches with a read-only service account, then binds as the user to check the password. It never stores directory passwords.

| Variable | Example | Notes |
| --- | --- | --- |
| `CBP_LDAP_URL` | `ldaps://dc1.corp.local:636` | `ldap://` URLs are always upgraded with StartTLS. |
| `CBP_LDAP_BIND_DN` | `CN=svc-cbp,OU=Service,DC=corp,DC=local` | Read-only service account. |
| `CBP_LDAP_BIND_PASSWORD` | | |
| `CBP_LDAP_BASE_DN` | `DC=corp,DC=local` | Where to search for users. |
| `CBP_LDAP_USERNAME_ATTRIBUTE` | `sAMAccountName` (default) | Use `uid` for OpenLDAP. |
| `CBP_LDAP_USER_FILTER` | `(&(sAMAccountName={username})(memberOf=CN=PKI-Users,OU=Groups,DC=corp,DC=local))` | Defaults to `(<username attribute>={username})`. Limit sign-in to one group here. |
| `CBP_LDAP_CA_FILE` | `/run/cbp/ldap-ca.pem` | Your internal CA, if the directory certificate is not publicly trusted. |

A directory user gets a CBP account on first sign-in. It starts with no permissions, so add it to a group under **Groups**. Signed-in users can see assets explicitly shared with everyone, so use `CBP_LDAP_USER_FILTER` to choose who can sign in at all. Emails in `CBP_ADMIN_EMAILS` are administrators whether the account is local or from the directory. The sign-in page then shows a **Directory (LDAP)** tab, selected by default, and a **Local account** tab. Keep one local administrator for when the directory is unreachable. CBP never links a directory login to a local account with the same username or email. To let users sign in with their email address, include it in the filter, for example `(|(sAMAccountName={username})(mail={username}))`. Directory users change their password in the directory, not in CBP.

### Asset access

Certificates, hosts, and Ansible credentials have an **Access** list of users and groups, plus an **Everyone can see this** switch. With the switch on, every signed-in user can see the asset. With it off, only listed users, members of listed groups, and administrators (`CBP_ADMIN_EMAILS` or **Sudo**) can see it. Everyone else gets a 404 on its page, and it is left out of lists, the overview, alerts, and deployment history. Deployments, runs, and alerts follow the certificate or host they belong to. Assets with an empty list and the switch off are visible only to administrators.

Being on the access list only lets someone see an asset. Changing it still needs the matching permission, such as **Manage certificates** or **Manage deployments**. Permissions decide what someone can do, and the access list decides which assets they can do it to.

The user who registers a certificate or host, or creates an Ansible credential, is added to its access list as its creator. Only a **Sudo** user can remove the creator. After that, the asset has no locked creator. Edit the list in the **Access** section of a certificate or host page, or with **Access** on the Ansible credentials page. This needs the asset's manage permission (**Manage certificates**, **Manage hosts**, or **Manage credentials**). The list cannot be empty unless everyone can see the asset, and without **Sudo** you must keep yourself or one of your groups on the list unless everyone can see it. Deleting the last listed user or group makes the asset visible to everyone again.

The access list only limits access to these assets. Notification channels and the audit log keep their own permissions, and channels that receive all alerts still get alerts for restricted assets.

## Let’s Encrypt renewals

Set `CBP_LETS_ENCRYPT_EMAIL` in `.env` for Compose or `.env.local` for local development. By setting it, you agree to the [Let’s Encrypt Subscriber Agreement](https://letsencrypt.org/repository/). Existing installations need the database setup command above.

To test against a non-production ACME server, set `CBP_ACME_DIRECTORY_URL` (for example `https://acme-staging-v02.api.letsencrypt.org/directory`, or `https://localhost:14000/dir` for Pebble). If that server's issuer name does not contain `Let's Encrypt`, also set `CBP_ACME_ISSUER` to a part of it (for example `Pebble`), because CBP only renews certificates whose issuer contains this value. Leave both unset in production.

In **Certificates → Register certificate**, choose **Create with Let’s Encrypt** and enter one DNS hostname per line. CBP registers the certificate and enables automatic renewal after issuance. For an existing Let’s Encrypt certificate, open its certificate page to enable renewal or renew it immediately.

Choose **Create self-signed** to make a one-year certificate for internal DNS names, IP addresses, or DNS wildcards. Download the private key after creation, or save it to Vault if you have credential-management access. Enabling automatic renewal or saving the key to Vault also keeps an encrypted copy in the database so CBP can renew it.

Without a wildcard, each DNS name on the certificate must allow public HTTP on port 80. Configure the reverse proxy or web server for each name to forward `/.well-known/acme-challenge/*` to the CLM web app without authentication or rewriting that path. HTTP-01 supports regular DNS names. IP addresses are ineligible. Allow enough time for domain validation on the proxy’s certificate registration requests.

Wildcards such as `*.example.com` use DNS-01 through Cloudflare. Create a Cloudflare API token with **Zone → Zone → Read** and **Zone → DNS → Edit** on the zone and set it as `CBP_CLOUDFLARE_API_TOKEN` in `.env` for Compose or `.env.local` for local development. When a certificate includes a wildcard, CBP validates all of its names this way, so none of them needs port 80. CBP adds each `_acme-challenge` TXT record, waits 20 seconds, and deletes it after validation. Renewals use the same token.

CBP starts automatic renewal after two-thirds of the current certificate’s lifetime and retries failures hourly. Renewals save the new chain in the same certificate record and rotate the private key. CBP encrypts keys using `BETTER_AUTH_SECRET` and saves renewed keys to Vault when it is configured. The previous chain and its matching key are retained encrypted for fallback. Keep that secret stable across restarts. Manual self-signed renewal offers the rotated key for download in its dialog. Renewals mark linked deployments pending; deploy the updated certificate from its certificate page.

## Develop locally

Use Bun 1.4.5 and Docker Compose. The development Compose project runs PostgreSQL on `127.0.0.1:5433` with its own named volume. Run Vite on the host for hot reload.

Set `CBP_DEV_POSTGRES_PASSWORD` in `.cbp-dev/.env` to a random URL-safe password. Create a root `.env.local` with these settings, using the same database password and your administrator email.

```dotenv
DATABASE_URL=postgresql://cbp:<database-password>@127.0.0.1:5433/cbp
BETTER_AUTH_URL=http://127.0.0.1:5173
BETTER_AUTH_SECRET=<random-secret-of-at-least-32-characters>
CBP_ADMIN_EMAILS=admin@example.com
```

If you already have a development database, point `DATABASE_URL` at it and skip the Compose command. Keep both environment files, credentials, and private keys out of Git.

`db:setup-controller` applies the versioned migrations in `packages/database/drizzle/` and then the grants. It works on an empty database and on an existing one. A database created before migrations existed is caught up once, then tracked. To change the schema, edit the Drizzle schema, run `bun --filter @cbp/database db:generate`, review and commit the generated SQL, then run `db:setup-controller`. Use `db:generate --custom` for SQL that Drizzle cannot express, such as triggers.

```sh
docker compose --env-file .cbp-dev/.env -f compose.dev.yaml up --wait
bun install --frozen-lockfile
bun --filter @cbp/database db:setup-controller
bun run --filter web dev --host 127.0.0.1 --strictPort
```

Open `http://127.0.0.1:5173`. To create a local account, set `CBP_USER_NAME`, `CBP_USER_EMAIL`, `CBP_USER_USERNAME`, and `CBP_USER_PASSWORD` in your shell environment, then run `bun run --filter web auth:create-user`. Use the same email you set in `CBP_ADMIN_EMAILS`.

To develop with the controller, install Go 1.27.4, follow the [controller setup](apps/controller/README.md#connect-to-the-web-app), configure its TLS files, and use `bun run dev`. It starts the web app, the controller when its TLS files exist, and on Windows the [Ansible runner](scripts/ansible/README.md#run-the-worker-directly) when its WSL environment file exists. Each piece is skipped cleanly when its setup is missing.

To stop PostgreSQL and keep its data, run `docker compose --env-file .cbp-dev/.env -f compose.dev.yaml down`.

### Linux agent downloads

Open `/agent/download` or select **Download Linux agent** in the **Agent enrollment** panel before enrolling a host. Choose **Linux (x86-64)** for `uname -m` output `x86_64` or **Linux (ARM64)** for `aarch64`. The download page includes the install and enrollment steps. The Docker web image builds both binaries.

For Windows development, build the binaries from the repository root in PowerShell:

```powershell
New-Item -ItemType Directory -Force apps/web/.agent-downloads | Out-Null
$env:GOOS = 'linux'
$env:CGO_ENABLED = '0'
foreach ($arch in 'amd64', 'arm64') {
  $env:GOARCH = $arch
  go build -mod=readonly -trimpath -o "apps/web/.agent-downloads/cbp-agent-linux-$arch" ./apps/agent
}
Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED
```

For a custom binary directory, set `CBP_AGENT_DOWNLOAD_DIR` to its absolute path.

### Ansible deployments

Run the [Ansible deployment worker](scripts/ansible/README.md) for Nginx hosts managed through SSH.

## Build and test

```sh
bun run --filter web check
bun run --filter web build
bun test apps/web/src/lib/server
go build ./apps/controller ./apps/agent
go test ./apps/agent/... ./apps/controller/... ./packages/agent-rpc/...
python3 -m unittest discover -s scripts/ansible  # Linux or WSL with Ansible installed
```

The database tests skip unless `CBP_TEST_DATABASE_URL` points at a disposable CBP database with the schema applied. Then run `bun test packages/database/src`. Never point it at a database you want to keep. Use the `cbp_web` login to check `deployment-security.test.ts` with runtime privileges.

The Bun production server is built into `apps/web/dist/`. Start it with `bun run --filter web start` after configuring the production environment.

## Repository layout

| Path                  | Purpose                                                    |
| --------------------- | ---------------------------------------------------------- |
| `apps/web/`           | SvelteKit routes, UI, and web API                          |
| `apps/controller/`    | Go controller that connects agents to the web app          |
| `apps/agent/`         | Go agent for Linux check-ins and certificate deployment    |
| `packages/agent-rpc/` | Shared gRPC contract                                       |
| `packages/database/`  | PostgreSQL schemas, queries, and the database setup script |
| `scripts/ansible/`    | Ansible worker and playbooks for Nginx hosts over SSH      |
| `ansible-config/`     | Optional runner overrides and SSH keys, ignored by Git     |
| `vault/`              | Vault server configuration and the CBP policy for Compose  |

See [AGENTS.md](AGENTS.md) for contributor guidelines.

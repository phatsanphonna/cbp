# Deploy Nginx certificates via Ansible

CBP queues the uploaded certificate and holds the private key in web process memory until the runner claims it. Run the worker on a Linux machine or in WSL for development. The runner needs Python 3, `ansible-playbook`, and a verified SSH host key. For unattended use, configure SSH key authentication and a user that can run the playbook with sudo without a prompt. Keep all deployment requests on a single web instance.

For each deployment, CBP asks for the SSH username and password, then the become method (`sudo` or `su`). It asks for the root `su` password only when `su` is selected. These job credentials override `ansible_user` and related connection settings from the inventory for that run.

For a host without an enrolled CBP agent, the runner collects its hostname, fully qualified hostname, operating system, and architecture over SSH before changing any certificate files. It sends the report to CBP first. If inventory collection fails, the runner logs the failure and still attempts the deployment.

After successful TLS verification, the runner reports the expiry of the certificate Nginx served. CBP shows that expiry and the time it was observed on the host and certificate pages.

1. Apply the database changes. For local development, use the database owner connection and run `bun --filter @cbp/database db:setup-controller`. The Compose setup job applies these changes on upgrade.
2. Set a separate `CBP_ANSIBLE_TOKEN` in the web environment, then restart the web app. Generate a fresh Ansible token with `openssl rand -hex 32`.
3. In CBP, register the target as an Ansible-managed host. Link the certificate to that host with method **Ansible**, service **Nginx**, and the TLS hostname and port served by Nginx.

## Hosts come from CBP

You don't need an inventory file. For each Ansible host linked in CBP, the runner connects to the host's registered name or IP address with the SSH login from the **Deploy** dialog, and installs to:

- `/etc/cbp/tls/<domain>/fullchain.pem`
- `/etc/cbp/tls/<domain>/privkey.pem`

`<domain>` is the TLS hostname of the link. For a port other than 443, the port is a subfolder, such as `/etc/cbp/tls/<domain>/8443/`. This is the same layout the CBP agent uses. Point `ssl_certificate` and `ssl_certificate_key` in Nginx at these two files.

CBP decides which address receives the SSH login. Someone with **Manage hosts**, **Manage deployments**, and **Manage credentials** can register their own server, bind or select a saved credential, and capture its password, so grant that combination only to people you trust with those passwords. The runner claims jobs for every Ansible host, so run only one runner per web app.

## Verify SSH host keys before deployment

On the server console, read the public key from `/etc/ssh/ssh_host_ed25519_key.pub` (or obtain the verified RSA or ECDSA public key from its administrator). In CBP, open **Hosts**, select the Ansible host, and use **SSH host public key** to save it. This requires Sudo and a trusted connection.

The runner fetches the current key when it claims a job and builds a temporary SSH trust file for that job. If the server presents a different key, SSH rejects the connection. After a rebuild, verify the replacement key and save it on the same host page. Hosts without a web key continue using the runner’s existing SSH trust configuration. Upgrade both web and runner before relying on web-managed keys.

## Override a host

To use other paths, another address, or an SSH key, add the host to `inventory.yml`. An entry matches when its alias or `ansible_host` equals the host name, hostname, FQDN, or last reported address in CBP, and it replaces the generated settings, so include both certificate paths. The runner reloads the file every five seconds. The playbook creates missing parent directories and installs the chain as root mode 0644 and the key as root mode 0600.

```yaml
all:
  hosts:
    nginx_lab:
      ansible_host: 10.164.160.51
      ansible_user: fcpo
      cbp_nginx_certificate: /etc/nginx/tls/lab.fullchain.pem
      cbp_nginx_key: /etc/nginx/tls/lab.key
      # Set this absolute path on the target for certificates issued by a private CA.
      # cbp_tls_ca_file: /etc/nginx/tls/lab-ca.pem
      # cbp_tls_address defaults to 127.0.0.1 on the target.
```

If an inventory alias matches more than one registered CBP host, set `cbp_endpoint` on that alias to the exact endpoint to disambiguate it. This is only needed for ambiguous inventories.

## Run the Ansible worker in Docker

1. The root `setup-docker.sh` generates `CBP_ANSIBLE_TOKEN` in `.env`. For an existing `.env` without that entry, generate a token with `openssl rand -hex 32` and add it. The web and Ansible services use this same value.
2. The service reads `./ansible-config/`, which is part of the checkout; set `CBP_ANSIBLE_CONFIG_DIR` to use another existing directory on the Docker host. It can stay empty; put an `inventory.yml` there only to override hosts. The service mounts it read-only at `/run/cbp/ansible`. The folder and any files in it must be readable by the worker, which runs as UID 10001; after a `umask 077` clone, run `chmod 755 ansible-config`. For SSH key authentication, point `ansible_ssh_private_key_file` at a readable key in the mounted directory and keep the key private.
3. Start the stack with the Ansible profile. For a deployment that terminates HTTPS in the web container, include the HTTPS override.

```sh
docker compose --profile ansible up -d --build
docker compose --profile ansible logs --tail=50 ansible
```

```sh
docker compose -f compose.yaml -f compose.https.yaml --profile ansible up -d --build
docker compose -f compose.yaml -f compose.https.yaml --profile ansible logs --tail=50 ansible
```

The Ansible service uses the web container’s private loopback endpoint. Its SSH connections go to the targets returned by CBP. The local WSL runner and the Compose service each claim jobs independently. Stop the local runner when switching it to the Compose service for the same web app.

## Run the worker directly

On Windows, `bun dev` starts the runner in the `Ubuntu` WSL distro when `~/.config/cbp/ansible-runner.env` exists. It reads overrides from `~/ansible-lab/inventory.yml` if that file exists. Set `CBP_ANSIBLE_WSL_DISTRO` to use another distro. You can set `CBP_ANSIBLE_INVENTORY` in the runner environment file to use a different path. The runner launched by `bun dev` stops with it. It skips cleanly when the WSL distro or environment file is missing, and it will not start a duplicate runner.

To start the runner manually in a Linux shell, use your HTTPS CBP origin for a remote web app. The example uses loopback for local development.

```bash
export CBP_ANSIBLE_WEB_URL=http://127.0.0.1:5173
read -rsp 'CBP Ansible token: ' CBP_ANSIBLE_TOKEN
printf '\n'
export CBP_ANSIBLE_TOKEN
python3 scripts/ansible/runner.py
```

For password authentication, install `sshpass` on the runner and enter both the SSH password and the root `su` password in CBP's **Deploy** dialog. The runner uses these credentials for jobs in that submission. Select hosts that use the same credentials, or submit separate deployments.

Select **Deploy** on the certificate page. Choose **Ansible** if the dialog offers a choice, select the hosts, and provide the matching private key. CBP displays progress on the deployment page. The playbook validates Nginx, reloads it after changes, and checks that the local TLS listener serves the expected certificate with a trusted chain and matching hostname. If validation or verification fails after installation starts, the playbook attempts to restore and reload the previous pair. If rollback cannot complete, inspect Nginx and the root-only `cbp-nginx-*` backup directory under the target's temporary directory.

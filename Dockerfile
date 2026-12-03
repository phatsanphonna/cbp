# One file, four images. Compose picks one with "target":
#   controller, ansible, web, vault

# ---- Controller ----
FROM golang:1.27.4-bookworm AS controller-build
WORKDIR /src
COPY go.work go.work.sum ./
COPY apps/agent/go.mod apps/agent/go.mod
COPY apps/controller/ apps/controller/
COPY packages/agent-rpc/ packages/agent-rpc/
# Cache mounts keep Go's build and module caches between builds, so rebuilds only
# recompile changed packages. Clear them with: docker builder prune --filter type=exec.cachemount
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=cache,target=/go/pkg/mod \
    CGO_ENABLED=0 go build -mod=readonly -trimpath -o /out/cbp-controller ./apps/controller

FROM debian:bookworm-slim AS controller
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates iputils-ping \
    && rm -rf /var/lib/apt/lists/*
COPY --from=controller-build /out/cbp-controller /usr/local/bin/cbp-controller
# Same UID as the web container, so one key-permission rule covers both.
USER 1000:1000
EXPOSE 50051
ENTRYPOINT ["cbp-controller"]
CMD ["serve", "-listen", "0.0.0.0:50051", "-tls-cert", "/run/cbp/controller-fullchain.pem", "-tls-key", "/run/cbp/controller.key"]

# ---- Ansible worker ----
FROM python:3.13-slim-bookworm AS ansible
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssh-client sshpass \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir 'ansible-core~=2.20.0' \
    && useradd --create-home --uid 10001 --shell /usr/sbin/nologin cbp-runner \
    && install -d -m 0700 -o cbp-runner -g cbp-runner /home/cbp-runner/.ssh \
    && install -m 0600 -o cbp-runner -g cbp-runner /dev/null /home/cbp-runner/.ssh/known_hosts
# Set modes here: COPY keeps the checkout's modes, which a umask 077 clone leaves root-only.
COPY --chmod=0444 scripts/ansible/runner.py scripts/ansible/collect-host.yml scripts/ansible/deploy-nginx.yml /opt/cbp/ansible/
ENV HOME=/home/cbp-runner
USER cbp-runner
ENTRYPOINT ["python", "-u", "/opt/cbp/ansible/runner.py"]
CMD ["/run/cbp/ansible/inventory.yml"]

# ---- Web app ----
# Agent binaries that the web app offers for download.
FROM golang:1.27.4-bookworm AS agent-build
WORKDIR /src
COPY go.work go.work.sum ./
COPY apps/agent/ apps/agent/
COPY apps/controller/go.mod apps/controller/go.mod
COPY packages/agent-rpc/ packages/agent-rpc/
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=cache,target=/go/pkg/mod \
    for arch in amd64 arm64; do \
      CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -mod=readonly -trimpath -ldflags="-s -w" -o "/out/cbp-agent-linux-$arch" ./apps/agent || exit 1; \
    done

# Builds the web app with every dependency; nothing from this stage ships except its output.
FROM oven/bun:1.4.5 AS web-build
USER root
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/package.json
COPY packages/database/package.json packages/database/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
    umask 022 && bun install --frozen-lockfile --ignore-scripts
COPY apps/web/ apps/web/
COPY packages/database/ packages/database/
RUN umask 022 && bun run --filter web build && chmod -R a+rX /app

# Production packages only: the server bundle, db:setup-controller and auth:create-user need nothing else.
# --omit=optional skips optional peers (better-auth lists SvelteKit, Vite and drizzle-kit as optional).
FROM oven/bun:1.4.5-slim AS web-deps
USER root
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/package.json
COPY packages/database/package.json packages/database/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache \
    umask 022 && bun install --frozen-lockfile --production --omit=optional --ignore-scripts \
    && chmod -R a+rX /app

FROM oven/bun:1.4.5-slim AS web
WORKDIR /app
COPY --from=web-deps /app/ /app/
COPY --from=web-build /app/apps/web/dist/ apps/web/dist/
COPY --from=web-build /app/apps/web/scripts/ apps/web/scripts/
# auth:create-user runs from source and imports src/lib/server/auth-options.ts.
COPY --from=web-build /app/apps/web/src/ apps/web/src/
COPY --from=web-build /app/packages/database/src/ packages/database/src/
COPY --from=web-build /app/packages/database/scripts/ packages/database/scripts/
COPY --from=web-build /app/packages/database/drizzle/ packages/database/drizzle/
COPY --from=agent-build /out/ /opt/cbp/agent-downloads/
ENV CBP_AGENT_DOWNLOAD_DIR=/opt/cbp/agent-downloads
ENV NODE_ENV=production
EXPOSE 3000
USER bun
# Fail the build now if the bun user cannot read the app.
RUN for file in /app/package.json /app/packages/database/package.json \
      /app/packages/database/scripts/setup-controller.ts /app/apps/web/dist/index.js; do \
      if ! head -c 1 "$file" >/dev/null; then \
        printf 'The bun user cannot read %s\n' "$file" >&2; \
        ls -ld / /app /app/packages /app/packages/database /app/apps /app/apps/web /app/apps/web/dist >&2; \
        exit 1; \
      fi; \
    done
CMD ["bun", "apps/web/scripts/serve-container.js"]

# ---- Vault ----
FROM hashicorp/vault:1.20.4 AS vault
COPY --chmod=0444 vault/server.hcl /vault/config/cbp.hcl
COPY --chmod=0444 vault/cbp-policy.hcl /vault/policies/cbp.hcl

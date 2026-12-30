ARG WEB=solid

FROM oven/bun:1-debian@sha256:93d5032fe06d163427822dc1598f420363759bb18155c9cc90eb1be05a64a19e AS bun

FROM bun AS frontend-source

WORKDIR /legacy

COPY legacy/package.json legacy/bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

COPY legacy/ ./
COPY THIRD_PARTY_NOTICES.md /
COPY scripts/third-party-licenses.ts /scripts/

# -----------------------------------------------------------------------------

# The interface the installed apps download from this server, see frontend/README.md.
# Without NSH_RELEASE_CERT it stays empty: the image works as before, and the apps cannot connect to it.
FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS interface-builder

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /src/frontend

ARG NSH_RELEASE_CERT=""
COPY frontend/scripts/install-nsh.sh scripts/
RUN if [ -n "$NSH_RELEASE_CERT" ]; then sh scripts/install-nsh.sh /opt; fi
COPY frontend/package.json frontend/bun.lock ./
COPY frontend/patches/ patches/
RUN if [ -n "$NSH_RELEASE_CERT" ]; then bun install --frozen-lockfile; fi

# Only what the interface is built from: another input would sign it anew, and every app would load it again.
COPY legacy/types/ /src/legacy/types/
COPY legacy/utils/ /src/legacy/utils/
COPY legacy/lib/theme-utils.ts /src/legacy/lib/
COPY frontend/app.tsx frontend/main.tsx frontend/nsh.json frontend/routes.ts frontend/server.json frontend/theme.json frontend/tsconfig.json ./
COPY frontend/components/ components/
COPY frontend/composables/ composables/
COPY frontend/icons/ icons/
COPY frontend/layouts/ layouts/
COPY frontend/lib/ lib/
COPY frontend/pages/ pages/
COPY frontend/plugins/ plugins/
COPY frontend/scripts/ scripts/
COPY frontend/stores/ stores/
COPY frontend/ui/ ui/
COPY frontend/utils/ utils/

RUN --network=none --mount=type=secret,id=nsh_release_key \
    mkdir -p /interface && if [ -n "$NSH_RELEASE_CERT" ]; then \
        printf '%s\n' "$NSH_RELEASE_CERT" > /tmp/release.cert && \
        PATH="/opt/nsh/bin:$PATH" \
        NSH_RELEASE_KEY_FILE=/run/secrets/nsh_release_key NSH_RELEASE_CERT_FILE=/tmp/release.cert \
        bun scripts/interface.mjs /interface && \
        rm -f /tmp/release.cert; \
    fi

# A step of its own: signing gives each build another checksum, and the apps would load an unchanged interface again.
ARG APP_VERSION=""
RUN if [ -n "$APP_VERSION" ] && [ -f /interface/interface.json ]; then \
        sed -i "s/\"version\":\"[^\"]*\"/\"version\":\"$APP_VERSION\"/" /interface/interface.json; \
    fi

# -----------------------------------------------------------------------------

# The release workflow signs the interface once and passes it in place of this stage (`--build-context interface=…`),
# so that the images of all platforms carry the same one and their builds never see the key.
FROM scratch AS interface

COPY --from=interface-builder /interface/ /

# -----------------------------------------------------------------------------

FROM frontend-source AS frontend-nuxt

COPY --from=interface / ./public/app/
RUN bun /scripts/third-party-licenses.ts npm . > public/licenses.txt && \
    bun run build && cp nginx.conf /usr/local/bin/bun .output/

# -----------------------------------------------------------------------------

FROM frontend-source AS frontend-solid

COPY --from=interface / ./public/app/
COPY frontend/ /frontend/
RUN --mount=type=cache,target=/root/.bun/install/cache \
    cd /frontend && bun install --frozen-lockfile && bun run web:build && \
    cp web/nginx.conf .output/ && mv .output /legacy/

# -----------------------------------------------------------------------------

FROM frontend-${WEB} AS frontend-builder

# -----------------------------------------------------------------------------

FROM rust:1.100-slim-bookworm@sha256:e7e97f5b70b6b2ddad4aa07a235d2cf56863618ea254483aebf9e93fbac6f3bc AS chef

RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config libssl-dev \
    && rm -rf /var/lib/apt/lists/*
RUN cargo install cargo-chef --locked

WORKDIR /app

# -----------------------------------------------------------------------------

FROM chef AS planner

COPY Cargo.toml Cargo.lock ./
COPY src/ ./src/

RUN cargo chef prepare --recipe-path recipe.json

# -----------------------------------------------------------------------------

FROM chef AS deps-builder

COPY --from=planner /app/recipe.json recipe.json
RUN --mount=type=cache,target=/root/.cargo/registry \
    --mount=type=cache,target=/root/.cargo/git \
    cargo chef cook --release --recipe-path recipe.json

# -----------------------------------------------------------------------------

FROM deps-builder AS rust-builder

ENV SQLX_OFFLINE=true

COPY Cargo.toml Cargo.lock ./
COPY src/ ./src/
COPY migrations/ ./migrations/
COPY .sqlx/ ./.sqlx/

RUN --mount=type=cache,target=/root/.cargo/registry \
    --mount=type=cache,target=/root/.cargo/git \
    cargo build --release && \
    cp /app/target/release/OxideChat /app/oxidechat && \
    rm -rf /app/target

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY scripts/third-party-licenses.ts scripts/
COPY scripts/licenses/ scripts/licenses/
RUN bun scripts/third-party-licenses.ts rust Cargo.toml > rust-crates.txt

# -----------------------------------------------------------------------------

FROM debian:bookworm-slim@sha256:99c0b25c46d0214d5a2091092e7908907dcaecd6a962cde0ac700acee222b6f3 AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    nginx \
    curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1000 app \
    && useradd -u 1000 -g app -s /bin/bash -m app \
    && mkdir -p /var/cache/nginx /var/log/nginx /var/lib/nginx /run /tmp/nginx \
    && mkdir -p /app/uploads/images /app/data \
    && chown -R app:app /var/cache/nginx /var/log/nginx /var/lib/nginx /run /tmp/nginx /app/uploads /app/data

WORKDIR /app

COPY --chown=app:app nginx.conf /etc/nginx/nginx.conf
COPY --from=rust-builder --chown=app:app /app/oxidechat ./oxidechat
COPY --from=frontend-builder --chown=app:app /legacy/.output ./.output
COPY --chown=app:app migrations/ ./migrations/
COPY LICENSE THIRD_PARTY_NOTICES.md ./licenses/
COPY --from=rust-builder /app/rust-crates.txt ./licenses/

RUN printf '%s\n' \
    '#!/bin/bash' \
    'set -e' \
    '' \
    '# Trust X-Forwarded-For only from the proxies the operator lists, e.g. TRUSTED_PROXIES=172.18.0.0/16,10.0.0.5' \
    ': > /tmp/nginx/real_ip.conf' \
    'for range in $(printf "%s" "${TRUSTED_PROXIES:-}" | tr "," " "); do' \
    '  case "$range" in' \
    '    *[!0-9a-fA-F:./]*) echo "Ignoring invalid TRUSTED_PROXIES entry: $range" >&2 ;;' \
    '    *) echo "set_real_ip_from $range;" >> /tmp/nginx/real_ip.conf ;;' \
    '  esac' \
    'done' \
    '' \
    '# Only nginx listens publicly; it overwrites X-Forwarded-For with the real client IP, so the API trusts only loopback' \
    'TRUSTED_PROXIES= HOST=127.0.0.1 PORT=3001 TRUST_PROXY=true ./oxidechat &' \
    'API_PID=$!' \
    '' \
    '# Start Nuxt SSR server in background; nginx serves the files of the SolidJS app itself' \
    'NUXT_PID=' \
    'if [ -d /app/.output/server ]; then' \
    '  (cd /app/.output && NITRO_HOST=127.0.0.1 NITRO_PORT=3000 NUXT_BASE_URL=http://127.0.0.1:3001 exec ./bun server/index.mjs) &' \
    '  NUXT_PID=$!' \
    'fi' \
    '' \
    '# Start nginx in foreground' \
    'nginx -g "daemon off;" &' \
    'NGINX_PID=$!' \
    '' \
    'shutdown() {' \
    '  kill "$API_PID" "$NGINX_PID" ${NUXT_PID:+"$NUXT_PID"} 2>/dev/null || true' \
    '  wait' \
    '}' \
    'trap "shutdown; exit 0" TERM INT' \
    'wait -n || true' \
    'shutdown' \
    'exit 1' \
    > /app/start.sh && chmod +x /app/start.sh

USER app

# /app/data holds master.key (credential encryption) unless ENCRYPTION_KEY is set; losing it makes stored provider keys unreadable.
# /app/uploads holds images when IMAGE_STORAGE_TYPE=file.
ENV OXIDECHAT_DATA_DIR=/app/data
# mimalloc otherwise keeps freed memory per thread until that thread allocates again: every login's 64 MiB Argon2 buffer stayed.
ENV MIMALLOC_PURGE_DELAY=0
VOLUME ["/app/data", "/app/uploads"]

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=60s --retries=3 \
    CMD curl -f http://localhost:8080/api/v1/health || exit 1

CMD ["/app/start.sh"]

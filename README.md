# OxideChat

OxideChat is a modern AI chat application with a built-in LLM gateway for developers, focused on performance and customisation.
Built in Germany, OxideChat puts European priorities first: data security, sovereignty and compliance are core design goals. Compared to other solutions, it will offer first-class support for EU-based LLM providers, European data sources and regional regulatory requirements.

# Deployment
OxideChat ships as one Docker image, `ghcr.io/nxtcore/oxidechat`, built for `linux/amd64` and `linux/arm64`. It contains the API, the web frontend and nginx, and serves plain HTTP on port 8080. PostgreSQL runs separately.

Every release tag `vX.Y.Z` publishes the image tag `X.Y.Z`, and pre-releases such as `v1.0.0-rc.1` their own tag. There is no `latest` tag: you always choose the version you run, and in production you pin its digest too (see [Verifying the image](#verifying-the-image)).

## First start

```bash
curl -O https://raw.githubusercontent.com/NxtCore/OxideChat/master/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/NxtCore/OxideChat/master/.env.example
```

Edit `.env`: set `OXIDECHAT_VERSION` to the [release](https://github.com/NxtCore/OxideChat/releases) to run, set `POSTGRES_PASSWORD`, set `BASE_URL` to the public `https://` URL, and set `ENCRYPTION_KEY` (`openssl rand -hex 32`). Then:

```bash
docker compose up -d
```

Open `BASE_URL`; the setup screen creates the first administrator account. See `.env.example` for every setting.

What must survive an update:

- **The encryption key**: `ENCRYPTION_KEY`, or `/app/data/master.key` when it is unset. Without it, stored provider API keys and OAuth secrets cannot be decrypted. Back it up.
- **The database**.
- **`/app/uploads`** when `IMAGE_STORAGE_TYPE=file`.

## Updating

Set `OXIDECHAT_VERSION` in `.env` to the new release (with its digest, if you pin one), then:

```bash
docker compose pull
docker compose up -d
```

Back up the database first. Images older than 0.4.2, and any container whose `.env` sets `OXIDECHAT_DATA_DIR=./.data` (as `.env.example` did before), kept the generated key inside the container at `/app/.data/master.key`, outside the volume: before updating, copy it out (`docker compose cp oxidechat:/app/.data/master.key .`) and set its content as `ENCRYPTION_KEY`. Database migrations run automatically on start; if one fails, or takes longer than 30 seconds, the container exits and the logs (`docker compose logs oxidechat`) say why. Downgrading after a migration is not supported: restore the backup instead.

## Reverse proxy and security

- Put a TLS-terminating proxy (Caddy, Traefik, nginx, ...) in front and set HSTS there; the container itself speaks plain HTTP.
- Session cookies are `Secure` unless `BASE_URL` starts with `http://`, so only use `http://` for local setups.
- `docker-compose.yml` publishes the container on `127.0.0.1:8080` only, so it is reachable through your proxy on the same host and not directly from the network. Change the port mapping only if the proxy runs on another machine.
- Set `TRUSTED_PROXIES` to the address or range your proxy connects from (comma-separated, for example `172.18.0.1` for a proxy on the Docker host, or the proxy container's network such as `172.18.0.0/16`). Only requests from these addresses may name the client IP in `X-Forwarded-For`. It is empty by default: every request then counts as coming from the proxy's address, so all users share the per-IP rate limits until you set it. `docker compose logs oxidechat` shows the address requests arrive from.
- The bundled `nginx.conf` adds baseline security headers (nosniff, frame-deny, referrer policy, CSP), a 25 MB request-body cap, and per-IP rate limits on `/api/v1/auth/` and the gateway. The OpenAI-compatible gateway is served under `/openai/`, the Anthropic Messages gateway (for Claude Code) under `/anthropic/`.
- Base images in the `Dockerfile` are pinned by digest. See [Verifying the image](#verifying-the-image) for how release images are signed and attested.

## Verifying the image

Release images are built only from `v*` tags by GitHub Actions, signed keylessly with cosign (GitHub OIDC), and carry a SLSA provenance attestation and an SPDX SBOM for each platform.

A tag can be moved: whoever can push to the registry can point `X.Y.Z` at another image, and you would get it on the next `docker compose pull`. A digest names exactly one image. Pin the digest in production. Look up the digest of a version:

```bash
docker buildx imagetools inspect ghcr.io/nxtcore/oxidechat:X.Y.Z
```

Verify the signature of that digest (it must come from this repository's release workflow on a tag):

```bash
cosign verify ghcr.io/nxtcore/oxidechat@sha256:<digest> \
  --certificate-identity-regexp '^https://github.com/NxtCore/OxideChat/\.github/workflows/docker-build\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Then set `OXIDECHAT_VERSION=X.Y.Z@sha256:<digest>` in `.env`; Docker pulls exactly that digest and the tag is only a label. To update, repeat both steps for the new version.

Read the provenance and the SBOM:

```bash
docker buildx imagetools inspect ghcr.io/nxtcore/oxidechat@sha256:<digest> --format '{{ json .Provenance }}'
docker buildx imagetools inspect ghcr.io/nxtcore/oxidechat@sha256:<digest> --format '{{ json .SBOM }}'
```

# Performance
We all know theoretical perfromance benchmarks are kind of worthless, as everyone does it i'll do the same -.- 

Measured end to end over loopback with [`bench/gateway-bench.sh`](bench/README.md): an open-loop load generator at a fixed rate against `/openai/v1/chat/completions`, with every accounting feature on. Each request goes through key authentication, model access, budget reservation against a key budget and a pooled team budget, key and team rate limits and concurrency caps, cost recording, and one `usage_events` and one `gateway_request_logs` row in PostgreSQL. The upstream is Omniference's fake OpenAI server with no delay, so the difference to `direct` (load generator straight to the upstream) is the gateway's own cost.

Apple M4 (10 cores), PostgreSQL 16, latency in ms (p50 / p99):

| Rate | Reply | direct | OxideChat | Added |
| :--- | :--- | ---: | ---: | ---: |
| 300 RPS | JSON | 1.54 / 2.53 | 2.05 / 3.36 | +0.5 / +0.8 |
| 300 RPS | stream | 1.48 / 2.49 | 2.24 / 3.63 | +0.8 / +1.1 |
| 1,000 RPS | JSON | 1.55 / 2.25 | 1.78 / 2.81 | +0.2 / +0.6 |
| 1,000 RPS | stream | 1.65 / 2.36 | 1.84 / 3.06 | +0.2 / +0.7 |

- **Accounting:** 70,000 requests at 1,000 RPS gave 70,000 usage events, 70,000 request logs and a key budget `spent` equal to their sum.
- **Memory and CPU at 1,000 RPS:** OxideChat stayed at about 229 MiB RSS (+3.3 MiB over idle) and used about half of one core; PostgreSQL used 14 % of one core.
- **Limit:** on a 4-vCPU VM that also runs PostgreSQL, the load generator and the upstream, 4,000 RPS ran with no errors and every usage event, request log and budget spend stored as the load ended (p50 2.8 ms JSON, 5.7 ms streamed; OxideChat used 1.6 cores and peaked at 262 MiB RSS). At 6,000 RPS the VM ran out of CPU. Details in [bench/README.md](bench/README.md#how-far-it-scales-4-vcpu-xeon-vm).
- **Scope:** a real provider adds hundreds of milliseconds per request, so these numbers are the gateway's overhead, not what a user waits for.
- **Tuning:** `GATEWAY_CACHE_TTL_MS` (default `5000`, `0` to disable; local admin/user mutations invalidate immediately, changes made directly in the database apply after the TTL) and `DB_MAX_CONNECTIONS` (default `50`).

# Security
We will run performance and security reviews of the PRs merged in the current week, as well as monthly general reviews with specialised models such as OpenAI's Daybreak Blue and Claude Mythos (CVP). 
This is our best effort to keep the application safe and performant, in addition to the human effort we put in.
If you think you have found a critical vulnerability or performance issue, please let us know via development@nxtcore.app or by raising a GitHub issue.

# Contribution
We welcome contributions under two conditions:
1. You adhere to the PR guidelines and the current code architecture.
2. You know what you are doing. Vibecoded slop will be yeeted without further notice.

This does not mean that AI is not allowed, but please use it responsibly as a developer tool and not to achieve something you do not understand. 

# Enterprise
As you probably seen, OxideChat is built as customizable as possible, no enterprise lock for removing/changing the branding, titles and logos, free to use SSO without enterprise license an even more. Even tho there is a separate enterprise folder, we don't plan to make use of it as of now.
In return, it would be pretty nice if you can support the project in any way, let it be financial wise on a voluntarily basis or just via recommendation and acknowledgement in your products.

# Support
You can reach out to us via:<br>
E-Mail: mailto:development@nxtcore.app <br>
Discord: @henrik3<br>
Discord Support Server: <br>
[![Discord](https://img.shields.io/discord/704231681309278228?logo=discord&logoColor=white&label=Discord&labelColor=5865F2&color=2b2d31&style=for-the-badge)](https://discord.gg/X3GaVkX2YN)

# Inspiration
This is an example coming from the following projects:

- [T3 Chat](https://t3.chat/)
    - And resulting from a coding competion: [intern3 chat](https://github.com/intern3-chat/intern3-chat)
- [OpenWeb UI](https://github.com/open-webui/open-webui)

# License

OxideChat is licensed under the [Apache License 2.0](LICENSE), except for the `ee/` directory, which has its own license (see [ee/README.md](ee/README.md)).

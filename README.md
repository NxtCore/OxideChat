# OxideChat

OxideChat is a modern AI chat application with a built-in LLM gateway for developers, focused on performance and customisation.
Built in Germany, OxideChat puts European priorities first: data security, sovereignty and compliance are core design goals. It focuses on EU-based LLM providers, European data sources and regional regulatory requirements.

# Deployment
OxideChat ships as one Docker image, `ghcr.io/nxtcore/oxidechat`, built for `linux/amd64` and `linux/arm64`. It contains the API, the web frontend and nginx, and serves plain HTTP on port 8080. PostgreSQL runs separately.

The web app runs on SolidJS. The same pages also run as native apps for Android, iOS, Linux, Windows and macOS, built with [NSH](https://nsh.dev). A native app connects to your server and downloads its interface from there, so release images also carry that interface, signed. You can find the apps in the [releases](https://github.com/NxtCore/OxideChat/releases) or at [nxtcore.app/download](https://nxtcore.app/download), or [build them yourself](frontend/README.md#the-apps). Read their [limits](frontend/README.md#limits) first.

An image you build yourself serves browsers only, unless you [sign the interface](frontend/README.md#the-interface) with your own keys. The earlier Nuxt frontend is frozen and serves as a fallback with `--build-arg WEB=nuxt`.

Every release tag `vX.Y.Z` publishes the image tag `X.Y.Z`, and pre-releases such as `v1.0.0-rc.1` their own tag. There is no `latest` tag: you always choose the version you run, and in production you pin its digest too (see [Verifying the image](#verifying-the-image)).

## First start

```bash
curl -O https://raw.githubusercontent.com/NxtCore/OxideChat/master/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/NxtCore/OxideChat/master/.env.example
```

Edit `.env`: set `OXIDECHAT_VERSION` to the [release](https://github.com/NxtCore/OxideChat/releases) to run, set `POSTGRES_PASSWORD`, set `BASE_URL` to the public `https://` URL, set `ENCRYPTION_KEY` (`openssl rand -hex 32`), and set `TRUSTED_PROXIES` to the address of your reverse proxy. Then:

```bash
docker compose up -d
```

Open `BASE_URL`; the setup screen creates the first administrator account. See `.env.example` for every setting.

Before others can reach the instance:

- **Finish the setup first.** Whoever opens a new instance first becomes its administrator. Let your proxy admit only your own address until the account exists.
- **Decide who may sign up.** Only you can add users at first. If you allow registration under Settings → Configuration → Sign-in, anyone who can reach the instance may join the default team and use its models at your cost, so set budgets first. A sign-in provider such as Google lets everyone with an account there join unless you turn off registration for that provider.

What must survive an update:

- **The encryption key**: `ENCRYPTION_KEY`, or `/app/data/master.key` when it is unset. Without it, stored provider API keys and OAuth secrets cannot be decrypted. Back it up.
- **The database**.
- **`/app/uploads`** when `IMAGE_STORAGE_TYPE=file`.

## Configuration file

Providers, sign-in providers, roles, teams, budgets, models, the names of the API, tools, MCP servers, knowledge bases, presets, arenas, guardrails, notices, edited texts, the general settings and the first administrator can come from a file instead of the settings pages:

```yaml
version: 1
first_admin:
  email: admin@example.com
  username: admin
  password: { env: ADMIN_PASSWORD }
settings:
  language: de
  registration: { enabled: false }
  default_model: openai/gpt-5
providers:
  openai:
    kind: OPENAI
    base_url: https://api.openai.com
    api_key: { env: OPENAI_API_KEY }
sign_in:
  google:
    client_id: { env: GOOGLE_CLIENT_ID }
    client_secret: { env: GOOGLE_CLIENT_SECRET }
roles:
  support: { name: Support, permissions: [admin.users.view] }
teams:
  engineering:
    name: Engineering
    providers: [openai]
    default_model: openai/gpt-5
    gateway:
      limits: [{ metric: requests, capacity: 100, refill_period_seconds: 60 }]
budgets:
  engineering: { amount: 500, interval: monthly, teams: [engineering] }
models:
  openai/gpt-5: { name: GPT-5, price: { input: 1.25, output: 10 } }
gateway:
  models:
    fast: { aliases: [quick], targets: [{ model: openai/gpt-5-mini }, { model: openai/gpt-5 }] }
  aliases: { latest: openai/gpt-5 }
tools:
  web_search: { provider: exa, api_key: { env: EXA_API_KEY } }
  knowledge_search: {}
  subagents: { enabled: true }
  http:
    weather:
      description: The weather in a city
      url: https://api.example.com/weather?city={{input.city}}
      functions: [{ input_schema: { type: object, properties: { city: { type: string } }, required: [city] } }]
mcp_servers:
  docs: { url: https://mcp.example.com/mcp, headers: { Authorization: { env: DOCS_MCP_TOKEN } } }
knowledge:
  storage: main
  connections:
    main: { kind: pgvector, mode: managed, embedding: { model: openai/text-embedding-3-small, vector_size: 1536 } }
    wiki: { kind: qdrant, mode: read_only, url: https://qdrant.example.com, secret: { env: QDRANT_KEY } }
  bases:
    handbook: { name: Handbook, description: Rules for everyone, shared_with: { everyone: true } }
    wiki:
      source: { connection: wiki, collection: pages, embedding: { model: openai/text-embedding-3-small }, fields: { text: content, title: title } }
      shared_with: { teams: [engineering] }
presets:
  support: { name: Support, model: openai/gpt-5, system_prompt: Be brief., tools: [web_search, docs/*, knowledge_search], knowledge: [handbook], teams: [engineering] }
arenas:
  duel: { models: [openai/gpt-5, openai/gpt-5-mini] }
guardrails:
  secrets:
    mode: enforce
    check: { model: openai/gpt-5-mini, policy: The message contains a password or an access key. }
    on_match: { action: block, message: Remove the password first. }
notices:
  maintenance: { title: Maintenance on Sunday, level: warning, ends_at: 2027-02-01T00:00:00Z }
translations:
  en: { settings.description: Change how Acme Chat works }
```

Save it as `config.yaml`, mount it into the container (there is a commented line in `docker-compose.yml`), set `OXIDECHAT_CONFIG=/app/config.yaml` in `.env` and restart. The file is applied at every start:

- What the file sets is read-only in the settings pages. Everything else stays editable there, also the parts of a model the file leaves out and the API limits of a team without `gateway`.
- Write secrets as `{ env: NAME }` or `{ file: /run/secrets/name }`. If one is missing, the server does not start.
- A provider, sign-in provider, budget, gateway model, tool, MCP server, preset, arena or guardrail you remove from the file is disabled, not deleted, and can be edited in the settings pages again. A notice you remove ends, and a SCIM token you remove or replace is revoked. Roles, teams, models, aliases, knowledge bases, settings and texts keep their values and become editable, but a knowledge base with `shared_with` is shared with nobody from then on.
- Members are added to teams in the settings pages or through SCIM, also for teams of the file. Budgets are assigned to single users in the settings pages.
- With `scim: { token: { env: SCIM_TOKEN } }` in a sign-in provider, its identity provider can manage users and teams. You choose the token yourself, for example with `openssl rand -hex 32`, and enter it at the identity provider too.
- The tools of an MCP server are added within minutes after it answers. If users sign in to it with their own accounts, connect yours and discover its tools in the settings pages.
- A guardrail or notice without `applies_to` is for everyone. A guardrail only records what matches until you set `mode: enforce`.
- Everyone can use a preset or arena without `teams`. A preset only searches the knowledge bases in `knowledge`, and needs the tool `knowledge_search` for that.
- Documents are uploaded in the settings pages. Without `shared_with` or `allowed_models`, you also set there who can use a knowledge base and which models may read it. Another embedding `model` or `vector_size` in a connection indexes every stored document again, which costs money.
- A file with an error stops the start before anything changes. Check it first with `docker compose run --rm --no-deps oxidechat ./oxidechat config validate /app/config.yaml`; `config schema` prints a JSON Schema for your editor. Settings → Configuration file checks a file as well and shows what the running server took from it.
- Already set up? Settings → Configuration file writes your current settings to a file, with an environment variable in place of every secret.

## Updating

Set `OXIDECHAT_VERSION` in `.env` to the new release (with its digest, if you pin one), then:

```bash
docker compose pull
docker compose up -d
```

Back up the database first. Database migrations run automatically on start; if one fails, or takes longer than 30 seconds, the container exits and the logs (`docker compose logs oxidechat`) say why. Downgrading after a migration is not supported: restore the backup instead.

## Reverse proxy and security

- Put a TLS-terminating proxy (Caddy, Traefik, nginx, ...) in front and set HSTS there; the container itself speaks plain HTTP.
- Session cookies are `Secure` unless `BASE_URL` starts with `http://`, so only use `http://` for local setups.
- `docker-compose.yml` publishes the container on `127.0.0.1:8080` only, so it is reachable through your proxy on the same host and not directly from the network. Change the port mapping only if the proxy runs on another machine.
- Set `TRUSTED_PROXIES` to the address or range your proxy connects from (comma-separated, for example `172.18.0.1` for a proxy on the Docker host, or the proxy container's network such as `172.18.0.0/16`). Only requests from these addresses may name the client IP in `X-Forwarded-For`. It is empty by default: every request then counts as coming from the proxy's address, so all users share the per-IP rate limits until you set it, and ten failed sign-ins by anyone lock password sign-in for everyone for up to five minutes. `docker compose logs oxidechat` shows the address requests arrive from.
- The bundled `nginx.conf` adds baseline security headers (nosniff, frame-deny, referrer policy, CSP), a request-body cap of 25 MB (32 MB for the gateway), and per-IP rate limits on `/api/v1/auth/` and the gateway. The OpenAI-compatible gateway is served under `/openai/`, the Anthropic Messages gateway (for Claude Code) under `/anthropic/`.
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
We all know theoretical performance benchmarks are kind of worthless, but as everyone does it I'll do the same -.- 

[`bench/gateway-bench.sh`](bench/README.md) measures `/openai/v1/chat/completions` with every accounting feature on: key authentication, model access, budget reservation against a key budget and a pooled team budget, key and team rate limits and concurrency caps, cost recording, and one `usage_events` and one `gateway_request_logs` row in PostgreSQL per request. The provider is a fake OpenAI server in both profiles, so neither shows what a real model adds.

**Production-like** (`PROFILE=production`): clients over TLS through the Docker image's `nginx.conf`, OxideChat calling the provider over TLS, replies that take 3.5 s (500 ms to the first token, then 150 tokens 20 ms apart), request bodies of 1 to 64 KiB, 250 users with 500 keys in 50 teams, 2,000,000 stored usage events and request logs. One 4-vCPU VM runs everything, latency in ms (p50 / p99):

| Rate | Reply | direct | OxideChat | Errors |
| :--- | :--- | ---: | ---: | ---: |
| 250 RPS | JSON | 3,503 / 3,507 | 3,506 / 3,520 | 0 |
| 250 RPS | stream | 3,743 / 3,790 | 4,646 / 5,749 | 0 |
| 500 RPS | JSON | 3,503 / 3,544 | 3,510 / 3,565 | 0 |

- **What one request costs:** OxideChat used 1.7 ms of CPU per JSON reply and 4.7 ms per streamed reply of 150 events, PostgreSQL 1.6 to 2.3 ms. Accounting was exact in every run.
- **Where this VM stops:** streamed replies above 250 RPS. At 250 RPS the machine was 3.7 of 4 cores busy, which is where the 0.9 s added to the streamed p50 comes from, and at 500 RPS the clients and the fake provider alone took 3.4 cores. Higher rates need the clients and the fake provider on other machines.
- **Memory:** about 140 MiB idle, plus about 0.1 MiB per open stream (0.2 MiB with 256 KiB request bodies) and 0.4 MiB per open JSON request. Details in [bench/README.md](bench/README.md#memory-per-open-request-4-vcpu-xeon-vm).
- **Limits of the shipped `nginx.conf`:** about 3,500 open requests (`worker_connections`; at 1,000 RPS of 3.5 s replies the rest got 502), and 120 gateway requests a minute per client address. Put the addresses of proxies in front of it into `TRUSTED_PROXIES`, or all users share that limit.

**Gateway overhead** (default profile): plain HTTP, one key, and a fake provider that answers at once, so the difference to `direct` is OxideChat's own latency. On the 4-vCPU VM it added about 0.9 ms at p50 and 1.6 ms at p99 at 1,000 RPS, and 4,000 RPS ran with no errors and all accounting stored as the load ended. Details in [bench/README.md](bench/README.md#overhead-profile-how-far-it-scales-4-vcpu-xeon-vm).

**Tuning:** `GATEWAY_CACHE_TTL_MS` (default `5000`, `0` to disable; local admin/user mutations invalidate immediately, changes made directly in the database apply after the TTL) and `DB_MAX_CONNECTIONS` (default `50`).

# Security
We review the merged PRs for performance and security every week, and the whole application every month with specialised AI models.
This is our best effort to keep the application safe and performant, in addition to the human effort we put in.
If you think you have found a vulnerability, please report it privately as described in [SECURITY.md](SECURITY.md), not in a public issue. For performance issues, raise a GitHub issue.

# Contribution
We welcome contributions under three conditions:
1. You adhere to the PR guidelines and the current code architecture.
2. Usability over feature bloat. We prioritize usability and production readiness, so new features are reviewed more strictly and may not be merged at all.
3. You know what you are doing. Vibecoded slop will be yeeted without further notice.

This does not mean that AI is not allowed, but please use it responsibly as a developer tool and not to achieve something you do not understand. 

# Enterprise
As you have probably seen, OxideChat is built as customizable as possible, no enterprise lock for removing/changing the branding, titles and logos, free to use SSO without enterprise license and even more. The separate `ee/` folder is reserved for enterprise code; everything outside it stays Apache 2.0.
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
    - And resulting from a coding competition: [intern3 chat](https://github.com/intern3-chat/intern3-chat)
- [OpenWeb UI](https://github.com/open-webui/open-webui)

# License

OxideChat is licensed under the [Apache License 2.0](LICENSE), except for the `ee/` directory, which has its own license (see [ee/README.md](ee/README.md)).

Third-party code and assets keep their own licenses, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). A running instance lists the packages of its web app at `/licenses.txt`, and the Docker image holds all license texts in `/app/licenses/`.

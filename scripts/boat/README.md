# Development on boat

Runs the whole dev environment on a [boat](https://boat.dev) sandbox instead of your machine: its own PostgreSQL, the backend, Nuxt with hot reload, and sample data from a real provider. One prepared sandbox is the base; every branch gets a copy of it.

| Port | Process | Service |
| --- | --- | --- |
| 8080 | Caddy: `/api`, `/openai`, `/anthropic` to the backend, the rest to Nuxt | `caddy` |
| 4301 | Backend (`cargo run`) | `oxidechat-backend` |
| 5174 | Nuxt dev server | `oxidechat-frontend` |
| 5432 | PostgreSQL 17 with pgvector (`postgres` / `postgres`) | Docker container `oxidechat-db` |

All ports listen on the sandbox's loopback address only. The services start on their own after a resume or fork.

## Prepare the base once

1. Give your boat environment this repository, and fill in the seed settings, which decide the provider and the models:

   ```bash
   cp scripts/boat/.env.example scripts/boat/.env
   boat env set-file <environment> OxideChat/scripts/boat/.env --from scripts/boat/.env
   ```

2. Create the sandbox and run the setup (about 10 minutes):

   ```bash
   boat new --name oxidechat-base --ttl 7200
   boat exec <id> --cwd OxideChat --timeout 0 "bash scripts/boat/setup.sh"
   ```

3. Save it with `boat snapshot <id> oxidechat-dev`. Where saved snapshots are not available, such as in boat's free trial, `boat stop <id>` and fork it instead.

The provider key is in the sandbox's files and database, and so in every copy. Do not make a share code of the snapshot.

## Work on a branch

```bash
boat new --from oxidechat-dev --ttl 7200          # or: boat fork <base-id> --ttl 7200 --wait
scripts/boat/sync.sh <id>                         # copies your local checkout to the sandbox, uncommitted work included
boat exec <id> --cwd OxideChat --timeout 0 "bash scripts/boat/setup.sh"
boat forward <id> --remote 8080                   # http://localhost:8080
```

Logins and a gateway API key are in `.data/boat-dev.json` on the sandbox. Edit locally and sync again after changes, or connect an editor to the sandbox and work there; a sync overwrites what you changed on the sandbox. `boat delete <id>` when you are done.

Claude Code works this way through the `boat-dev` skill when you mention boat. To make it the default for yourself, say so in `CLAUDE.local.md`, which is not committed: `I develop on boat, use the boat-dev skill to build, run and test.`

- Nuxt reloads on its own. After a backend change run `sudo systemctl restart oxidechat-backend`, which also compiles; run `cargo build` first to see compile errors.
- Logs: `journalctl -u oxidechat-backend -f`, `journalctl -u oxidechat-frontend -f`.
- `cargo test` works as usual, but its first build takes about 10 minutes on the `default` size and uses 7 of its 8 GB. `large` has 16 GB.
- Keep local port 8080: `BASE_URL` in `.env` names it, and sign-in redirects go there.
- Auto-stop counts from the start, not from your last activity: `boat extend <id> --hours 8`.

## When the schema changed

A branch that edits the initial migration does not start on an existing database. `bash scripts/boat/setup.sh --reset-db` drops it, migrates and seeds again. Everything you added by hand is lost.

To refresh the base, run `git fetch && git checkout --force --detach origin/master` on it, then the setup with `--reset-db`, and save the snapshot under the same name.

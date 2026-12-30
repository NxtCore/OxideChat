# Development on boat

You edit in a local worktree; a [boat](https://boat.dev) sandbox does everything that needs real CPU or RAM: builds, tests, type checks and the running app with its own PostgreSQL, the backend, SolidJS with hot reload, and sample data from a real provider. One prepared sandbox is the base; a branch gets a copy of it once it has something to build or run.

| Port | Process | Service |
| --- | --- | --- |
| 8080 | Caddy: `/api`, `/openai`, `/anthropic` to the backend, the rest to SolidJS | `caddy` |
| 4301 | Backend (`cargo run`) | `oxidechat-backend` |
| 5174 | SolidJS dev server | `oxidechat-frontend` |
| 5432 | PostgreSQL 17 with pgvector (`postgres` / `postgres`) | Docker container `oxidechat-db` |

All ports listen on the sandbox's loopback address only. The services start on their own after a resume or fork.

## Prepare the base once

1. Create an account at [boat.dev](https://boat.dev) (paid, with a trial that asks for a card; the `default` size on the smallest plan is enough). Install the CLI and sign in:

   ```bash
   curl -fsSL https://boat.dev/install | sh        # Windows, in PowerShell: irm https://boat.dev/install.ps1 | iex
   boat login
   ```

2. Copy `scripts/boat/.env.example` to `scripts/boat/.env` and fill in the key of your model provider. The file decides the provider and the models of the sample data.

3. Create the sandbox and run the setup (about 10 minutes). It needs neither a GitHub connection nor any settings in the boat dashboard:

   ```bash
   boat new --name oxidechat-base --ttl 7200
   boat exec <id> --timeout 300 "[ -d OxideChat ] || git clone https://github.com/NxtCore/OxideChat"
   boat scp scripts/boat/.env <id>:OxideChat/scripts/boat/.env
   boat exec <id> --cwd OxideChat --timeout 0 "bash scripts/boat/setup.sh"
   ```

4. Save it with `boat snapshot <id> oxidechat-dev`, then `boat stop <id>`. Where saved snapshots are not available, such as in boat's free trial, only stop it: it can be forked.

The provider key is in the sandbox's files and database, and so in every copy. Do not make a share code of the snapshot.

## Work on a branch

Create a worktree and edit, review and commit there. It needs no `.env`, dependencies or build:

```bash
git fetch origin
git worktree add .claude/worktrees/<name> -b <branch> origin/master
cd .claude/worktrees/<name>
```

When you first need to build, test or run something, copy the base and sync to it from inside the worktree:

```bash
boat new --from oxidechat-dev --ttl 7200          # or: boat fork <base-id> --ttl 7200 --wait
scripts/boat/sync.sh <id>                         # copies the worktree you are in to the sandbox, uncommitted work included
boat exec <id> --cwd OxideChat --timeout 0 "bash scripts/boat/setup.sh"
boat forward <id> --remote 8080                   # http://localhost:8080
```

Logins and a gateway API key are in `.data/boat-dev.json` on the sandbox. Sync again after local changes, and fix what a build or test reports in the worktree: a sync overwrites what changed on the sandbox. `boat stop <id>` when you pause; after the merge, `boat delete <id>` and `git worktree remove .claude/worktrees/<name>`.

Claude Code works this way through the `boat-dev` skill when you mention boat. To make it the default for yourself, say so in `CLAUDE.local.md`, which is not committed: `I develop on boat: use the boat-dev skill, edit in a local worktree, and build, run and test on the sandbox.`

- SolidJS reloads on its own. After a backend change run `sudo systemctl restart oxidechat-backend`, which also compiles; run `cargo build` first to see compile errors.
- Logs: `journalctl -u oxidechat-backend -f`, `journalctl -u oxidechat-frontend -f`.
- `cargo test` works as usual, but its first build takes about 10 minutes on the `default` size and uses 7 of its 8 GB. `large` has 16 GB.
- Keep local port 8080: `BASE_URL` in `.env` names it, and sign-in redirects go there.
- Auto-stop counts from the start, not from your last activity: `boat extend <id> --hours 8`.

## When the schema changed

New migrations run when the backend starts. A database that has a migration your branch lacks, or an earlier version of one, does not start: `bash scripts/boat/setup.sh --reset-db` drops it, migrates and seeds again. Everything you added by hand is lost.

To refresh the base, run `git fetch && git checkout --force --detach origin/master` on it, then the setup with `--reset-db`, and save the snapshot under the same name.

---
name: boat-dev
description: Edits OxideChat in a local worktree and syncs it to a boat.dev cloud sandbox for everything that needs real CPU or RAM (builds, tests, dev servers). Use when the user mentions boat, or when their own instructions (CLAUDE.local.md or user-level ones) say they develop on boat.
---

# Develop on boat

The code lives in a local worktree, and the sandbox is the remote CPU for it:

- **Local**: reading, searching, editing, `cargo fmt`, and all of git, including diffs, reviews, commits and pushes.
- **Sandbox**: whatever needs real CPU or RAM: `cargo build`, `clippy` and `test`, `bun install`, type checks, Playwright, the database and the dev servers.

Every branch has one worktree and at most one sandbox, a fork of the user's base. `scripts/boat/README.md` describes how the base is built, the ports and the logins.

If `boat list` fails, the CLI is missing or signed out (on Windows it is in `~/.ascii/bin`): give the user the commands of step 1 of "Prepare the base once" in the README.

## 1. Edit in a worktree

Use the worktree the session started in, or the one the branch already has (`git worktree list`). Otherwise create one, because other sessions share the main checkout:

```bash
git fetch origin
git worktree add .claude/worktrees/<name> -b <branch> origin/master
```

It needs no `.env`, dependencies or build, because nothing runs in it.

## 2. Get the branch's sandbox

Do this when the first command for the sandbox comes up. A change that needs none, such as documentation, goes without a sandbox.

```bash
boat list --all --label branch=<branch> --json
```

- One is listed: `boat resume <id>` if it is stopped.
- None: find the base with `boat snapshots` (`oxidechat-dev`) or `boat list --all` (named `oxidechat-base`), then copy it:

  ```bash
  boat new --from oxidechat-dev --ttl 7200 --label branch=<branch> --json
  boat fork <base-id> --wait --ttl 7200 --label branch=<branch> --json
  ```

- No base either: the user is new to boat. Walk them through "Prepare the base once" in the README. The account, `boat login` and filling in `scripts/boat/.env` are theirs to do, so the provider key stays out of the chat; the rest is yours. Then go on with the copy.

Leave the base itself alone: it is the user's template, and it is not yours to sync to, reset or delete.

Done when `boat exec <id> "curl -fs localhost:8080/api/v1/health"` succeeds, about 1.5 minutes after the copy.

## 3. Sync and build

Before every sandbox command that should see new edits, from inside the worktree (the script syncs the checkout you are in, uncommitted work included):

```bash
scripts/boat/sync.sh <id>
boat exec <id> --cwd OxideChat --timeout 0 "cargo build && sudo systemctl restart oxidechat-backend"
```

- Only frontend files changed: the sync is enough, the dev server reloads.
- Dependencies changed, or the first sync of a branch: run `bash scripts/boat/setup.sh` on the sandbox instead of the build.
- `src` or `migrations` disagree with the database (`VersionMismatch`, `VersionMissing`, unknown columns): run `bash scripts/boat/setup.sh --reset-db`. It deletes everything the user added by hand in that sandbox, so ask when the sandbox is not one you created in this task.

Fix what a build or test reports in the worktree and sync again: a sync overwrites the sandbox's checkout. Files a command generated there, such as `legacy/types/generated/` or `Cargo.lock`, are lost unless you copy them back first with `boat scp <id>:OxideChat/<path> <path>`.

## 4. Verify

Run these with `boat exec <id> --cwd OxideChat --timeout 0 "..."`:

- `cargo clippy --all-targets -- -D warnings`
- `cargo test <filter>`. The first test build takes about 10 minutes and nearly fills 8 GB, so run one Cargo command at a time.
- Playwright, against its own database: `cd e2e && bun install --frozen-lockfile && bunx playwright install chromium && E2E_PG_PORT=5432 E2E_PG_USER=postgres E2E_PG_PASSWORD=postgres bunx playwright test <spec>`

Backend and frontend logs: `sudo journalctl -u oxidechat-backend -n 50 --no-pager`, and the same for `oxidechat-frontend`.

To look at the app, keep `boat forward <id> --remote 8080` running in the background and open `http://localhost:8080`. The local port must stay 8080, so only one sandbox can be forwarded at a time.

## 5. Finish

- The sandbox stops by itself at its deadline, even in the middle of a command: `boat extend <id> --hours 2` before long runs.
- When the work is done, `boat stop <id>` and give the user the sandbox id with the `boat resume` and `boat forward` commands to look at it.
- Delete a sandbox, and remove the worktree you created for it, when its branch is merged or the user says so. Delete only sandboxes with the `branch` label.

---
name: boat-dev
description: Builds, runs and tests OxideChat on a boat.dev cloud sandbox instead of this machine. Use when the user mentions boat, or when their own instructions (CLAUDE.local.md or user-level ones) say they develop on boat.
---

# Develop on boat

Edit in the local checkout with your normal tools; it is the source of truth. The sandbox only builds, runs and tests what you sync to it. Every branch has one sandbox, a fork of the user's base. `scripts/boat/README.md` describes how the base is built, the ports and the logins.

If `boat list` fails, the CLI is missing or signed out (on Windows it is in `~/.ascii/bin`): give the user the commands of step 1 of "Prepare the base once" in the README.

## 1. Get the branch's sandbox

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

## 2. Sync and build

After every round of edits:

```bash
scripts/boat/sync.sh <id>
boat exec <id> --cwd OxideChat --timeout 0 "cargo build && sudo systemctl restart oxidechat-backend"
```

- Only frontend files changed: the sync is enough, Nuxt reloads.
- Dependencies changed, or the first sync of a branch: run `bash scripts/boat/setup.sh` on the sandbox instead of the build.
- `src` or `migrations` disagree with the database (`VersionMismatch`, `VersionMissing`, unknown columns): run `bash scripts/boat/setup.sh --reset-db`. It deletes everything the user added by hand in that sandbox, so ask when the sandbox is not one you created in this task.

A sync overwrites the sandbox's checkout. Files a command generated there, such as `frontend/types/generated/` or `Cargo.lock`, are lost unless you copy them back first with `boat scp <id>:OxideChat/<path> <path>`.

## 3. Verify

Run these with `boat exec <id> --cwd OxideChat --timeout 0 "..."`:

- `cargo clippy --all-targets -- -D warnings`
- `cargo test <filter>`. The first test build takes about 10 minutes and nearly fills 8 GB, so run one Cargo command at a time.
- Playwright, against its own database: `cd e2e && bun install --frozen-lockfile && bunx playwright install chromium && E2E_PG_PORT=5432 E2E_PG_USER=postgres E2E_PG_PASSWORD=postgres bunx playwright test <spec>`

Backend and frontend logs: `sudo journalctl -u oxidechat-backend -n 50 --no-pager`, and the same for `oxidechat-frontend`.

To look at the app, keep `boat forward <id> --remote 8080` running in the background and open `http://localhost:8080`. The local port must stay 8080, so only one sandbox can be forwarded at a time.

## 4. Finish

- The sandbox stops by itself at its deadline, even in the middle of a command: `boat extend <id> --hours 2` before long runs.
- When the work is done, `boat stop <id>` and give the user the sandbox id with the `boat resume` and `boat forward` commands to look at it.
- Delete a sandbox when its branch is merged or the user says so. Delete only sandboxes with the `branch` label.

# AGENTS.md

This file holds the rules that apply to every change. Details of one area live in its topic file.

## Topic files

Before you change code in an area, read its topic file: it holds the behaviour, limits and reasons the code does not show. Read every file whose row matches.

| Before you change | Read |
| --- | --- |
| Request/response types, database rows or SQL in `src/types/` | `src/types/AGENTS.md` |
| Budgets, usage events, cost recording (`src/types/budgets/`, `src/types/usage/`) | `docs/agents/budgets-usage.md` |
| Guard rules, flows, conversation hashes (`src/types/guard/`, `src/types/flow/`, `src/types/conversation.rs`, `/settings/guardrails`) | `docs/agents/guardrails.md` |
| The gateway, API keys, rate limits, gateway models, request logs (`src/types/gateway/`, `src/types/gateway_models/`, `src/types/request_logs/`, `src/routes/gateway/`) | `docs/agents/gateway.md` |
| Web chat turns, titles, stop, regenerate, subagents, branching, files, attachments, images (`src/types/chat/`, `src/types/files.rs`, `src/utils/images.rs`) | `docs/agents/chat.md` |
| Tools, MCP servers and their OAuth sign-in (`src/types/tools/`, `src/utils/tools/`) | `docs/agents/tools-mcp.md` |
| Model prices, price overrides, reported cost, regional prices (`src/types/models/pricing.rs`, `ModelPricing`) | `docs/agents/pricing.md` |
| Providers, protocols, cloud credentials, upstream routing (`src/types/providers/`, `src/types/provider_routing/`, `ai::build_engine`, `/settings/providers`) | `docs/agents/providers.md` |
| Provider status pages, notices above the composer (`src/types/provider_status/`, `src/types/notices/`) | `docs/agents/status-notices.md` |
| Knowledge bases, retrieval, ingest, OCR, vector stores (`src/types/rag/`, `src/utils/extract.rs`, `/settings/knowledge`) | `docs/agents/knowledge.md` |
| Presets, levels, arenas (`src/types/presets/`, `chat/runner/arena.rs`) | `docs/agents/presets.md` |
| Anything assigned to users, teams, roles or keys (`src/types/assignments/`, `src/types/assignments.rs`) | `docs/agents/assignments.md` |
| Teams, roles, permissions, users, sessions, sign-in providers, SCIM, outbound requests (`src/types/teams/`, `src/types/roles/`, `src/types/user/`, `src/types/oauth/`, `src/types/scim/`, `src/utils/outbound.rs`) | `docs/agents/users-access.md` |
| Settings or Developer pages, themes, CSP, model pickers, forms (`frontend/`) | `docs/agents/frontend.md` |
| Composer, message rendering, interactive UI, easter eggs (`frontend/components/chat/`, `legacy/utils/interactiveUi/`) | `docs/agents/frontend-chat.md` |
| Images page, image runs, SVG cleaning and editing (`src/types/images/`, `frontend/pages/images/`, `frontend/components/images/`, `legacy/utils/svgEdit.ts`) | `docs/agents/images.md` |
| The configuration file, its schema and `oxidechat config` (`src/types/config_file/`); fields and limits of settings, providers, sign-in, roles, teams, budgets, models, the gateway, tools, MCP servers, knowledge, presets, guardrails, notices and translations, which it covers | `docs/agents/config-file.md` |
| Docker image, `nginx.conf`, `serve_http`, sqlx version, gateway benchmark (`bench/`), boat dev sandboxes (`scripts/boat/`) | `docs/agents/operations.md` |

Topic files name each other's entries without a path; find one with `grep -rn "<name>" docs/agents`.

## Rules across areas

- Every paid upstream request reserves budget through `BudgetLedger` first, never through a check of its own.
- Requests to an address an admin or user entered go through `src/utils/outbound.rs`, which checks the host and pins it.
- Things assigned to users, teams, roles or keys use the shared assignment routes and `SettingsAssignmentPicker`, never their own.
- Admin changes write their audit row with `AuditLog::write` in the same transaction.
- New hints above the composer are notices, not banners of their own.
- An update that changes the origin of a provider's `base_url`, a sign-in provider's token endpoint, an MCP server's or an HTTP tool's `url` must supply the secret again or receive `ErrorCode::SecretRequiredForNewHost`. `Provider::patch_system` calls `ProviderCredentials::redirects_secrets` on the locked row before reusing a key or headers. Other checks include `OAuthProvider::redirects_secret` and `encryption::config_redirects_secrets`. Apply the same rule wherever a secret is stored with an address.

## Performance Guidelines

- Avoid unnecessary `clone()` calls - prefer borrowing with `&T` or `&mut T`
- Use `&str` instead of `String` in function parameters unless ownership is required
- Only clone `Arc<T>` when spawning new tasks - Arc cloning is cheap but still unnecessary if not spawning
- `PgPool` is already Arc-based internally - never clone it, just use `&pool`
- Preallocate `Vec` capacity with `Vec::with_capacity(n)` when size is known
- Use iterator adapters (`.map()`, `.filter()`, etc.) instead of manual loops where possible
- Prefer `&[T]` over `&Vec<T>` in function parameters
- Use `Cow<str>` when you might need to own or borrow strings conditionally
- Avoid `to_string()` and `to_owned()` unless actually transferring ownership
- Use `query_as` or `query_as!` for type-safe database queries
- Batch database operations - avoid N+1 queries by using `ANY($1)` or `IN` clauses
- Use database transactions for multi-step operations that must be atomic
- Return `Result<T, E>` instead of unwrapping - never panic in production code
- Use `async move` blocks only when necessary - prefer borrowing in async functions
- Do not introduce `Mutex` synchronization; use ownership, channels, atomics, or lock-free primitives instead

## Architecture

- `src/main.rs` - Application entry point, sets up Axum server and database pool
- `src/i18n.rs` - Global i18n translation service (singleton pattern); `load_current_user` runs each request in the user's language (`user_preferences.language`, else the installation default), which `translate` and `Language::current()` read, so `/base` returns that language and `default_language`
- `src/jobs.rs` - Background job scheduler using tokio tasks
- `src/types/` - Shared request/response DTOs and domain types
- `src/tests/` - Unit tests organized by module (e.g., `i18n.rs`, `base.rs`)
- `src/routes/` - HTTP route handlers (handlers only, no type definitions)
    - Handlers take `auth: AuthUser` (`src/types/auth_user.rs`, reads the session user from `RequestContext`; missing user is 401), call `auth.require(&state.db, PERMISSION).await?` (a database failure is a 500, never a 403) and return `Result<Response, AppError>`
    - `AppError` (`src/types/error.rs`) renders the standard JSON error and logs 5xx through `tracing`; use `?` on `sqlx::Error`, `ErrorCode` (`Err(ErrorCode::NotFound.into())`, `.ok_or(ErrorCode::NotFound)?`) and the gateway error enums, `AppError::unique_or(e, ErrorCode::AlreadyExists)` for unique violations, `is_unique_violation` instead of matching error text, and `json_ok(body)` for 200 responses; never `eprintln!`
    - `src/routes/admin/mod.rs` and `src/routes/public/mod.rs` each expose a `router()` that `src/routes/mod.rs` merges; `get_current_user` lives in `src/utils/auth.rs`
- `src/types/page.rs` - `PageQuery` (`page`, `size`) and `Page<T>` (`has_more`, `items`) for paginated endpoints
- `src/config.rs` - `Config::apply_update` stores admin settings (flags, default model, language, default theme, instance name and icon) in one transaction; `default_starters` is tri-state in `/api/v1/base` and the admin PATCH (`null` = the localized built-in starters, `[]` = none and the default, a list = custom starters, normalized by `normalize_starters` in `src/types/presets/validate.rs`, which preset validation shares); the instance icon is an uploaded image whose ID is stored in config and served by `/api/v1/files/{id}`, which skips the session check for that one image (PNG, JPEG, GIF or WebP only, checked against the bytes), `/api/v1/base` returns it as `instance: {name, icon_id}`, and the frontend reads it through `store.appName` / `store.appIcon`
    - `registration: {enabled}` (in `/api/v1/base` and the admin PATCH, off by default) turns local sign-up with email and password on or off; `POST /api/v1/auth/register` answers `RegistrationDisabled` (403) when it is off, and sign-in providers keep their own `allow_registration`
- `src/types/audit.rs` holds `AuditLog` (`LogEvent`, `EntityType`, fire-and-forget `AuditLog::log`; `crate::logging` re-exports them) and `AuditLog::write`, which writes an audit row in the caller's transaction and always redacts its metadata
- `migrations/` - SQLx database migrations
- `JobState` struct contains shared application state (database pool)
- Wrap `JobState` in `Arc<JobState>` for sharing across async tasks
- Job scheduler spawns independent tokio tasks for each scheduled job
- Each job is a function returning `JobFuture` (pinned boxed future)
- Jobs share state via `Arc<JobState>` - clone the Arc when spawning, not the pool

## Code Organization

### Types Module (`src/types/`)

- All request/response structs live in `src/types/`, not in route files
- Organized by domain: `i18n.rs`, `base.rs`, etc.
- `src/types/mod.rs` re-exports all types for easy importing: `use crate::types::*;`
- Each file uses section comments for clarity:
    - Request Types (structs with `Deserialize`)
    - Response Types (structs with `Serialize`)
    - Internal Types (DB row structs, helper functions)
- Group related fields of a request or response into a nested object instead of prefixing flat field names: `instance: {name, icon_id}`, not `instance_name` and `instance_icon_id`; requests use the same shape as the response they update

### Tests Module (`src/tests/`)

- Unit tests live in `src/tests/`, not inline in route files
- One test file per module: `i18n.rs`, `base.rs`
- Use `#[cfg(test)]` wrapper for all test code
- Group related tests in submodules: `mod types { ... }`
- Import types via `crate::types::*`

### Route Files (`src/routes/`)

- Contain only handler functions, no struct definitions
- Import types from `crate::types::{...}`
- Keep handlers thin: validate → delegate → respond
- ABSOLUTLY NO direct database access in route files, all database access is handled via the data/types model

### Data Model Pattern

* **Structure:** Locate domain models and their `impl` blocks in `src/types/` (e.g., `user.rs`).
* **Logic:** Use associated functions (`::`) for queries/constructors and instance methods (`.`) for operations on specific records.
* **State:** Pass `&PgPool` explicitly as a parameter; never rely on global database state.
* **Mapping:** Implement `to_response` methods within the model to handle DTO transformations.
* **Encapsulation:** Keep all SQL logic and business rules for a type within its dedicated file.

## Code Quality

- Clippy lints are enforced: `correctness` and `suspicious` are denied, `perf` and `style` are warnings
- Cognitive complexity threshold: 15
- Max function arguments: 5 (use structs for more)
- Max function lines: 100
- Document public APIs with `///` doc comments
- Include `# Errors` and `# Panics` sections in documentation where applicable
- Use `#[must_use]` for functions whose return value should not be ignored
- Prefer explicit types over `_` in public APIs
- Use `thiserror` or similar for custom error types
- Do not use static strings, use the i18n system instead

## Testing

- Use `#[sqlx::test]` for database tests - provides isolated test database
- Use `#[tokio::test]` for async tests
- Tests live in `src/tests/` with one file per module
- Group related tests in submodules: `mod types { }`, `mod handlers { }`
- Clean up test data or use transactions that rollback
- Test error cases, not just happy paths
- Use `Result<(), Error>` return type in tests for cleaner error propagation
- Frontend DTO types and permission names are generated into `legacy/types/generated/` (committed, CI-checked): derive `#[cfg_attr(test, derive(ts_rs::TS))]` on the Rust type, add it to `src/tests/bindings.rs`, and regenerate with `cargo test generate_frontend_types`
- UI end-to-end tests live in `e2e/` (Playwright, run with Bun) against the real backend, an isolated `oxidechat_e2e` database and a real LLM provider with a cheap model (configured in `e2e/.env`; without a key it falls back to a local stand-in); see `e2e/README.md`
- New UI features get an e2e spec; locate elements through the `t()` fixture (translations) or `data-testid`, never hardcoded English text

## Frontend

- `frontend/` is the app: one set of pages, drawn by SolidJS in the browser and by NSH in the native apps. New features and fixes go here
- The Nuxt app in `legacy/` (its `.vue` files, and the stores and composables that `frontend/` has its own version of) is frozen: do not port changes to it. The rest of `legacy/` is live, because `frontend/` imports its types, helpers, CSS and assets
- Use Tailwind classes for styling
- Use `useMainStore()` for global state management
- Shared data (chat models, tools and MCP servers, the user's budget, developer teams and keys) is loaded once and served from its store; remounts and navigation must not refetch it. A successful write through `$customFetch` marks the affected cache stale (`STALE_AFTER_WRITE` in `legacy/utils/fetchHooks.ts`), and the next consumer reloads it; `ensure*` loaders go through `inflight` (`legacy/utils/inflight.ts`) so callers in the same tick share one request; `/users/@me` already carries preferences including `effective_default_model_key`. `e2e/tests/request-audit.spec.ts` fails on duplicate or needless refetches
- Use the Shadcn components from `frontend/ui`, prefixed with `Shad`, e.g., `ShadButton` or `ShadSelect`, and import them explicitly
- Use the store.getTranslation() function for translations, always use them, no static strings
- Use customizable Tailwind classes like bg-primary, text-primary, etc. and not use fixed colors

## Important Notes

- Always use parameterized queries (`$1`, `$2`) to prevent SQL injection
- Never use `unwrap()` or `expect()` in production code paths
- Job scheduler runs indefinitely - ensure jobs handle errors gracefully
- Database URL must be set in `.env` file as `DATABASE_URL`
- Migrations run automatically on startup
- Keep the code as simple as possible so beginners can also understand it
- Do not add comments to the code itself
- When writing axum routes, please use the response "module" to create responses
- NO SQL statements in route handlers, please add a function to the specific type's module for database operations (check if a smilar function already exists)

## Local Development

- Never edit a released migration, including `migrations/20251226000000_initial_schema.sql`: sqlx compares checksums, so every existing installation would refuse to start. Schema changes, translations and data fixes go into a new file `migrations/<timestamp>_<what_it_does>.sql` that also works on a database with data
- Omniference is a major part of the application; developers may point Cargo at a local checkout with a patch override in `.cargo/config.toml`
- A local reverse proxy must forward `/api`, `/openai` and `/anthropic` to the backend, as `nginx.conf` does; otherwise gateway clients get a 404 from the web app

## Branches and Pull Requests

- Name branches, PR titles and PR descriptions as described in `CONTRIBUTING.md`; PR titles look like `[FEAT] - Add key expiry reminders`, and PRs are squash-merged, so the PR title becomes the commit subject on `master`

## Updating This Document

- Describe a new or changed behaviour in the topic file of its area, and only what the code does not show: reasons, limits, contracts between parts and pitfalls. Replace what your change makes wrong instead of adding a line next to it.
- Add a topic file, with a row in the table above, when an area has none.
- Add a rule to this file only when it applies to changes in most areas. CI refuses this file above 16 KiB and topic files without a row.

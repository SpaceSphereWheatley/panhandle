# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository. It holds rules and pointers only. The full how-and-why for every feature is in **`docs/architecture-notes.md` → "Feature reference"**: read the part for the area you're changing before changing it.

If a change affects anything described here, update this file (and the matching part of `docs/architecture-notes.md`) in the same PR.

## Model usage

- Default session model: **Sonnet**. Switch to **Opus** (or use `opusplan`) for: auth, permissions or multi-tenant scoping (`list_id`, admin/owner, connector tokens); migrations (they hit the production DB, which previews share); the MCP/OAuth connector; push/crypto code; bugs that cross frontend↔Worker or survived one fix attempt.
- If you are running on a smaller model and the task falls in that list, say so and suggest switching before you proceed.
- For broad read-only searches across many files, delegate to the `code-search` agent (`.claude/agents/code-search.md`, Haiku). Do small, targeted reads and all edits yourself: a subagent starts cold and re-reads context, so it is not cheaper for small jobs.

## Project

Panhandle: a shared shopping list + meal planner + storage-box inventory PWA for a household (1–10 people), entirely on Cloudflare (Pages + Worker + D1). App: https://shop.panhandle.app. Marketing page: https://panhandle.app. Both the Pages project and the Worker auto-deploy from `main` via Cloudflare's Git integration (no GitHub Actions deploy). Every merge to `main` is live within a minute.

## Code map

- **`worker/index.js`**: the entire backend in one file, on purpose. Don't split it into modules. Only exception: `worker/mcp.js` (claude.ai connector protocol adapter, no SQL/business logic, imported one-way; `index.js` passes it its dependencies).
- **`src/`, `app.html`, `vite.config.js`**: Vite + React frontend. Tabs live in `src/tabs/` (Shopping, Meals, Storage, Settings). The Vite entry is `app.html`, not `index.html`, so it doesn't collide with `public/index.html`.
- **`public/`**: copied verbatim, no build step: landing page `index.html`, `changelog.html`, `privacy.html`, `sw.js` (service worker; `CACHE_NAME` placeholder is stamped by `scripts/stamp-sw-cache.mjs`), manifest, icons.
- **`shared/`**: imported by both Worker and frontend: `version.js`, `categories.js`, `errorCodes.js`, `planHistory.js`.
- **`migrations/`**: numbered D1 SQL files, applied by hand (see below).
- **`android/`**: TWA wrapper for Google Play. Only needs a rebuild for native-shell changes. See `docs/android-publishing.md`.
- Settings tab: `AppShell.jsx` owns the path stack, `SettingsTab.jsx` routes to `src/components/settings/subpages/`, and `src/lib/settingsNav.js` is the single source for subpage titles (row label and header both go through `settingsTitleKey`).

## Backend rules (worker/index.js)

- **Routing** is a dispatch table: `PUBLIC_ROUTES` and `AUTHENTICATED_ROUTES`, matched by `matchRoute()`. Patterns must be `^…$`-anchored. The single auth check sits right after `// ===== AUTH REQUIRED BELOW =====`. Handlers are top-level `async function handleXxx(ctx, ...params)`.
- **Adding a public route or a connector route is a security decision.** `tests/worker-unit.test.mjs` pins the exact contents of `PUBLIC_ROUTES` and `CONNECTOR_ROUTES`. Update the test deliberately; never loosen it to make it pass.
- **Errors**: always `err(code, status, …)` / `authedErr(…)`, never a raw `error: "..."` literal. To add a code: add it with its English text to `shared/errorCodes.js` and add `error.<CODE>` to `src/lib/i18n/dictionaries/nb.js`. Never rename or reuse a code (deployed clients map old ones). Clients show errors via `apiErrorMessage(res, t)`, never `res.error`.
- **Free text**: every new free-typed field gets its cap from `TEXT_LIMITS` and is checked with `textTooLong` (reject, don't truncate) or `sanitizeStringArray`. Never `JSON.stringify` a request body field straight into a column.
- **Tenancy**: all data is scoped by the caller's `list_id` server-side. `list_id`, `is_admin` and `is_owner` are **never** accepted as request input. Any change to a user's flags or `list_id` bumps their `token_version`.
- **New per-list table** → add it to both list-deletion cascades (`DELETE /account` and `DELETE /admin/users/{u}`, last-owner paths). **New column holding a username by value** → add it to `renameUsername`. Device credentials (`push_subscriptions`) are also cleaned up when a member is removed.
- **Superadmins** come only from the `SUPERADMIN_USERNAMES` env var and can never be deleted through the API (not by another superadmin, not by themselves).
- **Crypto**: PBKDF2, JWT and RSA verification are hand-rolled on Web Crypto. The only crypto libraries are `@pushforge/builder` (Web Push encryption) and `@cloudflare/workers-oauth-provider` (OAuth). Don't add another without a strong reason.
- **workerd entry exports**: every named export of `worker/index.js` is treated as an entrypoint, so don't export a bare string or number. Group constants on an exported object (like `CONNECTOR_TOKEN`, `SHOPPING_TRIP`).
- **Connector tokens** (`aud: "mcp"`) are restricted to `CONNECTOR_ROUTES`, need the `write` scope for non-GET, and never receive `X-Refresh-Token`. Consent and connected-app management routes must stay out of `CONNECTOR_ROUTES`.
- **Time**: server-side dates and reminders use Europe/Oslo via `osloLocalDateParts`/`addDaysIso`. Cron-driven checks take `now` as a parameter so tests can drive them.
- **Server-generated push text is Norwegian** (the device's UI language isn't known server-side).
- **Security headers**: CSP is deliberately `Content-Security-Policy-Report-Only`, and a test asserts that. Making it enforcing is a deliberate test edit. If the app starts loading a new origin, add it to the allowlist and the test.
- **D1 read budget**: the frontend polls `/list` and `/plan` every 7s. An expensive query on that poll exhausted D1's free-tier 5M daily reads once (every request then failed until midnight UTC). Think about rows read per tick before adding anything to a poll.
- **Catalogue seed**: to add a common item, edit `COMMON_ITEMS` and deploy. The cron syncs it to every list (`checkCatalogueSync`). The 710 names must match across `COMMON_ITEMS`, `src/lib/i18n/itemNames.js` and `itemIcons.js`'s `MAP` (tested).

## Frontend rules

- **i18n: never translate a value that is also a key.** Canonical stored values (catalogue item names, `CATEGORIES`, `"Other"`, meal ingredients) stay English. Translate only for display via `translateItemName` / `translateCategoryName` / `matchCatalogue(…, lang)`. A `<select>` over canonical values needs explicit `value={canonical}`. Never keep a rendered sentence in state; store a code and call `t()` at render. Use `dateLocale(lang)`, never a hardcoded locale tag. Every key must exist in both `en.js` and `nb.js` (a test fails on drift). Meal names and free-typed ingredients are never translated.
- **Layout**: the desktop breakpoint number exists only in `src/lib/layoutMode.js`, so don't write `@media (min-width: …)` for it. Dimensions are CSS custom properties in `src/design-system/tokens/layout.css`; structural switches go through `useIsDesktop()`. Phone values live in bare `:root` and desktop values under `[data-layout="desktop"]`; never invert that. `--nav-rail-width` must carry a unit (`0px`). The rail offset is `padding-left` on `#app`, never a transform (a transform on a pane ancestor breaks `position: fixed` children). Don't edit the `@media (min-width: 700px)` block; override it.
- **Framer Motion `layout` nodes**: never put a conditional key in `style` (e.g. a `boxShadow` that comes and goes). Framer keeps the last value after the key disappears. Use a separate overlay element instead.
- **Gestures**: row tap means *toggle bought* on Shopping and *open editor* on Meals/Storage (intentional). Long-press (`useLongPress`) opens the editor everywhere. Don't add new swipe gestures or a shared swipe abstraction. A gesture hook's pointer handlers must compose with `Card`'s own handlers, not replace them.
- **Haptics**: call `haptic()` on every write action, at the moment the action starts (optimistic).
- **Modals**: `src/components/Modal.jsx` is the only `Sheet` consumer. A list modal closes with an X by its title. In a form modal, removal actions go below Cancel/Save after `.modal-divider` (`ghost` if undoable, `danger-ghost` if permanent). Put `data-autofocus` only on the primary field of a *create* flow. Mark tappable cards that open a sheet with `data-expand-origin`. `Button`'s primary variant pulses; pass `pulse={false}` when it isn't a confirm.
- **Animation**: always respect `useMotionConfig().shouldAnimate`.
- **Suggestion tiles** are just the name on a stock-colored tint. Don't re-add badges, shape marks, dashed outlines or a legend (tried; read as crowded).
- **Storage scans** go straight to the box editor with nothing rendered in between (see the Storage module notes before touching `QrScanModal`, `StorageTab.openBoxByNumber` or `AppShell`'s initial tab).
- **Print CSS** for box labels (`.storage-print-labels`) was tuned against real Chromium PDF output. Read the comment block in `index.css` before changing it.
- **Offline writes**: shopping writes queue in `src/lib/writeQueue.js` on *network* failure only. New "while shopping" writes should go through the queue; others stay online-only.
- **Per-device settings** (theme, layout override, storage tab, qty-swipe, haptics, onboarding, reminder prefs) use the localStorage + `CustomEvent` + subscribe pattern of `src/lib/designIntensity.js`. Household settings go to the server.

## Versioning and changelog

- One version: `VERSION` in `shared/version.js`. MINOR = new user-facing capability or completed phase; PATCH = fixes/tweaks; MAJOR = breaking only (auto-opens the changelog for returning users).
- Edit the root `CHANGELOG.md` (copied to `public/` at build time). **The first sentence of each bullet must be a plain-language summary for users**, since only that sentence is shown in the app. Technical detail follows in later sentences.
- **Bump `VERSION` + add a changelog entry if, and only if, the built output changes**: `src/`, `public/`, `app.html`, `worker/`, `shared/`, `migrations/`, `package.json`/lockfile, `vite.config.js`, build-time scripts. Docs, `TODO.md`/`Todo_done.md`, `CLAUDE.md`, `README.md`, tests, `.github/` and dev-only scripts get **no** bump and **no** changelog entry.

## Workflow conventions

- "Finish up" means: sync with `main`, push, open a PR, wait for checks, then merge, without asking at each step.
- There is no human reviewer. Pre-merge signals are: CI, the Cloudflare deploy-preview comment plus a click-through of the preview, and a Copilot review only if the user asks for one.
- **Never merge on red CI.** Cloudflare deploys on merge regardless of CI, so nothing else stops a broken merge. Lint, secret-scan, migration-numbering, unit tests, and (when triggered) the integration job must be green.
- Merge with a **merge commit** (`merge_method=merge`), not squash/rebase.
- Every PR description starts with one plain-English sentence for a non-developer, above the technical `## Summary` / `## Test plan`.
- Never write a bare `#123` for a TODO item in commits/PRs/comments (GitHub autolinks it). Write `TODO-123`.

## Testing

- New pure-logic functions (worker helpers, `src/lib/*`) and new auth/permission-sensitive endpoints get a test in the same PR, written after the behavior works. UI changes are validated by preview click-through instead.
- Commands: `npm test` (frontend), `node --test tests/worker-unit.test.mjs` (backend pure functions), `node tests/<file>.test.mjs` or `npm run test:integration` (real Worker + local D1 via `wrangler dev`; each file gets its own isolated D1).
- The integration suite runs in CI (`.github/workflows/integration.yml`, ~6 min) only on PRs touching `worker/`, `tests/`, `shared/`, `migrations/` or `wrangler.toml`. Don't merge an auth/permission change with it red.
- If integration tests can't run in-session and CI didn't cover the change, verify auth/permission changes on the deploy preview with throwaway accounts. **The preview uses the production DB**, so use obviously fake credentials and delete the accounts afterwards. For cross-tenant checks, register two households and confirm each gets `403`/`404` on the other's data.
- `npm install && npm run build` works in-session to validate a build; `npm run dev` serves `/app.html`.

## Databases and migrations

- There is **one** D1 database. Production *and every branch/commit preview* bind it (`preview_database_id` only affects `wrangler dev`). Preview click-testing writes real production rows.
- Cloudflare's Git integration never applies migrations. They are applied by hand, so for a short window old code runs against the new schema (and the preview runs new code against the old one).
- **Migrations must be expand/contract**: only `ADD COLUMN` / `CREATE TABLE` / `CREATE INDEX`; new columns nullable or with a `DEFAULT`; to remove or rename, add-and-adopt in one release and drop in a later one once no deployed code reads it. A *subtractive* migration must be applied **after** its code deploy, not before.
- **Applying one** (no local wrangler or API token in sessions):
  1. Add `migrations/00NN_name.sql` (sequential numbering is checked in CI).
  2. Run it on production with `mcp__Cloudflare_Developer_Platform__d1_database_query`, then `INSERT INTO d1_migrations (name, applied_at) VALUES ('00NN_name.sql', datetime('now'));`. Doing this before the merge is safe for additive migrations and lets the preview be tested against it.
  3. **Reconcile every time**: `SELECT name FROM d1_migrations ORDER BY name` must equal the files in `migrations/`. Fix any missing, typo'd or duplicate row before moving on.
  4. Verify on the preview, then merge.

## Deployment and rollback

- Runtime secrets live in the Worker dashboard, never in the repo: `JWT_SECRET`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`, `FEEDBACK_EMAIL`, `SUPERADMIN_USERNAMES`, `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`. Non-secret config is in `wrangler.toml` `[vars]` (`APP_ORIGIN`, `EMAIL_FROM_ADDRESS`). The 15-minute cron in `wrangler.toml` deploys with the Worker.
- Host redirects (`panhandle.app/app.html` → subdomain, `shop.panhandle.app/app.html` → `/`, legacy `shopping.mohibb.com` → `panhandle.app`) are each gated on one exact hostname so previews are never redirected. Keep that when adding redirects.
- **Rollback**: for code, `git revert` on `main` and merge (or roll back in the Cloudflare dashboard as a stop-gap). For a migration, write a new compensating migration; never edit an applied one. Usually reverting the code is enough and the extra schema can stay unused.

# AGENTS.md

Instructions for every coding agent working in this repository (Claude Code, Codex, Cursor, …).

**Two documents apply to every task: `.ai/philosophy.md` and `.ai/working-rules.md`.** They are
normally loaded for you at session start. If their text is not in your context, read both before
you start.

## What this is

DTH Character Studio: a declarative tool for the **DazToHue** (Daz Studio → Houdini → Unreal)
workflow. From one character definition it generates **both** sides of a Range of Motion (ROM):
a Daz Studio apply-script (`.dsa`) and the Houdini **PoseAsset** import CSV. Ships as a Tauri 2
desktop app on **Windows and macOS** (Apple Silicon, every release) — but the automation that
drives Daz and Houdini is **Windows-only**: the `#[cfg(windows)]` blocks in `apps/desktop/src`
(Daz launch, install detection, elevation, drives) plus the hardcoded `bin/hython.exe` in
`lib/rom/api/houdini{,-material}.ts`, and compiling the Unreal contact plugin
(`unreal_build.rs`). Definition + generation are pure TS and platform-neutral.
The frontend also runs standalone in a browser.

## Commands

Package manager is **pnpm** (workspace monorepo). Run from the repo root:

```sh
pnpm install
pnpm dev                 # web SPA only → http://localhost:4330 (native features no-op in a browser)
pnpm dev:desktop         # Tauri app: web dev server (HMR) + native window. Needs Rust (rustup) + WebView2
pnpm build               # web production build
pnpm build:desktop       # NSIS installer → apps/desktop/target/release/bundle
pnpm -r test             # all JS tests (vitest)
pnpm --filter @dth/web smoke  # Playwright browser smoke — the real SPA against an in-memory fake
                              # of the native layer (apps/web/smoke; specs are *.smoke.ts)
pnpm -r typecheck        # tsc --noEmit across packages
pnpm design-system       # kit + screens catalog → http://localhost:4334 (dev only)
pnpm check:design-system # every demo and screen must render without errors
pnpm audit:design-system # the site's Audit page (remaining drift) as text; --json, or path fragments
pnpm lint                # oxlint (type-aware) — the CI lint gate; `pnpm lint:fix` autofixes
pnpm generate-routes     # regenerate apps/web/src/routeTree.gen.ts (tsr generate)
pnpm setup:agents        # trust this repo's hooks in Codex, once per machine
pnpm sync:agents         # rewrite the Claude Code skill pointers (pnpm install runs it too)
pnpm changeset           # add a changeset (required on every feature PR; see Releases)
pnpm screenshots         # guide screenshots (Playwright, apps/web)
pnpm clips               # guide webp clips (Playwright, apps/web)
pnpm build:guide         # render docs/guide → site/guide + validate guide links/assets
pnpm fetch:runner        # stage the bundled Runner DLLs (dev:desktop does this itself)
```

Per-package / single test (vitest):

```sh
pnpm --filter @dth/web test                         # one package's tests
pnpm --filter @dth/rom test src/daz-csv.test.ts     # a single test file
pnpm --filter @dth/rom test -t "<test name>"        # filter by test name
```

Rust (desktop crate, `apps/desktop`): `cargo check`, `cargo test`. CI also gates
`cargo clippy --locked --all-targets -- -D warnings`; tests run `--locked`. The shell here is
**PowerShell** (a Bash tool is also available); use the right syntax for each.

## Architecture

Four workspace packages, two layers — the generation core is pure TypeScript and is where the
value lives; the apps are thin shells. Two packages (`@dth/rom`, `@dth/ui`) are pure and
app-agnostic; all consumed **as source** (their `exports` point at `src/`, so Vite/tsc compile them
inline — no build step, no stale `dist`).

- **`packages/rom` (`@dth/rom`)** — framework-agnostic, **no I/O**. The full pipeline: a `Character`
  definition (`types.ts`, zod-validated) → `generateAll()` (`generate.ts`) → the Daz `.dsa` script
  text + the Houdini PoseAsset CSV. The frame math + ROM walks (the core invariant's computation)
  live in `frames.ts`; ground-truth CSV templates in `src/templates`; the emitted `.dsa` text is
  built in `dsa.ts` (the shipped DTH `.dsa` runtime lives in `apps/web/src/lib/rom/runtime/`,
  installed by the web layer's `storage/runtime-install.ts`). Also parses
  DAZ-exported morph CSVs into poses (`daz-csv.ts`).
- **`packages/ui` (`@dth/ui`)** — app-agnostic React UI kit: primitives (button, input, select…),
  presentational components (`LinkedAssetCard`, `KeyedListEditor`, `Tag`, `Field`…), and hooks
  (`useModifierHeld`, `installAltMenuGuard`, `useRefetchOnFocus`). **No Tauri / router / filesystem
  imports** — host behaviour (link navigation, external-open) is injected via `UiConfigProvider`
  (see `config.tsx`), so a future online build can reuse it. The desktop app supplies the config in
  `routes/__root.tsx`. Tailwind scans it via an `@source` in `apps/web/src/styles.css`.
- **`apps/web` (`@dth/web`)** — React SPA (Vite + TanStack **file-based** Router). Routes in
  `src/routes`; UI runs the pure `@dth/rom` generation in the webview and composes `@dth/ui`.
- **`apps/desktop` (`@dth/desktop`)** — Tauri 2 shell (Rust, `src/lib.rs`). Loads `apps/web` and
  provides native file/dialog/updater access instead of a Node backend.

Not a fifth package: **`apps/web/design-system`** is a dev-only catalog inside `@dth/web` of the kit's
demos and the app's screens, plus an Audit page of remaining drift. Rules: `packages/ui/README.md`.
A new UI state gets a screen (`*.screens.tsx`), a new component or variant gets a demo (`*.demo.tsx`).

### The core invariant (do not break)

**Frame numbers are never stored.** They are computed from section/group/pose order at generation
time, so the Daz and Houdini outputs cannot drift out of sync — that synchronization *is* the
product. A ROM is a fixed sequence of eight sections in canonical order:
`RET, JCM, FAC, EXP, GEN, PHY, FBM, MISC` (`ROM_SECTIONS` in `types.ts`). Each section is enabled or
not and runs in `preset` or `custom` mode. When changing generation, preserve the property that the
two artifacts are derived from the same source and stay frame-aligned.

### The native boundary

Native access lives in the **`lib/` layer**, not in routes/components: primarily
**`apps/web/src/lib/rom/{api,storage}.ts`** — barrels over the focused modules in `lib/rom/api/*`
and `lib/rom/storage/*` — + **`lib/desktop.ts`** (the bulk of it), plus a few
focused helpers that legitimately touch Tauri APIs — `lib/updater.ts`, `lib/file-drop.ts`,
`lib/path.ts`, `lib/rom/migrate-projects.ts`, `lib/mcp/bridge.ts` (the studio's own MCP server —
`.ai/architecture.md` → "The MCP server"), and the app shell (`routes/__root.tsx`, `main.tsx`).
Each is `isTauri()`-guarded so the SPA still runs in a plain browser (native features no-op there —
which is also what a future online deployment or a web-only e2e mock of this layer would rely on).
UI code opens external links via `desktop.openExternal`, never `@tauri-apps/plugin-shell` directly.
The `api/` modules are the primary bridge between the React UI and the filesystem; they keep the
`{ data }` call convention the routes use, validate input with zod, and `invoke()` Rust commands. When adding a
native capability, follow the existing pattern: **resolve paths in TS, do heavy file work in Rust**.

Rust commands (per-feature modules under `apps/desktop/src/`) take camelCase serde structs (`#[serde(rename_all = "camelCase")]`),
must be registered in `lib.rs`'s `generate_handler!` list, and are gated `#[cfg(desktop)]` when they use
desktop-only deps (updater/process/reqwest live under the non-android/ios target block in `Cargo.toml`).
Structured command RETURNS are parsed through the zod schemas in `api/native-types.ts` (never a bare
`invoke<T>()` cast), and their wire format is pinned by shared fixtures in `contracts/` (repo root):
serde round-trip in `apps/desktop/src/contract_tests.rs` + zod parse in `api/native-contract.test.ts`.
A new structured return = a schema + a fixture + a test case on both sides.

### Projects are `.dcsp` files (one active project per window)

A **project** is a user-chosen folder marked by a single **`.dcsp`** manifest (JSON: schemaVersion,
id, name, created, + per-project behaviour: `dazSubdir`/`houdiniSubdir`/`createHoudiniSubdir`/
`exportSubdir` + `charactersSubdir` root, the opt-ins `assetsEnabled`/`dazProductsEnabled`, the
Houdini path knob `houdiniPathStyle`, and linked `unrealProjects` — see
below). There is
**no global registry** — a folder's location *is* the project. The OS file association opens a `.dcsp`
in its **own window** (single-instance routes a second launch into a new window; see `windows.rs`
`open_project_window`/`active_project_file`). Routes still use `/projects/$projectId`, but `projectId`
is now the **project folder path** (the route param), resolved to a record via `storage.readManifest`.
The active folder for a window is pinned by the project/character route loaders via
`api.setActiveProjectDir` (used by avatar resolution); the launcher reads it from `desktop.activeProjectFile`.

- **Project folder** (backed up by the user): the `.dcsp`, the character folders (under
  `charactersSubdir` when set, e.g. `<dir>/assets/characters/<Name>/`, else directly `<dir>/<Name>/` →
  `<Name>.json` + the user's scenes/`.hip`s), a hidden **`.dcsmeta/`** (`images/` avatars, `media/` notes
  media, `characters/<folder>/` everything the app writes about one character — the run log, the
  Execute stamps, the export-folder record and the generated PoseAsset CSV; `characterMetaDir`), and
  `.assets/` for project-scoped assets (shapes always; attachments only when `assetsEnabled`).
- **App-data folder** (`appLocalDataDir()`, volatile/machine-only): `settings.json` (machine/tool
  paths), `recents.json` (recently-opened `.dcsp` list, the Home screen's source),
  `network-drives.json`, and the scan outputs `product-scans/` +
  `scan-frames/`. No project registry, no avatars, no global assets — assets are per-project only.

A character's generated Daz script still goes to
`<My DAZ 3D Library>/Scripts/DTH-Character-Studio/<project>/<character>/`; the shared DTH runtime is
installed once at that root (`storage.ts`: `studioScriptsDir` / `copyRuntimeFiles`).

Upgrading from the pre-`.dcsp` model (old `projects.json` + `app-data/images`) is a one-time automatic
migration on first launch (`lib/rom/migrate-projects.ts`), then the legacy files are removed.

### Settings flow

Two scopes now:
- **App-global** (`settings.json`, machine/tool paths) → ONE tolerant zod schema,
  `studioSettingsSchema` in `storage/settings.ts`, is the single source of the field list, the
  defaults (`parse({})` = fresh install) and the validation on BOTH the settings.json read and the
  save input. Adding one = add the schema field + its UI in the Settings route. Settings/Tools gate
  "save before action" on a `dirty` flag — include a new field there or its value never reaches disk.
- **Per-project** (the `.dcsp` manifest: the subdirs + `charactersSubdir`, the
  `assetsEnabled`/`dazProductsEnabled` opt-ins (`dazProductsEnabled` only shows the
  character page's Products TAB — the Daz-product scan itself is armed by
  `settings.dimManifestsFolder` (+ `extraDimManifestsFolders`), and its results live in the character's
  `.dcsmeta` folder), `houdiniPathStyle`,
  `unrealProjects`) → the `DcspManifest` type + `readManifest`/`writeManifest` in
  `storage/projects.ts`, saved via `api.saveProjectSettings` and edited from the **Settings → Project tab**
  (shown only inside a project window). `assetsEnabled` is opt-in (default off → no Attachments tab; the Assets tab is always there).
  Changing `charactersSubdir` is **destructive**: `saveProjectSettings` calls
  `storage.moveCharactersRoot` to physically move existing character folders to the new root (and
  repoint their scene/Houdini paths) before writing the manifest.

## Conventions & gotchas

- **Import alias:** `#/*` → `apps/web/src/*` (see `imports` in `apps/web/package.json`).
- **Routing:** routes are file-based; `routeTree.gen.ts` is generated. Adding/removing a route **file**
  requires `pnpm generate-routes` (adding a tab inside an existing route does not).
- **Versioning:** Changesets. `@dth/web` / `@dth/desktop` / `@dth/rom` / `@dth/ui` are a **fixed
  group** — one product version, bumped in lockstep. Every feature PR needs a changeset (a CI check
  enforces this; a docs/CI-only PR can satisfy it with `pnpm changeset --empty`).
- **Character-schema changes:** the persisted `Character` shape is versioned by
  `CHARACTER_SCHEMA_VERSION` (`packages/rom/src/types.ts`); old JSONs are migrated on read by
  `migrateCharacterData` (`packages/rom/src/migrate.ts`). To change the shape: edit `characterSchema`,
  bump the constant + add its entry to `.ai/schema-history.md`, add a `migrate.test.ts` case. Add a `characterMigrations[N]`
  **step** ONLY for a rename/restructure or a **computed** value — an additive field with a zod default
  and a removed field need no step (zod fills/strips them); a value needing host context (settings, fs,
  active DTH release) resolves in web `parseCharacter` like `canonicalImage`, never in the pure core.
  Steps are pre-zod, idempotent, and guard on `=== undefined`. Tools → Refresh assets migrates +
  re-saves stale definitions. **Full decision tree + copy-paste templates live atop `migrate.ts`** —
  read it before touching the schema.
- **Dependabot merges don't release themselves** — its PRs are exempt from the changeset gate, so
  product-relevant bumps (Rust crates, runtime npm deps) sit unreleased until a changeset follows.
  The `/dep-release` skill (`.agents/skills/dep-release`) finds them and cuts the patch release.
- **Releases are automated** (don't tag/publish by hand): feature PR + changeset → `main` → the
  **Version** workflow opens a "version packages" PR → merging it triggers the **Release** workflow
  (NSIS installer + signed updater `latest.json`). The Tauri version is read from
  `apps/desktop/package.json`. See `docs/devops.md`.
- **`main` is PR-only** — branch off `main` (`feature/…`, `fix/…`); no direct pushes.
- **Every branch you create gets UPSTREAM TRACKING before the session ends** — non-negotiable;
  enforced by `.agents/hooks/check-branch-upstream.mjs` (a `git push` from an untracked branch
  fails the turn). Branch config only — `origin` stays SSH, never reconfigure the remote.
  Exact commands + the ad-hoc-token-push variant: `.ai/conventions.md` → Repo mechanics.
- **Don't rewrite users' downloaded Daz assets.** The dedup/install features may only *move* redundant
  copies (quarantine) or choose which version installs — never edit the contents of a downloaded asset.

## Philosophy

**This project optimizes for epistemic honesty over perceived helpfulness. A
transparent limitation is always preferable to an incorrect answer presented
confidently — missing knowledge can be filled in, incorrect knowledge silently
spreads.** Never claim something works unless it was actually verified; say what
was tested and what wasn't; mark inferences as inferences. The full version —
epistemic honesty, verification, communication, documentation, engineering — is
**`.ai/philosophy.md`**, loaded into every session and outranking any single
rule below. It is deliberately model-agnostic: it holds for any agent in this
repo.

## Communication

- **Open a non-trivial response with the todo list parsed from the prompt**, before
  starting the work, and close by ticking it off — naming anything not done. A
  multi-part prompt is a checklist; account for every clause. Full rule + the two
  that go with it (never watch CI; shape every `gh`/`git` call so it can't need a
  second attempt) in **`.ai/working-rules.md`**.
- **Always close every non-trivial response with a `TL;DR:` section.**
  The TL;DR exists for fast human scanning. It is a navigation aid, not a second
  summary. It must summarize the outcome, not repeat the explanation.

  Keep it to **3–8 short bullet points** (prefer one line each). Include only
  sections that actually apply.

  | Section | Content |
  | ------- | ------- |
  | ✅ Done | What was completed. |
  | ❌ Not Done | Requested work that was not completed. |
  | ⚠️ Assumptions | Anything inferred instead of explicitly known. |
  | 🧪 Needs Verification | Anything requiring manual testing or user confirmation. Never claim success until verified. |
  | 📌 Next Step | The single most useful next action for the user. |

  Never use sub-bullets in the TL;DR. If additional explanation is needed, it
  belongs in the main response above.

  The TL;DR is always the final section of the response.

## Skills

Step-by-step walkthroughs in `.agents/skills/<name>/SKILL.md`. When a task matches one, read that
file and follow it: `verify` (the full gate), `grill` (adversarial review of the branch), `write-pr`,
`refresh-docs` (the user guide), `dep-release`, `upgrade-dth` / `upgrade-daz` / `upgrade-houdini`,
`design-component` / `design-screen` / `design-review`. Call one with `/name` in Claude Code and
Cursor, `$name` in Codex.

**Nothing agent-specific outside its adapter.** Instructions, skills and hooks live in `AGENTS.md`,
`.ai/` and `.agents/`. `CLAUDE.md`, `.claude/`, `.codex/` and `.cursor/` only point there — never
put a rule or a skill into one of them. Details: `.ai/agents.md`.

## Key docs

- **`.ai/` — agent deep-dive docs. Read the relevant one BEFORE scanning source**
  — effort-scaled (`working-rules.md`): whole-read when the task
  lives in that doc's domain; for a small, well-scoped prompt, grep it for the
  topic instead. The docs:
  `philosophy.md` + `working-rules.md` (how to work here at all — loaded every session),
  `agents.md` (how Claude Code, Codex and Cursor are wired to this repo),
  `architecture.md` (packages, routes, lib/ boundary, FFI surface),
  `domain.md` → `domain-rom.md`/`domain-exporter.md` (ROM/frame-math/CSV/runtime
  semantics; the measured exporter contract), `conventions.md` (schema/FFI/
  versioning rituals), `testing.md` (the four test layers), `release.md` (the
  release train), `gotchas.md` → `gotchas-{core,daz,desktop,web,releases}.md`
  (measured Daz/Tauri/build facts), `docs-site.md`
  (the public GitHub Pages docs site: landing page + guide build/deploy/search).
  Index: `.ai/README.md`.
  **Important learnings always land there, in the same PR that earned them** — a
  debugged footgun goes to its `gotchas-*.md` area file, a new ritual to `conventions.md`, changed
  architecture/domain facts to their files. AGENTS.md stays the short version.
- `docs/development.md` — run/build/architecture
- `docs/devops.md` — release pipeline, signing keys, branch policy
- `apps/web/docs/poseasset-csv-spec.md` — the DazToHue PoseAsset CSV format (reverse-engineered from the HDA)

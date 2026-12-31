# Architecture

Two-layer pnpm monorepo. The **generation core is pure TypeScript** and is where
the value lives; the apps are thin shells around it.

```
packages/rom   @dth/rom      pure generation core (no I/O, no framework)  ── consumed as source
packages/ui    @dth/ui       app-agnostic React UI kit (no Tauri/router)  ── consumed as source
apps/web       @dth/web      React 19 SPA (Vite + TanStack file-based Router)
apps/desktop   @dth/desktop  Tauri 2 shell (Rust) — loads apps/web, provides native access
```

All four are a **fixed version group** (one product version). `@dth/rom` and
`@dth/ui` export `src/index.ts` directly — Vite/tsc compile them inline; there is
no build step and no stale dist.

## packages/rom — the core

`Character` definition (zod-validated, `types.ts`) → `generateAll()`
(`generate.ts`) → the Daz `.dsa` ROM script + the Houdini PoseAsset CSV (+
optional Export/Hair/Scan scripts, + a scene-suffixed CSV per ROM-override
scene). The ONE ROM script embeds every scene's overrides and selects the open
scene at run time (no per-scene scripts). `generate.ts` is a **barrel** over the
split generation modules: `resolve.ts` (catalog/path resolution, FAC support via
`facPresetSupport`, `presetFramesSignature`), `csv.ts` (the CSV pipeline +
template splice + `templateBakedPoseNames`), `dsa.ts` (the `.dsa` generators),
`dz-snippets.ts` (embedded DzScript text, package-internal). Frame math and ROM
walks live in `frames.ts`; per-scene override merge/slug/gate in `scene-override.ts`;
ground-truth CSV templates in `src/templates/`; character-JSON migrations in
`migrate.ts`; Daz morph-CSV import in `daz-csv.ts`; product-scan CSV parsing in
`product-scan.ts`; timeline blocks in `timeline.ts`; custom-section validation in
`validation.ts`. See `.ai/domain.md` for the domain model and the frame-math
invariant.

## packages/ui — the kit

Primitives (Button, Input, Select, Switch, Tabs, Modal, SidePanel, TooltipHost,
InfoPopup, NumberField…), presentational components (LinkedAssetCard,
KeyedListEditor, MultiSelect, Field, Tag, EditableTitle…), and hooks
(`useModifierHeld`, `installAltMenuGuard`, `useRefetchOnFocus`).
**No Tauri / router / filesystem imports** — host behavior is injected via
`UiConfigProvider` (`config.tsx`: `onNavigate`, `onOpenExternal`, `onError`); the app
supplies it in `apps/web/src/routes/__root.tsx`. Single public entry
`src/index.ts` (export only what the app consumes). Tailwind reaches the kit via
`@source` in `apps/web/src/styles.css`. Rules: `packages/ui/README.md`.

### The design system site (`apps/web/design-system/`)

Dev-only catalog, its own Vite root on port 4334, never in the product build.
Pages: foundations (read `:root` in `styles.css`), components (every
`packages/ui/src/**/*.demo.tsx`), patterns, screens, and an Audit page
(`lib/drift.ts` scans `apps/web/src` for palette colours, arbitrary colour
values, hex, raw controls and one-off durations, and lists `ds-allow:` lines
as named exceptions; `pnpm audit:design-system` prints the same without a
browser). Screens (`apps/web/src/**/*.screens.tsx`,
`defineScreens` in `screens.ts`) render the real route tree in an iframe
(`frame.tsx`) against the smoke suite's Tauri mock; `seed`, `tune` and `drive`
set up the state. `pnpm check:design-system` renders every demo and screen.

## apps/web — the SPA

### Routes (`src/routes/`, file-based; `routeTree.gen.ts` is generated)

| Route | Purpose |
|---|---|
| `__root.tsx` | App shell: UiConfigProvider, ConfirmProvider, Toaster, TooltipHost, update-prompt host, native menu wiring, startup effects. |
| `index.tsx` | Home/launcher: recent `.dcsp` projects, create/open project (each opens its own native window). |
| `projects.$projectId.index.tsx` | Project overview: character grid/list, create character, assets (shapes) + attachments (opt-in) + notes tabs, Unreal footer. |
| `projects.$projectId.characters.$characterId.tsx` | **The character editor** — draft/save/generate. Decomposed: the route (~640 lines) composes `components/character/*` sections (editor-header — which hosts the DTH Export side panel, `dth-export.tsx` — identity, scripts — which carries the read-only Export directory sub-section — rom-editor, operations-section, rom-run-log-report, scene-footer, frame-zero/preserve/groom fields) + `components/houdini-projects-field.tsx` + `lib/use-scene-selection` / `use-rom-run-log` / `character-paths`. The ROM subtree (`RomSections`/`PoseGroupsEditor`/`GroupCard`) is `React.memo`d with latest-ref, id-routed callbacks — new props into it must keep stable identities or the memo chain silently dies. |
| `settings.tsx` | Project tab (`.dcsp` manifest) + General (machine tool paths) + App Data + MCP server. |
| `tools.tsx` | Three tabs, **Scan & index** first and the default (`ProjectScanSection`, `components/tools/project-scan-section.tsx`; a plain `/tools` lands here, `?tab=install` / `?tab=refresh` address the others), then install (Daz/Houdini content install sections, dedup, danger zone), then Refresh assets. |
| `about.tsx` | Version, asset staleness summary, links. |

**Key fact: the `$projectId` route param IS the project folder path.** One
project per native window; the window's `.dcsp` comes from `active_project_file`
and route loaders pin it via `setActiveProjectDir`.

### The lib/ layer — the native boundary

Everything native lives under `src/lib/**`, `isTauri()`-guarded (the SPA runs in
a plain browser with native features as no-ops):

- `lib/desktop.ts` — the Tauri seam: `openExternal`, window-close interception,
  native menu events, all file pickers, window commands.
- `lib/rom/api/` — the data layer. `api.ts` is a barrel; every route-facing
  function takes `{ data }` and zod-parses it at entry. Modules: `core.ts`
  (shared state: active project dir, pose catalog, caches), `characters.ts`
  (CRUD/imports/run-log), `projects.ts` (`.dcsp` lifecycle), `generate.ts`
  (artifact generation + `resolvePresetFrames` + staleness sweep), `execute.ts`
  (the DTH Exporter job-file handoff + Daz launch — pure parts in
  `lib/rom/execute-jobs.ts`, contract in `docs/exporter-plugin-job-file.md`;
  itself a **barrel** over `api/execute/`, which imports only downward:
  `primitives.ts` (character + scenes root, handoff stamps, Daz probes/launch,
  job-file paths) → `run-state.ts` (the run sidecar = which window owns a run,
  the progress log, interrupt/abort, the job-file state the UI refreshes on)
  and `watch.ts` (real file watching over the job-file pair + progress log —
  what makes refreshes event-driven; `lib/fs-watch.ts` is the isTauri-guarded
  wrapper over the fs plugin's notify-backed `watch`, and every consumer keeps
  a slowed-down interval as the net under it: SMB shares drop change events)
  → `jobs.ts` (the handoff) and `scans.ts` (the project/scene scans riding it)
  as PEERS on top. The one slot they share is `runOwner.current` in `run-state.ts` — a
  holder object, because an imported `let` binding cannot be assigned across a
  module boundary),
  `houdini.ts` (Generate project via hython + the leftover-junction sweep),
  `houdini-refresh.ts` (the Houdini half of Tools → Refresh assets: enumerate every
  linked `.hip` across `sweepTargets`, bucket it against the app-data record in
  `lib/rom/houdini-refresh-store.ts` — pure — and run DazToHue's own Refresh
  Assets over what the DTH release change left behind; see domain-exporter.md),
  `install.ts`, `maintenance.ts`, `avatars.ts`, `attachments.ts`, `notes.ts`,
  `products.ts`, `move.ts` (the shared folder-move lock gate: `assertMovable`
  throws `LockedFilesError` off `probeLockedFiles`), `data-url.ts`,
  `native-types.ts` (the FFI zod schemas).
- **Two job-file handoffs, deliberately the same shape** — the studio writes a
  JSON job, the other side works through it and writes results back, the studio
  notices: for the Daz handoff via real file watching (`api/execute/watch.ts`,
  heartbeat poll underneath), for Houdini's still by polling. Daz's is
  `execute.ts` + `execute-jobs.ts` (the Runner plugin; the Runner watches for
  the handoff the same way since v1.3.0 — `QFileSystemWatcher` + fallback
  timer). Houdini's
  is `lib/rom/houdini-jobs.ts` + `lib/rom/houdini-runtime/456.py`, run HEADLESS:
  `hython headless_export.py` loads the `.hip` and execs 456.py once, with
  `DTH_HOUDINI_JOB` pointing at a job (never via `HOUDINI_SCRIPT_PATH` — the
  startup empty scene runs a 456.py found there and eats the job; measured
  2026-08-11) — driven by `api/houdini.ts`
  (`startHoudiniExport` / `fetchHoudiniRunProgress`) and Rust
  `launch_houdini_job`/`houdini_running`/`houdini_job_exit_code` (the dead
  child's exit code — a silent hython death's only machine-readable witness;
  primitive `number|null` return, no fixture). **Live since v0.59** — the DTH Export
  panel's Houdini list continues a Daz batch straight into Houdini (sequential
  multi-project queue: `startHoudiniQueue` in `lib/rom/export-run/controller.ts`;
  see `.ai/domain.md` § the Houdini export handoff).
- **Shape Transfer is NOT a third job handoff.** `api/shape-transfer.ts` starts the
  active Daz Studio 6 with a per-run, self-contained script (`shape-transfer.dsa`
  with the job baked in, written to app data) and polls the one result file that
  script rewrites per stage. The Runner is out on purpose: the user presses Convert
  in Daz's modal dialog, and Runner scripts may not open one. The script includes no
  runtime file, so it is outside `RUNTIME_VERSION`. The outcome is kept on the shape
  in `.assets/assets.json` (`transfers`, one per morph name with the latest first, plus
  `transferChoices` when the dialog changed a dial's default). **Which dials are reset is decided before
  Daz starts** (`transfer-plan.ts`): `scene_wearables` also returns the figure's own
  non-zero dials (`dials`, from `scene.modifiers[].channel.current_value` of the figure
  node and its geometries), matched against the measured table in `apply-shape.ts` and
  the scanned G9 index (exact name, then Shape Shift's `SS_body_bs_<name>`, then a label
  only one G9 dial carries). Measured counterparts default to a G9 dial, same-name ones
  to the morph (never measured); the shape's `transferChoices` win, then the Settings
  rules `transferInMorph` before `transferAsDial` (contains-match).
  The script zeroes exactly those names; each record's `resetDials[].target` keeps where
  the dial went (absent on older records: the measured table applies). Settings'
  `prepareTransferMorphs` is now only the installed `Prepare_For_Transfer.dsa`'s list.
  **Apply shape** runs the same way (`applyShape`, `apply-shape.dsa`) from one of those
  records: it opens a character scene, sets the morph, height and mapped reset dials
  (`apply-shape.ts`), adjusts the rigging and leaves the scene open, unsaved. An empty
  `scenePath` (the shape card's **Transfer to G9**) merges a fresh `Genesis 9.duf` into
  the empty startup scene instead, behind the same placeholder node as the transfer so
  the scene stays untitled; its "Add Golden Palace / Dicktator" box fits the geograft
  last. That lookup is the runtime's own (`dthGenesisBuildPlan` + `dthResolveAsset`):
  `apply-shape.ts` inlines the whole `runtime/DthScanMorphs.dsa` source (functions only
  at its top level) when it writes the script, so a change there reaches the next apply
  without a runtime install, and a renamed graft fails `shape-transfer.test.ts`. Both
  scripts include `shape-common.dsa` when they are written.
- **Unreal contact plugin.** The Utils drawer also installs
  `DTHCharacterStudioInteract`, a C++ plugin separate from the Runner.
  `lib/rom/unreal-interact-plugin/` is the complete plugin folder (`.uplugin`
  + `Source`), bundled raw by `lib/rom/unreal-interact.ts`. Its version is the
  `.uplugin`'s `Version` (`UNREAL_INTERACT_VERSION` reads it), and a vitest pin
  ties the sources to it. None of the C++ is compiled or run by CI:
  `testing.md` → section 6 is what an edit owes.
  `build_unreal_interact` (`unreal_build.rs`) compiles the folder for the
  project's engine with `RunUAT BuildPlugin`, caches the newest build in
  `%TEMP%/dthue` and replaces the installed folder as a whole.
  - The compile runs in a Windows job object, so its process tree ends when
    the build is given up on (a chosen 30-minute limit), stopped, or the app
    exits.
  - `cancel_unreal_interact_build` stops it: every call of
    `build_unreal_interact` carries a flag (`RUNS`), looked at while it waits
    for its turn, while RunUAT runs and before the install. A stopped call
    answers `null` (not an error), and the drawer's **Stop compiling** ends
    the rest of the run with it. The project is not touched.
  - It refuses while an editor has the project open OR an editor's project
    cannot be read (`UnrealOpenProjects.unknown`), before the compile and
    again right before the install.
  - The row is opt-in, and only offered when the studio found the project's
    engine (so not on macOS and not for a source build).
    `unreal_project_state` reports the installed copy's `interactVersion` and
    `interactBuildId`; `interactOutdated` offers a re-install for another
    version or for binaries of another engine build.
  - `DTHInteract` (Runtime): `UDTHInteractSubsystem` attaches a
    `UDTHInteractComponent` to each figure in game worlds and pairs them.
    A component added by hand takes that role from the auto-attached one. The
    component drives the morph of one opening (`FindOpenings`: `genVaginaOpen`
    at `gp9_vagina`, `genAnusOpen` / `dk9AnusOpen` along the `rectum_01..07`
    chain) from its distance to `dk9_glans_tip`, scaled by shaft
    circumference. A pair uses one opening at a time: the receiver's
    `TargetOpening`, else the shaft's, else the project default, which is
    Vaginal. The clip does not choose. A Dicktator figure receives only with
    `bDicktatorReceives` on a hand-added component, and only when the wanted
    opening is Anal.
    `FAnimNode_DTHShaftGuide` bends `dk9_shaft_01..10` plus one rigid segment to the tip along a Bezier
    curve into the opening. Vaginal guidance starts when the shaft points at
    that opening, the opening faces the shaft, the base sits outside it and
    the miss is within Guide Tolerance. Anal keeps the miss and the shaft
    pointing at the opening, and still guides when the canal crosses the
    approach, but not when the canal is reversed. A hand-added component
    takes only the mesh it binds. The math is engine-free in `DTHInteractCore.h`,
    tested by the `DTHInteract.*` automation tests.
  - `DTHInteractEditor` (UncookedOnly): the graph node, and one generated
    post-process anim blueprint per male mesh in
    `/Game/DTHCharacterStudioInteract` (input pose, the mesh's own post-process
    as a linked graph, then the guide node). The node holds the calibration
    (`FDTHShaftCalibration`: measured circumference and an override), shown in
    its Details panel and in Class Defaults. An edit is written to the graph
    node and to its compiled copy, so it needs no compile; a rebuild carries
    the override over. The runtime takes the component's override first, then
    the node of a graph the figure runs itself, then the generated guide's. It finds that guide by a path derived from the mesh
    and sets it as post-process override; a `ModifyCook` hook adds the guides
    to cooks, minus those no skeletal mesh maps to any more. It never deletes
    a guide on its own, and shows an editor notice when it creates one.
    **Tools → Clean Up Shaft Guides…** (`CleanUpShaftGuides`) hands the
    orphaned ones to the editor's delete dialog, which is the preview and the
    confirmation. `SplitGuides` decides what is orphaned, for the cook and for
    the clean-up alike.
- `lib/rom/export-run/` — **the DTH Export run, driven from one place.**
  `controller.ts`: one run controller per character per window
  (`exportRunController(projectId, characterId)`) owns the whole lifecycle that
  used to live in the export button — the Daz watch, the Houdini queue, the
  Unreal send, the finish report, the reload adoption. The button
  (`components/character/dth-export.tsx`, ~270 lines) renders from its snapshot
  via `useSyncExternalStore`; the MCP tools drive the same object. `start.ts`:
  `launchExportRun` (the panel's Start decision — which leg starts, the
  re-probes, the handoff) and `planExportRun` (a full selection from a partial
  request, by the panel's defaults). `toasts.ts`: the finish/warning toasts.
  Three rules: (1) a controller stays registered while a view is attached OR
  it owns a run (`ownsRun()` — showing another character's batch on the button
  is NOT owning), so a run outlives its page; (2) the registry settles only on
  a state change (`commit` → `reconcile`), never on a timer; (3) the Daz job
  file and the Houdini run are one slot per window and a finished read is
  destructive, so both polls are serialized module-wide and a terminal state
  drawn by another controller's poll is handed to the owner
  (`pollDazRun`/`pollHoudiniRun`). Tests: `controller.test.ts`,
  `start.test.ts`; the page's behaviour is pinned by the export smoke specs.
- `lib/rom/run-log.ts` — pure per-scene run-log parsing/merge (log v2:
  `parseRomRunLogText`, `mergeRomRunLogs`, `unreadableRomRunLog`), consumed by
  `api/characters.ts`; tested in `lib/rom/run-log-multi-scene.test.ts`.
- `lib/rom/storage/` — filesystem persistence (plugin-fs): `settings.ts`
  (**`studioSettingsSchema`** — THE app-global settings definition),
  `projects.ts` (**`DcspManifest`** + recents), `characters.ts` (scan/CRUD +
  `moveCharactersRoot`), `runtime-install.ts` (`studioScriptsDir`,
  `copyRuntimeFiles` — installs the bundled `.dsa` runtime), `script-icons.ts`
  (Content Library artwork written beside each generated script),
  `houdini-env.ts` (the `DAZ3D_LIB` upsert into each Houdini docs folder's
  `houdini.env`), `releases.ts`, `pose-assets.ts`, `network-drives.ts`,
  `assets.ts`, `fs.ts`, `app-data.ts`.
- `lib/updater.ts`, `lib/file-drop.ts` (Tauri drag-drop hit-testing),
  `lib/path.ts`, `lib/rom/migrate-projects.ts` (one-time pre-`.dcsp` upgrade).
- `lib/mcp/` — this window's end of the studio's own MCP server: `tools.ts`
  (THE tool table), `bridge.ts` (the event listener that answers the native
  side), `open-editor.ts` (the mounted character editor, so a write from
  outside goes through it). See "The MCP server" below.
- Editor machinery: `lib/use-character-draft.ts` (draft/baseline/dirty +
  save→generate→settle, single-flight `patchAndRegenerate`),
  `lib/use-unsaved-guard.ts` (router blocker + beforeunload + native ✕),
  `lib/use-confirm.tsx` (app-styled promise confirm), `lib/use-folder-move.tsx`
  (the locked-files dialog + retry loop wrapping every folder move, catching
  `LockedFilesError` from `api/move.ts`).

### Data flow

Route loaders fetch via `api.ts`; mutations call api then `router.invalidate()`.
The character editor keeps a draft + baseline (`dirty` by JSON comparison);
`save()` = validate (`romValidationErrors` on the base sections AND on each
ROM-override scene's merged sections — `sceneOverrideBuildsRom`) → `saveCharacter` →
`generateCharacterFiles` → settle draft+baseline in one paint → invalidate in the
background. The editor's page-local **selected scene** (the Daz scene cards)
drives every per-scene feature: the hair list, the implicit per-scene overrides
(edit-to-override — ROM frames, the G9 identity dials, preserve items), and — with
more than one scene linked — the header's scene tag. It also scopes the run-log
report's red frame markers (clicking a failure selects its scene first —
`revealFailure` in the route) and filters the Morph-name autocomplete to entries
scanned from that scene (`components/rom/morph-index-provider.tsx`).

## apps/desktop — the Tauri shell

Rust modules (`src/*.rs`): `lib.rs` (builder + `generate_handler!`), `windows.rs`
(multi-window: label→`.dcsp` map, single-instance routing, async window
creation), `install.rs`/`assets.rs`/`dedup.rs`/`uninstall.rs` (content install +
dedup + guarded cleanup), `poses.rs` (`.duf` frame counting/wearables + base-figure detection),
`housekeeping.rs`, `daz.rs` (process probe/script bridge), `houdini.rs` (hython
project generation + the Houdini job launcher), `houdini_material.rs` (the
material-utility runner: drives `material_utils.py` under hython and returns its
typed report), `avatar.rs` (avatar image
up/downscale), `shellopen.rs` (Explorer-delegated file open — the launched app
inherits the pristine user-session environment, not the studio's),
`elevation.rs` (elevated-session detection + the title prefix below),
`elevate.rs` (the opposite direction — installing the Daz plugins with
administrator rights WITHOUT an elevated session: a one-shot elevated child of
our own exe, see below), `drives.rs` (network
drive remap), `foreground.rs`, `github.rs` (server-side GitHub API — webview CSP
blocks it), `archive.rs` (zip-bomb bounds), `content.rs`, `fsutil.rs`
(recursive-delete rails + `move_tree`, the one mover shared by dedup's
quarantine and the export-root migration), `mcp.rs` (the studio's own MCP server — below), `junction.rs` (the removal sweep for
the retired junction feature — reparse-point-verified, creation survives only
as a test helper), `exports.rs` (moving a character's exported files to
the fixed export root), `character_zip.rs` (whole-character `.dcsc.zip`
pack/manifest-read/extract — the zip half of character Export/Import; layout +
orchestration live in web's `lib/rom/character-zip.ts` + `api/character-zip.ts`),
`report.rs`, `testutil.rs`, `contract_tests.rs`.

A project window's **native title is `"<.dcsp stem> — DTH Character Studio"`** —
derived from the `.dcsp` *filename*, set at creation. An **elevated** session
prefixes every title with `Administrator: ` (`elevation.rs`, Windows' own
convention — a prefix survives truncation in the taskbar/Alt-Tab where a suffix
would not). It matters because an elevated session behaves differently in ways
nothing else shows: mapped network drives are per-session so its drive letters
are absent (drives.rs), and files it creates get an elevated owner. Every title
goes through `window_title()`, which is idempotent — the startup pass re-titles
the config's `main` window from its CURRENT title (that one never passes through
the builders), and a rename re-titles an already-marked window.

**Elevation is scoped to the copy that needs it, not the session.** The only
thing here that requires administrator rights is copying plugin DLLs into
`<Daz>/plugins`, so `elevate.rs` runs THAT in a one-shot child — our own exe,
launched with `ShellExecuteExW`'s `runas` verb and a hidden
`--dth-elevated-plugin-install <hex payload>` flag, intercepted by
`run_worker_if_requested()` in `main()` BEFORE Tauri exists. The child calls the
same `install::install_plugin_dlls` the in-process path does (one copy
implementation, no drift), writes its `InstallReport` to a temp file and exits.
Three properties are load-bearing: the flag must match exactly and must never
fall through to `run()` (that would put an elevated WINDOW on screen — the exact
thing this avoids); the payload travels as a command-line argument, not a file,
so nothing on disk can be swapped between UAC consent and the copy; and source
paths are rewritten to UNC in the unelevated parent (`drives::unc_path`) because
the administrator token has none of the user's mapped drive letters. Relaunching
the whole studio elevated stays possible but is no longer the plugin install's
answer.

Renaming a project
(`api/projects.renameProject`) therefore renames the `.dcsp` file too
(`storage.renameManifestFile`) and calls `sync_renamed_project_window` to
live-re-title + re-pin every open window on the old file (no close/reopen).

**FFI surface: 65 commands** (count re-verified 2026-12-30 by counting the
`generate_handler!` entries — it has drifted twice before; count it, don't
trust it) registered in
`generate_handler!` — installs
(`install_dth_release/plugin/daz_assets/daz_merge/houdini_presets/unreal_dth`,
plus `install_unreal_plugin` and `install_dth_plugins_elevated` — the same plugin
copy, run by an elevated helper process; see elevate.rs), the Unreal side (`unreal_engine_installs` — HKLM
Epic-launcher registry, `scan_unreal_plugins` — the configured plugin-source
folders, `unreal_project_state` — a `.uproject`'s engine association + what it
already carries; see unreal_install.rs; `build_unreal_interact` and
`cancel_unreal_interact_build` in unreal_build.rs),
scans (`list_daz_assets`, `scan_duf_files`, `pose_asset_frames`,
`scene_wearables`, `find_dim_owners` — which installed product a DIM install
manifest claims a PATH for, the Utils drawer's missing-texture product lookup;
dim.rs), dedup/uninstall, windows
(`open_project_window`/`active_project_file`/`sync_renamed_project_window`/
`release_project_window` — the last unpins a window after its project is deleted
so it continues as a Home window; the home window opens via the native menu's
Rust-side `open_home_window_impl`, no command), Daz bridge
(`daz_studio_running`/`daz_studio_instance_count`/`kill_daz_studio`/`run_daz_script`/
`launch_daz_studio`/`focus_app_window`/`minimize_app_window` —
`kill_daz_studio` is the export supervisor's last resort behind the
fresh-session-per-row orchestration (contract v4): terminate the export
install's Daz when a row or a quit hangs past its timeout — and it leans the
OPPOSITE way from the probes: a process whose path can't be read is skipped,
never terminated;
`daz_studio_instance_count` is the multi-install detector: each install is
single-instance, so 2+ `DAZStudio.exe` processes = 2+ installations open side
by side, and every handoff writer refuses that state
(`assertSingleDazInstance`, api/execute) because their Runners race for the one
job file;
`launch_daz_studio` starts a scene-less Daz for the Execute job-file handoff,
see `docs/exporter-plugin-job-file.md`, and **which Daz it starts** is its own
rule — below; `daz_studio_running` takes that same install folder, `''` = any;
`minimize_app_window` is `focus_app_window`'s opposite number and **whether a
launch gets it is a per-call-site decision** — `DazLaunchVisibility` in
`api/execute.ts`, unattended work minimized, the scene the user asked for not.
It matches by **full exe path** — the very path `launch_daz_studio` returned —
never by image name: DS4 and DS6 are both `DAZStudio.exe`, and the launch
decision is export-install-scoped, so a name match could find the OTHER
install's open window, the user's, and yank it down),
drives
(`unc_for_path`/`ensure_network_drives`), avatars
(`upscale_avatar_file`/`downscale_avatar_png`), `shell_open_file`,
`housekeeping_sweep`,
`app_release_tags`, `unreal_dth_present`, `probe_locked_files`, and the Houdini
side (`create_houdini_project`, `remove_junction` — the best-effort sweep of
leftover `dth-exports` junctions from the retired feature —
`launch_houdini_job`/`houdini_running`/`houdini_job_exit_code` for
the "Export too" handoff, `run_houdini_material_util` (scan a set of `.hip`
files for DazToHueMaterial nodes / transfer one node's texture bakers onto
others — the Houdini card's **Utils** drawer), plus `move_exports` for the v29
migration and the character-zip five
(`export_character_zip`/`read_character_zip_manifest`/`list_character_zip_entries`/
`read_character_zip_entry`/`extract_character_zip` — the two read-only ones feed
the import wizard's preview without extracting), and the MCP server's four
(`mcp_configure`/`mcp_status` — start/stop/restart and the Settings readout,
structured `McpStatus` return — plus `mcp_bridge_ready`/`mcp_respond`, a
window's half of the bridge; see "The MCP server").
Nearly all are
`#[tauri::command(async)]`; structured returns are camelCase serde structs pinned
by the `contracts/` fixtures (see `.ai/conventions.md` § FFI ritual).

**Which Daz `launch_daz_studio` starts has two answers, and they are not
interchangeable.** Every other caller passes `activeDazInstallFolder()` (the
activated install); the job-file handoff passes `exportDazInstallFolder()` — the
installation flagged **Export only** in Settings, else the active one. Rust-side,
the folder it is GIVEN outranks whatever Daz happens to be running (a live DS6
used to hijack a launch aimed at DS4); a running instance is still the answer
when the caller names no folder, and the standard-locations probe is the last
resort. `daz_studio_running` takes the same folder and answers about THAT
install (empty = any Daz — what the scene-open bridge asks). `api/execute.ts`
picks per call site (`DazRunningScope`), and the split is deliberate: a LAUNCH
decision asks about the export install (being wrong costs one redundant launch
that a running Daz collapses), while the two DESTRUCTIVE readings — "the run
died, delete its file" and "that stale `running_` file is nobody's, overwrite
it" — keep asking about ANY Daz, because a scoped answer would strand a live
batch whenever the configured folder and the running exe's path disagree. The split
exists because the handoff is the one path needing a PLUGIN (the Runner), and a
plugin binary is built against one Studio major, so a machine on the newest
Studio can still have to export from an older one. Three consumers must agree and
are fed by ONE pure rule (`storage/settings.ts` → `exportInstallFolder`): the
launcher, the Runner GATE (`fetchExportRunnerGate`) and the Runner INSTALL
(`resolveRunnerInstall`) — a gate reading one install while the launcher starts
another reports "ready" over an export that opens Daz and waits forever. Any
older install may carry the flag since Exporter 2.0.2.0 made DS4 scriptable too
(`.ai/gotchas.md`); the Runner install is no longer part of that answer — **both
Daz plugins are installed into every detected install**, paired by generation
(Settings → Daz Studio plugins, `api/install.fetchDazPluginState` +
`installDazPlugins`, rules in `lib/daz-plugins.ts`).

Window creation must never run on the main thread from a sync command
(deadlock) — `windows.rs` documents the pattern. `tauri.conf.json`:
`"version": "package.json"`, `.dcsp` file association, NSIS bundle, updater
config + pubkey, strict CSP, `fs.requireLiteralLeadingDot: false`, and
`bundle.resources` shipping the **DTH Character Studio Runner** plugin DLLs
(`resources/dth-runner/` — staged at build time from the
polynaut/dth-character-studio-runner repo's latest release by
`scripts/fetch-runner.mjs` via `beforeBuildCommand`; installed from Settings
into `<Daz install>/plugins`, DS4 vs DS6 detected from the DAZStudio exe).

## The MCP server

The studio serves its own MCP endpoint (`http://127.0.0.1:<port>/mcp`,
Streamable HTTP, JSON responses only — no SSE, no sessions) so an agent can
read and change what the running app knows. **Opt-in** (Settings → MCP server; `mcpEnabled`/`mcpPort`/`mcpToken` in `studioSettingsSchema`, written
and applied at once by `api/mcp.ts`, NOT through the page's Save).

- **Rust is a pipe, TS is the brain.** `apps/desktop/src/mcp.rs` owns the socket
  (`tiny_http`, a thread per request), the three guards (bearer token, loopback
  `Origin`, loopback `Host` — the DNS-rebinding one) and the JSON-RPC envelope.
  It answers `initialize`/`ping` itself and forwards `tools/list` + `tools/call`
  to ONE window as an `mcp-request` event; the window answers with
  `mcp_respond`. The tool table exists once: `lib/mcp/tools.ts`, with
  `tools-scenes.ts` and `tools-houdini.ts` spread into it and what they share
  (arguments, `saveDefinition`, the busy-editor guard) in `tool-kit.ts`.
- **Which window answers**: the one showing the project the call's `project`
  argument names (`windows::window_showing_project_dir`), else any window whose
  bridge announced itself (`mcp_bridge_ready`). A closing window fails what it
  still owes at once (`McpState::window_closed`), not at the 300 s timeout.
  A window that shows the project but is still loading is WAITED for (it was
  just opened by `open_project`). The window listens on ITSELF
  (`getCurrentWebviewWindow().listen`) — a global listener also receives what
  was addressed to another window (`gotchas-desktop.md`).
- **Live runs.** The unit tests fake the event layer on both sides, so the real
  round trip is only ever verified by hand: a dev build under its own
  identifier (`tauri dev --config` with another `identifier` + dev port — its
  own app-data folder and its own single-instance lock, so it runs beside the
  installed studio and never touches the real `settings.json`), driven over
  HTTP, with the webview driven by Playwright over CDP
  (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<n>`, then
  `chromium.connectOverCDP`). Last run 2026-12-07: all ten tools, the Settings
  card, the open-editor refusal/adoption, and Claude Code as the client. It
  found three bugs no test had (the three MCP entries in `gotchas-desktop.md`).
- **Tools wrap the `api/` functions the routes call** — never a parallel
  implementation. `update_character` runs the editor's own save rules
  (`lib/character-save-blockers.ts`, shared with `useCharacterDraft`) and then
  save + generate. `rename_character` is the title rename's sequence
  (`fetchCharacterRenameImpact` → save → generate with `previousName` →
  `applyCharacterRenameCleanup`), `create_character` passes the name as
  `relFolder` like the New-character dialog does (without it the definition
  lands loose in the characters root).
- **What a dialog asks in the app, an argument asks here.** A tool that removes
  files refuses until the call carries the matching flag, and the refusal says
  what would be lost: `confirmClearExports` (rename), `confirm` (delete),
  `confirmMoveCharacters` (`charactersSubdir`). `delete_character` keeps the
  Daz-scenes and Houdini subfolders unless told otherwise — the reverse of
  asking, because scenes are the one thing that cannot be regenerated.
- **There is no `delete_project`, and there will be none** — decided by Remo
  2026-12-30 (#1049): a project folder holds the scenes and the Houdini work of
  every character in it, so only a person deletes one, in the app. The overview
  tells the agent not to do it by other means. Don't re-propose it.
- **A tool leaves a page before removing what it shows.** Deleting the open
  character, or moving the characters root under it, first navigates that
  window to the project page: a mounted editor of a gone or moved character
  re-creates it (or writes the old paths back) on its next Save.
- **Rename/delete refuse mid-run** on either of two signals: the page's own
  "a run is on screen" (component state in `editor-header.tsx`, mirrored into
  `lib/mcp/open-editor.ts` via `markExportRun`) or a run the window drives with
  no page at all (`liveExportRun`). Both know only about THIS window.
- **A write never goes behind the open editor's back.** The editor's draft and
  baseline are React state; a definition saved underneath it would be shown
  stale and then overwritten by the next Save. `useCharacterDraft` registers
  itself in `lib/mcp/open-editor.ts`: a write to the open character is refused
  while it is dirty or saving, and adopted as draft + baseline otherwise.
- **Never call `fetchExportRunProgress` / `fetchHoudiniRunProgress` from a
  tool.** They are not reads: they adopt a run into the calling window and
  report a finished run exactly once. `get_export_status` uses only the
  on-disk readers (`fetchExecuteScenes`, `fetchExporterJobFiles`,
  `fetchRomRunLog` with `ingest: false` — ingesting DELETES the Daz-written
  log) plus the run controller's snapshot — and it reads the controller with
  `liveExportRun`, which never CREATES one: a new controller adopts a run a
  reload left behind, which a question must not do.
- **Export runs go through the run controller** (`lib/rom/export-run/`), the
  same object the page's button renders from. `start_export` =
  `planExportRun` → the app's gates (unsaved edits, scene + export dir, no live
  run, no live job file, the Runner gate) → `launchExportRun`; `stop_export`
  aborts an unclaimed job or interrupts a worked one; the finish report is read
  back through `get_export_status` (`said` — every toast the run raised is
  recorded per character). `start_export` insists the project is open in the
  ANSWERING window: the run lives in that webview, and a run armed from a Home
  window would be invisible there, and — INFERRED from `fetchExportRunProgress`'s
  sidecar restore, not measured — taken a second time by the project's window
  as "a run a reload left behind". Nothing is sent to
  Unreal unless the call names a project.
- **A running Daz that never claims the job needs no page.** The wait for it to
  exit, and the fresh start afterwards, is `lib/rom/daz-close-wait.ts`, driven by
  the run controller; `view.dazClosing` is its state, which the page's dialog
  renders and `get_export_status` reports as `waitingForDazToClose`. It ends on
  abort, on a new run and on closing the dialog. The scene tab's ROM build has
  no controller and drives the same loop from its own dialog
  (`WaitForDazCloseModal`). NOT run against a closing Daz since it moved
  (unit + smoke only).
- **Live-run state of the export tools (2026-12-07):** start → status → abort,
  a finish with the page closed, and the page picking up an agent-started run
  were run under the isolated `tauri dev` against a stand-in `DAZStudio.exe`
  and a hand-written "Runner finished" job file. NOT run: a real Daz batch, the
  Houdini queue, the Unreal send, and interrupt on a worked batch through
  these tools (unit + smoke only).
- **The Houdini tools are the Utils drawer's General tab as data.**
  `get_houdini_project_status` reads `fetchHoudiniProjectReports` (the scan
  store + `validateHoudiniProject`, the card's own verdict — but it THROWS
  where the card's reader swallows, and reports an unscanned project as
  `ok: null`, never healthy). `repair_houdini_project` calls the drawer's api
  functions for ONE linked `.hip`; `dryRun` defaults to TRUE (the drawer's two
  buttons, with the safe one as the default). The `$JOB` gate on
  paths-portable / fill-network / rewire lives in `houdini-checklist.ts`, not
  in the api — the tool re-states it (`sameFolder` on a CURRENT scan), because
  for fill-network nothing below it refuses. A change to those gates in
  `houdini-checklist.ts` has to be made in `tools.ts` too. Live run
  2026-12-23 (isolated `tauri dev`, a COPY of a real two-network project in a
  throwaway folder, Houdini 22.0.508): rescan, the three refusals, the dry runs
  of all but refresh-assets, and real writes of project-settings and rewire —
  the project scanned clean afterwards. NOT run: refresh-assets, a rewire that
  repoints imports or translates names, `scenePath` / `namesFrom`, a write
  during a live export.
- **`generate_houdini_project` is the Generate dialog as a call.** It calls
  `generateHoudiniProject` and then links the file by saving the definition
  (the dialog's `persistPatch`, minus the regenerate — linking a `.hip`
  changes no generated file). The button's gate (`canGenerate` in
  `houdini-projects-field.tsx`: export folder set, at least one scene
  exported, an unreadable export state blocks nothing) is NOT in the api — the
  tool re-states it, so a change there has to be made in `tools.ts` too. The
  file exists before the link: a failed save answers with the path instead of
  leaving an unlinked project nobody knows about. Live run 2026-12-23
  (isolated `tauri dev`, throwaway project with a COPIED Daz export, Houdini
  22.0.508): the not-linked and name-taken refusals, one generation (37 s,
  network built, nine parms prefilled, 30 fps), the link in the definition,
  and a clean rescan of the result. NOT run: a multi-scene character, the
  nothing-exported refusal, a failed link, and a call under unsaved edits
  (unit only).
- **`link_scene` is the scene card's dialogs as a call**: the checks of
  `lib/scene-compat.ts`, the copy, and the patch builders of `lib/scene-add.ts`
  (hair, GEN, gender, generation) that the card and the detected-files wizard
  use — `primaryReplacePatch` moved there from the card for it. Two differences,
  both on purpose: it never deletes a file (the card removes a replaced
  primary's own files, the tool says where the old one is), and an unreachable
  primary is asked about, not re-pointed (a disconnected drive looks the same
  as a moved file).
- **The other Houdini tools are the card's file actions and the drawer's
  transfer tabs.** `link_` / `rename_` / `unlink_houdini_project` keep the card's
  limits (rename only inside the character folder, delete only directly in its
  Houdini folder) but unlink BEFORE deleting. `transfer_houdini_setup` is a dry
  run by default; its two gates (bakers without the UV channels they read,
  another figure) are the drawer's own functions in `houdini-material-merge.ts`.
  Targets must be linked to the character, the source may be any `.hip`.
  `restore_houdini_backup` / `discard_houdini_backups` take only
  `<dir>/backup/<name>_dthbak…` of a linked project (`isBackupOf`), and discard
  leaves the refresh copies to the Python's own pruning.
- **A tool that copies or renames a file reads the definition AGAIN before
  saving it** — a copy takes a while, and a Save in the app in between must
  survive. It checks that the definition can be saved BEFORE touching the disk,
  and a save that fails afterwards answers with the file's new path.
- **`get_rom_frames` with `includePresetPoses`** itemises the preset blocks by
  parsing the rows `toPoseAssetCsv` emits (`presetPoses` in `@dth/rom`), so it
  cannot disagree with the CSV. Null, with a note, where no validated template
  applies.
- **NOT live-run (2026-12-30), unit tests against a fake api only:**
  `link_scene`, `link_` / `rename_` / `unlink_houdini_project`,
  `get_houdini_nodes`, `transfer_houdini_setup`, the two backup tools,
  `includePresetPoses` and the missing-texture answers of
  `get_houdini_project_status`.
- **Knowledge travels two ways.** `INSTRUCTIONS` in `mcp.rs` is what a client
  shows its model before any call — and what a client that loads tools on
  demand decides on — so it lists the TOPICS the server is for and stays under
  2 KB (a test pins both). The content is behind `dth_guide`
  (`lib/mcp/guide.ts`): `agent-overview.md` plus the public `docs/guide` pages,
  imported lazily, never copied. Only `docs/guide` — nothing from `.ai/` or
  any private doc may be served, it leaves the machine in a model's context.
  `tools.test.ts` fails when the overview names a tool or topic that does not
  exist, or omits a tool — a new tool needs its line there. Observed once
  (2026-12-23): a fresh Claude Code session with only this server connected,
  asked "ich möchte gerne eine figur einbauen", loaded the tools, called
  `studio_info` → `dth_guide` overview → `list_characters` and asked for name,
  generation, gender and scene. One run in an otherwise empty folder — not a
  measurement of how it competes with other context.
- Every window invokes `mcp_bridge_ready` + `mcp_configure` at startup, so the
  smoke fake (`apps/web/smoke/tauri-mock.ts`) must keep answering all four
  commands or every spec asserting `unhandled == []` fails.

## The projects model

A **project** is a user-chosen folder marked by a single `.dcsp` manifest (JSON:
id/name/created + behavior defaults + opt-in flags). **No global registry** — the
folder's location is the project; the Home screen lists recents
(`recents.json` in app-data). The OS file association opens a `.dcsp` in its own
window (single-instance routes a second launch). Project folder holds the
character folders (under `charactersSubdir` when set), `.dcsmeta/` (avatars,
media, per-character app files), and `.assets/` (shapes; attachments, opt-in). App-data (`appLocalDataDir()`) holds only
machine state: `settings.json`, `recents.json`, `network-drives.json`,
the morph/bone index (`morphs_<G>.json` +
`morphs_scenes_<G>.json`, read by `api/characters.ts`), scan output
(`product-scans/`, `scan-frames/`), and `houdini-scripts/` — where `456.py` is
rewritten before every Houdini run (`houdini-jobs.ts`). Generated Daz scripts install to
`<Daz library>/Scripts/DTH-Character-Studio/<project>/<character>/`.

### Where the app's own per-character files live

`.dcsmeta/characters/<library-relative character folder>/` — `characterMetaDir`
in `storage/projects.ts`. Everything the studio writes FOR ITSELF about one
character: `.dth_execute_stamps.json`, `.dth_export_folders.json`,
`.last_rom_run.json`, the Daz-written `dth_rom_run_log.json` transport, the
generated `<Name>_pose_asset.csv` (plus per-scene variants), `products.json`
(since v0.68), and `detected-ignore.json` (the new-file wizard's permanent skip
list). They all sat in the character folder root until v0.68, mixed in
with the user's scenes and `.hip`s (`products.json`'s data sat on the definition).

Three consequences worth knowing before touching this:

- **The key is the character's folder path relative to the CHARACTERS ROOT**, not
  the project — so changing `charactersSubdir` (which physically moves every
  character folder) needs no meta-side work at all. A character folder RENAME or
  MOVE does: `saveCharacter`, `moveCharacter` and `deleteCharacter` carry/remove
  it via `moveCharacterMetaDir`. A loose definition at the library root owns no
  folder and falls back to its id.
- **Two of these paths are baked into the generated `.dsa`** — the CSV the export
  block copies (`dthCsvSrcDir`) and the runtime's `runLogPath`. That is the whole
  reason `dsa.ts` takes a `metaDirAbs` (it used to be `charFolderAbs` and mean the
  character folder). Changing where they live means bumping `RUNTIME_VERSION`, or
  no installed script ever learns the new path.
- **The one-time relocation rides generation** (`migrateCharacterInternals` in
  `api/generate.ts`), which is why the v59 runtime bump matters twice: it makes
  every character stale, so one Refresh assets walks the whole library and moves
  the files. It only ever touches names the studio itself writes for THAT
  character (`relocatableInternals`) — never a `*_pose_asset.csv` pattern, which
  would also match a CSV the user copied back out of an export folder.

### Houdini project scans are CACHED and checked

- **Two stores, one format** (`lib/rom/houdini-project-cache.ts`): a character's
  own projects in its `.dcsmeta` folder, everything else (the Utils drawer's
  template SOURCES, routinely outside any character) in one shared app-data file.
  Keyed on `<path>|<mtime>`, so a `.hip` saved in Houdini invalidates itself.
  Pruning is opt-in — the character store drops unlinked projects; the source
  store is cumulative on purpose, since a template stays cached across the
  characters it is copied into.
- **`scanCharacterHoudiniProjects` is the only thing that scans a character's own
  projects UNPROMPTED.** Character-folder projects ONLY (a project linked from
  the user's own tree has no `$JOB` expectation and no repair), a worker pool
  capped at 2 hython processes, coalesced per character, and silent — a
  background job must never toast at somebody who didn't ask. Store writes are
  serialized per file and fold into a fresh read (`queueScanStoreWrite`): a scan
  holds no store open across its hython run, so two workers finishing together
  append instead of last-writer-wins.
- **The General tab is a checklist, computed in one pure module.**
  `lib/rom/houdini-checklist.ts` turns a scan into rows (`checklistFor`), applies
  the user's ticks and the `$JOB` dependency (`resolveChecklist`), groups them into
  ordered steps (`planFixes`) and runs those (`runFixes`), stopping at the first
  failure. A failing check preselects itself; the user can tick a passing one.
  Rows map onto the Python ops through the request's `only`. Two fields exist for
  the chain: `keepBackup` keeps the first step's rolling copy, so **Undo this run**
  goes back to before the whole run and not to before its last step, and
  `assumeJob` lets a dry run preview the steps behind a `$JOB` fix it did not save.
  Every kind of work an op does must preselect a row, or the card flags a project
  whose drawer has nothing ticked.
- **The Utils drawer is scoped to ONE project** — the card its button was pressed
  on, passed as the required `targetHip`. Utils are per project (that is why the
  button is on the card, not the section header), so `targets` is `[targetHip]`
  and not `character.houdiniProjects`. Everything downstream reads `targetScan`,
  so narrowing that input scopes the whole drawer: one project's checks, nodes
  and repairs. Three traps: `fetchCachedHoudiniScans` answers for the character's
  WHOLE set, so its result must be filtered to the target before it is shown, or
  the cache puts the other projects back on screen; the transfer SOURCE stays
  cross-project on purpose — copying a setup means copying it from somewhere else;
  and **narrowing the data does not narrow the PROSE**. The tab's tooltips, empty
  states and the guide were all written for a set ("on every project the scan
  could open", "No Houdini projects linked to this character"), and each one
  survives the code change as a confident false statement — the strings are part
  of the scope, not decoration on it.
- **The drawer reads the store** (`fetchCachedHoudiniScans`) **and scans only
  what it doesn't cover** — an outside-folder link (never swept), a `.hip` saved
  since the last sweep — so a partial cache never hides the project's nodes or
  repairs. Target scans pass the character scope, so drawer-earned results land
  in the character's store, not the shared source store — including an outside
  link's, which the sweep's prune keeps (the keep-list is everything still
  LINKED), so it costs one scan, not one per open. It briefly POLLED for the
  sweep instead; that is wrong, because waiting is only safe if a sweep is
  guaranteed to deliver and it is not (external project, no Houdini configured).
- **The cache may never fail a scan.** Resolving the store path was once
  unguarded and took the drawer's whole project list down with it. A broken cache
  degrades to "no cache", never to "no scan".
- **`houdini-scan-progress.ts` is the card busy-indicator's store** (the card's
  accent bar lit up — `LinkedAssetCard` `busy`) — a pure, counted
  set of the projects hython has open, published from `scanHoudiniMaterials` and
  read through `useHoudiniScanning` (`useSyncExternalStore`). Two rules make it
  mean something. It marks the `stale` list ONLY, never the cache hits: a hit
  starts no process, so marking those would flicker the indicator on every card
  on every page load and train the eye to ignore it. And it COUNTS holders rather
  than setting a flag, because the sweep and the drawer's Rescan can hold the
  same project at once (only identical batches coalesce) and the first to finish
  would otherwise clear an indicator the other still needs. The mark is released
  after the result is STORED, not when hython returns — releasing earlier leaves
  a window where the indicator is gone and the badge still shows the old verdict.
  On the reading side, `HoudiniProjectsField` re-reads its verdicts on a RELEASE
  of one of its OWN projects and nothing else: a mark means hython was just
  started (nothing is written yet), the set is process-wide so it also moves for
  other characters' sweeps, and a verdict read is not the cheap thing it looks
  like — `fetchHoudiniProjectStatus` costs the character load, the store, the
  export root, the un-memoized HDA-library key and a stat per project, and
  re-renders every card.
- **`validateHoudiniProject`** (`lib/rom/houdini-validate.ts`) is a pure function
  over the scan the studio already has — `$JOB`, `refs.broken`,
  `refs.missingTextures`, `prefill.fillable`. An UNSCANNED project is never a
  fault (else every page load flashes warnings), and an unreadable one reports
  only that. Existence checks are always SCOPED to a known parm set, never a
  whole-scene sweep, because a healthy project reports several of Houdini's own
  scratch files as missing: `refs.broken` covers the DazToHue import parms,
  `refs.missingTextures` the material node's baker layer textures (measured 51/51
  resolving on a real project — zero false positives).
  `missingTextures` is the one problem here with **no repair** in the drawer, and
  the one exception to the rule below: the fix is a reinstall, outside the app.
  It is badged anyway because a DazToHue bake with a missing texture reports
  SUCCESS (`gotchas.md`), so nothing else in the pipeline would ever say so.
- **That check is what unlocked COPYING a project** (`copyHoudiniProject`,
  api/houdini.ts). It was refused for years because a copy carries the source's
  `$JOB` and absolute references; it is offered now because the card flags
  exactly that and the drawer repairs it. Only the scene file moves — `backup/`,
  `geo/`, `render/` are `$HIP`-relative output belonging to the project it was
  produced in.

### New-file detection

Files saved into the character's folder (an outfit variant `.duf`, a new `.hip`)
surface as a banner + add wizard instead of waiting for a manual pick/drop.

- **The rule is pure subtraction** (`lib/rom/detected-files.ts`, vitest-covered):
  everything on disk minus generated trees (`daz-export/` + the pre-move
  `dth-exports/`, `rom-animations/`,
  `*_ROM.duf`, Houdini `backup/`, `.dcsmeta/`), minus the LIVE draft's linked
  lists, minus the permanent skip list. Stateless, so rescanning on every window
  focus (`lib/use-detected-files.ts`) is idempotent — which is what lets the
  wizard's page list update live while it is open.
- **The skip list** is `detected-ignore.json` in the character's `.dcsmeta`
  folder (folder-relative paths, tolerant parse, atomic write). Skip is
  PERMANENT; the banner's ✕ is session-only. A manual pick/drop of a skipped
  file still works — the list only mutes DETECTION.
- **An unreachable character folder throws** in `fetchDetectedFiles` rather than
  answering "no files" (the walk tolerates unreadable SUBfolders); the hook
  keeps the last answer on error, so a share blip cannot blank the banner.
- **Detection is PROJECT-WIDE as well** (`fetchProjectDetectedFiles` +
  `ProjectDetectedFilesBanner`, mounted at the root). The per-character hook only
  runs while that page is mounted, so a Save As while the studio showed the
  project page went unnoticed (#740). The root banner adds nothing itself — Open
  navigates to the owning character, whose wizard does the work — and excludes
  the character already on screen. Focus REGAIN only: firing on mount would make
  every launch pay for a whole-project walk before the first paint.
- **One native walk, not one per character.** `scan_files_by_ext` (fsutil.rs)
  walks a whole tree in ONE call with the generated directories pruned before
  descending — `DirVisitor::skip_dir`, additive with a `false` default and
  distinct from an `Err` from `enter_dir`, which aborts the walk instead of
  pruning a subtree. A JS `walkFiles` costs a readDir IPC PER DIRECTORY, which
  is what made a per-focus project sweep untenable on a share; the per-character
  scan uses the native call too. Attribution back to owners is pure
  (`attributeToOwners`) and LONGEST-folder-wins, so a character nested inside
  another keeps its own files.
- **The wizard links through the same builders as `DazSceneField`**
  (`lib/scene-add.ts`: `addScenePatch` / `primaryLinkPatch` /
  `useSceneAddValidation`) — extracted, not copied, so linking rules (hair
  seeding, GEN/gender/genesis derivation, the not-already-linked check) cannot
  drift. Scenes and `.hip`s are linked IN PLACE — they already live where they
  belong, unlike the pick/drop flows which may import from outside.

### Daz product scanning (v0.68: unattended)

- **`settings.dimManifestsFolder` arms it, not `project.dazProductsEnabled`.**
  That folder IS the product database, so it is the only prerequisite; the
  per-project toggle now decides ONLY whether the character page shows the
  Products tab. Both `generateCharacterFiles` (which emits the scan config +
  `Scan_Products_<Name>.dsa`) and `fetchProjectScanPlan` read the folder.
- **Matching sees every mapped content directory, and the base-figure Morphs
  roots (runtime v95).** `DthProducts.dsa` asks Daz itself
  (`App.getContentMgr()`) for the mapped content directories — the
  studio-supplied `dazLibraryFolder` only seeds the list — and its
  content-folder synthesis also walks
  `data/DAZ 3D/<generation>/<figure>/Morphs/<Vendor>/<Product>` (the STANDARD
  home of installed morphs, which the vendor walk skips as base content).
  `productFolderKey` extracts the vendor/product pair after `Morphs/` for such
  paths, and a "Folder Match" ties an asset's own source file to a real
  product's folders (for files past the manifest's 60-file cap). The matchers
  are VM-tested over an in-memory tree in `runtime.test.ts`.
- **The last resort works from the asset's own evidence (v95, same release) —
  measured on a real library where the first iteration still left 9 unmatched.** A morph
  frequently exposes NO source file to the scan APIs (`getAssetUri` /
  `getAssetFileInfo` / `getAssetId` all empty while Parameter Settings shows
  the .dsf), so `matchContentFolderProducts` matches a morph to the morph FILE
  named like it (`buildMorphFileIndex` / `matchMorphByFile`): real
  products' manifest morph files ("Manifest Match"), real products' owned
  Morphs folders listed on disk via hidden `ownedBy` records — for files past
  the manifest's 60-file cap ("Folder Match") — and the synthesized morph-root
  folders (`morphRoot: true`, bounded BFS, "Content Folder Match"). Candidates
  are ranked: generation fit (vendors ship same-named morph files per
  generation) outweighs the parameter-path hint (a morph's Path often names
  its product). Real caps sized from real packs: `parseManifestFile`
  keeps every morph basename as `morphKeys` (each with its own file’s
  generation tag, `morphGens`) beside the 60-capped `files` (Shape Shift
  lists 166), and the folder listing budget is 40 dirs/400 files.
  CHILD-NODE morphs are never collected at all: a node with a follow target
  contributes none whatever its name (a geograft is routinely named for the
  figure), and a morph dialed on a fitted item is the item's own fit morph or an auto-follow projection —
  matching them independently produced false positives on generic basenames
  ("Expand_All") — so `getUsedAssets` takes morphs only from root nodes and
  Genesis figures. FLAT texture layouts
  (`Runtime/textures/<Product>/<file>.jpg`) key by the folder alone (the old
  two-segment key swallowed the filename), and an unmatched node's unowned
  texture folder becomes a product ON DEMAND (`textureFolderProduct`, no
  filesystem walk — the loaded texture proves the folder), get-or-created
  through the folder index so sibling parts group under one product. Skin
  folders stay excluded throughout.
- **The results are per SCENE, in `products.json`.** `lib/rom/character-products.ts`
  owns the file shape and `withScans` — a pickup REPLACES the scenes it carries
  and leaves the rest, the same rule the ROM run log follows. Storing the merged
  view instead would let a one-scene re-scan wipe five scenes' products; the merge
  (`mergedProducts`) happens on read, for display only.
- **The pickup deletes its input.** `ingestProductScans` (api/products.ts) parses
  every CSV in the app-data drop folder, writes the store, and only THEN removes
  the CSVs it consumed. A CSV that won't parse is left alone — it may be a partial
  write Daz is still finishing. Runs from `fetchProductScan` (route load + focus,
  `ingest: false` on hover-preload), the Refresh sweep, and the Tools scan's
  completion (`ingestProjectProductScans`).
- **Schema v30 dropped `products`/`productsUnmatched`/`productsScannedAt`.**
  `carryStoredProductsToMeta` reads the RAW definition and writes the store
  before the save that strips them — so it must run BEFORE `storage.saveCharacter`
  at both save sites (`api.saveCharacter`, the Refresh sweep's schema re-save).

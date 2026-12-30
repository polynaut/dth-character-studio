# Domain — the DTH exporter contract

Part of the domain reference — `.ai/domain.md` is the index.

## The exporter contract (measured, not documented upstream)

- Bone-scale frames make the DTH Exporter write per-frame reference skeletons to
  `<export dir>/Reference Skeletons/<figure>_frame_<N>.fbx`. The HDA wants
  **absolute** paths in the CSV `file` column, so the studio writes
  `{{DTH_EXPORT_DIR}}` + `{{DTH_EXPORT_NAME}}` tokens and the generated script
  substitutes the real export dir and figure name when copying the CSV next to
  the exporter output.
- The figure name handed to `doExport` is **scene-suffixed at run time**
  (runtime v40): base `exporterFigureName` + `_` + the resolved export
  subfolder, each segment's first letter capitalized ("Kira" in `summertide/`
  exports as `Kira_Summertide`; nesting `/` → `_`, `,` → space) — otherwise
  every scene subfolder holds identically-named files. The PRIMARY scene keeps
  the bare base name ("Kira", never "Kira_Primary") while still exporting into
  its subfolder — matched by scene KEY, not by the folder name "primary". The
  hair pass keeps its own `<slug>_Hair_<item>` names (unique per item
  already).
- **THREE folders are seeded into every new character** (`seedCharacterFolders`),
  each named by a per-project manifest field: `dazSubdir` (`daz3d` — the Daz
  scenes, and nothing generated), `houdiniSubdir` (`houdini` — the `.hiplc`
  files AND the `daz-export` root inside it since the export-root move; `createHoudiniSubdir`
  only gates seeding it EMPTY, the export root brings the folder into being
  either way, which is why the Settings field is no longer disabled with that
  toggle. A `houdini-project` subfolder appeared inside it until v0.68, retired
  since — see the Generate Houdini project entry), and `exportSubdir` (`export`)
  — the character's FINAL export folder, where what Houdini generates for Unreal
  lands. Generation re-creates that last one too, so characters predating the
  setting get theirs.
  DON'T confuse the two "export" folders: `<char>/<houdini>/daz-export` is the
  Daz→Houdini INTERMEDIATE (derived, fixed, studio-written); `<char>/export` is
  the END of the pipeline (user-owned — the studio only creates it, and the
  Houdini job's fallback `exportDirectory` is its natural consumer).
- The **export directory is DERIVED** (schema v29) — not user data, no picker:
  `<character folder>/<houdiniSubdir>/daz-export` (`characterExportRoot`,
  `lib/scene-subfolder.ts`), the manifest value taken straight. **It moved there
  from `<dazSubdir>/dth-exports`** (runtime v64): nothing in Daz ever
  reopens these files — the `.dth`/`.fbx`/`.abc` exist to be imported by
  Houdini — so they belong one hop from the `.hip` that reads them, and the name
  says whose output it is rather than which tool wrote it.
  The Houdini folder has no per-character rename, so the manifest value is the
  whole answer (the old in-Daz location had to derive from the primary scene to
  survive a scenes-folder rename; that rule went with it).
  Created at character creation (`seedCharacterFolders`)
  and re-resolved on EVERY save, which is how pre-v29 characters migrate off
  their hand-picked path; it needs host context so it resolves in the web
  layer, never in the pure core (migration Case C). Being derived does NOT
  exempt it from `repointCharacterPaths` — a folder move that doesn't
  immediately re-save (`moveCharactersRoot`) must carry it, or a same-batch
  regenerate aims reference paths (and the `hipRefPrefixFor` computation that
  feeds them) at the old location until some later save. `exportPath: ''` survives only as "not resolved yet" (a loose
  root-level definition, or a definition read outside the desktop app).
  Exports are FLAT under it: `<exportPath>/<scene-subfolder>/`.
  The root only shares a level with SCENE SUBFOLDERS when a project points
  `dazSubdir` and `houdiniSubdir` at the same folder (both empty included), but
  `daz-export` (and the legacy `dth-exports`, real until a character's next save)
  is a RESERVED subfolder name anyway — `sceneSubfolderConflict`
  (`lib/scene-subfolder.ts`) refuses it at every place a subfolder is chosen
  (add-with-copy, replace-with-copy, the card's move/rename chip), judged on the
  first segment and case-insensitively. `rom-animations` is deliberately NOT
  reserved: it lives one level deeper, inside each scene's own subfolder, so it
  can never collide with a sibling. Any NEW subfolder-naming path must call the
  same check.
- **A relocation MOVES the already-exported files** (`migrateExportRoot`,
  api/characters.ts → Rust `move_exports`, exports.rs). Written for v29, reused
  UNCHANGED for the export-root move — which is the payoff of deriving the trigger
  from the paths rather than from a version flag: it fires while the stored path
  still differs from the derived one, which the save then fixes. Idempotent by
  construction. "Derived" MUST be the literally same `characterExportRoot(...)`
  call the save makes: while this trigger spelled the anchor differently, a
  character whose layout disagreed with the project default re-fired it on every
  save and moved its exports back and forth between two trees. What moves is
  exactly `EXPORT_FOLDERS_FILE`'s recorded folders, NEVER the whole old
  directory (the default old path WAS the Houdini folder, `.hiplc` files
  included), each losing its dead `<project>/dth-export/` prefix via
  `migratedExportFolder`. After a CLEAN carry the record is dropped (it names
  the old dir; a stale one would aim the housekeeping's delete at the wrong
  tree). After a PARTIAL carry the FAILED subset is kept in the record, still
  filed under the dir the folders physically remain in — that retained record
  is both the housekeeping guard and the retry trigger: the save repoints
  `exportPath`, so "stored differs from derived" goes false, and without the
  record the leftovers were orphaned silently forever. The retry source is
  trusted only when it matches the stored path or sits INSIDE the character
  folder (a byte-copied project's record can name the ORIGINAL project's tree),
  and `..` spellings are refused outright. Failure membership is judged by
  what is still on disk (`exists` per source), never by parsing the Rust
  failure strings.
  `fsutil::move_tree` (shared with dedup's quarantine) does the work — rename
  fast-path, cross-volume copy-then-delete, link-safe, and it never deletes a
  source without a complete copy in hand. The emptied OLD root then goes via
  `remove_dir_if_empty` — only ever when empty, so a folder still holding
  a failed move or the user's own files stays exactly where it is.
- **A relocation reaches a LIBRARY through Tools → Refresh assets, not through
  the version bump.** `migrateExportRoot` hangs off the character SAVE, which
  covers a character you open and nobody else. Refresh is the sweep that visits
  them all. A stored-vs-derived disagreement is a REGEN cause there
  (`exportRootStale` in the sweep loop): the repoint rewrites `exportPath`,
  which the generated `.dsa` BAKES, so relocating without regenerating leaves
  every installed script exporting into the vacated old root — the sweep
  therefore routes such a character through the regen path, where
  `relocateExportRoot` pairs the file move with the `storage.saveCharacter`
  that rewrites `exportPath` (either half alone is a broken state) and the
  regeneration then reads the fresh path. The skip path only RETRIES leftover
  partial carries (see the retained record above), from a fresh definition
  read, and never needs to rewrite anything. A `houdiniSubdir` change in
  Settings → Project runs the same relocate+regen pairing inline at save time.
  **A `RUNTIME_VERSION` bump does not do this and cannot.** It
  makes Refresh visit everyone, but what it triggers is REGENERATION, and
  generation reads the STORED `exportPath` — so the bump alone re-emits the old
  folder into every script and then stamps the new version over the staleness
  that brought the user there, leaving the character reading as up to date on a
  root it never moved off. The trigger has to be the stored path disagreeing with
  its own derivation. Pinned end-to-end in `export-root-migration.smoke.ts` (the
  only layer that can: vitest can't, because the migration is `isTauri()`-gated).
- **Deleting a character with a KEEP flag still drops the export root**
  (`deleteCharacter`, api/characters.ts). "Keep the Daz files" / "Keep the
  Houdini files" spare a whole subfolder, and one of them contains the export
  root — derived, regenerable, and gigabytes. It hung off `keepDaz` while the
  root lived in the Daz folder; since the export-root move EITHER flag arms it, because a
  character never saved since the move still has its exports at the old location.
  Two candidate roots therefore: the DERIVED one, and the character's STORED
  `exportPath`. The stored one is user data for anything not saved since v29
  (free directory picker), so it must pass three tests — no `..` segment
  (containment is a plain prefix compare that cannot see through traversal),
  inside the character folder, AND named `daz-export`/`dth-exports`.
  Containment alone is not enough:
  the picker's most natural pre-v29 answer was the Houdini folder itself, which
  is contained, and a `keepHoudini` delete would then have recursively removed
  the folder the flag exists to spare. Pinned in `delete-character.test.ts`,
  including that case.
- **What ONE scene's export set actually is** (measured 2026-08-20 on a real
  character, `Ita`, primary scene): `Ita.dth` (670 KB), `Ita.fbx` (31 MB),
  `Ita.abc` (24 MB), `Ita.zip` (**998 MB** — the exporter's own bundle, which
  nothing in the studio reads or has ever documented), `Ita_experimental_rom.fbx`
  (9 MB), one `Ita_Hair_<item>_grooms.abc` per groom (15–40 MB each) and the
  delivered `Ita_pose_asset.csv`. The FINAL tree beside it is
  `export/Ita/{DTH_Ita.dth, Animation Curves/*.txt, Skeletal Meshes/SKM_Ita.fbx}`
  — that last one 178 MB. Two things follow and are load-bearing elsewhere:
  every name in both trees is the export base name plus nothing, `_`, or `.`
  (which is what lets ONE prefix rule retarget the lot), and one scene's exports
  are routinely a gigabyte — so anything that deletes them says how much.
- **Renaming a character DELETES its exports; it does not rename them.**
  The trigger is that the name is baked in three places at once: the file NAMES
  (`exporterFigureName` above), the character FOLDER the absolute references
  point into, and — measured on that same real `.dth` — the file CONTENT:
  `{"DTH Version": …, "Character Name": "Ita", "Fbx Rom Path":
  "…/primary/Ita.fbx", "Alembic Rom Path": …, "Experimental Rom Path": …}`. A
  file-level rename would leave the HDA importing a figure that still calls
  itself by the old name, from sibling paths that no longer exist. So the honest
  move is the one the user asked for: clear both trees, and re-export.
  The flow (`api/rename.ts`, pure rules in `lib/rom/rename-exports.ts`):
  `fetchCharacterRenameImpact` measures the two trees BEFORE the rename (that is
  the only moment they are still findable) and the dialog itemizes them with
  sizes; nothing is shown at all when both are empty, which is the "just rename
  it" case. `applyCharacterRenameCleanup` then runs AFTER the save+generate —
  by then the folder has moved and `exportPath` is re-derived, so the exports it
  clears are the old-named files sitting under the NEW folder. It clears whole
  ROOTS (both Daz candidates behind three rails — no `..`, inside the character
  folder, NAMED like an export root — plus `<char>/<exportSubdir>`, which needs
  a fourth: never the character folder ITSELF, which is what an empty
  `exportSubdir` resolves to) and puts them back empty, because both are seeded
  folders. `exportWipeTargets` is the single OWNER of that rule:
  `deleteCharacter`'s keep-flag delete asks it for the same two Daz roots
  (`kind: 'daz'`) rather than writing the rails out a second time — it wants the
  Daz pair only, because a delete that spares the user's Houdini files must
  spare what Houdini WROTE too.
  It deliberately does NOT run the export: that is the user's twenty minutes.
- **…and then follows itself into every linked Houdini project** — the `retarget`
  op (`op_retarget`, material_utils.py; `retargetHoudiniReferences`,
  api/houdini-material.ts). This is the THIRD `$JOB`-adjacent op and it cannot
  be either of the other two: `defaults` fixes what the user picks afterwards,
  `repath` REPAIRS a break and may only ever write a path whose file it has
  VERIFIED — and a rename leaves nothing to verify, since the old set was just
  cleared and the new one does not exist until the user re-exports. Writing on
  the strength of what the studio just DID, rather than of what is on disk, is
  the whole point. Two swaps per stored reference (`_retarget_value`): the
  character folder on an exact case-insensitive prefix match (never a guess —
  the caller hands over the pre-rename folder from the impact read rather than
  re-deriving it from two names, which a hand-renamed folder or a `uniqueFolder`
  fork to "Nova (2)" would get wrong), then the export base name on the LAST
  path segment. That second rule covers `<name>.dth`, `<name>_Summertide.abc`,
  `<name>_experimental_rom.fbx`, `<name>_pose_asset.csv`,
  `<name>_Hair_<item>_grooms.abc`, the reference skeletons AND a hand-pointed
  `export_directory` ending in `export/<name>/` — see the measured listing above
  for why one rule is enough. Its KNOWN limit, pinned as a case in
  `retarget-value.test.ts`: only the LAST segment is name-swapped, so a
  reference reaching INTO the final tree
  (`…/export/<name>/Skeletal Meshes/SKM_<name>.fbx`) comes back with its folder
  swapped and the two `<name>`s intact. Nothing the studio emits stores such a
  path — the HDA builds that tree from `export_directory` + the character name
  at cook time — and on a user's own node it is reported as `foreign` rather
  than rewritten; if either stops holding, that case is the one to fix. Plus `import_character_name`, which the HDA concatenates onto
  `export_directory` to build its OUTPUT folder, so a stale one keeps writing
  into the old tree even when every import path is right; it is overwritten only
  while it still holds the old slug, and REPORTED (`keptNames`) when the user
  has typed their own. Only DazToHue nodes are written — a matching path on the
  user's own nodes comes back in `foreign`, the same line `_shorten_job_ref`
  draws. `$JOB` is repointed first (a rename MOVES the folder), for projects
  inside the character folder only, the same pairing `character-zip`'s import
  uses. The rule itself
  (`_retarget_value`) is Python, and `material_utils.py` imports `hou` at module
  scope — so it is pinned by EXTRACTING the two functions and exec'ing them
  under a stock interpreter (`houdini-runtime/retarget-value.test.ts`, 20
  measured cases; skipped only OFF CI, when no `python3` is on PATH). The smoke
  specs cannot reach it — the Playwright fake echoes the studio's request back —
  so what they pin is the studio's half: the dialog, the cancel, the exact
  payload. Best-effort throughout: hython may be unpaired, and the rename has
  already landed — so `houdiniUtilsReady` is asked BEFORE the dialog, the dialog
  says so, and every failure is a warning naming its fallback rather than an
  exception. What the drawer's "Make paths portable" could do instead: nothing.
  Its donor needs the file to exist, and after a rename NO stem matches either
  the old set (gone) or the new one (different stem) — so this op is the only
  thing that can fix it, which is why it is not optional.
- **A Houdini project generated before a relocation still names the old folder.**
  Its imports break TOGETHER, so `_repair_import_refs`' sibling donor has nothing
  to read the new location off — hence the second donor, `_relocated_donor`
  (material_utils.py): the studio passes the character's current export root as
  `exportDir` — DERIVED by `scanExportRoot` (api/houdini-material.ts) from the
  project + character scope, never taken from a caller or from the stored
  `exportPath`, so the scan and the repath cannot spell it differently — and a
  broken path is rebuilt as `<root>/<its own scene subfolder>/<its own stem>`
  (each parm probed with its OWN extension, so a node with no `.dth` filled in
  still repairs), written only when that file EXISTS.
  **Three things have to line up or the repair is unreachable**, and each was a
  real bug before it was a rule:
  1. `exportDir` reaches the **scan** too, not just the repath (`op_scan` →
     `_project_ref_info(export_dir)`). The scan runs `_repair_import_refs` dry to
     produce `refs.broken`, so without it a moved root reports NOTHING broken.
  2. `planRepath` (`houdini-defaults.ts`) counts **all three** kinds of work —
     `collapsible` + `hipRelative` + `broken` — because it is also the GATE: the
     Utils button is disabled on an empty `targets`. A moved-root project has
     only the third; a pre-v63 project has only the second.
  3. The scan CACHE key (`scanKey`, api/houdini-material.ts) includes the export
     root. A verdict about paths is not a property of the `.hip` alone, and the
     move changes every one of them without touching the file — on mtime alone
     the store keeps serving the pre-move "all resolve".
  Then it surfaces as the card's `broken-refs` badge → Utils → **Make paths
  portable**. `refs.missingTextures` rides the same scan but ends the chain
  early: it is badged and listed, and there is deliberately no repair (a missing
  Daz texture is fixed by reinstalling the product), so it is NOT counted by
  `planRepath` and never gates the button. The TS half of that chain is vitest-pinned
  (`houdini-defaults.test.ts`, `houdini-validate.test.ts`). The Python half has
  no committed test — the repo has no Python harness, `material_utils` runs only
  inside hython. `_relocated_donor` itself touches nothing but `os.path`, so it
  WAS verified ad-hoc (2026-08-09) by stubbing `hou`, importing the module and
  running it against a real temp tree: the post-move layout, a second scene keeping
  its own subfolder, a set whose `.dth` was never exported, an unrelated dangling
  path (correctly refused), a missing/absent root, backslash input, and a flat
  layout. What that does NOT cover is everything around it — `parm.eval()`,
  `unexpandedString()`, the save — so the end-to-end repair is still worth a
  **Dry run** on one real pre-move project before it is trusted.
- The export directory owes nothing to Houdini (schema v27's per-character
  Houdini project folder went in v29) — the dependency runs the other way: a
  `.hip` reaches the exports by plain relative navigation (`$JOB/…`, below).
- **Generate Houdini project**: `generateHoudiniProject` (api/houdini.ts) →
  Rust `create_houdini_project` (houdini.rs) runs
  `<houdiniInstallFolder>/bin/hython.exe -c` to start a FRESH scene, build
  the DazToHue network BY RUNNING THE DAZTOHUE SHELF TOOL'S OWN SCRIPT
  (hou.shelves.tools — the ground truth; measured on 2.x it builds a geo
  holding the Import→Skin→…→Export SOP chain, and the assets are all
  SOP-level). Deliberately NO template scene and NO synthetic fallback — a
  template rots across versions, and a hand-built approximation is a
  non-working network that looks done; a failed/absent tool leaves the scene
  EMPTY (half-built nodes destroyed) and the UI says to click the shelf tool.
  hython gets HOUDINI_USER_PREF_DIR = the version-MATCHED Houdini docs
  folder (`lib/houdini-version.ts` pairs install `Houdini X.Y.z` ↔ docs
  `houdiniX.Y`; no match = hard error + live Settings warning) — inherited
  env resolved the prefs elsewhere and no otls loaded (measured). It bakes
  `$JOB = <character folder>` (hou.putenv — the programmatic Set Project,
  saved with the hip; the character folder since v0.64, because only a `$JOB`
  ABOVE `$HIP` lets Houdini's file picker collapse hand-picked export paths to
  `$JOB/…` and keep the project movable) and saves `<name>.hiplc` in the
  houdini folder: `houdini/<name>.hiplc`. Every one of a character's scenes
  sits in that one folder, so they share one `$HIP` and Houdini's own
  `$HIP`-relative output (render/, geo/, backup/) collects there for free.
  A dedicated `houdini-project/` subfolder (one per character, fixed name)
  was created beside the scenes until v0.68 and could never attract any of
  that output — `$HIP` is DERIVED from where the hip sits and Set Project
  sets `$JOB`, not `$HIP` — so it stayed empty; `sweepHoudiniProjectDirs`
  (api/houdini.ts) now removes the EMPTY leftovers on every generation (Rust
  `remove_dir_if_empty`, symlink-refusing, houdini.rs), and a NON-empty one
  (a pre-v0.64 project's real `$JOB` output) is kept and named in the Refresh
  assets report. `removeGeneratedHoudiniProject` deletes only the `.hiplc`.
  Generated projects (hip directly in the houdini folder) are studio-managed;
  hand-linked ones stay unlink-only. **RENAMING a project file is safe where
  moving it is not, and that follows from the anchors above**: `$JOB` (the
  character folder) and `$HIP` (the folder the hip sits in) are both FOLDER
  variables, so no baked reference names the file itself — `$HIPNAME`/`$HIPFILE`
  would, and nothing the studio writes uses them. So `renameHoudiniProject`
  (api/houdini.ts) renames in place and the caller repoints `houdiniProjects`,
  while copying stays a copy. Two rules on it: the EXTENSION is carried over,
  never assumed (`.hip`/`.hiplc`/`.hipnc` encode the licence tier — rewriting a
  commercial hip to `.hiplc` mislabels it), and the card offers the rename only
  for a project INSIDE the character folder (`insideCharFolder`, the same gate
  the Daz scenes use — the studio does not rename files in the user's own tree).
  The scan store is keyed by hip PATH, so a rename orphans the old verdict and
  the card reads unscanned until the next sweep — which the linked-set change
  kicks off immediately. That is the honest answer, not a bug to migrate around. Returns whether the network was created
  (HDA not visible to hython → empty scene, UI says "add it from the shelf");
  the UI (houdini-projects-field "Generate project" dialog, name prefilled
  `<Project>_<Character>`) links the result as a Houdini card. Fails loud
  when the scene name already exists or a prerequisite is missing.
  **The fresh network is PREFILLED** (`buildHoudiniPrefill`, houdini-jobs.ts —
  pure, unit-tested; applied by the hython script off the `DTH_PREFILL` env
  JSON, per-parm best-effort so an older HDA just skips what it lacks and
  generation can never fail on it): the CHOSEN scene's import paths
  (`import_character_{dtu,fbx,alembic,rom_fbx}_file` — the ROM FBX is the
  exporter's `<name>_experimental_rom.fbx`, measured on a real export), the
  PoseAsset CSV (`pose_asset_csv_file_path` — needs the CSV-path-driven
  PoseAsset release: absent in 2.5, shipped in the standalone
  `DazToHuePoseAsset.hda` 2.5.1, measured 2026-08-10),
  `export_directory` (TRAILING SLASH — the HDA concatenates it with the
  character name), `import_character_name` (prefilled paths may bypass the
  HDA's auto-fill), and `import_skinning_method` (`characterSkinning`'s
  dqs→`dualquat` / linear→`linear`). Paths ride the same `hipRefPrefixFor`
  prefix as the CSVs — since runtime **v66** that is `$HIP/daz-export/...` for
  the managed layout (every linked project in ONE folder with the exports under
  it), falling back to `$JOB/<houdiniSubdir>/daz-export/...` when projects are
  spread across folders or the export root sits beside rather than under the
  houdini folder — when the gate passes and the project's path style is `hip`;
  absolute otherwise.
  Two things that look like details and are not:
  - **`scenePath` picks the scene** (v0.68 — the Generate dialog's picker, shown
    only with more than one linked scene; an unknown value falls back to the
    primary). Every scene exports into its OWN `daz-export/<subfolder>/` under
    a scene-carrying name, so the pick IS the wiring: before it, a multi-scene
    character's every generated project imported the primary's set and re-aiming
    it was five hand edits. One project per scene.
    **The gate is the scene COUNT and nothing else — that has history.** #782
    also hid the picker for a character's FIRST project, reasoning that the
    first project is the main one and the primary is what everyone answered
    anyway. True of the common case and still the wrong trade: the shortcut
    did not remove a question, it answered one silently, and the answer was
    only observable by opening the finished network. #939 put it back. A
    character whose first project is for an outfit scene had no route to it at
    all — a throwaway project first, or those same five hand edits. See "A
    default is not a decision" in `.ai/conventions.md`.
  - **`export_directory` is the OTHER end of the pipeline** and must never be
    derived from the import paths. The imports READ the Daz→Houdini
    intermediates under `daz-export` (large, regenerable, not backed up);
    this is where Houdini WRITES for Unreal — the character's `export/` folder
    (the project's `exportSubdir`), resolved by the CALLER since only the host
    knows that subdir, and given its own `hipRefPrefixFor` against that folder
    so it comes out `$JOB/export/` (runtime v63; `$HIP/../export/` before it) —
    and it STAYS `$JOB` under v66's `$HIP` swap, because this one folder sits
    beside the houdini folder rather than under it, so `$HIP` cannot reach it
    without the `..` v63 removed. Houdini's own picker agrees: it writes
    `$JOB/export/` here even when `$HIP` is the preferred variable (measured).
    The Skin node's clothing-vs-body shape lists are NOT
  prefilled: they are black-boxed multiparms, the export files may not exist
  at generation time, and the node ships its own "Auto-Populate Skinned
  Shapes" button for exactly that job. Applied parms come back as the
  report's third segment (`prefilled` on `GeneratedHoudiniProject`).
  The script's tail re-runs the Import node's own TIMELINE routine (v0.86 —
  playbar range from the Alembic's `Alembic SOP Info` Start/End rows,
  force-cook, frame 0; the node's Python, shared by mrpdean) because the
  `.dth` callback that normally triggers it is best-effort and skipped when
  the export hasn't run; the range read back is the report's FIFTH segment
  (`range` on `GeneratedHoudiniProject`, null = no Alembic to read — normal
  for a pre-export generation; under hython the range comes off the FILE,
  because the info tree has no such rows there). Full story + the scan/badge/repair legs:
  `domain-rom.md` → "The rate those frame numbers mean".
- **The Unreal leg** (v0.75): the project window's footer bar links
  `.uproject` files; each card's Utils button (🔧, the linked-asset card
  language — v0.86; it was a dedicated install button through v0.85) opens the
  `UnrealUtilsPanel` DRAWER, whose **Install** tab is a checklist, not a
  one-shot copy: DTH content (`install_unreal_dth` — the release's
  `Unreal Engine Content/DazToHue` → `Content/DazToHue`), the studio's own
  bridge, plus every configured plugin build matching the project's engine
  version, each installed with overwrite (a checked item is explicit intent;
  installs copy over, never delete first). **Pre-checked = what the project is
  MISSING** (`preselected`): an item already installed starts OFF — the one
  exception is an installed-but-STALE bridge (the only row whose version the
  studio can judge, via `bridgeOutdated`), which is offered like an absent one.
  The engine version is read from the `.uproject`'s `EngineAssociation` at
  drawer-open (`unreal_project_state`) and NEVER stored — a project can be
  retargeted in Unreal any time; a GUID association (source build) lists every
  build UNCHECKED instead, because a wrong plugin binary is a startup error in
  Unreal. The card carries ONE amber mark for "this project still needs
  something" (no DTH content, or a stale bridge) and clicking it opens the same
  drawer — the wrench itself is neutral, so the signal cannot live on it. Plugin sources are the `unrealPluginFolders` setting, scanned by
  Rust `scan_unreal_plugins` (a bounded 3-deep walk covering three shapes: a
  plugin folder, a folder of plugins, a multi-build root
  `…/UE_5.7/Plugins/…`). Which engine a build is FOR: the deepest PATH segment
  holding a POSSIBLE engine version wins (major `4..=9` — `plausible_engine_major`;
  a `KawaiiPhysics_5.7_1.21.0.zip` names the plugin's version too and a
  `MyPlugin_2024.1` names a year, and believing either hides the build from
  every project, since matching is by equality), falling back to the
  `.uplugin`'s own `EngineVersion` under the same rule — the path is the signal
  the user can see and fix, a stale manifest field is neither; no version
  anywhere = offered for every engine, which is the deliberately safe answer.
  Matching is TS (`lib/unreal-install.ts`): one build per plugin NAME (the
  install target is `Plugins/<uplugin stem>` — two builds of one name would be
  two writes to one folder), ranked by `buildRank` — a build whose `BuildId`
  equals the engine's beats an exact version LABEL, which beats any-engine,
  which beats a build whose BuildId proves it cannot load. Engine detection
  (`unreal_engine_installs`: HKLM `SOFTWARE\EpicGames\Unreal Engine` subkeys'
  `InstalledDirectory`; the registry can outlive an uninstall — measured on
  the dev machine — so paths are existence-probed) feeds the Settings list
  and the BuildId matching above. Creating the Unreal project itself is
  Unreal's job: the bar's ✨ Generate (a Blueprint-only skeleton bound to a
  detected engine) shipped in v0.76 and was removed one release later —
  Unreal's New Project screen owns the template decision, and a bare
  no-template project is almost never what a production wants. Linking a
  hand-made `.uproject` is the one path.
- **Running a DazToHue shelf tool is now a shared strategy, used twice.**
  `create_houdini_project` (houdini.rs) builds a network by `exec`-ing the
  `daztohue` shelf tool's own script; `op_refresh` (material_utils.py, v0.72)
  does the same with **Refresh Assets** — the vendor's answer to a `.hip` still
  carrying the asset definitions it was built with after the installed DazToHue
  release changed. Neither reimplements what the tool does: the tool's script IS
  the ground truth for that release, so both track a new DazToHue automatically.
  What that costs, and what the code therefore has to do:
  - **The exact tool label is UNMEASURED.** `_refresh_tool` matches a
    normalized label/name containing `refreshassets`, preferring a shelf whose
    own name says DazToHue, and on a miss reports the DazToHue tools it DID see
    — the same diagnosis posture as the generator's `visible` node-type list. A
    miss must be actionable, not a flat "not found".
  - **Nothing detects staleness, before or after.** A `.hip` records no DazToHue
    release, so the refresh is an ACTION on every readable project and never a
    check with a verdict (and it is never preselected in the General tab,
    nor part of its "N of M checks" count, for that reason).
  - **The studio keeps its own record instead** (v0.88,
    `lib/rom/houdini-refresh-store.ts` → app-data `houdini-refresh.json`): per
    linked `.hip`, the DTH release that was active when the studio last RAN the
    tool on it, plus a `lastSeenDthVersion` for the machine. That is a fact
    about what the app did, never a reading of the file — so a project with no
    entry is `unknown` (offered, not diagnosed), never `stale`, and the entry
    carries no mtime (re-saving a scene in Houdini does not undo a refresh).
    It is what makes the cross-project offer possible at all (below); it is
    still not the staleness warning backlog C9 asks for, which would need the
    release each project was BUILT with, and only DazToHue can record that.
  - **Tools → Refresh assets offers the Houdini half** (v0.88,
    `api/houdini-refresh.ts` + `components/tools/houdini-refresh-offer.tsx`).
    The studio's own refresh fixes the DAZ side; when the record above shows the
    DTH release CHANGED since it last looked, the run then offers to sweep every
    linked `.hip` (union of `character.houdiniProjects` across `sweepTargets`,
    deduped case-insensitively, existence-filtered) through the same `op_refresh`.
    Four rules earn their keep, all tested in `houdini-refresh-store.test.ts`:
    a first-ever look records the release and offers NOTHING ("never looked" is
    not "it changed"); dismissing writes nothing, so the offer returns next
    refresh; a project stamped with the active release is skipped; and a sweep
    with ANY failure stamps the successes but does **not** advance
    `lastSeenDthVersion`, so the next refresh re-offers exactly the remainder —
    the common failure here (DazToHue not installed for this Houdini) is one the
    user fixes and then expects to retry. The sweep's backups are never handed
    to `discardHoudiniBackups` on the way out, and its report shows **Undo this
    run** on SUCCESS too (unlike the drawer's `RefreshReport`): reverting one
    project to the previous DTH release is a want that arrives days later. An
    Undo also DROPS that project's entry (`forgetRefreshed` →
    `noteHoudiniRefreshUndone`) — the file is back on the old definitions, so a
    kept entry would bucket it `current` and retire it from every future offer.
    **One record, every entry point** (`recordRefreshRun`): the Utils drawer's
    Refresh assets runs through the same `runHoudiniAssetRefresh` as the sweep,
    so a project refreshed there is stamped too and the sweep skips it. The
    release is marked seen only once EVERY linked project is `current` after the
    run — judged against the whole linked set, never the report's own length —
    which is what lets a one-project drawer run stamp without retiring the
    offer for the rest of the library.
    **Progress:** the request may carry a `progressPath`; `op_refresh` writes
    `{step, steps}` there (one step for hython being up, two per project: opened,
    done), and `runMaterialUtil` polls it for `onProgress`. The Rust command
    still returns only once hython exits.
  - **A refresh never overwrites a backup — so there is nothing to warn about.**
    `op_refresh` does NOT use the rolling `_backup`: it calls `_refresh_backup`,
    which writes a NEW `backup/<name>_dthbak_refresh_<YYYYMMDD-HHMMSS-micro><ext>`
    per saved project and then keeps the newest `REFRESH_BACKUPS_KEPT` (5) of that
    project's refresh copies (the fixed-width stamp makes name order = time order;
    the microseconds make two saves unable to share a name). Remo's rule
    (2026-12-05): "always back up, never lose one". The refresh copy is how a
    project goes back onto the previous DTH release, often days later — after
    other drawer runs would long have overwritten a rolling copy. Consequences:
    the sweep has NO at-risk marker, no destructive line, no consent switch (an
    earlier design probed `studioBackupPath` and gated the run on a "Let it"
    Switch — retired with the overwrite it guarded); the drawer does not hand
    refresh copies to `noteBackups`, so its close prompt never offers to delete
    them; Undo keeps working because `isStudioBackup` (TS) and
    `restore_houdini_backup` (Rust, `contains("_dthbak_refresh_")`) both accept
    the name. Only a SAVED project gets a copy (unchanged / failed / dry run
    write none) — smoke pins all four plus "older copies untouched".
  - **The dialog is the decision; the caveats are one click away.** Everything
    this action cannot promise is true and worth saying — third-party code, no
    verdict on either side, a weaker dry run, a rolling backup — and it once
    filled six paragraphs of the dialog's surface. Six paragraphs of hedging is
    not honesty, it is a wall that gets skimmed, and skimming costs exactly the
    attention the destructive line needs (measured against itself: the trim
    roughly halved the dialog — measured at 1280×900, 523px → 284px). The surface now carries
    the release line (which still names the MECHANISM, "a `.hip` keeps the asset
    definitions it was built with until DazToHue's own Refresh Assets runs in
    it", and not the verdict "your `.hip` files still hold the old definitions" —
    the studio cannot know that, which is the whole point of the list below it),
    ONE list
    (file · characters · at-risk marker · last release, under a "Last refreshed
    by the studio" header — the header is what makes a bare "never" honest), the
    consent line, and the buttons; the rest lives in the `OfferInfo` InfoPopup,
    which is where the app already keeps this. At-risk backups are marked ON the
    rows rather than listed again below: same projects, and a second list of the
    same names reads as twice the work.
    **Moving text behind an "i" is only honest if it can be read there.** The
    first version of this popup was 664px tall in a 900px window and ran off the
    bottom, taking "close the projects in Houdini first" with it — see
    `gotchas-web.md`, "An InfoPopup longer than the room under its 'i'". The
    popup scrolls now, and the smoke spec asserts `toBeInViewport`, not
    `toBeVisible`.
  - **`changed` is `hou.hipFile.hasUnsavedChanges()` read after the tool ran**,
    and a project is saved only when it says yes. That is an observation about
    the scene, NOT a claim about what the third-party tool touched — the UI
    copy is worded to match, and the dry run promises "the file was not saved"
    rather than "nothing was written".
  - **Untested against a real DazToHue shelf** as of v0.72 — the smoke specs
    drive the studio's half against a fake that never runs a shelf tool.
- **The project folder is DELIBERATELY empty**, and that is
  not an oversight to fix. `hou.putenv` sets the `$JOB` VARIABLE and nothing
  else; Houdini's File → Set Project additionally materializes the standard
  skeleton (geo/render/tex/…), but that half is compiled into the GUI — `hou`
  exposes no project API whatsoever (measured: the only matches on /project/i
  are `cameraProjection` and `imageLayerProjection`), and `MainMenuCommon.xml`
  registers the menu entry as a bare `h.set_project` action ID with no script
  behind it. hython cannot invoke it, so a skeleton would have to be a
  hand-rolled folder list of ours that drifts from SideFX's. Don't. The empty
  folder is what the user wants (pre-made folders are noise), and every ROP that
  writes there creates its own output folder on first use via its Create
  Intermediate Directories toggle — the absence of an API is itself the hint
  that Houdini expects exactly that.
- **The `dth-exports` junctions are RETIRED (v0.63); what remains is the
  SWEEP.** Earlier versions planted NTFS directory junctions named
  `dth-exports` beside every linked `.hip` and inside the shared
  `houdini-project/` folder so `$HIP/dth-exports/…` paths could resolve;
  reparse points fought Perforce/backup tooling and doubled the folder in
  every file picker, so generated paths are plain-relative now — the
  `hipRefPrefixFor` gate in the bone-scale row above is the WHOLE emission
  rule, and nothing on disk backs it up. The sweep: `sweepExportJunctions`
  (api/houdini.ts) runs on **EVERY generation** through the one funnel
  (`generateCharacterFiles`), removing leftover junctions from exactly the
  places the old code created them — each `hipAnchorDirs` dir, the character's
  houdini folder, and `houdini-project/` — so existing projects shed theirs on
  the next save/refresh, no separate migration. Rust `remove_junction`
  (junction.rs) is strictly reparse-point-safe: it verifies via
  `symlink_metadata` that the path IS a junction before `remove_dir`, refuses
  a real folder (`"not-a-junction"` — the actual export root is itself named
  `dth-exports`, which was the export ROOT's own name until the export-root move — and the
  sweep deliberately keeps hunting the LEGACY name, `LEGACY_EXPORTS_FOLDER`,
  never `EXPORTS_FOLDER`, because the live root now sits in a folder the sweep
  looks in), and reports `"absent"` for nothing-there. Best-effort — a
  locked link waits for the next generation — and the removed paths surface in
  Tools → Refresh assets as "removed N leftover dth-exports junction(s)"
  (`sweptJunctions` on the generate result). The junction-CREATION code
  survives only as a test helper: the sweep's test builds one to prove
  removal never eats the target.
- **Which projects a scene selection involves.** A network's identity is the
  `.dth` it imports (`import_character_dtu_file`) — the studio wrote that file
  at a path it computes (`sceneDthPath`), so it names the Daz scene exactly,
  unlike a node or network-box name the user renames freely. 456.py matches on
  it at export time; the DTH Export panel matches on the same FIELD without
  opening a `.hip` because the background scan records every project's imports
  (`materialScanProject.imports`, hython `_scene_dth_imports`, stored per
  character in `houdini-scan.json`). `hipsForSelectedScenes` (pure) turns
  "these scenes" into "these projects".
  The two sides do NOT normalize identically, and the rule is built around
  that: 456.py's `normalize()` compares through `os.path.realpath` (folding a
  mapped drive to its UNC target and the retired junction spellings old `.hip`s
  still store), while `_scene_dth_imports` uses `os.path.normpath` and
  `sceneDthPath` resolves nothing physical at all — so two spellings the RUN
  folds together can compare unequal in the dialog. Hence a project only ever
  LEAVES the run on a positive match against a DESELECTED scene. Three cases
  keep whatever is ticked instead: a project the scan has not reached, an old
  store entry (`imports: []`), and one whose imports match neither the selected
  nor the deselected scenes — that last is the spelling case, and dropping on
  it would be ignorance wearing knowledge's clothes. A wrongly-kept project
  no-ops in Houdini; a wrongly-dropped one silently skips the Houdini half of a
  run the user asked for.
- **The Houdini export handoff — "Export too" (COMPLETE).** After a Daz bulk
  export, the DazToHue export nodes in a Houdini project run for the scenes the
  user ticked. The panel
  lists the character's linked projects as checkboxes with their own **Mode**
  dropdown (`HOUDINI_MODE_OPTIONS` in `dth-export.tsx` — just `export-selected`
  and `skip`; "export every scene" is what ticking every scene already means, so
  that mode went away). Pieces: `lib/rom/houdini-jobs.ts` (job/result contract,
  `houdiniRunStateFrom`),
  `lib/rom/houdini-runtime/456.py` + `headless_export.py` (Houdini's half),
  `api/houdini.ts` (`startHoudiniExport`/`fetchHoudiniRunProgress`) and Rust
  `launch_houdini_job`/`houdini_running` (houdini.rs).
  Both scripts are written into `<appLocalData>/houdini-scripts/` **before
  every run** — not installed once — so they are self-repairing and always
  match the app version. `HOUDINI_SCRIPT_PATH` is deliberately NOT touched
  anymore: MEASURED 2026-08-11 (first headless run), Houdini runs a `456.py`
  found there on the startup EMPTY scene too — the job was consumed against it
  ("nothing to export" in 2 s) and `closeWhenDone` exited hython before the
  project ever loaded. The bootstrap execs 456.py itself, exactly once, after
  the load.
  The run's own watch outlives the Daz batch: the batch finishes and reports,
  THEN Houdini opens (`starting` — 456.py runs only after the scene has loaded,
  which is a long silence on a big project), works (`running done/total`) and
  finishes. Liveness comes from `houdini_running`, without which a result file
  stuck at "running" after the user closed Houdini would poll forever.
  The DAZ leg has its own live channel since Runner v1.2.0: the job file
  carries `progressLogPath` (app-data `export-progress.log`, truncated at
  handoff AND at pickup) + per-row `steps`; the Runner writes the
  `[<percent>] <message>` lines it owns and the generated scripts (runtime
  v72, `dthProgressLog`) append the interior steps on the same per-scene
  scale (`jobStepsForMode`: 5/4/2). `fetchExportRunProgress` parses the log
  (`parseExportProgressLog`/`exportProgressStateFrom`, pure) into
  `running.step`; the header's `ExportPipelinePanel` renders every leg.
  **THE DISPLAY IS ONE TASK LIST + ONE BAR** (Remo, 2026-08-13 — it was a
  card column, a tail-mode log window and a two-level meter row, three
  readouts saying the same thing three ways):
  - **ONE ROW PER JOB**, built by the pure `lib/rom/export-cards.ts`
    (`dazTaskCards`/`houdiniTaskCards`/`unrealTaskCards`): a selected Daz scene
    (`EXPORT_MODE_LABELS[mode]`, "ROM + Export"…), a DazToHue
    NETWORK (not a `.hip`), an export set going into ONE Unreal project — two
    sets into one project are two imports, so two rows. Rows carry
    `label` (the unit's own name), `detail` (what will happen to it) and
    `context` (where — the `.hip`, the `.uproject`), all on ONE line per row
    (label + "detail · context" inline, truncating — the two-line card read
    as a card column again). Finished rows STAY, ticked
    off; the list is the whole run, not what's left. The list renders
    BOTTOM-UP (Remo, 2026-08-14 — "the latest task at the bottom"): first job
    at the bottom, later ones stacked above, ordinals still counting in RUN
    order, and the scroll pins the run's front row (active, else freshest
    finished) to the bottom edge — queue above, history below the fold — via
    scrollTop arithmetic, never scrollIntoView (which walks every scrollable
    ancestor and can drag the page). The whole panel is ABSOLUTE, anchored
    above the header's button row and `inset-x-0` to it, so it is exactly as
    wide as the buttons (it used to bring its own `min-w` and out-grow them)
    and a run starting can never resize the header.
  - **ONE bar**, `runPercent(tasks, activeFraction)`: finished rows plus the
    active one's own share (Daz = the progress-log percent; Houdini = the HDA's
    phase-line count over ~9, measured on a full node run, capped at 95%;
    Unreal = a flat 0.5 while importing — it has no signal). Rows are counted
    EQUAL, which they are not (a ROM build is tens of minutes, an import is
    seconds) — nothing here can weigh them, and equal steps are at least
    predictable. With no rows at all the active fraction IS the answer.
  - **ONE status line** printed on the bar: the newest thing the run said, and
    only that (`exportProgressStateFrom` strips the `[pct]` bracket and
    `<stem>: ` prefix for display — the on-disk format is unchanged; the HDA's
    own lines keep their `Houdini; ` prefix, since they say nothing about
    where they came from). The transcript is GONE with the log window: per-leg
    full output lives on disk (Runner progress log, `.dth_houdini_console.log`,
    the Unreal editor log), which is where a post-mortem was read anyway.
  Honesty rules the rows keep: a Daz row shows no mode when the window only
  ADOPTED the run (a job file carries rows, never the panel's choice — hence
  `ExportRunProgress.mode`, restored from the sidecar for the owner); an Unreal
  row says "Re-import" only from the send plan's own probe
  (`UnrealSendPlan.located`, refined by `startUnrealImport`'s per-set
  `existing`), a plain "Import" when nobody looked — and a set the probe says
  the project has NEVER held gets no row at all, because the send drops it
  (re-import only; see the third-leg bullet).
  The scripts log step START markers too ("generating ROM", …) at the
  already-reached percent. No mid-run toasts: the one report fires at the very
  end.
  The live **Working** button IS the interrupt (both legs, `WorkingButton` in
  dth-export.tsx): hover swaps the spinner for a stop mark and the tooltip
  leads with "Click to interrupt"; the click stops the run itself at its next
  safe point and drops the queued Houdini projects with it. It replaced a
  separate Interrupt button beside an INERT Working button (the pair
  out-grew the panel above it), which had itself replaced the modifier-hidden
  Abort/Stop-watching. The stray-click worry that made Working inert (a click
  used to drop the WATCH, reading as "the export vanished") no longer
  applies — a click now stops the RUN, loudly and safely (the leftover-file
  hatch lives in Settings → App Data — see the claimed-batch bullet below).
  RELOAD SURVIVAL: every character handoff writes its plan to the app-data
  sidecar `export-run.json` (characterId, startedAtMs, houdiniProjects/mode,
  scenes, the Daz `mode`, the Unreal targets/sets; deleted on every run end).
  The owning character's editor passes its id as `fetchExportRunProgress`'s
  watcher and RESTORES the full watch from the sidecar after a reload — clock,
  rows (re-armed from the run's `rows` + plan) and the Export-too continuation,
  which previously died silently with the window's memory. Non-owners get display-only adoption, itself rebuilt
  from disk (`rows` + the progress log). The Runner must never learn of the
  sidecar — it rewrites the job file from its own model, so anything stored
  IN the job file beyond the v1.2.0 contract would be dropped at pickup.
  Contract: docs/exporter-plugin-job-file.md.
  **The HOUDINI leg has its own sidecar**, and needed both halves the Daz one
  didn't: `.dth_houdini_run.json` BESIDE the job/result files it describes (per
  character — an app-data singleton would let a second character's leg
  overwrite the first's) carrying the current project, the queue behind it, the
  scene scope, the start time and the report so far; plus a MOUNT-TIME probe,
  because that watch's poll is armed only while something is already being
  watched (`pending || progress || houdini`), so nothing would ever ask.
  `adoptHoudiniRun` re-arms `activeHoudiniRun` from the recorded paths (owning
  character only, and only while a job or result file still exists) and the
  editor rebuilds the queue, the report and the cards from the plan. Without
  it a reload during that leg was INVISIBLE — headless, so no window either:
  hython finished, the studio never reported it, and every queued project
  silently never started. The plan dies with the run (finish, dead, or a
  Ctrl-stop), and a continuing queue writes a fresh one when its next project
  arms. Ordering is the CHAIN's job, not the call site's (`queuePlan`, the twin
  of the Daz sidecar's `queueSidecar`): the finish path awaits its clear before
  the queue advances, but a Ctrl-stop's clear is fired from a synchronous UI
  handler and would otherwise still be in flight when the user starts the next
  run — deleting that run's plan. Reads join the queue too, so an adopt can
  never restore a run the user just stopped watching.
  What a restored window inherits is PRE-FORMATTED lines (`carried` on the run
  report), never entries in the `houdini` array: that array's LENGTH is "how
  many Houdini projects have finished" and drives the task rows, so folding
  the inherited Daz line into it marked the RUNNING project's row done the
  moment a restore landed. `toBeVisible` cannot see that — a finished row stays
  in the list — which is why the smoke asserts `data-task-status` instead.
  Mid-NODE the result also carries a live `activity` channel: 456.py's
  `ActivityCapture` tees `sys.stdout`/`stderr` + `hou.ui.setStatusMessage` while
  `do_export` runs and streams the lines (throttled 0.5 s, rolling 40) into the
  polled file — the studio's only window into the minutes-long synchronous call;
  each node's report entry keeps a capped `log` tail. WHAT the HDA actually
  emits there is unmeasured until the first live run — the capture is
  deliberately broad so that run is the probe; nothing emitted = the chip just
  shows elapsed time.
  MEASURED on the first live run (2026-08-03): 456.py fires BEFORE the main
  window paints, and inline work there holds the window back — the whole batch
  ran against a blank screen and Houdini "opened" only after the last node.
  And the deferral alone does not fix it (retested 2026-08-11: startup pumps
  the event loop, so a deferred callback still fired pre-paint). The batch
  therefore waits until `hou.qt.mainWindow().isVisible()` reports the window
  actually up (polled via `hdefereval`, #785), plus a breather
  (`STARTUP_BREATHER_MS`) so the viewport finishes its first cook — textures
  included — before `do_export` hogs the main thread; an on-screen retest of
  that wait is still pending. Sessions without the module (hython) run inline —
  no window to wait for.
  Chosen shape was **visible GUI + a startup script reading a job file** (not
  `hrpyc` remote control), mirroring the Daz Runner handoff — **flipped to
  HEADLESS hython 2026-08-11** (Remo's call, reversing his earlier
  watch-it-happen preference once the live progress chip covered it): the
  studio now runs `hython headless_export.py`, which loads the `.hip`
  (`DTH_HOUDINI_HIP`) and runs `456.py` inline (`DTH_HEADLESS` — explicit,
  because an hdefereval import that succeeds without a UI event loop would
  defer the batch into a callback that never fires). Wins: the whole
  window/paint fragility class is gone, and the process's FULL console (C++
  cook chatter the in-process tee can't see) streams into
  `.dth_houdini_console.log` beside the job/result files — and deliberately
  NOT cleared with them (`houdiniRunFilesToClear` lists only the result and
  the job): it is the diagnosis channel a puzzling run is read from
  afterwards, and one bounded file per character — overwritten by the next
  run, never accreting — IS the retention the housekeeping rule asks for.
  The first headless run proved the point by deleting the answer.
  MEASURED 2026-08-12: the log's first real job was a **licensing** failure —
  headless hython needs a license of its own, and on a machine that cannot
  reach its license server (`hserver -l` shows the SideFX CLOUD server;
  `sesictrl print-license` times out) it dies instantly with *"No licenses
  could be found to run this application"*. The studio saw only "the process
  is gone" and reported "Houdini is no longer running" — true, useless, and
  contradicted by the file it had just written. `houdiniDeathReason` (pure,
  houdini-jobs.ts) now reads that log on the DEAD path only and puts its
  headline in the toast; licensing is special-cased because it is the one
  failure that says nothing about the project, the scene or the studio.
  The read is deliberately NARROW, because this file is the whole console: the
  licensing match and the fallback both look at the last 40 lines only (an
  informational "license server" line at startup must not relabel a crash an
  hour later), the fallback quotes only a line that looks like an error, and a
  log longer than 8 lines that ends in cook chatter yields NO reason at all —
  the bare "no longer running" is the honest answer there. Which condition
  counts as dead lives in ONE place, `houdiniRunLooksDead`, because the api
  layer must know it before calling `houdiniRunStateFrom` (it decides whether
  to spend the file read) and a second copy would drift silently. Liveness is the
  TRACKED child (`try_wait` in houdini.rs — immune to the Utils drawer's own
  hython scans) and, once this process has tracked a launch, its answer is
  FINAL: an exited child means dead, never "ask the process list". Falling
  through there would answer "alive" for the user's own open Houdini — this
  audience keeps one open — and a hython that died mid-run would leave the
  result file at "running" and the poll spinning forever. The GUI list is the
  fallback only when no launch was ever tracked (an app restart). The GUI path itself
  still works (456.py's scene-load mechanism + window-wait machinery remain);
  "Open only" still opens the visible GUI via `openScene`. Without
  `DTH_HOUDINI_JOB`, 456.py does nothing at all.
  Networks match scenes by the **`.dth` path**: a `DazToHueImport` stores it in
  `import_character_dtu_file`, and the studio WROTE that file — an identity that
  survives a renamed network, which a name match would not. A project may hold
  several networks; only those importing a selected scene are touched.
  Measured off the installed HDA (all of it recorded in `456.py`'s docstring —
  read that before touching this): `export_trigger` is the button on both
  `DazToHueExport` and `DazToHueGroomExport`; the HDA builds its path as
  `export_directory + character_name + "/"`, a naive concat, so a directory the
  studio writes MUST end in a slash; `do_export` bails via `exit()` on an empty
  directory (SystemExit would kill the whole batch, so such a node is skipped
  before triggering); it shows a "Continue anyway?" dialog on pre-flight
  problems, which the studio answers YES and RECORDS (never swallows) — those
  recorded problems ride the `finished` state out to the toast, which is their
  ONLY surface; and there is NO PDG anywhere, so `do_export` is synchronous and
  sequential is just one call after another. A node's existing
  `export_directory` is respected — only a blank one is filled from the job —
  and the scene is never saved.
  **The instance closes itself when the batch is done** (`closeWhenDone` in the
  job, always set by `startHoudiniExport` — never by "Open only", which takes a
  different path entirely): after the FINAL result flush, 456.py calls
  `hou.exit(suppress_save_prompt=True)` from inside the instance it ran in — a
  user's own Houdini session is never touched, and the save prompt must be
  suppressed or an unattended exit hangs on a dirty scene (a cook alone can
  mark it dirty). The poll is exit-safe by construction: a result whose state
  is `done`/`failed` maps to `finished` in `houdiniRunStateFrom` regardless of
  liveness, so reading the file after Houdini exited reports normally.
  **The handoff clears its own files** (`houdiniRunFilesToClear`, pure): job +
  result both go the moment the poll reaches `finished`/`dead`, since the state
  snapshot already carries everything reported. The one condition is on the JOB
  file — it may only go once a result exists, which PROVES 456.py read it; a
  `dead` verdict with no result can be a Houdini the liveness probe hasn't seen
  yet, and deleting the job under it would break the run it is about to pick up
  (an unconsumed job is simply overwritten by the next run).
- **`$DAZ3D_LIB` houdini.env wiring**: with a Daz library + Houdini docs
  folder(s) configured, `DAZ3D_LIB = "<library>"` is upserted into each
  folder's `houdini.env` (`storage/houdini-env.ts` — pure `upsertHoudiniEnvVar`
  edits ONLY that assignment line, preserving the rest + CRLF). Ensured on
  every Settings save (best-effort) AND by Refresh assets (reported in the
  summary). Never removed — a cleared library folder leaves the last value.
  Houdini reads the file at startup.
- **The delivered CSV is renamed on delivery** (runtime v40): the run-time
  copy writes `<dthExportName>_pose_asset.csv` — the export set's own
  scene-suffixed base (primary: bare) — so one export folder never mixes
  naming patterns. SOURCE CSVs in the character folder keep their studio
  names (`poseAssetFileName`, scene-sluged only for ROM-override scenes) —
  the scene-CSV lookup picks the right SOURCE, the rename names the
  DESTINATION. `sceneExportName` (dsa.ts) is the studio-side mirror of the
  run-time name rule; the export watch builds its expected paths from it.
- **ROM-scene auto-save** (runtime v40): after a CLEAN ROM build — before any
  export — the DTH-Export carriers (`.Bulk_ROM_Export`, `.Build_ROM_Animation`)
  save the scene as `<stem>_ROM.duf` into `<sceneDir>/rom-animations/`, so the
  built ROM animation reopens without a rebuild. Bounded: fixed name,
  overwritten per run. The VISIBLE `ROM_` script does **not** save (runtime
  v103): a manual run is an inspection — its save silently overwrote the
  flow-built ROM on disk and repointed the open scene's filename to the
  `_ROM.duf` (reported 2026-08-25); it builds the ROM on the timeline and
  stops. The `saveRomScene` axis on `buildRomScriptDsa` carries this — the
  export split's `bulk` flag cannot (`.Build_ROM_Animation` is bulk=false and
  MUST save; the reopenable copy is its entire purpose). `romAnimationPath` (**rom-animation.ts**, re-exported by dsa.ts) is THE
  rule, shared by generation and the
  host, and both read `ROM_ANIMATIONS_FOLDER` — the folder name is ONE constant
  now, because a drift between the emitted `.dsa` and the host's path means the
  studio stats a file Daz never wrote. It lives in an import-FREE leaf module so
  node-side tooling can reach it: dsa.ts pulls in csv.ts's Vite `?raw` template
  imports, which Playwright's loader cannot resolve, and a smoke fixture that
  restated the rule instead would seed the saved animation where the app does
  not stat it — reading as "no saved ROM animation", a confusing failure a long
  way from its cause. Renamed from the hidden
  `.ROM_Animations` in **runtime v48** (it holds scenes the user OPENS, so
  hiding it was wrong; the name matches the other studio folders, `daz-export`).
  `migrateRomAnimationFolders` (api/generate.ts) renames an existing one beside
  each linked scene on the next generation — idempotent, and it refuses to
  merge when BOTH folders exist. `LEGACY_ROM_ANIMATIONS_FOLDER` exists only for
  that rename; nothing writes it. FOOTGUN: the save-as REPOINTS `Scene.getFilename()` — every scene-keyed
  lookup (subfolder/groom/CSV snippets, and the wrong-scene guard since v46)
  reads the `dthOpenSceneFile` capture (`openSceneFileSnippet`, emitted once
  per carrier) instead of the live filename; a new scene-keyed snippet must do
  the same.
- **A saved ROM animation's "current" is far stricter than it reads.**
  `fetchRomAnimations` (api/execute.ts) derives it from FILES alone — no stamps,
  so a focus re-read always tells the truth — as `romMtime >= sceneMtime &&
  romMtime >= scriptMtime`, where the script is the character's generated
  `.Build_ROM_Animation.dsa`. **Every character save rewrites that script**, so
  editing anything at all stales every saved animation of that character at
  once. Consequence, and the rule for any new consumer: `current` may gate
  whether a REBUILD is worth offering, never whether the saved animation may be
  used. Treating it as "is this file any good?" cost the scene card's open menu
  exactly that — a primary scene whose ROM was built and exported offered only
  to build it again (a Daz run of many minutes) with the file sitting there.
  `exists` is the separate field for "there is one", and it is the one that
  decides whether an action is offered at all.
- **DTH Export runs in one of four Daz MODES** (the panel's first step; the
  `ExportMode` union in `execute-jobs.ts` owns the mapping):
  `rom-export` → `.Bulk_ROM_Export.dsa` on the source scene (fresh ROM, saved
  ROM animation, full export — the default, and the ONLY mode that writes
  handoff stamps: a stamp claims "this definition has been exported");
  `rom-only` → `.Build_ROM_Animation.dsa` on the source scene (no export, so no
  export dir needed); `export-only` → `.Bulk_Export_Only.dsa` on the scene's
  **saved ROM animation** (exporter + hair over the ROM as it stands, no
  rebuild — for a ROM hand-edited in Daz). Export-only pre-checks the scenes
  whose ROM animation is newer than their delivered `<exportName>_pose_asset.csv`
  (`fetchExecuteScenes`'s `romUnexported`), i.e. unexported as it now stands.
  `hair-only` ("Hair items only", runtime v97) → `.Bulk_Hair_Export.dsa` on the
  source scene: the per-item hair pass ALONE (no ROM, no skeleton/mesh, no
  CSV, no stamps, retires no run log). Its panel list is FILTERED, not
  disabled-rowed: only the scenes whose "Export hair items" switch is on
  (`fetchExecuteScenes`'s `hairExport` = `sceneHairExportEnabled`) appear, all
  runnable ones pre-checked (no staleness signal exists for hair), and
  `executeCharacterJobs` throws on a hair-disabled scene as the backstop. Like
  rom-only it stops after Daz — it writes no fresh `.dth`, so the panel forces
  Skip Houdini + clears the project list and the same `executeCharacterJobs`
  refusal covers both modes.
  The Daz Mode dropdown's FIFTH option, `houdini-only` ("Skip Daz — use last
  exports"; `RunChoice` union, same file), is deliberately NOT an
  `ExportMode`: it writes no Daz job at all — the Houdini selection runs
  directly, the standalone version of the after-batch continuation. Its
  per-scene gate is `exportExists` (the delivered `.dth` at `sceneDthPath` is
  on disk); the `.duf` is NOT consulted (Houdini reads the export, not the
  scene, so a missing `.duf` doesn't disable the row there), and the Runner
  gate doesn't apply (no Daz plugin in the path).
- **The DTH Export panel is ONE page, in the app's `SidePanel` drawer** (it was
  a centered `Modal`; at `max-w-xl`/`85vh` the third leg lived below the fold —
  Start rides the drawer's `footer` prop): two card lists — "Daz scenes" and
  "Houdini projects" (multi-select) — each with its own **Mode** dropdown.
  Houdini modes (`HoudiniRunMode`, execute-jobs.ts): `open` (single-project
  only — `houdiniModeForSelection` flips to `export-selected` when a second
  project is picked), `export-selected` (the default; scoped by the checked
  scenes) and `export-all` (every linked scene). Projects come AUTO-SELECTED
  whenever the probe pre-checks scenes — approximated as ALL linked projects,
  because no studio-side scene↔hip map exists (it lives inside the `.hip`;
  456.py only exports matching networks, so uninvolved projects no-op).
  Multiple selected projects run SEQUENTIALLY (`startHoudiniQueue` in
  `lib/rom/export-run/controller.ts`, remaining projects on a holder): the Houdini job/result files
  are per-character singletons, so two live runs would clobber each other —
  project n+1 starts only when n's watch reports finished (a dead Houdini
  drops the queue; clicking the progress button stops the WATCH and with it
  the studio-driven queue, which the button's tooltip says out loud).
  EXCEPT under `rom-only`: that run writes no fresh `.dth`, so an export
  continuation would re-consume the PREVIOUS exports while the report reads
  as "the new ROM reached Houdini". ROM only therefore never auto-selects
  projects and only `open` is legal — `hipSelectionAfterToggle`
  (execute-jobs.ts) makes the project checkbox a radio there, the dialog
  disables both export modes, and `executeCharacterJobs` throws on any other
  combination as the loud backstop.
- **A saved ROM animation stands in for its source scene** (runtime v46): since
  export-only job rows OPEN `rom-animations/<stem>_ROM.duf`, every generated
  script embeds `romAnimationSourceMap` (rom path → source scene) and resolves
  `dthOpenSceneFile` through it right after the capture. So the guard and every
  scene-keyed lookup behave as if the source scene were open — which it
  effectively is. Running ANY generated script on a ROM animation by hand works
  the same way now (it used to abort as a foreign scene).
- **Export-folder housekeeping**: every generation records the layout's
  export-relative folders in `.dth_export_folders.json` (the character's
  `.dcsmeta` folder) and
  deletes RECORDED folders that fell out of the layout — a renamed/cleared
  project folder can't leave its old tree behind. `staleExportFolders`
  (execute-jobs.ts) is deliberately conservative: same export dir only, plain
  relative paths only (no `..`/absolute — tamper-safe), parents of kept
  folders survive, failed deletes stay recorded for retry. Clearing
  `exportPath` deletes nothing (those are the user's last exports), it only
  drops the record.
- **The Unreal-side `.dth` is a JSON manifest naming its own outputs**
  (MEASURED on three real exports, `dth_version` 2.5): keys `character_name`,
  `skinning_method`, `source_skeleton`/`target_skeleton`, and the collections
  `skeletal_meshes` (each `{file, materials, name}` — `file` is the ABSOLUTE
  path of `<export>/<Character>/Skeletal Meshes/SKM_<Character>.fbx`),
  `animation_curves` (`{file, type}`, `.txt`), plus `cloth_panels`,
  `cloth_panel_proxies`, `detached_props`, `collision_proxy` and `pose_assets`
  — all EMPTY in every export seen here, so their shapes are unknown.
  `dthExportFiles` (unreal-jobs.ts) therefore walks the whole manifest for
  strings ending in `.fbx` instead of reading `skeletal_meshes`: it costs
  nothing and covers the sections nobody has measured. Not to be confused with
  the Daz-side `.dth` under `daz-export/`, which names the Daz→Houdini
  intermediates the HDA READS.
- **A Houdini run NAMES its networks before it exports them** (456.py's
  `targets` in the result file: node path, scene, and the title of the network
  box around it). The task rows are one per network, and could previously only
  label the ones already finished — everything ahead read "Network 2" where the
  user had a name. The box title wins: a multi-network project's nodes are all
  `DazToHueExport`, `…1`, `…2`, and the box comment (NOT `name()`, which is an
  internal id) is the only human-meaningful label the setup has — the same rule
  the scan's `_network_box_label` measured. An older 456.py sends no targets,
  and then only finished networks can be named, which is the pre-existing
  behaviour rather than a guess.
- **A character has EXPORT SETS, not "an export".** `<export>/<name>/DTH_<name>.dth`,
  where `<name>` is the HDA's `character_name` parm — the USER's, not the
  studio's. Measured: `LaraCroft_G81` has `LaraCroft`, `LaraClassic` and
  `LaraNaked`, none of them the character's name. So `unrealExportSets`
  (api/unreal-import.ts) SCANS for them; the earlier
  `DTH_<character.name>.dth` guess found nothing on the first real character.
  One job carries every set (`imports[]`), because the handoff is a single job
  file and a second write replaces a pending one — but the run's TASK LIST
  still shows one row per set, because that is one import each.
- **A Houdini project declares the export SETS it writes** (`exportSets` on the
  project scan — each export node's `character_name`, which the HDA
  concatenates onto `export_directory`). Read in the scan pass beside
  `imports`, because opening a `.hip` is the expensive part and it is already
  open. Empty = NOT KNOWN (an unscanned project, or a scan entry stored before
  the field existed) — never "writes nothing", and the panel's `runSets`
  collapses to `null` on one unknown project so every rule falls back instead
  of concluding the run produces nothing. Without it "does this Unreal project
  have what THIS RUN makes?" was unanswerable and the pre-selection asked "does
  it have ANY set of this character?" — which ticked a project for a run about
  to export a variant it had never seen.
- **The DTH Export panel's third leg** (`unrealProjects`): selected Unreal
  projects ride the Daz run record AND the Houdini run plan — the send fires
  when the whole Houdini queue drains, minutes later, possibly in a reloaded
  window, so both sidecars carry it or a reload drops it silently. Pre-selection
  is `fetchUnrealSendPlan`, which is `locateSets` (see the entry below) run once
  per linked project: NOT a `Content/DazToHue/<set>` existence check — the whole
  point is that it finds a set the user MOVED. A project is ticked when it holds
  a set THIS RUN will write (`runSets`), never merely a set of this character.
  The studio cannot read an editor's asset registry from out here, so a set
  whose assets were RENAMED reads as absent — un-ticking a row the user can
  tick, never ticking one they didn't mean.
  **AFTER the send, the leg's own job files are its sidecar** (reported live
  2026-08-19: a reload — or navigating away and back — mid-send forgot the
  rows, the status line and, worst, the outcome toast while the bridge worked
  on unwatched). `adoptUnrealImports` (api/unreal-import.ts) runs at editor
  mount, READ-ONLY, and answers WHOSE the files are per protocol phase: a
  `job.json`/`running_job.json` says so itself — its `dth` paths point into
  one character's export folder (prefix-matched, so two characters sharing a
  linked project never cross-adopt a pending job); a result ALONE is a
  finished import (the bridge deletes the claimed file last) and is matched by
  export-set names against the character's export folder, the same filesystem
  answer the send was built from. The component re-arms exactly what the send
  armed — rows, status line, the one watched project — and the existing poll
  takes over, so a result written while nobody watched toasts on its next tick
  instead of never (the finish path then dismisses all three files, so an
  adopted outcome can never re-toast). Adoption yields to a live watch or an
  armed pipeline, and cannot fight the Houdini adoption: the run plan's clear
  is AWAITED inside the finish poll before the component's `sendToUnreal`
  writes the job file, so the two legs' sidecars never coexist on disk.
  **The send is RE-import ONLY** (Remo, 2026-08-14 — a run had "First import"
  rows for a variant nobody had ever put in that project): a character's FIRST
  import into an Unreal project is made in Unreal itself, a placement decision
  the user owns, never a batch continuation. Three layers enforce it, each
  honest about ignorance: `startUnrealImport` filters the job to sets
  `locateSets` finds in that project, returns the dropped names as `skipped`
  (the report SAYS them — a silent drop reads as "everything reached Unreal")
  and refuses outright when nothing is there to re-import; the panel's project
  row goes INERT (with "make the first import in Unreal itself") when the
  probe LANDED and found nothing of the run's — a null probe stays tickable,
  because ignorance must not refuse and the send re-probes for real; and
  `unrealTaskCards` drops `existing === false` sets from the rows ("First
  import" is gone) while `existing === undefined` (restored run, nobody
  looked) keeps its plain "Import" row for the send to decide.
  Two rules the dialog enforces on top, both earned: a **rom-only** run is not
  sendable at all (it writes no export, so the send could only hand over the
  previous one while the run reads as this ROM reaching Unreal), and a ticked
  project with NO ticked export set refuses Start rather than starting a run
  whose Unreal leg silently does not exist.
- **A re-import refreshes the pose assets too** (bridge v3, `_refresh_pose_assets`).
  Unreal's Reimport on the mesh replaces its morphs only; a pose asset moves the
  bones those correctives belong to, so the two went out of step. It is rebuilt IN
  PLACE (`update_pose_from_animation`), so the anim blueprint keeps its reference,
  and with a temporary COPY of DazToHue's pose pipeline: the importer's own way
  saves the skeleton into the plugin's asset. Verified in UE 5.8, 2026-12-29. A
  pose asset it can't find is a problem beside the landed mesh, not a failure.
  **Textures follow too** (`_refresh_textures`): measured with a character whose
  first import had baked black: every later send kept the black skin. Matched by
  the asset's own source file, because every character has a `T_Skin_Colour_UV0`.
- **The bridge leaves a job unclaimed while the editor is in Play or Simulate**
  (bridge v4, `_held_by_play`). MEASURED 2026-12-29, UE 5.8: during play
  `EditorAssetLibrary` fails quietly (`does_asset_exist` → False,
  `duplicate_asset` → None; the only trace is `LogUtils: Error: The Editor is
  currently in a play mode.`). Both sets of a re-import then read as "nothing to
  reimport", fell through to the `.dth` import and died in DazToHue's
  `get_master_material` with `Cannot cast type 'NoneType' to
  'MaterialInstanceConstant'`. That TypeError means "duplicate failed": play
  mode, or a character that is already there.
- **The STUDIO decides where a re-import lands, not the bridge.** MEASURED
  2026-08-13, first real end-to-end run: the bridge's asset-registry lookup
  (`get_tag_value('AssetImportData')`) found nothing and imported a second copy
  into `/Game/DazToHue/LaraClassic`, beside the `/Game/Characters/Lara` the user
  already had. The match DATA was never missing — the `.uasset` header names
  exactly the FBX the job carries:

      SKM_LaraClassic.uasset → RelativeFilename ".../export/LaraClassic/Skeletal Meshes/SKM_LaraClassic.fbx"

  So the API call was the weak link and the filesystem is not. `locateSets`
  (api/unreal-import.ts) BFS-walks `Content/` for `*_<set>.uasset` (every asset
  the pipeline creates is `<PREFIX>_<set>`), maps `Content/X/Y` → `/Game/X/Y`
  via `unrealContentPath`, and the job (`UNREAL_JOB_VERSION` 4) carries that as
  `destination` + `existing: true`. The bridge then imports where it is told;
  its registry search survives only as the fallback for `existing: false`.
  Measured cost on the real project: 195 folder reads, capped at 2000.
  It always imports the **`.dth`**, never the FBX files directly — the `.dth`
  is what triggers mrpdean's pipeline (materials, curves, post-process ABP);
  the file list is for FINDING assets, not for importing. Two folders holding
  one set (a leftover duplicate) makes the pick arbitrary — first found wins.
- **A job still unclaimed 5 s after the send opens its own editor — decided by
  what the running editors' command lines say they have open.** MEASURED
  2026-08-20 (UE 5.8, launcher start): `UnrealEditor.exe`'s command line
  carries the `.uproject` path, read by ONE WMI query (~200 ms, Rust
  `unreal_open_projects` — a PowerShell child, which `procs.rs` bars from
  per-tick polls; it runs per user action, and in the ONE poll that needs it
  (the import-liveness verdict below) at most once per 10 s per project, never
  on the 2.5 s tick. The ToolHelp snapshot can't replace it: it can't read
  another process's ARGUMENTS). The verdict is pure (`unrealLaunchVerdict`,
  unreal-jobs.ts): target seen open → never launch (its editor claims, or the
  status line says "restart the editor" — a bridge installed after editor
  start never loads); only OTHER projects open, all identified → launch the
  target BESIDE them (the old yes/no probe refused here, and the job sat
  unclaimed forever — the reported bug); any editor UNIDENTIFIED → don't
  launch (it might be the target; a wrong guess costs a duplicate editor), and
  the status line says whose move it is. The unidentified case is also warned
  about AT PANEL OPEN (`unidentifiedEditorTargets` → the panel's amber note):
  the send happens minutes after Start, which is a late moment to learn the
  import may sit unclaimed.
- **A CLAIMED import whose editor is gone is FAILED, not "Working" forever.**
  The import's state is derived from `Saved/DTHStudio/` files, and the first
  real editor crash mid-import (2026-08-25) proved what that costs on its own:
  `running_job.json` + a `result.json` frozen at `running` re-derived a live
  import on every poll, across app restarts, behind a deliberately inert
  button, with no dismiss offered for a state that never finishes. The missing
  half is a PROCESS measurement, not a timeout — the import runs INSIDE an
  editor, so "no editor could be running this" is decisive.
  `unrealImportAbandoned` (unreal-jobs.ts, pure) says dead on two shapes only:
  no editor process at all (a crashed editor has no process; a frozen or
  launching one still does), or every editor identified and none holding this
  project. Four abstentions, all the same rule — what the studio cannot see
  stays unseen:
  - any UNIDENTIFIED editor might be the target → alive;
  - `probed: false` — the non-Windows stub answers `editors: 0` WITHOUT
    looking, and nothing gates the Unreal leg to Windows (the guide's
    Windows-only list does not name it), so believing that zero would fail
    every macOS import the moment its bridge claimed the job;
  - a failed probe READ is not a dead editor — the poll stays running and asks
    again;
  - the job file still PENDING → not claimed, so no editor is expected up for
    it yet; failing there would kill the queue-then-open flow (reachable via
    the best-effort stale-result delete at queue time).
  A dead verdict RE-READS `result.json` before believing itself: the result was
  read ~200 ms earlier, and an editor that wrote its final result and exited
  inside that window would otherwise have a SUCCESS reported as failure — and
  then dismissed, deleting the file that proved otherwise. The fabricated
  finish carries the error, so the run ends through the normal outcome path
  (failure toast, failed row, `dismissUnrealImport` cleaning the three files).
- **Housekeeping's orphan GCs** (app launch + "Clean up now",
  api/maintenance.ts): per-project `.dcsmeta` character dirs + avatars, and —
  since the deferred-findings pass — per-character SCRIPT dirs in the Daz
  library (`Scripts/DTH-Character-Studio/<project>/<character>/`), the
  app-external counterpart of the in-app character delete (it also mops the
  old-name dir a mid-rename generation failure leaks). The library sweep's
  gates, stricter than app-data because it reaches the user's territory: only
  DIRECTORIES inside a KNOWN project's folder (recents is the registry — an
  unknown project folder can belong to a machine that never opened here and is
  never touched; the shared runtime at the root is files, never candidates),
  live-character sets are UNIONED per sanitized folder name (two projects can
  legitimately share one), and per project the same strict pre-walk +
  zero-problem scan as the meta GC (an unreadable definition is a character
  that EXISTS, not one whose scripts are orphaned).
- **A byte-copied project re-mints its manifest id on first open of the new
  path** (api/projects.ts `remintCopiedProjectId`): the app-data product-scan
  store (`product-scans/<manifest id>/<character id>/`) keys on that id, so a
  copy otherwise cross-pollinates scan rows with the original forever. The
  already-known path is presumptively the ORIGINAL and is never re-minted (it
  owns the store); a MOVED project — old path dead — keeps its id. Residual,
  deliberate: two copies both opened before this shipped are both in recents
  and stay collided until one is deleted/re-created.
- **Cross-window recents writes go through a native compare-and-swap**
  (`write_text_file_if_unchanged`, fsutil.rs — one process-wide lock; every
  window shares the one Tauri process): another window's interleaved write is
  a 'conflict' + re-read + re-apply here, never a silently dropped registry
  entry. The command is generic on purpose — `assets.json`'s per-window queue
  is the next candidate if its cross-window gap ever bites.
- No export directory set ⇒ the ROM is still fully generated; ticked Bone scale
  rows are a harmless no-op (no validation links the two).
- The export block ALWAYS nests each run under the open scene's own subfolder
  (runtime v37; the old `exportSceneSubfolders` toggle is gone — schema v26):
  an embedded map — normalized scene path → the scene's folder name below the
  scenes root (`sceneExportSubfolders` in dsa.ts; the primary's is "primary") —
  with the scene-file STEM as the run-time fallback for unmapped scenes. The
  scenes root is HOST-resolved (`deriveScenesRootRel`, web
  `lib/scene-subfolder.ts` — one rule shared with the scene cards UI and the
  scenes-folder move) and threaded through `generateAll`. Every linked scene
  lives in its own subfolder since v26 (primary → "primary" at creation,
  extras seeded from the sanitized scene name, never empty); the Refresh sweep
  physically moves legacy root-dwelling scene files into subfolders
  (`ensureSceneSubfolders`, api/generate.ts — host-side, file moves can't be a
  pure migration step).
- `referenceFrames()` (generate.ts) hands the exporter the same absolute frames
  the CSV references — the 1:1 mapping is test-pinned.
- **Bulk runs** (runtime v40): every job-file row points at the character's
  hidden `.Bulk_ROM_Export.dsa` (`BULK_ROM_EXPORT_SCRIPT`,
  `toBulkRomExportScriptDsa` — the ROM builder in its `bulk` shape, which is
  what `bulk` MEANS since schema v38: build the ROM, export, and run the hair
  pass in ONE unattended run. Generated whenever an export dir is set,
  dot-prefixed so the Content Library hides it, swept when the dir clears).
  **The generate sweep only retires names it is explicitly TOLD about** — it
  deletes `candidates - just-written` (`removalSweepNames`, api/generate.ts),
  so a conditionally-generated script missing from the candidate array is
  never swept and simply survives on disk with its stale baked paths. Measured
  on `.Bulk_Export_Only.dsa`, which had been absent from that list since it was
  added: clearing the export dir retired its ROM+export twin and left it
  behind. Adding a new generated `.dsa` means adding its name there in the same
  change, and the pin is a save-then-clear-the-gate test
  (generate-script-icons.test.ts).
  This is the ONLY carrier that combines the jobs — the visible per-character
  scripts are always the three separate ones (`ROM_…` builds, `Export_…`
  exports, `Export_Hair_…` grooms), and the per-item hair pass is inlined
  nowhere else. The v38 `bulk-export` script
  argument is RETIRED — arguments passed through `DzScript::execute` never
  reached `getArguments()` (measured; the Runner now executes plainly). The
  job file (contract v2) is JSON — `{version, type, progress, jobs[]}`, plus a
  Runner-written `jobsDone` (Runner v1.1.1+; the reader derives it from the row
  statuses when absent) — with
  ONE bulk-script row per scene (docs/exporter-plugin-job-file.md). Lifecycle:
  the Runner RENAMES it (`running_` prefix) on pickup — the "started" signal;
  only an un-renamed file is abortable (deletion) — then OWNS `progress` +
  per-job statuses inside the file. The studio (api/execute.ts) polls the
  renamed file, shows "Exporting n%", deletes it at progress 100 and toasts
  the outcome (failed rows + errors); a running file whose Daz exited below
  100 is a dead run (cleaned + reported). No export-folder watching anymore —
  the old delivered-CSV mtime watch is gone.
  **Contract v4 (`sessionPerRow: true`, Runner v1.4.0)**: every EXPORTING
  batch (rom-export/export-only/hair-only — not rom-only) asks for a fresh
  Daz session per row, because Daz's follower re-evaluation degrades after a
  scene re-load in one session (measured — `.ai/gotchas-daz.md`). The Runner
  runs ONE unworked row, renames the file BACK to pending (statuses kept)
  and quits; the studio's export supervisor (`api/execute/supervisor.ts`,
  pure rule `superviseFreshSession` in execute-jobs.ts) relaunches, kills a
  hung session (hard per-row timeout) and requeues a crashed one. Under v4 a
  claimed file whose Daz died is the SUPERVISOR's requeue, not a dead run,
  and the between-sessions pending file (partially worked) reads as RUNNING,
  not "waiting to be claimed". Old Runners ignore the field (single-session,
  flag dropped on rewrite = supervisor auto-disarm); the motion-summary gate
  (`verifyDazExportsLanded` + packages/rom/src/motion-summary.ts) is the
  detection net either way.
- **A claimed batch's leftover file is HOUSEKEEPING, not a run control.**
  "Only an un-renamed file is abortable" is the CONTRACT's rule (the Runner
  owns the file after its rename) — it was never a rule about the user, who
  can be left with a spinning button and a blocked handoff when a batch stalls
  inside a live Daz (a modal in the way, a Runner that died mid-batch). The
  hatch is `clearExporterJobFiles()` (api/execute.ts: deletes BOTH names,
  settles both before throwing, drops the in-memory `activeRun`), reached from
  **Settings → App Data** (the readout + its signature-guarded confirm, #775).
  It had a twin on the character page until v0.77 — Ctrl on the live progress
  button — retired with the arrival of a real Interrupt: what it ends is the
  STUDIO's watch and the block on the next handoff, never the run, and a
  Runner that is genuinely working carries on and can even rewrite the file on
  its next row. Say that in the UI rather than implying the run was stopped.
  No stamp rollback either (unlike `abortExporterJobs`): a claimed batch may
  already have exported scenes, and re-flagging those as never handed off
  would describe work that DID happen as work that didn't. A status poll can
  straddle the delete — `fetchExportRunProgress` re-checks `activeRun` is
  still ITS captured run before calling a vanished file a dead run, so the
  losing poll reports nothing instead of toasting a sticky "run died" over a
  deliberate abort.
- **Every script handed to the Runner must run UNATTENDED — no modals, ever.**
  The Runner executes job rows inside a Daz that is often minimized, so any
  `MessageBox` is an invisible dead stop: the row never completes, the batch
  sits below 100 and the studio's watch spins forever. Since the unattended
  launches MINIMIZE Daz themselves (`DazLaunchVisibility`, `api/execute.ts` →
  `minimize_app_window`), "often" is now "by default, whenever the studio
  started it" — this rule got stricter, not looser. Learned on
  Build_Genesis_Index (#653), where even the final SUMMARY box would have held
  a successful build below done. The pattern: the visible Content-Library
  script keeps its dialogs (that path is interactive on purpose); the handoff
  gets a hidden dot-prefixed **bulk twin** (`.Build_Genesis_Index_Bulk.dsa`,
  runtime v52 — installed by `HIDDEN_ROOT_SCRIPTS` in
  storage/runtime-install.ts) whose runtime entry point takes a `bulk` flag:
  questions resolve to their safe default (the Runner's row runs in a fresh
  empty scene per the contract — nothing to lose, nobody to answer), summaries
  `print()` to the Daz log (the studio panel owns the outcome toast), and
  failures **`throw`** so the Runner marks the row `failed` + `error` and the
  studio toasts the reason — a bulk failure must never end as a silent success.
  Any NEW handoff (bulk morph/product scans, future Tools jobs) follows this
  law, and the handoff self-heals the install first
  (`copyRuntimeFiles(scriptsRoot)` — marker-skipped when current) so the
  button works right after an app update.
- **The shared export watch is single-consumer** (api/execute.ts): the
  in-memory `activeRun` scopes the ONE global job file to the feature that
  armed it, and `fetchExportRunProgress(watcher?)` is DESTRUCTIVE on a
  finished/dead run — it deletes the file, drops the watch and returns the one
  outcome snapshot, so exactly one caller may consume an outcome (the owner
  toasts it; everyone else only displays). Character editors adopt
  `characterId: ''` — "someone's batch is live: show busy, never toast". A run
  that belongs to NO character carries a **sentinel** characterId —
  `PROJECT_SCAN_RUN` (`'#project-scan'`, Tools → Scan project; it absorbed the
  retired `'#genesis-index'` run when the two panels merged) — and is
  consumed ONLY by the caller passing that sentinel as its `watcher`; every
  mismatched watcher/run pairing (an editor's mount/focus refresh during an
  index build, the Tools panel polling during a character export) is served
  the display-only `''` adoption instead, so no stray refresh can eat another
  feature's outcome. The rule is stated ONCE for all of them — any
  `'#'`-prefixed characterId is a sentinel — so a new no-character batch is a
  new sentinel constant + exactly one owning panel that passes it, with no
  further casing in `fetchExportRunProgress`. Handoff writers never clobber a LIVE batch
  either: all four (executeCharacterJobs, generateRomAnimation,
  openSceneInRunningDaz, startProjectScan) refuse while a sub-100 `running_`
  file exists and Daz is up, and sweep only a finished (100) one —
  executeCharacterJobs additionally recovers a DEAD one (sub-100, Daz gone),
  same as the watch. startProjectScan reuses the ~10s claim-wait when Daz was
  already "running": an unclaimed handoff (Daz shutting down, or no Runner
  polling) is taken back — file deleted, watch dropped, error reported — never
  left pending forever; while a handoff waits un-renamed the Tools panel
  offers Abort (`abortProjectScanRun` — no stamps to roll back), and the
  panel gates on `fetchExportRunnerGate` exactly like the export panel. It
  also writes its sidecar BEFORE the job file: the Runner can claim the batch
  the moment the job file appears, and a row that beat its own config would
  fail for nothing.
- **Runner gate**: the export panel blocks Start while the installed Runner
  DLL is missing or OLDER than the bundled one (`runnerGate` in
  storage/releases.ts, `fetchExportRunnerGate`), deep-linking to Settings →
  General (`/settings?tab=general`). The installed version is read from the
  DLL's VERSIONINFO (the runner carries one since v1.0.3); "up to date" stays
  a byte-compare. A NEWER installed runner, or an unreadable state, never
  blocks.
- **`type: 'open-scene'` (contract v3) is the second job kind** — one row, NO
  script, used to open a scene in a Daz that is ALREADY running (a forwarded
  command-line open is dropped once a scene is loaded) and to raise its window,
  which the studio can't do itself: Windows blocks `SetForegroundWindow` from a
  background process. For this type only, the Runner must skip its end-of-batch
  `newEmptyScene()` — the scene staying loaded IS the feature. **The `type`
  field is the capability handshake**: a Runner that predates a type rejects the
  file as foreign and never renames it, so `openSceneInRunningDaz`
  (api/execute.ts) writes the job, watches ~10s for the rename, and on
  non-pickup takes the file back and falls back to the old "Daz is already
  open" dialog. Deliberately NOT gated on the installed version the way the
  export panel is (`runnerGate`, above): the handshake already self-describes,
  and an open that quietly degrades to the previous behaviour beats one blocked
  behind an update prompt. One global job file + one batch at a time, so an
  open-scene request is REFUSED while an export batch is pending or genuinely
  running.


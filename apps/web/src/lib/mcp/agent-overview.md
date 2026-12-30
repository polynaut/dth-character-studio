# DTH Character Studio — what an agent needs to know

## What this is

**DazToHue (DTH)** is mrpdean's pipeline for taking a Daz Studio character through
Houdini into Unreal Engine. **DTH Character Studio** is a companion desktop app for
it: from ONE character definition it generates both sides of a **Range of Motion
(ROM)** —

- the **Daz scripts** (`.dsa`) that key the ROM onto the Daz timeline and export it, and
- the **PoseAsset CSV** that tells the DazToHue Houdini asset what each frame means.

Both are computed from the same definition, so they cannot drift apart. That
alignment is the point of the app.

## Vocabulary

- **Project** — a folder holding one `.dcsp` file. There is no registry: the
  folder IS the project, and every tool takes it as an absolute folder path.
- **Character** — one definition (`<Name>.json`) in its own folder inside the
  project, next to its Daz scenes and Houdini projects (`.hip` / `.hiplc`).
  Generation: Genesis 3, 8, 8.1 or 9 — Genesis 9 is the deeply validated path.
- **ROM sections** — always in this order: `RET, JCM, FAC, EXP, GEN, PHY, FBM, MISC`.
  Each is on or off and runs as `preset` (the ROM shipped with the DTH release)
  or `custom` (pose rows defined in the studio).
- **GEN** — the genitalia section, driven by a Golden Palace (female) or
  Dicktator (male) geograft in the scene.
- **Frame numbers are never stored.** They follow from section, group and pose
  order at generation time. Never count poses yourself: ask `get_rom_frames`.
- **DTH Export** — one run: Daz Studio builds the ROM and exports the chosen
  scenes, each chosen Houdini project runs its DazToHue export, and the result
  can be handed to linked Unreal projects.
- **`.dth`** — the file the DTH Exporter Plugin writes beside each Daz export;
  the DazToHue import node in Houdini loads the export through it.

## What you can do through this server

| Goal | Tools |
| --- | --- |
| Find out what is installed and which projects exist | `studio_info`, `list_characters` |
| Read a character, its ROM timeline, its export state | `get_character`, `get_rom_frames`, `get_export_status` |
| Create or change a character (saved and generated like pressing Save) | `create_character`, `update_character`, `generate_character_files` |
| Link a Daz scene: the primary one, or a further outfit (checked, copied in, hair pre-selected) | `link_scene` |
| Rename or delete a character, change project settings | `rename_character`, `delete_character`, `update_project_settings`, `rename_project` |
| Run the pipeline (launches Daz Studio / Houdini on the user's machine) | `start_export`, `get_export_status`, `stop_export` |
| Create a Houdini project for a character (needs its Daz export on disk first) | `generate_houdini_project` |
| Link, rename or unlink an existing Houdini project | `link_houdini_project`, `rename_houdini_project`, `unlink_houdini_project` |
| Check a Houdini project and repair what the checks find | `get_houdini_project_status`, `repair_houdini_project` |
| Copy a material, skeleton, occlusion or groom-occlusion setup from one Houdini project to another | `get_houdini_nodes`, `transfer_houdini_setup` |
| Undo a repair or a transfer, or clear the backups it left | `restore_houdini_backup`, `discard_houdini_backups` |
| Show the user something in the app | `open_project`, `show_character` |
| Look something up in the user guide | `dth_guide` |

## Working rules

- Start with `studio_info`. It names the recent projects and the tool paths.
- A write is refused while that character has unsaved edits in the app — ask the
  user to save or discard there; do not work around it.
- Anything that removes or overwrites files happens only when the call says so
  explicitly (the `confirm…` and `deleteFile` arguments). When in doubt, ask the
  user first.
- There is no tool that deletes a project, on purpose: the user does that in the
  app. Do not remove a project folder by other means either.
- Daz scenes are linked with `link_scene`, never by writing `scenePath` or
  `extraScenes` with `update_character` — that skips the checks, the hair and the
  GEN section.
- `start_export`, `generate_houdini_project` and every call that runs hython
  (`repair_houdini_project`, `transfer_houdini_setup`, and
  `get_houdini_project_status` / `get_houdini_nodes` on a project without a
  current scan) start real programs and take from tens of seconds to many
  minutes. Say so before you start one.
- `repair_houdini_project` and `transfer_houdini_setup` are dry runs unless you
  pass `dryRun: false`. Read the dry run, tell the user what it would change,
  then run it for real. The project must be closed in Houdini.
- Exports are re-creatable from the definition and the Daz scene. The
  definition, the Daz scenes and the Houdini projects are what is precious.
- The Daz and Houdini automation is Windows-only; defining characters and
  generating files works on macOS too.

## Where to read more

`dth_guide` with no arguments lists the user-guide pages; `dth_guide` with
`search` finds the sections that mention a term. Typical lookups:

- setting the app up, the DTH release, the Exporter Plugin → `setup`
- defining a character, sections, Golden Palace / Dicktator → `first-character`
- custom pose rows, combined morphs, bone-scale frames → `custom-morphs`
- outfits and several Daz scenes on one character → `advanced`
- the DTH Export panel and its modes → `dth-export`
- the Houdini side: linked and generated projects → `into-houdini`
- `$JOB`, timeline, paths, blank parameters, a project copied from another
  character → `houdini-project-checks`
- copying material / skeleton / occlusion setups between projects → `houdini-utils`
- the character in Unreal: first import, a joint that pinches, JCMs or DQS not
  working, post-process anim blueprint, mesh deformer → `unreal-figure`

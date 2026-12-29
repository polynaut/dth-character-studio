//! DazToHue material utilities — the native half of the studio's "Utils" panel.
//!
//! Drives `material_utils.py` under `hython` to scan a set of `.hip` files for
//! DazToHueMaterial nodes, and to copy one node's texture-baker definitions onto
//! others. This command is a PROCESS RUNNER plus a typed boundary: everything
//! about what a baker is lives in the Python (it needs `hou` to read a node at
//! all), and everything about paths lives in TS (api/houdini-material.ts) —
//! the same split as `create_houdini_project`.
//!
//! The handoff is a request file in / a result file out rather than stdout: the
//! payload carries user paths and material names, and Houdini writes plenty of
//! its own noise to stdout that would have to be separated back out.
//!
//! The report is deserialized into the structs below instead of being passed
//! through as an opaque string, so a Python-side shape change fails HERE rather
//! than somewhere in the UI. The wire format is pinned by
//! `contracts/material-util-report.json` (round-tripped in `contract_tests.rs`,
//! parsed by the matching zod schema in `native-contract.test.ts`).

use serde::{Deserialize, Serialize};

/// One material slot on a node, with the bakers that name it.
///
/// The unit a user actually reuses is a MATERIAL — "the same skin", "that one
/// dress" — so the panel picks slots, and a slot's bakers travel with it.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialSlotInfo {
    /// Slot name as stored (`Skin`).
    pub name: String,
    /// Name as a baker spells it, i.e. with the node's prefix (`MI_Skin`).
    pub display_name: String,
    /// The Daz surfaces merged into this slot, as the RAW group expressions the
    /// node stores (`@fbx_material_name=Body`) — a G9 skin merges ~15, which is
    /// exactly the hand-work that makes the setup worth copying.
    ///
    /// Raw rather than parsed because these are also the merge rule's input: a
    /// slot is a CLAIM on surfaces, and the panel compares claims verbatim to
    /// preview what a transfer would replace at each target
    /// (`lib/rom/houdini-material-merge.ts`).
    pub surfaces: Vec<String>,
    pub bakers: u32,
    pub layers: u32,
    /// UV names this slot's bakers read that only a UV CHANNEL produces
    /// (`uv_geoshell`). EMPTY means the material copies fine without the
    /// channels — measured: clothing reads only `uv_original`, skin does not.
    pub channel_uvs: Vec<String>,
}

/// How much is configured in one section of a node (the skeleton node's tabs).
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SectionCountInfo {
    pub key: String,
    /// Human label as the HDA spells it ("Skin Weights").
    pub label: String,
    /// Non-default settings plus list entries — "how much was changed here",
    /// which is what a user recognises; a raw parm count reads the same for an
    /// untouched node and a heavily configured one.
    pub count: u32,
}

/// One DazToHue node found by a scan (a material or a skeleton node).
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialNodeInfo {
    /// Full node path inside the scene, e.g. `/obj/DazToHue/DazToHueMaterial`.
    pub path: String,
    /// The node's own name (`DazToHueMaterial`, `DazToHueMaterial1`, …).
    pub name: String,
    /// Which panel tab owns this node: `material` or `skeleton`. ONE scan
    /// returns both kinds — opening a `.hip` costs tens of seconds, so
    /// switching tab must not pay it again.
    pub node_type: String,
    /// Title of the network box the node sits in, or empty.
    ///
    /// A project with several DTH networks wraps each in a titled box
    /// (`KiraDefault`, `KiraYoga`, `KiraNaked`) — the only human-meaningful
    /// name the setup has, so the panel labels nodes by this when present.
    /// Measured: the visible title is the box's COMMENT, not its name.
    pub network_box: String,
    /// Material slots defined on the node (the Materials tab).
    pub materials: u32,
    /// UV channels defined (the UVs tab).
    pub uv_channels: u32,
    /// Texture bakers defined (the Texture Baking tab).
    pub bakers: u32,
    /// Total baker LAYERS across those bakers — the real measure of how much
    /// hand-work a setup represents.
    pub layers: u32,
    /// Each baker's name, in order (`T_Skin_Colour`, …).
    pub baker_names: Vec<String>,
    /// Every material slot name, with and without the node's prefix — used to
    /// tell whether a transferred baker's material exists here.
    pub material_names: Vec<String>,
    /// The node's material slots, each with its bakers — the panel's pick list.
    /// Empty for a skeleton node.
    pub slots: Vec<MaterialSlotInfo>,
    /// Per-section "how much is set here" — the skeleton node's tabs. Empty for
    /// a material node, which reports its own counts in the fields above.
    pub section_counts: Vec<SectionCountInfo>,
}

/// One scanned `.hip` file.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialScanProject {
    pub hip_path: String,
    /// false = the project could not be opened (missing, locked, corrupt);
    /// `error` says why and `nodes` is empty. One bad file never fails the scan.
    pub ok: bool,
    pub error: String,
    pub nodes: Vec<MaterialNodeInfo>,
    /// The `$JOB` this scene carries — scene state saved with the `.hip`, so a
    /// project keeps whatever it was created with. Read in the SAME pass as the
    /// nodes: opening a `.hip` costs tens of seconds and the General tab must
    /// not pay it twice. Empty only when the project could not be read.
    pub job: String,
    /// The scene's timeline FPS, read in that same pass. `0` = no value: the
    /// project could not be opened. The DazToHue pipeline is 30 (one ROM pose
    /// per frame), and DazToHue's own import node sets it when it loads the
    /// files — so a wrong value means that has not happened here yet.
    pub fps: f64,
    /// Every `.dth` this project's networks import (normalized, lowercased) —
    /// the SAME key the export run matches nodes on, read in the same pass.
    /// It tells the DTH Export dialog which projects a scene selection
    /// involves without opening a `.hip`. `#[serde(default)]`: a scan stored
    /// before this field existed is a legitimate old entry, and empty there
    /// means "not known", never "imports nothing".
    #[serde(default)]
    pub imports: Vec<String>,
    /// The EXPORT-SET names this project writes — each export node's
    /// `character_name`, which the HDA concatenates onto `export_directory` to
    /// make the folder under the character's `export/`, and therefore the set
    /// that reaches Unreal. Read in the same pass as the imports.
    /// `#[serde(default)]` for the same reason: empty means "not known", never
    /// "writes nothing".
    #[serde(default)]
    pub export_sets: Vec<String>,
    /// Every PoseAsset node's CSV parm, paired with the `.dth` its OWN network
    /// imports — the studio's csv-consistency check reads this (the export
    /// delivers the CSV beside the set it belongs to, so the two must be
    /// siblings). `#[serde(default)]` for the same reason as `imports`: empty
    /// means "not known", never "no PoseAsset nodes".
    #[serde(default)]
    pub pose_assets: Vec<PoseAssetCsvInfo>,
    /// Every export node's `export_directory`, expanded (normalized, lowercase,
    /// no trailing slash; blank ones left out). The HDA writes
    /// `export_directory + character_name`, so this is where a network's set
    /// lands — and the studio only ever reads the character's own export
    /// folder. `#[serde(default)]`: empty means "not known", never "no export
    /// nodes".
    #[serde(default)]
    pub export_dirs: Vec<String>,
    /// What a repath would do to this project's stored file references.
    pub refs: ProjectRefInfo,
    /// Which DazToHue parms the studio could fill here, and which this
    /// DazToHue version doesn't carry at all.
    pub prefill: ProjectPrefillInfo,
    /// The scene's playbar range next to what the Import network's Alembic
    /// file says it should be. The DazToHue Import node sets the playbar from
    /// the Alembic itself when it loads one (its own routine, shared by
    /// mrpdean) — so like the FPS, a wrong value marks a project where that
    /// load never ran. `#[serde(default)]`: a scan stored before this field
    /// existed is a legitimate old entry, and "unknown" there is never a fault.
    #[serde(default)]
    pub timeline: TimelineInfo,
    /// Node values a Dicktator 9 network still needs and no CSV column carries
    /// (`from` = what the scene holds, `to` = what it should). Empty when
    /// nothing differs, when the project has no Dicktator network, and on a
    /// scan stored before this field existed.
    #[serde(default)]
    pub dicktator: Vec<RepairedRef>,
}

/// Both sides of the timeline-range check (per project, from the scan pass).
///
/// Each side carries its OWN `known` flag, and every reader treats unknown as
/// UNKNOWN, never as "differs" — the same rule as `$JOB` and the FPS. The
/// Alembic side is unknown for a project generated before its Daz export ran:
/// there is no file to read yet, and that is not a fault of the scene.
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineInfo {
    /// The playbar range the scene carries.
    pub start: f64,
    pub end: f64,
    /// Whether the playbar could be read at all.
    pub known: bool,
    /// The range the Import network's Alembic file reports for itself
    /// (`Alembic SOP Info` → Start/End Frame — frames at the scene's current
    /// FPS).
    pub abc_start: f64,
    pub abc_end: f64,
    /// Whether an Alembic answered (file present and readable).
    pub abc_known: bool,
}

/// The Generate-project wiring, as it applies to a project that already exists.
///
/// Existing projects can never be regenerated, so the Utils drawer offers the
/// same fill as an action. Both lists are feature-detected against the
/// INSTALLED HDA, which is what lets this ship before the DazToHue release that
/// adds the PoseAsset CSV path.
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectPrefillInfo {
    /// Parms that exist on this network and are currently BLANK — the only
    /// ones a prefill writes, so it can never overwrite a user's value.
    pub fillable: Vec<String>,
    /// Parms this DazToHue version does not have (today: the PoseAsset CSV
    /// path — DazToHue 2.5 ships a `pose_asset_import_csv` BUTTON instead).
    /// Reported rather than skipped silently, so a value the user expected to
    /// be filled has a visible reason for not being.
    pub missing: Vec<String>,
}

/// One parm a prefill wrote (or, in a dry run, would write).
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrefilledParm {
    /// `<node path> <parm name>`.
    pub label: String,
    pub value: String,
}

/// What `prefill` did (or would do) to one project.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrefillResult {
    pub hip_path: String,
    pub ok: bool,
    pub error: String,
    pub filled: Vec<PrefilledParm>,
    /// Parms this DazToHue version doesn't have — the release gap, named.
    pub skipped_missing: Vec<String>,
    /// Parms left alone because the user had already set them.
    pub skipped_set: Vec<String>,
    /// Pre-prefill backup (empty for a dry run, and when nothing changed).
    pub backup_path: String,
}

/// One PoseAsset node's CSV parm, paired with the `.dth` its OWN network
/// imports (both normalized lowercase by the Python; '' = not wired / blank).
/// The export run delivers the CSV beside the set it belongs to under the
/// set's own base name, so the studio's csv-consistency check flags a csv
/// that is not the `.dth`'s sibling `<name>_pose_asset.csv`.
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoseAssetCsvInfo {
    pub dth: String,
    pub csv: String,
}

/// How portable a project's stored file references are.
///
/// Computed by the SAME helpers `repath` runs (in dry mode), so the Defaults
/// tab can never promise a number the action then doesn't deliver.
#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRefInfo {
    /// Absolute references that sit under `$HIP` / `$JOB` / `$DAZ3D_LIB` and
    /// can therefore be expressed relative to one of them.
    pub collapsible: u32,
    /// Absolute references under NONE of those roots. They cannot be made
    /// portable, so they are reported rather than silently left looking
    /// handled — the same posture as the material transfer's `foreignPaths`.
    pub foreign: u32,
    /// DazToHue import references whose file is not there, as `<node> <parm>`.
    /// Scoped to those parms on purpose: "the file is missing" is NOT a usable
    /// definition of broken in general — measured, a healthy project reports
    /// four of Houdini's own scratch files (`rendergallery.db`, the PDG
    /// taskgraph/checkpoint) that simply do not exist until used.
    pub broken: Vec<String>,
    /// Refs still written the pre-v63 way (`$HIP/../…`), as `<node> <parm>`.
    /// They RESOLVE, so they are not broken — but the `..` encodes the scene's
    /// DEPTH, so moving the `.hip` one folder down silently repoints every one
    /// of them; the card flags them and Make paths portable re-anchors them on
    /// `$JOB`. Only the escaping form is counted here — a plain `$HIP/…` that
    /// stays inside the houdini folder is what v66 EMITS (and what Houdini's
    /// own picker writes), so it is never flagged.
    ///
    /// Defaulted because the Python's failed-load fallback once omitted it, and
    /// THIS is the parse that runs first: the whole report is deserialized here
    /// before the zod schema in `api/native-types.ts` sees a byte, so a default
    /// on the TS side alone could never have fired. One unreadable `.hip` took
    /// every other project in the sweep with it.
    #[serde(default)]
    pub hip_relative: Vec<String>,
    /// Baker LAYER textures whose file is not there — unique absolute paths,
    /// NOT `<node> <parm>` labels like `broken`: one uninstalled product takes
    /// the same file out of many layers, and the useful count is how many
    /// textures are gone. Scoped to the material node's
    /// `material_texture_baker_layer_texture*` parms, which measured 51/51
    /// resolving on a real project — zero false positives, unlike a whole-scene
    /// sweep.
    ///
    /// Reported although the studio cannot repair it (the fix is a reinstall)
    /// because nothing else in the pipeline reports it at all: measured on
    /// DazToHue 2.5 / Houdini 22.0, baking with one of these pointed at a file
    /// that does not exist prints `export finished in 0:00:02` and raises
    /// nothing.
    #[serde(default)]
    pub missing_textures: Vec<String>,
    /// Absolute paths under a FOREIGN library root whose library-relative tail
    /// exists under `$DAZ3D_LIB` — the moved-library case. Unique normalized
    /// paths like `missing_textures` (the UI intersects the two lists), and a
    /// path lands here INSTEAD of counting as `foreign`: the repath's
    /// `_lib_rehome` will rewrite it, so it is fixable, not stuck.
    #[serde(default)]
    pub rehomable: Vec<String>,
}

/// One import reference a repath rebuilt.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairedRef {
    /// `<node path> <parm name>`.
    pub label: String,
    #[serde(rename = "from")]
    pub from_path: String,
    #[serde(rename = "to")]
    pub to_path: String,
}

/// What `repath` did (or would do) to one project.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepathResult {
    pub hip_path: String,
    pub ok: bool,
    pub error: String,
    /// References rewritten from an absolute path to a `$VAR`-relative one.
    pub collapsed: u32,
    /// Broken DazToHue import references rebuilt from a sibling that resolved.
    pub repaired: Vec<RepairedRef>,
    /// References under a FOREIGN library root repointed at `$DAZ3D_LIB`
    /// because their library-relative tail exists there. Per PARM with old and
    /// new, not folded into `collapsed`: this rewrite changes WHICH file the
    /// scene reads, so the report names each one.
    #[serde(default)]
    pub rehomed: Vec<RepairedRef>,
    /// Absolute references left alone because they sit under no known root.
    pub foreign: Vec<String>,
    /// Where the pre-repath state was backed up (empty for a dry run, and when
    /// nothing needed changing).
    pub backup_path: String,
}

/// What `rewire` did (or would do) to one project: every parm it pointed at
/// THIS character's Daz export / export folder, with old and new.
///
/// Unlike a prefill this overwrites SET parms — the values it replaces belong
/// to another project — which is why each write is named.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RewireResult {
    pub hip_path: String,
    pub ok: bool,
    pub error: String,
    pub rewired: Vec<RepairedRef>,
    /// Pre-rewire backup (empty for a dry run, and when nothing changed).
    pub backup_path: String,
}

/// What `retarget` did (or would do) to one project after a character rename.
///
/// The sibling of `RepathResult`, and deliberately not folded into it: a repath
/// REPAIRS a break and may only ever write a path it has verified on disk,
/// while this FOLLOWS a rename the studio just performed — the export set it
/// aims at does not exist until the user re-exports, which is the whole point.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RetargetResult {
    pub hip_path: String,
    pub ok: bool,
    pub error: String,
    /// File references rewritten to the character's new folder / export name.
    pub retargeted: Vec<RepairedRef>,
    /// `import_character_name` parms moved to the new slug. Separate from
    /// `retargeted` because it is not a path: the HDA concatenates it with
    /// `export_directory` to build its OUTPUT folder, so a stale one keeps
    /// writing into the old tree even when every import path is correct.
    pub renamed_nodes: Vec<RepairedRef>,
    /// `import_character_name` parms left alone because they held neither
    /// spelling of the old name (the studio prefills the slug, the HDA's own
    /// auto-fill takes the `.dth`'s figure name) — so it is the user's own
    /// value, reported rather than overwritten (`<node> <parm> = <value>`).
    pub kept_names: Vec<String>,
    /// Matching references on the user's OWN nodes, as `<node> <parm>`. The
    /// studio rewrites only the paths it emits itself, so these are named
    /// instead of silently left looking handled.
    pub foreign: Vec<String>,
    /// Pre-retarget backup (empty for a dry run, and when nothing changed).
    pub backup_path: String,
}

/// What `refresh` did (or would do) to one project.
///
/// The operation runs the DazToHue shelf's own "Refresh Assets" tool against
/// the project — the vendor's answer to a `.hip` still carrying the asset
/// definitions it was built with after the installed DazToHue release changed.
/// Nothing in a scanned project reveals whether it needs that, so this is an
/// action the user chooses rather than a check with a verdict.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HoudiniRefreshResult {
    pub hip_path: String,
    pub ok: bool,
    pub error: String,
    /// The shelf tool that was run, by its label. Empty when none was found.
    pub tool: String,
    /// Whether the scene reported unsaved changes once the tool had run
    /// (`hou.hipFile.hasUnsavedChanges()`). NOT a claim about what the tool
    /// touched — a project reporting no change is left unsaved rather than
    /// rewritten for nothing.
    pub changed: bool,
    /// The DazToHue shelf tools that WERE found, when the refresh tool was not.
    /// The studio has never measured that tool's exact label, so a miss has to
    /// be diagnosable — the same posture as `create_houdini_project` reporting
    /// every DazToHue node type hython could see.
    pub available_tools: Vec<String>,
    /// Where the pre-refresh state was backed up (empty for a dry run, and for
    /// a project the tool left unchanged).
    pub backup_path: String,
}

/// What the `defaults` operation did (or would do) to one project's `$JOB` and
/// timeline FPS.
///
/// `$JOB` decides whether Houdini's file picker can collapse a chosen path to a
/// variable: a path above `$HIP` collapses only when it sits under `$JOB`. A
/// pre-v0.64 project carries `<char>/houdini/houdini-project`, which is BELOW
/// the exports and so can never help — every hand-picked export came back
/// absolute. Repointing it at the character folder is that migration.
///
/// The FPS travels with it because both are scene state in the same file: one
/// open, one rolling backup, one save.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HoudiniDefaultsResult {
    pub hip_path: String,
    pub ok: bool,
    pub error: String,
    /// The `$JOB` the scene carried before the run.
    pub previous_job: String,
    /// The `$JOB` it carries now — for a dry run, what it WOULD carry.
    pub job: String,
    /// The FPS the scene carried before the run (0 = unreadable, left alone).
    pub previous_fps: f64,
    /// The FPS it carries now — for a dry run, what it WOULD carry.
    pub fps: f64,
    /// false = already correct, so nothing was written. A project on the right
    /// folder AND the right timeline is reported and left alone rather than
    /// rewritten for nothing. The OR of the two flags below.
    pub changed: bool,
    /// Which of the two this run actually rewrote — so the UI can report what
    /// happened rather than claiming both.
    pub changed_job: bool,
    pub changed_fps: bool,
    /// The playbar range the scene carried before the run (0/0 = unreadable,
    /// left alone). `#[serde(default)]` on the range fields: they arrived in
    /// v0.86 and a defaulted 0 reads as "unknown" everywhere, never as wrong.
    #[serde(default)]
    pub previous_start: f64,
    #[serde(default)]
    pub previous_end: f64,
    /// The playbar range it carries now — for a dry run, what it WOULD carry
    /// (the Alembic file's own range, re-read at apply time on a real run).
    #[serde(default)]
    pub start: f64,
    #[serde(default)]
    pub end: f64,
    /// Whether the run re-timed the playbar to the Alembic's range (the
    /// vendor's own Import-node routine: set the range, force-cook the cache,
    /// back to frame 0).
    #[serde(default)]
    pub changed_range: bool,
    /// The Dicktator node values this run set (or, in a dry run, would set).
    #[serde(default)]
    pub dicktator: Vec<RepairedRef>,
    /// Where the pre-repair state was backed up (empty for a dry run, and for
    /// a project that needed no change).
    pub backup_path: String,
}

/// What one transferred section did to a target node.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialSectionResult {
    /// `materials`, `uvChannels` or `bakers`.
    pub key: String,
    /// Instance count before and after (for a dry run, what it WOULD become).
    pub before: u32,
    pub after: u32,
    /// Target material slots this run removed, by name — the ones whose Daz
    /// surfaces the incoming slots now claim, plus any whose NAME an incoming
    /// slot carries. A surface belongs to exactly one slot, so making room is
    /// part of installing one; empty for the other sections.
    pub evicted: Vec<String>,
    /// Target slots that survived but lost the surfaces that moved — the
    /// partial overlap. Dropping them whole would orphan the surfaces nothing
    /// else claims.
    pub trimmed: Vec<String>,
}

/// What a transfer did (or, in a dry run, would do) to one target node.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialTransferTarget {
    pub hip_path: String,
    pub node_path: String,
    pub ok: bool,
    pub error: String,
    /// One entry per transferred section, in the order they were applied.
    pub sections: Vec<MaterialSectionResult>,
    /// Names of the bakers copied in.
    pub added: Vec<String>,
    /// Whether the target's existing bakers were replaced rather than appended.
    pub replaced: bool,
    /// Materials the copied bakers reference that this target will STILL not
    /// define once the run finishes — i.e. computed against the target's own
    /// slots PLUS whatever the `materials` section installs. A baker with an
    /// unknown material imports fine and then bakes nothing, so this is the
    /// difference between a real copy and a cosmetic one, and it is what the
    /// user has to set up by hand before the bakers land.
    pub missing_materials: Vec<String>,
    /// Geometry groups the copied layers reference that the target's cooked
    /// geometry does not have. Empty ALSO means "could not be checked" (no
    /// cooked geometry in a headless session) — never read it as "all present".
    pub missing_groups: Vec<String>,
    /// UV names the copied bakers read that only a UV channel produces, when
    /// the channels are NOT part of this run — so "do I need the UV channels
    /// too?" is answered instead of guessed. Empty for a clothing material.
    pub missing_uv_sources: Vec<String>,
    /// Surfaces the incoming slots claim that NO slot on this target claims
    /// today.
    ///
    /// A few is ordinary — the source wears something the target does not. ALL
    /// of them, on a large set, means the two nodes describe different figures;
    /// copying a Genesis 9 skin onto a Genesis 8 character would look exactly
    /// like this. The studio has NOT measured how the generations name their
    /// surfaces, so this reports the symptom rather than asserting a rule.
    pub unclaimed_surfaces: Vec<String>,
    /// Where the pre-transfer state was backed up (empty for a dry run).
    pub backup_path: String,
}

/// The full report of either operation.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialUtilReport {
    /// `scan`, `transfer`, `defaults`, `repath`, `retarget`, `prefill` or
    /// `refresh`.
    pub op: String,
    /// false = the operation itself failed (bad request, source node missing);
    /// per-project and per-target failures are reported in their own `ok`.
    pub ok: bool,
    pub error: String,
    /// Populated by `scan`.
    pub projects: Vec<MaterialScanProject>,
    /// Populated by `transfer`.
    pub targets: Vec<MaterialTransferTarget>,
    /// Populated by `defaults` — one entry per project it was asked about.
    pub defaults: Vec<HoudiniDefaultsResult>,
    /// Populated by `repath` — one entry per project it was asked about.
    pub repath: Vec<RepathResult>,
    /// Populated by `retarget` — one entry per project it was asked about.
    pub retarget: Vec<RetargetResult>,
    /// Populated by `prefill` — one entry per project it was asked about.
    pub prefill: Vec<PrefillResult>,
    /// Populated by `rewire` — one entry per project it was asked about.
    #[serde(default)]
    pub rewire: Vec<RewireResult>,
    /// Populated by `refresh` — one entry per project it was asked about.
    pub refresh: Vec<HoudiniRefreshResult>,
    pub source_bakers: u32,
    pub source_layers: u32,
    pub source_baker_names: Vec<String>,
    /// The sections this run was asked to transfer.
    pub sections: Vec<String>,
    /// The material slot names it was restricted to (empty = all).
    pub materials: Vec<String>,
    /// Whether Daz-library texture paths were pointed at `$DAZ3D_LIB`.
    pub use_lib_var: bool,
    /// How many paths that rewrite touched.
    pub rewritten_paths: u32,
    /// Absolute paths left alone because they live OUTSIDE the Daz library —
    /// they cannot be made portable, so the user is told which stayed pinned.
    pub foreign_paths: Vec<String>,
    pub dry_run: bool,
    pub replace: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaterialUtilRequest {
    /// Absolute path of `hython.exe` (from the Houdini install folder).
    pub hython_path: String,
    /// `material_utils.py`, written into app-data by the caller before each run
    /// (self-repairing, like `456.py` — no install ritual, always current).
    pub script_path: String,
    /// The JSON request file the script reads.
    pub request_path: String,
    /// The JSON result file the script writes.
    pub result_path: String,
    /// HOUDINI_USER_PREF_DIR for the hython process. Load-bearing for the same
    /// reason as `create_houdini_project`: inherited env can resolve the prefs
    /// elsewhere, and then the DazToHue otls never load — every node would
    /// come back as an unknown type. Empty = inherit.
    pub houdini_pref_dir: String,
}

/// Run one material-utility operation and return its typed report.
///
/// Blocking (`output()`, not `spawn`): opening a `.hip` takes tens of seconds
/// and the caller has nothing to do until the report exists. `#[tauri::command(async)]`
/// keeps that off the main thread.
#[tauri::command(async)]
pub fn run_houdini_material_util(
    request: MaterialUtilRequest,
) -> Result<MaterialUtilReport, String> {
    // A result file from an earlier run must never be read as this run's answer.
    let _ = std::fs::remove_file(&request.result_path);

    let mut command = std::process::Command::new(&request.hython_path);
    command
        .arg(&request.script_path)
        .arg(&request.request_path)
        .arg(&request.result_path);
    if !request.houdini_pref_dir.is_empty() {
        command.env(
            "HOUDINI_USER_PREF_DIR",
            request.houdini_pref_dir.replace('\\', "/").trim_end_matches('/'),
        );
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let output = command
        .output()
        .map_err(|e| format!("Could not start hython: {e}"))?;

    // The script writes its result file even for a handled failure, so a
    // readable report is preferred over the exit status: it carries the precise
    // per-project/per-target reason. Only when there is NO report does the
    // process failure itself become the error.
    let report = std::fs::read_to_string(&request.result_path).ok();
    let Some(text) = report else {
        // Report BOTH streams: a script that fails loudly leaves a traceback on
        // stderr, but the nastier case is a process that exits 0 having written
        // nothing — there the only clue is whatever it printed, and an error
        // saying just "exited with exit code: 0" sends the reader nowhere.
        let tail = |bytes: &[u8]| {
            let text = String::from_utf8_lossy(bytes).into_owned();
            let lines: Vec<String> = text
                .lines()
                .filter(|l| !l.trim().is_empty())
                .map(str::to_string)
                .collect();
            lines
                .iter()
                .rev()
                .take(8)
                .rev()
                .cloned()
                .collect::<Vec<_>>()
                .join("\n")
        };
        let err_tail = tail(&output.stderr);
        let out_tail = tail(&output.stdout);
        let mut message = format!(
            "hython exited with {} but wrote no report:\n{}",
            output.status, request.result_path
        );
        if !err_tail.is_empty() {
            message.push_str(&format!("\n\nstderr:\n{err_tail}"));
        }
        if !out_tail.is_empty() {
            message.push_str(&format!("\n\nstdout:\n{out_tail}"));
        }
        return Err(message);
    };

    serde_json::from_str::<MaterialUtilReport>(&text)
        .map_err(|e| format!("Could not read the material report: {e}"))
}

/// Which project to put back, and from which backup.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreBackupRequest {
    /// The `.hip` to overwrite — the file the failed run was saving.
    pub hip_path: String,
    /// The backup to copy back. Always the studio's own `…_dthbak` file, taken
    /// by `material_utils.py` immediately before the save that failed.
    pub backup_path: String,
}

/// Put a project back the way it was before a run that failed.
///
/// Every real run takes one rolling backup before saving, and the UI never
/// mentions it while things work — a "backup written" line on every successful
/// run is noise that teaches the eye to skip the one line that matters. The
/// backup surfaces exactly once, as the offer to revert a failed run, and this
/// is that revert.
///
/// A plain file copy rather than a Houdini round trip, deliberately: hython
/// would spend tens of seconds opening and re-saving a scene that is already
/// correct on disk, and that re-save would be one more chance to damage the
/// thing being rescued.
#[tauri::command(async)]
pub fn restore_houdini_backup(request: RestoreBackupRequest) -> Result<(), String> {
    let backup = std::path::Path::new(&request.backup_path);
    let hip = std::path::Path::new(&request.hip_path);
    if hip.as_os_str().is_empty() {
        return Err("No project file was given to restore.".into());
    }
    // Only ever the studio's own backup. This overwrites a user's scene file,
    // so the one thing that must be impossible is a stale or hand-edited report
    // pointing it at some other path.
    let is_studio_backup = backup
        .file_stem()
        .and_then(|stem| stem.to_str())
        // The rolling `<name>_dthbak`, or a Refresh Assets copy
        // `<name>_dthbak_refresh_<stamp>` (`_refresh_backup` in material_utils.py).
        .is_some_and(|stem| stem.ends_with("_dthbak") || stem.contains("_dthbak_refresh_"));
    if !is_studio_backup {
        return Err(format!(
            "Not a backup this studio wrote, so nothing was restored:\n{}",
            request.backup_path
        ));
    }
    if !backup.is_file() {
        return Err(format!(
            "The backup is no longer there, so nothing was restored:\n{}",
            request.backup_path
        ));
    }
    std::fs::copy(backup, hip)
        .map(|_| ())
        .map_err(|e| format!("Could not restore {}: {e}", request.hip_path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::unique_temp_dir;

    fn request(hip: &std::path::Path, backup: &std::path::Path) -> RestoreBackupRequest {
        RestoreBackupRequest {
            hip_path: hip.to_string_lossy().into_owned(),
            backup_path: backup.to_string_lossy().into_owned(),
        }
    }

    #[test]
    fn restores_the_pre_run_state_over_the_project() {
        let dir = unique_temp_dir("restore_backup");
        std::fs::create_dir_all(dir.join("backup")).unwrap();
        let hip = dir.join("Ita.hiplc");
        let backup = dir.join("backup/Ita_dthbak.hiplc");
        std::fs::write(&hip, b"half-written").unwrap();
        std::fs::write(&backup, b"before the run").unwrap();

        restore_houdini_backup(request(&hip, &backup)).unwrap();

        assert_eq!(std::fs::read(&hip).unwrap(), b"before the run");
        // The backup stays: it is rolling, and a restore is not a reason to
        // spend the one copy the next failure would need.
        assert!(backup.is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restores_a_timestamped_refresh_assets_copy() {
        // `_refresh_backup` names each refresh copy `<name>_dthbak_refresh_<stamp>`
        // so none is ever overwritten; Undo this run must still be able to use it.
        let dir = unique_temp_dir("restore_refresh_backup");
        std::fs::create_dir_all(dir.join("backup")).unwrap();
        let hip = dir.join("Ita.hiplc");
        let backup = dir.join("backup/Ita_dthbak_refresh_20261205-141246-123456.hiplc");
        std::fs::write(&hip, b"refreshed").unwrap();
        std::fs::write(&backup, b"before the refresh").unwrap();

        restore_houdini_backup(request(&hip, &backup)).unwrap();

        assert_eq!(std::fs::read(&hip).unwrap(), b"before the refresh");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_a_path_that_is_not_a_studio_backup() {
        let dir = unique_temp_dir("restore_foreign");
        std::fs::create_dir_all(&dir).unwrap();
        let hip = dir.join("Ita.hiplc");
        let other = dir.join("SomeoneElses.hiplc");
        std::fs::write(&hip, b"current").unwrap();
        std::fs::write(&other, b"unrelated scene").unwrap();

        let error = restore_houdini_backup(request(&hip, &other)).unwrap_err();

        assert!(error.contains("Not a backup this studio wrote"), "{error}");
        assert_eq!(std::fs::read(&hip).unwrap(), b"current");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reports_a_backup_that_is_gone_instead_of_truncating_the_project() {
        let dir = unique_temp_dir("restore_missing");
        std::fs::create_dir_all(&dir).unwrap();
        let hip = dir.join("Ita.hiplc");
        std::fs::write(&hip, b"current").unwrap();

        let error =
            restore_houdini_backup(request(&hip, &dir.join("backup/Ita_dthbak.hiplc"))).unwrap_err();

        assert!(error.contains("no longer there"), "{error}");
        assert_eq!(std::fs::read(&hip).unwrap(), b"current");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

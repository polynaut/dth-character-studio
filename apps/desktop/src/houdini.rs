use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::Deserialize;

/// Run the studio's export job HEADLESS: `hython <bootstrap>` loads the
/// project and works the job — no Houdini window at all (flipped from the
/// original GUI launch 2026-08-11; the live progress chip replaced "watching
/// it happen", and headless removes the whole window/paint fragility class
/// while exposing the FULL console).
///
/// The handoff is entirely through the environment of THIS process:
/// `DTH_HOUDINI_JOB` names the job file, `DTH_HOUDINI_HIP` the project, and
/// `DTH_HEADLESS` tells `456.py` to run its batch inline. An ordinary
/// Houdini/hython the user starts themselves sees none of it.
///
/// stdout+stderr are redirected to `log_path` — the whole point of headless:
/// the C++-side cook chatter (node warnings, geometry I/O) never flows through
/// Python's stdout, so the in-process tee can't see it; the process pipe can.
///
/// Fire-and-forget — `spawn`, never `wait`. The export takes minutes and the
/// studio's window must stay live to poll the result file. The child handle is
/// KEPT (see `houdini_running`): headless liveness can't come from a window
/// list, and matching `hython.exe` by name would read the Utils drawer's scans
/// as this run being alive.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchHoudiniJobRequest {
    /// Absolute path of `hython.exe` (from the Houdini install folder).
    pub hython_path: String,
    /// The bootstrap script hython runs (`headless_export.py`, written into
    /// the studio's scripts folder beside `456.py` before every launch).
    pub runner_path: String,
    /// The `.hip`/`.hiplc` project to load (`DTH_HOUDINI_HIP`).
    pub scene_path: String,
    /// The job file 456.py reads (`DTH_HOUDINI_JOB`).
    ///
    /// `HOUDINI_SCRIPT_PATH` is deliberately NOT set. Measured on the first
    /// headless run (2026-08-11): Houdini runs a `456.py` found there on the
    /// INITIAL EMPTY scene at startup too — the job was consumed against the
    /// empty scene ("nothing to export" in 2 s) and `closeWhenDone` exited
    /// hython before the bootstrap ever loaded the real project. The
    /// bootstrap's explicit exec of `456.py` is the only trigger.
    pub job_path: String,
    /// The Houdini user-prefs folder, as HOUDINI_USER_PREF_DIR. Same reason as
    /// `create_houdini_project`: inherited env can resolve the prefs elsewhere,
    /// and then the user's otls — the DazToHue HDA itself — never load, so the
    /// export nodes this job drives would not exist. Empty = inherit.
    pub houdini_pref_dir: String,
    /// The console log the process writes into (created/truncated here).
    pub log_path: String,
}

/// The last export job's child process — the PRECISE liveness answer for the
/// headless run. One at a time by design (the job/result files are
/// per-character singletons and the queue is sequential), so a single slot is
/// the whole story. Dropping a previous handle never kills its process.
static JOB_CHILD: Mutex<Option<std::process::Child>> = Mutex::new(None);

/// Whether a headless launch has been tracked in THIS process and has since
/// exited. Set when `try_wait` first reports the child gone, cleared by the
/// next launch — see `houdini_running` for why the flag has to outlive the
/// handle it came from.
static JOB_CHILD_EXITED: AtomicBool = AtomicBool::new(false);

/// The exited child's exit code, recorded in the same breath as
/// `JOB_CHILD_EXITED` and cleared by the next launch. `None` while the child
/// is alive, was never tracked, or died without a code (killed). Kept because
/// a run that dies SILENTLY (measured 2026-08-21: hython exited mid
/// "exporting animation curves" with no traceback, no crash log, no WER
/// entry) leaves the exit code as the only machine-readable witness — and the
/// old fire-and-forget spawn threw it away.
static JOB_CHILD_EXIT_CODE: Mutex<Option<i32>> = Mutex::new(None);

/// Probe the tracked child once: alive → `Some(true)`; exited → record the
/// exit code + the exited flag, drop the handle, `Some(false)`; never tracked
/// (no handle and no exited flag) → `None`. The single site both commands
/// below share, so the code cannot be recorded by one and missed by the other.
fn probe_job_child() -> Option<bool> {
    if let Ok(mut slot) = JOB_CHILD.lock() {
        if let Some(child) = slot.as_mut() {
            match child.try_wait() {
                Ok(None) => return Some(true),
                // Exited (or unprobeable) — drop the handle, but REMEMBER that
                // there was one: the answer stays "dead" until the next launch.
                Ok(Some(status)) => {
                    if let Ok(mut code) = JOB_CHILD_EXIT_CODE.lock() {
                        *code = status.code();
                    }
                    *slot = None;
                    JOB_CHILD_EXITED.store(true, Ordering::SeqCst);
                }
                Err(_) => {
                    *slot = None;
                    JOB_CHILD_EXITED.store(true, Ordering::SeqCst);
                }
            }
        }
    }
    if JOB_CHILD_EXITED.load(Ordering::SeqCst) {
        return Some(false);
    }
    None
}

/// The last tracked headless job's exit code, once it has exited — the poll
/// asks when `houdini_running` says the run is dead, so a silent death can at
/// least be reported as "hython exited with code N". `None` while alive,
/// never tracked, or exited without a code. Primitive return (number|null),
/// parsed with a plain zod primitive like `houdini_running` — no fixture.
#[tauri::command(async)]
pub fn houdini_job_exit_code() -> Option<i32> {
    match probe_job_child() {
        Some(false) => JOB_CHILD_EXIT_CODE.lock().ok().and_then(|code| *code),
        _ => None,
    }
}

/// Whether the export job is still alive — the liveness half of the export
/// poll, exactly like `daz_studio_running` is for the Daz batch. A result file
/// stuck at "running" with nothing left to write it means the run died and the
/// poll must stop instead of spinning forever.
///
/// Two answers, in order, and the FIRST one wins outright when it exists:
///
/// 1. the TRACKED child of the last headless launch (`try_wait` — precise, and
///    immune to unrelated hython processes like the Utils drawer's background
///    scans). Alive = true; exited = **false**, full stop.
/// 2. the GUI process list (`houdini.exe`/`houdinifx.exe`/`houdinicore.exe` —
///    the licence tier decides the binary name), consulted ONLY when this
///    process has never tracked a launch: an app restart loses the handle, and
///    a job can also be picked up by a visible Houdini through the scene-load
///    mechanism (the original shape).
///
/// The precedence is the whole point. Falling through to the process list
/// after the tracked child exited would answer "alive" for the user's OWN open
/// Houdini — and this audience keeps one open. A hython that died mid-run
/// would then leave the result file stuck at "running" with liveness stuck at
/// true, and the poll would spin forever: exactly the failure this command
/// exists to prevent. Headless is what made it reachable — before, the run WAS
/// the window, so closing it answered the question.
#[tauri::command(async)]
pub fn houdini_running() -> bool {
    if let Some(alive) = probe_job_child() {
        return alive;
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("tasklist")
            .args(["/FI", "IMAGENAME eq houdini*", "/NH", "/FO", "CSV"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|o| {
                let out = String::from_utf8_lossy(&o.stdout).to_ascii_lowercase();
                ["houdini.exe", "houdinifx.exe", "houdinicore.exe"]
                    .iter()
                    .any(|name| out.contains(name))
            })
            .unwrap_or(false)
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[tauri::command(async)]
pub fn launch_houdini_job(request: LaunchHoudiniJobRequest) -> Result<(), String> {
    // The console log — created fresh per run, one file per character
    // (overwritten, never accreted: the housekeeping bound). Two handles, one
    // per stream; both append to the same file.
    let log = std::fs::File::create(&request.log_path)
        .map_err(|e| format!("Could not create the console log {}: {e}", request.log_path))?;
    let log_err = log
        .try_clone()
        .map_err(|e| format!("Could not open the console log twice: {e}"))?;
    let mut command = std::process::Command::new(&request.hython_path);
    command.arg(&request.runner_path);
    command.env("DTH_HOUDINI_JOB", &request.job_path);
    command.env("DTH_HOUDINI_HIP", &request.scene_path);
    command.env("DTH_HEADLESS", "1");
    // See job_path's doc: HOUDINI_SCRIPT_PATH is NOT set here — putting the
    // studio's folder on it made the startup empty scene run our 456.py and
    // eat the job. An inherited value stays inherited: the user's own script
    // path is their configuration, and their scripts don't know our job env.
    if !request.houdini_pref_dir.is_empty() {
        command.env(
            "HOUDINI_USER_PREF_DIR",
            request.houdini_pref_dir.replace('\\', "/").trim_end_matches('/'),
        );
    }
    command
        .stdin(std::process::Stdio::null())
        .stdout(log)
        .stderr(log_err);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No console window — hython would otherwise flash one up over the
        // studio (the same suppression every other hython spawn here uses).
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let child = command
        .spawn()
        .map_err(|e| format!("Could not start hython: {e}"))?;
    if let Ok(mut slot) = JOB_CHILD.lock() {
        *slot = Some(child);
        // A fresh run answers for itself — clear the previous one's verdict, or
        // `houdini_running` would report this launch dead before it started
        // (and `houdini_job_exit_code` would hand it the previous corpse's
        // code).
        JOB_CHILD_EXITED.store(false, Ordering::SeqCst);
        if let Ok(mut code) = JOB_CHILD_EXIT_CODE.lock() {
            *code = None;
        }
    }
    Ok(())
}

/// Create a ready-made Houdini project for a character: `hython` starts a
/// fresh scene, bakes `$JOB` to the project folder (`hou.putenv` — the
/// programmatic File → Set Project, saved with the hip), puts the timeline on
/// the pipeline's FPS (`hou.setFps` — see `fps` below for why this is the
/// studio's job here and nowhere else), builds the DazToHue network by RUNNING
/// THE DAZTOHUE SHELF TOOL'S OWN SCRIPT, and saves the scene.
///
/// No template scene and no synthetic network on purpose: a template would
/// rot against newer Houdini/DazToHue releases, and a hand-built
/// approximation risks a NON-WORKING network that looks done. The shelf
/// tool's script is the ground truth of what the network is — executing it
/// dynamically tracks every DazToHue release automatically, and when it
/// can't run the scene stays EMPTY (the UI says to add the network from the
/// shelf).
///
/// Path resolution happens in TS (api/houdini.ts); this command only drives
/// hython. `hython -c` keeps it script-file-free; args
/// go through the process API, so no shell quoting is involved — the paths
/// are embedded into the Python snippet with '/' separators and escaped
/// quotes.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateHoudiniProjectRequest {
    /// Absolute path of `hython.exe` (from the Houdini install folder).
    pub hython_path: String,
    /// The folder `$JOB` is baked to: the CHARACTER folder.
    ///
    /// Measured with `hou.text.collapseCommonVars` (what the file picker uses to
    /// turn a chosen path back into a variable): a path above `$HIP` collapses
    /// only if it is under `$JOB`. With `$JOB` at the old
    /// `houdini/houdini-project`, picking an export gave an ABSOLUTE path and
    /// the project stopped being movable — the retired `dth-exports` junction
    /// had been hiding that by making exports appear below `$HIP`. With `$JOB`
    /// at the character folder, the same pick collapses instead of going
    /// absolute — and since v0.68 put `daz-export` INSIDE the houdini folder it
    /// lands as `$HIP/daz-export/…` (`$HIP` wins for anything under it,
    /// re-measured 2026-08-10), leaving `$JOB` for what sits beside it, such as
    /// `<char>/export`. Both need `$JOB` baked here: it is what makes the
    /// second form expressible at all.
    pub job_dir: String,
    /// The new scene file to save.
    pub scene_path: String,
    /// The Houdini user-prefs folder (Settings' Houdini documents folder,
    /// e.g. `D:/Documents/houdini22.0`) — set as HOUDINI_USER_PREF_DIR on the
    /// hython process. Load-bearing: hython inherits the STUDIO's environment,
    /// and a wrong HOME/pref resolution means the user's otls (the DazToHue
    /// HDA!) never load — the same leak that hid the DazToHue shelf from
    /// studio-launched Houdini. Empty = inherit (no override).
    pub houdini_pref_dir: String,
    /// JSON `HoudiniPrefill` (built in TS — paths resolved there, per the
    /// convention) applied to the fresh network's nodes: import/CSV/export
    /// paths, character name, skinning. Travels as the `DTH_PREFILL` env var
    /// so no value ever has to be escaped into the Python source. Empty =
    /// prefill nothing.
    pub prefill_json: String,
    /// The timeline FPS to bake into the new scene — the pipeline's 30
    /// (`DTH_FPS` in `lib/rom/houdini-defaults.ts`, which is the ONE place the
    /// studio states it). 0 = leave Houdini's default alone.
    ///
    /// Why the studio sets it at all, when DazToHue's import node does it
    /// itself: per mrpdean, that node sets the FPS *when it loads the files* —
    /// and nothing loads a file here. hython instantiates the network and sets
    /// its parms directly, so the trigger never fires and the scene would be
    /// saved on Houdini's own 24 while the ROM it is wired to is 30.
    pub fps: f64,
}

/// Returns `"<created>|<visible>|<prefilled>|<fps>|<range>"`: `Shelf/<tool>` when the
/// shelf tool built the network ('none' when it couldn't — the scene saved
/// empty, `$JOB` still baked), every DazToHue-ish node type hython could see
/// across ALL categories (comma-joined, 'none' when zero) — the UI surfaces the
/// list so a missing network is diagnosable (otls not loading vs the shelf
/// tool failing headless) — the `node.parm` names the prefill actually
/// set (comma-joined, 'none' when zero: parms missing on an older HDA are
/// skipped one by one, never an error), the FPS the saved scene ACTUALLY
/// carries, read back off `hou.fps()` rather than echoing the request ('none'
/// when hython could not answer), and the playbar range the saved scene
/// carries after the Alembic timeline routine ran — `<start>-<end>`, read back
/// off `hou.playbar.frameRange()`; 'none' when there was no Alembic to read
/// (a project generated before its Daz export) or the routine could not run.
#[tauri::command(async)]
pub fn create_houdini_project(request: CreateHoudiniProjectRequest) -> Result<String, String> {
    let escape = |s: &str| s.replace('\\', "/").replace('\'', "\\'");
    // ONE creation strategy: run the DazToHue SHELF TOOL's own script
    // (hou.shelves.tools) — the ground truth of what "the DazToHue network"
    // is (measured on DazToHue 2.x: a geo holding the Import → Skin →
    // Skeleton → … → Export chain), and version-proof by construction (a new
    // DazToHue ships a new tool script, and we execute whatever it says).
    // Deliberately NO synthetic fallback: hand-building an approximation
    // leaves the user with a NON-WORKING network that looks done — when the
    // tool can't run (headless hou.ui touch, tool missing) any half-built
    // nodes are destroyed and the scene saves EMPTY ($JOB still baked); the
    // UI says to add the network from the shelf.
    let python = format!(
        concat!(
            "import hou\n",
            "hou.hipFile.clear(suppress_save_prompt=True)\n",
            "hou.putenv('JOB', '{job}')\n",
            // The timeline, BEFORE the network is built: the scene is empty
            // here, so there is not a keyframe in it for `setFps` to re-time —
            // whatever it would do to an existing animation cannot apply. Read
            // back rather than assumed, so what the UI reports is the scene's
            // own answer and not the number we asked for — and read back in its
            // OWN try, so a Houdini that refuses the set still reports the rate
            // the scene really carries (which is what makes the UI warn)
            // instead of collapsing to 0 = unknown.
            "scene_fps = 0.0\n",
            "try:\n",
            "    if {fps} > 0:\n",
            "        hou.setFps({fps})\n",
            "except Exception:\n",
            "    pass\n",
            "try:\n",
            "    scene_fps = float(hou.fps())\n",
            "except Exception:\n",
            "    scene_fps = 0.0\n",
            "added = ''\n",
            "visible = []\n",
            "try:\n",
            "    for cat in hou.nodeTypeCategories().values():\n",
            "        for name, t in cat.nodeTypes().items():\n",
            "            if 'daztohue' in t.nameComponents()[2].lower():\n",
            "                visible.append(cat.name() + '/' + t.name())\n",
            "    tool = None\n",
            "    for name, t in hou.shelves.tools().items():\n",
            "        label = (t.label() or '').lower().replace(' ', '')\n",
            "        if label == 'daztohue' or name.lower() == 'daztohue':\n",
            "            tool = t\n",
            "            break\n",
            "    if tool is not None:\n",
            "        before = set(hou.node('/obj').children())\n",
            "        ok = True\n",
            "        try:\n",
            "            exec(tool.script(), {{'hou': hou, 'kwargs': {{}}}})\n",
            "        except Exception:\n",
            "            ok = False\n",
            "        new = [n for n in hou.node('/obj').children() if n not in before]\n",
            "        if ok and new:\n",
            "            for n in new:\n",
            "                n.moveToGoodPosition()\n",
            "            added = 'Shelf/' + tool.name()\n",
            "        else:\n",
            "            for n in new:\n",
            "                try:\n",
            "                    n.destroy()\n",
            "                except Exception:\n",
            "                    pass\n",
            "except Exception:\n",
            "    added = ''\n",
            // Prefill AFTER the shelf tool built the chain, BEFORE the save, so
            // the wiring lands in the .hip. Per-parm and best-effort: a parm an
            // older HDA doesn't have is skipped (parm() is None), a value the
            // prefill left '' is left alone, and no failure here may ever take
            // down the generation — the network without prefills is still the
            // network. Values arrive via the DTH_PREFILL env var (JSON), never
            // escaped into this source.
            "prefilled = []\n",
            "try:\n",
            "    import json, os\n",
            "    pf = json.loads(os.environ.get('DTH_PREFILL', '') or 'null')\n",
            "    if pf and added:\n",
            "        def set_parm(node, name, value):\n",
            "            if not value:\n",
            "                return\n",
            "            p = node.parm(name)\n",
            "            if p is None:\n",
            "                return\n",
            "            try:\n",
            "                p.set(value)\n",
            "                prefilled.append(node.name() + '.' + name)\n",
            "            except Exception:\n",
            "                pass\n",
            // The `.dth` parm has a CALLBACK — picking a file asks "fill the
            // rest automatically?" and, answered yes, fills the siblings AND
            // does the load that puts the Alembic on its rest frame. `p.set()`
            // never runs a callback, so a prefilled project used to hold right
            // paths whose load never happened. Fire it, with hou.ui stubbed
            // (headless has none; a GUI would wait forever on the click), and
            // ONLY when the file is really there — a project generated before
            // the Daz export has run has nothing to load. Best effort: a
            // callback that raises leaves the plain prefill behind.
            "        def fire_dtu(node):\n",
            "            p = node.parm('import_character_dtu_file')\n",
            "            if p is None:\n",
            "                return\n",
            "            try:\n",
            "                path = str(p.evalAsString() or '').strip()\n",
            "            except Exception:\n",
            "                return\n",
            "            if not path or not os.path.exists(path):\n",
            "                return\n",
            "            import types\n",
            "            made = getattr(hou, 'ui', None) is None\n",
            "            if made:\n",
            "                hou.ui = types.ModuleType('ui')\n",
            "            names = ('displayMessage', 'displayConfirmation', 'setStatusMessage', 'triggerUpdate')\n",
            "            saved = dict((n, getattr(hou.ui, n, None)) for n in names)\n",
            "            hou.ui.displayMessage = lambda *a, **k: 0\n",
            "            hou.ui.displayConfirmation = lambda *a, **k: True\n",
            "            hou.ui.setStatusMessage = lambda *a, **k: None\n",
            "            hou.ui.triggerUpdate = lambda *a, **k: None\n",
            "            try:\n",
            "                p.pressButton()\n",
            "                prefilled.append(node.name() + '.dtu_callback')\n",
            "            except Exception:\n",
            "                pass\n",
            "            finally:\n",
            "                if made:\n",
            "                    del hou.ui\n",
            "                else:\n",
            "                    for n in names:\n",
            "                        if saved[n] is not None:\n",
            "                            setattr(hou.ui, n, saved[n])\n",
            "        for top in new:\n",
            "            for node in [top] + list(top.allSubChildren()):\n",
            "                t = node.type().name().lower()\n",
            "                if 'daztohueimport' in t:\n",
            "                    set_parm(node, 'import_character_name', pf.get('characterName'))\n",
            "                    set_parm(node, 'import_character_dtu_file', pf.get('dth'))\n",
            "                    set_parm(node, 'import_character_fbx_file', pf.get('fbx'))\n",
            "                    set_parm(node, 'import_character_alembic_file', pf.get('abc'))\n",
            "                    set_parm(node, 'import_character_rom_fbx_file', pf.get('romFbx'))\n",
            "                    set_parm(node, 'import_skinning_method', pf.get('skinning'))\n",
            "                elif 'daztohueposeasset' in t:\n",
            "                    set_parm(node, 'pose_asset_csv_file_path', pf.get('csv'))\n",
            // Dicktator 9 only (falsy otherwise, and set_parm skips those): the
            // node values no CSV column carries. Kept in step with
            // `_dicktator_changes` (material_utils.py), the same for EXISTING
            // projects.
            "                    set_parm(node, 'pose_asset_gen_global_prefix', pf.get('genPrefix'))\n",
            "                    set_parm(node, 'pose_asset_gen_calculate_from', 1 if pf.get('genFromAnimationFrame') else 0)\n",
            "                elif 'daztohueexport' in t and 'groom' not in t:\n",
            "                    set_parm(node, 'export_directory', pf.get('exportDirectory'))\n",
            "                    set_parm(node, 'export_gen_pose_asset_animation', 1 if pf.get('exportGenPoseAnimation') else 0)\n",
            "except Exception:\n",
            "    pass\n",
            // SAVE FIRST, then fire the import node's callback. Measured
            // 2026-08-12: the prefilled paths are `$HIP/daz-export/…` and the
            // scene has never been saved at this point, so `$HIP` is still
            // Houdini's default — the paths expand to files that don't exist,
            // and the callback (rightly) refuses to load them. After the save
            // `$HIP` IS the project folder, the paths resolve, and the HDA's
            // own routine fills the siblings and reads the files: that is what
            // sets the Alembic's frame range and puts the scene on frame 0.
            // The second save persists what the callback did to the scene.
            "hou.hipFile.save('{scene}')\n",
            "try:\n",
            "    if pf and added:\n",
            "        for top in new:\n",
            "            for node in [top] + list(top.allSubChildren()):\n",
            "                if 'daztohueimport' in node.type().name().lower():\n",
            "                    fire_dtu(node)\n",
            // The HDA's autoload writes the sibling paths ABSOLUTE (it resolves
            // them out of the `.dth` JSON), which undoes the `$HIP/…` form this
            // project was generated with — and that form is what lets the
            // character folder move. Measured 2026-08-12. Put ours back, by
            // plain `set()` so no callback re-runs: the files are loaded by
            // now, and an equivalent path resolves to the same bytes.
            "                    for pname, pkey in (('import_character_name', 'characterName'), ('import_character_dtu_file', 'dth'), ('import_character_fbx_file', 'fbx'), ('import_character_alembic_file', 'abc'), ('import_character_rom_fbx_file', 'romFbx')):\n",
            "                        p = node.parm(pname)\n",
            "                        v = pf.get(pkey)\n",
            "                        if p is not None and v:\n",
            "                            try:\n",
            "                                p.set(v)\n",
            "                            except Exception:\n",
            "                                pass\n",
            "except Exception:\n",
            "    pass\n",
            // The timeline range, LAST and guaranteed: the Import node sets the
            // playbar from the Alembic file itself when its `.dth` callback
            // loads one (the routine below IS that node's own Python, shared by
            // mrpdean 2026-08-19) — but the callback is best-effort and skipped
            // outright when the export hasn't run yet, so the generation re-runs
            // the routine deliberately rather than trusting it happened. Read
            // the Alembic SOP's own Start/End Frame rows, put the playbar on
            // them, force-cook the cache, back to frame 0. A project with no
            // Alembic to read (generated before the Daz export) skips cleanly —
            // the scan's timeline check picks it up later. Kept in step with
            // `_apply_alembic_timeline` (material_utils.py), which is the same
            // routine for EXISTING projects.
            "range_report = ''\n",
            "try:\n",
            "    if added:\n",
            "        for top in new:\n",
            "            if range_report:\n",
            "                break\n",
            "            for node in [top] + list(top.allSubChildren()):\n",
            "                t = node.type().name().lower()\n",
            "                if 'daztohueimport' not in t or 'groom' in t:\n",
            "                    continue\n",
            "                abc = node.node('alembic_import_hack/alembic_cache')\n",
            "                if abc is None:\n",
            "                    for child in node.allSubChildren():\n",
            "                        if child.type().name().lower() == 'alembic' and child.parm('fileName') is not None:\n",
            "                            abc = child\n",
            "                            break\n",
            "                if abc is None or abc.parm('fileName') is None:\n",
            "                    continue\n",
            "                if not str(abc.parm('fileName').eval() or '').strip():\n",
            "                    continue\n",
            "                try:\n",
            "                    abc.cook()\n",
            "                except Exception:\n",
            "                    pass\n",
            "                branches = abc.infoTree().branches()\n",
            "                fstart = fend = None\n",
            "                if 'Alembic SOP Info' in branches:\n",
            "                    for row in branches['Alembic SOP Info'].rows():\n",
            "                        if row[0] == 'Start Frame':\n",
            "                            fstart = row[1]\n",
            "                        if row[0] == 'End Frame':\n",
            "                            fend = row[1]\n",
            // Under hython the info tree has NO "Alembic SOP Info" branch
            // (measured 2026-12-28, 22.0.508 — see `_alembic_file_frame_range`
            // in material_utils.py, the same fallback): ask the file itself.
            // Seconds x the SOP's own fps; a rounding hair is snapped; a range
            // with no length is "nothing to read".
            "                if fstart is None or fend is None:\n",
            "                    fstart = fend = None\n",
            "                    try:\n",
            "                        import _alembic_hom_extensions as abc_ext\n",
            "                        abc_path = str(abc.parm('fileName').eval() or '').strip()\n",
            "                        trange = abc_ext.alembicTimeRange(abc_path) if os.path.isfile(abc_path) else None\n",
            "                        abc_fps = float(abc.parm('fps').eval()) if abc.parm('fps') is not None else float(hou.fps())\n",
            "                        if trange and abc_fps > 0:\n",
            "                            a = float(trange[0]) * abc_fps\n",
            "                            b = float(trange[1]) * abc_fps\n",
            "                            a = float(round(a)) if abs(a - round(a)) < 1e-3 else a\n",
            "                            b = float(round(b)) if abs(b - round(b)) < 1e-3 else b\n",
            "                            if b > a:\n",
            "                                fstart, fend = a, b\n",
            "                    except Exception:\n",
            "                        pass\n",
            "                if fstart is None or fend is None:\n",
            "                    continue\n",
            "                hou.playbar.setFrameRange(float(fstart), float(fend))\n",
            "                try:\n",
            "                    abc.cook(force=True)\n",
            "                except Exception:\n",
            "                    pass\n",
            "                hou.setFrame(0.0)\n",
            // Read BACK off the playbar, not echoed from the file: what the UI
            // reports is the scene's own answer, same rule as the FPS above.
            "                s, e = hou.playbar.frameRange()\n",
            "                range_report = str(float(s)) + '-' + str(float(e))\n",
            "                break\n",
            "except Exception:\n",
            "    pass\n",
            "hou.hipFile.save('{scene}')\n",
            "print('DTH_NETWORK=' + (added or 'none'))\n",
            "print('DTH_TYPES=' + (','.join(visible) or 'none'))\n",
            "print('DTH_PREFILL=' + (','.join(prefilled) or 'none'))\n",
            "print('DTH_FPS=' + str(scene_fps))\n",
            "print('DTH_RANGE=' + (range_report or 'none'))\n",
        ),
        job = escape(&request.job_dir),
        scene = escape(&request.scene_path),
        fps = request.fps,
    );
    let mut command = std::process::Command::new(&request.hython_path);
    command.arg("-c").arg(python);
    if !request.houdini_pref_dir.is_empty() {
        // Point hython at the REAL user prefs (otls, packages, houdini.env) —
        // inherited env can resolve them elsewhere (see the struct docs).
        command.env(
            "HOUDINI_USER_PREF_DIR",
            request.houdini_pref_dir.replace('\\', "/").trim_end_matches('/'),
        );
    }
    if !request.prefill_json.is_empty() {
        command.env("DTH_PREFILL", &request.prefill_json);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Without this, hython opens a console window that takes FOCUS — in the
        // middle of a Generate the user is watching, on top of the dialog that
        // started it. `run_houdini_material_util` has always suppressed it; this
        // spawn simply never did.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|e| format!("Could not start hython: {e}"))?;
    if !output.status.success() {
        // hython's stderr ends with the actual Python error — surface its tail.
        let stderr = String::from_utf8_lossy(&output.stderr);
        let lines: Vec<&str> = stderr.lines().filter(|l| !l.trim().is_empty()).collect();
        let tail = lines
            .iter()
            .rev()
            .take(6)
            .rev()
            .cloned()
            .collect::<Vec<_>>()
            .join("\n");
        return Err(if tail.is_empty() {
            format!("hython exited with {}", output.status)
        } else {
            tail
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let marker = |prefix: &str| {
        stdout
            .lines()
            .rev()
            .find_map(|line| line.trim().strip_prefix(prefix).map(str::to_string))
            .unwrap_or_else(|| "none".to_string())
    };
    Ok(format!(
        "{}|{}|{}|{}|{}",
        marker("DTH_NETWORK="),
        marker("DTH_TYPES="),
        marker("DTH_PREFILL="),
        marker("DTH_FPS="),
        marker("DTH_RANGE=")
    ))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveDirIfEmptyRequest {
    /// The folder to retire. Removed ONLY when it is empty.
    pub dir_path: String,
}

/// Remove a leftover folder — but only when it holds nothing.
///
/// The sweep behind the retired `houdini-project` folder (v0.68). That folder
/// was created as the shared "project folder" every generated scene would
/// `Set Project` to, which could never do what it promised: Houdini writes its
/// own output (render/, geo/, backup/) relative to `$HIP`, and `$HIP` is
/// DERIVED from where the `.hip` sits — `Set Project` sets `$JOB`, not `$HIP`.
/// So the output landed beside the scenes and this folder stayed empty.
///
/// **Empty is the whole safety rail.** A pre-v0.64 project DID have `$JOB`
/// pointed here, so Houdini may have written real caches or renders into it —
/// user output the studio has no business deleting. `std::fs::remove_dir`
/// refuses a non-empty directory by itself; the explicit read_dir check is
/// there to report `"not-empty"` as a normal outcome rather than an error, so
/// the caller can tell the user what it left behind.
///
/// Returns `"removed"`, `"absent"` (nothing there), `"not-empty"` (left alone,
/// deliberately not an error) or `"not-a-directory"` (a file — or a reparse
/// point, which is never followed — sits at that path).
// `(async)`: the folder can live on an offline NAS share, where the stat/read/
// remove block for seconds — and the sweep runs per linked scene during
// generation.
#[tauri::command(async)]
pub fn remove_dir_if_empty(request: RemoveDirIfEmptyRequest) -> Result<String, String> {
    let dir = std::path::Path::new(&request.dir_path);
    // symlink_metadata, not metadata: a junction/symlink must NOT be followed —
    // removing one here could look "empty" while its target holds everything.
    let Ok(meta) = std::fs::symlink_metadata(dir) else {
        return Ok("absent".into());
    };
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Ok("not-a-directory".into());
    }
    let mut entries =
        std::fs::read_dir(dir).map_err(|e| format!("Could not read the folder: {e}"))?;
    if entries.next().is_some() {
        return Ok("not-empty".into());
    }
    std::fs::remove_dir(dir).map_err(|e| format!("Could not remove the folder: {e}"))?;
    Ok("removed".into())
}

#[cfg(test)]
mod remove_dir_if_empty_tests {
    use super::*;

    fn request(dir: &std::path::Path) -> RemoveDirIfEmptyRequest {
        RemoveDirIfEmptyRequest {
            dir_path: dir.to_string_lossy().into_owned(),
        }
    }

    #[test]
    fn removes_an_empty_folder() {
        let temp = std::env::temp_dir().join("dth_rmdir_empty");
        let _ = std::fs::remove_dir_all(&temp);
        std::fs::create_dir_all(&temp).unwrap();
        assert_eq!(remove_dir_if_empty(request(&temp)).unwrap(), "removed");
        assert!(!temp.exists());
    }

    #[test]
    fn absent_is_not_an_error() {
        let temp = std::env::temp_dir().join("dth_rmdir_absent");
        let _ = std::fs::remove_dir_all(&temp);
        assert_eq!(remove_dir_if_empty(request(&temp)).unwrap(), "absent");
    }

    /// The one that matters: a `houdini-project` holding a pre-v0.64 project's
    /// caches is the user's own output and must survive the sweep untouched.
    #[test]
    fn refuses_a_folder_with_anything_in_it() {
        let temp = std::env::temp_dir().join("dth_rmdir_full");
        let _ = std::fs::remove_dir_all(&temp);
        std::fs::create_dir_all(temp.join("geo")).unwrap();
        std::fs::write(temp.join("geo").join("cache.bgeo"), b"x").unwrap();
        assert_eq!(remove_dir_if_empty(request(&temp)).unwrap(), "not-empty");
        assert!(temp.join("geo").join("cache.bgeo").exists());
        std::fs::remove_dir_all(&temp).unwrap();
    }

    #[test]
    fn refuses_a_file() {
        let temp = std::env::temp_dir().join("dth_rmdir_file");
        let _ = std::fs::remove_file(&temp);
        std::fs::write(&temp, b"x").unwrap();
        assert_eq!(remove_dir_if_empty(request(&temp)).unwrap(), "not-a-directory");
        assert!(temp.exists());
        std::fs::remove_file(&temp).unwrap();
    }

    /// The data-loss vector the symlink_metadata guard exists for: a link named
    /// `houdini-project` must be refused UNFOLLOWED — through the link its
    /// (empty-looking or full) target could be judged, and the link's removal
    /// semantics differ per platform. Unix-only: creating a Windows junction
    /// needs elevation/mklink, but the guard is the same `is_symlink()` branch.
    #[cfg(unix)]
    #[test]
    fn refuses_a_symlink_without_following_it() {
        let root = std::env::temp_dir().join("dth_rmdir_symlink");
        let _ = std::fs::remove_dir_all(&root);
        let target = root.join("target");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("keep.txt"), b"x").unwrap();
        let link = root.join("houdini-project");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert_eq!(remove_dir_if_empty(request(&link)).unwrap(), "not-a-directory");
        assert!(link.exists(), "the link itself must survive");
        assert!(target.join("keep.txt").exists(), "the target must be untouched");
        std::fs::remove_dir_all(&root).unwrap();
    }
}

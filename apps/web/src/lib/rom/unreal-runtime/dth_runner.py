"""The studio's half inside Unreal: watch for a job file, import, report back.

Third instance of the SAME handoff the Daz Runner and Houdini's 456.py already
implement, and deliberately so — the studio writes a job file, the other side
claims it by RENAME, works, and writes a result file the studio polls:

    Saved/DTHStudio/job.json          <- the studio writes this
    Saved/DTHStudio/running_job.json  <- this side renames it (the claim)
    Saved/DTHStudio/result.json       <- this side writes this, the studio polls

A job carries one or more EXPORT SETS (`imports`) — a character's export folder
holds one per HDA `character_name`, and the handoff is a single job file, so
they travel together rather than overwriting each other.

Each set also names the FBX files the export produced. They are not imported
directly — importing them would bypass the DazToHue pipeline that builds the
materials, curves and anim blueprint — they are used to FIND those assets in
this project, so a second send refreshes what the user already has, wherever
they put it, instead of importing a duplicate set into a folder of our choosing.

Why a watcher inside a live editor rather than a `-run=pythonscript`
commandlet: an editor holds its project. A commandlet writing into `Content/`
behind a running editor produces assets the editor does not know about, or two
writers on one package. The watcher is the only correct answer while the editor
is open — and, exactly like the Daz Runner, it covers the closed case too: the
studio starts Unreal and this claims the job on startup.

What it does NOT do: any content decisions. The import runs mrpdean's own
DazToHue Interchange pipeline, unmodified — this file only decides WHEN.

Lives in the studio's own plugin (`DTHCharacterStudioRunner`), never inside the DazToHue
plugin: that one is beta and iterating, and a fork of it would need re-merging
on every release.
"""

import json
import os
import traceback

import unreal

# --- the handoff -------------------------------------------------------------

FOLDER = "DTHStudio"
JOB_FILE = "job.json"
CLAIMED_FILE = "running_job.json"
RESULT_FILE = "result.json"

#: The contract version the studio writes. A job naming anything else is
#: refused rather than guessed at — a mismatched bridge is a stale install, and
#: silently doing the old thing is how a "successful" import imports nothing.
#: (The studio checks this before writing a job, by reading the `Version` out of
#: the installed `.uplugin`, so a stale bridge is normally caught there.)
JOB_VERSION = 4

#: Seconds between directory checks. The tick fires every frame; a stat per
#: frame on a network project folder is not free, and nobody needs sub-second
#: pickup for a job that takes minutes.
POLL_SECONDS = 1.0

_elapsed = 0.0
_busy = False
_play_logged = False
_tick_handle = None


def _dir():
    return os.path.join(unreal.Paths.project_saved_dir(), FOLDER)


def _path(name):
    return os.path.normpath(os.path.join(_dir(), name))


def _write_result(payload):
    """Write the result file whole. The studio treats a torn read as "still
    running" and re-reads, the same rule its other two pollers use."""
    try:
        os.makedirs(_dir(), exist_ok=True)
        with open(_path(RESULT_FILE), "w", encoding="utf-8") as handle:
            json.dump(payload, handle, indent=2)
    except Exception:
        unreal.log_error("DTH Runner: could not write its result file\n" + traceback.format_exc())


def _held_by_play():
    """True while a job is waiting for the user to stop Play or Simulate.

    MEASURED 2026-12-29 (UE 5.8): Unreal's asset functions refuse to work during
    play, and refuse quietly. `does_asset_exist` answers False, so a character
    the project holds looked absent, the first-import path ran over it and
    crashed inside DazToHue. The job stays unclaimed and starts once play stops:
    ending the user's session is not ours to do.
    """
    global _play_logged
    if not os.path.isfile(_path(JOB_FILE)):
        return False
    try:
        playing = bool(
            unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).is_in_play_in_editor()
        )
    except Exception:
        # No answer (the subsystem is not up yet) must not hold a job forever.
        playing = False
    if playing and not _play_logged:
        unreal.log_warning("DTH Runner: an import is waiting. Stop Play to start it.")
    _play_logged = playing
    return playing


def _claim():
    """Rename the pending job to the claimed name and return its contents.

    The rename IS the claim, and it is atomic — so a second editor with the
    same bridge cannot run the same job twice. None means "nothing to do".

    A job that cannot be READ after being claimed is the one case that needs a
    result written from here: the file is already gone from under the studio,
    which then sees no pending job and no result and waits for an import that
    can never start. Saying so costs one line and turns a silent forever-wait
    into a message.
    """
    pending = _path(JOB_FILE)
    if not os.path.isfile(pending):
        return None
    claimed = _path(CLAIMED_FILE)
    try:
        # A leftover claim from an editor that died mid-import: the new claim
        # replaces it, because the run it described is provably not running.
        if os.path.isfile(claimed):
            os.remove(claimed)
        os.replace(pending, claimed)
    except Exception:
        unreal.log_error("DTH Runner: could not claim the job file\n" + traceback.format_exc())
        return None
    try:
        with open(claimed, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except Exception:
        detail = traceback.format_exc()
        unreal.log_error("DTH Runner: the claimed job file could not be read\n" + detail)
        _write_result(
            {
                "version": JOB_VERSION,
                "state": "failed",
                "error": "the job file could not be read — send it again",
                "imports": [],
            }
        )
        return None


def _reimport_existing(destination_path, files):
    """Unreal's own **Reimport** on the assets that are already there, one per
    exported FBX. Returns the assets it refreshed.

    MEASURED 2026-08-13, first live run: importing the `.dth` on top of an
    existing character crashes inside the DazToHue pipeline —
    `get_master_material` DUPLICATES a master into
    `<destination>/Materials/MI_<Character>EyeOcclusion`, and
    `EditorAssetLibrary.duplicate_asset` returns None when that asset already
    exists, which is then cast and raises. So the pipeline can create a
    character but cannot re-create one, and "import over the existing set" has
    no path through it.

    Reimport does. It is the same operation as the Content Browser's
    right-click → Reimport: Interchange re-reads the asset's own source file
    with the asset's own stored settings (`ReimportAsset` on
    `FImportAssetParameters` — verified in the UE 5.8 engine header, and
    Blueprint-exposed, hence available here).

    The trade-off is real and worth saying out loud: this refreshes the MESHES
    (and the morph targets inside them) from the FBX the export just rewrote; the
    pose assets and textures follow in `_refresh_pose_assets` and
    `_refresh_textures`. It does not re-run the DazToHue post-import pipeline, so
    materials, curves and the anim blueprint stay as that character's first
    import built them.

    Matching is by NAME, not by the asset registry: `SKM_Lara.fbx` →
    `<destination>/SKM_Lara`. The registry route was tried first and came back
    empty on a real project, and a name the export itself wrote is a stronger
    handle than a tag whose shape is Unreal's business.
    """
    manager = unreal.InterchangeManager.get_interchange_manager_scripted()
    touched = []
    for source_file in files:
        stem = os.path.splitext(os.path.basename(str(source_file).replace("\\", "/")))[0]
        asset_path = "%s/%s" % (destination_path.rstrip("/"), stem)
        try:
            if not unreal.EditorAssetLibrary.does_asset_exist(asset_path):
                continue
            asset = unreal.EditorAssetLibrary.load_asset(asset_path)
            if asset is None:
                continue
            params = unreal.ImportAssetParameters()
            params.set_editor_property("is_automated", True)
            params.set_editor_property("replace_existing", True)
            # THE line this whole function exists for: "re-read THIS asset",
            # rather than "import into this folder".
            params.set_editor_property("reimport_asset", asset)
            source_data = manager.create_source_data(os.path.normpath(str(source_file)))
            manager.import_asset(destination_path, source_data, params)
            touched.append(asset_path)
        except Exception:
            unreal.log_error(
                "DTH Runner: could not reimport %s\n%s" % (asset_path, traceback.format_exc())
            )
    return touched


#: The DazToHue plugin's own import settings for a pose animation.
POSE_PIPELINE = "/DazToHue/Interchange/DazToHuePoseAssetPipeline.DazToHuePoseAssetPipeline"


def _pose_exports(dth):
    """The pose assets a `.dth` declares, as (asset name, fbx, names file).

    `PA_<character_name><type>` is what the DazToHue importer names them
    (`process_pose_assets`, read off the 2.5.2 plugin)."""
    with open(dth, "r", encoding="utf-8") as handle:
        manifest = json.load(handle)
    found = []
    for entry in manifest.get("pose_assets") or []:
        if entry.get("file"):
            name = "PA_%s%s" % (manifest.get("character_name", ""), entry.get("type", ""))
            found.append((name, entry["file"], entry.get("names", "")))
    return found


def _find_pose_asset(name, destination):
    """The project's PoseAsset of that name: the one in the character's folder,
    or the only one there is. None when it is missing or ambiguous."""
    registry = unreal.AssetRegistryHelpers.get_asset_registry()
    paths = [
        str(data.package_name)
        for data in registry.get_assets_by_class(
            unreal.TopLevelAssetPath("/Script/Engine", "PoseAsset")
        )
        if str(data.asset_name) == name
    ]
    root = destination.rstrip("/").lower() + "/"
    inside = [path for path in paths if path.lower().startswith(root)]
    candidates = inside or paths
    if len(candidates) != 1:
        return None
    return unreal.EditorAssetLibrary.load_asset(candidates[0])


def _import_pose_animation(fbx, folder, skeleton):
    """Import a pose animation the way the DazToHue importer does, with a COPY of
    its pipeline: the importer writes the skeleton into the plugin's own asset
    and saves it, which leaves a changed plugin file behind."""
    settings = unreal.EditorAssetLibrary.duplicate_asset(POSE_PIPELINE, folder + "/PoseImport")
    if settings is None:
        raise RuntimeError("the DazToHue plugin's pose import settings are missing")
    settings.get_editor_property(
        "common_skeletal_meshes_and_animations_properties"
    ).set_editor_property("skeleton", skeleton)
    params = unreal.ImportAssetParameters()
    params.set_editor_property("is_automated", True)
    params.set_editor_property(
        "override_pipelines", [unreal.SoftObjectPath(settings.get_path_name())]
    )
    manager = unreal.InterchangeManager.get_interchange_manager_scripted()
    source_data = manager.create_source_data(os.path.normpath(fbx))
    made = manager.import_asset(folder, source_data, params) or []
    for asset in made:
        if isinstance(asset, unreal.AnimSequence):
            return asset
    raise RuntimeError("Unreal imported no animation from %s" % fbx)


def _refresh_pose_asset(asset, fbx, names_file):
    """Rebuild one PoseAsset in place, so whatever uses it keeps its reference."""
    with open(names_file, "r", encoding="utf-8") as handle:
        wanted = [line.strip() for line in handle if line.strip()]
    if not wanted:
        raise RuntimeError("%s names no pose" % names_file)
    # A folder of its own: the animation is deleted again, and an asset of the
    # user's with the same name must not be the one that goes.
    folder = asset.get_path_name().rsplit("/", 1)[0] + "/DTHStudioTemp"
    try:
        animation = _import_pose_animation(fbx, folder, asset.get_skeleton())
        asset.update_pose_from_animation(animation)
        current = [str(name) for name in asset.get_pose_names()]
        if len(current) != len(wanted):
            raise RuntimeError("%d poses for %d names" % (len(current), len(wanted)))
        if current != wanted:
            # Two passes: a new name can still belong to a later pose.
            for index, name in enumerate(current):
                asset.rename_pose(name, "dthStudioPose%d" % index)
            for index, name in enumerate(wanted):
                asset.rename_pose("dthStudioPose%d" % index, name)
        # The first pose is the rest pose the others are relative to.
        if not unreal.DazToHueImporterFunctionLibrary.convert_pose_asset_to_additive(
            asset, wanted[0], animation
        ):
            raise RuntimeError("the poses could not be made additive")
        if [str(name) for name in asset.get_pose_names()] != wanted:
            raise RuntimeError("the pose names did not take")
    finally:
        unreal.EditorAssetLibrary.delete_directory(folder)


def _refresh_pose_assets(dth, destination):
    """Bring the pose assets along with a re-imported mesh.

    A pose moves bones and drives the corrective morph that belongs to them. The
    mesh's Reimport replaces the morphs only, so without this the old bone
    movement plays with the new correctives. Returns (refreshed, problems): the
    mesh has already landed, so a problem here is reported beside it.
    """
    touched = []
    problems = []
    try:
        exports = _pose_exports(dth)
    except Exception as error:
        return touched, ["the pose assets could not be read from the .dth (%s)" % error]
    for name, fbx, names_file in exports:
        try:
            asset = _find_pose_asset(name, destination)
            if asset is None:
                problems.append("%s was not found in this project, so its poses are not updated" % name)
                continue
            _refresh_pose_asset(asset, fbx, names_file)
            touched.append(asset.get_path_name().split(".")[0])
        except Exception as error:
            unreal.log_error(
                "DTH Runner: could not refresh %s\n%s" % (name, traceback.format_exc())
            )
            problems.append("%s could not be updated (%s)" % (name, error))
    return touched, problems


def _export_textures(dth):
    """The texture files of one export set: normalised path -> path on disk."""
    found = {}
    for folder, _, names in os.walk(os.path.join(os.path.dirname(dth), "Textures")):
        for name in names:
            path = os.path.normpath(os.path.join(folder, name))
            found[os.path.normcase(path)] = path
    return found


def _refresh_textures(dth):
    """Reimport every texture of this project that came from this export set.

    Reimporting the mesh leaves them alone, so a rebaked skin kept its old look.
    The match is the asset's own source file, not its name: every character has a
    `T_Skin_Colour_UV0`. The names only pick which assets are worth loading.
    Returns (refreshed, problems), like `_refresh_pose_assets`.
    """
    touched = []
    problems = []
    try:
        exported = _export_textures(dth)
        stems = {os.path.splitext(os.path.basename(path))[0].lower() for path in exported}
        registry = unreal.AssetRegistryHelpers.get_asset_registry()
        paths = [
            str(data.package_name)
            for data in registry.get_assets_by_class(
                unreal.TopLevelAssetPath("/Script/Engine", "Texture2D")
            )
            if str(data.asset_name).lower() in stems
        ]
    except Exception as error:
        unreal.log_error("DTH Runner: could not look up textures\n" + traceback.format_exc())
        return touched, ["the textures could not be looked up (%s)" % error]
    manager = unreal.InterchangeManager.get_interchange_manager_scripted()
    for path in paths:
        try:
            asset = unreal.EditorAssetLibrary.load_asset(path)
            import_data = asset.get_editor_property("asset_import_data") if asset else None
            source = str(import_data.get_first_filename()) if import_data else ""
            source_file = exported.get(os.path.normcase(os.path.normpath(source))) if source else None
            if source_file is None:
                continue
            params = unreal.ImportAssetParameters()
            params.set_editor_property("is_automated", True)
            params.set_editor_property("replace_existing", True)
            params.set_editor_property("reimport_asset", asset)
            if not manager.import_asset(
                path.rsplit("/", 1)[0], manager.create_source_data(source_file), params
            ):
                raise RuntimeError("Unreal did not reimport it")
            touched.append(path)
        except Exception as error:
            unreal.log_error(
                "DTH Runner: could not refresh %s\n%s" % (path, traceback.format_exc())
            )
            problems.append("%s could not be updated (%s)" % (path.rsplit("/", 1)[1], error))
    return touched, problems


def _import_dth(source_file, destination_path):
    """Import one `.dth` through Interchange, which is what triggers the
    DazToHue post-import pipeline (its own code imports the same way).

    Returns the list of created assets.
    """
    manager = unreal.InterchangeManager.get_interchange_manager_scripted()
    params = unreal.ImportAssetParameters()
    params.set_editor_property("is_automated", True)
    # `replace_existing` is what makes this a RE-import: the studio's whole
    # reason for existing here is the second export of the same character.
    params.set_editor_property("replace_existing", True)
    source_data = manager.create_source_data(os.path.normpath(source_file))
    return manager.import_asset(destination_path, source_data, params)


# --- where is this export already imported? -----------------------------------


def _source_files(asset_data):
    """Every source file one asset was imported from, absolute where it can be
    resolved and lowercased for comparison.

    Read from the asset registry's `AssetImportData` TAG rather than by loading
    the asset: a project can hold tens of thousands of assets and loading them
    to ask one question would stall the editor for minutes. The tag is the same
    JSON the Content Browser's "source file" column reads.

    UNVERIFIED against a live editor — the tag name and its shape are Unreal's,
    not ours, and this has never run against a real project. It is written to
    answer "nothing found" on anything it does not recognise, which degrades to
    the plain import the studio did before.
    """
    try:
        raw = asset_data.get_tag_value("AssetImportData")
    except Exception:
        return []
    if not raw:
        return []
    try:
        parsed = json.loads(str(raw))
    except Exception:
        return []
    entries = parsed.get("SourceFiles") if isinstance(parsed, dict) else None
    if not isinstance(entries, list):
        return []
    out = []
    for entry in entries:
        name = entry.get("RelativeFilename", "") if isinstance(entry, dict) else ""
        if not name:
            continue
        # RelativeFilename is relative to the asset's own package file when it
        # is relative at all; both forms occur, so keep the basename too — the
        # match below is happy with either.
        out.append(name.replace("\\", "/").lower())
    return out


def _existing_destination(files):
    """The content folder where these exported files are ALREADY imported, or
    None.

    The point of the file list: a second send must refresh the assets the user
    already has — wherever they put them — instead of importing a duplicate set
    into the studio's guessed `/Game/DazToHue/<Character>`. The folder holding
    the most matches wins; ties go to the first, which is stable because the
    registry returns package paths in a fixed order.
    """
    wanted = set()
    for path in files:
        clean = str(path).replace("\\", "/").lower()
        wanted.add(clean)
        wanted.add(clean.rsplit("/", 1)[-1])
    if not wanted:
        return None
    try:
        registry = unreal.AssetRegistryHelpers.get_asset_registry()
        # A job claimed during editor startup would otherwise search a registry
        # that is still scanning, and "not imported yet" is exactly the wrong
        # answer to give from an incomplete list. The import blocks the game
        # thread for minutes anyway; waiting for the scan is noise beside it.
        registry.wait_for_completion()
        assets = registry.get_assets_by_path("/Game", recursive=True)
    except Exception:
        unreal.log_warning("DTH Runner: could not read the asset registry\n" + traceback.format_exc())
        return None

    counts = {}
    for asset_data in assets:
        for source in _source_files(asset_data):
            if source in wanted or source.rsplit("/", 1)[-1] in wanted:
                try:
                    folder = str(asset_data.package_path)
                except Exception:
                    continue
                counts[folder] = counts.get(folder, 0) + 1
                break
    if not counts:
        return None
    best = max(counts.items(), key=lambda item: item[1])
    unreal.log(
        "DTH Runner: %d of these files are already imported under %s" % (best[1], best[0])
    )
    return best[0]


class _Progress(object):
    """Unreal's own modal progress dialog, for as long as a job runs.

    The import blocks the game thread for minutes, and an editor that is simply
    frozen is indistinguishable from one that has hung. The studio shows a
    spinner on its side, but the person waiting is usually looking at Unreal —
    so the run says so where the work is happening.

    Everything is guarded: `ScopedSlowTask` is Unreal's API, not ours, and a
    progress dialog is never worth failing an import over. An engine that does
    not have it (or refuses one here) degrades to no dialog, which is exactly
    the behaviour before this existed.

    Not cancellable: the work is one synchronous Interchange call per set, so a
    cancel button could not stop anything mid-import, and a button that lies is
    worse than no button.
    """

    def __init__(self, total, label):
        self.task = None
        try:
            self.task = unreal.ScopedSlowTask(total, label)
            # Entered by hand because the run is not one `with` block. Without it
            # `close` ends a task that never began: an engine ensure per import.
            self.task.__enter__()
            self.task.make_dialog(False)
        except Exception:
            self.task = None
            unreal.log_warning(
                "DTH Runner: no progress dialog (continuing)\n" + traceback.format_exc()
            )

    def step(self, label):
        if self.task is None:
            return
        try:
            self.task.enter_progress_frame(1, label)
        except Exception:
            # One refusal is enough — stop poking it for the rest of the run.
            self.task = None

    def close(self):
        if self.task is None:
            return
        try:
            self.task.__exit__(None, None, None)
        except Exception:
            pass
        self.task = None


def _run_one(entry):
    """One export set: find where it already lives, import there, report."""
    dth = entry.get("dth", "")
    destination = entry.get("destination", "") or "/Game/DazToHue"
    if not dth or not os.path.isfile(dth):
        raise IOError("The .dth file named by the job is not on disk: %s" % dth)

    # Re-import in place when this project already has these files; a fresh
    # import at the job's destination when it doesn't. Either way the import
    # itself is the same call — the DazToHue pipeline off the `.dth`, with
    # `replace_existing`, which is what makes landing on top of the existing
    # assets a REFRESH rather than a second copy. Importing the FBX files
    # directly would bypass that pipeline and lose everything it builds.
    #
    # The STUDIO's answer wins. MEASURED 2026-08-13, first real run: the
    # registry lookup below found nothing and a second copy landed in
    # `/Game/DazToHue/LaraClassic` beside the user's `/Game/Characters/Lara`.
    # The studio can read the same fact off the `.uasset` files on disk, and
    # does, so `existing` means "these assets are AT destination — import
    # there". The search stays as the fallback for a job that has no answer.
    mode = "import"
    if entry.get("existing"):
        mode = "reimport"
    else:
        found = _existing_destination(entry.get("files") or [])
        if found:
            destination = found
            mode = "reimport"

    # A set the studio LOCATED is refreshed with Unreal's own Reimport (see
    # `_reimport_existing`) — the `.dth` import cannot run twice over the same
    # character. Nothing matched by name = nothing to reimport, so fall through
    # to the normal import rather than reporting a no-op as success.
    names = []
    if mode == "reimport":
        names = _reimport_existing(destination, entry.get("files") or [])
        if names:
            poses, problems = _refresh_pose_assets(dth, destination)
            names.extend(poses)
            textures, texture_problems = _refresh_textures(dth)
            names.extend(textures)
            problems.extend(texture_problems)
            unreal.log("DTH Runner: reimported %d asset(s) in %s" % (len(names), destination))
            return {
                "character": entry.get("character", ""),
                "destination": destination,
                "mode": mode,
                "assets": names,
                "problems": problems,
            }
        unreal.log(
            "DTH Runner: nothing to reimport in %s — importing the .dth instead" % destination
        )
        mode = "import"

    unreal.log("DTH Runner: %s %s into %s" % (mode, dth, destination))
    assets = _import_dth(dth, destination) or []
    for asset in assets:
        try:
            names.append(asset.get_path_name())
        except Exception:
            # An asset that cannot name itself is still an asset — the count
            # must not lie because one entry was awkward.
            names.append("<unnamed>")
    return {
        "character": entry.get("character", ""),
        "destination": destination,
        "mode": mode,
        "assets": names,
    }


def _run(job):
    if job.get("version") != JOB_VERSION:
        return {
            "version": JOB_VERSION,
            "state": "failed",
            "error": "This job was written by a different studio version — re-install the bridge from the project card.",
            "imports": [],
        }
    entries = job.get("imports") or []
    if not entries:
        return {
            "version": JOB_VERSION,
            "state": "failed",
            "error": "The job names no export set to import.",
            "imports": [],
        }

    # One job, N export sets — a character's export folder holds one per HDA
    # `character_name`, and they are separate imports into separate content
    # folders. A set that fails does NOT take the others with it: each is its
    # own import, and reporting nothing because the third one broke would hide
    # two that worked.
    done = []
    errors = []
    progress = _Progress(len(entries), "DTH Character Studio: importing")
    try:
        for entry in entries:
            name = entry.get("character", "?")
            progress.step("Importing %s" % name)
            try:
                one = _run_one(entry)
                errors.extend("%s: %s" % (name, text) for text in one.pop("problems", []))
                done.append(one)
            except Exception:
                detail = traceback.format_exc()
                unreal.log_error("DTH Runner: import failed for one set\n" + detail)
                last = detail.strip().splitlines()[-1] if detail.strip() else "import failed"
                errors.append("%s: %s" % (name, last))
    finally:
        progress.close()
    return {
        "version": JOB_VERSION,
        "state": "failed" if errors and not done else "done",
        "error": "; ".join(errors),
        "imports": done,
    }


def _tick(delta_seconds):
    """Slate post-tick. Must NEVER raise: this fires every frame, so an escaping
    exception would fill the log and be impossible to read."""
    global _elapsed, _busy
    if _busy:
        return
    _elapsed += delta_seconds
    if _elapsed < POLL_SECONDS:
        return
    _elapsed = 0.0
    try:
        if _held_by_play():
            return
        job = _claim()
        if job is None:
            return
        _busy = True
        # Say "running" BEFORE the work: the import blocks the game thread for
        # minutes, and a studio polling an absent result file cannot tell
        # "not started" from "started and silent".
        _write_result({"version": JOB_VERSION, "state": "running", "error": "", "imports": []})
        try:
            _write_result(_run(job))
        except Exception:
            detail = traceback.format_exc()
            unreal.log_error("DTH Runner: the import failed\n" + detail)
            _write_result(
                {
                    "version": JOB_VERSION,
                    "state": "failed",
                    "error": detail.strip().splitlines()[-1] if detail.strip() else "import failed",
                    "imports": [],
                }
            )
        finally:
            # The claim file has served its purpose; leaving it would make the
            # next start look like a job was interrupted.
            try:
                os.remove(_path(CLAIMED_FILE))
            except OSError:
                pass
    except Exception:
        unreal.log_error("DTH Runner: watcher error\n" + traceback.format_exc())
    finally:
        _busy = False


def start():
    """Register the watcher. Idempotent — a second `init_unreal.py` pass (or a
    manual re-import of this module) must not end up with two pollers."""
    global _tick_handle
    if _tick_handle is not None:
        return
    _tick_handle = unreal.register_slate_post_tick_callback(_tick)
    unreal.register_python_shutdown_callback(stop)
    unreal.log("DTH Runner: watching %s" % _path(JOB_FILE))


def stop():
    global _tick_handle
    if _tick_handle is None:
        return
    unreal.unregister_slate_post_tick_callback(_tick_handle)
    _tick_handle = None

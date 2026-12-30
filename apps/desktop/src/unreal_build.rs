//! --- Unreal Engine: compile the studio's own C++ plugin ----------------------
//! DTH Character Studio Interact is a runtime C++ plugin, so it has to be
//! compiled against the exact engine build a project uses. The app ships the
//! sources; this compiles them with the engine's `RunUAT BuildPlugin` and
//! copies the result into the project. A finished build is cached per engine
//! build and source content, so a second project on the same engine is a copy.

use std::collections::BTreeMap;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;

use crate::fsutil::copy_dir;
use crate::unreal_install::{
    UnrealOpenProjects, engine_for_association, safe_relative, unreal_open_projects,
    unreal_project_state, uproject_dir,
};

pub(crate) const PLUGIN: &str = "DTHCharacterStudioInteract";

/// How long one compile may run before it is stopped. CHOSEN, not measured: a
/// compile took 88 s for UE 5.7 on the dev machine (2026-12-30), and nothing
/// is known about a slow one. Its only job is that a hung UnrealBuildTool
/// cannot hold [`BUILD_LOCK`] until the app is restarted.
const BUILD_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// One build at a time: two would share the cache folder and fight over UBT.
static BUILD_LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UnrealInteractBuildRequest {
    uproject_path: String,
    /// Plugin-relative path (`/`-separated) → file text, the `.uplugin` included.
    files: BTreeMap<String, String>,
}

/// Compile the plugin for the project's engine and install it into
/// `Plugins/DTHCharacterStudioInteract`. Returns the number of files copied.
/// The project is only touched after the build succeeded.
#[tauri::command(async)]
pub fn build_unreal_interact(request: UnrealInteractBuildRequest) -> Result<u64, String> {
    let project_dir = uproject_dir(&request.uproject_path)?;
    check_files(&request.files)?;
    if !cfg!(windows) {
        return Err("Compiling this plugin needs Windows.".into());
    }
    let association = unreal_project_state(request.uproject_path.clone())?.engine_association;
    let (engine_dir, build_id) = engine_for_association(&association).ok_or_else(|| {
        format!("No installed Unreal Engine matches this project (\"{association}\").")
    })?;
    refuse_while_open(&request.uproject_path)?;

    let _guard = BUILD_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    // Short on purpose: UnrealBuildTool nests deep below it and fails on MAX_PATH.
    let root = std::env::temp_dir().join("dthue");
    let built = cached_build(&root, &engine_dir, &build_id, &request.files)?;
    // The compile took minutes and this call may have waited on another one
    // before it: look again right before the project is touched.
    refuse_while_open(&request.uproject_path)?;
    install_built(&built, &project_dir.join("Plugins").join(PLUGIN))
}

fn refuse_while_open(uproject_path: &str) -> Result<(), String> {
    open_refusal(&unreal_open_projects(), uproject_path).map_or(Ok(()), Err)
}

/// Why the plugin must not be installed now, if anything.
///
/// An editor whose project could not be read counts as "might be this one",
/// the rule every reader of [`UnrealOpenProjects`] follows: an editor started
/// from the project browser carries no `.uproject` on its command line.
/// `probed: false` (nobody could look) does not refuse — it would refuse
/// forever on a machine where the probe cannot run. Replacing the folder is
/// then the only guard left: it is expected to fail while Unreal holds the
/// old binaries, which has not been measured.
fn open_refusal(open: &UnrealOpenProjects, uproject_path: &str) -> Option<String> {
    if open.projects.iter().any(|p| same_path(p, uproject_path)) {
        return Some("Close this project in Unreal first.".into());
    }
    if open.unknown > 0 {
        return Some(
            "An Unreal editor is running and the studio cannot tell which project it has open. \
             Close it first."
                .into(),
        );
    }
    None
}

fn manifest_name() -> String {
    format!("{PLUGIN}.uplugin")
}

fn same_path(a: &str, b: &str) -> bool {
    a.replace('\\', "/").eq_ignore_ascii_case(&b.replace('\\', "/"))
}

fn check_files(files: &BTreeMap<String, String>) -> Result<(), String> {
    if !files.contains_key(&manifest_name()) {
        return Err("The plugin manifest is missing.".into());
    }
    for rel in files.keys() {
        let known = rel == &manifest_name()
            || (rel.starts_with("Source/")
                && [".h", ".cpp", ".cs"].iter().any(|ext| rel.ends_with(ext)));
        if !known || rel.contains('\\') || safe_relative(rel).is_none() {
            return Err(format!("Unexpected plugin file: {rel}"));
        }
    }
    Ok(())
}

fn cache_key(build_id: &str, engine_dir: &Path, files: &BTreeMap<String, String>) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    build_id.hash(&mut h);
    engine_dir.hash(&mut h);
    files.hash(&mut h);
    format!("{:012x}", h.finish() & 0xffff_ffff_ffff)
}

fn cached_build(
    root: &Path,
    engine_dir: &Path,
    build_id: &str,
    files: &BTreeMap<String, String>,
) -> Result<PathBuf, String> {
    let cache = root.join(cache_key(build_id, engine_dir, files));
    if !build_id.is_empty() && cache.join(manifest_name()).is_file() {
        return Ok(cache);
    }
    let uat = engine_dir.join("Engine").join("Build").join("BatchFiles").join("RunUAT.bat");
    if !uat.is_file() {
        return Err(format!("RunUAT.bat is missing in {}.", engine_dir.display()));
    }
    let work = root.join("w");
    let out = root.join("o");
    for dir in [&work, &out, &cache] {
        remove_dir(dir)?;
    }
    let source = work.join(PLUGIN);
    for (rel, text) in files {
        let path = source.join(safe_relative(rel).ok_or("Unexpected plugin file.")?);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, text).map_err(|e| e.to_string())?;
    }

    let log = root.join("build.log");
    let ok = run_uat(&uat, &source.join(manifest_name()), &out, &log)?;
    let _ = std::fs::remove_dir_all(&work);
    if !ok || !out.join("Binaries").join("Win64").join("UnrealEditor.modules").is_file() {
        let text = String::from_utf8_lossy(&std::fs::read(&log).unwrap_or_default()).into_owned();
        return Err(failure_message(&text, &log));
    }
    // Debug symbols were 120 of 200 MB in a 5.8 build. The precompiled game
    // objects under Intermediate stay: packaging a Blueprint project uses them.
    for entry in std::fs::read_dir(out.join("Binaries").join("Win64")).into_iter().flatten().flatten() {
        if entry.path().extension().is_some_and(|e| e.eq_ignore_ascii_case("pdb")) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    // Keep only the newest build in the cache.
    for entry in std::fs::read_dir(root).into_iter().flatten().flatten() {
        if entry.path() != out && entry.path().is_dir() {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
    std::fs::rename(&out, &cache).map_err(|e| e.to_string())?;
    Ok(cache)
}

fn run_uat(uat: &Path, manifest: &Path, out: &Path, log: &Path) -> Result<bool, String> {
    let file = std::fs::File::create(log).map_err(|e| e.to_string())?;
    let file_err = file.try_clone().map_err(|e| e.to_string())?;
    let mut command = std::process::Command::new(uat);
    command
        .arg("BuildPlugin")
        .arg(format!("-Plugin={}", manifest.display()))
        .arg(format!("-Package={}", out.display()))
        .args(["-TargetPlatforms=Win64", "-Rocket"])
        .stdin(std::process::Stdio::null())
        .stdout(file)
        .stderr(file_err);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().map_err(|e| format!("Could not start RunUAT: {e}"))?;
    // RunUAT is a batch file that starts dotnet, UnrealBuildTool and the
    // compilers. The job ties all of them to this app: they stop when the
    // build is given up on AND when the app exits or crashes mid-build —
    // without it they would keep compiling and hold the work folder, and the
    // next install would fail at "Could not clear".
    #[cfg(windows)]
    let mut job = job::KillOnClose::adopt(&child);
    let deadline = Instant::now() + BUILD_TIMEOUT;
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            return Ok(status.success());
        }
        if Instant::now() >= deadline {
            #[cfg(windows)]
            drop(job.take());
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!(
                "Compiling the plugin did not finish within {} minutes and was stopped. Log: {}",
                BUILD_TIMEOUT.as_secs() / 60,
                log.display()
            ));
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// A Windows job object that ends every process in it when it is closed.
#[cfg(windows)]
mod job {
    use std::os::windows::io::AsRawHandle;

    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };

    pub(super) struct KillOnClose(HANDLE);

    impl KillOnClose {
        /// Puts `child` into a new job; processes it starts from then on join
        /// it too. `None` when Windows refuses — the build then runs untied,
        /// as it did before, rather than not at all.
        pub(super) fn adopt(child: &std::process::Child) -> Option<Self> {
            // SAFETY: plain Win32 calls on a handle created here and on the
            // live child's handle; `info` is a zeroed plain-data struct that
            // outlives the call it is passed to.
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return None;
                }
                let job = Self(handle);
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let size = std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
                let limited = SetInformationJobObject(
                    job.0,
                    JobObjectExtendedLimitInformation,
                    (&raw const info).cast(),
                    size,
                ) != 0;
                let assigned =
                    limited && AssignProcessToJobObject(job.0, child.as_raw_handle() as HANDLE) != 0;
                assigned.then_some(job)
            }
        }
    }

    impl Drop for KillOnClose {
        fn drop(&mut self) {
            // SAFETY: the handle came from CreateJobObjectW and is closed once.
            unsafe { CloseHandle(self.0) };
        }
    }
}

/// The first line of a build log that names an error, shortened for a toast.
fn failure_reason(log: &str) -> Option<String> {
    log.lines()
        .map(str::trim)
        .find(|l| {
            let l = l.to_ascii_lowercase();
            l.contains("error c") || l.contains(": error") || l.contains("error:") || l.contains("error lnk")
        })
        .map(|line| line.chars().take(240).collect())
}

/// What the toast says about a failed compile. The build tools are only
/// named when the log shows no compiler or linker error: a code error means
/// the toolchain ran, and sending the user to install it would be wrong.
fn failure_message(log_text: &str, log: &Path) -> String {
    let reason = failure_reason(log_text);
    let code_error = reason.as_deref().is_some_and(|line| {
        let line = line.to_ascii_lowercase();
        line.contains("error c") || line.contains("error lnk")
    });
    let reason = reason.unwrap_or_else(|| "see the log.".into());
    if code_error {
        format!("Compiling the plugin failed: {reason} Log: {}", log.display())
    } else {
        format!(
            "Compiling the plugin failed: {reason} It needs the Visual Studio C++ build tools. Log: {}",
            log.display()
        )
    }
}

fn remove_dir(dir: &Path) -> Result<(), String> {
    if dir.exists() {
        std::fs::remove_dir_all(dir).map_err(|e| format!("Could not clear {}: {e}", dir.display()))?;
    }
    Ok(())
}

/// Replace the installed copy as a whole. The folder belongs to the studio, and
/// leftovers of an older version (the Python runtime, stale sources) must go.
fn install_built(built: &Path, dest: &Path) -> Result<u64, String> {
    let plugins = dest.parent().ok_or("No Plugins folder.")?;
    let project = plugins.parent().ok_or("No project folder.")?;
    std::fs::create_dir_all(plugins).map_err(|e| e.to_string())?;
    // Staged outside Plugins/, so Unreal never sees a half-copied plugin.
    let staged = project.join(format!(".{PLUGIN}.new"));
    let old = project.join(format!(".{PLUGIN}.old"));
    remove_dir(&staged)?;
    remove_dir(&old)?;
    let files = copy_dir(built, &staged).map_err(|e| e.to_string())?.files;
    let had_old = dest.exists();
    if had_old {
        if let Err(e) = std::fs::rename(dest, &old) {
            let _ = std::fs::remove_dir_all(&staged);
            return Err(format!("Could not replace Plugins/{PLUGIN}. Close Unreal first. ({e})"));
        }
    }
    if let Err(e) = std::fs::rename(&staged, dest) {
        if had_old {
            let _ = std::fs::rename(&old, dest);
        }
        return Err(format!("Could not install Plugins/{PLUGIN}: {e}"));
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::unique_temp_dir;

    fn files() -> BTreeMap<String, String> {
        BTreeMap::from([
            (manifest_name(), "{}".to_string()),
            ("Source/A/A.cpp".to_string(), "//".to_string()),
        ])
    }

    #[test]
    fn only_plugin_sources_are_accepted() {
        assert!(check_files(&files()).is_ok());
        for bad in ["Source/../../x.cpp", "Source\\..\\x.cpp", "run.bat", "Source/a.exe"] {
            let mut f = files();
            f.insert(bad.into(), String::new());
            assert!(check_files(&f).is_err(), "{bad}");
        }
        assert!(check_files(&BTreeMap::new()).is_err());
    }

    #[test]
    fn cache_follows_engine_build_and_sources() {
        let e = Path::new("E");
        let mut changed = files();
        changed.insert("Source/A/A.cpp".into(), "// 2".into());
        assert_ne!(cache_key("1", e, &files()), cache_key("2", e, &files()));
        assert_ne!(cache_key("1", e, &files()), cache_key("1", e, &changed));
    }

    #[test]
    fn install_replaces_the_old_copy() {
        let dir = unique_temp_dir("unreal-build");
        let built = dir.join("built");
        let dest = dir.join("p").join("Plugins").join(PLUGIN);
        std::fs::create_dir_all(&built).unwrap();
        std::fs::create_dir_all(dest.join("Content")).unwrap();
        std::fs::write(built.join(manifest_name()), "{}").unwrap();
        std::fs::write(dest.join("Content").join("init_unreal.py"), "").unwrap();
        assert_eq!(install_built(&built, &dest).unwrap(), 1);
        assert!(!dest.join("Content").exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn failure_reason_picks_the_first_error() {
        assert_eq!(
            failure_reason("ok\n  a.cpp(1): error C2065: x\n").as_deref(),
            Some("a.cpp(1): error C2065: x")
        );
        assert_eq!(failure_reason("nothing"), None);
    }

    #[test]
    fn only_a_failure_without_a_code_error_names_the_build_tools() {
        let log = Path::new("build.log");
        let code = failure_message("a.cpp(1): error C2065: x", log);
        assert!(code.contains("error C2065") && !code.contains("build tools"), "{code}");
        let link = failure_message("a.obj : error LNK2019: unresolved", log);
        assert!(!link.contains("build tools"), "{link}");
        for other in ["ERROR: Visual Studio 2022 must be installed", "nothing"] {
            assert!(failure_message(other, log).contains("build tools"), "{other}");
        }
    }

    #[test]
    fn an_editor_that_might_hold_the_project_refuses_the_install() {
        let open = |projects: &[&str], unknown: u32, probed: bool| UnrealOpenProjects {
            editors: projects.len() as u32 + unknown,
            projects: projects.iter().map(|p| p.to_string()).collect(),
            unknown,
            probed,
        };
        let project = "D:/Game/Game.uproject";
        assert_eq!(open_refusal(&open(&[], 0, true), project), None);
        assert_eq!(open_refusal(&open(&["D:/Other/Other.uproject"], 0, true), project), None);
        // Open, in another spelling of the same path.
        assert!(open_refusal(&open(&["d:\\game\\Game.uproject"], 0, true), project).is_some());
        // An editor whose project could not be read might be this one.
        assert!(open_refusal(&open(&["D:/Other/Other.uproject"], 1, true), project).is_some());
        // Nobody could look: not a refusal.
        assert_eq!(open_refusal(&open(&[], 0, false), project), None);
    }

    /// Closing the job ends the process it holds, which is what stops a
    /// compile when the build is given up on or the app goes away.
    #[cfg(windows)]
    #[test]
    fn closing_the_job_ends_the_build_processes() {
        let mut child = std::process::Command::new("cmd")
            .args(["/c", "ping -n 120 127.0.0.1"])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let job = job::KillOnClose::adopt(&child).expect("a job object");
        assert!(child.try_wait().unwrap().is_none(), "still running while the job is open");
        drop(job);
        let ended = Instant::now() + Duration::from_secs(10);
        while child.try_wait().unwrap().is_none() {
            assert!(Instant::now() < ended, "the child outlived its job");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Compiles the plugin in this repo with a real engine, through the same
    /// code the app runs:
    /// `DTH_UE_BUILD=<engine dir> cargo test unreal_build_here -- --ignored --nocapture`
    /// (`<engine dir>|<plugin dir>` compiles another copy of the sources).
    #[test]
    #[ignore = "machine-dependent: compiles a plugin with a real engine"]
    fn unreal_build_here() {
        let arg = std::env::var("DTH_UE_BUILD").unwrap();
        let repo = concat!(env!("CARGO_MANIFEST_DIR"), "/../web/src/lib/rom/unreal-interact-plugin");
        let (engine, src) = arg.split_once('|').unwrap_or((&arg, repo));
        let mut files = BTreeMap::new();
        let mut stack = vec![PathBuf::from(src)];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                } else {
                    let rel = p.strip_prefix(src).unwrap().to_string_lossy().replace('\\', "/");
                    files.insert(rel, std::fs::read_to_string(&p).unwrap());
                }
            }
        }
        check_files(&files).unwrap();
        let root = std::env::temp_dir().join("dthue");
        // The engine's own BuildId, so this build is the one the app reuses.
        let build_id = crate::unreal_install::engine_build_id(Path::new(engine));
        let built = cached_build(&root, Path::new(engine), &build_id, &files).unwrap();
        println!("built: {} (engine BuildId {build_id:?})", built.display());
    }
}

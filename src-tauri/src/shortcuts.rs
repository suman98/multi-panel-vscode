// Shortcut Runner: system-wide key or mouse combinations that run a command.
//
// Two mechanisms, picked because neither needs the user to grant Accessibility
// or Input Monitoring access (a grant that is tied to the code signature, so an
// ad-hoc signed build would lose it on every rebuild):
//
//   - keyboard: the OS hotkey API, through Tauri's global-shortcut plugin. The
//     key press is consumed, so the app in front never sees it.
//   - mouse (macOS): NSEvent monitors. These only observe, so the click still
//     reaches whatever is under the pointer.
//
// Both live inside this process: shortcuts work while the app is running.

use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::str::FromStr;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{
    Code, GlobalShortcutExt, Modifiers, Shortcut as Hotkey, ShortcutState,
};

use crate::now_ms;

/// Sent with the whole list whenever a shortcut starts or finishes running.
const CHANGED_EVENT: &str = "shortcuts-changed";
/// Sent with a `Trigger` when a mouse combination is clicked while recording.
#[cfg(target_os = "macos")]
const RECORDED_EVENT: &str = "shortcut-recorded";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Trigger {
    #[serde(default)]
    ctrl: bool,
    #[serde(default)]
    alt: bool,
    #[serde(default)]
    shift: bool,
    #[serde(default)]
    meta: bool,
    #[serde(flatten)]
    input: Input,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Input {
    /// `KeyboardEvent.code`, e.g. "ArrowLeft" — a physical key, not a character
    Key { code: String },
    /// 0 left, 1 right, 2 middle, 3+ side buttons (NSEvent's numbering, which
    /// is not the DOM's)
    Mouse { button: u16 },
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Shortcut {
    id: String,
    #[serde(default)]
    name: String,
    trigger: Trigger,
    command: String,
}

#[derive(Serialize, Clone, Debug)]
struct LastRun {
    /// ms epoch of when it finished
    at: u64,
    ok: bool,
    /// why it failed; empty on success
    detail: String,
    /// it failed because macOS won't let us control other apps
    needs_accessibility: bool,
}

/// A shortcut plus what's currently true of it, as the UI shows it.
#[derive(Serialize, Clone)]
pub struct ShortcutView {
    #[serde(flatten)]
    shortcut: Shortcut,
    /// set when the OS refused the combination, so it isn't active
    error: Option<String>,
    running: bool,
    last_run: Option<LastRun>,
}

#[derive(Default)]
struct Inner {
    list: Vec<Shortcut>,
    errors: HashMap<String, String>,
    running: HashMap<String, usize>,
    last_runs: HashMap<String, LastRun>,
    /// While the UI is recording a combination nothing may fire, and the keys
    /// have to reach the webview instead of being consumed as a hotkey.
    recording: bool,
}

#[derive(Default)]
pub struct Shortcuts(Mutex<Inner>);

fn inner(app: &AppHandle) -> MutexGuard<'_, Inner> {
    app.state::<Shortcuts>()
        .inner()
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn views(app: &AppHandle) -> Vec<ShortcutView> {
    let state = inner(app);
    state
        .list
        .iter()
        .map(|s| ShortcutView {
            shortcut: s.clone(),
            error: state.errors.get(&s.id).cloned(),
            running: state.running.get(&s.id).is_some_and(|n| *n > 0),
            last_run: state.last_runs.get(&s.id).cloned(),
        })
        .collect()
}

// ── triggers ────────────────────────────────────────────────────────────────

fn is_function_key(code: &str) -> bool {
    code.strip_prefix('F')
        .is_some_and(|n| n.parse::<u8>().is_ok())
}

fn parse_code(code: &str) -> Result<Code, String> {
    // Media keys go through an event tap, which does need Accessibility.
    if code.starts_with("Media") {
        return Err("Media keys can't be used in a shortcut.".into());
    }
    Code::from_str(code).map_err(|_| format!("\"{code}\" can't be used in a shortcut."))
}

/// Rejects combinations that would hijack ordinary typing or clicking.
fn validate(trigger: &Trigger) -> Result<(), String> {
    let has_modifier = trigger.ctrl || trigger.alt || trigger.meta;
    match &trigger.input {
        Input::Key { code } => {
            parse_code(code)?;
            if !has_modifier && !is_function_key(code) {
                return Err("Add Ctrl, Option or Cmd, or it would fire while you type.".into());
            }
        }
        Input::Mouse { button } => {
            if !cfg!(target_os = "macos") {
                return Err("Mouse shortcuts are only supported on macOS.".into());
            }
            if !has_modifier && *button < 2 {
                return Err("Add Ctrl, Option or Cmd, or it would fire on normal clicks.".into());
            }
        }
    }
    Ok(())
}

fn hotkey_for(trigger: &Trigger, code: &str) -> Result<Hotkey, String> {
    let mut mods = Modifiers::empty();
    mods.set(Modifiers::CONTROL, trigger.ctrl);
    mods.set(Modifiers::ALT, trigger.alt);
    mods.set(Modifiers::SHIFT, trigger.shift);
    mods.set(Modifiers::SUPER, trigger.meta);
    Ok(Hotkey::new(Some(mods), parse_code(code)?))
}

/// Re-registers every keyboard shortcut from the current list (or none of them
/// while recording), noting which ones the OS turned down. Mouse shortcuts are
/// looked up at click time and need no registration.
fn apply(app: &AppHandle) {
    let (list, recording) = {
        let state = inner(app);
        (state.list.clone(), state.recording)
    };
    // The lock is released by now: the plugin hops to the main thread, which
    // may itself be waiting on the lock inside a mouse monitor.
    let hotkeys = app.global_shortcut();
    let _ = hotkeys.unregister_all();
    if recording {
        return;
    }

    let mut errors = HashMap::new();
    for shortcut in &list {
        let Input::Key { code } = &shortcut.trigger.input else {
            continue;
        };
        let id = shortcut.id.clone();
        let registered = hotkey_for(&shortcut.trigger, code).and_then(|hotkey| {
            hotkeys
                .on_shortcut(hotkey, move |app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        run(app, &id);
                    }
                })
                .map_err(|e| format!("The system refused this combination: {e}"))
        });
        if let Err(e) = registered {
            errors.insert(shortcut.id.clone(), e);
        }
    }
    inner(app).errors = errors;
}

/// `in_app` is whether the click landed in our own window. Returns true when
/// the click was taken as a recording and should go no further.
#[cfg(target_os = "macos")]
fn on_mouse_down(app: &AppHandle, trigger: &Trigger, in_app: bool) -> bool {
    let ids: Vec<String> = {
        let state = inner(app);
        if state.recording {
            drop(state);
            // A plain click stays a click, so the dialog's buttons still work.
            if !in_app || validate(trigger).is_err() {
                return false;
            }
            let _ = app.emit(RECORDED_EVENT, trigger);
            return true;
        }
        state
            .list
            .iter()
            .filter(|s| s.trigger == *trigger)
            .map(|s| s.id.clone())
            .collect()
    };
    for id in ids {
        run(app, &id);
    }
    false
}

/// Watches mouse buttons system-wide. AppKit splits this in two: the global
/// monitor sees clicks going to other apps, the local one clicks going to ours.
#[cfg(target_os = "macos")]
fn watch_mouse(app: &AppHandle) {
    use block2::RcBlock;
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags};
    use std::ptr::NonNull;

    fn trigger_of(event: &NSEvent) -> Trigger {
        let flags = event.modifierFlags();
        Trigger {
            ctrl: flags.contains(NSEventModifierFlags::Control),
            alt: flags.contains(NSEventModifierFlags::Option),
            shift: flags.contains(NSEventModifierFlags::Shift),
            meta: flags.contains(NSEventModifierFlags::Command),
            input: Input::Mouse {
                button: event.buttonNumber() as u16,
            },
        }
    }

    let mask = NSEventMask::LeftMouseDown | NSEventMask::RightMouseDown | NSEventMask::OtherMouseDown;

    let handle = app.clone();
    let elsewhere = RcBlock::new(move |event: NonNull<NSEvent>| {
        // SAFETY: AppKit passes a valid event for the duration of the call.
        on_mouse_down(&handle, &trigger_of(unsafe { event.as_ref() }), false);
    });
    let global = NSEvent::addGlobalMonitorForEventsMatchingMask_handler(mask, &elsewhere);

    let handle = app.clone();
    let ours = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: as above.
        if on_mouse_down(&handle, &trigger_of(unsafe { event.as_ref() }), true) {
            std::ptr::null_mut()
        } else {
            event.as_ptr()
        }
    });
    // SAFETY: the block returns either the event it was given or null.
    let local = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &ours) };

    // They watch for as long as the app runs, so nothing ever removes them.
    std::mem::forget((global, local));
}

// ── running ─────────────────────────────────────────────────────────────────

/// Runs `command` in bash, inside the environment of the user's login shell: a
/// GUI-launched app only has launchd's bare PATH, so anything from Homebrew
/// would otherwise be "command not found". The command travels in a variable
/// rather than being spliced into the script, so it needs no quoting.
fn shell_command(command: &str) -> Command {
    let shell = std::env::var("SHELL")
        .ok()
        .filter(|s| {
            matches!(
                Path::new(s).file_name().and_then(|n| n.to_str()),
                Some("zsh" | "bash" | "fish")
            )
        })
        .unwrap_or_else(|| "/bin/bash".into());
    let mut cmd = Command::new(shell);
    cmd.args(["-l", "-c", r#"exec /bin/bash -c "$MVP_SHORTCUT_COMMAND""#])
        .env("MVP_SHORTCUT_COMMAND", command);
    if let Some(home) = std::env::var_os("HOME") {
        cmd.current_dir(home);
    }
    cmd
}

/// Last few lines of a log, enough to say why something failed.
fn tail(log: &Path) -> String {
    const MAX_BYTES: u64 = 2048;
    const MAX_LINES: usize = 3;
    let mut bytes = Vec::new();
    if let Ok(mut file) = std::fs::File::open(log) {
        let len = file.metadata().map(|m| m.len()).unwrap_or(0);
        let _ = file.seek(SeekFrom::Start(len.saturating_sub(MAX_BYTES)));
        let _ = file.read_to_end(&mut bytes);
    }
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(MAX_LINES)..].join("\n")
}

/// Blocks until the command exits. Output goes to a file, not a pipe: a script
/// that leaves something running in the background would hold a pipe open and
/// look like it never finished.
fn execute(command: &str, log: &Path) -> Result<(), String> {
    if let Some(dir) = log.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(log, "").map_err(|e| e.to_string())?;
    let out = std::fs::OpenOptions::new()
        .append(true)
        .open(log)
        .map_err(|e| e.to_string())?;
    let err = out.try_clone().map_err(|e| e.to_string())?;

    let status = shell_command(command)
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err)
        .status()
        .map_err(|e| format!("Could not start a shell: {e}"))?;
    if status.success() {
        return Ok(());
    }
    let reason = match status.code() {
        Some(code) => format!("exit code {code}"),
        None => "stopped by a signal".into(),
    };
    let output = tail(log);
    Err(if output.is_empty() {
        reason
    } else {
        format!("{reason}\n{output}")
    })
}

/// Fire and forget: called from hotkey and mouse callbacks on the main thread.
fn run(app: &AppHandle, id: &str) {
    let command = {
        let mut state = inner(app);
        let Some(command) = state
            .list
            .iter()
            .find(|s| s.id == id)
            .map(|s| s.command.clone())
        else {
            return;
        };
        *state.running.entry(id.to_string()).or_default() += 1;
        command
    };
    let _ = app.emit(CHANGED_EVENT, views(app));

    let app = app.clone();
    let id = id.to_string();
    std::thread::spawn(move || {
        let result = log_file(&app, &id).and_then(|log| execute(&command, &log));
        let ok = result.is_ok();
        let detail = result.err().unwrap_or_default();
        let needs_accessibility = is_accessibility_error(&detail);
        {
            let mut state = inner(&app);
            if let Some(n) = state.running.get_mut(&id) {
                *n = n.saturating_sub(1);
            }
            state.last_runs.insert(
                id,
                LastRun {
                    at: now_ms(),
                    ok,
                    detail,
                    needs_accessibility,
                },
            );
        }
        let _ = app.emit(CHANGED_EVENT, views(&app));
        // Here rather than in the UI, so it also happens when the shortcut was
        // pressed in another app with the Extras dialog closed.
        if needs_accessibility {
            open_accessibility_settings(&app);
        }
    });
}

// ── accessibility ───────────────────────────────────────────────────────────

/// Whether macOS lets this app, and so the scripts it launches, control other
/// apps. With `prompt`, an app that isn't allowed yet is added to the list in
/// System Settings and the user is shown the dialog that leads there.
#[cfg(target_os = "macos")]
fn accessibility_allowed(prompt: bool) -> bool {
    use objc2_foundation::{NSDictionary, NSNumber, NSString};

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        static kAXTrustedCheckOptionPrompt: &'static NSString;
        fn AXIsProcessTrustedWithOptions(options: &NSDictionary<NSString, NSNumber>) -> u8;
    }
    // SAFETY: CFString, CFDictionary and CFBoolean are toll-free bridged with
    // the Foundation types used here, and the call only borrows them.
    unsafe {
        let options = NSDictionary::from_slices(
            &[kAXTrustedCheckOptionPrompt],
            &[&*NSNumber::new_bool(prompt)],
        );
        AXIsProcessTrustedWithOptions(&options) != 0
    }
}

/// Did a command fail because macOS won't let it control other apps? Matches
/// what System Events reports for reading windows and for sending keystrokes.
fn is_accessibility_error(detail: &str) -> bool {
    ["assistive access", "not allowed to send keystrokes", "(-25211)"]
        .iter()
        .any(|sign| detail.contains(sign))
}

/// Takes the user to the switch that lets shortcut scripts control other apps
/// (move windows, send keystrokes). Returns true, opening nothing, if it's
/// already on.
#[cfg(target_os = "macos")]
fn open_accessibility_settings(app: &AppHandle) -> bool {
    use std::sync::atomic::{AtomicBool, Ordering};
    static ASKED: AtomicBool = AtomicBool::new(false);
    static WAITING: AtomicBool = AtomicBool::new(false);

    if accessibility_allowed(false) {
        access_is_on(app);
        return true;
    }
    // Once per launch: every later failure only needs the settings page, and
    // clearing the entry again could undo a switch the user just turned on.
    if !ASKED.swap(true, Ordering::Relaxed) {
        // A grant is tied to the exact build when the app is ad-hoc signed.
        // After a rebuild the old entry still looks switched on but no longer
        // counts, so clear it first. Bundled app only: a dev binary would be
        // clearing the installed app's entry, not its own.
        let bundled = std::env::current_exe()
            .is_ok_and(|exe| exe.to_string_lossy().contains(".app/Contents/MacOS/"));
        if bundled {
            let _ = Command::new("/usr/bin/tccutil")
                .args(["reset", "Accessibility", &app.config().identifier])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
        // Asking is what puts this app in the list, ready to be switched on.
        accessibility_allowed(true);
    }
    let _ = Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
        .status();

    // macOS doesn't announce the change, so look for it while the user is
    // likely to be in System Settings.
    if !WAITING.swap(true, Ordering::Relaxed) {
        let app = app.clone();
        std::thread::spawn(move || {
            for _ in 0..300 {
                std::thread::sleep(std::time::Duration::from_secs(1));
                if accessibility_allowed(false) {
                    access_is_on(&app);
                    break;
                }
            }
            WAITING.store(false, Ordering::Relaxed);
        });
    }
    false
}

/// Makes a fresh grant take effect. System Events, which AppleScript goes
/// through, remembers that it turned us down for as long as it keeps running,
/// and every new attempt keeps it running. macOS starts it again on demand.
/// The command isn't re-run: it may have done half its work before failing.
#[cfg(target_os = "macos")]
fn access_is_on(app: &AppHandle) {
    let _ = Command::new("/usr/bin/killall")
        .arg("System Events")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    for run in inner(app).last_runs.values_mut() {
        if run.needs_accessibility {
            run.needs_accessibility = false;
            run.detail = "Access is on now. Run it again.".into();
        }
    }
    let _ = app.emit(CHANGED_EVENT, views(app));
}

#[cfg(not(target_os = "macos"))]
fn open_accessibility_settings(_app: &AppHandle) -> bool {
    true
}

// ── storage ─────────────────────────────────────────────────────────────────

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn log_file(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("shortcut-logs").join(format!("{id}.log")))
}

fn load(dir: &Path) -> Vec<Shortcut> {
    let file = dir.join("shortcuts.json");
    let Ok(text) = std::fs::read_to_string(&file) else {
        return Vec::new();
    };
    serde_json::from_str(&text).unwrap_or_else(|e| {
        // Set it aside: the next save would otherwise overwrite it.
        eprintln!("shortcuts.json is unreadable, starting empty: {e}");
        let _ = std::fs::rename(&file, dir.join("shortcuts.json.invalid"));
        Vec::new()
    })
}

fn store(dir: &Path, list: &[Shortcut]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(dir.join("shortcuts.json"), text).map_err(|e| e.to_string())
}

/// Loads the saved shortcuts and starts listening. Call once, from `setup`.
pub fn init(app: &AppHandle) {
    if let Ok(dir) = data_dir(app) {
        inner(app).list = load(&dir);
    }
    apply(app);
    #[cfg(target_os = "macos")]
    watch_mouse(app);
}

// ── commands ────────────────────────────────────────────────────────────────

#[tauri::command]
pub fn list_shortcuts(app: AppHandle) -> Vec<ShortcutView> {
    views(&app)
}

/// Adds a shortcut, or replaces the one with `id`. Nothing is saved if the OS
/// won't accept the combination.
#[tauri::command]
pub fn save_shortcut(
    app: AppHandle,
    id: Option<String>,
    name: String,
    trigger: Trigger,
    command: String,
) -> Result<Vec<ShortcutView>, String> {
    validate(&trigger)?;
    let command = command.trim().to_string();
    if command.is_empty() {
        return Err("Enter a command to run.".into());
    }

    let previous = inner(&app).list.clone();
    let mut list = previous.clone();
    if list
        .iter()
        .any(|s| s.trigger == trigger && Some(&s.id) != id.as_ref())
    {
        return Err("Another shortcut already uses this combination.".into());
    }
    let shortcut = Shortcut {
        id: id.clone().unwrap_or_else(|| format!("sc-{}", now_ms())),
        name: name.trim().to_string(),
        trigger,
        command,
    };
    let saved_id = shortcut.id.clone();
    if id.is_some() {
        let slot = list
            .iter_mut()
            .find(|s| s.id == saved_id)
            .ok_or("That shortcut no longer exists.")?;
        *slot = shortcut;
    } else {
        list.push(shortcut);
    }

    {
        let mut state = inner(&app);
        state.list = list.clone();
        state.recording = false;
    }
    apply(&app);
    let refused = inner(&app).errors.get(&saved_id).cloned();
    let result = match refused {
        Some(e) => Err(e),
        None => data_dir(&app).and_then(|dir| store(&dir, &list)),
    };
    if let Err(e) = result {
        inner(&app).list = previous;
        apply(&app);
        return Err(e);
    }
    Ok(views(&app))
}

#[tauri::command]
pub fn remove_shortcut(app: AppHandle, id: String) -> Result<Vec<ShortcutView>, String> {
    let mut list = inner(&app).list.clone();
    let before = list.len();
    list.retain(|s| s.id != id);
    if list.len() < before {
        store(&data_dir(&app)?, &list)?;
        {
            let mut state = inner(&app);
            state.list = list;
            state.last_runs.remove(&id);
        }
        apply(&app);
        let _ = std::fs::remove_file(log_file(&app, &id)?);
    }
    Ok(views(&app))
}

/// Runs a shortcut's command right away, to try it out.
#[tauri::command]
pub fn run_shortcut(app: AppHandle, id: String) {
    run(&app, &id);
}

/// Opens the Accessibility settings, unless access is already on. Returns
/// whether it is.
#[tauri::command]
pub fn request_accessibility(app: AppHandle) -> bool {
    open_accessibility_settings(&app)
}

/// Suspends every shortcut while the UI records a new combination.
#[tauri::command]
pub fn set_shortcut_recording(app: AppHandle, recording: bool) {
    inner(&app).recording = recording;
    apply(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn trigger(json: &str) -> Trigger {
        serde_json::from_str(json).unwrap()
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mvp-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn trigger_json_is_flat_and_round_trips() {
        let json = r#"{"ctrl":true,"alt":false,"shift":true,"meta":false,"kind":"key","code":"ArrowLeft"}"#;
        assert_eq!(serde_json::to_string(&trigger(json)).unwrap(), json);
        let json = r#"{"ctrl":true,"alt":false,"shift":true,"meta":false,"kind":"mouse","button":0}"#;
        assert_eq!(serde_json::to_string(&trigger(json)).unwrap(), json);
    }

    #[test]
    fn ctrl_shift_left_becomes_a_hotkey() {
        let t = trigger(r#"{"ctrl":true,"shift":true,"kind":"key","code":"ArrowLeft"}"#);
        assert!(validate(&t).is_ok());
        let hotkey = hotkey_for(&t, "ArrowLeft").unwrap();
        assert_eq!(hotkey.key, Code::ArrowLeft);
        assert_eq!(hotkey.mods, Modifiers::CONTROL | Modifiers::SHIFT);
    }

    #[test]
    fn plain_typing_and_clicking_are_rejected() {
        for json in [
            r#"{"kind":"key","code":"KeyA"}"#,
            r#"{"shift":true,"kind":"key","code":"KeyA"}"#,
            r#"{"kind":"mouse","button":0}"#,
            r#"{"shift":true,"kind":"mouse","button":1}"#,
            r#"{"ctrl":true,"kind":"key","code":"MediaPlayPause"}"#,
            r#"{"ctrl":true,"kind":"key","code":"NotAKey"}"#,
        ] {
            assert!(validate(&trigger(json)).is_err(), "{json}");
        }
        assert!(validate(&trigger(r#"{"kind":"key","code":"F6"}"#)).is_ok());
        #[cfg(target_os = "macos")]
        assert!(validate(&trigger(r#"{"kind":"mouse","button":3}"#)).is_ok());
    }

    #[test]
    fn runs_in_bash_and_reports_failures() {
        let dir = temp_dir("shortcut-run");
        let log = dir.join("run.log");

        // Bash-only syntax, with quotes that must survive the trip untouched.
        execute(r#"[[ -n "$BASH_VERSION" ]] && echo "it's 'ok'""#, &log).unwrap();
        assert!(tail(&log).ends_with("it's 'ok'"));

        let err = execute("echo nope >&2; exit 3", &log).unwrap_err();
        assert!(err.starts_with("exit code 3"), "{err}");
        assert!(err.ends_with("nope"), "{err}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn background_children_do_not_hold_up_the_run() {
        let dir = temp_dir("shortcut-bg");
        let started = std::time::Instant::now();
        execute("sleep 20 &", &dir.join("run.log")).unwrap();
        assert!(started.elapsed().as_secs() < 15);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn accessibility_can_be_checked_without_prompting() {
        // The answer depends on the machine; this is about the FFI call.
        assert_eq!(accessibility_allowed(false), accessibility_allowed(false));
    }

    #[test]
    fn only_permission_failures_open_settings() {
        for detail in [
            "exit code 1\n174:186: execution error: System Events got an error: osascript is not allowed assistive access. (-1719)",
            "exit code 1\nSystem Events got an error: osascript is not allowed to send keystrokes. (1002)",
        ] {
            assert!(is_accessibility_error(detail), "{detail}");
        }
        // -1719 alone also means "no such window", which no permission fixes.
        for detail in [
            "",
            "exit code 127\n/bin/bash: foo: command not found",
            "exit code 1\nSystem Events got an error: Can't get window 1. Invalid index. (-1719)",
        ] {
            assert!(!is_accessibility_error(detail), "{detail}");
        }
    }

    #[test]
    fn unreadable_file_is_set_aside() {
        let dir = temp_dir("shortcut-load");
        std::fs::write(dir.join("shortcuts.json"), "{ nope").unwrap();
        assert!(load(&dir).is_empty());
        assert!(dir.join("shortcuts.json.invalid").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const DEFAULT_PROBE_TIMEOUT_SECS: u64 = 8;

const SAFE_WINDOWS_ENV_KEYS: &[&str] = &[
    "PATH",
    "SYSTEMROOT",
    "WINDIR",
    "SYSTEMDRIVE",
    "PROGRAMFILES",
    "PROGRAMDATA",
    "TEMP",
    "TMP",
];

fn read_pipe_bounded<R: Read>(mut reader: R, max_bytes: usize) -> Vec<u8> {
    let mut out = Vec::new();
    let mut chunk = [0u8; 4096];
    while out.len() < max_bytes {
        match reader.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let take = n.min(max_bytes - out.len());
                out.extend_from_slice(&chunk[..take]);
            }
        }
    }
    out
}

/// Runs a short-lived local read-only probe binary (e.g. `nvidia-smi.exe`)
/// without spawning a visible Windows Terminal console window.
///
/// Drains stdout on a dedicated reader thread before polling `try_wait()` so
/// outputs exceeding the OS pipe buffer never deadlock.
pub fn run_hidden_probe(
    program: &Path,
    args: &[String],
    cwd: &Path,
    timeout_secs: u64,
) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env_clear();

    for key in SAFE_WINDOWS_ENV_KEYS {
        if let Ok(val) = std::env::var(key) {
            cmd.env(key, val);
        }
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().ok()?;
    let stdout_pipe = child.stdout.take()?;
    let reader_handle = thread::spawn(move || read_pipe_bounded(stdout_pipe, 256 * 1024));

    let effective_secs = if timeout_secs == 0 {
        DEFAULT_PROBE_TIMEOUT_SECS
    } else {
        timeout_secs
    };
    let timeout = Duration::from_secs(effective_secs);
    let start = Instant::now();

    let exited_ok = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    break false;
                }
                thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break false;
            }
        }
    };

    let bytes = reader_handle.join().ok()?;
    if !exited_ok {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests {
    use super::{run_hidden_probe, DEFAULT_PROBE_TIMEOUT_SECS, SAFE_WINDOWS_ENV_KEYS};
    use std::path::Path;

    #[test]
    fn returns_none_for_missing_binary() {
        let missing = Path::new("secpie-definitely-missing-probe-binary");
        assert!(run_hidden_probe(missing, &[], Path::new("."), DEFAULT_PROBE_TIMEOUT_SECS).is_none());
    }

    #[test]
    fn preserves_required_windows_nvml_env_keys() {
        for required in ["PATH", "SYSTEMROOT", "WINDIR", "PROGRAMFILES", "PROGRAMDATA", "TEMP", "TMP"] {
            assert!(SAFE_WINDOWS_ENV_KEYS.contains(&required));
        }
    }
}

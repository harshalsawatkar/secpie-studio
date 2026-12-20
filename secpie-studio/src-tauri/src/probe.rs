use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Runs a short-lived local read-only probe binary (e.g. `nvidia-smi.exe`)
/// without spawning a visible Windows Terminal console window.
///
/// On Windows 11 with Windows Terminal set as the default console host,
/// GUI-subsystem apps spawning console tools with piped stdout and no
/// `CREATE_NO_WINDOW` flag trigger a popup window and error `0x800700e8`.
pub fn run_hidden_probe(program: &Path, args: &[String], cwd: &Path, timeout_secs: u64) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env_clear();

    for key in ["PATH", "SYSTEMROOT"] {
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
    let timeout = Duration::from_secs(timeout_secs);
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let out = child.wait_with_output().ok()?;
                return Some(String::from_utf8_lossy(&out.stdout).into_owned());
            }
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::run_hidden_probe;
    use std::path::Path;

    #[test]
    fn returns_none_for_missing_binary() {
        let missing = Path::new("secpie-definitely-missing-probe-binary");
        assert!(run_hidden_probe(missing, &[], Path::new("."), 2).is_none());
    }
}

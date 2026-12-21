//! Isolated OS boundary crate for SecPie.
//!
//! This is the ONLY crate in `secpie-core` permitted to contain `unsafe` Win32 FFI.
//! All public APIs exposed to the rest of the workspace are safe Rust abstractions:
//! - Canonical workspace path jail (blocks `..`, symlink escapes, UNC, `\\?\UNC\`, NTFS ADS)
//! - Current-user-SID Named Pipe server creation (zero open TCP port)
//! - Windows Job Object subprocess sandboxing (kill-on-close, memory cap, process cap, timeout)
//! - Windows DPAPI data-key protection (current-user scoped, zero OpenSSL)
//! - Native GPU / VRAM detection (DXGI on Windows, sysfs DRM on Linux)

pub mod gpu;
mod jail;
mod platform;

pub use gpu::{detect_primary_gpu, GpuInfo};
pub use jail::canonical_jail;
pub use platform::{
    close_raw_handle, create_restricted_pipe_handle, dpapi_protect, dpapi_unprotect,
    run_sandboxed_command,
};

use std::time::Duration;

/// Limits applied to every isolated scanner or allowlisted tool subprocess.
#[derive(Debug, Clone)]
pub struct SandboxLimits {
    pub memory_limit_bytes: usize,
    pub max_active_processes: u32,
    pub timeout: Duration,
    pub allowed_env_keys: Vec<String>,
}

impl Default for SandboxLimits {
    fn default() -> Self {
        Self {
            memory_limit_bytes: 512 * 1024 * 1024, // 512 MiB
            max_active_processes: 8,
            timeout: Duration::from_secs(60),
            allowed_env_keys: vec![
                "PATH".to_string(),
                "SYSTEMROOT".to_string(),
                "TEMP".to_string(),
                "TMP".to_string(),
                "USERPROFILE".to_string(),
                "HOME".to_string(),
            ],
        }
    }
}

#[derive(Debug, Clone)]
pub struct CommandOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn dpapi_roundtrip() {
        let secret = b"0123456789abcdef0123456789abcdef";
        let sealed = dpapi_protect(secret).unwrap();
        assert_ne!(sealed, secret);
        let opened = dpapi_unprotect(&sealed).unwrap();
        assert_eq!(opened, secret);
    }

    #[test]
    fn sandbox_runs_simple_command_and_drains_large_pipes() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let (prog, args) = (
            "cmd.exe",
            vec![
                "/C".to_string(),
                "for /L %i in (1,1,500) do @echo secpie-pipe-line-%i".to_string(),
            ],
        );
        #[cfg(not(windows))]
        let (prog, args) = (
            "sh",
            vec![
                "-c".to_string(),
                "i=1; while [ $i -le 500 ]; do echo secpie-pipe-line-$i; i=$((i+1)); done"
                    .to_string(),
            ],
        );

        let res = run_sandboxed_command(prog, &args, dir.path(), &SandboxLimits::default()).unwrap();
        assert_eq!(res.exit_code, 0);
        assert!(!res.timed_out);
        assert!(res.stdout.len() > 8192);
        assert!(res.stdout.contains("secpie-pipe-line-500"));
    }
}

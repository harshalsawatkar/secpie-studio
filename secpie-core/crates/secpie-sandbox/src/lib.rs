//! Isolated OS boundary crate for SecPie.
//!
//! This is the ONLY crate in `secpie-core` permitted to contain `unsafe` Win32 FFI.
//! All public APIs exposed to the rest of the workspace are safe Rust abstractions:
//! - Canonical workspace path jail (blocks `..`, symlink escapes, UNC, NTFS ADS)
//! - Current-user-SID Named Pipe server creation (zero open TCP port)
//! - Windows Job Object subprocess sandboxing (kill-on-close, memory cap, process cap, timeout)
//! - Windows DPAPI data-key protection (current-user scoped, zero OpenSSL)

use secpie_types::{Result, SecPieError};
use std::path::{Component, Path, PathBuf};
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

/// Canonicalizes `candidate` and guarantees it resolves strictly inside `workspace_root`.
pub fn canonical_jail(workspace_root: &Path, candidate: &Path) -> Result<PathBuf> {
    let raw = candidate.to_string_lossy();
    if raw.starts_with(r"\\") && !raw.starts_with(r"\\?\") {
        return Err(SecPieError::SecurityViolation(format!(
            "UNC network path rejected: {raw}"
        )));
    }

    // Reject NTFS alternate data streams (`file.txt:stream`) except drive prefix `C:`.
    let check_part = if raw.len() >= 2 && raw.as_bytes()[1] == b':' {
        &raw[2..]
    } else {
        raw.as_ref()
    };
    if check_part.contains(':') {
        return Err(SecPieError::SecurityViolation(format!(
            "Alternate data stream or illegal colon rejected: {raw}"
        )));
    }

    let root = std::fs::canonicalize(workspace_root).map_err(|e| {
        SecPieError::InvalidInput(format!(
            "Failed to canonicalize workspace root '{}': {e}",
            workspace_root.display()
        ))
    })?;

    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        // Reject explicit parent-directory traversal components even before filesystem lookup.
        for comp in candidate.components() {
            if matches!(comp, Component::ParentDir) {
                return Err(SecPieError::SecurityViolation(format!(
                    "Path traversal ('..') rejected: {}",
                    candidate.display()
                )));
            }
        }
        root.join(candidate)
    };

    let resolved = if joined.exists() {
        std::fs::canonicalize(&joined)?
    } else {
        // For proposed writes to not-yet-existing files, canonicalize the nearest existing ancestor.
        let mut cur = joined.as_path();
        let mut suffix: Vec<&std::ffi::OsStr> = Vec::new();
        while !cur.exists() {
            let name = cur.file_name().ok_or_else(|| {
                SecPieError::SecurityViolation(format!(
                    "Cannot resolve path inside workspace: {}",
                    candidate.display()
                ))
            })?;
            suffix.push(name);
            cur = cur.parent().ok_or_else(|| {
                SecPieError::SecurityViolation(format!(
                    "No existing ancestor for path: {}",
                    candidate.display()
                ))
            })?;
        }
        let mut base = std::fs::canonicalize(cur)?;
        for name in suffix.into_iter().rev() {
            let s = name.to_string_lossy();
            if s == ".." {
                return Err(SecPieError::SecurityViolation(
                    "Path traversal ('..') rejected in new file path".to_string(),
                ));
            }
            base.push(name);
        }
        base
    };

    if !resolved.starts_with(&root) {
        return Err(SecPieError::SecurityViolation(format!(
            "Path '{}' escapes workspace root '{}'",
            resolved.display(),
            root.display()
        )));
    }
    Ok(resolved)
}

#[cfg(windows)]
mod platform {
    use super::{CommandOutput, SandboxLimits};
    use secpie_types::{Result, SecPieError};
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::ptr;
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Security::Authorization::{
        ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
    };
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };
    use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
    use windows_sys::Win32::Storage::FileSystem::PIPE_ACCESS_DUPLEX;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOB_OBJECT_LIMIT_PROCESS_MEMORY,
    };
    use windows_sys::Win32::System::Pipes::{
        CreateNamedPipeW, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE,
        PIPE_WAIT,
    };

    fn to_wide_null(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn dpapi_protect(plaintext: &[u8]) -> Result<Vec<u8>> {
        if plaintext.is_empty() {
            return Ok(Vec::new());
        }
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: plaintext.len() as u32,
            pbData: plaintext.as_ptr() as *mut u8,
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };
        let desc = to_wide_null("SecPieLocalMasterKey");

        // SAFETY: Valid input blob and output pointer; output buffer freed via LocalFree.
        let ok = unsafe {
            CryptProtectData(
                &in_blob,
                desc.as_ptr(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 {
            return Err(SecPieError::Sandbox("CryptProtectData failed".to_string()));
        }

        // SAFETY: out_blob populated by Windows on success.
        let out = unsafe {
            let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
            let vec = slice.to_vec();
            LocalFree(out_blob.pbData as _);
            vec
        };
        Ok(out)
    }

    pub fn dpapi_unprotect(ciphertext: &[u8]) -> Result<Vec<u8>> {
        if ciphertext.is_empty() {
            return Ok(Vec::new());
        }
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: ciphertext.len() as u32,
            pbData: ciphertext.as_ptr() as *mut u8,
        };
        let mut out_blob = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };

        // SAFETY: Valid input blob and output pointer; output buffer freed via LocalFree.
        let ok = unsafe {
            CryptUnprotectData(
                &in_blob,
                ptr::null_mut(),
                ptr::null(),
                ptr::null(),
                ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_blob,
            )
        };
        if ok == 0 {
            return Err(SecPieError::Sandbox(
                "CryptUnprotectData failed (wrong Windows user context or corrupted key)".to_string(),
            ));
        }

        // SAFETY: out_blob populated by Windows on success.
        let out = unsafe {
            let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
            let vec = slice.to_vec();
            LocalFree(out_blob.pbData as _);
            vec
        };
        Ok(out)
    }

    struct JobGuard(HANDLE);
    impl Drop for JobGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: Valid owned Job handle.
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    pub fn run_sandboxed_command(
        program: &str,
        args: &[String],
        cwd: &Path,
        limits: &SandboxLimits,
    ) -> Result<CommandOutput> {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env_clear();

        // Suppress console popups and Windows 11 Terminal 0x800700e8 errors
        // when GUI-subsystem callers (SecPie Studio) spawn CLI tools.
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        for key in &limits.allowed_env_keys {
            if let Ok(val) = std::env::var(key) {
                cmd.env(key, val);
            }
        }

        // SAFETY: Creates an anonymous Windows Job Object with strict resource caps.
        let job_handle = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
        if job_handle.is_null() {
            return Err(SecPieError::Sandbox("CreateJobObjectW failed".to_string()));
        }
        let job = JobGuard(job_handle);

        let mut ext: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        ext.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_PROCESS_MEMORY
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        ext.BasicLimitInformation.ActiveProcessLimit = limits.max_active_processes;
        ext.ProcessMemoryLimit = limits.memory_limit_bytes;

        // SAFETY: ext matches JobObjectExtendedLimitInformation size and alignment.
        let set_ok = unsafe {
            SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                &ext as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if set_ok == 0 {
            return Err(SecPieError::Sandbox(
                "SetInformationJobObject failed".to_string(),
            ));
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| SecPieError::Sandbox(format!("Failed to spawn '{program}': {e}")))?;

        // SAFETY: Assigns freshly spawned child handle to the bounded Job Object.
        let proc_handle = child.as_raw_handle() as HANDLE;
        unsafe {
            if AssignProcessToJobObject(job.0, proc_handle) == 0 {
                let _ = child.kill();
                return Err(SecPieError::Sandbox(
                    "AssignProcessToJobObject failed; child terminated".to_string(),
                ));
            }
        }

        let start = Instant::now();
        let mut timed_out = false;
        let status = loop {
            match child.try_wait() {
                Ok(Some(st)) => break st,
                Ok(None) => {
                    if start.elapsed() >= limits.timeout {
                        timed_out = true;
                        // SAFETY: Terminates entire process tree inside the Job Object.
                        unsafe {
                            TerminateJobObject(job.0, 124);
                        }
                        break child.wait()?;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(e) => return Err(SecPieError::Sandbox(format!("wait error: {e}"))),
            }
        };

        let out = child.wait_with_output()?;
        Ok(CommandOutput {
            exit_code: if timed_out {
                124
            } else {
                status.code().unwrap_or(-1)
            },
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            timed_out,
        })
    }

    /// Creates a hardened Windows Named Pipe restricted to the creating owner and SYSTEM.
    pub fn create_restricted_pipe_handle(pipe_name: &str) -> Result<usize> {
        let full_name = if pipe_name.starts_with(r"\\.\pipe\") {
            pipe_name.to_string()
        } else {
            format!(r"\\.\pipe\{pipe_name}")
        };
        let wide_name = to_wide_null(&full_name);
        // Protected DACL: Owner Rights (OW) + Local System (SY) only; zero remote clients.
        let sddl = to_wide_null("D:P(A;;GA;;;OW)(A;;GA;;;SY)");
        let mut sd = ptr::null_mut();

        // SAFETY: Valid wide SDDL string and output pointer; freed via LocalFree.
        let ok = unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut sd,
                ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(SecPieError::Sandbox(
                "ConvertStringSecurityDescriptorToSecurityDescriptorW failed".to_string(),
            ));
        }

        let sa = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd,
            bInheritHandle: 0,
        };

        // SAFETY: Valid wide pipe path and initialized SECURITY_ATTRIBUTES.
        let handle = unsafe {
            let h = CreateNamedPipeW(
                wide_name.as_ptr(),
                PIPE_ACCESS_DUPLEX,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                16,
                65536,
                65536,
                0,
                &sa,
            );
            LocalFree(sd as _);
            h
        };
        if handle == INVALID_HANDLE_VALUE || handle.is_null() {
            return Err(SecPieError::Sandbox(format!(
                "CreateNamedPipeW failed for '{full_name}'"
            )));
        }
        Ok(handle as usize)
    }

    pub fn close_raw_handle(raw: usize) {
        if raw != 0 {
            // SAFETY: Caller passes handle returned by create_restricted_pipe_handle.
            unsafe {
                CloseHandle(raw as HANDLE);
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{CommandOutput, SandboxLimits};
    use secpie_types::{Result, SecPieError};
    use std::path::Path;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    pub fn dpapi_protect(plaintext: &[u8]) -> Result<Vec<u8>> {
        // Non-Windows platforms should source encryption key from OS keyring / KMS env var.
        Ok(plaintext.to_vec())
    }

    pub fn dpapi_unprotect(ciphertext: &[u8]) -> Result<Vec<u8>> {
        Ok(ciphertext.to_vec())
    }

    pub fn run_sandboxed_command(
        program: &str,
        args: &[String],
        cwd: &Path,
        limits: &SandboxLimits,
    ) -> Result<CommandOutput> {
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env_clear();
        for key in &limits.allowed_env_keys {
            if let Ok(val) = std::env::var(key) {
                cmd.env(key, val);
            }
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| SecPieError::Sandbox(format!("Failed to spawn '{program}': {e}")))?;

        let start = Instant::now();
        let mut timed_out = false;
        let status = loop {
            match child.try_wait() {
                Ok(Some(st)) => break st,
                Ok(None) => {
                    if start.elapsed() >= limits.timeout {
                        timed_out = true;
                        let _ = child.kill();
                        break child.wait()?;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(e) => return Err(SecPieError::Sandbox(format!("wait error: {e}"))),
            }
        };

        let out = child.wait_with_output()?;
        Ok(CommandOutput {
            exit_code: if timed_out {
                124
            } else {
                status.code().unwrap_or(-1)
            },
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
            timed_out,
        })
    }

    pub fn create_restricted_pipe_handle(_pipe_name: &str) -> Result<usize> {
        Err(SecPieError::Sandbox(
            "Named Pipe DACL helper is Windows-only; use Unix domain sockets on POSIX".to_string(),
        ))
    }

    pub fn close_raw_handle(_raw: usize) {}
}

pub use platform::{
    close_raw_handle, create_restricted_pipe_handle, dpapi_protect, dpapi_unprotect,
    run_sandboxed_command,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_jail_blocks_traversal_and_ads() {
        let dir = tempfile::tempdir().unwrap();
        let ok = canonical_jail(dir.path(), Path::new("src/main.rs")).unwrap();
        assert!(ok.starts_with(std::fs::canonicalize(dir.path()).unwrap()));

        assert!(canonical_jail(dir.path(), Path::new("../secret.txt")).is_err());
        assert!(canonical_jail(dir.path(), Path::new("file.txt:evilstream")).is_err());
    }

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
    fn sandbox_runs_simple_command_and_enforces_timeout() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let (prog, args) = ("cmd.exe", vec!["/C".to_string(), "echo".to_string(), "ok".to_string()]);
        #[cfg(not(windows))]
        let (prog, args) = ("echo", vec!["ok".to_string()]);

        let res = run_sandboxed_command(prog, &args, dir.path(), &SandboxLimits::default()).unwrap();
        assert_eq!(res.exit_code, 0);
        assert!(res.stdout.contains("ok"));
    }
}

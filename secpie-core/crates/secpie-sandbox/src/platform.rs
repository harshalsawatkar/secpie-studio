//! Platform-specific process sandboxing, DPAPI key protection, and Named Pipe helpers.

use super::{CommandOutput, SandboxLimits};
use secpie_types::{Result, SecPieError};
use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};

fn read_pipe_to_string<R: Read>(pipe: Option<R>) -> String {
    let Some(mut reader) = pipe else {
        return String::new();
    };
    let mut buf = Vec::new();
    let _ = reader.read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).into_owned()
}

fn spawn_output_drainers(
    child: &mut Child,
) -> (
    std::thread::JoinHandle<String>,
    std::thread::JoinHandle<String>,
) {
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let stdout_handle = std::thread::spawn(move || read_pipe_to_string(stdout_pipe));
    let stderr_handle = std::thread::spawn(move || read_pipe_to_string(stderr_pipe));
    (stdout_handle, stderr_handle)
}

fn configure_base_command(program: &str, args: &[String], cwd: &Path, limits: &SandboxLimits) -> Command {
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
    cmd
}

#[cfg(windows)]
mod os {
    use super::{configure_base_command, spawn_output_drainers};
    use crate::{CommandOutput, SandboxLimits};
    use secpie_types::{Result, SecPieError};
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::AsRawHandle;
    use std::os::windows::process::CommandExt;
    use std::path::Path;
    use std::process::Child;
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

    fn create_bounded_job(limits: &SandboxLimits) -> Result<JobGuard> {
        // SAFETY: Creates an anonymous Windows Job Object with strict resource caps.
        let job_handle = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
        if job_handle.is_null() {
            return Err(SecPieError::Sandbox("CreateJobObjectW failed".to_string()));
        }
        let job = JobGuard(job_handle);

        // SAFETY: Zero-initialized POD Windows limit structure.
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
        Ok(job)
    }

    fn wait_job_child(child: &mut Child, job: &JobGuard, timeout: Duration) -> Result<(i32, bool)> {
        let start = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(st)) => return Ok((st.code().unwrap_or(-1), false)),
                Ok(None) => {
                    if start.elapsed() >= timeout {
                        // SAFETY: Terminates entire process tree inside the Job Object.
                        unsafe {
                            TerminateJobObject(job.0, 124);
                        }
                        let _ = child.wait();
                        return Ok((124, true));
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(e) => return Err(SecPieError::Sandbox(format!("wait error: {e}"))),
            }
        }
    }

    pub fn run_sandboxed_command(
        program: &str,
        args: &[String],
        cwd: &Path,
        limits: &SandboxLimits,
    ) -> Result<CommandOutput> {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = configure_base_command(program, args, cwd, limits);
        cmd.creation_flags(CREATE_NO_WINDOW);

        let job = create_bounded_job(limits)?;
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

        let (stdout_handle, stderr_handle) = spawn_output_drainers(&mut child);
        let (exit_code, timed_out) = wait_job_child(&mut child, &job, limits.timeout)?;
        let stdout = stdout_handle.join().unwrap_or_default();
        let stderr = stderr_handle.join().unwrap_or_default();

        Ok(CommandOutput {
            exit_code,
            stdout,
            stderr,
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
mod os {
    use super::{configure_base_command, spawn_output_drainers};
    use crate::{CommandOutput, SandboxLimits};
    use secpie_types::{Result, SecPieError};
    use std::path::Path;
    use std::time::{Duration, Instant};

    pub fn dpapi_protect(plaintext: &[u8]) -> Result<Vec<u8>> {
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
        let mut cmd = configure_base_command(program, args, cwd, limits);
        let mut child = cmd
            .spawn()
            .map_err(|e| SecPieError::Sandbox(format!("Failed to spawn '{program}': {e}")))?;

        let (stdout_handle, stderr_handle) = spawn_output_drainers(&mut child);
        let start = Instant::now();
        let (exit_code, timed_out) = loop {
            match child.try_wait() {
                Ok(Some(st)) => break (st.code().unwrap_or(-1), false),
                Ok(None) => {
                    if start.elapsed() >= limits.timeout {
                        let _ = child.kill();
                        let _ = child.wait();
                        break (124, true);
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(e) => return Err(SecPieError::Sandbox(format!("wait error: {e}"))),
            }
        };

        let stdout = stdout_handle.join().unwrap_or_default();
        let stderr = stderr_handle.join().unwrap_or_default();
        Ok(CommandOutput {
            exit_code,
            stdout,
            stderr,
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

pub use os::{
    close_raw_handle, create_restricted_pipe_handle, dpapi_protect, dpapi_unprotect,
    run_sandboxed_command,
};

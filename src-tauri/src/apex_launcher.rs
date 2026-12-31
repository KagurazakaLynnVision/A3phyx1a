use serde::Deserialize;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Prepare,
    Options,
    Cancel,
    Automatic,
    Confirmed,
    Direct,
}

#[tauri::command]
pub async fn apex_launcher(action: Action, id: String) -> &'static str {
    #[cfg(not(windows))]
    {
        let _ = (action, id);
        "unsupported"
    }
    #[cfg(windows)]
    {
        if id.is_empty() || id.len() > 64 {
            return "failed";
        }
        windows::run(action, id).await
    }
}

#[cfg(any(windows, test))]
mod policy {
    /// Explicit evidence gates required before any automatic VK startup,
    /// UIA invocation, or automatic acceleration confirmation may run.
    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub struct VkAutoPolicy {
        pub official_authorization_verified: bool,
        pub trusted_publisher_verified: bool,
        pub windows_live_verified: bool,
        pub trusted_publisher_subjects: &'static [&'static str],
        pub trusted_publisher_thumbprints: &'static [&'static str],
        pub supported_versions: &'static [&'static str],
    }

    /// Delivery Level A (fail-closed default):
    /// VK official docs and EULA do not grant third-party automatic client control,
    /// and no verified Authenticode publisher/thumbprint or live Windows UIA audit
    /// is recorded. Keep all flags false and allowlists empty.
    pub const CURRENT_VK_AUTO_POLICY: VkAutoPolicy = VkAutoPolicy {
        official_authorization_verified: false,
        trusted_publisher_verified: false,
        windows_live_verified: false,
        trusted_publisher_subjects: &[],
        trusted_publisher_thumbprints: &[],
        supported_versions: &[],
    };

    impl VkAutoPolicy {
        pub fn is_auto_enabled(&self) -> bool {
            self.official_authorization_verified
                && self.trusted_publisher_verified
                && self.windows_live_verified
                && !self.trusted_publisher_subjects.is_empty()
                && !self.trusted_publisher_thumbprints.is_empty()
                && !self.supported_versions.is_empty()
                && self.trusted_publisher_subjects.iter().all(|s| !s.trim().is_empty())
                && self.trusted_publisher_thumbprints.iter().all(|s| !s.trim().is_empty())
                && self.supported_versions.iter().all(|s| !s.trim().is_empty())
        }
    }
}

#[cfg(any(windows, test))]
mod gate {
    use super::Action;
    use std::{io::Write, time::{Duration, Instant}};

    pub enum Permit {
        Automatic(String),
        Manual,
        Direct,
    }

    // The lease stays with the worker or the waiting dialog, never the webview.
    pub enum Gate<L> {
        Idle,
        Working { owner: String, cancelled: bool },
        // Keep the last receipt until the next reservation. A cancel IPC can
        // arrive after the worker finishes but before the UI gets its reply.
        Submitted { owner: String, finished: bool },
        Waiting { owner: String, until: Instant, permit: Permit, lease: L },
    }

    impl<L> Gate<L> {
        pub fn expire(&mut self, now: Instant) {
            if matches!(self, Self::Waiting { until, .. } if now >= *until) {
                *self = Self::Idle;
            }
        }

        pub fn begin(
            &mut self,
            action: Action,
            id: String,
            now: Instant,
        ) -> Result<Option<(L, Permit)>, &'static str> {
            self.expire(now);
            match (&*self, action) {
                (Self::Idle | Self::Submitted { finished: true, .. }, Action::Prepare | Action::Options) => {}
                (_, Action::Prepare | Action::Options) => return Err("busy"),
                (Self::Waiting { owner, permit, .. }, _) if owner == &id => {
                    match (permit, action) {
                        (Permit::Automatic(_), Action::Automatic)
                        | (Permit::Manual, Action::Confirmed | Action::Direct)
                        | (Permit::Direct, Action::Direct) => {}
                        _ => return Err("expired"),
                    }
                }
                _ => return Err("expired"),
            }
            let active = Self::Working { owner: id, cancelled: false };
            Ok(match std::mem::replace(self, active) {
                Self::Waiting { lease, permit, .. } => Some((lease, permit)),
                _ => None,
            })
        }

        pub fn cancel(&mut self, id: &str) -> &'static str {
            match self {
                Self::Working { owner, cancelled } if owner.as_str() == id => *cancelled = true,
                Self::Waiting { owner, .. } if owner.as_str() == id => *self = Self::Idle,
                Self::Submitted { owner, .. } if owner.as_str() == id => return "submitted",
                _ => return "expired",
            }
            "cancelled"
        }

        pub fn cancelled(&self) -> bool {
            !matches!(self, Self::Working { cancelled: false, .. } | Self::Submitted { finished: false, .. })
        }

        // The caller takes the child's stdin once. Serialize the single-byte
        // write with cancel, never the UIA verification or disk flush.
        pub fn grant(&mut self, action: Action, mut pipe: impl Write) -> bool {
            let Self::Working { owner, cancelled: false } = self else { return false };
            if pipe.write_all(&[1]).is_err() {
                return false;
            }
            if action != Action::Prepare {
                *self = Self::Submitted { owner: owner.clone(), finished: false };
            }
            true
        }

        pub fn finish(
            &mut self,
            result: &'static str,
            pending: Option<(L, Permit)>,
            now: Instant,
        ) -> &'static str {
            if let Self::Submitted { finished, .. } = self {
                *finished = true;
                return if result == "sent" { "sent" } else { "uncertain" };
            }
            let Self::Working { owner, cancelled: false } = std::mem::replace(self, Self::Idle)
            else {
                return "cancelled";
            };
            if let Some((lease, permit)) = pending {
                let seconds = if matches!(permit, Permit::Automatic(_)) { 4 } else { 120 };
                *self = Self::Waiting {
                    owner,
                    until: now + Duration::from_secs(seconds),
                    permit,
                    lease,
                };
            }
            result
        }
    }
}

#[cfg(any(windows, test))]
mod helper {
    use super::{
        policy::{VkAutoPolicy, CURRENT_VK_AUTO_POLICY},
        Action,
    };

    const GAME_CHECK: &str = r#"
        $ErrorActionPreference = 'Stop'
        if ([Diagnostics.Process]::GetProcessesByName('r5apex').Length -or
            [Diagnostics.Process]::GetProcessesByName('r5apex_dx12').Length) { exit 20 }
        exit 22
    "#;

    const STEAM: &str = r#"
        $ErrorActionPreference = 'Stop'
        if ([Diagnostics.Process]::GetProcessesByName('r5apex').Length -or
            [Diagnostics.Process]::GetProcessesByName('r5apex_dx12').Length) { exit 20 }
        $pipe = [Console]::OpenStandardOutput()
        $pipe.WriteByte(1)
        $pipe.Flush()
        if ([Console]::OpenStandardInput().ReadByte() -ne 1) { exit 25 }
        if ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() -ge [long]$env:APEX_LAUNCH_UNTIL) { exit 24 }
        Start-Process -FilePath 'steam://rungameid/1172470' -ErrorAction Stop
        exit 30
    "#;

    // Never include VK startup or InvokePattern in the verification command.
    // When automatic VK policy is disabled (Level A), Prepare only checks
    // whether Apex is already running and returns manual confirmation without
    // launching, clicking, or inspecting VK.
    pub fn script_for(action: Action, policy: &VkAutoPolicy) -> Option<String> {
        let (common, rest) = include_str!("apex_launcher.ps1").split_once("# Verification only")?;
        let (verify, prepare) = rest.split_once("# Preparation only")?;
        match action {
            Action::Prepare if policy.is_auto_enabled() => Some(format!("{common}{prepare}")),
            Action::Prepare => Some(GAME_CHECK.to_owned()),
            Action::Automatic if policy.is_auto_enabled() => Some(format!("{common}{verify}{STEAM}")),
            Action::Automatic => None,
            Action::Direct | Action::Confirmed => Some(STEAM.to_owned()),
            _ => None,
        }
    }

    pub fn script(action: Action) -> Option<String> {
        script_for(action, &CURRENT_VK_AUTO_POLICY)
    }

    pub fn parse_proof(bytes: &[u8]) -> Option<String> {
        let line = std::str::from_utf8(bytes).ok()?;
        let proof = line.strip_suffix("\r\n")?;
        if proof.is_empty() || !proof.bytes().all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b)) {
            return None;
        }
        Some(proof.to_owned())
    }

    pub fn outcome(action: Action, code: Option<i32>) -> &'static str {
        match (action, code) {
            (_, Some(20)) => "running",
            (Action::Prepare, Some(21)) => "missing",
            (Action::Prepare, Some(22)) | (Action::Automatic, Some(21 | 22)) => "manual",
            (Action::Prepare, Some(23)) => "connected",
            (Action::Prepare, Some(24)) => "timeout",
            (Action::Prepare, Some(25)) => "vkRecent",
            (Action::Automatic, Some(24)) => "manual",
            (_, Some(24)) => "expired",
            (Action::Prepare, _) => "failed",
            (_, Some(30)) => "sent",
            _ => "uncertain",
        }
    }

    /// Sanitized diagnostic tuple containing only static category labels
    /// (never local paths, UIA proofs, credentials, accounts, or request IDs).
    #[allow(dead_code)]
    pub fn sanitized_diagnostic(
        action: Action,
        outcome: &'static str,
        policy: &VkAutoPolicy,
    ) -> (&'static str, &'static str, &'static str) {
        let action_tag = match action {
            Action::Prepare => "prepare",
            Action::Options => "options",
            Action::Cancel => "cancel",
            Action::Automatic => "automatic",
            Action::Confirmed => "confirmed",
            Action::Direct => "direct",
        };
        let mode_tag = if policy.is_auto_enabled() { "auto_enabled" } else { "manual_only" };
        (action_tag, outcome, mode_tag)
    }
}

#[cfg(any(windows, test))]
mod lockfile {
    use std::{
        fs::File,
        io::{self, Read, Seek, Write},
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    pub const SEND_LIMIT: Duration = Duration::from_secs(6);
    pub const PREPARE_LIMIT: Duration = Duration::from_secs(25);
    pub const COOLDOWN: Duration = Duration::from_secs(45);
    pub const LAUNCHER_MAX_COOLDOWN: Duration = Duration::from_secs(COOLDOWN.as_secs() + SEND_LIMIT.as_secs());
    pub const VK_MAX_COOLDOWN: Duration = Duration::from_secs(COOLDOWN.as_secs() + PREPARE_LIMIT.as_secs());

    fn epoch_ms(time: SystemTime) -> io::Result<u64> {
        let ms = time.duration_since(UNIX_EPOCH).map_err(io::Error::other)?.as_millis();
        u64::try_from(ms).map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "timestamp overflow"))
    }

    pub fn write_cooldown(file: &mut File, until: SystemTime) -> io::Result<()> {
        let ms = epoch_ms(until)?;
        file.rewind()?;
        file.write_all(&ms.to_le_bytes())?;
        file.set_len(8)?;
        file.sync_data()
    }

    // Validate an already exclusively locked cooldown file.
    // Callers MUST hold an exclusive lock (Windows share_mode(0)) before calling.
    pub fn check_locked(file: &mut File, now: SystemTime, max_window: Duration) -> Result<(), &'static str> {
        let now_ms = epoch_ms(now).map_err(|_| "failed")?;
        let max_window_ms = u64::try_from(max_window.as_millis()).map_err(|_| "failed")?;
        match file.metadata().map_err(|_| "failed")?.len() {
            0 => Ok(()),
            8 => {
                file.rewind().map_err(|_| "failed")?;
                let mut bytes = [0; 8];
                file.read_exact(&mut bytes).map_err(|_| "failed")?;
                let until = u64::from_le_bytes(bytes);
                if now_ms >= until {
                    return Ok(());
                }
                if until - now_ms > max_window_ms {
                    let clamped = now.checked_add(COOLDOWN).ok_or("failed")?;
                    write_cooldown(file, clamped).map_err(|_| "failed")?;
                }
                Err("recent")
            }
            _ => {
                if let Some(clamped) = now.checked_add(COOLDOWN) {
                    let _ = write_cooldown(file, clamped);
                }
                Err("failed")
            }
        }
    }
}

#[cfg(windows)]
mod windows {
    use super::{
        gate::{Gate, Permit},
        helper,
        lockfile::{self, COOLDOWN, LAUNCHER_MAX_COOLDOWN, PREPARE_LIMIT, SEND_LIMIT, VK_MAX_COOLDOWN},
        policy::CURRENT_VK_AUTO_POLICY,
        Action,
    };
    use std::{
        fs::{self, File, OpenOptions},
        io::{self, Read, Write},
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle, process::CommandExt},
        path::{Path, PathBuf},
        process::{Child, Command, Stdio},
        sync::Mutex,
        thread,
        time::{Duration, Instant, SystemTime, UNIX_EPOCH},
    };

    static GATE: Mutex<Gate<File>> = Mutex::new(Gate::Idle);

    pub async fn run(action: Action, id: String) -> &'static str {
        let start = Instant::now();
        let pending = {
            let mut gate = GATE.lock().unwrap();
            if action == Action::Cancel {
                return gate.cancel(&id);
            }
            match gate.begin(action, id, start) {
                Ok(pending) => pending,
                Err(reason) => return reason,
            }
        };
        // Finish inside the worker even if the invoking webview disappears.
        tauri::async_runtime::spawn_blocking(move || {
            let (result, pending) = execute(action, pending, start);
            let mut gate = GATE.lock().unwrap();
            let result = gate.finish(result, pending, Instant::now());
            if let Gate::Waiting { until, .. } = &*gate {
                let deadline = *until;
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep_until(deadline.into()).await;
                    GATE.lock().unwrap().expire(Instant::now());
                });
            }
            result
        })
        .await
        .unwrap_or("failed")
    }

    // A Windows handle with no sharing excludes other instances, including
    // during confirmation. Keep the cooldown on disk across process exits.
    fn acquire_with_window(path: &Path, now: SystemTime, max_window: Duration) -> Result<File, &'static str> {
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .share_mode(0)
            .open(path)
            .map_err(|e| if e.raw_os_error() == Some(32) { "busy" } else { "failed" })?;
        lockfile::check_locked(&mut file, now, max_window)?;
        Ok(file)
    }

    fn acquire(path: &Path, now: SystemTime) -> Result<File, &'static str> {
        acquire_with_window(path, now, LAUNCHER_MAX_COOLDOWN)
    }

    fn launcher_path(name: &str) -> Result<PathBuf, &'static str> {
        let dir = dirs::data_local_dir().ok_or("failed")?.join("ApexStudio");
        fs::create_dir_all(&dir).map_err(|_| "failed")?;
        Ok(dir.join(name))
    }

    fn reserve() -> Result<File, &'static str> {
        reap()?;
        acquire(&launcher_path("launcher.lock")?, SystemTime::now())
    }

    fn cooldown(file: &mut File, until: SystemTime) -> io::Result<()> {
        lockfile::write_cooldown(file, until)
    }

    // Only an actual InvokePattern request consults this file. Never clear it
    // on cleanup: VK can update its button after the helper or app has exited.
    fn reserve_vk(path: &Path, now: SystemTime, deadline: SystemTime) -> Result<(), &'static str> {
        let mut vk = acquire_with_window(path, now, VK_MAX_COOLDOWN)?;
        cooldown(&mut vk, deadline + COOLDOWN).map_err(|_| "failed")
    }

    type Pending = Option<(File, Permit)>;

    fn execute(action: Action, pending: Pending, start: Instant) -> (&'static str, Pending) {
        let (mut lease, proof) = match pending {
            Some((file, Permit::Automatic(proof))) => (file, Some(proof)),
            Some((file, _)) => (file, None),
            None => match reserve() {
                Ok(file) => (file, None),
                Err(reason) => return (reason, None),
            },
        };
        if start.elapsed() >= Duration::from_secs(2) || GATE.lock().unwrap().cancelled() {
            return ("failed", None);
        }
        if action == Action::Options {
            return ("options", Some((lease, Permit::Direct)));
        }
        if action == Action::Automatic && !CURRENT_VK_AUTO_POLICY.is_auto_enabled() {
            return ("manual", Some((lease, Permit::Manual)));
        }
        let outcome = run_helper(action, proof, start, &mut lease);
        let submitted = matches!(*GATE.lock().unwrap(), Gate::Submitted { .. });
        let (result, proof) = match outcome {
            Ok(outcome) => outcome,
            Err(child) => {
                // Termination could not be confirmed. Retain exclusion even
                // after the caller's bounded cancellation has completed.
                *UNREAPED.lock().unwrap() = Some((child, lease, submitted));
                return (if submitted { "uncertain" } else { "failed" }, None);
            }
        };
        if submitted {
            if cooldown(&mut lease, SystemTime::now() + COOLDOWN).is_err() {
                return ("uncertain", None);
            }
            return (result, None);
        }
        if matches!(result, "sent" | "uncertain") {
            return ("failed", None);
        }
        let permit = match result {
            "connected" if CURRENT_VK_AUTO_POLICY.is_auto_enabled() => match proof {
                Some(value) => Permit::Automatic(value),
                None => return ("manual", Some((lease, Permit::Manual))),
            },
            "connected" => return ("manual", Some((lease, Permit::Manual))),
            "manual" | "timeout" | "vkRecent" => Permit::Manual,
            "missing" => Permit::Direct,
            _ => return (result, None),
        };
        (result, Some((lease, permit)))
    }

    fn system_dir() -> Option<PathBuf> {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
        }
        let mut buffer = [0u16; 260];
        // SAFETY: the buffer has exactly the advertised capacity in WCHARs.
        let n = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
        if n == 0 || n >= buffer.len() {
            return None;
        }
        String::from_utf16(&buffer[..n]).ok().map(PathBuf::from)
    }

    // A VK descendant may have inherited stdout. Read only buffered bytes,
    // never wait for EOF or trust arbitrary child output as script text.
    fn peek(child: &Child, bytes: &mut [u8]) -> Option<usize> {
        use std::{ffi::c_void, ptr::null_mut};
        #[link(name = "kernel32")]
        extern "system" {
            fn PeekNamedPipe(
                pipe: *mut c_void,
                buffer: *mut c_void,
                size: u32,
                read: *mut u32,
                available: *mut u32,
                remaining: *mut u32,
            ) -> i32;
        }
        let mut read = 0;
        let mut available = 0;
        let pipe = child.stdout.as_ref()?.as_raw_handle();
        // SAFETY: the child still owns the pipe and all output buffers are live.
        let valid = unsafe {
            PeekNamedPipe(
                pipe,
                bytes.as_mut_ptr().cast(),
                bytes.len() as u32,
                &mut read,
                &mut available,
                null_mut(),
            )
        };
        (valid != 0).then_some(available as usize)
    }

    fn read_proof(child: &Child) -> Option<String> {
        let mut bytes = [0u8; 1024];
        let available = peek(child, &mut bytes)?;
        helper::parse_proof(bytes.get(..available)?)
    }

    // SOH is distinct from every byte of the base64 proof. Consume only the
    // request, leaving any later proof on stdout. Dropping stdin denies access.
    fn handoff(child: &mut Child, action: Action, lease: &mut File, until: SystemTime, deadline: Instant) {
        let mut byte = [0];
        if child.stdin.is_none() || peek(child, &mut byte) != Some(1) || byte != [1] {
            return;
        }
        let mut pipe = child.stdin.take().unwrap();
        if child.stdout.as_mut().unwrap().read_exact(&mut byte).is_err() {
            return;
        }
        let prepare = action == Action::Prepare;
        if prepare {
            if !CURRENT_VK_AUTO_POLICY.is_auto_enabled() {
                return;
            }
            match launcher_path("launcher-vk.lock").and_then(|p| reserve_vk(&p, SystemTime::now(), until)) {
                Ok(()) => {}
                Err("recent") => {
                    let _ = pipe.write_all(&[2]);
                    return;
                }
                Err(_) => return,
            }
        } else if cooldown(lease, until + COOLDOWN).is_err() {
            return;
        }
        let granted = {
            let mut gate = GATE.lock().unwrap();
            Instant::now() < deadline && gate.grant(action, pipe)
        };
        if !prepare && !granted {
            // A cancellation during the disk flush won. No Steam request left.
            let _ = cooldown(lease, UNIX_EPOCH);
        }
    }

    // Reap on demand. No unbounded wait or detached retry loop if kill fails.
    static UNREAPED: Mutex<Option<(Child, File, bool)>> = Mutex::new(None);

    fn reap() -> Result<(), &'static str> {
        let mut slot = UNREAPED.lock().unwrap();
        if let Some((child, lease, sending)) = slot.as_mut() {
            if child.try_wait().map_err(|_| "failed")?.is_none() {
                return Err("busy");
            }
            if *sending {
                cooldown(lease, SystemTime::now() + COOLDOWN).map_err(|_| "failed")?;
            }
            *slot = None;
        }
        Ok(())
    }

    fn stop(child: &mut Child) -> bool {
        let _ = child.kill();
        let deadline = Instant::now() + Duration::from_millis(400);
        loop {
            match child.try_wait() {
                Ok(Some(_)) => return true,
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(20)),
                _ => return false,
            }
        }
    }

    fn run_helper(
        action: Action,
        proof: Option<String>,
        start: Instant,
        lease: &mut File,
    ) -> Result<(&'static str, Option<String>), Child> {
        let (Some(dir), Some(script)) = (system_dir(), helper::script(action)) else {
            return Ok(("failed", None));
        };
        let prepare = action == Action::Prepare;
        let limit = if prepare { PREPARE_LIMIT } else { SEND_LIMIT };
        // Bound side effects even if a stalled child outlives a termination request.
        let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
            return Ok(("failed", None));
        };
        let deadline = Instant::now() + limit;
        // Embedded UTF-16 -Command avoids PowerShell 5.1 ANSI file decoding.
        let mut command = Command::new(dir.join(r"WindowsPowerShell\v1.0\powershell.exe"));
        command
            .current_dir(dir)
            .env_remove("APEX_VK_AUTO_AUTHORIZED")
            .env_remove("APEX_VK_TRUSTED_SUBJECTS")
            .env_remove("APEX_VK_TRUSTED_THUMBPRINTS")
            .env_remove("APEX_VK_SUPPORTED_VERSIONS")
            .env_remove("APEX_VK_PROOF")
            .env("APEX_LAUNCH_UNTIL", (now + limit).as_millis().to_string())
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &script])
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if CURRENT_VK_AUTO_POLICY.is_auto_enabled() && matches!(action, Action::Prepare | Action::Automatic) {
            command
                .env("APEX_VK_AUTO_AUTHORIZED", "1")
                .env("APEX_VK_TRUSTED_SUBJECTS", CURRENT_VK_AUTO_POLICY.trusted_publisher_subjects.join("\n"))
                .env("APEX_VK_TRUSTED_THUMBPRINTS", CURRENT_VK_AUTO_POLICY.trusted_publisher_thumbprints.join("\n"))
                .env("APEX_VK_SUPPORTED_VERSIONS", CURRENT_VK_AUTO_POLICY.supported_versions.join("\n"));
        }
        if action == Action::Automatic {
            let Some(value) = proof else { return Ok(("manual", None)) };
            command.env("APEX_VK_PROOF", value);
        }
        if start.elapsed() >= Duration::from_secs(2) || GATE.lock().unwrap().cancelled() {
            return Ok(("failed", None));
        }
        let Ok(mut child) = command.spawn() else {
            return Ok(("failed", None));
        };
        loop {
            let cancelled = GATE.lock().unwrap().cancelled();
            let timed_out = Instant::now() >= deadline;
            if !cancelled && !timed_out {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        let result = helper::outcome(action, status.code());
                        let proof = if result == "connected" && CURRENT_VK_AUTO_POLICY.is_auto_enabled() {
                            read_proof(&child)
                        } else {
                            None
                        };
                        return Ok((result, proof));
                    }
                    Ok(None) => {
                        handoff(&mut child, action, lease, UNIX_EPOCH + now + limit, deadline);
                        thread::sleep(Duration::from_millis(50));
                        continue;
                    }
                    Err(_) => {}
                }
            }
            if !stop(&mut child) {
                return Err(child);
            }
            let result = if !prepare { "uncertain" } else if timed_out { "timeout" } else { "failed" };
            return Ok((result, None));
        }
    }

    #[test]
    fn independent_handles_share_confirmation_exclusion_and_cooldown() {
        let now = SystemTime::now();
        let path = std::env::temp_dir().join(format!(
            "apex-launch-test-{}-{}.lock",
            std::process::id(),
            now.duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let mut gate = Gate::Idle;
        let start = Instant::now();
        gate.begin(Action::Options, "a".into(), start).unwrap();
        let file = acquire(&path, now).unwrap();
        gate.finish("options", Some((file, Permit::Direct)), start);
        assert_eq!(acquire(&path, now).unwrap_err(), "busy");
        let (mut lease, _) = gate.begin(Action::Direct, "a".into(), start).unwrap().unwrap();
        assert_eq!(acquire(&path, now).unwrap_err(), "busy");
        cooldown(&mut lease, now + COOLDOWN).unwrap();
        drop(lease);
        assert_eq!(acquire(&path, now).unwrap_err(), "recent");
        drop(acquire(&path, now + COOLDOWN).unwrap());
        fs::write(&path, b"bad").unwrap();
        assert_eq!(acquire(&path, now).unwrap_err(), "failed");
        assert_eq!(acquire(&path, now + Duration::from_secs(1)).unwrap_err(), "recent");
        drop(acquire(&path, now + COOLDOWN).unwrap());
        fs::remove_file(&path).unwrap();
    }

    #[test]
    fn held_lock_is_never_touched_and_future_clock_clamps_once() {
        let now = SystemTime::now();
        let path = std::env::temp_dir().join(format!(
            "apex-launch-clock-test-{}-{}.lock",
            std::process::id(),
            now.duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        let mut holder = acquire(&path, now).unwrap();
        cooldown(&mut holder, now + Duration::from_secs(3600)).unwrap();
        assert_eq!(acquire(&path, now).unwrap_err(), "busy");
        drop(holder);
        assert_eq!(acquire(&path, now).unwrap_err(), "recent");
        assert_eq!(acquire(&path, now + Duration::from_secs(44)).unwrap_err(), "recent");
        drop(acquire(&path, now + COOLDOWN).unwrap());
        fs::remove_file(&path).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::{
        gate::{Gate, Permit},
        helper,
        lockfile::{self, COOLDOWN, LAUNCHER_MAX_COOLDOWN, VK_MAX_COOLDOWN},
        policy::{VkAutoPolicy, CURRENT_VK_AUTO_POLICY},
        Action::*,
    };
    use std::{
        fs::{self, OpenOptions},
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
        time::{Duration, Instant, SystemTime, UNIX_EPOCH},
    };

    const AUTHORIZED_TEST_POLICY: VkAutoPolicy = VkAutoPolicy {
        official_authorization_verified: true,
        trusted_publisher_verified: true,
        windows_live_verified: true,
        trusted_publisher_subjects: &["CN=Test Verified Publisher"],
        trusted_publisher_thumbprints: &["0123456789ABCDEF0123456789ABCDEF01234567"],
        supported_versions: &["2.9.0.108"],
    };

    #[test]
    fn current_policy_fails_closed_without_authorization_and_publisher_evidence() {
        assert!(!CURRENT_VK_AUTO_POLICY.is_auto_enabled());
        assert!(CURRENT_VK_AUTO_POLICY.trusted_publisher_subjects.is_empty());
        assert!(CURRENT_VK_AUTO_POLICY.trusted_publisher_thumbprints.is_empty());
        assert!(CURRENT_VK_AUTO_POLICY.supported_versions.is_empty());

        let prep = helper::script(Prepare).unwrap();
        assert!(prep.contains("r5apex"));
        assert!(prep.contains("r5apex_dx12"));
        assert!(!prep.contains("VeryKuai"));
        assert!(!prep.contains("Start-Process"));
        assert!(!prep.contains("InvokePattern"));
        assert!(!prep.contains("steam://"));
        assert!(helper::script(Automatic).is_none());

        for action in [Direct, Confirmed] {
            let script = helper::script(action).unwrap();
            assert!(script.contains("steam://rungameid/1172470"));
            assert!(!script.contains("VeryKuai"));
            assert!(!script.contains("InvokePattern"));
        }

        assert_eq!(
            helper::sanitized_diagnostic(Prepare, "manual", &CURRENT_VK_AUTO_POLICY),
            ("prepare", "manual", "manual_only")
        );
    }

    #[test]
    fn partial_or_blank_policy_gates_always_fail_closed() {
        assert!(AUTHORIZED_TEST_POLICY.is_auto_enabled());
        let cases = [
            VkAutoPolicy { official_authorization_verified: false, ..AUTHORIZED_TEST_POLICY },
            VkAutoPolicy { trusted_publisher_verified: false, ..AUTHORIZED_TEST_POLICY },
            VkAutoPolicy { windows_live_verified: false, ..AUTHORIZED_TEST_POLICY },
            VkAutoPolicy { trusted_publisher_subjects: &[], ..AUTHORIZED_TEST_POLICY },
            VkAutoPolicy { trusted_publisher_thumbprints: &[], ..AUTHORIZED_TEST_POLICY },
            VkAutoPolicy { supported_versions: &[], ..AUTHORIZED_TEST_POLICY },
            VkAutoPolicy { trusted_publisher_subjects: &["   "], ..AUTHORIZED_TEST_POLICY },
        ];
        for policy in cases {
            assert!(!policy.is_auto_enabled());
            assert!(helper::script_for(Automatic, &policy).is_none());
            let prep = helper::script_for(Prepare, &policy).unwrap();
            assert!(!prep.contains("Start-Process"));
            assert!(!prep.contains("InvokePattern"));
        }
    }

    #[test]
    fn cancelled_work_never_yields_a_permit_or_releases_the_slot_early() {
        let now = Instant::now();
        let mut gate = Gate::Idle;
        gate.begin(Prepare, "a".into(), now).unwrap();
        gate.cancel("other");
        assert!(!gate.cancelled());
        gate.cancel("a");
        assert!(gate.cancelled());
        assert_eq!(gate.begin(Options, "b".into(), now).err(), Some("busy"));
        let late = Some((1, Permit::Automatic("old".into())));
        assert_eq!(gate.finish("connected", late, now), "cancelled");
        assert_eq!(gate.begin(Automatic, "a".into(), now).err(), Some("expired"));
        gate.begin(Prepare, "b".into(), now).unwrap();
        gate.finish("failed", None, now);
        assert!(gate.begin(Confirmed, "b".into(), now).is_err());
        assert!(gate.begin(Direct, "b".into(), now).is_err());
    }

    #[test]
    fn only_the_owner_can_consume_a_fresh_permit_or_confirm_a_recheck() {
        let now = Instant::now();
        let mut gate = Gate::Idle;
        gate.begin(Prepare, "a".into(), now).unwrap();
        gate.finish("connected", Some((42, Permit::Automatic("card".into()))), now);
        assert!(gate.begin(Automatic, "b".into(), now).is_err());
        assert!(gate.begin(Direct, "a".into(), now).is_err());
        let (lease, permit) = gate.begin(Automatic, "a".into(), now).unwrap().unwrap();
        assert!(matches!(permit, Permit::Automatic(value) if value == "card"));
        assert!(gate.begin(Automatic, "a".into(), now).is_err());
        gate.finish("manual", Some((lease, Permit::Manual)), now);
        assert!(gate.begin(Prepare, "b".into(), now).is_err());
        assert!(gate.begin(Confirmed, "b".into(), now).is_err());
        assert!(gate.begin(Automatic, "a".into(), now).is_err());
        let (lease, _) = gate.begin(Confirmed, "a".into(), now).unwrap().unwrap();
        assert_eq!(lease, 42);
        gate.cancel("a");
        assert_eq!(gate.finish("uncertain", None, now), "cancelled");
        assert!(gate.begin(Confirmed, "a".into(), now).is_err());
    }

    #[test]
    fn stale_and_dismissed_dialogs_cannot_send() {
        let now = Instant::now();
        let mut gate = Gate::Idle;
        for (start, permit, action, ttl) in [
            (Prepare, Permit::Automatic("proof".into()), Automatic, 4),
            (Prepare, Permit::Manual, Confirmed, 120),
            (Options, Permit::Direct, Direct, 120),
        ] {
            gate.begin(start, "a".into(), now).unwrap();
            gate.finish("pending", Some(((), permit)), now);
            let expired = now + Duration::from_secs(ttl);
            assert!(gate.begin(action, "a".into(), expired).is_err());
        }
        gate.begin(Options, "b".into(), now).unwrap();
        gate.finish("options", Some(((), Permit::Direct)), now);
        assert!(gate.begin(Confirmed, "b".into(), now).is_err());
        gate.cancel("b");
        assert!(gate.begin(Direct, "b".into(), now).is_err());
    }

    #[test]
    fn failure_codes_and_malformed_proof_never_authorize_steam() {
        assert_eq!(helper::parse_proof(b"Y2FyZA==\r\n").as_deref(), Some("Y2FyZA=="));
        for invalid in ["", "\r\n", "partial", "a\r\nb\r\n", "bad;code\r\n"] {
            assert!(helper::parse_proof(invalid.as_bytes()).is_none());
        }
        assert_eq!(helper::outcome(Prepare, None), "failed");
        assert_eq!(helper::outcome(Prepare, Some(30)), "failed");
        assert_eq!(helper::outcome(Automatic, Some(21)), "manual");
        assert_eq!(helper::outcome(Automatic, Some(22)), "manual");
        assert_eq!(helper::outcome(Automatic, Some(24)), "manual");
        assert_eq!(helper::outcome(Automatic, Some(20)), "running");
        assert_eq!(helper::outcome(Automatic, None), "uncertain");
        assert_eq!(helper::outcome(Automatic, Some(23)), "uncertain");
    }

    #[test]
    fn actual_ps51_commands_fit_create_process_and_separate_side_effects() {
        for action in [Prepare, Automatic, Direct, Confirmed] {
            let script = helper::script_for(action, &AUTHORIZED_TEST_POLICY).unwrap();
            // Reserve 512 WCHARs for path, flags, quoting and NUL, even on CRLF checkouts.
            assert!(script.encode_utf16().count() + 512 <= 32_767);
            assert_eq!(script.contains("steam://"), action != Prepare);
            assert_eq!(script.contains("$pattern.Invoke()"), action == Prepare);
            assert_eq!(script.contains("Start-Process -FilePath $launch"), action == Prepare);
            assert_eq!(script.contains("$final.Proof -cne $expected"), action == Automatic);
            if matches!(action, Prepare | Automatic) {
                assert!(script.contains("Get-AuthenticodeSignature"));
                assert!(script.contains("Assert-TrustedVk"));
            }
            if action == Prepare {
                let verify_pos = script.rfind("Assert-TrustedVk").unwrap();
                let start_pos = script.find("Start-Process -FilePath $launch").unwrap();
                assert!(verify_pos < start_pos);
            }
        }
    }

    fn temp_lock_path(tag: &str) -> PathBuf {
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "apex-launcher-offline-{tag}-{}-{n}.lock",
            std::process::id()
        ))
    }

    fn open_rw(path: &PathBuf) -> fs::File {
        OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path)
            .unwrap()
    }

    #[test]
    fn cooldown_normal_windows_are_not_shortened() {
        let path = temp_lock_path("normal");
        let base = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        let mut file = open_rw(&path);

        assert!(lockfile::check_locked(&mut file, base, LAUNCHER_MAX_COOLDOWN).is_ok());
        lockfile::write_cooldown(&mut file, base + COOLDOWN).unwrap();
        assert_eq!(lockfile::check_locked(&mut file, base, LAUNCHER_MAX_COOLDOWN), Err("recent"));
        assert_eq!(
            lockfile::check_locked(&mut file, base + Duration::from_millis(44_999), LAUNCHER_MAX_COOLDOWN),
            Err("recent")
        );
        assert!(lockfile::check_locked(&mut file, base + COOLDOWN, LAUNCHER_MAX_COOLDOWN).is_ok());

        // Legitimate handoff window (51s) and VK window (70s) must not be shortened.
        lockfile::write_cooldown(&mut file, base + LAUNCHER_MAX_COOLDOWN).unwrap();
        assert_eq!(
            lockfile::check_locked(&mut file, base + Duration::from_secs(50), LAUNCHER_MAX_COOLDOWN),
            Err("recent")
        );
        assert!(lockfile::check_locked(&mut file, base + LAUNCHER_MAX_COOLDOWN, LAUNCHER_MAX_COOLDOWN).is_ok());

        lockfile::write_cooldown(&mut file, base + VK_MAX_COOLDOWN).unwrap();
        assert_eq!(
            lockfile::check_locked(&mut file, base + Duration::from_secs(69), VK_MAX_COOLDOWN),
            Err("recent")
        );
        assert!(lockfile::check_locked(&mut file, base + VK_MAX_COOLDOWN, VK_MAX_COOLDOWN).is_ok());

        drop(file);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn future_clock_rollback_clamps_once_without_permanent_lockout_or_bypass() {
        let path = temp_lock_path("rollback");
        let base = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        let mut file = open_rw(&path);

        // Simulate a lock file written when the wall clock was 2 hours ahead.
        lockfile::write_cooldown(&mut file, base + Duration::from_secs(7200)).unwrap();
        assert_eq!(lockfile::check_locked(&mut file, base, LAUNCHER_MAX_COOLDOWN), Err("recent"));

        // Verify the on-disk timestamp was clamped once to base + 45s.
        let expected_until = (base + COOLDOWN).duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
        let raw = fs::read(&path).unwrap();
        assert_eq!(raw.len(), 8);
        assert_eq!(u64::from_le_bytes(raw.try_into().unwrap()), expected_until);

        // Subsequent retries inside the 45s window must not reset the timer.
        assert_eq!(
            lockfile::check_locked(&mut file, base + Duration::from_secs(10), LAUNCHER_MAX_COOLDOWN),
            Err("recent")
        );
        assert_eq!(
            lockfile::check_locked(&mut file, base + Duration::from_secs(44), LAUNCHER_MAX_COOLDOWN),
            Err("recent")
        );
        let raw_after_retry = fs::read(&path).unwrap();
        assert_eq!(u64::from_le_bytes(raw_after_retry.try_into().unwrap()), expected_until);

        // After the full 45s window, the launcher recovers instead of staying locked forever.
        assert!(lockfile::check_locked(&mut file, base + COOLDOWN, LAUNCHER_MAX_COOLDOWN).is_ok());

        // Extreme u64::MAX timestamp also clamps once and recovers after 45s.
        fs::write(&path, u64::MAX.to_le_bytes()).unwrap();
        assert_eq!(lockfile::check_locked(&mut file, base, LAUNCHER_MAX_COOLDOWN), Err("recent"));
        assert_eq!(
            lockfile::check_locked(&mut file, base + Duration::from_secs(44), LAUNCHER_MAX_COOLDOWN),
            Err("recent")
        );
        assert!(lockfile::check_locked(&mut file, base + COOLDOWN, LAUNCHER_MAX_COOLDOWN).is_ok());

        drop(file);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn abnormal_lockfile_length_blocks_consecutive_launches_and_recovers_after_cooldown() {
        let base = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        for (tag, payload) in [
            ("short-3", b"bad".as_slice()),
            ("short-7", b"1234567".as_slice()),
            ("long-16", b"0123456789abcdef".as_slice()),
        ] {
            let path = temp_lock_path(tag);
            fs::write(&path, payload).unwrap();
            let mut file = open_rw(&path);

            // First encounter fails explicitly and records a fail-safe 45s cooldown.
            assert_eq!(lockfile::check_locked(&mut file, base, LAUNCHER_MAX_COOLDOWN), Err("failed"));
            assert_eq!(fs::metadata(&path).unwrap().len(), 8);

            // Immediate retry and retries within 45s cannot bypass cooldown.
            assert_eq!(lockfile::check_locked(&mut file, base, LAUNCHER_MAX_COOLDOWN), Err("recent"));
            assert_eq!(
                lockfile::check_locked(&mut file, base + Duration::from_secs(44), LAUNCHER_MAX_COOLDOWN),
                Err("recent")
            );

            // Recovers cleanly once the full 45s cooldown has elapsed.
            assert!(lockfile::check_locked(&mut file, base + COOLDOWN, LAUNCHER_MAX_COOLDOWN).is_ok());

            drop(file);
            let _ = fs::remove_file(&path);
        }
    }

    #[test]
    fn write_cooldown_truncates_oversized_file_and_pre_epoch_fails_closed() {
        let path = temp_lock_path("truncate");
        let base = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        fs::write(&path, [0xAA; 24]).unwrap();
        let mut file = open_rw(&path);

        lockfile::write_cooldown(&mut file, base + COOLDOWN).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().len(), 8);
        assert_eq!(lockfile::check_locked(&mut file, base, LAUNCHER_MAX_COOLDOWN), Err("recent"));

        if let Some(before_epoch) = UNIX_EPOCH.checked_sub(Duration::from_secs(1)) {
            assert_eq!(lockfile::check_locked(&mut file, before_epoch, LAUNCHER_MAX_COOLDOWN), Err("failed"));
        }

        drop(file);
        let _ = fs::remove_file(&path);
    }
}

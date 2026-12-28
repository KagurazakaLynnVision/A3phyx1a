use serde::Deserialize;

#[derive(Clone, Copy, Deserialize, PartialEq)]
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
    use super::Action;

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
    pub fn script(action: Action) -> Option<String> {
        let (common, rest) = include_str!("apex_launcher.ps1").split_once("# Verification only")?;
        let (verify, prepare) = rest.split_once("# Preparation only")?;
        match action {
            Action::Prepare => Some(format!("{common}{prepare}")),
            Action::Automatic => Some(format!("{common}{verify}{STEAM}")),
            Action::Direct | Action::Confirmed => Some(STEAM.to_owned()),
            _ => None,
        }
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
}

#[cfg(windows)]
mod windows {
    use super::{gate::{Gate, Permit}, helper, Action};
    use std::{
        fs::{self, File, OpenOptions},
        io::{self, Read, Seek, Write},
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle, process::CommandExt},
        path::{Path, PathBuf},
        process::{Child, Command, Stdio},
        sync::Mutex,
        thread,
        time::{Duration, Instant, SystemTime, UNIX_EPOCH},
    };

    static GATE: Mutex<Gate<File>> = Mutex::new(Gate::Idle);
    const SEND_LIMIT: Duration = Duration::from_secs(6);
    const COOLDOWN: Duration = Duration::from_secs(45);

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
    fn acquire(path: &Path, now: SystemTime) -> Result<File, &'static str> {
        let mut file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .share_mode(0)
            .open(path)
            .map_err(|e| if e.raw_os_error() == Some(32) { "busy" } else { "failed" })?;
        match file.metadata().map_err(|_| "failed")?.len() {
            0 => {}
            8 => {
                let mut bytes = [0; 8];
                file.read_exact(&mut bytes).map_err(|_| "failed")?;
                let until = u64::from_le_bytes(bytes);
                if now.duration_since(UNIX_EPOCH).map_err(|_| "failed")?.as_millis() < until as u128 {
                    return Err("recent");
                }
            }
            _ => return Err("failed"),
        }
        Ok(file)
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
        let ms = until.duration_since(UNIX_EPOCH).map_err(io::Error::other)?.as_millis();
        file.rewind()?;
        file.write_all(&(ms as u64).to_le_bytes())?;
        file.sync_data()
    }

    // Only an actual InvokePattern request consults this file. Never clear it
    // on cleanup: VK can update its button after the helper or app has exited.
    fn reserve_vk(path: &Path, now: SystemTime, deadline: SystemTime) -> Result<(), &'static str> {
        let mut vk = acquire(path, now)?;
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
            "connected" => match proof {
                Some(value) => Permit::Automatic(value),
                None => return ("manual", Some((lease, Permit::Manual))),
            },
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
        let limit = if prepare { Duration::from_secs(25) } else { SEND_LIMIT };
        // Bound side effects even if a stalled child outlives a termination request.
        let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
            return Ok(("failed", None));
        };
        let deadline = Instant::now() + limit;
        // Embedded UTF-16 -Command avoids PowerShell 5.1 ANSI file decoding.
        let mut command = Command::new(dir.join(r"WindowsPowerShell\v1.0\powershell.exe"));
        command
            .current_dir(dir)
            .env("APEX_LAUNCH_UNTIL", (now + limit).as_millis().to_string())
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &script])
            .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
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
                        let proof = if result == "connected" { read_proof(&child) } else { None };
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
        fs::remove_file(path).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::{gate::{Gate, Permit}, helper, Action::*};
    use std::time::{Duration, Instant};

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
            let script = helper::script(action).unwrap();
            // Reserve 512 WCHARs for path, flags, quoting and NUL, even on CRLF checkouts.
            assert!(script.encode_utf16().count() + 512 <= 32_767);
            assert_eq!(script.contains("steam://"), action != Prepare);
            assert_eq!(script.contains("$pattern.Invoke()"), action == Prepare);
            assert_eq!(script.contains("Start-Process -FilePath $launch"), action == Prepare);
            assert_eq!(script.contains("$final.Proof -cne $expected"), action == Automatic);
        }
    }
}

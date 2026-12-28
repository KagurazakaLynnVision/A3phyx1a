#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Handle `--restore` (invoked by NSIS NSIS_HOOK_PREUNINSTALL) without launching GUI.
    if apex_studio_lib::maybe_run_cli_restore() {
        return;
    }
    apex_studio_lib::run()
}

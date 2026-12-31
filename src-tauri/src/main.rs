#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(feature = "product-host")]
    if !std::env::args_os().skip(1).eq([std::ffi::OsString::from("--product-host")]) {
        eprintln!("Internal QA requires --product-host alone.");
        std::process::exit(2);
    }

    #[cfg(not(feature = "product-host"))]
    // Handle `--restore` (invoked by NSIS NSIS_HOOK_PREUNINSTALL) without launching GUI.
    if let Some(code) = apex_studio_lib::maybe_run_cli_restore() {
        std::process::exit(code);
    }
    apex_studio_lib::run()
}

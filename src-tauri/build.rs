use std::{env, path::PathBuf, process::Command};

fn run(cmd: &mut Command) {
    let status = cmd.status().expect("Use an MSVC x64 developer prompt with Windows SDK 10.0.26100");
    assert!(status.success(), "{cmd:?} failed: {status}");
}

fn main() {
    let qa = env::var_os("CARGO_FEATURE_PRODUCT_HOST").is_some();
    let production = env::var_os("CARGO_FEATURE_WINDOWS_HOST_BACKDROP").is_some();
    assert!(!(qa && production), "Host features are mutually exclusive");
    if qa {
        assert_eq!(env::var("PROFILE").as_deref(), Ok("debug"), "Internal debug builds only");
        assert!(env::var_os("TAURI_CONFIG").is_none(), "Unexpected Tauri override");
        build_host("product-host", "qa_host", include_str!("product-host/config.json"));
    } else if production {
        // Direct Cargo builds use the same fixed patch as Tauri CLI --config.
        let config = include_str!("host-backdrop/config.json");
        if let Some(value) = env::var_os("TAURI_CONFIG") {
            let parse = |s: &str| serde_json::from_str::<serde_json::Value>(s).unwrap();
            assert!(parse(value.to_str().unwrap()) == parse(config), "Unexpected Tauri override");
        }
        build_host("windows-host-backdrop", "backdrop", config);
    } else {
        assert!(!env::var("TAURI_CONFIG").unwrap_or_default().contains("dist-windows-host-backdrop"),
                "Backdrop UI requires the windows-host-backdrop feature");
    }
    tauri_build::build()
}

fn build_host(mode: &str, lib_name: &str, patch: &str) {
    assert_eq!(env::var("TARGET").unwrap(), "x86_64-pc-windows-msvc");
    // Match tauri-build (ACL) and generate_context! (embedded UI and windows).
    let config = patch.lines().collect::<String>();
    env::set_var("TAURI_CONFIG", &config);
    println!("cargo:rustc-env=TAURI_CONFIG={config}");
    let dir = if mode == "product-host" { "product-host" } else { "host-backdrop" };
    println!("cargo:rerun-if-changed={dir}/config.json");
    println!("cargo:rerun-if-changed={dir}/host.cpp");
    println!("cargo:rerun-if-changed=host-backdrop/material.h");
    println!("cargo:rerun-if-changed=host-backdrop/blur.h");
    println!("cargo:rerun-if-changed=../dist-{mode}");
    let index = std::fs::read_to_string(format!("../dist-{mode}/index.html")).unwrap_or_default();
    let other = if mode == "product-host" { "data-windows-host-backdrop" } else { "data-product-host" };
    assert!(
        index.contains(&format!("<html data-{mode} ")) && !index.contains(other),
        "Build the matching UI first: npm run build -- --mode {mode}"
    );

    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let obj = out.join(format!("{lib_name}.obj"));
    let lib = out.join(format!("{lib_name}.lib"));
    let crt = if env::var("CARGO_CFG_TARGET_FEATURE").unwrap().split(',').any(|x| x == "crt-static") {
        "/MT"
    } else {
        "/MD"
    };
    println!("cargo:warning=HostBackdrop {mode}, native CRT {crt}");
    // C++/WinRT must use standard coroutines; recent MSVC rejects the experimental header.
    run(Command::new("cl.exe")
        .args(["/nologo", "/c", "/EHsc", "/std:c++20", "/Zc:__cplusplus", "/permissive-", "/utf-8",
               "/O2", "/W4", "/DUNICODE", "/D_UNICODE", crt])
        .arg(format!("/Fo{}", obj.display())).arg(format!("{dir}/host.cpp")));
    run(Command::new("lib.exe").arg("/nologo")
        .arg(format!("/OUT:{}", lib.display())).arg(obj));
    println!("cargo:rustc-link-search=native={}", out.display());
    println!("cargo:rustc-link-lib=static={lib_name}");
    for name in ["windowsapp", "CoreMessaging", "comctl32", "dwmapi", "d2d1", "dxguid", "ole32",
                 "user32", "advapi32", "runtimeobject"] {
        println!("cargo:rustc-link-lib={name}");
    }
}

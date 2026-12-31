@echo off
setlocal
rem Local candidate only. No dev server, launch, installer, signing or upload.
pushd "%~dp0.." || exit /b 1
set "CARGO_NET_OFFLINE=true"
set "npm_config_offline=true"
set "TARGET=x86_64-pc-windows-msvc"
set "OUT=src-tauri\target\windows-host-backdrop"
if defined TAURI_CONFIG goto failed
if /i not "%VSCMD_ARG_TGT_ARCH%"=="x64" goto failed
where cl.exe >nul || goto failed
where lib.exe >nul || goto failed
where cargo.exe >nul || goto failed
call node_modules\.bin\tsc.cmd --noEmit || goto failed
node --experimental-strip-types --test tests/hostBackdrop.test.ts tests/productHost.test.ts tests/nativeGlass.test.ts tests/systemRestore.test.ts tests/appleWindowCorners.test.ts tests/productHostInk.test.ts scripts/test_app_update.mjs || goto failed
call npm.cmd run build -- --mode windows-host-backdrop || goto failed
node scripts/check-host-backdrop.mjs || goto failed
set "ARGS=--locked --offline --manifest-path src-tauri\Cargo.toml --target %TARGET% --target-dir %OUT% --features windows-host-backdrop"
cargo test %ARGS% --lib --bins || goto failed
cargo build %ARGS% --release --bin apex-studio || goto failed
certutil -hashfile "%OUT%\%TARGET%\release\apex-studio.exe" SHA256 || goto failed
echo WINDOWS_HOST_BACKDROP_CANDIDATE_OK
popd
exit /b 0
:failed
echo WINDOWS_HOST_BACKDROP_CANDIDATE_FAILED
popd
exit /b 1

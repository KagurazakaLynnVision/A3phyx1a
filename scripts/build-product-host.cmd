@echo off
setlocal
rem Run in an existing VS 2022 x64 developer prompt, with Node and Cargo on PATH.
rem No installs, dev server, GUI launches, installer generation or uploads.
pushd "%~dp0.." || exit /b 1
set "CARGO_NET_OFFLINE=true"
set "CARGO_BUILD_JOBS=2"
set "npm_config_offline=true"
set "TARGET=x86_64-pc-windows-msvc"
set "OUT=src-tauri\target\product-host"
if defined TAURI_CONFIG goto failed
if not exist "node_modules\.bin\tsc.cmd" goto failed
where cl.exe >nul || goto failed
where lib.exe >nul || goto failed
where cargo.exe >nul || goto failed
echo SDK %WindowsSDKVersion%  target %VSCMD_ARG_TGT_ARCH%
call node_modules\.bin\tsc.cmd --noEmit || goto failed
node --experimental-strip-types --test tests/productHost.test.ts tests/nativeGlass.test.ts tests/systemRestore.test.ts || goto failed
call npm.cmd run build -- --mode product-host || goto failed
cargo build --manifest-path src-tauri\Cargo.toml --locked --offline --target %TARGET% --target-dir "%OUT%" --features product-host --bin apex-studio || goto failed
cargo test --manifest-path src-tauri\Cargo.toml --locked --offline --target %TARGET% --target-dir "%OUT%" --features product-host --lib --bins || goto failed
certutil -hashfile "%OUT%\%TARGET%\debug\apex-studio.exe" SHA256 || goto failed
echo PRODUCT_HOST_BUILD_TEST_OK
popd
exit /b 0
:failed
echo PRODUCT_HOST_BUILD_TEST_FAILED
popd
exit /b 1

"""Offline release policy for build-windows.yml. Requires Python 3.11+."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import tomllib
import zipfile

FORBIDDEN_DEFAULT_FEATURES = (
    "product-host",
    "windows-host-backdrop",
    "webdriver",
    "wdio",
    "devtools",
)
HOST_BACKDROP_CONFIG_PATH = Path("src-tauri/host-backdrop/config.json")
HOST_BACKDROP_DIST_INDEX = Path("dist-windows-host-backdrop/index.html")
REQUIRED_MANIFEST_KEYS = {
    "version",
    "pub_date",
    "notes",
    "download_url",
    "fallback_urls",
    "sha256",
    "min_required_version",
    "platforms",
}
REQUIRED_WINDOWS_PLATFORM_KEYS = {
    "url",
    "fallback_urls",
    "sha256",
    "signature",
}


def version_key(value):
    pattern = r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}"
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise SystemExit("Expected a strict X.Y.Z version")
    return tuple(map(int, value.split(".")))


def unique_keys(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise SystemExit("Duplicate keys in main manifest")
    return data


def reject_non_json_number(value):
    raise ValueError(f"Invalid JSON number: {value}")


def load_strict_json(raw_bytes):
    return json.loads(
        raw_bytes.decode("utf-8-sig"),
        object_pairs_hook=unique_keys,
        parse_constant=reject_non_json_number,
    )


def check_main_version():
    tag = os.environ["GITHUB_REF_NAME"]
    if not tag.startswith("v"):
        raise SystemExit("Expected a stable tag")
    candidate = version_key(tag[1:])
    result = subprocess.run(
        ["git", "cat-file", "blob", "refs/remotes/origin/main:presets/latest.json"],
        stdout=subprocess.PIPE,
    )
    if result.returncode != 0:
        raise SystemExit("Cannot read presets/latest.json from origin/main")
    try:
        manifest = load_strict_json(result.stdout)
    except ValueError as error:
        raise SystemExit("Invalid JSON in main manifest") from error
    if not isinstance(manifest, dict) or "version" not in manifest:
        raise SystemExit("Missing main manifest version")
    current = version_key(manifest["version"])
    if candidate == current:
        raise SystemExit("Version already published. Inspect the release and recover manually.")
    if candidate < current:
        raise SystemExit("Refusing to roll back the main manifest")


def application_version():
    package = json.loads(Path("package.json").read_bytes())["version"]
    tauri = json.loads(Path("src-tauri/tauri.conf.json").read_bytes())["version"]
    cargo = tomllib.loads(Path("src-tauri/Cargo.toml").read_text(encoding="utf-8"))["package"]["version"]
    endpoints = Path("src/config/endpoints.ts").read_text(encoding="utf-8")
    declarations = re.findall(
        r"""(?m)^[ \t]*export const APP_VERSION\s*=\s*(['"])([^'"\n]+)\1\s*;[ \t]*$""",
        endpoints,
    )
    if len(declarations) != 1 or not package == tauri == cargo == declarations[0][1]:
        raise SystemExit("Application versions are missing or inconsistent")
    version_key(package)
    return package


def check_host_backdrop_config(path=HOST_BACKDROP_CONFIG_PATH):
    """Validate the fixed production windows-host-backdrop Tauri override patch."""
    if not path.is_file():
        raise SystemExit(f"Missing host-backdrop config: {path}")
    cfg = load_strict_json(path.read_bytes())
    if not isinstance(cfg, dict) or set(cfg.keys()) != {"app", "build"}:
        raise SystemExit("host-backdrop config must contain only 'app' and 'build'")

    build = cfg["build"]
    if not isinstance(build, dict):
        raise SystemExit("host-backdrop build section must be an object")
    if build.get("frontendDist") != "../dist-windows-host-backdrop":
        raise SystemExit("host-backdrop frontendDist must be ../dist-windows-host-backdrop")
    if build.get("beforeBuildCommand") != "npm run build -- --mode windows-host-backdrop":
        raise SystemExit("host-backdrop beforeBuildCommand must match windows-host-backdrop mode")

    app = cfg["app"]
    if not isinstance(app, dict):
        raise SystemExit("host-backdrop app section must be an object")
    for forbidden in ("identifier", "productName", "version", "bundle"):
        if forbidden in app:
            raise SystemExit(f"host-backdrop config must not override {forbidden}")

    windows = app.get("windows")
    if not isinstance(windows, list) or not windows:
        raise SystemExit("host-backdrop config must declare app.windows")
    for win in windows:
        if not isinstance(win, dict):
            raise SystemExit("host-backdrop window entry must be an object")
        if win.get("devtools") is True:
            raise SystemExit("host-backdrop devtools must remain disabled")
        if win.get("noRedirectionBitmap") is not True:
            raise SystemExit("host-backdrop window must set noRedirectionBitmap: true")

    security = app.get("security")
    caps = security.get("capabilities") if isinstance(security, dict) else None
    if not isinstance(caps, list) or not caps:
        raise SystemExit("host-backdrop config must declare narrowed security.capabilities")
    caps_text = json.dumps(caps)
    if re.search(r"(?i)wdio|webdriver|allow-set-effects", caps_text):
        raise SystemExit("host-backdrop capability contains forbidden permission")


def check_host_feature(host_feature, check_dist=False):
    if host_feature == "product-host":
        raise SystemExit("QA host feature product-host is forbidden in releases")
    if host_feature == "none":
        return
    if host_feature != "windows-host-backdrop":
        raise SystemExit(f"Unsupported host feature: {host_feature}")
    cargo = tomllib.loads(Path("src-tauri/Cargo.toml").read_text(encoding="utf-8"))
    features = cargo.get("features", {})
    if "windows-host-backdrop" not in features:
        raise SystemExit("windows-host-backdrop feature is not declared in Cargo.toml")
    check_host_backdrop_config()
    if check_dist:
        if not HOST_BACKDROP_DIST_INDEX.is_file():
            raise SystemExit(f"Missing built host-backdrop UI: {HOST_BACKDROP_DIST_INDEX}")
        html = HOST_BACKDROP_DIST_INDEX.read_text(encoding="utf-8")
        if "data-windows-host-backdrop" not in html or "data-product-host" in html:
            raise SystemExit("Host-backdrop dist index.html marker mismatch")


def check_release_hygiene():
    """Fail closed before building/publishing: only the current audited defaults."""
    try:
        flags = json.loads(Path("feature-flags.json").read_bytes(), object_pairs_hook=unique_keys)
        required = {"displayColorFilter", "displayResolutionSwitch", "micGainAndApo", "systemTweaksAndRegistry"}
        if set(flags) != required or any(value is not False for value in flags.values()):
            raise SystemExit("Unverified system features must remain disabled")
        cargo = tomllib.loads(Path("src-tauri/Cargo.toml").read_text(encoding="utf-8"))
        features = cargo.get("features", {})
        seen, pending = set(), list(features.get("default", []))
        while pending:
            feature = pending.pop()
            if feature in seen:
                continue
            seen.add(feature)
            if any(bad in feature.lower() for bad in FORBIDDEN_DEFAULT_FEATURES):
                raise SystemExit("Forbidden default release feature")
            pending.extend(features.get(feature, []))
        if re.search(r"(?i)wdio|webdriver", Path("src-tauri/Cargo.toml").read_text(encoding="utf-8")):
            raise SystemExit("QA bridge must not be present in release manifest")
        tauri = json.loads(Path("src-tauri/tauri.conf.json").read_bytes(), object_pairs_hook=unique_keys)
        app = tauri.get("app", {})
        if any(w.get("devtools") is True for w in app.get("windows", [])):
            raise SystemExit("Devtools must remain disabled")
        if HOST_BACKDROP_CONFIG_PATH.exists():
            check_host_backdrop_config()
        caps = Path("src-tauri/capabilities")
        if any(re.search(r"(?i)wdio|webdriver", f.read_text(encoding="utf-8")) for f in caps.glob("*.json")):
            raise SystemExit("QA capability must not be present in release")
        endpoints = Path("src/config/endpoints.ts").read_text(encoding="utf-8")
        if len(re.findall(r"(?m)^\s*export const DEFAULT_SHARED_ALS_PROXY_URL\s*=\s*'';\s*$", endpoints)) != 1:
            raise SystemExit("Shared ALS proxy must default off")
        update_ts = Path("src/lib/appUpdate.ts").read_text(encoding="utf-8")
        update_rs = Path("src-tauri/src/updater.rs").read_text(encoding="utf-8")
        if not re.search(r"(?m)^export const AUTO_INSTALL_SIGNATURE_VERIFIED = false as const;$", update_ts) or not re.search(r"(?m)^const AUTO_INSTALL_SIGNATURE_VERIFIED: bool = false;$", update_rs):
            raise SystemExit("Unsigned automatic installation must remain disabled")
    except (OSError, ValueError, TypeError, KeyError, AttributeError) as error:
        raise SystemExit("Invalid or missing release hygiene configuration") from error


def release_channel(version, block_same_version_rc=False):
    event = os.environ["GITHUB_EVENT_NAME"]
    if event == "workflow_dispatch":
        return "internal"
    if event != "push" or os.environ["GITHUB_REF_TYPE"] != "tag":
        raise SystemExit("Expected a tag push or manual dispatch")

    sha = os.environ["GITHUB_SHA"]
    if not re.fullmatch(r"[a-f0-9]{40}", sha):
        raise SystemExit("Invalid event SHA")
    head = subprocess.check_output(["git", "rev-parse", "--verify", "HEAD"], text=True).strip()
    if head != sha:
        raise SystemExit("Checkout differs from the event commit")

    tag = os.environ["GITHUB_REF_NAME"]
    stable = f"v{version}"
    if tag == stable:
        if subprocess.run(["git", "merge-base", "--is-ancestor", head,
                           "refs/remotes/origin/main"]).returncode != 0:
            raise SystemExit("Release commit is outside origin/main or history is unavailable")
        return "stable"

    prefix = stable + "-"
    identifiers = tag.removeprefix(prefix).split(".")
    if not tag.startswith(prefix) or any(
        not re.fullmatch(r"[0-9A-Za-z-]+", part)
        or (part.isdigit() and len(part) > 1 and part.startswith("0"))
        for part in identifiers
    ):
        raise SystemExit("Tag must match the application version or a valid prerelease")
    return "internal" if block_same_version_rc else "prerelease"


def verify_manifest_update(manifest_path, tag, sha256, exe_name, allow_missing=False, expected_repo=None):
    """Verify safe manifest progression or idempotent same-version recovery."""
    if not tag.startswith("v"):
        raise SystemExit("Expected a stable tag starting with v")
    ver = tag[1:]
    candidate = version_key(ver)
    if not re.fullmatch(r"[0-9a-fA-F]{64}", sha256):
        raise SystemExit("Expected a 64-hex installer SHA-256")
    digest = sha256.lower()
    expected_exe = f"XiaoShuiGuaiLab_{ver}_x64-setup.exe"
    if exe_name != expected_exe:
        raise SystemExit(f"Installer name mismatch: expected {expected_exe}")

    path = Path(manifest_path)
    if not path.exists():
        if allow_missing:
            return ver, digest
        raise SystemExit("Existing manifest missing; pass --allow-missing-manifest only for initial bootstrap")
    try:
        existing = load_strict_json(path.read_bytes())
    except (OSError, ValueError) as error:
        raise SystemExit("Existing manifest is unreadable or invalid JSON") from error
    if not isinstance(existing, dict) or "version" not in existing:
        raise SystemExit("Existing manifest missing version")
    current = version_key(existing["version"])
    if candidate < current:
        raise SystemExit("Refusing to roll back manifest version")
    if candidate == current:
        missing = REQUIRED_MANIFEST_KEYS - set(existing.keys())
        if missing:
            raise SystemExit(f"Same-version manifest missing required keys: {sorted(missing)}")
        for key in ("pub_date", "notes", "download_url", "min_required_version"):
            val = existing.get(key)
            if not isinstance(val, str) or not val.strip():
                raise SystemExit(f"Same-version manifest has empty or invalid field: {key}")
        if existing.get("fallback_urls") != []:
            raise SystemExit("Same-version manifest must keep fallback_urls empty")
        platforms = existing.get("platforms")
        win = platforms.get("windows-x86_64") if isinstance(platforms, dict) else None
        if not isinstance(win, dict) or not REQUIRED_WINDOWS_PLATFORM_KEYS.issubset(win.keys()):
            raise SystemExit("Same-version manifest missing required platforms.windows-x86_64 fields")
        if win.get("fallback_urls") != []:
            raise SystemExit("Same-version manifest must keep platforms.windows-x86_64.fallback_urls empty")
        if win.get("signature") != "":
            raise SystemExit("Same-version manifest must keep unsigned signature empty")
        top_sha = str(existing.get("sha256", "")).lower()
        win_sha = str(win.get("sha256", "")).lower()
        if top_sha != digest or win_sha != digest:
            raise SystemExit("Same-version manifest SHA-256 conflict; manual recovery required")
        download_url = existing["download_url"]
        win_url = win.get("url")
        expected_suffix = f"/releases/download/{tag}/{exe_name}"
        if (
            download_url != win_url
            or not isinstance(win_url, str)
            or not download_url.startswith("https://github.com/")
            or not download_url.endswith(expected_suffix)
        ):
            raise SystemExit("Same-version manifest URL mismatch")
        if expected_repo and download_url != f"https://github.com/{expected_repo}{expected_suffix}":
            raise SystemExit("Same-version manifest repository URL mismatch")
        return ver, digest
    return ver, digest


def write_manifest_atomic(manifest_path, tag, sha256, repo, exe_name, pub_date, allow_missing=False):
    """Atomically write presets/latest.json with manual-install-only unsigned policy."""
    ver, digest = verify_manifest_update(
        manifest_path, tag, sha256, exe_name, allow_missing=allow_missing, expected_repo=repo
    )
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise SystemExit("Invalid repository slug")
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", pub_date):
        raise SystemExit("Expected UTC ISO-8601 pub_date (YYYY-MM-DDTHH:MM:SSZ)")

    direct_url = f"https://github.com/{repo}/releases/download/{tag}/{exe_name}"
    manifest = {
        "version": ver,
        "pub_date": pub_date,
        "notes": f"小水怪实验室 {tag}：请前往 GitHub 官方发布页手动下载安装包。签名尚未启用。",
        "download_url": direct_url,
        "fallback_urls": [],
        "sha256": digest,
        "min_required_version": "0.1.0",
        "platforms": {
            "windows-x86_64": {
                "url": direct_url,
                "fallback_urls": [],
                "sha256": digest,
                "signature": "",
            }
        },
    }
    payload = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    target = Path(manifest_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{target.name}.tmp.", dir=str(target.parent))
    try:
        with os.fdopen(fd, "wb") as tmp_file:
            tmp_file.write(payload)
            tmp_file.flush()
            os.fsync(tmp_file.fileno())
        os.replace(tmp_name, target)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def stage_npi(verified_zip):
    """Stage only the approved members of the exact bytes that passed the ZIP gate."""
    exe = "nvidiaProfileInspector.exe"
    with zipfile.ZipFile(io.BytesIO(verified_zip)) as archive:
        files = {}
        for entry in archive.infolist():
            name = entry.filename.replace("\\", "/").split("/")[-1].lower()
            if entry.is_dir():
                continue
            if name == exe.lower():
                name = exe
            elif name == "reference.xml":
                name = "Reference.xml"
            elif name == "nvidiaprofileinspector.exe.config":
                name = "nvidiaProfileInspector.exe.config"
            elif not re.fullmatch(r"license(?:\.(?:txt|md))?", name):
                continue
            if name in files:
                raise SystemExit(f"Ambiguous NPI archive member: {name}")
            files[name] = archive.read(entry)
    if not files.get(exe):
        raise SystemExit("Missing or empty nvidiaProfileInspector.exe")
    tools = Path("src-tauri/resources/tools")
    tools.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        with (tools / name).open("xb") as dest:
            dest.write(data)
    digest = hashlib.sha256(files[exe]).hexdigest()
    with Path(os.environ["GITHUB_ENV"]).open("a", encoding="utf-8") as output:
        print(f"NPI_EXE_SHA256={digest}", file=output)


def main():
    parser = argparse.ArgumentParser()
    checks = parser.add_mutually_exclusive_group()
    checks.add_argument("--verify-zip", type=Path)
    checks.add_argument("--check-main", action="store_true")
    checks.add_argument("--check-host-only", action="store_true")
    checks.add_argument("--verify-manifest-update", type=Path)
    checks.add_argument("--write-manifest-atomic", type=Path)
    parser.add_argument("--stage-npi", action="store_true")
    parser.add_argument("--host-feature", default="none")
    parser.add_argument("--check-dist", action="store_true")
    parser.add_argument("--block-same-version-rc", action="store_true")
    parser.add_argument("--allow-missing-manifest", action="store_true")
    parser.add_argument("--tag")
    parser.add_argument("--sha256")
    parser.add_argument("--exe-name")
    parser.add_argument("--repo")
    parser.add_argument("--pub-date")
    args = parser.parse_args()

    if args.stage_npi and not args.verify_zip:
        raise SystemExit("--stage-npi requires --verify-zip")
    if args.check_host_only:
        check_release_hygiene()
        check_host_feature(args.host_feature, check_dist=args.check_dist)
        return
    pin = os.environ.get("NPI_SHA256", "")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", pin):
        raise SystemExit("Set the independently verified nvidiaProfileInspector v3.0.2.1 ZIP SHA-256")
    if args.check_main:
        check_main_version()
        return
    if args.verify_manifest_update:
        if not all((args.tag, args.sha256, args.exe_name)):
            raise SystemExit("--verify-manifest-update requires --tag, --sha256, --exe-name")
        verify_manifest_update(
            args.verify_manifest_update,
            args.tag,
            args.sha256,
            args.exe_name,
            allow_missing=args.allow_missing_manifest,
            expected_repo=args.repo,
        )
        return
    if args.write_manifest_atomic:
        if not all((args.tag, args.sha256, args.repo, args.exe_name, args.pub_date)):
            raise SystemExit("--write-manifest-atomic requires --tag, --sha256, --repo, --exe-name, --pub-date")
        write_manifest_atomic(
            args.write_manifest_atomic,
            args.tag,
            args.sha256,
            args.repo,
            args.exe_name,
            args.pub_date,
            allow_missing=args.allow_missing_manifest,
        )
        return
    if args.verify_zip:
        archive = args.verify_zip.read_bytes()
        if hashlib.sha256(archive).hexdigest() != pin.lower():
            raise SystemExit("nvidiaProfileInspector ZIP SHA-256 mismatch")
        if args.stage_npi:
            stage_npi(archive)
        return

    check_release_hygiene()
    check_host_feature(args.host_feature, check_dist=args.check_dist)
    channel = release_channel(application_version(), block_same_version_rc=args.block_same_version_rc)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as output:
        print(f"channel={channel}", file=output)


if __name__ == "__main__":
    main()

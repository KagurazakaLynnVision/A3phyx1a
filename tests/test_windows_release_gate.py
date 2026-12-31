import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
GATE = ROOT / "scripts/windows_release_gate.py"
VERSION = "0.1.25"
FILES = {
    "package.json": '{"version":"0.1.25"}',
    "src-tauri/tauri.conf.json": '{"version":"0.1.25"}',
    "src-tauri/Cargo.toml": '[package]\nversion = "0.1.25"\n[dependencies]\nfoo = "1"',
    "src/config/endpoints.ts": "export const APP_VERSION = '0.1.25';\nexport const DEFAULT_SHARED_ALS_PROXY_URL = '';\n",
}


HYGIENE_FILES = {
    "feature-flags.json": '{"displayColorFilter":false,"displayResolutionSwitch":false,"micGainAndApo":false,"systemTweaksAndRegistry":false}',
    "src/lib/appUpdate.ts": "export const AUTO_INSTALL_SIGNATURE_VERIFIED = false as const;\n",
    "src-tauri/src/updater.rs": "const AUTO_INSTALL_SIGNATURE_VERIFIED: bool = false;\n",
    "src-tauri/capabilities/default.json": '{}',
}


class WorkflowTests(unittest.TestCase):
    def test_python_and_concurrency(self):
        workflow = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        build, publish = workflow.split("\n  publish:\n")
        for job in (build, publish):
            with self.subTest(job=job.splitlines()[0]):
                self.assertRegex(job, r"actions/setup-python@v5\s+with:\s+python-version: '3\.12'")
                self.assertLess(job.index("actions/setup-python"), job.index("python scripts/windows_release_gate.py"))
        self.assertIn("concurrency:", publish)
        self.assertIn("group: windows-release-${{ needs.build-windows.outputs.channel == 'stable' && 'stable' || github.run_id }}", publish)
        self.assertIn("cancel-in-progress: false", publish)

    def test_stable_gate_order(self):
        workflow = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        before, after = workflow.split("uses: softprops/action-gh-release@v2")
        check = "python scripts/windows_release_gate.py --check-main"
        for section in (before, after):
            self.assertIn(check, section)
            fetch = "git fetch origin '+refs/heads/main:refs/remotes/origin/main'"
            self.assertLess(section.index(fetch), section.index("git merge-base --is-ancestor"))
            self.assertLess(section.index("git merge-base --is-ancestor"), section.index(check))
            self.assertRegex(section, re.escape(check) + r"\s+if \(\$LASTEXITCODE -ne 0\) \{ throw")
        self.assertLess(before.index("environment: windows-release"), before.index(check))
        self.assertLess(before.index("if ('${{ needs.build-windows.outputs.channel }}' -eq 'stable')"), before.index(check))
        self.assertLess(after.index(check), after.index("git checkout -B main refs/remotes/origin/main"), "Use the approved tag gate code before switching to a moving main checkout")
        self.assertLess(after.index(check), after.index("Set-Content -Path $manifestPath"))

    def test_manual_install_notes(self):
        workflow = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        notes = next(line for line in workflow.splitlines() if "notes =" in line)
        self.assertIn("官方发布页", notes)
        self.assertIn("手动下载", notes)
        self.assertIn("签名尚未启用", notes)
        self.assertNotIn("静默", notes)
        self.assertIn('signature = ""', workflow)

    def test_publication_conditions(self):
        workflow = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        self.assertEqual(workflow.count("\n  publish:\n"), 1)
        build, publish = workflow.split("\n  publish:\n")
        self.assertNotIn("contents: write", build)
        self.assertNotIn("action-gh-release", build)
        self.assertIn("ApexStudio-Windows-Internal", build)
        self.assertIn("needs: build-windows", publish)
        self.assertIn("environment: windows-release", publish)
        self.assertIn("github.event_name == 'push' && github.ref_type == 'tag'", publish)
        self.assertIn("make_latest: ${{ needs.build-windows.outputs.channel == 'stable' && 'true' || 'false' }}", publish)
        self.assertIn("prerelease: ${{ needs.build-windows.outputs.channel == 'prerelease' }}", publish)
        self.assertIn("if: needs.build-windows.outputs.channel == 'stable'", publish)
        self.assertRegex(publish, r"git push origin main\s+if \(\$LASTEXITCODE -ne 0\) \{ throw")

    def test_windows_ci_and_build_wiring_contract(self):
        ci = (ROOT / ".github/workflows/windows-ci.yml").read_text(encoding="utf-8")
        self.assertIn("contents: read", ci)
        self.assertNotIn("contents: write", ci)
        self.assertNotIn("action-gh-release", ci)
        self.assertRegex(ci, r"actions/setup-python@v5\s+with:\s+python-version: '3\.12'")
        self.assertIn("npm run build -- --mode windows-host-backdrop", ci)
        self.assertIn("--check-host-only --host-feature windows-host-backdrop --check-dist", ci)
        self.assertIn("cargo check --locked --manifest-path src-tauri/Cargo.toml --features windows-host-backdrop", ci)
        self.assertIn("python -B -m unittest discover -s tests -p test_windows_release_gate.py", ci)

        build_wf = (ROOT / ".github/workflows/build-windows.yml").read_text(encoding="utf-8")
        build, publish = build_wf.split("\n  publish:\n")
        self.assertIn("--host-feature windows-host-backdrop --block-same-version-rc", build)
        self.assertIn("npm run build -- --mode windows-host-backdrop", build)
        self.assertIn("--check-host-only --host-feature windows-host-backdrop --check-dist", build)
        self.assertIn("--features windows-host-backdrop --config src-tauri/host-backdrop/config.json", build)
        self.assertIn("WINDOWS_RELEASE_ENABLED", publish)


class ReleaseGateTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = {
            "PATH": os.environ["PATH"],
            "SYSTEMROOT": os.environ.get("SYSTEMROOT", ""),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GITHUB_OUTPUT": str(self.root / "output"),
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_REF_TYPE": "tag",
            "GITHUB_REF_NAME": "v" + VERSION,
            "NPI_SHA256": hashlib.sha256(b"offline fixture").hexdigest(),
        }
        for name, data in {**FILES, **HYGIENE_FILES}.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(data, encoding="utf-8")
        self.git("init", "--quiet", "--template=")
        tree = self.git("mktree")

        self.head = self.object_id(tree)
        self.tip = self.object_id(tree, self.head)
        self.other = self.object_id(tree, self.tip)
        self.git("update-ref", "--no-deref", "HEAD", self.head)
        self.git("update-ref", "refs/remotes/origin/main", self.tip)
        self.env["GITHUB_SHA"] = self.head

    def object_id(self, tree, parent=None):
        identity = "Fixture <test@example.invalid> 1700000000 +0000"
        parent_line = f"parent {parent}\n" if parent else ""
        data = f"tree {tree}\n{parent_line}author {identity}\ncommitter {identity}\n\nfixture\n"
        return self.git("hash-object", "-t", "commit", "-w", "--stdin", data=data)

    def main_manifest(self, data):
        blob = self.git("hash-object", "-w", "--stdin", data=data)
        presets = self.git("mktree", data=f"100644 blob {blob}\tlatest.json\n")
        tree = self.git("mktree", data=f"040000 tree {presets}\tpresets\n")
        self.git("update-ref", "refs/remotes/origin/main", self.object_id(tree, self.tip))

    def test_main_version_order(self):
        self.gate("stable")
        for current, expected in (("0.1.9", ""), ("0.1.25", None), ("0.1.26", None),
                                  ("0.2.0", None), ("1.0.0", None)):
            with self.subTest(current=current):
                self.main_manifest('{"version":"' + current + '"}')
                self.gate(expected, "--check-main")
        self.gate("", "--check-main", GITHUB_REF_NAME="v1.0.1")
        self.gate(None, "--check-main", GITHUB_REF_NAME="v1.0.1-rc.1")

    def test_missing_or_bad_main_manifest(self):
        self.gate(None, "--check-main")
        for data in ("", "{", "null", "[]", "{}", '{"version":null}', '{"version":25}',
                     '{"version":"0.1"}', '{"version":"0.1.01"}', '{"version":"0.1.2-rc"}',
                     '{"version":"0.1.2","version":"0.1.3"}', '{"version":"0.1.2","extra":NaN}'):
            with self.subTest(data=data):
                self.main_manifest(data)
                self.gate(None, "--check-main")
        self.git("update-ref", "-d", "refs/remotes/origin/main")
        self.gate(None, "--check-main")

    def test_recheck_after_main_advances(self):
        self.main_manifest('{"version":"0.1.23"}')
        self.gate("", "--check-main")
        self.main_manifest('{"version":"0.1.30"}')
        self.gate(None, "--check-main")

    def git(self, *args, data=""):
        # Raw Git object formats require literal LF bytes; text-mode stdin
        # rewrites LF to CRLF on Windows and corrupts commit/tree fixtures.
        result = subprocess.run(["git", *args], cwd=self.root, env=self.env,
                                input=data.encode("utf-8"), capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8", errors="replace"))
        return result.stdout.decode("utf-8").strip()

    def gate(self, expected, *args, **env):
        output = Path(self.env["GITHUB_OUTPUT"])
        output.write_text("")
        result = subprocess.run([sys.executable, "-B", str(GATE), *args],
                                cwd=self.root, env={**self.env, **env}, capture_output=True)
        message = result.stderr.decode(errors="replace")
        self.assertEqual(result.returncode, 1 if expected is None else 0, message)
        self.assertEqual(output.read_text().strip(), f"channel={expected}" if expected else "")

    def test_release_hygiene_rejects_unsafe_mutations(self):
        import json
        mutations = {
            "feature-flags.json": '{"displayColorFilter":true,"displayResolutionSwitch":false,"micGainAndApo":false,"systemTweaksAndRegistry":false}',
            "src-tauri/Cargo.toml": FILES["src-tauri/Cargo.toml"] + '\n[features]\ndefault = ["alias"]\nalias = ["product-host"]\n',
            "src-tauri/tauri.conf.json": json.dumps({"version": VERSION, "app": {"windows": [{"devtools": True}]}}),
            "src-tauri/capabilities/default.json": '{"permissions":["wdio:default"]}',
            "src/config/endpoints.ts": FILES["src/config/endpoints.ts"].replace("= '';", "= 'https://example.invalid';"),
            "src/lib/appUpdate.ts": "export const AUTO_INSTALL_SIGNATURE_VERIFIED = true as const;",
            "src-tauri/src/updater.rs": "const AUTO_INSTALL_SIGNATURE_VERIFIED: bool = true;",
        }
        for name, invalid in mutations.items():
            with self.subTest(name=name):
                path = self.root / name
                prior = path.read_text()
                path.write_text(invalid)
                self.gate(None)
                path.write_text(prior)
                self.gate("stable")

    def test_four_versions(self):
        for name, data in FILES.items():
            with self.subTest(name=name):
                path = self.root / name
                path.write_text(data.replace(VERSION, "0.1.26"))
                self.gate(None)
                path.write_text(data)
        self.gate("stable")

    def test_missing_and_ambiguous_version(self):
        path = self.root / "src/config/endpoints.ts"
        for data in ("", "// " + FILES["src/config/endpoints.ts"], FILES["src/config/endpoints.ts"] * 2):
            path.write_text(data)
            self.gate(None)

    def test_tags(self):
        for tag in ("v0.1.26", "v0.1.26-rc.1", "v0.1.25foo", "v0.1.25-", "v0.1.25-rc..1",
                    "v0.1.25+build", "V0.1.25", "v0.1.025", "v0.1.25-rc.01"):
            with self.subTest(tag=tag):
                self.gate(None, GITHUB_REF_NAME=tag)
        self.gate("stable")
        self.gate("prerelease", GITHUB_REF_NAME="v0.1.25-rc.1")
        self.gate("prerelease", GITHUB_REF_NAME="v0.1.25-beta-2")

    def test_history(self):
        self.gate("stable")
        self.git("update-ref", "--no-deref", "HEAD", self.tip)
        self.gate("stable", GITHUB_SHA=self.tip)
        self.gate(None, GITHUB_SHA=self.head)
        self.git("update-ref", "--no-deref", "HEAD", self.other)
        self.gate(None, GITHUB_SHA=self.other)
        self.gate("prerelease", GITHUB_SHA=self.other, GITHUB_REF_NAME="v0.1.25-rc.1")
        self.git("update-ref", "-d", "refs/remotes/origin/main")
        self.gate(None, GITHUB_SHA=self.other)

    def test_dispatch(self):
        for ref in ("tag", "branch"):
            self.gate("internal", GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF_TYPE=ref)
        self.gate(None, GITHUB_REF_TYPE="branch")
        self.gate(None, GITHUB_EVENT_NAME="pull_request")

    def test_pin_and_bytes(self):
        self.env.pop("NPI_SHA256")
        self.gate(None)
        for pin in ("", "a" * 63, "g" * 64, "a" * 64 + " "):
            self.gate(None, NPI_SHA256=pin)
        self.env["NPI_SHA256"] = hashlib.sha256(b"offline fixture").hexdigest().upper()
        self.gate("stable")
        path = self.root / "sample.zip"
        path.write_bytes(b"offline fixture")
        self.gate("", "--verify-zip", str(path))
        path.write_bytes(b"tampered")
        self.gate(None, "--verify-zip", str(path))

    def test_npi_build_pin_is_for_the_unique_verified_member(self):
        archive = self.root / "sample.zip"
        output = self.root / "env"
        name = "nvidiaProfileInspector.exe"
        fake = b"x" * 20_001
        tools = self.root / "src-tauri/resources/tools"
        self.env["GITHUB_ENV"] = str(output)
        args = ("--verify-zip", str(archive), "--stage-npi")
        for members in ([], [name, "other/" + name.upper()], ["bin/" + name]):
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr("bin/Reference.xml", b"fixture")
                z.writestr("bin/nvidiaProfileInspector.exe.config", b"<configuration/>")
                z.writestr("bin/nvidiaProfileInspector.pdb", b"ignored")
                z.writestr("unrelated.exe", b"ignored")
                for member in members:
                    z.writestr(member, fake)
            self.gate(None, *args, NPI_SHA256=hashlib.sha256(b"wrong").hexdigest())
            self.env["NPI_SHA256"] = hashlib.sha256(archive.read_bytes()).hexdigest()
            if len(members) != 1:
                self.gate(None, *args)
            self.assertFalse(output.exists())
            self.assertFalse(tools.exists())
        self.gate("", *args)
        self.assertEqual(output.read_text().strip(), f"NPI_EXE_SHA256={hashlib.sha256(fake).hexdigest()}")
        self.assertEqual((tools / name).read_bytes(), fake)
        self.assertEqual((tools / "Reference.xml").read_bytes(), b"fixture")
        self.assertEqual((tools / "nvidiaProfileInspector.exe.config").read_bytes(), b"<configuration/>")
        self.assertFalse((tools / "nvidiaProfileInspector.pdb").exists())
        self.assertFalse((tools / "unrelated.exe").exists())


class ReleaseContractP1Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.env = {
            "PATH": os.environ["PATH"],
            "SYSTEMROOT": os.environ.get("SYSTEMROOT", ""),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GITHUB_OUTPUT": str(self.root / "output"),
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_REF_TYPE": "tag",
            "GITHUB_REF_NAME": "v" + VERSION,
            "NPI_SHA256": hashlib.sha256(b"offline fixture").hexdigest(),
        }
        self.valid_host_config = (
            '{"build":{"devUrl":null,"beforeDevCommand":null,'
            '"beforeBuildCommand":"npm run build -- --mode windows-host-backdrop",'
            '"frontendDist":"../dist-windows-host-backdrop"},'
            '"app":{"windows":[{"label":"main","url":"index.html","noRedirectionBitmap":true,"devtools":false}],'
            '"security":{"capabilities":[{"identifier":"backdrop-main","windows":["main"],'
            '"permissions":["core:default","core:window:default"]}]}}}'
        )
        cargo = (
            '[package]\nversion = "0.1.25"\n'
            '[features]\nproduct-host = ["tauri/custom-protocol"]\n'
            'windows-host-backdrop = ["tauri/custom-protocol"]\n'
        )
        for name, data in {**FILES, **HYGIENE_FILES, "src-tauri/Cargo.toml": cargo}.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(data, encoding="utf-8")
        host_cfg = self.root / "src-tauri/host-backdrop/config.json"
        host_cfg.parent.mkdir(parents=True, exist_ok=True)
        host_cfg.write_text(self.valid_host_config, encoding="utf-8")
        self.git("init", "--quiet", "--template=")
        tree = self.git("mktree")
        self.head = self.object_id(tree)
        self.git("update-ref", "--no-deref", "HEAD", self.head)
        self.git("update-ref", "refs/remotes/origin/main", self.head)
        self.env["GITHUB_SHA"] = self.head

    def object_id(self, tree):
        identity = "Fixture <test@example.invalid> 1700000000 +0000"
        data = f"tree {tree}\nauthor {identity}\ncommitter {identity}\n\nfixture\n"
        return self.git("hash-object", "-t", "commit", "-w", "--stdin", data=data)

    def git(self, *args, data=""):
        # Raw Git fixture objects must retain LF bytes on Windows.
        result = subprocess.run(["git", *args], cwd=self.root, env=self.env,
                                input=data.encode("utf-8"), capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr.decode("utf-8", errors="replace"))
        return result.stdout.decode("utf-8").strip()

    def gate(self, expected, *args, **env):
        output = Path(self.env["GITHUB_OUTPUT"])
        output.write_text("")
        result = subprocess.run([sys.executable, "-B", str(GATE), *args],
                                cwd=self.root, env={**self.env, **env}, capture_output=True)
        message = result.stderr.decode(errors="replace")
        self.assertEqual(result.returncode, 1 if expected is None else 0, message)
        self.assertEqual(output.read_text().strip(), f"channel={expected}" if expected else "")

    def test_windows_host_backdrop_forbidden_in_default_features(self):
        cargo = self.root / "src-tauri/Cargo.toml"
        original = cargo.read_text(encoding="utf-8")
        for default_line in ('default = ["windows-host-backdrop"]', 'default = ["alias"]\nalias = ["windows-host-backdrop"]'):
            with self.subTest(default_line=default_line):
                cargo.write_text(original.replace("[features]\n", f"[features]\n{default_line}\n"), encoding="utf-8")
                self.gate(None)
        cargo.write_text(original, encoding="utf-8")
        self.gate("stable")

    def test_host_backdrop_config_validation_rejects_bad_overrides(self):
        import json
        cfg_path = self.root / "src-tauri/host-backdrop/config.json"
        base = json.loads(self.valid_host_config)
        mutations = []

        m = json.loads(self.valid_host_config); m["identifier"] = "evil.id"; mutations.append(("top_id", m))
        m = json.loads(self.valid_host_config); m["bundle"] = {}; mutations.append(("top_bundle", m))
        m = json.loads(self.valid_host_config); m["app"]["identifier"] = "evil.id"; mutations.append(("app_id", m))
        m = json.loads(self.valid_host_config); m["build"]["frontendDist"] = "../dist"; mutations.append(("dist", m))
        m = json.loads(self.valid_host_config); m["build"]["beforeBuildCommand"] = "npm run build"; mutations.append(("cmd", m))
        m = json.loads(self.valid_host_config); m["app"]["windows"][0]["devtools"] = True; mutations.append(("devtools", m))
        m = json.loads(self.valid_host_config); m["app"]["windows"][0]["noRedirectionBitmap"] = False; mutations.append(("no_redir", m))
        m = json.loads(self.valid_host_config); m["app"]["security"]["capabilities"][0]["permissions"].append("core:window:allow-set-effects"); mutations.append(("set_effects", m))
        m = json.loads(self.valid_host_config); m["app"]["security"]["capabilities"][0]["permissions"].append("wdio:default"); mutations.append(("wdio", m))

        for label, payload in mutations:
            with self.subTest(label=label):
                cfg_path.write_text(json.dumps(payload), encoding="utf-8")
                self.gate(None, "--host-feature", "windows-host-backdrop")
        cfg_path.write_text(json.dumps(base), encoding="utf-8")
        self.gate("stable", "--host-feature", "windows-host-backdrop")

    def test_explicit_host_feature_and_dist_marker(self):
        # QA host feature is unconditionally blocked from release gate.
        self.gate(None, "--host-feature", "product-host")
        # Valid windows-host-backdrop feature passes without --check-dist.
        self.gate("stable", "--host-feature", "windows-host-backdrop")
        # With --check-dist, missing or wrong marker must fail closed.
        self.gate(None, "--host-feature", "windows-host-backdrop", "--check-dist")
        dist_index = self.root / "dist-windows-host-backdrop/index.html"
        dist_index.parent.mkdir(parents=True, exist_ok=True)
        dist_index.write_text("<html><head></head><body></body></html>", encoding="utf-8")
        self.gate(None, "--host-feature", "windows-host-backdrop", "--check-dist")
        dist_index.write_text('<html data-windows-host-backdrop data-product-host lang="zh"></html>', encoding="utf-8")
        self.gate(None, "--host-feature", "windows-host-backdrop", "--check-dist")
        dist_index.write_text('<html data-windows-host-backdrop lang="zh"></html>', encoding="utf-8")
        self.gate("stable", "--host-feature", "windows-host-backdrop", "--check-dist")

    def test_block_same_version_rc_routes_to_internal_artifact(self):
        # Existing default behavior remains backwards compatible unless flag is set.
        self.gate("prerelease", GITHUB_REF_NAME="v0.1.25-rc.1")
        # With --block-same-version-rc, same-version RC is downgraded to internal artifact (no public prerelease).
        self.gate("internal", "--block-same-version-rc", GITHUB_REF_NAME="v0.1.25-rc.1")
        self.gate("internal", "--block-same-version-rc", GITHUB_REF_NAME="v0.1.25-beta.2")
        # Stable tag still produces stable.
        self.gate("stable", "--block-same-version-rc", GITHUB_REF_NAME="v0.1.25")

    def test_manifest_update_verification_and_atomic_recovery(self):
        import json
        manifest = self.root / "presets/latest.json"
        sha_a = "a" * 64
        sha_b = "b" * 64
        exe_25 = "XiaoShuiGuaiLab_0.1.25_x64-setup.exe"
        exe_26 = "XiaoShuiGuaiLab_0.1.26_x64-setup.exe"
        repo = "KagurazakaLynnVision/A3phyx1a"

        # Missing manifest fails closed unless --allow-missing-manifest is passed explicitly.
        self.gate(None, "--verify-manifest-update", str(manifest),
                  "--tag", "v0.1.25", "--sha256", sha_a, "--exe-name", exe_25)
        self.gate(None, "--write-manifest-atomic", str(manifest),
                  "--tag", "v0.1.25", "--sha256", sha_a, "--repo", repo,
                  "--exe-name", exe_25, "--pub-date", "2026-12-31T12:00:00Z")

        # Initial bootstrap write with explicit flag creates parent dir and valid strict JSON atomically.
        self.gate("", "--write-manifest-atomic", str(manifest),
                  "--allow-missing-manifest",
                  "--tag", "v0.1.25", "--sha256", sha_a, "--repo", repo,
                  "--exe-name", exe_25, "--pub-date", "2026-12-31T12:00:00Z")
        data = json.loads(manifest.read_text(encoding="utf-8"))
        self.assertEqual(data["version"], "0.1.25")
        self.assertEqual(data["sha256"], sha_a)
        self.assertEqual(data["fallback_urls"], [])
        self.assertEqual(data["platforms"]["windows-x86_64"]["signature"], "")
        self.assertIn("签名尚未启用", data["notes"])
        self.assertEqual(list(manifest.parent.glob("*.tmp*")), [])

        # Idempotent recovery: same tag + identical SHA-256 + required fields + matching URL passes.
        self.gate("", "--verify-manifest-update", str(manifest),
                  "--tag", "v0.1.25", "--sha256", sha_a, "--exe-name", exe_25, "--repo", repo)
        self.gate("", "--write-manifest-atomic", str(manifest),
                  "--tag", "v0.1.25", "--sha256", sha_a, "--repo", repo,
                  "--exe-name", exe_25, "--pub-date", "2026-12-31T12:05:00Z")

        # Same-version recovery rejects missing fields, non-empty fallbacks/signature, or URL/repo mismatch.
        base = json.loads(manifest.read_text(encoding="utf-8"))
        bad_cases = []
        m = json.loads(json.dumps(base)); m.pop("notes"); bad_cases.append(("missing_notes", m))
        m = json.loads(json.dumps(base)); m["notes"] = "   "; bad_cases.append(("empty_notes", m))
        m = json.loads(json.dumps(base)); m["fallback_urls"] = ["mirror-entry"]; bad_cases.append(("top_fallback", m))
        m = json.loads(json.dumps(base)); m["platforms"]["windows-x86_64"]["fallback_urls"] = ["mirror-entry"]; bad_cases.append(("win_fallback", m))
        m = json.loads(json.dumps(base)); m["platforms"]["windows-x86_64"]["signature"] = "sig"; bad_cases.append(("signature", m))
        m = json.loads(json.dumps(base)); m["platforms"]["windows-x86_64"]["url"] = base["download_url"].replace(repo, "other/repo"); bad_cases.append(("url_diff", m))
        for label, payload in bad_cases:
            with self.subTest(bad_manifest=label):
                manifest.write_text(json.dumps(payload), encoding="utf-8")
                self.gate(None, "--verify-manifest-update", str(manifest),
                          "--tag", "v0.1.25", "--sha256", sha_a, "--exe-name", exe_25, "--repo", repo)
        manifest.write_text(json.dumps(base), encoding="utf-8")
        self.gate(None, "--verify-manifest-update", str(manifest),
                  "--tag", "v0.1.25", "--sha256", sha_a, "--exe-name", exe_25, "--repo", "OtherOwner/OtherRepo")

        # Conflicting same-version SHA-256 fails closed.
        self.gate(None, "--verify-manifest-update", str(manifest),
                  "--tag", "v0.1.25", "--sha256", sha_b, "--exe-name", exe_25)
        self.gate(None, "--write-manifest-atomic", str(manifest),
                  "--tag", "v0.1.25", "--sha256", sha_b, "--repo", repo,
                  "--exe-name", exe_25, "--pub-date", "2026-12-31T12:05:00Z")

        # Normal advance 0.1.25 -> 0.1.26 passes, rollback 0.1.26 -> 0.1.25 fails closed.
        self.gate("", "--verify-manifest-update", str(manifest),
                  "--tag", "v0.1.26", "--sha256", sha_b, "--exe-name", exe_26)
        self.gate("", "--write-manifest-atomic", str(manifest),
                  "--tag", "v0.1.26", "--sha256", sha_b, "--repo", repo,
                  "--exe-name", exe_26, "--pub-date", "2026-12-31T13:00:00Z")
        self.gate(None, "--verify-manifest-update", str(manifest),
                  "--tag", "v0.1.25", "--sha256", sha_a, "--exe-name", exe_25)

        # Mismatched exe name / tag fails closed.
        self.gate(None, "--verify-manifest-update", str(manifest),
                  "--tag", "v0.1.27", "--sha256", sha_b, "--exe-name", exe_26)

    def test_check_host_only_runs_without_npi_pin(self):
        self.env.pop("NPI_SHA256", None)
        self.gate(None, "--check-host-only", "--host-feature", "product-host")
        self.gate(None, "--check-host-only", "--host-feature", "windows-host-backdrop", "--check-dist")
        dist_index = self.root / "dist-windows-host-backdrop/index.html"
        dist_index.parent.mkdir(parents=True, exist_ok=True)
        dist_index.write_text('<html data-windows-host-backdrop lang="zh"></html>', encoding="utf-8")
        self.gate("", "--check-host-only", "--host-feature", "windows-host-backdrop", "--check-dist")


if __name__ == "__main__":
    unittest.main()

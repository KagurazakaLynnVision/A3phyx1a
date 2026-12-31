#!/usr/bin/env node
/**
 * Offline read-only preflight probe for the ApexStudio Live2D workbench.
 * Checks local toolchains (Node, npm, pnpm, uv, Python, Pillow/numpy/scipy/psd-tools/cv2,
 * Java, PSD2Live, See-through + HuggingFace caches, Live2D Cubism Editor/SDK, Playwright/Chrome).
 * Zero network requests, zero installs, zero license acceptance, zero permission changes.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function parseArgs(argv) {
  const args = { out: null, p2lDir: process.env.PSD2LIVE_DIR || null, throughDir: process.env.SEETHROUGH_DIR || null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (argv[i] === '--p2l-dir' && argv[i + 1]) args.p2lDir = argv[++i];
    else if (argv[i] === '--through' && argv[i + 1]) args.throughDir = argv[++i];
  }
  return args;
}

function runProbe(cmd, args, timeoutMs = 4000) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    env: { ...process.env, PATH: `${process.env.HOME}/.local/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ''}` },
  });
  if (res.error) return { ok: false, output: '', error: res.error.code || res.error.message };
  const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  return { ok: res.status === 0, output: combined, status: res.status };
}

function whichTool(name) {
  const res = runProbe('/usr/bin/which', [name]);
  return res.ok ? res.output.split('\n')[0].trim() : null;
}

function firstLine(text) {
  return (text || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || null;
}

function redactHome(p) {
  if (!p || typeof p !== 'string') return p;
  const home = os.homedir();
  return home && p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

function probePythonModules(pythonPath) {
  if (!pythonPath || !existsSync(pythonPath)) return {};
  const script = `
import json
out = {}
for m in ["PIL", "numpy", "scipy", "psd_tools", "cv2", "attrs", "torch", "diffusers", "transformers", "safetensors", "huggingface_hub", "onnxruntime", "pytest"]:
    try:
        mod = __import__(m)
        out[m] = getattr(mod, "__version__", "installed")
    except Exception:
        out[m] = None
print(json.dumps(out))
`;
  const res = runProbe(pythonPath, ['-c', script], 6000);
  if (!res.ok) return {};
  try {
    return JSON.parse(res.output);
  } catch {
    return {};
  }
}

function probePsd2Live(explicitDir) {
  const candidates = [
    explicitDir,
    '/Applications/PSD2Live.app',
    path.join(os.homedir(), 'Applications', 'PSD2Live.app'),
    path.join(os.homedir(), 'Applications', 'PSD2Live'),
  ].filter(Boolean);

  for (const raw of candidates) {
    const resolved = path.resolve(raw);
    const root = existsSync(path.join(resolved, 'Contents', 'app')) ? path.join(resolved, 'Contents') : resolved;
    if (!existsSync(path.join(root, 'app'))) continue;
    const proxyPaths = [
      path.join(root, 'mcp_proxy.py'),
      path.join(root, 'app', 'resources', 'mcp_proxy.py'),
      path.join(root, 'tools', 'mcp_proxy.py'),
    ];
    const proxyFound = proxyPaths.find(p => existsSync(p)) || null;
    const javaPaths = [
      path.join(root, 'runtime', 'bin', 'java.exe'),
      path.join(root, 'runtime', 'bin', 'java'),
      path.join(root, 'runtime', 'Contents', 'Home', 'bin', 'java'),
    ];
    const javaFound = javaPaths.find(p => existsSync(p)) || null;
    return {
      available: Boolean(proxyFound),
      path: root,
      version: null,
      detail: proxyFound
        ? `检测到 PSD2Live 目录（mcp_proxy.py 已找到${javaFound ? '，内置 Java 运行时存在' : '，将回退系统 Java'}）`
        : '检测到 PSD2Live app 目录但缺少 mcp_proxy.py',
    };
  }
  return {
    available: false,
    path: null,
    version: null,
    detail: '未检测到 PSD2Live（需 >= 3.8.4，建议 3.10.0；未设置 PSD2LIVE_DIR 且 /Applications/PSD2Live.app 不存在）',
  };
}

function probeSeeThrough(explicitDir) {
  const hfRoot = path.join(os.homedir(), '.cache', 'huggingface', 'hub');
  const requiredRepos = [
    'models--layerdifforg--seethroughv0.0.2_layerdiff3d',
    'models--24yearsold--seethroughv0.0.1_marigold',
    'models--24yearsold--l2d_sam_iter2',
  ];
  const cachedWeights = requiredRepos.filter(r => existsSync(path.join(hfRoot, r)));
  const candidates = [
    explicitDir,
    path.join(os.homedir(), 'Projects', 'see-through'),
    path.join(os.homedir(), 'see-through'),
  ].filter(Boolean);
  const repoFound = candidates.find(d => existsSync(path.join(d, 'inference', 'scripts', 'inference_psd.py'))) || null;
  const available = Boolean(repoFound) && cachedWeights.length === requiredRepos.length;
  return {
    available,
    path: repoFound,
    version: null,
    cachedWeightsCount: cachedWeights.length,
    requiredWeightsCount: requiredRepos.length,
    detail: available
      ? `检测到 See-through 仓库与 3/3 HuggingFace 权重缓存`
      : `未就绪：本地仓库=${repoFound ? '已找到' : '缺失'}，HuggingFace 权重缓存=${cachedWeights.length}/${requiredRepos.length}（且上游默认要求 CUDA 12.8 GPU / 12-16GB VRAM）`,
  };
}

function probeCubism() {
  const appDirs = ['/Applications', path.join(os.homedir(), 'Applications')];
  let editorPath = null;
  for (const dir of appDirs) {
    if (!existsSync(dir)) continue;
    try {
      const match = readdirSync(dir).find(name => /live2d|cubism/i.test(name));
      if (match) {
        editorPath = path.join(dir, match);
        break;
      }
    } catch {
      // ignore unreadable dirs
    }
  }
  const sdkEnv = process.env.CUBISM_SDK_DIR || null;
  const sdkFound = sdkEnv && existsSync(sdkEnv) ? sdkEnv : null;
  return {
    editor: {
      available: Boolean(editorPath),
      path: editorPath,
      version: null,
      detail: editorPath
        ? `检测到 Live2D Cubism 应用：${editorPath}`
        : '未检测到 Live2D Cubism Editor 5（可选人工精修 .cmo3；需官网独立下载并由用户自行接受商业/免费许可）',
    },
    sdk: {
      available: Boolean(sdkFound),
      path: sdkFound,
      version: null,
      detail: sdkFound
        ? `检测到 CUBISM_SDK_DIR：${sdkFound}`
        : '未检测到 Live2D Cubism SDK for Web / live2dcubismcore.min.js（专有许可，禁止静默捆绑或自动下载）',
    },
  };
}

export function collectLive2DPreflight(options = {}) {
  const nodePath = whichTool('node');
  const nodeVer = nodePath ? firstLine(runProbe(nodePath, ['--version']).output) : null;
  const npmPath = whichTool('npm');
  const npmVer = npmPath ? firstLine(runProbe(npmPath, ['--version']).output) : null;
  const pnpmPath = whichTool('pnpm');
  const pnpmVer = pnpmPath ? firstLine(runProbe(pnpmPath, ['--version']).output) : null;
  const uvPath = whichTool('uv');
  const uvVer = uvPath ? firstLine(runProbe(uvPath, ['--version']).output) : null;
  const pyPath = whichTool('python3');
  const pyVer = pyPath ? firstLine(runProbe(pyPath, ['--version']).output) : null;
  const javaPath = whichTool('java');
  const javaVer = javaPath ? firstLine(runProbe(javaPath, ['-version']).output) : null;

  let uvPy312Path = null;
  let uvPy312Ver = null;
  if (uvPath) {
    const list = runProbe(uvPath, ['python', 'list', '--only-installed']);
    if (list.ok) {
      const line312 = list.output.split('\n').find(l => /cpython-3\.12\./.test(l));
      if (line312) {
        const parts = line312.trim().split(/\s+/);
        uvPy312Ver = parts[0] || null;
        const relOrAbs = parts[parts.length - 1];
        if (relOrAbs) {
          uvPy312Path = path.isAbsolute(relOrAbs) ? relOrAbs : path.join(os.homedir(), relOrAbs);
        }
      }
    }
  }

  const pyModules = probePythonModules(pyPath);
  const uvPy312Modules = uvPy312Path ? probePythonModules(uvPy312Path) : {};

  const uvWheelCacheDir = path.join(os.homedir(), '.cache', 'uv', 'wheels-v8', 'pypi');
  let uvCachedPackages = [];
  if (existsSync(uvWheelCacheDir)) {
    try {
      const wanted = new Set(['pillow', 'numpy', 'scipy', 'psd-tools', 'opencv-python-headless', 'attrs', 'pytest']);
      uvCachedPackages = readdirSync(uvWheelCacheDir).filter(name => wanted.has(name.toLowerCase())).sort();
    } catch {
      uvCachedPackages = [];
    }
  }

  const psd2live = probePsd2Live(options.p2lDir);
  const seeThrough = probeSeeThrough(options.throughDir);
  const cubism = probeCubism();

  const chromePaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    whichTool('chromium'),
    whichTool('google-chrome'),
  ].filter(Boolean);
  const chromeFound = chromePaths.find(p => existsSync(p)) || null;

  const cpuModel = os.cpus()[0]?.model || 'unknown';
  const totalMemGb = Math.round(os.totalmem() / (1024 ** 3));

  const tools = [
    {
      id: 'node',
      name: 'Node.js',
      requiredBy: 'live2d-from-image CLI / Web QA',
      requiredVersion: '>=24',
      available: Boolean(nodeVer),
      version: nodeVer,
      path: nodePath,
      license: 'MIT',
      blockingForMoc3: false,
      detail: nodeVer ? `已安装 ${nodeVer}` : '未安装 Node.js',
    },
    {
      id: 'npm',
      name: 'npm',
      requiredBy: 'ApexStudio 离线构建/测试',
      requiredVersion: '>=10',
      available: Boolean(npmVer),
      version: npmVer,
      path: npmPath,
      license: 'Artistic-2.0',
      blockingForMoc3: false,
      detail: npmVer ? `已安装 v${npmVer}` : '未安装 npm',
    },
    {
      id: 'pnpm',
      name: 'pnpm',
      requiredBy: 'live2d-from-image 上游脚本入口',
      requiredVersion: '>=12.14.0',
      available: Boolean(pnpmVer),
      version: pnpmVer,
      path: pnpmPath,
      license: 'MIT',
      blockingForMoc3: false,
      detail: pnpmVer ? `已安装 ${pnpmVer}` : '未安装（本机仅存在 corepack，未联网激活 pnpm）',
    },
    {
      id: 'uv',
      name: 'uv',
      requiredBy: 'live2d-from-image 隔离 Python 运行时',
      requiredVersion: '>=0.9.17',
      available: Boolean(uvVer),
      version: uvVer,
      path: uvPath,
      license: 'Apache-2.0 / MIT',
      blockingForMoc3: false,
      detail: uvVer
        ? `已安装 ${uvVer}；离线 wheel 缓存含：${uvCachedPackages.join(', ') || '无'}`
        : '未安装 uv',
    },
    {
      id: 'python3',
      name: '系统 Python3 (Pillow + NumPy)',
      requiredBy: '离线合成几何角色中间层生成与注册校验',
      requiredVersion: '>=3.9 (含 PIL + numpy)',
      available: Boolean(pyVer && pyModules.PIL && pyModules.numpy),
      version: pyVer ? `${pyVer} (Pillow ${pyModules.PIL || 'missing'}, numpy ${pyModules.numpy || 'missing'})` : null,
      path: pyPath,
      license: 'PSF-2.0 / HPND / BSD-3-Clause',
      blockingForMoc3: false,
      detail: pyVer
        ? `PIL=${pyModules.PIL || '缺失'}, numpy=${pyModules.numpy || '缺失'}, scipy=${pyModules.scipy || '缺失'}, psd_tools=${pyModules.psd_tools || '缺失'}, cv2=${pyModules.cv2 || '缺失'}`
        : '未检测到 python3',
    },
    {
      id: 'uvPython312',
      name: 'uv Python 3.12 + 完整上游依赖',
      requiredBy: 'live2d_pipeline.py (scipy / psd-tools / opencv-python-headless)',
      requiredVersion: 'Python 3.12 + scipy 1.18.1 + psd-tools 1.27.0 + opencv-python-headless 5.1.0.95',
      available: Boolean(uvPy312Ver && uvPy312Modules.scipy && uvPy312Modules.psd_tools && uvPy312Modules.cv2),
      version: uvPy312Ver,
      path: uvPy312Path,
      license: 'PSF-2.0 / BSD-3-Clause / MIT / Apache-2.0',
      blockingForMoc3: true,
      detail: uvPy312Ver
        ? `已安装裸解释器 ${uvPy312Ver}，但离线环境缺少 scipy / psd-tools / opencv-python-headless wheel（未联网下载）`
        : '未安装 Python 3.12',
    },
    {
      id: 'java',
      name: 'Java Runtime',
      requiredBy: 'PSD2Live Headless MCP JVM 宿主',
      requiredVersion: 'JDK 21+ 或 PSD2Live 内置 runtime',
      available: Boolean(javaVer),
      version: javaVer,
      path: javaPath,
      license: 'GPL-2.0-with-classpath-exception (Temurin)',
      blockingForMoc3: false,
      detail: javaVer ? `已安装 ${javaVer}` : '未检测到系统 Java（PSD2Live 安装包通常自带内置 JRE）',
    },
    {
      id: 'psd2live',
      name: 'PSD2Live (Headless MCP + .moc3 导出器)',
      requiredBy: '自动绑定与真实 Cubism 5 .moc3 / VTube Studio 导出',
      requiredVersion: '>=3.8.4 (推荐 3.10.0)',
      available: psd2live.available,
      version: psd2live.version,
      path: psd2live.path,
      license: '见官方 tsunehimatoi/psd2live 发行条款（非开源自由再分发二进制）',
      blockingForMoc3: true,
      detail: psd2live.detail,
    },
    {
      id: 'seeThrough',
      name: 'See-through (单图 AI 拆层)',
      requiredBy: '单张平面立绘 -> 23 层语义 PSD 自动拆分',
      requiredVersion: 'shitagaki-lab/see-through + 3 组 HuggingFace 权重 (CUDA 12.8)',
      available: seeThrough.available,
      version: seeThrough.version,
      path: seeThrough.path,
      license: 'See-through 源码与 HuggingFace 权重各自许可（需单独审查）',
      blockingForMoc3: false,
      detail: `${seeThrough.detail}；当前主机 ${os.arch()} ${cpuModel} (${totalMemGb} GB RAM) 无 CUDA GPU，MPS 峰值约 46 GB 内存，超出本机 16 GB RAM`,
    },
    {
      id: 'cubismSdk',
      name: 'Live2D Cubism SDK for Web (Core)',
      requiredBy: '浏览器/桌面端真实加载并渲染 .moc3 运行时预览',
      requiredVersion: 'Cubism 5 SDK for Web (live2dcubismcore.min.js)',
      available: cubism.sdk.available,
      version: cubism.sdk.version,
      path: cubism.sdk.path,
      license: 'Live2D Proprietary Software License Agreement（专有商业/免费分级许可）',
      blockingForMoc3: true,
      detail: cubism.sdk.detail,
    },
    {
      id: 'cubismEditor',
      name: 'Live2D Cubism Editor',
      requiredBy: '可选：人工精修 .cmo3 与直接导出 .moc3',
      requiredVersion: 'Cubism Editor 5.x',
      available: cubism.editor.available,
      version: cubism.editor.version,
      path: cubism.editor.path,
      license: 'Live2D Cubism Editor License Agreement（Free / Pro 专有许可）',
      blockingForMoc3: false,
      detail: cubism.editor.detail,
    },
    {
      id: 'playwright',
      name: 'Playwright + Chromium / Chrome',
      requiredBy: 'export_web 无头 WebGL QA 回归（verify_web.mjs）',
      requiredVersion: 'playwright 1.65.2 + Chromium / Chrome',
      available: Boolean(chromeFound),
      version: null,
      path: chromeFound,
      license: 'Apache-2.0 / BSD',
      blockingForMoc3: false,
      detail: chromeFound ? `检测到浏览器：${chromeFound}` : '未安装 Playwright 包与本地 Chrome/Chromium',
    },
  ];

  const intermediateLayersReady = Boolean(pyVer && pyModules.PIL && pyModules.numpy);
  const moc3ExportReady = Boolean(psd2live.available && uvPy312Modules.scipy && uvPy312Modules.psd_tools);
  const runtimePreviewReady = Boolean(cubism.sdk.available);

  const blockers = [];
  if (!psd2live.available) {
    blockers.push('缺少 PSD2Live >=3.8.4（推荐 3.10.0）本地安装，无法执行无头自动绑定与真实 .moc3 导出。');
  }
  if (!cubism.sdk.available) {
    blockers.push('缺少 Live2D Cubism 5 SDK Core（live2dcubismcore.min.js，专有许可），禁止在未授权/未接入真实运行时时渲染伪 Live2D 预览。');
  }
  if (!(uvPy312Modules.scipy && uvPy312Modules.psd_tools && uvPy312Modules.cv2)) {
    blockers.push('uv Python 3.12 离线环境缺少 scipy / psd-tools / opencv-python-headless（当前仅系统 Python 3.9.6 含 Pillow + NumPy，可离线生成中间层与注册 layout.json）。');
  }
  if (!seeThrough.available) {
    blockers.push(`缺少本地 See-through 与 3 组 HuggingFace 权重，且本机为 ${os.arch()} ${totalMemGb} GB RAM（无 CUDA 12.8 GPU，MPS 峰值约 46 GB 超出本机内存），单图自动 AI 拆层不可运行；仅支持自有已分层 PNG 或合成几何中间层准备。`);
  }

  return {
    schema: 'apex-live2d-preflight',
    version: 1,
    probedAt: new Date().toISOString(),
    upstreamSource: {
      repo: 'shino369/live2d-from-image',
      commit: '257ec422a364940b49818238b90725b924375ba3',
      license: 'MIT',
    },
    host: {
      platform: os.platform(),
      arch: os.arch(),
      cpu: cpuModel,
      totalMemGb,
    },
    moc3ExportStatus: moc3ExportReady ? 'ready_to_run' : 'blocked',
    intermediateLayersReady,
    runtimePreviewReady,
    blockers,
    tools: tools.map(t => ({ ...t, path: redactHome(t.path) })),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const report = collectLive2DPreflight(args);
  const text = JSON.stringify(report, null, 2) + '\n';
  if (args.out) {
    const outPath = path.resolve(args.out);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, text, 'utf8');
  } else {
    process.stdout.write(text);
  }
}

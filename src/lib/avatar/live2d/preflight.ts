import type {
  Live2DMoc3Status,
  Live2DPreflightSnapshot,
  Live2DToolCheck,
  OfficialDownloadRequirement,
} from './types';

export const LIVE2D_OFFICIAL_PREREQUISITES: readonly OfficialDownloadRequirement[] = [
  {
    id: 'psd2live',
    name: 'PSD2Live（无头 MCP 自动绑定与 .moc3 导出器）',
    requiredVersion: '>= 3.8.4（推荐 3.10.0）',
    estimatedSize: '约 200–450 MB（含内置 JVM 运行时安装包，视平台而定）',
    license: 'tsunehimatoi/psd2live 官方发行条款（非自由再分发二进制，需独立下载并核对条款）',
    officialUrl: 'https://github.com/tsunehimatoi/psd2live/releases',
    role: '读取 psd2live-layout v1 / PSD，执行自动绑定并导出真实 Cubism 5 .moc3、.model3.json、.vtube.json 与 WebGL 包',
    hardwareNote: '支持 macOS / Windows / Linux；macOS 安装至 /Applications/PSD2Live.app 或配置 PSD2LIVE_DIR',
    nextStep: '从官方 Releases 下载对应架构版本并安装后，传入 --p2l-dir "/Applications/PSD2Live.app" 或设置 PSD2LIVE_DIR',
  },
  {
    id: 'cubism-sdk-web',
    name: 'Live2D Cubism 5 SDK for Web (Core)',
    requiredVersion: 'Cubism 5 SDK for Web（含 live2dcubismcore.min.js）',
    estimatedSize: '约 15–40 MB（Core 压缩脚本约 200–350 KB）',
    license: 'Live2D Proprietary Software License Agreement（专有许可，须由用户自行在官网阅读并同意后下载）',
    officialUrl: 'https://www.live2d.com/en/sdk/download/web/',
    role: '在客户端真实加载与驱动 .moc3 模型；未接入前严禁渲染 Canvas 伪预览',
    hardwareNote: '需支持 WebGL2 的浏览器/WebView',
    nextStep: '由用户亲自在 Live2D 官网审阅并接受许可后下载 SDK，确认分发权限后再接入真实渲染管线',
  },
  {
    id: 'python-uv-wheels',
    name: 'uv Python 3.12 上游固定依赖（scipy / psd-tools / opencv-python-headless）',
    requiredVersion: 'Python 3.12 + pillow==13.0.0 + numpy==2.5.5 + scipy==1.18.1 + psd-tools==1.27.0 + opencv-python-headless==5.1.0.95 + attrs==26.1.0',
    estimatedSize: '约 120–180 MB（macOS arm64 wheels）',
    license: 'HPND / BSD-3-Clause / MIT / Apache-2.0（均为标准开源协议）',
    officialUrl: 'https://pypi.org/',
    role: '运行上游 live2d_pipeline.py 的 recover-single / split-eyes / run-p2l / nb3-import 完整命令',
    hardwareNote: '本机已有 uv 0.14.0 + Python 3.12.16，且系统 Python 3.9.6 已有 Pillow 11.3.0 + numpy 2.0.2（已足够离线生成合成几何中间层）',
    nextStep: '授权联网后在可信目录通过 uv --no-build --exclude-newer P7D 拉取固定版本 wheels（或离线导入 wheelhouse）',
  },
  {
    id: 'seethrough',
    name: 'See-through（单图 AI 拆层模型与代码，仅单图自动拆分时需要）',
    requiredVersion: 'shitagaki-lab/see-through + HuggingFace 权重（layerdifforg/seethroughv0.0.2_layerdiff3d、24yearsold/seethroughv0.0.1_marigold、24yearsold/l2d_sam_iter2）',
    estimatedSize: '约 12–20 GB（含 PyTorch CUDA 12.8 + 3 组 Diffusion/Depth/SAM 权重）',
    license: 'shitagaki-lab/see-through 及三组 HuggingFace 权重各自独立许可（商业用途须逐项核查）',
    officialUrl: 'https://github.com/shitagaki-lab/see-through',
    role: '将单张平面立绘拆分为最多 23 层语义 PSD（若用户已持有手工分层 PNG/PSD 则无需安装）',
    hardwareNote: '上游硬编码 CUDA 12.8，需 12–16 GB VRAM（NF4 量化 8 GB）；上游实测 Apple Silicon MPS 1280px 单次需约 42 分钟且峰值约 46 GB 内存，超出本机 Apple M5 16 GB RAM，不建议本机强跑',
    nextStep: '使用已分层 PNG 跳过拆层，或在独立 12–16 GB VRAM CUDA 机器运行 See-through 后将 PSD 带回本机预检',
  },
  {
    id: 'cubism-editor',
    name: 'Live2D Cubism Editor 5（可选：人工精修 .cmo3 / 导出 .moc3）',
    requiredVersion: 'Cubism Editor 5.x（macOS Apple Silicon / Windows）',
    estimatedSize: '约 450–700 MB',
    license: 'Live2D Cubism Editor License Agreement（Free / Pro 专有许可）',
    officialUrl: 'https://www.live2d.com/en/download/cubism-editor/',
    role: '对分层 PSD 进行商业级人工蒙皮/网格精修，或复核导出结果',
    hardwareNote: '推荐 16 GB+ 内存',
    nextStep: '如需 .cmo3 工程精修，由用户从 Live2D 官网自行下载并接受许可',
  },
  {
    id: 'pnpm',
    name: 'pnpm（可选：仅用于直接运行上游 live2d-from-image package.json 快捷脚本）',
    requiredVersion: '>= 12.14.0',
    estimatedSize: '约 15–25 MB',
    license: 'MIT',
    officialUrl: 'https://pnpm.io/',
    role: '执行上游 README 中的 pnpm rig / pnpm studio / pnpm l2d 快捷命令（也可直接使用 uv/python3 调用）',
    hardwareNote: '本机已安装 Node v24.22.1 与 corepack 0.36.0，但离线未激活 pnpm',
    nextStep: '非强制；可直接用本仓库离线脚本或待授权联网后安装 pnpm@12.14.0',
  },
];

export interface Live2DReadinessSummary {
  status: Live2DMoc3Status;
  canPrepareIntermediateLayers: boolean;
  canExportRealMoc3: boolean;
  canRenderLive2DPreview: boolean;
  missingBlockingTools: Live2DToolCheck[];
  headline: string;
}

export function evaluateLive2DReadiness(
  snapshot: Live2DPreflightSnapshot,
  moc3Verified = false,
): Live2DReadinessSummary {
  const missingBlockingTools = snapshot.tools.filter(t => t.blockingForMoc3 && !t.available);
  const canPrepareIntermediateLayers = snapshot.intermediateLayersReady;
  const psd2liveOk = snapshot.tools.some(t => t.id === 'psd2live' && t.available);
  const cubismSdkOk = snapshot.tools.some(t => t.id === 'cubismSdk' && t.available);
  const canExportRealMoc3 = psd2liveOk && missingBlockingTools.every(t => t.id === 'cubismSdk');
  const canRenderLive2DPreview = cubismSdkOk && moc3Verified;

  if (moc3Verified) {
    return {
      status: 'verified',
      canPrepareIntermediateLayers,
      canExportRealMoc3,
      canRenderLive2DPreview,
      missingBlockingTools,
      headline: canRenderLive2DPreview
        ? '导出包结构校验通过且检测到 Cubism 运行时（尚未实测载入）'
        : '导出包结构校验通过（未接入 Cubism SDK，尚未实测载入）',
    };
  }

  if (canExportRealMoc3) {
    return {
      status: 'ready_to_run',
      canPrepareIntermediateLayers,
      canExportRealMoc3: true,
      canRenderLive2DPreview: false,
      missingBlockingTools,
      headline: '已检测到 PSD2Live，可执行真实 .moc3 导出并在导出后校验',
    };
  }

  return {
    status: 'blocked',
    canPrepareIntermediateLayers,
    canExportRealMoc3: false,
    canRenderLive2DPreview: false,
    missingBlockingTools,
    headline: '真实 .moc3 导出已阻塞（缺少 PSD2Live / 完整上游依赖 / Cubism 运行时）；中间层与预检可离线运行',
  };
}

export function validatePreflightSnapshot(raw: unknown): Live2DPreflightSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('预检报告不是合法 JSON 对象');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema !== 'apex-live2d-preflight' || obj.version !== 1) {
    throw new Error('预检报告 schema/version 不匹配（需要 apex-live2d-preflight v1）');
  }
  if (!Array.isArray(obj.tools) || !Array.isArray(obj.blockers)) {
    throw new Error('预检报告缺少 tools 或 blockers 数组');
  }
  const host = obj.host as Record<string, unknown> | undefined;
  if (!host || typeof host.platform !== 'string' || typeof host.arch !== 'string') {
    throw new Error('预检报告缺少 host 信息');
  }
  const validStatuses = new Set(['blocked', 'ready_to_run', 'verified']);
  if (typeof obj.moc3ExportStatus !== 'string' || !validStatuses.has(obj.moc3ExportStatus)) {
    throw new Error('预检报告 moc3ExportStatus 无效');
  }
  for (const tool of obj.tools) {
    if (!tool || typeof tool !== 'object') throw new Error('tools 条目格式无效');
    const t = tool as Record<string, unknown>;
    if (typeof t.id !== 'string' || typeof t.name !== 'string' || typeof t.available !== 'boolean') {
      throw new Error('tools 条目缺少 id/name/available');
    }
  }
  return obj as unknown as Live2DPreflightSnapshot;
}

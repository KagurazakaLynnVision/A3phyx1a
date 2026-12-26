import { useEffect, useState } from 'react';
import { Cpu, RotateCcw, Sparkles, Download, ShieldAlert, CheckCircle2, FolderOpen } from 'lucide-react';
import { NVIDIA_EXTRA_GUIDES, NVIDIA_NONAME_SETTINGS, generateNipXml } from '../data/nvidiaPresets';
import { NvidiaStatus, bridge } from '../lib/tauriBridge';

interface NvidiaPageProps {
  syncVersion?: number;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function NvidiaPage({ syncVersion = 0, onToast }: NvidiaPageProps) {
  const [status, setStatus] = useState<NvidiaStatus | null>(null);
  const [applying, setApplying] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    bridge.getNvidiaStatus().then(setStatus);
  }, [syncVersion]);

  const handleDownloadInspector = async () => {
    setDownloading(true);
    try {
      const msg = await bridge.downloadNvidiaInspector();
      setStatus(await bridge.getNvidiaStatus());
      onToast(msg, 'success');
    } catch (e) {
      onToast(`下载组件失败：${String(e)}`, 'warning');
    } finally {
      setDownloading(false);
    }
  };

  const handleOpenToolsDir = async () => {
    try {
      const dir = await bridge.openNvidiaToolsDir();
      onToast(`已打开组件目录：${dir}`, 'info');
    } catch (e) {
      onToast(`无法打开目录：${String(e)}`, 'warning');
    }
  };

  const handleApply = async (mode: 'default' | 'noname') => {
    setApplying(true);
    try {
      const xml = generateNipXml(mode);
      const msg = await bridge.applyNvidiaPreset(mode, xml);
      setStatus(await bridge.getNvidiaStatus());
      onToast(msg, 'success');
    } catch (e) {
      onToast(`应用失败：${String(e)}`, 'warning');
    } finally {
      setApplying(false);
    }
  };

  const handleDownloadNip = (mode: 'default' | 'noname') => {
    const xml = generateNipXml(mode);
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-16' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = mode === 'noname' ? 'ApexLegends_NoName.nip' : 'ApexLegends_Default.nip';
    a.click();
    URL.revokeObjectURL(url);
    onToast(`已导出 ${a.download}`, 'info');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              N 卡优化方案
            </h1>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
            >
              ✓ 改的了 · 支持一键应用 3D 配置
            </span>
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            仅修改 <strong>Apex Legends 独立 3D 配置文件</strong>（不动全局），无名参数来源：<span className="font-medium">iHateTheWorld</span>（9 月参考）。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleApply('default')}
            disabled={applying}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复官方默认
          </button>
          <button
            type="button"
            onClick={() => handleApply('noname')}
            disabled={applying}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold shadow-sm transition-opacity hover:opacity-92 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            应用无名方案 (14 项)
          </button>
        </div>
      </div>

      {/* GPU status card */}
      <div className="gemini-surface flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {status?.gpuName ?? '检测显卡中…'}
              </span>
              {status?.activeMode !== 'unknown' && status && (
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                  style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                >
                  <CheckCircle2 className="h-3 w-3" />
                  当前：{status.activeMode === 'noname' ? '无名同款' : '官方默认'}
                </span>
              )}
            </div>
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {!status ? '检测中…' : status.driverVersion?.trim() ? `驱动：${status.driverVersion}`
                : status.isNvidia ? '已检测到 NVIDIA 显卡（驱动版本未知）' : '未检测到 NVIDIA 显卡'} · 静默导入组件：{status?.inspectorAvailable ? 'nvidiaProfileInspector 就绪' : '可导出 .nip 手动导入'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {status && !status.inspectorAvailable && (
            <>
              <button
                type="button"
                onClick={handleDownloadInspector}
                disabled={downloading}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-3.5 py-1.5 text-xs font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                <Download className="h-3.5 w-3.5" />
                {downloading ? '下载中…' : '一键下载组件 (0.4 MB)'}
              </button>
              <button
                type="button"
                onClick={handleOpenToolsDir}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开 tools 目录
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => handleDownloadNip('noname')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
          >
            <Download className="h-3.5 w-3.5" />
            导出 .nip 文件
          </button>
        </div>
      </div>

      {status && !status.inspectorAvailable && (
        <div
          className="liquid-glass-subtle flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
        >
          <div className="min-w-0 flex-1 leading-relaxed">
            <strong style={{ color: 'var(--text-primary)' }}>尚未检测到静默导入组件 nvidiaProfileInspector.exe</strong>
            <span className="ml-1.5">
              （新版正式包已自动内置）。老版本用户可直接点右侧「一键下载组件」自动拉取 MIT 官方原版，或将文件放入{' '}
              <code className="font-mono text-[11px]">{status.toolsDir || 'tools/'}</code>；也可以导出 <code className="font-mono text-[11px]">.nip</code> 手动导入。
            </span>
          </div>
          <button
            type="button"
            onClick={handleDownloadInspector}
            disabled={downloading}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            <Download className="h-3 w-3" />
            {downloading ? '下载中…' : '立即自动安装'}
          </button>
        </div>
      )}

      {/* 14-item comparison table */}
      <div className="gemini-surface overflow-hidden rounded-3xl">
        <div className="border-b px-5 py-3.5 text-sm font-semibold" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}>
          14 项 3D 设置对照表（官方默认 vs 无名选项）
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 bg-[var(--bg-card)]">
              <tr style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                <th className="px-5 py-2.5 font-medium">选项名称</th>
                <th className="px-4 py-2.5 font-medium">官方默认</th>
                <th className="px-4 py-2.5 font-medium">无名同款</th>
                <th className="px-5 py-2.5 font-medium">作用说明</th>
              </tr>
            </thead>
            <tbody>
              {NVIDIA_NONAME_SETTINGS.map((item) => {
                const changed = item.defaultLabel !== item.nonameLabel;
                return (
                  <tr key={item.id} className="border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                    <td className="px-5 py-3 font-medium" style={{ color: 'var(--text-primary)' }}>
                      {item.name}
                    </td>
                    <td className="px-4 py-3" style={{ color: 'var(--text-muted)' }}>
                      {item.defaultLabel}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className="rounded-full px-2.5 py-0.5 font-semibold"
                        style={{
                          backgroundColor: changed ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                          color: changed ? 'var(--accent-text)' : 'var(--text-secondary)',
                        }}
                      >
                        {item.nonameLabel}
                      </span>
                    </td>
                    <td className="px-5 py-3" style={{ color: 'var(--text-secondary)' }}>
                      {item.description}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Extra safe guides: Display Scaling + Reflex */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {NVIDIA_EXTRA_GUIDES.map((guide) => (
          <div key={guide.id} className="gemini-surface rounded-3xl p-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {guide.title}
              </h3>
              <span
                className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                style={{
                  backgroundColor: guide.id === 'display_scaling' ? 'var(--danger-soft)' : 'var(--warning-soft)',
                  color: guide.id === 'display_scaling' ? 'var(--danger)' : 'var(--warning)',
                }}
              >
                {guide.id === 'display_scaling' ? '需 N 卡控制面板手动确认' : '需游戏内手动设置'}
              </span>
            </div>
            <ol className="space-y-1.5 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {guide.steps.map((step, i) => (
                <li key={i} className="flex gap-2">
                  <span className="font-mono font-semibold" style={{ color: 'var(--accent-text)' }}>{i + 1}.</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
            {guide.warning && (
              <div
                className="mt-3 flex items-start gap-2 rounded-2xl p-3 text-[11px]"
                style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{guide.warning}</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

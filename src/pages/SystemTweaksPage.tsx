import {
  bridge, isTauri, type DebloatId, type DebloatState, type DebloatStatus,
  type DetectedProcessItem, type SystemTweaksStatus,
} from '../lib/tauriBridge';
import { useEffect, useRef, useState } from 'react';
import { copyTextSafe } from '../lib/clipboard';
import {
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  RotateCcw,
  ScanSearch,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { PcOptimizeGuideSection } from '../components/PcOptimizeGuideSection';
import { Badge } from '../components/ui/Badge';
import { InfoTip } from '../components/ui/InfoTip';
import { categories, referenceVideo, shortcuts, systemTweaks, verdictLabels, type Verdict } from '../data/systemTweaks';

const colors: Record<Verdict, string> = {
  effective: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  conditional: 'bg-blue-500/12 text-blue-700 dark:text-blue-300',
  controversial: 'bg-amber-500/12 text-amber-800 dark:text-amber-300',
  placebo: 'bg-slate-500/12 text-slate-700 dark:text-slate-300',
  risky: 'bg-red-500/12 text-red-700 dark:text-red-300',
};
const risks = { low: '低风险', medium: '中风险', high: '高风险' };
const priority = { high: '高影响', medium: '中影响', low: '低影响' };

interface Props {
  onToast: (message: string, tone: 'success' | 'warning') => void;
}

const PLAIN_SHORTCUTS: { uri: string; title: string; tip: string; badge: string }[] = [
  {
    uri: 'ms-settings:display-advanced',
    title: '显示器刷新率',
    tip: '确认选到最高 Hz（比如 144 / 240 / 360Hz），很多新屏默认只跑 60Hz。',
    badge: '必查',
  },
  {
    uri: 'ms-settings:display-advancedgraphics',
    title: '显卡高性能调度 (HAGS)',
    tip: '把 r5apex.exe 设为「高性能独显」，避免笔记本或双显卡跑错核显。',
    badge: '推荐',
  },
  {
    uri: 'ms-settings:powersleep',
    title: '电源与性能模式',
    tip: '普通 CPU 选「最佳性能」防打架降频；AMD X3D 处理器建议保持「平衡」。',
    badge: '推荐',
  },
  {
    uri: 'ms-settings:startupapps',
    title: '开机自启软件',
    tip: '把不常用的网盘、灯效、下载器关掉开机自启，少吃后台 CPU 和内存。',
    badge: '省内存',
  },
  {
    uri: 'ms-settings:windowsupdate',
    title: '暂停系统更新',
    tip: '准备冲分前先暂停更新，防止打决赛圈时后台下补丁拉满硬盘卡顿。',
    badge: '防卡顿',
  },
  {
    uri: 'ms-settings:windowsdefender',
    title: 'Windows 安全中心',
    tip: '仅按需查看「内核隔离」或加游戏盘白名单，日常不建议彻底关杀毒。',
    badge: '按需',
  },
];

function settingState(value: number | null | undefined) {
  return value === null || value === undefined ? '系统默认' : value === 1 ? '已开启' : value === 0 ? '已关闭' : '未知';
}

function safeModel(value: string) {
  return /^[\p{L}\p{N} ().,@+®™_-]{1,150}$/u.test(value) &&
    !/api[ _-]?key|sk-|token|[\w-]{28,}/i.test(value) ? value : '已隐藏';
}

const debloatItems: Record<DebloatId, [string, string]> = {
  advertising_id: ['广告 ID', '限制应用使用广告 ID 跟踪偏好'],
  start_bing_search: ['开始菜单联网搜索', '减少 Bing 建议和搜索亮点'],
  start_recommendations: ['开始菜单推荐', '减少开始菜单中的推广内容'],
  taskbar_widgets: ['任务栏小组件', '隐藏天气和资讯入口'],
  taskbar_chat: ['任务栏聊天', '隐藏 Chat / Teams 入口，保留应用'],
  content_delivery_suggestions: ['系统提示与应用推荐', '减少使用提示、推荐应用和静默安装'],
  background_apps: ['UWP 应用后台运行', '可能延迟应用通知和后台同步'],
  tailored_experiences: ['个性化体验', '停用基于诊断数据的推荐'],
};
const debloatIds = Object.keys(debloatItems) as DebloatId[];
const debloatLabels: Record<DebloatState, string> = {
  on: '开启', off: '已关闭', unset: '未设置', mixed: '部分设置', unavailable: '无法读取',
};

function DebloatPanel({ onToast }: Props) {
  const preview = !isTauri();
  const [status, setStatus] = useState<DebloatStatus>();
  const [selected, setSelected] = useState<DebloatId[]>([]);
  const [pending, setPending] = useState<'apply' | 'restore'>();
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');

  useEffect(() => {
    if (pending) return;
    let active = true;
    const refresh = () => bridge.getDebloatStatus().then(
      value => {
        if (!active) return;
        setStatus(value);
        setReadError('');
      },
      reason => {
        if (!active) return;
        setStatus(undefined);
        setReadError(String(reason));
      },
    );
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [pending]);

  const available = debloatIds.filter(id => {
    const state = status?.states[id];
    return status?.supported && state && state !== 'off' && state !== 'unavailable';
  });
  const chosen = available.filter(id => selected.includes(id));
  const allSelected = chosen.length > 0 && chosen.length === available.length;

  async function change(action: 'apply' | 'restore') {
    const applying = action === 'apply';
    if (pending || !status?.supported || (applying ? !chosen.length : !status.backupDate)) return;
    setPending(action);
    setError('');
    try {
      const next = applying
        ? await bridge.applySafeDebloatTweaks(chosen)
        : await bridge.restoreSafeDebloatTweaks();
      setStatus(next);
      setSelected([]);
      const message = applying ? `已关闭所选 ${chosen.length} 项` : '已还原降噪备份';
      onToast((preview ? '网页模拟：' : '') + message, 'success');
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(undefined);
    }
  }

  return (
    <section aria-labelledby="debloat-title" className="gemini-surface rounded-3xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[var(--accent)]" />
          <h2 id="debloat-title" className="text-base font-semibold">Win11 无用项一键降噪（可逆）</h2>
          <InfoTip label="降噪备份与状态说明" content="各项首次修改前单独记录原值。还原会撤销本组历次修改，包括之后手动调整的已备份值。未设置表示沿用系统默认，部分设置表示同一组的值不一致或非常规。" />
          {preview && <Badge tone="warning">网页模拟 · 不修改系统</Badge>}
        </div>
        {status?.backupDate && (
          <Badge tone="accent">降噪还原点 · {new Date(status.backupDate).toLocaleString('zh-CN')}</Badge>
        )}
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
        仅修改当前用户的注册表，写入前自动备份。状态按注册表值显示，实际效果因 Windows 版本而异。
      </p>
      <div className="my-4 grid gap-2 md:grid-cols-2">
        {debloatIds.map(id => {
          const [title, description] = debloatItems[id];
          const state = status?.states[id];
          const checked = chosen.includes(id);
          const disabled = !!pending || !available.includes(id);
          return (
            <label key={id} className={`flex items-center gap-3 rounded-2xl border px-3.5 py-3 transition-colors ${
              checked ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)]'
            } ${disabled ? 'cursor-default' : 'cursor-pointer hover:border-[var(--border-strong)]'}`}>
              <input type="checkbox" aria-label={title} disabled={disabled} checked={checked}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                onChange={() => setSelected(checked ? chosen.filter(key => key !== id) : [...chosen, id])} />
              <span className="min-w-0 flex-1">
                <strong className="block text-sm">{title}</strong>
                <span className={`mt-0.5 block text-xs leading-relaxed ${id === 'background_apps' ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}>
                  {description}
                </span>
              </span>
              <Badge tone={state === 'off' ? 'success' : state === 'unavailable' ? 'warning' : 'neutral'}>
                {state ? debloatLabels[state] : readError ? '读取失败' : status ? '不支持' : '读取中'}
              </Badge>
            </label>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!!pending || !available.length}
          onClick={() => setSelected(allSelected ? [] : available)}
          className="mr-auto cursor-pointer px-1 py-2 text-xs font-medium text-[var(--accent-text)] disabled:opacity-50">
          {allSelected ? '取消全选' : '全选可关闭项'} · 已选 {chosen.length} 项
        </button>
        <button type="button" disabled={!!pending || !chosen.length} onClick={() => change('apply')}
          className="liquid-glass-btn-primary rounded-2xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50">
          {pending === 'apply' ? '正在备份并关闭…' : '一键关闭所选'}
        </button>
        <button type="button" disabled={!!pending || !status?.backupDate} onClick={() => change('restore')}
          className="liquid-glass-btn inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2.5 text-sm font-medium disabled:opacity-45">
          <RotateCcw className="h-4 w-4" />
          {pending === 'restore' ? '正在还原…' : '一键还原备份'}
        </button>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
        安全红线 · 本组不碰 Defender / 系统更新 / 商店 / Xbox / 声卡 / Tailscale / 输入法，不会结束进程。
      </p>
      {status?.warnings.map(warning => <p key={warning} role="alert" className="mt-2 text-xs text-[var(--warning)]">{warning}</p>)}
      {(readError || error) && <p role="alert" className="mt-2 text-xs text-[var(--danger)]">{readError || error}</p>}
    </section>
  );
}

export function SystemTweaksPage({ onToast }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<SystemTweaksStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hits, setHits] = useState<DetectedProcessItem[]>();
  const [scanning, setScanning] = useState(false);
  const [savingReport, setSavingReport] = useState(false);

  const [query, setQuery] = useState('');
  const [verdict, setVerdict] = useState('');
  const [category, setCategory] = useState('');
  const preview = !isTauri();

  useEffect(() => {
    if (busy) return;
    let active = true;
    const refresh = () => bridge.getSystemTweaksStatus().then(
      value => { if (active) setStatus(value); },
      reason => { if (active) setError(String(reason)); },
    );
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [busy]);

  async function changeSettings(action: 'apply' | 'restore') {
    if (busy || !status?.supported) return;
    dialog.current?.close();
    setBusy(true);
    setError('');
    try {
      const applying = action === 'apply';
      setStatus(await (applying ? bridge.applySafeSystemTweaks() : bridge.restoreSafeSystemTweaks()));
      onToast((preview ? '网页模拟：' : '') + (applying ? '已自动备份并完成 3 项系统优化' : '已还原为优化前的原始设置'), 'success');
    } catch (reason) {
      setError(String(reason));
      setStatus(await bridge.getSystemTweaksStatus().catch(() => undefined));
    } finally {
      setBusy(false);
    }
  }

  async function scanBloatware() {
    setScanning(true);
    setHits(undefined);
    try {
      const items = await bridge.scanRunningBloatware();
      if (preview) {
        onToast('网页预览无法读取本机进程，请在 Windows 桌面端使用扫描', 'warning');
      } else {
        setHits(items);
      }
    } catch (e) {
      onToast('扫描失败：' + String(e), 'warning');
    } finally {
      setScanning(false);
    }
  }

  async function openSetting(uri: string) {
    try {
      await bridge.openWindowsSetting(uri);
    } catch (e) {
      onToast(String(e), 'warning');
    }
  }

  async function exportReport(download: boolean) {
    setSavingReport(true);
    try {
      const [hw, state] = await Promise.all([bridge.getHardwareInfo(), bridge.getSystemTweaksStatus()]);
      const report = [
        '# Apex 本机诊断',
        '- CPU：' + safeModel(hw.cpu),
        '- GPU：' + safeModel(hw.gpu),
        '- 内存：' + hw.ramGb + ' GB',
        state.supported ? `- 显示：${hw.monitorWidth} × ${hw.monitorHeight} · ${hw.refreshRate} Hz` : '- 显示：未读取',
        '## 一键安全项状态',
        ...(state.supported ? [
          '- Xbox 后台录屏：' + settingState(state.gameDvrEnabled),
          '- 系统后台捕捉：' + settingState(state.appCaptureEnabled),
          '- Windows 游戏模式：' + settingState(state.autoGameModeEnabled),
        ] : ['不支持']),
        '## 最近一次后台扫描',
        ...(!hits ? ['未扫描'] : !hits.length ? ['未检测到常见拖帧后台'] : hits.map(item =>
          `- ${item.title} (${item.processName} × ${item.count} · ${item.memoryMb} MB · ${priority[item.impact]})`)),
      ].join('\n');
      if (download) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([report], { type: 'text/markdown;charset=utf-8' }));
        link.download = 'apex-diagnostics.md';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      } else {
        const ok = await copyTextSafe(report);
        onToast(ok ? '已复制本机诊断摘要' : '复制失败，请手动复制', ok ? 'success' : 'warning');
      }
    } catch {
      onToast('读取或导出失败，请重试', 'warning');
    } finally {
      setSavingReport(false);
    }
  }

  async function copy(command: string) {
    const ok = await copyTextSafe(command);
    onToast(ok ? '已复制只读查询命令' : '复制失败，请手动复制', ok ? 'success' : 'warning');
  }

  const autoItems = [
    {
      title: '关闭 Xbox 后台录屏',
      desc: '防止打架时后台偷录，减少显卡编码占用与掉帧',
      done: status?.gameDvrEnabled === 0,
      stateLabel: settingState(status?.gameDvrEnabled),
    },
    {
      title: '关闭系统画面捕捉',
      desc: '彻底关掉 GameDVR 应用捕捉，降低桌面合成开销',
      done: status?.appCaptureEnabled === 0,
      stateLabel: settingState(status?.appCaptureEnabled),
    },
    {
      title: '开启 Windows 游戏模式',
      desc: '把更多 CPU 调度优先权留给 Apex，减少后台抢资源',
      done: status?.autoGameModeEnabled === 1,
      stateLabel: settingState(status?.autoGameModeEnabled),
    },
  ];
  const allAutoOptimized = Boolean(status?.supported && autoItems.every(i => i.done));

  const term = query.trim().toLowerCase();
  const results = systemTweaks.filter(item =>
    (!verdict || verdict === item.verdict) &&
    (!category || category === item.category) &&
    [item.title, item.summary, item.reality, item.controversy, item.howTo, item.riskNote, item.command]
      .some(value => value?.toLowerCase().includes(term))
  );

  return (
    <section className="space-y-5 text-[var(--text-primary)]">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Zap className="h-6 w-6 text-[var(--accent)]" />
            系统与电源优化
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            能一键改的直接一键改（先自动备份）；需要手动改的点一下直达对应 Windows 设置页，说人话不绕弯。
          </p>
        </div>
        {status?.backupDate && (
          <span className="rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium text-[var(--accent-text)]">
            已留还原点 · {new Date(status.backupDate).toLocaleString('zh-CN')}
          </span>
        )}
      </header>

      {/* 1. Primary 1-Click Optimization Console */}
      <div className="gemini-surface rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold">一键安全优化（推荐先点这个）</h2>
              {allAutoOptimized && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-text)]">
                  <CheckCircle2 className="h-3.5 w-3.5" /> 全部已优化
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              只修改 3 项零风险用户级 Windows 游戏开关，写入前自动备份原注册表值，不满意随时一键还原。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !status?.supported}
              onClick={() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }}
              className="liquid-glass-btn-primary inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Zap className="h-4 w-4" />
              {busy ? '正在应用…' : allAutoOptimized ? '重新备份并应用' : '一键备份并优化'}
            </button>
            <button
              type="button"
              disabled={busy || !status?.hasBackup}
              onClick={() => changeSettings('restore')}
              className="liquid-glass-btn inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-3.5 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCcw className="h-4 w-4" />
              一键还原
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {autoItems.map(item => (
            <div
              key={item.title}
              className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm">{item.title}</strong>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    item.done
                      ? 'bg-emerald-500/15 text-[var(--accent-text)]'
                      : 'bg-slate-500/10 text-[var(--text-muted)]'
                  }`}
                >
                  {status?.supported ? (item.done ? '已优化' : item.stateLabel) : '待桌面端检测'}
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">{item.desc}</p>
            </div>
          ))}
        </div>

        {preview && (
          <p className="mt-3 text-xs text-[var(--text-muted)]">
            当前为网页预览模式，点击「一键备份并优化」仅演示流程；在 Windows 桌面端打开即可真正写入并备份。
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-xs text-[var(--danger)]">{error}</p>
        )}
      </div>

      <DebloatPanel onToast={onToast} />

      {/* 2. Two-Column Action Workbench: Direct Windows Jumps + Bloatware Scanner */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Left: Direct Windows Settings */}
        <div className="gemini-surface rounded-3xl p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-1.5 text-base font-semibold">
                <SlidersHorizontal className="h-4 w-4 text-[var(--accent)]" />
                Windows 关键设置一键直达
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                系统权限不允许软件代改的项，点按钮直接弹出对应 Windows 页面照着切就行。
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {PLAIN_SHORTCUTS.map(item => (
              <button
                key={item.uri}
                type="button"
                onClick={() => openSetting(item.uri)}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-3.5 py-3 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]/50"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <strong className="text-sm text-[var(--text-primary)]">{item.title}</strong>
                    <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                      {item.badge}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{item.tip}</p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[var(--bg-card)] px-2.5 py-1.5 text-xs font-medium text-[var(--accent-text)]">
                  打开 <ExternalLink className="h-3 w-3" />
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Right: Background FPS-Killer Scanner */}
        <div className="gemini-surface flex flex-col rounded-3xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-1.5 text-base font-semibold">
                <ScanSearch className="h-4 w-4 text-[var(--accent)]" />
                后台拖帧软件扫描
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                只读扫描录屏、动态壁纸、外设工具、云同步和 Windows 常驻组件，仅提供手动操作建议。
              </p>
            </div>
            <button
              type="button"
              disabled={scanning}
              onClick={scanBloatware}
              className="liquid-glass-btn-primary inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              <ScanSearch className="h-3.5 w-3.5" />
              {scanning ? '扫描中…' : '立即扫描后台'}
            </button>
          </div>

          <div className="mt-4 flex-1">
            {hits === undefined ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-subtle)] px-5 py-8 text-center text-xs text-[var(--text-muted)]">
                <ShieldCheck className="mb-2 h-7 w-7 text-[var(--accent)] opacity-75" />
                <p className="font-medium text-[var(--text-secondary)]">点右上角「立即扫描后台」查一下有没有软件在偷吃帧数</p>
                <p className="mt-1">常见元凶：Mem Reduct / ISLC 定时清内存、Wallpaper Engine 未全屏暂停、OBS 与 Xbox 双录屏、多余浏览器后台。</p>
              </div>
            ) : hits.length === 0 ? (
              <div className="rounded-2xl bg-emerald-500/10 p-5 text-center text-sm font-medium text-[var(--accent-text)]">
                ✅ 很干净！当前没有检测到常见拖帧或争议优化后台软件。
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="text-xs font-medium text-[var(--text-secondary)]">
                  检测到 {hits.length} 个可能影响帧数的后台程序：
                </div>
                {hits.map(item => (
                  <div
                    key={item.processName}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm text-[var(--text-primary)]">
                        {item.title}
                        <span className="ml-1.5 font-normal text-[var(--text-muted)]">· {item.category}</span>
                      </strong>
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                        {priority[item.impact]} · {item.memoryMb} MB
                      </span>
                    </div>
                    <p className="mt-1.5 leading-relaxed text-[var(--text-secondary)]">{item.advice}</p>
                    {item.settingUri && (
                      <button
                        type="button"
                        onClick={() => openSetting(item.settingUri!)}
                        className="mt-2 inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                      >
                        {Object.values(shortcuts).find(s => s.uri === item.settingUri)?.label || '打开系统设置'} ↗
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Collapsible Encyclopedia (Collapsed by default so it never bloats the screen) */}
      <details className="gemini-surface group rounded-3xl p-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              进阶避坑清单：哪些优化真有用，哪些是智商税？（共 {systemTweaks.length} 项）
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              涵盖 XMP/EXPO、降压、MPO、HPET、内存清理等网传偏方的实测结论与避坑说明，按需展开查看。
            </p>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" />
        </summary>

        <div className="mt-4 space-y-4 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              className="liquid-glass-input h-9 rounded-xl px-3 text-xs"
              value={verdict}
              onChange={e => setVerdict(e.target.value)}
              aria-label="按结论筛选"
            >
              <option value="">全部结论</option>
              {Object.entries(verdictLabels).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
            <select
              className="liquid-glass-input h-9 rounded-xl px-3 text-xs"
              value={category}
              onChange={e => setCategory(e.target.value)}
              aria-label="按分类筛选"
            >
              <option value="">全部分类</option>
              {categories.map(name => <option key={name}>{name}</option>)}
            </select>
            <div className="relative min-w-[200px] flex-1">
              <Search size={14} className="absolute left-3 top-2.5 text-[var(--text-muted)]" />
              <input
                type="search"
                aria-label="搜索优化项"
                placeholder="搜关键词：HAGS、降压、XMP、内存清理…"
                className="liquid-glass-input h-9 w-full rounded-xl pl-8 pr-3 text-xs"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </div>
            <span className="font-mono text-[var(--text-muted)]">{results.length} / {systemTweaks.length}</span>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {results.map(item => (
              <article
                key={item.id}
                className="flex flex-col gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs leading-relaxed"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong className="mr-auto text-sm text-[var(--text-primary)]">{item.title}</strong>
                  <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${colors[item.verdict]}`}>
                    {item.verdictLabel}
                  </span>
                  <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                    {risks[item.risk]}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{item.summary}</p>
                <p className="text-[var(--text-muted)]"><strong className="text-[var(--text-secondary)]">实测：</strong>{item.reality}</p>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
                  {item.actionKind === 'settings-jump' && item.settingsUri ? (
                    <button
                      type="button"
                      onClick={() => openSetting(item.settingsUri!)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                    >
                      打开对应设置 ↗
                    </button>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {item.actionKind === 'auto-safe' ? '可在页面顶部一键应用' : item.howTo}
                    </span>
                  )}
                  {item.command && (
                    <button
                      type="button"
                      onClick={() => copy(item.command!)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
                    >
                      <Copy size={12} /> 复制查询命令
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      </details>

      {/* 4. Collapsible Advanced Reference & Diagnostics Export */}
      <details className="gemini-surface group rounded-3xl p-5">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              高级玩家参考：电脑优化一图流原图 & 本机配置诊断导出
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              折腾 BIOS / 降压或需要把本机硬件诊断发给朋友/AI 排查卡顿时再展开。
            </p>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" />
        </summary>

        <div className="mt-4 space-y-4 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--bg-card-subtle)] p-3.5 text-xs">
            <span className="text-[var(--text-secondary)]">
              导出本机 CPU / GPU / 显示器刷新率与安全项状态（自动隐藏敏感路径与密钥）：
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={savingReport || scanning || busy || preview}
                onClick={() => exportReport(false)}
                className="liquid-glass-btn cursor-pointer rounded-xl px-3 py-1.5 font-medium disabled:opacity-50"
              >
                复制诊断摘要
              </button>
              <button
                type="button"
                disabled={savingReport || scanning || busy || preview}
                onClick={() => exportReport(true)}
                className="liquid-glass-btn cursor-pointer rounded-xl px-3 py-1.5 font-medium disabled:opacity-50"
              >
                导出 .md
              </button>
            </div>
          </div>

          <PcOptimizeGuideSection onToast={onToast} />

          <div className="text-[11px] text-[var(--text-muted)]">
            参考来源：
            <a href={referenceVideo} target="_blank" rel="noopener noreferrer" className="ml-1 text-[var(--accent-text)] hover:underline">
              B 站 DcC-鬼切 — 电脑优化避坑思路（BV12JUKzeEGw）↗
            </a>
          </div>
        </div>
      </details>

      {/* Confirmation Dialog */}
      <dialog
        ref={dialog}
        aria-labelledby="safe-tweaks-title"
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}
        className="gemini-surface m-auto max-h-[85vh] w-[min(92vw,30rem)] rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-sm leading-6 text-[var(--text-primary)] shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-sm"
      >
        <h2 id="safe-tweaks-title" className="text-base font-semibold">确认一键备份并优化？</h2>
        {preview && (
          <p className="mt-2 rounded-xl bg-amber-500/12 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            网页预览仅模拟流程，不会修改你的系统。
          </p>
        )}
        <ul className="my-3 list-disc space-y-1 pl-5 text-xs text-[var(--text-secondary)]">
          <li>关闭 Xbox Game Bar 后台录屏（GameDVR）</li>
          <li>关闭系统后台应用捕捉（AppCapture）</li>
          <li>开启 Windows 游戏模式（Game Mode）</li>
        </ul>
        <p className="rounded-xl bg-emerald-500/10 p-3 text-xs text-[var(--accent-text)]">
          修改前会自动把你的原始注册表值备份到本地，随时可以点「一键还原」恢复原样。
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            className="liquid-glass-btn cursor-pointer rounded-xl px-4 py-2 text-xs font-medium"
            onClick={() => dialog.current?.close()}
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            className="liquid-glass-btn-primary cursor-pointer rounded-xl px-4 py-2 text-xs font-semibold text-white"
            onClick={() => changeSettings('apply')}
          >
            {preview ? '模拟应用' : '确认备份并优化'}
          </button>
        </div>
      </dialog>
    </section>
  );
}

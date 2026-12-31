import {
  bridge, isTauri, type DebloatId, type DebloatState, type DebloatStatus,
  type DetectedProcessItem, type LatencyTweakId, type LatencyTweakState,
  type LatencyTweaksStatus, type SystemTweaksStatus,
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
import { formatCpuDisplay, formatDisplaySpec, formatGpuDisplay, formatRamDisplay } from '../data/videoPresets';
import { featureDisabledMessage, isFeatureEnabled } from '../config/featureFlags';
import './SystemTweaksPage.css';

const colors: Record<Verdict, string> = {
  effective: 'bg-emerald-500/12 text-[var(--success)]',
  conditional: 'bg-blue-500/12 text-[var(--accent-text)]',
  controversial: 'bg-amber-500/12 text-[var(--warning)]',
  placebo: 'bg-slate-500/12 text-[var(--text-secondary)]',
  risky: 'bg-red-500/12 text-[var(--danger)]',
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

const latencyItems: Record<LatencyTweakId, { title: string; desc: string }> = {
  windowed_game_optimizations: {
    title: '窗口化游戏优化',
    desc: '为 Windows 11 窗口和无边框游戏启用翻转模型（SwapEffectUpgradeEnable=1）。',
  },
  mouse_raw_precision: {
    title: '关闭 Windows 指针加速',
    desc: '取消「提高指针精确度」，会改变桌面鼠标手感。',
  },
  game_dvr_fse_disable: {
    title: '关闭全屏优化',
    desc: '调整 DVR 全屏行为（GameDVR_FSEBehaviorMode=2）。',
  },
};
const latencyIds = Object.keys(latencyItems) as LatencyTweakId[];
const latencyLabels: Record<LatencyTweakState, string> = {
  optimized: '已优化',
  default: '未优化',
  mixed: '部分设置',
  unavailable: '无法读取',
};

function LatencyTweaksPanel({ onToast, onOpenSetting }: Props & { onOpenSetting: (uri: string) => void }) {
  const tweaksEnabled = isFeatureEnabled('systemTweaksAndRegistry');
  const preview = !isTauri();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const [confirmAction, setConfirmAction] = useState<'apply' | 'restore'>('apply');
  const [status, setStatus] = useState<LatencyTweaksStatus>();
  const [selected, setSelected] = useState<LatencyTweakId[]>(latencyIds);
  const [pending, setPending] = useState<'apply' | 'restore'>();
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');

  useEffect(() => {
    if (pending) return;
    let active = true;
    const refresh = () => bridge.getLatencyTweaksStatus().then(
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

  const available = latencyIds.filter(id => {
    const state = status?.states[id];
    return status?.supported && state && state !== 'optimized' && state !== 'unavailable';
  });
  // Only show planned selections when registry writes are actually enabled.
  const chosen = tweaksEnabled ? available.filter(id => selected.includes(id)) : [];
  const allOptimized = Boolean(
    status?.supported && latencyIds.every(id => status.states[id] === 'optimized'),
  );

  function requestConfirm(action: 'apply' | 'restore') {
    if (action === 'apply' && !tweaksEnabled) {
      setError(featureDisabledMessage('systemTweaksAndRegistry'));
      return;
    }
    if (pending || !status?.supported || (action === 'apply' ? !chosen.length : !status.backupDate)) return;
    setConfirmAction(action);
    if (confirmDialog.current && !confirmDialog.current.open) {
      confirmDialog.current.showModal();
    }
  }

  async function change(action: 'apply' | 'restore') {
    confirmDialog.current?.close();
    const applying = action === 'apply';
    if (applying && !tweaksEnabled) {
      setError(featureDisabledMessage('systemTweaksAndRegistry'));
      return;
    }
    if (pending || !status?.supported || (applying ? !chosen.length : !status.backupDate)) return;
    setPending(action);
    setError('');
    try {
      const next = applying
        ? await bridge.applySafeLatencyTweaks(chosen)
        : await bridge.restoreSafeLatencyTweaks();
      setStatus(next);
      const hasSkipWarning = applying && next.warnings.length > 0;
      const msg = applying
        ? hasSkipWarning
          ? '已应用其余可写低延迟项，部分受保护项已跳过'
          : `已备份并应用 ${chosen.length} 项低延迟优化`
        : '已还原低延迟注册表备份';
      onToast((preview ? '网页模拟：' : '') + msg, hasSkipWarning ? 'warning' : 'success');
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(undefined);
    }
  }

  return (
    <section aria-labelledby="latency-tweaks-title" className="sys-section">
      <div className="sys-section-head">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="latency-tweaks-title" className="sys-section-title">
              <Zap className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              输入与渲染延迟
            </h2>
            {allOptimized && <Badge tone="success">3 项全部已优化</Badge>}
          </div>
          <p className="sys-section-sub reading-width">
            只修改当前用户的设置，写入前自动备份。下方先展示本机当前状态{tweaksEnabled ? '，勾选仅代表拟应用计划' : '（当前版本已关闭应用写入，仅展示真实状态与还原入口）'}。
          </p>
        </div>
        {status?.backupDate && (
          <span className="font-mono text-xs text-[var(--accent-text)]">
            还原点 · {new Date(status.backupDate).toLocaleString('zh-CN')}
          </span>
        )}
      </div>

      <div className="sys-list">
        {latencyIds.map(id => {
          const item = latencyItems[id];
          const state = status?.states[id];
          const planned = tweaksEnabled && chosen.includes(id);
          const disabled = !tweaksEnabled || !!pending || !available.includes(id);
          const stateTone = state === 'optimized' ? 'ok' : state === 'unavailable' ? 'warn' : undefined;
          const stateText = state ? latencyLabels[state] : readError ? '读取失败' : status ? '不支持' : '读取中';
          return (
            <label
              key={id}
              data-interactive={!disabled ? 'true' : undefined}
              className={`sys-row ${planned ? 'sys-row-planned' : ''} ${disabled ? 'cursor-default' : 'cursor-pointer'}`}
            >
              <div className="sys-row-main">
                <input
                  type="checkbox"
                  aria-label={`${item.title}（${tweaksEnabled ? '加入拟应用计划' : '当前只读'}）`}
                  disabled={disabled}
                  checked={planned}
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                  onChange={() => setSelected(planned ? chosen.filter(k => k !== id) : [...chosen, id])}
                />
                <span className="min-w-0 flex-1">
                  <strong className="sys-row-title">{item.title}</strong>
                  <span className="sys-row-desc">{item.desc}</span>
                </span>
              </div>
              <div className="sys-row-status">
                {planned && <span className="sys-plan-tag">拟应用</span>}
                <span className="sys-state-label" data-tone={stateTone}>
                  当前：{stateText}
                </span>
              </div>
            </label>
          );
        })}
      </div>

      <div className="sys-actions">
        {tweaksEnabled ? (
          <button
            type="button"
            disabled={!!pending || !chosen.length}
            onClick={() => requestConfirm('apply')}
            className="sys-btn-primary primary-action"
          >
            <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            {pending === 'apply' ? '正在备份并优化…' : allOptimized ? '已全部优化' : `备份并应用 (${chosen.length} 项)`}
          </button>
        ) : (
          <span className="text-xs text-[var(--text-muted)]">应用写入已关闭 · 仅保留还原</span>
        )}
        <button
          type="button"
          disabled={!!pending || !status?.backupDate}
          onClick={() => requestConfirm('restore')}
          className="sys-btn"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          {pending === 'restore' ? '正在还原…' : '还原备份'}
        </button>
        <button
          type="button"
          onClick={() => onOpenSetting('ms-settings:display-advancedgraphics')}
          className="sys-link-btn ml-auto"
        >
          显卡设置 (HAGS/窗口优化) <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onOpenSetting('ms-settings:display-advanced')}
          className="sys-link-btn"
        >
          检查刷新率 <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>

      <details className="text-xs text-[var(--text-secondary)]">
        <summary className="cursor-pointer select-none font-medium hover:text-[var(--text-primary)]">游戏内延迟排查</summary>
        <ul className="reading-width mt-2 list-disc space-y-1 pl-5">
          <li>对比开启和关闭 NVIDIA Reflex 或 AMD Anti-Lag 的表现。</li>
          <li>显卡持续满载时，尝试降低启动项 <code className="font-mono">+fps_max</code> 的上限。</li>
          <li>检查垂直同步与 G-Sync 或 FreeSync 设置。</li>
          <li>检查无线接收器的位置和鼠标回报率。</li>
        </ul>
      </details>

      {status?.warnings.map(w => <p key={w} role="alert" className="text-xs text-[var(--warning)]">{w}</p>)}
      {(readError || error) && <p role="alert" className="text-xs text-[var(--danger)]">{readError || error}</p>}

      <dialog
        ref={confirmDialog}
        aria-labelledby="latency-confirm-title"
        onClick={e => { if (e.target === e.currentTarget) confirmDialog.current?.close(); }}
        className="sys-dialog"
      >
        <h2 id="latency-confirm-title" className="type-title">
          {confirmAction === 'apply' ? '确认备份并应用低延迟设置？' : '确认还原低延迟备份？'}
        </h2>
        {preview && (
          <p className="mt-2 rounded-lg bg-amber-500/12 px-3 py-2 text-xs text-[var(--warning)]">
            网页预览仅模拟流程，不会修改你的系统。
          </p>
        )}
        {confirmAction === 'apply' ? (
          <ul className="my-3 list-disc space-y-1 pl-5 text-xs text-[var(--text-secondary)]">
            {chosen.map(id => <li key={id}>{latencyItems[id].title}</li>)}
          </ul>
        ) : (
          <p className="my-3 text-xs text-[var(--text-secondary)]">
            将撤销本组低延迟注册表修改并恢复至上次备份值。
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="sys-btn" onClick={() => confirmDialog.current?.close()}>
            取消
          </button>
          <button
            type="button"
            disabled={!!pending || (confirmAction === 'apply' && !tweaksEnabled)}
            className="sys-btn-primary primary-action"
            onClick={() => change(confirmAction)}
          >
            {confirmAction === 'apply' ? (preview ? '模拟应用' : '确认备份并应用') : (preview ? '模拟还原' : '确认还原')}
          </button>
        </div>
      </dialog>
    </section>
  );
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
  const tweaksEnabled = isFeatureEnabled('systemTweaksAndRegistry');
  const preview = !isTauri();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const [confirmAction, setConfirmAction] = useState<'apply' | 'restore'>('apply');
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
  const chosen = tweaksEnabled ? available.filter(id => selected.includes(id)) : [];
  const allSelected = chosen.length > 0 && chosen.length === available.length;

  function requestConfirm(action: 'apply' | 'restore') {
    if (action === 'apply' && !tweaksEnabled) {
      setError(featureDisabledMessage('systemTweaksAndRegistry'));
      return;
    }
    if (pending || !status?.supported || (action === 'apply' ? !chosen.length : !status.backupDate)) return;
    setConfirmAction(action);
    if (confirmDialog.current && !confirmDialog.current.open) {
      confirmDialog.current.showModal();
    }
  }

  async function change(action: 'apply' | 'restore') {
    confirmDialog.current?.close();
    const applying = action === 'apply';
    if (applying && !tweaksEnabled) {
      setError(featureDisabledMessage('systemTweaksAndRegistry'));
      return;
    }
    if (pending || !status?.supported || (applying ? !chosen.length : !status.backupDate)) return;
    setPending(action);
    setError('');
    try {
      const next = applying
        ? await bridge.applySafeDebloatTweaks(chosen)
        : await bridge.restoreSafeDebloatTweaks();
      setStatus(next);
      setSelected([]);
      const hasSkipWarning = applying && next.warnings.length > 0;
      const message = applying
        ? hasSkipWarning
          ? '已关闭其余可写项，部分受系统权限保护项已跳过（见下方提示）'
          : `已关闭所选 ${chosen.length} 项`
        : '已还原降噪备份';
      onToast((preview ? '网页模拟：' : '') + message, hasSkipWarning ? 'warning' : 'success');
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(undefined);
    }
  }

  return (
    <section aria-labelledby="debloat-title" className="sys-section">
      <div className="sys-section-head">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="debloat-title" className="sys-section-title">
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              Windows 11 隐私与后台设置
            </h2>
            <InfoTip label="降噪备份与状态说明" content="各项首次修改前单独记录原值。还原会撤销本组历次修改，包括之后手动调整的已备份值。未设置表示沿用系统默认，部分设置表示同一组的值不一致或非常规。" />
          </div>
          <p className="sys-section-sub reading-width">
            仅修改当前用户的注册表，写入前自动备份。状态按注册表值显示，实际效果因 Windows 版本而异。
          </p>
        </div>
        {status?.backupDate && (
          <span className="font-mono text-xs text-[var(--accent-text)]">
            还原点 · {new Date(status.backupDate).toLocaleString('zh-CN')}
          </span>
        )}
      </div>

      <div className="sys-list sys-list-grid-2">
        {debloatIds.map(id => {
          const [title, description] = debloatItems[id];
          const state = status?.states[id];
          const planned = tweaksEnabled && chosen.includes(id);
          const disabled = !tweaksEnabled || !!pending || !available.includes(id);
          const stateTone = state === 'off' ? 'ok' : state === 'unavailable' ? 'warn' : undefined;
          const stateText = state ? debloatLabels[state] : readError ? '读取失败' : status ? '不支持' : '读取中';
          return (
            <label
              key={id}
              data-interactive={!disabled ? 'true' : undefined}
              className={`sys-row ${planned ? 'sys-row-planned' : ''} ${disabled ? 'cursor-default' : 'cursor-pointer'}`}
            >
              <div className="sys-row-main">
                <input
                  type="checkbox"
                  aria-label={`${title}（${tweaksEnabled ? '加入拟关闭计划' : '当前只读'}）`}
                  disabled={disabled}
                  checked={planned}
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                  onChange={() => setSelected(planned ? chosen.filter(key => key !== id) : [...chosen, id])}
                />
                <span className="min-w-0 flex-1">
                  <strong className="sys-row-title">{title}</strong>
                  <span className={`sys-row-desc ${id === 'background_apps' ? 'text-[var(--warning)]' : ''}`}>
                    {description}
                  </span>
                </span>
              </div>
              <div className="sys-row-status">
                {planned && <span className="sys-plan-tag">拟关闭</span>}
                <span className="sys-state-label" data-tone={stateTone}>
                  当前：{stateText}
                </span>
              </div>
            </label>
          );
        })}
      </div>

      <div className="sys-actions">
        {tweaksEnabled ? (
          <>
            <button
              type="button"
              disabled={!!pending || !available.length}
              onClick={() => setSelected(allSelected ? [] : available)}
              className="sys-link-btn mr-auto"
            >
              {allSelected ? '取消全选' : '全选可关闭项'} · 已选 {chosen.length} 项
            </button>
            <button
              type="button"
              disabled={!!pending || !chosen.length}
              onClick={() => requestConfirm('apply')}
              className="sys-btn-primary primary-action"
            >
              {pending === 'apply' ? '正在备份并关闭…' : '关闭所选项'}
            </button>
          </>
        ) : (
          <span className="mr-auto text-xs text-[var(--text-muted)]">应用写入已关闭 · 仅保留还原</span>
        )}
        <button
          type="button"
          disabled={!!pending || !status?.backupDate}
          onClick={() => requestConfirm('restore')}
          className="sys-btn"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          {pending === 'restore' ? '正在还原…' : '还原备份'}
        </button>
      </div>

      <p className="type-caption reading-width text-[var(--text-secondary)]">
        安全红线 · 本组不碰 Defender / 系统更新 / 商店 / Xbox / 声卡 / Tailscale / 输入法，不会结束进程。
      </p>
      {status?.warnings.map(warning => <p key={warning} role="alert" className="text-xs text-[var(--warning)]">{warning}</p>)}
      {(readError || error) && <p role="alert" className="text-xs text-[var(--danger)]">{readError || error}</p>}

      <dialog
        ref={confirmDialog}
        aria-labelledby="debloat-confirm-title"
        onClick={e => { if (e.target === e.currentTarget) confirmDialog.current?.close(); }}
        className="sys-dialog"
      >
        <h2 id="debloat-confirm-title" className="type-title">
          {confirmAction === 'apply' ? '确认关闭所选 Windows 后台/隐私项？' : '确认还原降噪备份？'}
        </h2>
        {preview && (
          <p className="mt-2 rounded-lg bg-amber-500/12 px-3 py-2 text-xs text-[var(--warning)]">
            网页预览仅模拟流程，不会修改你的系统。
          </p>
        )}
        {confirmAction === 'apply' ? (
          <ul className="my-3 list-disc space-y-1 pl-5 text-xs text-[var(--text-secondary)]">
            {chosen.map(id => <li key={id}>{debloatItems[id][0]}</li>)}
          </ul>
        ) : (
          <p className="my-3 text-xs text-[var(--text-secondary)]">
            还原会撤销本组历次修改，恢复为首次修改前记录的原始注册表值。
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="sys-btn" onClick={() => confirmDialog.current?.close()}>
            取消
          </button>
          <button
            type="button"
            disabled={!!pending || (confirmAction === 'apply' && !tweaksEnabled)}
            className="sys-btn-primary primary-action"
            onClick={() => change(confirmAction)}
          >
            {confirmAction === 'apply' ? (preview ? '模拟关闭' : '确认备份并关闭') : (preview ? '模拟还原' : '确认还原')}
          </button>
        </div>
      </dialog>
    </section>
  );
}

export function SystemTweaksPage({ onToast }: Props) {
  const tweaksEnabled = isFeatureEnabled('systemTweaksAndRegistry');
  const dialog = useRef<HTMLDialogElement>(null);
  const [dialogAction, setDialogAction] = useState<'apply' | 'restore'>('apply');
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

  function openConfirm(action: 'apply' | 'restore') {
    if (action === 'apply' && !tweaksEnabled) {
      setError(featureDisabledMessage('systemTweaksAndRegistry'));
      return;
    }
    if (busy || !status?.supported) return;
    if (action === 'restore' && !status.hasBackup) return;
    setDialogAction(action);
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }

  async function changeSettings(action: 'apply' | 'restore') {
    if (action === 'apply' && !tweaksEnabled) {
      dialog.current?.close();
      setError(featureDisabledMessage('systemTweaksAndRegistry'));
      return;
    }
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
      const cpuLabel = formatCpuDisplay(hw);
      const gpuLabel = formatGpuDisplay(hw);
      const report = [
        '# Apex 本机诊断',
        '- CPU：' + (cpuLabel === '未知' ? '未知' : safeModel(cpuLabel)),
        '- GPU：' + (gpuLabel === '未知' ? '未知' : safeModel(gpuLabel)),
        '- 内存：' + formatRamDisplay(hw),
        state.supported ? `- 显示：${formatDisplaySpec(hw)}` : '- 显示：未读取',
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
    <div className="sys-page">
      {/* Compact Mingo Header (single consolidated mode indicator) */}
      <header className="sys-page-head">
        <h1 className="sys-page-title">系统与电源优化</h1>
        <div className="sys-page-meta">
          {preview && <Badge tone="warning">网页模拟 · 不修改系统</Badge>}
          {!tweaksEnabled && <Badge tone="neutral">应用写入已关闭 · 仅保留还原</Badge>}
          {status?.backupDate && (
            <span className="font-mono text-xs text-[var(--accent-text)]">
              已留还原点 · {new Date(status.backupDate).toLocaleString('zh-CN')}
            </span>
          )}
        </div>
      </header>

      {/* 1. Windows Game Settings (single-hairline list) */}
      <section aria-labelledby="sys-game-settings-title" className="sys-section">
        <div className="sys-section-head">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="sys-game-settings-title" className="sys-section-title">Windows 游戏设置</h2>
              {allAutoOptimized && <Badge tone="success">3 项全部已优化</Badge>}
            </div>
            <p className="sys-section-sub reading-width">
              修改前会自动备份以下 3 项设置，点击应用后弹出独立确认。
            </p>
          </div>
          <div className="sys-actions">
            {tweaksEnabled && (
              <button
                type="button"
                disabled={busy || !status?.supported}
                onClick={() => openConfirm('apply')}
                className="sys-btn-primary primary-action"
              >
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                {busy ? '正在应用…' : allAutoOptimized ? '重新备份并应用' : '备份并应用'}
              </button>
            )}
            <button
              type="button"
              disabled={busy || !status?.hasBackup}
              onClick={() => openConfirm('restore')}
              className="sys-btn"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              还原备份
            </button>
          </div>
        </div>

        <div className="sys-list">
          {autoItems.map(item => (
            <div key={item.title} className="sys-row">
              <div className="min-w-0 flex-1">
                <strong className="sys-row-title">{item.title}</strong>
                <span className="sys-row-desc reading-width">{item.desc}</span>
              </div>
              <div className="sys-row-status">
                <span className="sys-state-label" data-tone={item.done ? 'ok' : undefined}>
                  当前：{status?.supported ? (item.done ? '已优化' : item.stateLabel) : '待桌面端检测'}
                </span>
              </div>
            </div>
          ))}
        </div>

        {error && (
          <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>
        )}
      </section>

      <LatencyTweaksPanel onToast={onToast} onOpenSetting={openSetting} />

      <DebloatPanel onToast={onToast} />

      {/* 2. Two-Column Action Workbench: Direct Windows Jumps + Bloatware Scanner */}
      <div className="sys-workbench">
        <section aria-labelledby="sys-shortcuts-title" className="sys-workbench-col">
          <div>
            <h2 id="sys-shortcuts-title" className="sys-section-title">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              Windows 关键设置一键直达
            </h2>
            <p className="sys-section-sub">
              系统权限不允许软件代改的项，点击直接打开对应 Windows 设置页。
            </p>
          </div>

          <div className="sys-list">
            {PLAIN_SHORTCUTS.map(item => (
              <button
                key={item.uri}
                type="button"
                onClick={() => openSetting(item.uri)}
                className="sys-shortcut-btn"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[13px] font-semibold text-[var(--text-primary)]">{item.title}</strong>
                    <span className="text-[11px] font-medium text-[var(--accent-text)]">{item.badge}</span>
                  </div>
                  <p className="sys-row-desc">{item.tip}</p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--accent-text)]">
                  打开 <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </span>
              </button>
            ))}
          </div>
        </section>

        <section aria-labelledby="sys-scanner-title" className="sys-workbench-col">
          <div className="sys-section-head">
            <div>
              <h2 id="sys-scanner-title" className="sys-section-title">
                <ScanSearch className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                后台程序
              </h2>
              <p className="sys-section-sub">只检查，不关闭程序。</p>
            </div>
            <button
              type="button"
              disabled={scanning}
              onClick={scanBloatware}
              className="sys-btn-primary primary-action"
            >
              <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
              {scanning ? '扫描中…' : '开始扫描'}
            </button>
          </div>

          <div className="flex-1">
            {hits === undefined ? (
              <div className="flex h-full min-h-[180px] flex-col items-center justify-center border-y border-[var(--border-subtle)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                <ShieldCheck className="mb-2 h-6 w-6 text-[var(--accent-text)] opacity-75" aria-hidden="true" />
                <p className="font-medium text-[var(--text-secondary)]">点击右上角「开始扫描」检查常见后台冲突项</p>
              </div>
            ) : hits.length === 0 ? (
              <div className="flex items-center justify-center gap-2 border-y border-[var(--border-subtle)] bg-emerald-500/8 p-4 text-sm font-medium text-[var(--success)]">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>未发现已知冲突项。</span>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--text-secondary)]">
                  检测到 {hits.length} 个可能影响帧数的后台程序：
                </div>
                <div className="sys-list">
                  {hits.map(item => (
                    <div key={item.processName} className="sys-row">
                      <div className="min-w-0 flex-1">
                        <strong className="sys-row-title">
                          {item.title}
                          <span className="ml-1.5 font-normal text-[var(--text-muted)]">· {item.category}</span>
                        </strong>
                        <p className="sys-row-desc reading-width text-[var(--text-secondary)]">{item.advice}</p>
                        {item.settingUri && (
                          <button
                            type="button"
                            onClick={() => openSetting(item.settingUri!)}
                            className="sys-link-btn mt-1 px-0"
                          >
                            {Object.values(shortcuts).find(s => s.uri === item.settingUri)?.label || '打开系统设置'} ↗
                          </button>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-xs font-semibold text-[var(--warning)]">
                        {priority[item.impact]} · {item.memoryMb} MB
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 3. Collapsible Encyclopedia (visible labels on all filter inputs) */}
      <details className="sys-disclosure group">
        <summary className="sys-disclosure-summary">
          <div>
            <h2 className="sys-section-title">
              进阶避坑清单：哪些优化真有用，哪些是智商税？（共 {systemTweaks.length} 项）
            </h2>
            <p className="sys-section-sub">
              涵盖 XMP/EXPO、降压、MPO、HPET、内存清理等网传偏方的实测结论与避坑说明，按需展开查看。
            </p>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>

        <div className="mt-4 space-y-4">
          <div className="sys-filter-bar">
            <div className="sys-field">
              <label htmlFor="sys-verdict-filter" className="sys-field-label">结论</label>
              <select
                id="sys-verdict-filter"
                className="sys-input cursor-pointer"
                value={verdict}
                onChange={e => setVerdict(e.target.value)}
              >
                <option value="">全部结论</option>
                {Object.entries(verdictLabels).map(([key, label]) => (
                  <option key={key} value={key}>{label}</option>
                ))}
              </select>
            </div>
            <div className="sys-field">
              <label htmlFor="sys-category-filter" className="sys-field-label">分类</label>
              <select
                id="sys-category-filter"
                className="sys-input cursor-pointer"
                value={category}
                onChange={e => setCategory(e.target.value)}
              >
                <option value="">全部分类</option>
                {categories.map(name => <option key={name}>{name}</option>)}
              </select>
            </div>
            <div className="sys-field sys-field-grow">
              <label htmlFor="sys-search-filter" className="sys-field-label">关键词</label>
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
                <input
                  id="sys-search-filter"
                  type="search"
                  placeholder="搜关键词：HAGS、降压、XMP、内存清理…"
                  className="sys-input w-full pl-8"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                />
              </div>
            </div>
            <span className="pb-2 font-mono text-xs text-[var(--text-muted)]">
              {results.length} / {systemTweaks.length}
            </span>
          </div>

          <div className="sys-list sys-list-grid-2">
            {results.map(item => (
              <article key={item.id} className="sys-row flex-col gap-1.5 text-xs leading-relaxed">
                <div className="flex w-full flex-wrap items-center gap-1.5">
                  <strong className="mr-auto text-[13.5px] text-[var(--text-primary)]">{item.title}</strong>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${colors[item.verdict]}`}>
                    {item.verdictLabel}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {risks[item.risk]}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{item.summary}</p>
                <p className="text-[var(--text-muted)]"><strong className="text-[var(--text-secondary)]">实测：</strong>{item.reality}</p>
                <div className="mt-auto flex w-full flex-wrap items-center justify-between gap-2 pt-1">
                  {item.actionKind === 'settings-jump' && item.settingsUri ? (
                    <button
                      type="button"
                      onClick={() => openSetting(item.settingsUri!)}
                      className="sys-link-btn px-0"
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
                      className="sys-link-btn px-1.5"
                    >
                      <Copy size={12} aria-hidden="true" /> 复制查询命令
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </div>
      </details>

      {/* 4. Collapsible Advanced Reference & Diagnostics Export */}
      <details className="sys-disclosure group">
        <summary className="sys-disclosure-summary">
          <div>
            <h2 className="sys-section-title">
              高级玩家参考：电脑优化一图流原图 & 本机配置诊断导出
            </h2>
            <p className="sys-section-sub">
              折腾 BIOS / 降压或需要把本机硬件诊断发给朋友/AI 排查卡顿时再展开。
            </p>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>

        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[var(--border-subtle)] py-3 text-xs">
            <span className="text-[var(--text-secondary)]">
              导出本机 CPU / GPU / 显示器刷新率与安全项状态（自动隐藏敏感路径与密钥）：
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={savingReport || scanning || busy || preview}
                onClick={() => exportReport(false)}
                className="sys-btn"
              >
                复制诊断摘要
              </button>
              <button
                type="button"
                disabled={savingReport || scanning || busy || preview}
                onClick={() => exportReport(true)}
                className="sys-btn"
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

      {/* Independent Confirmation Dialog for Windows Game Settings */}
      <dialog
        ref={dialog}
        aria-labelledby="safe-tweaks-title"
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}
        className="sys-dialog"
      >
        <h2 id="safe-tweaks-title" className="type-title">
          {dialogAction === 'apply' ? '确认一键备份并优化？' : '确认还原 Windows 游戏设置备份？'}
        </h2>
        {preview && (
          <p className="mt-2 rounded-lg bg-amber-500/12 px-3 py-2 text-xs text-[var(--warning)]">
            网页预览仅模拟流程，不会修改你的系统。
          </p>
        )}
        {dialogAction === 'apply' ? (
          <>
            <ul className="my-3 list-disc space-y-1 pl-5 text-xs text-[var(--text-secondary)]">
              <li>关闭 Xbox Game Bar 后台录屏（GameDVR）</li>
              <li>关闭系统后台应用捕捉（AppCapture）</li>
              <li>开启 Windows 游戏模式（Game Mode）</li>
            </ul>
            <p className="rounded-lg bg-emerald-500/10 p-3 text-xs text-[var(--accent-text)]">
              修改前会自动把你的原始注册表值备份到本地，随时可以点「还原备份」恢复原样。
            </p>
          </>
        ) : (
          <p className="my-3 text-xs text-[var(--text-secondary)]">
            将撤销这 3 项 Windows 游戏设置修改，并恢复至优化前备份的原始注册表值。
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="sys-btn" onClick={() => dialog.current?.close()}>
            取消
          </button>
          <button
            type="button"
            disabled={busy || (dialogAction === 'apply' && !tweaksEnabled)}
            className="sys-btn-primary primary-action"
            onClick={() => changeSettings(dialogAction)}
          >
            {dialogAction === 'apply'
              ? (preview ? '模拟应用' : '确认备份并优化')
              : (preview ? '模拟还原' : '确认还原')}
          </button>
        </div>
      </dialog>
    </div>
  );
}

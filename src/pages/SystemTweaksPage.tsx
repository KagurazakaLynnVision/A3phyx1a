import { bridge, isTauri, type DetectedProcessItem, type SystemTweaksStatus } from '../lib/tauriBridge';
import { useEffect, useRef, useState } from 'react';
import { Copy, Search, ShieldCheck, Zap } from 'lucide-react';
import { PcOptimizeGuideSection } from '../components/PcOptimizeGuideSection';
import { shortcuts, referenceVideo, categories, systemTweaks, verdictLabels, type Verdict } from '../data/systemTweaks';

const colors: Record<Verdict, string> = {
  effective: 'bg-emerald-500/10 text-emerald-800 [.dark_&]:text-emerald-300',
  conditional: 'bg-blue-500/10 text-blue-800 [.dark_&]:text-blue-300',
  controversial: 'bg-amber-500/10 text-amber-900 [.dark_&]:text-amber-300',
  placebo: 'bg-gray-500/10 text-gray-700 [.dark_&]:text-gray-200',
  risky: 'bg-red-500/10 text-red-800 [.dark_&]:text-red-300',
};
const risks = { low: '低风险', medium: '中风险', high: '高风险' };
const input = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 h-10 text-sm text-[var(--text-primary)] focus-visible:outline-[var(--accent)]';

interface Props {
  onToast: (message: string, tone: 'success' | 'warning') => void;
}

const noHits = '未检测到常见拖帧/争议优化后台';
const priority = { high: '高', medium: '中', low: '低' };
const panel = 'liquid-glass space-y-3 rounded-2xl p-4 text-sm leading-6';
const button = input + ' hover:border-[var(--accent)] disabled:opacity-50';
const steps = [
  ['清理无用后台', '先扫描，暂停闲置程序并记录基准帧时间。'],
  ['应用安全项', '备份后关闭后台录制、开启游戏模式。'],
  ['逐项调整系统', '每次只改一个开关，复测同一路线。'],
  ['最后考虑 BIOS / 降压', '先保存原参数，确认硬件支持。若不稳定，恢复默认值。'],
];

function settingState(value: number | null) {
  return value === null ? '系统默认' : value === 1 ? '开' : value === 0 ? '关' : '未知';
}

function safeModel(value: string) {
  return /^[\p{L}\p{N} ().,@+®™_-]{1,150}$/u.test(value) &&
    !/api[ _-]?key|sk-|token|[\w-]{28,}/i.test(value) ? value : '已隐藏';
}

function Diagnostics({ onToast, busy }: Props & { busy: boolean }) {
  const [hits, setHits] = useState<DetectedProcessItem[]>();
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const preview = !isTauri();

  async function scan() {
    setScanning(true);
    setHits(undefined);
    try {
      const items = await bridge.scanRunningBloatware();
      if (preview) onToast('网页预览无法读取本机进程，请使用桌面端', 'warning');
      else setHits(items);
    } catch (e) {
      onToast('扫描失败：' + String(e), 'warning');
    } finally {
      setScanning(false);
    }
  }

  async function share(download: boolean) {
    setSaving(true);
    try {
      const [hw, state] = await Promise.all([bridge.getHardwareInfo(), bridge.getSystemTweaksStatus()]);
      const report = [
        '# Apex 本机诊断',
        '- CPU：' + safeModel(hw.cpu),
        '- GPU：' + safeModel(hw.gpu),
        '- 内存：' + hw.ramGb + ' GB',
        state.supported
          ? `- 显示：${hw.monitorWidth} × ${hw.monitorHeight} · ${hw.refreshRate} Hz（读取失败时可能使用默认值，请核对）`
          : '- 显示：未读取',
        '## 安全项',
        ...(state.supported ? [
          '- GameDVR：' + settingState(state.gameDvrEnabled),
          '- 应用捕获：' + settingState(state.appCaptureEnabled),
          '- 游戏模式：' + settingState(state.autoGameModeEnabled),
          '- 还原点：' + (state.hasBackup ? '有' : '无'),
        ] : ['不支持']),
        '## 最近一次后台扫描',
        ...(!hits ? ['未扫描'] : !hits.length ? [noHits] : hits.map(item =>
          `- ${item.processName} × ${item.count} · ${item.memoryMb} MB · 排查优先级${priority[item.impact]}`)),
      ].join('\n');
      if (download) {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([report], { type: 'text/markdown;charset=utf-8' }));
        link.download = 'apex-diagnostics.md';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      } else {
        await navigator.clipboard.writeText(report);
        onToast('已复制 Markdown 诊断摘要', 'success');
      }
    } catch {
      onToast('读取或输出摘要失败，请重试或更换导出方式。', 'warning');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className={panel}>
        <h3 className="font-semibold">常用设置一键直达</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {Object.values(shortcuts).map(({ label, uri }) =>
            <SettingButton key={uri} uri={uri} onToast={onToast} label={label} />)}
        </div>
        <p className="text-xs leading-5 text-[var(--text-secondary)]">内核隔离入口打开 Windows 安全中心，请进入「设备安全性 → 内核隔离详细信息」。建议保留安全防护。</p>
      </section>
      <section className={panel}>
        <h3 className="font-semibold">拖慢性能 / 旧优化软件自检器</h3>
        <p>部分旧优化软件反而拖帧。只读扫描，不结束进程。内存占用和排查优先级仅供参考，需对比帧时间确认瓶颈。</p>
        <button className={button} disabled={scanning || saving} onClick={scan}>
          {scanning ? '扫描中…' : '扫描运行中后台软件'}
        </button>
        <div role="status">{hits && (hits.length ? '命中 ' + hits.length + ' 种进程' : noHits)}</div>
        {hits?.map(item => (
          <div key={item.processName} className="space-y-1 rounded-xl bg-[var(--bg-card-subtle)] p-3">
            <div className="flex flex-wrap justify-between gap-1">
              <strong>{item.title} · {item.category}</strong>
              <span className="text-xs">排查优先级 · {priority[item.impact]}</span>
            </div>
            <p className="text-xs tabular-nums">{item.processName} × {item.count} · {item.memoryMb} MB</p>
            <p>{item.advice}</p>
            {item.settingUri && <SettingButton uri={item.settingUri} onToast={onToast}
              label={Object.values(shortcuts).find(s => s.uri === item.settingUri)?.label} />}
          </div>
        ))}
      </section>
      <section className={panel + ' lg:col-span-2'}>
        <h3 className="font-semibold">本机诊断摘要 · Markdown</h3>
        <p>只包含硬件、显示参数、最近扫描命中项和安全项状态。排除用户名、完整路径和 API Key。不会自动上传，可自行粘贴给 AI 分析。</p>
        {preview ? <p>网页预览不生成本机报告，请在桌面端复制或导出。</p> :
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={saving || scanning || busy} onClick={() => share(false)}>复制诊断摘要</button>
            <button className={button} disabled={saving || scanning || busy} onClick={() => share(true)}>导出 .md</button>
          </div>}
      </section>
    </div>
  );
}

function SettingButton({ uri, label = '直达系统设置', onToast }: Props & { uri: string; label?: string }) {
  return <button className={button} onClick={() =>
    bridge.openWindowsSetting(uri).catch(e => onToast(String(e), 'warning'))}>{label} ↗</button>;
}

export function SystemTweaksPage({ onToast }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<SystemTweaksStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
      onToast((preview ? '网页模拟：' : '') + (applying ? '已备份并应用两项设置' : '已还原备份'), 'success');
    } catch (reason) {
      setError(String(reason));
      setStatus(await bridge.getSystemTweaksStatus().catch(() => undefined));
    } finally {
      setBusy(false);
    }
  }

  const [query, setQuery] = useState('');
  const [verdict, setVerdict] = useState('');
  const [category, setCategory] = useState('');
  const term = query.trim().toLowerCase();
  const results = systemTweaks.filter(item =>
    (!verdict || verdict === item.verdict) &&
    (!category || category === item.category) &&
    [item.title, item.summary, item.reality, item.controversy, item.howTo, item.riskNote, item.command]
      .some(value => value?.toLowerCase().includes(term))
  );

  async function copy(command: string) {
    try {
      await navigator.clipboard.writeText(command);
      onToast('已复制只读查询命令', 'success');
    } catch {
      onToast('复制失败，请手动选择并复制命令。', 'warning');
    }
  }

  return (
    <section className="space-y-5 text-[var(--text-primary)]">
      <header className="space-y-3">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <Zap className="text-[var(--accent)]" />系统与电源优化
        </h1>
        <h2 className="text-xl font-semibold">实操工作台</h2>
        <section className={panel}>
          <h3 className="font-semibold">推荐执行顺序</h3>
          <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {steps.map(([title, note], i) => (
              <li key={title} className="rounded-xl bg-[var(--bg-card-subtle)] p-3">
                <strong><span className="mr-2 text-[var(--accent-text)]">0{i + 1}</span>{title}</strong>
                <p className="text-xs leading-5 text-[var(--text-secondary)]">{note}</p>
                {i === 3 && <a href={referenceVideo} target="_blank" rel="noopener noreferrer" className="underline">参考视频 ↗</a>}
              </li>
            ))}
          </ol>
        </section>
        <PcOptimizeGuideSection onToast={onToast} />
        <p className="flex items-start gap-2 rounded-2xl bg-[var(--warning-soft)] p-4 text-sm leading-6">
          <ShieldCheck size={18} className="mt-0.5 shrink-0" />
          仅对 2 项低风险用户级 Windows 设置提供自动备份与一键切换（游戏模式 / 关闭后台录制），其余涉及驱动、BIOS、电压与管理员权限的项均须按步骤手动操作。
        </p>
        <div className="liquid-glass flex flex-wrap items-center gap-3 rounded-2xl p-4 text-sm">
          <h3 className="font-semibold">安全自动项</h3>
          <button className="flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 font-semibold text-white disabled:opacity-50"
            disabled={busy || !status?.supported} onClick={() => dialog.current?.showModal()}>
            <Zap size={16} />一键备份并应用
          </button>
          <button className={input + ' disabled:opacity-50'} disabled={busy || !status?.hasBackup}
            onClick={() => changeSettings('restore')}>一键还原备份</button>
          <div aria-live="polite" className="text-xs leading-5 text-[var(--text-secondary)]">
            {preview && <strong>网页预览 · 仅模拟，不修改系统或写入文件<br /></strong>}
            {busy ? '正在处理…' : !status ? (error ? '' : '正在读取设置…') : !status.supported
              ? '仅 Windows 支持自动应用系统设置'
              : status.backupDate ? '还原点 · ' + new Date(status.backupDate).toLocaleString('zh-CN') : '暂无备份'}
            {status?.supported && <div>GameDVR · {settingState(status.gameDvrEnabled)}　应用捕获 · {settingState(status.appCaptureEnabled)}
             　游戏模式 · {settingState(status.autoGameModeEnabled)}</div>}
          </div>
          {error && <p role="alert" className="w-full break-all text-[var(--warning)]">{error}</p>}
        </div>
        <Diagnostics busy={busy} onToast={onToast} />
        <dialog ref={dialog} aria-labelledby="safe-tweaks-title"
          className="m-auto max-h-[90vh] w-[min(92vw,36rem)] overflow-y-auto rounded-3xl bg-[var(--bg-input)] p-6 text-sm leading-6 text-[var(--text-primary)] shadow-xl backdrop:bg-black/50 backdrop:backdrop-blur-sm">
          <h2 id="safe-tweaks-title" className="text-lg font-semibold">✅ 将自动备份并应用（2 项）</h2>
          {preview && <strong>网页预览仅模拟流程，不写入文件或注册表。</strong>}
          <ul className="my-3 list-disc pl-5">
            <li>关闭 Xbox Game Bar 后台录制（GameDVR）</li>
            <li>开启 Windows 游戏模式（Game Mode）</li>
          </ul>
          <p className="rounded-xl bg-emerald-500/10 p-3">写入前自动备份原注册表值到软件数据目录，可随时一键还原。重复应用会另存快照，一键还原仍使用首次应用前的值。</p>
          <h3 className="mb-2 mt-5 font-semibold">⚠️ 无法自动更改 / 需手动按顺序设置</h3>
          <ol className="list-decimal space-y-2 pl-5">
            <li>BIOS 内存超频：重启进 BIOS → 确认硬件支持后开启 XMP / EXPO，验证稳定性并对比 1% Low。</li>
            <li>驱动与帧率组合：NVIDIA 控制面板或对应驱动 → 开启 G-Sync / FreeSync，游戏内按支持情况开启 Reflex，按需限帧。</li>
            <li>电源计划（按 CPU 区分）：控制面板 → 电源选项。不同 CPU 的调度需求不同，AMD X3D 建议保持「平衡」。</li>
            <li>以下项不自动修改 / 不推荐盲改：GPU/CPU 降压与 PBO2 因硬件而异，需压力测试。关闭 VBS 内核隔离会降低安全性。MPO、HPET 和内存清理缺乏普遍收益，仅在排查特定故障时考虑。</li>
          </ol>
          <div className="mt-5 flex justify-end gap-3">
            <button className={input} onClick={() => dialog.current?.close()}>取消</button>
            <button className="rounded-xl bg-[var(--accent)] px-4 font-semibold text-white"
              disabled={busy} onClick={() => changeSettings('apply')}>{preview ? '确认模拟应用' : '确认备份并应用'}</button>
          </div>
        </dialog>
        <p className="text-sm leading-6 text-[var(--text-secondary)]">
          “实测有效”指特定条件下可测的收益，不代表每台电脑都能提高帧率。建议在靶场重复同一路线，每次只改一项，对比帧时间和 1% 低帧。
        </p>
      </header>
      <div className="liquid-glass flex flex-wrap items-end gap-3 rounded-3xl p-4 text-xs">
        <label className="grid grow gap-2">结论分级
          <select className={input} value={verdict} onChange={e => setVerdict(e.target.value)}>
            <option value="">全部</option>
            {Object.entries(verdictLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="grid grow gap-2">分类
          <select className={input} value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">全部</option>
            {categories.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <label className="relative flex-auto">
          <Search size={16} className="absolute left-3 top-3 text-[var(--text-muted)]" />
          <input type="search" aria-label="搜索优化项" placeholder="搜索 HAGS、降压、鼠标…" className={input + ' w-full pl-9'}
            value={query} onChange={e => setQuery(e.target.value)} />
        </label>
        <span role="status" className="w-14 text-center leading-10 tabular-nums">{results.length} / {systemTweaks.length}</span>
      </div>
      {!results.length && (
        <div className="py-12 text-center text-sm">
          没有匹配的优化项。
          <button className="cursor-pointer text-[var(--accent-text)]" onClick={() => {
            setCategory('');
            setVerdict('');
            setQuery('');
          }}>清除筛选</button>
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-5">
        {results.map(item => (
          <article key={item.id} className="liquid-glass flex min-w-0 flex-col gap-3 rounded-3xl p-5 text-sm leading-6 text-[var(--text-secondary)]">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
              <span className="mr-auto">{item.category}</span>
              <span className={'rounded-full px-2.5 py-1 ' + colors[item.verdict]}>{item.verdictLabel}</span>
              <span className="rounded-full border border-[var(--border-strong)] px-2 py-1">{risks[item.risk]}</span>
            </div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              {item.title}
              {item.sourceUrl && (
                <a href="#system-ref-1" className="ml-1 font-mono text-[10px] align-super text-[var(--accent-text)] opacity-75 hover:opacity-100 hover:underline" title="查看参考资料">[1]</a>
              )}
            </h2>
            <div>
              {item.actionKind === 'settings-jump' && item.settingsUri
                ? <SettingButton uri={item.settingsUri} onToast={onToast} />
                : <span className="rounded-full bg-[var(--bg-card-subtle)] px-3 py-1 text-xs font-medium">
                    {item.actionKind === 'auto-safe' ? '上方一键应用' : '需手动/BIOS 调整'}
                  </span>}
            </div>
            <p>{item.summary}</p>
            <div>
              <h3 className="font-semibold text-[var(--text-primary)]">到底有没有用（实测说明）</h3>
              <p>{item.reality}</p>
            </div>
            {item.controversy && <p><strong className="mr-2 text-[var(--text-primary)]">争议点</strong>{item.controversy}</p>}
            <div className="mt-auto rounded-2xl bg-[var(--bg-card-subtle)] p-3">
              <h3 className="font-semibold text-[var(--text-primary)]">安全操作/回退提示</h3>
              <p>{item.riskNote}</p>
              <p>{item.howTo}</p>
              {item.sourceUrl && (
                <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">查看 B站原视频</a>
              )}
              {item.command && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <code className="select-text">{item.command}</code>
                  <button onClick={() => item.command && copy(item.command)}
                    className="flex cursor-pointer items-center gap-1 rounded-full px-2 text-xs text-[var(--accent-text)] hover:bg-[var(--bg-hover)]">
                    <Copy size={14} />复制只读命令
                  </button>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>
      <footer id="system-ref-1" className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-4 py-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
        <div className="mb-1 font-semibold text-[var(--text-secondary)]">参考资料</div>
        <div>
          <span className="mr-1.5 font-mono text-[10px]">[1]</span>
          <a href={referenceVideo} target="_blank" rel="noopener noreferrer" className="text-[var(--accent-text)] hover:underline">
            B 站 DcC-鬼切 — AI 电脑优化思路与风险提醒（BV12JUKzeEGw · 2026-12-15，灵感 @51972）
          </a>
        </div>
      </footer>
    </section>
  );
}

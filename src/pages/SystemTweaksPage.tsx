import { bridge, isTauri, type SystemTweaksStatus } from '../lib/tauriBridge';
import { useEffect, useRef, useState } from 'react';
import { Copy, Search, ShieldCheck, Zap } from 'lucide-react';
import { categories, systemTweaks, verdictLabels, type Verdict } from '../data/systemTweaks';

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

export function SystemTweaksPage({ onToast }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [status, setStatus] = useState<SystemTweaksStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const preview = !isTauri();

  useEffect(() => {
    let active = true;
    bridge.getSystemTweaksStatus().then(
      value => { if (active) setStatus(value); },
      reason => { if (active) setError(String(reason)); },
    );
    return () => { active = false; };
  }, []);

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
        <p className="flex items-start gap-2 rounded-2xl bg-[var(--warning-soft)] p-4 text-sm leading-6">
          <ShieldCheck size={18} className="mt-0.5 shrink-0" />
          仅对 2 项低风险用户级 Windows 设置提供自动备份与一键切换（游戏模式 / 关闭后台录制），其余涉及驱动、BIOS、电压与管理员权限的项均须按步骤手动操作。
        </p>
        <div className="liquid-glass flex flex-wrap items-center gap-3 rounded-2xl p-4 text-sm">
          <button className="flex items-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 font-semibold text-white disabled:opacity-50"
            disabled={busy || !status?.supported} onClick={() => dialog.current?.showModal()}>
            <Zap size={16} />一键应用实测有效（安全项）
          </button>
          <button className={input + ' disabled:opacity-50'} disabled={busy || !status?.hasBackup}
            onClick={() => changeSettings('restore')}>一键还原备份</button>
          <div aria-live="polite" className="text-xs leading-5 text-[var(--text-secondary)]">
            {preview && <strong>网页预览 · 仅模拟，不修改系统或写入文件<br /></strong>}
            {busy ? '正在处理…' : !status ? (error ? '' : '正在读取设置…') : !status.supported
              ? '仅 Windows 支持自动应用系统设置'
              : status.backupDate ? '还原点 · ' + new Date(status.backupDate).toLocaleString('zh-CN') : '暂无备份'}
            {status?.supported && <div>后台录制{status.gameDvrEnabled === 0 && status.appCaptureEnabled === 0 ? '已设为关闭' : '未同时设为关闭'}
              · 游戏模式{status.autoGameModeEnabled === 1 ? '已设为开启' : '未显式开启'}</div>}
          </div>
          {error && <p role="alert" className="w-full break-all text-[var(--warning)]">{error}</p>}
        </div>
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
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">{item.title}</h2>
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
    </section>
  );
}

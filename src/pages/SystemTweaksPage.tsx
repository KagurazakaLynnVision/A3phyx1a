import { useState } from 'react';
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
          仅供安全参考：本页不会自动修改系统注册表、电源策略或电压；涉及降压/超频/核心隔离的改动请自行权衡稳定性与安全风险
        </p>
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

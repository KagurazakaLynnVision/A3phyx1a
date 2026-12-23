import { useState } from 'react';
import { Copy, Download, ExternalLink, FileCode, ListChecks, Terminal, BookOpen } from 'lucide-react';
import {
  R5_DOWNLOAD_URL, R5_LAUNCH_OPTIONS, R5_LOW_SHADOW_SNIPPET,
  R5_REFERENCES, R5_SETUP_STEPS, getR5LowShadowSnippet,
} from '../data/r5Community';

const external = { target: '_blank', rel: 'noopener noreferrer' };
const panel = 'gemini-surface space-y-4 rounded-3xl p-5';
const heading = 'flex items-center gap-2 text-base font-semibold text-[var(--text-primary)] [&>svg]:text-[var(--accent)]';
const action = 'inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-4 py-2 text-sm font-medium text-[var(--accent-text)] hover:brightness-95 disabled:cursor-default disabled:opacity-50';
const field = 'rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-[var(--text-primary)]';
const preview = 'select-text overflow-x-auto rounded-2xl bg-[var(--bg-card-subtle)] p-4 font-mono text-xs leading-6 text-[var(--text-primary)]';
const check = 'size-4 shrink-0 cursor-pointer accent-[var(--accent)]';

function downloadSnippet(content: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  link.download = 'config_default_pc_r5_snippet.cfg';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

interface Props {
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function R5CommunityPage({ onToast }: Props) {
  const [enabled, setEnabled] = useState(() => R5_LAUNCH_OPTIONS.map(option => option.defaultOn));
  const [fps, setFps] = useState('0');
  const [sensitivity, setSensitivity] = useState('');
  const [done, setDone] = useState(() => R5_SETUP_STEPS.map(() => false));
  const command = R5_LAUNCH_OPTIONS.filter((_, i) => enabled[i])
    .map(option => 'presets' in option ? `${option.command} ${fps}` : option.command).join(' ');
  const snippet = getR5LowShadowSnippet(sensitivity);
  const invalid = !!sensitivity.trim() && snippet === R5_LOW_SHADOW_SNIPPET;

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      onToast('已复制到剪贴板', 'success');
    } catch {
      onToast('复制失败，请选中预览内容手动复制', 'warning');
    }
  }

  return (
    <div className="space-y-6 text-sm leading-6 text-[var(--text-secondary)]">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">R5 社区服</h1>
        <a {...external} href={R5_DOWNLOAD_URL} className={action}>
          <Download size={16} />下载 R5Reloaded [1]
        </a>
      </header>
      <aside className="rounded-2xl bg-[var(--warning-soft)] px-5 py-3 text-[var(--warning)]">
        <strong>独立目录 · 勿覆盖官服</strong>
        <p>进官服前请先完全退出 R5 客户端，避免与 <strong>EA Javelin Anticheat</strong> 冲突。</p>
      </aside>

      <section className={panel}>
        <h2 className={heading}><Terminal size={18} />R5 启动项生成器</h2>
        <div className="grid gap-3 xl:grid-cols-2">
          {R5_LAUNCH_OPTIONS.map((option, i) => (
            <div key={option.command} className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] p-3">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input type="checkbox" className={check} checked={enabled[i]}
                  onChange={() => setEnabled(prev => prev.map((v, j) => i === j ? !v : v))} />
                <span className="min-w-0">
                  {option.label}
                  <code className="block break-all text-xs text-[var(--text-muted)]">{option.command}</code>
                </span>
              </label>
              {'presets' in option && (
                <select aria-label="帧率上限" className={field} value={fps} disabled={!enabled[i]}
                  onChange={e => setFps(e.target.value)}>
                  {option.presets.map(value => <option key={value}>{value}</option>)}
                </select>
              )}
            </div>
          ))}
        </div>
        <pre className={preview + ' whitespace-pre-wrap break-all'}>{command || '请选择启动项'}</pre>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>粘贴到启动器 Settings → Advanced Settings 的启动项中。[2]</span>
          <button className={action} disabled={!command} onClick={() => copy(command)}><Copy size={15} />复制启动项</button>
        </div>
      </section>

      <section className={panel}>
        <h2 className={heading}><FileCode size={18} />R5 简洁低光影画面配置</h2>
        <p>仅收录视频画面中可核实的片段 [3]，请勿用它覆盖整个文件。{' '}
          <a {...external} className="text-[var(--accent-text)] hover:underline" href={R5_REFERENCES[3].url}>
            查看完整配置原文 [4] <ExternalLink className="inline" size={14} />
          </a>
        </p>
        <div className="space-y-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 text-xs leading-relaxed">
          <div className="font-semibold text-[var(--text-primary)]">原理与必看说明（为什么必须填灵敏度 & 怎么开启橡皮泥画质）</div>
          <p>
            • <strong>为什么必须填自己的灵敏度：</strong>R5 启用「橡皮泥 / 简洁低光影画质」的原理，是把画质命令写进默认键鼠配置 <code>config_default_pc.cfg</code>，再通过游戏内重置键鼠重新加载。由于重置键鼠会同步覆盖你的灵敏度与按键，所以必须先在这里填入<strong>你自己的鼠标灵敏度</strong>（并把官服键位粘贴进该文件），否则一按重置手感就全乱了。
          </p>
          <p>
            • <strong>进社区服如何启用橡皮泥画质：</strong>进入 R5 社区服后，打开游戏内<strong>「设置 → 鼠标/键盘」</strong>并点击<strong>「重置键鼠设置（恢复默认）」</strong>即可立即生效低光影橡皮泥画质。
            <strong className="text-[var(--warning)]"> 注意：是重置「键鼠设置」，不是重置「画面/视频设置」！</strong>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="mr-auto flex flex-wrap items-center gap-2">鼠标灵敏度
            <input className={field + ' w-40'} inputMode="decimal" placeholder="填入你的游戏内灵敏度" value={sensitivity}
              aria-invalid={invalid} onChange={e => setSensitivity(e.target.value)} />
          </label>
          <button className={action} disabled={invalid} onClick={() => copy(snippet)}><Copy size={15} />复制片段</button>
          <button className={action} disabled={invalid} onClick={() => downloadSnippet(snippet)}><Download size={15} />下载 .cfg</button>
        </div>
        {invalid && <p role="alert" className="text-[var(--warning)]">请输入整数或小数，留空可保留占位符。</p>}
        <pre className={preview}><code>{snippet}</code></pre>
        <ol className="list-decimal space-y-2 pl-5 break-words">
          <li>在 R5 启动器的右键菜单或设置中选择 Open Directory → 找到 <code>config_default_pc.cfg</code>。只编辑 R5 目录下的文件。</li>
          <li>在上方填入自己的鼠标灵敏度（替换片段中的「你的灵敏度」），并从官服 <code className="break-all">{String.raw`Saved Games\Respawn\Apex\local\settings.cfg`}</code> 复制键位绑定，粘贴到 R5 文件中注释标明的位置。请勿修改官服文件。</li>
          <li>进入 R5 社区服（及每回合/换图后若画质恢复默认）时，打开游戏设置 → <strong>鼠标/键盘</strong> → 点击<strong>重置键鼠设置</strong>（注意不是画面设置）即可重新加载 <code>config_default_pc.cfg</code> 并启用橡皮泥画质。</li>
        </ol>
        <p className="text-[var(--text-muted)]">Rn422 更推荐键鼠玩家使用低光影配置。[3]</p>
      </section>

      <section className={panel}>
        <h2 className={heading}><ListChecks size={18} />下载安装与进服步骤清单 [2]
          <span className="ml-auto text-sm text-[var(--accent-text)]">{done.filter(Boolean).length} / {done.length}</span>
        </h2>
        {R5_SETUP_STEPS.map((step, i) => (
          <label key={step} className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" className={check + ' mt-1'} checked={done[i]}
              onChange={() => setDone(prev => prev.map((v, j) => i === j ? !v : v))} />
            <span className={done[i] ? 'text-[var(--text-muted)] line-through' : ''}>{i + 1}. {step}</span>
          </label>
        ))}
      </section>

      <section className={panel}>
        <h2 className={heading}><BookOpen size={18} />参考资料</h2>
        <ol className="space-y-2">
          {R5_REFERENCES.map(({ label, url }, i) => (
            <li key={url}>
              <a {...external} href={url} className="text-[var(--accent-text)] hover:underline">
                [{i + 1}] {label} <ExternalLink className="inline" size={14} />
              </a>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

import { useRef, useState } from 'react';
import { Copy, Gamepad2, Info, ShieldCheck } from 'lucide-react';
import {
  CONTROLLER_LAYOUT_PRESETS,
  type ControllerLayoutPreset,
  PadBrand,
  formatPadToken,
} from '../data/controllerLayouts';

const isSafeControllerImage = (file: string) => /^[a-zA-Z0-9_-]+\.(webp|png|jpe?g)$/.test(file);
const controllerImageSrc = (file: string) => `${import.meta.env.BASE_URL}controller/${file}`;

const groups = [
  { title: '通用基础布局', presets: CONTROLLER_LAYOUT_PRESETS.filter(p => p.group !== 'pro') },
  { title: '海内外职业选手实拍', presets: CONTROLLER_LAYOUT_PRESETS.filter(p => p.group === 'pro') },
];

function ScreenshotGallery({ preset }: { preset: ControllerLayoutPreset }) {
  const images = preset.screenshotImages?.filter(({ file }) => isSafeControllerImage(file));
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [original, setOriginal] = useState(false);
  if (!images?.length) return null;
  const current = images[index];

  return (
    <section className="gemini-surface space-y-4 rounded-3xl p-5 text-xs text-[var(--text-primary)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{preset.name}（{preset.enName}）</h3>
          <div className="mt-1 flex flex-wrap gap-x-4 text-[var(--text-muted)]">
            {preset.sourceLabel && <span>来源：{preset.sourceLabel}</span>}
            {preset.verifiedDate && <span>核验日期：{preset.verifiedDate}</span>}
          </div>
        </div>
        {preset.sourceUrl && (
          <a href={preset.sourceUrl} target="_blank" rel="noopener noreferrer"
            className="rounded-xl bg-[var(--accent-soft)] px-3 py-2 font-medium text-[var(--accent-text)] hover:underline">
            查看原视频
          </a>
        )}
      </div>
      <div className={`grid grid-cols-1 gap-4 ${images.length > 1 ? 'md:grid-cols-2' : ''}`}>
        {images.map(({ file, caption }, i) => (
          <figure key={file}>
            <button
              type="button"
              aria-label={`放大查看：${caption}`}
              aria-haspopup="dialog"
              className="block w-full cursor-zoom-in overflow-hidden rounded-2xl focus-visible:outline-[var(--accent)]"
              onClick={() => {
                setIndex(i);
                setOriginal(false);
                if (dialog.current && !dialog.current.open) dialog.current.showModal();
              }}
            >
              <img className="block w-full" src={controllerImageSrc(file)} alt={caption} />
            </button>
            <figcaption className="mt-2 text-[var(--text-secondary)]">{caption}</figcaption>
          </figure>
        ))}
      </div>
      <dialog
        ref={dialog}
        aria-label={`${preset.name} 实拍截图`}
        className="fixed inset-0 m-auto max-h-none w-full max-w-none bg-transparent p-0 text-white backdrop:bg-black/90"
        onClick={event => {
          if (event.target instanceof Element && event.target.hasAttribute('data-backdrop')) {
            event.currentTarget.close();
          }
        }}
      >
        <div data-backdrop className="flex h-dvh flex-col gap-3 p-4 md:p-8">
          <div className="flex flex-wrap items-center gap-3">
            <span className="mr-auto">{current.caption}</span>
            <button type="button" className="cursor-pointer rounded-xl bg-white/15 px-3 py-2 hover:bg-white/25"
              onClick={() => setOriginal(value => !value)}>
              {original ? '适应宽度' : '原始比例'}
            </button>
            <button type="button" className="cursor-pointer rounded-xl bg-white/15 px-3 py-2 hover:bg-white/25"
              onClick={() => dialog.current?.close()}>
              关闭
            </button>
          </div>
          <div data-backdrop key={current.file} tabIndex={0} className="flex flex-1 overflow-auto overscroll-contain">
            <img className={`m-auto h-auto shrink-0 ${original ? 'w-auto max-w-none' : 'w-full'}`}
              src={controllerImageSrc(current.file)} alt={current.caption} />
          </div>
        </div>
      </dialog>
    </section>
  );
}

interface ControllerLayoutsPanelProps {
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function ControllerLayoutsPanel({ onToast }: ControllerLayoutsPanelProps) {
  const [selectedId, setSelectedId] = useState<string>('button_puncher');
  const [brand, setBrand] = useState<PadBrand>('xbox');

  const preset =
    CONTROLLER_LAYOUT_PRESETS.find((p) => p.id === selectedId) ??
    CONTROLLER_LAYOUT_PRESETS[0];

  const hasBindings = preset.bindings.length > 0;
  const handleCopy = async () => {
    const title = `${preset.name} (${preset.enName})`;
    const lines = hasBindings
      ? [
          `Apex 手柄布局参考：${title} [${brand === 'xbox' ? 'Xbox' : 'PlayStation'}]`,
          `适用：${preset.recommendedFor}`,
          ...preset.bindings.map((b) => `- ${b.action}: ${formatPadToken(b.key, brand)}${b.note ? ` (${b.note})` : ''}`),
          ...(preset.paddleHint ? [`背键建议：${preset.paddleHint}`] : []),
        ]
      : [
          `Apex 手柄设置参考：${title}`,
          ...(preset.sourceLabel ? [`来源：${preset.sourceLabel}`] : []),
          ...(preset.sourceUrl ? [preset.sourceUrl] : []),
          preset.summary,
          '配套游戏内推荐项：',
          ...preset.inGameExtras.map(line => `- ${line}`),
        ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      onToast(`已复制「${preset.name}」${hasBindings ? '手柄键位参考' : '手柄设置参考'}`, 'success');
    } catch {
      onToast('复制失败，请手动选中复制', 'warning');
    }
  };

  return (
    <div className="space-y-5">
      <div
        role="note"
        className="gemini-surface flex items-start gap-3 rounded-2xl border px-4 py-3.5"
        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">需在游戏内手动修改（本软件暂不支持自动写入手柄布局）</h2>
          <p className="mt-1 text-xs leading-relaxed">
            手柄按键布局与灵敏度 / ALC 不会由小水怪实验室自动修改您的配置文件。请参考下方布局，前往游戏内「设置 → 手柄 → 按键配置」（或 Steam 控制器输入 / 手柄厂商驱动）手动调整。
          </p>
        </div>
      </div>

      {/* Layout preset selector + Xbox/PS toggle */}
      <div className="gemini-surface rounded-3xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            <Gamepad2 className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            选择手柄布局预设（共 {CONTROLLER_LAYOUT_PRESETS.length} 套）
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasBindings && (
              <div className="flex rounded-xl border p-0.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
                {(
                  [
                    { id: 'xbox', label: 'Xbox (A/B/X/Y)' },
                    { id: 'ps', label: 'PS (×/○/□/△)' },
                  ] as const
                ).map((item) => {
                  const active = brand === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setBrand(item.id)}
                      className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                        color: active ? 'var(--accent-text)' : 'var(--text-muted)',
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              <Copy className="h-3.5 w-3.5" />
              {hasBindings ? '复制当前布局' : '复制当前设置'}
            </button>
          </div>
        </div>

        {groups.map(({ title, presets }) => (
          <section key={title}>
            <h3 className="mb-2 text-xs font-semibold text-[var(--text-secondary)]">{title}（{presets.length} 套）</h3>
            <div className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${presets[0]?.group === 'pro' ? 'xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
              {presets.map((p) => {
                const active = p.id === preset.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedId(p.id)}
                    className="cursor-pointer rounded-2xl border p-3 text-left transition-all"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-xs font-semibold" style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                        {p.name}
                      </span>
                      <span className="font-mono text-[10px]" style={{ color: active ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                        {p.enName}
                      </span>
                    </div>
                    {p.group === 'pro' ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                        <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--accent-text)]">{p.region}</span>
                        <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5">实拍截图</span>
                        {p.verifiedDate}
                      </div>
                    ) : (
                      <div className="mt-1 text-[10.5px]" style={{ color: active ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                        {p.tag}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <ScreenshotGallery key={preset.id} preset={preset} />

      <div className={hasBindings ? 'grid grid-cols-1 gap-4 lg:grid-cols-[1.35fr_1fr]' : undefined}>
        {hasBindings && (
          <div className="gemini-surface overflow-hidden rounded-3xl">
            <div className="flex items-center justify-between border-b px-5 py-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div>
                <div className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {preset.name}（{preset.enName}）
                </div>
                <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  高亮项为相对于游戏默认布局的改动键位
                </div>
              </div>
              <span className="rounded-full px-2.5 py-0.5 font-mono text-[10.5px] font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                {brand === 'xbox' ? 'Xbox 键位' : 'PlayStation 键位'}
              </span>
            </div>

            <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {preset.bindings.map((row) => (
                <div key={row.action} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      {row.action}
                    </span>
                    {row.note && (
                      <span className="ml-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {row.note}
                      </span>
                    )}
                  </div>
                  <kbd
                    className="shrink-0 rounded-xl border px-3 py-1 font-mono text-xs font-semibold"
                    style={{
                      borderColor: row.changed ? 'var(--accent)' : 'var(--border-strong)',
                      backgroundColor: row.changed ? 'var(--accent-soft)' : 'var(--bg-card)',
                      color: row.changed ? 'var(--accent-text)' : 'var(--text-primary)',
                    }}
                  >
                    {formatPadToken(row.key, brand)}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className={hasBindings ? 'space-y-4' : 'grid grid-cols-1 gap-4 md:grid-cols-2'}>
          <div className="gemini-surface rounded-3xl p-5 text-xs leading-relaxed">
            <div className="mb-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
              适用人群与握法说明
            </div>
            {!hasBindings && <p className="mb-2 text-[var(--text-muted)]">适用：{preset.recommendedFor}</p>}
            <p style={{ color: 'var(--text-secondary)' }}>{preset.summary}</p>
            <p className="mt-2.5 rounded-2xl p-3 text-[11.5px]" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
              <strong>握法提示：</strong>{preset.gripTip}
            </p>
            {preset.paddleHint && (
              <p className="mt-2.5 rounded-2xl p-3 text-[11.5px]" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                <strong>背键映射建议：</strong>{preset.paddleHint}
              </p>
            )}
          </div>

          <div className="gemini-surface rounded-3xl p-5 text-xs">
            <div className="mb-2.5 flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
              <ShieldCheck className="h-4 w-4" style={{ color: 'var(--success)' }} />
              配套游戏内推荐项
            </div>
            <ul className="space-y-1.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
              {preset.inGameExtras.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

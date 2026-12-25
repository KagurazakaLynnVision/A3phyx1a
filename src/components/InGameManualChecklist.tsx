import { useState } from 'react';
import { copyTextSafe } from '../lib/clipboard';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, ChevronUp, Copy, Check, Hand, ExternalLink } from 'lucide-react';
import { ManualSettingCategory, PlayerPresetProfile } from '../data/playerPresets';

interface InGameManualChecklistProps {
  profile: PlayerPresetProfile;
  defaultOpen?: boolean;
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

function categoryStyle(cat: ManualSettingCategory): { bg: string; fg: string; label: string } {
  if (cat === '游戏内设置') {
    return { bg: 'var(--warning-soft)', fg: 'var(--warning)', label: '需游戏内设置' };
  }
  if (cat === '鼠标驱动') {
    return { bg: 'var(--accent-soft)', fg: 'var(--accent-text)', label: '需鼠标驱动' };
  }
  return { bg: 'var(--danger-soft)', fg: 'var(--danger)', label: '需N卡面板' };
}

export function InGameManualChecklist({
  profile,
  defaultOpen = false,
  onToast,
}: InGameManualChecklistProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const handleCopy = async (val: string, idx: number) => {
    const ok = await copyTextSafe(val);
    if (ok) {
      setCopiedIdx(idx);
      onToast?.(`已复制：${val}`, 'success');
      window.setTimeout(() => setCopiedIdx(null), 1500);
    } else {
      onToast?.('复制失败，请手动复制', 'warning');
    }
  };

  if (profile.manualInGame.length === 0) return null;

  return (
    <div
      className="gemini-surface overflow-hidden rounded-3xl border"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[var(--bg-hover)]"
        style={{ backgroundColor: 'var(--warning-soft)' }}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Hand className="h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
            <span className="text-xs font-semibold" style={{ color: 'var(--warning)' }}>
              需手动修改清单（软件无法/不建议自动写入）
            </span>
            <span
              className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
              style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              {profile.name} · {profile.manualInGame.length} 项
            </span>
          </div>
          <p className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            包含鼠标灵敏度、DPI、游戏内 Reflex、色盲模式、音频与显示器缩放等（来源：{profile.sourceLabel}）
          </p>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0" style={{ color: 'var(--warning)' }} />
        )}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="space-y-2 p-4">
              {profile.manualInGame.map((item, idx) => {
                const st = categoryStyle(item.category);
                return (
                  <div
                    key={`${item.label}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
                    style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          style={{ backgroundColor: st.bg, color: st.fg }}
                        >
                          {st.label}
                        </span>
                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {item.label}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        位置：{item.pathHint}
                        {item.note ? ` · ${item.note}` : ''}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className="rounded-xl border px-2.5 py-1 font-mono text-[11.5px] font-semibold"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {item.value}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(item.value, idx)}
                        className="cursor-pointer rounded-xl p-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-secondary)' }}
                        title="复制参考值"
                      >
                        {copiedIdx === idx ? <Check className="h-3.5 w-3.5" style={{ color: 'var(--success)' }} /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                );
              })}

              {profile.sourceUrl && (
                <div className="pt-1 text-right text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  核实日期：{profile.verifiedDate} · 来源：{' '}
                  <a
                    href={profile.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 hover:underline"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    {profile.sourceLabel}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

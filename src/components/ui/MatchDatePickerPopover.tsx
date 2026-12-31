import { Suspense, lazy, useMemo, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { DayPicker } from 'react-day-picker';
import { zhCN } from 'date-fns/locale';
import { format, parseISO } from 'date-fns';
import { CalendarDays, X } from 'lucide-react';
import 'react-day-picker/style.css';
import type { MatchRecord } from '../../lib/tauriBridge';
import { parseMatchDateKey } from '../MatchActivityHeatmap';
import { CLEAR_MENU_OPTICS } from '../liquid-glass/clearOptics';
import { useGlassDisabled } from '../liquid-glass/glass-surface';

const LazyGlassLayer = lazy(() =>
  import('../liquid-glass/glass-layer').then((m) => ({ default: m.GlassLayer })),
);

interface MatchDatePickerPopoverProps {
  history: MatchRecord[];
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
}

/**
 * Accessible Radix Popover + React Day Picker v10 date filter.
 * Reuses shared Clear 2.0 WebGL2 optics only while open (0 idle RAF) with localized readability plate.
 */
export function MatchDatePickerPopover({
  history,
  selectedDate,
  onSelectDate,
}: MatchDatePickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const glassDisabled = useGlassDisabled();
  const useWebGLGlass = open && !glassDisabled;

  const activeDays = useMemo(() => {
    const keys = new Set<string>();
    const now = new Date();
    for (const m of history) {
      const k = parseMatchDateKey(m.timestamp, now);
      if (k) keys.add(k);
    }
    return Array.from(keys).map((k) => parseISO(k));
  }, [history]);

  const selected = useMemo(
    () => (selectedDate ? parseISO(selectedDate) : undefined),
    [selectedDate],
  );

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
          style={{
            borderColor: selectedDate ? 'var(--accent)' : 'var(--border-subtle)',
            backgroundColor: selectedDate ? 'var(--accent-soft)' : 'var(--bg-card)',
            color: selectedDate ? 'var(--accent-text)' : 'var(--text-secondary)',
          }}
        >
          <CalendarDays className="h-3.5 w-3.5" />
          {selectedDate ? `已选 ${selectedDate}` : '按日历筛选'}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={8}
          data-glass-host={useWebGLGlass ? '' : undefined}
          className="glass-menu-shell liquid-glass z-[115] rounded-2xl border p-2 text-xs shadow-2xl outline-none"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        >
          {useWebGLGlass && (
            <Suspense fallback={null}>
              <LazyGlassLayer
                material="clear"
                surface="liquid"
                backdrop=".gemini-ambient"
                except="[data-glass-skip], [role='dialog']"
                live={false}
                swell={false}
                pull={false}
                blur={0}
                tint={0}
                optics={CLEAR_MENU_OPTICS}
              />
            </Suspense>
          )}
          <div className="glass-menu-body rounded-xl p-2">
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <span className="text-[11px] font-semibold">选择对局日期（加粗日期有记录）</span>
              {selectedDate && (
                <button
                  type="button"
                  onClick={() => { onSelectDate(null); setOpen(false); }}
                  className="inline-flex cursor-pointer items-center gap-0.5 text-[10.5px] text-[var(--accent-text)] hover:underline"
                >
                  <X className="h-3 w-3" /> 清除
                </button>
              )}
            </div>
            <DayPicker
              mode="single"
              locale={zhCN}
              selected={selected}
              modifiers={{ hasMatch: activeDays }}
              modifiersStyles={{
                hasMatch: {
                  fontWeight: 700,
                  textDecoration: 'underline',
                  textUnderlineOffset: '3px',
                  color: 'var(--accent-text)',
                },
              }}
              style={
                {
                  '--rdp-accent-color': 'var(--accent)',
                  '--rdp-accent-background-color': 'var(--accent-soft)',
                  '--rdp-day-height': '32px',
                  '--rdp-day-width': '32px',
                  fontSize: '12px',
                } as React.CSSProperties
              }
              onSelect={(day) => {
                onSelectDate(day ? format(day, 'yyyy-MM-dd') : null);
                setOpen(false);
              }}
            />
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

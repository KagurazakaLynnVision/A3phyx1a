import { useId, useState } from 'react';
import { Box, ChevronDown, ChevronsUpDown, Info, Lock, Monitor, Orbit, SlidersHorizontal, Sun } from 'lucide-react';
import { VIDEO_CONFIG_SCHEMA, type VideoConfigFieldSchema, type VideoConfigMap } from '../data/videoPresets';
import { isAudioGammaLocked, resolveControlKind, type ControlKind } from '../lib/videoSettingsEditor';
import { tabIndexForKey } from './fx/tabs';
import { Switch } from './ui/Switch';

export { isAudioGammaLocked, resolveControlKind, type ControlKind };

export const VIDEO_EDITOR_GROUPS = [
  { name: '纹理与模型', short: '纹理', Icon: Box },
  { name: '光影与雾效', short: '光影', Icon: Sun },
  { name: '粒子与物理', short: '粒子', Icon: Orbit },
  { name: '显示与同步', short: '显示', Icon: Monitor },
  { name: '高级与基础', short: '高级', Icon: SlidersHorizontal },
] as const;

interface EditorProps {
  draft: VideoConfigMap;
  preserveAudioGamma: boolean;
  onChange: (key: string, value: string) => void;
}

const fieldBoxStyle =
  'h-9 max-sm:h-11 pointer-coarse:h-11 w-full min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-[13px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55';

const pixelKeys = new Set(['setting.defaultres', 'setting.defaultresheight']);

function SettingControl({
  scope,
  field,
  value,
  disabled,
  onChange,
}: {
  scope: string;
  field: VideoConfigFieldSchema;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const { options = [], label } = field;
  const kind = resolveControlKind(field, value);

  if (kind === 'text') {
    const isPx = pixelKeys.has(field.key);
    return (
      <div className="relative w-full sm:max-w-36">
        <input
          type="text"
          inputMode="decimal"
          aria-label={label}
          disabled={disabled}
          value={value}
          onChange={e => onChange(e.target.value)}
          className={`${fieldBoxStyle} text-right font-mono tabular-nums ${isPx ? 'pr-8' : ''}`}
        />
        {isPx && (
          <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-[var(--text-muted)]">
            px
          </span>
        )}
      </div>
    );
  }

  if (kind === 'switch') {
    return (
      <Switch
        label={label}
        disabled={disabled}
        checked={value === options[1].value}
        onChange={on => onChange(options[on ? 1 : 0].value)}
      />
    );
  }

  if (kind === 'select') {
    const known = options.some(option => option.value === value);
    return (
      <div className="relative w-full">
        <select
          aria-label={label}
          disabled={disabled}
          value={value}
          onChange={e => onChange(e.target.value)}
          className={`${fieldBoxStyle} cursor-pointer appearance-none truncate pr-8`}
        >
          {!known && <option value={value}>{value ? `${value}（自定义）` : '未设置'}</option>}
          {options.map(option => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronsUpDown
          aria-hidden
          size={15}
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
        />
      </div>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-[3px]"
    >
      {options.map(option => (
        <label key={option.value} className="relative min-w-0 flex-1 cursor-pointer">
          <input
            className="peer sr-only"
            type="radio"
            name={`${scope}-${field.key}`}
            disabled={disabled}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          <span className="grid min-h-[30px] place-items-center rounded-[9px] border border-transparent px-1.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] peer-checked:border-[var(--border-strong)] peer-checked:bg-[var(--bg-card)] peer-checked:text-[var(--text-primary)] peer-checked:shadow-xs peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)] max-sm:min-h-11 pointer-coarse:min-h-11">
            <span className="truncate">{option.label}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

export function VideoSettingsEditor({ draft, preserveAudioGamma, onChange }: EditorProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(false);
  const [active, setActive] = useState(0);
  const group = VIDEO_EDITOR_GROUPS[active];
  const groupFields = VIDEO_CONFIG_SCHEMA.filter(field => field.group === group.name);

  return (
    <section aria-label="画质微调" className="gemini-surface rounded-3xl text-[var(--text-primary)]">
      <div className="flex items-center justify-between gap-2 px-4 sm:px-6">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex min-h-15 flex-1 cursor-pointer items-center justify-between gap-3 py-3 text-left"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-xl bg-[var(--bg-card-subtle)] text-[var(--accent-text)]"
            >
              <SlidersHorizontal size={16} />
            </span>
            <span className="truncate text-base font-semibold">画质微调</span>
            <span className="hidden rounded-full bg-[var(--bg-card-subtle)] px-2.5 py-0.5 text-xs tabular-nums text-[var(--text-muted)] sm:inline-block">
              {VIDEO_EDITOR_GROUPS.length} 组 · {VIDEO_CONFIG_SCHEMA.length} 项
            </span>
          </span>
          {!open && (
            <ChevronDown aria-hidden size={17} className="shrink-0 text-[var(--text-secondary)]" />
          )}
        </button>

        {open && (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-pressed={details}
              onClick={() => setDetails(!details)}
              className="flex min-h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-transparent px-3 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)] max-sm:min-h-11 pointer-coarse:min-h-11"
            >
              <Info aria-hidden size={14} />
              参数说明
            </button>
            <button
              type="button"
              aria-label="收起画质微调"
              onClick={() => setOpen(false)}
              className="grid size-9 cursor-pointer place-items-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] max-sm:size-11 pointer-coarse:size-11"
            >
              <ChevronDown aria-hidden size={17} className="rotate-180" />
            </button>
          </div>
        )}
      </div>

      <div id={id} hidden={!open}>
        {open && (
          <div className="grid border-t border-[var(--border-subtle)] md:grid-cols-[204px_minmax(0,1fr)]">
            <div
              role="tablist"
              aria-label="画质分类"
              className="grid grid-cols-5 content-start gap-1 border-b border-[var(--border-subtle)] p-2 md:grid-cols-1 md:border-b-0 md:border-r md:p-3.5"
            >
              {VIDEO_EDITOR_GROUPS.map(({ name, short, Icon }, index) => {
                const count = VIDEO_CONFIG_SCHEMA.filter(field => field.group === name).length;
                return (
                  <button
                    key={name}
                    type="button"
                    role="tab"
                    aria-label={name}
                    id={`${id}-tab-${index}`}
                    aria-selected={index === active}
                    tabIndex={index === active ? 0 : -1}
                    onClick={() => setActive(index)}
                    onKeyDown={e => {
                      const key = e.key === 'ArrowDown' ? 'ArrowRight' : e.key === 'ArrowUp' ? 'ArrowLeft' : e.key;
                      const next = tabIndexForKey(key, index, VIDEO_EDITOR_GROUPS.length);
                      if (next === null) return;
                      e.preventDefault();
                      setActive(next);
                      document.getElementById(`${id}-tab-${next}`)?.focus();
                    }}
                    className="relative flex min-h-11 cursor-pointer items-center justify-center gap-2.5 rounded-xl px-2 text-sm font-medium text-[var(--text-secondary)] transition-colors after:pointer-events-none after:absolute after:inset-x-2.5 after:bottom-0 after:hidden after:border-b-2 after:border-[var(--accent)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] aria-selected:bg-[var(--accent-soft)] aria-selected:text-[var(--accent-text)] aria-selected:after:block md:min-h-10 md:justify-between md:px-3 md:after:inset-x-auto md:after:inset-y-2 md:after:left-0 md:after:border-b-0 md:after:border-l-2"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon size={16} aria-hidden className="hidden shrink-0 md:block" />
                      <span className="hidden truncate md:inline">{name}</span>
                      <span className="truncate text-[13px] md:hidden">{short}</span>
                    </span>
                    <span
                      aria-hidden
                      className="hidden font-mono text-xs tabular-nums opacity-70 md:inline"
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div
              role="tabpanel"
              id={`${id}-panel`}
              aria-labelledby={`${id}-tab-${active}`}
              className="min-w-0 divide-y divide-[var(--border-subtle)] px-4 pb-3 sm:px-6 md:py-2"
            >
              {group.name === '高级与基础' && preserveAudioGamma && (
                <div className="flex items-center gap-2 py-3 text-xs text-[var(--text-secondary)]">
                  <Lock aria-hidden size={13} className="shrink-0 text-[var(--accent-text)]" />
                  <span>已开启下方「保留原音量与亮度」，应用配置时将沿用本机原值；如需在此手动修改请先关闭该开关。</span>
                </div>
              )}

              {groupFields.map(field => {
                const value = draft[field.key] ?? '';
                const locked = isAudioGammaLocked(field.key, preserveAudioGamma);
                const isCustom =
                  field.type !== 'text' &&
                  Boolean(value) &&
                  !(field.options ?? []).some(option => option.value === value);

                return (
                  <div key={field.key} className="py-3">
                    <div className="flex min-h-9 items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium text-[var(--text-primary)]">{field.label}</span>
                          {isCustom && !details && (
                            <span className="rounded-md bg-[var(--bg-card-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                              自定义
                            </span>
                          )}
                        </div>
                        {details && (
                          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                            {field.description}
                          </p>
                        )}
                      </div>

                      <div className="flex w-[54%] max-w-60 shrink-0 justify-end">
                        <SettingControl
                          scope={id}
                          field={field}
                          value={value}
                          disabled={locked}
                          onChange={next => onChange(field.key, next)}
                        />
                      </div>
                    </div>

                    {details && (
                      <code className="mt-1.5 block break-all font-mono text-[11px] text-[var(--text-muted)]">
                        {field.key} = {value || '未设置'}
                      </code>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

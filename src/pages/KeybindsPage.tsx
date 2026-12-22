import { useEffect, useState } from 'react';
import { Archive, RotateCcw, Sparkles, Volume2, FolderOpen, Keyboard, Mouse, ShieldCheck } from 'lucide-react';
import {
  KeybindSection,
  NONAME_AUDIO_REFERENCE,
  NONAME_KEYBINDS,
  NONAME_MOUSE_SETTINGS,
  buildKeybindPatchEntries,
  buildSettingsCfgSnippet,
} from '../data/keybindPresets';
import { KeybindsState, bridge } from '../lib/tauriBridge';

interface KeybindsPageProps {
  syncVersion?: number;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const SECTIONS: KeybindSection[] = [
  '移动 (MOVEMENT)',
  '武器与技能 (WEAPONS & ABILITIES)',
  '沟通 (COMMUNICATION)',
];

function KeyCap({ label, highlight = false }: { label: string; highlight?: boolean }) {
  if (!label) {
    return (
      <span className="inline-flex min-w-[68px] items-center justify-center rounded-xl border border-dashed px-2.5 py-1 text-[11px]" style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}>
        未绑定
      </span>
    );
  }
  return (
    <kbd
      className="inline-flex min-w-[68px] items-center justify-center rounded-xl border px-2.5 py-1 font-mono text-xs font-semibold shadow-xs"
      style={{
        borderColor: highlight ? 'var(--accent)' : 'var(--border-strong)',
        backgroundColor: highlight ? 'var(--accent-soft)' : 'var(--bg-card)',
        color: highlight ? 'var(--accent-text)' : 'var(--text-primary)',
      }}
    >
      {label}
    </kbd>
  );
}

export function KeybindsPage({ syncVersion = 0, onToast }: KeybindsPageProps) {
  const [state, setState] = useState<KeybindsState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    bridge.getKeybindsState().then(setState);
  }, [syncVersion]);

  const handleBackupNow = async () => {
    setBusy(true);
    try {
      const next = await bridge.backupKeybindsNow('手动备份我的键位');
      setState(next);
      onToast('已创建带日期的键位备份（settings.cfg）', 'success');
    } catch (e) {
      onToast(`备份失败：${String(e)}`, 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyNoname = async () => {
    setBusy(true);
    try {
      const entries = buildKeybindPatchEntries(NONAME_KEYBINDS);
      const next = await bridge.applyKeybinds(entries);
      setState(next);
      onToast('已自动备份原键位并套用无名同款键位（settings.cfg）', 'success');
    } catch (e) {
      onToast(`应用失败：${String(e)}`, 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async (id: string, createdAt: string) => {
    setBusy(true);
    try {
      const next = await bridge.restoreKeybindsById(id);
      setState(next);
      onToast(`已还原至 ${createdAt} 的键位备份`, 'success');
    } catch (e) {
      onToast(`还原失败：${String(e)}`, 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(buildSettingsCfgSnippet(NONAME_KEYBINDS));
      onToast('已复制无名键位 settings.cfg 片段', 'success');
    } catch {
      onToast('复制失败', 'warning');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            键位预设与备份
          </h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            按 <strong>Apex 游戏内 MOUSE/KEYBOARD 原顺序</strong>排列（源视频 <code className="font-mono text-xs">BV1Ch4B6SEA2</code> · 720P 逐帧核对），应用前自动按日期备份你的原键位。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleBackupNow}
            disabled={busy}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
          >
            <Archive className="h-3.5 w-3.5" />
            备份我的键位
          </button>
          <button
            type="button"
            onClick={handleCopySnippet}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
          >
            <Keyboard className="h-3.5 w-3.5" />
            复制 cfg 片段
          </button>
          <button
            type="button"
            onClick={handleApplyNoname}
            disabled={busy}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-92 disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            一键切换无名键位
          </button>
        </div>
      </div>

      {/* File location & backup history */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="gemini-surface rounded-3xl p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Mouse className="h-4 w-4" style={{ color: 'var(--accent)' }} />
              基础鼠标设置（游戏内顶部栏）
            </span>
            <span
              className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
              style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
            >
              需游戏内手动设置
            </span>
          </div>
          <p className="mb-2.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            「一键切换无名键位」仅修改 <code className="font-mono">settings.cfg</code> 按键绑定，<strong>不会覆盖</strong>灵敏度、DPI 或音量，以下项目请进游戏/鼠标驱动手动确认。
          </p>
          <div className="space-y-2">
            {NONAME_MOUSE_SETTINGS.map((ms) => (
              <div key={ms.labelEn} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2 text-xs" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                <div>
                  <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{ms.labelCn}</span>
                  <span className="ml-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{ms.labelEn}</span>
                  {ms.note && <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--warning)' }}>{ms.note}</div>}
                </div>
                <span className="rounded-lg px-2 py-0.5 font-mono text-xs font-semibold" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                  {ms.value}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Dated Backup History */}
        <div className="gemini-surface flex flex-col justify-between rounded-3xl p-5">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                <ShieldCheck className="h-4 w-4" style={{ color: 'var(--success)' }} />
                我的键位备份历史（按日期保留，防误删）
              </span>
              <span className="rounded-full px-2 py-0.5 font-mono text-[10.5px]" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                {state?.backups.length ?? 0} 份
              </span>
            </div>
            <div className="mb-3 flex items-start gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <FolderOpen className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="break-all font-mono">{state?.path ?? '定位中…'}</span>
            </div>

            {state && state.backups.length > 0 ? (
              <div className="max-h-44 space-y-2 overflow-y-auto pr-1">
                {state.backups.map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: b.isInitial ? 'var(--success)' : 'var(--border-subtle)' }}>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>{b.note}</span>
                        {b.isInitial && (
                          <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}>
                            受保护
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{b.createdAt}</div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRestore(b.id, b.createdAt)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
                    >
                      <RotateCcw className="h-3 w-3" />
                      还原
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed p-4 text-center text-xs" style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}>
                暂无备份。点击上方「备份我的键位」或应用无名键位时会自动生成带日期的备份快照。
              </div>
            )}
          </div>
        </div>
      </div>

      {/* In-game exact order tables */}
      <div className="space-y-4">
        {SECTIONS.map((section) => {
          const rows = NONAME_KEYBINDS.filter((i) => i.section === section);
          return (
            <div key={section} className="gemini-surface overflow-hidden rounded-3xl">
              <div className="flex items-center justify-between border-b px-5 py-3" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
                <span className="text-xs font-semibold tracking-wide" style={{ color: 'var(--accent-text)' }}>
                  {section}
                </span>
                <div className="flex gap-14 pr-1 text-[10.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  <span>KEY 1</span>
                  <span className="hidden sm:inline">KEY 2</span>
                </div>
              </div>
              <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {rows.map((row) => (
                  <div
                    key={row.id}
                    className="flex items-center justify-between gap-4 px-5 py-2.5 text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium" style={{ color: 'var(--text-primary)' }}>{row.labelCn}</span>
                        <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{row.labelEn}</span>
                        {row.note && (
                          <span className="rounded-full px-1.5 py-0.5 text-[10px]" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                            {row.note}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <KeyCap label={row.key1} highlight={row.highlight} />
                      <div className="hidden sm:block">
                        <KeyCap label={row.key2 ?? ''} highlight={Boolean(row.key2 && row.highlight)} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Audio reference card */}
      <div className="gemini-surface rounded-3xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
            <Volume2 className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            视频开头音频设置参考（纯展示，不覆盖你的音量）
          </span>
          <span
            className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
            style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
          >
            需游戏内手动设置
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {NONAME_AUDIO_REFERENCE.map((a) => (
            <div key={a.label} className="rounded-2xl px-3 py-2 text-xs" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
              <div className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{a.label}</div>
              <div className="mt-0.5 font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>{a.value}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

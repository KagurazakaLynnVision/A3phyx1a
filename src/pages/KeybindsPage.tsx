import { useEffect, useRef, useState } from 'react';
import { copyTextSafe } from '../lib/clipboard';
import {
  Search,
  Archive,
  RotateCcw,
  Sparkles,
  Volume2,
  FolderOpen,
  Keyboard,
  Maximize2,
  Mouse,
  ShieldCheck,
  ExternalLink,
  Download,
  Upload,
  Gamepad2,
} from 'lucide-react';
import {
  KeybindPresetProfile,
  KeybindSection,
  buildKeybindPatchEntries,
  buildSettingsCfgSnippet,
  loadAllKeybindPresets,
  loadCustomKeybindPresets,
  saveCustomKeybindPresets,
} from '../data/keybindPresets';
import { KeybindsState, bridge } from '../lib/tauriBridge';
import { ConfirmActionModal } from '../components/ConfirmActionModal';
import { ControllerLayoutsPanel } from '../components/ControllerLayoutsPanel';

interface KeybindsPageProps {
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const SECTIONS: KeybindSection[] = [
  '移动 (MOVEMENT)',
  '武器与技能 (WEAPONS & ABILITIES)',
  '沟通 (COMMUNICATION)',
];

function isSafeKeybindImage(path?: string): path is string {
  return typeof path === 'string' && /^keybinds\/[a-zA-Z0-9_-]+\.(webp|png|jpg|jpeg)$/.test(path);
}

function KeybindReference({
  preset,
  path,
  inlinePreview = true,
}: {
  preset: KeybindPresetProfile;
  path: string;
  inlinePreview?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [fitWidth, setFitWidth] = useState(true);
  const src = `${import.meta.env.BASE_URL}${path}`;
  const caption = preset.referenceImageCaption || `${preset.name} 游戏内键位`;
  const source = preset.sourceUrl && /^https?:\/\//i.test(preset.sourceUrl) ? (
    <a href={preset.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
      {preset.sourceLabel} <ExternalLink className="h-3 w-3" />
    </a>
  ) : preset.sourceLabel;
  const open = () => {
    setFitWidth(true);
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  };

  return (
    <>
      {inlinePreview ? (
        <section className="gemini-surface rounded-3xl p-5 text-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>游戏内原图对照长图</h2>
              <p className="my-1" style={{ color: 'var(--text-secondary)' }}>{caption}</p>
              <div style={{ color: 'var(--accent-text)' }}>{source}</div>
            </div>
            <button type="button" onClick={open} className="rounded-full px-4 py-2 font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
              放大查看完整长图
            </button>
          </div>
          <div className="max-h-[420px] overflow-y-auto rounded-2xl border" style={{ borderColor: 'var(--border-subtle)' }}>
            <button type="button" className="block w-full cursor-zoom-in" onClick={open} aria-label="放大键位原图">
              <img src={src} alt={caption} className="w-full h-auto block" />
            </button>
          </div>
        </section>
      ) : (
        <button
          type="button"
          onClick={open}
          className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium"
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
        >
          <Maximize2 className="h-3 w-3" /> 查看原图对照长图
        </button>
      )}
      <dialog
        ref={dialog}
        aria-label="游戏内键位完整长图"
        className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-xs text-white backdrop:bg-black/90 open:flex open:flex-col"
      >
        <div className="flex flex-wrap items-center justify-end gap-3 bg-black/80 px-5 py-3">
          <div className="mr-auto">{source}</div>
          <button type="button" className="rounded-full bg-white/15 px-4 py-2" onClick={() => setFitWidth((fit) => !fit)}>
            {fitWidth ? '原始比例' : '适应宽度'}
          </button>
          <button type="button" className="rounded-full bg-white/15 px-4 py-2" onClick={() => dialog.current?.close()}>
            关闭
          </button>
        </div>
        <div
          className="flex-1 overflow-auto overscroll-contain p-5"
          onClick={(event) => {
            if (event.target === event.currentTarget) dialog.current?.close();
          }}
        >
          <img src={src} alt={caption} className={fitWidth ? 'block h-auto w-full' : 'mx-auto block h-auto w-auto max-w-none'} />
        </div>
      </dialog>
    </>
  );
}

function KeyCap({ label, highlight = false }: { label: string; highlight?: boolean }) {
  if (!label) {
    return (
      <span
        className="inline-flex min-w-[68px] items-center justify-center rounded-xl border border-dashed px-2.5 py-1 text-[11px]"
        style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}
      >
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

export function KeybindsPage({ onToast }: KeybindsPageProps) {
  const [presets, setPresets] = useState<KeybindPresetProfile[]>(() => loadAllKeybindPresets());
  const [mode, setMode] = useState<'mnk' | 'controller'>('mnk');
  const [selectedId, setSelectedId] = useState<string>('noname');
  const [state, setState] = useState<KeybindsState | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [query, setQuery] = useState('');
  const terms = query.trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length ? presets.flatMap(p => {
    const name = [p.name, p.id].join(' ').normalize('NFKC').toLowerCase();
    const rest = terms.filter(t => !name.includes(t) || t.length === 1);
    if (!rest.length) return [{ preset: p, rows: [] as KeybindPresetProfile['keybinds'] }];
    const rows = p.keybinds.filter(row => {
      const keys = [row.key1, row.key2, row.cfgKey1, row.cfgKey2].filter(Boolean).map(k => String(k).toLowerCase());
      const text = [row.labelCn, row.labelEn, row.section, row.note, row.cfgCommand].join(' ').normalize('NFKC').toLowerCase();
      return rest.every(t => keys.includes(t) || (!/^[a-z0-9]$/.test(t) && text.includes(t)));
    });
    return rows.length ? [{ preset: p, rows }] : [];
  }) : [];
  function choose(id: string) {
    setSelectedId(id);
    setQuery('');
  }
  const activePreset = presets.find((p) => p.id === selectedId) ?? presets[0];
  const entries = activePreset.isReferenceOnly ? [] : buildKeybindPatchEntries(activePreset.keybinds);
  const canApply = entries.length > 0;

  useEffect(() => {
    bridge.getKeybindsState().then(setState);
  }, []);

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

  const executeApply = async () => {
    if (!canApply) return;
    setBusy(true);
    try {
      await bridge.backupKeybindsNow(`套用「${activePreset.name}」键位前自动备份`);
      const next = await bridge.applyKeybinds(entries);
      setState(next);
      setConfirmOpen(false);
      onToast(`已自动备份原键位并套用「${activePreset.name}」键位（settings.cfg）`, 'success');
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
    const ok = await copyTextSafe(
      buildSettingsCfgSnippet(activePreset.keybinds, `${activePreset.name} / ${activePreset.sourceLabel}`),
    );
    onToast(ok ? `已复制「${activePreset.name}」settings.cfg 片段` : '复制失败', ok ? 'success' : 'warning');
  };

  const handleExportPreset = () => {
    const blob = new Blob([JSON.stringify(activePreset, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex_keybinds_${activePreset.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast(`已导出键位预设：${a.download}`, 'success');
  };

  const handleImportPreset = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as Partial<KeybindPresetProfile>;
      if (!parsed || typeof parsed.name !== 'string' || !Array.isArray(parsed.keybinds)) {
        throw new Error('缺少 name 或 keybinds 数组');
      }
      const nextProfile: KeybindPresetProfile = {
        id: parsed.id?.trim() || `kb_custom_${Date.now()}`,
        name: parsed.name.trim(),
        tag: parsed.tag || '社区导入',
        sourceLabel: parsed.sourceLabel || '社区投稿键位 JSON',
        sourceUrl: parsed.sourceUrl,
        verifiedDate: parsed.verifiedDate || new Date().toISOString().slice(0, 10),
        note: parsed.note,
        region: parsed.region,
        updatedAt: parsed.updatedAt,
        isReferenceOnly: parsed.isReferenceOnly === true,
        verifiedNote: parsed.verifiedNote,
        mouseSettings: Array.isArray(parsed.mouseSettings) ? parsed.mouseSettings : [],
        keybinds: parsed.keybinds,
        audioReference: parsed.audioReference,
        ...(isSafeKeybindImage(parsed.referenceImage) && {
          referenceImage: parsed.referenceImage,
          referenceImageCaption: typeof parsed.referenceImageCaption === 'string' ? parsed.referenceImageCaption : undefined,
        }),
      };
      const nextCustom = [nextProfile, ...loadCustomKeybindPresets().filter((x) => x.id !== nextProfile.id)];
      saveCustomKeybindPresets(nextCustom);
      setPresets(loadAllKeybindPresets());
      choose(nextProfile.id);
      onToast(`已导入键位预设：${nextProfile.name}`, 'success');
    } catch (err) {
      onToast(`导入失败：${String(err)}`, 'warning');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {state?.backupWarning && (
        <div role="status" className="rounded-xl px-4 py-2 text-xs" style={{ background: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
          {state.backupWarning}
        </div>
      )}
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              键位预设与备份
            </h1>
            {mode === 'mnk' ? (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
              >
                ✓ 改的了 · 键鼠键位支持一键应用
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  borderColor: 'rgba(217, 119, 6, 0.35)',
                  backgroundColor: 'rgba(245, 158, 11, 0.1)',
                  color: 'var(--warning)',
                }}
              >
                ! 改不了 · 手柄布局与灵敏度需手动修改
              </span>
            )}
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            支持切换多位主播/选手公开视频核对的键位，也支持导入社区分享的 <code className="font-mono text-xs">.json</code> 键位包；应用前均会弹窗确认并按日期自动备份。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-2xl border p-1" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => setMode('mnk')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: mode === 'mnk' ? 'var(--accent-soft)' : 'transparent',
                color: mode === 'mnk' ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              <Keyboard className="h-3.5 w-3.5" />
              键鼠键位
            </button>
            <button
              type="button"
              onClick={() => setMode('controller')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors"
              style={{
                backgroundColor: mode === 'controller' ? 'var(--accent-soft)' : 'transparent',
                color: mode === 'controller' ? 'var(--accent-text)' : 'var(--text-secondary)',
              }}
            >
              <Gamepad2 className="h-3.5 w-3.5" />
              手柄键位
            </button>
          </div>
          {mode === 'mnk' && (
            <>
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
                disabled={!canApply || !!terms.length}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)', backgroundColor: 'var(--bg-card)' }}
              >
                <Keyboard className="h-3.5 w-3.5" />
                复制 cfg 片段
              </button>
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                disabled={busy || !canApply || !!terms.length}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-92 disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                套用{activePreset.name.split('·')[0].trim()}键位
              </button>
            </>
          )}
        </div>
      </div>

      {mode === 'controller' ? (
        <ControllerLayoutsPanel onToast={onToast} />
      ) : (
        <>
      {/* Multi-preset selector bar */}
      <div className="gemini-surface rounded-3xl p-4">
        <label className="mb-3 flex items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 text-sm focus-within:border-[var(--accent)]">
          <Search className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          <input type="search" aria-label="搜索选手、动作或按键" placeholder="搜索选手、动作或按键，如 无名、跳跃、LCTRL"
            className="min-w-0 flex-1 bg-transparent outline-none" value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') setQuery('');
              if (e.key === 'Enter' && matches.length === 1) choose(matches[0].preset.id);
            }} />
        </label>
        {terms.length > 0 && <div className="mb-4 space-y-2">
          <p role="status" className="text-xs text-[var(--text-muted)]">
            {matches.length ? `找到 ${matches.length} 套预设，选择后查看整套键位。` : '未找到匹配的键位或选手。'}
          </p>
          <div className="max-h-72 overflow-y-auto">
            {matches.map(({ preset, rows }) => (
              <button type="button" key={preset.id} onClick={() => choose(preset.id)}
                className="block w-full rounded-xl px-3 py-2 text-left text-xs hover:bg-[var(--bg-hover)]">
                <span className="font-semibold text-[var(--accent-text)]">{preset.name}{preset.isReferenceOnly && ' · 仅参考'}</span>
                {rows.map(row => <span key={row.id} className="mt-1 flex items-center justify-between gap-2">
                  {row.labelCn} <span className="font-mono">{[row.key1, row.key2].filter(Boolean).join(' / ') || '未绑定'}</span>
                </span>)}
              </button>
            ))}
          </div>
        </div>}
        {!terms.length && <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {presets.map((p) => {
              const active = p.id === activePreset.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => choose(p.id)}
                  className="cursor-pointer rounded-2xl border px-3.5 py-2 text-left transition-[color,background-color,border-color,box-shadow]"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card-subtle)',
                  }}
                >
                  <div className="text-xs font-semibold" style={{ color: active ? 'var(--accent-text)' : 'var(--text-primary)' }}>
                    {p.name}
                  </div>
                  <div className="mt-0.5 text-[10.5px]" style={{ color: active ? 'var(--accent-text)' : 'var(--text-muted)' }}>
                    {p.region && `${p.region} · `}{p.tag} · {p.updatedAt ?? p.verifiedDate}
                  </div>
                  {p.isReferenceOnly && (
                    <span
                      className="mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
                    >
                      仅参考 · 暂不支持一键写入
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportPreset}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-medium hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
            >
              <Download className="h-3 w-3" /> 导出
            </button>
            <label
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <Upload className="h-3 w-3" /> 导入键位 JSON
              <input type="file" accept=".json,application/json" onChange={handleImportPreset} className="hidden" />
            </label>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
          <span>
            来源：{activePreset.sourceLabel}
            {activePreset.sourceUrl && (
              <a
                href={activePreset.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-1 font-mono text-[10px] align-super opacity-75 hover:opacity-100 hover:underline"
                style={{ color: 'var(--accent-text)' }}
                title="查看出处链接"
              >
                [1]
              </a>
            )}
            {activePreset.note ? ` · ${activePreset.note}` : ''}
          </span>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {isSafeKeybindImage(activePreset.referenceImage) && !(activePreset.isReferenceOnly && activePreset.keybinds.length === 0) && (
              <KeybindReference key={activePreset.id} preset={activePreset} path={activePreset.referenceImage} inlinePreview={false} />
            )}
            {activePreset.sourceUrl && (
              <a
                href={activePreset.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium hover:underline"
                style={{ color: 'var(--accent-text)' }}
              >
                {activePreset.isReferenceOnly ? '查看原视频' : '查看原视频 / 资料'} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>

        {activePreset.audioReference && activePreset.audioReference.length > 0 && (
          <div className="mt-3 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Volume2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                音频参考（纯展示，不覆盖音量）
              </span>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
              >
                需游戏内手动设置
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {activePreset.audioReference.map((a) => (
                <div key={a.label} className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px]" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                  <div style={{ color: 'var(--text-muted)' }}>{a.label}</div>
                  <div className="font-mono font-bold" style={{ color: 'var(--text-primary)' }}>{a.value}</div>
                </div>
              ))}
            </div>
          </div>
        )}
        </>}
      </div>

      {!terms.length && <>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {activePreset.isReferenceOnly ? (
          <div className="gemini-surface rounded-3xl p-5">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{activePreset.name}</h2>
            <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              {activePreset.verifiedNote}
            </p>
          </div>
        ) : (
        <div className="gemini-surface rounded-3xl p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Mouse className="h-4 w-4" style={{ color: 'var(--accent)' }} />
              基础鼠标设置（{activePreset.name}）
            </span>
            <span
              className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
              style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}
            >
              需游戏内手动设置
            </span>
          </div>
          <p className="mb-2.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            套用键位仅修改 <code className="font-mono">settings.cfg</code> 对应按键绑定，<strong>不会覆盖</strong>灵敏度、DPI 或音量。
          </p>
          <div className="space-y-2">
            {activePreset.mouseSettings.length > 0 ? (
              activePreset.mouseSettings.map((ms) => (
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
              ))
            ) : (
              <div className="rounded-2xl border border-dashed p-3 text-center text-xs" style={{ borderColor: 'var(--border-strong)', color: 'var(--text-muted)' }}>
                该预设未单独列出基础鼠标项
              </div>
            )}
          </div>
        </div>
        )}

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
                暂无备份。点击上方「备份我的键位」或套用预设时会自动生成带日期的备份快照。
              </div>
            )}
          </div>
        </div>
      </div>

      {isSafeKeybindImage(activePreset.referenceImage) && activePreset.isReferenceOnly && activePreset.keybinds.length === 0 && (
        <KeybindReference key={activePreset.id} preset={activePreset} path={activePreset.referenceImage} inlinePreview={true} />
      )}

      {/* In-game exact order tables */}
      <div className="space-y-4">
        {SECTIONS.map((section) => {
          const rows = activePreset.keybinds.filter((i) => i.section === section);
          if (rows.length === 0) return null;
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
      </>}
        </>
      )}

      <ConfirmActionModal
        open={confirmOpen && canApply}
        title={`确认套用「${activePreset.name}」键位？`}
        description="将只修改本预设中列出的对应按键映射，保留你的灵敏度、DPI 与音频。"
        changes={[
          `目标文件：settings.cfg（共 ${entries.length} 条绑定）`,
          `数据来源：${activePreset.sourceLabel}`,
        ]}
        backupNote="套用前会自动按日期时间备份当前的 settings.cfg，随时可在上方「我的键位备份历史」一键还原。"
        loading={busy}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void executeApply()}
      />
    </div>
  );
}

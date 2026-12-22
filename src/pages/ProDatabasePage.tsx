import { useMemo, useState } from 'react';
import {
  Search,
  ExternalLink,
  Calendar,
  Mouse,
  Monitor,
  Keyboard,
  Headphones,
  Check,
  Database,
  Sparkles,
  Gamepad2,
} from 'lucide-react';
import { LIQUIPEDIA_DB, LiquipediaPlayerEntry, liquipediaToPlayerProfile } from '../data/liquipediaPlayers';
import { BUILTIN_PLAYER_PRESETS, PlayerPresetProfile } from '../data/playerPresets';

interface ProDatabasePageProps {
  activePlayerId: string;
  onSelectAsReference: (profile: PlayerPresetProfile) => void;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

type DbFilter = 'all' | 'recent' | 'full_hw' | 'cn';

export function ProDatabasePage({
  activePlayerId,
  onSelectAsReference,
  onToast,
}: ProDatabasePageProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DbFilter>('all');
  const [visibleCount, setVisibleCount] = useState(30);

  const nonameProfile = BUILTIN_PLAYER_PRESETS.find((p) => p.id === 'noname')!;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return LIQUIPEDIA_DB.players.filter((p) => {
      if (filter === 'cn') return false;
      if (filter === 'recent' && !(p.lastUpdated >= '2025-01-01')) return false;
      if (filter === 'full_hw' && !p.hasFullHardware) return false;
      if (!q) return true;
      const hay = [
        p.name,
        p.team,
        p.peripherals.mouse,
        p.peripherals.mousepad,
        p.peripherals.keyboard,
        p.peripherals.monitor,
        p.peripherals.headset,
        p.peripherals.controller,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [query, filter]);

  const showNoname = useMemo(() => {
    if (filter === 'full_hw' && !nonameProfile.peripherals?.keyboard) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const hay = [
      nonameProfile.name,
      nonameProfile.peripherals?.mouse ?? '',
      nonameProfile.peripherals?.mousepad ?? '',
      nonameProfile.peripherals?.keyboard ?? '',
      nonameProfile.peripherals?.monitor ?? '',
      nonameProfile.peripherals?.headset ?? '',
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  }, [query, filter, nonameProfile]);

  const visiblePlayers = filtered.slice(0, visibleCount);

  const handleUseEntry = (entry: LiquipediaPlayerEntry) => {
    const profile = liquipediaToPlayerProfile(entry);
    onSelectAsReference(profile);
    onToast(`已将 ${entry.name} 设为当前参考（可展开顶部清单查看手调项）`, 'success');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              主播与职业选手数据库
            </h1>
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
            >
              <Database className="h-3 w-3" />
              共 {LIQUIPEDIA_DB.total + 1} 位（含 {LIQUIPEDIA_DB.enrichedHardwareCount + 1} 套完整外设）
            </span>
          </div>
          <p className="mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            国内置顶无名（B 站 <span className="font-medium">iHateTheWorld</span>）+ 液体百科（Liquipedia）职业库；抓取时间：
            <span className="font-mono">{LIQUIPEDIA_DB.fetchedAt.slice(0, 10)}</span>（遵循 CC-BY-SA 3.0）。
          </p>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="gemini-surface rounded-3xl p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 opacity-50" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(30);
            }}
            placeholder="搜索选手 ID、战队、鼠标、鼠标垫、键盘、显示器…"
            className="w-full rounded-2xl border py-2.5 pl-10 pr-4 text-xs outline-none focus:border-[var(--accent)]"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
          />
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              { id: 'all', label: `全部 (${LIQUIPEDIA_DB.total + 1})` },
              { id: 'cn', label: '国内主播置顶 (1)' },
              { id: 'full_hw', label: `含完整外设 (${LIQUIPEDIA_DB.enrichedHardwareCount + 1})` },
              {
                id: 'recent',
                label: `2025–2026 近期更新 (${LIQUIPEDIA_DB.players.filter((p) => p.lastUpdated >= '2025-01-01').length + 1})`,
              },
            ] as { id: DbFilter; label: string }[]
          ).map((pill) => {
            const active = filter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setFilter(pill.id);
                  setVisibleCount(30);
                }}
                className="cursor-pointer rounded-full border px-3 py-1.5 text-xs font-medium transition-all"
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                  backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                  color: active ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Pinned NoName Card */}
      {showNoname && (
        <div
          className="gemini-surface rounded-3xl border p-5"
          style={{ borderColor: 'var(--accent)', boxShadow: '0 0 0 1px var(--accent), var(--shadow-card)' }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                <h2 className="text-base font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {nonameProfile.name}
                </h2>
                <span className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold" style={{ backgroundColor: 'var(--accent)', color: '#fff' }}>
                  国内置顶
                </span>
                <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10.5px]" style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}>
                  <Calendar className="h-3 w-3" /> 更新：{nonameProfile.verifiedDate}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-xs">
                <span className="rounded-xl px-2.5 py-1 font-mono" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>DPI: 1600 / 8kHz</span>
                <span className="rounded-xl px-2.5 py-1 font-mono" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>灵敏度: 0.82 (视频期 0.89)</span>
                <span className="rounded-xl px-2.5 py-1 font-mono" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>1920×1440 (4:3)</span>
                <span className="rounded-xl px-2.5 py-1 font-mono" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>FOV: 116</span>
                <span className="rounded-xl px-2.5 py-1 text-[11px]" style={{ backgroundColor: 'var(--warning-soft)', color: 'var(--warning)' }}>灵敏度需游戏内手调</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <a
                href={nonameProfile.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
              >
                原动态 <ExternalLink className="h-3 w-3" />
              </a>
              <button
                type="button"
                onClick={() => {
                  onSelectAsReference(nonameProfile);
                  onToast('已设为无名（iHateTheWorld）参考预设', 'success');
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {activePlayerId === nonameProfile.id && <Check className="h-3.5 w-3.5" />}
                当前参考
              </button>
            </div>
          </div>

          {nonameProfile.peripherals && (
            <div className="mt-4 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                <Mouse className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="truncate" title={nonameProfile.peripherals.mouse}>{nonameProfile.peripherals.mouse}</span>
              </div>
              <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                <Keyboard className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="truncate" title={nonameProfile.peripherals.keyboard}>{nonameProfile.peripherals.keyboard}</span>
              </div>
              <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                <Monitor className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="truncate" title={nonameProfile.peripherals.monitor}>{nonameProfile.peripherals.monitor}</span>
              </div>
              <div className="flex items-center gap-2 rounded-2xl px-3 py-2 sm:col-span-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                <Headphones className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="truncate" title={nonameProfile.peripherals.headset}>{nonameProfile.peripherals.headset}</span>
              </div>
              <div className="flex items-center gap-2 rounded-2xl px-3 py-2" style={{ backgroundColor: 'var(--bg-card-subtle)' }}>
                <span className="text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>垫:</span>
                <span className="truncate" title={nonameProfile.peripherals.mousepad}>{nonameProfile.peripherals.mousepad}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Liquipedia Cards */}
      {filter !== 'cn' && (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {visiblePlayers.map((p) => {
              const isSelected = activePlayerId === `lp_${p.id}`;
              return (
                <div
                  key={`${p.id}-${p.name}`}
                  className="gemini-surface gemini-surface-interactive flex flex-col justify-between rounded-3xl p-4"
                  style={{ borderColor: isSelected ? 'var(--accent)' : 'var(--border-subtle)' }}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {p.name}
                          </span>
                          {p.team && (
                            <span className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                              {p.team}
                            </span>
                          )}
                          {p.hasFullHardware && (
                            <span className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}>
                              全套外设
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Calendar className="h-3 w-3" />
                            参数更新：{p.lastUpdated || '未标注'}
                          </span>
                          {p.hardwareUpdated && p.hardwareUpdated !== p.lastUpdated && (
                            <span className="font-mono">外设：{p.hardwareUpdated}</span>
                          )}
                        </div>
                      </div>

                      <a
                        href={p.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 rounded-xl p-1.5 transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-muted)' }}
                        title="查看 Liquipedia 原页"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    {/* Sensitivity strip */}
                    {(p.dpi || p.sensitivity) && (
                      <div className="mt-3 flex flex-wrap gap-1.5 font-mono text-[11px]">
                        {p.dpi && (
                          <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                            DPI {p.dpi}
                          </span>
                        )}
                        {p.sensitivity && (
                          <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}>
                            Sens {p.sensitivity}
                          </span>
                        )}
                        {p.edpi && (
                          <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                            eDPI {p.edpi}
                          </span>
                        )}
                        {p.ads && (
                          <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}>
                            ADS {p.ads}
                          </span>
                        )}
                        {p.pollingRate && (
                          <span className="rounded-lg px-2 py-0.5" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}>
                            {p.pollingRate}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Peripherals */}
                    <div className="mt-3 space-y-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {p.peripherals.controller && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Gamepad2 className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">手柄：{p.peripherals.controller}</span>
                        </div>
                      )}
                      {p.peripherals.mouse && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Mouse className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">鼠标：{p.peripherals.mouse}</span>
                        </div>
                      )}
                      {p.peripherals.mousepad && (
                        <div className="truncate pl-4.5 opacity-85">鼠标垫：{p.peripherals.mousepad}</div>
                      )}
                      {p.peripherals.keyboard && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Keyboard className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">键盘：{p.peripherals.keyboard}</span>
                        </div>
                      )}
                      {p.peripherals.monitor && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Monitor className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">
                            显示器：{p.peripherals.monitor}
                            {p.peripherals.resolution ? ` (${p.peripherals.resolution})` : ''}
                          </span>
                        </div>
                      )}
                      {p.peripherals.headset && (
                        <div className="flex items-center gap-1.5 truncate">
                          <Headphones className="h-3 w-3 shrink-0 opacity-70" />
                          <span className="truncate">耳机：{p.peripherals.headset}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t pt-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                    <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      参数需进游戏 / 驱动手动调整
                    </span>
                    <button
                      type="button"
                      onClick={() => handleUseEntry(p)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium transition-colors"
                      style={{
                        backgroundColor: isSelected ? 'var(--accent)' : 'var(--accent-soft)',
                        color: isSelected ? '#fff' : 'var(--accent-text)',
                      }}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                      {isSelected ? '当前参考' : '设为当前参考'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {filtered.length > visibleCount && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + 30)}
                className="cursor-pointer rounded-2xl border px-5 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
              >
                加载更多（剩余 {filtered.length - visibleCount} 位）
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

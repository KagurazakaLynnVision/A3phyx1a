import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Cpu, Download, ExternalLink, Search, Users, X } from 'lucide-react';
import {
  PERIPHERAL_CATEGORY_LABELS,
  PeripheralCatalogItem,
  getPeripheralImageUrl,
  getPeripheralUsagePlayerKey,
} from '../data/peripheralCatalog';
import { PlayerPresetProfile } from '../data/playerPresets';
import { LiquipediaPlayerEntry } from '../data/liquipediaPlayers';
import { PlayerAvatar } from './PlayerAvatar';
import { MOTION_SPRINGS } from '../lib/motion';

function ModalGearImage({ item }: { item: PeripheralCatalogItem }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [item.id]);
  if (failed) {
    return <PlayerAvatar name={`${item.brand} ${item.name}`} size="xl" rounded="2xl" />;
  }
  return (
    <motion.img
      src={getPeripheralImageUrl(item)}
      alt={item.name}
      initial={{ scale: 0.92, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={MOTION_SPRINGS.pinch}
      onError={() => setFailed(true)}
      className="h-full w-full object-contain drop-shadow-[0_12px_20px_rgba(0,0,0,0.28)]"
      draggable={false}
    />
  );
}

interface PeripheralDetailModalProps {
  item: PeripheralCatalogItem | null;
  curatedPlayers: PlayerPresetProfile[];
  wikiPlayers: LiquipediaPlayerEntry[];
  onClose: () => void;
  onOpenCuratedPlayer: (profile: PlayerPresetProfile) => void;
  onOpenWikiPlayer: (entry: LiquipediaPlayerEntry) => void;
  onFilterByGear: (keyword: string) => void;
}

function fieldValueOf(
  p: { peripherals?: { mouse?: string; mousepad?: string; keyboard?: string; monitor?: string; headset?: string; controller?: string } } | undefined,
  category: PeripheralCatalogItem['category'],
): string {
  return p?.peripherals?.[category] || '';
}

function curatedSettingSummary(p: PlayerPresetProfile): string {
  if (p.sensitivityMeta?.dpi && p.sensitivityMeta?.sens) {
    const parts = [`DPI ${p.sensitivityMeta.dpi}`, `Sens ${p.sensitivityMeta.sens}`];
    if (p.sensitivityMeta.edpi) parts.push(`eDPI ${p.sensitivityMeta.edpi}`);
    if (p.autoApply?.fov) parts.push(`FOV ${p.autoApply.fov}`);
    return parts.join(' · ');
  }
  if (p.controllerSens) {
    const curve = p.controllerSens.curve === 'linear' ? '线性' : p.controllerSens.curve === 'classic' ? '经典' : p.controllerSens.curve;
    return `手柄 ${p.controllerSens.lookSens}-${p.controllerSens.adsSens} ${curve}${p.controllerSens.isBugSens ? ' (Bug)' : ''}`;
  }
  if (p.autoApply?.resolutionLabel) return p.autoApply.resolutionLabel;
  return '查看详细设置';
}

export function PeripheralDetailModal({
  item,
  curatedPlayers,
  wikiPlayers,
  onClose,
  onOpenCuratedPlayer,
  onOpenWikiPlayer,
  onFilterByGear,
}: PeripheralDetailModalProps) {
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  const users = useMemo(() => {
    if (!item) return { curated: [] as Array<{ player: PlayerPresetProfile; raw: string }>, wiki: [] as Array<{ player: LiquipediaPlayerEntry; raw: string }> };
    const matches = (raw: string) => Boolean(raw) && item.matchers.some((re) => re.test(raw));
    const curated = curatedPlayers
      .map((player) => ({ player, raw: fieldValueOf(player, item.category) }))
      .filter((x) => matches(x.raw));
    const curatedKeys = new Set(curated.map((x) => getPeripheralUsagePlayerKey(x.player)));
    const wiki = wikiPlayers
      .map((player) => ({ player, raw: fieldValueOf(player, item.category) }))
      .filter((x) => matches(x.raw) && !curatedKeys.has(getPeripheralUsagePlayerKey(x.player)));
    return { curated, wiki };
  }, [item, curatedPlayers, wikiPlayers]);

  return (
    <AnimatePresence>
      {item && (
        <motion.div
          key="peripheral-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          data-glass-skip=""
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm sm:p-5"
          onClick={onClose}
        >
          <motion.div
            key={item.id}
            role="dialog"
            aria-modal="true"
            aria-label={item.name}
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="gemini-surface relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border shadow-2xl"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭外设详情"
              className="absolute top-3.5 right-3.5 z-10 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-hover)]"
              style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
            >
              <X className="h-4 w-4" />
            </button>

            <div className="overflow-y-auto p-5 sm:p-6">
              {/* Hero Cutout + Summary */}
              <div className="grid grid-cols-1 items-center gap-5 sm:grid-cols-[200px_minmax(0,1fr)]">
                <div
                  className="relative flex h-44 items-center justify-center rounded-3xl border p-4"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    background:
                      'radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--accent) 10%, transparent) 0%, var(--bg-card-subtle) 72%)',
                  }}
                >
                  <ModalGearImage item={item} />
                </div>

                <div className="min-w-0 pr-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                      style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                    >
                      {PERIPHERAL_CATEGORY_LABELS[item.category]}
                    </span>
                    <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      {item.brand}
                    </span>
                  </div>
                  <h2 className="mt-2 text-lg font-bold tracking-tight sm:text-xl" style={{ color: 'var(--text-primary)' }}>
                    {item.name}
                  </h2>
                  <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {item.summary}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onFilterByGear(item.name.split('(')[0].split('/')[0].trim());
                        onClose();
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)', backgroundColor: 'var(--bg-card)' }}
                    >
                      <Search className="h-3 w-3" /> 在选手库筛选同款
                    </button>
                  </div>
                </div>
              </div>

              {/* Specs */}
              <div className="mt-5">
                <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  <Cpu className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} /> 核心参数
                </h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {item.specs.map((sp) => (
                    <div
                      key={sp.label}
                      className="rounded-2xl border px-3 py-2.5"
                      style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{sp.label}</div>
                      <div className="mt-0.5 text-xs font-semibold leading-snug" style={{ color: 'var(--text-primary)' }}>
                        {sp.value}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Driver / Official Software */}
              <div
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
                style={{
                  borderColor: 'color-mix(in srgb, var(--accent) 25%, transparent)',
                  backgroundColor: 'var(--accent-soft)',
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--accent-text)' }}>
                    <Download className="h-3.5 w-3.5" /> 官方驱动 / 配置工具：{item.driver.name}
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                    {item.driver.tip}
                  </p>
                </div>
                {item.driver.url && (
                  <a
                    href={item.driver.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-opacity hover:opacity-90"
                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                  >
                    前往官方驱动 <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              {/* Players Using This Peripheral */}
              <div className="mt-5">
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  <Users className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                  在用职业选手与设置（收录 {users.curated.length} 位精选 · {users.wiki.length} 位百科）
                </h3>

                {users.curated.length > 0 && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {users.curated.map(({ player, raw }) => (
                      <button
                        key={player.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenCuratedPlayer(player);
                        }}
                        className="flex cursor-pointer items-center gap-2.5 rounded-2xl border p-2.5 text-left transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                        style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                      >
                        <PlayerAvatar name={player.name} region={player.region} avatarUrl={player.avatarUrl} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                              {player.name}
                            </span>
                            {player.bio?.team && (
                              <span className="shrink-0 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                {player.bio.team}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[10.5px]" style={{ color: 'var(--accent-text)' }}>
                            {curatedSettingSummary(player)}
                          </div>
                          <div className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            {raw}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                {users.wiki.length > 0 && (
                  <div className="mt-3">
                    <div className="mb-1.5 text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      Liquipedia 百科在用（点击跳转详情）
                    </div>
                    <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto pr-1">
                      {users.wiki.slice(0, 80).map(({ player }) => (
                        <button
                          key={player.id}
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenWikiPlayer(player);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent-text)]"
                          style={{
                            backgroundColor: 'var(--bg-card)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <span className="font-medium">{player.name}</span>
                          {player.edpi && (
                            <span className="font-mono text-[11px] opacity-70">{player.edpi}</span>
                          )}
                        </button>
                      ))}
                      {users.wiki.length > 80 && (
                        <span className="self-center px-2 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          还有 {users.wiki.length - 80} 位…
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {users.curated.length === 0 && users.wiki.length === 0 && (
                  <p className="rounded-2xl border px-3 py-2.5 text-xs" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                    当前库中暂无匹配记录。
                  </p>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

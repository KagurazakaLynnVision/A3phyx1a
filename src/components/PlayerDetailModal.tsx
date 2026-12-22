import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  X,
  ExternalLink,
  Calendar,
  Eye,
  Mouse,
  Keyboard,
  Monitor,
  Headphones,
  Gamepad2,
  Copy,
  Check,
  Calculator,
  Sparkles,
  Terminal,
  SlidersHorizontal,
  RefreshCw,
  History,
} from 'lucide-react';
import { M10S_DISPLAY_TIP, PlayerPresetProfile, hasM10sMonitor } from '../data/playerPresets';
import { LiquipediaPlayerEntry, REGION_LABELS } from '../data/liquipediaPlayers';
import { CalcSourcePlayer, calcCm360 } from './SensitivityCalculator';

export type PlayerDetailTarget =
  | { kind: 'dynamic'; profile: PlayerPresetProfile }
  | { kind: 'wiki'; entry: LiquipediaPlayerEntry };

interface PlayerDetailModalProps {
  target: PlayerDetailTarget | null;
  onClose: () => void;
  myDpi: number;
  visitCount: number;
  isSelected: boolean;
  onSetAsReference: (target: PlayerDetailTarget) => void;
  onLoadCalculator: (source: CalcSourcePlayer) => void;
  onRefreshSingle?: (target: PlayerDetailTarget) => Promise<void>;
  refreshing?: boolean;
  onToast: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const VIDEO_PRESET_LABELS: Record<string, string> = {
  noname: '无名同款',
  ultra_low_clay: '极低 · 橡皮泥',
  ultra_low_skin: '极低 · 清晰皮肤',
  no_lighting: '无光影',
};

export function PlayerDetailModal({
  target,
  onClose,
  myDpi,
  visitCount,
  isSelected,
  onSetAsReference,
  onLoadCalculator,
  onRefreshSingle,
  refreshing = false,
  onToast,
}: PlayerDetailModalProps) {
  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`已复制${label}`, 'success');
    } catch {
      onToast('复制失败，请手动选中文本复制', 'warning');
    }
  };

  return (
    <AnimatePresence>
      {target && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/40 backdrop-blur-md"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="liquid-glass relative z-10 max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-[28px] p-6"
          >
            {(() => {
              const isDyn = target.kind === 'dynamic';
              const name = isDyn ? target.profile.name : target.entry.name;
              const sourceUrl = isDyn ? target.profile.sourceUrl : target.entry.sourceUrl;
              const updatedAt = isDyn
                ? target.profile.verifiedDate
                : target.entry.lastUpdated || '未标注';
              const sourceLabel = isDyn
                ? target.profile.sourceLabel
                : `Liquipedia (${target.entry.hardwareUpdated || target.entry.lastUpdated || '未知日期'})`;

              const dpiNum = isDyn
                ? Number(target.profile.sensitivityMeta?.dpi ?? 0)
                : Number(target.entry.dpi || 0);
              const sensNum = isDyn
                ? Number(target.profile.sensitivityMeta?.sens ?? 0)
                : Number(target.entry.sensitivity || 0);
              const edpiText = isDyn
                ? target.profile.sensitivityMeta?.edpi
                  ? String(target.profile.sensitivityMeta.edpi)
                  : dpiNum > 0 && sensNum > 0
                    ? String(Math.round(dpiNum * sensNum))
                    : ''
                : target.entry.edpi || (dpiNum > 0 && sensNum > 0 ? String(Math.round(dpiNum * sensNum)) : '');
              const adsText = isDyn ? target.profile.sensitivityMeta?.ads || '' : target.entry.ads || '';
              const pollingText = isDyn
                ? target.profile.sensitivityMeta?.pollingRate || ''
                : target.entry.pollingRate || '';
              const rawInputText = !isDyn ? target.entry.rawInput || '' : '';
              const resolutionText = isDyn
                ? target.profile.autoApply.resolutionLabel || target.profile.peripherals?.resolution || ''
                : target.entry.peripherals.resolution || '';
              const fovNum = isDyn ? target.profile.autoApply.fov : 0;

              const periph = isDyn ? target.profile.peripherals : target.entry.peripherals;
              const skatesText = isDyn ? target.profile.peripherals?.skates : undefined;
              const peripheralRows: Array<{ label: string; value: string; icon: typeof Mouse }> = [];
              if (periph?.mouse) peripheralRows.push({ label: '鼠标', value: periph.mouse, icon: Mouse });
              if (skatesText) peripheralRows.push({ label: '脚贴', value: skatesText, icon: Sparkles });
              if (periph?.mousepad) peripheralRows.push({ label: '鼠标垫', value: periph.mousepad, icon: SlidersHorizontal });
              if (periph?.keyboard) peripheralRows.push({ label: '键盘', value: periph.keyboard, icon: Keyboard });
              if (periph?.monitor) peripheralRows.push({ label: '显示器', value: periph.monitor, icon: Monitor });
              if (periph?.headset) peripheralRows.push({ label: '耳机', value: periph.headset, icon: Headphones });
              if (periph?.controller) peripheralRows.push({ label: '手柄', value: periph.controller, icon: Gamepad2 });
              if (periph?.resolution) peripheralRows.push({ label: '分辨率', value: periph.resolution, icon: Monitor });

              const statCells: Array<{ label: string; value: string }> = [];
              if (dpiNum > 0) statCells.push({ label: 'DPI', value: String(dpiNum) });
              if (sensNum > 0) statCells.push({ label: '游戏内灵敏度', value: String(sensNum) });
              if (edpiText) statCells.push({ label: 'eDPI', value: edpiText });
              if (adsText) statCells.push({ label: '开镜灵敏度 (ADS)', value: adsText });
              if (pollingText) statCells.push({ label: '轮询率', value: pollingText });
              if (rawInputText) statCells.push({ label: 'Raw Input', value: rawInputText });
              if (resolutionText) statCells.push({ label: '分辨率', value: resolutionText });
              if (fovNum > 0) {
                statCells.push({
                  label: '视野 (FOV)',
                  value: fovNum > 110 ? `${fovNum} (需 +cl_fovScale)` : String(fovNum),
                });
              }

              const canCalc = dpiNum > 0 && sensNum > 0;
              const convertedSens = canCalc ? (dpiNum * sensNum) / Math.max(1, myDpi) : 0;
              const cm360 = canCalc ? calcCm360(dpiNum, sensNum) : 0;

              return (
                <>
                  {/* Header */}
                  <div className="mb-5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-xl font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {name}
                        </h2>
                        {isDyn ? (
                          <span
                            className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                            style={{ backgroundColor: 'var(--accent)', color: '#fff' }}
                          >
                            {target.profile.tag}
                          </span>
                        ) : (
                          <>
                            <span
                              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                              style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                            >
                              {REGION_LABELS[target.entry.region] || target.entry.region}
                            </span>
                            {target.entry.team && (
                              <span
                                className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                              >
                                {target.entry.team}
                              </span>
                            )}
                            {target.entry.country && (
                              <span
                                className="rounded-full px-2 py-0.5 text-[11px]"
                                style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-muted)' }}
                              >
                                {target.entry.country}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Calendar className="h-3.5 w-3.5" />
                          更新：{updatedAt}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Eye className="h-3.5 w-3.5" />
                          访问 {visitCount} 次
                        </span>
                        <span className="break-all">来源：{sourceLabel}</span>
                      </div>

                      {isDyn && target.profile.links && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          {target.profile.links.bilibili && (
                            <a
                              href={target.profile.links.bilibili}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--accent-text)' }}
                            >
                              B站：{target.profile.links.bilibiliLabel || '主页'} <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {target.profile.links.liquipedia && (
                            <a
                              href={target.profile.links.liquipedia}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-primary)' }}
                            >
                              Liquipedia 百科 <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {target.profile.links.algs && (
                            <a
                              href={target.profile.links.algs}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--success)' }}
                            >
                              ALGS 赛事统计 <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {target.profile.links.liveRoomUrl && (
                            <a
                              href={target.profile.links.liveRoomUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--success)', backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                            >
                              B站直播间 <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {target.profile.links.twitch && (
                            <a
                              href={target.profile.links.twitch}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: '#9146ff' }}
                            >
                              Twitch <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {target.profile.links.youtube && (
                            <a
                              href={target.profile.links.youtube}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                            >
                              YouTube <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {target.profile.links.huya && (
                            <a
                              href={target.profile.links.huya}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                            >
                              虎牙直播 <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {target.profile.links.douyu && (
                            <a
                              href={target.profile.links.douyu}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                            >
                              斗鱼直播 <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                          {target.profile.links.twitter && (
                            <a
                              href={target.profile.links.twitter}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 hover:bg-[var(--bg-hover)]"
                              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-secondary)' }}
                            >
                              X / Twitter <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {onRefreshSingle && (
                        <button
                          type="button"
                          onClick={() => onRefreshSingle(target)}
                          disabled={refreshing}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-60"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                          title={isDyn ? '刷新远程主播预设' : '直连 Liquipedia 实时刷新该选手最新设置与外设'}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                          {refreshing ? '刷新中…' : isDyn ? '刷新预设' : '实时刷新百科'}
                        </button>
                      )}
                      {sourceUrl && (
                        <a
                          href={sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                        >
                          原页面 <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={onClose}
                        className="cursor-pointer rounded-full p-2 transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Core Sensitivity & Display Settings */}
                  <section className="mb-5">
                    <h3 className="mb-2.5 text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                      已知游戏设置与灵敏度
                    </h3>
                    {statCells.length > 0 ? (
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                        {statCells.map((cell) => (
                          <div
                            key={cell.label}
                            className="rounded-2xl border p-3"
                            style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {cell.label}
                            </div>
                            <div
                              className="mt-1 break-words font-mono text-sm font-semibold"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {cell.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div
                        className="rounded-2xl border px-4 py-3 text-xs"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                      >
                        该来源暂未公开 DPI / 灵敏度等数值参数。
                      </div>
                    )}

                    {canCalc && (
                      <div
                        className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs"
                        style={{ borderColor: 'var(--accent)', backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                      >
                        <span className="font-mono">
                          按你当前 {myDpi} DPI 换算：填 <strong>{convertedSens.toFixed(3)}</strong> · {cm360.toFixed(1)} cm/360°
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onLoadCalculator({ name, dpi: dpiNum, sens: sensNum });
                            onClose();
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-semibold text-white"
                          style={{ backgroundColor: 'var(--accent)' }}
                        >
                          <Calculator className="h-3.5 w-3.5" />
                          载入换算器
                        </button>
                      </div>
                    )}
                  </section>

                  {/* Dynamic streamer launch options & preset badges */}
                  {isDyn && (
                    <section className="mb-5 rounded-2xl border p-4" style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          <Terminal className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                          Steam 启动项与预设信息
                        </div>
                        {target.profile.autoApply.launchOptions.trim() && (
                          <button
                            type="button"
                            onClick={() => handleCopy(target.profile.autoApply.launchOptions, '启动项')}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}
                          >
                            <Copy className="h-3 w-3" /> 复制启动项
                          </button>
                        )}
                      </div>
                      {target.profile.autoApply.launchOptions.trim() ? (
                        <pre
                          className="overflow-x-auto rounded-xl border p-2.5 font-mono text-[11.5px] whitespace-pre-wrap break-all"
                          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        >
                          {target.profile.autoApply.launchOptions}
                        </pre>
                      ) : (
                        <div
                          className="rounded-xl border px-3 py-2.5 text-xs leading-relaxed"
                          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                        >
                          该主播未公开 Steam 启动项（为保证数据真实，软件不编造填充）。
                          {target.profile.autoApply.fov > 110 && (
                            <span>
                              {' '}
                              如需复现其 FOV {target.profile.autoApply.fov}，可在「Steam 启动项」页单独开启 <code className="font-mono">+cl_fovScale</code>。
                            </span>
                          )}
                        </div>
                      )}
                      <div className="mt-2.5 flex flex-wrap gap-2 text-[11px]">
                        <span className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                          画质预设：{VIDEO_PRESET_LABELS[target.profile.autoApply.videoPresetId] ?? target.profile.autoApply.videoPresetId}
                        </span>
                        <span className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                          专属键位：{target.profile.autoApply.hasCustomKeybinds ? '已收录' : '未收录'}
                        </span>
                        <span className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
                          N 卡 14 项预设：{target.profile.autoApply.hasNvidiaPreset ? '已收录' : '未收录'}
                        </span>
                      </div>
                    </section>
                  )}

                  {/* Chronological Archive History */}
                  {isDyn && target.profile.history && target.profile.history.length > 0 && (
                    <section className="mb-5">
                      <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                        <History className="h-3.5 w-3.5" />
                        按采集时间留档（历史设置存档）
                      </h3>
                      <div className="space-y-2">
                        {target.profile.history.map((snap, idx) => (
                          <div
                            key={`${snap.date}-${idx}`}
                            className="rounded-2xl border p-3.5 text-xs"
                            style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="rounded-full px-2 py-0.5 font-mono text-[10.5px] font-semibold"
                                  style={{ backgroundColor: idx === 0 ? 'var(--accent-soft)' : 'var(--bg-card)', color: idx === 0 ? 'var(--accent-text)' : 'var(--text-secondary)' }}
                                >
                                  {snap.date}
                                </span>
                                <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                                  {snap.source}
                                </span>
                              </div>
                              {snap.sourceUrl && (
                                <a
                                  href={snap.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] hover:underline"
                                  style={{ color: 'var(--accent-text)' }}
                                >
                                  出处 <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>
                            <p className="mt-1.5 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                              {snap.summary}
                            </p>
                            {snap.note && (
                              <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                备注：{snap.note}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Peripherals (full, never truncated) */}
                  <section className="mb-5">
                    <h3 className="mb-2.5 text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                      全部已知外设与硬件
                    </h3>
                    {peripheralRows.length > 0 ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {peripheralRows.map((row) => {
                          const Icon = row.icon;
                          return (
                            <div
                              key={row.label}
                              className="flex items-start gap-2.5 rounded-2xl border p-3"
                              style={{ backgroundColor: 'var(--bg-card-subtle)', borderColor: 'var(--border-subtle)' }}
                            >
                              <Icon className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                              <div className="min-w-0">
                                <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                  {row.label}
                                </div>
                                <div className="mt-0.5 break-words text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                                  {row.value}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div
                        className="rounded-2xl border px-4 py-3 text-xs"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                      >
                        百科 / 直播间暂未公开外设型号。
                      </div>
                    )}

                    {hasM10sMonitor(periph?.monitor) && (
                      <div
                        className="mt-3 rounded-2xl border p-3.5 text-xs leading-relaxed"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          borderColor: 'rgba(26, 115, 232, 0.25)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <div className="mb-1.5 font-semibold" style={{ color: 'var(--accent-text)' }}>
                          {M10S_DISPLAY_TIP.title}
                        </div>
                        <ul className="space-y-1 text-[11.5px]">
                          {M10S_DISPLAY_TIP.items.map((item) => (
                            <li key={item}>• {item}</li>
                          ))}
                        </ul>
                        <p className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {M10S_DISPLAY_TIP.note}
                        </p>
                      </div>
                    )}
                  </section>

                  {/* Manual in-game settings checklist (if dynamic profile) */}
                  {isDyn && target.profile.manualInGame.length > 0 && (
                    <section className="mb-6">
                      <h3 className="mb-2.5 text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
                        游戏内 / 驱动手调项完整清单
                      </h3>
                      <div className="divide-y rounded-2xl border" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-card-subtle)' }}>
                        {target.profile.manualInGame.map((item, idx) => (
                          <div key={`${item.label}-${idx}`} className="flex flex-col gap-1 px-3.5 py-2.5 text-xs sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className="rounded-md px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
                                >
                                  {item.category}
                                </span>
                                <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                                  {item.label}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                路径：{item.pathHint}
                                {item.note ? ` · ${item.note}` : ''}
                              </div>
                            </div>
                            <div className="shrink-0 font-mono text-xs font-semibold sm:text-right" style={{ color: 'var(--accent-text)' }}>
                              {item.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Footer */}
                  <div className="flex justify-end gap-2 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
                    <button
                      type="button"
                      onClick={onClose}
                      className="cursor-pointer rounded-xl px-4 py-2 text-xs font-medium transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      关闭
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetAsReference(target)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      {isSelected && <Check className="h-3.5 w-3.5" />}
                      {isSelected ? '当前已是参考' : '设为当前参考'}
                    </button>
                  </div>
                </>
              );
            })()}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

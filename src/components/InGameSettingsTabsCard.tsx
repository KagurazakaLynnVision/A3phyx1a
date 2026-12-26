import { useId, useState } from 'react';
import { motion } from 'framer-motion';
import { Clock, ExternalLink, SearchX } from 'lucide-react';
import type { ApexSettingsTabKey, PlayerInGameSettingsTabs } from '../data/playerPresets';
import { MOTION_SPRINGS } from '../lib/motion';

interface InGameSettingsTabsCardProps {
  data: PlayerInGameSettingsTabs;
}

const DEFAULT_ORDER: ApexSettingsTabKey[] = ['gameplay', 'mnk', 'controller', 'video', 'audio'];

export function InGameSettingsTabsCard({ data }: InGameSettingsTabsCardProps) {
  const tabLayoutId = useId();
  const orderedTabs = [...data.tabs].sort(
    (a, b) => DEFAULT_ORDER.indexOf(a.key) - DEFAULT_ORDER.indexOf(b.key)
  );
  const [activeKey, setActiveKey] = useState<ApexSettingsTabKey>(
    orderedTabs.find((t) => t.key === 'controller')?.key ?? orderedTabs[0]?.key ?? 'gameplay'
  );

  const activeTab = orderedTabs.find((t) => t.key === activeKey) ?? orderedTabs[0];
  if (!activeTab) return null;

  const countTab = (tab: typeof activeTab) => {
    let total = 0;
    let found = 0;
    for (const g of tab.groups) {
      for (const item of g.items) {
        total++;
        if (!item.missing && item.value !== '没找到') found++;
      }
    }
    return { found, total };
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-white/12 bg-[#16181a] text-white shadow-lg">
      {/* Apex Legends authentic 5-tab top bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0f1113] px-3 pt-1">
        <div className="flex flex-wrap items-center gap-0.5 overflow-x-auto" role="tablist" aria-label="游戏内设置分页">
          {orderedTabs.map((tab) => {
            const active = tab.key === activeTab.key;
            const { found, total } = countTab(tab);
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveKey(tab.key)}
                className={`relative cursor-pointer whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold tracking-wide transition-colors ${
                  active
                    ? 'bg-gradient-to-b from-[#2f5244]/90 to-[#1f3b31]/95 text-white'
                    : 'text-white/65 hover:bg-white/[0.04] hover:text-white/90'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`ml-1.5 font-mono text-[11px] tabular-nums ${active ? 'text-white/75' : 'text-white/40'}`}>
                  {found}/{total}
                </span>
                {active && (
                  <motion.span
                    layoutId={`ingame-tab-indicator-${tabLayoutId}`}
                    transition={MOTION_SPRINGS.slide}
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-white/90"
                  />
                )}
              </button>
            );
          })}
        </div>

        <a
          href={data.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mb-1 inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[10.5px] font-medium text-white/80 hover:bg-white/12 hover:text-white"
          title={data.sourceTitle}
        >
          原视频 ({data.capturedDate}) <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      {/* Sub-header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-[#1b1d20] px-4 py-2 text-[11px] text-white/60">
        <span className="truncate">{data.sourceTitle}</span>
        {activeTab.lastFrame && (
          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] tabular-nums text-white/70">
            <Clock className="h-3 w-3 opacity-70" />
            离开前最终帧 {activeTab.lastFrame}
          </span>
        )}
      </div>

      {/* Groups & rows */}
      <div className="space-y-4 p-4">
        {activeTab.groups.map((group) => (
          <div key={group.title} className="space-y-1.5">
            <h5 className="flex items-center gap-2 text-[11px] font-semibold tracking-wider text-white/55 uppercase">
              <span className="h-3 w-[2px] rounded-full bg-white/35" />
              {group.title}
            </h5>
            <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/[0.08] bg-[#1e2023]">
              {group.items.map((item, idx) => {
                const isMissing = Boolean(item.missing || item.value === '没找到');
                return (
                  <div
                    key={`${item.label}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3.5 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={isMissing ? 'text-white/50' : 'text-white/88'}>{item.label}</span>
                        {item.finalFrame && (
                          <span className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums text-white/50">
                            @{item.finalFrame}
                          </span>
                        )}
                      </div>
                      {item.note && (
                        <p className="mt-0.5 text-[10.5px] leading-snug text-white/45">{item.note}</p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 text-right">
                      {item.changedFrom && (
                        <span className="font-mono text-[10.5px] text-white/40 line-through">
                          {item.changedFrom}
                        </span>
                      )}
                      {item.changedFrom && <span className="text-[11px] text-white/35">→</span>}
                      {isMissing ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10.5px] text-white/45">
                          <SearchX className="h-3 w-3 opacity-70" />
                          没找到
                        </span>
                      ) : (
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                            item.changedFrom
                              ? 'border border-amber-400/40 bg-amber-400/15 text-amber-200'
                              : 'bg-white/[0.08] text-white'
                          }`}
                        >
                          {item.value}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {data.note && (
          <p className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-[10.5px] leading-relaxed text-white/55">
            注：{data.note}
          </p>
        )}
      </div>
    </div>
  );
}

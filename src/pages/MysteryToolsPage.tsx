import { useEffect, useMemo, useState } from 'react';
import { Radio, Volume2, BatteryFull, Calculator, Crosshair, Gauge, Gift, Grid3X3, Megaphone, MousePointerClick, Music, Smartphone, Sparkles } from 'lucide-react';
import { AutoDuckCard } from '../components/AutoDuckCard';
import { StreamWorkshopCard } from '../components/StreamWorkshopCard';
import { HeirloomCounterCard } from '../components/HeirloomCounterCard';
import { CraftingMetalsCalculator } from '../components/CraftingMetalsCalculator';
import { SensitivityCalculator, type CalcSourcePlayer } from '../components/SensitivityCalculator';
import { DeathDouyinCard } from '../components/DeathDouyinCard';
import { BolinVoiceCard } from '../components/BolinVoiceCard';
import { DecibelMeterCard } from '../components/DecibelMeterCard';
import { EventSoundboardCard } from '../components/EventSoundboardCard';
import { MouseBreakpointCard } from '../components/MouseBreakpointCard';
import { MouseBatteryCard } from '../components/MouseBatteryCard';
import { CrosshairOverlayCard } from '../components/CrosshairOverlayCard';
import { SchulteGridPage } from './SchulteGridPage';
import { loadSavedPlayers } from '../lib/tauriBridge';

export type MysteryToolTab =
  | 'heirloom'
  | 'metals'
  | 'autoduck'
  | 'stream'
  | 'death'
  | 'soundboard'
  | 'bolin'
  | 'decibel'
  | 'mouse'
  | 'battery'
  | 'crosshair'
  | 'sensitivity'
  | 'schulte';

interface MysteryToolsPageProps {
  section?: MysteryToolTab;
  onChangeSection?: (tab: MysteryToolTab) => void;
  calcSource?: CalcSourcePlayer | null;
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

const TOOL_TABS: { id: MysteryToolTab; label: string; icon: typeof Gift }[] = [
  { id: 'heirloom', label: '传家宝保底', icon: Gift },
  { id: 'metals', label: '金属计算器', icon: Calculator },
  { id: 'autoduck', label: '倒地降音', icon: Volume2 },
  { id: 'stream', label: '直播工坊', icon: Radio },
  { id: 'death', label: '死后刷抖音', icon: Smartphone },
  { id: 'soundboard', label: '事件音效', icon: Music },
  { id: 'bolin', label: 'bolin之声', icon: Megaphone },
  { id: 'decibel', label: '分贝检测', icon: Gauge },
  { id: 'mouse', label: '鼠标断触', icon: MousePointerClick },
  { id: 'battery', label: '鼠标续航', icon: BatteryFull },
  { id: 'crosshair', label: '外置准星', icon: Crosshair },
  { id: 'sensitivity', label: '灵敏度换算', icon: Crosshair },
  { id: 'schulte', label: '舒尔特方格', icon: Grid3X3 },
];

export function MysteryToolsPage({ section, onChangeSection, calcSource, onToast }: MysteryToolsPageProps) {
  const [localTab, setLocalTab] = useState<MysteryToolTab>('heirloom');
  const active = section ?? localTab;
  const setActive = (next: MysteryToolTab) => {
    setLocalTab(next);
    onChangeSection?.(next);
  };

  const savedPlayers = useMemo(() => loadSavedPlayers(), []);
  const [selectedAccount, setSelectedAccount] = useState<string>(() => {
    const first = loadSavedPlayers()[0];
    return first ? `${first.platform}:${first.uid}` : '';
  });

  const [myDpi, setMyDpi] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('apex-studio-my-dpi'));
      return saved >= 50 && saved <= 32000 ? saved : 800;
    } catch {
      return 800;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('apex-studio-my-dpi', String(myDpi));
    } catch {
      // ignore storage errors
    }
  }, [myDpi]);

  return (
    <section className="space-y-5 text-[var(--text-primary)]">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Sparkles className="h-6 w-6 text-[var(--accent)]" />
            神秘小工具
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            开箱保底、活动金属计算、死后自动刷抖音、灵敏度换算和舒尔特热身都收在这儿，主页面保持清爽。
          </p>
        </div>

        {(active === 'heirloom' || active === 'metals') && savedPlayers.length > 0 && (
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span>记账账号</span>
            <select
              value={selectedAccount}
              onChange={(e) => setSelectedAccount(e.target.value)}
              className="liquid-glass-input h-9 rounded-xl px-3 text-xs outline-none"
            >
              <option value="">默认本地账本</option>
              {savedPlayers.map((p) => (
                <option key={`${p.platform}:${p.uid}`} value={`${p.platform}:${p.uid}`}>
                  {p.name} ({p.platform})
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      <div className="liquid-glass-segment inline-flex flex-wrap items-center gap-1 rounded-2xl p-1">
        {TOOL_TABS.map(({ id, label, icon: Icon }) => {
          const isActive = active === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActive(id)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                isActive
                  ? 'liquid-glass-lens text-[var(--accent-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          );
        })}
      </div>

      {active === 'heirloom' && <HeirloomCounterCard account={selectedAccount || undefined} />}
      {active === 'metals' && <CraftingMetalsCalculator account={selectedAccount || undefined} />}
      {active === 'autoduck' && <AutoDuckCard />}
      {active === 'stream' && <StreamWorkshopCard onToast={onToast} />}
      {active === 'death' && <DeathDouyinCard onToast={onToast} />}
      {active === 'soundboard' && <EventSoundboardCard onToast={onToast} />}
      {active === 'bolin' && <BolinVoiceCard onToast={onToast} />}
      {active === 'decibel' && <DecibelMeterCard onToast={onToast} />}
      {active === 'mouse' && <MouseBreakpointCard />}
      {active === 'battery' && <MouseBatteryCard onToast={onToast} />}
      {active === 'crosshair' && <CrosshairOverlayCard />}
      {active === 'sensitivity' && (
        <SensitivityCalculator
          myDpi={myDpi}
          onChangeMyDpi={setMyDpi}
          sourcePlayer={calcSource}
          onToast={onToast}
        />
      )}
      {active === 'schulte' && <SchulteGridPage />}
    </section>
  );
}

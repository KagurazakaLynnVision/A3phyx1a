import { ToolPicker } from '../components/ToolPicker';
import { TOOL_GROUPS, TOOLS, type ToolId } from '../config/navigation';
import { useCallback, useEffect, useId, useState } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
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
import { loadSavedPlayers, type SavedPlayer } from '../lib/tauriBridge';

export type MysteryToolTab = ToolId;

export function navigateToStatsAccountBinding(
  onNavigateStats?: () => void,
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void,
  doc: Pick<Document, 'querySelectorAll'> | null = typeof document !== 'undefined' ? document : null,
): boolean {
  if (onNavigateStats) {
    onNavigateStats();
    return true;
  }
  if (doc) {
    const buttons = Array.from(
      doc.querySelectorAll<HTMLButtonElement>(
        'nav[aria-label="主导航"] button, nav[aria-label="液态玻璃快捷导航"] button',
      ),
    );
    const target = buttons.find((btn) =>
      `${btn.textContent ?? ''} ${btn.getAttribute('aria-label') ?? ''} ${btn.getAttribute('title') ?? ''}`.includes('战绩与追分'),
    );
    if (target) {
      target.click();
      return true;
    }
  }
  onToast?.('未找到快捷导航入口，请从左侧导航进入「战绩与追分」绑定账号', 'info');
  return false;
}

interface MysteryToolsPageProps {
  section?: MysteryToolTab;
  onChangeSection?: (tab: MysteryToolTab) => void;
  onNavigateStats?: () => void;
  calcSource?: CalcSourcePlayer | null;
  onToast?: (msg: string, tone?: 'success' | 'info' | 'warning') => void;
}

export function MysteryToolsPage({
  section,
  onChangeSection,
  onNavigateStats,
  calcSource,
  onToast,
}: MysteryToolsPageProps) {
  const fieldIdPrefix = useId();
  const accountSelectId = `${fieldIdPrefix}-ledger-account`;
  const mobileToolSelectId = `${fieldIdPrefix}-tool-picker`;

  const [localTab, setLocalTab] = useState<MysteryToolTab>('heirloom');
  const active = section ?? localTab;
  const setActive = (next: MysteryToolTab) => {
    setLocalTab(next);
    onChangeSection?.(next);
  };

  const [savedPlayers, setSavedPlayers] = useState<SavedPlayer[]>(() => loadSavedPlayers());
  const [selectedAccount, setSelectedAccount] = useState<string>(() => {
    const first = loadSavedPlayers()[0];
    return first ? `${first.platform}:${first.uid}` : '';
  });

  useEffect(() => {
    const syncPlayers = () => {
      const next = loadSavedPlayers();
      setSavedPlayers(next);
      setSelectedAccount((prev) => {
        if (prev && next.some((p) => `${p.platform}:${p.uid}` === prev)) return prev;
        return next[0] ? `${next[0].platform}:${next[0].uid}` : '';
      });
    };
    window.addEventListener('storage', syncPlayers);
    return () => window.removeEventListener('storage', syncPlayers);
  }, []);

  const handleGoBindAccount = useCallback(() => {
    navigateToStatsAccountBinding(onNavigateStats, onToast);
  }, [onNavigateStats, onToast]);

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
    <section className="form-groups text-[var(--text-primary)]">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 type-display">
            <Sparkles className="h-6 w-6 text-[var(--accent)]" />
            工具箱
          </h1>
        </div>

        {(active === 'heirloom' || active === 'metals') && (
          savedPlayers.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
              <label htmlFor={accountSelectId} className="font-medium">
                记账账号
              </label>
              <select
                id={accountSelectId}
                value={selectedAccount}
                onChange={(e) => setSelectedAccount(e.target.value)}
                className="liquid-glass-input h-9 rounded-xl px-3 text-xs outline-none"
              >
                <option value="">
                  {active === 'heirloom' ? '未选择账号（暂不写入）' : '默认本地计算'}
                </option>
                {savedPlayers.map((p) => (
                  <option key={`${p.platform}:${p.uid}`} value={`${p.platform}:${p.uid}`}>
                    {p.name} ({p.platform})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleGoBindAccount}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                管理账号
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span>尚未绑定记账账号</span>
              <button
                type="button"
                onClick={handleGoBindAccount}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                前往「战绩与追分」绑定账号
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        )}
      </header>

      <div className="space-y-1 sm:hidden">
        <label htmlFor={mobileToolSelectId} className="block text-xs text-[var(--text-secondary)]">
          切换工具
        </label>
        <select
          id={mobileToolSelectId}
          aria-label="切换工具箱"
          className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-sm font-medium"
          value={active}
          onChange={event => setActive(event.currentTarget.value as MysteryToolTab)}
        >
          {TOOL_GROUPS.map(group => (
            <optgroup key={group.label} label={group.label}>
              {group.tools.map(id => <option key={id} value={id}>{TOOLS[id].label}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
      <div className="hidden sm:block">
        <ToolPicker value={active} onChange={setActive} />
      </div>

      {active === 'heirloom' && (
        <HeirloomCounterCard
          account={selectedAccount || undefined}
          hasSavedAccounts={savedPlayers.length > 0}
          onGoBindAccount={handleGoBindAccount}
        />
      )}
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

import { ChevronDown, ExternalLink, Monitor } from 'lucide-react';
import { getM10sDisplayTip, hasM10sMonitor, isApexQqProfile, ZOWIE_QQ_DISPLAY_TIP } from '../data/playerPresets';

export function DisplaySettingsDisclosure({ playerId, monitor }: { playerId: string; monitor?: string }) {
  const history = isApexQqProfile(playerId) ? ZOWIE_QQ_DISPLAY_TIP : null;
  const driver = hasM10sMonitor(monitor) ? getM10sDisplayTip(playerId) : null;
  if (!history && !driver) return null;
  const monitorNote = monitor?.match(/[（(]([^）)]+)[）)]$/u)?.[1];

  const label = history || driver?.items?.length
    ? driver ? '显示器参数与驱动' : '历史画面参数'
    : '显示器驱动';

  return (
    <details
      className="group/display min-w-0 shrink-0 text-xs text-[var(--text-secondary)] open:basis-full"
      onClick={event => event.stopPropagation()}
    >
      <summary aria-label={label} className="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1 rounded-md font-medium text-[var(--accent-text)] hover:underline sm:gap-1.5 [&::-webkit-details-marker]:hidden">
        <Monitor size={14} aria-hidden className="hidden sm:block" />
        <span className="sm:hidden">显示器</span>
        <span className="hidden sm:inline">{label}</span>
        <ChevronDown size={14} aria-hidden className="group-open/display:rotate-180" />
      </summary>
      <div className="space-y-4 rounded-xl bg-[var(--bg-card-subtle)] p-3 leading-relaxed">
        {monitorNote && <p>{monitorNote}</p>}
        {history && (
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold">ZOWIE XL2566K · 历史参数 · {history.verifiedDate}</h4>
              <a href={history.sourceUrl} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline">
                原视频 <ExternalLink size={12} />
              </a>
            </div>
            <ul className="my-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {history.items.map(item => <li key={item} className={item.length > 40 ? 'sm:col-span-2' : ''}>{item}</li>)}
            </ul>
            <p className="text-[var(--text-muted)]">{history.note}</p>
          </section>
        )}
        {driver && (
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold">{driver.title}</h4>
              <a href={driver.downloadUrl} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline">
                {driver.downloadLabel} <ExternalLink size={12} />
              </a>
            </div>
            {driver.items && (
              <ul className="my-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
                {driver.items.map(item => <li key={item}>{item}</li>)}
              </ul>
            )}
            <p className="mt-1 text-[var(--text-muted)]">{driver.note}</p>
          </section>
        )}
      </div>
    </details>
  );
}

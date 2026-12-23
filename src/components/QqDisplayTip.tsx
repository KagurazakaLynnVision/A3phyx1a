import { isApexQqProfile, ZOWIE_QQ_DISPLAY_TIP } from '../data/playerPresets';

export function QqDisplayTip({ playerId }: { playerId?: string }) {
  if (!isApexQqProfile(playerId)) return null;
  const tip = ZOWIE_QQ_DISPLAY_TIP;

  return (
    <div
      className="mt-3 rounded-2xl border p-3.5 text-xs leading-relaxed"
      style={{
        backgroundColor: 'var(--accent-soft)',
        borderColor: 'rgba(26, 115, 232, 0.25)',
        color: 'var(--text-secondary)',
      }}
    >
      <div className="mb-1.5 font-semibold" style={{ color: 'var(--accent-text)' }}>
        {tip.title} · {tip.verifiedDate}{' '}
        <a href={tip.sourceUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">
          [1] 原视频
        </a>
      </div>
      <ul className="space-y-1 text-[11.5px]">
        {tip.items.map((item) => <li key={item}>• {item}</li>)}
      </ul>
      <p className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>{tip.note}</p>
    </div>
  );
}

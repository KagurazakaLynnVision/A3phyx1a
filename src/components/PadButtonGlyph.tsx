import type { PadBrand } from '../data/controllerLayouts';

interface PadButtonGlyphProps {
  token: string;
  brand: PadBrand;
  compact?: boolean;
}

function SingleGlyph({ token, brand, compact = false }: PadButtonGlyphProps) {
  const size = compact ? 'h-5 min-w-5 text-[10px]' : 'h-6 min-w-6 text-[11px]';

  // PlayStation face buttons (iconic circular colors)
  if (brand === 'ps') {
    if (token === 'A') {
      return (
        <span className={`inline-flex shrink-0 items-center justify-center rounded-full border border-[#60a5fa]/70 bg-[#1e293b] font-sans font-bold text-[#93c5fd] shadow-inner ${size}`}>
          ×
        </span>
      );
    }
    if (token === 'B') {
      return (
        <span className={`inline-flex shrink-0 items-center justify-center rounded-full border border-[#f87171]/70 bg-[#2a1d20] font-sans font-bold text-[#fca5a5] shadow-inner ${size}`}>
          ○
        </span>
      );
    }
    if (token === 'X') {
      return (
        <span className={`inline-flex shrink-0 items-center justify-center rounded-full border border-[#c084fc]/70 bg-[#261d31] font-sans font-bold text-[#d8b4fe] shadow-inner ${size}`}>
          □
        </span>
      );
    }
    if (token === 'Y') {
      return (
        <span className={`inline-flex shrink-0 items-center justify-center rounded-full border border-[#34d399]/70 bg-[#182924] font-sans font-bold text-[#6ee7b7] shadow-inner ${size}`}>
          △
        </span>
      );
    }
  } else {
    // Xbox face buttons
    const xboxColors: Record<string, string> = {
      A: 'border-[#4ade80]/70 bg-[#182a1e] text-[#86efac]',
      B: 'border-[#f87171]/70 bg-[#2c1a1c] text-[#fca5a5]',
      X: 'border-[#60a5fa]/70 bg-[#182436] text-[#93c5fd]',
      Y: 'border-[#facc15]/70 bg-[#2b2615] text-[#fde047]',
    };
    if (xboxColors[token]) {
      return (
        <span className={`inline-flex shrink-0 items-center justify-center rounded-full border font-mono font-bold shadow-inner ${size} ${xboxColors[token]}`}>
          {token}
        </span>
      );
    }
  }

  // Shoulders & Triggers (rounded white/light Apex-style keycaps)
  const triggerMap: Record<string, { ps: string; xbox: string; trigger?: boolean }> = {
    LB: { ps: 'L1', xbox: 'LB' },
    RB: { ps: 'R1', xbox: 'RB' },
    LT: { ps: 'L2', xbox: 'LT', trigger: true },
    RT: { ps: 'R2', xbox: 'RT', trigger: true },
  };
  if (triggerMap[token]) {
    const t = triggerMap[token];
    const label = brand === 'ps' ? t.ps : t.xbox;
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center border border-white/85 bg-[#f4f4f5] px-1.5 font-mono font-extrabold tracking-tight text-[#111214] shadow-sm ${
          t.trigger ? 'rounded-b-lg rounded-t-sm' : 'rounded-md'
        } ${compact ? 'h-5 min-w-6 text-[9.5px]' : 'h-6 min-w-7 text-[10.5px]'}`}
      >
        {label}
      </span>
    );
  }

  // Stick press (L3/R3 or LS/RS)
  if (token === 'LS' || token === 'RS') {
    const label = brand === 'ps' ? (token === 'LS' ? 'L3' : 'R3') : token;
    return (
      <span className={`inline-flex shrink-0 items-center justify-center rounded-full border-2 border-white/80 bg-[#27282c] px-1 font-mono font-bold text-white shadow-inner ${compact ? 'h-5 min-w-6 text-[9px]' : 'h-6 min-w-7 text-[10px]'}`}>
        {label}
      </span>
    );
  }

  // D-Pad directions
  const dpadMap: Record<string, string> = {
    UP: '↑',
    DOWN: '↓',
    LEFT: '←',
    RIGHT: '→',
  };
  if (dpadMap[token]) {
    return (
      <span
        className={`inline-flex shrink-0 items-center justify-center gap-0.5 rounded-md border border-white/35 bg-[#2a2b30] px-1.5 font-mono font-bold text-white/95 ${compact ? 'h-5 text-[10px]' : 'h-6 text-[11px]'}`}
        title={`十字键 ${dpadMap[token]}`}
      >
        <span className="text-[9px] text-white/55">十字</span>
        <span>{dpadMap[token]}</span>
      </span>
    );
  }

  // Back paddles (P1-P4)
  if (/^P[1-4]$/.test(token)) {
    const paddleLabel: Record<string, string> = {
      P1: '左背1',
      P2: '右背2',
      P3: '左上3',
      P4: '右上4',
    };
    return (
      <span className={`inline-flex shrink-0 items-center justify-center rounded-md border border-[#f5a623]/70 bg-[#2e2414] px-1.5 font-mono font-bold text-[#fbbf24] ${compact ? 'h-5 text-[9.5px]' : 'h-6 text-[10px]'}`}>
        {paddleLabel[token]}
      </span>
    );
  }

  if (token === 'MAP') {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center rounded-md border border-white/35 bg-[#2a2b30] px-1.5 font-mono font-semibold text-white/85 ${compact ? 'h-5 text-[9px]' : 'h-6 text-[9.5px]'}`}>
        {brand === 'ps' ? '触摸板' : 'VIEW'}
      </span>
    );
  }

  if (token === 'NONE') {
    return (
      <span className={`inline-flex shrink-0 items-center justify-center rounded-md border border-dashed border-white/25 px-1.5 font-mono text-white/40 ${compact ? 'h-5 text-[9px]' : 'h-6 text-[9.5px]'}`}>
        未绑
      </span>
    );
  }

  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-md border border-white/30 bg-[#2a2b30] px-1.5 font-mono font-semibold text-white ${compact ? 'h-5 text-[9.5px]' : 'h-6 text-[10.5px]'}`}>
      {token}
    </span>
  );
}

export function PadButtonGlyph({ token, brand, compact = false }: PadButtonGlyphProps) {
  if (token.includes('+')) {
    const parts = token.split('+').map((p) => p.trim()).filter(Boolean);
    return (
      <span className="inline-flex shrink-0 items-center gap-0.5">
        {parts.map((part, idx) => (
          <span key={part + idx} className="inline-flex items-center gap-0.5">
            {idx > 0 && <span className="text-[10px] font-bold text-white/50">+</span>}
            <SingleGlyph token={part} brand={brand} compact={compact} />
          </span>
        ))}
      </span>
    );
  }
  return <SingleGlyph token={token} brand={brand} compact={compact} />;
}

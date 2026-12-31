export type ChartThemeMode = 'light' | 'dark';

export type ChartAccentKey =
  | 'blue'
  | 'mono'
  | 'crimson'
  | 'vkg'
  | 'amber'
  | 'emerald'
  | 'cobalt';

export const CHART_ACCENT_KEYS: readonly ChartAccentKey[] = [
  'blue',
  'mono',
  'crimson',
  'vkg',
  'amber',
  'emerald',
  'cobalt',
] as const;

export type Rgb = readonly [number, number, number];

export interface RgbaColor {
  rgb: Rgb;
  alpha: number;
}

export interface WeaponChartPalette {
  barTop: string;
  barRegular: string;
  rankTop: string;
  text: string;
  textMuted: string;
  pillActiveFg: string;
  badgeFg: string;
  link: string;
}

export const GRAPHIC_CONTRAST_MIN = 3.0;
export const TEXT_CONTRAST_MIN = 4.5;

export function hexToRgb(hex: string): Rgb {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function parseCssColor(value: string): RgbaColor | null {
  const raw = value.trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(raw)) {
    return { rgb: hexToRgb(raw), alpha: 1 };
  }
  const commaMatch = raw.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i,
  );
  if (commaMatch) {
    return {
      rgb: [Number(commaMatch[1]), Number(commaMatch[2]), Number(commaMatch[3])],
      alpha: commaMatch[4] === undefined ? 1 : Number(commaMatch[4]),
    };
  }
  const slashMatch = raw.match(
    /^rgb\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\/\s*([\d.]+)\s*\)$/i,
  );
  if (slashMatch) {
    return {
      rgb: [Number(slashMatch[1]), Number(slashMatch[2]), Number(slashMatch[3])],
      alpha: Number(slashMatch[4]),
    };
  }
  return null;
}

export function compositeOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    bg[0] * (1 - a) + fg[0] * a,
    bg[1] * (1 - a) + fg[1] * a,
    bg[2] * (1 - a) + fg[2] * a,
  ];
}

export function relativeLuminance([r, g, b]: Rgb): number {
  const linearize = (channel: number) => {
    const v = Math.max(0, Math.min(255, channel)) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Ensures a foreground color meets `minRatio` against `background`.
 * If `preferred` fails, searches along a blend toward high-contrast ink/white
 * and falls back to `safeFallback` (or pure black/white) if needed.
 */
export function ensureContrastColor(
  preferred: string,
  background: Rgb,
  minRatio: number,
  safeFallback: string,
): string {
  const parsed = parseCssColor(preferred);
  if (parsed) {
    const effective = compositeOver(parsed.rgb, parsed.alpha, background);
    if (contrastRatio(effective, background) >= minRatio) {
      return rgbToHex(effective);
    }
    const bgLum = relativeLuminance(background);
    const target: Rgb = bgLum > 0.5 ? [15, 23, 42] : [245, 247, 250];
    for (let step = 1; step <= 20; step += 1) {
      const t = step / 20;
      const candidate: Rgb = [
        effective[0] + (target[0] - effective[0]) * t,
        effective[1] + (target[1] - effective[1]) * t,
        effective[2] + (target[2] - effective[2]) * t,
      ];
      if (contrastRatio(candidate, background) >= minRatio) {
        return rgbToHex(candidate);
      }
    }
  }

  const fallbackParsed = parseCssColor(safeFallback);
  if (fallbackParsed) {
    const fb = compositeOver(fallbackParsed.rgb, fallbackParsed.alpha, background);
    if (contrastRatio(fb, background) >= minRatio) {
      return rgbToHex(fb);
    }
  }

  const blackRatio = contrastRatio([0, 0, 0], background);
  const whiteRatio = contrastRatio([255, 255, 255], background);
  return blackRatio >= whiteRatio ? '#000000' : '#ffffff';
}

const BASE_PALETTES: Record<ChartThemeMode, Record<ChartAccentKey, WeaponChartPalette>> = {
  light: {
    blue: {
      barTop: '#0052b4',
      barRegular: '#4a6482',
      rankTop: '#004ca3',
      text: '#14161a',
      textMuted: '#3b3f47',
      pillActiveFg: '#004ca3',
      badgeFg: '#78350f',
      link: '#004ca3',
    },
    mono: {
      barTop: '#18181b',
      barRegular: '#52525b',
      rankTop: '#14161a',
      text: '#14161a',
      textMuted: '#3b3f47',
      pillActiveFg: '#14161a',
      badgeFg: '#78350f',
      link: '#14161a',
    },
    crimson: {
      barTop: '#b4162d',
      barRegular: '#8a4450',
      rankTop: '#a31227',
      text: '#14161a',
      textMuted: '#3b3f47',
      pillActiveFg: '#a31227',
      badgeFg: '#78350f',
      link: '#a31227',
    },
    vkg: {
      barTop: '#006e40',
      barRegular: '#3a6b56',
      rankTop: '#005c35',
      text: '#14161a',
      textMuted: '#3b3f47',
      pillActiveFg: '#005c35',
      badgeFg: '#78350f',
      link: '#005c35',
    },
    amber: {
      barTop: '#9a4607',
      barRegular: '#7c5838',
      rankTop: '#853a06',
      text: '#14161a',
      textMuted: '#3b3f47',
      pillActiveFg: '#853a06',
      badgeFg: '#78350f',
      link: '#853a06',
    },
    emerald: {
      barTop: '#046649',
      barRegular: '#396b5c',
      rankTop: '#045940',
      text: '#14161a',
      textMuted: '#3b3f47',
      pillActiveFg: '#045940',
      badgeFg: '#78350f',
      link: '#045940',
    },
    cobalt: {
      barTop: '#3730a3',
      barRegular: '#545294',
      rankTop: '#312a96',
      text: '#14161a',
      textMuted: '#3b3f47',
      pillActiveFg: '#312a96',
      badgeFg: '#78350f',
      link: '#312a96',
    },
  },
  dark: {
    blue: {
      barTop: '#3b9eff',
      barRegular: '#6f8dad',
      rankTop: '#6bc4ff',
      text: '#f5f5f7',
      textMuted: '#c8ccd6',
      pillActiveFg: '#6bc4ff',
      badgeFg: '#fcd34d',
      link: '#6bc4ff',
    },
    mono: {
      barTop: '#f5f5f7',
      barRegular: '#9494a0',
      rankTop: '#f5f5f7',
      text: '#f5f5f7',
      textMuted: '#c8ccd6',
      pillActiveFg: '#f5f5f7',
      badgeFg: '#fcd34d',
      link: '#f5f5f7',
    },
    crimson: {
      barTop: '#ff546d',
      barRegular: '#be7482',
      rankTop: '#ff7b8d',
      text: '#f5f5f7',
      textMuted: '#c8ccd6',
      pillActiveFg: '#ff7b8d',
      badgeFg: '#fcd34d',
      link: '#ff7b8d',
    },
    vkg: {
      barTop: '#1ee894',
      barRegular: '#5ca889',
      rankTop: '#3ef2a8',
      text: '#f5f5f7',
      textMuted: '#c8ccd6',
      pillActiveFg: '#3ef2a8',
      badgeFg: '#fcd34d',
      link: '#3ef2a8',
    },
    amber: {
      barTop: '#f59e0b',
      barRegular: '#bc8f56',
      rankTop: '#fbbf24',
      text: '#f5f5f7',
      textMuted: '#c8ccd6',
      pillActiveFg: '#fbbf24',
      badgeFg: '#fcd34d',
      link: '#fbbf24',
    },
    emerald: {
      barTop: '#34d399',
      barRegular: '#5fa38b',
      rankTop: '#5eead4',
      text: '#f5f5f7',
      textMuted: '#c8ccd6',
      pillActiveFg: '#5eead4',
      badgeFg: '#fcd34d',
      link: '#5eead4',
    },
    cobalt: {
      barTop: '#818cf8',
      barRegular: '#848ac7',
      rankTop: '#a5b4fc',
      text: '#f5f5f7',
      textMuted: '#c8ccd6',
      pillActiveFg: '#a5b4fc',
      badgeFg: '#fcd34d',
      link: '#a5b4fc',
    },
  },
};

export function resolveWeaponChartPalette(
  theme: ChartThemeMode,
  accent: ChartAccentKey,
  surfaceBg: Rgb,
  trackBg: Rgb,
  pillActiveBg: Rgb = surfaceBg,
  badgeBg: Rgb = surfaceBg,
): WeaponChartPalette {
  const base = BASE_PALETTES[theme][accent] ?? BASE_PALETTES[theme].mono;
  const safeInk = theme === 'dark' ? '#f5f5f7' : '#14161a';
  const safeBar = theme === 'dark' ? '#a1a1aa' : '#3f3f46';

  return {
    barTop: ensureContrastColor(base.barTop, trackBg, GRAPHIC_CONTRAST_MIN, safeInk),
    barRegular: ensureContrastColor(base.barRegular, trackBg, GRAPHIC_CONTRAST_MIN, safeBar),
    rankTop: ensureContrastColor(base.rankTop, surfaceBg, TEXT_CONTRAST_MIN, safeInk),
    text: ensureContrastColor(base.text, surfaceBg, TEXT_CONTRAST_MIN, safeInk),
    textMuted: ensureContrastColor(base.textMuted, surfaceBg, TEXT_CONTRAST_MIN, safeInk),
    pillActiveFg: ensureContrastColor(base.pillActiveFg, pillActiveBg, TEXT_CONTRAST_MIN, safeInk),
    badgeFg: ensureContrastColor(base.badgeFg, badgeBg, TEXT_CONTRAST_MIN, safeInk),
    link: ensureContrastColor(base.link, surfaceBg, TEXT_CONTRAST_MIN, safeInk),
  };
}

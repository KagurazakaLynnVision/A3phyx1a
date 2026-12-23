export function parseSummary(lines: string[]) {
  // IDs are opaque strings. Even 64-bit IDs lose precision as JS numbers.
  const ids = new Set<string>();
  const normalized = lines.join('\n').replace(/(\bID[ \t]*[:：])[ \t]*\n(?=\d)/gi, '$1');
  for (const line of normalized.split('\n')) {
    for (const match of line.matchAll(/\bID\s*[:：]\s*((?:\d[ \t]*){15,22})(?!\d)/gi)) {
      ids.add(match[1].replace(/\s/g, ''));
    }
  }
  const raw = lines.join('\n');
  const rank = raw.match(/(?:SQUAD\s*PLACED|小[队隊]排名)\s*#?\s*(20|1\d|[1-9])\b/i)?.[1]
    ?? raw.match(/#\s*(20|1\d|[1-9])\b/)?.[1] ?? '';
  const stats = Array.from(raw.matchAll(/\b(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{1,2})\b/g), m => m.slice(1).join('/'));
  return { ids: [...ids].slice(0,2), rank, stats: stats.slice(0,3) };
}

export type SummaryRecord = ReturnType<typeof parseSummary> & {
  path: string; time: number; confirmed: boolean; manual: boolean;
};

export function encounters(records: SummaryRecord[]) {
  const counts = new Map<string, number>();
  for (const r of records) {
    if (r.confirmed) for (const id of new Set(r.ids.filter(Boolean))) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].sort((a,b) => b[1] - a[1]);
}

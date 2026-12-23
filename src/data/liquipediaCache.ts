import type { LiquipediaDatabase } from './liquipediaPlayers';

export const LS_LIQUIPEDIA_CACHE = 'apex-studio-liquipedia-cache';

export function saveCachedLiquipediaDb(db: LiquipediaDatabase): void {
  // Keep static biography and photo data out of the small WebView storage quota.
  const players = db.players.filter(p => !p.id.startsWith('wiki_') || p.dpi || p.sensitivity || p.hardwareUpdated)
    .map(({bio, photoUrl, former, ...settings}) => settings);
  localStorage.setItem(LS_LIQUIPEDIA_CACHE, JSON.stringify({...db,players}));
}

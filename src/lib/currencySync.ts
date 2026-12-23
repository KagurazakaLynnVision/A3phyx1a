export interface CurrencySnapshot {
  metals: number;
  tokens: number;
  coins: number;
  exotics: number | null;
  source: 'lobby' | 'pack';
  timestamp: string;
}

export interface CurrencyHistoryEntry extends CurrencySnapshot {
  id: string;
  metalsDelta: number;
  tokensDelta: number;
  coinsDelta: number;
  exoticsDelta: number;
}

export interface WalletStore {
  latest: CurrencySnapshot | null;
  history: CurrencyHistoryEntry[];
}

const WALLET_KEY_PREFIX = 'apex-studio-wallet-v1';
const CALC_KEY_PREFIX = 'apex-studio-metals-calc-v1';

function formatNow() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function walletStorageKey(account?: string) {
  return account ? `${WALLET_KEY_PREFIX}:${account}` : WALLET_KEY_PREFIX;
}

export function loadWalletStore(account?: string): WalletStore {
  try {
    const raw = localStorage.getItem(walletStorageKey(account));
    if (!raw) return { latest: null, history: [] };
    const p = JSON.parse(raw) as Partial<WalletStore>;
    return {
      latest: p.latest && typeof p.latest.metals === 'number' ? p.latest : null,
      history: Array.isArray(p.history) ? p.history.slice(0, 20) : [],
    };
  } catch {
    return { latest: null, history: [] };
  }
}

export function applyCurrencySnapshot(
  input: {
    metals: number;
    tokens: number;
    coins: number;
    exotics?: number | null;
    source?: 'lobby' | 'pack';
  },
  account?: string,
): WalletStore | null {
  const metals = Math.max(0, Math.floor(Number(input.metals) || 0));
  const tokens = Math.max(0, Math.floor(Number(input.tokens) || 0));
  const coins = Math.max(0, Math.floor(Number(input.coins) || 0));
  const exotics =
    input.exotics === null || input.exotics === undefined
      ? null
      : Math.max(0, Math.floor(Number(input.exotics) || 0));
  if (metals === 0 && tokens === 0 && coins === 0) return null;

  const store = loadWalletStore(account);
  const prev = store.latest;
  const changed =
    !prev ||
    prev.metals !== metals ||
    prev.tokens !== tokens ||
    prev.coins !== coins ||
    prev.exotics !== exotics;

  const snapshot: CurrencySnapshot = {
    metals,
    tokens,
    coins,
    exotics,
    source: input.source === 'pack' ? 'pack' : 'lobby',
    timestamp: formatNow(),
  };

  let history = store.history;
  if (changed) {
    const entry: CurrencyHistoryEntry = {
      ...snapshot,
      id: `cur-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      metalsDelta: prev ? metals - prev.metals : 0,
      tokensDelta: prev ? tokens - prev.tokens : 0,
      coinsDelta: prev ? coins - prev.coins : 0,
      exoticsDelta: prev && prev.exotics !== null && exotics !== null ? exotics - prev.exotics : 0,
    };
    history = [entry, ...store.history].slice(0, 20);
  }

  const nextStore: WalletStore = { latest: snapshot, history };
  try {
    localStorage.setItem(walletStorageKey(account), JSON.stringify(nextStore));
    // Also sync directly into Metals & Activity Calculator storage!
    const calcKey = account ? `${CALC_KEY_PREFIX}:${account}` : CALC_KEY_PREFIX;
    const rawCalc = localStorage.getItem(calcKey);
    const prevCalc = rawCalc ? JSON.parse(rawCalc) : {};
    localStorage.setItem(
      calcKey,
      JSON.stringify({
        ...prevCalc,
        currentMetals: metals,
        currentCoins: coins,
      }),
    );
  } catch {
    // ignore storage quota errors
  }

  window.dispatchEvent(
    new CustomEvent('apex-currency-updated', {
      detail: { account, snapshot, changed },
    }),
  );
  return nextStore;
}

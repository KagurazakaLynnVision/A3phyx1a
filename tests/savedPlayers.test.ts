import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import type { SavedPlayer } from '../src/lib/tauriBridge.ts';

const key = 'apex-studio-saved-players';
const bridge = readFileSync(new URL('../src/lib/tauriBridge.ts', import.meta.url), 'utf8');
// Run the storage code independently of Tauri and the rest of the app.
const storageKey = bridge.match(/^const LS_SAVED_PLAYERS = .*;$/m)![0];
const storageCode = bridge.match(/^export interface SavedPlayer \{[\s\S]*?(?=^export interface DetectedProcessItem )/m)![0];
const source = stripTypeScriptTypes(storageKey + '\n' + storageCode).replace(/^export /gm, '');

function openTracker(storage: Map<string, string>) {
  const localStorage = {
    getItem: (name: string) => storage.get(name) ?? null,
    setItem: (name: string, value: string) => storage.set(name, value),
  };
  const create = new Function('localStorage', source + '\nreturn { loadSavedPlayers, saveSavedPlayers };');
  return create(localStorage) as {
    loadSavedPlayers: () => SavedPlayer[];
    saveSavedPlayers: (players: SavedPlayer[]) => void;
  };
}

for (const [label, raw] of [
  ['missing key', undefined],
  ['empty string', ''],
  ['empty array', '[]'],
  ['broken JSON', '['],
  ['null', 'null'],
  ['object', '{}'],
  ['string', '"account"'],
  ['invalid account', '[{}]'],
] as const) {
  test(`${label} returns an empty list without writing storage`, () => {
    const storage = new Map<string, string>();
    if (raw !== undefined) storage.set(key, raw);
    assert.deepEqual(openTracker(storage).loadSavedPlayers(), []);
    assert.equal(storage.get(key), raw);
  });
}

test('user-entered accounts survive a reload on all four platforms', () => {
  const storage = new Map<string, string>();
  const players: SavedPlayer[] = [
    { uid: '1001', name: 'PC player', platform: 'PC', label: 'UID 绑定' },
    { uid: '1002', name: 'Console player', platform: 'PS4' },
    { uid: '1003', name: 'Xbox player', platform: 'X1' },
    { uid: '1004', name: 'Switch player', platform: 'SWITCH' },
  ];
  openTracker(storage).saveSavedPlayers(players);
  assert.equal(storage.get(key), JSON.stringify(players));
  assert.deepEqual(openTracker(storage).loadSavedPlayers(), players);
});

test('loading preserves saved accounts matching former defaults or cleanup rules', () => {
  const players: SavedPlayer[] = [
    { uid: '2059735707', name: 'iHateTheWorld', platform: 'PC', label: '无名参考' },
    { uid: '1005', name: 'Kisssshot', platform: 'PS4' },
    { uid: '1011154225845', name: 'Custom label', platform: 'X1' },
  ];
  const raw = JSON.stringify(players);
  const storage = new Map([[key, raw]]);
  assert.deepEqual(openTracker(storage).loadSavedPlayers(), players);
  assert.equal(storage.get(key), raw);
});

test('damaged entries do not hide valid accounts or rewrite the stored array', () => {
  const player = { uid: '1006', name: 'Player', platform: 'PC' };
  const raw = JSON.stringify([null, player, { ...player, platform: 'invalid' }, { ...player, uid: '' }]);
  const storage = new Map([[key, raw]]);
  assert.deepEqual(openTracker(storage).loadSavedPlayers(), [player]);
  assert.equal(storage.get(key), raw);
});

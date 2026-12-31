import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const { createServer } = require('vite');
const { Virtualizer } = require('@tanstack/virtual-core');

let viteServer;
let LIQUIPEDIA_DB;
let gridMod;
let hadWindow = false;
let hadLocalStorage = false;

before(async () => {
  hadWindow = typeof globalThis.window !== 'undefined';
  hadLocalStorage = typeof globalThis.localStorage !== 'undefined';
  if (!hadWindow) {
    const memStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.window = { localStorage: memStorage };
  }
  if (!hadLocalStorage) {
    globalThis.localStorage = globalThis.window.localStorage;
  }

  viteServer = await createServer({
    root: repoRoot,
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  ({ LIQUIPEDIA_DB } = await viteServer.ssrLoadModule('/src/data/liquipediaPlayers.ts'));
  gridMod = await viteServer.ssrLoadModule('/src/lib/wikiVirtualGrid.ts');
});

after(async () => {
  if (viteServer) await viteServer.close();
  if (!hadLocalStorage) delete globalThis.localStorage;
  if (!hadWindow) delete globalThis.window;
});

function createHeadlessVirtualizer({ count, columns, viewportHeight, scrollMargin, players }) {
  let scrollOffset = 0;
  let notifyOffset = () => {};
  let instance;
  const scrollEl = {
    clientHeight: viewportHeight,
    get scrollHeight() {
      return (instance ? instance.getTotalSize() : 0) + scrollMargin;
    },
  };
  instance = new Virtualizer({
    count,
    getScrollElement: () => scrollEl,
    estimateSize: () => gridMod.getWikiRowEstimate(columns),
    gap: gridMod.WIKI_VIRTUAL_ROW_GAP_PX,
    overscan: gridMod.getWikiVirtualOverscan(columns),
    scrollMargin,
    getItemKey: (rowIndex) => gridMod.getWikiRowKey(players, rowIndex, columns),
    observeElementRect: (_inst, cb) => {
      cb({ width: columns === 2 ? 1024 : 390, height: viewportHeight });
      return () => {};
    },
    observeElementOffset: (_inst, cb) => {
      notifyOffset = (next) => {
        scrollOffset = next;
        cb(next, false);
      };
      cb(scrollOffset, false);
      return () => {};
    },
    scrollToFn: (offset) => {
      notifyOffset(Math.max(0, offset));
    },
  });
  instance._didMount();
  instance._willUpdate();
  return {
    instance,
    scrollTo(offset) {
      notifyOffset(Math.max(0, offset));
      instance._willUpdate();
    },
  };
}

test('responsive breakpoints, row slicing, and row keys cover every real Liquipedia player cleanly', () => {
  const players = LIQUIPEDIA_DB.players;
  assert.ok(players.length >= 727, `expected at least 727 players, got ${players.length}`);

  assert.equal(gridMod.getWikiGridColumns(1440), 2);
  assert.equal(gridMod.getWikiGridColumns(768), 2);
  assert.equal(gridMod.getWikiGridColumns(767), 1);
  assert.equal(gridMod.getWikiGridColumns(390), 1);

  for (const columns of [1, 2]) {
    const rowCount = gridMod.getWikiRowCount(players.length, columns);
    assert.equal(rowCount, Math.ceil(players.length / columns));

    const flattened = [];
    const seenRowKeys = new Set();
    for (let r = 0; r < rowCount; r += 1) {
      const slice = gridMod.getWikiRowSlice(players, r, columns);
      assert.ok(slice.length >= 1 && slice.length <= columns);
      if (r < rowCount - 1) assert.equal(slice.length, columns);
      const key = gridMod.getWikiRowKey(players, r, columns);
      assert.ok(!seenRowKeys.has(key), `duplicate row key ${key} at row ${r}`);
      seenRowKeys.add(key);
      flattened.push(...slice);
    }

    assert.equal(flattened.length, players.length);
    assert.equal(flattened[0], players[0]);
    assert.equal(flattened.at(-1), players.at(-1));

    // Verify odd-row focus lookup for first, middle, and last player
    for (const idx of [0, Math.floor(players.length / 2), players.length - 1]) {
      const expectedRow = Math.floor(idx / columns);
      assert.equal(gridMod.findWikiItemRowIndex(players, players[idx].id, columns), expectedRow);
    }
    assert.equal(gridMod.findWikiItemRowIndex(players, '__nonexistent_id__', columns), -1);
  }

  // Empty & out-of-bounds guards
  assert.equal(gridMod.getWikiRowCount(0, 2), 0);
  assert.deepEqual(gridMod.getWikiRowSlice(players, -1, 2), []);
  assert.deepEqual(gridMod.getWikiRowSlice(players, 999999, 2), []);
});

test('scrollMargin offset and filter/sort scroll reset decisions handle edge cases', () => {
  assert.equal(gridMod.computeScrollMarginOffset(420, 40, 0), 380);
  assert.equal(gridMod.computeScrollMarginOffset(120, 40, 300), 380);
  assert.equal(gridMod.computeScrollMarginOffset(10, 40, 0), 0);
  assert.equal(gridMod.computeScrollMarginOffset(Number.NaN, 0, 0), 0);

  assert.equal(gridMod.shouldResetWikiScroll(0, 320), false);
  assert.equal(gridMod.shouldResetWikiScroll(320, 320), false);
  assert.equal(gridMod.shouldResetWikiScroll(321, 320), true);
  assert.equal(gridMod.shouldResetWikiScroll(2500, 320), true);
});

test('@tanstack/virtual-core caps mounted wiki cards <= 24 at top, mid, and end across desktop & 390px', () => {
  const players = LIQUIPEDIA_DB.players;
  const scenarios = [
    { name: 'desktop-1440', columns: 2, viewportHeight: 880, scrollMargin: 280 },
    { name: 'mobile-390', columns: 1, viewportHeight: 844, scrollMargin: 360 },
  ];

  for (const sc of scenarios) {
    const rowCount = gridMod.getWikiRowCount(players.length, sc.columns);
    const { instance, scrollTo } = createHeadlessVirtualizer({
      count: rowCount,
      columns: sc.columns,
      viewportHeight: sc.viewportHeight,
      scrollMargin: sc.scrollMargin,
      players,
    });

    const totalSize = instance.getTotalSize();
    assert.ok(totalSize > sc.viewportHeight * 10, `${sc.name}: expected full virtual height`);

    const checkpoints = [
      0,
      Math.round(totalSize * 0.25),
      Math.round(totalSize * 0.5),
      Math.round(totalSize * 0.75),
      Math.max(0, totalSize + sc.scrollMargin - sc.viewportHeight),
    ];

    for (const offset of checkpoints) {
      scrollTo(offset);
      const vItems = instance.getVirtualItems();
      const mountedCards = vItems.reduce(
        (sum, row) => sum + gridMod.getWikiRowSlice(players, row.index, sc.columns).length,
        0,
      );
      assert.ok(mountedCards > 0, `${sc.name} @${offset}: expected mounted cards > 0`);
      assert.ok(
        mountedCards <= 24,
        `${sc.name} @${offset}: mountedCards ${mountedCards} exceeded limit 24`,
      );
    }

    // Reach the very last player via scrollToIndex
    instance.scrollToIndex(rowCount - 1, { align: 'end' });
    instance._willUpdate();
    const endRows = instance.getVirtualItems();
    const endPlayers = endRows.flatMap((r) => gridMod.getWikiRowSlice(players, r.index, sc.columns));
    assert.ok(
      endPlayers.some((p) => p.id === players.at(-1).id),
      `${sc.name}: last player must be mounted after scrolling to end`,
    );

    // Dynamic height resize updates total size cleanly
    const sizeBeforeResize = instance.getTotalSize();
    instance.resizeItem(endRows[0].index, 420);
    instance._willUpdate();
    assert.notEqual(instance.getTotalSize(), sizeBeforeResize, `${sc.name}: resizeItem must update total size`);
    assert.ok(Number.isFinite(instance.getTotalSize()) && instance.getTotalSize() > 0);
  }
});

test('sorting changes row keys and keeps virtualization isolated to P0 wiki grid', () => {
  const players = LIQUIPEDIA_DB.players;
  const byEdpi = [...players].sort((a, b) => (parseFloat(a.edpi) || 999999) - (parseFloat(b.edpi) || 999999));
  assert.notEqual(
    gridMod.getWikiRowKey(players, 0, 2),
    gridMod.getWikiRowKey(byEdpi, 0, 2),
    'sorted order must produce distinct row keys for re-measurement',
  );

  // Structural guard: P0 uses main.app-scroll (not useWindowVirtualizer), and small/paginated tables stay untouched
  const virtualGridSrc = fs.readFileSync(path.join(repoRoot, 'src/components/WikiPlayersVirtualGrid.tsx'), 'utf8');
  assert.match(virtualGridSrc, /useVirtualizer/);
  assert.doesNotMatch(virtualGridSrc, /useWindowVirtualizer/);
  assert.match(virtualGridSrc, /main\.app-scroll/);
  assert.match(virtualGridSrc, /measureElement/);

  for (const untouched of [
    'src/components/AlgsDirectory.tsx',
    'src/components/PredatorLeaderboardPanel.tsx',
    'src/components/ui/MetaSortableTable.tsx',
  ]) {
    const src = fs.readFileSync(path.join(repoRoot, untouched), 'utf8');
    assert.doesNotMatch(src, /@tanstack\/react-virtual/, `${untouched} must NOT be virtualized`);
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  buildTrafficChartBaseOption,
  buildTrafficChartDataOption,
  formatPeak,
  formatWindowPeakLabel,
  selectTrafficWindow,
  TRAFFIC_CHART_UPDATE_OPTIONS,
} from '../src/components/trafficChartHelpers.ts';

const SAMPLE_TOKENS = {
  bgCard: '#141418',
  borderSubtle: 'rgba(255, 255, 255, 0.12)',
  textPrimary: '#f5f5f7',
  textMuted: '#8e8e93',
  fontMono: 'ui-monospace, monospace',
};

test('海内外视图区分国内实线圆点与 Twitch 虚线菱形，单平台视图保持实线圆点', () => {
  for (const days of [7, 14, 0]) {
    const combinedWindow = selectTrafficWindow('海内外', days);
    const combinedOpt = buildTrafficChartDataOption({ hidden: [], ...combinedWindow });
    const series = combinedOpt.series;
    assert.ok(Array.isArray(series) && series.length > 0);

    const domesticIds = new Set(combinedWindow.rows.filter(r => !r.login).map(r => r.id));
    const twitchIds = new Set(combinedWindow.rows.filter(r => Boolean(r.login)).map(r => r.id));
    assert.ok(domesticIds.size > 0 && twitchIds.size > 0);

    for (const s of series) {
      assert.equal(s.type, 'line');
      assert.equal(s.smooth, false);
      assert.equal(s.showSymbol, true);
      assert.equal(s.symbolSize, 5);
      assert.equal(s.lineStyle.width, 2);
      if (twitchIds.has(s.id)) {
        assert.equal(s.symbol, 'diamond', `海内外 Twitch 序列 ${s.id} 应为菱形`);
        assert.equal(s.lineStyle.type, 'dashed', `海内外 Twitch 序列 ${s.id} 应为虚线`);
      } else {
        assert.ok(domesticIds.has(s.id));
        assert.equal(s.symbol, 'circle', `海内外国内序列 ${s.id} 应为圆点`);
        assert.equal(s.lineStyle.type, 'solid', `海内外国内序列 ${s.id} 应为实线`);
      }
    }
  }

  for (const singleSource of ['国内', 'Twitch']) {
    const singleWindow = selectTrafficWindow(singleSource, 14);
    const singleOpt = buildTrafficChartDataOption({ hidden: [], ...singleWindow });
    for (const s of singleOpt.series) {
      assert.equal(s.symbol, 'circle', `${singleSource} 单平台视图 ${s.id} 应为圆点`);
      assert.equal(s.lineStyle.type, 'solid', `${singleSource} 单平台视图 ${s.id} 应为实线`);
    }
  }
});

test('ECharts option 保留 null 缺失断点且 connectNulls 为 false，不将缺失填为 0', () => {
  const combinedAll = selectTrafficWindow('海内外', 0);
  const opt = buildTrafficChartDataOption({ hidden: [], ...combinedAll });

  for (const s of opt.series) {
    assert.equal(s.connectNulls, false, `序列 ${s.id} 必须断开 null 缺失点`);
    assert.equal(s.data.length, opt.xAxis.data.length);
    for (const point of s.data) {
      assert.ok(point === null || (typeof point === 'number' && point > 0),
        `序列 ${s.id} 不得出现 0 或非正数伪造点，实际值: ${String(point)}`);
    }
  }

  // 国内主播在 12-23..12-27（尾部 5 天）缺失观测，应严格保留 null 断点
  const qqSeries = opt.series.find(s => s.id === 'qq');
  assert.ok(qqSeries);
  assert.deepEqual(qqSeries.data.slice(-5), [null, null, null, null, null]);

  // Twitch 主播在未开播日期同样保留 null 断点
  const halSeries = opt.series.find(s => s.id === 'tw-imperialhal__');
  assert.ok(halSeries);
  assert.equal(halSeries.data[2], null); // 12-03 未开播
  assert.equal(halSeries.data.at(-1), null); // 12-27 未开播
});

test('7 / 14 / 全部日期窗口切片准确，且海内外与 Twitch 日期轴尾部为 12-27', () => {
  const cases = [
    { source: '海内外', days: 7, len: 7, first: '12-21', last: '12-27' },
    { source: '海内外', days: 14, len: 14, first: '12-14', last: '12-27' },
    { source: '海内外', days: 0, len: 27, first: '12-01', last: '12-27' },
    { source: 'Twitch', days: 7, len: 7, first: '12-21', last: '12-27' },
    { source: 'Twitch', days: 14, len: 14, first: '12-14', last: '12-27' },
    { source: 'Twitch', days: 0, len: 27, first: '12-01', last: '12-27' },
    { source: '国内', days: 7, len: 7, first: '12-16', last: '12-22' },
    { source: '国内', days: 14, len: 14, first: '12-09', last: '12-22' },
    { source: '国内', days: 0, len: 22, first: '12-01', last: '12-22' },
  ];

  for (const c of cases) {
    const win = selectTrafficWindow(c.source, c.days);
    const opt = buildTrafficChartDataOption({ hidden: [], ...win });
    assert.equal(opt.xAxis.data.length, c.len, `${c.source} days=${c.days} 长度应为 ${c.len}`);
    assert.equal(opt.xAxis.data[0], c.first, `${c.source} days=${c.days} 起点应为 ${c.first}`);
    assert.equal(opt.xAxis.data.at(-1), c.last, `${c.source} days=${c.days} 尾部应为 ${c.last}`);
    assert.ok(opt.series.every(s => s.data.length === c.len));
  }
});

test('窗口峰值标签与纵轴配置不误导：按当前窗口重算、全 null 显示 —、纵轴无硬编码 max', () => {
  // 1) ImperialHal__ 全程最高峰在 12-08 (25,189)，切到 14 天与 7 天后不得泄露历史极值
  const halAll = selectTrafficWindow('海内外', 0).rows.find(r => r.id === 'tw-imperialhal__');
  const hal14 = selectTrafficWindow('海内外', 14).rows.find(r => r.id === 'tw-imperialhal__');
  const hal7 = selectTrafficWindow('海内外', 7).rows.find(r => r.id === 'tw-imperialhal__');
  assert.equal(formatWindowPeakLabel(halAll.values), '25,189');
  assert.equal(formatWindowPeakLabel(hal14.values), '6,521');
  assert.equal(formatWindowPeakLabel(hal7.values), '4,060');

  // 2) HisWattson 仅在 12-20/24/25 有数据，7 天窗口 (12-21..12-27) 峰值应为 4,087
  const hw7 = selectTrafficWindow('海内外', 7).rows.find(r => r.id === 'tw-hiswattson');
  assert.equal(formatWindowPeakLabel(hw7.values), '4,087');

  // 3) 某主播在区间内全部缺失 (全 null) 时显示 '—'，绝不误导为 '0'
  assert.equal(formatWindowPeakLabel([null, null, null, null, null]), '—');
  const sweetTail5 = selectTrafficWindow('Twitch', 0).rows
    .find(r => r.id === 'tw-sweetdreams').values.slice(-5);
  assert.deepEqual(sweetTail5, [null, null, null, null, null]);
  assert.equal(formatWindowPeakLabel(sweetTail5), '—');

  // 4) 纵轴仅约束 min: 0 且不硬编码 max，formatPeak 刻度不失真
  const baseOpt = buildTrafficChartBaseOption(SAMPLE_TOKENS, true);
  assert.equal(baseOpt.yAxis.min, 0);
  assert.equal(baseOpt.yAxis.max, undefined);
  assert.equal(baseOpt.yAxis.axisLabel.formatter, formatPeak);
  assert.equal(formatPeak(0), '0');
  assert.equal(formatPeak(999), '999');
  assert.equal(formatPeak(1000), '1k');
  assert.equal(formatPeak(9500), '9.5k');
  assert.equal(formatPeak(10000), '1w');
  assert.equal(formatPeak(25189), '2.5w');

  // 5) 隐藏全图最高峰值序列后，剩余可见序列峰值严格下降，供 ECharts 按可见曲线重算纵轴
  const fullCombined = selectTrafficWindow('海内外', 0);
  const allPeak = Math.max(...buildTrafficChartDataOption({ hidden: [], ...fullCombined })
    .series.flatMap(s => s.data.filter(v => v !== null)));
  const hiddenTopPeak = Math.max(...buildTrafficChartDataOption({ hidden: ['tw-imperialhal__', 'qq'], ...fullCombined })
    .series.flatMap(s => s.data.filter(v => v !== null)));
  assert.equal(allPeak, 25189);
  assert.ok(hiddenTopPeak < 22242 && hiddenTopPeak > 0, `隐藏最高峰后可见最大值应显著回落，实际: ${hiddenTopPeak}`);
});

test('实际 TrafficChart 组件挂载与隐藏曲线时通过 replaceMerge: [series] 真正删除旧序列', async t => {
  const setOptionCalls = [];
  let disposed = false;
  let activeSeriesIds = [];

  // 模拟 ECharts setOption 的 replaceMerge 语义：仅当传入 replaceMerge: ['series'] 才删除未出现序列
  const fakeInstance = {
    setOption(option, opts) {
      setOptionCalls.push({ option, opts });
      if (Array.isArray(option?.series)) {
        const nextIds = option.series.map(s => s.id);
        if (opts?.replaceMerge?.includes('series')) {
          activeSeriesIds = nextIds;
        } else {
          activeSeriesIds = Array.from(new Set([...activeSeriesIds, ...nextIds]));
        }
      }
    },
    resize() {},
    dispose() { disposed = true; },
  };

  // 轻量 React Hook 驱动器，直接运行 TrafficChart.tsx 真实组件体与 useEffect
  const refs = [];
  const effects = [];
  let refCursor = 0;
  let effectCursor = 0;

  globalThis.__trafficTestHooks = {
    useRef(initial) {
      const idx = refCursor++;
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx];
    },
    useEffect(cb, deps) {
      const idx = effectCursor++;
      effects[idx] = { cb, deps, prevDeps: effects[idx]?.prevDeps, cleanup: effects[idx]?.cleanup };
    },
  };
  globalThis.__trafficTestEcharts = {
    init() { return fakeInstance; },
    chartMotion() { return true; },
    readChartTokens() { return SAMPLE_TOKENS; },
    watchChartSize() { return () => {}; },
    watchChartMotion() { return () => {}; },
  };
  globalThis.document = { documentElement: {} };
  globalThis.MutationObserver = class {
    observe() {}
    disconnect() {}
  };

  globalThis.__trafficJsx = (type, props, ...children) => ({ type, props: props ?? {}, children });

  const server = await createServer({
    configFile: false,
    esbuild: { jsx: 'transform', jsxFactory: 'globalThis.__trafficJsx' },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
    plugins: [{
      name: 'traffic-chart-unit-stubs',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/TrafficChart.tsx')) {
          return code.replace("from 'react'", "from '/@virtual/react-hooks'");
        }
      },
      resolveId(id) {
        if (id === '/@virtual/react-hooks') return id;
        if (id.endsWith('/lib/lineCharts') || id === '../lib/lineCharts') return '/@virtual/line-charts';
      },
      load(id) {
        if (id === '/@virtual/react-hooks') {
          return 'export const useRef = (...a) => globalThis.__trafficTestHooks.useRef(...a); export const useEffect = (...a) => globalThis.__trafficTestHooks.useEffect(...a);';
        }
        if (id === '/@virtual/line-charts') {
          return 'export const init = (...a) => globalThis.__trafficTestEcharts.init(...a); export const chartMotion = (...a) => globalThis.__trafficTestEcharts.chartMotion(...a); export const readChartTokens = (...a) => globalThis.__trafficTestEcharts.readChartTokens(...a); export const watchChartSize = (...a) => globalThis.__trafficTestEcharts.watchChartSize(...a); export const watchChartMotion = (...a) => globalThis.__trafficTestEcharts.watchChartMotion(...a);';
        }
      },
    }],
  });

  t.after(async () => {
    await server.close();
    delete globalThis.__trafficJsx;
    delete globalThis.__trafficTestHooks;
    delete globalThis.__trafficTestEcharts;
    delete globalThis.document;
    delete globalThis.MutationObserver;
  });

  const { default: TrafficChart } = await server.ssrLoadModule('/src/components/TrafficChart.tsx');

  function renderAndFlush(props) {
    refCursor = 0;
    effectCursor = 0;
    const vnode = TrafficChart(props);
    if (!refs[0].current) refs[0].current = { clientWidth: 800, clientHeight: 320 };
    for (const eff of effects) {
      const changed = !eff.prevDeps || !eff.deps ||
        eff.deps.length !== eff.prevDeps.length ||
        eff.deps.some((d, i) => !Object.is(d, eff.prevDeps[i]));
      if (changed) {
        eff.cleanup?.();
        eff.cleanup = eff.cb();
        eff.prevDeps = eff.deps;
      }
    }
    return vnode;
  }

  const win14 = selectTrafficWindow('海内外', 14);
  const vnode1 = renderAndFlush({ hidden: [], ...win14 });
  assert.equal(vnode1.props.style.height, Math.max(260, 54 + win14.rows.length * 23));

  // 首次挂载应有 base option 与 data option 两次 setOption
  assert.equal(setOptionCalls.length, 2);
  assert.equal(setOptionCalls[0].option.yAxis.min, 0);
  assert.equal(setOptionCalls[0].option.yAxis.max, undefined);
  assert.deepEqual(setOptionCalls[1].opts, { replaceMerge: [...TRAFFIC_CHART_UPDATE_OPTIONS.replaceMerge] });
  assert.equal(activeSeriesIds.length, win14.rows.length);
  assert.ok(activeSeriesIds.includes('qq') && activeSeriesIds.includes('tw-mande'));

  // 隐藏 qq 与 tw-mande：必须触发 replaceMerge: ['series'] 并从图表活跃序列彻底移除
  renderAndFlush({ hidden: ['qq', 'tw-mande'], ...win14 });
  assert.equal(setOptionCalls.length, 3);
  assert.deepEqual(setOptionCalls[2].opts, { replaceMerge: ['series'] });
  assert.equal(activeSeriesIds.length, win14.rows.length - 2);
  assert.ok(!activeSeriesIds.includes('qq'));
  assert.ok(!activeSeriesIds.includes('tw-mande'));

  // 隐藏全部序列：series 为空数组且仍传 replaceMerge: ['series'] 清空旧曲线
  renderAndFlush({ hidden: win14.rows.map(r => r.id), ...win14 });
  assert.equal(setOptionCalls.length, 4);
  assert.deepEqual(setOptionCalls[3].opts, { replaceMerge: ['series'] });
  assert.deepEqual(setOptionCalls[3].option.series, []);
  assert.deepEqual(activeSeriesIds, []);

  // 卸载清理释放实例
  for (const eff of effects) eff.cleanup?.();
  assert.equal(disposed, true);
});

test('离线 SSR 渲染真实 StreamerTrafficPanel 组件无异常并输出默认折叠入口', async t => {
  const server = await createServer({
    configFile: false,
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false, watch: null },
  });
  t.after(async () => {
    await server.close();
  });

  const { StreamerTrafficPanel } = await server.ssrLoadModule('/src/components/StreamerTrafficPanel.tsx');
  const html = renderToStaticMarkup(createElement(StreamerTrafficPanel));
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /主播每日峰值/);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignByDate } from '../src/data/streamerTraffic.ts';
import {
  buildTrafficChartDataOption,
  formatPeak,
  formatTrafficDateRange,
  formatWindowPeakLabel,
  selectTrafficWindow,
  selectTrafficWindowFromRows,
  TRAFFIC_CHART_UPDATE_OPTIONS,
} from '../src/components/trafficChartHelpers.ts';

test('独立反例1（P1）：formatPeak 遇到 NaN / Infinity / -Infinity 及浮点尾差不得输出 NaN / Infinityw / 长尾小数', () => {
  assert.equal(formatPeak(Number.NaN), '—');
  assert.equal(formatPeak(Number.POSITIVE_INFINITY), '—');
  assert.equal(formatPeak(Number.NEGATIVE_INFINITY), '—');
  // ECharts 动态计算 1k..9.9k 刻度时可能出现二进制浮点尾差
  assert.equal(formatPeak(1200.0000000000002), '1.2k');
  assert.equal(formatPeak(9500.000000000002), '9.5k');
  // 原有正常值保持兼容
  assert.equal(formatPeak(0), '0');
  assert.equal(formatPeak(999), '999');
  assert.equal(formatPeak(1000), '1k');
  assert.equal(formatPeak(9500), '9.5k');
  assert.equal(formatPeak(10000), '1w');
  assert.equal(formatPeak(25189), '2.5w');
});

test('独立反例2（P1）：buildTrafficChartDataOption 收到首尾同年但中间跨年的日期数组时不得丢失年份', () => {
  const dates = ['2026-12-20', '2027-01-01', '2026-12-25'];
  const rows = [
    {
      id: 'unsorted-yr',
      name: '跨年乱序轴',
      color: '#00b86b',
      dates,
      values: [3000, 4500, 2800],
    },
  ];
  const opt = buildTrafficChartDataOption({ hidden: [], dates, rows });
  assert.deepEqual(opt.xAxis.data, ['2026-12-20', '2027-01-01', '2026-12-25']);
  assert.deepEqual(opt.series[0].data, [3000, 4500, 2800]);
});

test('独立边界3：最大值含 Infinity / -Infinity / NaN 时对齐与峰值标签均过滤非法值且不崩溃', () => {
  const rows = [
    {
      id: 'inf-row',
      name: '极端值测试',
      color: '#ef4444',
      dates: ['2026-12-01', '2026-12-03', '2026-12-04'],
      values: [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN],
    },
    {
      id: 'valid-row',
      name: '正常对照',
      color: '#3b82f6',
      login: 'valid_tw',
      dates: ['2026-12-01', '2026-12-04'],
      values: [Number.POSITIVE_INFINITY, 6400],
    },
  ];

  const win = selectTrafficWindowFromRows(rows, 0);
  assert.deepEqual(win.dates, ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepEqual(win.rows[0].values, [null, null, null, null]);
  assert.deepEqual(win.rows[1].values, [null, null, null, 6400]);
  assert.equal(formatWindowPeakLabel(win.rows[0].values), '—');
  assert.equal(formatWindowPeakLabel(win.rows[1].values), '6,400');

  const opt = buildTrafficChartDataOption({ hidden: [], ...win });
  assert.deepEqual(opt.series[0].data, [null, null, null, null]);
  assert.deepEqual(opt.series[1].data, [null, null, null, 6400]);
  assert.equal(opt.series[0].connectNulls, false);
  assert.equal(opt.series[1].connectNulls, false);
});

test('独立边界4：国内 <-> 海内外 <-> Twitch 连续切换日期轴长度不同，replaceMerge 与轴长完全一致', () => {
  const seq = [
    { source: '国内', days: 0, expectedDays: 22, expectedSeries: 8, combined: false },
    { source: '海内外', days: 0, expectedDays: 27, expectedSeries: 14, combined: true },
    { source: 'Twitch', days: 7, expectedDays: 7, expectedSeries: 6, combined: false },
    { source: '国内', days: 14, expectedDays: 14, expectedSeries: 8, combined: false },
  ];

  let activeSeriesIds = [];
  for (const step of seq) {
    const win = selectTrafficWindow(step.source, step.days);
    const opt = buildTrafficChartDataOption({ hidden: [], ...win });
    assert.equal(opt.xAxis.data.length, step.expectedDays);
    assert.equal(opt.series.length, step.expectedSeries);
    assert.ok(opt.series.every(s => s.data.length === step.expectedDays));

    // 模拟 replaceMerge: ['series'] 替换语义，确认切换回国内时不会残留 Twitch 曲线
    assert.deepEqual(TRAFFIC_CHART_UPDATE_OPTIONS, { replaceMerge: ['series'] });
    activeSeriesIds = opt.series.map(s => s.id);
    if (step.source === '国内') {
      assert.ok(activeSeriesIds.every(id => !id.startsWith('tw-')));
    }
    if (step.combined) {
      assert.ok(opt.series.some(s => s.lineStyle.type === 'dashed' && s.symbol === 'diamond'));
      assert.ok(opt.series.some(s => s.lineStyle.type === 'solid' && s.symbol === 'circle'));
    } else {
      assert.ok(opt.series.every(s => s.lineStyle.type === 'solid' && s.symbol === 'circle'));
    }
  }

  // 空数据切换回退安全
  const emptyWin = selectTrafficWindowFromRows([], 7);
  const emptyOpt = buildTrafficChartDataOption({ hidden: [], ...emptyWin });
  assert.deepEqual(emptyOpt.xAxis.data, []);
  assert.deepEqual(emptyOpt.series, []);
  assert.equal(formatTrafficDateRange(emptyWin.dates), '暂无数据 · 区间峰值');
});

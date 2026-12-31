import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { alignByDate } from '../src/data/streamerTraffic.ts';
import {
  buildTrafficChartBaseOption,
  buildTrafficChartDataOption,
  formatPeak,
  formatTrafficDateRange,
  formatWindowPeakLabel,
  selectTrafficWindow,
  selectTrafficWindowFromRows,
  TRAFFIC_CHART_UPDATE_OPTIONS,
} from '../src/components/trafficChartHelpers.ts';

const SAMPLE_TOKENS = {
  bgCard: '#141418',
  borderSubtle: 'rgba(255, 255, 255, 0.12)',
  textPrimary: '#f5f5f7',
  textMuted: '#8e8e93',
  fontMono: 'ui-monospace, monospace',
};

test('真实数据集：海内外/单平台窗口切片准确、缺失点保留 null 且 connectNulls 为 false', () => {
  const cases = [
    { source: '海内外', days: 7, len: 7, first: '12-21', last: '12-27' },
    { source: '海内外', days: 14, len: 14, first: '12-14', last: '12-27' },
    { source: '海内外', days: 0, len: 27, first: '12-01', last: '12-27' },
    { source: 'Twitch', days: 7, len: 7, first: '12-21', last: '12-27' },
    { source: '国内', days: 7, len: 7, first: '12-16', last: '12-22' },
    { source: '国内', days: 0, len: 22, first: '12-01', last: '12-22' },
  ];

  for (const c of cases) {
    const win = selectTrafficWindow(c.source, c.days);
    const opt = buildTrafficChartDataOption({ hidden: [], ...win });
    assert.equal(opt.xAxis.data.length, c.len);
    assert.equal(opt.xAxis.data[0], c.first);
    assert.equal(opt.xAxis.data.at(-1), c.last);
    for (const s of opt.series) {
      assert.equal(s.connectNulls, false);
      assert.equal(s.data.length, c.len);
      for (const point of s.data) {
        assert.ok(point === null || (typeof point === 'number' && point > 0));
      }
    }
  }

  // 国内主播 12-23..12-27 缺失保持 null，不得变 0
  const combinedAll = selectTrafficWindow('海内外', 0);
  const qq = buildTrafficChartDataOption({ hidden: [], ...combinedAll }).series.find(s => s.id === 'qq');
  assert.deepEqual(qq.data.slice(-5), [null, null, null, null, null]);
});

test('不同起止日期（部分重叠、完全不重叠、乱序）：对齐后无数据严格为 null 而非 0', () => {
  const rows = [
    {
      id: 'early', name: '早段主播', color: '#111',
      dates: ['2026-12-03', '2026-12-01'], // 故意乱序且缺少 12-02
      values: [3000, 1000],
    },
    {
      id: 'late', name: '晚段主播', color: '#222', login: 'late_tw',
      dates: ['2026-12-05', '2026-12-06'], // 与早段完全不重叠
      values: [5000, null],
    },
  ];

  const aligned = alignByDate(rows);
  assert.deepEqual(aligned.dates, [
    '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06',
  ]);
  assert.deepEqual(aligned.rows[0].values, [1000, null, 3000, null, null, null]);
  assert.deepEqual(aligned.rows[1].values, [null, null, null, null, 5000, null]);

  // 切片最近 2 天：早段主播全缺失，峰值标签必须显示 '—' 而非 '0'
  const win2 = selectTrafficWindowFromRows(rows, 2);
  assert.deepEqual(win2.dates, ['2026-12-05', '2026-12-06']);
  assert.deepEqual(win2.rows[0].values, [null, null]);
  assert.equal(formatWindowPeakLabel(win2.rows[0].values), '—');
  assert.equal(formatWindowPeakLabel(win2.rows[1].values), '5,000');

  // 直接把未预对齐的不同起止日期 rows 传给 buildTrafficChartDataOption，也必须按 dates 对齐且不补 0
  const unalignedOpt = buildTrafficChartDataOption({
    hidden: [],
    dates: ['2026-12-01', '2026-12-03', '2026-12-05', '2026-12-06'],
    rows,
  });
  assert.deepEqual(unalignedOpt.series[0].data, [1000, 3000, null, null]);
  assert.deepEqual(unalignedOpt.series[1].data, [null, null, 5000, null]);
});

test('缺失与非法值：全 null、undefined、NaN 均不变成 0，峰值显示 —', () => {
  assert.equal(formatWindowPeakLabel([]), '—');
  assert.equal(formatWindowPeakLabel([null, null, null]), '—');
  assert.equal(formatWindowPeakLabel([undefined, NaN, null]), '—');
  assert.equal(formatWindowPeakLabel([null, NaN, 4087, undefined]), '4,087');

  const dirtyRows = [
    {
      id: 'dirty', name: '缺测主播', color: '#333',
      dates: ['2026-12-10', '2026-12-11', '2026-12-12'],
      values: [undefined, Number.NaN, 1200],
    },
  ];
  const opt = buildTrafficChartDataOption({
    hidden: [],
    dates: ['2026-12-10', '2026-12-11', '2026-12-12'],
    rows: dirtyRows,
  });
  assert.deepEqual(opt.series[0].data, [null, null, 1200]);
  assert.equal(opt.series[0].connectNulls, false);
});

test('空窗口与异常边界：不崩溃、不补 0、负 days 安全回退为全部', () => {
  const emptyWin = selectTrafficWindowFromRows([], 14);
  assert.deepEqual(emptyWin.dates, []);
  assert.deepEqual(emptyWin.rows, []);
  assert.equal(formatTrafficDateRange(emptyWin.dates), '暂无数据 · 区间峰值');

  const emptyOpt = buildTrafficChartDataOption({ hidden: [], ...emptyWin });
  assert.deepEqual(emptyOpt.xAxis.data, []);
  assert.deepEqual(emptyOpt.series, []);

  // 存在主播但无任何日期记录
  const emptySeriesWin = selectTrafficWindowFromRows(
    [{ id: 'empty', name: '空序列', color: '#444', dates: [], values: [] }],
    7,
  );
  assert.deepEqual(emptySeriesWin.dates, []);
  assert.deepEqual(emptySeriesWin.rows[0].values, []);
  assert.equal(formatWindowPeakLabel(emptySeriesWin.rows[0].values), '—');

  // 负天数不产生意外空切片
  const negDaysWin = selectTrafficWindow('国内', -5);
  assert.equal(negDaysWin.dates.length, 22);
});

test('跨年日期轴与非 2026 年窗口：排序正确、保留年份无歧义、标题不硬编码 2026 年', () => {
  const crossYearRows = [
    {
      id: 'dom', name: '国内主播', color: '#00b86b',
      dates: ['2026-12-29', '2026-12-31', '2027-01-02'],
      values: [9000, 12000, 8000],
    },
    {
      id: 'tw', name: 'Twitch 主播', color: '#8954ea', login: 'tw_x',
      dates: ['2026-12-30', '2027-01-01', '2027-01-03'],
      values: [4500, 6100, null],
    },
  ];

  const win = selectTrafficWindowFromRows(crossYearRows, 0);
  assert.deepEqual(win.dates, [
    '2026-12-29', '2026-12-30', '2026-12-31',
    '2027-01-01', '2027-01-02', '2027-01-03',
  ]);
  assert.deepEqual(win.rows[0].values, [9000, null, 12000, null, 8000, null]);
  assert.deepEqual(win.rows[1].values, [null, 4500, null, 6100, null, null]);

  // 跨年日期轴：xAxis.data 保留完整 YYYY-MM-DD，防止跨年同月日撞名或歧义
  const opt = buildTrafficChartDataOption({ hidden: [], ...win });
  assert.deepEqual(opt.xAxis.data, win.dates);
  assert.equal(formatTrafficDateRange(win.dates), '2026-12-29 至 2027-01-03 · 区间峰值');

  // 跨整年同月日（2025-12-28 与 2026-12-28）不撞名
  const fullYearSpan = buildTrafficChartDataOption({
    hidden: [],
    dates: ['2025-12-28', '2026-12-28'],
    rows: [{ id: 'y', name: '跨整年', color: '#000', dates: ['2025-12-28', '2026-12-28'], values: [1000, 2000] }],
  });
  assert.deepEqual(fullYearSpan.xAxis.data, ['2025-12-28', '2026-12-28']);

  // 非 2026 年的同一年窗口：标题显示实际年份 2027 年，单日不重复起止
  assert.equal(formatTrafficDateRange(['2027-01-01', '2027-01-07']), '2027 年 01-01 至 01-07 · 区间峰值');
  assert.equal(formatTrafficDateRange(['2027-01-01']), '2027 年 01-01 · 区间峰值');
  assert.equal(formatTrafficDateRange(['2026-12-09', '2026-12-22']), '2026 年 12-09 至 12-22 · 区间峰值');
});

test('基础 option、updateOptions 与组件接线核验', () => {
  const baseOpt = buildTrafficChartBaseOption(SAMPLE_TOKENS, true);
  assert.equal(baseOpt.yAxis.min, 0);
  assert.equal(baseOpt.yAxis.max, undefined);
  assert.equal(baseOpt.yAxis.axisLabel.formatter, formatPeak);
  assert.deepEqual(TRAFFIC_CHART_UPDATE_OPTIONS, { replaceMerge: ['series'] });

  const panelSrc = readFileSync(new URL('../src/components/StreamerTrafficPanel.tsx', import.meta.url), 'utf8');
  assert.ok(panelSrc.includes('formatTrafficDateRange(dates)'), 'StreamerTrafficPanel 必须使用 formatTrafficDateRange(dates)');
  assert.ok(!panelSrc.includes('2026 年'), 'StreamerTrafficPanel 不得硬编码 2026 年');

  const chartSrc = readFileSync(new URL('../src/components/TrafficChart.tsx', import.meta.url), 'utf8');
  assert.ok(chartSrc.includes('TRAFFIC_CHART_UPDATE_OPTIONS.replaceMerge'));
  assert.ok(chartSrc.includes('Math.max(260, 54 + rows.length * 23)'));
});

test('反例1：全体源缺某日时必须补齐连续 YYYY-MM-DD 日期且填 null，不得跨缺口连线或伪造 0', () => {
  // 真实业务场景：单主播/多主播仅上报有开播记录的日期（如 HisWattson 仅 12-20、12-24、12-25）
  const sparseRows = [
    {
      id: 'tw-hiswattson', name: 'HisWattson', color: '#23865b', login: 'hiswattson',
      dates: ['2026-12-20', '2026-12-24', '2026-12-25'],
      values: [2267, 3769, 4087],
    },
  ];

  const aligned = alignByDate(sparseRows);
  assert.deepEqual(aligned.dates, [
    '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25',
  ]);
  assert.deepEqual(aligned.rows[0].values, [2267, null, null, null, 3769, 4087]);

  const opt = buildTrafficChartDataOption({ hidden: [], ...aligned });
  assert.deepEqual(opt.xAxis.data, ['12-20', '12-21', '12-22', '12-23', '12-24', '12-25']);
  assert.deepEqual(opt.series[0].data, [2267, null, null, null, 3769, 4087]);
  assert.equal(opt.series[0].connectNulls, false);

  // 跨年全体缺日：2026-12-30 与 2027-01-02 之间应补齐 2026-12-31 与 2027-01-01 为 null
  const crossYearGap = alignByDate([
    {
      id: 'gap-yr', name: '跨年缺日', color: '#1897c4',
      dates: ['2026-12-30', '2027-01-02'],
      values: [2500, 3100],
    },
  ]);
  assert.deepEqual(crossYearGap.dates, ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  assert.deepEqual(crossYearGap.rows[0].values, [2500, null, null, 3100]);
});

test('反例2：同日期多场次/重复记录按峰值合并（不以后值覆盖峰值、不被 null 抹除、不伪造 0）', () => {
  const dupRows = [
    {
      id: 'tw-imperialhal__', name: 'ImperialHal__', color: '#8954ea', login: 'imperialhal__',
      dates: ['2026-12-08', '2026-12-08', '2026-12-09', '2026-12-09', '2026-12-10', '2026-12-10'],
      values: [25189, 4200, 6490, null, null, null],
    },
  ];

  const aligned = alignByDate(dupRows);
  assert.deepEqual(aligned.dates, ['2026-12-08', '2026-12-09', '2026-12-10']);
  assert.deepEqual(aligned.rows[0].values, [25189, 6490, null]);

  // 未预对齐直接传入 buildTrafficChartDataOption 也应按峰值合并
  const opt = buildTrafficChartDataOption({
    hidden: [],
    dates: ['2026-12-08', '2026-12-09', '2026-12-10'],
    rows: dupRows,
  });
  assert.deepEqual(opt.series[0].data, [25189, 6490, null]);
});

test('边界验证：不猜 UTC+8 转换原始时间戳，非 YYYY-MM-DD 输入严格原样保留', () => {
  const rawTimestampRows = [
    {
      id: 'raw-ts', name: '原始时间戳输入', color: '#999',
      dates: ['2026-12-01T18:00:00Z', '2026-12-01T20:00:00Z'],
      values: [1200, 1800],
    },
  ];
  const aligned = alignByDate(rawTimestampRows);
  // 绝不猜测 UTC+8 转成 2026-12-02，严格保留原字符串键
  assert.deepEqual(aligned.dates, ['2026-12-01T18:00:00Z', '2026-12-01T20:00:00Z']);
  assert.deepEqual(aligned.rows[0].values, [1200, 1800]);

  // 非法公历日期（如 2026-02-30）不被 Date 静默进位成 2026-03-02，原样保留
  const invalidCalRows = [
    {
      id: 'invalid-cal', name: '非法公历日期', color: '#888',
      dates: ['2026-02-28', '2026-02-30'],
      values: [1000, 2000],
    },
  ];
  const invalidAligned = alignByDate(invalidCalRows);
  assert.deepEqual(invalidAligned.dates, ['2026-02-28', '2026-02-30']);
  assert.deepEqual(invalidAligned.rows[0].values, [1000, 2000]);
});

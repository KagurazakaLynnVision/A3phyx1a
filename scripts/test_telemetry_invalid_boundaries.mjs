import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as mouseBattery from '../src/data/mouseBattery.ts';
import * as utilization from '../src/lib/utilizationMonitor.ts';
import * as videoPresets from '../src/data/videoPresets.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

test('T1: BatteryLevel pure state distinguishes valid 0% from invalid/NaN/null/out-of-range (never aria-valuenow=0)', () => {
  assert.equal(
    typeof mouseBattery.resolveBatteryLevelState,
    'function',
    'resolveBatteryLevelState helper must be exported from src/data/mouseBattery.ts',
  );

  // Valid 0 and -0 are real 0% readings
  for (const zero of [0, -0]) {
    const state = mouseBattery.resolveBatteryLevelState(zero);
    assert.equal(state.known, true);
    assert.equal(Object.is(state.fill, 0), true);
    assert.equal(Object.is(state.ariaValueNow, 0), true);
    assert.equal(state.ariaValueText, '0%');
  }

  // Valid normal values
  const mid = mouseBattery.resolveBatteryLevelState(62);
  assert.equal(mid.known, true);
  assert.equal(mid.fill, 62);
  assert.equal(mid.ariaValueNow, 62);
  assert.equal(mid.ariaValueText, '62%');

  const full = mouseBattery.resolveBatteryLevelState(100);
  assert.equal(full.known, true);
  assert.equal(full.fill, 100);
  assert.equal(full.ariaValueNow, 100);
  assert.equal(full.ariaValueText, '100%');

  // Invalid / unknown values must NEVER produce aria-valuenow=0 or fill=0
  for (const bad of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -0.1,
    -1,
    100.1,
    101,
    null,
    undefined,
  ]) {
    const state = mouseBattery.resolveBatteryLevelState(bad);
    assert.equal(state.known, false, `Value ${String(bad)} must be marked unknown`);
    assert.equal(state.fill, null, `Value ${String(bad)} must not produce numeric fill`);
    assert.equal(state.ariaValueNow, undefined, `Value ${String(bad)} must omit aria-valuenow (never 0)`);
    assert.equal(state.ariaValueText, '未知', `Value ${String(bad)} must announce 未知`);
  }
});

test('T2: MetricVisuals.tsx BatteryLevel wires unknown a11y semantics and never maps NaN to aria-valuenow=0', () => {
  const src = readFileSync(resolve(root, 'src/components/MetricVisuals.tsx'), 'utf8');
  assert.match(src, /resolveBatteryLevelState\(/, 'BatteryLevel must delegate to resolveBatteryLevelState');
  assert.match(src, /aria-valuetext=/, 'BatteryLevel must expose aria-valuetext for screen readers');
  assert.match(src, /data-unknown=/, 'BatteryLevel must expose data-unknown attribute');
  assert.doesNotMatch(
    src,
    /const\s+fill\s*=\s*Number\.isFinite\(percent\)\s*\?[^;]*:\s*0/,
    'BatteryLevel must not map non-finite percent to 0',
  );
});

test('T3: live mouse battery resolution never falls back to voltageToPercent(0) while preserving real 0%', () => {
  assert.equal(
    typeof mouseBattery.resolveLiveMouseBatteryPercent,
    'function',
    'resolveLiveMouseBatteryPercent helper must be exported from src/data/mouseBattery.ts',
  );

  // Real 0% battery reading stays 0
  assert.equal(Object.is(mouseBattery.resolveLiveMouseBatteryPercent(0, null), 0), true);
  // Valid voltage fallback when percent is missing/invalid
  assert.equal(mouseBattery.resolveLiveMouseBatteryPercent(null, 3880, 'finalmouse_ulx'), 50);
  assert.equal(mouseBattery.resolveLiveMouseBatteryPercent(Number.NaN, 3880, 'finalmouse_ulx'), 50);

  // Invalid percent + missing/invalid voltage must return null, NEVER 0
  for (const [pct, mv] of [
    [null, null],
    [undefined, undefined],
    [Number.NaN, null],
    [Number.NaN, 0],
    [-5, 0],
    [120, Number.NaN],
    [Number.POSITIVE_INFINITY, 1000],
  ]) {
    assert.equal(
      mouseBattery.resolveLiveMouseBatteryPercent(pct, mv, 'finalmouse_ulx'),
      null,
      `Invalid (${String(pct)}, ${String(mv)}) must resolve to null, never 0`,
    );
  }

  const cardSrc = readFileSync(resolve(root, 'src/components/MouseBatteryCard.tsx'), 'utf8');
  assert.doesNotMatch(
    cardSrc,
    /voltageToPercent\(\s*liveVoltageMv\s*\?\?\s*0/,
    'MouseBatteryCard must not pass fallback 0 into voltageToPercent',
  );
  assert.match(cardSrc, /resolveLiveMouseBatteryPercent\(/, 'MouseBatteryCard must use resolveLiveMouseBatteryPercent');
});

test('T4: CPU/RAM/GPU utilization helpers reject NaN/Infinity/out-of-range directly while preserving real 0%', () => {
  const liveZero = {
    status: 'live',
    reading: { cpuPercent: 0, ramPercent: 45, gpuPercent: null, sampledAtMs: 1_700_000_000_000, simulated: false },
  };

  assert.equal(utilization.formatUtilizationValue(0), '0');
  assert.equal(utilization.formatUtilizationValue(-0), '0');
  assert.equal(utilization.getGaugeAriaLabel('CPU', 0, liveZero), 'CPU占用率 0%');
  assert.equal(utilization.getGaugeLabelText('CPU', 0, liveZero), 'CPU');

  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 101, undefined, null]) {
    assert.equal(
      utilization.formatUtilizationValue(bad),
      null,
      `formatUtilizationValue(${String(bad)}) must return null`,
    );
    assert.equal(
      utilization.getGaugeAriaLabel('GPU', bad, liveZero),
      'GPU占用率 未知',
      `getGaugeAriaLabel for ${String(bad)} must announce 未知`,
    );
    assert.equal(
      utilization.getGaugeLabelText('GPU', bad, liveZero),
      'GPU · 未知',
      `getGaugeLabelText for ${String(bad)} must display 未知`,
    );
  }

  // hasUtilizationSample must not treat NaN/out-of-range as a real sample
  assert.equal(
    utilization.hasUtilizationSample({
      cpuPercent: Number.NaN,
      ramPercent: -5,
      gpuPercent: 200,
      sampledAtMs: 1_700_000_000_000,
      simulated: false,
    }),
    false,
  );
  assert.equal(
    utilization.hasUtilizationSample({
      cpuPercent: 0,
      ramPercent: null,
      gpuPercent: null,
      sampledAtMs: 1_700_000_000_000,
      simulated: false,
    }),
    true,
  );

  // HomePage & SystemUtilizationGauges wiring checks
  const homeSrc = readFileSync(resolve(root, 'src/pages/HomePage.tsx'), 'utf8');
  assert.match(homeSrc, /normalizePercent/, 'HomePage must normalize utilization readings');
  assert.match(homeSrc, /getGaugeAriaLabel/, 'HomePage utilization bars must expose status-aware aria-label');
  assert.doesNotMatch(homeSrc, /function formatPercent\(/, 'HomePage must not duplicate unguarded formatPercent');

  const gaugeSrc = readFileSync(resolve(root, 'src/components/SystemUtilizationGauges.tsx'), 'utf8');
  assert.match(gaugeSrc, /normalizePercent/, 'SystemUtilizationGauges Ring must normalize incoming value');
});

test('T5: display dimensions and GPU unknown-source null semantics never display 0 or fabricate hardware specs', () => {
  assert.equal(typeof videoPresets.normalizeHardwareInfo, 'function', 'normalizeHardwareInfo must be exported');
  assert.equal(typeof videoPresets.formatGpuDisplay, 'function', 'formatGpuDisplay must be exported');
  assert.equal(typeof videoPresets.formatDisplaySpec, 'function', 'formatDisplaySpec must be exported');
  assert.equal(typeof videoPresets.formatRamDisplay, 'function', 'formatRamDisplay must be exported');
  assert.equal(typeof videoPresets.formatCpuDisplay, 'function', 'formatCpuDisplay must be exported');

  // Unknown-source / zero / NaN / Infinity hardware fields must normalize to null
  const unknownHw = videoPresets.normalizeHardwareInfo({
    cpu: 'Unknown CPU',
    gpu: 'Unknown GPU',
    vramGb: 0,
    ramGb: Number.NaN,
    monitorWidth: 0,
    monitorHeight: 0,
    refreshRate: 0,
    maxRefreshRate: Number.POSITIVE_INFINITY,
    isNvidia: false,
    isLaptop: false,
  });
  assert.equal(unknownHw.cpu, null);
  assert.equal(unknownHw.gpu, null);
  assert.equal(unknownHw.vramGb, null);
  assert.equal(unknownHw.ramGb, null);
  assert.equal(unknownHw.monitorWidth, null);
  assert.equal(unknownHw.monitorHeight, null);
  assert.equal(unknownHw.refreshRate, null);
  assert.equal(unknownHw.maxRefreshRate, null);

  assert.equal(videoPresets.formatGpuDisplay(unknownHw), '未知');
  assert.equal(videoPresets.formatDisplaySpec(unknownHw), '未知');
  assert.equal(videoPresets.formatRamDisplay(unknownHw), '未知');
  assert.equal(videoPresets.formatCpuDisplay(unknownHw), '未知');

  // Partial display dimension (one axis 0 or NaN) must NOT render 1920x0 or 0x1080
  assert.equal(
    videoPresets.formatDisplaySpec({
      ...unknownHw,
      monitorWidth: 1920,
      monitorHeight: 0,
      refreshRate: 144,
    }),
    '尺寸未知 @ 144Hz',
  );
  assert.equal(
    videoPresets.formatDisplaySpec({
      ...unknownHw,
      monitorWidth: 2560,
      monitorHeight: 1440,
      refreshRate: 0,
    }),
    '2560×1440 · 刷新率未知',
  );

  // Known GPU with unknown VRAM must NOT display 0G
  assert.equal(
    videoPresets.formatGpuDisplay({
      ...unknownHw,
      gpu: 'NVIDIA GeForce RTX 4070',
      vramGb: 0,
    }),
    'RTX 4070 · 显存未知',
  );

  // recommendVideoPreset must NOT misclassify unknown VRAM (0/null/NaN) as <= 4GB or emit 0GB/0x0/Unknown GPU
  const recUnknown = videoPresets.recommendVideoPreset(unknownHw);
  assert.equal(recUnknown.presetId, 'ultra_low_skin');
  assert.doesNotMatch(recUnknown.reason, /0GB|0×0|0Hz|Unknown GPU|null|NaN/);

  // Valid hardware continues to format and recommend normally
  const validHw = {
    cpu: 'AMD Ryzen 7 7800X3D (8-Core)',
    gpu: 'NVIDIA GeForce RTX 4070 Ti Super',
    vramGb: 16,
    ramGb: 32,
    monitorWidth: 2560,
    monitorHeight: 1440,
    refreshRate: 240,
    maxRefreshRate: 240,
    isNvidia: true,
    isLaptop: false,
  };
  assert.equal(videoPresets.formatGpuDisplay(validHw), 'RTX 4070 Ti Super · 16G');
  assert.equal(videoPresets.formatDisplaySpec(validHw), '2560×1440 @ 240Hz');
  assert.equal(videoPresets.formatRamDisplay(validHw), '32 GB');
  assert.equal(videoPresets.formatCpuDisplay(validHw), 'AMD Ryzen 7 7800X3D');
  assert.equal(videoPresets.recommendVideoPreset(validHw).presetId, 'noname');

  // Verify UI callers wire the safe formatters
  const videoPageSrc = readFileSync(resolve(root, 'src/pages/VideoConfigPage.tsx'), 'utf8');
  assert.match(videoPageSrc, /formatGpuDisplay\(/);
  assert.match(videoPageSrc, /formatDisplaySpec\(/);
  assert.match(videoPageSrc, /formatRamDisplay\(/);

  const launchPageSrc = readFileSync(resolve(root, 'src/pages/LaunchOptionsPage.tsx'), 'utf8');
  assert.match(launchPageSrc, /normalizeHardwareInfo\(/);

  const sysPageSrc = readFileSync(resolve(root, 'src/pages/SystemTweaksPage.tsx'), 'utf8');
  assert.match(sysPageSrc, /formatDisplaySpec\(/);
  assert.match(sysPageSrc, /formatRamDisplay\(/);
});

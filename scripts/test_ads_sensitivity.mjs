import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdsPatchEntries, buildSettingsCfgAdsSnippet, calcApexAdsScalars, calcCm360,
  calcCrossGameConversion, calcSensFromCm360, fovSliderToScale, parseDecimal, scaleToFovSlider,
} from '../src/data/adsSensitivity.ts';

const defaults = { aspectW: 16, aspectH: 9, fovScale: 1.55, method: 'mdh100', matchAimlabsRounding: true };
const near = (actual, expected, tolerance = 0.0001) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected}`);

test('Aimlabs v1.19.2.1-3813 · BV1NUaTeKEcf · MDH 100% 35/35', (t) => {
  const rows = [
    [120, 1.6875, [1.2121, 1.6008, 1.7702, 1.8376, 1.8890, 1.9078, 1.9166]],
    [110, 1.55,   [1.1777, 1.4824, 1.6136, 1.6654, 1.7047, 1.7190, 1.7256]],
    [108, 1.5225, [1.1678, 1.4571, 1.5813, 1.6303, 1.6674, 1.6809, 1.6872]],
    [106, 1.495,  [1.1584, 1.4330, 1.5507, 1.5971, 1.6321, 1.6448, 1.6507]],
    [104, 1.4675, [1.1495, 1.4102, 1.5217, 1.5655, 1.5986, 1.6105, 1.6162]],
  ];
  let maxError = 0;
  for (const [fov, fovScale, expected] of rows) {
    assert.equal(fovSliderToScale(fov), fovScale);
    assert.equal(scaleToFovSlider(fovScale), fov);
    const { scopes } = calcApexAdsScalars({ ...defaults, fovScale });
    assert.deepEqual(scopes.map(s => s.scope), ['1x', '2x', '3x', '4x', '6x', '8x', '10x']);
    scopes.forEach(({ scalar, index }, i) => {
      assert.equal(index, i);
      near(scalar, expected[i]);
      maxError = Math.max(maxError, Math.abs(scalar - expected[i]));
    });
  }
  t.diagnostic(`max abs error = ${maxError}`);
});

test('Zer0 1x at 110 FOV and custom MDH endpoints', () => {
  const { scopes } = calcApexAdsScalars({ ...defaults, method: '360', hipCm360: 30 });
  near(scopes[0].scalar, 1.330399);
  for (const s of scopes) assert.equal(s.cm360, 30);
  for (const [method, mdhPercent] of [['mdh0', 0], ['viewspeed', 75], ['mdh100', 100]]) {
    assert.deepEqual(calcApexAdsScalars({ ...defaults, method }),
      calcApexAdsScalars({ ...defaults, method: 'custom', mdhPercent }));
  }
  for (const [aspectW, aspectH] of [[4, 3], [16, 10], [16, 9]]) {
    const ads = calcApexAdsScalars({ ...defaults, aspectW, aspectH, hipCm360: 30 });
    for (const s of ads.scopes) near(s.cm360 * s.hfovDeg, 30 * ads.hipHfovDeg, 1e-9);
  }
});

test('OW 103° → Apex 110 · video ratio and equal physical travel to the screen edge', () => {
  const out = calcCrossGameConversion({ srcCm360: 30.48, srcHfovDeg: 103, targetApexFovScale: 1.55, targetDpi: 800 });
  near(out.linearCm360, 36.4780);
  near(out.exactMdh100Cm360 * out.apexHfovDeg, 30.48 * 103, 1e-9);
  near(calcCm360(800, out.exactMdh100Sens), out.exactMdh100Cm360);
  near(calcCm360(800, calcSensFromCm360(800, 30.48, 0.0066), 0.0066), 30.48);
});

test('FOV bounds, decimal drafts and identical clipboard / patch values', () => {
  assert.equal(scaleToFovSlider(0.8), 70);
  assert.equal(scaleToFovSlider(1.75), 120);
  assert.equal(parseDecimal('1.'), 1);
  assert.equal(parseDecimal('.5'), 0.5);
  const { scopes } = calcApexAdsScalars(defaults);
  for (const raw of ['', '.', '-1', '1.2.3', '1e1', '1;exec']) assert.equal(parseDecimal(raw), null);
  assert.equal(buildSettingsCfgAdsSnippet(scopes, { seerScalar: '1;exec' }), '');
  const options = { hipSens: '.82', seerScalar: '1.234567' };
  const entries = buildAdsPatchEntries(scopes, options);
  assert.equal(entries.at(-1).value, options.seerScalar);
  assert.equal(buildSettingsCfgAdsSnippet(scopes, options), entries.map(e => `${e.key} "${e.value}"`).join('\r\n'));
});

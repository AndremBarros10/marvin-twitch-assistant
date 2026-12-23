// The pages' own rules: colours stay readable, and nothing needs a newer browser than the one inside OBS.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { author, inkOn, readable } from '../public/live.js';
import { layout } from '../src/layout.js';
import { Obs, SCENES } from '../src/obs.js';

const read = (f) => fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
const lum = (c) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const parse = (c) => (c.startsWith('#') ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g).map(Number));
const contrast = (a, b) => { const [x, y] = [lum(parse(a)), lum(parse(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('any accent or name colour stays readable', () => {
  const hex = (n) => n.toString(16).padStart(2, '0');
  for (let r = 0; r <= 255; r += 17) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) {
    const c = `#${hex(r)}${hex(g)}${hex(b)}`;
    assert.ok(contrast(inkOn(c), c) >= 4.5, `text on ${c}`);
    assert.ok(contrast(readable(c), 'rgb(51, 56, 58)') >= 4.5, `${c} as a name, in a box over white`); // the screen colour at 85%
  }
});
test('the pages work in the browser inside OBS 28 (Chromium 103)', () => {
  for (const f of ['theme.css', 'dashboard/dashboard.css', 'overlay/overlay.css']) {
    const css = read(f).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /:has\(|color-mix\(|@container|@layer|linear\(\s*0|\d(dvh|svh|lvh)|text-wrap|(^|[{;\s])(scale|translate|rotate)\s*:/m, f);
    assert.doesNotMatch(css, /https?:|@import/, `${f} loads something from outside`);
  }
});
test("MARVIN's signed lines are shown as his, but only from the streamer's account", () => {
  const m = { name: 'Host', text: '[MARVIN] Hi.', parts: [{ text: '[MARVIN] Hi.' }], roles: { broadcaster: true } };
  assert.deepEqual(author(m), { marvin: true, name: 'MARVIN', parts: [{ text: 'Hi.' }] });
  assert.equal(author({ ...m, roles: {} }).name, 'Host');
});
test('applying the layout resizes overlays made by an earlier version, and nothing else', async () => {
  const obs = new Obs(() => ({}), 4747, () => ({ camera: { position: 'none' }, live: SCENES.live }));
  const now = layout();
  const inputs = Object.fromEntries(Object.entries(now).map(([k, o]) => [`MARVIN ${k}`, { width: o.w, height: o.h }]));
  inputs['MARVIN Character'] = { width: 480, height: 150 };
  const items = [...Object.keys(inputs), 'Webcam'].map((sourceName, i) => ({ sourceName, sceneItemId: i }));
  const sized = []; const moved = [];
  obs.client = { call: async (name, a) => {
    if (name === 'GetVideoSettings') return { baseWidth: 1920, baseHeight: 1080 };
    if (name === 'GetSceneItemList') return { sceneItems: items };
    if (name === 'GetInputSettings') return { inputSettings: inputs[a.inputName] };
    if (name === 'SetInputSettings') sized.push(a);
    if (name === 'SetSceneItemTransform') moved.push(a.sceneItemId);
    return {};
  } };
  Object.assign(obs.state, { connected: true, scenes: [SCENES.live] });
  await obs.arrange();
  assert.deepEqual(sized, [{ inputName: 'MARVIN Character', inputSettings: { width: 560, height: 170 }, overlay: true }]);
  assert.ok(!moved.includes(items.length - 1), 'the webcam was not touched');
});

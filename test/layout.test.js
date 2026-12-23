import test from 'node:test';
import assert from 'node:assert/strict';
import { layout, cameraTransform, POSITIONS, SIZES, FRAME } from '../src/layout.js';

test('no camera spot or size makes overlays overlap or leave the screen', () => {
  for (const position of POSITIONS) for (const size of Object.keys(SIZES)) {
    const boxes = Object.entries(layout({ position, size })).map(([name, o]) => ({ name, l: o.x, t: o.y, r: o.x + o.w * o.scale, b: o.y + o.h * o.scale }));
    assert.equal(boxes.length, position === 'none' ? 6 : 7);
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.l >= 0 && a.t >= 0 && a.r <= 1920 && a.b <= 1080, `${position} ${size}: ${a.name} leaves the screen ${JSON.stringify(a)}`);
      for (const b of boxes.slice(i + 1)) assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, `${position} ${size}: ${a.name} overlaps ${b.name}`);
    }
  }
});
test('camera is cropped to 16:9, fills the frame, and stays mirrored', () => {
  const box = { x: 30, y: 100, scale: 0.75 };
  for (const [sourceWidth, sourceHeight] of [[1920, 1080], [640, 480], [1000, 1000], [2560, 1080]]) for (const scaleX of [1, -1]) {
    const t = cameraTransform({ sourceWidth, sourceHeight, scaleX }, box, 1280, 720);
    const w = (sourceWidth - t.cropLeft - t.cropRight) * Math.abs(t.scaleX); const h = (sourceHeight - t.cropTop - t.cropBottom) * t.scaleY;
    assert.ok(Math.abs(w - 320) < 0.01 && Math.abs(h - (FRAME.pictureH * 0.75 * 2) / 3) < 0.01);
    assert.ok(Math.abs(t.scaleY / Math.abs(t.scaleX) - 1) < 0.01, 'not stretched');
    assert.equal(t.positionX, scaleX < 0 ? 340 : 20);
  }
  assert.throws(() => cameraTransform({ sourceWidth: 0, sourceHeight: 0, scaleX: 1 }, box, 1280, 720), /picture/);
});

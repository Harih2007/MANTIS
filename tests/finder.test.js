import test from "node:test";
import assert from "node:assert/strict";
import { catalogue, resolve, decode, Tracker } from "../object-search.js";

test("English, Hindi and unsupported requests", () => {
  assert.equal(resolve("Where did I put my water bottle?").id, 39);
  assert.equal(resolve("Find my remote control").id, 65);
  assert.equal(resolve("मेरा फ़ोन कहाँ है?").id, 67);
  assert.equal(resolve("can you find my bag").id, 24);
  assert.equal(resolve("keys"), undefined);
  assert.equal(resolve("carpet"), undefined);
  for (const item of catalogue)
    for (const word of item.words) assert.equal(resolve(word).id, item.id);
  assert.equal(new Set(catalogue.map((x) => x.id)).size, catalogue.length);
});
const box = (x, score = 0.84) => ({ x, y: 0.5, w: 0.12, h: 0.12, score });
test("unequivocal match requires three consecutive detections", () => {
  const t = new Tracker();
  assert.equal(t.feed([box(0.03, 0.21)]).state, "searching");
  t.feed([box(0.03)]);
  t.feed([]);
  t.feed([box(0.03)]);
  assert.equal(t.feed([box(0.03)]).state, "checking");
  assert.equal(t.feed([box(0.03)]).direction, "left");
  assert.equal(t.feed([box(0.03, 0.6), box(0.8, 0.92)]).direction, "left");
  assert.equal(t.feed([]).state, "uncertain");
  assert.equal(t.feed([]).state, "uncertain");
  assert.equal(t.feed([]).state, "lost");
  for (let i = 0; i < 3; i++) t.feed([box(0.8)]);
  assert.equal(t.feed([box(0.8)]).direction, "right");
});
test("vertical direction and dead zone", () => {
  for (const [y, d] of [
    [0.1, "up"],
    [0.46, "center"],
    [0.78, "down"],
  ]) {
    const t = new Tracker();
    const b = { ...box(0.45), y };
    t.feed([b]);
    t.feed([b]);
    assert.equal(t.feed([b]).direction, d);
  }
});
test("portrait and landscape letterbox, clipping and class selection", () => {
  const f = new Float32Array(84 * 8400);
  f[0] = 320;
  f[8400] = 320;
  f[16800] = 320;
  f[25200] = 320;
  f[(4 + 67) * 8400] = 0.86;
  const [p] = decode(f, 67, { left: 160, top: 0, width: 320, height: 640 });
  assert.deepEqual([p.x, p.y, p.w, p.h], [0, 0.25, 1, 0.5]);
  const land = { left: 0, top: 160, width: 640, height: 320 };
  const [l] = decode(f, 67, land);
  assert.deepEqual([l.x, l.y, l.w, l.h], [0.25, 0, 0.5, 1]);
  f[(4 + 63) * 8400] = 0.9;
  assert.equal(decode(f, 67, land).length, 0);
  f[8400] = 0;
  f[25200] = 32;
  assert.equal(decode(f, 63, land).length, 0);
});

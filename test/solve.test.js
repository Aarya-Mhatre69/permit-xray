import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDxf } from '../src/dxf.js';
import { applyPatch } from '../src/repair/patch.js';
import { unsound } from '../src/repair/sound.js';
import { moveWall, wallsOf } from '../src/repair/walls.js';
import { attempt, look, solve } from '../src/solve.js';
import { writeDxf } from '../src/write.js';
import { ALL_BAD, cottage, draw, house } from '../scripts/samples.mjs';
const R = JSON.parse(readFileSync(new URL('../rules/udcpr.json', import.meta.url)));
const go = (h, o) => {
  const d = parseDxf(draw(h, o)),
    s = solve(d.entities, d.skipped, R),
    end = s.steps.reduce((e, x) => applyPatch(e, x.patch), d.entities);
  return { d, s, end, after: look(end, d.skipped, R) };
};
for (const k of Object.keys(ALL_BAD).filter(k => k !== 'schedule'))
  test(`repairs "${k}" in one step`, () => {
    const { s, after } = go(house({ [k]: true }));
    assert.deepEqual(after.fails.map(x => x.title), [], JSON.stringify(s.refused));
    assert.equal(s.steps.length, 1);
    assert.equal(after.asks, 0);
  });
for (const o of [{}, { turn: 23 }, { turn: 41, scale: 3.28084, units: 2 }, { turn: -90, scale: 1000, units: 4, shuffle: true }])
  test(`repairs every mistake at once ${JSON.stringify(o)}`, () => {
    const { s, after } = go(house(ALL_BAD), o);
    assert.deepEqual(after.fails.map(x => x.title + x.where), [], JSON.stringify(s));
    assert.equal(after.asks, 1);
  });
for (const turn of [0, 9, 23, 41, 67])
  test(`the corrected drawing survives being saved and opened again, turned ${turn}`, () => {
    const { end, after } = go(house(ALL_BAD), { turn });
    const again = parseDxf(writeDxf(end)), x = look(again.entities, again.skipped, R);
    assert.deepEqual(x.results.map(r => [r.status, r.rule, r.has]), after.results.map(r => [r.status, r.rule, r.has]));
  });
test('repairs never touch things the drawing leaves unclear', () => {
  const { after, s } = go(cottage());
  assert.equal(after.fails.length, 0);
  assert.ok(after.asks > 0);
  assert.equal(s.steps.length, 1);
});
test('a correct plan needs no edits', () => assert.equal(go(house()).s.steps.length, 0));
test('half-applied patches are valid plans', () => {
  const { d, s } = go(house({ narrowBath: true }));
  const a = look(applyPatch(d.entities, s.steps[0].patch, 0.5), d.skipped, R).plan.floors[0].rooms.find(r => r.name === 'BATH + WC');
  assert.ok(a.widths[0].d > 0.9 && a.widths[0].d < 1);
});
test('squashing a room is refused', () => {
  const d = parseDxf(draw(house())),
    { plan } = look(d.entities, d.skipped, R),
    f = plan.floors[0],
    w = wallsOf(f)
      .find(w => !w.outer && w.faces.some(q => q.room?.name === 'STORE') && w.faces.some(q => q.room?.name === 'BATH + WC'));
  const s = Math.sign(w.n[0]) || 1;
  let why;
  try {
    why = unsound(plan, look(applyPatch(d.entities, moveWall(d.entities, plan, w, s * 0.8)), d.skipped, R).plan);
  } catch { why = 'broken'; }
  assert.ok(why);
});

// An independent audit. It shares no code with the validator: the test houses are square to the axes, so plain boxes will do.
const box = p => [0, 1].flatMap(k => [Math.min(...p.map(q => q[k])), Math.max(...p.map(q => q[k]))]);
function audit(plan) {
  const out = [];
  for (const f of plan.floors) {
    for (const o of f.openings) {
      const [x0, x1, y0, y1] = box(o.poly), k = x1 - x0 > y1 - y0 ? 0 : 1, [lo, hi] = k ? [y0, y1] : [x0, x1];
      for (const room of o.joins.filter(j => j.poly)) {
        const b = box(room.poly), past = Math.max(b[2 * k] - lo, hi - b[2 * k + 1]);
        if (past > 0.01)
          out.push(`${o.tag} runs ${past.toFixed(2)} into the wall of ${room.name}`);
      }
      if (o.listed && Math.abs(o.listed - o.w) > 0.005)
        out.push(`${o.tag} is drawn ${o.w.toFixed(2)} but listed ${o.listed}`);
    }
    for (const s of f.flights) {
      const a = box(s.poly), b = box(f.rooms.find(r => r.kind === 'stair').poly);
      if (a[0] < b[0] - 0.01 || a[1] > b[1] + 0.01 || a[2] < b[2] - 0.01 || a[3] > b[3] + 0.01)
        out.push('stairs in a wall');
    }
  }
  return out;
}
const change = (bad, fn) => {
  const h = house(bad);
  fn(h.floors[0], h.floors[1], h);
  return h;
};
const { schedule, ...PHYSICAL } = ALL_BAD;
const numbers = seed => () => (seed = seed * 16807 % 2147483647) / 2147483647;

for (const seed of [5, 11, 23, 47]) test(`random houses are never "repaired" into nonsense, seed ${seed}`, () => {
  const random = numbers(seed);
  let clean = 0, seen = 0;
  for (let i = 0; i < 25; i++) {
    const shift = (o, lo, hi) => {
      const w = o.box[2] - o.box[0];
      o.box[0] = lo + random() * (hi - lo - w);
      o.box[2] = o.box[0] + w;
    };
    const h = change(PHYSICAL, (g, f) => {
      shift(g.windows[2], 4.63, 8.12);
      shift(g.doors[6], 5.68, 8.12);
      shift(g.doors[0], 2.5, 4.38);
      shift(f.windows[1], 4.63, 8.12);
    });
    const { d, after } = go(h);
    if (audit(look(d.entities, d.skipped, R).plan).length) continue;
    seen++;
    if (!after.fails.length) clean++;
    assert.deepEqual(audit(after.plan), []);
  }
  assert.ok(seen > 15 && clean > seen * 0.6, `${clean} of ${seen} fully repaired`);
});
test('no wall can be dragged across a door, a window or the stairs', () => {
  const d = parseDxf(draw(house())), was = look(d.entities, d.skipped, R);
  let moves = 0;
  for (const f of was.plan.floors)
    for (const w of wallsOf(f))
      for (const sign of [1, -1])
        for (let x = 0.1; x < 3; x += 0.15) {
          const { state } = attempt(d.entities, was, moveWall(d.entities, was.plan, w, sign * x), d.skipped, R);
          if (!state) break;
          moves++;
          assert.deepEqual(audit(state.plan), [], `${w.faces.map(q => q.room?.name)} ${sign * x}`);
        }
  assert.ok(moves > 60);
});
test('no door is cut straight onto a stair flight', () => {
  const { after } = go(change({}, g => {
    g.doors = g.doors.filter((_, i) => i !== 2);
    g.flights.forEach(s => {
      s.box[0] = 4.58;
      s.box[2] = 6.58;
    });
  }));
  const [f] = after.plan.floors,
    stair = f.openings.filter(o => o.type === 'door' && o.joins.some(j => j.kind === 'stair'));
  for (const o of stair) {
    const a = box(o.poly);
    for (const s of f.flights) {
      const b = box(s.poly);
      assert.ok(!(b[2] < a[3] - 0.05 && b[3] > a[2] + 0.05 && b[0] - a[1] < 0.7), 'door opens onto the stairs');
    }
  }
});
const SWING = [0, 'ARC', 8, 'A-DOOR', 10, 2.9, 20, 0.23, 40, 0.85, 50, 0, 51, 90, 0, 'LINE', 8, 'A-DOOR', 10, 2.9, 20, 0.23, 11, 2.9, 21, 1.08, 0, 'ARC', 8, 'A-DOOR', 10, 4.58, 20, 6.2, 40, 0.9, 50, 0, 51, 90];
const withSwings = h => parseDxf(draw(h).replace('\n0\nENDSEC\n0\nEOF', '\n' + SWING.join('\n') + '\n0\nENDSEC\n0\nEOF'));
const arcs = entities => entities.filter(e => e.layer === 'A-DOOR' && e.type === 'poly' && !e.closed)
  .map(e => box(e.pts).map(v => +v.toFixed(2)));
test('a door swing grows with its door', () => {
  const d = withSwings(house({ mainDoor: true })),
    s = solve(d.entities, d.skipped, R),
    end = applyPatch(d.entities, s.steps[0].patch),
    door = look(end, d.skipped, R).plan.floors[0].openings.find(o => o.tag === 'D1');
  const a = box(door.poly);
  assert.deepEqual(arcs(end)[0], [a[0], a[1], 0.23, 1.13].map(v => +v.toFixed(2)));
});
test('a door swing travels with its wall', () => {
  const d = withSwings(house()),
    { plan } = look(d.entities, d.skipped, R),
    w = wallsOf(plan.floors[0]).find(w => !w.outer && ['LIVING', 'KITCHEN'].every(n => w.faces.some(q => q.room?.name === n)));
  const moved = arcs(applyPatch(d.entities, moveWall(d.entities, plan, w, Math.sign(w.n[0]) * -0.2)));
  assert.deepEqual(moved[1], [4.38, 5.28, 6.2, 7.1]);
  assert.deepEqual(moved[0], [2.9, 3.75, 0.23, 1.08]);
});
const asPolylines = t => t.replace(/LINE\n8\nA-WALL\n10\n(.*)\n20\n(.*)\n11\n(.*)\n21\n(.*)/g, 'LWPOLYLINE\n8\nA-WALL\n90\n2\n70\n0\n10\n$1\n20\n$2\n10\n$3\n20\n$4');
for (const k of ['noVent', 'noDoor'])
  test(`cuts openings into walls drawn as polylines: ${k}`, () => {
    const d = parseDxf(asPolylines(draw(house({ [k]: true })))), s = solve(d.entities, d.skipped, R);
    assert.equal(s.steps.length, 1);
    assert.equal(s.left.length, 0);
  });
test('repairs a low main door and a balcony too near the boundary', () => {
  const low = go(change({}, (g, f, h) => { h.schedule.D1 = [1, 1.9]; }));
  assert.equal(low.after.fails.length, 0);
  assert.match(low.s.steps[0].patch.label, /2\.10 m high/);
  const near = go(change({}, (g, f) => { f.balconies = [[0.6, -1.6, 4, 0]]; }));
  assert.equal(near.after.fails.length, 0);
  assert.match(near.s.steps[0].patch.label, /shallower/);
});
test('refusals say what really happened', () => {
  const { s } = go(house({ narrowBath: true }));
  assert.equal(s.refused['it would break another rule'], undefined);
});

test('repairs shallow stair steps', () => {
  const { d, s, after } = go(change({}, g => {
    for (const f of g.flights) f.box[2] = f.box[0] + f.n * 0.2;
  }));
  assert.ok(look(d.entities, d.skipped, R).fails.some(x => x.rule === 'tread'));
  assert.deepEqual(after.fails.map(x => x.title), [], JSON.stringify(s.refused));
});
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseDxf } from '../src/dxf.js';
import { buildPlan } from '../src/plan.js';
import { checkPlan } from '../src/check.js';
import { area, facesOf, fits, widths } from '../src/geom.js';
import { ALL_BAD, cottage, draw, house } from '../scripts/samples.mjs';
const R = JSON.parse(readFileSync(new URL('../rules/udcpr.json', import.meta.url)));
const run = (h, o) => {
  const plan = buildPlan(parseDxf(draw(h, o)));
  return { plan, out: checkPlan(plan, R) };
};
const bad = out => out.filter(x => x.status !== 'pass').map(x => `${x.status}:${x.rule}`).sort();

test('the corrected house has nothing to report', () => {
  const { out } = run(house());
  assert.deepEqual(bad(out), []);
  assert.ok(out.length > 50);
});
const EXPECT = {
  sideMargin: 'fail:margins',
  darkBedroom: 'fail:light',
  narrowBath: 'fail:bathwc',
  noVent: 'fail:wetVent',
  narrowStair: 'fail:stairWidth',
  steep: 'fail:riser',
  noDoor: 'fail:way',
  parapet: 'fail:parapet',
  lowKitchen: 'fail:kitchenHeight',
  mainDoor: 'fail:exitDoor',
  schedule: 'ask:schedule',
  balcony: 'fail:balconyWidth'
};
for (const [k, v] of Object.entries(EXPECT))
  test(`planting "${k}" gives exactly ${v}`, () => assert.deepEqual(bad(run(house({ [k]: true })).out), [v]));
test('all mistakes together are all found, and nothing else', () => assert.deepEqual(bad(run(house(ALL_BAD)).out), Object.values(EXPECT).sort()));
for (const o of [{ turn: 17 }, { turn: 90 }, { turn: -133, scale: 1000, units: 4 }, { scale: 1 / 0.3048, units: 2, shuffle: true }])
  test(`same result however it is drawn: ${JSON.stringify(o)}`, () => {
    assert.deepEqual(bad(run(house(), o).out), []);
    assert.deepEqual(bad(run(house(ALL_BAD), o).out), Object.values(EXPECT).sort());
  });
test('room areas match the drawing', () => {
  const { plan } = run(house(), { turn: 31 });
  const by = n => plan.floors.flatMap(f => f.rooms).find(r => r.name === n).area;
  assert.ok(Math.abs(by('LIVING') - 4.2 * 4.8) < 0.01);
  assert.ok(Math.abs(by('LOBBY') - (4.2 * 1.13 + 1.08 * 4.74)) < 0.01);
});
test('missing notes are asked about, never passed', () => {
  const { out } = run(cottage(), { turn: 12, scale: 1000, units: 4 });
  const asks = out.filter(x => x.status === 'ask').map(x => x.rule);
  for (const r of ['margins', 'parapet', 'height', 'kitchenHeight', 'wetHeight', 'light', 'drawing'])
    assert.ok(asks.includes(r), r);
});
test('an unlabelled door does not borrow a neighbour\'s label', () => {
  const { plan, out } = run(cottage());
  assert.equal(plan.floors[0].openings.filter(o => o.type === 'door' && !o.tag).length, 1);
  assert.ok(!out.some(x => x.rule === 'schedule'));
});
test('an unchecked rule is never titled as a failure', () => {
  const { out } = run(cottage());
  for (const x of out)
    if (x.status === 'ask' && R[x.rule])
      assert.match(x.title, /^Can't check/);
  assert.equal(out.filter(x => x.rule === 'height').length, 1);
});
test('a hole in a wall is reported, not guessed', () => {
  const h = house();
  const t = draw(h).split('\n');
  const lines = [];
  for (let i = 0; i < t.length; i++)
    if (t[i] === 'LINE' && t[i + 2] === 'A-WALL')
      lines.push(i);
  // remove the wall between the living room and its left side
  const i = lines.find(i => t[i + 4] === '0.23000' && t[i + 8] === '0.23000');
  t.splice(i - 1, 12);
  const plan = buildPlan(parseDxf(t.join('\n')));
  assert.ok(plan.issues.some(x => x.kind === 'open'));
  assert.ok(checkPlan(plan, R).some(x => x.rule === 'drawing'));
});
test('small drafting gaps are bridged and mentioned', () => {
  const s = [[[0, 0], [4, 0]], [[4, 0], [4, 3]], [[4, 3], [0, 3]], [[0, 3], [0, 0.03]]];
  const f = facesOf(s);
  assert.equal(f.healed, 1);
  assert.ok(Math.abs(area(f.faces[0]) - 12) < 0.01);
});
test('widths and fit on an L-shaped room', () => {
  const L = [[0, 0], [3, 0], [3, 1], [0.8, 1], [0.8, 3], [0, 3]];
  assert.ok(Math.abs(widths(L)[0].d - 0.8) < 1e-9);
  assert.ok(fits(L, 1, 1.2));
  assert.ok(!fits(L, 1.1, 1.2));
});
test('unreadable files get a clear message', () => {
  assert.throws(() => parseDxf('AC1027 junk'), /DWG/);
  assert.throws(() => parseDxf('hello\nworld'), /DXF/);
  assert.throws(() => parseDxf(draw(house()).replace('$INSUNITS', '$NOTHING')), /units/);
});
test('every rule has a source', () => {
  for (const [k, v] of Object.entries(R))
    if (typeof v === 'object')
      assert.ok(v.reg && v.page && v.rule && v.title, k);
});
// Ways a plan once slipped through with a wrong "pass".
const edit = (f, bad = {}) => {
  const h = house(bad);
  f(h);
  return run(h).out;
},
  text = (h, f) => {
    const plan = buildPlan(parseDxf(f(draw(h))));
    return checkPlan(plan, R);
  };
const add = (t, ...x) => t.replace('\n0\nENDSEC\n0\nEOF', '\n' + x.join('\n') + '\n0\nENDSEC\n0\nEOF');
test('a house that crosses its boundary fails', () => {
  const x = edit(h => { h.plot[1][0] = h.plot[2][0] = 6; }).find(x => x.rule === 'margins' && x.status === 'fail');
  assert.match(x.has, /past the boundary/);
});
test('a floor with no level number is reported', () => assert.ok(text(house(ALL_BAD), t => t.replace('LEVEL 1 ', ''))
  .some(x => x.rule === 'drawing' && /whole floor/.test(x.text))));
test('a curved bay counts towards the margin', () => {
  const arc = text(house(), t => add(t, 0, 'ARC', 8, 'A-WALL', 10, 8.4, 20, 4.5, 40, 1.5, 50, 270, 51, 90));
  assert.match(arc.find(x => x.rule === 'margins' && x.status === 'fail').has, /^0\.30 m/);
});
test('an unreadable wall object is reported', () => assert.ok(text(house(), t => add(t, 0, 'SPLINE', 8, 'A-WALL')).some(x => /SPLINE/.test(x.text))));
test('balcony depth is measured away from the wall', () => assert.equal(edit(h => { h.floors[1].balconies = [[0.6, -3, 1.8, 0]]; }).find(x => x.rule === 'balconyWidth').title, 'Balcony too deep'));
test('millimetre schedules and units in notes are understood', () => {
  assert.deepEqual(bad(text(house({ darkBedroom: true }), t => t.replace('W4 0.90 X 0.90', 'W4 900 X 900'))), ['fail:light']);
  assert.deepEqual(bad(text(house(), t => t.replace('PLINTH 0.45', 'PLINTH 25 CM'))), ['fail:plinth']);
  assert.deepEqual(bad(text(house(), t => t.replace('PLINTH 0.45', 'PLINTH 45'))), ['ask:drawing', 'ask:plinth']);
});
test('an open kitchen is judged as a living room', () => assert.ok(edit(h => {
  h.floors[0].rooms[0].name = 'LIVING + KITCHEN';
  h.floors[0].windows[0].tag = 'W4';
  h.floors[0].windows[0].box = [0.6, 0, 1.5, 0.23];
  h.schedule.W4 = [0.9, 1.13];
}).some(x => x.rule === 'light' && x.status === 'fail')));
test('both halves of a kinked front boundary count as front', () => {
  const x = edit(h => { h.plot = [[-1.8, -3.3], [4, -3.3], [10.2, -2.1], [10.2, 12.4], [-1.8, 12]]; })
    .filter(x => x.rule === 'margins');
  assert.equal(x.filter(x => x.where === 'Front margin').length, 2);
  assert.ok(x.some(x => x.status === 'fail'));
});
test('no named rooms means unknown, not connected', () => assert.ok(edit(h => h.floors.forEach(f => f.rooms.forEach(r => { r.name = ''; })))
  .some(x => x.rule === 'way' && x.status === 'ask')));
test('a separate structure is measured and reported', () => {
  const x = text(house(), t => add(t, 0, 'LWPOLYLINE', 8, 'A-WALL', 90, 4, 70, 1, 10, 8.8, 20, 11, 10, 10, 20, 11, 10, 10, 20, 11.9, 10, 8.8, 20, 11.9));
  assert.ok(x.some(x => x.rule === 'margins' && x.status === 'fail'));
  assert.ok(x.some(x => /second building/.test(x.text)));
});
test('stairs need no arrows, and unreadable stairs are unknown', () => {
  const no = text(house(), t => t.replaceAll('A-STAIR-DIR', 'A-OTHER'));
  assert.deepEqual(bad(no), []);
  const none = text(house(), t => t.replaceAll('A-STAIR', 'A-OTHER'));
  assert.ok(none.some(x => x.rule === 'way' && x.status === 'ask'));
  assert.ok(!none.some(x => x.status === 'fail'));
});
test('page scripts parse', () => {
  for (const f of ['app', 'view', 'worker'])
    execFileSync(process.execPath, ['--check', fileURLToPath(new URL(`../src/${f}.js`, import.meta.url))]);
});

const SHAFT = [0, 'LWPOLYLINE', 8, 'A-SHAFT', 90, 4, 70, 1, 10, 6.9, 20, 8.5, 10, 8.1, 20, 8.5, 10, 8.1, 20, 9.7, 10, 6.9, 20, 9.7];
test('a shaft is unknown, not passed, when the building height is missing', () => {
  const shaft = strip => text(house(), t => add(strip ? t.replaceAll('CLEAR HEIGHT 2.90', 'NOTE') : t, ...SHAFT)).find(x => x.rule === 'shaft').status;
  assert.equal(shaft(false), 'pass');
  assert.equal(shaft(true), 'ask');
});
test('schedule sizes may carry units', () => {
  for (const s of ['W4 900 MM X 900 MM', 'W4 90 CM X 90 CM', 'W4 0.90 M X 0.90 M', 'W4 900 X 900 MM'])
    assert.deepEqual(bad(text(house({ darkBedroom: true }), t => t.replace('W4 0.90 X 0.90', s))), ['fail:light']);
});
test('tread lines may be polylines', () => {
  const poly = t => t.replace(/LINE\n8\nA-STAIR\n10\n(.*)\n20\n(.*)\n11\n(.*)\n21\n(.*)/g, 'LWPOLYLINE\n8\nA-STAIR\n90\n2\n70\n0\n10\n$1\n20\n$2\n10\n$3\n20\n$4');
  assert.deepEqual(bad(text(house(), poly)), []);
  assert.deepEqual(bad(text(house({ steep: true }), poly)), ['fail:riser']);
});
test('limits come from the rules file', () => {
  const plan = buildPlan(parseDxf(draw(house()))), strict = structuredClone(R);
  strict.balconyWidth.min = 1.5; strict.balconyMargin.min = 2.5; strict.plinth.min = 0.6;
  const fails = checkPlan(plan, strict).filter(x => x.status === 'fail').map(x => x.rule).sort();
  assert.deepEqual([...new Set(fails)], ['balconyMargin', 'balconyWidth', 'plinth']);
});

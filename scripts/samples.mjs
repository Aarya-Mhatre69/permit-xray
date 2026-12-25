// Draws the fictional sample houses as DXF, the way a CAD user would: double wall lines, broken at openings.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** opts: turn (degrees), scale (drawing units per metre), units (INSUNITS), shuffle */
export function draw({ plot, road, floors, notes, schedule }, { turn = 0, scale = 1, units = 6, shuffle = false } = {}) {
  const c = Math.cos(turn * Math.PI / 180),
    s = Math.sin(turn * Math.PI / 180),
    P = ([x, y]) => [((x * c - y * s) * scale).toFixed(5), ((x * s + y * c) * scale).toFixed(5)];
  const ent = [], push = (...x) => ent.push(x.join('\n'));
  const line = (l, a, b) => {
    const [p, q] = [P(a), P(b)];
    push(0, 'LINE', 8, l, 10, p[0], 20, p[1], 11, q[0], 21, q[1]);
  };
  const poly = (l, pts) => push(0, 'LWPOLYLINE', 8, l, 90, pts.length, 70, 1, ...pts.flatMap(p => {
    const q = P(p);
    return [10, q[0], 20, q[1]];
  }));
  const text = (l, at, t) => {
    const p = P(at);
    push(0, 'TEXT', 8, l, 10, p[0], 20, p[1], 40, 0.2 * scale, 1, t);
  };
  floors.forEach((f, i) => {
    const X = i * 20, o = ([x, y]) => [x + X, y], O = p => p.map(o);
    poly('A-FRAME', O(rect(-5, -8, 14, 16)));
    text('A-FRAME', o([-4, 15]), `LEVEL ${i} ${f.name}`);
    const p0 = P(o([0, 0]));
    push(0, 'POINT', 8, 'A-DATUM', 10, p0[0], 20, p0[1]);
    const holes = [...f.doors, ...f.windows];
    for (const loop of [f.outline, ...f.rooms.map(r => r.poly)])
      loop.forEach((a, k) => {
        const b = loop[(k + 1) % loop.length], v = a[0] === b[0] ? 1 : 0, w = 1 - v;
        const lo = Math.min(a[v], b[v]), hi = Math.max(a[v], b[v]);
        let at = lo;
        const put = (x, y) => {
          if (y - x > 1e-6)
            line('A-WALL', o(v ? [a[0], x] : [x, a[1]]), o(v ? [a[0], y] : [y, a[1]]));
        };
        for (const [x0, x1] of holes.filter(h => h.box[w] <= a[w] + 1e-6 && h.box[w + 2] >= a[w] - 1e-6)
          .map(h => [h.box[v], h.box[v + 2]])
          .filter(h => h[0] > lo - 1e-6 && h[1] < hi + 1e-6)
          .sort((x, y) => x[0] - y[0])) {
          put(at, x0);
          at = x1;
        }
        put(at, hi);
      });
    for (const [l, list] of [['A-DOOR', f.doors], ['A-WINDOW', f.windows]])
      for (const h of list) {
        poly(l, O(rect(...h.box)));
        const [x0, y0, x1, y1] = h.box, m = [(x0 + x1) / 2, (y0 + y1) / 2];
        if (h.tag)
          text(l, o(h.label ?? [m[0], m[1] + 0.3]), h.tag);
        if (l === 'A-WINDOW')
          x1 - x0 > y1 - y0 ? line('A-GLAZING', o([x0, m[1]]), o([x1, m[1]])) : line('A-GLAZING', o([m[0], y0]), o([m[0], y1]));
      }
    for (const r of f.rooms) {
      const q = r.label ?? [r.poly.reduce((s, p) => s + p[0], 0) / r.poly.length - 0.4, r.poly.reduce((s, p) => s + p[1], 0) / r.poly.length];
      text('A-TEXT', o(q), r.name);
      if (r.ht)
        text('A-TEXT', o([q[0], q[1] - 0.35]), `HT ${r.ht.toFixed(2)}`);
    }
    for (const x of f.flights ?? []) {
      const [x0, y0, x1, y1] = x.box;
      poly('A-STAIR', O(rect(...x.box)));
      for (let k = 1; k < x.n; k++) {
        const q = x0 + (x1 - x0) * k / x.n;
        line('A-STAIR', o([q, y0]), o([q, y1]));
      }
      const m = (y0 + y1) / 2, e = [[x0 + 0.1, m], [x1 - 0.1, m]];
      if (x.back)
        e.reverse();
      line('A-STAIR-DIR', o(e[0]), o(e[1]));
      if (x.up)
        text('A-TEXT', o([x0 + 0.02, m]), 'UP');
    }
    for (const b of f.balconies ?? []) poly('A-BALCONY', O(rect(...b)));
    if (f.clear)
      text('A-NOTE', o([-4, -7]), `CLEAR HEIGHT ${f.clear.toFixed(2)}`);
    if (f.slab)
      text('A-NOTE', o([-4, -7.4]), `SLAB ${f.slab.toFixed(2)}`);
  });
  if (plot) poly('A-PLOT', plot);
  if (road) line('A-ROAD', ...road);
  notes.forEach((t, i) => text('A-NOTE', [4, -6.4 - i * 0.3], t));
  Object.entries(schedule)
    .forEach(([k, v], i) => text('A-SCHEDULE', [9.5, -4.2 - i * 0.3], `${k} ${v[0].toFixed(2)} X ${v[1].toFixed(2)}`));
  if (shuffle)
    for (let i = ent.length - 1, r = 7; i > 0; i--) {
      r = (r * 16807) % 2147483647;
      const j = r % (i + 1);
      [ent[i], ent[j]] = [ent[j], ent[i]];
    }
  return ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '9', '$INSUNITS', '70', units, '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', ...ent, '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
}

/** The two-storey house. Each switch in `bad` plants one mistake. */
export function house(bad = {}) {
  const sch = {
    D1: [bad.mainDoor ? 0.85 : 1.0, 2.1],
    D2: [0.9, 2.1],
    D3: [0.75, 2.1],
    D4: [1.0, 2.1],
    W1: [1.8, 1.35],
    W2: [1.5, 1.35],
    W3: [1.2, 1.2],
    W4: [0.9, 0.9],
    V1: [0.6, 0.6]
  };
  const bx = bad.narrowBath ? 5.48 : 6.6,
    L = 4.43,
    R = 4.58,
    E = 8.17,
    r = (name, x0, y0, x1, y1, more) => ({ name, poly: rect(x0, y0, x1, y1), ...more });
  const d = (tag, x0, y0, x1, y1) => ({ tag, box: [x0, y0, x1, y1] }),
    out = rect(0, 0, 8.4, 10),
    n = bad.steep ? 7 : 8,
    sw = bad.narrowStair ? 0.7 : 1.0;
  const flights = [{ box: [4.85, 3.58, 4.85 + n * 0.25, 3.58 + sw], n, up: true }, { box: [4.85, 5.68 - sw, 4.85 + n * 0.25, 5.68], n, back: true }];
  const g = {
    name: 'GROUND FLOOR', outline: out, clear: 2.9, slab: 0.15, flights,
    rooms: [r('LIVING', 0.23, 0.23, L, 5.03), r('DINING', 0.23, 5.18, L, 9.77), r('BEDROOM 1', R, 0.23, E, 3.43), r('STAIR', R, 3.58, E, 5.68, { label: [7.3, 4.6] }), r('KITCHEN', R, 5.83, E, 8.2, bad.lowKitchen ? { ht: 2.6 } : {}), r('BATH + WC', R, 8.35, bx, 9.77, { label: [R + 0.1, 9.1] }), r('STORE', bx + 0.15, 8.35, E, 9.77)],
    doors: [d('D1', 2.9, 0, 2.9 + sch.D1[0], 0.23), d('D2', L, 2.3, R, 3.2), d('D4', L, 3.8, R, 4.8), d('D4', 1.6, 5.03, 2.6, 5.18), d('D2', L, 6.2, R, 7.1), d('D3', L, 8.6, R, 9.35), d('D3', 7.0, 8.2, 7.75, 8.35)],
    windows: [d('W1', 0.6, 0, 2.4, 0.23), d('W1', 1.2, 9.77, 3.0, 10), bad.darkBedroom ? d('W4', 6.0, 0, 6.9, 0.23) : d('W2', 5.6, 0, 7.1, 0.23), d('W3', E, 6.4, 8.4, 7.6), d('V1', 4.75, 9.77, 5.35, 10)]
  };
  const bz = bad.balcony ? -0.9 : -1.2;
  const f = {
    name: 'FIRST FLOOR', outline: out, clear: 2.9, slab: 0.15, balconies: [[0.6, bz, 4.0, 0]],
    rooms: [r('BEDROOM 2', 0.23, 0.23, L, 3.75), r('STUDY', R, 0.23, E, 3.43), r('STAIR', R, 3.58, E, 5.68), { name: 'LOBBY', poly: [[0.23, 3.9], [L, 3.9], [L, 9.77], [3.35, 9.77], [3.35, 5.03], [0.23, 5.03]], label: [1.4, 4.4] }, r('BEDROOM 3', 0.23, 5.18, 3.2, 9.77), r('BEDROOM 4', R, 5.83, E, 8.2), r('BATH + WC', R, 8.35, 6.6, 9.77), r('BATH 2 + WC', 6.75, 8.35, E, 9.77, { label: [6.85, 9.1] })],
    doors: [d('D2', 1.0, 0, 1.9, 0.23), d('D2', L, 2.3, R, 3.2), d('D2', 2.0, 3.75, 2.9, 3.9), d('D2', L, 4.0, R, 4.9), d('D2', 3.2, 5.4, 3.35, 6.3), ...(bad.noDoor ? [] : [d('D2', L, 6.2, R, 7.1)]), d('D3', L, 8.6, R, 9.35), d('D3', 7.0, 8.2, 7.75, 8.35)],
    windows: [d('W2', 2.3, 0, 3.8, 0.23), d('W2', 5.6, 0, 7.1, 0.23), { ...d('W2', 0.9, 9.77, bad.schedule ? 2.3 : 2.4, 10) }, d('W3', E, 6.4, 8.4, 7.6), d('V1', 5.2, 9.77, 5.8, 10), ...(bad.noVent ? [] : [d('V1', 7.1, 9.77, 7.7, 10)])]
  };
  const east = bad.sideMargin ? 9.6 : 10.2;
  return {
    plot: [[-1.8, -3.3], [east, -3.3], [east, 12.4], [-1.8, 12]],
    road: [[-4, -4.2], [13, -4.2]],
    floors: [g, f],
    schedule: sch,
    notes: ['ROAD WIDTH 9.00', 'PLINTH 0.45', `PARAPET ${bad.parapet ? '0.90' : '1.10'}`, 'FICTIONAL SAMPLE']
  };
}
export const ALL_BAD = Object.fromEntries(['sideMargin', 'darkBedroom', 'narrowBath', 'noVent', 'narrowStair', 'steep', 'noDoor', 'parapet', 'lowKitchen', 'mainDoor', 'schedule', 'balcony'].map(k => [k, true]));

/** A one-storey cottage whose drawing leaves things out. Drawn in millimetres and turned on the page. */
export function cottage() {
  const d = (tag, ...box) => ({ tag, box }), r = (name, ...b) => ({ name, poly: rect(...b) });
  return {
    plot: [[-1.7, -3.4], [8.6, -3.4], [8.6, 9.2], [-1.7, 9.2]],
    road: [[-4, -4.4], [11, -4.4]],
    notes: ['PLINTH 0.45'],
    schedule: { D1: [1, 2.1], D2: [0.9, 2.1], W1: [1.5, 1.35], V1: [0.6, 0.6] },
    floors: [{
      name: 'GROUND FLOOR',
      outline: rect(0, 0, 7, 7.2),
      rooms: [r('LIVING', 0.23, 0.23, 3.9, 4.2), r('BEDROOM', 4.05, 0.23, 6.77, 4.2), r('KITCHEN', 0.23, 4.35, 3.0, 6.97), r('BATH + WC', 3.15, 4.35, 4.6, 6.97), r('ATELIER', 4.75, 4.35, 6.77, 6.97)],
      doors: [d('D1', 2.6, 0, 3.6, 0.23), d('D2', 3.9, 2.8, 4.05, 3.7), d('D2', 1.0, 4.2, 1.9, 4.35), { ...d('D2', 3.15 + 0.0, 4.2, 3.85, 4.35), tag: null }, d('D2', 5.2, 4.2, 6.1, 4.35)],
      windows: [d('W1', 0.6, 0, 2.1, 0.23), d('W1', 4.6, 0, 6.1, 0.23), d('W3', 0.8, 6.97, 2.0, 7.2), d('V1', 3.6, 6.97, 4.2, 7.2), d('W1', 5.0, 6.97, 6.5, 7.2)]
    }]
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = f => new URL('../samples/' + f, import.meta.url);
  writeFileSync(at('house-with-mistakes.dxf'), draw(house(ALL_BAD)));
  writeFileSync(at('house-corrected.dxf'), draw(house()));
  writeFileSync(at('cottage-missing-notes.dxf'), draw(cottage(), { turn: 12, scale: 1000, units: 4, shuffle: true }));
}

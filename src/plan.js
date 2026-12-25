// Turns drawing entities into a building: floors, rooms, openings, stairs, margins.
import { PlanError } from './dxf.js';
import { add, area, centroid, dist, dot, edges, facesOf, inside, mid, nearest, onEdge, perimeter, simplify, sub, unit, widths } from './geom.js';

const LAYER = {
  wall: /wall/i,
  door: /door/i,
  window: /win|vent/i,
  plot: /plot|site.?bound/i,
  road: /road/i,
  stair: /stair/i,
  shaft: /shaft|duct/i,
  balcony: /balcon/i,
  frame: /frame|sheet/i,
  datum: /datum/i
};
const WET = /TOILET|BATH|\bW\.?C\b|LAVATORY/, LIVE = /LIVING|BED|DINING|STUDY|FAMILY|HALL|DRAWING|OFFICE/;
const kindOf = n => /SHAFT|DUCT/.test(n)
  ? 'shaft'
  : WET.test(n) && LIVE.test(n)
    ? null
    : /KITCHEN/.test(n) && LIVE.test(n)
      ? 'habitable'
      : /TOILET|BATH.*W\.?C|W\.?C.*BATH/.test(n)
        ? 'bathwc'
        : /BATH/.test(n)
          ? 'bath'
          : /\bW\.?C\b|LAVATORY/.test(n)
            ? 'wc'
            : /KITCHEN/.test(n)
              ? 'kitchen'
              : /STAIR/.test(n)
                ? 'stair'
                : /STORE|UTILITY|WASH/.test(n)
                  ? 'service'
                  : /LOBBY|PASSAGE|CORRIDOR|FOYER/.test(n)
                    ? 'passage'
                    : /LIVING|BED|DINING|STUDY|FAMILY|HALL|DRAWING|OFFICE|ROOM/.test(n) ? 'habitable' : null;
const VALUE = "[^\\d]*([\\d.]+)\\s*(MM|CM|M|FT|IN|'|\")?(?![A-Z])",
  NOTE = Object.fromEntries(Object.entries({ plinth: 'PLINTH', parapet: 'PARAPET', road: 'ROAD WIDTH', clear: 'CLEAR HEIGHT', slab: 'SLAB', ht: '^HT' })
    .map(([k, w]) => [k, new RegExp(w + VALUE)]));
const RANGE = { plinth: [0, 3], parapet: [0.2, 3], road: [1.5, 100], clear: [1.5, 8], slab: [0.05, 0.6], ht: [1, 8], size: [0.2, 12] };
/** Notes are metres unless they say otherwise; bare numbers of 100 or more are millimetres. Anything implausible is refused. */
const metres = (n, u, k) => {
  const x = +n * ({ MM: 0.001, CM: 0.01, M: 1, FT: 0.3048, "'": 0.3048, IN: 0.0254, '"': 0.0254 }[u] ?? (+n >= 100 ? 0.001 : 1));
  return Number.isFinite(x) && x >= RANGE[k][0] && x <= RANGE[k][1] ? x : null;
};
const SCHEDULE = /^([DWV]\d*[A-Z]?)\s*[=:]?\s+([\d.]+)\s*(MM|CM|M)?\s*[X×]\s*([\d.]+)\s*(MM|CM|M)?(?![A-Z\d])/, TAG = /^[DWV]\d+[A-Z]?$/;

export function buildPlan({ entities, skipped = {} }) {
  const on = k => entities.filter(e => LAYER[k].test(e.layer)),
    texts = entities.filter(e => e.type === 'text').map(e => ({ at: e.pts[0], s: e.text.toUpperCase().trim() }));
  if (!on('wall').length) throw new PlanError('No walls found. Put the walls on a layer with "WALL" in its name.');
  const issues = [],
    schedule = {},
    polys = k => on(k).filter(e => e.type === 'poly' && e.closed && e.pts.length > 2).map(e => ccw(e.pts));
  for (const t of texts) {
    const m = SCHEDULE.exec(t.s);
    if (!m)
      continue;
    const w = metres(m[2], m[3] ?? m[5], 'size'), h = metres(m[4], m[5] ?? m[3], 'size');
    if (w && h)
      schedule[m[1]] = { w, h };
    else issues.push({
      kind: 'note',
      level: 0,
      name: 'Schedule',
      text: `"${t.s}" is not a believable size in metres or millimetres, so it was ignored.`
    });
  }
  const note = (k, list) => {
    for (const t of list) {
      const m = NOTE[k].exec(t.s);
      if (!m)
        continue;
      const x = metres(m[1], m[2], k);
      if (x !== null)
        return x;
      issues.push({ kind: 'note', level: 0, name: 'Note', text: `"${t.s}" is not a believable value, so it was ignored.` });
    }
    return null;
  };

  for (const [k, what] of [['wall', 'wall'], ['door', 'door'], ['window', 'window'], ['plot', 'plot'], ['balcony', 'balcony'], ['stair', 'stair']]) {
    const s = skipped.filter(x => LAYER[k].test(x.layer) && !(k === 'door' && !/INSERT/.test(x.type)) && !/HATCH|DIMENSION|SOLID/.test(x.type));
    if (s.length)
      issues.push({
        kind: 'note',
        level: 0,
        name: 'Drawing',
        text: `${s.length} ${what} object${s.length > 1 ? 's' : ''} of a type this checker cannot read (${[...new Set(s.map(x => x.type))].join(', ')}) ${s.length > 1 ? 'were' : 'was'} left out. Results near ${s.length > 1 ? 'them' : 'it'} may be wrong.`
      });
  }
  let frames = polys('frame').map(f => {
    const t = texts.find(t => inside(t.at, f) && /LEVEL\s*(\d+)/.test(t.s));
    return { poly: f, level: t ? +/LEVEL\s*(\d+)/.exec(t.s)[1] : null, name: t?.s.replace(/LEVEL\s*\d+\s*[-:]?\s*/, '') || '' };
  });
  for (const f of frames)
    if (f.level === null && on('wall').some(e => inside(e.pts[0], f.poly)))
      issues.push({
        kind: 'note',
        level: 0,
        name: 'Floor frame',
        text: 'A framed floor has no "LEVEL" number, so that whole floor was not checked.'
      });
  frames = frames.filter(f => f.level !== null).sort((a, b) => a.level - b.level);
  if (frames.some((f, i) => i && f.level === frames[i - 1].level))
    throw new PlanError('Two floors have the same LEVEL number.');
  if (frames.length && on('wall')
    .some(e => !frames.some(f => inside(e.pts[0], f.poly)) && !polys('frame').some(p => inside(e.pts[0], p))))
    issues.push({
      kind: 'note',
      level: 0,
      name: 'Outside the frames',
      text: 'Some walls are drawn outside every floor frame, so they were not checked.'
    });
  const whole = !frames.length;
  if (whole) frames = [{ poly: null, level: 0, name: 'GROUND FLOOR' }];
  const datum = on('datum').filter(e => e.type === 'point').map(e => e.pts[0]);
  const base = f => whole ? [0, 0] : datum.find(p => inside(p, f.poly));
  if (frames.length > 1 && frames.some(f => !base(f)))
    throw new PlanError('Each floor needs a DATUM point in the same spot, so the floors can be stacked.');
  const zero = base(frames[0]) ?? [0, 0];

  const floors = frames.map(f => {
    const shift = sub(zero, base(f) ?? zero), here = p => whole || inside(p, f.poly), move = p => add(p, shift);
    const seg = k => on(k).filter(e => (e.type === 'line' || e.type === 'poly') && here(e.pts[0])).flatMap(e => {
      const p = e.pts.map(move);
      return e.type === 'line' ? [p] : e.closed ? edges(p) : p.slice(1).map((q, i) => [p[i], q]);
    });
    const area2 = k => polys(k).filter(p => here(p[0])).map(p => p.map(move));
    const T = texts.filter(t => here(t.at)).map(t => ({ ...t, at: move(t.at) }));
    const wallLines = seg('wall'),
      doors = area2('door'),
      windows = area2('window'),
      shafts = area2('shaft'),
      balconies = area2('balcony');
    const { faces, outers, healed } = facesOf([...wallLines, ...doors.flatMap(edges), ...windows.flatMap(edges), ...shafts.flatMap(edges)]);
    const outline = outers.sort((a, b) => area(b) - area(a))[0];
    if (!outline) throw new PlanError(`The walls on "${f.name}" do not close into a building outline.`);
    const extra = outers.filter(p => p !== outline && area(p) > 0.5 && !inside(p[0], outline) && !onEdge(p[0], outline));
    if (extra.length)
      issues.push({
        kind: 'note',
        level: f.level,
        name: 'Separate structure',
        text: 'There is a second building or loose wall on this floor. Its distance to the boundary was checked, but its rooms were not.'
      });
    if (healed)
      issues.push({
        kind: 'gap',
        level: f.level,
        text: `${healed} small gap${healed > 1 ? 's' : ''} in the wall lines (under 5 cm) ${healed > 1 ? 'were' : 'was'} bridged.`
      });
    const byArea = [...faces].sort((a, b) => area(a) - area(b)), rooms = [], openShapes = [...doors, ...windows];
    for (const t of T) {
      const kind = TAG.test(t.s) || SCHEDULE.test(t.s) || Object.values(NOTE).some(r => r.test(t.s)) || /LEVEL\s*\d|^HT\b/.test(t.s)
        ? null
        : kindOf(t.s);
      if (!inside(t.at, outline) || TAG.test(t.s) || /^HT\b|^UP$|^DN$/.test(t.s)) continue;
      const poly = byArea.find(p => inside(t.at, p) && !openShapes.some(o => Math.abs(area(o) - area(p)) < 1e-3 && inside(t.at, o)));
      const leak = !poly || poly.some(p => onEdge(p, outline));
      if (leak) {
        issues.push({
          kind: 'open',
          level: f.level,
          at: t.at,
          name: t.s,
          text: `${t.s}: its walls do not form a closed room, so it was not checked.`
        });
        continue;
      }
      const twin = rooms.find(r => r.poly === poly);
      if (twin) {
        issues.push({
          kind: 'open',
          level: f.level,
          at: t.at,
          name: t.s,
          text: `${t.s} and ${twin.name} share one space with no wall between them. Both names were kept as one room.`
        });
        twin.name += ' / ' + t.s;
        if (twin.kind !== 'habitable' && kind)
          twin.kind = kind;
        continue;
      }
      const ht = T.map(x => inside(x.at, poly) && NOTE.ht.exec(x.s)).find(Boolean);
      rooms.push({
        id: `${f.level}:${rooms.length}`,
        name: t.s,
        kind,
        poly,
        area: area(poly),
        at: centroid(poly),
        widths: widths(poly),
        level: f.level,
        height: ht ? metres(ht[1], ht[2], 'ht') : null,
        openings: []
      });
      if (!kind)
        issues.push({
          kind: 'name',
          level: f.level,
          at: t.at,
          name: t.s,
          text: `"${t.s}" is not a room type this checker knows, so only its way out was checked.`
        });
    }
    for (const p of faces)
      if (area(p) > 0.7 && area(p) / perimeter(p) > 0.2 && !rooms.some(r => r.poly === p) && !shafts.some(s => inside(centroid(p), s)) && !p.some(q => onEdge(q, outline)))
        issues.push({
          kind: 'blank',
          level: f.level,
          at: centroid(p),
          name: 'Unnamed space',
          text: `A space of ${area(p).toFixed(1)} sq.m has no name on the drawing, so it was not checked.`
        });

    const what = p => rooms.find(r => inside(p, r.poly)) ?? (shafts.some(s => inside(p, s))
      ? 'shaft'
      : balconies.some(b => inside(p, b)) ? 'balcony' : inside(p, outline) ? 'wall' : 'outside');
    const tags = T.filter(t => TAG.test(t.s));
    // A label belongs to its nearest opening only, so an unlabelled door never borrows its neighbour's size.
    const owner = t => (t.s.startsWith('D') ? doors : windows).map(p => ({ p, d: dist(centroid(p), t.at) }))
      .sort((x, y) => x.d - y.d)[0]?.p;
    const openings = [...doors.map(p => ['door', p]), ...windows.map(p => ['window', p])].map(([type, p], i) => {
      const c = centroid(p),
        sides = edges(p).map(([a, b]) => {
          const u = unit(sub(b, a)), n = [u[1], -u[0]], m = mid(a, b);
          return { a, b, n, m, w: dist(a, b), to: what(add(m, n, 0.05)) };
        }).filter(s => s.to !== 'wall');
      // Both faces of a wall are equally wide, so prefer the one inside a room: rounding must not decide.
      const indoors = s => typeof s.to === 'object' ? 1 : 0,
        face = [...sides].sort((x, y) => Math.abs(y.w - x.w) > 0.002 ? y.w - x.w : indoors(y) - indoors(x))[0],
        hit = tags.map(t => ({ t, d: dist(t.at, c) })).filter(x => x.d < 1.2 && owner(x.t) === p).sort((x, y) => x.d - y.d)[0]?.t,
        tag = hit?.s ?? null;
      const o = {
        id: `${f.level}:${type}${i}`,
        type,
        poly: p,
        at: c,
        level: f.level,
        tag,
        label: hit?.at ?? null,
        w: face?.w ?? 0,
        h: schedule[tag]?.h ?? null,
        listed: schedule[tag]?.w ?? null,
        face,
        sides,
        joins: sides.filter(s => Math.abs(dot(s.n, face.n)) > 0.9).map(s => s.to)
      };
      for (const r of o.joins) if (typeof r === 'object') r.openings.push(o);
      return o;
    });
    // Stairs: one closed outline per flight, tread lines across it, and an arrow showing the way up.
    const arrows = on('stair').filter(e => e.type === 'line' && here(e.pts[0]) && /dir|arrow/i.test(e.layer))
      .map(e => e.pts.map(move));
    // Tread lines may be lines or open polylines.
    const lines = on('stair').filter(e => (e.type === 'line' || e.type === 'poly' && !e.closed) && here(e.pts[0]) && !/dir|arrow/i.test(e.layer))
      .flatMap(e => e.pts.slice(1).map((q, i) => [move(e.pts[i]), move(q)]));
    let flights = area2('stair').map(poly => {
      const inner = lines.filter(l => inside(mid(...l), poly));
      if (!inner.length)
        return null;
      const t0 = unit(sub(inner[0][1], inner[0][0]));
      let u = [t0[1], -t0[0]], arrow = arrows.find(a => inside(mid(...a), poly));
      if (arrow && dot(sub(arrow[1], arrow[0]), u) < 0)
        u = [-u[0], -u[1]];
      if (!arrow) {
        const c = centroid(poly);
        arrow = [add(c, u, -0.5), add(c, u, 0.5)];
      }
      const across = lines.filter(l => inside(mid(...l), poly) && Math.abs(dot(unit(sub(l[1], l[0])), u)) < 0.05);
      const at = [...across.map(l => dot(mid(...l), u)), ...poly.map(p => dot(p, u))].sort((a, b) => a - b)
        .filter((x, i, a) => !i || x - a[i - 1] > 0.01);
      const treads = at.slice(1).map((x, i) => x - at[i]), n = [-u[1], u[0]], v = poly.map(p => dot(p, n));
      return { poly, u, arrow, treads, risers: treads.length + 1, width: Math.max(...v) - Math.min(...v), at: centroid(poly) };
    });
    const unread = flights.filter(x => !x).length;
    flights = flights.filter(Boolean);
    if (unread)
      issues.push({
        kind: 'note',
        level: f.level,
        name: 'Stairs',
        text: `${unread} stair flight${unread > 1 ? 's have' : ' has'} no tread lines, so the stairs were not fully checked.`
      });
    const up = T.find(t => t.s === 'UP');
    if (up) {
      const chain = [];
      let p = up.at;
      while (flights.length) {
        flights.sort((a, b) => dist(a.arrow[0], p) - dist(b.arrow[0], p));
        const x = flights.shift();
        chain.push(x);
        p = x.arrow[1];
      }
      flights = chain;
    }
    return {
      level: f.level,
      name: f.name,
      shift,
      frame: f.poly,
      outline,
      extra,
      unread,
      wallLines,
      faces,
      rooms,
      openings,
      shafts,
      balconies,
      flights,
      clear: note('clear', T),
      slab: note('slab', T)
    };
  });

  const plot = polys('plot').filter(p => whole || inside(p[0], frames[0].poly)).map(simplify)
    .sort((a, b) => area(b) - area(a))[0] ?? null;
  const roads = on('road').filter(e => e.type === 'line').map(e => e.pts);
  let margins = [];
  if (plot && roads.length) {
    const E = edges(plot), flat = (e, r) => Math.abs(dot(unit(sub(e[1], e[0])), unit(sub(r[1], r[0]))));
    const front = new Set(roads.map(r => E.map((e, i) => ({ i, s: dist(mid(...e), nearest(mid(...e), ...r)) + (1 - flat(e, r)) * 100 }))
      .sort((a, b) => a.s - b.s)[0].i));
    const f0 = [...front][0], fd = unit(sub(E[f0][1], E[f0][0]));
    const rear = E.map((e, i) => ({ i, s: dot(unit(sub(e[1], e[0])), fd) }))
      .filter(x => !front.has(x.i) && x.s < -0.7)
      .sort((a, b) => dist(mid(...E[b.i]), mid(...E[f0])) - dist(mid(...E[a.i]), mid(...E[f0])))[0]?.i;
    // A kinked front or rear is several edges: everything facing the same way counts.
    const face = i => unit(sub(E[i][1], E[i][0])), heads = [...front], back = rear === undefined ? [] : [rear];
    E.forEach((_, i) => { if (heads.some(h => dot(face(i), face(h)) > 0.7)) front.add(i); });
    const over = E.map(() => null);
    for (const f of floors)
      for (const p of [f.outline, ...f.extra].flat()) {
        if (inside(p, plot) || onEdge(p, plot))
          continue;
        const near = E.map((e, i) => {
          const q = nearest(p, ...e);
          return { i, q, d: dist(p, q) };
        }).sort((a, b) => a.d - b.d)[0];
        if (!over[near.i] || near.d > -over[near.i].d)
          over[near.i] = { d: -near.d, a: p, b: near.q, level: f.level };
      }
    margins = E.map((edge, i) => {
      const g = over[i] ?? floors.flatMap(f => [f.outline, ...f.extra].flatMap(edges).map(o => ({ ...pair(o, edge), level: f.level })))
        .reduce((m, x) => x.d < m.d ? x : m);
      return {
        side: front.has(i) ? 'front' : back.some(b => dot(face(i), face(b)) > 0.7) ? 'rear' : 'side',
        edge,
        ...g,
        balcony: floors.flatMap(f => f.level ? f.balconies.flatMap(b => edges(b).map(o => ({ ...pair(o, edge), level: f.level }))) : [])
          .sort((x, y) => x.d - y.d)[0] ?? null
      };
    });
  }
  let z = 0;
  for (const f of floors) {
    f.z = z;
    f.h = (f.clear ?? 3) + (f.slab ?? 0.15);
    z += f.h;
  }
  return {
    floors,
    plot,
    roads,
    margins,
    issues,
    skipped,
    height: z,
    heightKnown: floors.every(f => f.clear !== null && f.slab !== null),
    notes: { plinth: note('plinth', texts), parapet: note('parapet', texts), road: note('road', texts) }
  };
}
const ccw = p => {
  const q = p.length > 3 && dist(p[0], p.at(-1)) < 1e-6 ? p.slice(0, -1) : p;
  return area(q) < 0 ? [...q].reverse() : q;
};
// Walls that run along a boundary give a whole strip of equal gaps; measure in the middle of the shared stretch.
function pair(o, e) {
  const r = sub(o[1], o[0]), s = sub(e[1], e[0]), k0 = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(k0) > 1e-9) {
    const w = sub(e[0], o[0]), t = (w[0] * s[1] - w[1] * s[0]) / k0, u = (w[0] * r[1] - w[1] * r[0]) / k0;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      const p = add(o[0], r, t);
      return { d: 0, a: p, b: p };
    }
  }
  const c = [o[0], o[1]].map(p => ({ p, q: nearest(p, ...e) })),
    all = [...c, ...e.map(q => ({ p: nearest(q, ...o), q }))].map(x => ({ d: dist(x.p, x.q), a: x.p, b: x.q }));
  const m = mid(...o), k = { a: m, b: nearest(m, ...e) };
  all.push({ ...k, d: dist(k.a, k.b) - 1e-6 });
  return all.reduce((r, x) => x.d < r.d ? x : r);
}

/** Which rooms can walk out of the building? Rooms are nodes, doors and stairs are links. */
export function wayOut(plan) {
  const next = new Map(),
    start = [],
    link = (a, b) => {
      for (const [x, y] of [[a, b], [b, a]])
        (next.get(x) ?? next.set(x, []).get(x)).push(y);
    };
  for (const f of plan.floors) for (const o of f.openings) if (o.type === 'door') {
    const r = o.joins.filter(x => typeof x === 'object');
    if (r.length === 2)
      link(...r); else if (r.length === 1 && f.level === 0 && o.joins.includes('outside'))
      start.push(r[0]);
  }
  plan.floors.forEach((f, i) => {
    const g = plan.floors[i + 1];
    if (g && f.flights.length)
      for (const a of f.rooms.filter(r => r.kind === 'stair'))
        for (const b of g.rooms.filter(r => r.kind === 'stair'))
          if (inside(a.at, b.poly) || inside(b.at, a.poly))
            link(a, b);
  });
  const steps = new Map(start.map(r => [r, null])), queue = [...start];
  while (queue.length) {
    const r = queue.shift();
    for (const n of next.get(r) ?? [])
      if (!steps.has(n)) {
        steps.set(n, r);
        queue.push(n);
      }
  }
  const lost = plan.floors.flatMap(f => f.rooms).filter(r => !steps.has(r) && r.kind !== 'shaft'), groups = [];
  const left = new Set(lost);
  for (const r of lost) {
    if (!left.delete(r))
      continue;
    const g = [r];
    for (const x of g)
      for (const n of next.get(x) ?? [])
        if (left.delete(n))
          g.push(n);
    groups.push(g);
  }
  // If the stairs below could not be read, a cut-off upper floor is unknown, not wrong.
  for (const g of groups)
    g.unsure = g[0].level > 0 && plan.floors.filter(f => f.level < g[0].level)
      .some(f => !f.flights.length || !f.rooms.some(r => r.kind === 'stair'));
  return { exits: start.length, groups, steps };
}

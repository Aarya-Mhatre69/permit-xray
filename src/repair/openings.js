// Doors and windows: slide them, widen them, cut new ones, and keep their labels and schedule in step.
import { add, centroid, dist, dot, edges, nearest, sub, unit } from '../geom.js';
import { cm, merge, near, nice, Sheet } from './patch.js';

const OPENING = /door|win|vent|glaz/i, WALL = /wall/i;
const layerOf = (entities, pattern, fallback) => entities.find(e => pattern.test(e.layer) && !/glaz|dir/i.test(e.layer))?.layer ?? fallback;
const LAYER = { door: [/door/i, 'A-DOOR'], window: [/win|vent/i, 'A-WINDOW'] };

/** An opening measured along its wall (s) and across it (c). */
export function frameOf(opening) {
  const u = unit(sub(opening.face.b, opening.face.a)), n = [-u[1], u[0]];
  const s = opening.poly.map(p => dot(p, u)), c = opening.poly.map(p => dot(p, n));
  return { u, n, s0: Math.min(...s), s1: Math.max(...s), c0: Math.min(...c), c1: Math.max(...c) };
}
const isFrame = (item, opening) => item.type === 'poly' && dist(centroid(item.pts), opening.at) < 0.02;

/** Door swings, leaves and glazing drawn beside an opening. Each belongs to the opening it touches. */
export function attachments(sheet, floor, opening) {
  const reach = (item, o) => Math.min(...item.pts.flatMap(p => edges(o.poly).map(([a, b]) => dist(p, nearest(p, a, b)))));
  return sheet.on(OPENING).filter(item => {
    if (floor.openings.some(o => isFrame(item, o))) return false;
    const [first] = floor.openings.map(o => ({ o, d: reach(item, o) })).sort((a, b) => a.d - b.d);
    return first?.o === opening && first.d < 0.05;
  });
}

/** Slide an opening along its own wall. */
export function slide(sheet, floor, opening, by) {
  const { u, n, s0, s1, c0, c1 } = frameOf(opening), step = p => add(p, u, by);
  const inWall = p => dot(p, n) > c0 - 0.01 && dot(p, n) < c1 + 0.01;
  const onJamb = p => near(dot(p, u), s0) || near(dot(p, u), s1);
  for (const item of sheet.on(WALL)) sheet.move(item, p => inWall(p) && onJamb(p) ? step(p) : p);
  for (const item of sheet.on(OPENING)) if (isFrame(item, opening)) sheet.move(item, step);
  for (const item of attachments(sheet, floor, opening)) sheet.move(item, step);
  const label = sheet.label(opening.label);
  if (label) sheet.move(label, step);
}

/** Make an opening wider on one side or both. A drawn swing grows with it. */
export function widen(entities, plan, opening, by, side) {
  const floor = plan.floors.find(f => f.level === opening.level), sheet = new Sheet(entities, floor);
  const { u, n, s0, s1, c0, c1 } = frameOf(opening);
  const left = { left: by, both: by / 2, right: 0 }[side], right = by - left, grow = (s1 - s0 + by) / (s1 - s0);
  const inWall = p => dot(p, n) > c0 - 0.01 && dot(p, n) < c1 + 0.01;
  const stretch = p => {
    if (!inWall(p)) return p;
    if (near(dot(p, u), s0)) return add(p, u, -left);
    return near(dot(p, u), s1) ? add(p, u, right) : p;
  };
  const swings = new Set(attachments(sheet, floor, opening));
  for (const item of [...sheet.on(WALL), ...sheet.on(OPENING)]) if (!swings.has(item)) sheet.move(item, stretch);
  for (const item of swings) {
    const across = item.pts.map(p => dot(p, n)), inside = across.every(c => c > c0 - 0.01 && c < c1 + 0.01);
    const face = Math.max(...across) - c1 > c0 - Math.min(...across) ? c1 : c0;
    sheet.move(item, p => {
      const along = s0 - left + (dot(p, u) - s0) * grow - dot(p, u), out = inside ? 0 : (dot(p, n) - face) * (grow - 1);
      return add(add(p, u, along), n, out);
    });
  }
  resize(entities, plan, sheet, opening, opening.w + by, opening.h ?? (opening.type === 'door' ? 2.1 : 1.2));
  const room = opening.joins.find(r => r.name && r.kind !== 'passage') ?? opening.joins.find(r => r.name);
  const name = opening === mainDoor(plan) ? 'main door' : `${room ? nice(room.name) + ' ' : ''}${opening.type}`;
  return merge(`Widen the ${name} by ${cm(by)}`, 1 + by * 3 + (side === 'both' ? 0 : 0.1), [sheet.done()], { level: opening.level });
}

export const mainDoor = plan => plan.floors[0].openings
  .filter(o => o.type === 'door' && o.joins.includes('outside'))
  .sort((a, b) => b.w - a.w)[0];

const size = (tag, w, h) => `${tag} ${w.toFixed(2)} X ${h.toFixed(2)}`;
const allOpenings = plan => plan.floors.flatMap(f => f.openings);

function freeTag(entities, plan, letter) {
  const used = new Set(allOpenings(plan).map(o => o.tag));
  const listed = tag => entities.some(e => e.type === 'text' && e.text.toUpperCase().trim().startsWith(tag + ' '));
  let n = 1;
  while (used.has(letter + n) || listed(letter + n)) n++;
  return letter + n;
}

/** Give an opening a new size. If others share its tag, it gets a tag of its own. */
export function resize(entities, plan, sheet, opening, w, h) {
  const row = entities.findIndex(e => e.type === 'text' && opening.tag && e.text.toUpperCase().trim().startsWith(opening.tag + ' '));
  const shared = allOpenings(plan).filter(o => o.tag === opening.tag).length > 1;
  if (row >= 0 && !shared) { sheet.text.push([row, size(opening.tag, w, h)]); return; }
  const tag = freeTag(entities, plan, opening.type === 'door' ? 'D' : 'W'), label = sheet.label(opening.label);
  if (label) sheet.text.push([label.index, tag]);
  else sheet.add(layerOf(entities, ...LAYER[opening.type]), 'text', [add(opening.at, [0, 0.3])], { text: tag });
  addToSchedule(entities, sheet, size(tag, w, h));
}

function addToSchedule(entities, sheet, text) {
  const rows = entities.filter(e => e.type === 'text' && /^[DWV]\d+[A-Z]?\s+[\d.]+\s*X/i.test(e.text));
  const last = rows.reduce((low, e) => !low || e.pts[0][1] < low.pts[0][1] ? e : low, null);
  const at = last ? add(last.pts[0], [0, -0.3]) : [0, 0];
  sheet.add(last?.layer ?? 'A-SCHEDULE', 'text', [at], { text, absolute: [at] });
}

/** Break one wall line or outline between s0 and s1. Returns false if no single piece spans the cut. */
function breakWall(sheet, u, n, c, s0, s1) {
  const at = s => add([u[0] * s, u[1] * s], n, c);
  const pieces = [...sheet.on(WALL).map(item => ({ item, layer: item.layer, type: item.type, pts: sheet.points(item), closed: sheet.closed.get(item.index) ?? item.entity.closed })),
    ...sheet.added.filter(e => WALL.test(e.layer)).map(entity => ({ entity, ...entity }))];
  for (const piece of pieces) {
    const { pts, closed } = piece, last = closed ? pts.length : pts.length - 1;
    for (let k = 0; k < last; k++) {
      const a = pts[k], b = pts[(k + 1) % pts.length], sa = dot(a, u), sb = dot(b, u);
      if (!near(dot(a, n), c) || !near(dot(b, n), c) || Math.min(sa, sb) > s0 - 0.02 || Math.max(sa, sb) < s1 + 0.02) continue;
      const [enter, leave] = sa < sb ? [at(s0), at(s1)] : [at(s1), at(s0)];
      const write = points => { if (piece.item) sheet.replace(piece.item, points, false); else Object.assign(piece.entity, { pts: points, closed: false }); };
      if (closed) write([leave, ...pts.slice(k + 1), ...pts.slice(0, k + 1), enter]);
      else { write([...pts.slice(0, k + 1), enter]); sheet.add(piece.layer, piece.type, [leave, ...pts.slice(k + 1)], { closed: false }); }
      return true;
    }
  }
  return false;
}

/** Places to cut a new opening between a room and its neighbour, or the outside if there is no neighbour. */
export function cutOpenings(entities, plan, floor, walls, { room, other = null, w, h, type, label }) {
  const out = [];
  for (const wall of walls) for (const x of wall.faces) for (const y of wall.faces) {
    if (x.room !== room || y.room !== other) continue;
    const u = unit(sub(x.b, x.a)), n = [-u[1], u[0]];
    if (dot(u, unit(sub(y.b, y.a))) > -0.999) continue;
    const lo = Math.max(dot(x.a, u), dot(y.b, u)) + 0.12, hi = Math.min(dot(x.b, u), dot(y.a, u)) - 0.12 - w;
    if (hi < lo - 1e-6) continue;
    for (const s0 of new Set([(lo + hi) / 2, lo, hi])) {
      const s1 = s0 + w, faces = [dot(x.a, n), dot(y.a, n)], sheet = new Sheet(entities, floor), at = (s, c) => add([u[0] * s, u[1] * s], n, c);
      if (!faces.every(c => breakWall(sheet, u, n, c, s0, s1))) continue;
      const layer = layerOf(entities, ...LAYER[type]);
      sheet.add(layer, 'poly', [at(s0, faces[0]), at(s1, faces[0]), at(s1, faces[1]), at(s0, faces[1])], { closed: true });
      const same = allOpenings(plan).find(o => o.type === type && o.tag && o.h && [o.w, o.listed].every(v => near(v ?? 0, w)) && near(o.h, h));
      const tag = same?.tag ?? freeTag(entities, plan, type === 'door' ? 'D' : 'V');
      sheet.add(layer, 'text', [at((s0 + s1) / 2, (faces[0] + faces[1]) / 2)], { text: tag });
      if (!same) addToSchedule(entities, sheet, size(tag, w, h));
      out.push(merge(label, 3, [sheet.done()], { level: floor.level }));
    }
  }
  return out;
}

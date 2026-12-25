// Finds walls as things that can be moved, and moves them.
import { add, dist, dot, edges, sub, unit } from '../geom.js';
import { attachments, frameOf, slide } from './openings.js';
import { cm, merge, near, nice, Sheet } from './patch.js';

export const JAMB = 0.05; // solid wall kept between an opening and the corner of a room

/** Two faces belong to one wall if they look away from each other across a wall's thickness. */
function backToBack(x, y) {
  const u = unit(sub(x.b, x.a)), n = [u[1], -u[0]];
  if (dot(u, unit(sub(y.b, y.a))) > -0.999) return false;
  const thickness = dot(sub(y.a, x.a), n);
  if (thickness < 0.04 || thickness > 0.42) return false;
  return Math.min(dist(x.a, x.b), dot(sub(y.a, x.a), u)) - Math.max(0, dot(sub(y.b, x.a), u)) > 0.02;
}

/** u runs along the wall and n across it. c0..c1 is its thickness, s0..s1 its length. */
export function wallsOf(floor) {
  const inner = floor.rooms.flatMap(room => edges(room.poly).map(([a, b]) => ({ a, b, room })));
  const outer = edges(floor.outline).map(([a, b]) => ({ a: b, b: a, room: null }));
  const left = new Set([...inner, ...outer].filter(face => dist(face.a, face.b) > 0.05)), walls = [];
  for (const first of left) {
    left.delete(first);
    const faces = [first];
    for (const x of faces) for (const y of left) if (backToBack(x, y)) { left.delete(y); faces.push(y); }
    if (faces.length < 2) continue;
    const u = unit(sub(first.b, first.a)), n = [-u[1], u[0]], c = faces.map(f => dot(f.a, n)), s = faces.flatMap(f => [dot(f.a, u), dot(f.b, u)]);
    walls.push({ level: floor.level, faces, u, n, c0: Math.min(...c), c1: Math.max(...c), s0: Math.min(...s), s1: Math.max(...s), outer: faces.some(f => !f.room) });
  }
  return walls;
}

/** The same outside wall on another floor. */
function linesUp(v, w) {
  if (!v.outer || !near(Math.abs(dot(v.u, w.u)), 1, 0.001)) return false;
  const sign = Math.sign(dot(v.n, w.n)), [c0, c1] = [v.c0 * sign, v.c1 * sign].sort((a, b) => a - b);
  return near(c0, w.c0, 0.02) && near(c1, w.c1, 0.02);
}

function moveOnFloor(entities, floor, wall, by) {
  const sheet = new Sheet(entities, floor), { u, n } = wall, d = dot(by, n), along = p => dot(p, u), across = p => dot(p, n), step = p => add(p, by);
  const onFace = p => wall.faces.some(f => near(across(p), across(f.a)) && along(p) > Math.min(along(f.a), along(f.b)) - 0.006 && along(p) < Math.max(along(f.a), along(f.b)) + 0.006);
  const within = p => across(p) > wall.c0 - 0.012 && across(p) < wall.c1 + 0.012 && along(p) > wall.s0 - 0.01 && along(p) < wall.s1 + 0.01;

  // Openings in the walls that meet this one step aside if it would run into them.
  let slid = 0;
  for (const o of floor.openings) {
    const f = frameOf(o);
    if (Math.abs(dot(f.u, n)) < 0.999 || along(o.at) < wall.s0 - 0.45 || along(o.at) > wall.s1 + 0.45) continue;
    const spans = o.poly.map(across), lo = Math.min(...spans), hi = Math.max(...spans);
    const ahead = d > 0 ? lo > wall.c1 - 0.01 : hi < wall.c0 + 0.01;
    const short = d > 0 ? wall.c1 + d + JAMB - lo : hi - (wall.c0 + d - JAMB);
    if (!ahead || short <= 0.001) continue;
    slide(sheet, floor, o, short * Math.sign(d) * Math.sign(dot(f.u, n)));
    slid++;
  }

  const riding = floor.openings.filter(o => o.poly.every(within)), carried = new Set(riding.flatMap(o => attachments(sheet, floor, o)));
  for (const item of sheet.on(/wall/i)) sheet.move(item, p => onFace(p) ? step(p) : p);
  for (const item of sheet.on(/door|win|vent|glaz/i)) if (carried.has(item) || item.pts.every(within)) sheet.move(item, step);
  for (const o of riding) { const label = sheet.label(o.label); if (label) sheet.move(label, step); }
  // A balcony hangs off its wall, so it travels with it.
  if (wall.outer) for (const item of sheet.on(/balcon/i)) if (item.pts.filter(p => near(across(p), wall.c0, 0.02) || near(across(p), wall.c1, 0.02)).length >= 2) sheet.move(item, step);
  return { part: sheet.done(), slid };
}

/** Slide a wall by d along its normal. An outside wall moves on every floor it lines up with. */
export function moveWall(entities, plan, wall, d, label) {
  const by = [wall.n[0] * d, wall.n[1] * d], targets = wall.outer ? plan.floors.flatMap(f => wallsOf(f).filter(v => linesUp(v, wall))) : [wall];
  const moved = targets.map(target => moveOnFloor(entities, plan.floors.find(f => f.level === target.level), target, by)), slid = moved.reduce((sum, m) => sum + m.slid, 0);
  if (!label) {
    const names = [...new Set(wall.faces.filter(f => f.room).map(f => nice(f.room.name)))].slice(0, 2).join(' / ');
    const outside = wall.faces.find(f => !f.room), out = outside && near(dot(outside.a, wall.n), wall.c1, 0.02) ? 1 : -1;
    label = wall.outer ? `Move the outside wall at ${names} ${d * out > 0 ? 'out' : 'in'} by ${cm(Math.abs(d))}` : `Move the wall between ${names.replace(' / ', ' and ')} by ${cm(Math.abs(d))}`;
  }
  if (slid) label += `, sliding ${slid === 1 ? 'an opening' : `${slid} openings`} along`;
  return merge(label, 2 + slid * 0.5 + Math.abs(d) * (wall.s1 - wall.s0) * targets.length * 4, moved.map(m => m.part), { level: wall.level });
}

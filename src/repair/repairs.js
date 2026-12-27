// Ways to repair each kind of finding. These are only proposals: the solver keeps the ones that really work.
import { add, centroid, cross, dist, dot, edges, inside, mid, sub, unit } from '../geom.js';
import { cutOpenings, mainDoor, resize, widen } from './openings.js';
import { cm, merge, near, nice, Sheet } from './patch.js';
import { moveWall, wallsOf } from './walls.js';

const SIDES = ['both', 'left', 'right'], roundUp = x => Math.ceil(x * 100 - 0.01) / 100;

const REPAIRS = {
  margins({ entities, plan, finding }) {
    const { edge, a: at, need } = finding.geo, inward = unit([-(edge[1][1] - edge[0][1]), edge[1][0] - edge[0][0]]), out = [];
    const touches = f => edges(f.outline).some(([p, q]) => Math.abs(cross(unit(sub(q, p)), sub(at, p))) < 0.02);
    for (const wall of wallsOf(plan.floors.find(touches) ?? plan.floors[0])) {
      const facing = dot(wall.n, inward), c = dot(at, wall.n);
      if (!wall.outer || Math.abs(facing) < 0.9 || c < wall.c0 - 0.03 || c > wall.c1 + 0.03) continue;
      const move = roundUp((need - finding.gap) / Math.abs(facing));
      for (const extra of [0, 0.02]) out.push(moveWall(entities, plan, wall, Math.sign(facing) * (move + extra), `Move the outside wall in by ${cm(move + extra)}`));
    }
    return out;
  },
  wetRoom({ entities, plan, floor, room, finding, rules }) {
    const { w, l, area } = rules[finding.rule], out = [];
    for (const wall of wallsOf(floor)) {
      const face = wall.faces.find(f => f.room === room);
      if (!face || wall.outer) continue;
      const u = unit(sub(face.b, face.a)), n = [-u[1], u[0]], depth = Math.max(...room.poly.map(p => dot(sub(p, face.a), n)));
      const goals = new Set([w, l, area && area / dist(face.a, face.b)].filter(goal => goal > depth + 0.004));
      for (const goal of goals) { const by = roundUp(goal - depth); out.push(moveWall(entities, plan, wall, -Math.sign(dot(n, wall.n)) * by, `Widen ${nice(room.name)} by ${cm(by)}`)); }
    }
    return out;
  },
  light({ entities, plan, floor, room, finding }) {
    const windows = floor.openings.filter(o => finding.geo.openings?.includes(o.id) && o.h);
    if (windows.length) return windows.flatMap(o => { const by = Math.ceil(finding.short / o.h * 20 - 1e-6) / 20; return SIDES.map(side => widen(entities, plan, o, by, side)); });
    return cutOpenings(entities, plan, floor, wallsOf(floor), { room, w: roundUp(Math.max(0.9, finding.short / 1.35)), h: 1.35, type: 'window', label: `Add a window to ${nice(room.name)}` });
  },
  wetVent: ({ entities, plan, floor, room }) => cutOpenings(entities, plan, floor, wallsOf(floor), { room, w: 0.6, h: 0.6, type: 'window', label: `Add a vent to ${nice(room.name)}` }),
  way({ entities, plan, floor, finding }) {
    const cutOff = new Set([finding.geo.room, ...finding.geo.also ?? []]), walls = wallsOf(floor), out = [];
    // Prefer a door from a passage, and never lead people through a bathroom if there is another way.
    const awkward = kind => kind === 'passage' ? 0 : ['habitable', 'kitchen', 'stair'].includes(kind) ? 3 : 8, wet = kind => ['bath', 'wc', 'bathwc'].includes(kind);
    for (const room of floor.rooms.filter(r => cutOff.has(r.id))) for (const other of floor.rooms.filter(r => !cutOff.has(r.id) && r.kind !== 'shaft'))
      for (const patch of cutOpenings(entities, plan, floor, walls, { room, other, w: 0.9, h: 2.1, type: 'door', label: `Add a door from ${nice(other.name)} to ${nice(room.name)}` }))
        out.push({ ...patch, cost: patch.cost + awkward(other.kind) + (wet(room.kind) ? 4 : 0) });
    return out;
  },
  door({ entities, plan, floor, finding, rules }) {
    const door = floor.openings.find(o => o.id === finding.geo.id), { min, h: least } = rules[finding.rule];
    if (!door) return [];
    if (door.w < min - 0.004) return SIDES.map(side => widen(entities, plan, door, roundUp(min - door.w), side));
    if (!least || !door.h || door.h >= least) return [];
    const sheet = new Sheet(entities, floor);
    resize(entities, plan, sheet, door, door.w, 2.1);
    return [merge(`Make the ${door === mainDoor(plan) ? 'main ' : ''}door 2.10 m high`, 1, [sheet.done()], { level: floor.level })];
  },
  stairWidth({ entities, floor, rules }) {
    const sheet = new Sheet(entities, floor), room = floor.rooms.find(r => inside(floor.flights[0].at, r.poly)), { min } = rules.stairWidth;
    if (!room) return [];
    for (const flight of floor.flights) {
      const short = min - flight.width, n = [-flight.u[1], flight.u[0]], across = poly => poly.map(p => dot(p, n));
      if (short <= 0) continue;
      const lo = Math.min(...across(flight.poly)), hi = Math.max(...across(flight.poly));
      // Grow away from the nearer wall.
      const grow = lo - Math.min(...across(room.poly)) < Math.max(...across(room.poly)) - hi ? 1 : -1, edge = grow > 0 ? hi : lo;
      for (const item of sheet.on(/stair/i)) if (!/dir|arrow/i.test(item.layer) && inside(mid(item.pts[0], item.pts[item.pts.length >> 1]), flight.poly)) sheet.move(item, p => near(dot(p, n), edge) ? add(p, n, grow * short) : p);
    }
    return [merge(`Widen the stairs to ${cm(min)}`, 2, [sheet.done()], { level: floor.level })];
  },
  riser({ entities, floor, rules }) {
    const sheet = new Sheet(entities, floor), have = floor.flights.reduce((sum, f) => sum + f.risers, 0), extra = Math.ceil(floor.h / rules.riser.max - 1e-6) - have;
    if (extra < 1) return [];
    for (const [i, flight] of floor.flights.entries()) {
      const count = Math.floor(extra / floor.flights.length) + (i < extra % floor.flights.length ? 1 : 0);
      if (!count) continue;
      // Both flights grow towards the landing they share.
      const out = floor.flights[0].u, n = [-out[1], out[0]], along = flight.poly.map(p => dot(p, out)), across = flight.poly.map(p => dot(p, n)), end = Math.max(...along), step = flight.treads[0];
      const outline = sheet.on(/stair/i).find(item => item.type === 'poly' && dist(centroid(item.pts), flight.at) < 0.01);
      if (!outline) return [];
      const at = (s, c) => add([out[0] * s, out[1] * s], n, c);
      sheet.move(outline, p => near(dot(p, out), end) ? add(p, out, step * count) : p);
      for (let k = 0; k < count; k++) sheet.add(outline.layer, 'line', [at(end + step * k, Math.min(...across)), at(end + step * k, Math.max(...across))]);
    }
    return [merge(`Add ${extra} step${extra > 1 ? 's' : ''} so the stairs climb more gently`, 2 + extra, [sheet.done()], { level: floor.level })];
  },

tread({ entities, floor, rules }) {
    const sheet = new Sheet(entities, floor), target = rules.tread.min, out = floor.flights[0].u;
    let changed = false;
    for (const flight of floor.flights) {
      const steps = flight.treads.length, have = flight.treads.reduce((sum, t) => sum + t, 0);
      const short = flight.treads.some(t => t < target - 0.004);
      if (!short || !steps) continue;
      const along = flight.poly.map(p => dot(p, out)), start = Math.min(...along), end = Math.max(...along);
      const len = end - start, need = steps * target, by = roundUp(need - len);
      if (by <= 0) continue;
      const scale = (len + by) / len;
      const move = p => {
        const s = dot(p, out);
        return s > start + 0.004 ? add(p, out, (s - start) * (scale - 1)) : p;
      };
      for (const item of sheet.on(/stair/i)) {
        if (!/dir|arrow/i.test(item.layer) && inside(mid(item.pts[0], item.pts[item.pts.length >> 1]), flight.poly)) {
          sheet.move(item, move);
        }
      }
      changed = true;
    }
    if (!changed) return [];
    return [merge(`Deepen the stair steps to ${cm(target)}`, 2, [sheet.done()], { level: floor.level })];
  },

  parapet({ entities, finding, rules }) {
    const to = finding.high ? rules.parapet.max : rules.parapet.min;
    return note(entities, /PARAPET/, to, `${finding.high ? 'Lower' : 'Raise'} the roof parapet to ${to.toFixed(2)} m`);
  },
  plinth: ({ entities, rules }) => note(entities, /PLINTH/, rules.plinth.min, `Raise the plinth to ${rules.plinth.min.toFixed(2)} m`),
  height({ entities, floor, room, finding, rules }) {
    const to = finding.high ? rules[finding.rule].max : rules[finding.rule].min, verb = finding.high ? 'Lower' : 'Raise';
    if (room.height) return note(entities, /^\s*HT\b/, to, `${verb} the ${nice(room.name).toLowerCase()} ceiling to ${to.toFixed(2)} m`, e => inside(add(e.pts[0], floor.shift), room.poly));
    return note(entities, /CLEAR HEIGHT/, to, `Set the clear height to ${to.toFixed(2)} m`, e => !floor.frame || inside(e.pts[0], floor.frame));
  },
  balconyWidth: ({ entities, floor, finding, rules }) => reshapeBalcony(entities, floor, finding.geo.poly, finding.geo.span, finding.high ? rules.balconyWidth.max : rules.balconyWidth.min),
  balconyMargin({ entities, floor, finding }) {
    const { a, b, need } = finding.geo, out = unit(sub(b, a)), balcony = floor.balconies.find(p => p.some(q => near(dot(q, out), dot(a, out), 0.01)));
    if (!balcony) return [];
    const depth = balcony.map(p => dot(p, out)), now = Math.max(...depth) - Math.min(...depth), start = centroid(balcony), to = Math.floor((now - (need - dist(a, b))) * 100 + 0.01) / 100;
    return to > 0 ? reshapeBalcony(entities, floor, balcony, { a: start, b: add(start, out, now) }, to) : [];
  },
};
Object.assign(REPAIRS, { bath: REPAIRS.wetRoom, wc: REPAIRS.wetRoom, bathwc: REPAIRS.wetRoom, exitDoor: REPAIRS.door, wetDoor: REPAIRS.door });

function reshapeBalcony(entities, floor, poly, span, to) {
  const sheet = new Sheet(entities, floor), out = unit(sub(span.b, span.a)), by = to - dist(span.a, span.b), far = Math.max(...poly.map(p => dot(p, out)));
  for (const item of sheet.on(/balcon/i)) if (dist(centroid(item.pts), centroid(poly)) < 0.01) sheet.move(item, p => near(dot(p, out), far) ? add(p, out, by) : p);
  return [merge(`Make the balcony ${cm(Math.abs(by))} ${by > 0 ? 'deeper' : 'shallower'}`, 1.5, [sheet.done()], { level: floor.level })];
}

/** Change the number in a written note, in metres. */
function note(entities, pattern, value, label, where = () => true) {
  const i = entities.findIndex(e => e.type === 'text' && pattern.test(e.text.toUpperCase()) && where(e));
  if (i < 0) return [];
  const { text } = entities[i], start = pattern.exec(text.toUpperCase()).index;
  const changed = text.slice(0, start) + text.slice(start).replace(/([\d.]+)(\s*(?:MM|CM|M)\b)?/i, value.toFixed(2));
  return [merge(label, 1, [{ set: [], text: [[i, changed]], add: [] }])];
}

/** Proposals for one finding, cheapest first. */
export function repairs(entities, plan, finding, rules) {
  const kind = /eight$/.test(finding.rule) ? 'height' : finding.rule, propose = REPAIRS[kind];
  if (!propose) return [];
  const floor = plan.floors.find(f => f.level === finding.level) ?? plan.floors[0], room = plan.floors.flatMap(f => f.rooms).find(r => r.id === finding.geo?.room);
  if (!room && ['height', 'light', 'wetVent', 'bath', 'wc', 'bathwc'].includes(kind)) return [];
  return propose({ entities, plan, floor, room, finding, rules }).sort((a, b) => a.cost - b.cost);
}

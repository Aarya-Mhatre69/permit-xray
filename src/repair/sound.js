// The one safety check for every edit, whether the search or a person made it.
// The regulations do not cover these, but any builder would refuse them.
// A flaw the drawing already had is tolerated, as long as the edit does not make it worse.
import { dist, dot, edges, inside, sub, unit } from '../geom.js';
import { frameOf } from './openings.js';
import { nice } from './patch.js';
import { JAMB } from './walls.js';

const FLOOR_AT_STAIR_DOOR = 0.75, SLACK = 0.005;
const range = (poly, axis) => { const v = poly.map(p => dot(p, axis)); return [Math.min(...v), Math.max(...v)]; };
const shrunk = (poly, at) => poly.map(p => [p[0] + (at[0] - p[0]) * 0.02, p[1] + (at[1] - p[1]) * 0.02]);
const joins = o => o.joins.map(j => j.name ?? j).sort().join('|');

/** Least solid wall between an opening and the ends of the rooms it opens into. Negative if it runs into a wall. */
export function jambRoom(floor, opening) {
  const { u, n, s0, s1, c0, c1 } = frameOf(opening);
  const spaces = opening.joins.map(j => j.poly ?? (j === 'outside' || j === 'balcony' ? floor.outline : null)).filter(Boolean);
  return Math.min(Infinity, ...spaces.map(poly => Math.max(-1, ...edges(poly)
    .filter(([a, b]) => Math.abs(dot(unit(sub(b, a)), u)) > 0.999 && dot(a, n) > c0 - 0.02 && dot(a, n) < c1 + 0.02)
    .map(edge => { const [lo, hi] = range(edge, u); return Math.min(s0 - lo, hi - s1); }))));
}

/** Clear floor in front of a door before the first stair flight. */
export function stairClearance(floor, door) {
  const { u, n, s0, s1, c0, c1 } = frameOf(door), stair = door.joins.find(j => j.kind === 'stair');
  if (door.type !== 'door' || !stair) return Infinity;
  const side = dot(stair.at, n) > c1 ? 1 : -1;
  return Math.min(Infinity, ...floor.flights.filter(f => { const [lo, hi] = range(f.poly, u); return Math.min(hi, s1) - Math.max(lo, s0) > 0.05; })
    .map(f => { const [lo, hi] = range(f.poly, n); return side > 0 ? lo - c1 : c0 - hi; }));
}

function openingFlaw(before, after) {
  const matched = new Map();
  for (const old of before.openings) {
    const now = after.openings.filter(o => !matched.has(o) && o.type === old.type && dist(o.at, old.at) < 1.2 && joins(o) === joins(old)).sort((a, b) => dist(a.at, old.at) - dist(b.at, old.at))[0];
    if (!now) return 'a door or window would be blocked';
    matched.set(now, old);
  }
  for (const [i, o] of after.openings.entries()) {
    const old = matched.get(o), worse = (measure, least) => measure(after, o) < Math.min(least, old ? measure(before, old) : Infinity) - SLACK;
    if (worse(jambRoom, JAMB)) return `a ${o.type} would run into a wall`;
    if (worse(stairClearance, FLOOR_AT_STAIR_DOOR)) return 'a door would open straight onto the stairs';
    if (after.openings.slice(i + 1).some(q => dist(o.at, q.at) < 0.1 || shrunk(o.poly, o.at).some(p => inside(p, q.poly)) || shrunk(q.poly, q.at).some(p => inside(p, o.poly)))) return 'two openings would overlap';
  }
  return null;
}

function roomFlaw(before, after) {
  if (after.rooms.length !== before.rooms.length) return 'a room would be lost';
  for (const [i, old] of before.rooms.entries()) {
    const now = after.rooms[i];
    if (now.name !== old.name) return 'a room would be lost';
    const was = old.widths[0]?.d ?? 0, is = now.widths[0]?.d ?? 0;
    if (is < was - 0.01 && is < Math.max(0.75, was * 0.75)) return `${nice(old.name)} would become too narrow`;
    if (now.area < old.area * 0.7) return `${nice(old.name)} would lose too much floor`;
  }
  return null;
}

/** Space left past the end of the flights, where people turn. */
const landing = floor => {
  const [first] = floor.flights, room = first && floor.rooms.find(r => inside(first.at, r.poly));
  return room && floor.flights.length > 1 ? range(room.poly, first.u)[1] - Math.max(...floor.flights.map(f => range(f.poly, first.u)[1])) - first.width : Infinity;
};
function stairFlaw(before, after) {
  for (const [i, flight] of after.flights.entries()) {
    const room = after.rooms.find(r => inside(flight.at, r.poly)), poly = shrunk(flight.poly, flight.at);
    if (!room || poly.some(p => !inside(p, room.poly))) return 'the stairs would not fit';
    if (after.flights.slice(i + 1).some(other => poly.some(p => inside(p, other.poly)))) return 'the stair flights would overlap';
  }
  return landing(after) < Math.min(0, landing(before)) - 0.01 ? 'the stair landing would be too short' : null;
}

/** Returns a reason to refuse the edit, or null if it is sound. */
export function unsound(before, after) {
  for (const [i, floor] of before.floors.entries()) {
    const now = after.floors[i];
    const flaw = now ? roomFlaw(floor, now) ?? openingFlaw(floor, now) ?? stairFlaw(floor, now) : 'a floor would be lost';
    if (flaw) return flaw;
  }
  return null;
}

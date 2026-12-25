// An edit is a patch: plain data that can be sent to a worker, replayed part-way, undone and saved.
//
//   { label, cost, level, set: [[entity index, points, closed?]], text: [[entity index, text]], add: [entities] }
import { add, inside, sub } from '../geom.js';

export const cm = x => `${Math.round(x * 100)} cm`;
export const near = (a, b, tolerance = 0.006) => Math.abs(a - b) < tolerance;
export const nice = name => name.charAt(0) + name.slice(1).toLowerCase().replace(/\bwc\b/g, 'WC');

/** t runs from 0 to 1. Points slide into place; new objects and text only appear at the end. */
export function applyPatch(entities, patch, t = 1) {
  const out = entities.slice();
  for (const [i, points, closed] of patch.set) {
    const from = out[i].pts;
    if (t >= 1) out[i] = { ...out[i], pts: points, closed: closed ?? out[i].closed };
    else if (from.length === points.length) out[i] = { ...out[i], pts: from.map((p, k) => add(p, sub(points[k], p), t)) };
  }
  if (t < 1) return out;
  for (const [i, text] of patch.text) out[i] = { ...out[i], text };
  return [...out, ...patch.add];
}

export function merge(label, cost, parts, more = {}) {
  const all = key => parts.flatMap(part => part[key]);
  return { label, cost, set: all('set'), text: all('text'), add: all('add'), ...more };
}

/** One floor of the drawing, moved into building coordinates so floors line up. Collects changes to it. */
export class Sheet {
  constructor(entities, floor) {
    this.shift = floor.shift;
    this.changed = new Map();
    this.closed = new Map();
    this.text = [];
    this.added = [];
    this.items = [];
    entities.forEach((entity, index) => {
      const start = entity.pts[0];
      if (!start || (floor.frame && !inside(start, floor.frame))) return;
      this.items.push({ index, entity, layer: entity.layer, type: entity.type, pts: entity.pts.map(p => add(p, this.shift)) });
    });
  }
  points(item) { return this.changed.get(item.index) ?? item.pts; }
  on(layer) { return this.items.filter(item => item.type !== 'text' && layer.test(item.layer)); }
  label(at) { return at && this.items.find(item => item.type === 'text' && near(item.pts[0][0], at[0], 1e-6) && near(item.pts[0][1], at[1], 1e-6)); }

  /** fn returns a new position for a point, or nothing to leave it alone. */
  move(item, fn) {
    const before = this.points(item), after = before.map(p => fn(p) ?? p);
    if (after.some((p, k) => p !== before[k])) this.changed.set(item.index, after);
  }
  replace(item, points, closed) { this.changed.set(item.index, points); this.closed.set(item.index, closed); }
  add(layer, type, pts, more = {}) { this.added.push({ type, layer, pts, ...more }); }
  done() {
    const back = pts => pts.map(p => sub(p, this.shift));
    return {
      set: [...this.changed].map(([i, pts]) => this.closed.has(i) ? [i, back(pts), this.closed.get(i)] : [i, back(pts)]),
      text: this.text,
      add: this.added.map(entity => ({ ...entity, pts: entity.absolute ?? back(entity.pts), absolute: undefined })),
    };
  }
}

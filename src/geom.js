export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1], cross = (a, b) => a[0] * b[1] - a[1] * b[0];
export const len = a => Math.hypot(a[0], a[1]),
  dist = (a, b) => len(sub(a, b)),
  mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
export const unit = a => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};
export const edges = p => p.map((a, i) => [a, p[(i + 1) % p.length]]);
export const area = p => edges(p).reduce((s, [a, b]) => s + cross(a, b), 0) / 2;
export const perimeter = p => edges(p).reduce((s, [a, b]) => s + dist(a, b), 0);
export const centroid = p => {
  const A = area(p);
  let x = 0, y = 0;
  const o = p[0];
  for (const [a0, b0] of edges(p)) {
    const a = sub(a0, o), b = sub(b0, o), c = cross(a, b);
    x += (a[0] + b[0]) * c;
    y += (a[1] + b[1]) * c;
  }
  return Math.abs(A) < 1e-9 ? p[0] : [o[0] + x / (6 * A), o[1] + y / (6 * A)];
};
export const inside = (q, p) => {
  let r = false;
  for (const [a, b] of edges(p))
    if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) + a[0])
      r = !r;
  return r;
};
export const nearest = (q, a, b) => {
  const d = sub(b, a), l = dot(d, d);
  return add(a, d, l ? Math.max(0, Math.min(1, dot(sub(q, a), d) / l)) : 0);
};
export const onEdge = (q, p, eps = 0.006) => edges(p).some(([a, b]) => dist(q, nearest(q, a, b)) < eps);

/** Shortest gap between segment ab and segment cd, with the two points it is measured between. */
export function gap([a, b], [c, d]) {
  return [[a, nearest(a, c, d)], [b, nearest(b, c, d)], [nearest(c, a, b), c], [nearest(d, a, b), d]]
    .map(([p, q]) => ({ d: dist(p, q), a: p, b: q })).reduce((m, x) => x.d < m.d ? x : m);
}
export function simplify(p) {
  let q = p.filter((a, i) => dist(a, p[(i + 1) % p.length]) > 1e-6), again = true;
  while (again && q.length > 3) {
    again = false;
    for (let i = 0; i < q.length; i++) {
      const a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length];
      if (Math.abs(cross(unit(sub(b, a)), unit(sub(c, b)))) < 0.004 && dot(sub(b, a), sub(c, b)) > 0) {
        q.splice(i, 1);
        again = true;
        break;
      }
    }
  }
  return q;
}
/** Clear distances between facing walls of a counter-clockwise room, smallest first. */
export function widths(p) {
  const E = edges(p), out = [];
  for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
    const [a, b] = E[i], [c, d] = E[j], u = unit(sub(b, a)), v = unit(sub(d, c));
    if (dot(u, v) > -0.999) continue;
    const n = [-u[1], u[0]], w = dot(sub(c, a), n);
    if (w < 0.02) continue;
    const s0 = Math.max(0, dot(sub(d, a), u)), s1 = Math.min(dist(a, b), dot(sub(c, a), u));
    if (s1 - s0 < 0.05) continue;
    const s = add(a, u, (s0 + s1) / 2), t = add(s, n, w);
    if ([0.1, 0.3, 0.5, 0.7, 0.9].every(k => inside(add(s, n, w * k), p))) out.push({ d: w, a: s, b: t });
  }
  return out.sort((x, y) => x.d - y.d);
}
/** Does a w x h rectangle fit in the room? Exact for right-angled rooms. */
export function fits(p, w, h, tol = 0.005) {
  const [a, b] = edges(p).reduce((m, e) => dist(...e) > dist(...m) ? e : m), u = unit(sub(b, a)), n = [-u[1], u[0]];
  const q = p.map(z => [dot(sub(z, a), u), dot(sub(z, a), n)]);
  for (const [W, H] of [[w - tol, h - tol], [h - tol, w - tol]])
    for (const x of q.flatMap(z => [z[0], z[0] - W])) for (const y of q.flatMap(z => [z[1], z[1] - H])) {
      const i = 0.001, box = [[x + i, y + i], [x + W - i, y + i], [x + W - i, y + H - i], [x + i, y + H - i]];
      if (!box.every(z => inside(z, q))) continue;
      if (q.some(z => z[0] > x + i && z[0] < x + W - i && z[1] > y + i && z[1] < y + H - i)) continue;
      const bites = edges(q).some(([c, d]) => {
        let t0 = 0, t1 = 1;
        const D = sub(d, c);
        for (const [k, lo, hi] of [[0, x + i, x + W - i], [1, y + i, y + H - i]]) {
          if (Math.abs(D[k]) < 1e-9) {
            if (c[k] <= lo || c[k] >= hi) return false;
            continue;
          }
          const r = [(lo - c[k]) / D[k], (hi - c[k]) / D[k]].sort((m, o) => m - o);
          t0 = Math.max(t0, r[0]);
          t1 = Math.min(t1, r[1]);
        }
        return t0 < t1 - 1e-9;
      });
      if (!bites) return true;
    }
  return false;
}

/** Turns loose line work into a planar graph and walks its faces.
 *  Returns the enclosed faces (counter-clockwise), the outer outlines, and how many small gaps were bridged. */
export function facesOf(segs, eps = 0.004, heal = 0.05) {
  const S = segs.filter(s => dist(...s) > eps), cuts = S.map(() => [0, 1]);
  const order = S.map((s, i) => ({
    i,
    lo: Math.min(s[0][0], s[1][0]) - eps,
    hi: Math.max(s[0][0], s[1][0]) + eps,
    y0: Math.min(s[0][1], s[1][1]) - eps,
    y1: Math.max(s[0][1], s[1][1]) + eps
  }))
    .sort((a, b) => a.lo - b.lo);
  for (let m = 0; m < order.length; m++) for (let n = m + 1; n < order.length && order[n].lo <= order[m].hi; n++) {
    const M = order[m], N = order[n];
    if (M.y0 > N.y1 || N.y0 > M.y1) continue;
    const [a, b] = S[M.i], [c, d] = S[N.i], r = sub(b, a), s = sub(d, c), k = cross(r, s);
    for (const [q, seg, i] of [[c, S[M.i], M.i], [d, S[M.i], M.i], [a, S[N.i], N.i], [b, S[N.i], N.i]]) {
      const z = nearest(q, ...seg);
      if (dist(z, q) < eps) cuts[i].push(dist(z, seg[0]) / dist(...seg));
    }
    if (Math.abs(k) > 1e-12) {
      const t = cross(sub(c, a), s) / k, u = cross(sub(c, a), r) / k;
      if (t > 0 && t < 1 && u > 0 && u < 1) {
        cuts[M.i].push(t);
        cuts[N.i].push(u);
      }
    }
  }
  const P = [], cell = new Map(), key = (x, y) => x + ',' + y, C = eps * 2;
  const node = p => {
    const x = Math.floor(p[0] / C), y = Math.floor(p[1] / C);
    for (let i = -1; i < 2; i++)
      for (let j = -1; j < 2; j++)
        for (const n of cell.get(key(x + i, y + j)) ?? [])
          if (dist(P[n], p) < eps)
            return n;
    P.push(p);
    const k = key(x, y);
    cell.has(k) ? cell.get(k).push(P.length - 1) : cell.set(k, [P.length - 1]);
    return P.length - 1;
  };
  const adj = [], link = (a, b) => {
    if (a !== b) {
      (adj[a] ??= new Set()).add(b);
      (adj[b] ??= new Set()).add(a);
    }
  };
  S.forEach(([a, b], i) => {
    const t = cuts[i].sort((x, y) => x - y), d = sub(b, a);
    let last = node(a);
    for (const u of t) {
      const n = node(add(a, d, u));
      link(last, n);
      last = n;
    }
  });
  const loose = P.map((_, i) => i).filter(i => adj[i]?.size === 1);
  let healed = 0;
  for (const i of loose) {
    if (adj[i].size !== 1) continue;
    const j = loose.filter(o => o !== i && adj[o].size === 1 && !adj[i].has(o) && dist(P[i], P[o]) < heal)
      .sort((x, y) => dist(P[i], P[x]) - dist(P[i], P[y]))[0];
    if (j !== undefined) {
      link(i, j);
      healed++;
    }
  }
  const stack = P.map((_, i) => i).filter(i => adj[i]?.size === 1);
  while (stack.length) {
    const i = stack.pop();
    if (adj[i].size !== 1)
      continue;
    const [j] = adj[i];
    adj[i].clear();
    adj[j].delete(i);
    if (adj[j].size === 1)
      stack.push(j);
  }
  const ring = P.map((p, i) => [...(adj[i] ?? [])].sort((a, b) => Math.atan2(P[a][1] - p[1], P[a][0] - p[0]) - Math.atan2(P[b][1] - p[1], P[b][0] - p[0])));
  const seen = new Set(), faces = [], outers = [];
  for (let u = 0; u < P.length; u++) for (const v of ring[u]) {
    if (seen.has(u + '>' + v)) continue;
    const loop = [];
    let a = u, b = v;
    while (!seen.has(a + '>' + b)) {
      seen.add(a + '>' + b);
      loop.push(P[a]);
      const r = ring[b], c = r[(r.indexOf(a) + r.length - 1) % r.length];
      a = b;
      b = c;
    }
    const A = area(loop);
    if (A > 1e-4)
      faces.push(simplify(loop)); else if (A < -1e-4)
      outers.push(simplify(loop.reverse()));
  }
  return { faces, outers, healed };
}

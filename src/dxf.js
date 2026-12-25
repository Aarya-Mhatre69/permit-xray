// Reads the text form of DXF. Returns plain entities in metres.
const UNIT = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1 };
export class PlanError extends Error { }

/** Curves become short straight pieces, at most about 1 mm off. */
function arc(cx, cy, r, a0, a1) {
  const n = Math.min(720, Math.max(2, Math.ceil(Math.abs(a1 - a0) / 0.06)));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = a0 + (a1 - a0) * i / n;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  });
}
function unbulge(pts, bulges, closed) {
  const out = [];
  pts.forEach((p, i) => {
    out.push(p);
    const q = pts[i + 1] ?? (closed ? pts[0] : null), b = bulges[i];
    if (!b || !q)
      return;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!d)
      return;
    const h = d * (1 - b * b) / (4 * b),
      cx = (p[0] + q[0]) / 2 - (q[1] - p[1]) / d * h,
      cy = (p[1] + q[1]) / 2 + (q[0] - p[0]) / d * h,
      a = Math.atan2(p[1] - cy, p[0] - cx);
    out.push(...arc(cx, cy, Math.hypot(p[0] - cx, p[1] - cy), a, a + 4 * Math.atan(b)).slice(1, -1));
  });
  return out;
}

export function parseDxf(text) {
  if (text.startsWith('AutoCAD Binary DXF'))
    throw new PlanError('This is a binary DXF. Save it again as an ASCII (text) DXF.');
  if (/^AC10\d\d/.test(text)) throw new PlanError('This is a DWG file. In your CAD program, use Save As and choose DXF.');
  const raw = text.split(/\r\n|\r|\n/), pairs = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const code = Number(raw[i].trim());
    if (!Number.isInteger(code)) throw new PlanError(`This does not look like a DXF file (line ${i + 1}).`);
    pairs.push([code, raw[i + 1].trim()]);
  }
  let units = null;
  const blocks = new Map(), top = [], skipped = [];
  let section = '', block = null;
  for (let i = 0; i < pairs.length;) {
    const [c, v] = pairs[i];
    if (c === 9 && v === '$INSUNITS') {
      units = Number(pairs[i + 1]?.[1]);
      i += 2;
      continue;
    }
    if (c !== 0) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < pairs.length && pairs[j][0] !== 0) j++;
    const body = pairs.slice(i + 1, j);
    i = j;
    const get = k => body.find(p => p[0] === k)?.[1],
      num = (k, d = 0) => {
        const n = Number(get(k));
        return get(k) !== undefined && Number.isFinite(n) ? n : d;
      };
    if (v === 'SECTION') {
      section = get(2);
      // header variables sit inside the SECTION record
      const u = body.findIndex(p => p[0] === 9 && p[1] === '$INSUNITS');
      if (u >= 0) units = Number(body[u + 1]?.[1]);
      continue;
    }
    if (v === 'ENDSEC') {
      section = '';
      continue;
    }
    if (v === 'BLOCK') {
      block = { base: [num(10), num(20)], items: [] };
      blocks.set(get(2), block);
      continue;
    }
    if (v === 'ENDBLK') {
      block = null;
      continue;
    }
    const out = section === 'ENTITIES' ? top : section === 'BLOCKS' && block ? block.items : null;
    if (!out) continue;
    const layer = get(8) ?? '0';
    if (num(230, 1) < 0 && v !== 'LINE' && v !== 'POINT') {
      skipped.push({ type: `mirrored ${v}`, layer });
      continue;
    }
    if (v === 'LINE') out.push({ type: 'line', layer, pts: [[num(10), num(20)], [num(11), num(21)]] });
    else if (v === 'LWPOLYLINE') {
      const pts = [], bulges = [];
      for (const [k, x] of body) {
        if (k === 10)
          pts.push([Number(x), 0]);
        else if (k === 20 && pts.length)
          pts.at(-1)[1] = Number(x); else if (k === 42)
          bulges[pts.length - 1] = Number(x);
      }
      out.push({ type: 'poly', layer, pts: unbulge(pts, bulges, num(70) & 1), closed: !!(num(70) & 1) });
    } else if (v === 'ARC') {
      const a = num(50) * Math.PI / 180;
      let b = num(51) * Math.PI / 180;
      while (b <= a)
        b += 2 * Math.PI;
      out.push({ type: 'poly', layer, pts: arc(num(10), num(20), num(40), a, b), closed: false });
    } else if (v === 'CIRCLE') {
      out.push({ type: 'poly', layer, pts: arc(num(10), num(20), num(40), 0, 2 * Math.PI).slice(0, -1), closed: true });
    } else if (v === 'POLYLINE') out.push({ type: 'poly', layer, pts: [], bulges: [], closed: !!(num(70) & 1), open: true });
    else if (v === 'VERTEX') {
      const p = out.at(-1);
      if (p?.open) {
        p.pts.push([num(10), num(20)]);
        p.bulges[p.pts.length - 1] = num(42);
      }
    }
    else if (v === 'SEQEND') {
      const p = out.at(-1);
      if (p?.open) {
        p.pts = unbulge(p.pts, p.bulges, p.closed);
        delete p.open;
      }
    }
    else if (v === 'TEXT' || v === 'MTEXT') {
      const s = body.filter(p => p[0] === 3 || p[0] === 1).map(p => p[1]).join('')
        .replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;\\]*;/g, '').replace(/[{}]/g, '').trim();
      out.push({ type: 'text', layer, pts: [[num(10), num(20)]], text: s });
    } else if (v === 'POINT') out.push({ type: 'point', layer, pts: [[num(10), num(20)]] });
    else if (v === 'INSERT')
      out.push({
        type: 'insert',
        layer,
        name: get(2),
        pts: [[num(10), num(20)]],
        sx: num(41, 1),
        sy: num(42, 1),
        rot: num(50) * Math.PI / 180
      });
    else skipped.push({ type: v, layer });
  }
  const k = UNIT[units];
  if (!k)
    throw new PlanError('The drawing does not say what units it uses. Set the insertion units (INSUNITS) to metres, millimetres or feet and save again.');
  const entities = [];
  const place = (list, f, layer0, depth) => {
    for (const e of list) {
      const layer = e.layer === '0' && layer0 ? layer0 : e.layer;
      if (e.type === 'insert') {
        const b = blocks.get(e.name);
        if (!b || depth > 8) continue;
        const [cx, cy] = e.pts[0], c = Math.cos(e.rot), s = Math.sin(e.rot);
        place(b.items, ([x, y]) => {
          const u = (x - b.base[0]) * e.sx, w = (y - b.base[1]) * e.sy;
          return f([cx + u * c - w * s, cy + u * s + w * c]);
        }, layer, depth + 1);
      } else entities.push({ ...e, layer, pts: e.pts.map(f) });
      if (entities.length > 60000) throw new PlanError('This drawing is too large to check here (over 60,000 objects).');
    }
  };
  place(top, ([x, y]) => [x * k, y * k], null, 0);
  if (!entities.length) throw new PlanError('No lines were found in this file.');
  if (entities.some(e => e.pts.some(p => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))))
    throw new PlanError('Some coordinates in this file are damaged.');
  return { entities, skipped };
}

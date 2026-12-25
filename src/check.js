// Compares a building with the rules. Every result is fail, ask (the drawing does not say) or pass.
import { add, area, dist, dot, edges, fits, mid, nearest, onEdge, sub, unit, widths } from './geom.js';
import { wayOut } from './plan.js';
const T = 0.005; // drafting tolerance, 5 mm
const m = x => `${x.toFixed(2)} m`,
  a = x => `${x.toFixed(2)} sq.m`,
  cm = x => `${(x * 100).toFixed(1).replace('.0', '')} cm`;
const FLOOR = ['ground floor', 'first floor', 'second floor', 'third floor'], fl = l => FLOOR[l] ?? `level ${l}`;
const up5 = x => Math.ceil((x - 1e-6) * 20) / 20;
const nice = s => s.charAt(0) + s.slice(1).toLowerCase().replace(/\bwc\b/g, 'WC');

export function checkPlan(plan, R) {
  const out = [], notes = plan.notes, F = plan.floors;
  const say = (status, rule, where, has, needs, more = {}) => out.push({
    status,
    rule,
    title: status === 'ask' ? `Can't check ${R[rule].topic}` : more.high ? R[rule].high : R[rule].title,
    reg: R[rule]?.reg,
    page: more.page ?? R[rule]?.page,
    text: R[rule]?.rule,
    where,
    has,
    needs,
    ...more
  });
  const least = (rule, where, v, min, f, more) => say(v >= min - T ? 'pass' : 'fail', rule, where, more?.has ?? f(v), `${f(min)} or more`, more);

  // Margins
  const row = notes.road && R.margins.rows.find(r => notes.road < r.under),
    tooBig = row && (F.length > (row.maxFloors ?? 99) || plan.height + (notes.plinth ?? 0) > (row.maxHeight ?? 15));
  if (!plan.plot || !plan.margins.length)
    say('ask', 'margins', 'Plot', 'no plot or road line', 'a plot boundary and a road line');
  else if (!notes.road) say('ask', 'margins', 'Plot', 'road width not written', 'a note such as ROAD WIDTH 9.00');
  else if (!row || tooBig)
    say('ask', 'margins', 'Plot', 'outside the table this checker covers', 'a manual check of Table 6-D');
  else for (const g of plan.margins)
    least('margins', `${nice(g.side.toUpperCase())} margin`, g.d, row[g.side], m, {
      gap: g.d,
      ...(g.d < -T ? { has: `${m(-g.d)} past the boundary` } : {}),
      page: row.page,
      level: 0,
      geo: { type: 'gap', a: g.a, b: g.b, edge: g.edge, need: row[g.side], level: 0 },
      fix: `Move the wall in by ${cm(row[g.side] - g.d)}, or show that a relaxation applies.`
    });
  for (const g of plan.margins)
    if (g.balcony)
      least('balconyMargin', `Balcony, ${g.side} side`, g.balcony.d, R.balconyMargin.min, m, {
        level: g.balcony.level,
        geo: { type: 'gap', a: g.balcony.a, b: g.balcony.b, edge: g.edge, need: R.balconyMargin.min, level: g.balcony.level },
        fix: `Pull the balcony back by ${cm(R.balconyMargin.min - g.balcony.d)}.`
      });

  // Whole building
  if (notes.plinth === null)
    say('ask', 'plinth', 'Building', 'not written', 'a note such as PLINTH 0.45');
  else least('plinth', 'Building', notes.plinth, R.plinth.min, m, { level: 0, geo: { type: 'plinth' }, fix: `Raise the plinth by ${cm(R.plinth.min - notes.plinth)}.` });
  const P = R.parapet;
  if (notes.parapet === null)
    say('ask', 'parapet', 'Roof', 'not written', 'a note such as PARAPET 1.10');
  else say(notes.parapet >= P.min - T && notes.parapet <= P.max + T ? 'pass' : 'fail', 'parapet', 'Roof', m(notes.parapet), `${m(P.min)} to ${m(P.max)}`, {
    high: notes.parapet > P.max,
    level: F.length - 1,
    geo: { type: 'parapet' },
    fix: notes.parapet < P.min
      ? `Raise the parapet by ${cm(P.min - notes.parapet)}.`
      : `Lower the parapet by ${cm(notes.parapet - P.max)}.`
  });

  for (const f of F) {
    for (const r of f.rooms) {
      const where = `${nice(r.name)}, ${fl(f.level)}`,
        geo = { type: 'room', room: r.id },
        base = { level: f.level, geo },
        h = r.height ?? f.clear;
      const live = r.kind === 'habitable' || r.kind === 'kitchen', wet = ['bath', 'wc', 'bathwc'].includes(r.kind);
      if (live || wet) {
        const k = r.kind === 'kitchen' ? 'kitchenHeight' : wet ? 'wetHeight' : 'height', q = R[k];
        if (h === null) say('ask', k, where, 'not written', 'a note such as CLEAR HEIGHT 2.90', base);
        else say(h >= q.min - T && h <= (q.max ?? 99) + T ? 'pass' : 'fail', k, where, m(h), q.max ? `${m(q.min)} to ${m(q.max)}` : `${m(q.min)} or more`, {
          ...base,
          high: h > (q.max ?? 99),
          fix: h < q.min ? `Raise the ceiling by ${cm(q.min - h)}, or remove the false ceiling.` : `Lower the ceiling by ${cm(h - q.max)}.`
        });
      }
      const windows = r.openings.filter(o => o.type === 'window' && o.joins.some(j => j === 'outside' || j === 'balcony' || (wet && j === 'shaft')));
      const unknown = windows.filter(o => !o.h);
      if (live) {
        const need = r.area * R.light.share,
          enough = r.kind === 'kitchen' ? Math.min(need, 1) : need,
          have = windows.reduce((s, o) => s + o.w * (o.h ?? 0), 0),
          big = windows[0] && [...windows].sort((x, y) => (y.h ?? 0) - (x.h ?? 0))[0];
        const more = {
          ...base,
          short: enough - have,
          geo: { ...geo, openings: windows.map(o => o.id) },
          fix: windows.length
            ? `Add ${a(enough - have)} of window. For example, make ${big.tag ?? 'the window'} ${m(up5(big.w + (enough - have) / (big.h || 1.2)))} wide.`
            : `Add a window of at least ${a(enough)} on an outside wall.`
        };
        if (have < enough - T && unknown.length)
          say('ask', 'light', where, `size of ${unknown.map(o => o.tag ?? 'a window').join(', ')} not in the schedule`, `${a(enough)} or more`, more);
        else least('light', where, have, enough, a, more);
        if (windows.length) {
          const far = Math.max(...r.poly.map(p => Math.min(...windows.map(o => {
            const near = o.sides.find(s => s.to === r) ?? o.face;
            return dist(p, nearest(p, near.a, near.b));
          }))));
          say(far <= R.depth.max + T ? 'pass' : 'ask', 'depth', where, `${m(far)} away`, `${m(R.depth.max)} or less, or larger windows`, base);
        }
      }
      if (wet) {
        const q = R[r.kind],
          w = r.widths[0]?.d ?? 0,
          l = r.widths.at(-1)?.d ?? 0,
          ok = r.kind === 'bathwc' ? r.area >= q.area - T && w >= q.w - T : fits(r.poly, q.w, q.l);
        say(ok ? 'pass' : 'fail', r.kind, where, r.kind === 'bathwc' ? `${m(w)} wide, ${a(r.area)}` : `${m(w)} x ${m(l)}`, r.kind === 'bathwc' ? `${m(q.w)} wide, ${a(q.area)}` : `${m(q.w)} x ${m(q.l)}`, {
          ...base,
          geo: { ...geo, span: r.widths[0] },
          fix: w < q.w - T
            ? `Widen it by ${cm(q.w - w)}.`
            : r.kind === 'bathwc' ? `Add ${a(q.area - r.area)} of floor.` : 'Make it longer or squarer.'
        });
        const good = windows.find(o => o.h && o.w * o.h >= R.wetVent.min - T && Math.min(o.w, o.h) >= R.wetVent.side - T),
          best = [...windows].sort((x, y) => y.w * (y.h ?? 0) - x.w * (x.h ?? 0))[0];
        say(good ? 'pass' : unknown.length ? 'ask' : 'fail', 'wetVent', where, best ? best.h ? `${m(best.w)} x ${m(best.h)}` : 'vent size not in the schedule' : 'no opening', `${a(R.wetVent.min)} or more`, {
          ...base,
          geo: { ...geo, openings: windows.map(o => o.id) },
          fix: 'Add a 0.60 x 0.60 m ventilator to an outside wall or shaft.'
        });
      }
      if (wet || r.kind === 'service')
        for (const o of r.openings.filter(o => o.type === 'door'))
          least('wetDoor', where, o.w, R.wetDoor.min, m, { level: f.level, geo: { type: 'opening', id: o.id }, fix: `Widen ${o.tag ?? 'the door'} by ${cm(R.wetDoor.min - o.w)}.` });
    }
    for (const b of f.balconies)
      if (f.level) {
        const wall = edges(b).filter(([p, q]) => onEdge(mid(p, q), f.outline, 0.05)).sort((x, y) => dist(...y) - dist(...x))[0],
          at = `Balcony, ${fl(f.level)}`;
        if (!wall) {
          say('ask', 'balconyWidth', at, 'does not touch the building', 'an outline that meets the wall');
          continue;
        }
        const u = unit(sub(wall[1], wall[0])),
          n = [-u[1], u[0]],
          far = b.reduce((p, q) => dot(sub(q, wall[0]), n) > dot(sub(p, wall[0]), n) ? q : p),
          w = dot(sub(far, wall[0]), n),
          s0 = mid(...wall);
        const { min, max } = R.balconyWidth;
        say(w >= min - T && w <= max + T ? 'pass' : 'fail', 'balconyWidth', `Balcony, ${fl(f.level)}`, m(w), `${m(min)} to ${m(max)}`, {
          high: w > max,
          level: f.level,
          geo: { type: 'balcony', poly: b, span: { a: s0, b: add(s0, n, w) } },
          fix: w < min ? `Make it ${cm(min - w)} deeper.` : `Make it ${cm(w - max)} shallower.`
        });
      }
    for (const s of f.shafts) {
      const q = R.shaft.rows.find(r => plan.height <= r.upTo), w = widths(s)[0]?.d ?? 0;
      if (!plan.heightKnown || !q)
        say('ask', 'shaft', `Shaft, ${fl(f.level)}`, plan.heightKnown ? 'the building is taller than this checker covers' : 'the building height is not written', 'CLEAR HEIGHT and SLAB notes on every floor', { level: f.level, geo: { type: 'balcony', poly: s } });
      else
        say(area(s) >= q.area - T && w >= q.w - T ? 'pass' : 'fail', 'shaft', `Shaft, ${fl(f.level)}`, `${m(w)} wide, ${a(area(s))}`, `${m(q.w)} wide, ${a(q.area)}`, { level: f.level, geo: { type: 'balcony', poly: s }, fix: 'Enlarge the shaft.' });
    }
    // Stairs
    if (f.flights.length && f.unread)
      say('ask', 'riser', `Stairs, ${fl(f.level)}`, 'a flight has no tread lines', 'tread lines on every flight', { level: f.level });
    else if (f.flights.length) {
      const where = `Stairs, ${fl(f.level)}`,
        narrow = Math.min(...f.flights.map(x => x.width)),
        tread = Math.min(...f.flights.flatMap(x => x.treads)),
        risers = f.flights.reduce((s, x) => s + x.risers, 0),
        most = Math.max(...f.flights.map(x => x.risers));
      const g = { level: f.level, geo: { type: 'stairs', level: f.level } },
        slim = f.flights.find(x => x.width === narrow);
      least('stairWidth', where, narrow, R.stairWidth.min, m, {
        ...g,
        geo: { ...g.geo, span: widths(slim.poly).sort((x, y) => Math.abs(x.d - narrow) - Math.abs(y.d - narrow))[0] },
        fix: `Widen the flight by ${cm(R.stairWidth.min - narrow)}.`
      });
      least('tread', where, tread, R.tread.min, cm, { ...g, fix: `Make each step ${cm(R.tread.min - tread)} deeper.` });
      say(most <= R.flight.max ? 'pass' : 'fail', 'flight', where, `${most} risers`, `${R.flight.max} or fewer`, { ...g, fix: 'Split the flight with a landing.' });
      if (f.clear === null || f.slab === null)
        say('ask', 'riser', where, 'floor-to-floor height not written', 'notes such as CLEAR HEIGHT 2.90 and SLAB 0.15', g);
      else {
        const h = f.h / risers;
        say(h <= R.riser.max + 0.0002 ? 'pass' : 'fail', 'riser', where, cm(h), `${cm(R.riser.max)} or less`, { ...g, fix: `Use ${Math.ceil(f.h / R.riser.max - 1e-6)} risers for the ${m(f.h)} climb. The drawing has ${risers}.` });
      }
    }
    for (const o of f.openings)
      if (o.tag && o.listed && Math.abs(o.listed - o.w) > 0.02)
        out.push({
          status: 'ask',
          rule: 'schedule',
          title: 'Drawing and schedule disagree',
          where: `${o.tag}, ${fl(f.level)}`,
          has: `drawn ${m(o.w)}`,
          needs: `schedule says ${m(o.listed)}`,
          text: 'The checker used the drawn width. Correct whichever is wrong.',
          level: f.level,
          geo: { type: 'opening', id: o.id }
        });
  }
  // Exits
  const doors = F[0].openings.filter(o => o.type === 'door' && o.joins.includes('outside')).sort((x, y) => y.w - x.w),
    d = doors[0];
  if (d) {
    const more = {
      level: 0,
      geo: { type: 'opening', id: d.id },
      fix: d.w < R.exitDoor.min
        ? `Widen ${d.tag ?? 'the main door'} by ${cm(R.exitDoor.min - d.w)}.`
        : 'Make the door 2.00 m high or more.'
    };
    const bad = d.w < R.exitDoor.min - T || (d.h && d.h < R.exitDoor.h - T);
    say(bad ? 'fail' : d.h ? 'pass' : 'ask', 'exitDoor', 'Main door', `${m(d.w)}${d.h ? ' x ' + m(d.h) : ', height not in schedule'}`, '0.90 m x 2.00 m or more', more);
  }
  const { groups } = wayOut(plan);
  if (!F.some(f => f.rooms.length))
    say('ask', 'way', 'Building', 'no named rooms found', 'a name inside each room');
  else if (!groups.length) say('pass', 'way', 'All rooms', 'connected', 'a route outside');
  for (const g of groups)
    say(g.unsure ? 'ask' : 'fail', 'way', g.map(r => nice(r.name)).join(' and ') + `, ${fl(g[0].level)}`, g.unsure ? 'stairs up to it were not found' : 'no door leads out', g.unsure ? 'a STAIR room and flights on the floor below' : 'a route outside', {
      level: g[0].level,
      geo: { type: 'room', room: g[0].id, also: g.slice(1).map(r => r.id) },
      fix: 'Add a door to the passage or the next room.'
    });
  for (const i of plan.issues)
    if (i.kind !== 'gap')
      out.push({
        status: 'ask',
        rule: 'drawing',
        title: { open: 'Room not closed', name: 'Unclear label', blank: 'Unnamed space' }[i.kind] ?? 'Part of the drawing was not checked',
        where: `${i.name}, ${fl(i.level)}`,
        has: '',
        needs: '',
        text: i.text,
        level: i.level,
        geo: i.at && { type: 'spot', at: i.at, level: i.level }
      });
  // One missing note can leave several rooms unchecked. Report it once.
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    if (x.status !== 'ask' || !R[x.rule]) continue;
    for (let j = out.length - 1; j > i; j--) {
      const y = out[j];
      if (y.status === 'ask' && y.rule === x.rule && y.has === x.has && y.level === x.level) {
        x.also = [y.where.split(',')[0], ...(x.also ?? [])];
        out.splice(j, 1);
      }
    }
    if (x.also) {
      const [a, ...b] = x.where.split(', ');
      x.where = `${[a, ...x.also].join(', ')}${b.length ? `, ${b.join(', ')}` : ''}`;
    }
  }
  const rank = { fail: 0, ask: 1, pass: 2 };
  return out.map((x, i) => ({ ...x, i })).sort((x, y) => rank[x.status] - rank[y.status] || x.i - y.i);
}

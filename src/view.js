import * as THREE from 'three';
import { OrbitControls } from '../vendor/jsm/controls/OrbitControls.js';
import { wallsOf } from './repair/walls.js';
import { add, centroid, cross, dist, dot, edges, mid, sub, unit } from './geom.js';

const INK = 0x12324a, RED = 0xe0241b, HEAD = 2.1;
// Light passing through a wall fades with the length of wall it crosses, as on X-ray film.
// The result multiplies what is behind it, so draw order does not matter and overlaps darken.
const film = (rgb, t) => new THREE.ShaderMaterial({
  uniforms: { mu: { value: new THREE.Vector3(...rgb) }, t: { value: t }, k: { value: 1 } }, side: THREE.DoubleSide, transparent: true, depthWrite: false,
  blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
  vertexShader: 'varying vec3 n,v;void main(){vec4 p=modelViewMatrix*vec4(position,1.);n=normalMatrix*normal;v=-p.xyz;gl_Position=projectionMatrix*p;}',
  fragmentShader: 'uniform vec3 mu;uniform float t,k;varying vec3 n,v;void main(){float c=abs(dot(normalize(n),normalize(v)));gl_FragColor=vec4(exp(-mu*t*k/max(c,.09)),1.);}'
});
const BLUE = [2.7, 1.25, 0.62];
const ease = x => x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;

export function createView(canvas, pins, tape, onPick) {
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }),
    scene = new THREE.Scene(),
    cam = new THREE.PerspectiveCamera(26, 1, 0.5, 400);
  scene.background = new THREE.Color(0xdfe8ec); // must be opaque: the film multiplies whatever is behind it
  const ctl = new OrbitControls(cam, canvas);
  ctl.enableDamping = true;
  ctl.dampingFactor = 0.12;
  ctl.maxPolarAngle = 1.52;
  ctl.minDistance = 6;
  ctl.maxDistance = 90;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let root = null, S = null, dirty = true, move = null, riseTo = null, rise = 0, W = 1, H = 1, side = 0;
  ctl.addEventListener('change', () => dirty = true);
  ctl.addEventListener('start', () => { move = null; });

  const V = (p, y = 0) => new THREE.Vector3(p[0] - S.c[0], y, S.c[1] - p[1]);
  const shape = (poly, holes = []) => {
    const s = new THREE.Shape(poly.map(p => new THREE.Vector2(p[0] - S.c[0], p[1] - S.c[1])));
    for (const h of holes)
      s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0] - S.c[0], p[1] - S.c[1]))));
    return s;
  };
  const plate = (poly, y, mat, holes) => {
    const g = new THREE.ShapeGeometry(shape(poly, holes));
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, mat);
    m.position.y = y;
    return m;
  };
  const block = (poly, y, h, mat) => {
    const g = new THREE.ExtrudeGeometry(shape(poly), { depth: h, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, mat);
    m.position.y = y;
    return m;
  };
  const quads = (list, mat) => {
    const pos = [], nor = [];
    for (const [a, b, y0, y1] of list) {
      const A = V(a, y0),
        B = V(b, y0),
        C = V(b, y1),
        D = V(a, y1),
        n = new THREE.Vector3().crossVectors(B.clone().sub(A), D.clone().sub(A)).normalize();
      for (const p of [A, B, C, A, C, D]) {
        pos.push(p.x, p.y, p.z);
        nor.push(n.x, n.y, n.z);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    return new THREE.Mesh(g, mat);
  };
  const wire = (list, mat) => {
    const g = new THREE.BufferGeometry().setFromPoints(list.flat());
    return new THREE.LineSegments(g, mat);
  };
  const ringLines = (poly, y) => edges(poly).map(([a, b]) => [V(a, y), V(b, y)]);
  const solid = (o = 0.9) => new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: o, depthTest: false, depthWrite: false, side: THREE.DoubleSide });

  function paper(plan, before) {
    const pts = [...(plan.plot ?? plan.floors[0].outline), ...plan.roads.flatMap(r => r).filter(p => plan.plot && plan.plot.some(q => dist(p, q) < 4))],
      x = pts.map(p => p[0]),
      y = pts.map(p => p[1]),
      pad = 1.3;
    const b = [Math.min(...x) - pad, Math.min(...y) - pad, Math.max(...x) + pad, Math.max(...y) + pad],
      w = b[2] - b[0],
      h = b[3] - b[1],
      k = 2600 / Math.max(w, h),
      c = document.createElement('canvas');
    c.width = w * k;
    c.height = h * k;
    const g = c.getContext('2d'), P = p => [(p[0] - b[0]) * k, (b[3] - p[1]) * k];
    g.fillStyle = '#fbfdfd';
    g.fillRect(0, 0, c.width, c.height);
    g.lineWidth = 1;
    g.strokeStyle = '#dbe6eb';
    for (let i = 0; i < w; i++) {
      g.beginPath();
      g.moveTo(i * k, 0);
      g.lineTo(i * k, c.height);
      g.stroke();
    }
    for (let i = 0; i < h; i++) {
      g.beginPath();
      g.moveTo(0, i * k);
      g.lineTo(c.width, i * k);
      g.stroke();
    }
    const path = (p, close) => {
      g.beginPath();
      p.forEach((q, i) => i ? g.lineTo(...P(q)) : g.moveTo(...P(q)));
      if (close)
        g.closePath();
    };
    const ink = '#12324a', f = plan.floors[0];
    g.strokeStyle = g.fillStyle = ink;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (plan.plot) {
      g.lineWidth = 5;
      g.setLineDash([46, 12, 8, 12]);
      path(plan.plot, true);
      g.stroke();
      g.setLineDash([]);
    }
    g.lineWidth = 6;
    for (const r of plan.roads) {
      path(r);
      g.stroke();
    }
    if (plan.roads[0]) {
      const [a, e] = plan.roads[0], m = P(mid(a, e));
      g.save();
      g.translate(...m);
      let t = Math.atan2(-(e[1] - a[1]), e[0] - a[0]);
      if (Math.abs(t) > 1.6)
        t += Math.PI;
      g.rotate(t);
      g.font = `${0.42 * k}px Jost`;
      g.fillText('ROAD', 0, 0.42 * k);
      g.restore();
    }
    g.save();
    path(f.outline, true);
    g.globalAlpha = 0.1;
    g.fill();
    g.restore();
    g.fillStyle = '#fbfdfd';
    for (const r of f.rooms) {
      path(r.poly, true);
      g.fill();
    }
    g.fillStyle = ink;
    // What was there before an edit stays on the sheet as grey dashes, as on a marked-up drawing.
    if (before && before !== plan) {
      g.lineWidth = 3;
      g.strokeStyle = '#7d8f9a';
      g.setLineDash([12, 8]);
      for (const s of before.floors[0].wallLines) {
        path(s);
        g.stroke();
      }
      g.setLineDash([]);
      g.strokeStyle = ink;
    }
    g.lineWidth = 4;
    for (const s of f.wallLines) {
      path(s);
      g.stroke();
    }
    g.lineWidth = 2.5;
    for (const o of f.openings) {
      path(o.poly, true);
      g.stroke();
    }
    for (const s of f.flights) {
      path(s.poly, true);
      g.stroke();
      let d = 0;
      const n = [-s.u[1], s.u[0]],
        o = s.poly.reduce((m, p) => dot(p, s.u) < dot(m, s.u) - 1e-6 || (Math.abs(dot(p, s.u) - dot(m, s.u)) < 1e-6 && dot(p, n) < dot(m, n)) ? p : m);
      for (const t of s.treads) {
        d += t;
        path([add(o, s.u, d), add(add(o, s.u, d), n, s.width)]);
        g.stroke();
      }
    }
    g.font = `600 ${0.27 * k}px Jost`;
    for (const r of f.rooms)
      if (r.kind !== 'stair') {
        const m = P(r.at);
        g.fillText(r.name, m[0], m[1] - 0.12 * k);
        g.save();
        g.font = `${0.24 * k}px Jost`;
        g.fillText(`${r.area.toFixed(1)} sq.m`, m[0], m[1] + 0.22 * k);
        g.restore();
      }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t }));
    m.rotation.x = -Math.PI / 2;
    m.position.copy(V([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], -0.02));
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.5, h + 0.5), new THREE.MeshBasicMaterial({ color: 0xbccbd3 }));
    sh.rotation.x = -Math.PI / 2;
    sh.position.copy(m.position).add(new THREE.Vector3(0.18, -0.03, 0.18));
    return { g: [sh, m], w, h };
  }

  const drop = x => {
    x.removeFromParent();
    x.traverse(o => {
      o.geometry?.dispose();
      o.material?.map?.dispose();
      o.material?.dispose?.();
    });
  };
  /** live: the same plan after an edit, so keep the camera. moving: mid-animation, so leave the paper alone. */
  function show(plan, results, { live = false, moving = false, before = null } = {}) {
    const keep = live && S;
    if (root && !keep) drop(root);
    const all = plan.plot ?? plan.floors[0].outline;
    if (keep) {
      drop(S.up);
      S.plan = plan;
      S.floors = [];
      S.marks = new Map();
      S.on = null;
    } else S = { plan, c: centroid(all), floors: [], marks: new Map(), on: null, base: plan.notes.plinth ?? 0.3 };
    S.base = plan.notes.plinth ?? 0.3;
    if (!keep) {
      root = new THREE.Group();
      scene.add(root);
    }
    if (!keep || !moving) {
      S.sheet?.forEach(drop);
      const p = paper(plan, before);
      root.add(...p.g);
      S.sheet = p.g;
      S.size = Math.max(p.w, p.h);
    }
    const up = S.up = new THREE.Group();
    root.add(up);
    const rooms = new Map(plan.floors.flatMap(f => f.rooms.map(r => [r.id, { ...r, z: f.z, h: r.height ?? f.clear ?? 3, top: f.h }]))),
      opens = new Map();
    plan.floors.forEach((f, i) => {
      const g = new THREE.Group(),
        y = S.base + f.z,
        slab = f.slab ?? 0.15,
        top = y + f.h - slab,
        wall = film(BLUE, 0.052),
        floor = film(BLUE, 0.022),
        line = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.6 }),
        faint = new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.28 });
      up.add(g);
      S.floors.push({ g, wall, floor, line, faint });
      const v = f.wallLines.map(([a, b]) => [a, b, y, top]), E = [];
      for (const o of f.openings) {
        const h = o.h ?? 1.2,
          sill = o.type === 'door' ? 0 : Math.max(0, HEAD - h),
          y0 = y + sill,
          y1 = Math.min(y + sill + h, top);
        opens.set(o.id, { o, y0, y1 });
        if (!o.face)
          continue;
        for (const [a, b] of edges(o.poly))
          if (Math.abs(dist(a, b) - o.w) < 0.02 && Math.abs(dot(unit(sub(b, a)), unit(sub(o.face.b, o.face.a)))) > 0.9) {
            if (sill)
              v.push([a, b, y, y0]);
            v.push([a, b, y1, top]);
            E.push([V(a, y0), V(b, y0)], [V(a, y1), V(b, y1)], [V(a, y0), V(a, y1)], [V(b, y0), V(b, y1)]);
          }
      }
      g.add(quads(v, wall));
      g.add(plate(f.outline, y, floor));
      g.add(plate(f.outline, y + f.h, floor));
      g.add(plate(f.outline, top, wall, f.rooms.map(r => r.poly)));
      const L = [...ringLines(f.outline, y), ...ringLines(f.outline, y + f.h), ...f.outline.map(q => [V(q, y), V(q, y + f.h)])];
      g.add(wire(L, line));
      g.add(wire([...f.rooms.flatMap(r => [...ringLines(r.poly, y), ...ringLines(r.poly, top)]), ...E], faint));
      for (const b of f.balconies) {
        g.add(block(b, y - 0.15, 0.15, floor));
        g.add(quads(edges(b).map(([a, c]) => [a, c, y, y + 1]), floor));
        g.add(wire([...ringLines(b, y), ...ringLines(b, y + 1), ...b.map(q => [V(q, y), V(q, y + 1)])], faint));
      }
      const st = steps(f, y);
      if (st.length) {
        g.add(...st.map(([q, a, h]) => plate(q, a + h, floor)));
        g.add(wire(st.flatMap(([q, a, h]) => ringLines(q, a + h)), faint));
      }
      if (!i) { g.add(quads(edges(f.outline).map(([a, b]) => [a, b, 0, y]), wall)); }
      if (i === plan.floors.length - 1) {
        const h = plan.notes.parapet ?? 1;
        g.add(quads(edges(f.outline).map(([a, b]) => [a, b, y + f.h, y + f.h + h]), floor));
        g.add(wire([...ringLines(f.outline, y + f.h + h), ...f.outline.map(q => [V(q, y + f.h), V(q, y + f.h + h)])], faint));
      }
    });
    pins.replaceChildren();
    results.filter(r => r.status !== 'pass').forEach((r, n) => {
      const k = mark(r, plan, rooms, opens);
      if (!k)
        return;
      const g = new THREE.Group();
      if (k.items.length)
        g.add(...k.items);
      g.renderOrder = 5;
      g.visible = r.status === 'fail';
      up.add(g);
      const b = document.createElement('button');
      b.textContent = n + 1;
      b.tabIndex = -1;
      b.className = r.status;
      b.addEventListener('click', () => onPick(r));
      pins.append(b);
      S.marks.set(r, { ...k, g, b, r });
    });
    if (editing !== null) floorOnly();
    if (keep) {
      document.body.classList.remove('focus');
      setRise(rise);
      return;
    }
    setRise(0);
    home(true);
    dirty = true;
    if (still) {
      setRise(1);
      home(true, true);
    } else setTimeout(() => {
      if (S?.plan === plan) {
        riseTo = { t0: performance.now(), d: 2600, a: 0, b: 1 };
        home(false, true, 2800);
      }
    }, 700);
  }
  function steps(f, y) {
    let h = 0;
    const total = f.flights.reduce((s, x) => s + x.risers, 0), r = f.h / (total || 1), out = [];
    for (const x of f.flights) {
      const n = [-x.u[1], x.u[0]],
        lo = Math.min(...x.poly.map(p => dot(p, x.u))),
        side = Math.min(...x.poly.map(p => dot(p, n)));
      let d = lo;
      for (const t of x.treads) {
        h += r;
        const c = (a, b) => [x.u[0] * a + n[0] * b, x.u[1] * a + n[1] * b];
        out.push([[c(d, side), c(d + t, side), c(d + t, side + x.width), c(d, side + x.width)], y + Math.max(h - r, 0), Math.min(h, r)]);
        d += t;
      }
      h += r;
    }
    return out;
  }

  function mark(r, plan, rooms, opens) {
    const g = r.geo, Y = l => S.base + (plan.floors[l]?.z ?? 0), items = [];
    if (!g) return null;
    const vol = (q, y, h) => {
      const f = plate(q, y, solid(0.5));
      f.userData.flat = true;
      f.renderOrder = 6;
      items.push(f);
      const m = block(q, y, h, new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0.27, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
      m.userData.vol = true;
      m.visible = false;
      m.renderOrder = 6;
      items.push(m, wire([...ringLines(q, y), ...ringLines(q, y + h), ...q.map(p => [V(p, y), V(p, y + h)])], new THREE.LineBasicMaterial({ color: RED, depthTest: false })));
    };
    const hard = m => {
      m.renderOrder = 7;
      items.push(m);
    };
    const span = s => s && { a: s.a, b: s.b };
    if (g.type === 'gap') {
      const y = g.level ? Y(g.level) : 0.03,
        [a, b] = g.edge,
        u = unit(sub(b, a)),
        n = [-u[1], u[0]],
        o = plan.floors[g.level].outline.map(p => dot(sub(p, a), u)),
        s0 = Math.max(0, Math.min(...o)),
        s1 = Math.min(dist(a, b), Math.max(...o)),
        q = [add(a, u, s0), add(a, u, s1), add(add(a, u, s1), n, g.need), add(add(a, u, s0), n, g.need)];
      vol(q, y, plan.height + S.base);
      return { items, at: V(mid(g.a, g.b), y + 1.2), span: [V(g.a, y + 0.06), V(g.b, y + 0.06)] };
    }
    if (g.type === 'room') {
      const q = rooms.get(g.room), y = Y(q.level);
      for (const id of [g.room, ...(g.also ?? [])]) {
        const x = rooms.get(id);
        vol(x.poly, y + 0.02, r.rule.endsWith('eight') ? x.h : x.top - 0.17);
      }
      for (const id of g.openings ?? []) {
        const o = opens.get(id);
        hard(block(o.o.poly, o.y0, o.y1 - o.y0, solid()));
      }
      const c = V(q.at, y + 1.3), w = g.openings?.length ? opens.get(g.openings[0]) : null;
      return {
        items,
        at: w ? V(w.o.at, (w.y0 + w.y1) / 2) : c,
        look: c,
        span: g.span
          ? [V(g.span.a, y + 0.1), V(g.span.b, y + 0.1)]
          : r.rule.endsWith('eight') ? [V(q.at, y), V(q.at, y + q.h)] : w ? [V(w.o.face.a, w.y1 + 0.1), V(w.o.face.b, w.y1 + 0.1)] : null
      };
    }
    if (g.type === 'opening') {
      const o = opens.get(g.id);
      hard(block(o.o.poly, o.y0, o.y1 - o.y0, solid()));
      return { items, at: V(o.o.at, (o.y0 + o.y1) / 2), span: [V(o.o.face.a, o.y1 + 0.1), V(o.o.face.b, o.y1 + 0.1)] };
    }
    if (g.type === 'stairs') {
      const st = steps(plan.floors[g.level], Y(g.level)), first = r.rule === 'stairWidth';
      for (const [q, y, h] of st)
        hard(block(q, y, h, solid(0.75)));
      const k = st[Math.floor(st.length * (first ? 0.2 : 0.75))],
        e = g.span
          ? [V(g.span.a, Y(g.level) + 1.2), V(g.span.b, Y(g.level) + 1.2)]
          : [V(centroid(k[0]), k[1]), V(centroid(k[0]), k[1] + k[2])];
      return { items, at: V(centroid(k[0]), k[1] + 0.3), span: e };
    }
    if (g.type === 'balcony') {
      const y = Y(r.level);
      hard(block(g.poly, y - 0.15, 0.15, solid()));
      const s = span(g.span);
      return { items, at: V(centroid(g.poly), y), span: s && [V(s.a, y + 0.1), V(s.b, y + 0.1)] };
    }
    if (g.type === 'parapet' || g.type === 'plinth') {
      const last = plan.floors.at(-1),
        pl = g.type === 'plinth',
        y = pl ? 0 : S.base + last.z + last.h,
        h = pl ? S.base : plan.notes.parapet,
        p = last.outline.reduce((m, q) => q[0] + q[1] < m[0] + m[1] ? q : m);
      hard(quads(edges(last.outline).map(([a, b]) => [a, b, y, y + h]), solid(0.55)));
      return { items, at: V(p, y + h), span: [V(p, y), V(p, y + h)] };
    }
    if (g.type === 'spot') return { items, at: V(g.at, Y(g.level) + 1), span: null };
    return null;
  }

  const spot = () => S.floors.length > 1 ? S.plan.height * 0.42 : 1.2;
  function fly(target, dir, d, ms) {
    const to = { t: target.clone(), p: target.clone().add(dir.clone().normalize().multiplyScalar(d)) };
    if (!ms || still) {
      ctl.target.copy(to.t);
      cam.position.copy(to.p);
      move = null;
      ctl.update();
      dirty = true;
    } else move = { t0: performance.now(), ms, from: { t: ctl.target.clone(), p: cam.position.clone() }, to };
  }
  const reach = () => S.size * 0.5 / Math.tan(cam.fov * Math.PI / 360) * Math.max(1, (side ? 1.45 : 1.15) / ((W - side) / H));
  function home(now, tilt, ms = 1200) {
    const front = S.plan.margins.find(m => m.side === 'front')?.edge,
      n = front ? (() => {
        const u = unit(sub(front[1], front[0]));
        return new THREE.Vector3(u[1], 0, u[0]);
      })() : new THREE.Vector3(0, 0, 1);
    const s = new THREE.Vector3(-n.z, 0, n.x);
    S.turn = Math.atan2(n.x, n.z);
    if (!tilt)
      fly(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0).addScaledVector(n, 0.02), reach() * 1.05, now ? 0 : ms);
    else fly(new THREE.Vector3(0, spot(), 0), n.clone().multiplyScalar(1).addScaledVector(s, -0.72).add(new THREE.Vector3(0, 0.62, 0)), reach() * 0.98, now ? 0 : ms);
  }
  // Dragging walls, one floor at a time.
  let editing = null, grab = null, hot = null, onDrag = null;
  const ray = new THREE.Raycaster(),
    glow = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false }));
  glow.renderOrder = 15;
  glow.visible = false;
  scene.add(glow);
  function tint() {
    for (const m of S.marks.values()) m.g.traverse(o => { if (o.userData.flat) o.material.opacity = editing === null ? 0.5 : 0.2; });
  }
  function floorOnly() {
    tint();
    editing = Math.min(editing, S.floors.length - 1);
    S.floors.forEach((f, i) => { f.g.visible = i === editing; });
    for (const m of S.marks.values())
      m.g.visible = m.r.status === 'fail' && (m.r.level ?? 0) === editing;
  }
  const aim = e => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / W * 2 - 1, 1 - (e.clientY - r.top) / H * 2), cam);
  };
  const box = (w, d = 0) => {
    const at = (s, c) => add([w.u[0] * s, w.u[1] * s], w.n, c), f = S.plan.floors[editing];
    return block([at(w.s0, w.c0 + d), at(w.s1, w.c0 + d), at(w.s1, w.c1 + d), at(w.s0, w.c1 + d)], S.base + f.z, f.h - (f.slab ?? 0.15));
  };
  function find(e) {
    aim(e);
    let best = null;
    for (const w of wallsOf(S.plan.floors[editing])) {
      const m = box(w);
      m.updateMatrixWorld();
      const h = ray.intersectObject(m)[0];
      m.geometry.dispose();
      if (h && (!best || h.distance < best.d))
        best = { w, d: h.distance, p: h.point };
    }
    return best;
  }
  function light(w, d = 0) {
    glow.visible = !!w;
    if (w) {
      const m = box(w, d);
      glow.geometry.dispose();
      glow.geometry = m.geometry;
      glow.position.copy(m.position);
    }
    canvas.style.cursor = w ? 'move' : '';
    dirty = true;
  }
  const floorAt = (e, y) => {
    aim(e);
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
  };
  canvas.addEventListener('pointerdown', e => {
    if (editing === null || !S || e.button)
      return;
    const h = find(e);
    if (!h)
      return;
    e.stopImmediatePropagation();
    ctl.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    grab = { ...h, d0: 0, last: 0 };
    light(h.w);
    onDrag('start', h.w, 0);
  }, true);
  canvas.addEventListener('pointermove', e => {
    if (editing === null || !S)
      return;
    if (!grab) {
      if (!e.buttons) {
        hot = find(e);
        light(hot?.w);
      }
      return;
    }
    e.stopImmediatePropagation();
    const q = floorAt(e, grab.p.y);
    if (!q)
      return;
    const d = Math.round(((q.x - grab.p.x) * grab.w.n[0] - (q.z - grab.p.z) * grab.w.n[1]) * 20) / 20;
    if (d === grab.last)
      return;
    grab.last = d;
    const took = onDrag('move', grab.w, d);
    light(grab.w, took);
  }, true);
  const letGo = () => {
    if (!grab)
      return;
    const w = grab.w;
    grab = null;
    ctl.enabled = true;
    light(null);
    onDrag('end', w, 0);
  };
  canvas.addEventListener('pointerup', letGo, true);
  canvas.addEventListener('pointercancel', letGo, true);
  canvas.addEventListener('pointerleave', () => {
    if (!grab)
      light(null);
  });
  function edit(level, cb) {
    onDrag = cb ?? onDrag;
    editing = level;
    light(null);
    if (level === null) {
      tint();
      S.floors.forEach(f => { f.g.visible = true; });
      for (const m of S.marks.values())
        m.g.visible = m.r.status === 'fail';
      home(false, true);
    } else {
      riseTo = null;
      setRise(1);
      floorOnly();
      const c = home(false, true);
      void c;
      move.to.p.copy(new THREE.Vector3(0, reach() * 1.02, reach() * 0.34).applyAxisAngle(new THREE.Vector3(0, 1, 0), S.turn ?? 0));
      if (still) {
        cam.position.copy(move.to.p);
        move = null;
        ctl.update();
      }
    }
    dirty = true;
  }
  function setRise(x) {
    rise = x;
    if (S)
      S.up.scale.y = Math.max(x, 0.0001);
    document.getElementById('rise').value = x;
    dirty = true;
  }
  function pick(r) {
    S.on = r ? S.marks.get(r) ?? null : null;
    const k = S.on, lv = r?.geo?.type === 'gap' || !k ? null : r.level;
    S.floors.forEach((f, i) => {
      const q = lv === null || lv === undefined ? 1 : i === lv ? 0.85 : 0.18;
      f.wall.uniforms.k.value = f.floor.uniforms.k.value = q;
      f.line.opacity = 0.6 * q;
      f.faint.opacity = 0.28 * q;
    });
    for (const m of S.marks.values()) {
      m.g.visible = k ? m === k : m.r.status === 'fail';
      m.g.traverse(o => {
        if (o.userData.vol)
          o.visible = !!k;
        if (o.userData.flat) {
          o.visible = !k;
          o.material.opacity = editing === null ? 0.5 : 0.22;
        }
      });
    }
    document.body.classList.toggle('focus', !!k);
    dirty = true;
    if (!r) return home(false, rise > 0.3);
    if (!k) return;
    if (rise < 0.98) riseTo = { t0: performance.now(), d: still ? 1 : 700, a: rise, b: 1 };
    const t = (k.look ?? k.at).clone().lerp(k.at, 0.5),
      dir = cam.position.clone().sub(ctl.target).setY(0).normalize(),
      out = k.at.clone().setY(0);
    if (out.length() > 2)
      dir.lerp(out.normalize(), 0.6);
    dir.y = r.geo.type === 'room' ? 1 : 0.62;
    fly(t, dir, r.geo.type === 'gap' || r.geo.type === 'parapet' ? 38 : 27, 1000);
  }

  const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: INK, depthTest: false, transparent: true }));
  ln.renderOrder = 20;
  ln.frustumCulled = false;
  scene.add(ln);
  const ends = [0, 1].map(() => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), new THREE.MeshBasicMaterial({ color: INK, depthTest: false, transparent: true }));
    m.renderOrder = 21;
    scene.add(m);
    return m;
  });
  const px = v => {
    const p = v.clone().project(cam);
    return [(p.x + 1) / 2 * W, (1 - p.y) / 2 * H, p.z];
  };
  function overlay() {
    const k = S.on, lift = v => new THREE.Vector3(v.x, v.y * S.up.scale.y, v.z), span = k?.span?.map(lift);
    ln.visible = ends[0].visible = ends[1].visible = !!span;
    if (span) {
      ln.geometry.setFromPoints(span);
      ends.forEach((e, i) => e.position.copy(span[i]));
    }
    tape.hidden = !k;
    if (k) {
      const p = px(span ? span[0].clone().lerp(span[1], 0.5) : lift(k.at));
      tape.className = k.r.status;
      tape.style.transform = `translate(${Math.min(p[0] + 34, W - side - 250)}px,${Math.max(p[1] - 46, 10)}px)`;
      if (tape.dataset.i !== String(k.r.i) || tape.plan !== S.plan) {
        tape.dataset.i = k.r.i;
        tape.plan = S.plan;
        const s = document.createElement('small');
        s.textContent = k.r.needs ? `needs ${k.r.needs}` : '';
        tape.replaceChildren(k.r.has || k.r.title, s);
      }
    }
    const list = [...S.marks.values()].filter(m => !k && m.r.status === 'fail' && rise > 0.5 && (editing === null || (m.r.level ?? 0) === editing))
      .map(m => ({ m, p: px(lift(m.at)) }));
    for (let i = 0; i < 12; i++)
      for (const a of list)
        for (const b of list)
          if (a !== b) {
            const dx = b.p[0] - a.p[0], dy = b.p[1] - a.p[1], d = Math.hypot(dx, dy) || 1;
            if (d < 28) {
              const q = (28 - d) / 2;
              a.p[0] -= dx / d * q;
              a.p[1] -= (dy / d || 0.5) * q;
              b.p[0] += dx / d * q;
              b.p[1] += (dy / d || 0.5) * q;
            }
          }
    for (const m of S.marks.values())
      m.b.hidden = true;
    for (const { m, p } of list) {
      m.b.hidden = p[0] > W - side;
      m.b.style.transform = `translate(${p[0]}px,${p[1]}px)`;
    }
  }
  function size() {
    const r = canvas.getBoundingClientRect(), wide = innerWidth > 860;
    W = r.width;
    H = r.height;
    side = wide ? document.getElementById('sheet').offsetWidth : 0;
    // On smaller laptops, lean the building further from the headline.
    const lean = wide ? 70 + Math.min(60, Math.max(0, (1500 - W) * 0.25)) : 0;
    gl.setPixelRatio(Math.min(devicePixelRatio, 2));
    gl.setSize(W, H, false);
    cam.aspect = W / H;
    cam.setViewOffset(W, H, side / 2 - lean, wide ? 14 : -20, W, H);
    cam.updateProjectionMatrix();
    dirty = true;
  }
  addEventListener('resize', () => {
    size();
    if (S && !S.on) home(true, rise > 0.3);
  });
  size();
  function frame(t) {
    requestAnimationFrame(frame);
    if (!S) return;
    if (riseTo) {
      const x = Math.min(1, (t - riseTo.t0) / riseTo.d);
      setRise(riseTo.a + (riseTo.b - riseTo.a) * ease(Math.max(0, x)));
      if (x >= 1)
        riseTo = null;
    }
    if (move) {
      const x = Math.max(0, Math.min(1, (t - move.t0) / move.ms)),
        e = ease(x),
        T = move.from.t.clone().lerp(move.to.t, e),
        a = new THREE.Spherical().setFromVector3(move.from.p.clone().sub(move.from.t)),
        b = new THREE.Spherical().setFromVector3(move.to.p.clone().sub(move.to.t));
      let d = b.theta - a.theta;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      cam.position.setFromSpherical(new THREE.Spherical(a.radius + (b.radius - a.radius) * e, Math.max(0.001, a.phi + (b.phi - a.phi) * e), a.theta + d * e))
        .add(T);
      ctl.target.copy(T);
      dirty = true;
      if (x >= 1)
        move = null;
    }
    ctl.update();
    if (dirty) {
      dirty = false;
      cam.updateMatrixWorld();
      overlay();
      gl.render(scene, cam);
    }
  }
  requestAnimationFrame(frame);
  return {
    show, pick, edit, home: () => home(false, true), setRise: x => {
      riseTo = null;
      setRise(x);
    }
  };
}

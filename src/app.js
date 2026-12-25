// The loop: drawing -> building -> checks -> repairs -> edits -> drawing.
import { parseDxf, PlanError } from './dxf.js';
import { applyPatch } from './repair/patch.js';
import { moveWall } from './repair/walls.js';
import { attempt, look } from './solve.js';
import { createView } from './view.js';
import { writeDxf } from './write.js';
const $ = id => document.getElementById(id),
  el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls)
      e.className = cls;
    if (text)
      e.textContent = text;
    return e;
  };
const rules = await (await fetch('rules/udcpr.json')).json();
await Promise.all([document.fonts.load('600 20px Jost'), document.fonts.load('400 20px Jost')]);
const view = createView($('view'), $('pins'), $('tape'), r => choose(r)),
  plural = (n, a, b = a + 's') => `${n} ${n === 1 ? a : b}`,
  still = matchMedia('(prefers-reduced-motion: reduce)').matches;
// doc holds the drawing as opened and a log of edits. The current drawing is the last entry.
let doc = null, now = null, open = null, run = 0, level = null, note = '';
const entities = () => doc.log.at(-1)?.entities ?? doc.first;

function load(text, label) {
  let d, s;
  try {
    d = parseDxf(text);
    s = look(d.entities, d.skipped, rules);
  }
  catch (e) {
    if (!(e instanceof PlanError))
      console.error(e);
    fail(e instanceof PlanError ? e.message : 'This plan could not be read. It may use a drawing style the checker does not know yet.');
    return false;
  }
  run++;
  busy(false);
  drag = null;
  if (level !== null)
    setLevel(null, true);
  $('error').hidden = true;
  doc = { label, first: d.entities, skipped: d.skipped, plan: s.plan, log: [] };
  now = s;
  note = '';
  panel();
  view.show(s.plan, s.results);
  return true;
}
function headline() {
  const { fails, asks } = now, h = $('count');
  h.textContent = fails.length
    ? `${plural(fails.length, 'problem')} found`
    : doc.log.length ? 'No problems left' : asks ? 'No problems found yet' : 'No problems found';
  h.className = fails.length ? 'bad' : doc.log.length ? 'good' : '';
}
function panel() {
  const { plan, results, fails, asks } = now,
    ask = results.filter(r => r.status === 'ask'),
    ok = results.filter(r => r.status === 'pass');
  open = null;
  document.body.classList.remove('focus');
  headline();
  $('sub').textContent = [note, note ? '' : /\.dxf$/i.test(doc.label) ? doc.label + '.' : '', asks ? `${plural(asks, 'thing')} the drawing leaves unclear.` : '', ...plan.issues.filter(i => i.kind === 'gap').map(i => i.text), !fails.length && !asks ? `${ok.length} checks passed.` : ''].filter(Boolean)
    .join(' ');
  $('fix').hidden = !fails.length;
  $('walls').hidden = false;
  $('save').hidden = !doc.log.length;
  $('save').textContent = fails.length ? 'Download edited plan' : 'Download corrected plan';
  $('changes').hidden = !doc.log.length;
  if (doc.log.length) {
    $('changes').querySelector('h2').textContent = plural(doc.log.length, 'change') + ' to the plan';
    $('changes').querySelector('p').hidden = !doc.log.some(x => x.moved);
    $('changes').querySelector('ol').replaceChildren(...doc.log.map(x => {
      const li = el('li', '', x.label);
      if (x.fixes)
        li.append(el('small', '', `Fixes: ${x.fixes.toLowerCase()}`));
      return li;
    }));
  }
  $('list').replaceChildren(...[...fails, ...ask].map((r, i) => {
    const li = el('li', r.status), b = el('button'), v = el('span', 'v'), more = el('div', 'more');
    b.type = 'button';
    b.setAttribute('aria-expanded', 'false');
    v.append(r.where, ...(r.has ? [': ', el('b', '', r.has)] : []));
    b.append(el('span', 'n', String(i + 1)), el('span', 't', r.title), v);
    if (r.needs)
      more.append(el('p', '', `${r.rule === 'schedule' ? 'The ' : r.status === 'ask' ? 'Needed: ' : 'Needs '}${r.needs}.`));
    if (r.text)
      more.append(el('p', '', r.text));
    if (r.fix && r.status === 'fail')
      more.append(el('p', 'fix', r.fix));
    if (r.reg) {
      const s = el('p', 'src', `${rules.short} ${r.reg}, `), a = el('a', '', `PDF page ${r.page}`);
      a.href = `${rules.source}#page=${r.page}`;
      a.target = '_blank';
      a.rel = 'noopener';
      s.append(a);
      more.append(s);
    }
    b.addEventListener('click', () => choose(open === r ? null : r));
    li.append(b, more);
    li.result = r;
    return li;
  }));
  $('passed').hidden = !ok.length;
  $('passed').open = false;
  $('passed').querySelector('summary').textContent = `${plural(ok.length, 'check')} passed`;
  $('passed').querySelector('ul').replaceChildren(...ok.map(r => el('li', '', `${r.where}: ${r.has} (${r.reg})`)));
  $('copy').hidden = !(fails.length + ask.length);
}
function choose(r) {
  if (level !== null)
    setLevel(null, true);
  open = r;
  for (const li of $('list').children) {
    const on = li.result === r;
    li.classList.toggle('on', on);
    li.firstChild.setAttribute('aria-expanded', on);
    if (on)
      li.scrollIntoView({ block: 'nearest' });
  }
  view.pick(r);
}
let drag = null;
const redraw = (s, moving) => {
  now = s;
  view.show(s.plan, s.results, { live: true, moving, before: doc.plan });
  // Part-way through a repair the count can jump about, so wait for the finished step.
  if (!moving || drag) panel();
};
function commit(patch, fixes) {
  doc.log.push({ entities: applyPatch(entities(), patch), label: patch.label, fixes, moved: patch.set.length > 0 });
}
function undo() {
  if (drag || !doc?.log.length || document.body.classList.contains('busy'))
    return;
  doc.log.pop();
  note = '';
  redraw(look(entities(), doc.skipped, rules));
}
const busy = on => document.body.classList.toggle('busy', on);

// Repair: search in a worker, then play the edits back one at a time.
async function repair() {
  if (drag) return;
  const me = ++run;
  if (level !== null)
    setLevel(null);
  choose(null);
  busy(true);
  $('sub').textContent = 'Looking for small changes that work.';
  const w = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
  const found = await new Promise(res => {
    w.onmessage = ({ data }) => {
      if (data.tried && me === run)
        $('sub').textContent = `Tried ${data.tried}: ${data.label}`;
      else if (data.done || data.error)
        res(data);
    };
    w.onerror = e => res({ error: e.message });
    w.postMessage({ entities: entities(), skipped: doc.skipped, rules });
  });
  w.terminate();
  if (me !== run)
    return;
  if (found.error) {
    console.error(found.error);
    busy(false);
    return fail('The repair search stopped unexpectedly. Your plan has not been changed.');
  }
  const { steps, left, tried, refused } = found.done,
    unsafe = Object.entries(refused).reduce((sum, [why, n]) => why === 'it would not be enough' ? sum : sum + n, 0);
  for (const s of steps) {
    $('sub').textContent = s.patch.label;
    const from = entities(), ms = still ? 0 : s.patch.set.length ? 850 : 420, t0 = performance.now();
    while (ms && s.patch.set.length) {
      const t = Math.min(1, (await new Promise(requestAnimationFrame) - t0) / ms);
      if (me !== run)
        return;
      if (t >= 1)
        break;
      try {
        redraw(look(applyPatch(from, s.patch, t * t * (3 - 2 * t)), doc.skipped, rules), true);
      } catch { /* a half-moved wall can be briefly unreadable; the finished step is checked */
      }
    }
    commit(s.patch, s.fixes);
    redraw(look(entities(), doc.skipped, rules));
    $('sub').textContent = s.patch.label;
    if (!still)
      await new Promise(r => setTimeout(r, s.patch.set.length ? 180 : ms));
    if (me !== run)
      return;
  }
  note = steps.length
    ? `${plural(steps.length, 'change')}, chosen from ${tried} tried.${unsafe ? ` ${unsafe} ${unsafe === 1 ? 'was' : 'were'} rejected as unsafe.` : ''}${left.length ? ` ${plural(left.length, 'problem')} still ${left.length === 1 ? 'needs' : 'need'} an architect.` : ''}`
    : 'No safe automatic fix was found. This one needs an architect.';
  busy(false);
  redraw(look(entities(), doc.skipped, rules));
}

// Move walls by hand: every step is checked live, and impossible moves are refused.
function onDrag(phase, wall, d) {
  if (phase === 'start') {
    drag = { from: entities(), was: now, patch: null, d: 0 };
    return 0;
  }
  if (!drag) return 0;
  if (phase === 'end') {
    const { patch } = drag;
    drag = null;
    note = '';
    if (patch) commit(patch);
    redraw(look(entities(), doc.skipped, rules));
    return 0;
  }
  const at = d => {
    const patch = moveWall(drag.from, drag.was.plan, wall, d);
    return { d, patch, ...attempt(drag.from, drag.was, patch, doc.skipped, rules) };
  };
  const start = { d: 0, patch: null, state: drag.was };
  let place = d ? at(d) : start, { why } = place;
  if (why) {
    // A fast drag can overshoot: close in on the furthest position that still works, in 5 cm steps.
    let good = drag.last ?? start, lo = Math.round(good.d * 20), hi = Math.round(d * 20);
    while (Math.abs(hi - lo) > 1) {
      const middle = Math.trunc((lo + hi) / 2), next = middle ? at(middle / 20) : start;
      if (next.why) {
        hi = middle;
        why = next.why;
      } else {
        lo = middle;
        good = next;
      }
    }
    place = good;
  }
  drag.last = place;
  drag.patch = place.patch;
  drag.d = place.d;
  redraw(place.state, true);
  $('sub').textContent = why ? `Can't go further: ${why}.` : place.patch ? place.patch.label + '.' : 'Back where it was.';
  return place.d;
}
function setLevel(l, quiet) {
  level = l;
  const on = l !== null;
  document.body.classList.toggle('moving', on);
  $('walls').setAttribute('aria-pressed', on);
  $('walls').textContent = on ? 'Done moving' : 'Move walls';
  $('floors').hidden = !on || now.plan.floors.length < 2;
  $('floors').replaceChildren(...now.plan.floors.map((f, i) => {
    const b = el('button', 'plain', ['Ground', 'First', 'Second'][i] ?? `Level ${i}`);
    b.type = 'button';
    b.setAttribute('aria-pressed', i === l);
    b.addEventListener('click', () => setLevel(i));
    return b;
  }));
  if (on) {
    if (open) {
      for (const li of $('list').children)
        li.classList.remove('on');
      open = null;
      view.pick(null);
    }
    $('sub').textContent = 'Drag any wall. The rules are checked as it moves.';
  } else if (!quiet) {
    note = '';
    panel();
  }
  view.edit(l, onDrag);
}

function fail(t) {
  $('error').querySelector('p').textContent = t;
  $('error').hidden = false;
}
async function file(f) {
  if (!f)
    return;
  if (f.size > 25e6)
    return fail('This file is over 25 MB, which is too large to check here.');
  if (load(await f.text(), f.name))
    $('sample').value = '';
}
async function sample(s) {
  const r = await fetch(`samples/${s}.dxf`);
  r.ok ? load(await r.text(), s) : fail('The sample could not be loaded.');
}
$('fix').addEventListener('click', repair);
$('undo').addEventListener('click', undo);
$('walls').addEventListener('click', () => setLevel(level === null ? 0 : null));
$('save').addEventListener('click', () => {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([writeDxf(entities())], { type: 'application/dxf' }));
  a.download = doc.label.replace(/\.dxf$/i, '') + (now.fails.length ? '-edited.dxf' : '-corrected.dxf');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  if (doc.skipped.length)
    fail(`${plural(doc.skipped.length, 'object')} in the original could not be read, so ${doc.skipped.length === 1 ? 'it is' : 'they are'} missing from the downloaded copy.`);
});
$('error').querySelector('button').addEventListener('click', () => $('error').hidden = true);
$('file').addEventListener('change', e => {
  file(e.target.files[0]);
  e.target.value = '';
});
$('sample').addEventListener('change', e => sample(e.target.value));
$('rise').addEventListener('input', e => view.setRise(+e.target.value));
addEventListener('keydown', e => {
  if (e.key === 'Escape' && now)
    choose(null);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    undo();
  }
});
let depth = 0;
addEventListener('dragenter', e => {
  e.preventDefault();
  depth++;
  $('drop').hidden = false;
});
addEventListener('dragleave', () => {
  if (--depth <= 0) {
    depth = 0;
    $('drop').hidden = true;
  }
});
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
  e.preventDefault();
  depth = 0;
  $('drop').hidden = true;
  file(e.dataTransfer.files[0]);
});
$('copy').addEventListener('click', async () => {
  const t = [`Corrections for ${doc.label}`, `Checked against ${rules.name}, ${rules.edition}. Not an official review.`, '', ...now.results.filter(r => r.status !== 'pass')
    .map((r, i) => `${i + 1}. ${r.title}. ${r.where}${r.has ? `: ${r.has}` : ''}${r.needs ? `; needs ${r.needs}` : ''}.${r.status === 'fail' && r.fix ? ' ' + r.fix : ''}${r.reg ? ` [${r.reg}]` : ''}`)].join('\n');
  try {
    await navigator.clipboard.writeText(t);
    $('copy').textContent = 'Copied';
  } catch { $('copy').textContent = 'Copy was blocked'; }
  setTimeout(() => $('copy').textContent = 'Copy correction list', 1600);
});
{
  const p = $('scope'), a = el('a', '', `${rules.name}`);
  a.href = rules.source;
  a.target = '_blank';
  a.rel = 'noopener';
  p.append('Checks a selection of rules from ', a, `. ${rules.edition}. ${rules.scope} This is not an official review.`);
}
sample($('sample').value);

// Best-first search for a small set of edits that clears every failing rule.
import { checkPlan } from './check.js';
import { buildPlan } from './plan.js';
import { applyPatch } from './repair/patch.js';
import { repairs } from './repair/repairs.js';
import { unsound } from './repair/sound.js';

const FAIL_WEIGHT = 4, STUCK_COST = 50;
const key = finding => `${finding.rule}@${finding.where}`;
const score = node => node.cost + node.fails.length * FAIL_WEIGHT;

export function look(entities, skipped, rules) {
  const plan = buildPlan({ entities, skipped }), results = checkPlan(plan, rules);
  return { plan, results, fails: results.filter(r => r.status === 'fail'), asks: results.filter(r => r.status === 'ask').length };
}

/** Try one edit on a copy: rebuild the building, then ask whether it is still a sound one. Used by the search and by dragging. */
export function attempt(entities, state, patch, skipped, rules) {
  const next = applyPatch(entities, patch);
  let after;
  try { after = look(next, skipped, rules); } catch { return { why: 'the walls would no longer close' }; }
  const why = unsound(state.plan, after.plan) ?? (after.asks > state.asks ? 'part of the drawing would become unclear' : null);
  return why ? { why } : { entities: next, state: after };
}

export function solve(entities, skipped, rules, { limit = 400, onTry = () => { } } = {}) {
  const start = { entities, state: look(entities, skipped, rules), steps: [], cost: 0, stuck: new Set() };
  start.fails = start.state.fails;
  const open = [start], refused = {}, refuse = why => { refused[why] = (refused[why] ?? 0) + 1; };
  let tried = 0, best = start;

  while (open.length && tried < limit) {
    open.sort((a, b) => score(a) - score(b));
    const node = open.shift();
    if (node.fails.length < best.fails.length) best = node;
    const target = node.fails.find(f => !node.stuck.has(key(f)));
    if (!node.fails.length) break;
    if (!target) continue;

    const known = new Set(node.fails.map(key)), next = [];
    for (const patch of repairs(node.entities, node.state.plan, target, rules)) {
      if (tried >= limit) break;
      onTry(++tried, patch.label);
      const result = attempt(node.entities, node.state, patch, skipped, rules);
      if (result.why) {
        refuse(result.why);
        continue;
      }
      const { fails } = result.state;
      if (fails.some(f => !known.has(key(f)))) {
        refuse('it would break another rule');
        continue;
      }
      if (fails.some(f => key(f) === key(target))) {
        refuse('it would not be enough');
        continue;
      }
      next.push({
        ...result,
        fails,
        steps: [...node.steps, { patch, fixes: target.title, where: target.where }],
        cost: node.cost + patch.cost,
        stuck: node.stuck
      });
    }
    // Nothing works for this finding: set it aside and carry on with the rest.
    if (!next.length) next.push({ ...node, stuck: new Set([...node.stuck, key(target)]), cost: node.cost + STUCK_COST });
    open.push(...next);
  }
  return {
    steps: best.steps,
    left: best.fails.map(f => ({ title: f.title, where: f.where })),
    before: start.fails.length,
    tried,
    refused
  };
}

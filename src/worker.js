import { solve } from './solve.js';
onmessage = ({ data }) => {
  try {
    let last = 0;
    postMessage({
      done: solve(data.entities, data.skipped, data.rules, {
        onTry: (n, label) => {
          const t = Date.now();
          if (t - last > 60) {
            last = t;
            postMessage({ tried: n, label });
          }
        }
      })
    });
  } catch (e) { postMessage({ error: String(e?.message ?? e) }); }
};

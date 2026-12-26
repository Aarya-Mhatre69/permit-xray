# Contributing

You need Node 22 or newer for the tests and Python 3 for the local server. There is nothing to install.

```
git clone https://github.com/Aarya-Mhatre69/permit-xray
cd permit-xray
npm test
python serve.py
```

Open the printed URL (http://127.0.0.1:5211/ by default). On Mac or Linux the command is `python3 serve.py`. If the port is busy, follow the suggested command to use another port.

New here? Pick a [good first issue](https://github.com/Aarya-Mhatre69/permit-xray/labels/good%20first%20issue) and comment on it so two people don't do the same work.

You don't have to write code. **A real house plan that opens badly is the best contribution there is.** So is a correction from an architect.

## Three promises

1. **Never guess.** If the drawing leaves something out, the result is `ask` ("can't check"). A wrong pass is the worst bug this project can have.
2. **Never upload.** Plans stay in the browser. No analytics, no server calls with plan data.
3. **Cite the source.** Every rule carries its regulation number and the PDF page.

## Where things are

| File | Job |
|---|---|
| `src/dxf.js` | DXF text to lines, shapes and text, in metres |
| `src/geom.js` | Geometry, and finding closed rooms from loose wall lines |
| `src/plan.js` | Those pieces to floors, rooms, doors, stairs and margins |
| `src/check.js` | Compares the building with the rules |
| `src/repair/patch.js` | What an edit is, and how it is applied |
| `src/repair/walls.js`, `openings.js` | Moving walls; moving, widening and cutting doors and windows |
| `src/repair/repairs.js` | Proposes edits for each kind of problem |
| `src/repair/sound.js` | Refuses edits that no builder would accept |
| `src/solve.js` | Searches for a set of edits that works |
| `src/view.js`, `src/app.js` | 3D view and page |

## Add or change a rule

1. Put the numbers in `rules/udcpr.json`, with `reg`, `page`, `title`, `rule` and `topic`. Copy the shape of a neighbouring rule.
2. Compare them with the building in `src/check.js`, using `say` or `least`.
3. In `scripts/samples.mjs`, add a switch to `house()` that plants the mistake.
4. In `test/plan.test.js`, write a test that this mistake, and only this one, is reported. Add the switch to `EXPECT` and `ALL_BAD` only if the rule also has a repair, because the solver tests must be able to fix everything in `ALL_BAD`.

## Add a repair

Add a function to `REPAIRS` in `src/repair/repairs.js`, named after the rule. It returns a list of patches; the format is at the top of `src/repair/patch.js`. It does not need to prove they are good: the solver rebuilds the house and throws away any that break another rule or that `sound.js` refuses. Then add a test in `test/solve.test.js`.

## Pull requests

Keep each one to a single change, and say how you checked it. Plain code and plain words are preferred to clever ones.

By contributing you agree that your work is released under the [MIT License](LICENSE).

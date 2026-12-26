<h1 align="center">Permit X-ray</h1>

<p align="center"><b>Drop in a house plan. It stands up in 3D, shows the building rules it breaks, and repairs them.</b></p>

<p align="center"><a href="https://permit-xray.vercel.app"><b>Try it in your browser</b></a> · <a href="#use-your-own-plan">Use your own plan</a> · <a href="CONTRIBUTING.md">Contribute</a></p>

<p align="center"><a href="https://permit-xray.vercel.app"><img src="docs/demo.webp" width="900" alt="A flat house plan rises into a see-through 3D building with 11 problems in red. A wall is dragged and one problem clears. Then the repair search fixes the other ten, one at a time."></a></p>

A plan can be sent back over a stair 5 cm too narrow or a bathroom with no vent. Permit X-ray finds those mistakes in a CAD drawing, shows where they are, and says which page of the regulation each comes from.

- **See it.** The flat drawing becomes a building you can look through.
- **Fix it.** One click searches for small changes that clear the problems, and says so if any are left.
- **Move it.** Drag a wall and watch the rules respond. It stops when a room, door or stair would no longer work.
- **Keep it.** Download the corrected plan as a DXF. Your plan never leaves your browser.

> **Not an official review.** It checks a selection of Maharashtra's rules for detached houses, and an architect must review every change. It has only been tried on made-up sample plans so far. [A real one would help a lot.](https://github.com/Aarya-Mhatre69/permit-xray/issues/new?template=plan-not-read.yml)

## How it works

```mermaid
flowchart LR
  A[DXF drawing] --> B[Building model]
  B --> C[Rule checks]
  C --> D[Repair search]
  D -->|patch| A
  E[Your drag] -->|patch| A
  B --> F[3D view]
  A --> G[Corrected DXF]
```

The drawing is the only source of truth. After every edit, the building, the checks and the 3D view are worked out from it again.

1. **Find the rooms.** Wall lines are cut at every crossing and joined into a planar graph. Walking its faces gives the rooms, so nobody has to outline them.
2. **Understand the building.** Each opening is tested on both sides to see what it joins. Rooms and doors become a graph, and any room with no path outside is reported.
3. **Check the rules.** The answer is **pass**, **fail** or **can't check**. If the drawing leaves something out, it is meant to say so, never to assume it is fine.
4. **Search for repairs.** Each proposed edit is tried on a copy, and every rule is checked again. Edits that break another rule, run a door into a wall or squash a room are thrown away. A best-first search combines the cheap ones that work.
5. **Keep edits as data.** One small patch is animated, undone and written to the new DXF.

There is no framework, build step or server. The only library is three.js, for drawing.

## What it checks

| | Checked | Can repair |
|---|---|---|
| Distance to the boundary, balcony depth and distance | Yes | Yes |
| Plinth, parapet and ceiling heights | Yes | Yes |
| Bathroom and toilet sizes, vents | Yes | Yes |
| Window area | Yes | Yes |
| Exit and bathroom doors, a way out of every room | Yes | Yes |
| Stair width and step height | Yes | Yes |
| Step depth, steps in one flight, ventilation shafts | Yes | Not yet |
| Floor space index, structure, fire, parking, drainage | No | No |

The rules come from [UDCPR 2020](https://cidco.maharashtra.gov.in/Upload/20260605160755069.pdf), updated 30 January 2025, for detached houses up to G+2. They live in [`rules/udcpr.json`](rules/udcpr.json) with their regulation number and page. Greater Mumbai and some other areas follow different rules.

The search looks for small changes but does not prove they are the smallest. It knows nothing about beams, columns, plumbing or what the family wants.

## Use your own plan

Save it as an **ASCII DXF** with units set (in AutoCAD, type `UNITS` and set the insertion scale). Draw walls as double lines. Layer names only need to contain these words:

| Layer contains | What goes on it |
|---|---|
| `WALL` | Wall faces, broken at openings |
| `DOOR`, `WINDOW` | A closed rectangle filling each opening, with a tag such as `D1` or `W2` nearby |
| `PLOT`, `ROAD` | The closed plot boundary, and the road edge as a line |
| `STAIR` | One closed outline per flight, with tread lines |
| `BALCONY`, `SHAFT` | Closed outlines |

Write a name inside each room, such as `KITCHEN` or `BEDROOM 1`.

<details>
<summary><b>Several floors, heights and window sizes</b></summary>

**Several floors.** On a layer containing `FRAME`, draw a closed frame around each floor with the text `LEVEL 0 GROUND FLOOR`. On a layer containing `DATUM`, put one point at the same corner of each floor.

**Heights.** A flat drawing cannot show these, so they are read from notes: `ROAD WIDTH 9.00`, `PLINTH 0.45`, `PARAPET 1.10`, `CLEAR HEIGHT 2.90`, `SLAB 0.15`, and `HT 2.60` inside a room.

**Door and window sizes.** Use schedule lines such as `W1 1.80 X 1.35`.

**Units.** Metres unless marked `MM` or `CM`. Schedule sizes can carry units too, such as `W1 1800 MM X 1350 MM`. Bare numbers of 100 or more are read as millimetres.

**Stair direction.** Optional: an arrow on a layer containing `STAIR-DIR`, and the text `UP`.

**What the download keeps.** Lines, shapes, text and points, in metres. Curves become short straight pieces and blocks are flattened. Line styles, hatching and dimensions are not carried over.

</details>

No plan to hand? Download a [sample](samples/house-with-mistakes.dxf) and change it.

## Run it yourself

```
git clone https://github.com/Aarya-Mhatre69/permit-xray
cd permit-xray
python serve.py
```

Open the printed URL (http://127.0.0.1:5211/ by default). If the port is busy, try `python serve.py 5300`. On Mac or Linux, use `python3`. Tests need Node 22 or newer: `npm test`.

The tests draw a correct house, plant one mistake at a time, and require exactly that mistake to be found, and fixed where a repair exists. The house is also turned, drawn in millimetres and feet, and shuffled. A hundred houses with randomly placed doors and windows are repaired too, and a separate audit checks that no opening ends up inside a wall.

## Contribute

You don't need to code. **A real plan that opens badly** or **a correction from an architect** helps most. If you do code, start with a [good first issue](https://github.com/Aarya-Mhatre69/permit-xray/labels/good%20first%20issue) and read [CONTRIBUTING.md](CONTRIBUTING.md).

## Credits

[MIT License](LICENSE). Built with [three.js](https://threejs.org) (MIT) and the [Jost](https://github.com/indestructible-type) typeface ([SIL Open Font License](fonts/OFL.txt)). The sample houses are fictional.

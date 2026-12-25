// Writes entities back out as a DXF drawing in metres.
export function writeDxf(entities) {
  const n = x => (Math.abs(x) < 5e-7 ? 0 : x).toFixed(6),
    clean = s => String(s).replace(/[\r\n]+/g, ' '),
    xy = (p, a = 10) => [a, n(p[0]), a + 10, n(p[1])];
  const one = e => e.type === 'line'
    ? [0, 'LINE', 8, clean(e.layer), ...xy(e.pts[0]), ...xy(e.pts[1], 11)]
    : e.type === 'poly'
      ? [0, 'LWPOLYLINE', 8, clean(e.layer), 90, e.pts.length, 70, e.closed ? 1 : 0, ...e.pts.flatMap(p => xy(p))]
      : e.type === 'text'
        ? [0, 'TEXT', 8, clean(e.layer), ...xy(e.pts[0]), 40, 0.2, 1, clean(e.text)]
        : e.type === 'point' ? [0, 'POINT', 8, clean(e.layer), ...xy(e.pts[0])] : [];
  return [0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1015', 9, '$INSUNITS', 70, 6, 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES', ...entities.flatMap(one), 0, 'ENDSEC', 0, 'EOF', ''].join('\n');
}

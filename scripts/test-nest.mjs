import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDxf, buildPart, writeDxf, scaleEntities, mirrorEntities, boundsOf } from '../src/dxf-core.js';
import { nest, checkPlacements, placementGeometry } from '../src/nest-core.js';
import { Worker } from 'node:worker_threads';

// No test dependency or browser is required: node scripts/test-nest.mjs
const pair = (...values) => values.join('\n') + '\n';
const documentDxf = (entities, blocks = '', units = 4) => pair(0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, units, 0, 'ENDSEC') +
  (blocks ? pair(0, 'SECTION', 2, 'BLOCKS') + blocks + pair(0, 'ENDSEC') : '') +
  pair(0, 'SECTION', 2, 'ENTITIES') + entities + pair(0, 'ENDSEC', 0, 'EOF');
const line = (x, y, xx, yy) => pair(0, 'LINE', 8, '0', 10, x, 20, y, 11, xx, 21, yy);
const rectangle = (w, h, x = 0, y = 0) => line(x, y, x + w, y) + line(x + w, y, x + w, y + h) + line(x + w, y + h, x, y + h) + line(x, y + h, x, y);
const polyline = (points, closed = true) => pair(0, 'LWPOLYLINE', 8, '0', 90, points.length, 70, closed ? 1 : 0) + points.map(([x, y, bulge = 0]) => pair(10, x, 20, y, 42, bulge)).join('');
const arc = (x, y, r, start, end) => pair(0, 'ARC', 10, x, 20, y, 40, r, 50, start, 51, end);
const circle = (x, y, r) => pair(0, 'CIRCLE', 10, x, 20, y, 40, r);
const almost = (actual, expected, tolerance = 0.011) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≈ ${expected} (tolerance ${tolerance})`);
const fromDxf = (text, id = 'part', quantity = 1) => ({ ...buildPart(parseDxf(text).entities), id, name: id, quantity });
const rectPart = (id, w, h, quantity = 1, x = 0, y = 0) => fromDxf(documentDxf(rectangle(w, h, x, y)), id, quantity);
const transform = (p, placement) => {
  const a = placement.angle * Math.PI / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a) + placement.x, y: p.x * Math.sin(a) + p.y * Math.cos(a) + placement.y };
};
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const segments = ring => ring.map((p, i) => [p, ring[(i + 1) % ring.length]]);
function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function segmentDistance(a, b, c, d) {
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}
function inRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
const inMaterial = (p, geometry) => inRing(p, geometry.outer) && !geometry.holes.some(h => inRing(p, h));
function validatePacking(parts, result, settings) {
  const geometries = result.placements.map(placement => {
    const part = parts.find(p => p.id === placement.partId);
    assert.ok(part, 'placement refers to a supplied part');
    const geometry = { ...placement, outer: part.outer.map(p => transform(p, placement)), holes: part.holes.map(h => h.map(p => transform(p, placement))) };
    const sheet = result.sheets[placement.sheet];
    for (const p of geometry.outer) {
      assert.ok(p.x >= settings.margin - 0.01 && p.y >= settings.margin - 0.01, 'inside lower sheet margins');
      assert.ok(p.x <= sheet.width - settings.margin + 0.01 && p.y <= sheet.height - settings.margin + 0.01, 'inside upper sheet margins');
    }
    return geometry;
  });
  for (let i = 0; i < geometries.length; i++) for (let j = i + 1; j < geometries.length; j++) {
    const a = geometries[i], b = geometries[j];
    if (a.sheet !== b.sheet) continue;
    const boundariesA = [a.outer, ...a.holes].flatMap(segments), boundariesB = [b.outer, ...b.holes].flatMap(segments);
    let distance = Infinity;
    for (const [p, q] of boundariesA) for (const [r, s] of boundariesB) distance = Math.min(distance, segmentDistance(p, q, r, s));
    assert.ok(distance >= settings.spacing - 0.01, `actual contour distance ${distance} >= spacing ${settings.spacing}`);
    assert.ok(!a.outer.some(p => inMaterial(p, b)) && !b.outer.some(p => inMaterial(p, a)), 'no material containment/overlap');
  }
}
const tests = [];
const test = (name, run) => tests.push({ name, run });

test('manual sample DXFs are readable with expected dimensions', () => {
  for (const [name, width, height] of [['rectangle-60x30', 60, 30], ['plate-with-hole', 80, 60], ['insert-bracket', 30, 40]]) {
    const part = fromDxf(readFileSync(new URL(`samples/${name}.dxf`, import.meta.url), 'utf8'));
    almost(part.bounds.width, width); almost(part.bounds.height, height);
  }
});
test('LINE rectangle, CRLF and physical unit metadata', () => {
  const parsed = parseDxf(documentDxf(rectangle(40, 20), '', 1).replaceAll('\n', '\r\n'));
  assert.equal(parsed.units, 1);
  assert.equal(parsed.entities.length, 4);
  const part = buildPart(parsed.entities);
  almost(part.bounds.width, 40); almost(part.bounds.height, 20); almost(part.area, 800);
});
test('LWPOLYLINE outer contour and CIRCLE hole', () => {
  const part = fromDxf(documentDxf(polyline([[0, 0], [60, 0], [60, 40], [0, 40]]) + circle(30, 20, 8)));
  almost(part.bounds.width, 60); almost(part.bounds.height, 40);
  assert.equal(part.holes.length, 1);
  // Chord approximation removes at most perimeter * 0.05 from the hole area.
  almost(part.area, 2400 - Math.PI * 64, 2 * Math.PI * 8 * 0.05);
});
test('rounded rectangle assembled from LINE and ARC', () => {
  const part = fromDxf(documentDxf(line(5, 0, 35, 0) + arc(35, 5, 5, 270, 360) + line(40, 5, 40, 15) + arc(35, 15, 5, 0, 90) + line(35, 20, 5, 20) + arc(5, 15, 5, 90, 180) + line(0, 15, 0, 5) + arc(5, 5, 5, 180, 270)));
  almost(part.bounds.width, 40); almost(part.bounds.height, 20); assert.equal(part.holes.length, 0);
});
test('INSERT block translation, uniform scale and rotation', () => {
  const block = pair(0, 'BLOCK', 2, 'BRACKET', 70, 0, 10, 0, 20, 0) + rectangle(20, 10) + pair(0, 'ENDBLK');
  const insert = pair(0, 'INSERT', 2, 'BRACKET', 10, 100, 20, 50, 41, 2, 42, 2, 50, 90);
  const part = fromDxf(documentDxf(insert, block));
  almost(part.bounds.width, 20); almost(part.bounds.height, 40); almost(part.bounds.minX, 80); almost(part.bounds.minY, 50);
});
test('nested INSERT honors block base points and terminates recursive blocks', () => {
  const inner = pair(0, 'BLOCK', 2, 'INNER', 70, 0, 10, 5, 20, 5) + rectangle(10, 20, 5, 5) + pair(0, 'ENDBLK');
  const middle = pair(0, 'BLOCK', 2, 'MIDDLE', 70, 0, 10, 0, 20, 0) + pair(0, 'INSERT', 2, 'INNER', 10, 10, 20, 20, 41, 2, 42, 2, 50, 90) + pair(0, 'ENDBLK');
  const part = fromDxf(documentDxf(pair(0, 'INSERT', 2, 'MIDDLE', 10, 100, 20, 50, 50, 90), inner + middle));
  almost(part.bounds.minX, 60); almost(part.bounds.minY, 20); almost(part.bounds.width, 20); almost(part.bounds.height, 40);
  const recursive = pair(0, 'BLOCK', 2, 'LOOP', 10, 0, 20, 0) + pair(0, 'INSERT', 2, 'LOOP', 10, 0, 20, 0) + pair(0, 'ENDBLK');
  const parsed = parseDxf(documentDxf(pair(0, 'INSERT', 2, 'LOOP', 10, 0, 20, 0), recursive));
  assert.ok(parsed.warnings.length > 0, 'recursion limit produces warning');
});
test('bulge semicircles produce circle bounds and closed contour', () => {
  const part = fromDxf(documentDxf(polyline([[0, 0, 1], [20, 0, 1]])));
  almost(part.bounds.width, 20); almost(part.bounds.height, 20); assert.ok(part.area > 310);
});
test('R12 POLYLINE / VERTEX / SEQEND', () => {
  const vertices = [[0, 0], [30, 0], [30, 12], [0, 12]];
  const text = pair(0, 'POLYLINE', 66, 1, 70, 1) + vertices.map(([x, y]) => pair(0, 'VERTEX', 10, x, 20, y)).join('') + pair(0, 'SEQEND');
  const part = fromDxf(documentDxf(text));
  almost(part.bounds.width, 30); almost(part.bounds.height, 12);
});
test('circle chord error stays below 0.05 mm for all supported units', () => {
  for (const [units, mm] of [[0, 1], [1, 25.4], [4, 1], [5, 10], [6, 1000]]) {
    const parsed = parseDxf(documentDxf(circle(0, 0, 30 / mm), '', units));
    assert.equal(parsed.units, units);
    const points = parsed.entities[0].points;
    for (let i = 1; i < points.length; i++) {
      const midpoint = { x: (points[i - 1].x + points[i].x) / 2, y: (points[i - 1].y + points[i].y) / 2 };
      assert.ok(30 - Math.hypot(midpoint.x, midpoint.y) * mm <= 0.050001, 'physical chord error');
    }
  }
});
test('source-unit override resamples curves to physical 0.05 mm tolerance', () => {
  const parsed = parseDxf(documentDxf(circle(0, 0, 5), '', 0));
  const scaled = scaleEntities(parsed.entities, 25.4)[0];
  assert.ok(scaled.points.length > parsed.entities[0].points.length, 'inch override increases sampling density');
  almost(scaled.radius, 127);
  for (let i = 1; i < scaled.points.length; i++) {
    const a = scaled.points[i - 1], b = scaled.points[i];
    assert.ok(127 - Math.hypot((a.x + b.x) / 2, (a.y + b.y) / 2) <= 0.050001, 'rescaled circle chord error');
  }
});
test('nested material islands conservatively fill affected holes', () => {
  const part = fromDxf(documentDxf(circle(0, 0, 20) + circle(0, 0, 10) + circle(0, 0, 4)));
  assert.equal(part.holes.length, 0, 'island cannot be omitted from collision material');
  assert.ok(part.warnings.includes('nestedIslands'));
  assert.equal(part.entities.length, 3, 'original cut contours remain exportable');
});
test('partial ELLIPSE and control-point SPLINE become sampled polylines', () => {
  const ellipse = pair(0, 'ELLIPSE', 10, 0, 20, 0, 11, 20, 21, 0, 40, 0.5, 41, 0, 42, Math.PI);
  const spline = pair(0, 'SPLINE', 70, 0, 71, 2, 72, 6, 73, 3, 40, 0, 40, 0, 40, 0, 40, 1, 40, 1, 40, 1, 10, 0, 20, 0, 10, 10, 20, 20, 10, 20, 20, 0);
  const parsed = parseDxf(documentDxf(ellipse + spline)); assert.equal(parsed.entities.length, 2);
  const [e, s] = parsed.entities;
  assert.equal(e.closed, false); almost(e.points[0].x, 20); almost(e.points.at(-1).x, -20);
  assert.ok(e.points.every(p => p.y >= -0.001));
  assert.ok(s.points.length > 3); almost(Math.max(...s.points.map(p => p.y)), 10, 0.05);
  const output = writeDxf([{ part: { entities: parsed.entities, name: 'curves' }, x: 5, y: 7, angle: 0 }], { includeSheet: false });
  const back = parseDxf(output); assert.equal(back.entities.length, 2); assert.ok(back.entities.every(e => e.type === 'POLYLINE'));
});
test('fit-only SPLINE uses sampled de Boor approximation', () => {
  const spline = pair(0, 'SPLINE', 70, 0, 71, 2, 74, 3, 11, 0, 21, 0, 11, 10, 21, 20, 11, 20, 21, 0);
  const parsed = parseDxf(documentDxf(spline));
  assert.equal(parsed.entities.length, 1);
  const entity = parsed.entities[0];
  assert.equal(entity.fitPoints.length, 3);
  assert.ok(entity.points.length > entity.fitPoints.length, 'fit vertices produce a sampled curve');
  almost(entity.points[0].x, 0); almost(entity.points[0].y, 0);
  almost(entity.points.at(-1).x, 20); almost(entity.points.at(-1).y, 0);
  almost(Math.max(...entity.points.map(p => p.y)), 10, 0.05);
  const scaled = scaleEntities(parsed.entities, 25.4)[0];
  assert.ok(scaled.points.length > entity.points.length, 'fit-only source can be resampled after unit override');
  const back = parseDxf(writeDxf([{ part: { name: 'fit-curve', entities: [scaled] }, x: 0, y: 0, angle: 0 }], { units: 4 }));
  assert.equal(back.entities[0].type, 'POLYLINE'); almost(back.entities[0].points.at(-1).x, 508);
});
test('unsupported objects counted, open paths warn, binary rejected', () => {
  const parsed = parseDxf(documentDxf(line(0, 0, 20, 10) + line(20, 10, 10, 20) + pair(0, 'TEXT', 1, 'ignored', 10, 0, 20, 0)));
  assert.ok(parsed.unsupported === 1 || parsed.unsupported?.count === 1 || Object.values(parsed.unsupported ?? {}).reduce((a, b) => a + b, 0) === 1);
  const part = buildPart(parsed.entities);
  assert.ok(part.warnings.length > 0); assert.ok(part.outer.length >= 3);
  assert.throws(() => parseDxf('AutoCAD Binary DXF\r\n\x1a\0'));
  assert.throws(() => parseDxf('0\nSECTION\n2'));
});
test('fixed sheets: actual geometry clearance, margin, copies and progress', () => {
  const parts = [rectPart('large', 30, 20, 3, -7, 13), rectPart('small', 14, 9, 4)];
  const settings = { sheetW: 85, sheetH: 60, spacing: 3, margin: 5, rotation: '90', allowInHoles: true, quality: 'normal' };
  let progress = 0;
  const result = nest(parts, settings, () => progress++);
  assert.equal(result.placements.length, 7); assert.equal(result.unplaced.length, 0); assert.ok(progress > 0);
  validatePacking(parts, result, settings);
});
test('rotated curved parts respect real contour clearance', () => {
  const parts = [fromDxf(documentDxf(circle(12, 12, 12)), 'round', 3), rectPart('bar', 26, 7, 3)];
  const settings = { sheetW: 100, sheetH: 65, spacing: 3.25, margin: 4, rotation: 'step', step: 45, allowInHoles: true, quality: 'fine' };
  const result = nest(parts, settings); assert.equal(result.placements.length, 6); validatePacking(parts, result, settings);
});
test('curve sampling envelope protects exact circle spacing and sheet margin', () => {
  // These octagons intentionally underestimate circles by a known chord error.
  // Assertions use the exact circle geometry rather than the supplied polygon.
  const radius = 4, sampleError = radius * (1 - Math.cos(Math.PI / 8)), center = { x: -11, y: 7 };
  const outer = Array.from({ length: 8 }, (_, i) => ({ x: center.x + radius * Math.cos(Math.PI / 8 + i * Math.PI / 4), y: center.y + radius * Math.sin(Math.PI / 8 + i * Math.PI / 4) }));
  const part = { id: 'coarse-circle', name: 'coarse-circle', outer, holes: [], sampleError, quantity: 8 };
  const settings = { sheetW: 30, sheetH: 30, spacing: 0.04, margin: 1, rotation: 'step', step: 30, quality: 'fine' };
  const result = nest([part], settings);
  assert.equal(result.placements.length, 8);
  for (const p of result.placements) {
    const sheet = result.sheets[p.sheet], c = transform(center, p);
    assert.ok(c.x - radius >= settings.margin - 0.01 && c.y - radius >= settings.margin - 0.01, 'exact circle lower margin');
    assert.ok(c.x + radius <= sheet.width - settings.margin + 0.01 && c.y + radius <= sheet.height - settings.margin + 0.01, 'exact circle upper margin');
  }
  for (let i = 0; i < result.placements.length; i++) for (let j = i + 1; j < result.placements.length; j++) {
    const a = result.placements[i], b = result.placements[j], ca = transform(center, a), cb = transform(center, b);
    if (a.sheet === b.sheet) assert.ok(Math.hypot(ca.x - cb.x, ca.y - cb.y) - radius * 2 >= settings.spacing - 0.01, 'exact circle clearance');
  }
});
test('small part nests in a hole when enabled', () => {
  const ring = fromDxf(documentDxf(polyline([[0, 0], [50, 0], [50, 50], [0, 50]]) + polyline([[8, 8], [42, 8], [42, 42], [8, 42]])), 'ring');
  const parts = [ring, rectPart('insert', 16, 16)];
  const settings = { sheetW: 60, sheetH: 60, spacing: 2, margin: 3, rotation: 'none', allowInHoles: true, quality: 'fine' };
  const result = nest(parts, settings); assert.equal(result.sheets.length, 1); assert.equal(result.placements.length, 2); validatePacking(parts, result, settings);
  const solid = nest(parts, { ...settings, allowInHoles: false }); assert.equal(solid.sheets.length, 2);
});
test('oversize part reported while other parts still pack', () => {
  const parts = [rectPart('oversize', 100, 100), rectPart('fits', 10, 10, 2)];
  const settings = { sheetW: 50, sheetH: 40, spacing: 2, margin: 3, rotation: '90', quality: 'fast' };
  const result = nest(parts, settings); assert.equal(result.placements.length, 2); assert.ok(result.unplaced.length > 0); validatePacking(parts, result, settings);
});
test('fixed-width strip and automatic rectangle', () => {
  const parts = [rectPart('strip', 22, 15, 5)];
  for (const sheetW of [50, null]) {
    const settings = { sheetW, sheetH: null, spacing: 3, margin: 5, rotation: '90', quality: 'normal' };
    const result = nest(parts, settings); assert.equal(result.placements.length, 5); assert.equal(result.sheets.length, 1); assert.ok(result.sheets[0].height > 0); validatePacking(parts, result, settings);
  }
});
test('sorting trials reduce sheet count and choose the lowest final used height', () => {
  const parts = [[16,13],[30,32],[28,19],[10,18]].map(([w,h], i) => rectPart(`sort-${i}`, w, h));
  // Area order needs two fixed sheets. Height order fits all four on one.
  for (const sheetH of [55, null]) {
    const settings = { sheetW: 65, sheetH, margin: 2, spacing: 2, rotation: 'none', quality: 'normal' };
    const result = nest(parts, settings);
    assert.equal(result.sheets.length, 1);
    assert.ok(result.sheets[0].bounds.maxY <= 50 + .011, 'sorting/search never regresses the previous 50 mm result');
    validatePacking(parts, result, settings);
  }
  const progress = [];
  const settings = { margin: 2, spacing: 2, rotation: 'none', quality: 'normal' };
  const automatic = nest(parts, settings, (done,total) => progress.push([done,total]));
  assert.equal(automatic.sheets.length, 1);
  // Automatic rectangles minimize material footprint, so a narrower, taller
  // result can improve on the previous 75 x 43.5 mm rectangle.
  assert.ok(automatic.sheets[0].width * automatic.sheets[0].height <= 3262.5);
  assert.ok(progress.every(([done,total], i) => total === progress[0][1] && (!i || done > progress[i-1][0])));
  assert.equal(progress.at(-1)[0], progress.at(-1)[1]);
  validatePacking(parts, automatic, settings);
});

test('R12 export roundtrip preserves entities, bulges and transformed bounds', () => {
  const part = fromDxf(documentDxf(polyline([[0, 0], [30, 0], [30, 20], [0, 20]]) + circle(15, 10, 3)), 'part:name/with*chars');
  const placements = [{ part, partId: part.id, sheet: 0, copy: 0, x: 70, y: 15, angle: 90 }];
  const output = writeDxf(placements, { units: 4, sheetW: 100, sheetH: 80, includeSheet: false });
  const parsed = parseDxf(output); assert.equal(parsed.units, 4); assert.equal(parsed.entities.length, part.entities.length);
  const rebuilt = buildPart(parsed.entities); almost(rebuilt.bounds.width, 20); almost(rebuilt.bounds.height, 30); almost(rebuilt.bounds.minX, 50); almost(rebuilt.bounds.minY, 15); assert.equal(rebuilt.holes.length, 1);
  const bulged = fromDxf(documentDxf(polyline([[0, 0, 1], [20, 0, 1]])), 'bulge');
  const roundtrip = buildPart(parseDxf(writeDxf([{ part: bulged, x: 0, y: 0, angle: 0 }], { units: 4, includeSheet: false })).entities);
  almost(roundtrip.bounds.width, bulged.bounds.width); almost(roundtrip.bounds.height, bulged.bounds.height);
});
test('export keeps ARC / LINE primitives and optional SHEET layer', () => {
  const entities = parseDxf(documentDxf(arc(10, 10, 5, 270, 90) + line(10, 15, 10, 5))).entities;
  const part = { name: 'arc:part/one', entities };
  const placements = [{ part, x: 40, y: 20, angle: 90 }];
  const parsed = parseDxf(writeDxf(placements, { units: 4, includeSheet: false }));
  assert.deepEqual(parsed.entities.map(e => e.type), ['ARC', 'LINE']);
  almost(parsed.entities[0].center.x, 30); almost(parsed.entities[0].center.y, 30); almost(parsed.entities[0].radius, 5);
  assert.ok(parsed.entities.every(e => !/[<>/\\":;?*|=]/.test(e.layer)));
  const withSheet = parseDxf(writeDxf(placements, { units: 4, includeSheet: true, sheetW: 100, sheetH: 80 }));
  assert.equal(withSheet.entities.length, 3); assert.equal(withSheet.entities.at(-1).layer, 'SHEET');
});
test('export separates source layers despite sanitized and case-insensitive collisions', () => {
  const a = { ...rectPart('source-a', 10, 5), name: 'a/b' };
  const b = { ...rectPart('source-b', 10, 5), name: 'a_b' };
  const c = { ...rectPart('source-c', 10, 5), name: 'A_B' };
  const reserved = { ...rectPart('source-sheet', 10, 5), name: 'sheet' };
  const placements = [a, { ...a }, b, c, reserved].map((part, i) => ({ part, partId: part.id, copy: i, x: i * 15, y: 0, angle: 0 }));
  const entities = parseDxf(writeDxf(placements, { units: 4, includeSheet: true, sheetW: 100, sheetH: 50 })).entities;
  assert.equal(entities.length, 21);
  const sourceLayers = [0, 4, 8, 12, 16].map(i => entities[i].layer);
  assert.equal(sourceLayers[0], sourceLayers[1], 'copies of one source share a layer');
  assert.equal(new Set(sourceLayers.map(s => s.toUpperCase())).size, 4, 'distinct sources have distinct case-insensitive layers');
  assert.ok(sourceLayers.every(s => s.toUpperCase() !== 'SHEET'), 'sheet layer is reserved for the board');
  assert.equal(entities.at(-1).layer, 'SHEET');
  assert.ok(sourceLayers.every(s => !/[<>/\\":;?*|=]/.test(s)), 'all generated layer names are legal');
});

function mixedFrcParts(quantities) {
  const holes = [[20,20],[60,20],[100,20],[140,20],[20,60],[60,60],[100,60],[20,100],[60,100]];
  const parts = [
    fromDxf(documentDxf(polyline([[0,0],[200,0],[0,200]]) + holes.map(([x,y]) => circle(x,y,4)).join('')), 'triangle', 6),
    fromDxf(documentDxf(polyline([[0,0],[120,0],[120,30],[30,30],[30,120],[0,120]])), 'L', 3),
    fromDxf(documentDxf(circle(40,40,40) + circle(40,40,27)), 'ring', 8),
    fromDxf(documentDxf(line(3,0,27,0) + arc(27,3,3,270,360) + line(30,3,30,17) + arc(27,17,3,0,90) + line(27,20,3,20) + arc(3,17,3,90,180) + line(0,17,0,3) + arc(3,3,3,180,270)), 'rounded', 20),
    fromDxf(documentDxf(rectangle(300,150) + rectangle(260,110,20,20)), 'frame', 3)
  ].map((p, i) => ({ ...p, quantity: quantities[i], sampleError: 0.05 }));
  return parts;
}

test('15 mixed FRC parts complete in a worker within three seconds', async () => {
  const parts = mixedFrcParts([2,1,3,8,1]);
  const settings = { sheetW: 600, sheetH: 400, spacing: 3, margin: 5, rotation: '90', quality: 'normal', allowInHoles: true };
  const worker = new Worker(`
    const { parentPort } = require('node:worker_threads');
    let start;
    global.self = { postMessage: data => parentPort.postMessage(data.type === 'result' ? { ...data, seconds: (performance.now() - start) / 1000 } : data) };
    import(${JSON.stringify(new URL('../src/nest-worker.js', import.meta.url).href)}).then(() => {
      parentPort.on('message', data => { start = performance.now(); self.onmessage({ data }); });
    });
  `, { eval: true });
  try {
    const done = new Promise((resolve, reject) => {
      worker.on('error', reject);
      worker.on('message', data => {
        if (data.type === 'error') reject(new Error(data.message));
        if (data.type === 'result') resolve(data);
      });
    });
    worker.postMessage({ parts, settings });
    const { result, seconds } = await done;
    console.log(`  15 parts (worker): ${seconds.toFixed(3)} s, utilization ${(100-result.waste).toFixed(2)}%, ${result.sheets.length} sheets`);
    assert.equal(result.placements.length, 15);
    assert.ok(seconds < 3, `worker took ${seconds.toFixed(3)} s (limit 3 s)`);
    validatePacking(parts, result, settings);
  } finally { await worker.terminate(); }
});

test('40 mixed FRC parts pack within five seconds with actual contour clearance', () => {
  const parts = mixedFrcParts([6,3,8,20,3]);
  const settings = { sheetW: 600, sheetH: 400, spacing: 3, margin: 5, rotation: '90', quality: 'normal', allowInHoles: true };
  const progress = [];
  const start = performance.now();
  const result = nest(parts, settings, (done,total) => progress.push([done,total]));
  const seconds = (performance.now() - start) / 1000;
  console.log(`  40 parts: ${seconds.toFixed(3)} s, ${result.searchTrials} trials, utilization ${(100-result.waste).toFixed(2)}%, ${result.sheets.length} sheets`);
  assert.equal(result.placements.length, 40);
  assert.equal(result.unplaced.length, 0);
  assert.ok(seconds < 5, `packing took ${seconds.toFixed(3)} s (limit 5 s)`);
  assert.ok(600 / result.gridSize <= 1200 + 1e-6, 'normal quality caps the sheet at 1200 columns');
  assert.ok(progress.every(([done,total], i) => total === progress[0][1] && (!i || done > progress[i-1][0])), 'one monotonic progress stream');
  assert.equal(progress.at(-1)[0], progress.at(-1)[1]);
  validatePacking(parts, result, settings);
});

test('asymmetric L with ARC and bulge mirrors, rotates, roundtrips and packs safely', () => {
  const source=fromDxf(documentDxf(polyline([[5,7],[45,7],[45,17],[15,17],[15,37],[5,37]])+arc(10,12,2,10,120)+polyline([[8,22,0.5],[8,30]],false)+circle(10,12,1)), 'L-original');
  const entities=mirrorEntities(source.entities);
  const mirrored={...buildPart(entities),id:'L-mirror',name:source.name,sourceName:source.name,mirrored:true,quantity:1};
  almost(mirrored.bounds.minX,0); almost(mirrored.bounds.minY,0);
  almost(mirrored.bounds.width,40); almost(mirrored.bounds.height,30);
  for (const e of source.entities) for (const p of e.points) assert.ok(entities.flatMap(e=>e.points).some(q=>Math.hypot(q.x-(45-p.x),q.y-(p.y-7))<1e-8));
  const a=entities.find(e=>e.type==='ARC'); almost(a.startAngle,60); almost(a.endAngle,170);
  assert.ok(entities.find(e=>e.vertices?.some(v=>v.bulge)).vertices.some(v=>v.bulge===-0.5));
  for(const angle of [0,37.5,90,225]) {
    const placement={part:mirrored,x:70,y:50,angle};
    const back=parseDxf(writeDxf([placement],{includeSheet:false}));
    assert.ok(back.entities.every(e=>e.layer==='L-original_MIR'));
    for(let i=0;i<entities.length;i++) {
      const expected=entities[i].points.map(p=>transform(p,placement)), actual=back.entities[i].points;
      for(const p of expected) assert.ok(actual.slice(1).some((q,j)=>pointSegmentDistance(p,actual[j],q)<=0.05001),'roundtrip reflected geometry');
      const b=boundsOf(expected), c=boundsOf(actual); almost(b.width,c.width,0.1); almost(b.height,c.height,0.1);
      for(const p of actual) assert.ok(expected.slice(1).some((q,j)=>pointSegmentDistance(p,expected[j],q)<=0.05001));
    }
    const exportedArc=back.entities.find(e=>e.type==='ARC');
    almost((exportedArc.endAngle-exportedArc.startAngle+360)%360,110);
  }
  const parts=[source,mirrored], settings={sheetW:140,sheetH:100,spacing:3,margin:5,rotation:'90',quality:'fine'};
  const result=nest(parts,settings); assert.equal(result.placements.length,2);
  assert.equal(new Set(result.placements.map(p=>p.partId)).size,2); validatePacking(parts,result,settings);
  const long={...mirrored,sourceName:'a'.repeat(50)};
  const layers=parseDxf(writeDxf([{part:long},{part:{...long,id:'another'}}])).entities.map(e=>e.layer);
  assert.ok(layers.every(l=>/^[A-Za-z0-9$_-]{1,31}$/.test(l)&&l.endsWith('_MIR')));
});

test('arbitrary rotation and output cm/in scale lines, circles, arcs, bulges, sheet and header extents', () => {
  const original=fromDxf(documentDxf(rectangle(60,30)+arc(12,12,4,20,160)+circle(20,12,3)+polyline([[30,5,.5],[40,5]],false)));
  for(const mirrored of [false,true]) {
    const part=mirrored ? {...original,entities:mirrorEntities(original.entities)} : original;
    const placement={part,x:75,y:60,angle:37.5};
    const mm=writeDxf([placement],{includeSheet:true,sheetW:200,sheetH:150});
    const reference=parseDxf(mm);
    for(const [units,code,scale] of [['cm',5,.1],['inch',1,1/25.4], [1,1,1/25.4]]) {
      const output=writeDxf([placement],{units,includeSheet:true,sheetW:200,sheetH:150});
      const back=parseDxf(output,{error:0.0001}); assert.equal(back.units,code);
      for(let i=0;i<reference.entities.length;i++) {
        const a=reference.entities[i],b=back.entities[i];assert.equal(a.type,b.type);
        const ab=boundsOf(a.points),bb=boundsOf(b.points);
        for(const key of ['minX','minY','maxX','maxY']) almost(bb[key],ab[key]*scale,.006);
        if(a.radius) {almost(b.radius,a.radius*scale,1e-9);almost(b.center.x,a.center.x*scale,1e-9);almost(b.center.y,a.center.y*scale,1e-9);}
        if(a.type==='ARC') {almost(b.startAngle,a.startAngle,1e-8);almost(b.endAngle,a.endAngle,1e-8);}
        if(a.vertices) a.vertices.forEach((v,j)=>{almost(b.vertices[j].x,v.x*scale,1e-9);almost(b.vertices[j].y,v.y*scale,1e-9);almost(b.vertices[j].bulge,v.bulge||0,1e-9);});
      }
      const header=output.split('$EXTMIN')[1].split('$EXTMAX');
      const values=text=>text.trim().split(/\s+/);
      const min=values(header[0]),max=values(header[1]);
      almost(+min[1],0);almost(+min[3],0);almost(+max[1],200*scale);almost(+max[3],150*scale);
    }
  }
});

test('manual placement validation catches overlap, clearance and margin overflow on each sheet', () => {
  const parts=[rectPart('a',10,10),rectPart('b',10,10)];
  const a={partId:'a',sheet:0,x:5,y:5,angle:0};
  const b={partId:'b',sheet:0,x:12,y:5,angle:0};
  const settings={sheetW:50,sheetH:50,margin:5,spacing:3};
  assert.deepEqual(checkPlacements(parts,[a,b],settings),[0,1]);
  assert.deepEqual(checkPlacements(parts,[a,{...b,x:17}],settings),[0,1]);
  assert.deepEqual(checkPlacements(parts,[a,{...b,x:18}],settings),[]);
  assert.deepEqual(checkPlacements(parts,[a,{...b,x:40.1}],settings),[1]);
  assert.deepEqual(checkPlacements(parts,[{...a,x:4.9}],settings),[0]);
  assert.deepEqual(checkPlacements(parts,[a,{...b,sheet:1}],settings),[]);
  const rotated={...a,x:20,y:20,angle:37.5};
  const box=placementGeometry(parts[0],rotated).bounds;
  almost(box.width,10*(Math.cos(37.5*Math.PI/180)+Math.sin(37.5*Math.PI/180)),1e-9);
  assert.deepEqual(checkPlacements(parts,[rotated],settings),[]);
});

test('manual validation uses concave polygons and empty holes rather than only bounding boxes', () => {
  const l=fromDxf(documentDxf(polyline([[0,0],[30,0],[30,10],[10,10],[10,30],[0,30]])),'l');
  const small=rectPart('small',5,5), placements=[{partId:'l',sheet:0,x:5,y:5,angle:0},{partId:'small',sheet:0,x:20,y:20,angle:0}];
  const settings={sheetW:80,sheetH:80,margin:5,spacing:3,allowInHoles:true};
  assert.deepEqual(checkPlacements([l,small],placements,settings),[]);
  const frame=fromDxf(documentDxf(rectangle(40,40)+rectangle(24,24,8,8)),'l');
  assert.deepEqual(checkPlacements([frame,small],placements,settings),[]);
  assert.deepEqual(checkPlacements([frame,small],placements,{...settings,allowInHoles:false}),[0,1]);
  assert.deepEqual(checkPlacements([frame,small],[placements[0],{...placements[1],x:14}],settings),[0,1]);
});

test('seeded search is reproducible, preserves copy identity and validates geometry', () => {
  const parts = [rectPart('a', 21, 13, 6), rectPart('b', 17, 9, 5)];
  const settings = {sheetW: 85, sheetH: 65, margin: 3, spacing: 2.3, rotation: '90', seed: 42, timeBudget: .15};
  const first = nest(parts, settings), second = nest(parts, settings);
  assert.deepEqual(first, second);
  for (const part of parts) assert.deepEqual(first.placements.filter(p => p.partId === part.id).map(p => p.copy).sort((a,b)=>a-b), Array.from({length:part.quantity},(_,i)=>i+1));
  validatePacking(parts, first, settings);
  assert.throws(() => nest(parts, {...settings,timeBudget:0}), /timeBudget/);
});

test('fractional cell dilation and 15 degree rotations retain geometric clearance', () => {
  const parts = [rectPart('bar', 19, 7, 4), fromDxf(documentDxf(polyline([[0,0],[18,0],[3,14]])), 'tri', 4)];
  for (const spacing of [.1, 1, 1.01, 2.7]) {
    const settings = {sheetW:70,sheetH:55,margin:2,spacing,rotation:'step',step:15,quality:'normal',timeBudget:.1};
    const result=nest(parts,settings);
    assert.equal(result.totalParts,8); validatePacking(parts,result,settings);
  }
});

test('fine-angle search fits a diamond that quarter-turn rotations cannot place', () => {
  const parts = [fromDxf(documentDxf(polyline([[0,10],[10,0],[20,10],[10,20]])), 'diamond', 2)];
  const settings = {sheetW:26,sheetH:26,margin:5,spacing:2,rotation:'step',step:15,timeBudget:.2};
  const result = nest(parts,settings);
  assert.equal(result.totalParts,2);
  assert.ok(result.placements.every(p => p.angle % 90 !== 0));
  validatePacking(parts,result,settings);
});

test('diagonally drawn slender rectangle is straightened unless rotation is disabled', () => {
  const outer = [[0,0],[200,0],[200,12],[0,12]].map(([x,y])=>({x:(x-y)/Math.SQRT2,y:(x+y)/Math.SQRT2}));
  const part = {id:'diagonal',outer,holes:[],quantity:1};
  const settings = {margin:5,spacing:3,timeBudget:.1,rotation:'90'};
  const result = nest([part],settings);
  const b = placementGeometry(part,result.placements[0]).bounds;
  almost(Math.max(b.width,b.height),200,1e-6);
  almost(Math.min(b.width,b.height),12,1e-6);
  validatePacking([part],result,settings);
  const unchanged = nest([part],{...settings,rotation:'none'});
  assert.equal(unchanged.placements[0].angle,0);
});

let failed = 0;
for (const { name, run } of tests) {
  try { await run(); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}\n${error.stack}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} tests passed`);
if (failed) process.exitCode = 1;

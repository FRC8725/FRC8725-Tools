// Dependency-free, DOM-free ASCII DXF geometry. Coordinates remain in file units.
const TAU = Math.PI * 2;
const rad = d => d * Math.PI / 180;
const deg = a => a * 180 / Math.PI;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const number = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
const unitMM = u => ({ 1: 25.4, 4: 1, 5: 10, 6: 1000 }[u] || 1);
const clonePoint = p => ({ x: p.x, y: p.y });
export function boundsOf(points) {
  if (!points.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
export function polygonArea(points) {
  let a = 0;
  for (let i = 0; i < points.length; i++) { const p = points[i], q = points[(i + 1) % points.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}
export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function arcPoints(center, radius, start, sweep, error) {
  if (!(radius > 0)) return [clonePoint(center)];
  const step = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - error / radius)));
  let n = Math.max(2, Math.ceil(Math.abs(sweep) / Math.max(step, 1e-6)));
  if (Math.abs(Math.abs(sweep) - TAU) < 1e-10) n = Math.ceil(n / 4) * 4;
  if (n > 200000) throw new Error('Geometry requires too many arc samples.');
  const parameters = Array.from({ length: n + 1 }, (_, i) => i / n);
  for (let axis = 0; axis < 4; axis++) {
    const delta = sweep > 0 ? ((axis * Math.PI / 2 - start) % TAU + TAU) % TAU : -(((start - axis * Math.PI / 2) % TAU + TAU) % TAU);
    const t = delta / sweep; if (t > 0 && t < 1) parameters.push(t);
  }
  parameters.sort((a, b) => a - b);
  return parameters.map(t => { const a = start + sweep * t; return { x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) }; });
}
function bulgePoints(a, b, bulge, error) {
  if (Math.abs(bulge) < 1e-12 || distance(a, b) < 1e-12) return [clonePoint(a), clonePoint(b)];
  const chord = distance(a, b), sweep = 4 * Math.atan(bulge);
  const offset = chord * (1 - bulge * bulge) / (4 * bulge);
  const center = { x: (a.x + b.x) / 2 - (b.y - a.y) / chord * offset, y: (a.y + b.y) / 2 + (b.x - a.x) / chord * offset };
  const points = arcPoints(center, distance(a, center), Math.atan2(a.y - center.y, a.x - center.x), sweep, error);
  points[0] = clonePoint(a); points[points.length - 1] = clonePoint(b); return points;
}
function samplePolyline(vertices, closed, error) {
  const points = [];
  const edges = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < edges; i++) { const a = vertices[i], b = vertices[(i + 1) % vertices.length]; for (const p of bulgePoints(a, b, a.bulge || 0, error).slice(0, -1)) points.push(p); }
  if (vertices.length) points.push(clonePoint(closed ? vertices[0] : vertices[vertices.length - 1]));
  return points;
}
function values(pairs, code) { return pairs.filter(p => p[0] === code).map(p => p[1]); }
function value(pairs, code, fallback = 0) { return pairs.find(p => p[0] === code)?.[1] ?? fallback; }
function pt(pairs, x = 10, y = 20) { return { x: number(value(pairs, x)), y: number(value(pairs, y)) }; }
function verticesFrom(pairs, xCode = 10, yCode = 20) {
  const vertices = [];
  for (const [c, v] of pairs) {
    if (c === xCode) vertices.push({ x: number(v), y: 0, bulge: 0 });
    else if (vertices.length && c === yCode) vertices[vertices.length - 1].y = number(v);
    else if (vertices.length && c === 42 && xCode === 10) vertices[vertices.length - 1].bulge = number(v);
  }
  return vertices;
}
function splinePoints(pairs, error) {
  let controls = verticesFrom(pairs), degree = Math.floor(number(value(pairs, 71, 3), 3));
  // Fit-only exports omit control vertices; use their fit vertices as a
  // clamped B-spline control polygon for the same de Boor approximation.
  if (!controls.length) controls = verticesFrom(pairs, 11, 21);
  if (!controls.length) return [];
  degree = Math.max(1, Math.min(degree, controls.length - 1));
  if (controls.length < 2) return controls.map(clonePoint);
  let knots = values(pairs, 40).map(Number), weights = values(pairs, 41).map(Number);
  if (knots.length !== controls.length + degree + 1 || knots.some((k, i) => !Number.isFinite(k) || (i && k < knots[i - 1]))) {
    knots = Array.from({ length: controls.length + degree + 1 }, (_, i) => i <= degree ? 0 : i >= controls.length ? 1 : (i - degree) / (controls.length - degree));
  }
  if (weights.length !== controls.length) weights = controls.map(() => 1);
  const start = knots[degree], end = knots[controls.length];
  const evaluate = u => {
    let span = controls.length - 1;
    if (u < end) for (let i = degree; i < controls.length; i++) if (u >= knots[i] && u < knots[i + 1]) { span = i; break; }
    const d = [];
    for (let j = 0; j <= degree; j++) { const index = span - degree + j, w = weights[index]; d.push([controls[index].x * w, controls[index].y * w, w]); }
    for (let r = 1; r <= degree; r++) for (let j = degree; j >= r; j--) {
      const i = span - degree + j, denominator = knots[i + degree - r + 1] - knots[i], a = denominator ? (u - knots[i]) / denominator : 0;
      d[j] = d[j].map((v, k) => (1 - a) * d[j - 1][k] + a * v);
    }
    return { x: d[degree][0] / (d[degree][2] || 1), y: d[degree][1] / (d[degree][2] || 1) };
  };
  const points = [evaluate(start)];
  // Each knot span is subdivided before adaptive refinement, including inflections.
  const subdivide = (a, b, pa, pb, depth) => {
    const m = (a + b) / 2, pm = evaluate(m), chordMid = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
    if (depth < 16 && distance(pm, chordMid) > error / 2) { subdivide(a, m, pa, pm, depth + 1); subdivide(m, b, pm, pb, depth + 1); }
    else points.push(pb);
  };
  const unique = [...new Set(knots.filter(k => k >= start && k <= end))];
  for (let k = 0; k < unique.length - 1; k++) for (let j = 0; j < 8; j++) {
    const a = unique[k] + (unique[k + 1] - unique[k]) * j / 8, b = unique[k] + (unique[k + 1] - unique[k]) * (j + 1) / 8;
    subdivide(a, b, evaluate(a), evaluate(b), 0);
  }
  return points;
}
function readEntity(type, pairs, error) {
  const layer = String(value(pairs, 8, '0'));
  if (type === 'LINE') { const start = pt(pairs), end = pt(pairs, 11, 21); return { type, layer, start, end, points: [start, end], closed: false }; }
  if (type === 'LWPOLYLINE' || type === 'POLYLINE') {
    const vertices = verticesFrom(pairs), closed = Boolean(number(value(pairs, 70)) & 1);
    return { type: 'POLYLINE', layer, vertices, closed, points: samplePolyline(vertices, closed, error) };
  }
  if (type === 'ARC' || type === 'CIRCLE') {
    const center = pt(pairs), radius = Math.abs(number(value(pairs, 40))), startAngle = type === 'CIRCLE' ? 0 : number(value(pairs, 50)), endAngle = type === 'CIRCLE' ? 360 : number(value(pairs, 51));
    let sweep = type === 'CIRCLE' ? TAU : ((rad(endAngle - startAngle) % TAU) + TAU) % TAU;
    if (type === 'ARC' && sweep === 0) sweep = TAU;
    return { type, layer, center, radius, startAngle, endAngle, closed: type === 'CIRCLE', points: arcPoints(center, radius, rad(startAngle), sweep, error) };
  }
  if (type === 'ELLIPSE') {
    const center = pt(pairs), major = pt(pairs, 11, 21), ratio = number(value(pairs, 40, 1), 1), startParam = number(value(pairs, 41)), endParam = number(value(pairs, 42, TAU), TAU);
    let sweep = endParam - startParam; if (sweep <= 0) sweep += TAU;
    const radius = Math.max(Math.hypot(major.x, major.y), Math.abs(ratio) * Math.hypot(major.x, major.y));
    const steps = Math.max(8, Math.ceil(sweep / Math.max(1e-6, 2 * Math.acos(Math.max(-1, Math.min(1, 1 - error / (radius || 1)))))));
    if (steps > 200000) throw new Error('Geometry requires too many ellipse samples.');
    const parameters = Array.from({ length: steps + 1 }, (_, i) => startParam + sweep * i / steps);
    // Include analytic extrema so preview and packing bounds do not clip ellipses.
    for (const root of [Math.atan2(-major.y * ratio, major.x), Math.atan2(major.x * ratio, major.y)]) {
      for (let k = -4; k <= 6; k++) { const a = root + k * Math.PI; if (a > startParam && a < startParam + sweep) parameters.push(a); }
    }
    parameters.sort((a, b) => a - b);
    const points = parameters.map(a => ({ x: center.x + major.x * Math.cos(a) - major.y * ratio * Math.sin(a), y: center.y + major.y * Math.cos(a) + major.x * ratio * Math.sin(a) }));
    return { type, layer, center, major, ratio, startParam, endParam, points, closed: Math.abs(sweep - TAU) < 1e-8, sourcePairs: pairs, sourceMatrix: [1, 0, 0, 1, 0, 0] };
  }
  if (type === 'SPLINE') { const points = splinePoints(pairs, error), closed = Boolean(number(value(pairs, 70)) & 1); if (closed && points.length && distance(points[0], points.at(-1)) > 1e-10) points.push(clonePoint(points[0])); return { type, layer, points, closed, controlPoints: verticesFrom(pairs), fitPoints: verticesFrom(pairs, 11, 21), sourcePairs: pairs, sourceMatrix: [1, 0, 0, 1, 0, 0] }; }
  return null;
}
function applyMatrix(p, m) { return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }; }
function multiply(a, b) { return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]]; }
function affineEntity(entity, matrix) {
  const points = entity.points.map(p => applyMatrix(p, matrix));
  const sx = Math.hypot(matrix[0], matrix[1]), sy = Math.hypot(matrix[2], matrix[3]);
  const similarity = Math.abs(sx - sy) < 1e-9 * Math.max(1, sx, sy) && Math.abs(matrix[0] * matrix[2] + matrix[1] * matrix[3]) < 1e-9 * Math.max(1, sx * sy);
  const determinant = matrix[0] * matrix[3] - matrix[1] * matrix[2];
  if (!similarity && !['LINE', 'ELLIPSE', 'SPLINE'].includes(entity.type)) return { type: 'POLYLINE', layer: entity.layer, vertices: points.map(p => ({ ...p, bulge: 0 })), points, closed: entity.closed, approximated: true, sourceEntity: entity.sourceEntity || entity, approximationMatrix: entity.approximationMatrix ? multiply(matrix, entity.approximationMatrix) : matrix };
  const out = { ...entity, points };
  if (entity.sourceMatrix) out.sourceMatrix = multiply(matrix, entity.sourceMatrix);
  if (entity.approximationMatrix) out.approximationMatrix = multiply(matrix, entity.approximationMatrix);
  if (entity.start) out.start = applyMatrix(entity.start, matrix);
  if (entity.end) out.end = applyMatrix(entity.end, matrix);
  if (entity.center) out.center = applyMatrix(entity.center, matrix);
  if (entity.vertices) out.vertices = entity.vertices.map(p => ({ ...applyMatrix(p, matrix), bulge: (p.bulge || 0) * (determinant < 0 ? -1 : 1) }));
  if (entity.controlPoints) out.controlPoints = entity.controlPoints.map(p => applyMatrix(p, matrix));
  if (entity.fitPoints) out.fitPoints = entity.fitPoints.map(p => applyMatrix(p, matrix));
  if (entity.major) out.major = { x: matrix[0] * entity.major.x + matrix[2] * entity.major.y, y: matrix[1] * entity.major.x + matrix[3] * entity.major.y };
  if (entity.radius != null) out.radius = entity.radius * sx;
  if (entity.type === 'ARC') {
    const first = points[0], last = points.at(-1);
    out.startAngle = deg(Math.atan2(first.y - out.center.y, first.x - out.center.x)); out.endAngle = deg(Math.atan2(last.y - out.center.y, last.x - out.center.x));
    if (determinant < 0) { [out.startAngle, out.endAngle] = [out.endAngle, out.startAngle]; out.points.reverse(); }
  }
  return out;
}
export function transformEntity(entity, x = 0, y = 0, angle = 0) {
  if (typeof x === 'object') { const o = x; x = o.x || 0; y = o.y || 0; angle = o.angle || 0; }
  const c = Math.cos(rad(angle)), s = Math.sin(rad(angle)); return affineEntity(entity, [c, s, -s, c, x, y]);
}
export function mirrorEntities(entities) {
  const reflected = entities.map(e => affineEntity(e, [-1, 0, 0, 1, 0, 0]));
  const b = boundsOf(reflected.flatMap(e => e.points.concat(exactCircularExtrema(e))));
  return reflected.map(e => transformEntity(e, -b.minX, -b.minY));
}
export function scalePart(part, scale) {
  if (!(scale > 0) || !Number.isFinite(scale)) throw new Error('Invalid unit scale.');
  const rebuilt = buildPart(scaleEntities(part.entities, scale));
  return { ...part, ...rebuilt, warnings: [...new Set([...(part.warnings || []), ...rebuilt.warnings])] };
}
export function scaleEntities(entities, scale, error = 0.05) {
  if (!(scale > 0) || !Number.isFinite(scale)) throw new Error('Invalid unit scale.');
  if (!(error > 0) || !Number.isFinite(error)) throw new Error('Invalid sampling tolerance.');
  return entities.map(entity => {
    const out = affineEntity(entity, [scale, 0, 0, scale, 0, 0]);
    if (out.sourceEntity && out.approximationMatrix) {
      const m = out.approximationMatrix, stretch = Math.hypot(m[0], m[1], m[2], m[3]);
      const fresh = scaleEntities([out.sourceEntity], 1, error / (stretch || 1))[0];
      out.points = fresh.points.map(p => applyMatrix(p, m));
      out.vertices = out.points.map(p => ({ ...p, bulge: 0 }));
    } else if (out.type === 'CIRCLE' || out.type === 'ARC') {
      let sweep = out.type === 'CIRCLE' ? TAU : ((rad(out.endAngle - out.startAngle) % TAU) + TAU) % TAU;
      if (!sweep) sweep = TAU;
      out.points = arcPoints(out.center, out.radius, rad(out.startAngle || 0), sweep, error);
    } else if (out.type === 'POLYLINE') out.points = samplePolyline(out.vertices, out.closed, error);
    else if (out.sourcePairs && out.sourceMatrix) {
      const m = out.sourceMatrix;
      // Frobenius norm is a conservative upper bound on affine stretching.
      const stretch = Math.hypot(m[0], m[1], m[2], m[3]);
      const fresh = readEntity(out.type, out.sourcePairs, error / (stretch || 1));
      out.points = fresh.points.map(p => applyMatrix(p, m));
    }
    return out;
  });
}
export function parseDxf(text) {
  if (typeof text !== 'string' || /^AutoCAD Binary DXF/i.test(text) || text.includes('\u0000')) throw new Error('Binary DXF is not supported; save as ASCII DXF.');
  const lines = text.replace(/^\uFEFF/, '').replace(/\r/g, '').split('\n');
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  if (!lines.length || lines.length % 2) throw new Error('Invalid ASCII DXF: group codes and values must form pairs.');
  const pairs = [];
  for (let i = 0; i < lines.length; i += 2) { if (!/^\s*\d+\s*$/.test(lines[i])) throw new Error(`Invalid DXF group code at line ${i + 1}.`); pairs.push([Number(lines[i]), lines[i + 1].trim()]); }
  let units = 0;
  const unitIndex = pairs.findIndex(([c, v]) => c === 9 && v === '$INSUNITS');
  if (unitIndex >= 0) units = number(pairs[unitIndex + 1]?.[1]);
  const records = [], sections = new Map();
  let section = '', current = null;
  for (let i = 0; i < pairs.length; i++) {
    const [code, val] = pairs[i];
    if (code === 0 && val === 'SECTION') { section = pairs[++i]?.[1] || ''; current = null; continue; }
    if (code === 0 && val === 'ENDSEC') { section = ''; current = null; continue; }
    if (!['ENTITIES', 'BLOCKS'].includes(section)) continue;
    if (code === 0) { current = { type: val.toUpperCase(), pairs: [], section }; records.push(current); if (!sections.has(section)) sections.set(section, []); sections.get(section).push(current); }
    else if (current) current.pairs.push([code, val]);
  }
  if (!sections.has('ENTITIES')) throw new Error('DXF has no ENTITIES section.');
  const blocks = new Map(); let block = null;
  for (const record of sections.get('BLOCKS') || []) {
    if (record.type === 'BLOCK') { block = { base: pt(record.pairs), records: [] }; blocks.set(String(value(record.pairs, 2, '')).toUpperCase(), block); }
    else if (record.type === 'ENDBLK') block = null;
    else if (block) block.records.push(record);
  }
  const entities = [], warnings = []; let unsupported = 0;
  const error = 0.05 / unitMM(units), identity = [1, 0, 0, 1, 0, 0];
  function expand(list, matrix, depth) {
    for (let i = 0; i < list.length; i++) {
      const record = list[i], { type, pairs: data } = record;
      if (type === 'INSERT') {
        const name = String(value(data, 2, '')).toUpperCase(), reference = blocks.get(name);
        if (!reference || depth >= 8) { unsupported++; warnings.push(!reference ? `Missing block: ${name}` : `Block nesting limit: ${name}`); continue; }
        const p = pt(data), sx = number(value(data, 41, 1), 1), sy = number(value(data, 42, 1), 1), a = rad(number(value(data, 50))), c = Math.cos(a), s = Math.sin(a);
        const columns = Math.max(1, Math.min(1000, number(value(data, 70), 1))), rows = Math.max(1, Math.min(1000, number(value(data, 71), 1)));
        if (columns * rows > 10000) throw new Error('INSERT array is too large.');
        for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
          const dx = col * number(value(data, 44)), dy = row * number(value(data, 45));
          const local = [c * sx, s * sx, -s * sy, c * sy, p.x + c * dx - s * dy - c * sx * reference.base.x + s * sy * reference.base.y, p.y + s * dx + c * dy - s * sx * reference.base.x - c * sy * reference.base.y];
          expand(reference.records, multiply(matrix, local), depth + 1);
        }
        continue;
      }
      let source = data;
      if (type === 'POLYLINE') {
        source = [...data];
        while (i + 1 < list.length && list[i + 1].type === 'VERTEX') {
          const vertex = list[++i].pairs;
          source.push([10, value(vertex, 10)], [20, value(vertex, 20)], [42, value(vertex, 42)]);
        }
        if (list[i + 1]?.type === 'SEQEND') i++;
        // Header coordinates are elevation, not an extra vertex.
        source = source.filter(([c], index) => index >= data.length || ![10, 20, 30].includes(c));
      }
      if (['SEQEND', 'VERTEX', 'ENDBLK'].includes(type)) continue;
      // Nested nonuniform INSERTs can introduce shear; the Frobenius norm bounds
      // its stretch even when the two transformed axes are no longer orthogonal.
      const scale = Math.max(Math.hypot(matrix[0], matrix[1], matrix[2], matrix[3]), 1);
      const entity = readEntity(type, source, error / scale);
      if (!entity) { unsupported++; continue; }
      if (!entity.points.length || entity.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) { warnings.push(`Invalid ${type} geometry skipped.`); unsupported++; continue; }
      const transformed = affineEntity(entity, matrix);
      if (transformed.approximated) warnings.push('Nonuniform block scaling: curved geometry converted to polylines.');
      entities.push(transformed);
      if (entities.length > 100000) throw new Error('DXF contains too many entities.');
    }
  }
  expand(sections.get('ENTITIES'), identity, 0);
  return { entities, units, unsupported, warnings: [...new Set(warnings)] };
}
export function convexHull(points) {
  const sorted = points.map(clonePoint).sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = list => { const h = []; for (const p of list) { while (h.length >= 2 && cross(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } return h; };
  const low = half(sorted), high = half([...sorted].reverse()); return low.slice(0, -1).concat(high.slice(0, -1));
}
export function buildPart(input, tol = 0.01) {
  const entities = Array.isArray(input) ? input : input.entities;
  const warnings = [], loops = [], open = [], openPaths = [];
  for (const entity of entities) {
    if (!entity.points?.length) continue;
    const p = entity.points.map(clonePoint);
    if (entity.closed || p.length > 2 && distance(p[0], p.at(-1)) <= tol) { if (distance(p[0], p.at(-1)) <= tol) p.pop(); if (p.length >= 3) loops.push(p); }
    else open.push(p);
  }
  while (open.length) {
    let chain = open.shift(), found = true;
    while (found && distance(chain[0], chain.at(-1)) > tol) {
      found = false;
      for (let i = 0; i < open.length; i++) {
        let p = open[i];
        if (distance(chain.at(-1), p.at(-1)) <= tol) p = [...p].reverse();
        if (distance(chain.at(-1), p[0]) <= tol) { chain.push(...p.slice(1)); open.splice(i, 1); found = true; break; }
        if (distance(chain[0], p[0]) <= tol) p = [...p].reverse();
        if (distance(chain[0], p.at(-1)) <= tol) { chain = p.slice(0, -1).concat(chain); open.splice(i, 1); found = true; break; }
      }
    }
    if (chain.length >= 4 && distance(chain[0], chain.at(-1)) <= tol) { chain.pop(); loops.push(chain); }
    else openPaths.push(chain);
  }
  loops.sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
  const allPoints = entities.flatMap(e => e.points || []);
  let outer = loops[0], holes = [];
  if (!outer) { outer = convexHull(allPoints); warnings.push('noClosedOutline'); }
  else {
    holes = loops.slice(1).filter((loop, i) => pointInPolygon(loop[0], outer) && loops.slice(0, i + 1).filter(parent => pointInPolygon(loop[0], parent)).length % 2 === 1);
    // A single outer + holes representation cannot express material islands inside
    // holes. Fill the entire affected hole for packing so no material is omitted.
    const simpleHoles = holes.filter(hole => !loops.some(loop => loop !== hole && loop !== outer && pointInPolygon(loop[0], hole)));
    if (simpleHoles.length !== holes.length) warnings.push('nestedIslands');
    holes = simpleHoles;
    if (loops.some(loop => loop !== outer && !pointInPolygon(loop[0], outer))) warnings.push('disconnectedOutlines');
  }
  if (outer.length < 3 || Math.abs(polygonArea(outer)) < 1e-12) throw new Error('DXF has no usable two-dimensional outline.');
  const area = Math.max(0, Math.abs(polygonArea(outer)) - holes.reduce((s, p) => s + Math.abs(polygonArea(p)), 0));
  return { entities, outer, holes, openPaths, bounds: boundsOf(allPoints), area, warnings };
}
// R12 圖層名只允許英數、$、-、_，最長 31 字：去掉副檔名，其他字元換成底線
function legalLayer(name) {
  const base = String(name || '').replace(/\.dxf$/i, '').replace(/[^A-Za-z0-9$_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  return base || 'PART';
}
function exactCircularExtrema(entity) {
  if (entity.type === 'CIRCLE' || entity.type === 'ARC') {
    const points = [], start = ((entity.startAngle || 0) % 360 + 360) % 360;
    let sweep = entity.type === 'CIRCLE' ? 360 : ((entity.endAngle - entity.startAngle) % 360 + 360) % 360;
    if (!sweep) sweep = 360;
    for (let angle = 0; angle < 360; angle += 90) {
      if ((angle - start + 360) % 360 <= sweep + 1e-10) points.push({ x: entity.center.x + entity.radius * Math.cos(rad(angle)), y: entity.center.y + entity.radius * Math.sin(rad(angle)) });
    }
    return points;
  }
  if (entity.type === 'POLYLINE' && entity.vertices?.length) {
    const points = [], vertices = entity.vertices, edges = entity.closed ? vertices.length : vertices.length - 1;
    for (let i = 0; i < edges; i++) {
      const a = vertices[i], b = vertices[(i + 1) % vertices.length];
      // An infinite chord tolerance leaves only endpoints and analytic cardinal
      // extrema; no dense resampling is needed to obtain exact bulge bounds.
      if (a.bulge) points.push(...bulgePoints(a, b, a.bulge, Infinity));
    }
    return points;
  }
  return [];
}
export function writeDxf(placedParts, opts = {}) {
  const rows = [], pairs = (...items) => { for (let i = 0; i < items.length; i += 2) rows.push(String(items[i]), typeof items[i + 1] === 'number' ? String(Number(items[i + 1].toFixed(10))) : String(items[i + 1])); };
  const transformed = [], partLayers = new Map(), usedLayers = new Set(opts.includeSheet ? ['SHEET'] : []);
  for (const placement of placedParts) {
    const part = placement.part || placement;
    const identity = part.id ?? placement.partId ?? part;
    let layer = partLayers.get(identity);
    if (!layer) {
      const base = legalLayer(part.sourceName || part.name || placement.name || placement.partId || part.id);
      const mirrorSuffix = part.mirrored ? '_MIR' : '';
      layer = base + mirrorSuffix;
      for (let suffix = 2; usedLayers.has(layer.toUpperCase()); suffix++) {
        const ending = `_${suffix}`;
        layer = base.slice(0, 31 - ending.length - mirrorSuffix.length) + ending + mirrorSuffix;
      }
      usedLayers.add(layer.toUpperCase()); partLayers.set(identity, layer);
    }
    for (const entity of part.entities || []) transformed.push({ ...transformEntity(entity, placement.x || 0, placement.y || 0, placement.angle || 0), layer });
  }
  if (opts.includeSheet) {
    const sheets = opts.sheets || [{ width: opts.sheetW, height: opts.sheetH, x: 0, y: 0 }];
    for (const sheet of sheets) {
      const x = sheet.x || 0, y = sheet.y || 0, w = sheet.width || sheet.sheetW, h = sheet.height || sheet.sheetH;
      if (!(w > 0 && h > 0)) continue;
      const vertices = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
      transformed.push({ type: 'POLYLINE', layer: 'SHEET', vertices, closed: true, points: vertices });
    }
  }
  // The nesting model always uses millimetres; convert the complete drawing,
  // including sheet outlines, before deriving the header extents.
  const units = ({ mm: 4, cm: 5, inch: 1, in: 1 })[opts.units] ?? opts.units ?? 4;
  const scale = 1 / unitMM(units);
  for (let i = 0; i < transformed.length; i++) transformed[i] = affineEntity(transformed[i], [scale, 0, 0, scale, 0, 0]);
  const bounds = boundsOf(transformed.flatMap(e => e.points.concat(exactCircularExtrema(e))));
  pairs(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, units, 9, '$EXTMIN', 10, bounds.minX, 20, bounds.minY, 30, 0, 9, '$EXTMAX', 10, bounds.maxX, 20, bounds.maxY, 30, 0, 0, 'ENDSEC');
  const layers = [...new Set(transformed.map(e => e.layer))];
  pairs(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, layers.length);
  for (const layer of layers) pairs(0, 'LAYER', 2, layer, 70, 0, 62, 7, 6, 'CONTINUOUS');
  pairs(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  for (const entity of transformed) {
    const { type, layer } = entity;
    if (type === 'LINE') pairs(0, 'LINE', 8, layer, 10, entity.start.x, 20, entity.start.y, 30, 0, 11, entity.end.x, 21, entity.end.y, 31, 0);
    else if (type === 'ARC' || type === 'CIRCLE') {
      pairs(0, type, 8, layer, 10, entity.center.x, 20, entity.center.y, 30, 0, 40, entity.radius);
      if (type === 'ARC') pairs(50, ((entity.startAngle % 360) + 360) % 360, 51, ((entity.endAngle % 360) + 360) % 360);
    } else {
      let vertices = entity.vertices || entity.points;
      if (entity.closed && vertices.length > 1 && distance(vertices[0], vertices.at(-1)) < 1e-9) vertices = vertices.slice(0, -1);
      pairs(0, 'POLYLINE', 8, layer, 66, 1, 10, 0, 20, 0, 30, 0, 70, entity.closed ? 1 : 0);
      for (const vertex of vertices) pairs(0, 'VERTEX', 8, layer, 10, vertex.x, 20, vertex.y, 30, 0, 42, vertex.bulge || 0);
      pairs(0, 'SEQEND', 8, layer);
    }
  }
  pairs(0, 'ENDSEC', 0, 'EOF'); return rows.join('\r\n') + '\r\n';
}

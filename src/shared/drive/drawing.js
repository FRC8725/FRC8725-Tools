/**
 * 傳動件外形（皮帶、鏈條、齒輪比三頁共用）。全部在世界座標（mm）做成 Path2D，
 * 配置沒變就重複使用，平移縮放只換變換矩陣，不重算幾何。
 *
 * HTD-5M：節距 5 mm、齒高 2.06 mm、節線差 0.5715 mm、皮帶總厚 3.8 mm（Gates HTD 規格）
 * 滾子鏈：鏈輪齒溝以節圓上的滾子座為圓心，半徑略大於滾子（ANSI B29.1 近似畫法）
 */
const TAU = Math.PI * 2;
const BELT = { pitch: 5, pld: 0.5715, toothH: 2.06, back: 1.17 };

const polygon = (pts, path = new Path2D()) => {
  pts.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
  path.closePath();
  return path;
};

/** 鏈輪外形（圓心在原點、相位 0）：齒尖在外徑，齒溝是滾子座的半圓。 */
export function sprocketShape(N, R, Ro, rollerD) {
  const pts = [];
  const rs = (rollerD / 2) * 1.03;
  for (let j = 0; j < N; j++) {
    const th = (j * TAU) / N;
    pts.push({ x: Ro * Math.cos(th - Math.PI / N), y: Ro * Math.sin(th - Math.PI / N) });
    for (let q = 0; q <= 8; q++) {
      const phi = th - Math.PI / 2 - (q / 8) * Math.PI; // 往圓心那半邊
      pts.push({ x: R * Math.cos(th) + rs * Math.cos(phi), y: R * Math.sin(th) + rs * Math.sin(phi) });
    }
  }
  return polygon(pts);
}

/** HTD-5M 皮帶輪外形：外徑上每個齒溝是深 2.06、寬約 3.05 mm 的圓弧槽。 */
export function pulleyShape(N, Ro) {
  const pts = [];
  const w = Math.min(3.05 / 2, ((Math.PI * Ro) / N) * 0.75) / Ro;
  for (let j = 0; j < N; j++) {
    const th = (j * TAU) / N;
    const edge = th - Math.PI / N + w;
    pts.push({ x: Ro * Math.cos(edge), y: Ro * Math.sin(edge) });
    for (let q = 0; q <= 8; q++) {
      const u = -1 + q / 4;
      const r = Ro - BELT.toothH * Math.sqrt(Math.max(0, 1 - u * u));
      pts.push({ x: r * Math.cos(th + u * w), y: r * Math.sin(th + u * w) });
    }
  }
  return polygon(pts);
}

// 沿封閉折線放點：相鄰點的直線距離剛好 P（鏈條滾子；在鏈輪上剛好落在齒溝）
function placeByChord(pts, P, maxCount) {
  const n = pts.length;
  if (n < 2) return [];
  const out = [{ ...pts[0] }];
  let seg = 0;
  let cur = pts[0];
  while (out.length < maxCount) {
    let found = null;
    for (let s = seg; s < n && !found; s++) {
      const a = s === seg ? cur : pts[s];
      const b = pts[(s + 1) % n];
      const dx = b.x - a.x, dy = b.y - a.y, fx = a.x - cur.x, fy = a.y - cur.y;
      const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - P * P;
      const disc = B * B - 4 * A * C;
      if (A < 1e-12 || disc < 0) continue;
      const u = (-B + Math.sqrt(disc)) / (2 * A);
      if (u >= 0 && u <= 1) { found = { x: a.x + dx * u, y: a.y + dy * u }; seg = s; }
    }
    if (!found) break;
    out.push(found);
    cur = found;
  }
  const last = out[out.length - 1];
  if (out.length > 2 && Math.hypot(last.x - out[0].x, last.y - out[0].y) < P * 0.5) out.pop();
  return out;
}

// 沿封閉折線每隔弧長 P 放一點，並回傳該點的切線方向（皮帶齒）
function placeByArc(pts, P) {
  const n = pts.length;
  const cum = [0];
  for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(pts[i % n].x - pts[i - 1].x, pts[i % n].y - pts[i - 1].y));
  const count = Math.max(3, Math.round(cum[n] / P));
  const step = cum[n] / count;
  const out = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const s = k * step;
    while (seg < n - 1 && cum[seg + 1] < s) seg++;
    const a = pts[seg], b = pts[(seg + 1) % n];
    const L = cum[seg + 1] - cum[seg] || 1;
    const u = (s - cum[seg]) / L;
    out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, tx: (b.x - a.x) / L, ty: (b.y - a.y) / L });
  }
  return out;
}

const isCcw = (pts) => pts.reduce((sum, p, i) => { const q = pts[(i + 1) % pts.length]; return sum + p.x * q.y - q.x * p.y; }, 0) > 0;

/** 鏈條：內外鏈板交替＋滾子。marks 是滾子位置，給鏈輪對齊齒溝。 */
export function chainArt(pts, spec, links) {
  const marks = placeByChord(pts, spec.pitch, (links || 2000) + 2);
  const outer = new Path2D(), inner = new Path2D(), rollers = new Path2D();
  marks.forEach((a, k) => {
    const b = marks[(k + 1) % marks.length];
    const plate = k % 2 ? inner : outer;
    plate.moveTo(a.x, a.y);
    plate.lineTo(b.x, b.y);
    rollers.moveTo(a.x + spec.rollerD / 2, a.y);
    rollers.arc(a.x, a.y, spec.rollerD / 2, 0, TAU);
  });
  return { kind: 'chain', spec, line: polygon(pts), outer, inner, rollers, marks };
}

/** HTD 皮帶：本體（節線往外 1.17 mm、往內到齒根）＋梯形齒；雙面皮帶兩面都有齒。 */
export function beltArt(pts, doubleSided = false) {
  const inside = isCcw(pts) ? 1 : -1; // 逆時針時左手邊是內側
  const marks = placeByArc(pts, BELT.pitch);
  const off = ((BELT.back - BELT.pld) / 2) * -inside;
  const body = polygon(pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length], r = pts[(i - 1 + pts.length) % pts.length];
    const L = Math.hypot(q.x - r.x, q.y - r.y) || 1;
    return { x: p.x - ((q.y - r.y) / L) * off, y: p.y + ((q.x - r.x) / L) * off };
  }));
  const teeth = new Path2D();
  // 齒根寬 3.2 mm、齒頂寬 1.8 mm、高 2.06 mm；背面齒從背面長出去
  for (const side of doubleSided ? [1, -1] : [1]) {
    const base = side === 1 ? BELT.pld : BELT.back;
    for (const t of marks) {
      const nx = -t.ty * inside * side, ny = t.tx * inside * side;
      polygon([[-1.6, base - 0.1], [-0.9, base + BELT.toothH], [0.9, base + BELT.toothH], [1.6, base - 0.1]]
        .map(([u, h]) => ({ x: t.x + t.tx * u + nx * h, y: t.y + t.ty * u + ny * h })), teeth);
    }
  }
  return { kind: 'belt', line: polygon(pts), body, teeth, marks };
}

/** 在世界座標變換下畫皮帶或鏈條；px 是一個畫面像素的長度（mm）。 */
export function paintDrive(ctx, art, colors, px) {
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  if (art.kind === 'chain') {
    const { spec } = art;
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = spec.plateH * 0.82;
    ctx.stroke(art.inner);
    ctx.strokeStyle = colors.muted;
    ctx.lineWidth = spec.plateH;
    ctx.stroke(art.outer);
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.surface2;
    ctx.fill(art.rollers);
    ctx.strokeStyle = colors.primary;
    ctx.lineWidth = Math.max(px, 0.4);
    ctx.stroke(art.rollers);
  } else {
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = ctx.fillStyle = colors.primary;
    ctx.lineWidth = Math.max(2 * px, BELT.back + BELT.pld);
    ctx.stroke(art.body);
    ctx.fill(art.teeth);
  }
  ctx.restore();
}

/** 找最接近輪子節圓的帶齒／滾子，用它的角度當齒溝相位。 */
export function phaseFrom(marks, cx, cy, R) {
  let best = null;
  let gap = 1.5;
  for (const p of marks) {
    const d = Math.abs(Math.hypot(p.x - cx, p.y - cy) - R);
    if (d < gap) { gap = d; best = p; }
  }
  return best ? Math.atan2(best.y - cy, best.x - cx) : 0;
}

/** 兩輪開口皮帶（外公切線）的節線折線：A 的弧 → 切線 → B 的弧 → 切線。 */
export function twoWheelLoop(A, B, step = 0.3) {
  const d = Math.hypot(B.x - A.x, B.y - A.y);
  if (d <= Math.abs(A.r - B.r) + 1e-6) return null;
  const base = Math.atan2(B.y - A.y, B.x - A.x);
  const beta = Math.acos((A.r - B.r) / d);
  const out = [];
  const arc = (C, from, sweep) => {
    const n = Math.max(2, Math.ceil((sweep * C.r) / step));
    for (let k = 0; k <= n; k++) { const a = from + (sweep * k) / n; out.push({ x: C.x + C.r * Math.cos(a), y: C.y + C.r * Math.sin(a) }); }
  };
  arc(A, base + beta, TAU - 2 * beta); // 遠離 B 的那側
  arc(B, base - beta, 2 * beta);
  return out;
}

/** 多輪迴圈的節線折線：切線段＋輪上的弧。弧每 0.5 mm 一點，弦高誤差小於 0.003 mm。 */
export function loopPolyline(sol, wheels, step = 0.5) {
  const pts = [];
  sol.segs.forEach((seg, k) => {
    pts.push(seg.p1, seg.p2);
    const r = sol.wheels[seg.to], node = wheels[seg.to], next = sol.segs[(k + 1) % sol.segs.length];
    const from = Math.atan2(seg.p2.y - node.y, seg.p2.x - node.x);
    const to = Math.atan2(next.p1.y - node.y, next.p1.x - node.x);
    const turn = (a) => ((a % TAU) + TAU) % TAU;
    const sweep = r.drawCCW ? turn(to - from) : -turn(from - to);
    const steps = Math.max(2, Math.ceil((Math.abs(sweep) * r.r) / step));
    for (let j = 1; j < steps; j++) {
      const a = from + (sweep * j) / steps;
      pts.push({ x: node.x + r.r * Math.cos(a), y: node.y + r.r * Math.sin(a) });
    }
  });
  return pts;
}

// 多輪皮帶系統的幾何計算（純函式，不碰 DOM，可在 Node 直接測試）。
//
// 計算方法：皮帶節線長度 = 相鄰兩輪節圓之間的切線長 + 每個輪子上的包覆弧長。
// - 切線：兩輪接觸面相同（同在內側或同在外側）用外公切線；接觸面相反用內公切線（交叉）。
//   兩輪特例與 Wikipedia「Belt problem」的開口／交叉皮帶公式一致。
// - 節圓半徑：皮帶輪用 齒數 × 齒距 ÷ 2π；光面惰輪要加上皮帶表面到節線的距離，
//   依 Autodesk Inventor「Synchronous Belt Length Calculation」：
//     惰輪壓齒面：Dp = D + 2(a + ht)
//     惰輪壓背面：Dp = D + 2(H − a − ht)
//   a = 節線差 PLD，ht = 齒高，H = 皮帶總厚。HTD-5M 數值取自 MISUMI 規格表。
// - 嚙合齒數：齒數 × 包角 ÷ 360°（無條件捨去），額定扭力以 ≥ 6 齒嚙合為準（Gates 設計手冊）。

export const HTD5M = Object.freeze({
  pitch: 5.0,      // 齒距 mm
  toothH: 2.06,    // 齒高 ht（MISUMI H5M：h = 2.06）
  pld: 0.5715,     // 節線差 a（MISUMI H5M：PLD = 0.5715）
  totalH: 3.8,     // 單面皮帶總厚 H（MISUMI H5M：H = 3.8）
  minMesh: 6       // 小輪建議最少嚙合齒數（Gates）
});

// 滾子鏈條（ANSI）。節徑 PD = p ÷ sin(180°/N)、外徑 OD = p × (0.6 + cot(180°/N))：
// 來源 Machinery's Handbook（Roller Chain Sprockets）、Autodesk Inventor「Roller Chain Calculation Basics」、
// USA Roller Chain「Sprocket Diameter」說明。光面惰輪：滾子側 Dp = D + Dr（Autodesk Inventor），
// 背面（鏈板側）以鏈板高度一半估算。滾子直徑與鏈板高度取自 ANSI 尺寸表（Zoro／McMaster-Carr）。
export const CHAIN25 = Object.freeze({
  kind: 'chain', name: '#25', pitch: 6.35, rollerD: 3.302, plateH: 5.842, totalH: 5.842, toothH: 0, pld: 0, minMesh: 5
});
export const CHAIN35 = Object.freeze({
  kind: 'chain', name: '#35', pitch: 9.525, rollerD: 5.08, plateH: 8.839, totalH: 8.839, toothH: 0, pld: 0, minMesh: 5
});

const TAU = Math.PI * 2;

export function pulleyPitchRadius(teeth, spec = HTD5M) {
  if (spec.kind === 'chain') return spec.pitch / (2 * Math.sin(Math.PI / teeth));
  return (teeth * spec.pitch) / TAU;
}

// 皮帶輪外徑 = 節徑 − 2 × PLD；鏈輪外徑 = p × (0.6 + cot(180°/N))
export function pulleyOuterRadius(teeth, spec = HTD5M) {
  if (spec.kind === 'chain') return (spec.pitch * (0.6 + 1 / Math.tan(Math.PI / teeth))) / 2;
  return pulleyPitchRadius(teeth, spec) - spec.pld;
}

// 節線到皮帶（鏈條）外緣的最大距離（干涉檢查用）：皮帶齒面那側是齒高＋節線差（HTD-5M 2.63 mm），
// 背面是 1.17 mm；不分辨輪子在哪一側，一律取較大的一側，寧可多報也不要漏掉齒面碰撞。
function backClearance(spec) {
  if (spec.kind === 'chain') return spec.plateH / 2;
  return Math.max(spec.toothH + spec.pld, spec.totalH - spec.toothH - spec.pld);
}

// 輪子在節線上的有效半徑
// wheel: { kind: 'pulley' | 'idler', teeth, od, side: 'inside' | 'outside' }
// beltType: 'single'（單面齒）| 'double'（雙面齒）
export function effectiveRadius(wheel, beltType = 'single', spec = HTD5M) {
  if (wheel.kind === 'pulley') return pulleyPitchRadius(wheel.teeth, spec);
  const r = wheel.od / 2;
  if (spec.kind === 'chain') return wheel.side === 'inside' ? r + spec.rollerD / 2 : r + spec.plateH / 2;
  const toothSide = wheel.side === 'inside' || beltType === 'double';
  return toothSide ? r + spec.toothH + spec.pld : r + (spec.totalH - spec.toothH - spec.pld);
}

export function physicalRadius(wheel, spec = HTD5M) {
  return wheel.kind === 'pulley' ? pulleyOuterRadius(wheel.teeth, spec) : wheel.od / 2;
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

// 兩輪之間的切線。s = +1 輪子在皮帶左側（皮帶逆時針繞行時的內側），−1 在右側。
function tangent(c1, c2) {
  const dx = c2.x - c1.x, dy = c2.y - c1.y;
  const D = Math.hypot(dx, dy);
  const k = c2.s * c2.r - c1.s * c1.r;
  if (D < 1e-9 || Math.abs(k) >= D) return null;
  const beta = Math.atan2(dy, dx) + Math.acos(k / D); // 左法線方向
  const lx = Math.cos(beta), ly = Math.sin(beta);
  const p1 = { x: c1.x - c1.s * c1.r * lx, y: c1.y - c1.s * c1.r * ly };
  const p2 = { x: c2.x - c2.s * c2.r * lx, y: c2.y - c2.s * c2.r * ly };
  return { p1, p2, dir: beta - Math.PI / 2, len: Math.sqrt(D * D - k * k) };
}

function norm(a) {
  return ((a % TAU) + TAU) % TAU;
}

// 自動決定皮帶繞行順序。回傳 { order, excluded }。
// 1. 內側輪：皮帶張緊時會貼著所有內側輪的「凸包」走，所以用節圓取樣點求凸包，
//    依凸包上出現的先後排序；完全落在凸包裡面的內側輪碰不到皮帶，列入 excluded。
// 2. 外側輪：插入離它最近的那一段（兩個相鄰凸包輪之間），同一段內依沿線位置排序。
export function autoOrder(wheels, beltType = 'single', spec = HTD5M) {
  const idx = wheels.map((_, i) => i);
  const inside = idx.filter(i => wheels[i].side !== 'outside');
  const outside = idx.filter(i => wheels[i].side === 'outside');
  if (inside.length < 2) {
    const cx = wheels.reduce((a, w) => a + w.x, 0) / wheels.length;
    const cy = wheels.reduce((a, w) => a + w.y, 0) / wheels.length;
    return { order: idx.sort((a, b) => Math.atan2(wheels[a].y - cy, wheels[a].x - cx) - Math.atan2(wheels[b].y - cy, wheels[b].x - cx)), excluded: [], excludedOutside: [] };
  }

  const SAMPLES = 96;
  const pts = [];
  for (const i of inside) {
    const w = wheels[i];
    const r = effectiveRadius(w, beltType, spec);
    for (let k = 0; k < SAMPLES; k++) {
      const a = (k / SAMPLES) * TAU;
      pts.push({ x: w.x + r * Math.cos(a), y: w.y + r * Math.sin(a), i });
    }
  }
  pts.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let k = pts.length - 1; k >= 0; k--) {
    const p = pts[k];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1)); // 逆時針
  const ring = [];
  for (const p of hull) if (ring[ring.length - 1] !== p.i) ring.push(p.i);
  while (ring.length > 1 && ring[0] === ring[ring.length - 1]) ring.pop();
  // 同一個輪在凸包上只算一次（理論上不會重複出現）
  const seen = new Set();
  const ringU = ring.filter(i => (seen.has(i) ? false : seen.add(i)));
  const excluded = inside.filter(i => !seen.has(i));
  if (ringU.length < 2) return { order: idx, excluded: [], excludedOutside: [] };

  // 外側輪如果整個在皮帶外面（離凸包邊界的距離 ≥ 背面節圓半徑），皮帶碰不到它
  const poly = hull;
  const insidePoly = (x, y) => {
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
    }
    return true;
  };
  const distPoly = (x, y) => {
    let d = Infinity;
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      const vx = b.x - a.x, vy = b.y - a.y;
      const L2 = vx * vx + vy * vy || 1;
      const u = Math.max(0, Math.min(1, ((x - a.x) * vx + (y - a.y) * vy) / L2));
      d = Math.min(d, Math.hypot(x - (a.x + u * vx), y - (a.y + u * vy)));
    }
    return d;
  };
  const excludedOutside = [];
  const pushing = outside.filter(o => {
    const w = wheels[o];
    if (insidePoly(w.x, w.y) || distPoly(w.x, w.y) < effectiveRadius(w, beltType, spec)) return true;
    excludedOutside.push(o);
    return false;
  });

  // 凸包上跨兩個輪子的邊就是皮帶直線段；外側輪插進離它最近的那一段
  const bridges = [];
  for (let k = 0; k < hull.length; k++) {
    const a = hull[k], b = hull[(k + 1) % hull.length];
    if (a.i === b.i) continue;
    const ka = ringU.indexOf(a.i);
    bridges.push({ a, b, k: ka });
  }
  const buckets = ringU.map(() => []);
  for (const o of pushing) {
    const p = wheels[o];
    let best = 0, bestD = Infinity, bestU = 0;
    for (const br of bridges) {
      const vx = br.b.x - br.a.x, vy = br.b.y - br.a.y;
      const L2 = vx * vx + vy * vy || 1;
      const u = Math.max(0, Math.min(1, ((p.x - br.a.x) * vx + (p.y - br.a.y) * vy) / L2));
      const d = Math.hypot(p.x - (br.a.x + u * vx), p.y - (br.a.y + u * vy));
      if (d < bestD) { bestD = d; best = br.k; bestU = u; }
    }
    buckets[best].push({ o, u: bestU });
  }
  const order = [];
  ringU.forEach((r, k) => {
    order.push(r);
    buckets[k].sort((a, b) => a.u - b.u).forEach(x => order.push(x.o));
  });
  // 外側輪把皮帶往內推之後，原本沒算進去的輪子可能就在新的直線段上。
  // 皮帶段碰到它 → 把它插進那一段（內側輪皮帶從外面繞、外側輪壓皮帶背面），不要當成「穿過輪子」。
  const rest = excluded.concat(excludedOutside);
  for (let guard = 0; guard < rest.length * 2 && rest.length; guard++) {
    const sol = solveMultiBelt(order.map(i => wheels[i]), beltType, spec, { ccw: true });
    if (!sol.valid) break;
    let pick = null;
    for (const seg of sol.segs) {
      const vx = seg.p2.x - seg.p1.x, vy = seg.p2.y - seg.p1.y;
      const L = Math.hypot(vx, vy);
      if (L < 1e-6) continue;
      for (const k of rest) {
        const w = wheels[k];
        const u = ((w.x - seg.p1.x) * vx + (w.y - seg.p1.y) * vy) / (L * L);
        if (u <= 0 || u >= 1) continue;
        const side = (vx * (w.y - seg.p1.y) - vy * (w.x - seg.p1.x)) / L; // >0：在迴圈內側（逆時針的左邊）
        // 跟 checkInterference 用同一個「碰到」的距離，這裡插進去，那邊就不會再報穿過
        const r = Math.max(effectiveRadius(w, beltType, spec), physicalRadius(w, spec) + backClearance(spec) - 0.3);
        if (side <= -r || side >= r) continue;
        // 內側輪：輪心越靠迴圈內側越該繞進去；外側輪反過來
        const depth = w.side === 'outside' ? -side : side;
        if (!pick || depth > pick.depth) pick = { k, depth, after: seg.from };
      }
    }
    if (!pick) break;
    const trial = order.slice();
    trial.splice(pick.after + 1, 0, pick.k);
    const ts = solveMultiBelt(trial.map(i => wheels[i]), beltType, spec, { ccw: true });
    if (!ts.valid || ts.crossed || ts.warnings.some(w => w.code === 'wrapSuspicious')) break;
    order.splice(0, order.length, ...trial);
    rest.splice(rest.indexOf(pick.k), 1);
  }
  const restOut = rest.filter(i => wheels[i].side === 'outside');
  return { order, excluded: rest, excludedOutside: restOut };
}

function segmentsCross(a, b, c, d) {
  const cr = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cr(c, d, a), d2 = cr(c, d, b), d3 = cr(a, b, c), d4 = cr(a, b, d);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0)) &&
    Math.abs(d1) > 1e-9 && Math.abs(d2) > 1e-9 && Math.abs(d3) > 1e-9 && Math.abs(d4) > 1e-9;
}

// wheels：依皮帶繞行順序排列。回傳每段切線、每輪包角、總長與警告。
// opts.ccw = true：wheels 已確定是逆時針繞行（自動排序的結果），不再用面積猜方向。
export function solveMultiBelt(wheels, beltType = 'single', spec = HTD5M, opts = {}) {
  const warnings = [];
  if (!Array.isArray(wheels) || wheels.length < 2) {
    return { valid: false, error: 'tooFew', warnings };
  }
  // 拒絕非有限數值（壞資料不能算出 valid:true、長度 NaN）
  if (!wheels.every(w => w && Number.isFinite(+w.x) && Number.isFinite(+w.y) &&
      (w.kind === 'pulley' ? Number.isFinite(+w.teeth) && w.teeth > 0 : Number.isFinite(+w.od) && w.od > 0))) {
    return { valid: false, error: 'badInput', warnings };
  }

  // 以「內側輪」的中心多邊形判斷繞行方向；使用者順序若為順時針，內部反轉成逆時針計算。
  const insidePts = wheels.filter(w => w.side === 'inside');
  const area = polygonArea(insidePts.length >= 3 ? insidePts : wheels);
  const reversed = opts.ccw ? false : area < 0;
  const order = wheels.map((_, i) => i);
  if (reversed) order.reverse();

  const nodes = order.map(i => {
    const w = wheels[i];
    return {
      index: i,
      x: w.x, y: w.y,
      r: effectiveRadius(w, beltType, spec),
      s: w.side === 'outside' ? -1 : 1
    };
  });

  const n = nodes.length;
  const segs = [];
  for (let i = 0; i < n; i++) {
    const seg = tangent(nodes[i], nodes[(i + 1) % n]);
    if (!seg) {
      return { valid: false, error: 'overlap', pair: [nodes[i].index, nodes[(i + 1) % n].index], warnings };
    }
    seg.from = nodes[i].index;
    seg.to = nodes[(i + 1) % n].index;
    segs.push(seg);
  }

  const result = new Array(wheels.length);
  let spanLen = 0, arcLen = 0;
  for (const s of segs) spanLen += s.len;

  for (let i = 0; i < n; i++) {
    const node = nodes[i];
    const inSeg = segs[(i - 1 + n) % n], outSeg = segs[i];
    // 內側輪逆時針包覆，外側輪順時針包覆
    const wrap = node.s === 1 ? norm(outSeg.dir - inSeg.dir) : norm(inSeg.dir - outSeg.dir);
    const w = wheels[node.index];
    // 鏈條在鏈輪上是多邊形（每節是一條弦），包覆長度 = 嚙合節數 × 節距 = N × 包角 ÷ 2π × p，
    // 不是節圓弧長（Machinery's Handbook／ANSI 鏈長公式）；光面惰輪與皮帶仍用弧長。
    const chainSprocket = spec.kind === 'chain' && w.kind === 'pulley';
    const arc = chainSprocket ? (spec.pitch * w.teeth * wrap) / TAU : node.r * wrap;
    arcLen += arc;
    const startAng = Math.atan2(inSeg.p2.y - node.y, inSeg.p2.x - node.x);
    const endAng = Math.atan2(outSeg.p1.y - node.y, outSeg.p1.x - node.x);
    const mesh = w.kind === 'pulley' ? Math.floor((w.teeth * wrap) / TAU + 1e-9) : null;
    // 皮帶在世界座標依使用者順序前進；內側輪與皮帶同向旋轉
    const loopCCW = !reversed;
    const ccw = (node.s === 1) === loopCCW;
    result[node.index] = {
      index: node.index,
      r: node.r,
      wrap,
      wrapDeg: (wrap * 180) / Math.PI,
      arc,
      mesh,
      startAng, endAng,
      ccw,
      // 滾子鏈兩面對稱，鏈輪在內側或外側都是正常嚙合
      contact: (w.side === 'inside' || beltType === 'double' || chainSprocket) ? 'teeth' : 'back',
      // 使用者順序的皮帶方向下，弧從 startAng 依 drawCCW 方向畫到 endAng
      drawCCW: node.s === 1
    };

    if (w.kind === 'pulley' && w.side === 'outside' && beltType === 'single' && !chainSprocket) {
      warnings.push({ code: 'pulleyOnBack', index: node.index });
    }
    if (wrap > 1.75 * Math.PI) {
      warnings.push({ code: 'wrapSuspicious', index: node.index });
    } else if (wrap < 1e-3 && w.kind !== 'pulley') {
      warnings.push({ code: 'noContact', index: node.index });
    } else if (w.kind === 'pulley' && mesh < spec.minMesh) {
      warnings.push({ code: 'lowMesh', index: node.index, mesh });
    }
  }

  // 簡單閉合迴圈：內側包角總和 − 外側包角總和 = 360°；不等於時代表皮帶路徑交叉（8 字形）或順序有誤
  let signed = 0;
  for (const r of result) signed += wheels[r.index].side === 'outside' ? -r.wrap : r.wrap;
  let crossed = Math.abs(signed - TAU) > 1e-3;
  // 直線段互相交叉（皮帶糾纏）
  for (let i = 0; i < segs.length && !crossed; i++) {
    for (let j = i + 2; j < segs.length; j++) {
      if (i === 0 && j === segs.length - 1) continue;
      if (segmentsCross(segs[i].p1, segs[i].p2, segs[j].p1, segs[j].p2)) { crossed = true; break; }
    }
  }
  if (crossed) warnings.push({ code: 'pathCrossed' });

  const totalLen = spanLen + arcLen;
  const teethExact = totalLen / spec.pitch;
  return {
    valid: true,
    reversed,
    crossed,
    segs,
    wheels: result,
    spanLen,
    arcLen,
    totalLen,
    teethExact,
    teethUp: Math.ceil(teethExact - 1e-9),
    teethDown: Math.floor(teethExact + 1e-9),
    warnings
  };
}

// 干涉檢查：沿整條皮帶（直線段＋包覆弧）每約 1 mm 取一點，
// 檢查有沒有穿過「不是這一段兩端」的任何輪子；也檢查輪子本體互相重疊。
// wheels：全部輪子（含沒接觸皮帶的）；sol：已對應回 wheels 編號的求解結果。
export function checkInterference(wheels, sol, spec = HTD5M) {
  const issues = [];
  const n = wheels.length;
  const phys = wheels.map(w => physicalRadius(w, spec));
  // 皮帶節線離輪子表面至少要有「背面到節線」的距離
  const clear = phys.map(r => r + backClearance(spec) - 0.3);

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(wheels[i].x - wheels[j].x, wheels[i].y - wheels[j].y);
      if (d < phys[i] + phys[j] - 0.05) issues.push({ code: 'wheelsOverlap', a: i, b: j, index: i, index2: j });
    }
  }
  if (!sol || !sol.valid) return issues;

  const found = new Map();
  const test = (x, y, owners, from, to) => {
    for (let k = 0; k < n; k++) {
      if (owners.includes(k) || found.has(k)) continue;
      if (Math.hypot(x - wheels[k].x, y - wheels[k].y) < clear[k]) {
        found.set(k, { code: 'beltHitsWheel', index: k, from, to, x, y });
      }
    }
  };
  for (const seg of sol.segs) {
    const steps = Math.max(2, Math.ceil(seg.len));
    for (let q = 1; q < steps; q++) {
      const u = q / steps;
      test(seg.p1.x + (seg.p2.x - seg.p1.x) * u, seg.p1.y + (seg.p2.y - seg.p1.y) * u, [seg.from, seg.to], seg.from, seg.to);
    }
  }
  sol.wheels.forEach((r, i) => {
    if (!r || r.excluded || r.wrap <= 0) return;
    const steps = Math.max(2, Math.ceil(r.r * r.wrap));
    const dir = r.drawCCW ? 1 : -1;
    for (let q = 0; q <= steps; q++) {
      const a = r.startAng + dir * r.wrap * (q / steps);
      test(wheels[i].x + r.r * Math.cos(a), wheels[i].y + r.r * Math.sin(a), [i], i, i);
    }
  });
  found.forEach(v => issues.push(v));
  return issues;
}

// 只算長度（固定繞行順序），給張緊軌跡大量取樣用。失敗回傳 NaN。
export function beltLengthFixed(wheelsInOrder, beltType = 'single', spec = HTD5M) {
  const r = solveMultiBelt(wheelsInOrder, beltType, spec);
  return r.valid ? r.totalLen : NaN;
}

// 一鍵修復用的「連續」干涉量：輪子互相重疊的深度、皮帶穿進輪子的最大深度（mm）。
// checkInterference 只回答有沒有問題；這裡回答差多少，讓最佳化知道往哪邊移比較好。
export function interferenceDepth(wheels, sol, spec = HTD5M, step = 2) {
  const n = wheels.length;
  const phys = wheels.map(w => physicalRadius(w, spec));
  const clear = phys.map(r => r + backClearance(spec) - 0.3);
  let overlap = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(wheels[i].x - wheels[j].x, wheels[i].y - wheels[j].y);
      const need = phys[i] + phys[j] + 0.5;
      if (d < need) overlap += need - d;
    }
  }
  if (!sol || !sol.valid) return { overlap, belt: 0 };
  const worst = new Array(n).fill(0);
  const test = (x, y, a, b) => {
    for (let k = 0; k < n; k++) {
      if (k === a || k === b) continue;
      const pen = clear[k] + 0.5 - Math.hypot(x - wheels[k].x, y - wheels[k].y);
      if (pen > worst[k]) worst[k] = pen;
    }
  };
  for (const seg of sol.segs) {
    const steps = Math.max(2, Math.ceil(seg.len / step));
    for (let q = 1; q < steps; q++) {
      const u = q / steps;
      test(seg.p1.x + (seg.p2.x - seg.p1.x) * u, seg.p1.y + (seg.p2.y - seg.p1.y) * u, seg.from, seg.to);
    }
  }
  sol.wheels.forEach((r, i) => {
    if (!r || r.excluded || r.wrap <= 0) return;
    const steps = Math.max(2, Math.ceil((r.r * r.wrap) / step));
    const dir = r.drawCCW ? 1 : -1;
    for (let q = 0; q <= steps; q++) {
      const a = r.startAng + dir * r.wrap * (q / steps);
      test(wheels[i].x + r.r * Math.cos(a), wheels[i].y + r.r * Math.sin(a), i, i);
    }
  });
  return { overlap, belt: worst.reduce((a, b) => a + b, 0) };
}

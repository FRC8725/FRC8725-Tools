/**
 * 皮帶／鏈條的計算引擎：持有配置（state）與求解結果（sol），不碰 DOM，
 * 所以主執行緒（拖曳、表單）與 Worker（張緊軌跡、一鍵修復）跑的是同一份程式。
 */
import { solveMultiBelt, autoOrder, effectiveRadius, physicalRadius, checkInterference, interferenceDepth } from './geometry.js';
import { specOf, clampNum, COORD_MAX } from './model.js';

/** 移動輪子修不好的問題（皮帶輪壓在單面皮帶的背面）。 */
export const UNFIXABLE = new Set(['pulleyOnBack']);
const TIPS = ['notOnBelt', 'outsideNoContact', 'pathCrossed', 'lowMesh', 'noContact'];
const DANGERS = ['pulleyOnBack', 'wrapSuspicious', 'spanHitsWheel', 'outsideNoContact', 'beltHitsWheel', 'wheelsOverlap'];
export const isDanger = (w) => DANGERS.includes(w.code) || (w.code === 'lowMesh' && w.mesh < 3);

export function createEngine(initial, hint = null) {
  let state = initial;
  let sol = null;
  let orderHint = hint; // 上一次的自動繞行順序

  const spec = () => specOf(state.beltType);
  const faces = () => (state.beltType === 'double' ? 'double' : 'single');
  const radius = (w) => physicalRadius(w, spec());
  const targetLength = () => state.target.teeth * spec().pitch;
  const solveOrdered = (wheels, ccw) => solveMultiBelt(wheels, faces(), spec(), { ccw });

  /**
   * 自動繞行順序的遲滯：只要「哪些輪子在皮帶上」沒變，而且上一次的順序現在還可行（不交叉、不反折），
   * 就沿用上一次的順序，避免拖動幾 mm 皮帶路徑就整個翻到另一邊。
   */
  function solveWithHint(wheels, auto) {
    if (!orderHint || orderHint.n !== wheels.length) return null;
    const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
    if (!same(orderHint.order, auto.order) || !same(orderHint.excluded, auto.excluded)) return null;
    if (orderHint.order.every((x, k) => x === auto.order[k])) return null;
    const r = solveOrdered(orderHint.order.map((i) => wheels[i]), true);
    return r.valid && !r.crossed && !r.warnings.some((w) => w.code === 'wrapSuspicious' || w.code === 'noContact') ? r : null;
  }

  /** 依設定求解並把結果對應回清單編號；fast 時略過逐點干涉檢查。 */
  function solve(wheels = state.wheels, fast = false) {
    let order = wheels.map((_, i) => i);
    let excluded = [];
    let excludedOutside = [];
    let raw = null;
    if (state.autoOrder) {
      const auto = autoOrder(wheels, faces(), spec());
      ({ order, excluded, excludedOutside } = auto);
      raw = solveWithHint(wheels, auto);
      if (raw) { order = orderHint.order.slice(); raw.autoDiffers = true; }
      if (wheels === state.wheels) orderHint = { n: wheels.length, order: order.slice(), excluded: excluded.slice() };
    }
    raw ||= solveOrdered(order.map((i) => wheels[i]), state.autoOrder);
    const map = (k) => (k === undefined ? undefined : order[k]);
    raw.order = order;
    raw.excluded = excluded;
    if (raw.pair) raw.pair = raw.pair.map(map);
    raw.warnings = raw.warnings.map((w) => ({ ...w, index: map(w.index), from: map(w.from), to: map(w.to) }));
    for (const i of excluded) raw.warnings.push({ code: excludedOutside.includes(i) ? 'outsideNoContact' : 'notOnBelt', index: i });
    if (raw.valid) {
      const results = new Array(wheels.length);
      raw.wheels.forEach((r, k) => { results[map(k)] = { ...r, index: map(k) }; });
      for (const i of excluded) results[i] = { index: i, excluded: true, r: effectiveRadius(wheels[i], faces(), spec()), wrap: 0, wrapDeg: 0, mesh: null, contact: 'none', ccw: null };
      raw.wheels = results;
      raw.segs = raw.segs.map((g) => ({ ...g, from: map(g.from), to: map(g.to) }));
    }
    if (fast) return raw;
    raw.warnings.push(...checkInterference(wheels, raw, spec()));
    const hit = new Set(raw.warnings.filter((w) => w.code === 'beltHitsWheel').map((w) => w.index));
    raw.warnings = raw.warnings.filter((w) => !(w.code === 'notOnBelt' && hit.has(w.index)));
    return raw;
  }

  function tensionUsable() {
    const k = state.tension.idx;
    return state.target.mode === 'teeth' && k >= 0 && !!state.wheels[k] && !state.wheels[k].locked
      && !!sol && sol.valid && sol.order.includes(k) && state.target.teeth > 0;
  }

  /** 固定繞行順序，把輪 k 放到 (x, y) 時的長度；輪子重疊、皮帶交叉或沒壓到皮帶時回傳 NaN。 */
  function lengthWithWheelAt(k, x, y) {
    const { wheels } = state;
    const moved = { ...wheels[k], x, y };
    const r = radius(moved);
    for (let i = 0; i < wheels.length; i++) {
      if (i !== k && Math.hypot(wheels[i].x - x, wheels[i].y - y) < r + radius(wheels[i])) return NaN;
    }
    const s = solveOrdered(sol.order.map((i) => (i === k ? moved : wheels[i])), state.autoOrder);
    if (!s.valid || s.crossed || s.warnings.some((w) => w.code === 'wrapSuspicious' || w.code === 'noContact')) return NaN;
    return s.totalLen;
  }

  // 自由方向：沿長度梯度用牛頓法把輪子推到指定長度
  function projectToLength(k, x, y, goal) {
    const at = (px, py) => lengthWithWheelAt(k, px, py);
    const h = 0.05;
    for (let it = 0; it < 40; it++) {
      const f = at(x, y) - goal;
      if (!Number.isFinite(f)) return null;
      if (Math.abs(f) < 0.002) return { x, y };
      const gx = (at(x + h, y) - at(x - h, y)) / (2 * h);
      const gy = (at(x, y + h) - at(x, y - h)) / (2 * h);
      const g2 = gx * gx + gy * gy;
      if (!Number.isFinite(g2) || g2 < 1e-9) return null;
      let step = f / g2;
      const maxStep = 20 / Math.sqrt(g2);
      if (Math.abs(step) > maxStep) step = Math.sign(step) * maxStep;
      x -= step * gx;
      y -= step * gy;
    }
    return Math.abs(at(x, y) - goal) < 0.05 ? { x, y } : null;
  }

  /**
   * 沿固定方向找指定長度：由近到遠往兩邊掃描，回傳最靠近起點的解。處理三種情況：
   * 樣本點本身就幾乎等於目標；變號區間（二分法，碰到不可行點往可行那側縮）；
   * 相切根（|g| 局部最小且很小時用黃金分割找出來）。掃描範圍隨目標長度放大。
   */
  function solveAlong(k, x0, y0, dx, dy, goal) {
    const TOL = 0.002;
    const g = (s) => lengthWithWheelAt(k, x0 + dx * s, y0 + dy * s) - goal;
    const near = (s) => { const v = g(s); return Number.isFinite(v) && Math.abs(v) < 0.05 ? s : null; };
    const g0 = g(0);
    if (Math.abs(g0) < TOL) return { x: x0, y: y0 };
    const MAX = Math.max(600, goal * 0.6);
    const STEP = Math.max(0.5, MAX / 1200);
    const bisect = (lo, hi, glo) => {
      for (let it = 0; it < 60 && Math.abs(hi - lo) > 1e-5; it++) {
        const mid = (lo + hi) / 2;
        const gm = g(mid);
        if (!Number.isFinite(gm)) { hi = mid; continue; }
        if (Math.abs(gm) < TOL) return mid;
        if ((gm < 0) === (glo < 0)) { lo = mid; glo = gm; } else hi = mid;
      }
      return near((lo + hi) / 2);
    };
    const golden = (a, b) => {
      const R = 0.6180339887;
      const size = (s) => { const v = Math.abs(g(s)); return Number.isFinite(v) ? v : Infinity; };
      if (a > b) [a, b] = [b, a];
      for (let it = 0; it < 50; it++) {
        const c = b - R * (b - a), d = a + R * (b - a);
        if (size(c) < size(d)) b = d; else a = c;
      }
      return near((a + b) / 2);
    };
    const sides = [{ sign: 1, s: 0, g: g0, before: NaN }, { sign: -1, s: 0, g: g0, before: NaN }];
    for (let d = STEP; d <= MAX + 1e-9; d += STEP) {
      for (const p of sides) {
        const b = p.sign * d;
        const gb = g(b);
        let root = null;
        if (Math.abs(gb) < TOL) root = b;
        else if (Number.isFinite(p.g) && Number.isFinite(gb) && (p.g < 0) !== (gb < 0)) root = bisect(p.s, b, p.g);
        else if (Number.isFinite(p.g) && !Number.isFinite(gb)) {
          // 前面可行、這裡不可行：可行邊界附近可能剛好有根
          let lo = p.s, hi = b;
          for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2; if (Number.isFinite(g(mid))) lo = mid; else hi = mid; }
          const ge = g(lo);
          if (Math.abs(ge) < TOL) root = lo;
          else if (Number.isFinite(ge) && (ge < 0) !== (p.g < 0)) root = bisect(p.s, lo, p.g);
        } else if (Number.isFinite(p.before) && Number.isFinite(p.g) && Number.isFinite(gb)
          && Math.abs(p.g) < Math.abs(p.before) && Math.abs(p.g) < Math.abs(gb) && Math.abs(p.g) < STEP) {
          root = golden(p.s - p.sign * STEP, b);
        }
        if (root !== null) return { x: x0 + dx * root, y: y0 + dy * root };
        p.before = p.g;
        p.s = b;
        p.g = gb;
      }
    }
    return null;
  }

  function axisDir(axis, ref, x, y) {
    if (axis === 'x') return [1, 0];
    if (axis === 'y') return [0, 1];
    const r = state.wheels[ref] || state.wheels[0];
    const L = Math.hypot(x - r.x, y - r.y);
    return L < 1e-6 ? [1, 0] : [(x - r.x) / L, (y - r.y) / L];
  }

  /** 從 (x, y) 出發，把輪 k 調整到指定長度；做不到回傳 null。 */
  function solveWheelFor(k, axis, ref, x, y, goal) {
    if (axis === 'free') return projectToLength(k, x, y, goal);
    const [dx, dy] = axisDir(axis, ref, x, y);
    return solveAlong(k, x, y, dx, dy, goal);
  }

  const place = (w, p) => { w.x = +p.x.toFixed(3); w.y = +p.y.toFixed(3); };

  /** 把張緊輪移到剛好張緊的位置。 */
  function snapTension() {
    if (!tensionUsable()) return false;
    const { idx, axis, ref } = state.tension;
    const w = state.wheels[idx];
    const p = solveWheelFor(idx, axis, ref, w.x, w.y, targetLength());
    if (p) place(w, p);
    return !!p;
  }

  function applyTension() {
    return state.tension.auto && tensionUsable() && Math.abs(sol.totalLen - targetLength()) >= 0.005 && snapTension();
  }

  // 目標中心距：把輪 b 沿 a→b 方向放到指定距離（b 固定時改動 a）
  function applyCenter() {
    const { mode, a, b, center } = state.target;
    let A = state.wheels[a], B = state.wheels[b];
    if (mode !== 'center' || a === b || !A || !B || !(center > 0) || (A.locked && B.locked)) return false;
    if (B.locked) [A, B] = [B, A];
    const L = Math.hypot(B.x - A.x, B.y - A.y);
    if (Math.abs(L - center) < 0.0005) return false;
    const [ux, uy] = L < 1e-6 ? [1, 0] : [(B.x - A.x) / L, (B.y - A.y) / L];
    place(B, { x: A.x + ux * center, y: A.y + uy * center });
    return true;
  }

  function update() {
    sol = solve();
    if (applyCenter()) sol = solve();
    if (applyTension()) sol = solve();
    return sol;
  }

  /** 拖曳輪 i 到 (x, y)。拖張緊輪時換算成最接近的整數齒數再貼齊。回傳齒數是否改變。 */
  function dragTo(i, x, y) {
    const { wheels, target, tension } = state;
    const w = wheels[i];
    const snap = (v, old) => Math.round(clampNum(v, -COORD_MAX, COORD_MAX, old) * 2) / 2;
    w.x = snap(x, w.x);
    w.y = snap(y, w.y);
    let teethChanged = false;
    if (i === tension.idx && tension.auto && tensionUsable()) {
      const { axis, ref } = tension;
      const len = lengthWithWheelAt(i, x, y);
      if (Number.isFinite(len)) {
        const n = Math.max(20, Math.min(2000, Math.round(len / spec().pitch)));
        if (n !== target.teeth && solveWheelFor(i, axis, ref, x, y, n * spec().pitch)) { target.teeth = n; teethChanged = true; }
      }
      let from = { x, y };
      if (axis === 'line') {
        // 沿連線：拖曳決定方向，距離自動算
        const r = wheels[ref];
        const d = Math.hypot(w.x - r.x, w.y - r.y) || 1;
        const L = Math.hypot(x - r.x, y - r.y) || 1;
        from = { x: r.x + ((x - r.x) / L) * d, y: r.y + ((y - r.y) / L) * d };
      }
      const p = solveWheelFor(i, axis, ref, from.x, from.y, targetLength());
      if (p) place(w, p);
    }
    if (target.mode === 'center' && (i === target.a || i === target.b)) target.center = distance(target.a, target.b);
    sol = solve();
    return teethChanged;
  }

  const distance = (a, b) => Math.hypot(state.wheels[b].x - state.wheels[a].x, state.wheels[b].y - state.wheels[a].y);

  /** 把輪 k 放到 (x, y) 時沒有干涉（輪子不重疊、皮帶不碰到其他輪子）。 */
  function clearAt(k, x, y) {
    const wheels = state.wheels.map((w, i) => (i === k ? { ...w, x, y } : w));
    const s = solve(wheels, true);
    if (!s.valid) return false;
    const depth = interferenceDepth(wheels, s, spec());
    return depth.overlap <= 0 && depth.belt <= 0;
  }

  /** 換成較長／較短的現成長度時，各需要調多少。 */
  function suggestions() {
    if (!sol?.valid) return [];
    const { a, b } = state.target;
    const { wheels, tension } = state;
    const useT = tension.idx >= 0 && sol.order.includes(tension.idx);
    const swap = !useT && wheels[b]?.locked && wheels[a] && !wheels[a].locked;
    const k = useT ? tension.idx : swap ? a : b;
    const ref = useT ? tension.ref : swap ? b : a;
    if (!wheels[k] || !sol.order.includes(k)) return [];
    const w = wheels[k];
    return [...new Set([sol.teethUp, sol.teethDown])].map((teeth) => {
      const p = solveWheelFor(k, useT ? tension.axis : 'line', ref, w.x, w.y, teeth * spec().pitch);
      if (!p || !clearAt(k, p.x, p.y)) return { teeth, ok: false };
      const A = wheels[a];
      return {
        teeth, ok: true, k, useT,
        move: Math.hypot(p.x - w.x, p.y - w.y),
        dc: useT ? null : Math.hypot(p.x - A.x, p.y - A.y) - Math.hypot(w.x - A.x, w.y - A.y),
      };
    });
  }

  /** 張緊輪自由移動時「剛好張緊」的所有位置：取格點後用 marching squares 描出等長線。 */
  function tensionLocus() {
    if (!tensionUsable() || state.tension.axis !== 'free') return [];
    const k = state.tension.idx;
    const goal = targetLength();
    const pad = Math.max(120, goal * 0.25); // 長皮帶的張緊輪可能要移很遠
    const xs = state.wheels.map((w) => w.x), ys = state.wheels.map((w) => w.y);
    const minX = Math.min(...xs) - pad, minY = Math.min(...ys) - pad;
    const W = Math.max(1, Math.max(...xs) + pad - minX), H = Math.max(1, Math.max(...ys) + pad - minY);
    const NX = W >= H ? 170 : Math.max(40, Math.round((170 * W) / H));
    const NY = W >= H ? Math.max(40, Math.round((170 * H) / W)) : 170;
    const dx = W / NX, dy = H / NY;
    const f = new Float64Array((NX + 1) * (NY + 1));
    for (let j = 0, n = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) f[n++] = lengthWithWheelAt(k, minX + i * dx, minY + j * dy) - goal;

    const lines = [];
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const v = corners.map(([a, b]) => f[(j + b) * (NX + 1) + i + a]);
        if (!v.every(Number.isFinite)) continue;
        const pts = [];
        for (let e = 0; e < 4; e++) {
          const m = (e + 1) % 4;
          if ((v[e] < 0) === (v[m] < 0)) continue;
          const u = v[e] / (v[e] - v[m]);
          pts.push({ x: minX + (i + corners[e][0] + (corners[m][0] - corners[e][0]) * u) * dx, y: minY + (j + corners[e][1] + (corners[m][1] - corners[e][1]) * u) * dy });
        }
        if (pts.length >= 2) lines.push([pts[0], pts[1]]);
        if (pts.length === 4) lines.push([pts[2], pts[3]]);
      }
    }
    // 拿掉會讓皮帶碰到其他輪子的那幾段
    return lines.filter(([a, b]) => clearAt(k, (a.x + b.x) / 2, (a.y + b.y) / 2));
  }

  /** 主要中心距是哪兩個輪：有張緊輪時是參考輪與張緊輪，否則是目標設定的兩輪。 */
  function centerPair() {
    const { target, tension, wheels } = state;
    const k = tension.idx;
    if (target.mode !== 'teeth' || k < 0 || k >= wheels.length) return [target.a, target.b];
    const ref = tension.ref >= 0 && tension.ref < wheels.length && tension.ref !== k ? tension.ref : k === 0 ? 1 : 0;
    return [ref, k];
  }

  const offTarget = () => state.target.mode === 'teeth' && state.target.teeth > 0 && Math.abs(sol.totalLen - targetLength()) > 0.05;

  /** 要修的項目：danger 為有錯誤；warnings 是可修的警告；tension 表示還沒達到目標齒數。 */
  function issues() {
    if (!sol) return { danger: false, warnings: [], tension: false, invalid: false };
    if (!sol.valid) return { danger: true, warnings: [], tension: false, invalid: true };
    const warnings = sol.warnings.filter((w) => !UNFIXABLE.has(w.code) && (isDanger(w) || TIPS.includes(w.code)));
    return { danger: warnings.some(isDanger), warnings, tension: offTarget(), invalid: false };
  }
  function needsFix() {
    const { invalid, warnings, tension } = issues();
    return invalid || warnings.length > 0 || tension;
  }

  return {
    get state() { return state; },
    get sol() { return sol; },
    get orderHint() { return orderHint; },
    setState(next) { state = next; orderHint = null; },
    forgetOrder() { orderHint = null; },
    spec, faces, radius, targetLength, solve, update, dragTo, snapTension, tensionUsable, axisDir,
    suggestions, tensionLocus, centerPair, distance, issues, needsFix,
  };
}
export const hasTip = (code) => TIPS.includes(code);

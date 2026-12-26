/**
 * 一鍵修復：只移動沒固定的輪子（可以一次動好幾個），必要時加惰輪，最後收尾到剛好張緊。
 * 同步執行，跑在 Worker 裡；取消＝直接終止 Worker。
 */
import { effectiveRadius, interferenceDepth } from './geometry.js';
import { clone, MAX_WHEELS } from './model.js';
import { UNFIXABLE } from './engine.js';

const MAX_PASSES = 3;
const MAX_ADDED = 4;
const SEARCH_MS = 9000; // 移動與加惰輪
const TOTAL_MS = 12000; // 含張緊收尾
const CLEAN = 0.5; // 錯誤分數低於這個值就算沒有錯誤
const DIAGONAL = 0.7071;
const DIRECTIONS = [[1, 0], [-1, 0], [0, 1], [0, -1], [DIAGONAL, DIAGONAL], [-DIAGONAL, DIAGONAL], [DIAGONAL, -DIAGONAL], [-DIAGONAL, -DIAGONAL]];
const COARSE = [64, 32, 16, 8, 4, 2, 1, 0.5, 0.25, 0.1, 0.03];
const geometric = (from, ratio) => { const out = []; for (let d = from; d <= 400; d *= ratio) out.push(d); return out; };
const RAY = geometric(0.5, 1.15);
const NEAR_FAR = geometric(0.05, 1.12);
const now = () => performance.now();

/**
 * @param engine createEngine() 的結果，會直接被改成修好的配置
 * @param {boolean[]} placed 使用者親手放的輪子：第一輪先不動，真的解不開才動
 * @returns {{ outcome: 'solved'|'partial'|'noBetter'|'allLocked', noTension: boolean, unfixable: boolean, placed: boolean[] }}
 */
export function autoFix(engine, placed) {
  const original = clone(engine.state.wheels);
  const warnOnly = !engine.issues().danger;
  for (let pass = 1; ; pass++) {
    const keep = pass === 1 ? placed.slice() : [];
    const kept = keep.some(Boolean);
    const unfixable = engine.sol.warnings.some((w) => UNFIXABLE.has(w.code));
    const before = clone(engine.state.wheels);
    const found = improve(engine, keep, warnOnly, before.length - original.length);
    const done = (outcome, noTension = false) => ({ outcome, noTension, unfixable, placed });

    if (!found.better) {
      if (pass === 1 && kept) continue;
      if (pass > 1 && JSON.stringify(before) !== JSON.stringify(original)) return done('partial');
      return done(found.movable ? 'noBetter' : 'allLocked');
    }
    const next = found.wheels.map(({ added, ...w }) => ({ ...w, x: +w.x.toFixed(3), y: +w.y.toFixed(3) }));
    if (found.teeth) engine.state.target.teeth = found.teeth;
    engine.state.wheels = next;
    placed = next.map((w, i) => !!placed[i] && Math.abs(w.x - before[i].x) < 1e-3 && Math.abs(w.y - before[i].y) < 1e-3);
    engine.update();
    const solved = !engine.needsFix();
    if (solved || pass >= MAX_PASSES || (!kept && JSON.stringify(engine.state.wheels) === JSON.stringify(before))) {
      return done(solved ? 'solved' : 'partial', found.noTension);
    }
  }
}

function improve(engine, keep, warnOnly, alreadyAdded) {
  const { state, spec, solve, radius } = engine;
  const { target, tension } = state;
  const snap = clone(state.wheels);
  const origin = snap.map(({ x, y }) => ({ x, y }));
  const movable = snap.map((_, i) => i).filter((i) => !snap[i].locked && !keep[i]);
  const moveWeight = warnOnly ? 3 : 0.4; // 只有提醒時寧可小改
  const start = now();
  const deadline = start + SEARCH_MS;
  const timeUp = () => now() > deadline;
  let ignoreLength = false; // 加惰輪階段先不管長度，留給最後的張緊收尾

  /** 問題越嚴重分數越高，再加上移動距離，讓解越接近原本配置越好。errBad 不含長度誤差。 */
  function score(ws, goal = engine.targetLength()) {
    const s = solve(ws, true);
    const depth = interferenceDepth(ws, s.valid ? s : null, spec());
    let bad = depth.overlap * 400;
    let lengthBad = 0;
    if (!s.valid) {
      bad += 1e5;
      if (s.pair) {
        const [a, b] = s.pair.map((i) => ws[i]);
        bad += Math.max(0, radius(a) + radius(b) + 5 - Math.hypot(a.x - b.x, a.y - b.y)) * 400;
      }
    } else {
      bad += depth.belt * 400;
      const wanted = spec().minMesh + 0.3;
      s.wheels.forEach((r, i) => {
        if (!r || r.excluded || ws[i].kind !== 'pulley' || r.contact !== 'teeth') return;
        const mesh = (ws[i].teeth * r.wrap) / (Math.PI * 2);
        if (mesh < wanted) bad += (wanted - mesh) * 300;
      });
      for (const { code } of s.warnings) {
        if (code === 'wrapSuspicious' || code === 'pathCrossed' || code === 'outsideNoContact') bad += 3e4;
        else if (code === 'notOnBelt' || code === 'noContact') bad += 1.5e4;
      }
      if (target.mode === 'teeth' && target.teeth > 0) lengthBad = Math.abs(s.totalLen - goal) * 60;
      bad += lengthBad;
    }
    if (target.mode === 'center') {
      const A = ws[target.a], B = ws[target.b];
      if (A && B && A !== B && target.center > 0) bad += Math.abs(Math.hypot(A.x - B.x, A.y - B.y) - target.center) * 60;
    }
    let move = 0;
    origin.forEach((o, i) => { move += Math.hypot(ws[i].x - o.x, ws[i].y - o.y); });
    return { total: (ignoreLength ? bad - lengthBad : bad) + move * moveWeight, bad, errBad: bad - lengthBad, move, sol: s };
  }

  /** 圖案搜尋：每個可動輪往 8 個方向試，取最好的一個，步長從大到小。直接改 ws。 */
  function patternSearch(ws, wheels, steps = COARSE, until = deadline) {
    let cur = score(ws);
    for (const step of steps) {
      let improved = true;
      for (let round = 0; improved && round < 40; round++) {
        improved = false;
        for (const k of wheels) {
          const w = ws[k];
          const { x, y } = w;
          let pick = null;
          for (const [dx, dy] of DIRECTIONS) {
            w.x = x + dx * step;
            w.y = y + dy * step;
            const sc = score(ws);
            if (sc.total < (pick ? pick.sc.total : cur.total) - 1e-6) pick = { sc, x: w.x, y: w.y };
          }
          if (pick) { w.x = pick.x; w.y = pick.y; cur = pick.sc; improved = true; } else { w.x = x; w.y = y; }
          if (now() > until) return cur;
        }
      }
    }
    return cur;
  }

  /** 只動一個輪子、沿 24 個方向直線移動，找最好的起點。 */
  function bestRay() {
    let best = null;
    for (const k of movable) {
      for (let j = 0; j < 24 && !timeUp(); j++) {
        const angle = (j / 24) * Math.PI * 2;
        const ws = clone(snap);
        for (const d of RAY) {
          ws[k].x = origin[k].x + Math.cos(angle) * d;
          ws[k].y = origin[k].y + Math.sin(angle) * d;
          const { total } = score(ws);
          if (!best || total < best.total) best = { total, k, x: ws[k].x, y: ws[k].y };
        }
      }
    }
    return best;
  }

  const newIdler = (side) => ({ kind: 'idler', od: 22, teeth: 18, side, x: 0, y: 0, added: true });
  const at = (w, x, y) => ({ ...w, x: +x.toFixed(2), y: +y.toFixed(2) });

  /** 惰輪候選位置：有問題的輪子兩側（把皮帶往它身上壓或繞），加上每段皮帶的 1/4、1/2、3/4 處。 */
  function idlerCandidates(ws, s) {
    if (!s?.valid) return [];
    const out = [];
    const wanted = spec().minMesh + 0.3;
    const problems = new Set();
    s.wheels.forEach((r, i) => {
      if (!r || ws[i].kind !== 'pulley' || (r.contact && r.contact !== 'teeth')) return;
      if (r.excluded || (ws[i].teeth * r.wrap) / (Math.PI * 2) < wanted) problems.add(i);
    });
    s.warnings.forEach((w) => { if (['notOnBelt', 'noContact', 'lowMesh'].includes(w.code) && Number.isInteger(w.index)) problems.add(w.index); });

    for (const k of problems) {
      for (const seg of s.segs) {
        if (seg.from !== k && seg.to !== k) continue;
        const ux = (seg.p2.x - seg.p1.x) / (seg.len || 1), uy = (seg.p2.y - seg.p1.y) / (seg.len || 1);
        const [base, dir] = seg.from === k ? [seg.p1, 1] : [seg.p2, -1];
        for (const d of [10, 20, 35, 55, 85, 130]) {
          if (d > seg.len - 4) break;
          const px = base.x + ux * d * dir, py = base.y + uy * d * dir;
          for (const sign of [1, -1]) {
            for (const side of ['outside', 'inside']) {
              const w = newIdler(side);
              const r = effectiveRadius(w, engine.faces(), spec());
              for (const off of side === 'outside' ? [r - 4, r - 10, r - 18, r - 28] : [r + 4, r + 14, r + 28]) {
                out.push(at(w, px - uy * sign * off, py + ux * sign * off));
              }
            }
          }
        }
      }
    }
    const cx = ws.reduce((sum, w) => sum + w.x, 0) / ws.length, cy = ws.reduce((sum, w) => sum + w.y, 0) / ws.length;
    for (const seg of s.segs) {
      if (seg.len < 30) continue;
      for (const u of [0.25, 0.5, 0.75]) {
        const px = seg.p1.x + (seg.p2.x - seg.p1.x) * u, py = seg.p1.y + (seg.p2.y - seg.p1.y) * u;
        let nx = -(seg.p2.y - seg.p1.y) / seg.len, ny = (seg.p2.x - seg.p1.x) / seg.len;
        if ((px - cx) * nx + (py - cy) * ny < 0) { nx = -nx; ny = -ny; } // 指向迴圈外面
        for (const side of ['outside', 'inside']) {
          const w = newIdler(side);
          const r = effectiveRadius(w, engine.faces(), spec());
          const off = side === 'outside' ? r - 10 : r + 10; // 外側往內壓 10 mm；內側離線 10 mm 讓皮帶繞出去
          out.push(at(w, px + nx * off, py + ny * off));
        }
      }
    }
    return out;
  }

  function rankIdlers(ws, s, count) {
    const ranked = [];
    for (const wheel of idlerCandidates(ws, s)) {
      if (timeUp()) break;
      const q = score(ws.concat([wheel]));
      ranked.push({ wheel, value: q.errBad + q.move * moveWeight });
    }
    return ranked.sort((a, b) => a.value - b.value).slice(0, count);
  }

  const withAdded = (ws) => movable.concat(ws.map((_, i) => i).filter((i) => i >= origin.length));
  const refine = (ws, budget) => patternSearch(ws, withAdded(ws), COARSE.slice(2), Math.min(deadline, now() + budget));

  /** 加一個惰輪；單獨一個沒幫助時改試兩個一組。沒有更好的結果回傳 null。 */
  function addIdlers(ws, current, added, limit) {
    const ranked = rankIdlers(ws, current.sol.valid ? current.sol : solve(ws, true), 4);
    let best = null;
    for (const { wheel } of ranked) {
      const next = clone(ws).concat([clone(wheel)]);
      const sc = refine(next, 1500);
      const cost = sc.errBad + sc.move * moveWeight + 150 * (added + 1);
      if (!best || cost < best.cost) best = { cost, sc, ws: next, count: 1 };
      if (sc.errBad <= CLEAN) break;
    }
    if (ranked.length && (!best || best.sc.errBad >= current.errBad - 0.5) && added + 2 <= limit && ws.length + 2 <= MAX_WHEELS) {
      for (const { wheel } of ranked.slice(0, 3)) {
        if (timeUp()) break;
        const one = ws.concat([clone(wheel)]);
        const s = solve(one, true);
        if (!s.valid) continue;
        for (const second of rankIdlers(one, s, 2)) {
          const next = clone(one).concat([clone(second.wheel)]);
          const sc = refine(next, 1200);
          const cost = sc.errBad + sc.move * moveWeight + 150 * (added + 2);
          if (!best || sc.errBad < best.sc.errBad - 0.5 || (sc.errBad <= best.sc.errBad + 0.5 && cost < best.cost)) best = { cost, sc, ws: next, count: 2 };
          if (sc.errBad <= CLEAN) break;
        }
        if (best && best.sc.errBad <= CLEAN) break;
      }
    }
    return best && best.sc.errBad < current.errBad - 0.5 ? best : null;
  }

  /**
   * 張緊收尾：沿某個方向移動一個輪子，讓長度剛好 = 齒數 × 節距，而且移動後仍然沒有錯誤。
   * 張緊輪優先（沿它設定的方向），再試其他輪的長度梯度與 16 個方向。做不到時依序試 ±1、±2、±3 齒；
   * 加了惰輪會變長，再試「現在長度附近」的齒數。
   */
  function polish(ws, added) {
    const until = Math.max(start + TOTAL_MS, now() + 800);
    const late = () => now() > until;
    const lengthAt = (k, x, y) => {
      const w = ws[k];
      const { x: ox, y: oy } = w;
      w.x = x;
      w.y = y;
      const r = solve(ws, true);
      w.x = ox;
      w.y = oy;
      return r.valid && !r.crossed ? r.totalLen : NaN;
    };
    function directions(k) {
      const { x, y } = ws[k];
      if (k === tension.idx && tension.axis !== 'free') {
        if (tension.axis === 'x') return [[1, 0]];
        if (tension.axis === 'y') return [[0, 1]];
        const r = ws[tension.ref] || ws[0];
        const L = Math.hypot(x - r.x, y - r.y);
        return [L < 1e-6 ? [1, 0] : [(x - r.x) / L, (y - r.y) / L]];
      }
      const h = 0.05;
      const gx = lengthAt(k, x + h, y) - lengthAt(k, x - h, y), gy = lengthAt(k, x, y + h) - lengthAt(k, x, y - h);
      const gl = Math.hypot(gx, gy);
      const dirs = Number.isFinite(gl) && gl > 1e-9 ? [[gx / gl, gy / gl]] : [];
      for (let j = 0; j < 16; j++) dirs.push([Math.cos((j * Math.PI) / 8), Math.sin((j * Math.PI) / 8)]);
      return dirs;
    }
    function forTeeth(teeth) {
      const goal = teeth * spec().pitch;
      let pick = null;
      for (const k of withAdded(ws).sort((a, b) => (b === tension.idx) - (a === tension.idx))) {
        if (late()) break;
        const { x, y } = ws[k];
        const zero = lengthAt(k, x, y) - goal;
        for (const [dx, dy] of directions(k)) {
          if (late()) break;
          for (const sign of [1, -1]) {
            let last = 0;
            let gLast = zero;
            for (const d of NEAR_FAR) {
              const s = sign * d;
              const g = lengthAt(k, x + dx * s, y + dy * s) - goal;
              if (Number.isFinite(gLast) && Number.isFinite(g) && (gLast < 0) !== (g < 0)) {
                let lo = last, hi = s, gLo = gLast;
                for (let it = 0; it < 60 && Math.abs(hi - lo) > 1e-5; it++) {
                  const mid = (lo + hi) / 2;
                  const gm = lengthAt(k, x + dx * mid, y + dy * mid) - goal;
                  if (Number.isFinite(gm) && (gm < 0) === (gLo < 0)) { lo = mid; gLo = gm; } else hi = mid;
                }
                const root = Math.abs(gLo) < 1e-3 ? lo : (lo + hi) / 2;
                const next = clone(ws);
                next[k].x = +(x + dx * root).toFixed(3);
                next[k].y = +(y + dy * root).toFixed(3);
                const sc = score(next, goal);
                if (sc.errBad <= CLEAN && sc.sol.valid && Math.abs(sc.sol.totalLen - goal) < 0.01) {
                  if (!pick || sc.move < pick.sc.move) pick = { sc, ws: next, teeth };
                  break;
                }
                // 長度對但有錯誤（例如嚙合又不夠）：繼續往更遠找下一個剛好的位置
              }
              last = s;
              gLast = g;
            }
          }
        }
        if (pick && k === tension.idx) break; // 張緊輪能做到就用張緊輪
      }
      return pick;
    }
    const wanted = Math.round(target.teeth);
    const around = (center, skip) => {
      for (const dn of [0, 1, -1, 2, -2, 3, -3]) {
        const teeth = center + dn;
        if (teeth < 20 || skip(teeth)) continue;
        const pick = forTeeth(teeth);
        if (pick) return pick;
        if (late()) break;
      }
      return null;
    };
    const pick = around(wanted, () => false);
    if (pick || !added || late()) return pick;
    const s = solve(ws, true);
    return s.valid ? around(Math.round(s.totalLen / spec().pitch), (n) => Math.abs(n - wanted) <= 3) : null;
  }

  // 1. 只移動現有輪子：從原位置搜尋，與「先直線移動一個輪子再細修」取比較好的
  let ws = clone(snap);
  let best;
  if (movable.length) {
    best = patternSearch(ws, movable);
    const ray = bestRay();
    if (ray) {
      const other = clone(snap);
      Object.assign(other[ray.k], { x: ray.x, y: ray.y });
      const sc = patternSearch(other, movable, [4, 2, 1, 0.5, 0.25, 0.1, 0.03, 0.01]);
      if (sc.total < best.total) { best = sc; ws = other; }
    }
  } else best = score(ws);

  // 2. 還有錯誤才加惰輪
  let added = 0;
  const limit = Math.max(0, MAX_ADDED - alreadyAdded);
  if (best.errBad > CLEAN) {
    ignoreLength = true;
    best = score(ws);
    while (best.errBad > CLEAN && added < limit && ws.length < MAX_WHEELS && !timeUp()) {
      const step = addIdlers(ws, best, added, limit);
      if (!step) break;
      best = step.sc;
      ws = step.ws;
      added += step.count;
    }
    ignoreLength = false;
  }
  best = score(ws);

  // 3. 沒有錯誤之後收尾到剛好張緊
  let teeth = 0;
  let noTension = false;
  if (target.mode === 'teeth' && target.teeth > 0 && best.errBad <= CLEAN) {
    const tuned = withAdded(ws).length ? polish(ws, added > 0) : null;
    if (tuned) { best = tuned.sc; ws = tuned.ws; teeth = tuned.teeth; } else noTension = true;
  }
  const better = best.bad < score(snap).bad - 0.5 || added > 0 || teeth > 0;
  return { better, movable: movable.length > 0, wheels: ws, teeth, noTension };
}

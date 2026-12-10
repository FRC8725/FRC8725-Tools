// 傳動件繪圖（皮帶頁、鏈條頁、齒輪比頁共用）
// 所有幾何都在世界座標（mm）算，最後用呼叫端給的 toScreen(x, y) 轉成畫面座標，
// 所以不用管各頁的 Y 軸方向。
//
// HTD-5M：節距 5 mm、齒高 2.06 mm、節線差 0.5715 mm、皮帶總厚 3.8 mm（Gates HTD 規格）
// 滾子鏈：鏈輪齒溝以節圓上的滾子座為圓心，半徑略大於滾子（ANSI B29.1 近似畫法）

const TAU = Math.PI * 2;

// 鏈輪外形（相對圓心）：齒尖在外徑，齒溝是滾子座的半圓
export function sprocketOutline(N, R, Ro, rollerD, phase = 0) {
  const pts = [];
  const rs = (rollerD / 2) * 1.03;
  for (let j = 0; j < N; j++) {
    const th = phase + (j * TAU) / N;
    const tipA = th - Math.PI / N;
    pts.push({ x: Ro * Math.cos(tipA), y: Ro * Math.sin(tipA) });
    const sx = R * Math.cos(th), sy = R * Math.sin(th);
    for (let q = 0; q <= 8; q++) {
      const phi = th - Math.PI / 2 - (q / 8) * Math.PI; // 往圓心那半邊
      pts.push({ x: sx + rs * Math.cos(phi), y: sy + rs * Math.sin(phi) });
    }
  }
  return pts;
}

// HTD-5M 皮帶輪外形（相對圓心）：外徑上每個齒溝是深 2.06、寬約 3.05 mm 的圓弧槽
export function htdPulleyOutline(N, Ro, phase = 0) {
  const pts = [];
  const depth = 2.06, halfW = Math.min(3.05 / 2, (Math.PI * Ro / N) * 0.75);
  const w = halfW / Ro;
  for (let j = 0; j < N; j++) {
    const th = phase + (j * TAU) / N;
    const land = th + Math.PI / N; // 兩個齒溝中間的齒頂
    pts.push({ x: Ro * Math.cos(land - TAU / N + w), y: Ro * Math.sin(land - TAU / N + w) });
    for (let q = 0; q <= 8; q++) {
      const u = -1 + (q / 8) * 2;
      const r = Ro - depth * Math.sqrt(Math.max(0, 1 - u * u));
      const a = th + u * w;
      pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
    }
  }
  return pts;
}

export function tracePoly(ctx, pts, cx, cy, toScreen) {
  ctx.beginPath();
  pts.forEach((p, i) => {
    const s = toScreen(cx + p.x, cy + p.y);
    if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
  });
  ctx.closePath();
}

// 沿封閉折線放點：相鄰點的直線距離剛好 P（鏈條滾子；在鏈輪上剛好落在齒溝）
export function placeByChord(pts, P, maxCount) {
  const n = pts.length;
  if (n < 2) return [];
  const out = [{ ...pts[0] }];
  let seg = 0, cur = pts[0];
  while (out.length < maxCount) {
    let found = null;
    for (let s = seg; s < n && !found; s++) {
      const a = s === seg ? cur : pts[s], b = pts[(s + 1) % n];
      const dx = b.x - a.x, dy = b.y - a.y, fx = a.x - cur.x, fy = a.y - cur.y;
      const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - P * P;
      const disc = B * B - 4 * A * C;
      if (A < 1e-12 || disc < 0) continue;
      const u = (-B + Math.sqrt(disc)) / (2 * A);
      if (u >= 0 && u <= 1) { found = { x: a.x + dx * u, y: a.y + dy * u }; seg = s; }
    }
    if (!found) break;
    out.push(found); cur = found;
  }
  if (out.length > 2 && Math.hypot(out[out.length - 1].x - out[0].x, out[out.length - 1].y - out[0].y) < P * 0.5) out.pop();
  return out;
}

// 沿封閉折線每隔弧長 P 放一點，並回傳該點的切線方向（皮帶齒）
export function placeByArc(pts, P) {
  const n = pts.length, cum = [0];
  for (let i = 1; i <= n; i++) {
    const a = pts[i - 1], b = pts[i % n];
    cum.push(cum[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const total = cum[n];
  const count = Math.max(3, Math.round(total / P));
  const step = total / count, out = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const s = k * step;
    while (seg < n - 1 && cum[seg + 1] < s) seg++;
    const a = pts[seg], b = pts[(seg + 1) % n];
    const L = cum[seg + 1] - cum[seg] || 1, u = (s - cum[seg]) / L;
    out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, tx: (b.x - a.x) / L, ty: (b.y - a.y) / L });
  }
  return out;
}

export function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}

// 畫鏈條：鏈板（內外交替）＋滾子。pts 是節線折線（世界座標）
export function drawChain(ctx, pts, spec, scale, toScreen, paint, linkCount) {
  const rl = placeByChord(pts, spec.pitch, (linkCount || 2000) + 2);
  ctx.save();
  ctx.lineCap = 'round';
  for (let k = 0; k < rl.length; k++) {
    const a = toScreen(rl[k].x, rl[k].y), b = toScreen(rl[(k + 1) % rl.length].x, rl[(k + 1) % rl.length].y);
    const outer = k % 2 === 0;
    ctx.strokeStyle = outer ? paint.muted : paint.border;
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = spec.plateH * scale * (outer ? 1 : 0.82);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = Math.max(1, scale * 0.4);
  for (const p of rl) {
    const q = toScreen(p.x, p.y);
    ctx.beginPath(); ctx.arc(q.x, q.y, (spec.rollerD / 2) * scale, 0, TAU);
    ctx.fillStyle = paint.surface2; ctx.fill();
    ctx.strokeStyle = paint.primary; ctx.stroke();
  }
  ctx.restore();
  return rl;
}

// 畫 HTD 皮帶：皮帶本體（節線往外 1.17 mm 的背面＋往內到齒根）＋往迴圈內側的齒；雙面皮帶兩面都有齒
// pts 是節線折線（世界座標，封閉）。回傳齒的位置（給皮帶輪對齊齒溝用）
export function drawBelt(ctx, pts, scale, toScreen, paint, { doubleSided = false, pitch = 5, pld = 0.5715, toothH = 2.06, back = 1.17 } = {}) {
  const inside = polyArea(pts) > 0 ? 1 : -1; // 逆時針時左手邊是內側
  const teeth = placeByArc(pts, pitch);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // 本體：節線到背面 1.17 mm、節線到齒根 0.5715 mm → 以 (back − pld)/2 的偏移畫一條寬 back + pld 的帶
  const off = ((back - pld) / 2) * -inside; // 往外側偏
  const band = pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length], r = pts[(i - 1 + pts.length) % pts.length];
    let tx = q.x - r.x, ty = q.y - r.y; const L = Math.hypot(tx, ty) || 1; tx /= L; ty /= L;
    return { x: p.x + -ty * off, y: p.y + tx * off };
  });
  ctx.beginPath();
  band.forEach((p, i) => { const s = toScreen(p.x, p.y); if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y); });
  ctx.closePath();
  ctx.strokeStyle = paint.primary;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = Math.max(2, (back + pld) * scale);
  ctx.stroke();
  // 齒：梯形（齒根寬 3.2 mm、齒頂寬 1.8 mm、高 2.06 mm），從節線往內 pld 開始
  ctx.fillStyle = paint.primary;
  const sides = doubleSided ? [1, -1] : [1];
  ctx.beginPath();
  for (const t of teeth) {
    for (const sd of sides) {
      const nx = -t.ty * inside * sd, ny = t.tx * inside * sd; // 指向齒那一側
      const base = sd === 1 ? pld : back; // 背面齒從背面長出去
      const P = (u, h) => toScreen(t.x + t.tx * u + nx * h, t.y + t.ty * u + ny * h);
      const q = [P(-1.6, base - 0.1), P(-0.9, base + toothH), P(0.9, base + toothH), P(1.6, base - 0.1)];
      ctx.moveTo(q[0].x, q[0].y); q.slice(1).forEach(p => ctx.lineTo(p.x, p.y)); ctx.closePath();
    }
  }
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
  return teeth;
}

// 對齊：找最接近輪子節圓的帶齒／滾子，用它的角度當齒溝相位
export function phaseFrom(points, cx, cy, R) {
  let best = null, bd = Infinity;
  for (const p of points) {
    const d = Math.abs(Math.hypot(p.x - cx, p.y - cy) - R);
    if (d < bd) { bd = d; best = p; }
  }
  return best && bd < 1.5 ? Math.atan2(best.y - cy, best.x - cx) : 0;
}

// 兩輪開口皮帶（外公切線）的節線折線：A 的弧 → 切線 → B 的弧 → 切線
export function twoWheelLoop(A, B, step = 0.3) {
  const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy);
  if (d <= Math.abs(A.r - B.r) + 1e-6) return null;
  const base = Math.atan2(dy, dx), beta = Math.acos((A.r - B.r) / d);
  // 上切點角度 base+beta、下切點 base−beta（兩輪同方向）
  const out = [];
  const arc = (C, a0, a1) => {
    let sweep = a1 - a0;
    while (sweep < 0) sweep += TAU;
    const n = Math.max(2, Math.ceil((sweep * C.r) / step));
    for (let k = 0; k <= n; k++) { const a = a0 + (sweep * k) / n; out.push({ x: C.x + C.r * Math.cos(a), y: C.y + C.r * Math.sin(a) }); }
  };
  // 逆時針走：A 從 base+beta 繞到 base−beta+2π（遠離 B 的那側），B 從 base−beta 到 base+beta
  arc(A, base + beta, base - beta + TAU);
  arc(B, base - beta, base + beta);
  return out;
}

// 座標軸：原點的 X、Y 軸用實線加箭頭與標籤，比格線明顯（原點在畫面外時貼著邊緣畫）
export function drawAxes(ctx, o, w, h, color, font = 'sans-serif', top = 0) {
  // top：畫布上方被工具列蓋住的高度，Y 軸箭頭與標籤畫在它下面
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;
  const ox = Math.max(0, Math.min(w, o.x)), oy = Math.max(0, Math.min(h, o.y));
  const xIn = o.x >= 0 && o.x <= w, yIn = o.y >= 0 && o.y <= h;
  ctx.beginPath();
  if (yIn) { ctx.moveTo(0, Math.round(oy) + 0.5); ctx.lineTo(w - 2, Math.round(oy) + 0.5); }
  if (xIn) { ctx.moveTo(Math.round(ox) + 0.5, h); ctx.lineTo(Math.round(ox) + 0.5, top + 2); }
  ctx.stroke();
  ctx.font = `700 13px ${font}`;
  if (yIn) {
    ctx.beginPath(); ctx.moveTo(w - 2, oy); ctx.lineTo(w - 11, oy - 5); ctx.lineTo(w - 11, oy + 5); ctx.closePath(); ctx.fill();
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('X', w - 6, oy - 7);
  }
  if (xIn) {
    ctx.beginPath(); ctx.moveTo(ox, top + 2); ctx.lineTo(ox - 5, top + 11); ctx.lineTo(ox + 5, top + 11); ctx.closePath(); ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('Y', ox + 8, top + 4);
  }
  if (xIn && yIn) {
    ctx.font = `600 11px ${font}`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('0', ox + 4, oy + 3);
  }
  ctx.restore();
}

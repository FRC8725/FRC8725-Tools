/**
 * 齒輪輪廓辨識（純計算，輸入是 384×288 的 RGBA 畫面）：
 * 灰階與 Otsu 二值化 → 找最像齒輪的區塊 → 360° 由外往內掃輪廓 → 波形去趨勢 → DFT 週期與齒峰計數。
 * 每秒跑 60 次，緩衝區與三角函數表都重複使用，不在迴圈裡配置記憶體。
 */
export const WIDTH = 384;
export const HEIGHT = 288;
export const RAYS = 720; // 每 0.5 度一條射線
const TAU = 2 * Math.PI;

const COS = new Float32Array(RAYS);
const SIN = new Float32Array(RAYS);
const DFT_COS = new Float64Array(RAYS);
const DFT_SIN = new Float64Array(RAYS);
for (let k = 0; k < RAYS; k++) {
  COS[k] = DFT_COS[k] = Math.cos((k * TAU) / RAYS);
  SIN[k] = DFT_SIN[k] = Math.sin((k * TAU) / RAYS);
}
export const rayPoint = (cx, cy, k, r) => ({ x: cx + COS[k] * r, y: cy + SIN[k] * r });

const STEP = 3; // 找區塊用的取樣間距
const GW = Math.floor(WIDTH / STEP);
const GH = Math.floor(HEIGHT / STEP);
const gray = new Uint8Array(WIDTH * HEIGHT);
const hist = new Int32Array(256);
const solid = new Uint8Array(256); // 亮度 → 是不是齒輪
const mask = new Uint8Array(GW * GH);
const queue = new Int32Array(GW * GH);
const radii = new Float32Array(RAYS);
const raw = new Float32Array(RAYS);
const flat = new Float32Array(RAYS);

function toGray(data, mx, my) {
  hist.fill(0);
  for (let y = 0, i = 0, p = 0; y < HEIGHT; y++) {
    const inside = y >= my && y < HEIGHT - my;
    for (let x = 0; x < WIDTH; x++, i++, p += 4) {
      const lum = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
      gray[i] = lum;
      if (inside && x >= mx && x < WIDTH - mx) hist[lum]++;
    }
  }
}

function otsu(total) {
  let all = 0;
  for (let v = 0; v < 256; v++) all += v * hist[v];
  let sum = 0, count = 0, best = -1, at = 128;
  for (let v = 0; v < 256; v++) {
    count += hist[v];
    if (!count) continue;
    const rest = total - count;
    if (!rest) break;
    sum += v * hist[v];
    const gap = sum / count - (all - sum) / rest;
    const between = count * rest * gap * gap;
    if (between > best) { best = between; at = v; }
  }
  return at;
}

/** 自動判斷齒輪是深色還是淺色：比較外圍與中環的平均亮度。 */
function looksDark(mx, my) {
  const size = Math.min(WIDTH, HEIGHT);
  let edge = 0, edgeCount = 0, ring = 0, ringCount = 0;
  for (let y = my; y < HEIGHT - my; y += 3) {
    for (let x = mx; x < WIDTH - mx; x += 3) {
      const d = Math.hypot(x - (WIDTH >> 1), y - (HEIGHT >> 1));
      if (d > size * 0.36) { edge += gray[y * WIDTH + x]; edgeCount++; } else if (d > size * 0.12 && d < size * 0.28) { ring += gray[y * WIDTH + x]; ringCount++; }
    }
  }
  return (ringCount ? ring / ringCount : 128) < (edgeCount ? edge / edgeCount : 128);
}

/** 相連區塊中最像齒輪的一個：夠大、接近正方、靠近中央。 */
function findBlob(mx, my) {
  mask.fill(0);
  for (let gy = 0; gy < GH; gy++) {
    const y = gy * STEP;
    if (y < my || y >= HEIGHT - my) continue;
    for (let gx = 0; gx < GW; gx++) {
      const x = gx * STEP;
      if (x >= mx && x < WIDTH - mx) mask[gy * GW + gx] = solid[gray[y * WIDTH + x]];
    }
  }
  let best = null, bestScore = -1;
  for (let gy = 1; gy < GH - 1; gy++) {
    for (let gx = 1; gx < GW - 1; gx++) {
      const start = gy * GW + gx;
      if (!mask[start]) continue;
      mask[start] = 0; // 走過就清掉，不需要另一張已訪問表
      queue[0] = start;
      let tail = 1, minX = gx, maxX = gx, minY = gy, maxY = gy;
      for (let head = 0; head < tail; head++) {
        const i = queue[head];
        const x = i % GW, y = (i - x) / GW;
        if (x < minX) minX = x; else if (x > maxX) maxX = x;
        if (y < minY) minY = y; else if (y > maxY) maxY = y;
        if (x > 0 && mask[i - 1]) { mask[i - 1] = 0; queue[tail++] = i - 1; }
        if (x < GW - 1 && mask[i + 1]) { mask[i + 1] = 0; queue[tail++] = i + 1; }
        if (y > 0 && mask[i - GW]) { mask[i - GW] = 0; queue[tail++] = i - GW; }
        if (y < GH - 1 && mask[i + GW]) { mask[i + GW] = 0; queue[tail++] = i + GW; }
      }
      const w = maxX - minX + 1, h = maxY - minY + 1;
      const aspect = w / h;
      if (w < 10 || h < 10 || tail < 35 || aspect < 0.58 || aspect > 1.72) continue;
      const off = Math.hypot((minX + maxX) * 0.5 - GW * 0.5, (minY + maxY) * 0.5 - GH * 0.5);
      const score = tail * (1 - Math.abs(1 - aspect)) * Math.max(0.3, 1 - off / (GW * 0.7));
      if (score > bestScore) { bestScore = score; best = { size: Math.max(w, h) * STEP, cx: (minX + maxX) * 0.5 * STEP, cy: (minY + maxY) * 0.5 * STEP }; }
    }
  }
  return best;
}

/** 由外往內找輪廓半徑，用一階傅立葉修正圓心，做兩次。結果寫進 radii，回傳圓心。 */
function traceContour({ size, cx, cy }) {
  const maxR = Math.min(size * 0.62, Math.min(WIDTH, HEIGHT) * 0.47);
  const minR = Math.max(8, maxR * 0.22);
  for (let pass = 0; pass < 2; pass++) {
    let sumCos = 0, sumSin = 0;
    for (let k = 0; k < RAYS; k++) {
      const dx = COS[k], dy = SIN[k];
      let found = minR;
      for (let r = maxR; r >= minR; r -= 0.75) {
        const x = Math.round(cx + dx * r), y = Math.round(cy + dy * r);
        if (x < 1 || x >= WIDTH - 1 || y < 1 || y >= HEIGHT - 1) continue;
        if (solid[gray[y * WIDTH + x]]) { found = r; break; }
      }
      radii[k] = found;
      sumCos += found * dx;
      sumSin += found * dy;
    }
    cx += (sumCos * 1.6) / RAYS;
    cy += (sumSin * 1.6) / RAYS;
  }
  return { cx, cy };
}

/** DFT 找主週期（8～96 齒）與訊噪比。 */
function mainPeriod(wave) {
  let teeth = 18, top = 0, total = 0;
  for (let z = 8; z <= 96; z++) {
    let re = 0, im = 0;
    const step = (2 * z) % RAYS;
    for (let k = 0, a = 0; k < RAYS; k += 2) {
      re += wave[k] * DFT_COS[a];
      im -= wave[k] * DFT_SIN[a];
      a += step;
      if (a >= RAYS) a -= RAYS;
    }
    const amp = Math.hypot(re, im);
    total += amp;
    if (amp > top) { top = amp; teeth = z; }
  }
  return { teeth, snr: top / Math.max(1e-5, total / 89) };
}

/** 齒頂：高過門檻的區域最大值，太近的只留較高的一個，頭尾相接處也要去重複。 */
function findPeaks(wave, minGap, threshold) {
  const peaks = [];
  for (let k = 0; k < RAYS; k++) {
    const v = wave[k];
    if (v < threshold || v < wave[(k - 1 + RAYS) % RAYS] || v < wave[(k + 1) % RAYS]) continue;
    const last = peaks[peaks.length - 1];
    if (last === undefined || k - last >= minGap) peaks.push(k);
    else if (v > wave[last]) peaks[peaks.length - 1] = k;
  }
  if (peaks.length > 1) {
    const first = peaks[0], last = peaks[peaks.length - 1];
    if (first + RAYS - last < minGap) { if (wave[last] > wave[first]) peaks.shift(); else peaks.pop(); }
  }
  return peaks;
}

/**
 * @param {Uint8ClampedArray} data 384×288 RGBA
 * @param {{ roi: 'auto'|'guide', polarity: 'auto'|'dark'|'light', threshold: number, prominence: number }} settings
 * @returns 找不到齒輪時回傳 null
 */
export function analyze(data, { roi, polarity, threshold, prominence }) {
  const mx = Math.round(WIDTH * (roi === 'guide' ? 0.18 : 0.05));
  const my = Math.round(HEIGHT * (roi === 'guide' ? 0.14 : 0.05));
  toGray(data, mx, my);
  const limit = Math.max(15, Math.min(240, otsu((WIDTH - mx * 2) * (HEIGHT - my * 2)) + threshold));
  const dark = polarity === 'auto' ? looksDark(mx, my) : polarity === 'dark';
  for (let v = 0; v < 256; v++) solid[v] = (dark ? v < limit : v > limit) ? 1 : 0;

  const blob = findBlob(mx, my);
  if (!blob) return null;
  const { cx, cy } = traceContour(blob);
  const sorted = radii.slice().sort();
  const rRoot = sorted[Math.floor(RAYS * 0.16)];
  const rTip = sorted[Math.floor(RAYS * 0.86)];
  const rPitch = (rRoot + rTip) * 0.5;
  const depth = rTip - rRoot;
  if (rTip < 16 || depth < rPitch * 0.035 || depth > rPitch * 0.68) return null;

  // 半徑波形加上節圓上的亮度，小齒數與高齒數都比較穩
  for (let k = 0; k < RAYS; k++) {
    const x = Math.min(WIDTH - 1, Math.max(0, Math.round(cx + COS[k] * rPitch)));
    const y = Math.min(HEIGHT - 1, Math.max(0, Math.round(cy + SIN[k] * rPitch)));
    const lum = gray[y * WIDTH + x];
    raw[k] = ((radii[k] - rPitch) / Math.max(1, depth)) * 0.72 + ((dark ? limit - lum : lum - limit) / 128) * 0.28;
  }
  // 扣掉附近平均，消除相機傾斜造成的橢圓；再做平滑
  const HALF = 14;
  for (let k = 0; k < RAYS; k++) {
    let mean = 0;
    for (let j = -HALF; j <= HALF; j++) mean += raw[(k + j + RAYS) % RAYS];
    flat[k] = raw[k] - mean / (HALF * 2 + 1);
  }
  const wave = new Float32Array(RAYS);
  let squares = 0;
  for (let k = 0; k < RAYS; k++) {
    const v = 0.2 * flat[(k - 2 + RAYS) % RAYS] + 0.25 * flat[(k - 1 + RAYS) % RAYS] + 0.3 * flat[k] + 0.25 * flat[(k + 1) % RAYS];
    wave[k] = v;
    squares += v * v;
  }
  const rms = Math.sqrt(squares / RAYS) || 1e-4;
  const period = mainPeriod(wave);
  const peaks = findPeaks(wave, Math.max(3, Math.round((RAYS / period.teeth) * 0.62)), (prominence / 100) * rms * 1.45);
  return {
    cx, cy, rTip, rRoot, rPitch, wave, peaks, radii: radii.slice(),
    peakTeeth: peaks.length, specTeeth: period.teeth, snr: period.snr,
    teeth: period.snr > 2.35 && Math.abs(peaks.length - period.teeth) <= 2 ? period.teeth : peaks.length,
    relDepth: depth / Math.max(1, rTip),
    circularity: Math.max(0, Math.min(100, (1 - depth / (rTip * 1.15)) * 100)),
  };
}

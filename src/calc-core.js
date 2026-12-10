// 機構計算的物理模型（純函式，不碰 DOM，可在 Node 直接測試）。
//
// 馬達模型：與 WPILib DCMotor 相同的直流馬達線性模型
//   R = 12 V ÷ 堵轉電流、Kv = 空轉角速度 ÷ (12 V − R × 空轉電流)、Kt = 堵轉扭力 ÷ 堵轉電流
//   電流 I = (V − ω ÷ Kv) ÷ R，扭力 τ = Kt × I
// 來源：WPILib DCMotor 類別文件、MathWorks Simscape「DC Motor」、CTRE／WCP 與 REV 官方馬達數據。

export const MOTORS = [
  { id: 'kx60', name: 'Kraken X60 (Trap)', rpm: 6000, Ts: 7.09, Is: 366, If: 2, src: 'WCP' },
  { id: 'kx60foc', name: 'Kraken X60 (FOC)', rpm: 5800, Ts: 9.37, Is: 483, If: 2, src: 'WCP' },
  { id: 'kx44', name: 'Kraken X44 (Trap)', rpm: 7758, Ts: 4.11, Is: 279, If: 3, src: 'WCP' },
  { id: 'kx44foc', name: 'Kraken X44 (FOC)', rpm: 7368, Ts: 5.01, Is: 329, If: 3, src: 'WCP' },
  { id: 'vortex', name: 'NEO Vortex', rpm: 6784, Ts: 3.6, Is: 211, If: 3.6, src: 'REV' },
  { id: 'neo', name: 'NEO v1.1', rpm: 5676, Ts: 2.6, Is: 105, If: 1.8, src: 'REV' },
  { id: 'neo550', name: 'NEO 550', rpm: 11000, Ts: 0.97, Is: 100, If: 1.4, src: 'REV' },
  { id: 'falcon', name: 'Falcon 500', rpm: 6380, Ts: 4.69, Is: 257, If: 1.5, src: 'Team 3255' },
  { id: 'cim', name: 'CIM', rpm: 5310, Ts: 2.425, Is: 133, If: 2.7, src: 'VEX Robotics CIM 規格' }
];

export const G = 9.80665;
const RPM = (2 * Math.PI) / 60;

export function motorById(id) {
  return MOTORS.find(m => m.id === id) || MOTORS[0];
}

export function motorModel(m) {
  const R = 12 / m.Is;
  const kv = (m.rpm * RPM) / (12 - R * m.If);
  const kt = m.Ts / m.Is;
  return { R, kv, kt };
}

// 單一馬達在轉速 ω（rad/s）、電壓 V 下的電流；有電流限制時夾在 ±limit
export function motorCurrent(mm, omega, V, limit) {
  let I = (V - omega / mm.kv) / mm.R;
  if (limit > 0) I = Math.max(-limit, Math.min(limit, I));
  return I;
}

// ---------------------------------------------------------------
// 齒輪中心距：PD = N ÷ DP（英吋），中心距 = (PD1 + PD2) ÷ 2 + 額外間隙
// 來源：WCP「Gears」文件（CC = PD1/2 + PD2/2 + Extra，標準 +0.0015″～0.003″）、
// Team 401 機構文件（通常加 0.003″）、REV DUO「Gears Advanced」（CCD = PD1/2 + PD2/2）。
// 外徑 OD = (N + 2) ÷ DP（全齒深標準齒形）。
// ---------------------------------------------------------------
export function gearCenter(n1, n2, dp, extraIn) {
  const pd1 = n1 / dp, pd2 = n2 / dp;
  const exact = (pd1 + pd2) / 2;
  return { pd1, pd2, od1: (n1 + 2) / dp, od2: (n2 + 2) / dp, exact, withExtra: exact + extraIn };
}

// ---------------------------------------------------------------
// 電梯：負載速度 v = ω_m × r ÷ G × k（k = 串接倍率），負載受力 F = n·Kt·I·G·η ÷ (r·k)
// m·a = F − m·g；用 0.5 ms 步長積分到行程結束
// ---------------------------------------------------------------
export function simElevator(p) {
  const mm = motorModel(motorById(p.motor));
  const r = p.drumD / 2000; // m
  const k = p.stages || 1;
  const eff = p.eff / 100;
  const travel = p.travel / 1000;
  const m = p.mass;
  const forceAt = v => {
    const omega = (v * p.ratio) / (r * k);
    const I = motorCurrent(mm, omega, p.volts, p.limit);
    return { F: (p.motors * mm.kt * I * p.ratio * eff) / (r * k), I };
  };
  const f0 = forceAt(0);
  const stallKg = f0.F / G;
  const holdI = (m * G * r * k) / (p.motors * mm.kt * p.ratio * eff);
  const vFree = (mm.kv * p.volts * r * k) / p.ratio;
  const res = { stallKg, holdI, startI: f0.I, vFree, time: NaN, vMax: 0, peakI: f0.I, reached: false, pts: [] };
  if (!(travel > 0)) { res.reached = true; res.time = 0; res.pts.push([0, 0, 0]); return res; }
  if (f0.F <= m * G) return res;
  // 隱式（線性化）尤拉法：減速比很高時馬達阻尼項很硬，顯式積分會發散。
  // 步長依預估時間自動調整，最長模擬 max(8 s, 20 × 行程 ÷ 空載速度)。
  let x = 0, v = 0, t = 0;
  const tEst = travel / Math.max(vFree, 1e-6);
  const dt = Math.min(0.002, Math.max(0.0002, tEst / 2000));
  const tMax = Math.max(8, 20 * tEst);
  const acc = vv => (forceAt(vv).F - m * G) / m;
  res.pts.push([0, 0, 0]);
  let n = 0;
  const every = Math.max(1, Math.round(tMax / dt / 400));
  let guard = 0;
  while (t < tMax && guard++ < 400000) {
    const a = acc(v);
    const h = Math.max(1e-6, Math.abs(v) * 1e-4 + 1e-5);
    const dadv = (acc(v + h) - a) / h;
    // 每步速度變化不超過空載速度的 2%（電流限制區間是常數力，沒有阻尼可依靠）
    const h1 = Math.min(dt, (0.02 * Math.max(vFree, 1e-6)) / Math.max(Math.abs(a), 1e-9));
    v += (a * h1) / (1 - Math.min(0, dadv) * h1);
    if (v < 0) v = 0;
    x += v * h1;
    t += h1;
    if (v > res.vMax) res.vMax = v;
    if (++n % every === 0) res.pts.push([t, x, v]);
    if (x >= travel) { res.reached = true; res.time = t; break; }
  }
  if (!res.reached) res.timeout = true;
  return res;
}

// ---------------------------------------------------------------
// 手臂：J = m·L²（質量集中在重心），重力力矩 m·g·L·cos θ，θ 以水平為 0°、往上為正
// ---------------------------------------------------------------
export function simArm(p) {
  const mm = motorModel(motorById(p.motor));
  const L = p.com / 1000;
  const J = p.mass * L * L + (p.extraJ || 0);
  const eff = p.eff / 100;
  const th0 = (p.start * Math.PI) / 180, th1 = (p.end * Math.PI) / 180;
  const s = th1 >= th0 ? 1 : -1;
  const span = Math.abs(th1 - th0);
  // 行程中最大重力力矩
  let gMax = 0;
  for (let i = 0; i <= 100; i++) {
    const th = th0 + (th1 - th0) * (i / 100);
    gMax = Math.max(gMax, Math.abs(p.mass * G * L * Math.cos(th)));
  }
  const holdI = gMax / (p.motors * mm.kt * p.ratio * eff);
  const stallTorque = p.motors * mm.kt * motorCurrent(mm, 0, p.volts, p.limit) * p.ratio * eff;
  const res = { gMax, holdI, stallTorque, time: NaN, wMax: 0, reached: false, pts: [] };
  if (!(span > 1e-9)) { res.reached = true; res.time = 0; res.pts.push([0, p.start, 0]); return res; }
  // 隱式（線性化）尤拉法，理由同電梯
  let u = 0, w = 0, t = 0;
  const wFree = (mm.kv * p.volts) / p.ratio;
  const tEst = span / Math.max(wFree, 1e-6);
  const dt = Math.min(0.002, Math.max(0.0002, tEst / 2000));
  const tMax = Math.max(8, 20 * tEst);
  const acc = (ww, th) => {
    const I = motorCurrent(mm, ww * p.ratio, p.volts, p.limit);
    const tm = p.motors * mm.kt * I * p.ratio * eff;
    const tg = s * p.mass * G * L * Math.cos(th);
    return J > 0 ? (tm - tg) / J : 0;
  };
  res.pts.push([0, p.start, 0]);
  let n = 0, stuck = false;
  const every = Math.max(1, Math.round(tMax / dt / 400));
  let guard = 0;
  while (t < tMax && guard++ < 400000) {
    const th = th0 + s * u;
    const a = acc(w, th);
    const h = Math.max(1e-6, Math.abs(w) * 1e-4 + 1e-5);
    const dadw = (acc(w + h, th) - a) / h;
    const h1 = Math.min(dt, (0.02 * Math.max(wFree, 1e-6)) / Math.max(Math.abs(a), 1e-9));
    w += (a * h1) / (1 - Math.min(0, dadw) * h1);
    if (w < 0 && u <= 0) { w = 0; if (a <= 0) { stuck = true; break; } }
    u += w * h1;
    t += h1;
    if (w > res.wMax) res.wMax = w;
    if (++n % every === 0) res.pts.push([t, ((th0 + s * u) * 180) / Math.PI, w]);
    if (u >= span) { res.reached = true; res.time = t; break; }
  }
  if (!res.reached && !stuck) res.timeout = true;
  return res;
}

// ---------------------------------------------------------------
// 翻倒：靜態翻倒門檻 a = g × (重心到翻倒邊的水平距離) ÷ 重心高度
// 來源：Physics Forums「maximum rate of acceleration before my robot tips over」、
// NHTSA 靜態穩定係數 SSF = T ÷ 2H（美國國家科學院 Rollover 評估報告）、
// University of Florida 設計實驗室「Center of Gravity」。
// ---------------------------------------------------------------
export function comAt(parts, ext) {
  let M = 0, mh = 0, mx = 0;
  for (const p of parts) {
    const m = +p.mass || 0;
    M += m;
    mh += m * ((+p.h || 0) + (+p.follow || 0) * ext);
    mx += m * (+p.x || 0);
  }
  return M > 0 ? { M, h: mh / M, x: mx / M } : { M: 0, h: 0, x: 0 };
}

export function tipLimits(h, x, wheelbase, track) {
  const hm = h / 1000;
  if (hm <= 0) return { brake: Infinity, accel: Infinity, side: Infinity };
  return {
    brake: (G * (wheelbase / 2 - x)) / 1000 / hm, // 往前減速 → 往前翻（重心到前輪）
    accel: (G * (wheelbase / 2 + x)) / 1000 / hm, // 往前加速 → 往後翻（重心到後輪）
    side: (G * (track / 2)) / 1000 / hm
  };
}

// 底盤：最高速、起步加速度、從最高速全力反轉與煞車模式（0 V）的減速度（都受輪胎摩擦 μg 限制）
export function drivetrain(p) {
  const mm = motorModel(motorById(p.motor));
  const r = p.wheelD / 2000;
  const eff = p.eff / 100;
  const omegaTop = (mm.kv * (p.volts - mm.R * motorById(p.motor).If)) * (p.speedLoss / 100);
  const vTop = (omegaTop * r) / p.ratio;
  const fr = I => (p.motors * mm.kt * Math.abs(I) * p.ratio * eff) / r / p.mass;
  const muG = p.mu * G;
  const aStart = Math.min(fr(motorCurrent(mm, 0, p.volts, p.limit)), muG);
  const reverseI = motorCurrent(mm, omegaTop, -p.volts, p.limit);
  const brakeI = motorCurrent(mm, omegaTop, 0, p.limit);
  // 從最高速放開、電壓以 rate（V/s）從額定電壓降到 0 再維持 0 V（煞車模式），
  // 逐步模擬馬達電流 I = (V − ω/Kv) ÷ R（受電流限制、輪胎摩擦限制），回傳過程中最大的減速度。
  // 不再用「a ÷ vTop × V」線性換算，因為反電動勢讓減速度不是常數，線性換算會低估峰值。
  function rampPeak(rate) {
    let v = vTop, V = p.volts, peak = 0;
    const dtS = 0.002;
    for (let k = 0; k < 20000 && v > 0.01; k++) {
      const omega = (v * p.ratio) / r;
      const I = motorCurrent(mm, omega, V, p.limit);
      const a = I < 0 ? Math.min(fr(I), muG) : 0; // 只有反向電流才是煞車
      peak = Math.max(peak, a);
      v = Math.max(0, v - a * dtS);
      V = Math.max(0, V - rate * dtS);
    }
    return peak;
  }
  // 二分搜尋：最大減速度剛好不超過 a 的最快電壓斜率
  function rampFor(a) {
    if (rampPeak(1e6) <= a) return { rampVps: Infinity, rampSec: 0, ctreSec: 0, revSec: 0, ok: true };
    let lo = 0.01, hi = 1e4;
    if (rampPeak(lo) > a) return { rampVps: NaN, rampSec: NaN, ctreSec: NaN, revSec: NaN, ok: false };
    for (let it = 0; it < 50; it++) {
      const mid = Math.sqrt(lo * hi);
      if (rampPeak(mid) <= a) lo = mid; else hi = mid;
    }
    // CTRE VoltageOpenLoopRampPeriod：0 → 12 V 的秒數（上限 1 s）；REV OpenLoopRampRate：0 → 滿輸出的秒數（以 12 V 滿輸出計）
    return { rampVps: lo, rampSec: p.volts / lo, ctreSec: 12 / lo, revSec: 12 / lo, ok: true };
  }
  return {
    vTop,
    aStart,
    aReverse: Math.min(fr(reverseI), muG),
    aBrake: Math.min(fr(brakeI), muG),
    reverseI, brakeI, muG,
    // 讓全力反轉剛好不超過 a 的電流上限（定子電流）
    limitFor: a => (a * p.mass * r) / (p.motors * mm.kt * p.ratio * eff),
    // 用電壓控制時（沒有電流限制）不超過減速度 a 的電壓：
    // 馬達電流 I = (V − ω/Kv) ÷ R。靜止起步 ω = 0 → V ≤ I_a·R；
    // 全速時反打 −Vr，煞車電流大小 = (Vr + ω/Kv) ÷ R → Vr ≤ I_a·R − ω/Kv（負值代表連 0 V 煞車都會超過）。
    // 電壓斜率：每秒最多加減 a ÷ vTop 的滿速比例 → (a ÷ vTop) × 額定電壓 V/s。來源：WPILib DCMotor、
    // CTRE Phoenix OpenLoopRamp、REV SparkMax OpenLoopRampRate 文件。
    voltsFor: a => {
      const Ia = (a * p.mass * r) / (p.motors * mm.kt * p.ratio * eff);
      const ramp = rampFor(a);
      return { start: Ia * mm.R, reverse: Ia * mm.R - omegaTop / mm.kv, ...ramp };
    },
    rampPeak: rate => rampPeak(rate)
  };
}

// ---------------------------------------------------------------
// 彈簧平衡
// 氣彈簧：力量隨壓縮線性增加，F(l) = F1 × (1 + (P − 1) × (L_ext − l) ÷ 行程)，P = 壓縮／伸長力比
// 力矩 = 位置向量 × 力（2D 外積）。來源：Bansbach「Gas Spring Force Diagram」、
// ACE Gas Spring 型錄、FIRGELLI Counterbalance Calculator。
// 恆力彈簧：力量在行程內幾乎固定，直接抵銷 m·g（ThriftyBot 規格、Team 2502「Moving Things Upwards」）。
// ---------------------------------------------------------------
export function armSpring(p, F1) {
  const L = p.com / 1000, a = p.mountArm / 1000, phi = (p.mountAngle * Math.PI) / 180;
  const bx = p.baseX / 1000, by = p.baseY / 1000;
  const lExt = p.extLen / 1000, stroke = p.stroke / 1000;
  const pts = [];
  let lMin = Infinity, lMax = -Infinity;
  const NS = 360; // 取樣點夠密，才不會漏掉力矩或長度的極值
  for (let i = 0; i <= NS; i++) {
    const deg = p.minAng + ((p.maxAng - p.minAng) * i) / NS;
    const th = (deg * Math.PI) / 180;
    const ax = a * Math.cos(th + phi), ay = a * Math.sin(th + phi);
    const dx = ax - bx, dy = ay - by;
    const l = Math.hypot(dx, dy);
    lMin = Math.min(lMin, l); lMax = Math.max(lMax, l);
    const comp = stroke > 0 ? Math.max(0, Math.min(1, (lExt - l) / stroke)) : 0;
    const unit = (1 + (p.prog - 1) * comp) / (l || 1);
    const tau1 = ax * (dy * unit) - ay * (dx * unit); // F1 = 1 N 時的力矩
    const tg = -p.mass * G * L * Math.cos(th);
    pts.push({ deg, l, tau1, tg });
  }
  let num = 0, den = 0;
  pts.forEach(q => { num += -q.tg * q.tau1; den += q.tau1 * q.tau1; });
  const best = den > 0 ? Math.max(0, num / den) : 0;
  const use = F1 > 0 ? F1 : best;
  let netMax = 0, gMax = 0;
  pts.forEach(q => {
    q.ts = q.tau1 * use;
    q.net = q.tg + q.ts;
    netMax = Math.max(netMax, Math.abs(q.net));
    gMax = Math.max(gMax, Math.abs(q.tg));
  });
  return { pts, best, use, netMax, gMax, lMin, lMax, lOk: lMin >= lExt - stroke - 1e-6 && lMax <= lExt + 1e-6 };
}

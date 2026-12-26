import { G, motorById, motorCurrent, motorModel } from '../../shared/calc/motors.js';

// 電梯：負載速度 v = ω_m × r ÷ G × k（k = 串接倍率），負載受力 F = n·Kt·I·G·η ÷ (r·k)
// m·a = F − m·g；積分到行程結束
export function simElevator(p) {
  const mm = motorModel(motorById(p.motor));
  const r = p.drumD / 2000; // m
  const k = p.stages || 1;
  const eff = p.eff / 100;
  const travel = p.travel / 1000;
  const m = p.mass;
  const forceAt = v => (p.motors * mm.kt * motorCurrent(mm, (v * p.ratio) / (r * k), p.volts, p.limit) * p.ratio * eff) / (r * k);
  const f0 = forceAt(0);
  const stallKg = f0 / G;
  const holdI = (m * G * r * k) / (p.motors * mm.kt * p.ratio * eff);
  const vFree = (mm.kv * p.volts * r * k) / p.ratio;
  const res = { stallKg, holdI, vFree, time: NaN, vMax: 0, reached: false };
  if (!(travel > 0)) { res.reached = true; res.time = 0; return res; }
  if (f0 <= m * G) return res;
  // 隱式（線性化）尤拉法：減速比很高時馬達阻尼項很硬，顯式積分會發散。
  // 步長依預估時間自動調整，最長模擬 max(8 s, 20 × 行程 ÷ 空載速度)。
  let x = 0, v = 0, t = 0;
  const tEst = travel / Math.max(vFree, 1e-6);
  const dt = Math.min(0.002, Math.max(0.0002, tEst / 2000));
  const tMax = Math.max(8, 20 * tEst);
  const acc = vv => (forceAt(vv) - m * G) / m;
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
    if (x >= travel) { res.reached = true; res.time = t; break; }
  }
  if (!res.reached) res.timeout = true;
  return res;
}

// 手臂：J = m·L²（質量集中在重心），重力力矩 m·g·L·cos θ，θ 以水平為 0°、往上為正
export function simArm(p) {
  const mm = motorModel(motorById(p.motor));
  const L = p.com / 1000;
  const J = p.mass * L * L;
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
  const res = { gMax, holdI, stallTorque, time: NaN, wMax: 0, reached: false };
  if (!(span > 1e-9)) { res.reached = true; res.time = 0; return res; }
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
  let stuck = false;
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
    if (u >= span) { res.reached = true; res.time = t; break; }
  }
  if (!res.reached && !stuck) res.timeout = true;
  return res;
}

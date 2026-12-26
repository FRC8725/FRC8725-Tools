import { G, motorById, motorCurrent, motorModel } from '../../shared/calc/motors.js';

// 翻倒：靜態翻倒門檻 a = g × (重心到翻倒邊的水平距離) ÷ 重心高度
// 來源：Physics Forums「maximum rate of acceleration before my robot tips over」、
// NHTSA 靜態穩定係數 SSF = T ÷ 2H（美國國家科學院 Rollover 評估報告）、
// University of Florida 設計實驗室「Center of Gravity」。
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
  // 從最高速放開，電壓以 rate（V/s）從額定電壓降到 0 再維持 0 V（煞車模式），逐步模擬馬達電流
  // I = (V − ω/Kv) ÷ R（受電流限制、輪胎摩擦限制），看過程中的減速度會不會超過 limit。
  // 不用「a ÷ vTop × V」線性換算：反電動勢讓減速度不是常數，線性換算會低估峰值。
  function exceeds(rate, limit) {
    let v = vTop, V = p.volts;
    const dt = 0.002;
    for (let k = 0; k < 20000 && v > 0.01; k++) {
      const I = motorCurrent(mm, (v * p.ratio) / r, V, p.limit);
      const a = I < 0 ? Math.min(fr(I), muG) : 0; // 只有反向電流才是煞車
      if (a > limit) return true;
      v = Math.max(0, v - a * dt);
      V = Math.max(0, V - rate * dt);
    }
    return false;
  }
  /** 二分搜尋：最大減速度剛好不超過 a 的最快電壓斜率（V/s）；怎麼降都會超過時是 NaN。 */
  function rampFor(a) {
    if (!exceeds(1e6, a)) return Infinity;
    let lo = 0.01, hi = 1e4;
    if (exceeds(lo, a)) return NaN;
    for (let it = 0; it < 50; it++) {
      const mid = Math.sqrt(lo * hi);
      if (exceeds(mid, a)) hi = mid; else lo = mid;
    }
    return lo;
  }
  return {
    vTop,
    aStart,
    aReverse: Math.min(fr(reverseI), muG),
    aBrake: Math.min(fr(brakeI), muG),
    muG,
    /** 讓全力反轉剛好不超過 a 的電流上限（定子電流）。 */
    limitFor: (a) => (a * p.mass * r) / (p.motors * mm.kt * p.ratio * eff),
    rampFor,
    // 用電壓控制時不超過減速度 a 的電壓。靜止起步 ω = 0 → V ≤ I_a·R；
    // 全速時反打 −Vr，煞車電流 = (Vr + ω/Kv) ÷ R → Vr ≤ I_a·R − ω/Kv（負值代表連 0 V 煞車都會超過）。
    // 來源：WPILib DCMotor、CTRE Phoenix OpenLoopRamp、REV SparkMax OpenLoopRampRate 文件。
    voltsFor(a) {
      const Ia = (a * p.mass * r) / (p.motors * mm.kt * p.ratio * eff);
      return { start: Ia * mm.R, reverse: Ia * mm.R - omegaTop / mm.kv };
    },
  };
}

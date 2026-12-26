import { G } from '../../shared/calc/motors.js';

// 彈簧平衡
// 氣彈簧：力量隨壓縮線性增加，F(l) = F1 × (1 + (P − 1) × (L_ext − l) ÷ 行程)，P = 壓縮／伸長力比
// 力矩 = 位置向量 × 力（2D 外積）。來源：Bansbach「Gas Spring Force Diagram」、
// ACE Gas Spring 型錄、FIRGELLI Counterbalance Calculator。
// 恆力彈簧：力量在行程內幾乎固定，直接抵銷 m·g（ThriftyBot 規格、Team 2502「Moving Things Upwards」）。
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

/** 背景找最快的減速比，並算比較表與曲線。收 { arm, params }，回 { best, curve, rows }。 */
import { simArm, simElevator } from './simulate.js';

export function sweep({ arm, params: p }) {
  const run = (ratio) => (arm ? simArm : simElevator)({ ...p, ratio });
  let best = null;
  const tryRatio = (ratio) => { const { reached, time } = run(ratio); if (reached && (!best || time < best.time)) best = { ratio, time }; };
  for (let i = 0; i <= 120; i++) tryRatio(400 ** (i / 120)); // 先在 1:1 ～ 400:1 粗找
  const near = best?.ratio;
  if (near) for (let i = -20; i <= 20; i++) tryRatio(near * 1.06 ** (i / 10)); // 再到最快的附近細找

  const base = p.ratio;
  const lo = Math.max(1, Math.min(base / 3, best ? best.ratio / 1.5 : base / 3));
  const hi = Math.max(base * 3, best ? best.ratio * 1.5 : base * 3);
  const curve = [];
  for (let i = 0; i <= 60; i++) {
    const ratio = lo * (hi / lo) ** (i / 60);
    const { reached, time } = run(ratio);
    if (reached) curve.push([ratio, time]);
  }
  const rows = [1 / 2, 1 / 1.5, 1 / 1.25, 1, 1.25, 1.5, 2].map((k) => {
    const { reached, time, timeout, holdI, stallTorque, gMax, stallKg } = run(base * k);
    return { ratio: base * k, reached, time, timeout, holdI, margin: arm ? stallTorque / Math.max(gMax, 1e-9) : stallKg / Math.max(p.mass, 1e-9) };
  });
  return { best, curve, rows };
}

globalThis.onmessage = ({ data }) => postMessage(sweep(data));

/** 相機畫面上的辨識標記，以及沒有相機時用的模擬齒輪。 */
import { palette } from '../../core/canvas.js';
import { RAYS, rayPoint } from './vision.js';

const TAU = Math.PI * 2;

/** 模擬齒輪：白色齒輪、深色背景、中央六角孔。 */
export function drawSimulated(canvas, teeth, angle) {
  const ctx = canvas.getContext('2d');
  const { width: W, height: H } = canvas;
  const { white, black } = palette();
  const glow = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, W * 0.65);
  glow.addColorStop(0, white);
  glow.addColorStop(1, black);
  ctx.save();
  ctx.fillStyle = black;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 1;

  const pitch = Math.min(W, H) * 0.29;
  const module = (2 * pitch) / teeth;
  const outer = pitch + module * 0.95;
  const root = Math.max(20, pitch - module * 1.12);
  const step = TAU / teeth;
  ctx.translate(W / 2, H / 2);
  ctx.rotate(angle);
  ctx.beginPath();
  for (let i = 0; i < teeth; i++) {
    for (const [offset, r] of [[-0.34, root], [-0.16, outer], [0.16, outer], [0.34, root]]) ctx.lineTo(Math.cos((i + offset) * step) * r, Math.sin((i + offset) * step) * r);
  }
  ctx.fillStyle = white;
  ctx.fill();
  ctx.beginPath();
  for (let i = 0; i < 6; i++) ctx.lineTo(Math.cos((i * Math.PI) / 3) * root * 0.32, Math.sin((i * Math.PI) / 3) * root * 0.32);
  ctx.fillStyle = black;
  ctx.fill();
  ctx.restore();
}

/**
 * 疊在畫面上的標記：外框、輪廓、節圓、齒頂編號、下方的 360° 波形。
 * view：{ x, y, sx, sy } 是辨識座標 → 畫面座標的位移與比例。
 */
export function drawMarks(stage, result, view) {
  const { ctx, width, height } = stage;
  const c = palette();
  const at = (p) => ({ x: view.x + p.x * view.sx, y: view.y + p.y * view.sy });
  const center = at({ x: result.cx, y: result.cy });
  const tip = result.rTip * view.sx;
  ctx.save();

  const box = tip * 1.08, corner = Math.min(22, box * 0.24);
  ctx.strokeStyle = c.primary;
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const x = center.x + sx * box, y = center.y + sy * box;
    ctx.moveTo(x, y - sy * corner);
    ctx.lineTo(x, y);
    ctx.lineTo(x - sx * corner, y);
  }
  ctx.stroke();

  ctx.beginPath();
  for (let k = 0; k < RAYS; k += 2) { const p = at(rayPoint(result.cx, result.cy, k, result.radii[k])); ctx.lineTo(p.x, p.y); }
  ctx.closePath();
  ctx.strokeStyle = c.success;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = c.info;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(center.x, center.y, result.rPitch * view.sx, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = c.primary;
  ctx.beginPath();
  ctx.arc(center.x, center.y, 5, 0, TAU);
  ctx.fill();

  ctx.font = `700 11px ${c.mono}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  result.peaks.forEach((k, i) => {
    const p = at(rayPoint(result.cx, result.cy, k, result.rTip));
    const numbered = i === 0 || (i + 1) % 5 === 0;
    ctx.beginPath();
    ctx.arc(p.x, p.y, numbered ? 4.2 : 2.8, 0, TAU);
    ctx.fillStyle = numbered ? c.primary : c.success;
    ctx.fill();
    if (!numbered) return;
    const a = (k * TAU) / RAYS;
    ctx.fillStyle = c.white;
    ctx.fillText(`#${i + 1}`, center.x + Math.cos(a) * (tip + 16), center.y + Math.sin(a) * (tip + 16));
  });

  const w = Math.min(560, width - 32), h = 44, x = (width - w) / 2, y = height - h - 12;
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = c.black;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  for (let k = 0; k < RAYS; k += 2) ctx.lineTo(x + 10 + (k / RAYS) * (w - 20), y + h / 2 - Math.max(-16, Math.min(16, result.wave[k] * 26)));
  ctx.strokeStyle = c.success;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
}

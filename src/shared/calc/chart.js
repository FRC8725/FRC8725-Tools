/** 計算器的圖：折線圖（座標軸、參考線、標記），或由工具自己畫（spec.draw）。 */
import { createStage, palette } from '../../core/canvas.js';
import { t } from '../../core/i18n.js';

/**
 * spec：{ title, draw(ctx, width, height, colors) }，或
 *       { title, xLabel, yLabel, series: [{ pts: [[x, y]], color, label }], hlines: [{ y, label, color }], marks: [{ x, label, color }] }
 */
export function createChart(canvas, { signal }) {
  let spec = null;
  const stage = createStage(canvas, { signal, draw });

  function draw() {
    if (!spec) return;
    const { ctx, width, height } = stage;
    const colors = palette();
    ctx.font = `12px ${colors.font}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.lineWidth = 1;
    if (spec.draw) spec.draw(ctx, width, height, colors); else lines(ctx, width, height, colors);
  }

  function lines(ctx, W, H, colors) {
    const { series, hlines = [], marks = [] } = spec;
    const xs = series.flatMap((s) => s.pts.map((p) => p[0]));
    const ys = [...series.flatMap((s) => s.pts.map((p) => p[1])), ...hlines.map((h) => h.y)];
    if (!xs.length) { ctx.fillStyle = colors.muted; ctx.fillText(t('c_noData'), 20, 30); return; }
    const range = (values) => { const a = Math.min(...values), b = Math.max(...values); return b - a < 1e-9 ? [a - 1, b + 1] : [a, b]; };
    const [x0, x1] = range(xs);
    let [y0, y1] = range(ys);
    const pad = (y1 - y0) * 0.08;
    y0 -= pad;
    y1 += pad;
    const box = { left: 48, right: W - 16, top: 26, bottom: H - 42 };
    const X = (x) => box.left + ((x - x0) / (x1 - x0)) * (box.right - box.left);
    const Y = (y) => box.bottom - ((y - y0) / (y1 - y0)) * (box.bottom - box.top);
    const stroke = (...pts) => { ctx.beginPath(); pts.forEach(([x, y]) => ctx.lineTo(x, y)); ctx.stroke(); };

    ctx.strokeStyle = colors.soft;
    ctx.fillStyle = colors.muted;
    for (let i = 0; i <= 4; i++) {
      const y = y0 + ((y1 - y0) * i) / 4, x = x0 + ((x1 - x0) * i) / 4;
      stroke([box.left, Y(y)], [box.right, Y(y)]);
      ctx.textAlign = 'right';
      ctx.fillText(y.toFixed(y1 - y0 < 10 ? 1 : 0), box.left - 6, Y(y) + 4);
      ctx.textAlign = i === 4 ? 'right' : 'center';
      ctx.fillText(x.toFixed(x1 - x0 < 10 ? 1 : 0), X(x), box.bottom + 16);
    }
    ctx.textAlign = 'right';
    ctx.fillText(spec.xLabel || '', box.right, H - 6);
    ctx.textAlign = 'left';
    ctx.fillText(spec.yLabel || '', 4, 12);

    for (const h of hlines) {
      ctx.strokeStyle = ctx.fillStyle = colors[h.color] || colors.muted;
      ctx.setLineDash([5, 4]);
      stroke([box.left, Y(h.y)], [box.right, Y(h.y)]);
      ctx.setLineDash([]);
      ctx.textAlign = 'right';
      if (h.label) ctx.fillText(h.label, box.right - 4, Y(h.y) - 4);
    }
    for (const s of series) {
      ctx.strokeStyle = colors[s.color];
      ctx.lineWidth = s.color === 'primary' ? 2.5 : 1.8;
      stroke(...s.pts.map(([x, y]) => [X(x), Y(y)]));
    }
    ctx.lineWidth = 1;
    marks.filter((m) => m.x >= x0 && m.x <= x1).forEach((m, i) => {
      ctx.strokeStyle = ctx.fillStyle = colors[m.color] || colors.text;
      ctx.setLineDash([2, 3]);
      stroke([X(m.x), box.top], [X(m.x), box.bottom]);
      ctx.setLineDash([]);
      const flip = X(m.x) + 8 + ctx.measureText(m.label).width > box.right;
      ctx.textAlign = flip ? 'right' : 'left';
      ctx.fillText(m.label, X(m.x) + (flip ? -4 : 4), box.top + 10 + i * 15); // 兩個標記靠近時錯開
    });
  }

  return {
    show(next) {
      spec = next;
      canvas.setAttribute('aria-label', spec?.title || '');
      stage.request();
    },
  };
}

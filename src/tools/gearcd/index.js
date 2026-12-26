/** 齒輪中心距：DP 與齒數 → 中心距、齒比、節徑；也能用已知孔距反推齒數。 */
import { mountCalc } from '../../shared/calc/page.js';
import { fixed, signed, MM_PER_IN } from '../../shared/calc/format.js';
import { t } from '../../core/i18n.js';
import { gearCenter } from './gears.js';
import './text.js';

const mm = (inches, digits = 3) => fixed(inches * MM_PER_IN, digits);

/** 已知孔距 → 齒數和 = 2 × DP × (孔距 − 間隙)，取最接近的兩個整數列出組合。 */
function holeTable(v) {
  const dp = +v.dp, extra = +v.extra;
  const hole = v.hole / MM_PER_IN;
  const exact = 2 * dp * (hole - extra);
  const rows = [];
  for (const sum of new Set([Math.floor(exact), Math.ceil(exact)])) {
    if (sum < 24) continue;
    const error = (sum / (2 * dp) + extra - hole) * MM_PER_IN;
    for (let a = Math.max(8, Math.ceil(sum / 6)); a <= sum / 2 && rows.length < 40; a++) {
      rows.push([`${a}T + ${sum - a}T`, `${fixed((sum - a) / a, 3)} : 1`, `${signed(error, 3)} mm`]);
    }
  }
  return { title: t('c_gearcd_holeTable', { d: fixed(v.hole), s: fixed(exact) }), head: [t('c_gearcd_pair'), t('c_gearcd_ratio'), t('c_gearcd_err')], rows };
}

function nearTable(v) {
  const sizes = [-2, -1, 0, 1, 2].map((d) => v.n1 + d).filter((n) => n >= 6);
  return {
    title: t('c_gearcd_nearTable'),
    head: [t('c_gearcd_pair'), t('c_gearcd_ratio'), 'C-C (mm)', 'C-C (in)'],
    highlight: sizes.indexOf(v.n1),
    rows: sizes.map((n) => {
      const { withExtra } = gearCenter(n, v.n2, +v.dp, +v.extra);
      return [`${n}T + ${v.n2}T`, `${fixed(v.n2 / n, 3)} : 1`, `${mm(withExtra)} mm`, `${fixed(withExtra, 4)}″`];
    }),
  };
}

const drawing = (v, r) => (ctx, W, H, colors) => {
  const s = Math.min((W - 40) / ((r.od1 + r.od2) * 1.05), (H - 30) / (Math.max(r.od1, r.od2) * 1.1));
  const y = H / 2;
  const x1 = (W - (r.od1 / 2 + r.withExtra + r.od2 / 2) * s) / 2 + (r.od1 / 2) * s;
  const x2 = x1 + r.withExtra * s;
  const ring = (x, d) => { ctx.beginPath(); ctx.arc(x, y, (d / 2) * s, 0, Math.PI * 2); ctx.stroke(); };
  ctx.textAlign = 'center';
  for (const [x, pd, od, n] of [[x1, r.pd1, r.od1, v.n1], [x2, r.pd2, r.od2, v.n2]]) {
    ctx.strokeStyle = colors.muted;
    ctx.setLineDash([4, 4]);
    ring(x, pd);
    ctx.setLineDash([]);
    ctx.strokeStyle = ctx.fillStyle = colors.text;
    ring(x, od);
    ctx.fillText(`${n}T`, x, y + 20);
  }
  ctx.strokeStyle = ctx.fillStyle = colors.primary;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
  ctx.fillText(`${mm(r.withExtra)} mm`, (x1 + x2) / 2, y - 8);
};

const definition = {
  fields: {
    dp: { type: 'select', value: '20', options: () => [['10', '10 DP'], ['20', '20 DP'], ['32', '32 DP']] },
    n1: { type: 'int', value: 14, range: [4, 400] },
    n2: { type: 'int', value: 60, range: [4, 400] },
    extra: { type: 'select', value: '0.003', options: () => [['0', '+0.000″'], ['0.0015', '+0.0015″'], ['0.003', '+0.003″']] },
    hole: { type: 'num', value: 0, range: [0, 100] },
  },
  groups: [['c_grp_input', ['dp', 'n1', 'n2', 'extra']], ['c_gearcd_grpHole', ['hole']]],
  sources: [
    ['WCP Docs: Gears（CC = PD1/2 + PD2/2 + Extra）', 'https://docs.wcproducts.com/frc-build-system/belts-chain-and-gears/gears'],
    ['Team 401: Gears（中心距常加 0.003″）', 'https://team401.github.io/Docs/Mechanical/Gears.html'],
    ['REV DUO: Gears Advanced（CCD 公式）', 'https://docs.revrobotics.com/duo-build/motion/gears/gears-advanced'],
    ['FRC Done Right: Gears（PD = N ÷ DP）', 'https://frcdoneright.github.io/FIRSTCompendium/motion/gears'],
  ],
  compute(v) {
    if (v.n1 < 6 || v.n2 < 6) return { tiles: [{ label: t('c_gearcd_cc'), value: '--' }], notes: [{ tone: 'danger', text: t('c_gearcd_badTeeth') }] };
    const r = gearCenter(v.n1, v.n2, +v.dp, +v.extra);
    return {
      tiles: [
        { label: t('c_gearcd_cc'), value: `${mm(r.withExtra)} mm`, note: `${fixed(r.withExtra, 4)}″ · ${t('c_gearcd_exact')} ${fixed(r.exact, 4)}″` },
        { label: t('c_gearcd_ratio'), value: `${fixed(v.n2 / v.n1, 3)} : 1`, note: `${v.n1}T → ${v.n2}T` },
        { label: t('c_gearcd_pd'), value: `${mm(r.pd1, 2)} / ${mm(r.pd2, 2)} mm`, note: `OD ${mm(r.od1, 2)} / ${mm(r.od2, 2)} mm` },
      ],
      notes: v.dp === '32' && +v.extra > 0.002 ? [{ tone: 'warning', text: t('c_gearcd_warn32') }] : [],
      table: v.hole > 0 ? holeTable(v) : nearTable(v),
      chart: { title: t('c_gearcd_chart'), draw: drawing(v, r) },
    };
  },
};

export const mount = (body, context) => mountCalc(body, context, definition);

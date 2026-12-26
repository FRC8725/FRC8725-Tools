/** 彈簧平衡：手臂氣彈簧的建議力量與各角度力矩，或電梯要用幾顆恆力彈簧。 */
import { mountCalc } from '../../shared/calc/page.js';
import { fixed, signed, N_PER_LBF } from '../../shared/calc/format.js';
import { G } from '../../shared/calc/motors.js';
import { t } from '../../core/i18n.js';
import { armSpring } from './gas-spring.js';
import './text.js';

const lbf = (newtons) => newtons / N_PER_LBF;

function elevator(v) {
  const need = v.eMass * G;
  const each = v.springLbf * N_PER_LBF;
  const count = each > 0 ? Math.max(1, Math.round(need / each)) : 0;
  const rest = need - count * each;
  const rows = [];
  for (let n = Math.max(1, count - 2); n <= count + 2; n++) {
    const left = need - n * each;
    rows.push([String(n), `${fixed(n * v.springLbf, 1)} lbf`, `${signed(lbf(left), 1)} lbf`, `${fixed((Math.abs(left) / need) * 100, 0)}%`]);
  }
  return {
    tiles: [
      { label: t('c_spring_need'), value: `${fixed(lbf(need), 1)} lbf`, note: `${fixed(need, 0)} N` },
      { label: t('c_spring_count'), value: `${count}`, note: `${fixed(v.springLbf, 1)} lbf ${t('c_spring_each')}` },
      { label: t('c_spring_residual'), value: `${signed(lbf(rest), 1)} lbf`, note: t(rest >= 0 ? 'c_spring_down' : 'c_spring_up') },
    ],
    notes: [{ tone: 'info', text: t('c_spring_elevNote') }],
    table: { title: t('c_spring_countTable'), head: [t('c_spring_count'), t('c_spring_total'), t('c_spring_residual'), t('c_spring_pct')], rows, highlight: Math.min(2, count - 1) },
  };
}

function arm(v) {
  const problem = v.minAng === v.maxAng ? 'c_spring_badAngles' : v.stroke < v.extLen ? '' : 'c_spring_badStroke';
  if (problem) return { tiles: [{ label: t('c_spring_best'), tone: 'danger', value: '—', note: t(problem) }], notes: [{ tone: 'danger', text: t(problem) }] };
  const r = armSpring(v, v.force);
  const saved = (1 - r.netMax / Math.max(r.gMax, 1e-9)) * 100;
  const line = (field) => r.pts.map((q) => [q.deg, q[field]]);
  return {
    tiles: [
      { label: t('c_spring_best'), value: `${fixed(r.best, 0)} N`, note: `${fixed(lbf(r.best), 1)} lbf · ${t('c_spring_using')} ${fixed(r.use, 0)} N` },
      { label: t('c_spring_netMax'), value: `${fixed(r.netMax)} N·m`, note: `${t('c_spring_noSpring')} ${fixed(r.gMax)} N·m` },
      { label: t('c_spring_len'), tone: r.lOk ? '' : 'danger', value: `${fixed(r.lMin * 1000, 0)}–${fixed(r.lMax * 1000, 0)} mm`, note: `${t('c_spring_allowed')} ${fixed(v.extLen - v.stroke, 0)}–${fixed(v.extLen, 0)} mm` },
    ],
    notes: [...(r.lOk ? [] : [{ tone: 'danger', text: t('c_spring_lenBad') }]), { tone: 'info', text: t('c_spring_reduce', { p: fixed(saved, 0) }) }],
    table: {
      title: t('c_spring_angleTable'),
      head: [t('c_spring_angle'), t('c_spring_tg'), t('c_spring_ts'), t('c_spring_net'), t('c_spring_lenCol')],
      rows: r.pts.filter((_, i) => i % 40 === 0).map((q) => [`${fixed(q.deg, 0)}°`, fixed(-q.tg), fixed(q.ts), fixed(q.net), `${fixed(q.l * 1000, 0)} mm`]),
    },
    chart: {
      title: t('c_spring_chart'), xLabel: t('c_spring_angle'), yLabel: 'N·m',
      series: [
        { pts: line('tg'), color: 'muted', label: t('c_spring_tgLine') },
        { pts: line('ts'), color: 'success', label: t('c_spring_tsLine') },
        { pts: line('net'), color: 'primary', label: t('c_spring_netLine') },
      ],
      hlines: [{ y: 0, color: 'muted' }],
    },
  };
}

const ARM_FIELDS = ['mass', 'com', 'minAng', 'maxAng', 'mountArm', 'mountAngle', 'baseX', 'baseY'];
const GAS_FIELDS = ['extLen', 'stroke', 'prog', 'force'];
const LIFT_FIELDS = ['eMass', 'springLbf'];

const definition = {
  fields: {
    kind: { type: 'select', value: 'arm', options: () => [['arm', t('c_spring_arm')], ['elevator', t('c_spring_elevator')]] },
    mass: { type: 'num', value: 5, range: [0.01, 500] },
    com: { type: 'num', value: 500, range: [1, 5000] },
    minAng: { type: 'num', value: -30, range: [-360, 360] },
    maxAng: { type: 'num', value: 90, range: [-360, 360] },
    mountArm: { type: 'num', value: 150, range: [1, 5000] },
    mountAngle: { type: 'num', value: 0, range: [-360, 360] },
    baseX: { type: 'num', value: 0, range: [-5000, 5000] },
    baseY: { type: 'num', value: -200, range: [-5000, 5000] },
    extLen: { type: 'num', value: 360, range: [1, 5000] },
    stroke: { type: 'num', value: 190, range: [0.1, 5000] },
    prog: { type: 'num', value: 1.3, range: [0.1, 20] },
    force: { type: 'num', value: 0, range: [0, 50000] },
    eMass: { type: 'num', value: 8, range: [0.01, 500] },
    springLbf: { type: 'num', value: 16.5, range: [0, 1000] },
  },
  groups: [['c_grp_type', ['kind']], ['c_spring_grpArm', ARM_FIELDS], ['c_spring_grpGas', GAS_FIELDS], ['c_spring_grpElev', LIFT_FIELDS]],
  hidden: (v) => (v.kind === 'arm' ? LIFT_FIELDS : [...ARM_FIELDS, ...GAS_FIELDS]),
  sources: [
    ['Bansbach: Gas Spring Force Diagram（壓縮比、力量曲線）', 'https://www.globalspec.com/BansbachEasylift/ref/GasSpring_ForceDiagram.pdf'],
    ['FIRGELLI: Counterbalance Calculator', 'https://www.firgelliauto.com/blogs/engineering-calculators/counterbalance-calculator-spring-or-cylinder'],
    ['Team 2502: An Introduction to Moving Things Upwards', 'https://team-2502.github.io/build/Vertical%20Motion/introduction_to_moving_things_upwards.html'],
    ['The Thrifty Bot: Constant Force Spring 16.5 lbs', 'https://thethriftybot.com/products/constant-force-spring-16-5-lbs-50-inch-travel'],
  ],
  compute: (v) => (v.kind === 'elevator' ? elevator(v) : arm(v)),
};

export const mount = (body, context) => mountCalc(body, context, definition);

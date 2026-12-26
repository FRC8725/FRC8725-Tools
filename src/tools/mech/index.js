/** 機構速度：電梯或手臂的到位時間、保持電流與出力餘裕，並在背景找最快的減速比。 */
import { mountCalc } from '../../shared/calc/page.js';
import { fixed } from '../../shared/calc/format.js';
import { motorOptions } from '../../shared/calc/motors.js';
import { t } from '../../core/i18n.js';
import { simArm, simElevator } from './simulate.js';
import './text.js';

const timeText = (r) => (r.reached ? `${fixed(r.time)} s` : t(r.timeout ? 'c_mech_tooSlow' : 'c_cant'));

function sweepResult({ best, curve, rows }, ratio) {
  return {
    table: {
      title: t('c_mech_ratioTable'),
      head: [t('c_mech_ratio'), t('c_mech_time'), t('c_mech_hold'), t('c_mech_margin')],
      highlight: 3,
      rows: rows.map((r) => [`${fixed(r.ratio)} : 1`, timeText(r), `${fixed(r.holdI, 1)} A`, `${fixed(r.margin)}×`]),
    },
    chart: {
      title: t('c_mech_chart'), xLabel: t('c_mech_ratio'), yLabel: 's',
      series: [{ pts: curve, color: 'primary' }],
      marks: [{ x: ratio, label: `${fixed(ratio)}:1` }, ...(best ? [{ x: best.ratio, label: `${t('c_mech_bestShort')} ${fixed(best.ratio)}:1`, color: 'success' }] : [])],
    },
  };
}

const definition = {
  worker: new URL('./worker.js', import.meta.url),
  ratioField: 'ratio',
  fields: {
    kind: { type: 'select', value: 'elevator', options: () => [['elevator', t('c_mech_elevator')], ['arm', t('c_mech_arm')]] },
    motor: { type: 'select', value: 'kx60', options: motorOptions },
    motors: { type: 'int', value: 2, range: [1, 12] },
    ratio: { type: 'num', value: 9, range: [0.01, 2000] },
    volts: { type: 'num', value: 12, range: [0.1, 24] },
    limit: { type: 'num', value: 80, range: [0, 500] },
    eff: { type: 'num', value: 90, range: [1, 100] },
    mass: { type: 'num', value: 8, range: [0.01, 500] },
    drumD: { type: 'num', value: 45, range: [1, 1000] },
    travel: { type: 'num', value: 1200, range: [1, 20000] },
    stages: { type: 'select', value: '1', options: () => [['1', '1×'], ['2', '2×'], ['3', '3×']] },
    com: { type: 'num', value: 500, range: [1, 5000] },
    start: { type: 'num', value: -30, range: [-360, 360] },
    end: { type: 'num', value: 90, range: [-360, 360] },
  },
  groups: [
    ['c_grp_type', ['kind']],
    ['c_grp_motor', ['motor', 'motors', 'ratio', 'volts', 'limit', 'eff']],
    ['c_grp_load', ['mass', 'drumD', 'travel', 'stages', 'com', 'start', 'end']],
  ],
  hidden: (v) => (v.kind === 'arm' ? ['drumD', 'travel', 'stages'] : ['com', 'start', 'end']),
  sources: [
    ['WPILib DCMotor（馬達模型 R、Kv、Kt）', 'https://github.wpilib.org/allwpilib/docs/release/cpp/classfrc_1_1_d_c_motor.html'],
    ['MathWorks Simscape: DC Motor', 'https://www.mathworks.com/help/sps/ref/dcmotor.html'],
    ['WCP: Kraken X60 Motor Performance', 'https://docs.wcproducts.com/welcome/electronics/kraken-x60/kraken-x60-motor/overview-and-features/motor-performance'],
    ['REV: NEO Brushless Motors', 'https://docs.revrobotics.com/ion-build-system/motion/neo-brushless-motors'],
    ['Team 3255: Motor Specifications', 'https://frcteam3255.github.io/Wiki/Mechanical/Motor%20Specs'],
  ],
  compute(v) {
    const arm = v.kind === 'arm';
    const p = { ...v, stages: +v.stages };
    const r = (arm ? simArm : simElevator)(p);
    const tiles = [
      { label: t('c_mech_time'), value: timeText(r), tone: r.reached ? '' : 'danger', note: arm ? `${fixed(Math.abs(p.end - p.start), 0)}° · ${fixed((r.wMax * 60) / (2 * Math.PI), 0)} rpm max` : `${fixed(p.travel, 0)} mm · ${fixed(r.vMax)} m/s max` },
      { label: t('c_mech_hold'), value: `${fixed(r.holdI, 1)} A ${t('c_perMotor')}`, tone: r.holdI > 40 ? 'warning' : '', note: arm ? `${t('c_mech_gMax')} ${fixed(r.gMax, 1)} N·m` : `${t('c_mech_free')} ${fixed(r.vFree)} m/s` },
      arm ? { label: t('c_mech_margin'), value: `${fixed(r.stallTorque / Math.max(r.gMax, 1e-9))}×`, note: `${t('c_mech_stall')} ${fixed(r.stallTorque, 1)} N·m` }
        : { label: t('c_mech_margin'), value: `${fixed(r.stallKg / Math.max(p.mass, 1e-9))}×`, note: `${t('c_mech_maxLoad')} ${fixed(r.stallKg, 1)} kg` },
    ];
    const notes = [];
    if (!r.reached) notes.push({ tone: 'danger', text: t(r.timeout ? 'c_mech_slowWarn' : arm ? 'c_mech_cantArm' : 'c_mech_cantElev') });
    if (arm && p.start === p.end) notes.push({ tone: 'warning', text: t('c_mech_sameAngle') });
    if (r.reached) notes.push({ tone: 'info', text: t('c_mech_timeNote') });
    if (r.holdI > 40) notes.push({ tone: 'warning', text: t('c_mech_hotHold', { a: fixed(r.holdI, 0) }) });
    return {
      tiles,
      notes: [...notes, { tone: 'info', text: t('c_mech_sweeping') }],
      // 要跑兩百多次模擬，交給背景執行緒
      async refine(runner) {
        const found = await runner.run({ arm, params: p });
        const best = found.best ? [{ tone: 'success', text: t('c_mech_best', { g: fixed(found.best.ratio), s: fixed(found.best.time) }) }] : [];
        return { tiles, notes: [...notes, ...best], ...sweepResult(found, p.ratio) };
      },
    };
  },
};

export const mount = (body, context) => mountCalc(body, context, definition);

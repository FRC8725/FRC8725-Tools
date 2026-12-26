/** 重心與翻倒：重心高度、翻車門檻，以及放開搖桿或起步會不會翻、要怎麼限制。 */
import { mountCalc } from '../../shared/calc/page.js';
import { fixed } from '../../shared/calc/format.js';
import { G, MOTORS, motorOptions } from '../../shared/calc/motors.js';
import { t } from '../../core/i18n.js';
import { comAt, drivetrain, tipLimits } from './stability.js';
import './text.js';

const COMPARED = ['kx60', 'kx60foc', 'kx44', 'vortex', 'neo', 'falcon'];

function centerOfMass(v, ext) {
  if (v.source !== 'cad') return comAt(v.parts, ext);
  const u = Math.max(0, Math.min(1, ext / v.extMax));
  return { M: v.cadMass, h: v.cadH0 + (v.cadH1 - v.cadH0) * u, x: v.cadX };
}
const tipAt = (v, com) => { const { brake, accel, side } = tipLimits(com.h, com.x, v.wheelbase, v.track); return { limit: Math.min(brake, accel), side }; };
const driveOf = (v, mass, change = {}) => drivetrain({ ...v, ratio: Math.max(0.1, v.ratio), mass: Math.max(mass, 1), ...change });

function advice(v, drive, limit) {
  const safe = limit * 0.9;
  const volts = drive.voltsFor(safe);
  const startVolts = fixed(Math.min(volts.start, v.volts), 1);
  const notes = [];
  const add = (tone, key, vars) => notes.push({ tone, text: t(key, vars) });
  if (drive.muG < limit) add('success', 'c_tip_slipFirst', { mu: fixed(drive.muG), a: fixed(limit) });
  if (drive.aBrake >= limit) {
    const ramp = drive.rampFor(safe);
    const full = fixed(12 / ramp); // CTRE 與 REV 都是「0 → 12 V 的秒數」
    add('danger', 'c_tip_releaseUnsafe', { b: fixed(drive.aBrake), a: fixed(limit) });
    add('warning', 'c_tip_fixRamp', { r: fixed(ramp, 1), V: fixed(v.volts, 1), p: fixed(v.volts / ramp), c: full, n: full });
    if (12 / ramp > 1) notes.at(-1).text += ` ${t('c_tip_ctreMax')}`; // CTRE 設定值上限 1 秒
    add('warning', 'c_tip_fixLimit', { i: fixed(drive.limitFor(safe), 0) });
    add('warning', 'c_tip_fixSlew', { s: fixed(safe / Math.max(drive.vTop, 0.1)), a: fixed(safe) });
    add('warning', 'c_tip_fixCoast');
  } else add('success', 'c_tip_releaseSafe', { b: fixed(drive.aBrake), a: fixed(limit) });
  if (drive.aStart >= limit) add('warning', 'c_tip_startUnsafe', { s: fixed(drive.aStart), a: fixed(limit), v: startVolts });
  if (drive.aReverse >= limit) {
    add('warning', volts.reverse > 0 ? 'c_tip_reverseNote' : 'c_tip_reverseNoteNone', { r: fixed(drive.aReverse), v: fixed(Math.min(volts.reverse, v.volts), 1) });
  }
  return notes;
}

function rampTile(v, drive, limit) {
  const safe = limit * 0.9;
  const label = t('c_tip_vRamp');
  const s = fixed(Math.min(drive.voltsFor(safe).start, v.volts), 1);
  if (drive.aBrake < safe) return { label, value: t('c_tip_vRampNone'), note: t('c_tip_vRampOkNote', { s }) };
  const ramp = drive.rampFor(safe);
  return { label, value: `${fixed(ramp, 1)} V/s`, note: t('c_tip_vRampNote', { V: fixed(v.volts, 1), p: fixed(v.volts / ramp), s }) };
}

/** 馬達 × 齒比 比較表。 */
function compareTable(v, mass, limit) {
  const rows = [];
  let highlight = -1;
  for (const motor of MOTORS.filter((m) => COMPARED.includes(m.id))) {
    for (const ratio of [Math.max(0.5, v.ratio * 0.8), v.ratio, v.ratio * 1.25]) {
      const d = driveOf(v, mass, { motor: motor.id, ratio });
      if (motor.id === v.motor && ratio === v.ratio) highlight = rows.length;
      rows.push([
        motor.name, `${fixed(ratio)} : 1`, `${fixed(d.vTop)} m/s`, fixed(d.aBrake),
        d.aBrake < limit * 0.9 ? '—' : `${fixed(d.rampFor(limit * 0.9), 1)} V/s`,
        Math.max(d.aBrake, d.aStart) < limit ? t('c_tip_ok') : t('c_tip_needLimit', { i: fixed(d.limitFor(limit * 0.9), 0) }),
      ]);
    }
  }
  return {
    title: t('c_tip_table', { v: fixed(v.volts, 1), l: v.limit > 0 ? `${fixed(v.limit, 0)} A` : t('c_none') }),
    head: ['c_tip_motor', 'c_mech_ratio', 'c_tip_vTop', 'c_tip_decel', 'c_tip_vCol', 'c_tip_verdict'].map((key) => t(key)),
    rows, highlight,
  };
}

const definition = {
  fields: {
    source: { type: 'select', value: 'parts', options: () => [['parts', t('c_tip_srcParts')], ['cad', t('c_tip_srcCad')]] },
    parts: {
      type: 'rows',
      value: [
        { name: '底盤＋電池＋保險桿', mass: 32, h: 110, x: 0, follow: 0 },
        { name: '電梯固定段', mass: 6, h: 500, x: 0, follow: 0 },
        { name: '電梯第二節', mass: 3, h: 650, x: 0, follow: 0.5 },
        { name: '滑車＋上層機構', mass: 7, h: 450, x: 0, follow: 1 },
      ],
    },
    cadMass: { type: 'num', value: 52, range: [0.1, 500] },
    cadH0: { type: 'num', value: 250, range: [0, 5000] },
    cadH1: { type: 'num', value: 420, range: [0, 5000] },
    cadX: { type: 'num', value: 0, range: [-2000, 2000] },
    ext: { type: 'num', value: 1200, range: [0, 20000] },
    extMax: { type: 'num', value: 1200, range: [1, 20000] },
    wheelbase: { type: 'num', value: 584, range: [50, 5000] },
    track: { type: 'num', value: 584, range: [50, 5000] },
    motor: { type: 'select', value: 'kx60', options: motorOptions },
    motors: { type: 'int', value: 4, range: [1, 12] },
    ratio: { type: 'num', value: 6.75, range: [0.01, 2000] },
    wheelD: { type: 'num', value: 101.6, range: [10, 1000] },
    volts: { type: 'num', value: 12, range: [0.1, 24] },
    limit: { type: 'num', value: 0, range: [0, 500] },
    mu: { type: 'num', value: 1.1, range: [0.05, 3] },
    eff: { type: 'num', value: 90, range: [1, 100] },
    speedLoss: { type: 'num', value: 90, range: [1, 100] },
  },
  groups: [
    ['c_tip_grpCom', ['source', 'parts', 'cadMass', 'cadH0', 'cadH1', 'cadX', 'ext', 'extMax']],
    ['c_tip_grpBase', ['wheelbase', 'track']],
    ['c_tip_grpDrive', ['motor', 'motors', 'ratio', 'wheelD', 'volts', 'limit', 'mu', 'eff', 'speedLoss']],
  ],
  hidden: (v) => (v.source === 'cad' ? ['parts'] : ['cadMass', 'cadH0', 'cadH1', 'cadX']),
  sources: [
    ['Physics Forums: max acceleration before a robot tips over', 'https://www.physicsforums.com/threads/what-is-the-maximum-rate-of-acceleration-before-my-robot-tips-over.556848/'],
    ['National Academies: Rating Rollover Resistance（SSF = T ÷ 2H）', 'https://nap.nationalacademies.org/read/10308/chapter/4'],
    ['University of Florida Design Lab: Center of Gravity', 'https://web.mae.ufl.edu/designlab/Class%20Projects/Background%20Information/Center%20of%20gravity.htm'],
    ['WPILib DCMotor（底盤加減速度）', 'https://github.wpilib.org/allwpilib/docs/release/cpp/classfrc_1_1_d_c_motor.html'],
    ['CTRE Phoenix 6: OpenLoopRampsConfigs（電壓斜率秒數）', 'https://api.ctr-electronics.com/phoenix6/release/java/com/ctre/phoenix6/configs/OpenLoopRampsConfigs.html'],
    ['WPILib: Slew Rate Limiter', 'https://docs.wpilib.org/en/stable/docs/software/advanced-controls/filters/slew-rate-limiter.html'],
  ],
  compute(v) {
    const com = centerOfMass(v, v.ext);
    // 重心或質量無效時不給「安全」結論，直接請使用者修正輸入
    if (!(com.M > 0) || !(com.h > 0) || Math.abs(com.x) >= v.wheelbase / 2) {
      const text = t('c_tip_badInput');
      return { tiles: [{ label: t('c_tip_aTip'), tone: 'danger', value: '—', note: text }], notes: [{ tone: 'danger', text }] };
    }
    const { limit, side } = tipAt(v, com);
    const drive = driveOf(v, com.M);
    const extent = Math.max(v.extMax, v.ext, 1);
    return {
      tiles: [
        { label: t('c_tip_aTip'), tone: Math.max(drive.aBrake, drive.aStart) < limit ? 'success' : 'danger', value: `${fixed(limit)} m/s²`, note: `${fixed(limit / G)} g · ${t('c_tip_side')} ${fixed(side, 1)}` },
        { label: t('c_tip_com'), value: `${fixed(com.h, 0)} mm`, note: `${fixed(com.M, 1)} kg · x ${fixed(com.x, 0)} mm` },
        { label: t('c_tip_release'), tone: drive.aBrake < limit ? 'success' : 'danger', value: `${fixed(drive.aBrake)} m/s²`, note: t('c_tip_releaseNote', { v: fixed(drive.vTop), r: fixed(drive.aReverse, 1) }) },
        rampTile(v, drive, limit),
      ],
      notes: advice(v, drive, limit),
      table: compareTable(v, com.M, limit),
      chart: {
        title: t('c_tip_chart'), xLabel: t('c_tip_extAxis'), yLabel: 'm/s²',
        series: [{ pts: Array.from({ length: 41 }, (_, i) => [(extent * i) / 40, tipAt(v, centerOfMass(v, (extent * i) / 40)).limit]), color: 'primary' }],
        hlines: [{ y: drive.aBrake, label: t('c_tip_driveLine'), color: 'danger' }, { y: drive.muG, label: 'μg', color: 'muted' }],
        marks: [{ x: v.ext, label: `${fixed(v.ext, 0)} mm` }],
      },
    };
  },
};

export const mount = (body, context) => mountCalc(body, context, definition);

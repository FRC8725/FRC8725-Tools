// 機構計算頁：齒輪中心距、機構速度（電梯／手臂）、重心與翻倒、彈簧平衡。
// 每個工具用同一套版面：上排結果、左側輸入、右側圖表與表格、資料來源。
// 輸入值存在 localStorage；可儲存命名配置、複製／貼上分享代碼（8725C1…）。
import {
  MOTORS, G, motorById, gearCenter, simElevator, simArm, comAt, tipLimits, drivetrain, armSpring
} from './calc-core.js';
import { escapeHtml } from './ui/dom.js';
import { encodeCode } from './share.js';
import { showCodeDialog } from './code-dialog.js';

const IN = 25.4;
const LBF = 4.44822;

const motorOptions = () => MOTORS.map(m => [m.id, m.name]);

// 欄位：[id, 類型, 預設值, 選項]；label 從 i18n 取 `c_<工具>_<id>`
const DEFS = {
  gearcd: {
    fields: [
      ['dp', 'select', '20', () => [['10', '10 DP'], ['20', '20 DP'], ['32', '32 DP']]],
      ['n1', 'int', 14], ['n2', 'int', 60],
      ['extra', 'select', '0.003', () => [['0', '+0.000″'], ['0.0015', '+0.0015″'], ['0.003', '+0.003″']]],
      ['hole', 'num', 0]
    ]
  },
  mech: {
    fields: [
      ['kind', 'select', 'elevator', t => [['elevator', t('c_mech_elevator')], ['arm', t('c_mech_arm')]]],
      ['motor', 'select', 'kx60', motorOptions], ['motors', 'int', 2], ['ratio', 'num', 9],
      ['volts', 'num', 12], ['limit', 'num', 80], ['eff', 'num', 90],
      ['mass', 'num', 8], ['drumD', 'num', 45], ['travel', 'num', 1200], ['stages', 'select', '1', () => [['1', '1×'], ['2', '2×'], ['3', '3×']]],
      ['com', 'num', 500], ['start', 'num', -30], ['end', 'num', 90]
    ],
    show: v => (v.kind === 'arm' ? ['drumD', 'travel', 'stages'] : ['com', 'start', 'end'])
  },
  tip: {
    fields: [
      ['source', 'select', 'parts', t => [['parts', t('c_tip_srcParts')], ['cad', t('c_tip_srcCad')]]],
      ['parts', 'rows', [
        { name: '底盤＋電池＋保險桿', mass: 32, h: 110, x: 0, follow: 0 },
        { name: '電梯固定段', mass: 6, h: 500, x: 0, follow: 0 },
        { name: '電梯第二節', mass: 3, h: 650, x: 0, follow: 0.5 },
        { name: '滑車＋上層機構', mass: 7, h: 450, x: 0, follow: 1 }
      ]],
      ['cadMass', 'num', 52], ['cadH0', 'num', 250], ['cadH1', 'num', 420], ['cadX', 'num', 0],
      ['ext', 'num', 1200], ['extMax', 'num', 1200],
      ['wheelbase', 'num', 584], ['track', 'num', 584],
      ['motor', 'select', 'kx60', motorOptions], ['motors', 'int', 4], ['ratio', 'num', 6.75],
      ['wheelD', 'num', 101.6], ['volts', 'num', 12], ['limit', 'num', 0], ['mu', 'num', 1.1],
      ['eff', 'num', 90], ['speedLoss', 'num', 90]
    ],
    show: v => (v.source === 'cad' ? ['parts'] : ['cadMass', 'cadH0', 'cadH1', 'cadX'])
  },
  spring: {
    fields: [
      ['kind', 'select', 'arm', t => [['arm', t('c_spring_arm')], ['elevator', t('c_spring_elevator')]]],
      ['mass', 'num', 5], ['com', 'num', 500], ['minAng', 'num', -30], ['maxAng', 'num', 90],
      ['mountArm', 'num', 150], ['mountAngle', 'num', 0], ['baseX', 'num', 0], ['baseY', 'num', -200],
      ['extLen', 'num', 360], ['stroke', 'num', 190], ['prog', 'num', 1.3], ['force', 'num', 0],
      ['eMass', 'num', 8], ['springLbf', 'num', 16.5]
    ],
    show: v => (v.kind === 'arm' ? ['eMass', 'springLbf'] : ['mass', 'com', 'minAng', 'maxAng', 'mountArm', 'mountAngle', 'baseX', 'baseY', 'extLen', 'stroke', 'prog', 'force'])
  }
};

// 物理上合理的輸入範圍（質量、齒數、直徑等要是正數；角度、座標可以是負的）。超出範圍不套用並標成無效。
const RANGES = {
  n1: [4, 400], n2: [4, 400], hole: [0, 100],
  motors: [1, 12], ratio: [0.01, 2000], volts: [0.1, 24], limit: [0, 500], eff: [1, 100],
  mass: [0.01, 500], drumD: [1, 1000], travel: [1, 20000], com: [1, 5000], start: [-360, 360], end: [-360, 360],
  cadMass: [0.1, 500], cadH0: [0, 5000], cadH1: [0, 5000], cadX: [-2000, 2000], ext: [0, 20000], extMax: [1, 20000],
  wheelbase: [50, 5000], track: [50, 5000], wheelD: [10, 1000], mu: [0.05, 3], speedLoss: [1, 100],
  minAng: [-360, 360], maxAng: [-360, 360], mountArm: [1, 5000], mountAngle: [-360, 360], baseX: [-5000, 5000], baseY: [-5000, 5000],
  extLen: [1, 5000], stroke: [0.1, 5000], prog: [0.1, 20], force: [0, 50000], eMass: [0.01, 500], springLbf: [0, 1000]
};
const ROW_RANGES = { mass: [0, 500], h: [-2000, 5000], x: [-2000, 2000], follow: [0, 1] };
const inRange = (k, n, table = RANGES) => Number.isFinite(n) && (!table[k] || (n >= table[k][0] && n <= table[k][1]));

const SOURCES = {
  gearcd: [
    ['WCP Docs: Gears（CC = PD1/2 + PD2/2 + Extra）', 'https://docs.wcproducts.com/frc-build-system/belts-chain-and-gears/gears'],
    ['Team 401: Gears（中心距常加 0.003″）', 'https://team401.github.io/Docs/Mechanical/Gears.html'],
    ['REV DUO: Gears Advanced（CCD 公式）', 'https://docs.revrobotics.com/duo-build/motion/gears/gears-advanced'],
    ['FRC Done Right: Gears（PD = N ÷ DP）', 'https://frcdoneright.github.io/FIRSTCompendium/motion/gears']
  ],
  mech: [
    ['WPILib DCMotor（馬達模型 R、Kv、Kt）', 'https://github.wpilib.org/allwpilib/docs/release/cpp/classfrc_1_1_d_c_motor.html'],
    ['MathWorks Simscape: DC Motor', 'https://www.mathworks.com/help/sps/ref/dcmotor.html'],
    ['WCP: Kraken X60 Motor Performance', 'https://docs.wcproducts.com/welcome/electronics/kraken-x60/kraken-x60-motor/overview-and-features/motor-performance'],
    ['REV: NEO Brushless Motors', 'https://docs.revrobotics.com/ion-build-system/motion/neo-brushless-motors'],
    ['Team 3255: Motor Specifications', 'https://frcteam3255.github.io/Wiki/Mechanical/Motor%20Specs']
  ],
  tip: [
    ['Physics Forums: max acceleration before a robot tips over', 'https://www.physicsforums.com/threads/what-is-the-maximum-rate-of-acceleration-before-my-robot-tips-over.556848/'],
    ['National Academies: Rating Rollover Resistance（SSF = T ÷ 2H）', 'https://nap.nationalacademies.org/read/10308/chapter/4'],
    ['University of Florida Design Lab: Center of Gravity', 'https://web.mae.ufl.edu/designlab/Class%20Projects/Background%20Information/Center%20of%20gravity.htm'],
    ['WPILib DCMotor（底盤加減速度）', 'https://github.wpilib.org/allwpilib/docs/release/cpp/classfrc_1_1_d_c_motor.html'],
    ['CTRE Phoenix 6: OpenLoopRampsConfigs（電壓斜率秒數）', 'https://api.ctr-electronics.com/phoenix6/release/java/com/ctre/phoenix6/configs/OpenLoopRampsConfigs.html'],
    ['WPILib: Slew Rate Limiter', 'https://docs.wpilib.org/en/stable/docs/software/advanced-controls/filters/slew-rate-limiter.html']
  ],
  spring: [
    ['Bansbach: Gas Spring Force Diagram（壓縮比、力量曲線）', 'https://www.globalspec.com/BansbachEasylift/ref/GasSpring_ForceDiagram.pdf'],
    ['FIRGELLI: Counterbalance Calculator', 'https://www.firgelliauto.com/blogs/engineering-calculators/counterbalance-calculator-spring-or-cylinder'],
    ['Team 2502: An Introduction to Moving Things Upwards', 'https://team-2502.github.io/build/Vertical%20Motion/introduction_to_moving_things_upwards.html'],
    ['The Thrifty Bot: Constant Force Spring 16.5 lbs', 'https://thethriftybot.com/products/constant-force-spring-16-5-lbs-50-inch-travel']
  ]
};

export const CALC_IDS = ['gearcd', 'mech', 'tip', 'spring'];

export function createCalcs({ t, toast, pasteCode, getRatio }) {
  const root = document.getElementById('calcView');
  let cur = '';
  const vals = {};
  const f = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : '—');
  const fmt = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] !== undefined ? v[k] : ''));
  const key = id => `frc8725.tools.calc.${id}`;
  const savesKey = id => `frc8725.tools.calcSaves.${id}`;

  function defaults(id) {
    const o = {};
    DEFS[id].fields.forEach(([k, , d]) => { o[k] = Array.isArray(d) ? JSON.parse(JSON.stringify(d)) : d; });
    return o;
  }
  function sanitize(id, raw) {
    const o = defaults(id);
    if (!raw || typeof raw !== 'object') return o;
    DEFS[id].fields.forEach(([k, type, , opts]) => {
      const v = raw[k];
      if (type === 'rows') {
        if (Array.isArray(v)) {
          o[k] = v.slice(0, 20).filter(r => r && typeof r === 'object').map(r => ({
            name: String(r.name || '').slice(0, 40), mass: clampNum(r.mass, 0, 500), h: clampNum(r.h, -2000, 5000),
            x: clampNum(r.x, -2000, 2000), follow: clampNum(r.follow, 0, 1)
          }));
        }
      } else if (type === 'select') {
        const ok = opts(t).map(x => x[0]);
        if (ok.includes(String(v))) o[k] = String(v);
      } else if (Number.isFinite(+v) && v !== '' && v !== null) {
        const [lo, hi] = RANGES[k] || [-1e6, 1e6];
        o[k] = clampNum(v, lo, hi);
        if (type === 'int') o[k] = Math.round(o[k]);
      }
    });
    return o;
  }
  function clampNum(v, lo, hi) { const n = +v; return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : 0; }
  function load(id) {
    try { return sanitize(id, JSON.parse(localStorage.getItem(key(id)))); } catch (_) { return defaults(id); }
  }
  function save(id) { try { localStorage.setItem(key(id), JSON.stringify(vals[id])); } catch (_) { /* 略過 */ } }
  const V = () => vals[cur];

  // ---------------------------------------------------------------
  // 版面
  // ---------------------------------------------------------------
  function fieldHtml(id, [k, type, , opts]) {
    const v = vals[id][k];
    const label = t(`c_${id}_${k}`);
    const unit = t(`c_${id}_${k}_u`);
    const hasUnit = unit !== `c_${id}_${k}_u`;
    const hint = t(`c_${id}_${k}_h`);
    const hasHint = hint !== `c_${id}_${k}_h`;
    const fid = `cf_${id}_${k}`;
    let input;
    if (type === 'select') {
      input = `<div class="select-wrap"><select id="${fid}" data-k="${k}">${opts(t).map(([val, lab]) => `<option value="${escapeHtml(val)}"${String(v) === val ? ' selected' : ''}>${escapeHtml(lab)}</option>`).join('')}</select><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-chevron-down.svg#icon-chevron-down"></use></svg></div>`;
    } else if (type === 'rows') {
      return `<div class="field calc-field-wide" data-field="${k}">${rowsHtml(id, k)}</div>`;
    } else {
      const inp = `<input type="number" inputmode="decimal" id="${fid}" data-k="${k}" value="${escapeHtml(String(v))}" step="${type === 'int' ? 1 : 'any'}">`;
      input = hasUnit ? `<div class="input-wrap">${inp}<span class="unit-addon">${escapeHtml(unit)}</span></div>` : inp;
    }
    return `<div class="field" data-field="${k}"><label class="field-label" for="${fid}">${escapeHtml(label)}</label>${input}${hasHint ? `<p class="mb-note">${escapeHtml(hint)}</p>` : ''}</div>`;
  }
  function rowsHtml(id, k) {
    const rows = vals[id][k];
    return `<p class="field-label">${escapeHtml(t(`c_${id}_${k}`))}</p>
      <p class="mb-note">${escapeHtml(t(`c_${id}_${k}_h`))}</p>
      <div class="calc-rows">
        <div class="calc-row calc-row--head"><span>${escapeHtml(t('c_row_mass'))}</span><span>${escapeHtml(t('c_row_h'))}</span><span>${escapeHtml(t('c_row_x'))}</span><span>${escapeHtml(t('c_row_follow'))}</span></div>
        ${rows.map((r, i) => `<div class="calc-row">
          <input type="text" class="calc-row-name" placeholder="${escapeHtml(t('c_row_name'))}" aria-label="${escapeHtml(t('c_row_name'))} ${i + 1}" data-row="${i}" data-c="name" value="${escapeHtml(r.name)}">
          <input type="number" inputmode="decimal" aria-label="${escapeHtml(t('c_row_mass'))} ${i + 1}" data-row="${i}" data-c="mass" value="${r.mass}" step="any">
          <input type="number" inputmode="decimal" aria-label="${escapeHtml(t('c_row_h'))} ${i + 1}" data-row="${i}" data-c="h" value="${r.h}" step="any">
          <input type="number" inputmode="decimal" aria-label="${escapeHtml(t('c_row_x'))} ${i + 1}" data-row="${i}" data-c="x" value="${r.x}" step="any">
          <input type="number" inputmode="decimal" aria-label="${escapeHtml(t('c_row_follow'))} ${i + 1}" data-row="${i}" data-c="follow" value="${r.follow}" step="0.5" min="0" max="1">
          <button type="button" class="icon-button calc-row-del" data-row-del="${i}" aria-label="${escapeHtml(t('c_row_del'))} ${i + 1}" ${rows.length <= 1 ? 'disabled' : ''}><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-close.svg#icon-close"></use></svg></button>
        </div>`).join('')}
      </div>
      <button type="button" class="button button--sm" data-row-add>${escapeHtml(t('c_row_add'))}</button>`;
  }

  function groupsFor(id) {
    return {
      gearcd: [['c_grp_input', ['dp', 'n1', 'n2', 'extra']], ['c_gearcd_grpHole', ['hole']]],
      mech: [['c_grp_type', ['kind']], ['c_grp_motor', ['motor', 'motors', 'ratio', 'volts', 'limit', 'eff']], ['c_grp_load', ['mass', 'drumD', 'travel', 'stages', 'com', 'start', 'end']]],
      tip: [['c_tip_grpCom', ['source', 'parts', 'cadMass', 'cadH0', 'cadH1', 'cadX', 'ext', 'extMax']], ['c_tip_grpBase', ['wheelbase', 'track']], ['c_tip_grpDrive', ['motor', 'motors', 'ratio', 'wheelD', 'volts', 'limit', 'mu', 'eff', 'speedLoss']]],
      spring: [['c_grp_type', ['kind']], ['c_spring_grpArm', ['mass', 'com', 'minAng', 'maxAng', 'mountArm', 'mountAngle', 'baseX', 'baseY']], ['c_spring_grpGas', ['extLen', 'stroke', 'prog', 'force']], ['c_spring_grpElev', ['eMass', 'springLbf']]]
    }[id];
  }

  function render() {
    const id = cur;
    const defs = Object.fromEntries(DEFS[id].fields.map(x => [x[0], x]));
    const hidden = new Set(DEFS[id].show ? DEFS[id].show(vals[id]) : []);
    const groups = groupsFor(id).map(([title, keys]) => {
      const vis = keys.filter(k => !hidden.has(k));
      if (!vis.length) return '';
      return `<div class="card card--flush"><div class="card-head"><h2>${escapeHtml(t(title))}</h2></div>
        <div class="card-body"><div class="form-grid form-grid--2">${vis.map(k => fieldHtml(id, defs[k])).join('')}</div>
        ${title === 'c_grp_motor' && getRatio ? `<button type="button" class="button button--sm" data-act="fromRatio">${escapeHtml(t('c_fromRatio'))}</button>` : ''}</div></div>`;
    }).join('');
    root.innerHTML = `
      <section class="summary-strip summary-strip--3" id="calcTiles" aria-live="polite"></section>
      <div class="workbench calc-bench">
        <aside class="form-pane">
          <div class="pane-group">
            <div class="card card--flush">
              <div class="card-head"><h2>${escapeHtml(t('mbCardSaves'))}</h2><span class="tag num" id="calcSavesCount">0</span></div>
              <div class="card-body">
                <div class="mb-save-row">
                  <label class="visually-hidden" for="calcSaveName">${escapeHtml(t('mbSaveName'))}</label>
                  <input type="text" id="calcSaveName" maxlength="60" autocomplete="off" placeholder="${escapeHtml(t('c_saveNamePh'))}">
                  <button type="button" class="button button--primary" data-act="save">${escapeHtml(t('mbSave'))}</button>
                </div>
                <ul class="mb-save-list" id="calcSaveList"></ul>
                <div class="mb-save-tools">
                  <button type="button" class="button button--sm" data-act="reset">${escapeHtml(t('c_reset'))}</button>
                </div>
              </div>
            </div>
            ${groups}
          </div>
        </aside>
        <section class="calc-results" aria-label="${escapeHtml(t('c_results'))}">
          <div class="mb-warnings" id="calcWarn"></div>
          <div class="card card--flush" id="calcChartCard">
            <div class="card-head"><h2 id="calcChartTitle"></h2></div>
            <div class="card-body"><canvas class="calc-chart" id="calcChart" role="img"></canvas><p class="mb-note" id="calcChartNote"></p></div>
          </div>
          <div class="card card--flush" id="calcTableCard">
            <div class="card-head"><h2 id="calcTableTitle"></h2></div>
            <div class="card-body"><div class="mb-table-wrap" id="calcTable"></div></div>
          </div>
          <div class="card card--flush">
            <div class="card-head"><h2>${escapeHtml(t('c_method'))}</h2></div>
            <div class="card-body"><p class="mb-note">${escapeHtml(t(`c_${id}_method`))}</p>
              <ul class="calc-sources">${SOURCES[id].map(([n, u]) => `<li><a href="${u}" target="_blank" rel="noopener noreferrer">${escapeHtml(n)}</a></li>`).join('')}</ul></div>
          </div>
        </section>
      </div>`;
    renderSaves();
    compute();
  }

  // ---------------------------------------------------------------
  // 計算與輸出
  // ---------------------------------------------------------------
  function tiles(list) {
    document.getElementById('calcTiles').classList.toggle('summary-strip--3', list.length === 3);
    document.getElementById('calcTiles').innerHTML = list.map((x, i) => `
      <div class="stat stat-tile${i === 0 ? ' stat-tile--highlight' : ''}">
        <div class="stat-head"><span class="stat-label">${escapeHtml(x.label)}</span>${x.tag ? `<span class="${x.tagClass || 'tag'}">${escapeHtml(x.tag)}</span>` : ''}</div>
        <div class="stat-body"><span class="stat-value num">${escapeHtml(x.value)}</span><span class="stat-note num">${escapeHtml(x.note || '')}</span></div>
      </div>`).join('');
  }
  function warns(list) {
    document.getElementById('calcWarn').innerHTML = list.map(w => `<div class="callout callout--${w.level === 'danger' ? 'danger' : (w.level === 'ok' ? 'success' : 'warning')} mb-warn">${escapeHtml(w.text)}</div>`).join('');
  }
  function table(title, head, rows, hi = -1) {
    document.getElementById('calcTableCard').hidden = !rows.length;
    document.getElementById('calcTableTitle').textContent = title;
    document.getElementById('calcTable').innerHTML = `<table class="mb-table"><thead><tr>${head.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((r, i) => `<tr${i === hi ? ' class="calc-row-hi"' : ''}>${r.map(c => `<td class="num">${escapeHtml(String(c))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  let mechGen = 0;
  function compute() {
    const v = V();
    if (cur !== 'mech') mechGen++;
    const out = { gearcd: computeGear, mech: computeMech, tip: computeTip, spring: computeSpring }[cur](v);
    if (!out.async) chart(out.chart);
  }

  function computeGear(v) {
    const dp = +v.dp, ex = +v.extra;
    const w = [];
    if (!(v.n1 >= 6 && v.n2 >= 6)) {
      w.push({ level: 'danger', text: t('c_gearcd_badTeeth') });
      tiles([{ label: t('c_gearcd_cc'), value: '--' }]);
      warns(w); table('', [], []);
      return { chart: null };
    }
    const r = gearCenter(v.n1, v.n2, dp, ex);
    tiles([
      { label: t('c_gearcd_cc'), tag: 'C-C', value: `${f(r.withExtra * IN, 3)} mm`, note: `${f(r.withExtra, 4)}″ · ${t('c_gearcd_exact')} ${f(r.exact, 4)}″` },
      { label: t('c_gearcd_ratio'), value: `${f(v.n2 / v.n1, 3)} : 1`, note: `${v.n1}T → ${v.n2}T` },
      { label: t('c_gearcd_pd'), value: `${f(r.pd1 * IN, 2)} / ${f(r.pd2 * IN, 2)} mm`, note: `OD ${f(r.od1 * IN, 2)} / ${f(r.od2 * IN, 2)} mm` }
    ]);
    if (dp === 32 && ex > 0.002) w.push({ level: 'warning', text: t('c_gearcd_warn32') });
    warns(w);
    // 已知孔距 → 可用的齒數組合
    if (v.hole > 0) {
      const holeIn = v.hole / IN;
      const sumExact = 2 * dp * (holeIn - ex);
      const rows = [];
      [Math.floor(sumExact), Math.ceil(sumExact)].filter((s, i, a) => a.indexOf(s) === i && s >= 24).forEach(sum => {
        const err = ((sum / (2 * dp) + ex) - holeIn) * IN;
        for (let a = Math.max(8, Math.ceil(sum / 6)); a <= sum / 2; a++) {
          const b = sum - a;
          if (rows.length < 40) rows.push([`${a}T + ${b}T`, `${f(b / a, 3)} : 1`, `${err >= 0 ? '+' : ''}${f(err, 3)} mm`]);
        }
      });
      table(fmt(t('c_gearcd_holeTable'), { d: f(v.hole, 2), s: f(sumExact, 2) }), [t('c_gearcd_pair'), t('c_gearcd_ratio'), t('c_gearcd_err')], rows);
    } else {
      const rows = [];
      for (const n of [v.n1 - 2, v.n1 - 1, v.n1, v.n1 + 1, v.n1 + 2].filter(n => n >= 6)) {
        const q = gearCenter(n, v.n2, dp, ex);
        rows.push([`${n}T + ${v.n2}T`, `${f(v.n2 / n, 3)} : 1`, `${f(q.withExtra * IN, 3)} mm`, `${f(q.withExtra, 4)}″`]);
      }
      table(t('c_gearcd_nearTable'), [t('c_gearcd_pair'), t('c_gearcd_ratio'), 'C-C (mm)', 'C-C (in)'], rows, 2);
    }
    return {
      chart: {
        title: t('c_gearcd_chart'),
        draw: (g, W, H, col) => {
          const s = Math.min((W - 40) / ((r.od1 + r.od2) * 1.05), (H - 30) / (Math.max(r.od1, r.od2) * 1.1));
          const cx1 = 20 + (r.od1 / 2) * s, cy = H / 2;
          const cx2 = cx1 + r.withExtra * s;
          [[cx1, r.pd1, r.od1, v.n1], [cx2, r.pd2, r.od2, v.n2]].forEach(([cx, pd, od, n]) => {
            g.strokeStyle = col.muted; g.setLineDash([4, 4]); g.beginPath(); g.arc(cx, cy, (pd / 2) * s, 0, Math.PI * 2); g.stroke();
            g.setLineDash([]); g.strokeStyle = col.text; g.beginPath(); g.arc(cx, cy, (od / 2) * s, 0, Math.PI * 2); g.stroke();
            g.fillStyle = col.text; g.fillText(`${n}T`, cx - 10, cy - (od / 2) * s - 6);
          });
          g.strokeStyle = col.primary; g.lineWidth = 2; g.beginPath(); g.moveTo(cx1, cy); g.lineTo(cx2, cy); g.stroke(); g.lineWidth = 1;
          g.fillStyle = col.primary; g.fillText(`${f(r.withExtra * IN, 3)} mm`, (cx1 + cx2) / 2 - 30, cy - 8);
        }
      }
    };
  }

  function mechParams(v) {
    return { motor: v.motor, motors: Math.max(1, v.motors), ratio: Math.max(0.01, v.ratio), volts: v.volts, limit: v.limit, eff: v.eff, mass: v.mass, drumD: v.drumD, travel: v.travel, stages: +v.stages, com: v.com, start: v.start, end: v.end };
  }
  function computeMech(v) {
    const p = mechParams(v);
    const arm = v.kind === 'arm';
    const sim = arm ? simArm : simElevator;
    const r = sim(p);
    const w = [];
    const per = t('c_perMotor');
    if (arm) {
      tiles([
        { label: t('c_mech_time'), tag: 'ARM', value: r.reached ? `${f(r.time, 2)} s` : (r.timeout ? t('c_mech_tooSlow') : t('c_cant')), note: `${f(Math.abs(p.end - p.start), 0)}° · ${f((r.wMax * 60) / (2 * Math.PI), 0)} rpm max` },
        { label: t('c_mech_hold'), value: `${f(r.holdI, 1)} A ${per}`, note: `${t('c_mech_gMax')} ${f(r.gMax, 1)} N·m` },
        { label: t('c_mech_margin'), value: `${f(r.stallTorque / Math.max(r.gMax, 1e-9), 2)}×`, note: `${t('c_mech_stall')} ${f(r.stallTorque, 1)} N·m` }
      ]);
      if (!r.reached) w.push({ level: 'danger', text: t(r.timeout ? 'c_mech_slowWarn' : 'c_mech_cantArm') });
    } else {
      tiles([
        { label: t('c_mech_time'), tag: 'ELEV', value: r.reached ? `${f(r.time, 2)} s` : (r.timeout ? t('c_mech_tooSlow') : t('c_cant')), note: `${f(p.travel, 0)} mm · ${f(r.vMax, 2)} m/s max` },
        { label: t('c_mech_hold'), value: `${f(r.holdI, 1)} A ${per}`, note: `${t('c_mech_free')} ${f(r.vFree, 2)} m/s` },
        { label: t('c_mech_margin'), value: `${f(r.stallKg / Math.max(p.mass, 1e-9), 2)}×`, note: `${t('c_mech_maxLoad')} ${f(r.stallKg, 1)} kg` }
      ]);
      if (!r.reached) w.push({ level: 'danger', text: t(r.timeout ? 'c_mech_slowWarn' : 'c_mech_cantElev') });
    }
    if (arm && p.start === p.end) w.push({ level: 'warning', text: t('c_mech_sameAngle') });
    if (r.reached) w.push({ level: 'ok', text: t('c_mech_timeNote') });
    if (r.holdI > 40) w.push({ level: 'warning', text: fmt(t('c_mech_hotHold'), { a: f(r.holdI, 0) }) });
    // 齒比掃描：找最快的齒比。要跑兩百多次模擬，分批在背景做，避免卡住輸入。
    const base = p.ratio;
    const gen = ++mechGen;
    warns(w.concat([{ level: 'ok', text: t('c_mech_sweeping') }]));
    table('', [], [], -1);
    const lo0 = 1, hi0 = 400;
    const jobs = [];
    let best = null;
    const sweep = [], rows = [];
    // 第一段：很寬的範圍（1:1 ～ 400:1，對數）找最快齒比
    for (let i = 0; i <= 120; i++) jobs.push(() => {
      const g = lo0 * Math.pow(hi0 / lo0, i / 120);
      const q = sim({ ...p, ratio: g });
      if (q.reached && (!best || q.time < best.time)) best = { g, time: q.time };
    });
    // 第二段：在最快附近細找
    for (let i = -20; i <= 20; i++) jobs.push(() => {
      if (!best) return;
      const g = (best.g0 || (best.g0 = best.g)) * Math.pow(1.06, i / 10);
      const q = sim({ ...p, ratio: g });
      if (q.reached && q.time < best.time) best = { g, time: q.time, g0: best.g0 };
    });
    // 第三段：畫曲線＋表格
    let lo = 1, hi = 1;
    jobs.push(() => {
      lo = Math.max(1, Math.min(base / 3, best ? best.g / 1.5 : base / 3));
      hi = Math.max(base * 3, best ? best.g * 1.5 : base * 3);
    });
    for (let i = 0; i <= 60; i++) jobs.push(() => {
      const g = lo * Math.pow(hi / lo, i / 60);
      const q = sim({ ...p, ratio: g });
      sweep.push([g, q.reached ? q.time : NaN]);
    });
    [base / 2, base / 1.5, base / 1.25, base, base * 1.25, base * 1.5, base * 2].forEach(g => jobs.push(() => {
      const q = sim({ ...p, ratio: g });
      rows.push([`${f(g, 2)} : 1`, q.reached ? `${f(q.time, 2)} s` : (q.timeout ? t('c_mech_tooSlow') : t('c_cant')), `${f(q.holdI, 1)} A`, arm ? `${f(q.stallTorque / Math.max(q.gMax, 1e-9), 2)}×` : `${f(q.stallKg / Math.max(p.mass, 1e-9), 2)}×`]);
    }));
    const finish = () => {
      if (best) w.push({ level: 'ok', text: fmt(t('c_mech_best'), { g: f(best.g, 2), s: f(best.time, 2) }) });
      warns(w);
      table(t('c_mech_ratioTable'), [t('c_mech_ratio'), t('c_mech_time'), t('c_mech_hold'), t('c_mech_margin')], rows, 3);
      chart({
        title: t('c_mech_chart'), xLabel: t('c_mech_ratio'), yLabel: 's',
        series: [{ pts: sweep.filter(x => Number.isFinite(x[1])), color: 'primary' }],
        marks: [{ x: base, label: `${f(base, 2)}:1` }].concat(best ? [{ x: best.g, label: `best ${f(best.g, 2)}:1`, color: 'success' }] : [])
      });
    };
    let k = 0;
    const step = () => {
      if (gen !== mechGen || cur !== 'mech' || root.hidden) return; // 輸入又改了或離開頁面：放棄這一輪
      const t0 = performance.now();
      while (k < jobs.length && performance.now() - t0 < 12) jobs[k++]();
      if (k < jobs.length) setTimeout(step, 0); else finish();
    };
    setTimeout(step, 0);
    return { chart: null, async: true };
  }

  function comFor(v, ext) {
    if (v.source === 'cad') {
      const u = v.extMax > 0 ? Math.max(0, Math.min(1, ext / v.extMax)) : 0;
      return { M: v.cadMass, h: v.cadH0 + (v.cadH1 - v.cadH0) * u, x: v.cadX };
    }
    return comAt(v.parts, ext);
  }
  function computeTip(v) {
    const c = comFor(v, v.ext);
    // 重心或質量無效（例如高度 0、總質量 0）時不給「安全」結論，直接請使用者修正輸入
    if (!(c.M > 0) || !(c.h > 0) || !(v.wheelbase > 0) || !(v.track > 0) || Math.abs(c.x) >= v.wheelbase / 2) {
      tiles([{ label: t('c_tip_aTip'), tag: '!', tagClass: 'badge badge--danger', value: '—', note: t('c_tip_badInput') }]);
      warns([{ level: 'danger', text: t('c_tip_badInput') }]);
      table('', [], [], -1);
      return { chart: null };
    }
    const lim = tipLimits(c.h, c.x, v.wheelbase, v.track);
    const dt = drivetrain({ motor: v.motor, motors: Math.max(1, v.motors), ratio: Math.max(0.1, v.ratio), wheelD: v.wheelD, volts: v.volts, limit: v.limit, mu: v.mu, eff: v.eff, speedLoss: v.speedLoss, mass: Math.max(c.M, 1) });
    const aTip = Math.min(lim.brake, lim.accel);
    const aSafe = aTip * 0.9;
    // 主要情境：搖桿推到底到最高速後放開 → 指令 0 V。煞車模式下反電動勢產生煞車電流；滑行模式只剩滾動阻力
    const aRelease = dt.aBrake;
    const worstDrive = Math.max(aRelease, dt.aStart);
    const safe = worstDrive < aTip;
    const vs = dt.voltsFor(aSafe);
    tiles([
      { label: t('c_tip_aTip'), tag: safe ? 'OK' : '!', tagClass: safe ? 'badge badge--success' : 'badge badge--danger', value: `${f(aTip, 2)} m/s²`, note: `${f(aTip / G, 2)} g · ${t('c_tip_side')} ${f(lim.side, 1)}` },
      { label: t('c_tip_com'), value: `${f(c.h, 0)} mm`, note: `${f(c.M, 1)} kg · x ${f(c.x, 0)} mm` },
      { label: t('c_tip_release'), tag: aRelease < aTip ? 'OK' : '!', tagClass: aRelease < aTip ? 'badge badge--success' : 'badge badge--danger', value: `${f(aRelease, 2)} m/s²`, note: fmt(t('c_tip_releaseNote'), { v: f(dt.vTop, 2), r: f(dt.aReverse, 1) }) },
      { label: t('c_tip_vRamp'), tag: 'V', value: aRelease < aSafe ? t('c_tip_vRampNone') : `${f(vs.rampVps, 1)} V/s`, note: aRelease < aSafe ? fmt(t('c_tip_vRampOkNote'), { s: f(Math.min(vs.start, v.volts), 1) }) : fmt(t('c_tip_vRampNote'), { V: f(v.volts, 1), p: f(vs.rampSec, 2), s: f(Math.min(vs.start, v.volts), 1) }) }
    ]);
    const w = [];
    if (dt.muG < aTip) w.push({ level: 'ok', text: fmt(t('c_tip_slipFirst'), { mu: f(dt.muG, 2), a: f(aTip, 2) }) });
    if (aRelease >= aTip) {
      w.push({ level: 'danger', text: fmt(t('c_tip_releaseUnsafe'), { b: f(aRelease, 2), a: f(aTip, 2) }) });
      w.push({ level: 'warning', text: fmt(t('c_tip_fixRamp'), { r: f(vs.rampVps, 1), V: f(v.volts, 1), p: f(vs.rampSec, 2), c: f(vs.ctreSec, 2), n: f(vs.revSec, 2) }) + (vs.ctreSec > 1 ? ' ' + t('c_tip_ctreMax') : '') });
      w.push({ level: 'warning', text: fmt(t('c_tip_fixLimit'), { i: f(dt.limitFor(aSafe), 0) }) });
      w.push({ level: 'warning', text: fmt(t('c_tip_fixSlew'), { s: f(aSafe / Math.max(dt.vTop, 0.1), 2), a: f(aSafe, 2) }) });
      w.push({ level: 'warning', text: t('c_tip_fixCoast') });
    } else {
      w.push({ level: 'ok', text: fmt(t('c_tip_releaseSafe'), { b: f(aRelease, 2), a: f(aTip, 2) }) });
    }
    if (dt.aStart >= aTip) w.push({ level: 'warning', text: fmt(t('c_tip_startUnsafe'), { s: f(dt.aStart, 2), a: f(aTip, 2), v: f(Math.min(vs.start, v.volts), 1) }) });
    // 次要：全速反打
    if (dt.aReverse >= aTip) {
      w.push({ level: 'warning', text: vs.reverse > 0
        ? fmt(t('c_tip_reverseNote'), { r: f(dt.aReverse, 2), v: f(Math.min(vs.reverse, v.volts), 1) })
        : fmt(t('c_tip_reverseNoteNone'), { r: f(dt.aReverse, 2) }) });
    }
    warns(w);
    // 馬達 × 齒比 × 電壓 比較表
    const rows = [];
    const ratios = [Math.max(0.5, v.ratio * 0.8), v.ratio, v.ratio * 1.25];
    let hi = -1;
    MOTORS.filter(m => ['kx60', 'kx60foc', 'kx44', 'vortex', 'neo', 'falcon'].includes(m.id)).forEach(m => {
      ratios.forEach(g => {
        [v.volts].forEach(volts => {
          const d = drivetrain({ motor: m.id, motors: Math.max(1, v.motors), ratio: g, wheelD: v.wheelD, volts, limit: v.limit, mu: v.mu, eff: v.eff, speedLoss: v.speedLoss, mass: Math.max(c.M, 1) });
          const ok = Math.max(d.aBrake, d.aStart) < aTip;
          if (m.id === v.motor && g === v.ratio) hi = rows.length;
          const dv = d.voltsFor(aTip * 0.9);
          const vcell = d.aBrake < aTip * 0.9 ? '—' : `${f(dv.rampVps, 1)} V/s`;
          rows.push([m.name, `${f(g, 2)} : 1`, `${f(d.vTop, 2)} m/s`, `${f(d.aBrake, 2)}`, vcell, ok ? t('c_tip_ok') : fmt(t('c_tip_needLimit'), { i: f(d.limitFor(aTip * 0.9), 0) })]);
        });
      });
    });
    table(fmt(t('c_tip_table'), { v: f(v.volts, 1), l: v.limit > 0 ? `${f(v.limit, 0)} A` : t('c_none') }), [t('c_tip_motor'), t('c_mech_ratio'), t('c_tip_vTop'), t('c_tip_decel'), t('c_tip_vCol'), t('c_tip_verdict')], rows, hi);
    // 伸出量 → 翻倒門檻曲線
    const pts = [];
    const maxE = Math.max(v.extMax, v.ext, 1);
    for (let i = 0; i <= 40; i++) {
      const e = (maxE * i) / 40;
      const cc = comFor(v, e);
      const l = tipLimits(cc.h, cc.x, v.wheelbase, v.track);
      pts.push([e, Math.min(l.brake, l.accel)]);
    }
    return {
      chart: {
        title: t('c_tip_chart'), xLabel: t('c_tip_extAxis'), yLabel: 'm/s²',
        series: [{ pts, color: 'primary' }],
        hlines: [{ y: dt.aBrake, label: t('c_tip_driveLine'), color: 'danger' }, { y: dt.muG, label: 'μg', color: 'muted' }],
        marks: [{ x: v.ext, label: `${f(v.ext, 0)} mm` }]
      }
    };
  }

  function computeSpring(v) {
    const w = [];
    if (v.kind === 'elevator') {
      const need = v.eMass * G;
      const each = v.springLbf * LBF;
      const n = each > 0 ? Math.max(1, Math.round(need / each)) : 0;
      const residual = need - n * each;
      tiles([
        { label: t('c_spring_need'), tag: 'CF', value: `${f(need / LBF, 1)} lbf`, note: `${f(need, 0)} N` },
        { label: t('c_spring_count'), value: `${n}`, note: `${f(v.springLbf, 1)} lbf ${t('c_spring_each')}` },
        { label: t('c_spring_residual'), value: `${residual >= 0 ? '+' : ''}${f(residual / LBF, 1)} lbf`, note: residual >= 0 ? t('c_spring_down') : t('c_spring_up') }
      ]);
      const rows = [];
      for (let k = Math.max(1, n - 2); k <= n + 2; k++) {
        const rr = need - k * each;
        rows.push([String(k), `${f(k * v.springLbf, 1)} lbf`, `${rr >= 0 ? '+' : ''}${f(rr / LBF, 1)} lbf`, `${f(Math.abs(rr) / need * 100, 0)}%`]);
      }
      w.push({ level: 'ok', text: t('c_spring_elevNote') });
      warns(w);
      table(t('c_spring_countTable'), [t('c_spring_count'), t('c_spring_total'), t('c_spring_residual'), t('c_spring_pct')], rows, Math.min(2, n - 1));
      return { chart: null };
    }
    if (!(v.stroke < v.extLen) || v.minAng === v.maxAng) {
      const msg = t(v.minAng === v.maxAng ? 'c_spring_badAngles' : 'c_spring_badStroke');
      tiles([{ label: t('c_spring_best'), tag: '!', tagClass: 'badge badge--danger', value: '—', note: msg }]);
      warns([{ level: 'danger', text: msg }]);
      table('', [], [], -1);
      return { chart: null };
    }
    const r = armSpring(v, v.force);
    tiles([
      { label: t('c_spring_best'), tag: 'GAS', value: `${f(r.best, 0)} N`, note: `${f(r.best / LBF, 1)} lbf · ${t('c_spring_using')} ${f(r.use, 0)} N` },
      { label: t('c_spring_netMax'), value: `${f(r.netMax, 2)} N·m`, note: `${t('c_spring_noSpring')} ${f(r.gMax, 2)} N·m` },
      { label: t('c_spring_len'), value: `${f(r.lMin * 1000, 0)}–${f(r.lMax * 1000, 0)} mm`, note: `${t('c_spring_allowed')} ${f(v.extLen - v.stroke, 0)}–${f(v.extLen, 0)} mm` }
    ]);
    if (!r.lOk) w.push({ level: 'danger', text: t('c_spring_lenBad') });
    w.push({ level: 'ok', text: fmt(t('c_spring_reduce'), { p: f((1 - r.netMax / Math.max(r.gMax, 1e-9)) * 100, 0) }) });
    warns(w);
    const rows = r.pts.filter((_, i) => i % 40 === 0).map(q => [`${f(q.deg, 0)}°`, f(-q.tg, 2), f(q.ts, 2), f(q.net, 2), `${f(q.l * 1000, 0)} mm`]);
    table(t('c_spring_angleTable'), [t('c_spring_angle'), t('c_spring_tg'), t('c_spring_ts'), t('c_spring_net'), t('c_spring_lenCol')], rows);
    return {
      chart: {
        title: t('c_spring_chart'), xLabel: t('c_spring_angle'), yLabel: 'N·m',
        series: [
          { pts: r.pts.map(q => [q.deg, q.tg]), color: 'muted', label: t('c_spring_tgLine') },
          { pts: r.pts.map(q => [q.deg, q.ts]), color: 'success', label: t('c_spring_tsLine') },
          { pts: r.pts.map(q => [q.deg, q.net]), color: 'primary', label: t('c_spring_netLine') }
        ],
        hlines: [{ y: 0, label: '', color: 'muted' }]
      }
    };
  }

  // ---------------------------------------------------------------
  // 簡單折線圖（canvas）
  // ---------------------------------------------------------------
  function cssColor(name) {
    const p = document.createElement('span');
    p.style.color = `var(${name})`; p.hidden = true; root.appendChild(p);
    const c = getComputedStyle(p).color; p.remove(); return c;
  }
  let lastSpec = null;
  function chart(spec) {
    lastSpec = spec;
    const card = document.getElementById('calcChartCard');
    card.hidden = !spec;
    if (!spec) return;
    document.getElementById('calcChartTitle').textContent = spec.title;
    const cv = document.getElementById('calcChart');
    cv.setAttribute('aria-label', spec.title);
    if (!cv._ro && window.ResizeObserver) {
      // 版面穩定後寬度會變，要重畫，不然圖會被拉成橢圓
      cv._ro = new ResizeObserver(() => {
        const dpr = window.devicePixelRatio || 1;
        if (lastSpec && cv.isConnected && Math.abs(cv.width - Math.round(cv.clientWidth * dpr)) > 1) chart(lastSpec);
      });
      cv._ro.observe(cv);
    }
    const W = cv.clientWidth || 600, H = cv.clientHeight || 280, dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const col = {
      text: cssColor('--color-text'), muted: cssColor('--color-text-muted'), primary: cssColor('--color-primary-text'),
      success: cssColor('--color-success'), danger: cssColor('--color-danger'), grid: cssColor('--color-border-soft')
    };
    g.clearRect(0, 0, W, H);
    g.font = `12px ${getComputedStyle(document.documentElement).getPropertyValue('--font-family') || 'sans-serif'}`;
    if (spec.draw) { spec.draw(g, W, H, col); document.getElementById('calcChartNote').textContent = ''; return; }
    const all = spec.series.flatMap(s => s.pts);
    if (!all.length) { g.fillStyle = col.muted; g.fillText(t('c_noData'), 20, 30); return; }
    let x0 = Math.min(...all.map(p => p[0])), x1 = Math.max(...all.map(p => p[0]));
    let y0 = Math.min(...all.map(p => p[1]), ...(spec.hlines || []).map(h => h.y)), y1 = Math.max(...all.map(p => p[1]), ...(spec.hlines || []).map(h => h.y));
    if (x1 - x0 < 1e-9) { x0 -= 1; x1 += 1; }
    if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
    const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
    const L = 48, R = 16, T = 26, B = 34;
    const X = x => L + ((x - x0) / (x1 - x0)) * (W - L - R);
    const Y = y => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
    g.strokeStyle = col.grid; g.fillStyle = col.muted; g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const yy = y0 + ((y1 - y0) * i) / 4;
      g.beginPath(); g.moveTo(L, Y(yy)); g.lineTo(W - R, Y(yy)); g.stroke();
      g.fillText(yy.toFixed(Math.abs(y1 - y0) < 10 ? 1 : 0), 4, Y(yy) + 4);
      const xx = x0 + ((x1 - x0) * i) / 4;
      g.fillText(xx.toFixed(Math.abs(x1 - x0) < 10 ? 1 : 0), X(xx) - 10, H - B + 16);
    }
    g.fillText(`${spec.xLabel || ''}`, W - R - 120, H - 4);
    g.fillText(`${spec.yLabel || ''}`, 4, 12);
    (spec.hlines || []).forEach(h => {
      g.strokeStyle = col[h.color] || col.muted; g.setLineDash([5, 4]);
      g.beginPath(); g.moveTo(L, Y(h.y)); g.lineTo(W - R, Y(h.y)); g.stroke(); g.setLineDash([]);
      if (h.label) { g.fillStyle = col[h.color] || col.muted; g.fillText(h.label, W - R - g.measureText(h.label).width - 4, Y(h.y) - 4); }
    });
    spec.series.forEach(s => {
      g.strokeStyle = col[s.color] || col.primary; g.lineWidth = s.color === 'primary' ? 2.5 : 1.8;
      g.beginPath();
      s.pts.forEach((p, i) => (i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))));
      g.stroke();
    });
    g.lineWidth = 1;
    (spec.marks || []).forEach(m => {
      if (m.x < x0 || m.x > x1) return;
      g.strokeStyle = col[m.color] || col.text; g.setLineDash([2, 3]);
      g.beginPath(); g.moveTo(X(m.x), T); g.lineTo(X(m.x), H - B); g.stroke(); g.setLineDash([]);
      g.fillStyle = col[m.color] || col.text; g.fillText(m.label, Math.min(X(m.x) + 4, W - 90), T + 12);
    });
    const legend = spec.series.filter(s => s.label);
    document.getElementById('calcChartNote').textContent = legend.map(s => s.label).join(' · ');
  }

  // ---------------------------------------------------------------
  // 事件
  // ---------------------------------------------------------------
  let timer = 0;
  function changed(rerender) {
    save(cur);
    if (rerender) { const y = root.querySelector('.form-pane')?.scrollTop || 0; render(); const fp = root.querySelector('.form-pane'); if (fp) fp.scrollTop = y; return; }
    clearTimeout(timer);
    timer = setTimeout(compute, 80);
  }
  function markInvalid(el, bad) {
    if (bad) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
    el.closest('.input-wrap')?.classList.toggle('is-invalid', bad);
  }
  root.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.row !== undefined) {
      const r = vals[cur].parts[+el.dataset.row];
      if (!r) return;
      if (el.dataset.c === 'name') r.name = el.value.slice(0, 40);
      else {
        const n = parseFloat(el.value), ok = inRange(el.dataset.c, n, ROW_RANGES);
        markInvalid(el, !ok);
        if (!ok) return;
        r[el.dataset.c] = n;
      }
      changed(false);
      return;
    }
    const k = el.dataset.k;
    if (!k || el.tagName !== 'INPUT') return;
    const n = parseFloat(el.value);
    const def = DEFS[cur].fields.find(x => x[0] === k);
    const ok = inRange(k, n) && !(def && def[1] === 'int' && !Number.isInteger(n));
    markInvalid(el, !ok);
    if (!ok) return;
    vals[cur][k] = n;
    changed(false);
  });
  root.addEventListener('change', e => {
    const el = e.target;
    const k = el.dataset.k;
    if (!k || el.tagName !== 'SELECT') return;
    vals[cur][k] = el.value;
    changed(true);
    const again = document.getElementById(`cf_${cur}_${k}`);
    if (again) again.focus();
  });
  root.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.rowAdd !== undefined) { vals[cur].parts.push({ name: '', mass: 1, h: 300, x: 0, follow: 0 }); changed(true); return; }
    if (b.dataset.rowDel !== undefined) { vals[cur].parts.splice(+b.dataset.rowDel, 1); changed(true); return; }
    if (b.dataset.saveLoad) { const s = savesList().find(x => x.id === b.dataset.saveLoad); if (s) { vals[cur] = sanitize(cur, s.v); changed(true); toast(fmt(t('mbSaveLoaded'), { name: s.name })); } return; }
    if (b.dataset.saveCode) { const s = savesList().find(x => x.id === b.dataset.saveCode); if (s) copyCode(s.v); return; }
    if (b.dataset.saveDel) { writeSaves(savesList().filter(x => x.id !== b.dataset.saveDel)); renderSaves(); return; }
    const act = b.dataset.act;
    if (act === 'save') saveCurrent();
    else if (act === 'code') copyCode(vals[cur]);
    else if (act === 'paste') pasteCode && pasteCode();
    else if (act === 'reset') { vals[cur] = defaults(cur); changed(true); }
    else if (act === 'fromRatio') {
      const g = getRatio && getRatio();
      if (!g) { toast(t('c_noRatio')); return; }
      vals[cur].ratio = +g.toFixed(3);
      changed(true);
      toast(fmt(t('c_ratioIn'), { g: f(g, 2) }));
    }
  });
  window.addEventListener('resize', () => { if (cur && !root.hidden) compute(); });

  async function copyCode(v) {
    const code = await encodeCode('C', { c: cur, v });
    showCodeDialog(code, t, toast);
  }

  // 儲存的配置（每個工具各自一份）
  function savesList() { try { const a = JSON.parse(localStorage.getItem(savesKey(cur))); return Array.isArray(a) ? a.filter(x => x && x.id && x.v) : []; } catch (_) { return []; } }
  function writeSaves(a) { try { localStorage.setItem(savesKey(cur), JSON.stringify(a)); return true; } catch (_) { toast(t('mbSaveFailed')); return false; } }
  function saveCurrent() {
    const inp = document.getElementById('calcSaveName');
    const name = inp.value.trim() || `${t('nav_' + cur)} ${new Date().toLocaleDateString()}`;
    const list = savesList();
    const same = list.find(x => x.name === name);
    const entry = { id: same ? same.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, savedAt: Date.now(), v: JSON.parse(JSON.stringify(vals[cur])) };
    if (!writeSaves(same ? list.map(x => (x.id === same.id ? entry : x)) : [...list, entry])) return;
    inp.value = '';
    renderSaves();
    toast(fmt(t(same ? 'mbSaveUpdated' : 'mbSaveDone'), { name }));
  }
  function renderSaves() {
    const list = savesList().sort((a, b) => b.savedAt - a.savedAt);
    document.getElementById('calcSavesCount').textContent = String(list.length);
    document.getElementById('calcSaveList').innerHTML = list.length ? list.map(x => `<li class="mb-save-item">
        <span class="mb-save-name" title="${escapeHtml(x.name)}">${escapeHtml(x.name)}</span>
        <span class="mb-save-meta num">${escapeHtml(new Date(x.savedAt).toLocaleDateString())}</span>
        <button type="button" class="button button--sm" data-save-load="${escapeHtml(x.id)}">${escapeHtml(t('mbSaveLoad'))}</button>
        <button type="button" class="icon-button" data-save-code="${escapeHtml(x.id)}" aria-label="${escapeHtml(fmt(t('mbSaveCodeAria'), { name: x.name }))}"><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-clipboard.svg#icon-clipboard"></use></svg></button>
        <button type="button" class="icon-button" data-save-del="${escapeHtml(x.id)}" aria-label="${escapeHtml(fmt(t('mbSaveDeleteAria'), { name: x.name }))}"><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-close.svg#icon-close"></use></svg></button>
      </li>`).join('') : `<li class="mb-note mb-save-empty">${escapeHtml(t('c_saveEmpty'))}</li>`;
  }

  return {
    activate(id) {
      cur = id;
      if (!vals[id]) vals[id] = load(id);
      root.hidden = false;
      render();
    },
    deactivate() { clearTimeout(timer); root.hidden = true; cur = ''; },
    refresh() { if (cur && !root.hidden) render(); },
    // 分享代碼載入：{ c: 工具 id, v: 輸入值 }
    applyShared(d) {
      if (!d || !CALC_IDS.includes(d.c)) return null;
      vals[d.c] = sanitize(d.c, d.v);
      save(d.c);
      return d.c;
    },
    current() { return cur; },
    shareCode() { if (cur) copyCode(vals[cur]); }
  };
}

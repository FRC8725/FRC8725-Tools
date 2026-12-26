/** 皮帶計算與鏈條計算的頁面。兩個工具共用同一份配置，只差傳動件種類（family）。 */
import { escapeHtml, icon, qs } from '../../ui/dom.js';
import { statCard, selectField, badge } from '../../ui/components.js';
import { toast, toastError } from '../../ui/toast.js';
import { createHistory } from '../../core/history.js';
import { readJson, writeJson } from '../../core/storage.js';
import { mountSaves } from '../../core/saves.js';
import { shareCode, toastBadCode } from '../../core/share-ui.js';
import { exportPng, datedName } from '../../core/export-png.js';
import { setHtml, repaint, markInvalid, option, numberField, pickField, notices, bindTabs, panelHtml, tabCount } from '../../core/view.js';
import { createEngine, isDanger, hasTip } from './engine.js';
import { physicalRadius } from './geometry.js';
import { PRESETS, MAX_WHEELS, COORD_MAX, BELT_TYPES, CHAIN_TYPES, AXES, isChainType, normalize, presetState, validSetup, sharePayload, clone, specOf } from './model.js';
import { createDriveCanvas } from './canvas.js';
import { createRunner } from '../../core/background.js';
import { driveText, warningText } from './words.js';
import { driveReport } from './report.js';
import './text.js';

const STATE_KEY = 'frc8725.tools.multiBelt';
const SAVES_KEY = 'frc8725.tools.beltSaves';
const MM_PER_IN = 25.4;
const TYPE_TEXT = { single: 'mbBeltSingle', double: 'mbBeltDouble', chain25: 'mbChain25', chain35: 'mbChain35' };
const PRESET_TEXT = { two: 'mbPresetTwo', basic: 'mbPresetBasic', multi: 'mbPresetMulti', serp: 'mbPresetSerp' };
const SOURCES = [
  ['Autodesk Inventor · Synchronous Belt Length Calculation', 'https://help.autodesk.com/cloudhelp/2026/ENU/Inventor-Help/files/GUID-2BA82DFF-B8A6-4021-832D-0DF0D6BB2298.htm'],
  ['Wikipedia · Belt problem', 'https://en.wikipedia.org/wiki/Belt_problem'],
  ['Chief Delphi · Serpentine timing belt sizing', 'https://www.chiefdelphi.com/t/how-do-i-calculate-belt-size-for-serpentine-timing-belt/505734'],
  ['MISUMI · HTD 5M belt dimensions', 'https://vn.misumi-ec.com/vona2/detail/110310527489/'],
  ['Gates · Synchronous belt design manual (teeth in mesh)', 'https://www.uzimex.cz/soubory/20070621_gates_synchronizacni_remeny_en.pdf'],
];

// 換頁、換語言都不該遺失配置與上一步，所以放在模組層
let engine = null;
let history = null;
let tab = 'setup';
let restored = null; // 目前頁面登記的「還原後重畫」
const lastType = { belt: 'single', chain: 'chain25' };
const placed = new WeakSet(); // 使用者親手放的輪子（拖曳或輸入座標），一鍵修復第一輪先不動
let fixNote = null;

function openSession() {
  if (engine) return;
  const saved = readJson(STATE_KEY);
  const usable = saved && Array.isArray(saved.wheels) && saved.wheels.length >= 2 ? normalize(saved) : null;
  engine = createEngine(usable?.wheels.length >= 2 ? usable : presetState('two', 'single'));
  engine.update();
  history = createHistory({
    snapshot: () => JSON.stringify(engine.state),
    restore: (snap) => { engine.setState(normalize(JSON.parse(snap))); engine.update(); restored?.(); },
    onChange: () => restored?.historyChanged(),
  });
}

export function mountDrive(body, { signal, shared, onHistory, family }) {
  openSession();
  if (isChainType(engine.state.beltType) !== (family === 'chain')) {
    lastType[family === 'chain' ? 'belt' : 'chain'] = engine.state.beltType;
    engine.state.beltType = lastType[family];
    engine.forgetOrder();
  }
  let sharedOk = true;
  if (shared) {
    sharedOk = validSetup(shared);
    if (sharedOk) engine.setState(normalize(clone(shared)));
  }
  engine.update();
  history.now();

  const w = driveText(family === 'chain');
  const e = (key, vars) => escapeHtml(w(key, vars));
  const workerUrl = new URL('./worker.js', import.meta.url);
  const locusRunner = createRunner(workerUrl);
  const fixRunner = createRunner(workerUrl);
  let selected = -1;
  let expanded = -1;
  let allOpen = false;
  let locus = { key: '', lines: [] };
  let locusTimer = 0;
  let wheelsHtml = '';

  const S = () => engine.state;
  const T = () => engine.state.target;
  const K = () => engine.state.tension;
  const unit = () => w('mbBeltUnit');
  const toUnit = (mm) => (S().unit === 'in' ? +(mm / MM_PER_IN).toFixed(4) : +(+mm).toFixed(2));
  const fromUnit = (value) => (S().unit === 'in' ? value * MM_PER_IN : value);
  const length = (mm) => (S().unit === 'in' ? `${(mm / MM_PER_IN).toFixed(3)} in` : `${mm.toFixed(2)} mm`);
  const signed = (mm) => (mm > 0 ? '+' : '') + length(mm);
  const wheelSize = (x) => (x.kind === 'pulley' ? `${x.teeth}T` : `Ø${x.od}`);

  /* ---------- 版面 ---------- */
  body.innerHTML = `
    <div class="x-bench">
      ${panelHtml([{ id: 'setup', label: w('tabSetup') }, { id: 'result', label: w('tabResult') }, { id: 'saves', label: w('mbCardSaves') }], w('panelLabel'))}
      <div class="x-stage">
        <div class="grid grid--stats x-stats" data-stats aria-live="polite"></div>
        <section class="card card--flush x-board" aria-label="${e('mbCanvasAria')}">
          <div class="x-board-bar">
            <div class="row">
              <button class="button button--sm button--ghost" type="button" data-act="fit">${icon('icon-expand')}${e('mbFit')}</button>
              <button class="button button--sm button--ghost" type="button" data-act="export">${icon('icon-download')}${e('mbExportPng')}</button>
            </div>
            <div class="row" data-fix-bar></div>
          </div>
          <div class="x-board-error" role="alert" data-error hidden></div>
          <canvas class="x-canvas" tabindex="0" role="img" aria-label="${e('mbCanvasAria')}"></canvas>
          <div class="x-board-foot"><span>${e('mbCanvasHint')}</span><span class="x-legend"><i data-swatch="wheel"></i>${e('mbLegendPulley')}<i data-swatch="idler"></i>${e('mbLegendIdler')}<i data-swatch="belt"></i>${e('mbLegendBelt')}</span></div>
        </section>
      </div>
    </div>`;
  const panel = qs('.x-panel', body);
  const pane = (id) => qs(`[data-pane="${id}"]`, panel);
  const setupPane = pane('setup');
  const resultPane = pane('result');
  setupPane.innerHTML = '<div data-form></div>';
  const form = qs('[data-form]', setupPane);

  const saves = mountSaves(pane('saves'), {
    storageKey: SAVES_KEY,
    signal,
    valid: (entry) => validSetup(entry.state),
    capture: () => ({ summary: saveSummary(), state: clone(S()) }),
    defaultName: () => { const s = saveSummary(); return w('mbSaveDefaultName', { n: s.wheels, z: s.teeth || '?' }); },
    meta: saveMeta,
    onLoad: (entry) => load(normalize(clone(entry.state))),
    onShare: (entry) => shareCode('B', entry.state),
    onCount: (count) => tabCount(panel, 'saves', count),
    text: { namePlaceholder: w('mbSaveNamePh'), searchPlaceholder: w('mbSaveSearchPh'), empty: w('mbSaveEmpty') },
  });
  const board = createDriveCanvas(qs('canvas', body), {
    engine,
    signal,
    length,
    view: () => ({ selected, locus: locus.lines }),
    position: (x) => `X ${toUnit(x.x)}  Y ${toUnit(x.y)} ${S().unit}`,
    on: {
      select,
      locked: (i) => toast(w('mbLockedNoMove', { n: i + 1 })),
      drag(i, x, y) { board.teethChanged = engine.dragTo(i, x, y) || board.teethChanged; refresh({ light: true }); },
      drop(i) {
        placed.add(S().wheels[i]);
        commit();
        if (board.teethChanged) toast(w('mbTeethDragged', { n: T().teeth }));
        board.teethChanged = false;
      },
      add: (x, y) => addWheel('idler', x, y),
      nudge(i, x, y) { engine.dragTo(i, x, y); placed.add(S().wheels[i]); history.later(); refresh(); save(); },
    },
  });

  /* ---------- 更新流程 ---------- */
  function save() { writeJson(STATE_KEY, S()); }

  /** 配置改了：重算、記錄、存檔、重畫。typing 時合併成同一步，也不重畫正在輸入的表單。 */
  function commit({ typing = false, refit = false } = {}) {
    engine.update();
    if (typing) history.later(); else history.now();
    save();
    refresh({ typing });
    if (refit) board.fit();
  }
  function load(state, { refit = true } = {}) {
    engine.setState(state);
    selected = expanded = -1;
    commit({ refit });
  }
  /** light：拖曳中，只更新數字與座標欄位。 */
  function refresh({ typing = false, light = false } = {}) {
    renderStats();
    if (light) syncInputs();
    else {
      if (typing) syncInputs(); else renderForm();
      renderStatus();
      scheduleLocus();
    }
    renderIssues();
    if (tab === 'result') renderResults();
    board.request();
  }
  restored = () => { selected = -1; save(); refresh(); };
  restored.historyChanged = () => onHistory(history.canUndo, history.canRedo);
  restored.historyChanged();

  /** 換傳動件種類時，皮帶與鏈條是兩個頁面。 */
  function setBeltType(type) {
    S().beltType = type;
    lastType[isChainType(type) ? 'chain' : 'belt'] = type;
    if (isChainType(type) === (family === 'chain')) { commit(); return; }
    engine.update();
    history.now();
    save();
    window.location.hash = isChainType(type) ? '/chain' : '/belt';
  }

  /* ---------- 設定表單 ---------- */
  const wheelOptions = (current, none) => (none ? option('-1', w('mbTensionNone'), current) : '')
    + S().wheels.map((x, i) => option(i, `${w('mbWheel')} ${i + 1} · ${wheelSize(x)}${x.locked ? ` · ${w('mbLockedShort')}` : ''}`, current, none && x.locked ? ' disabled' : '')).join('');

  function targetHtml() {
    const target = T();
    const tension = K();
    const { unit: u } = S();
    const segment = (mode, key) => `<button type="button" data-act="mode" data-mode="${mode}" data-key="mode-${mode}" aria-pressed="${target.mode === mode}">${e(key)}</button>`;
    const teeth = `
      <div class="field">
        <div class="field-head"><label class="field-label" for="target-teeth">${e('mbTargetTeeth')}</label><span class="x-unit num" data-target-mm></span></div>
        <div class="x-stepper">
          <button class="icon-button" type="button" data-act="teeth" data-step="-1" data-key="teeth-minus" aria-label="${e('mbTeethMinus')}">−</button>
          <input type="number" inputmode="numeric" id="target-teeth" data-target="teeth" min="20" max="2000" step="1" value="${target.teeth || ''}">
          <button class="icon-button" type="button" data-act="teeth" data-step="1" data-key="teeth-plus" aria-label="${e('mbTeethPlus')}">+</button>
        </div>
      </div>
      ${pickField({ id: 'tension-idx', label: w('mbTensionWheel'), hint: w('mbTargetHelp'), options: wheelOptions(tension.idx, true), attrs: 'data-tension="idx"' })}
      ${tension.idx < 0 ? '' : `
        <div class="${tension.axis === 'line' ? '' : 'x-wide'}">${pickField({ id: 'tension-axis', label: w('mbTensionAxis'), hint: tension.axis === 'free' ? w('mbTensionHelp') : '', options: AXES.map((a) => option(a, w(`mbAxis_${a}`), tension.axis)).join(''), attrs: 'data-tension="axis"' })}</div>
        ${tension.axis === 'line' ? pickField({ id: 'tension-ref', label: w('mbTensionRef'), options: wheelOptions(tension.ref), attrs: 'data-tension="ref"' }) : ''}
        <label class="switch x-wide"><span>${e('mbTensionAuto')}</span><input type="checkbox" role="switch" id="tension-auto" data-tension="auto"${tension.auto ? ' checked' : ''}></label>`}`;
    const center = `
      ${pickField({ id: 'center-a', label: w('mbCenterA'), options: wheelOptions(target.a), attrs: 'data-target="a"' })}
      ${pickField({ id: 'center-b', label: w('mbCenterB'), options: wheelOptions(target.b), attrs: 'data-target="b"' })}
      ${numberField({ id: 'center-distance', label: w('mbCenterDist'), unit: u, hint: w('mbCenterHelp'), value: toUnit(engine.distance(target.a, target.b)), attrs: `data-target="center" min="0" step="${u === 'in' ? 0.01 : 0.5}"` })}`;
    return `
      <div class="segmented x-wide" role="group" aria-label="${e('mbTargetMode')}">${segment('teeth', 'mbModeTeeth')}${segment('center', 'mbModeCenter')}</div>
      ${target.mode === 'teeth' ? teeth : center}`;
  }

  function wheelHtml(x, i) {
    const n = S().wheels.length;
    const open = allOpen || i === expanded;
    const pulley = x.kind === 'pulley';
    const step = S().unit === 'in' ? 0.01 : 0.5;
    const tool = (act, iconName, label, extra = '') => `<button class="icon-button${act === 'remove' ? ' icon-button--danger' : ''}" type="button" data-act="${act}" data-i="${i}" data-key="${act}-${i}" aria-label="${escapeHtml(label)}"${extra}>${icon(iconName)}</button>`;
    return `
      <li class="x-wheel"${i === selected ? ' data-active' : ''} data-wheel="${i}" data-kind="${x.kind}">
        <div class="x-wheel-head">
          <button class="x-wheel-toggle" type="button" data-act="toggle" data-i="${i}" data-key="toggle-${i}" aria-expanded="${open}"${open ? ` aria-controls="wheel-${i}"` : ''}>
            <span class="x-wheel-num num" aria-hidden="true">${i + 1}</span>
            <span class="x-wheel-copy"><strong>${e('mbWheel')} ${i + 1} · ${wheelSize(x)}${i === K().idx && T().mode === 'teeth' ? ` · ${e('mbTensionTag')}` : ''}</strong><small class="num" data-summary="${i}">${wheelSummary(x)}</small></span>
          </button>
          ${S().autoOrder ? '' : tool('up', 'icon-sort-asc', w('mbUp'), i === 0 ? ' disabled' : '') + tool('down', 'icon-sort-desc', w('mbDown'), i === n - 1 ? ' disabled' : '')}
          ${tool('lock', x.locked ? 'icon-lock' : 'icon-unlock', w(x.locked ? 'mbUnlockAria' : 'mbLockAria', { n: i + 1 }), ` aria-pressed="${!!x.locked}"`)}
          ${tool('remove', 'icon-close', w('mbRemove'), n <= 2 ? ' disabled' : '')}
        </div>
        ${open ? `
          <div class="x-fields x-wheel-body" id="wheel-${i}">
            ${selectField({ id: `kind-${i}`, name: 'kind', label: w('mbKind'), value: x.kind, options: [['pulley', w('mbKindPulley')], ['idler', w('mbKindIdler')]] })}
            ${pulley
              ? numberField({ id: `teeth-${i}`, label: w('mbTeeth'), value: x.teeth, attrs: 'data-f="teeth" min="10" max="200" step="1"' })
              : numberField({ id: `od-${i}`, label: w('mbOd'), value: x.od, attrs: 'data-f="od" min="3" max="300" step="0.5"' })}
            <div class="x-wide">${selectField({ id: `side-${i}`, name: 'side', label: w('mbSide'), value: x.side, options: [['inside', w('mbSideInside')], ['outside', w('mbSideOutside')]] })}</div>
            ${['x', 'y'].map((axis) => numberField({ id: `${axis}-${i}`, label: axis.toUpperCase(), unit: S().unit, value: toUnit(x[axis]), disabled: x.locked, attrs: `data-f="${axis}" step="${step}"` })).join('')}
          </div>` : ''}
      </li>`;
  }
  const wheelSummary = (x) => `${x.locked ? `${e('mbLockedShort')} · ` : ''}${e(x.side === 'inside' ? 'mbSideInShort' : 'mbSideOutShort')} · (${toUnit(x.x)}, ${toUnit(x.y)}) ${S().unit}`;

  function renderForm() {
    const { beltType, unit: u, wheels, autoOrder } = S();
    const full = wheels.length >= MAX_WHEELS ? ' disabled' : '';
    wheelsHtml = wheels.map(wheelHtml).join('');
    repaint(form, `
      <section class="x-group">
        <h2>${e('mbCardBelt')}</h2>
        <div class="x-fields">
          <div class="x-wide">${pickField({ id: 'belt-type', label: w('mbBeltType'), options: [...BELT_TYPES, ...CHAIN_TYPES].map((x) => option(x, typeLabel(x), beltType)).join('') })}</div>
          ${pickField({ id: 'preset', label: w('mbPreset'), options: option('', w('mbPresetPick'), '') + Object.keys(PRESETS).map((x) => option(x, w(PRESET_TEXT[x]), '')).join('') })}
          ${pickField({ id: 'unit', label: w('mbUnit'), options: option('mm', 'mm', u) + option('in', 'inch', u) })}
          ${targetHtml()}
        </div>
        <div data-status></div>
      </section>
      <section class="x-group">
        <div class="section-head"><h2>${e('mbCardWheels')}</h2><button class="button button--sm button--quiet" type="button" data-act="all" data-key="all" aria-pressed="${allOpen}">${e(allOpen ? 'mbCollapseAll' : 'mbExpandAll')}</button></div>
        <label class="switch"><span>${e('mbAutoOrder')}</span><input type="checkbox" role="switch" id="auto-order"${autoOrder ? ' checked' : ''}></label>
        <ul class="x-wheels">${wheelsHtml}</ul>
        <div class="button-group">
          <button class="button button--sm" type="button" data-act="add" data-kind="pulley" data-key="add-pulley"${full}>${icon('icon-plus')}${e('mbAddPulley')}</button>
          <button class="button button--sm" type="button" data-act="add" data-kind="idler" data-key="add-idler"${full}>${icon('icon-plus')}${e('mbAddIdler')}</button>
        </div>
      </section>`);
  }
  const typeLabel = (type) => driveText(false)(TYPE_TEXT[type]); // 選項同時列皮帶與鏈條，不能換字

  /** 拖曳或打字時只改數值，不重建表單；正在輸入或還沒改正的欄位不動。 */
  function syncInputs() {
    const put = (input, value) => {
      if (input && input !== document.activeElement && input.getAttribute('aria-invalid') !== 'true' && input.value !== String(value)) input.value = value;
    };
    S().wheels.forEach((x, i) => {
      for (const axis of ['x', 'y']) put(document.getElementById(`${axis}-${i}`), toUnit(x[axis]));
      const summary = qs(`[data-summary="${i}"]`, form);
      if (summary) setHtml(summary, wheelSummary(x));
    });
    put(qs('#target-teeth', form), T().teeth || '');
    if (T().mode === 'center') put(qs('#center-distance', form), toUnit(engine.distance(T().a, T().b)));
  }

  /* ---------- 張緊狀態與建議 ---------- */
  function suggestionsHtml() {
    return engine.suggestions().map((s) => {
      const how = !s.ok ? w('mbSugFail') : s.move < 0.05 ? w('mbSugNow')
        : s.useT ? w('mbSugMove', { n: s.k + 1, d: length(s.move) }) : w('mbSugCenter', { d: signed(s.dc) });
      return `<li class="x-suggestion"><span><strong class="num">${s.teeth} ${escapeHtml(unit())}</strong><small class="num">${length(s.teeth * engine.spec().pitch)} · ${escapeHtml(how)}</small></span><button class="button button--sm" type="button" data-act="apply" data-teeth="${s.teeth}">${e('mbSugApply')}</button></li>`;
    }).join('');
  }
  function renderStatus() {
    const { sol } = engine;
    const mm = qs('[data-target-mm]', form);
    if (mm) mm.textContent = T().teeth > 0 ? `= ${length(engine.targetLength())}` : '';
    const list = () => { const items = suggestionsHtml(); return items ? `<p class="muted">${e('mbSugHead')}</p><ul class="x-suggestions">${items}</ul>` : ''; };
    let html = '';
    if (T().mode === 'center') html = list();
    else if (K().idx < 0) html = `<p class="muted">${e('mbPickTension')}</p>${sol?.valid && Math.abs(sol.totalLen - engine.targetLength()) > 0.05 ? list() : ''}`;
    else if (sol?.valid && !sol.order.includes(K().idx)) html = notices([{ tone: 'danger', html: e('mbTensionNoContact') }]);
    else if (sol?.valid) {
      const goal = engine.targetLength();
      const d = sol.totalLen - goal;
      const ok = Math.abs(d) <= 0.05;
      const text = w(ok ? 'mbTensionOk' : K().auto ? 'mbTensionCant' : 'mbTensionDiff', { l: length(sol.totalLen), t: length(goal), d: signed(d) });
      html = notices([{ tone: ok ? 'success' : 'warning', html: escapeHtml(text) }])
        + (ok ? '' : `<button class="button button--sm" type="button" data-act="snap" data-key="snap">${e('mbSnapNow')}</button>${list()}`);
    }
    setHtml(qs('[data-status]', form), html);
  }

  /* ---------- 結果 ---------- */
  function mainStat() {
    const { sol } = engine;
    if (T().mode === 'center') {
      const { teethUp: up, teethDown: down } = sol;
      const { pitch } = engine.spec();
      return {
        label: w('mbStatBeltOut'),
        value: up === down ? `${up} ${unit()}` : `${down} / ${up} ${unit()}`,
        note: up === down ? w('mbTensionOkShort') : w('mbBeltOutNote', { x: sol.teethExact.toFixed(2), d: length(sol.totalLen - down * pitch), u: length(up * pitch - sol.totalLen) }),
      };
    }
    const [a, b] = engine.centerPair();
    if (!S().wheels[a] || !S().wheels[b] || a === b) return { label: w('mbStatCenterOut'), value: '--' };
    const d = sol.totalLen - engine.targetLength();
    const state = !(T().teeth > 0) ? '' : ` · ${Math.abs(d) <= 0.05 ? w('mbTensionOkShort') : w('mbOffBy', { d: signed(d) })}`;
    return { label: w('mbStatCenterOut'), value: length(engine.distance(a, b)), note: `${w('mbWheel')} ${a + 1} ↔ ${w('mbWheel')} ${b + 1}${state}` };
  }
  function minMesh() {
    let best = null;
    engine.sol.wheels.forEach((r, i) => { if (r.mesh !== null && r.contact === 'teeth' && (!best || r.mesh < best.mesh)) best = { mesh: r.mesh, i }; });
    return best;
  }
  const invalidText = () => {
    const { sol } = engine;
    return sol.error === 'overlap' ? w('mbErrOverlap', { a: Math.min(...sol.pair) + 1, b: Math.max(...sol.pair) + 1 }) : w('mbErrFew');
  };
  /** 警告去掉重複，錯誤排前面。 */
  function messages() {
    const { sol } = engine;
    if (!sol.valid) return [{ danger: true, text: invalidText() }];
    const seen = new Map();
    for (const x of sol.warnings) { const text = warningText(x, w); if (!seen.has(text)) seen.set(text, { danger: isDanger(x), text }); }
    return [...seen.values()].sort((a, b) => b.danger - a.danger);
  }

  function renderStats() {
    const { sol } = engine;
    const list = messages();
    const errors = list.filter((x) => x.danger).length;
    const status = {
      label: w('statusLabel'), tone: errors ? 'danger' : list.length ? 'warning' : 'success',
      value: errors ? w('mbStatusErr', { n: errors }) : list.length ? w('mbStatusWarn', { n: list.length }) : w('mbStatusOk'),
      note: list.length ? w('statusSee') : w('mbAllGood'),
    };
    const mesh = sol.valid ? minMesh() : null;
    const cards = sol.valid ? [
      mainStat(),
      { label: w('mbStatLen'), value: length(sol.totalLen), note: `${sol.teethExact.toFixed(2)} ${unit()}` },
      { label: w('mbStatMesh'), value: mesh ? `${mesh.mesh} ${w('mbTeethUnit')}` : '--', note: mesh ? `${w('mbWheel')} ${mesh.i + 1}` : '' },
    ] : [T().mode === 'center' ? 'mbStatBeltOut' : 'mbStatCenterOut', 'mbStatLen', 'mbStatMesh'].map((key) => ({ label: w(key), value: '--' }));
    setHtml(qs('[data-stats]', body), [...cards, status].map(statCard).join(''));
  }

  /** 畫布上方的第一個錯誤、修復按鈕，以及「結果」分頁上的數字。 */
  function renderIssues() {
    const list = messages();
    const errors = list.filter((x) => x.danger);
    const banner = qs('[data-error]', body);
    banner.hidden = !errors.length;
    if (errors.length) setHtml(banner, `${icon('icon-alert')}<span>${escapeHtml(errors[0].text)}${errors.length > 1 ? ` (${e('mbMoreErrors', { n: errors.length - 1 })})` : ''}</span>`);
    tabCount(panel, 'result', list.length, errors.length ? 'danger' : 'warning');
    const { danger } = engine.issues();
    const fixing = fixRunner.busy;
    setHtml(qs('[data-fix-bar]', body), fixing
      ? `<button class="button button--sm" type="button" data-act="fix"><span class="spinner spinner--sm" aria-hidden="true"></span>${e('mbFixRunning')}</button>`
      : !engine.needsFix() ? ''
        : danger ? `<button class="button button--sm button--primary" type="button" data-act="fix">${icon('icon-zap')}${e('mbAutoFix')}</button>`
          : `<button class="button button--sm" type="button" data-act="improve">${icon('icon-star')}${e('mbImproveCount', { n: improvements().length })}</button>`);
  }
  /** 可以改善的項目與建議做法。 */
  function improvements() {
    const { invalid, warnings, tension } = engine.issues();
    if (invalid) return [{ text: w('mbFixInvalid'), tip: '' }];
    const trim = (text) => text.trim().replace(/[。.]+$/, '');
    const seen = new Map();
    for (const x of warnings) { const text = trim(warningText(x, w)); if (!seen.has(text)) seen.set(text, { text, tip: hasTip(x.code) ? w(`mbTip_${x.code}`) : '' }); }
    const items = [...seen.values()];
    if (tension) items.push({ text: trim(w('mbFixNotTensioned', { n: T().teeth })), tip: w('mbTip_tension') });
    return items;
  }

  function renderResults() {
    const { sol } = engine;
    const list = messages();
    const { danger } = engine.issues();
    const note = fixNote && fixNote.key === JSON.stringify(S().wheels) ? [{ tone: fixNote.tone, html: escapeHtml(fixNote.text) }] : [];
    const items = [...note, ...(list.length ? list.map((x) => ({ tone: x.danger ? 'danger' : 'warning', html: escapeHtml(x.text) })) : [{ tone: 'success', html: e('mbAllGood') }])];
    const tips = engine.needsFix() && !danger ? improvements().filter((x) => x.tip) : [];
    const reorder = sol.autoDiffers ? `<button class="button button--sm" type="button" data-act="reorder" data-tooltip="${e('mbReorderHint')}">${icon('icon-refresh')}${e('mbReorder')}</button>` : '';
    const fix = engine.needsFix() ? `<button class="button button--sm button--primary" type="button" data-act="fix"${fixRunner.busy ? ' disabled' : ''}>${icon('icon-zap')}${e(danger ? 'mbAutoFix' : 'mbImproveApply')}</button>` : '';
    setHtml(resultPane, `
      <section class="x-group">
        ${notices(items)}
        ${tips.length ? `<ul class="x-tips">${tips.map((x) => `<li><strong>${escapeHtml(x.text)}</strong><span class="muted">${escapeHtml(x.tip)}</span></li>`).join('')}</ul>` : ''}
        ${fix || reorder ? `<div class="button-group">${reorder}${fix}</div>` : ''}
        ${fix ? `<p class="field-hint">${e(danger ? 'mbAutoFixHint' : 'mbImproveHint')}</p>` : ''}
      </section>
      ${sol.valid ? `<section class="x-group"><h2>${e('mbCardResult')}</h2>${tableHtml()}</section>` : ''}
      <section class="x-group"><h2>${e('mbCardMethod')}</h2><p class="muted">${e('mbMethodBody')}</p>${sourcesHtml()}</section>`);
  }
  function tableHtml() {
    const { sol } = engine;
    const { wheels } = S();
    const ref = sol.wheels.find((r) => !r.excluded);
    const head = ['mbColWheel', 'mbColContact', 'mbColWrap', 'mbColMesh', 'mbColSpeed'];
    const rows = sol.wheels.map((r, i) => {
      if (r.excluded) return `<tr><td class="num">${i + 1}</td><td>${e('mbContactNone')}</td><td class="num">—</td><td class="num">—</td><td class="num">—</td></tr>`;
      // 兩個都是齒輪時用齒數比；鏈輪節圓不是齒數的線性函數，不能用半徑比
      const a = wheels[ref.index], b = wheels[i];
      const speed = a.kind === 'pulley' && b.kind === 'pulley' ? a.teeth / b.teeth : ref.r / r.r;
      const teeth = r.mesh !== null && r.contact === 'teeth';
      const mesh = !teeth ? '—' : r.mesh < engine.spec().minMesh ? badge({ label: String(r.mesh), tone: r.mesh < 3 ? 'danger' : 'warning' }) : r.mesh;
      return `<tr><td class="num">${i + 1}</td><td>${e(r.contact === 'teeth' ? 'mbContactTeeth' : 'mbContactBack')}</td><td class="num">${r.wrapDeg.toFixed(1)}°</td><td class="num">${mesh}</td><td class="num">${speed.toFixed(2)}× ${r.ccw === ref.ccw ? '' : '−'}${r.ccw ? '↺' : '↻'}</td></tr>`;
    }).join('');
    return `
      <div class="x-table-wrap"><table class="data x-table"><thead><tr>${head.map((key, i) => `<th scope="col"${i === 1 ? '' : ' class="x-end"'}>${e(key)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
      <p class="num">${e('mbOrder')}${[...sol.order, sol.order[0]].map((i) => i + 1).join(' → ')}</p>
      <p class="field-hint">${e('mbSpeedNote', { n: ref.index + 1 })}</p>`;
  }
  const sourcesHtml = () => `<ul class="x-sources">${SOURCES.map(([name, url]) => `<li><a href="${url}" target="_blank" rel="noopener noreferrer">${escapeHtml(name)}</a></li>`).join('')}</ul>`;

  /* ---------- 張緊軌跡（背景計算） ---------- */
  function scheduleLocus() {
    clearTimeout(locusTimer);
    if (!engine.tensionUsable() || K().axis !== 'free') { locusRunner.cancel(); locus = { key: '', lines: [] }; return; }
    const { idx } = K();
    const key = JSON.stringify([S().wheels.map((x, i) => (i === idx ? [x.kind, x.teeth, x.od, x.side] : x)), engine.sol.order, T().teeth, S().beltType]);
    if (key === locus.key) return;
    locusTimer = setTimeout(async () => {
      try {
        const { lines } = await locusRunner.run({ job: 'locus', state: clone(S()), hint: engine.orderHint });
        locus = { key, lines };
        board.request();
      } catch (error) { if (error.name !== 'AbortError') console.error('[drive] 張緊軌跡計算失敗', error); }
    }, 60);
  }

  /* ---------- 一鍵修復（背景計算） ---------- */
  async function fix() {
    if (fixRunner.busy) { fixRunner.cancel(); return; }
    if (!engine.needsFix()) { toast(w('mbFixNothing')); return; }
    const before = clone(S().wheels);
    const teethBefore = Math.round(T().teeth);
    const reasons = improvements().map((x) => x.text);
    const start = JSON.stringify(S());
    const job = fixRunner.run({ job: 'fix', state: clone(S()), hint: engine.orderHint, placed: S().wheels.map((x) => placed.has(x)) });
    renderIssues();
    let result;
    try { result = await job; } catch (error) {
      if (signal.aborted) return;
      refresh();
      if (error.name === 'AbortError') toast(w('mbFixCancelled'));
      else { console.error('[drive] 一鍵修復失敗', error); toastError(w('mbFixNoBetter')); }
      return;
    }
    if (JSON.stringify(S()) !== start) { refresh(); toast(w('mbFixAborted')); return; } // 不覆蓋修復期間的新編輯
    const tail = result.unfixable ? ` ${w('mbFixUnfixable')}` : '';
    if (result.outcome === 'noBetter' || result.outcome === 'allLocked') {
      showFix('warning', w(result.outcome === 'noBetter' ? 'mbFixNoBetter' : 'mbFixAllLocked') + tail);
      return;
    }
    engine.setState(normalize(result.state));
    S().wheels.forEach((x, i) => { if (result.placed[i]) placed.add(x); });
    selected = -1;
    commit({ refit: true });
    const solved = result.outcome === 'solved';
    const moved = S().wheels.flatMap((x, i) => {
      const at = { n: i + 1, x: length(x.x), y: length(x.y) };
      if (i >= before.length) return [w('mbFixAdded', at)];
      const d = Math.hypot(x.x - before[i].x, x.y - before[i].y);
      return d >= 0.01 ? [w('mbFixMoved', { ...at, d: length(d) })] : [];
    });
    const notes = [];
    if (T().mode === 'teeth' && Math.round(T().teeth) !== teethBefore) notes.push(w('mbFixTeethChanged', { from: teethBefore, n: Math.round(T().teeth) }));
    if (result.noTension) notes.push(w('mbFixNoTension'));
    if (solved && T().mode === 'teeth') notes.push(w('mbFixTensioned', { n: T().teeth, l: length(engine.sol.totalLen) }));
    showFix(solved ? 'success' : 'info', `${reasons.length ? `${w('mbFixWhy', { list: reasons.join(w('listSeparator')) })} ` : ''}${w(solved ? 'mbFixDone' : 'mbFixPartial')}${moved.length ? w('listStart') + moved.join(w('listSeparator')) : ''}${w('sentenceEnd')}${notes.map((x) => `${x} `).join('')}${w('mbFixUndo')}${tail}`);
  }
  function showFix(tone, text) {
    fixNote = { tone, text, key: JSON.stringify(S().wheels) };
    refresh();
    showTab('result');
    toast(w(tone === 'success' ? 'mbFixDone' : tone === 'info' ? 'mbFixPartial' : 'fixFailedShort'), tone === 'warning' ? 'error' : 'success');
  }
  const showTab = (id) => qs(`[data-tab="${id}"]`, panel).click();

  /* ---------- 操作 ---------- */
  function select(i, fromBoard = false) {
    const changed = selected !== i;
    selected = i;
    if (fromBoard && i >= 0 && !allOpen && expanded !== i) { expanded = i; renderForm(); renderStatus(); }
    if (changed) form.querySelectorAll('[data-wheel]').forEach((row) => row.toggleAttribute('data-active', +row.dataset.wheel === i));
    if (fromBoard && i >= 0 && tab === 'setup') qs(`[data-wheel="${i}"]`, form)?.scrollIntoView({ block: 'nearest' });
    board.request();
  }

  /** 沒指定位置時，放在最長那段皮帶的中點外側，一加入就接上皮帶、不和其他輪重疊。 */
  function addWheel(kind, x, y) {
    const { wheels } = S();
    if (wheels.length >= MAX_WHEELS) return;
    const wheel = { kind, teeth: 18, od: 22, side: 'inside', x, y };
    const half = (v) => Math.round(v * 2) / 2;
    if (x === undefined) {
      const { sol } = engine;
      const [a, b] = sol.valid ? Object.values(sol.segs.reduce((p, q) => (q.len > p.len ? q : p))).slice(0, 2) : [wheels[wheels.length - 1], wheels[0]];
      const cx = wheels.reduce((sum, v) => sum + v.x, 0) / wheels.length, cy = wheels.reduce((sum, v) => sum + v.y, 0) / wheels.length;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const L = Math.hypot(mx - cx, my - cy) || 1;
      const push = physicalRadius(wheel, specOf(S().beltType)) + 15;
      wheel.x = mx + ((mx - cx) / L) * push;
      wheel.y = my + ((my - cy) / L) * push;
    }
    wheel.x = half(wheel.x);
    wheel.y = half(wheel.y);
    wheels.push(wheel);
    selected = expanded = wheels.length - 1;
    commit({ refit: x === undefined });
    qs(`[data-wheel="${selected}"]`, form)?.scrollIntoView({ block: 'nearest' });
  }

  /** 固定輪子；只剩一個沒固定的輪子時，自動改用它來調整長度。 */
  function toggleLock(i) {
    const x = S().wheels[i];
    x.locked = !x.locked;
    let message = w(x.locked ? 'mbLockedToast' : 'mbUnlockedToast', { n: i + 1 });
    if (x.locked && K().idx === i) K().idx = -1;
    const free = S().wheels.map((_, j) => j).filter((j) => !S().wheels[j].locked && (!engine.sol.order || engine.sol.order.includes(j)));
    if (T().mode === 'teeth' && K().idx < 0 && free.length === 1) {
      setTensionWheel(free[0]);
      message += ` · ${w('mbLockAutoPick', { n: free[0] + 1 })}`;
    }
    toast(message);
    commit();
  }
  function setTensionWheel(i) {
    K().idx = i;
    if (i >= 0 && K().ref === i) K().ref = i === 0 ? 1 : 0;
  }
  /** 刪除或交換輪子時，目標與張緊設定裡的編號跟著改。 */
  function renumber(map) {
    K().idx = map(K().idx);
    K().ref = map(K().ref);
    T().a = map(T().a);
    T().b = map(T().b);
  }
  function moveWheel(i, step) {
    const { wheels } = S();
    const j = i + step;
    if (!wheels[j]) return;
    [wheels[i], wheels[j]] = [wheels[j], wheels[i]];
    renumber((v) => (v === i ? j : v === j ? i : v));
    if (selected === i) selected = j;
    if (expanded === i) expanded = j; else if (expanded === j) expanded = i;
    commit();
  }
  function removeWheel(i) {
    if (S().wheels.length <= 2) return;
    S().wheels.splice(i, 1);
    renumber((v) => (v === i ? -1 : v > i ? v - 1 : v));
    load(normalize(S()));
  }
  function setTeeth(value, options) {
    if (!Number.isFinite(value) || value < 20 || value > 2000) return;
    T().teeth = Math.round(value);
    commit(options);
  }

  const actions = {
    fit: () => board.fit(),
    export: exportImage,
    fix,
    improve: () => showTab('result'),
    reorder() { engine.forgetOrder(); commit(); toast(w('mbReordered')); },
    mode({ mode }) {
      T().mode = mode;
      if (mode === 'teeth' && !(T().teeth > 0) && engine.sol.valid) T().teeth = engine.sol.teethUp;
      commit();
    },
    teeth({ step }) { setTeeth((T().teeth || (+step < 0 ? engine.sol.teethDown : engine.sol.teethUp) || 60) + +step); },
    snap() { if (engine.snapTension()) commit(); else toastError(w('mbTensionFail')); },
    apply({ teeth }) {
      T().teeth = +teeth;
      T().mode = 'teeth';
      if (K().idx < 0 || !engine.sol.order.includes(K().idx)) Object.assign(K(), { idx: T().b, axis: 'line', ref: T().a });
      K().auto = true;
      commit();
      toast(w('mbTeethDragged', { n: T().teeth }));
    },
    all() { allOpen = !allOpen; if (!allOpen) expanded = selected; renderForm(); renderStatus(); },
    add: ({ kind }) => addWheel(kind),
    toggle({ i }) {
      if (allOpen) { allOpen = false; expanded = +i; } else expanded = expanded === +i ? -1 : +i;
      select(+i);
      renderForm();
      renderStatus();
    },
    lock: ({ i }) => toggleLock(+i),
    up: ({ i }) => moveWheel(+i, -1),
    down: ({ i }) => moveWheel(+i, 1),
    remove: ({ i }) => removeWheel(+i),
  };
  body.addEventListener('click', (event) => {
    const button = event.target.closest('[data-act]');
    if (button) actions[button.dataset.act](button.dataset);
  });

  form.addEventListener('focusin', (event) => {
    const row = event.target.closest('[data-wheel]');
    if (row && selected !== +row.dataset.wheel) select(+row.dataset.wheel);
  });
  form.addEventListener('input', (event) => {
    const input = event.target;
    if (input.type !== 'number') return;
    const value = input.value === '' ? NaN : +input.value;
    const { target, f } = input.dataset;
    const row = S().wheels[input.closest('[data-wheel]')?.dataset.wheel];
    const inside = target === 'teeth' ? value >= 20 && value <= 2000
      : target === 'center' ? fromUnit(value) > 0 && fromUnit(value) <= COORD_MAX * 2
        : f === 'teeth' ? value >= 10 && value <= 200
          : f === 'od' ? value >= 3 && value <= 300 : Math.abs(fromUnit(value)) <= COORD_MAX;
    markInvalid(input, !inside);
    if (!inside) return;
    if (target === 'teeth') { setTeeth(value, { typing: true }); return; }
    if (target === 'center') T().center = fromUnit(value);
    else if (f === 'teeth') row.teeth = Math.round(value);
    else if (f === 'od') row.od = value;
    else { row[f] = fromUnit(value); placed.add(row); }
    commit({ typing: true });
  });
  form.addEventListener('change', (event) => {
    const { id, value, checked, name, dataset } = event.target;
    if (event.target.type === 'number') return;
    if (id === 'belt-type') { setBeltType(value); return; }
    if (id === 'preset') {
      if (!PRESETS[value]) return;
      const { unit: u, autoOrder, beltType } = S();
      const next = Object.assign(presetState(value, beltType), { unit: u, autoOrder });
      saves.clearCurrent();
      load(next);
      return;
    }
    if (id === 'unit') S().unit = value;
    else if (id === 'auto-order') S().autoOrder = checked;
    else if (dataset.tension === 'auto') K().auto = checked;
    else if (dataset.tension === 'idx') setTensionWheel(+value);
    else if (dataset.tension) K()[dataset.tension] = dataset.tension === 'axis' ? value : +value;
    else if (dataset.target) T()[dataset.target] = +value;
    else if (name) S().wheels[event.target.closest('[data-wheel]').dataset.wheel][name] = value;
    commit();
  });

  /* ---------- 存檔摘要、匯出 ---------- */
  function saveSummary() {
    const { sol } = engine;
    const summary = { mode: T().mode, wheels: S().wheels.length, teeth: null, center: null, length: null };
    if (!sol.valid) return summary;
    summary.length = +sol.totalLen.toFixed(2);
    summary.teeth = T().mode === 'teeth' && T().teeth > 0 ? T().teeth : sol.teethDown;
    const [a, b] = engine.centerPair();
    if (S().wheels[a] && S().wheels[b] && a !== b) summary.center = +engine.distance(a, b).toFixed(2);
    return summary;
  }
  function saveMeta(entry) {
    const m = entry.summary || {};
    const date = new Date(entry.savedAt || 0);
    return [
      w('mbSaveWheels', { n: m.wheels || entry.state.wheels.length }),
      m.teeth && `${m.teeth} ${driveText(isChainType(entry.state.beltType))('mbBeltUnit')}`,
      m.center && `C-C ${length(+m.center || 0)}`,
      !Number.isNaN(date.getTime()) && date.toLocaleDateString(),
    ].filter(Boolean).join(' · ');
  }
  async function exportImage() {
    const { sol } = engine;
    if (!sol.valid) { toastError(w('mbExportInvalid')); return; }
    const pair = engine.centerPair();
    const [a, b] = pair;
    const lines = [
      T().mode === 'teeth'
        ? `${w('mbStatTarget')} ${T().teeth} ${unit()} · ${length(sol.totalLen)}${a !== b && S().wheels[a] && S().wheels[b] ? ` · C-C ${w('mbWheel')} ${a + 1}↔${b + 1} ${length(engine.distance(a, b))}` : ''}`
        : `${w('mbStatCenter')} ${length(T().center)} · ${w('mbStatBeltOut')} ${sol.teethDown} / ${sol.teethUp} ${unit()}`,
      `${w('mbStatLen')} ${length(sol.totalLen)} (${sol.teethExact.toFixed(2)} ${unit()}) · ${typeLabel(S().beltType)}`,
    ];
    const rows = S().wheels.map((x, i) => {
      const r = sol.wheels[i];
      return [
        `${i + 1}${x.locked ? ` (${w('mbLockedShort')})` : ''}`,
        `${w(x.kind === 'pulley' ? 'mbLegendPulley' : 'mbLegendIdler')} ${wheelSize(x)}`,
        w(x.side === 'inside' ? 'mbSideInShort' : 'mbSideOutShort'),
        `${toUnit(x.x)}, ${toUnit(x.y)} ${S().unit}`,
        !r.excluded && r.mesh !== null && r.contact === 'teeth' ? `${r.mesh} ${w('mbTeethUnit')}` : '—',
      ];
    });
    const keep = selected;
    selected = -1;
    await board.snapshot(() => exportPng({
      canvas: qs('canvas', body), title: w('mbExportTitle'), lines,
      table: { head: ['#', w('mbKind'), w('mbColSide'), 'X, Y', w('mbStatMesh')], rows }, filename: datedName('frc8725-belt'),
    }));
    selected = keep;
  }

  bindTabs(panel, { current: tab, signal, onChange(id) { tab = id; if (id === 'result') renderResults(); } });
  refresh();
  save();
  if (shared) { if (sharedOk) toast(w('mbShareLoaded')); else toastBadCode(); }

  return {
    undo: () => history.undo(),
    redo: () => history.redo(),
    report: () => driveReport(engine, w),
    share: () => shareCode('B', sharePayload(S())),
    cleanup() {
      clearTimeout(locusTimer);
      locusRunner.dispose();
      fixRunner.dispose();
      restored = null;
    },
  };
}

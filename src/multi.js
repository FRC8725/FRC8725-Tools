// 模式五：多輪皮帶系統（多個皮帶輪＋惰輪，可設內側／外側，支援雙面皮帶）
// 介面層：表單、畫布、結果。幾何計算在 multi-core.js。
import { sprocketOutline, htdPulleyOutline, tracePoly, placeByChord, placeByArc, drawChain, drawBelt, phaseFrom, drawAxes } from './drive-draw.js';
import {
  HTD5M, CHAIN25, CHAIN35, solveMultiBelt, autoOrder, effectiveRadius, physicalRadius, pulleyPitchRadius,
  checkInterference,
  interferenceDepth
} from './multi-core.js';
import { confirmDialog } from './ui/dialog.js';
import { escapeHtml } from './ui/dom.js';
import { encodeCode, exportAnnotatedPng } from './share.js';
import { showCodeDialog } from './code-dialog.js';

const STORAGE_KEY = 'frc8725.tools.multiBelt';
const MAX_WHEELS = 10;
const SAVES_KEY = 'frc8725.tools.beltSaves';

// target：目標（齒數或中心距）；tension：用哪個輪、往哪個方向調整來達成目標齒數
const PRESETS = {
  two: {
    beltType: 'single',
    wheels: [
      { kind: 'pulley', teeth: 18, od: 22, x: 0, y: 0, side: 'inside' },
      { kind: 'pulley', teeth: 36, od: 22, x: 75, y: 125, side: 'inside' }
    ],
    target: { mode: 'teeth', teeth: 90, center: 145, a: 0, b: 1 },
    tension: { idx: 1, axis: 'line', ref: 0, auto: true }
  },
  basic: {
    beltType: 'single',
    wheels: [
      { kind: 'pulley', teeth: 18, od: 22, x: 0, y: 0, side: 'inside' },
      { kind: 'idler', od: 22, x: 70, y: 18, side: 'outside' },
      { kind: 'pulley', teeth: 36, od: 22, x: 150, y: 0, side: 'inside' }
    ],
    target: { mode: 'teeth', teeth: 90, center: 150, a: 0, b: 2 },
    tension: { idx: 1, axis: 'free', ref: 0, auto: true }
  },
  multi: {
    beltType: 'single',
    wheels: [
      { kind: 'pulley', teeth: 30, od: 22, x: 0, y: 0, side: 'inside' },
      { kind: 'pulley', teeth: 30, od: 22, x: 0, y: 120, side: 'inside' },
      { kind: 'pulley', teeth: 30, od: 22, x: 160, y: 120, side: 'inside' },
      { kind: 'pulley', teeth: 30, od: 22, x: 160, y: 0, side: 'inside' },
      { kind: 'idler', od: 22, x: 80, y: -30, side: 'inside' }
    ],
    target: { mode: 'teeth', teeth: 145, center: 120, a: 0, b: 1 },
    tension: { idx: 4, axis: 'y', ref: 0, auto: true }
  },
  serp: {
    beltType: 'double',
    wheels: [
      { kind: 'pulley', teeth: 30, od: 22, x: 0, y: 0, side: 'inside' },
      { kind: 'pulley', teeth: 24, od: 22, x: 60, y: -15, side: 'outside' },
      { kind: 'pulley', teeth: 30, od: 22, x: 120, y: 0, side: 'inside' },
      { kind: 'idler', od: 22, x: 60, y: -90, side: 'inside' }
    ],
    target: { mode: 'teeth', teeth: 105, center: 120, a: 0, b: 2 },
    tension: { idx: 3, axis: 'y', ref: 0, auto: true }
  }
};

// 舊版存檔補上新欄位，並把外部資料重建成只含已知欄位、型別正確的物件
// （分享代碼、存檔、localStorage 都會經過這裡，避免把奇怪的字串寫進畫面）
const COORD_MAX = 5000;
const clampNum = (v, lo, hi, d) => { const n = +v; return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
function normalize(raw) {
  const st = {};
  st.beltType = ['single', 'double', 'chain25', 'chain35'].includes(raw.beltType) ? raw.beltType : 'single';
  st.unit = raw.unit === 'in' ? 'in' : 'mm';
  st.autoOrder = raw.autoOrder === undefined ? true : !!raw.autoOrder;
  st.wheels = (Array.isArray(raw.wheels) ? raw.wheels : []).slice(0, MAX_WHEELS).filter(w => w && typeof w === 'object').map(w => {
    const o = {
      kind: w.kind === 'idler' ? 'idler' : 'pulley',
      teeth: Math.round(clampNum(w.teeth, 10, 200, 18)),
      od: clampNum(w.od, 3, 300, 22),
      side: w.side === 'outside' ? 'outside' : 'inside',
      x: clampNum(w.x, -COORD_MAX, COORD_MAX, 0),
      y: clampNum(w.y, -COORD_MAX, COORD_MAX, 0)
    };
    if (w.locked) o.locked = true;
    return o;
  });
  const old = raw.tension && typeof raw.tension === 'object' ? raw.tension : {};
  const tg = raw.target && typeof raw.target === 'object' ? raw.target : { mode: 'teeth', teeth: old.teeth || 0, center: 0, a: 0, b: 1 };
  st.target = {
    mode: tg.mode === 'center' ? 'center' : 'teeth',
    teeth: Math.round(clampNum(tg.teeth, 0, 2000, 0)),
    center: clampNum(tg.center, 0, COORD_MAX * 2, 0),
    a: Number.isInteger(tg.a) ? tg.a : 0,
    b: Number.isInteger(tg.b) ? tg.b : 1
  };
  st.tension = {
    idx: Number.isInteger(old.idx) ? old.idx : -1,
    axis: ['free', 'line', 'x', 'y'].includes(old.axis) ? old.axis : 'free',
    ref: Number.isInteger(old.ref) ? old.ref : 0,
    auto: !!(old.auto !== undefined ? old.auto : (old.snap !== undefined ? old.snap : true))
  };
  const n = st.wheels.length;
  const fix = v => (v >= 0 && v < n ? v : -1);
  st.tension.idx = fix(st.tension.idx);
  st.tension.ref = Math.max(0, fix(st.tension.ref));
  st.target.a = Math.max(0, fix(st.target.a));
  st.target.b = fix(st.target.b) < 0 ? Math.min(1, n - 1) : st.target.b;
  return st;
}

function clone(o) { return JSON.parse(JSON.stringify(o)); }

// 外部來的配置（存檔、分享代碼）要先檢查，避免壞資料讓頁面崩潰
function validSetup(st) {
  return !!(st && typeof st === 'object' && Array.isArray(st.wheels) && st.wheels.length >= 2 && st.wheels.length <= MAX_WHEELS &&
    st.wheels.every(w => w && typeof w === 'object' && (w.kind === 'pulley' || w.kind === 'idler') &&
      Number.isFinite(+w.x) && Math.abs(+w.x) < 5000 && Number.isFinite(+w.y) && Math.abs(+w.y) < 5000 &&
      (w.kind === 'pulley' ? (+w.teeth >= 10 && +w.teeth <= 200) : (+w.od >= 3 && +w.od <= 300))));
}

function readColor(el, name) {
  el.style.color = `var(${name})`;
  return getComputedStyle(el).color;
}

// 鏈條模式沒有專屬 _chain 文字時，把通用文字裡的「皮帶／帶輪」換成「鏈條／鏈輪」
function chainWords(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/皮帶輪/g, '鏈輪').replace(/皮帶/g, '鏈條')
    .replace(/\bPulleys\b/g, 'Sprockets').replace(/\bpulleys\b/g, 'sprockets')
    .replace(/\bPulley\b/g, 'Sprocket').replace(/\bpulley\b/g, 'sprocket')
    .replace(/\bBelts\b/g, 'Chains').replace(/\bbelts\b/g, 'chains')
    .replace(/\bBelt\b/g, 'Chain').replace(/\bbelt\b/g, 'chain');
}

export function createMultiBelt({ t: tBase, toast, pasteCode, onKindChange }) {
  // 鏈條模式時，同一個 key 有 _chain 版本就用它（例如「皮帶齒數」→「鏈節數」）
  let stateReady = false;
  const t = key => {
    if (stateReady && (state.beltType === 'chain25' || state.beltType === 'chain35')) {
      const v = tBase(key + '_chain');
      if (v !== key + '_chain') return v;
      return chainWords(tBase(key));
    }
    return tBase(key);
  };
  const BU = () => t('mbBeltUnit');
  function beltTypeLabel() {
    return tBase({ single: 'mbBeltSingle', double: 'mbBeltDouble', chain25: 'mbChain25', chain35: 'mbChain35' }[state.beltType] || 'mbBeltSingle');
  }
  // 頁首標題與網址跟著傳動件切換（皮帶 #/belt、鏈條 #/chain）
  function syncTitle() {
    if (!active) return;
    const chain = state.beltType === 'chain25' || state.beltType === 'chain35';
    const h = chain ? '#/chain' : '#/belt';
    if (location.hash !== h) { try { history.replaceState(null, '', location.pathname + location.search + h); } catch (_) { /* 略過 */ } }
    onKindChange && onKindChange(chain);
  }
  const root = document.getElementById('multiView');
  const canvas = document.getElementById('multiCanvas');
  const ctx = canvas.getContext('2d');
  const listEl = document.getElementById('mbWheelList');
  const tableEl = document.getElementById('mbResultTable');
  const warnEl = document.getElementById('mbWarnings');

  let orderHint = null; // 自動繞行順序的遲滯（見 solve）
  let state = normalize(load() || clone(PRESETS.two));
  stateReady = true;
  const hist = { stack: [], ptr: -1, timer: 0, restoring: false, typing: false };
  const typing = fn => { hist.typing = true; try { fn(); } finally { hist.typing = false; } };
  let expanded = -1;
  let allOpen = false;
  let locus = { key: '', lines: [] };
  let locusTimer = 0;
  let sol = null;
  let selected = -1;
  let hovered = -1; // 滑鼠停在哪個輪子上（顯示名稱標籤用）
  let lastSize = '';
  let active = false;
  let paint = {};
  const view = { scale: 1, ox: 0, oy: 0, fitted: false };
  let drag = null;
  let drawQueued = false;

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (raw && Array.isArray(raw.wheels) && raw.wheels.length >= 2) {
        const st = normalize(raw);
        if (st.wheels.length >= 2) return st;
      }
    } catch (_) { /* 無資料 */ }
    return null;
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) { /* 略過 */ }
  }

  function fmt(str, vars) {
    return str.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : ''));
  }

  function refreshPaint() {
    const probe = document.createElement('span');
    probe.hidden = true;
    root.appendChild(probe);
    paint = {
      bg: readColor(probe, '--color-bg'),
      surface: readColor(probe, '--color-surface-1'),
      surface2: readColor(probe, '--color-surface-2'),
      border: readColor(probe, '--color-border'),
      soft: readColor(probe, '--color-border-soft'),
      text: readColor(probe, '--color-text'),
      muted: readColor(probe, '--color-text-muted'),
      primary: readColor(probe, '--color-primary'),
      primarySurface: readColor(probe, '--color-primary-surface'),
      danger: readColor(probe, '--color-danger'),
      warning: readColor(probe, '--color-warning'),
      white: readColor(probe, '--color-white')
    };
    probe.remove();
    const cs = getComputedStyle(document.documentElement);
    paint.font = cs.getPropertyValue('--font-family').trim() || 'sans-serif';
  }

  // ---------------------------------------------------------------
  // 表單
  // ---------------------------------------------------------------
  function optionHtml(value, label, current) {
    return `<option value="${value}"${value === current ? ' selected' : ''}>${label}</option>`;
  }

  function chevron() {
    return '<svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-chevron-down.svg#icon-chevron-down"></use></svg>';
  }

  function renderStatic() {
    const set = (id, key) => { const el = document.getElementById(id); if (el) el.textContent = t(key); };
    set('mbStatLenLabel', 'mbStatLen');
    set('mbStatMeshLabel', 'mbStatMesh');
    set('mbCardBeltTitle', 'mbCardBelt');
    ['mbCardSavesTitle:mbCardSaves', 'mbSaveNameLabel:mbSaveName', 'mbSaveBtnText:mbSave', 'mbSaveSearchLabel:mbSaveSearch',
      'mbCopyCodeText:mbCopyCode', 'mbPasteCodeText:mbPasteCode'].forEach(x => { const [id, key] = x.split(':'); set(id, key); });
    document.getElementById('mbSaveName').placeholder = t('mbSaveNamePh');
    document.getElementById('mbSaveSearch').placeholder = t('mbSaveSearchPh');
    renderSaves();
    set('mbBeltTypeLabel', 'mbBeltType');
    set('mbPresetLabel', 'mbPreset');
    set('mbCardWheelsTitle', 'mbCardWheels');
    set('mbWheelsHint', 'mbWheelsHint');
    set('mbAutoOrderText', 'mbAutoOrder');
    ['mbTargetModeLabel:mbTargetMode', 'mbTargetTeethLabel:mbTargetTeeth', 'mbTensionWheelLabel:mbTensionWheel',
      'mbTensionAxisLabel:mbTensionAxis', 'mbTensionRefLabel:mbTensionRef', 'mbTensionAutoText:mbTensionAuto',
      'mbSnapNowText:mbSnapNow', 'mbCenterALabel:mbCenterA', 'mbCenterBLabel:mbCenterB', 'mbCenterDistLabel:mbCenterDist',
      'mbUnitLabel:mbUnit', 'mbTargetHelp:mbTargetHelp', 'mbCenterHelp:mbCenterHelp'].forEach(x => { const [id, key] = x.split(':'); set(id, key); });
    const modeSel = document.getElementById('mbTargetMode');
    modeSel.innerHTML = optionHtml('teeth', t('mbModeTeeth'), T().mode) + optionHtml('center', t('mbModeCenter'), T().mode);
    const axisSel = document.getElementById('mbTensionAxis');
    axisSel.innerHTML = ['free', 'line', 'x', 'y'].map(a => optionHtml(a, t('mbAxis_' + a), K().axis)).join('');
    document.getElementById('mbTeethMinus').setAttribute('aria-label', t('mbTeethMinus'));
    document.getElementById('mbTeethPlus').setAttribute('aria-label', t('mbTeethPlus'));
    document.getElementById('mbUndo').setAttribute('aria-label', t('undoAria'));
    document.getElementById('mbRedo').setAttribute('aria-label', t('redoAria'));
    document.getElementById('mbUndo').title = t('undoAria');
    document.getElementById('mbRedo').title = t('redoAria');
    renderTargetForm();
    syncAllToggle();
    syncPaneToggle();
    set('mbCanvasHint', 'mbCanvasHint');
    document.getElementById('mbAutoOrder').checked = !!state.autoOrder;
    set('mbAddPulleyText', 'mbAddPulley');
    set('mbAddIdlerText', 'mbAddIdler');
    set('mbCardResultTitle', 'mbCardResult');
    set('mbCardMethodTitle', 'mbCardMethod');
    set('mbMethodBody', 'mbMethodBody');
    set('mbFitText', 'mbFit');
    if (!fixing) document.getElementById('mbAutoFix').textContent = t('mbAutoFix');
    set('mbExportPngText', 'mbExportPng');
    set('mbShareLinkText', 'mbShareLink');
    set('mbLegPulley', 'mbLegendPulley');
    set('mbLegIdler', 'mbLegendIdler');
    set('mbLegBelt', 'mbLegendBelt');
    canvas.setAttribute('aria-label', t('mbCanvasAria'));

    const beltSel = document.getElementById('mbBeltType');
    beltSel.innerHTML = optionHtml('single', tBase('mbBeltSingle'), state.beltType) +
      optionHtml('double', tBase('mbBeltDouble'), state.beltType) +
      optionHtml('chain25', tBase('mbChain25'), state.beltType) +
      optionHtml('chain35', tBase('mbChain35'), state.beltType);
    const presetSel = document.getElementById('mbPreset');
    presetSel.innerHTML = optionHtml('', t('mbPresetPick'), '') +
      optionHtml('two', t('mbPresetTwo'), '') +
      optionHtml('basic', t('mbPresetBasic'), '') +
      optionHtml('multi', t('mbPresetMulti'), '') +
      optionHtml('serp', t('mbPresetSerp'), '');
  }

  // 固定輪子：不能拖、不能被自動張緊移動；只剩一個沒固定的輪子時，自動把它設成調整輪
  function toggleLock(i) {
    const w = state.wheels[i];
    if (!w) return;
    w.locked = !w.locked;
    let note = fmt(t(w.locked ? 'mbLockedToast' : 'mbUnlockedToast'), { n: i + 1 });
    if (w.locked && K().idx === i) K().idx = -1;
    const free = state.wheels.map((x, j) => j).filter(j => !state.wheels[j].locked && (!sol || !sol.order || sol.order.includes(j)));
    if (T().mode === 'teeth' && K().idx < 0 && free.length === 1) {
      K().idx = free[0];
      if (K().ref === K().idx) K().ref = K().idx === 0 ? 1 : 0;
      note += ' · ' + fmt(t('mbLockAutoPick'), { n: free[0] + 1 });
    }
    toast(note);
    renderList();
    update();
  }

  function renderList() {
    const n = state.wheels.length;
    listEl.innerHTML = state.wheels.map((w, i) => {
      const isPulley = w.kind === 'pulley';
      const sizeField = isPulley
        ? `<label class="field-label" for="mbTeeth_${i}">${t('mbTeeth')}</label>
           <input type="number" inputmode="numeric" id="mbTeeth_${i}" data-i="${i}" data-f="teeth" min="10" max="200" step="1" value="${w.teeth}">`
        : `<label class="field-label" for="mbOd_${i}">${t('mbOd')}</label>
           <input type="number" inputmode="decimal" id="mbOd_${i}" data-i="${i}" data-f="od" min="3" max="300" step="0.5" value="${w.od}">`;
      const open = allOpen || i === expanded;
      const summary = `${w.locked ? t('mbLockedShort') + ' · ' : ''}${isPulley ? w.teeth + 'T' : 'Ø' + w.od} · ${w.side === 'inside' ? t('mbSideInShort') : t('mbSideOutShort')} · (${toU(w.x)}, ${toU(w.y)}) ${state.unit}`;
      return `
      <div class="mb-wheel${w.kind === 'idler' ? ' mb-wheel--idler' : ''}${i === selected ? ' is-selected' : ''}${open ? '' : ' is-collapsed'}" data-i="${i}">
        <div class="mb-wheel-head">
          <button type="button" class="mb-wheel-toggle" data-act="toggle" data-i="${i}" aria-expanded="${open}" aria-controls="mbWheelBody_${i}">
            <span class="mb-wheel-num" aria-hidden="true">${i + 1}</span>
            <span class="mb-wheel-name">${t('mbWheel')} ${i + 1}${i === K().idx && T().mode === 'teeth' ? ' · ' + t('mbTensionTag') : ''}</span>
            <span class="mb-wheel-sum num">${summary}</span>
            <svg class="mb-wheel-chev" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
          </button>
          <span class="mb-wheel-tools">
            <button type="button" class="icon-button mb-lock${w.locked ? ' is-locked' : ''}" data-act="lock" data-i="${i}" aria-pressed="${!!w.locked}" aria-label="${fmt(t(w.locked ? 'mbUnlockAria' : 'mbLockAria'), { n: i + 1 })}" title="${t(w.locked ? 'mbUnlock' : 'mbLock')}">
              ${w.locked ? '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>' : '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>'}</button>
            <button type="button" class="icon-button" data-act="up" ${state.autoOrder ? 'hidden' : ''} data-i="${i}" aria-label="${t('mbUp')}" title="${t('mbUp')}" ${i === 0 ? 'disabled' : ''}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button>
            <button type="button" class="icon-button" data-act="down" ${state.autoOrder ? 'hidden' : ''} data-i="${i}" aria-label="${t('mbDown')}" title="${t('mbDown')}" ${i === n - 1 ? 'disabled' : ''}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button>
            <button type="button" class="icon-button" data-act="remove" data-i="${i}" aria-label="${t('mbRemove')}" title="${t('mbRemove')}" ${n <= 2 ? 'disabled' : ''}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-close.svg#icon-close"></use></svg></button>
          </span>
        </div>
        <div class="form-grid form-grid--2 mb-wheel-body" id="mbWheelBody_${i}" ${open ? '' : 'hidden'}>
          <div class="field">
            <label class="field-label" for="mbKind_${i}">${t('mbKind')}</label>
            <div class="select-wrap"><select id="mbKind_${i}" data-i="${i}" data-f="kind">
              ${optionHtml('pulley', t('mbKindPulley'), w.kind)}${optionHtml('idler', t('mbKindIdler'), w.kind)}
            </select>${chevron()}</div>
          </div>
          <div class="field">${sizeField}</div>
          <div class="field mb-field-wide">
            <label class="field-label" for="mbSide_${i}">${t('mbSide')}</label>
            <div class="select-wrap"><select id="mbSide_${i}" data-i="${i}" data-f="side">
              ${optionHtml('inside', t('mbSideInside'), w.side)}${optionHtml('outside', t('mbSideOutside'), w.side)}
            </select>${chevron()}</div>
          </div>
          <div class="field">
            <label class="field-label" for="mbX_${i}">X ${state.unit}</label>
            <input type="number" inputmode="decimal" id="mbX_${i}" data-i="${i}" data-f="x" step="${state.unit === 'in' ? 0.01 : 0.5}" value="${toU(w.x)}"${w.locked ? ' disabled' : ''}>
          </div>
          <div class="field">
            <label class="field-label" for="mbY_${i}">Y ${state.unit}</label>
            <input type="number" inputmode="decimal" id="mbY_${i}" data-i="${i}" data-f="y" step="${state.unit === 'in' ? 0.01 : 0.5}" value="${toU(w.y)}"${w.locked ? ' disabled' : ''}>
          </div>
        </div>
      </div>`;
    }).join('');
    renderTensionSelect();
    document.getElementById('mbAddPulley').disabled = n >= MAX_WHEELS;
    document.getElementById('mbAddIdler').disabled = n >= MAX_WHEELS;
  }

  function syncXYInputs(i) {
    const w = state.wheels[i];
    const xi = document.getElementById(`mbX_${i}`), yi = document.getElementById(`mbY_${i}`);
    if (xi && document.activeElement !== xi) xi.value = toU(w.x);
    if (yi && document.activeElement !== yi) yi.value = toU(w.y);
  }

  // 輸入超出範圍：標成無效（紅框＋螢幕閱讀器讀得到），先不套用
  function markInvalid(el, bad) {
    if (bad) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
    el.closest('.input-wrap')?.classList.toggle('is-invalid', bad);
  }
  listEl.addEventListener('input', e => {
    const el = e.target;
    const i = +el.dataset.i, f = el.dataset.f;
    if (!state.wheels[i] || !f || el.tagName !== 'INPUT') return;
    const v = parseFloat(el.value);
    const okRange = f === 'teeth' ? v >= 10 && v <= 200 : f === 'od' ? v >= 3 && v <= 300 : Math.abs(fromU(v)) <= COORD_MAX;
    markInvalid(el, !Number.isFinite(v) || !okRange);
    if (!Number.isFinite(v) || !okRange) return;
    if (f === 'teeth') state.wheels[i].teeth = Math.round(v);
    else if (f === 'od') state.wheels[i].od = v;
    else { state.wheels[i][f] = clampNum(fromU(v), -COORD_MAX, COORD_MAX, 0); userPlaced.add(state.wheels[i]); }
    typing(update);
  });

  listEl.addEventListener('change', e => {
    const el = e.target;
    const i = +el.dataset.i, f = el.dataset.f;
    if (!state.wheels[i] || el.tagName !== 'SELECT') return;
    state.wheels[i][f] = el.value;
    if (f === 'kind') {
      const w = state.wheels[i];
      if (!w.teeth) w.teeth = 18;
      if (!w.od) w.od = 22;
      renderList();
      const again = document.getElementById(`mbKind_${i}`);
      if (again) again.focus();
    }
    update();
  });

  listEl.addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const i = +btn.dataset.i;
    const ws = state.wheels;
    if (btn.dataset.act === 'toggle') {
      if (allOpen) { allOpen = false; expanded = i; } else expanded = expanded === i ? -1 : i;
      select(i, false);
      renderList();
      syncAllToggle();
      const b = listEl.querySelector(`button[data-act="toggle"][data-i="${i}"]`);
      if (b) b.focus();
      return;
    }
    if (btn.dataset.act === 'lock') {
      toggleLock(i);
      const b = listEl.querySelector(`button[data-act="lock"][data-i="${i}"]`);
      if (b) b.focus();
      return;
    }
    // 刪除或交換輪子時，目標與張緊設定裡的輪子編號要跟著改
    const remap = fn => {
      K().idx = fn(K().idx); K().ref = fn(K().ref);
      T().a = fn(T().a); T().b = fn(T().b);
    };
    const fixTension = () => {
      remap(v => (v === i ? -1 : (v > i ? v - 1 : v)));
      state = normalize(state); orderHint = null;
    };
    const swapT = (a, b) => remap(v => (v === a ? b : (v === b ? a : v)));
    if (btn.dataset.act === 'up' && i > 0) { [ws[i - 1], ws[i]] = [ws[i], ws[i - 1]]; swapT(i, i - 1); }
    else if (btn.dataset.act === 'down' && i < ws.length - 1) { [ws[i + 1], ws[i]] = [ws[i], ws[i + 1]]; swapT(i, i + 1); }
    else if (btn.dataset.act === 'remove' && ws.length > 2) { ws.splice(i, 1); fixTension(); selected = -1; expanded = -1; }
    else return;
    renderList();
    view.fitted = false;
    update();
  });

  function addWheel(kind) {
    if (state.wheels.length >= MAX_WHEELS) return;
    const ws = state.wheels;
    const cx = ws.reduce((a, w) => a + w.x, 0) / ws.length;
    const cy = ws.reduce((a, w) => a + w.y, 0) / ws.length;
    // 放在最長那段皮帶的中點外側，讓新輪一加入就接上皮帶、不和其他輪重疊
    let mx, my;
    if (sol && sol.valid && sol.segs.length) {
      const seg = sol.segs.reduce((a, b) => (b.len > a.len ? b : a));
      mx = (seg.p1.x + seg.p2.x) / 2; my = (seg.p1.y + seg.p2.y) / 2;
    } else {
      const a = ws[ws.length - 1], b = ws[0];
      mx = (a.x + b.x) / 2; my = (a.y + b.y) / 2;
    }
    let nx = mx - cx, ny = my - cy;
    const len = Math.hypot(nx, ny) || 1;
    nx /= len; ny /= len;
    const w = { kind, teeth: 18, od: 22, side: 'inside', x: 0, y: 0 };
    const push = physR(w) + 15;
    w.x = Math.round((mx + nx * push) * 2) / 2;
    w.y = Math.round((my + ny * push) * 2) / 2;
    ws.push(w);
    selected = ws.length - 1;
    renderList();
    view.fitted = false;
    update();
    select(selected, true);
  }
  document.getElementById('mbAddPulley').addEventListener('click', () => addWheel('pulley'));
  document.getElementById('mbAddIdler').addEventListener('click', () => addWheel('idler'));

  document.getElementById('mbAutoOrder').addEventListener('change', e => {
    state.autoOrder = e.target.checked;
    renderList();
    update();
  });
  listEl.addEventListener('focusin', e => {
    const card = e.target.closest('.mb-wheel');
    if (card) select(+card.dataset.i, false);
  });

  function select(i, scroll) {
    selected = i;
    if (scroll && !allOpen && expanded !== i) { expanded = i; renderList(); }
    listEl.querySelectorAll('.mb-wheel').forEach(el => el.classList.toggle('is-selected', +el.dataset.i === i));
    if (scroll && i >= 0) {
      const card = listEl.querySelector(`.mb-wheel[data-i="${i}"]`);
      if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    draw();
  }

  document.getElementById('mbBeltType').addEventListener('change', e => {
    state.beltType = ['double', 'chain25', 'chain35'].includes(e.target.value) ? e.target.value : 'single';
    renderStatic();
    renderList();
    syncTitle();
    update();
  });
  document.getElementById('mbPreset').addEventListener('change', e => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    const unit = state.unit;
    const wasChain = isChain(), chainType = state.beltType;
    const raw = clone(p);
    // 鏈條頁：範例沿用目前的鏈號，座標依鏈節距放大（齒數／節數不變），才不會變回皮帶
    if (wasChain) {
      const k = (chainType === 'chain35' ? CHAIN35.pitch : CHAIN25.pitch) / HTD5M.pitch;
      raw.beltType = chainType;
      raw.wheels.forEach(w => { w.x *= k; w.y *= k; if (w.kind === 'idler') { w.od = +(w.od * k).toFixed(1); w.side = w.side === 'outside' ? 'outside' : 'inside'; } });
      if (raw.target && raw.target.center) raw.target.center *= k;
    }
    state = normalize(raw); orderHint = null;
    state.unit = unit;
    currentSaveId = '';
    renderSaves();
    state.autoOrder = document.getElementById('mbAutoOrder').checked;
    selected = -1;
    expanded = -1;
    renderStatic();
    e.target.value = '';
    document.getElementById('mbBeltType').value = state.beltType;
    renderList();
    view.fitted = false;
    update();
  });
  document.getElementById('mbFit').addEventListener('click', () => { fitView(); draw(); });

  // 分享：網址與圖片
  function sharePayload() {
    const st = clone(state);
    st.wheels = st.wheels.map(w => {
      const o = { kind: w.kind, side: w.side, x: +(+w.x).toFixed(3), y: +(+w.y).toFixed(3) };
      if (w.kind === 'pulley') o.teeth = w.teeth; else o.od = w.od;
      if (w.locked) o.locked = true;
      return o;
    });
    return st;
  }
  document.getElementById('mbExportPng').addEventListener('click', async () => {
    if (!sol || !sol.valid) { toast(t('mbExportInvalid')); return; }
    const saved = { ...view };
    const savedSel = selected;
    selected = -1;
    fitView();
    drawNow();
    const TU = t('mbTeethUnit');
    const lines = [];
    if (T().mode === 'teeth') {
      const [ia, ib] = centerPair();
      const A = state.wheels[ia], B = state.wheels[ib];
      lines.push(`${t('mbStatTarget')} ${T().teeth} ${BU()} · ${fmtLen(sol.totalLen)}` + (A && B && ia !== ib ? ` · C-C ${t('mbWheel')} ${ia + 1}↔${ib + 1} ${fmtLen(Math.hypot(B.x - A.x, B.y - A.y))}` : ''));
    } else {
      lines.push(`${t('mbStatCenter')} ${fmtLen(T().center)} · ${t('mbStatBeltOut')} ${sol.teethDown} / ${sol.teethUp} ${BU()}`);
    }
    lines.push(`${t('mbStatLen')} ${fmtLen(sol.totalLen)} (${sol.teethExact.toFixed(2)} ${BU()}) · ${beltTypeLabel()}`);
    const rows = state.wheels.map((w, i) => {
      const r = sol.wheels[i];
      return [
        `${i + 1}${w.locked ? ' (' + t('mbLockedShort') + ')' : ''}`,
        w.kind === 'pulley' ? `${t('mbLegendPulley')} ${w.teeth}T` : `${t('mbLegendIdler')} Ø${w.od}`,
        w.side === 'inside' ? t('mbSideInShort') : t('mbSideOutShort'),
        `${toU(w.x)}, ${toU(w.y)} ${state.unit}`,
        r && !r.excluded && r.mesh !== null && r.contact === 'teeth' ? `${r.mesh} ${TU}` : '—'
      ];
    });
    await exportAnnotatedPng({
      canvas,
      title: t('mbExportTitle'),
      lines,
      table: { head: ['#', t('mbKind'), t('mbColSide'), 'X, Y', t('mbStatMesh')], rows },
      filename: `frc8725-belt-${new Date().toISOString().slice(0, 10)}.png`
    });
    Object.assign(view, saved);
    selected = savedSel;
    drawNow();
  });

  // ---------------------------------------------------------------
  // 我的配置（存在瀏覽器 localStorage，可匯出／匯入 JSON）
  // ---------------------------------------------------------------
  let currentSaveId = '';
  function loadSaves() {
    try {
      const raw = JSON.parse(localStorage.getItem(SAVES_KEY));
      return Array.isArray(raw) ? raw.filter(validSave) : [];
    } catch (_) { return []; }
  }
  function writeSaves(list) {
    try { localStorage.setItem(SAVES_KEY, JSON.stringify(list)); return true; } catch (_) { toast(t('mbSaveFailed')); return false; }
  }
  function validSave(e) {
    return e && typeof e.name === 'string' && validSetup(e.state);
  }
  function saveSummary() {
    const s = { mode: T().mode, wheels: state.wheels.length, teeth: null, center: null, length: null };
    if (sol && sol.valid) {
      s.length = +sol.totalLen.toFixed(2);
      s.teeth = T().mode === 'teeth' && T().teeth > 0 ? T().teeth : sol.teethDown;
      const [ia, ib] = centerPair();
      const A = state.wheels[ia], B = state.wheels[ib];
      if (A && B && ia !== ib) s.center = +Math.hypot(B.x - A.x, B.y - A.y).toFixed(2);
    }
    return s;
  }
  function saveMeta(e) {
    const m = e.summary || {};
    const parts = [fmt(t('mbSaveWheels'), { n: m.wheels || e.state.wheels.length })];
    if (m.teeth) parts.push(`${m.teeth} ${e.state && /^chain/.test(e.state.beltType) ? tBase('mbBeltUnit_chain') : tBase('mbBeltUnit')}`);
    if (m.center) parts.push(`C-C ${fmtLen(m.center)}`);
    const d = new Date(e.savedAt || 0);
    if (!Number.isNaN(d.getTime())) parts.push(d.toLocaleDateString());
    return parts.join(' · ');
  }
  function renderSaves() {
    const list = loadSaves();
    document.getElementById('mbSavesCount').textContent = String(list.length);
    const q = document.getElementById('mbSaveSearch').value.trim().toLowerCase().replace(/\s+/g, '');
    const shown = list
      .filter(e => !q || (e.name + saveMeta(e)).toLowerCase().replace(/\s+/g, '').includes(q))
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    const ul = document.getElementById('mbSaveList');
    if (!list.length) { ul.innerHTML = `<li class="mb-note mb-save-empty">${escapeHtml(t('mbSaveEmpty'))}</li>`; return; }
    if (!shown.length) { ul.innerHTML = `<li class="mb-note mb-save-empty">${escapeHtml(t('mbSaveNoMatch'))}</li>`; return; }
    ul.innerHTML = shown.map(e => `<li class="mb-save-item${e.id === currentSaveId ? ' is-current' : ''}">
        <span class="mb-save-name" title="${escapeHtml(e.name)}">${escapeHtml(e.name)}</span>
        <span class="mb-save-meta num">${escapeHtml(saveMeta(e))}</span>
        <button type="button" class="button button--sm" data-save-load="${escapeHtml(e.id)}">${escapeHtml(t('mbSaveLoad'))}</button>
        <button type="button" class="icon-button" data-save-code="${escapeHtml(e.id)}" aria-label="${escapeHtml(fmt(t('mbSaveCodeAria'), { name: e.name }))}" title="${escapeHtml(t('mbCopyCode'))}"><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-clipboard.svg#icon-clipboard"></use></svg></button>
        <button type="button" class="icon-button" data-save-del="${escapeHtml(e.id)}" aria-label="${escapeHtml(fmt(t('mbSaveDeleteAria'), { name: e.name }))}" title="${escapeHtml(t('mbSaveDelete'))}"><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-close.svg#icon-close"></use></svg></button>
      </li>`).join('');
  }
  async function saveCurrent() {
    const input = document.getElementById('mbSaveName');
    const s = saveSummary();
    let name = input.value.trim();
    if (!name) name = fmt(t('mbSaveDefaultName'), { n: s.wheels, z: s.teeth || '?' });
    const list = loadSaves();
    const same = list.find(e => e.name === name);
    if (same) {
      const ok = await confirmDialog({
        title: t('mbSaveOverwriteTitle'),
        message: fmt(t('mbSaveOverwriteMsg'), { name }),
        confirmLabel: t('mbSaveOverwriteOk'),
        cancelLabel: t('cancel'),
        tone: 'primary'
      });
      if (!ok) return;
    }
    const entry = {
      id: same ? same.id : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name, savedAt: Date.now(), summary: s, state: clone(state)
    };
    const next = same ? list.map(e => (e.id === same.id ? entry : e)) : [...list, entry];
    if (!writeSaves(next)) return;
    currentSaveId = entry.id;
    input.value = '';
    renderSaves();
    toast(fmt(t(same ? 'mbSaveUpdated' : 'mbSaveDone'), { name }));
  }
  function loadSave(id) {
    const e = loadSaves().find(x => x.id === id);
    if (!e) return;
    state = normalize(clone(e.state)); orderHint = null;
    currentSaveId = e.id;
    selected = -1;
    expanded = -1;
    renderStatic();
    syncTitle();
    document.getElementById('mbBeltType').value = state.beltType;
    renderList();
    view.fitted = false;
    update();
    renderSaves();
    toast(fmt(t('mbSaveLoaded'), { name: e.name }));
  }
  async function deleteSave(id) {
    const list = loadSaves();
    const e = list.find(x => x.id === id);
    if (!e) return;
    const ok = await confirmDialog({
      title: t('mbSaveDeleteTitle'),
      message: fmt(t('mbSaveDeleteMsg'), { name: e.name }),
      confirmLabel: t('mbSaveDelete'),
      cancelLabel: t('cancel'),
      tone: 'danger'
    });
    if (!ok) return;
    if (!writeSaves(list.filter(x => x.id !== id))) return;
    if (currentSaveId === id) currentSaveId = '';
    renderSaves();
  }
  document.getElementById('mbSaveBtn').addEventListener('click', saveCurrent);
  document.getElementById('mbSaveName').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveCurrent(); } });
  document.getElementById('mbSaveSearch').addEventListener('input', renderSaves);
  document.getElementById('mbSaveList').addEventListener('click', e => {
    const l = e.target.closest('[data-save-load]');
    if (l) { loadSave(l.dataset.saveLoad); return; }
    const c = e.target.closest('[data-save-code]');
    if (c) { const it = loadSaves().find(x => x.id === c.dataset.saveCode); if (it) copyCodeFor(it.state); return; }
    const d = e.target.closest('[data-save-del]');
    if (d) deleteSave(d.dataset.saveDel);
  });
  async function copyCodeFor(st) {
    const code = await encodeCode('B', st);
    showCodeDialog(code, t, toast);
  }

  // ---------------------------------------------------------------
  // 單位（內部一律 mm）
  // ---------------------------------------------------------------
  const MM_PER_IN = 25.4;
  const toU = mm => (state.unit === 'in' ? +(mm / MM_PER_IN).toFixed(4) : +(+mm).toFixed(2));
  const fromU = v => (state.unit === 'in' ? v * MM_PER_IN : v);
  const fmtLen = mm => (state.unit === 'in' ? `${(mm / MM_PER_IN).toFixed(3)} in` : `${mm.toFixed(2)} mm`);

  // ---------------------------------------------------------------
  // 目標：齒數（調整張緊輪或中心距）或中心距（列出建議皮帶）
  // ---------------------------------------------------------------
  const T = () => state.target;
  // 傳動件規格：HTD-5M 皮帶（單面／雙面）或 #25／#35 鏈條
  const isChain = () => state.beltType === 'chain25' || state.beltType === 'chain35';
  const SPEC = () => (state.beltType === 'chain25' ? CHAIN25 : (state.beltType === 'chain35' ? CHAIN35 : HTD5M));
  const BT = () => (state.beltType === 'double' ? 'double' : 'single');
  const physR = w => physicalRadius(w, SPEC());
  const K = () => state.tension;
  function targetLen() { return T().teeth * SPEC().pitch; }
  function tensionUsable() {
    const k = K().idx;
    return T().mode === 'teeth' && k >= 0 && state.wheels[k] && !state.wheels[k].locked && sol && sol.valid && sol.order.includes(k) && T().teeth > 0;
  }

  // 固定目前的繞行順序，把輪 k 放到 (x, y) 時的皮帶長度；不可行時回傳 NaN
  function lengthWithWheelAt(k, x, y) {
    const ws = sol.order.map(i => (i === k ? { ...state.wheels[i], x, y } : state.wheels[i]));
    const me = { ...state.wheels[k], x, y };
    const pr = physR(me);
    for (let i = 0; i < state.wheels.length; i++) {
      if (i === k) continue;
      const o = state.wheels[i];
      if (Math.hypot(o.x - x, o.y - y) < pr + physR(o)) return NaN;
    }
    // 只接受實際可行的位置：輪子要真的壓到皮帶，皮帶不能交叉或反折
    const r = solveMultiBelt(ws, BT(), SPEC(), { ccw: state.autoOrder });
    if (!r.valid || r.crossed) return NaN;
    if (r.warnings.some(w => w.code === 'wrapSuspicious' || w.code === 'noContact')) return NaN;
    return r.totalLen;
  }
  const lengthWithTensionAt = (x, y) => lengthWithWheelAt(K().idx, x, y);

  // 牛頓法：沿長度梯度把輪子推到 L = 目標（自由方向）
  function projectToLocus(k, x, y, Ltarget) {
    const f0 = (px, py) => lengthWithWheelAt(k, px, py);
    const h = 0.05;
    for (let it = 0; it < 40; it++) {
      const L = f0(x, y);
      if (!Number.isFinite(L)) return null;
      const f = L - Ltarget;
      if (Math.abs(f) < 0.002) return { x, y };
      const gx = (f0(x + h, y) - f0(x - h, y)) / (2 * h);
      const gy = (f0(x, y + h) - f0(x, y - h)) / (2 * h);
      const g2 = gx * gx + gy * gy;
      if (!Number.isFinite(g2) || g2 < 1e-9) return null;
      let step = f / g2;
      const maxStep = 20 / Math.sqrt(g2);
      if (Math.abs(step) > maxStep) step = Math.sign(step) * maxStep;
      x -= step * gx; y -= step * gy;
    }
    return Math.abs(f0(x, y) - Ltarget) < 0.05 ? { x, y } : null;
  }

  // 沿固定方向找 L = 目標：由近到遠往兩邊掃描，回傳最靠近起點的解。
  // 處理三種情況：(1) 樣本點本身就幾乎等於目標；(2) 變號區間（二分法，碰到不可行點就往可行那側縮）；
  // (3) 相切根：|g| 出現局部最小且很小時，用黃金分割把它找出來。掃描範圍隨目標長度放大。
  function solveAlong(k, x0, y0, dx, dy, Ltarget) {
    const g = tt => lengthWithWheelAt(k, x0 + dx * tt, y0 + dy * tt) - Ltarget;
    const TOL = 0.002;
    const g0 = g(0);
    if (Number.isFinite(g0) && Math.abs(g0) < TOL) return { x: x0, y: y0 };
    const MAX = Math.max(600, Ltarget * 0.6);
    const STEP = Math.max(0.5, MAX / 1200);
    const at = tt => ({ x: x0 + dx * tt, y: y0 + dy * tt });
    const bisect = (a, b, ga) => {
      let lo = a, hi = b, glo = ga;
      for (let it = 0; it < 60 && Math.abs(hi - lo) > 1e-5; it++) {
        const mid = (lo + hi) / 2, gm = g(mid);
        if (!Number.isFinite(gm)) { hi = mid; continue; } // 不可行：往已知可行的 lo 那側縮
        if (Math.abs(gm) < TOL) return mid;
        if ((gm < 0) === (glo < 0)) { lo = mid; glo = gm; } else hi = mid;
      }
      const tt = (lo + hi) / 2, gt = g(tt);
      return Number.isFinite(gt) && Math.abs(gt) < 0.05 ? tt : null;
    };
    const golden = (a, b) => {
      const R = 0.6180339887;
      const h = tt => { const v = Math.abs(g(tt)); return Number.isFinite(v) ? v : Infinity; };
      if (a > b) [a, b] = [b, a];
      for (let it = 0; it < 50; it++) {
        const c = b - R * (b - a), d = a + R * (b - a);
        if (h(c) < h(d)) b = d; else a = c;
      }
      const tt = (a + b) / 2, gt = g(tt);
      return Number.isFinite(gt) && Math.abs(gt) < 0.05 ? tt : null;
    };
    const prev = { 1: { t: 0, g: g0, pg: NaN }, [-1]: { t: 0, g: g0, pg: NaN } };
    for (let d = STEP; d <= MAX + 1e-9; d += STEP) {
      for (const sgn of [1, -1]) {
        const P = prev[sgn], b = sgn * d, gb = g(b);
        let root = null;
        if (Number.isFinite(gb) && Math.abs(gb) < TOL) root = b;
        else if (Number.isFinite(P.g) && Number.isFinite(gb) && (P.g < 0) !== (gb < 0)) root = bisect(P.t, b, P.g);
        else if (Number.isFinite(P.g) && !Number.isFinite(gb)) {
          // 前面可行、這裡不可行：在可行邊界附近可能剛好有根
          let lo = P.t, hi = b;
          for (let it = 0; it < 30; it++) { const m = (lo + hi) / 2; if (Number.isFinite(g(m))) lo = m; else hi = m; }
          const ge = g(lo);
          if (Number.isFinite(ge) && (Math.abs(ge) < TOL || (ge < 0) !== (P.g < 0))) root = Math.abs(ge) < TOL ? lo : bisect(P.t, lo, P.g);
        } else if (Number.isFinite(P.pg) && Number.isFinite(P.g) && Number.isFinite(gb) &&
          Math.abs(P.g) < Math.abs(P.pg) && Math.abs(P.g) < Math.abs(gb) && Math.abs(P.g) < STEP) {
          // |g| 局部最小：可能是相切根
          root = golden(P.t - sgn * STEP, b);
        }
        if (root !== null) return at(root);
        P.pg = P.g; P.t = b; P.g = gb;
      }
    }
    return null;
  }

  function axisDir(k, axis, ref, px, py) {
    if (axis === 'x') return [1, 0];
    if (axis === 'y') return [0, 1];
    const r = state.wheels[ref] || state.wheels[0];
    const vx = px - r.x, vy = py - r.y;
    const L = Math.hypot(vx, vy);
    return L < 1e-6 ? [1, 0] : [vx / L, vy / L];
  }

  // 把輪 k 調整到皮帶長 = Ltarget；(px, py) 是起點或拖曳位置
  function solveWheelFor(k, axis, ref, px, py, Ltarget) {
    if (axis === 'free') return projectToLocus(k, px, py, Ltarget);
    const [dx, dy] = axisDir(k, axis, ref, px, py);
    return solveAlong(k, px, py, dx, dy, Ltarget);
  }

  // 目標齒數：自動保持張緊
  function applyTension() {
    if (!K().auto || !tensionUsable()) return false;
    const k = K().idx, w = state.wheels[k];
    if (Math.abs(sol.totalLen - targetLen()) < 0.005) return false;
    const p = solveWheelFor(k, K().axis, K().ref, w.x, w.y, targetLen());
    if (!p) return false;
    w.x = +p.x.toFixed(3); w.y = +p.y.toFixed(3);
    return true;
  }

  // 目標中心距：把輪 b 沿 a→b 方向放到指定距離
  function applyCenter() {
    const { a, b, center } = T();
    if (T().mode !== 'center' || a === b || !state.wheels[a] || !state.wheels[b] || !(center > 0)) return false;
    let A = state.wheels[a], B = state.wheels[b];
    if (B.locked && A.locked) return false;
    if (B.locked) [A, B] = [B, A];
    const vx = B.x - A.x, vy = B.y - A.y, L = Math.hypot(vx, vy);
    if (Math.abs(L - center) < 0.0005) return false;
    const ux = L < 1e-6 ? 1 : vx / L, uy = L < 1e-6 ? 0 : vy / L;
    B.x = +(A.x + ux * center).toFixed(3); B.y = +(A.y + uy * center).toFixed(3);
    return true;
  }

  // 把輪 k 放到 (x, y) 時沒有干涉（輪子不重疊、皮帶不碰到其他輪子）
  function clearAt(k, x, y) {
    const ws = state.wheels.map((w, i) => (i === k ? { ...w, x, y } : w));
    const s2 = solve(ws, true);
    if (!s2.valid) return false;
    const dep = interferenceDepth(ws, s2, SPEC());
    return dep.overlap <= 0 && dep.belt <= 0;
  }

  // 目標中心距模式：要換成較長／較短皮帶時，各需要調多少
  function suggestions() {
    if (!sol || !sol.valid) return [];
    const { a, b } = T();
    const useT = K().idx >= 0 && sol.order.includes(K().idx);
    const swap = !useT && state.wheels[b] && state.wheels[b].locked && state.wheels[a] && !state.wheels[a].locked;
    const k = useT ? K().idx : (swap ? a : b);
    const axis = useT ? K().axis : 'line';
    const ref = useT ? K().ref : (swap ? b : a);
    if (!state.wheels[k] || !sol.order.includes(k)) return [];
    const w = state.wheels[k];
    return [sol.teethUp, sol.teethDown].filter((v, i, arr) => arr.indexOf(v) === i).map(teeth => {
      const p = solveWheelFor(k, axis, ref, w.x, w.y, teeth * SPEC().pitch);
      if (!p || !clearAt(k, p.x, p.y)) return { teeth, ok: false };
      const move = Math.hypot(p.x - w.x, p.y - w.y);
      const A = state.wheels[a];
      const dc = useT ? null : Math.hypot(p.x - A.x, p.y - A.y) - Math.hypot(w.x - A.x, w.y - A.y);
      return { teeth, ok: true, k, move, dc, useT };
    });
  }

  function wheelOptions(current, withNone) {
    return (withNone ? optionHtml('-1', t('mbTensionNone'), String(current)) : '') + state.wheels.map((w, i) => {
      const label = `${t('mbWheel')} ${i + 1} · ${w.kind === 'pulley' ? w.teeth + 'T' : 'Ø' + w.od}${w.locked ? ' · ' + t('mbLockedShort') : ''}`;
      const html = optionHtml(String(i), label, String(current));
      return withNone && w.locked ? html.replace('<option ', '<option disabled ') : html;
    }).join('');
  }

  function renderTargetForm() {
    const tm = T().mode;
    document.getElementById('mbTargetMode').value = tm;
    document.getElementById('mbTeethGroup').hidden = tm !== 'teeth';
    document.getElementById('mbCenterGroup').hidden = tm !== 'center';
    const tt = document.getElementById('mbTargetTeeth');
    if (document.activeElement !== tt) tt.value = T().teeth || '';
    setText('mbTargetTeethMm', T().teeth > 0 ? `= ${fmtLen(targetLen())}` : '');
    document.getElementById('mbTensionWheel').innerHTML = wheelOptions(K().idx, true);
    document.getElementById('mbTensionAxis').value = K().axis;
    document.getElementById('mbTensionRef').innerHTML = wheelOptions(K().ref, false);
    document.getElementById('mbTensionRefField').hidden = K().axis !== 'line';
    document.getElementById('mbTensionAuto').checked = !!K().auto;
    document.getElementById('mbTensionFields').hidden = K().idx < 0;
    document.getElementById('mbCenterA').innerHTML = wheelOptions(T().a, false);
    document.getElementById('mbCenterB').innerHTML = wheelOptions(T().b, false);
    const ci = document.getElementById('mbCenterDist');
    if (document.activeElement !== ci && state.wheels[T().a] && state.wheels[T().b]) {
      const A = state.wheels[T().a], B = state.wheels[T().b];
      ci.value = toU(Math.hypot(B.x - A.x, B.y - A.y));
    }
    setText('mbCenterUnit', state.unit);
    document.getElementById('mbUnit').value = state.unit;
  }
  // 舊名稱相容（其他地方仍會呼叫）
  const renderTensionSelect = renderTargetForm;

  function suggestionHtml(withHead) {
    const list = suggestions();
    if (!list.length) return '';
    return (withHead ? `<p class="mb-note">${t('mbSugHead')}</p>` : '') + list.map(sg => {
      if (!sg.ok) return `<div class="mb-sug"><span class="num"><b>${sg.teeth} ${BU()}</b> · ${fmtLen(sg.teeth * SPEC().pitch)}</span><span class="mb-note">${t('mbSugFail')}</span>
        <button type="button" class="button button--sm" data-apply="${sg.teeth}">${t('mbSugApply')}</button></div>`;
      const how = sg.move < 0.05 ? t('mbSugNow') : sg.useT
        ? fmt(t('mbSugMove'), { n: sg.k + 1, d: fmtLen(sg.move) })
        : fmt(t('mbSugCenter'), { d: (sg.dc > 0 ? '+' : '') + fmtLen(sg.dc) });
      return `<div class="mb-sug"><span class="num"><b>${sg.teeth} ${BU()}</b> · ${fmtLen(sg.teeth * SPEC().pitch)}</span><span class="mb-note">${how}</span>
        <button type="button" class="button button--sm" data-apply="${sg.teeth}">${t('mbSugApply')}</button></div>`;
    }).join('');
  }

  function renderTensionStatus() {
    const sugT = document.getElementById('mbSuggestTeeth');
    sugT.innerHTML = '';
    const el = document.getElementById('mbTensionStatus');
    const btn = document.getElementById('mbSnapNow');
    const sugEl = document.getElementById('mbSuggest');
    if (T().mode === 'center') {
      el.textContent = '';
      sugEl.innerHTML = suggestionHtml();
      return;
    }
    sugEl.innerHTML = '';
    if (K().idx < 0 || !sol || !sol.valid) {
      el.textContent = K().idx < 0 ? t('mbPickTension') : ''; el.className = 'mb-note'; btn.disabled = true;
      if (K().idx < 0 && sol && sol.valid && Math.abs(sol.totalLen - targetLen()) > 0.05) sugT.innerHTML = suggestionHtml(true);
      return;
    }
    if (!sol.order.includes(K().idx)) {
      el.textContent = t('mbTensionNoContact');
      el.className = 'mb-note mb-bad';
      btn.disabled = true;
      return;
    }
    const Lt = targetLen(), L = sol.totalLen, d = L - Lt;
    const ok = Math.abs(d) <= 0.05;
    el.className = ok ? 'mb-note mb-good' : 'mb-note mb-bad';
    el.textContent = ok ? fmt(t('mbTensionOk'), { l: fmtLen(L), t: fmtLen(Lt) })
      : fmt(t(K().auto ? 'mbTensionCant' : 'mbTensionDiff'), { l: fmtLen(L), t: fmtLen(Lt), d: (d > 0 ? '+' : '') + fmtLen(d) });
    btn.disabled = ok;
    if (!ok) sugT.innerHTML = suggestionHtml(true);
  }

  function scheduleLocus() {
    clearTimeout(locusTimer);
    if (!tensionUsable() || K().axis !== 'free') { locus = { key: '', lines: [] }; return; }
    const k = K().idx;
    const key = JSON.stringify([state.wheels.map((w, i) => (i === k ? [w.kind, w.teeth, w.od, w.side] : w)), sol.order, T().teeth, state.beltType]);
    if (key === locus.key) return;
    locusTimer = setTimeout(() => { computeLocus(key); draw(); }, 60);
  }

  // 在輪組外框（再往外 120 mm）取格點，用 marching squares 畫出 L = 目標 的等值線
  function computeLocus(key) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    state.wheels.forEach(w => {
      minX = Math.min(minX, w.x); maxX = Math.max(maxX, w.x);
      minY = Math.min(minY, w.y); maxY = Math.max(maxY, w.y);
    });
    // 外框隨目標長度放大（長皮帶的張緊輪可能要移很遠）；格點數有上限，避免細長配置算太久
    const pad = Math.max(120, targetLen() * 0.25);
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    const W = Math.max(1, maxX - minX), H = Math.max(1, maxY - minY);
    const NX = W >= H ? 170 : Math.max(40, Math.round(170 * W / H));
    const NY = W >= H ? Math.max(40, Math.round(170 * H / W)) : 170;
    const dx = (maxX - minX) / NX, dy = (maxY - minY) / NY;
    const Lt = targetLen();
    const f = new Float64Array((NX + 1) * (NY + 1));
    for (let j = 0; j <= NY; j++) {
      for (let i = 0; i <= NX; i++) {
        f[j * (NX + 1) + i] = lengthWithTensionAt(minX + i * dx, minY + j * dy) - Lt;
      }
    }
    const lines = [];
    const P = (i, j) => ({ x: minX + i * dx, y: minY + j * dy });
    const lerp = (a, b, fa, fb) => { const u = fa / (fa - fb); return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }; };
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const v = [f[j * (NX + 1) + i], f[j * (NX + 1) + i + 1], f[(j + 1) * (NX + 1) + i + 1], f[(j + 1) * (NX + 1) + i]];
        if (v.some(x => !Number.isFinite(x))) continue;
        const c = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
        const pts = [];
        for (let e = 0; e < 4; e++) {
          const a = v[e], b = v[(e + 1) % 4];
          if ((a < 0) !== (b < 0)) pts.push(lerp(c[e], c[(e + 1) % 4], a, b));
        }
        if (pts.length === 2) lines.push(pts);
        else if (pts.length === 4) { lines.push([pts[0], pts[1]]); lines.push([pts[2], pts[3]]); }
      }
    }
    // 拿掉張緊輪放在那裡會讓皮帶碰到其他輪子（干涉）的軌跡段
    const k = K().idx;
    locus = { key, lines: lines.filter(([a, b]) => clearAt(k, (a.x + b.x) / 2, (a.y + b.y) / 2)) };
  }

  function snapTensionNow() {
    if (!tensionUsable()) return;
    const k = K().idx, w = state.wheels[k];
    const p = solveWheelFor(k, K().axis, K().ref, w.x, w.y, targetLen());
    if (!p) { toast(t('mbTensionFail')); return; }
    w.x = +p.x.toFixed(3); w.y = +p.y.toFixed(3);
    update();
    renderList();
  }

  function onTargetChange() {
    renderTargetForm();
    renderList();
    update();
  }
  document.getElementById('mbTargetMode').addEventListener('change', e => {
    T().mode = e.target.value === 'center' ? 'center' : 'teeth';
    if (T().mode === 'teeth' && !(T().teeth > 0) && sol && sol.valid) T().teeth = sol.teethUp;
    onTargetChange();
  });
  const setTeeth = v => {
    if (!Number.isFinite(v) || v < 20 || v > 2000) return;
    T().teeth = Math.round(v);
    onTargetChange();
  };
  document.getElementById('mbTargetTeeth').addEventListener('input', e => {
    const v = +e.target.value;
    markInvalid(e.target, !Number.isFinite(v) || v < 20 || v > 2000 || e.target.value === '');
    typing(() => setTeeth(v));
  });
  document.getElementById('mbTeethMinus').addEventListener('click', () => setTeeth((T().teeth || (sol && sol.teethDown) || 60) - 1));
  document.getElementById('mbTeethPlus').addEventListener('click', () => setTeeth((T().teeth || (sol && sol.teethUp) || 60) + 1));
  document.getElementById('mbTensionWheel').addEventListener('change', e => {
    K().idx = +e.target.value;
    if (K().idx >= 0 && K().ref === K().idx) K().ref = K().idx === 0 ? 1 : 0;
    onTargetChange();
  });
  document.getElementById('mbTensionAxis').addEventListener('change', e => { K().axis = e.target.value; onTargetChange(); });
  document.getElementById('mbTensionRef').addEventListener('change', e => { K().ref = +e.target.value; onTargetChange(); });
  document.getElementById('mbTensionAuto').addEventListener('change', e => { K().auto = e.target.checked; onTargetChange(); });
  document.getElementById('mbSnapNow').addEventListener('click', snapTensionNow);
  document.getElementById('mbCenterA').addEventListener('change', e => { T().a = +e.target.value; onTargetChange(); });
  document.getElementById('mbCenterB').addEventListener('change', e => { T().b = +e.target.value; onTargetChange(); });
  document.getElementById('mbCenterDist').addEventListener('input', e => {
    const v = fromU(+e.target.value);
    markInvalid(e.target, !Number.isFinite(v) || v <= 0 || v > COORD_MAX * 2);
    if (!Number.isFinite(v) || v <= 0 || v > COORD_MAX * 2) return;
    T().center = v;
    typing(update);
    renderList();
  });
  const onSuggestClick = e => {
    const btn = e.target.closest('button[data-apply]');
    if (!btn) return;
    T().teeth = +btn.dataset.apply;
    T().mode = 'teeth';
    if (K().idx < 0 || !sol.order.includes(K().idx)) { K().idx = T().b; K().axis = 'line'; K().ref = T().a; }
    K().auto = true;
    onTargetChange();
    toast(fmt(t('mbTeethDragged'), { n: T().teeth }));
  };
  document.getElementById('mbSuggest').addEventListener('click', onSuggestClick);
  document.getElementById('mbSuggestTeeth').addEventListener('click', onSuggestClick);
  document.getElementById('mbUnit').addEventListener('change', e => {
    state.unit = e.target.value === 'in' ? 'in' : 'mm';
    renderStatic();
    renderList();
    update();
  });

  // ---------------------------------------------------------------
  // 上一步／下一步
  // ---------------------------------------------------------------
  function recordNow() {
    const snap = JSON.stringify(state);
    if (hist.stack[hist.ptr] === snap) return;
    // 一鍵修復的第二輪以後：跟第一輪合併成同一步
    if (hist.merge && hist.ptr > 0) { hist.stack = hist.stack.slice(0, hist.ptr); hist.ptr--; }
    hist.stack = hist.stack.slice(0, hist.ptr + 1);
    hist.stack.push(snap);
    if (hist.stack.length > 80) hist.stack.shift();
    hist.ptr = hist.stack.length - 1;
    syncHistButtons();
  }
  function scheduleRecord() {
    if (hist.restoring) return;
    clearTimeout(hist.timer);
    hist.pending = true;
    hist.timer = setTimeout(() => { hist.pending = false; recordNow(); }, 350);
  }
  function syncHistButtons() {
    document.getElementById('mbUndo').disabled = hist.ptr <= 0;
    document.getElementById('mbRedo').disabled = hist.ptr >= hist.stack.length - 1;
  }
  function restore(ptr) {
    if (ptr < 0 || ptr >= hist.stack.length) return;
    clearTimeout(hist.timer);
    hist.ptr = ptr;
    hist.restoring = true;
    state = normalize(JSON.parse(hist.stack[ptr])); orderHint = null;
    selected = -1;
    renderStatic();
    renderList();
    update();
    // 載入後的狀態（normalize、自動張緊）可能跟存的字串有些微差異；用載入後的樣子覆蓋這一格，
    // 不然下一次按上一步時會被當成「新的修改」，把後面的歷史截掉，變成只能退一步
    hist.stack[ptr] = JSON.stringify(state);
    hist.restoring = false;
    syncHistButtons();
  }
  function undo() {
    clearTimeout(hist.timer);
    if (hist.pending) { hist.pending = false; recordNow(); } // 還沒記錄的打字先記下來
    restore(hist.ptr - 1);
  }
  function redo() { restore(hist.ptr + 1); }
  document.getElementById('mbUndo').addEventListener('click', undo);
  warnEl.addEventListener('click', e => {
    if (e.target.closest('[data-autofix]')) autoFix();
    else if (e.target.closest('[data-improve-toggle]')) { improveOpen = !improveOpen; renderResults(); warnEl.querySelector('[data-improve-toggle]')?.focus(); }
    else if (e.target.closest('[data-reorder]')) { orderHint = null; update(); toast(t('mbReordered')); }
  });
  // 畫布上的按鈕：有錯誤就直接修；只有提醒時在按鈕下方彈出「改善提醒」面板（裡面的「一鍵修改」才會改）
  function popEl() { return document.getElementById('mbImprovePop'); }
  function renderImprovePop() {
    const ft = fixTargets();
    const list = ft.tips.map(x => `<li><span>${escapeHtml(x.text)}</span>${x.tip ? `<span class="mb-note">${escapeHtml(x.tip)}</span>` : ''}</li>`).join('');
    popEl().innerHTML = `<div class="mb-improve-pop-head"><span id="mbImprovePopTitle">${escapeHtml(fmt(t('mbImproveCount'), { n: ft.tips.length }))}</span>`
      + `<button type="button" class="icon-button" data-pop-close aria-label="${escapeHtml(t('codeShowClose'))}" title="${escapeHtml(t('codeShowClose'))}"><svg aria-hidden="true" viewBox="0 0 24 24" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`
      + `<ul class="mb-improve-list">${list}</ul>`
      + `<div class="mb-fix-row"><button type="button" class="button button--sm button--primary" data-autofix data-improve-apply>${escapeHtml(t('mbImproveApply'))}</button><span class="mb-note">${escapeHtml(t('mbImproveHint'))}</span></div>`;
  }
  function placeImprovePop() {
    const btn = document.getElementById('mbAutoFix');
    const pane = popEl().offsetParent;
    if (!btn || !pane) return;
    const br = btn.getBoundingClientRect(), pr = pane.getBoundingClientRect();
    const w = popEl().offsetWidth;
    const left = Math.max(8, Math.min(br.left - pr.left, pr.width - w - 8));
    popEl().style.left = left + 'px';
    popEl().style.top = (br.bottom - pr.top + 8) + 'px';
  }
  function setImprovePop(open) {
    improvePopOpen = open && !!sol && needsFix() && !fixTargets().danger;
    if (improvePopOpen) { renderImprovePop(); popEl().hidden = false; placeImprovePop(); }
    else popEl().hidden = true;
    document.getElementById('mbAutoFix').setAttribute('aria-expanded', String(improvePopOpen));
  }
  document.getElementById('mbAutoFix').addEventListener('click', () => {
    if (!fixing && sol && needsFix() && !fixTargets().danger) {
      setImprovePop(!improvePopOpen);
      if (improvePopOpen) popEl().querySelector('[data-improve-apply]')?.focus();
      return;
    }
    autoFix();
  });
  popEl().addEventListener('click', e => {
    if (e.target.closest('[data-pop-close]')) { setImprovePop(false); document.getElementById('mbAutoFix').focus(); }
    else if (e.target.closest('[data-improve-apply]')) autoFix();
  });
  document.addEventListener('pointerdown', e => {
    if (improvePopOpen && !popEl().contains(e.target) && !e.target.closest('#mbAutoFix')) setImprovePop(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && improvePopOpen) { setImprovePop(false); document.getElementById('mbAutoFix').focus(); }
  });
  window.addEventListener('resize', () => { if (improvePopOpen) placeImprovePop(); });
  document.getElementById('mbRedo').addEventListener('click', redo);

  // 全部展開／收起、左側面板收起
  function syncAllToggle() {
    const b = document.getElementById('mbToggleAll');
    b.textContent = allOpen ? t('mbCollapseAll') : t('mbExpandAll');
    b.setAttribute('aria-pressed', String(allOpen));
  }
  document.getElementById('mbToggleAll').addEventListener('click', () => {
    allOpen = !allOpen;
    if (!allOpen) expanded = selected;
    renderList();
    syncAllToggle();
  });
  function syncPaneToggle() {
    const collapsed = root.classList.contains('is-pane-collapsed');
    const b = document.getElementById('mbPaneToggle');
    b.setAttribute('aria-expanded', String(!collapsed));
    document.getElementById('mbPaneToggleText').textContent = collapsed ? t('mbShowPane') : t('mbHidePane');
  }
  document.getElementById('mbPaneToggle').addEventListener('click', () => {
    root.classList.toggle('is-pane-collapsed');
    syncPaneToggle();
    view.fitted = false;
    requestAnimationFrame(() => { fitView(); draw(); });
  });

  // ---------------------------------------------------------------
  // 計算與結果
  // ---------------------------------------------------------------
  function warningText(w) {
    const n = w.index + 1;
    switch (w.code) {
      case 'pulleyOnBack': return { level: 'danger', text: fmt(t('mbWarnPulleyOnBack'), { n }) };
      case 'lowMesh': return { level: w.mesh < 3 ? 'danger' : 'warning', text: fmt(t(w.mesh < 3 ? 'mbErrLowMesh' : 'mbWarnLowMesh'), { n, m: w.mesh }) };
      case 'wrapSuspicious': return { level: 'danger', text: fmt(t('mbWarnWrap'), { n }) };
      case 'noContact': return { level: 'warning', text: fmt(t('mbWarnNoContact'), { n }) };
      case 'spanHitsWheel': return { level: 'danger', text: fmt(t('mbWarnSpan'), { n, f: w.from + 1, t: w.to + 1 }) };
      case 'pathCrossed': return { level: 'warning', text: t('mbWarnCrossed') };
      case 'notOnBelt': return { level: 'warning', text: fmt(t('mbWarnNotOnBelt'), { n }) };
      case 'outsideNoContact': return { level: 'danger', text: fmt(t('mbErrOutsideNoContact'), { n }) };
      case 'beltHitsWheel': return { level: 'danger', text: w.from === w.to ? fmt(t('mbErrHitArc'), { n, f: w.from + 1 }) : fmt(t('mbErrHit'), { n, f: w.from + 1, t: w.to + 1 }) };
      case 'wheelsOverlap': return { level: 'danger', text: fmt(t('mbErrWheelsOverlap'), { a: w.a + 1, b: w.b + 1 }) };
      default: return { level: 'warning', text: w.code };
    }
  }

  function setText(id, txt) { const el = document.getElementById(id); if (el) el.textContent = txt; }

  // 上排主格：只顯示「應變變因」（使用者輸入的目標不重複顯示）
  function centerPair() {
    const n = state.wheels.length;
    const k = K().idx;
    if (T().mode === 'teeth' && k >= 0 && k < n) {
      let r = K().ref;
      if (!(r >= 0 && r < n) || r === k) r = k === 0 ? 1 : 0;
      return [r, k];
    }
    return [T().a, T().b];
  }
  function renderMainTile(L) {
    const TU = t('mbTeethUnit');
    const lab = document.getElementById('mbStatMainLabel');
    const tag = document.getElementById('mbStatMainTag');
    if (T().mode === 'center') {
      lab.textContent = t('mbStatBeltOut');
      tag.textContent = 'BELT';
      const up = sol.teethUp, down = sol.teethDown;
      setText('mbResMain', up === down ? `${up} ${BU()}` : `${down} / ${up} ${BU()}`);
      setText('mbResMainNote', up === down ? t('mbTensionOkShort')
        : fmt(t('mbBeltOutNote'), { x: sol.teethExact.toFixed(2), d: fmtLen(L - down * SPEC().pitch), u: fmtLen(up * SPEC().pitch - L) }));
      return;
    }
    lab.textContent = t('mbStatCenterOut');
    tag.textContent = 'C-C';
    const [ia, ib] = centerPair();
    const A = state.wheels[ia], B = state.wheels[ib];
    if (!A || !B || ia === ib) { setText('mbResMain', '--'); setText('mbResMainNote', ''); return; }
    setText('mbResMain', fmtLen(Math.hypot(B.x - A.x, B.y - A.y)));
    const pair = `${t('mbWheel')} ${ia + 1} ↔ ${t('mbWheel')} ${ib + 1}`;
    if (T().teeth > 0) {
      const d = L - targetLen();
      const st = Math.abs(d) <= 0.05 ? t('mbTensionOkShort') : fmt(t('mbOffBy'), { d: (d > 0 ? '+' : '') + fmtLen(d) });
      setText('mbResMainNote', `${pair} · ${st}`);
    } else setText('mbResMainNote', pair);
  }

  function renderResults() {
    const badge = document.getElementById('mbStatusBadge');
    if (!sol.valid) {
      const msg = sol.error === 'overlap'
        ? fmt(t('mbErrOverlap'), { a: Math.min(...sol.pair) + 1, b: Math.max(...sol.pair) + 1 })
        : t('mbErrFew');
      ['mbResMain', 'mbResLen', 'mbResMesh'].forEach(id => setText(id, '--'));
      ['mbResMainNote', 'mbResLenNote', 'mbResMeshNote'].forEach(id => setText(id, ''));
      warnEl.innerHTML = `${fixRowHtml()}<div class="callout callout--danger mb-warn">${msg}</div>`;
      syncFixButtons();
      tableEl.innerHTML = '';
      badge.className = 'badge badge--danger';
      badge.textContent = '!';
      const banner = document.getElementById('mbCanvasError');
      banner.hidden = false;
      banner.textContent = msg;
      renderTensionStatus();
      return;
    }
    const L = sol.totalLen;
    const TU = t('mbTeethUnit');
    setText('mbResLen', fmtLen(L));
    setText('mbResLenNote', `${sol.teethExact.toFixed(2)} ${BU()}`);
    renderMainTile(L);

    let minMesh = null, minIdx = -1;
    sol.wheels.forEach((r, i) => {
      if (r.mesh !== null && (r.contact === 'teeth') && (minMesh === null || r.mesh < minMesh)) { minMesh = r.mesh; minIdx = i; }
    });
    setText('mbResMesh', minMesh === null ? '--' : `${minMesh} ${t('mbTeethUnit')}`);
    setText('mbResMeshNote', minMesh === null ? '' : `${t('mbWheel')} ${minIdx + 1}`);

    const ref = sol.wheels.find(r => !r.excluded);
    const refR = ref.r, refCCW = ref.ccw, refNum = ref.index + 1;
    const rows = sol.wheels.map((r, i) => {
      const w = state.wheels[i];
      // 兩個都是齒輪（皮帶輪／鏈輪）時用齒數比；鏈輪節圓不是齒數的線性函數，不能用半徑比
      const refW = state.wheels[ref.index];
      const speed = (refW.kind === 'pulley' && w.kind === 'pulley') ? refW.teeth / w.teeth : refR / r.r;
      if (r.excluded) {
        return `<tr class="mb-row-off"><td><span class="mb-dot${w.kind === 'idler' ? ' mb-dot--idler' : ''}">${i + 1}</span></td>
          <td>${t('mbContactNone')}</td><td class="num">—</td><td class="num">—</td><td class="num">—</td></tr>`;
      }
      const mesh = (r.mesh === null || r.contact !== 'teeth') ? '—' : String(r.mesh);
      const low = r.mesh !== null && r.contact === 'teeth' && r.mesh < SPEC().minMesh;
      return `<tr>
        <td><span class="mb-dot${w.kind === 'idler' ? ' mb-dot--idler' : ''}">${i + 1}</span></td>
        <td>${r.contact === 'teeth' ? t('mbContactTeeth') : t('mbContactBack')}</td>
        <td class="num">${r.wrapDeg.toFixed(1)}°</td>
        <td class="num${low ? ' mb-bad' : ''}">${mesh}</td>
        <td class="num">${speed.toFixed(2)}× ${r.ccw === refCCW ? '' : '−'}${r.ccw ? '↺' : '↻'}</td>
      </tr>`;
    }).join('');
    tableEl.innerHTML = `<table class="mb-table">
      <thead><tr><th scope="col">${t('mbColWheel')}</th><th scope="col">${t('mbColContact')}</th><th scope="col">${t('mbColWrap')}</th><th scope="col">${t('mbColMesh')}</th><th scope="col">${t('mbColSpeed')}</th></tr></thead>
      <tbody>${rows}</tbody></table>`;

    const orderEl = document.getElementById('mbOrderLine');
    const noteEl = document.getElementById('mbSpeedNote');
    if (noteEl) noteEl.textContent = fmt(t('mbSpeedNote'), { n: refNum });
    if (orderEl) orderEl.textContent = `${t('mbOrder')}${sol.order.map(i => i + 1).join(' → ')} → ${sol.order[0] + 1}`;

    const seen = new Set();
    const items = sol.warnings.map(warningText).filter(x => (seen.has(x.text) ? false : seen.add(x.text)));
    const hasDanger = items.some(x => x.level === 'danger');
    badge.className = items.length ? (hasDanger ? 'badge badge--danger' : 'badge badge--warning') : 'badge badge--success';
    const nErr = items.filter(x => x.level === 'danger').length;
    badge.textContent = !items.length ? t('mbStatusOk') : (nErr ? fmt(t('mbStatusErr'), { n: nErr }) : fmt(t('mbStatusWarn'), { n: items.length }));
    // 錯誤排最前面
    warnEl.innerHTML = items.length
      ? items.slice().sort((a, b) => (a.level === 'danger' ? 0 : 1) - (b.level === 'danger' ? 0 : 1))
        .map(x => `<div class="callout callout--${x.level} mb-warn">${x.level === 'danger' ? '<strong>' + t('mbErrorLabel') + '</strong>' : ''}${x.text}</div>`).join('')
      : `<div class="callout callout--success mb-warn">${t('mbAllGood')}</div>`;
    if (needsFix()) {
      warnEl.insertAdjacentHTML('afterbegin', `${fixRowHtml()}`);
    }
    if (fixNote && fixNote.key === JSON.stringify(state.wheels)) {
      warnEl.insertAdjacentHTML('afterbegin', `<div class="callout callout--${fixNote.ok ? 'success' : (fixNote.ok === null ? 'warning' : 'info')} mb-warn">${escapeHtml(fixNote.text)}</div>`);
    }
    syncFixButtons();
    const banner = document.getElementById('mbCanvasError');
    const firstErr = items.find(x => x.level === 'danger');
    banner.hidden = !firstErr;
    if (firstErr) banner.textContent = nErr > 1 ? `${firstErr.text}（${fmt(t('mbMoreErrors'), { n: nErr - 1 })}）` : firstErr.text;
    renderTensionStatus();
  }

  // 依目前設定求解；自動排序時先決定繞行順序，再把結果對應回清單編號
  // 自動繞行順序的遲滯：只要「哪些輪子在皮帶上」沒變、而且上一次的順序現在還是可行（不交叉、不反折），
  // 就沿用上一次的順序，避免拖動幾 mm 皮帶路徑就整個翻到另一邊。
  function hintUsable(ws0, auto) {
    if (!orderHint || orderHint.n !== ws0.length) return null;
    const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
    if (!sameSet(orderHint.order, auto.order) || !sameSet(orderHint.excluded, auto.excluded)) return null;
    if (orderHint.order.every((x, k) => x === auto.order[k])) return null;
    const r = solveMultiBelt(orderHint.order.map(i => ws0[i]), BT(), SPEC(), { ccw: true });
    if (!r.valid || r.crossed || r.warnings.some(w => w.code === 'wrapSuspicious' || w.code === 'noContact')) return null;
    return r;
  }
  function solve(ws0 = state.wheels, fast = false) {
    let order, excluded = [], excludedOutside = [], raw = null;
    if (state.autoOrder) {
      const auto = autoOrder(ws0, BT(), SPEC());
      ({ order, excluded, excludedOutside } = auto);
      const hinted = hintUsable(ws0, auto);
      if (hinted) { order = orderHint.order.slice(); raw = hinted; raw.autoDiffers = true; }
      if (ws0 === state.wheels) orderHint = { n: ws0.length, order: order.slice(), excluded: excluded.slice() };
    } else order = ws0.map((_, i) => i);
    if (!raw) raw = solveMultiBelt(order.map(i => ws0[i]), BT(), SPEC(), { ccw: state.autoOrder });
    const map = k => order[k];
    raw.order = order;
    raw.excluded = excluded;
    if (raw.pair) raw.pair = raw.pair.map(map);
    raw.warnings = raw.warnings.map(w => ({
      ...w,
      index: w.index === undefined ? undefined : map(w.index),
      from: w.from === undefined ? undefined : map(w.from),
      to: w.to === undefined ? undefined : map(w.to)
    }));
    excluded.forEach(i => raw.warnings.push({ code: excludedOutside.includes(i) ? 'outsideNoContact' : 'notOnBelt', index: i }));
    if (raw.valid) {
      const ws = new Array(ws0.length);
      raw.wheels.forEach((r, k) => { ws[map(k)] = { ...r, index: map(k) }; });
      excluded.forEach(i => {
        ws[i] = { index: i, excluded: true, r: effectiveRadius(ws0[i], BT(), SPEC()), wrap: 0, wrapDeg: 0, mesh: null, contact: 'none', ccw: null };
      });
      raw.wheels = ws;
      raw.segs = raw.segs.map(g => ({ ...g, from: map(g.from), to: map(g.to) }));
    }
    if (fast) return raw;
    raw.warnings.push(...checkInterference(ws0, raw, SPEC()));
    const hit = new Set(raw.warnings.filter(w => w.code === 'beltHitsWheel').map(w => w.index));
    raw.warnings = raw.warnings.filter(w => !(w.code === 'notOnBelt' && hit.has(w.index)));
    return raw;
  }

  // ---------------------------------------------------------------
  // 一鍵修復：只移動沒固定的輪子（可以一次動好幾個），必要時自動加惰輪
  // ---------------------------------------------------------------
  // 打分數：問題越嚴重分數越高；0 附近代表沒有錯誤。再加上移動距離，讓解越接近原本配置越好。
  const FIX_UNFIXABLE = new Set(['pulleyOnBack']);
  function fixScore(ws, origin, Ltarget) {
    const s = solve(ws, true);
    let bad = 0, lenBad = 0;
    const dep = interferenceDepth(ws, s.valid ? s : null, SPEC());
    bad += dep.overlap * 400;
    if (!s.valid) {
      bad += 1e5;
      if (s.pair) {
        const [a, b] = s.pair;
        const d = Math.hypot(ws[a].x - ws[b].x, ws[a].y - ws[b].y);
        bad += Math.max(0, physR(ws[a]) + physR(ws[b]) + 5 - d) * 400;
      }
    } else {
      bad += dep.belt * 400;
      const mm = SPEC().minMesh;
      s.wheels.forEach((r, i) => {
        const w = ws[i];
        if (!r || r.excluded || w.kind !== 'pulley' || r.contact !== 'teeth') return;
        const exact = (w.teeth * r.wrap) / (Math.PI * 2);
        if (exact < mm + 0.3) bad += (mm + 0.3 - exact) * 300;
      });
      for (const w of s.warnings) {
        if (FIX_UNFIXABLE.has(w.code)) continue;
        if (w.code === 'wrapSuspicious' || w.code === 'pathCrossed' || w.code === 'outsideNoContact') bad += 3e4;
        else if (w.code === 'notOnBelt' || w.code === 'noContact') bad += 1.5e4;
      }
      if (T().mode === 'teeth' && T().teeth > 0) lenBad = Math.abs(s.totalLen - (Ltarget ?? targetLen())) * 60;
      bad += lenBad;
    }
    if (T().mode === 'center') {
      const { a, b, center } = T();
      if (ws[a] && ws[b] && a !== b && center > 0) bad += Math.abs(Math.hypot(ws[a].x - ws[b].x, ws[a].y - ws[b].y) - center) * 60;
    }
    let move = 0;
    ws.forEach((w, i) => { if (i < origin.length) move += Math.hypot(w.x - origin[i].x, w.y - origin[i].y); });
    // errBad：不算長度誤差的「錯誤」分數（0 附近 = 沒有干涉、嚙合等錯誤）
    // 加惰輪階段先不管長度（之後由張緊收尾處理），只看錯誤＋移動量
    return { total: (fixIgnoreLen ? bad - lenBad : bad) + move * fixMoveW, bad, errBad: bad - lenBad, move, sol: s };
  }

  // 完美張緊收尾：錯誤都解掉之後，沿某個方向移動一個沒固定的輪子，讓皮帶長剛好 = 目標齒數 × 節距，
  // 而且移動後仍然沒有錯誤。張緊輪優先（沿它設定的方向），再試其他可動輪與新加的惰輪的 16 個方向＋長度梯度方向。
  // 目前齒數做不到時，依序試 ±1、±2、±3 齒，回傳實際用的齒數。
  async function tensionPolish(ws, movable, origin, deadline, allowNear = false) {
    if (T().mode !== 'teeth' || !(T().teeth > 0) || !movable.length) return null;
    const pitch = SPEC().pitch;
    const lenAt = (tws, k, x, y) => {
      const ox = tws[k].x, oy = tws[k].y;
      tws[k].x = x; tws[k].y = y;
      const r = solve(tws, true);
      tws[k].x = ox; tws[k].y = oy;
      return r.valid && !r.crossed ? r.totalLen : NaN;
    };
    const order = movable.slice().sort((a, b) => (b === K().idx) - (a === K().idx));
    const dists = []; for (let d = 0.05; d <= 400; d *= 1.12) dists.push(d);
    const tryTeeth = n => {
      const Lt = n * pitch;
      let pick = null;
      for (const k of order) {
        if (performance.now() > deadline || cancelled()) break;
        const x0 = ws[k].x, y0 = ws[k].y;
        const dirs = [];
        if (k === K().idx && K().axis !== 'free') {
          const r = ws[K().ref] || ws[0];
          if (K().axis === 'x') dirs.push([1, 0]);
          else if (K().axis === 'y') dirs.push([0, 1]);
          else { const vx = x0 - r.x, vy = y0 - r.y, L = Math.hypot(vx, vy); dirs.push(L < 1e-6 ? [1, 0] : [vx / L, vy / L]); }
        } else {
          const h = 0.05, gx = lenAt(ws, k, x0 + h, y0) - lenAt(ws, k, x0 - h, y0), gy = lenAt(ws, k, x0, y0 + h) - lenAt(ws, k, x0, y0 - h);
          const gl = Math.hypot(gx, gy);
          if (Number.isFinite(gl) && gl > 1e-9) dirs.push([gx / gl, gy / gl]);
          for (let j = 0; j < 16; j++) dirs.push([Math.cos(j * Math.PI / 8), Math.sin(j * Math.PI / 8)]);
        }
        for (const [dx, dy] of dirs) {
          if (performance.now() > deadline || cancelled()) break;
          for (const sgn of [1, -1]) {
            // 由近到遠找第一個變號區間，二分法求根
            let pt = 0, pg = lenAt(ws, k, x0, y0) - Lt;
            for (const d of dists) {
              const tt = sgn * d, g = lenAt(ws, k, x0 + dx * tt, y0 + dy * tt) - Lt;
              if (Number.isFinite(pg) && Number.isFinite(g) && (pg < 0) !== (g < 0)) {
                let lo = pt, hi = tt, glo = pg;
                for (let it = 0; it < 60 && Math.abs(hi - lo) > 1e-5; it++) {
                  const mid = (lo + hi) / 2, gm = lenAt(ws, k, x0 + dx * mid, y0 + dy * mid) - Lt;
                  if (!Number.isFinite(gm)) { hi = mid; continue; }
                  if ((gm < 0) === (glo < 0)) { lo = mid; glo = gm; } else hi = mid;
                }
                const tt2 = Math.abs(glo) < 1e-3 ? lo : (lo + hi) / 2;
                const tws = clone(ws);
                tws[k].x = +(x0 + dx * tt2).toFixed(3); tws[k].y = +(y0 + dy * tt2).toFixed(3);
                const sc = fixScore(tws, origin, Lt);
                const good = sc.errBad <= 0.5 && sc.sol.valid && Math.abs(sc.sol.totalLen - Lt) < 0.01;
                if (good && (!pick || sc.move < pick.sc.move)) pick = { sc, tws, n };
                if (good) break;
                // 這個位置長度對但有錯誤（例如嚙合又不夠）：繼續往更遠找下一個剛好的位置
              }
              pt = tt; pg = g;
            }
          }
        }
        if (pick && k === K().idx) break; // 張緊輪能做到就用張緊輪
      }
      return pick;
    };
    const n0 = Math.round(T().teeth);
    for (const dn of [0, 1, -1, 2, -2, 3, -3]) {
      const n = n0 + dn;
      if (n < 20) continue;
      const pick = tryTeeth(n);
      if (pick) return pick;
      await new Promise(r => setTimeout(r, 0));
      if (performance.now() > deadline || cancelled()) break;
    }
    // 新加了惰輪時皮帶一定會變長，原本的齒數常常做不到：改找「現在長度附近」的齒數
    if (allowNear && performance.now() < deadline && !cancelled()) {
      const s0 = solve(ws, true);
      if (s0.valid) {
        const nc = Math.round(s0.totalLen / pitch);
        for (const dn of [0, 1, -1, 2, -2, 3, -3]) {
          const n = nc + dn;
          if (n < 20 || Math.abs(n - n0) <= 3) continue;
          const pick = tryTeeth(n);
          if (pick) return pick;
          await new Promise(r => setTimeout(r, 0));
          if (performance.now() > deadline || cancelled()) break;
        }
      }
    }
    return null;
  }

  // 是否還有「要修」的問題（錯誤、達不到目標齒數）
  function needsFix() {
    if (!sol) return false;
    if (!sol.valid) return true;
    if (sol.warnings.some(w => !FIX_UNFIXABLE.has(w.code) && warningText(w).level === 'danger')) return true;
    if (sol.warnings.some(w => ['notOnBelt', 'outsideNoContact', 'pathCrossed', 'lowMesh', 'noContact'].includes(w.code))) return true;
    return T().mode === 'teeth' && T().teeth > 0 && Math.abs(sol.totalLen - targetLen()) > 0.05;
  }

  // 圖案搜尋（pattern search）：每個可動輪往 8 個方向試，變好就接受，步長從大到小
  async function patternSearch(ws, movable, origin, deadline, steps = [64, 32, 16, 8, 4, 2, 1, 0.5, 0.25, 0.1, 0.03]) {
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
    let cur = fixScore(ws, origin);
    let lastYield = performance.now();
    for (const st of steps) {
      let improved = true, rounds = 0;
      while (improved && rounds++ < 40) {
        improved = false;
        for (const k of movable) {
          // 8 個方向都試，取最好的那個
          const w = ws[k], ox = w.x, oy = w.y;
          let pick = null;
          for (const [dx, dy] of dirs) {
            w.x = ox + dx * st; w.y = oy + dy * st;
            const sc = fixScore(ws, origin);
            if (sc.total < (pick ? pick.sc.total : cur.total) - 1e-6) pick = { sc, x: w.x, y: w.y };
          }
          if (pick) { w.x = pick.x; w.y = pick.y; cur = pick.sc; improved = true; } else { w.x = ox; w.y = oy; }
          if (performance.now() - lastYield > 40) { await new Promise(r => setTimeout(r, 0)); lastYield = performance.now(); }
          if (performance.now() > deadline || cancelled()) return cur;
        }
      }
    }
    return cur;
  }

  // 新增惰輪的候選位置：每段皮帶的 1/4、1/2、3/4 處，往外推（外側惰輪壓皮帶背）或往外繞（內側惰輪）
  // 有問題的輪子（嚙合不足、沒碰到皮帶）：在它前後兩段皮帶上、靠近切點的地方放惰輪，
  // 把皮帶往它身上壓或繞，增加包覆角。兩個法線方向、內外側、多種壓入深度都試，交給評分挑。
  function problemWheels(ws, s) {
    const mm = SPEC().minMesh, out = new Set();
    s.wheels.forEach((r, i) => {
      const w = ws[i];
      if (!r || w.kind !== 'pulley' || (r.contact && r.contact !== 'teeth')) return;
      if (r.excluded || (w.teeth * r.wrap) / (Math.PI * 2) < mm + 0.3) out.add(i);
    });
    s.warnings.forEach(w => { if ((w.code === 'notOnBelt' || w.code === 'noContact' || w.code === 'lowMesh') && Number.isInteger(w.index)) out.add(w.index); });
    return [...out];
  }
  function targetedIdlers(ws, s) {
    const out = [];
    if (!s || !s.valid) return out;
    const probs = problemWheels(ws, s);
    for (const k of probs) {
      for (const seg of s.segs) {
        const atStart = seg.from === k, atEnd = seg.to === k;
        if (!atStart && !atEnd) continue;
        const ux = (seg.p2.x - seg.p1.x) / (seg.len || 1), uy = (seg.p2.y - seg.p1.y) / (seg.len || 1);
        const base = atStart ? seg.p1 : seg.p2, dir = atStart ? 1 : -1;
        for (const d of [10, 20, 35, 55, 85, 130]) {
          if (d > seg.len - 4) break;
          const px = base.x + ux * d * dir, py = base.y + uy * d * dir;
          for (const sg of [1, -1]) {
            const nx = -uy * sg, ny = ux * sg;
            for (const side of ['outside', 'inside']) {
              const w = { kind: 'idler', od: 22, teeth: 18, side, x: 0, y: 0, added: true };
              const r = effectiveRadius(w, BT(), SPEC());
              const offs = side === 'outside' ? [r - 4, r - 10, r - 18, r - 28] : [r + 4, r + 14, r + 28];
              for (const off of offs) out.push({ ...w, x: +(px + nx * off).toFixed(2), y: +(py + ny * off).toFixed(2) });
            }
          }
        }
      }
    }
    return out;
  }
  function idlerCandidates(ws, s) {
    const out = targetedIdlers(ws, s);
    if (!s || !s.valid) return out;
    const cx = ws.reduce((a, w) => a + w.x, 0) / ws.length, cy = ws.reduce((a, w) => a + w.y, 0) / ws.length;
    for (const seg of s.segs) {
      if (seg.len < 30) continue;
      for (const u of [0.25, 0.5, 0.75]) {
        const px = seg.p1.x + (seg.p2.x - seg.p1.x) * u, py = seg.p1.y + (seg.p2.y - seg.p1.y) * u;
        let nx = -(seg.p2.y - seg.p1.y) / seg.len, ny = (seg.p2.x - seg.p1.x) / seg.len;
        if ((px - cx) * nx + (py - cy) * ny < 0) { nx = -nx; ny = -ny; } // 指向迴圈外面
        for (const side of ['outside', 'inside']) {
          const w = { kind: 'idler', od: 22, teeth: 18, side, x: 0, y: 0, added: true };
          const r = effectiveRadius(w, BT(), SPEC());
          // 兩種都把圓心放在目前皮帶線外側：外側惰輪往內壓 10 mm；內側惰輪離線 r+10，讓皮帶繞出去包住它
          const off = side === 'outside' ? r - 10 : r + 10;
          w.x = +(px + nx * off).toFixed(2); w.y = +(py + ny * off).toFixed(2);
          out.push(w);
        }
      }
    }
    return out;
  }

  let fixing = false, fixNote = null, fixCancel = false, improveOpen = false;
  // 使用者親手放的輪子（拖曳或輸入座標）。一鍵修復第一輪先不動它們，真的解不開才動
  const userPlaced = new WeakSet();
  var improvePopOpen = false; // var：初始化前就可能被 syncFixButtons 讀到
  let fixIgnoreLen = false;
  let fixMoveW = 0.4; // 移動距離的權重；只有提醒時加重，優先小幅移動
  let fixSnapLen = -1;
  const cancelled = () => fixCancel || (fixing && state.wheels.length !== fixSnapLen);
  async function autoFix(opts = {}) {
    // 修復中再按一次＝取消
    if (fixing) { fixCancel = true; document.querySelectorAll('[data-autofix]').forEach(b => { b.disabled = true; }); return; }
    if (!sol) return;
    if (!needsFix()) { toast(t('mbFixNothing')); return; }
    fixing = true;
    const pass = opts.pass || 1;          // 同一次按鍵裡的第幾輪
    const origSnap = opts.origSnap || clone(state.wheels); // 第一輪開始前的配置，結果說明都跟它比
    const origTeeth = opts.origTeeth !== undefined ? opts.origTeeth : Math.round(T().teeth);
    let again = null;
    const startKey = JSON.stringify(state);
    fixCancel = false;
    const btns = [...document.querySelectorAll('[data-autofix]')];
    btns.forEach(b => { b.disabled = false; b.textContent = t('mbFixRunning'); b.title = t('mbFixCancelHint'); });
    try {
      // 全程用開始時的快照；途中有人增刪輪子就視為取消（不再讀即時的 state.wheels）
      const snap = clone(state.wheels);
      fixSnapLen = snap.length;
      const origin = snap.map(w => ({ x: w.x, y: w.y }));
      // 第一輪：使用者親手放的輪子當成固定；修不好的話下一輪才放開
      const keep = pass === 1 ? state.wheels.map((w, i) => userPlaced.has(w)) : [];
      const movable0 = snap.map((w, i) => i).filter(i => !snap[i].locked && !keep[i]);
      const unfix = sol.warnings.filter(w => FIX_UNFIXABLE.has(w.code));
      const targets = opts.targets || fixTargets();
      const warnOnly = !targets.danger;
      fixMoveW = warnOnly ? 3 : 0.4; // 只有提醒：移動距離權重加大，寧可小改
      const t0 = performance.now();
      const deadline = t0 + 9000;       // 移動與加惰輪
      const hardDeadline = t0 + 12000;  // 含完美張緊收尾，總共 12 秒
      // 第一輪：只移動現有輪子。兩種起點取比較好的：
      // (a) 從原位置做多尺度搜尋；(b) 先找「只動一個輪子、沿某方向直線移動」的最佳位置，再細修
      let best = null, bestWs = clone(snap);
      if (movable0.length) {
        const wsA = clone(snap);
        const a = await patternSearch(wsA, movable0, origin, deadline);
        best = a; bestWs = wsA;
        let ray = null;
        const dists = []; for (let d = 0.5; d <= 400; d *= 1.15) dists.push(d);
        for (const k of movable0) {
          for (let j = 0; j < 24 && performance.now() < deadline && !cancelled(); j++) {
            const ang = (j / 24) * Math.PI * 2, dx = Math.cos(ang), dy = Math.sin(ang);
            const tws = clone(snap);
            for (const d of dists) {
              tws[k].x = origin[k].x + dx * d; tws[k].y = origin[k].y + dy * d;
              const sc = fixScore(tws, origin);
              if (!ray || sc.total < ray.total) ray = { total: sc.total, k, x: tws[k].x, y: tws[k].y };
            }
          }
          await new Promise(r => setTimeout(r, 0));
        }
        if (ray) {
          const wsB = clone(snap);
          wsB[ray.k].x = ray.x; wsB[ray.k].y = ray.y;
          const b = await patternSearch(wsB, movable0, origin, deadline, [4, 2, 1, 0.5, 0.25, 0.1, 0.03, 0.01]);
          if (b.total < best.total) { best = b; bestWs = wsB; }
        }
      } else {
        best = fixScore(bestWs, origin);
      }
      // 還沒解決：試著加惰輪（最多 MAX_ADD 個）。一次加一個；單獨一個沒幫助時，再試「兩個一組」。
      let added = 0;
      const MAX_ADD = Math.max(0, 4 - (snap.length - origSnap.length)); // 同一次按鍵最多共加 4 個惰輪
      if (best.errBad > 0.5) { fixIgnoreLen = true; best = fixScore(bestWs, origin); }
      const rankCands = (ws, s, k) => {
        const cands = idlerCandidates(ws, s);
        const out = [];
        for (const c of cands) {
          if (performance.now() > deadline || cancelled()) break;
          const q = fixScore(ws.concat([c]), origin);
          out.push({ c, sc: q.errBad + q.move * fixMoveW }); // 長度留給最後的張緊收尾處理
        }
        return out.sort((a, b) => a.sc - b.sc).slice(0, k);
      };
      const refine = async (tws, budget) => {
        const mv = movable0.concat(tws.map((_, i) => i).filter(i => i >= origin.length)); // 包含先前新增的惰輪
        return patternSearch(tws, mv, origin, Math.min(deadline, performance.now() + budget), [16, 8, 4, 2, 1, 0.5, 0.25, 0.1, 0.03]);
      };
      while (best.errBad > 0.5 && added < MAX_ADD && bestWs.length < MAX_WHEELS && performance.now() < deadline && !cancelled()) {
        const curSol = best.sol.valid ? best.sol : solve(bestWs, true);
        const ranked = rankCands(bestWs, curSol, 4);
        if (!ranked.length) break;
        let round = null;
        for (const { c } of ranked) {
          const tws = clone(bestWs).concat([clone(c)]);
          const sc = await refine(tws, 1500);
          const tot = sc.errBad + sc.move * fixMoveW + 150 * (added + 1);
          if (!round || tot < round.tot) round = { tot, sc, tws, n: 1 };
          if (sc.errBad <= 0.5) break;
        }
        // 單獨一個惰輪改善不夠：兩個一組（第一個取前幾名，第二個依加了第一個之後的皮帶路徑再找）
        if ((!round || round.sc.errBad >= best.errBad - 0.5) && added + 2 <= MAX_ADD && bestWs.length + 2 <= MAX_WHEELS) {
          for (const { c } of ranked.slice(0, 3)) {
            if (performance.now() > deadline || cancelled()) break;
            const ws1 = bestWs.concat([clone(c)]);
            const s1 = solve(ws1, true);
            if (!s1.valid) continue;
            for (const { c: c2 } of rankCands(ws1, s1, 2)) {
              const tws = clone(ws1).concat([clone(c2)]);
              const sc = await refine(tws, 1200);
              const tot = sc.errBad + sc.move * fixMoveW + 150 * (added + 2);
              if (!round || sc.errBad < round.sc.errBad - 0.5 || (sc.errBad <= round.sc.errBad + 0.5 && tot < round.tot)) round = { tot, sc, tws, n: 2 };
              if (sc.errBad <= 0.5) break;
            }
            if (round && round.sc.errBad <= 0.5) break;
          }
        }
        if (!round || round.sc.errBad >= best.errBad - 0.5) break;
        best = round.sc; bestWs = round.tws; added += round.n;
      }
      fixIgnoreLen = false;
      best = fixScore(bestWs, origin);
      if (cancelled()) { toast(t('mbFixCancelled')); return; }
      // 收尾：錯誤解掉後一定要同時達成完美張緊（皮帶長 = 齒數 × 節距）
      let tensionNote = '';
      if (T().mode === 'teeth' && T().teeth > 0 && best.errBad <= 0.5) {
        const mv = movable0.concat(bestWs.map((_, i) => i).filter(i => i >= origin.length));
        const tp = await tensionPolish(bestWs, mv, origin, Math.max(hardDeadline, performance.now() + 800), added > 0);
        if (tp) {
          bestWs = tp.tws;
          best = tp.sc;
          best.newTeeth = tp.n;
        } else tensionNote = t('mbFixNoTension');
      }
      if (best.bad >= fixScore(snap, origin).bad - 0.5 && !added && !best.newTeeth) {
        // 第二輪以後沒有再進步：保留前面幾輪的成果，照實說明
        if (pass === 1 && keep.some(Boolean)) { again = { pass: 2, origSnap, origTeeth, targets }; return; }
        if (pass > 1 && JSON.stringify(state.wheels) !== JSON.stringify(origSnap)) { reportFix(false, origSnap, origTeeth, targets, '', unfix); return; }
        showFixResult(null, (movable0.length ? t('mbFixNoBetter') : t('mbFixAllLocked')) + (unfix.length ? ' ' + t('mbFixUnfixable') : ''));
        return;
      }
      // 修復期間使用者改過配置（或按了取消）就不套用，避免覆蓋新的編輯
      if (cancelled()) { toast(t('mbFixCancelled')); return; }
      if (JSON.stringify(state) !== startKey) { toast(t('mbFixAborted')); return; }
      // 套用：座標取到 0.001 mm
      bestWs.forEach(w => { w.x = +w.x.toFixed(3); w.y = +w.y.toFixed(3); delete w.added; });
      if (best.newTeeth) T().teeth = best.newTeeth;
      const prevWs = state.wheels;
      state.wheels = bestWs;
      // 沒被移動的親手放置輪子，下次修復也繼續當成固定
      bestWs.forEach((w, i) => { const o = prevWs[i]; if (o && userPlaced.has(o) && Math.abs(w.x - o.x) < 1e-3 && Math.abs(w.y - o.y) < 1e-3) userPlaced.add(w); });
      selected = -1;
      renderTargetForm();
      renderList();
      view.fitted = false;
      hist.merge = pass > 1;
      try { update(); } finally { hist.merge = false; }
      const solved = !needsFix();
      // 還沒全部修好、但這一輪有進步：同一次按鍵裡從新的配置再修一輪（最多 3 輪），不用使用者再按一次
      if (!solved && pass < 3 && (JSON.stringify(state.wheels) !== JSON.stringify(snap) || keep.some(Boolean))) {
        again = { pass: pass + 1, origSnap, origTeeth, targets };
        return;
      }
      reportFix(solved, origSnap, origTeeth, targets, tensionNote, unfix);
    } finally {
      fixing = false;
      document.querySelectorAll('[data-autofix]').forEach(b => { b.title = ''; });
      fixMoveW = 0.4;
      fixIgnoreLen = false;
      syncFixButtons();
      // 注意：try 裡面 return 之後不會跑到 finally 後面，所以下一輪要在這裡接
      if (again) setTimeout(() => autoFix(again), 0);
    }
  }
  // 修復結果說明：跟按下去之前的配置比（跨好幾輪也只列最後的位置）
  function reportFix(solved, origSnap, origTeeth, targets, tensionNote, unfix) {
    const ws = state.wheels;
    if (T().mode === 'teeth' && Math.round(T().teeth) !== origTeeth) {
      tensionNote = fmt(t('mbFixTeethChanged'), { from: origTeeth, n: Math.round(T().teeth) }) + (tensionNote ? ' ' + tensionNote : '');
    }
    const parts = [];
    ws.forEach((w, i) => {
      if (i >= origSnap.length) return;
      const d = Math.hypot(w.x - origSnap[i].x, w.y - origSnap[i].y);
      if (d >= 0.01) parts.push(fmt(t('mbFixMoved'), { n: i + 1, d: fmtLen(d), x: fmtLen(w.x), y: fmtLen(w.y) }));
    });
    ws.forEach((w, i) => { if (i >= origSnap.length) parts.push(fmt(t('mbFixAdded'), { n: i + 1, x: fmtLen(w.x), y: fmtLen(w.y) })); });
    const head = solved ? t('mbFixDone') : t('mbFixPartial');
    if (solved && T().mode === 'teeth') tensionNote = (tensionNote ? tensionNote + ' ' : '') + fmt(t('mbFixTensioned'), { n: T().teeth, l: fmtLen(sol.totalLen) });
    const why = targets.items.length ? fmt(t('mbFixWhy'), { list: targets.items.join('；') }) + ' ' : '';
    showFixResult(solved, why + head + (parts.length ? '：' + parts.join('；') : '') + '。' + (tensionNote ? tensionNote + ' ' : '') + t('mbFixUndo') + (unfix.length ? ' ' + t('mbFixUnfixable') : ''));
  }
  // 要修的項目：錯誤（danger）優先；只有提醒時是「改善提醒」，點開列出每項和建議做法
  function fixTargets() {
    if (!sol) return { danger: false, items: [], tips: [] };
    if (!sol.valid) return { danger: true, items: [t('mbFixInvalid')], tips: [] };
    const codes = ['notOnBelt', 'outsideNoContact', 'pathCrossed', 'lowMesh', 'noContact'];
    const items = [], tips = [], seen = new Set();
    let danger = false;
    sol.warnings.forEach(w => {
      if (FIX_UNFIXABLE.has(w.code)) return;
      const x = warningText(w);
      if (x.level !== 'danger' && !codes.includes(w.code)) return;
      if (x.level === 'danger') danger = true;
      const plain = String(x.text).replace(/<[^>]*>/g, '').trim().replace(/[。.]+$/, '');
      if (!seen.has(plain)) { seen.add(plain); items.push(plain); tips.push({ text: plain, tip: codes.includes(w.code) ? t('mbTip_' + w.code) : '' }); }
    });
    if (T().mode === 'teeth' && T().teeth > 0 && Math.abs(sol.totalLen - targetLen()) > 0.05) {
      const x = fmt(t('mbFixNotTensioned'), { n: T().teeth }).replace(/[。.]+$/, '');
      items.push(x); tips.push({ text: x, tip: t('mbTip_tension') });
    }
    return { danger, items, tips };
  }
  function fixRowHtml() {
    const ft = fixTargets();
    const reorder = sol && sol.autoDiffers ? `<button type="button" class="button button--sm" data-reorder title="${escapeHtml(t('mbReorderHint'))}">${escapeHtml(t('mbReorder'))}</button>` : '';
    if (ft.danger) {
      return `<div class="mb-fix-row"><button type="button" class="button button--sm button--primary" data-autofix>${escapeHtml(t('mbAutoFix'))}</button>${reorder}<span class="mb-note">${escapeHtml(t('mbAutoFixHint'))}</span></div>`;
    }
    // 只有提醒：收合的「改善提醒」，點開才列出哪裡可以改善，按「一鍵修改」直接套用
    const list = ft.tips.map(x => `<li><span>${escapeHtml(x.text)}</span>${x.tip ? `<span class="mb-note">${escapeHtml(x.tip)}</span>` : ''}</li>`).join('');
    return `<div class="mb-improve"><div class="mb-fix-row"><button type="button" class="button button--sm" data-improve-toggle aria-expanded="${improveOpen}" aria-controls="mbImproveBody">${escapeHtml(fmt(t('mbImproveCount'), { n: ft.tips.length }))}</button>${reorder}</div>`
      + `<div class="mb-improve-body" id="mbImproveBody"${improveOpen ? '' : ' hidden'}><ul class="mb-improve-list">${list}</ul>`
      + `<div class="mb-fix-row"><button type="button" class="button button--sm button--primary" data-autofix data-improve-apply>${escapeHtml(t('mbImproveApply'))}</button><span class="mb-note">${escapeHtml(t('mbImproveHint'))}</span></div></div></div>`;
  }
  function showFixResult(ok, text) {
    fixNote = { ok, text, key: JSON.stringify(state.wheels) };
    improveOpen = false;
    improvePopOpen = false;
    renderResults();
    toast(text);
  }
  function syncFixButtons() {
    const need = !!sol && needsFix();
    const danger = need && fixTargets().danger;
    document.querySelectorAll('[data-autofix]').forEach(b => {
      b.disabled = fixing ? fixCancel : !need;
      // 有錯誤才上主色；只有提醒或沒問題時是一般按鈕
      // 有錯誤時的「一鍵修復」、改善提醒裡的「一鍵修改」用主色；畫布上的「改善提醒」入口按鈕不上色
      b.classList.toggle('button--primary', danger || b.hasAttribute('data-improve-apply'));
      if (b.id === 'mbAutoFix') {
        // 畫布上的按鈕：沒有可修或可改善的就不顯示
        b.hidden = !need && !fixing;
        if (!fixing) b.textContent = danger ? t('mbAutoFix') : t('mbImprove');
        if (!fixing) b.disabled = !need;
      } else if (!fixing) b.textContent = danger ? t('mbAutoFix') : t('mbImproveApply');
    });
    if (!fixing) setImprovePop(improvePopOpen); // 內容跟著目前的提醒更新；沒有可改善的就自動關掉
  }

  function update() {
    sol = solve();
    if (applyCenter()) sol = solve();
    if (applyTension()) sol = solve();
    renderResults();
    // 打字時合併成一步，其他操作立即記錄
    if (hist.typing) scheduleRecord(); else if (!hist.restoring) recordNow();
    scheduleLocus();
    save();
    if (!view.fitted) fitView();
    draw();
  }

  // ---------------------------------------------------------------
  // 畫布
  // ---------------------------------------------------------------
  function canvasRect() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(rect.width * dpr)), h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return rect;
  }

  function fitView() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    state.wheels.forEach((w, i) => {
      const r = Math.max(physR(w), sol && sol.valid ? sol.wheels[i].r : 0) + SPEC().totalH + 6;
      minX = Math.min(minX, w.x - r); maxX = Math.max(maxX, w.x + r);
      minY = Math.min(minY, w.y - r); maxY = Math.max(maxY, w.y + r);
    });
    // 上方留給工具列與編號標籤，下方留給圖例
    const padX = 48, padTop = 96, padBottom = 72;
    const sx = (rect.width - padX * 2) / Math.max(1, maxX - minX);
    const sy = (rect.height - padTop - padBottom) / Math.max(1, maxY - minY);
    view.scale = Math.max(0.2, Math.min(sx, sy, 12));
    view.ox = rect.width / 2 - ((minX + maxX) / 2) * view.scale;
    view.oy = padTop + (rect.height - padTop - padBottom) / 2 + ((minY + maxY) / 2) * view.scale;
    view.fitted = true;
  }

  const w2s = (x, y) => ({ x: view.ox + x * view.scale, y: view.oy - y * view.scale });
  const s2w = (x, y) => ({ x: (x - view.ox) / view.scale, y: (view.oy - y) / view.scale });

  function draw() {
    if (!active || drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; drawNow(); });
  }

  // 畫布上方浮動工具列蓋住的高度（手機版工具列不浮在畫布上，為 0）
  function hudInset() {
    const cv = ctx.canvas;
    const hud = cv && cv.parentElement ? cv.parentElement.querySelector('.canvas-hud-row') : null;
    if (!hud || !cv || getComputedStyle(hud).position !== 'absolute') return 0;
    return Math.max(0, hud.getBoundingClientRect().bottom - cv.getBoundingClientRect().top + 6);
  }
  function drawGrid(rect) {
    const stepMm = view.scale > 4 ? 10 : (view.scale > 1.5 ? 25 : 50);
    const step = stepMm * view.scale;
    ctx.strokeStyle = paint.soft;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const x0 = ((view.ox % step) + step) % step, y0 = ((view.oy % step) + step) % step;
    for (let x = x0; x < rect.width; x += step) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, rect.height); }
    for (let y = y0; y < rect.height; y += step) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(rect.width, Math.round(y) + 0.5); }
    ctx.stroke();
  }

  function beltPath() {
    // 依計算順序（逆時針）畫切線與弧；螢幕 Y 軸向下，所以角度取負
    ctx.beginPath();
    const n = sol.segs.length;
    for (let k = 0; k < n; k++) {
      const seg = sol.segs[k];
      const a = w2s(seg.p1.x, seg.p1.y), b = w2s(seg.p2.x, seg.p2.y);
      if (k === 0) ctx.moveTo(a.x, a.y); else ctx.lineTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      const r = sol.wheels[seg.to];
      const node = state.wheels[seg.to];
      const c = w2s(node.x, node.y);
      const nextSeg = sol.segs[(k + 1) % n];
      const aStart = Math.atan2(seg.p2.y - node.y, seg.p2.x - node.x);
      const aEnd = Math.atan2(nextSeg.p1.y - node.y, nextSeg.p1.x - node.x);
      // 螢幕角度 = −世界角度：世界逆時針（角度增加）= canvas 的 anticlockwise
      ctx.arc(c.x, c.y, r.r * view.scale, -aStart, -aEnd, r.drawCCW);
    }
    ctx.closePath();
  }

  // 鏈條路徑（世界座標折線）：切線段＋輪上的弧，弧每 0.1 mm 取一點
  function chainPolyline() {
    const pts = [];
    const n = sol.segs.length;
    for (let k = 0; k < n; k++) {
      const seg = sol.segs[k];
      pts.push({ x: seg.p1.x, y: seg.p1.y }, { x: seg.p2.x, y: seg.p2.y });
      const r = sol.wheels[seg.to], node = state.wheels[seg.to], nextSeg = sol.segs[(k + 1) % n];
      const a0 = Math.atan2(seg.p2.y - node.y, seg.p2.x - node.x);
      const a1 = Math.atan2(nextSeg.p1.y - node.y, nextSeg.p1.x - node.x);
      const TAU = Math.PI * 2;
      // drawCCW（螢幕逆時針）＝ 世界角度增加
      const d = r.drawCCW ? ((a1 - a0) % TAU + TAU) % TAU : -(((a0 - a1) % TAU + TAU) % TAU);
      const steps = Math.max(2, Math.ceil(Math.abs(d) * r.r / 0.1));
      for (let j = 1; j < steps; j++) {
        const a = a0 + d * j / steps;
        pts.push({ x: node.x + r.r * Math.cos(a), y: node.y + r.r * Math.sin(a) });
      }
    }
    return pts;
  }

  // 輪子外形：鏈輪畫齒溝、HTD 皮帶輪畫齒槽（放大到看得清楚才畫），相位對齊皮帶齒／滾子
  function wheelOutline(w, phase) {
    const spec = SPEC();
    const toS = (x, y) => w2s(x, y);
    if (isChain()) tracePoly(ctx, sprocketOutline(w.teeth, pulleyPitchRadius(w.teeth, spec), physR(w), spec.rollerD, phase), w.x, w.y, toS);
    else tracePoly(ctx, htdPulleyOutline(w.teeth, physR(w), phase), w.x, w.y, toS);
  }

  function drawNow() {
    const rect = canvasRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = paint.bg;
    ctx.fillRect(0, 0, rect.width, rect.height);
    drawGrid(rect);

    // X、Y 座標軸
    drawAxes(ctx, w2s(0, 0), rect.width, rect.height, paint.muted, paint.font, hudInset());

    // 受限張緊方向的導引線
    if (tensionUsable() && K().axis !== 'free') {
      const w = state.wheels[K().idx];
      const [dx, dy] = axisDir(K().idx, K().axis, K().ref, w.x, w.y);
      const far = 2000;
      const A = w2s(w.x - dx * far, w.y - dy * far), B = w2s(w.x + dx * far, w.y + dy * far);
      ctx.save();
      ctx.strokeStyle = paint.primary;
      ctx.globalAlpha = 0.6;
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
      ctx.restore();
    }
    // 目標中心距：兩輪之間的尺寸線
    if (T().mode === 'center' && state.wheels[T().a] && state.wheels[T().b] && T().a !== T().b) {
      const A = state.wheels[T().a], B = state.wheels[T().b];
      const a = w2s(A.x, A.y), b = w2s(B.x, B.y);
      ctx.save();
      ctx.strokeStyle = paint.primary;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.setLineDash([]);
      const label = fmtLen(Math.hypot(B.x - A.x, B.y - A.y));
      ctx.font = `600 12px ${paint.font}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, tw = ctx.measureText(label).width + 12;
      ctx.fillStyle = paint.surface; ctx.fillRect(mx - tw / 2, my - 10, tw, 20);
      ctx.fillStyle = paint.text; ctx.fillText(label, mx, my + 0.5);
      ctx.restore();
    }
    // 完美張緊軌跡
    if (locus.lines.length && tensionUsable()) {
      ctx.save();
      ctx.strokeStyle = paint.primary;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const [a, b] of locus.lines) {
        const A = w2s(a.x, a.y), B = w2s(b.x, b.y);
        ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 皮帶／鏈條的節線折線，以及帶齒／滾子位置（輪子齒溝對齊用）
    const drivePts = sol && sol.valid ? chainPolyline() : null;
    const detail = SPEC().pitch * view.scale >= (isChain() ? 5 : 4);
    const marks = drivePts && detail ? (isChain() ? placeByChord(drivePts, SPEC().pitch, Math.round(sol.totalLen / SPEC().pitch) + 2) : placeByArc(drivePts, SPEC().pitch)) : [];

    // 輪子
    state.wheels.forEach((w, i) => {
      const c = w2s(w.x, w.y);
      const pr = physR(w) * view.scale;
      const isPulley = w.kind === 'pulley';
      const off = sol && sol.valid && sol.wheels[i] && sol.wheels[i].excluded;
      ctx.globalAlpha = off ? 0.45 : 1;
      const bad = sol && sol.warnings.some(x => (x.index === i || x.index2 === i) && ['pulleyOnBack', 'wrapSuspicious', 'beltHitsWheel', 'wheelsOverlap', 'outsideNoContact'].includes(x.code) || (x.code === 'lowMesh' && x.index === i && x.mesh < 3));
      // 鏈輪：放大到看得清楚齒的時候畫齒形，否則畫外徑圓
      const toothed = isPulley && detail;
      const phase = toothed ? phaseFrom(marks, w.x, w.y, pulleyPitchRadius(w.teeth, SPEC())) : 0;
      const shape = () => { if (toothed) wheelOutline(w, phase); else { ctx.beginPath(); ctx.arc(c.x, c.y, pr, 0, Math.PI * 2); } };
      shape();
      ctx.fillStyle = isPulley ? paint.primarySurface : paint.surface2;
      ctx.fill();
      if (i === selected) {
        ctx.save();
        ctx.lineWidth = 6;
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = paint.primary;
        ctx.stroke();
        ctx.restore();
      }
      if (i === K().idx && T().mode === 'teeth') {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = paint.primary;
        ctx.beginPath();
        ctx.arc(c.x, c.y, pr + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        shape();
      }
      ctx.lineWidth = i === selected ? 3 : 2;
      ctx.strokeStyle = bad ? paint.danger : (isPulley ? paint.primary : paint.muted);
      ctx.stroke();
      if (isPulley) {
        // 節圓虛線
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(c.x, c.y, pulleyPitchRadius(w.teeth, SPEC()) * view.scale, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // 軸心
      ctx.beginPath();
      ctx.arc(c.x, c.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = isPulley ? paint.primary : paint.muted;
      ctx.fill();
      ctx.globalAlpha = 1;
    });

    // 鏈條：放大時畫鏈板與滾子，縮小時畫一條節線
    if (sol && sol.valid && isChain()) {
      const spec = SPEC(), sc = view.scale;
      ctx.save();
      beltPath();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = paint.primary;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (detail) drawChain(ctx, drivePts, spec, sc, (x, y) => w2s(x, y), paint, Math.round(sol.totalLen / spec.pitch));
      ctx.restore();
    } else if (sol && sol.valid && detail) {
      drawBelt(ctx, drivePts, view.scale, (x, y) => w2s(x, y), paint, { doubleSided: state.beltType === 'double' });
    } else if (sol && sol.valid) {
      ctx.save();
      beltPath();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = paint.primary;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = Math.max(3, SPEC().totalH * view.scale);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    // 干涉位置標記（紅色 ×）
    if (sol) {
      ctx.save();
      ctx.strokeStyle = paint.danger;
      ctx.lineWidth = 3;
      for (const w of sol.warnings) {
        if (w.code !== 'beltHitsWheel') continue;
        const c = w2s(w.x, w.y);
        ctx.beginPath();
        ctx.moveTo(c.x - 7, c.y - 7); ctx.lineTo(c.x + 7, c.y + 7);
        ctx.moveTo(c.x + 7, c.y - 7); ctx.lineTo(c.x - 7, c.y + 7);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 編號標籤：平常隱藏，只顯示滑鼠停留或選取中的輪子（避免標籤互相重疊）
    ctx.font = `600 12px ${paint.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    state.wheels.forEach((w, i) => {
      if (i !== hovered && i !== selected) return;
      const c = w2s(w.x, w.y);
      const pr = physR(w) * view.scale;
      const label = (w.kind === 'pulley' ? `${i + 1} · ${w.teeth}T` : `${i + 1} · Ø${w.od}`) + (w.locked ? ' · ' + t('mbLockedShort') : '');
      const tw = ctx.measureText(label).width + 12;
      const lx = c.x, ly = c.y - Math.max(pr, 8) - 16;
      ctx.fillStyle = w.kind === 'pulley' ? paint.primary : paint.surface2;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(lx - tw / 2, ly - 10, tw, 20, 4); else ctx.rect(lx - tw / 2, ly - 10, tw, 20);
      ctx.fill();
      ctx.fillStyle = w.kind === 'pulley' ? paint.white : paint.text;
      ctx.fillText(label, lx, ly + 0.5);
    });

    // 選取中的輪子顯示座標
    if (selected >= 0 && state.wheels[selected]) {
      const w = state.wheels[selected];
      const c = w2s(w.x, w.y);
      const pr = Math.max(physR(w) * view.scale, 8);
      const txt = `X ${toU(w.x)}  Y ${toU(w.y)} ${state.unit}`;
      ctx.font = `600 12px ${paint.font}`;
      const tw = ctx.measureText(txt).width + 12;
      const ly = c.y + pr + 16;
      ctx.fillStyle = paint.surface;
      ctx.strokeStyle = paint.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(c.x - tw / 2, ly - 10, tw, 20, 4); else ctx.rect(c.x - tw / 2, ly - 10, tw, 20);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = paint.text;
      ctx.fillText(txt, c.x, ly + 0.5);
    }
  }

  function hitWheel(px, py) {
    // 取最近的輪子；小輪至少有 18px 的點選範圍
    let best = -1, bestD = Infinity;
    state.wheels.forEach((w, i) => {
      const c = w2s(w.x, w.y);
      const r = Math.max(physR(w) * view.scale, 18);
      const d = Math.hypot(px - c.x, py - c.y);
      if (d <= r && d < bestD) { best = i; bestD = d; }
    });
    return best;
  }

  function localPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function moveWheel(i, x, y) {
    const w = state.wheels[i];
    w.x = Math.round(clampNum(x, -COORD_MAX, COORD_MAX, w.x) * 2) / 2;
    w.y = Math.round(clampNum(y, -COORD_MAX, COORD_MAX, w.y) * 2) / 2;
    if (i === K().idx && K().auto && tensionUsable()) {
      // 自由方向：貼著軌跡走；沿連線：拖曳決定方向、距離自動算；只動 X／Y：拖曳決定另一軸
      let p;
      // 拖曳張緊輪：依游標位置換算最接近的整數齒數，再貼到該齒數剛好張緊的位置。
      // 這樣可以把張緊輪推得更緊或放得更鬆（每次 1 齒），而不是被鎖在原本齒數的軌跡上。
      const Lp = lengthWithWheelAt(i, x, y);
      if (Number.isFinite(Lp)) {
        const n = Math.max(20, Math.min(2000, Math.round(Lp / SPEC().pitch)));
        if (n !== T().teeth) {
          const q = solveWheelFor(i, K().axis, K().ref, x, y, n * SPEC().pitch);
          if (q) { T().teeth = n; drag && (drag.teethChanged = true); renderTargetForm(); }
        }
      }
      if (K().axis === 'line') {
        const r = state.wheels[K().ref];
        const d = Math.hypot(w.x - r.x, w.y - r.y) || 1;
        const vx = x - r.x, vy = y - r.y, L = Math.hypot(vx, vy) || 1;
        p = solveWheelFor(i, 'line', K().ref, r.x + vx / L * d, r.y + vy / L * d, targetLen());
      } else {
        p = solveWheelFor(i, K().axis, K().ref, x, y, targetLen());
      }
      if (p) { w.x = +p.x.toFixed(3); w.y = +p.y.toFixed(3); }
    }
    if (T().mode === 'center' && (i === T().a || i === T().b)) {
      const A = state.wheels[T().a], B = state.wheels[T().b];
      T().center = Math.hypot(B.x - A.x, B.y - A.y);
      renderTargetForm();
    }
    syncXYInputs(i);
    sol = solve();
    renderResults();
    draw();
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button === 2) return;
    const p = localPoint(e);
    const i = hitWheel(p.x, p.y);
    canvas.focus({ preventScroll: true });
    if (i >= 0 && state.wheels[i].locked) {
      select(i, true);
      toast(fmt(t('mbLockedNoMove'), { n: i + 1 }));
      drag = null;
      e.preventDefault();
      return;
    }
    if (i >= 0) {
      const wpt = s2w(p.x, p.y);
      drag = { i, dx: state.wheels[i].x - wpt.x, dy: state.wheels[i].y - wpt.y, moved: false };
      select(i, true);
    } else {
      drag = { pan: true, sx: p.x, sy: p.y, ox: view.ox, oy: view.oy, moved: false };
    }
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', e => {
    const p = localPoint(e);
    if (!drag) {
      const h = hitWheel(p.x, p.y);
      canvas.style.cursor = h >= 0 ? (state.wheels[h].locked ? 'not-allowed' : 'move') : 'grab';
      if (e.pointerType === 'mouse' && h !== hovered) { hovered = h; draw(); }
      return;
    }
    if (drag.pan) {
      if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 4) drag.moved = true;
      view.ox = drag.ox + (p.x - drag.sx);
      view.oy = drag.oy + (p.y - drag.sy);
      draw();
      return;
    }
    const wpt = s2w(p.x, p.y);
    drag.moved = true;
    moveWheel(drag.i, wpt.x + drag.dx, wpt.y + drag.dy);
  });
  const endDrag = () => {
    if (drag && !drag.pan && drag.moved) {
      if (state.wheels[drag.i]) userPlaced.add(state.wheels[drag.i]);
      update(); renderList();
      if (drag.teethChanged) toast(fmt(t('mbTeethDragged'), { n: T().teeth }));
    }
    // 點一下空白處（沒有拖動）：取消選取，名稱標籤跟著收起（觸控裝置靠這個隱藏）
    if (drag && drag.pan && !drag.moved && selected >= 0) { drag = null; select(-1, false); return; }
    drag = null;
    draw();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => { if (hovered >= 0) { hovered = -1; draw(); } });

  // 雙擊空白處：在該位置新增惰輪（自動排序會幫它接進最近的皮帶段）
  canvas.addEventListener('dblclick', e => {
    const p = localPoint(e);
    if (hitWheel(p.x, p.y) >= 0 || state.wheels.length >= MAX_WHEELS) return;
    const wpt = s2w(p.x, p.y);
    state.wheels.push({ kind: 'idler', teeth: 18, od: 22, side: 'inside', x: Math.round(wpt.x * 2) / 2, y: Math.round(wpt.y * 2) / 2 });
    selected = state.wheels.length - 1;
    renderList();
    update();
    select(selected, true);
  });

  // 方向鍵微調選取的輪子：1 mm，Shift 10 mm，Alt 0.5 mm
  canvas.addEventListener('keydown', e => {
    if (selected < 0 || !state.wheels[selected]) return;
    if (state.wheels[selected].locked && /^Arrow/.test(e.key)) { e.preventDefault(); toast(fmt(t('mbLockedNoMove'), { n: selected + 1 })); return; }
    const step = e.shiftKey ? 10 : (e.altKey ? 0.5 : 1);
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const w = state.wheels[selected];
    moveWheel(selected, w.x + d[0], w.y + d[1]);
    save();
  });

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const p = localPoint(e);
    const before = s2w(p.x, p.y);
    const k = Math.exp(-e.deltaY * 0.0015);
    view.scale = Math.max(0.2, Math.min(40, view.scale * k));
    view.ox = p.x - before.x * view.scale;
    view.oy = p.y + before.y * view.scale;
    draw();
  }, { passive: false });

  if (window.ResizeObserver) {
    // 只有畫布尺寸真的改變才重新置中，避免拖曳或輸入時視角跳動
    new ResizeObserver(() => {
      if (!active) return;
      const r = canvas.getBoundingClientRect();
      const key = `${Math.round(r.width)}x${Math.round(r.height)}`;
      if (key !== lastSize) { lastSize = key; if (!drag) fitView(); }
      draw();
    }).observe(canvas);
  }

  // ---------------------------------------------------------------
  // 對外介面
  // ---------------------------------------------------------------
  function reportText() {
    if (!sol || !sol.valid) return '';
    const lines = [];
    const chain = /^chain/.test(state.beltType);
    const L = chain ? ' links' : 'T';
    lines.push(chain ? '=== Team 8725 | Multi-Sprocket Roller Chain Report ===' : '=== Team 8725 | Multi-Pulley HTD-5M Belt Report ===');
    lines.push(`${chain ? 'Chain' : 'Belt'}: ${{ double: 'Double-sided (DD5M)', chain25: '#25 roller chain', chain35: '#35 roller chain' }[state.beltType] || 'Single-sided (HTD-5M)'}`);
    state.wheels.forEach((w, i) => {
      const r = sol.wheels[i];
      if (r.excluded) { lines.push(`#${i + 1} not touching ${chain ? 'chain' : 'belt'} (inside loop)`); return; }
      const size = w.kind === 'pulley' ? `${w.teeth}T ${chain ? 'sprocket' : 'pulley'}` : `OD ${w.od}mm idler`;
      const mesh = r.mesh !== null && r.contact === 'teeth' ? ` | mesh ${r.mesh}T` : '';
      lines.push(`#${i + 1} ${size} @ (${w.x}, ${w.y}) ${w.side} | pitch R ${r.r.toFixed(2)}mm | wrap ${r.wrapDeg.toFixed(1)}°${mesh}`);
    });
    lines.push(`${chain ? 'Chain' : 'Belt'} order: ${sol.order.map(i => i + 1).join(' -> ')}`);
    lines.push(`Pitch length: ${sol.totalLen.toFixed(2)} mm (${sol.teethExact.toFixed(2)}${L})`);
    if (T().mode === 'teeth' && T().teeth > 0) lines.push(`Target ${chain ? 'chain' : 'belt'}: ${T().teeth}${L} (${targetLen()} mm)${K().idx >= 0 ? ` | tensioner: wheel ${K().idx + 1} (${K().axis})` : ''}`);
    if (state.wheels[T().a] && state.wheels[T().b] && T().a !== T().b) {
      const A = state.wheels[T().a], B = state.wheels[T().b];
      lines.push(`Center distance wheel ${T().a + 1}-${T().b + 1}: ${Math.hypot(B.x - A.x, B.y - A.y).toFixed(2)} mm`);
    }
    lines.push(`Suggested ${chain ? 'chains' : 'belts'}: ${sol.teethUp}${L} (${sol.teethUp * SPEC().pitch} mm) / ${sol.teethDown}${L} (${sol.teethDown * SPEC().pitch} mm)`);
    sol.warnings.forEach(w => lines.push(`! ${warningText(w).text}`));
    return lines.join('\n') + '\n';
  }

  return {
    activate() {
      active = true;
      root.hidden = false;
      refreshPaint();
      renderStatic();
      renderList();
      view.fitted = false;
      update();
      recordNow();
      syncTitle();
    },
    // 側欄的「皮帶計算」與「鏈條計算」共用這一頁，只切換傳動件
    setFamily(fam) {
      const chain = state.beltType === 'chain25' || state.beltType === 'chain35';
      if (fam === 'chain' && !chain) { state.lastBelt = state.beltType; state.beltType = state.lastChain || 'chain25'; }
      else if (fam === 'belt' && chain) { state.lastChain = state.beltType; state.beltType = state.lastBelt || 'single'; }
      else return;
      if (active) { renderStatic(); renderList(); view.fitted = false; update(); syncTitle(); }
    },
    isChain() { return state.beltType === 'chain25' || state.beltType === 'chain35'; },
    applyShared(d) {
      if (!validSetup(d)) return false;
      state = normalize(clone(d)); orderHint = null;
      currentSaveId = '';
      selected = -1; expanded = -1;
      if (active) { renderStatic(); renderList(); view.fitted = false; update(); }
      save();
      toast(t('mbShareLoaded'));
      return true;
    },
    deactivate() {
      active = false;
      root.hidden = true;
    },
    refresh() {
      refreshPaint();
      draw();
    },
    relabel() {
      if (!active) return;
      renderStatic();
      renderList();
      renderResults();
      draw();
    },
    reportText,
    shareCode() { copyCodeFor(sharePayload()); },
    undo,
    redo,
    toastCopied() { toast(t('toastReportCopied')); }
  };
}

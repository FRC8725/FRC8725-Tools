// 模式五：多輪皮帶系統（多個皮帶輪＋惰輪，可設內側／外側，支援雙面皮帶）
// 介面層：表單、畫布、結果。幾何計算在 multi-core.js。
import {
  HTD5M, solveMultiBelt, autoOrder, effectiveRadius, physicalRadius, pulleyPitchRadius,
  checkInterference
} from './multi-core.js';

const STORAGE_KEY = 'frc8725.tools.multiBelt';
const MAX_WHEELS = 10;

const PRESETS = {
  basic: {
    beltType: 'single',
    wheels: [
      { kind: 'pulley', teeth: 18, od: 22, x: 0, y: 0, side: 'inside' },
      { kind: 'idler', od: 22, x: 70, y: 18, side: 'outside' },
      { kind: 'pulley', teeth: 36, od: 22, x: 150, y: 0, side: 'inside' }
    ]
  },
  multi: {
    beltType: 'single',
    wheels: [
      { kind: 'pulley', teeth: 30, od: 22, x: 0, y: 0, side: 'inside' },
      { kind: 'pulley', teeth: 30, od: 22, x: 0, y: 120, side: 'inside' },
      { kind: 'pulley', teeth: 30, od: 22, x: 160, y: 120, side: 'inside' },
      { kind: 'pulley', teeth: 30, od: 22, x: 160, y: 0, side: 'inside' },
      { kind: 'idler', od: 22, x: 80, y: -30, side: 'inside' }
    ]
  },
  serp: {
    beltType: 'double',
    wheels: [
      { kind: 'pulley', teeth: 30, od: 22, x: 0, y: 0, side: 'inside' },
      { kind: 'pulley', teeth: 24, od: 22, x: 60, y: -15, side: 'outside' },
      { kind: 'pulley', teeth: 30, od: 22, x: 120, y: 0, side: 'inside' },
      { kind: 'idler', od: 22, x: 60, y: -90, side: 'inside' }
    ]
  }
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function readColor(el, name) {
  el.style.color = `var(${name})`;
  return getComputedStyle(el).color;
}

export function createMultiBelt({ t, toast }) {
  const root = document.getElementById('multiView');
  const canvas = document.getElementById('multiCanvas');
  const ctx = canvas.getContext('2d');
  const listEl = document.getElementById('mbWheelList');
  const tableEl = document.getElementById('mbResultTable');
  const warnEl = document.getElementById('mbWarnings');

  let state = load() || clone(PRESETS.basic);
  if (state.autoOrder === undefined) state.autoOrder = true;
  if (!state.tension) state.tension = { idx: -1, teeth: 0, snap: true };
  let expanded = -1;
  let allOpen = false;
  let locus = { key: '', lines: [] };
  let locusTimer = 0;
  let sol = null;
  let selected = -1;
  let lastSize = '';
  let active = false;
  let paint = {};
  const view = { scale: 1, ox: 0, oy: 0, fitted: false };
  let drag = null;
  let drawQueued = false;

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (raw && Array.isArray(raw.wheels) && raw.wheels.length >= 2) return raw;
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
    set('mbStatUpLabel', 'mbStatUp');
    set('mbStatDownLabel', 'mbStatDown');
    set('mbStatMeshLabel', 'mbStatMesh');
    set('mbCardBeltTitle', 'mbCardBelt');
    set('mbBeltTypeLabel', 'mbBeltType');
    set('mbPresetLabel', 'mbPreset');
    set('mbCardWheelsTitle', 'mbCardWheels');
    set('mbWheelsHint', 'mbWheelsHint');
    set('mbAutoOrderText', 'mbAutoOrder');
    set('mbCardTensionTitle', 'mbCardTension');
    set('mbTensionWheelLabel', 'mbTensionWheel');
    set('mbTargetTeethLabel', 'mbTargetTeeth');
    set('mbTensionSnapText', 'mbTensionSnap');
    set('mbSnapNowText', 'mbSnapNow');
    set('mbTensionHelp', 'mbTensionHelp');
    renderTensionSelect();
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
    set('mbLegPulley', 'mbLegendPulley');
    set('mbLegIdler', 'mbLegendIdler');
    set('mbLegBelt', 'mbLegendBelt');
    canvas.setAttribute('aria-label', t('mbCanvasAria'));

    const beltSel = document.getElementById('mbBeltType');
    beltSel.innerHTML = optionHtml('single', t('mbBeltSingle'), state.beltType) +
      optionHtml('double', t('mbBeltDouble'), state.beltType);
    const presetSel = document.getElementById('mbPreset');
    presetSel.innerHTML = optionHtml('', t('mbPresetPick'), '') +
      optionHtml('basic', t('mbPresetBasic'), '') +
      optionHtml('multi', t('mbPresetMulti'), '') +
      optionHtml('serp', t('mbPresetSerp'), '');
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
      const summary = `${isPulley ? w.teeth + 'T' : 'Ø' + w.od} · ${w.side === 'inside' ? t('mbSideInShort') : t('mbSideOutShort')} · (${w.x}, ${w.y})`;
      return `
      <div class="mb-wheel${w.kind === 'idler' ? ' mb-wheel--idler' : ''}${i === selected ? ' is-selected' : ''}${open ? '' : ' is-collapsed'}" data-i="${i}">
        <div class="mb-wheel-head">
          <button type="button" class="mb-wheel-toggle" data-act="toggle" data-i="${i}" aria-expanded="${open}" aria-controls="mbWheelBody_${i}">
            <span class="mb-wheel-num" aria-hidden="true">${i + 1}</span>
            <span class="mb-wheel-name">${t('mbWheel')} ${i + 1}${i === state.tension.idx ? ' · ' + t('mbTensionTag') : ''}</span>
            <span class="mb-wheel-sum num">${summary}</span>
            <svg class="mb-wheel-chev" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
          </button>
          <span class="mb-wheel-tools">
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
            <label class="field-label" for="mbX_${i}">${t('mbX')}</label>
            <input type="number" inputmode="decimal" id="mbX_${i}" data-i="${i}" data-f="x" step="0.5" value="${w.x}">
          </div>
          <div class="field">
            <label class="field-label" for="mbY_${i}">${t('mbY')}</label>
            <input type="number" inputmode="decimal" id="mbY_${i}" data-i="${i}" data-f="y" step="0.5" value="${w.y}">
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
    if (xi && document.activeElement !== xi) xi.value = w.x;
    if (yi && document.activeElement !== yi) yi.value = w.y;
  }

  listEl.addEventListener('input', e => {
    const el = e.target;
    const i = +el.dataset.i, f = el.dataset.f;
    if (!state.wheels[i] || !f || el.tagName !== 'INPUT') return;
    const v = parseFloat(el.value);
    if (!Number.isFinite(v)) return;
    if (f === 'teeth') { if (v < 10 || v > 200) return; state.wheels[i].teeth = Math.round(v); }
    else if (f === 'od') { if (v < 3 || v > 300) return; state.wheels[i].od = v; }
    else state.wheels[i][f] = v;
    update();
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
    const fixTension = () => {
      if (state.tension.idx === i) state.tension.idx = -1;
      else if (state.tension.idx > i) state.tension.idx--;
    };
    const swapT = (a, b) => {
      if (state.tension.idx === a) state.tension.idx = b; else if (state.tension.idx === b) state.tension.idx = a;
      renderTensionSelect();
    };
    if (btn.dataset.act === 'up' && i > 0) { [ws[i - 1], ws[i]] = [ws[i], ws[i - 1]]; swapT(i, i - 1); }
    else if (btn.dataset.act === 'down' && i < ws.length - 1) { [ws[i + 1], ws[i]] = [ws[i], ws[i + 1]]; swapT(i, i + 1); }
    else if (btn.dataset.act === 'remove' && ws.length > 2) { fixTension(); ws.splice(i, 1); selected = -1; expanded = -1; renderTensionSelect(); }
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
    const push = physicalRadius(w) + 15;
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
    state.beltType = e.target.value === 'double' ? 'double' : 'single';
    update();
  });
  document.getElementById('mbPreset').addEventListener('change', e => {
    const p = PRESETS[e.target.value];
    if (!p) return;
    state = clone(p);
    state.autoOrder = document.getElementById('mbAutoOrder').checked;
    state.tension = { idx: -1, teeth: 0, snap: true };
    selected = -1;
    expanded = -1;
    renderTensionSelect();
    e.target.value = '';
    document.getElementById('mbBeltType').value = state.beltType;
    renderList();
    view.fitted = false;
    update();
  });
  document.getElementById('mbFit').addEventListener('click', () => { fitView(); draw(); });

  // ---------------------------------------------------------------
  // 完美張緊軌跡：固定目標皮帶長度，找張緊輪可以放的所有位置
  // ---------------------------------------------------------------
  function tensionUsable() {
    const k = state.tension.idx;
    return k >= 0 && state.wheels[k] && sol && sol.valid && sol.order.includes(k) && state.tension.teeth > 0;
  }
  function targetLen() { return state.tension.teeth * HTD5M.pitch; }

  // 固定目前的繞行順序，只移動張緊輪時的皮帶長度
  function lengthWithTensionAt(x, y) {
    const k = state.tension.idx;
    const ws = sol.order.map(i => (i === k ? { ...state.wheels[i], x, y } : state.wheels[i]));
    // 張緊輪不能和其他輪重疊
    const me = { ...state.wheels[k], x, y };
    const pr = physicalRadius(me);
    for (let i = 0; i < state.wheels.length; i++) {
      if (i === k) continue;
      const o = state.wheels[i];
      if (Math.hypot(o.x - x, o.y - y) < pr + physicalRadius(o)) return NaN;
    }
    // 只接受實際可行的位置：張緊輪要真的壓到皮帶，皮帶不能交叉或反折
    const r = solveMultiBelt(ws, state.beltType, undefined, { ccw: state.autoOrder });
    if (!r.valid || r.crossed) return NaN;
    if (r.warnings.some(w => w.code === 'wrapSuspicious' || w.code === 'noContact')) return NaN;
    return r.totalLen;
  }

  function renderTensionSelect() {
    const sel = document.getElementById('mbTensionWheel');
    if (!sel) return;
    if (state.tension.idx >= state.wheels.length) state.tension.idx = -1;
    sel.innerHTML = optionHtml('-1', t('mbTensionNone'), String(state.tension.idx)) + state.wheels.map((w, i) =>
      optionHtml(String(i), `${t('mbWheel')} ${i + 1} · ${w.kind === 'pulley' ? w.teeth + 'T' : 'Ø' + w.od}`, String(state.tension.idx))).join('');
    const tt = document.getElementById('mbTargetTeeth');
    if (document.activeElement !== tt) tt.value = state.tension.teeth || '';
    document.getElementById('mbTensionSnap').checked = !!state.tension.snap;
    const on = state.tension.idx >= 0;
    document.getElementById('mbTensionFields').hidden = !on;
  }

  function renderTensionStatus() {
    const el = document.getElementById('mbTensionStatus');
    if (!el) return;
    const btn = document.getElementById('mbSnapNow');
    if (state.tension.idx < 0) { el.textContent = ''; btn.disabled = true; return; }
    if (!sol || !sol.valid) { el.textContent = ''; btn.disabled = true; return; }
    if (!sol.order.includes(state.tension.idx)) {
      el.textContent = t('mbTensionNoContact');
      el.className = 'mb-note mb-bad';
      btn.disabled = true;
      return;
    }
    const T = targetLen(), L = sol.totalLen, d = L - T;
    const ok = Math.abs(d) <= 0.05;
    el.className = ok ? 'mb-note mb-good' : 'mb-note';
    el.textContent = fmt(t(ok ? 'mbTensionOk' : 'mbTensionDiff'), { l: L.toFixed(2), t: T.toFixed(0), d: (d > 0 ? '+' : '') + d.toFixed(2) });
    btn.disabled = false;
  }

  // 牛頓法：沿長度梯度把張緊輪推到 L = 目標
  function projectToLocus(x, y) {
    const T = targetLen();
    const h = 0.05;
    for (let it = 0; it < 40; it++) {
      const L = lengthWithTensionAt(x, y);
      if (!Number.isFinite(L)) return null;
      const f = L - T;
      if (Math.abs(f) < 0.002) return { x, y };
      const gx = (lengthWithTensionAt(x + h, y) - lengthWithTensionAt(x - h, y)) / (2 * h);
      const gy = (lengthWithTensionAt(x, y + h) - lengthWithTensionAt(x, y - h)) / (2 * h);
      const g2 = gx * gx + gy * gy;
      if (!Number.isFinite(g2) || g2 < 1e-9) return null;
      let step = f / g2;
      const maxStep = 20 / Math.sqrt(g2);
      if (Math.abs(step) > maxStep) step = Math.sign(step) * maxStep;
      x -= step * gx; y -= step * gy;
    }
    return Math.abs(lengthWithTensionAt(x, y) - T) < 0.05 ? { x, y } : null;
  }

  function scheduleLocus() {
    clearTimeout(locusTimer);
    if (!tensionUsable()) { locus = { key: '', lines: [] }; return; }
    const k = state.tension.idx;
    const key = JSON.stringify([state.wheels.map((w, i) => (i === k ? [w.kind, w.teeth, w.od, w.side] : w)), sol.order, state.tension.teeth, state.beltType]);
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
    const pad = 120;
    minX -= pad; minY -= pad; maxX += pad; maxY += pad;
    const NX = 170, NY = Math.max(40, Math.round(NX * (maxY - minY) / Math.max(1, maxX - minX)));
    const dx = (maxX - minX) / NX, dy = (maxY - minY) / NY;
    const T = targetLen();
    const f = new Float64Array((NX + 1) * (NY + 1));
    for (let j = 0; j <= NY; j++) {
      for (let i = 0; i <= NX; i++) {
        f[j * (NX + 1) + i] = lengthWithTensionAt(minX + i * dx, minY + j * dy) - T;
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
    locus = { key, lines };
  }

  function snapTensionNow() {
    if (!tensionUsable()) return;
    const k = state.tension.idx;
    const w = state.wheels[k];
    const p = projectToLocus(w.x, w.y);
    if (!p) { toast(t('mbTensionFail')); return; }
    w.x = +p.x.toFixed(2); w.y = +p.y.toFixed(2);
    syncXYInputs(k);
    update();
    renderList();
  }

  document.getElementById('mbTensionWheel').addEventListener('change', e => {
    state.tension.idx = +e.target.value;
    if (state.tension.idx >= 0 && !state.tension.teeth && sol && sol.valid) state.tension.teeth = sol.teethUp;
    renderTensionSelect();
    renderList();
    update();
  });
  document.getElementById('mbTargetTeeth').addEventListener('input', e => {
    const v = Math.round(+e.target.value);
    if (!Number.isFinite(v) || v < 20 || v > 2000) return;
    state.tension.teeth = v;
    update();
  });
  document.getElementById('mbTensionSnap').addEventListener('change', e => { state.tension.snap = e.target.checked; save(); });
  document.getElementById('mbSnapNow').addEventListener('click', snapTensionNow);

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

  function renderResults() {
    const badge = document.getElementById('mbStatusBadge');
    if (!sol.valid) {
      const msg = sol.error === 'overlap'
        ? fmt(t('mbErrOverlap'), { a: Math.min(...sol.pair) + 1, b: Math.max(...sol.pair) + 1 })
        : t('mbErrFew');
      ['mbResLen', 'mbResUp', 'mbResDown', 'mbResMesh'].forEach(id => setText(id, '--'));
      ['mbResLenNote', 'mbResUpNote', 'mbResDownNote', 'mbResMeshNote'].forEach(id => setText(id, ''));
      warnEl.innerHTML = `<div class="callout callout--danger mb-warn">${msg}</div>`;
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
    setText('mbResLen', `${L.toFixed(2)} mm`);
    setText('mbResLenNote', `${sol.teethExact.toFixed(2)} ${t('mbTeethUnit')} · ${(L / 25.4).toFixed(2)} in`);
    const up = sol.teethUp, down = sol.teethDown;
    setText('mbResUp', `${up} ${t('mbTeethUnit')} · ${up * HTD5M.pitch} mm`);
    setText('mbResUpNote', fmt(t('mbAdjust'), { d: '+' + (up * HTD5M.pitch - L).toFixed(2) }));
    setText('mbResDown', `${down} ${t('mbTeethUnit')} · ${down * HTD5M.pitch} mm`);
    setText('mbResDownNote', fmt(t('mbAdjust'), { d: (down * HTD5M.pitch - L).toFixed(2) }));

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
      const speed = refR / r.r;
      if (r.excluded) {
        return `<tr class="mb-row-off"><td><span class="mb-dot${w.kind === 'idler' ? ' mb-dot--idler' : ''}">${i + 1}</span></td>
          <td>${t('mbContactNone')}</td><td class="num">—</td><td class="num">—</td><td class="num">—</td></tr>`;
      }
      const mesh = (r.mesh === null || r.contact !== 'teeth') ? '—' : String(r.mesh);
      const low = r.mesh !== null && r.contact === 'teeth' && r.mesh < HTD5M.minMesh;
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
    const banner = document.getElementById('mbCanvasError');
    const firstErr = items.find(x => x.level === 'danger');
    banner.hidden = !firstErr;
    if (firstErr) banner.textContent = nErr > 1 ? `${firstErr.text}（${fmt(t('mbMoreErrors'), { n: nErr - 1 })}）` : firstErr.text;
    renderTensionStatus();
  }

  // 依目前設定求解；自動排序時先決定繞行順序，再把結果對應回清單編號
  function solve() {
    let order, excluded = [], excludedOutside = [];
    if (state.autoOrder) ({ order, excluded, excludedOutside } = autoOrder(state.wheels, state.beltType));
    else order = state.wheels.map((_, i) => i);
    const raw = solveMultiBelt(order.map(i => state.wheels[i]), state.beltType, undefined, { ccw: state.autoOrder });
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
      const ws = new Array(state.wheels.length);
      raw.wheels.forEach((r, k) => { ws[map(k)] = { ...r, index: map(k) }; });
      excluded.forEach(i => {
        ws[i] = { index: i, excluded: true, r: effectiveRadius(state.wheels[i], state.beltType), wrap: 0, wrapDeg: 0, mesh: null, contact: 'none', ccw: null };
      });
      raw.wheels = ws;
      raw.segs = raw.segs.map(g => ({ ...g, from: map(g.from), to: map(g.to) }));
    }
    raw.warnings.push(...checkInterference(state.wheels, raw));
    const hit = new Set(raw.warnings.filter(w => w.code === 'beltHitsWheel').map(w => w.index));
    raw.warnings = raw.warnings.filter(w => !(w.code === 'notOnBelt' && hit.has(w.index)));
    return raw;
  }

  function update() {
    sol = solve();
    renderResults();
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
      const r = Math.max(physicalRadius(w), sol && sol.valid ? sol.wheels[i].r : 0) + HTD5M.totalH + 6;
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

  function drawNow() {
    const rect = canvasRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = paint.bg;
    ctx.fillRect(0, 0, rect.width, rect.height);
    drawGrid(rect);

    // 原點十字
    const o = w2s(0, 0);
    ctx.strokeStyle = paint.border;
    ctx.beginPath();
    ctx.moveTo(o.x - 8, o.y); ctx.lineTo(o.x + 8, o.y);
    ctx.moveTo(o.x, o.y - 8); ctx.lineTo(o.x, o.y + 8);
    ctx.stroke();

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

    // 輪子
    state.wheels.forEach((w, i) => {
      const c = w2s(w.x, w.y);
      const pr = physicalRadius(w) * view.scale;
      const isPulley = w.kind === 'pulley';
      const off = sol && sol.valid && sol.wheels[i] && sol.wheels[i].excluded;
      ctx.globalAlpha = off ? 0.45 : 1;
      const bad = sol && sol.warnings.some(x => (x.index === i || x.index2 === i) && ['pulleyOnBack', 'wrapSuspicious', 'beltHitsWheel', 'wheelsOverlap', 'outsideNoContact'].includes(x.code) || (x.code === 'lowMesh' && x.index === i && x.mesh < 3));
      ctx.beginPath();
      ctx.arc(c.x, c.y, pr, 0, Math.PI * 2);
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
      if (i === state.tension.idx) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = paint.primary;
        ctx.beginPath();
        ctx.arc(c.x, c.y, pr + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(c.x, c.y, pr, 0, Math.PI * 2);
      }
      ctx.lineWidth = i === selected ? 3 : 2;
      ctx.strokeStyle = bad ? paint.danger : (isPulley ? paint.primary : paint.muted);
      ctx.stroke();
      if (isPulley) {
        // 節圓虛線
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(c.x, c.y, pulleyPitchRadius(w.teeth) * view.scale, 0, Math.PI * 2);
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

    // 皮帶
    if (sol && sol.valid) {
      ctx.save();
      beltPath();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = paint.primary;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = Math.max(3, HTD5M.totalH * view.scale);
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

    // 編號標籤
    ctx.font = `600 12px ${paint.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    state.wheels.forEach((w, i) => {
      const c = w2s(w.x, w.y);
      const pr = physicalRadius(w) * view.scale;
      const label = w.kind === 'pulley' ? `${i + 1} · ${w.teeth}T` : `${i + 1} · Ø${w.od}`;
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
      const pr = Math.max(physicalRadius(w) * view.scale, 8);
      const txt = `X ${w.x}  Y ${w.y}`;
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
      const r = Math.max(physicalRadius(w) * view.scale, 18);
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
    w.x = Math.round(x * 2) / 2;
    w.y = Math.round(y * 2) / 2;
    if (i === state.tension.idx && state.tension.snap && tensionUsable()) {
      const p = projectToLocus(x, y);
      if (p) { w.x = +p.x.toFixed(2); w.y = +p.y.toFixed(2); }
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
    if (i >= 0) {
      const wpt = s2w(p.x, p.y);
      drag = { i, dx: state.wheels[i].x - wpt.x, dy: state.wheels[i].y - wpt.y, moved: false };
      select(i, true);
    } else {
      drag = { pan: true, sx: p.x, sy: p.y, ox: view.ox, oy: view.oy };
    }
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', e => {
    const p = localPoint(e);
    if (!drag) {
      canvas.style.cursor = hitWheel(p.x, p.y) >= 0 ? 'move' : 'grab';
      return;
    }
    if (drag.pan) {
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
    if (drag && !drag.pan && drag.moved) { save(); scheduleLocus(); renderList(); }
    drag = null;
    draw();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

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
    lines.push('=== Team 8725 | Multi-Pulley HTD-5M Belt Report ===');
    lines.push(`Belt: ${state.beltType === 'double' ? 'Double-sided (DD5M)' : 'Single-sided (HTD-5M)'}`);
    state.wheels.forEach((w, i) => {
      const r = sol.wheels[i];
      if (r.excluded) { lines.push(`#${i + 1} not touching belt (inside loop)`); return; }
      const size = w.kind === 'pulley' ? `${w.teeth}T pulley` : `OD ${w.od}mm idler`;
      const mesh = r.mesh !== null && r.contact === 'teeth' ? ` | mesh ${r.mesh}T` : '';
      lines.push(`#${i + 1} ${size} @ (${w.x}, ${w.y}) ${w.side} | pitch R ${r.r.toFixed(2)}mm | wrap ${r.wrapDeg.toFixed(1)}°${mesh}`);
    });
    lines.push(`Belt order: ${sol.order.map(i => i + 1).join(' -> ')}`);
    lines.push(`Pitch length: ${sol.totalLen.toFixed(2)} mm (${sol.teethExact.toFixed(2)} T)`);
    lines.push(`Suggested belts: ${sol.teethUp}T (${sol.teethUp * HTD5M.pitch} mm) / ${sol.teethDown}T (${sol.teethDown * HTD5M.pitch} mm)`);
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
    toastCopied() { toast(t('toastReportCopied')); }
  };
}

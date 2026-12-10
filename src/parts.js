// 零件清單：貼上好幾個分享代碼（或含代碼的連結），列出每個配置用到的零件與數量，再合併成總表。
// 皮帶／鏈條配置（B）：皮帶輪或鏈輪、惰輪、皮帶齒數或鏈條節數；齒輪比（G）：齒輪、皮帶輪、鏈輪與連線的皮帶／鏈條；
// 計算頁（C）：齒輪中心距的兩個齒輪、機構速度的馬達、電梯彈簧平衡的定力彈簧。
import { escapeHtml } from './ui/dom.js';
import { decodeCode, copyText } from './share.js';
import { HTD5M, CHAIN25, CHAIN35, solveMultiBelt, autoOrder } from './multi-core.js';
import { motorById, G } from './calc-core.js';

const STORE = 'frc8725-parts-v1';
const MAX_ENTRIES = 40;
const CODE_RE = /8725[BGC]1[zj]\.[A-Za-z0-9_-]+|#\/(?:belt|ratio)\?s=[A-Za-z0-9_-]+/g;
const LBF = 4.44822;
const CAT_ORDER = ['gear', 'pulley', 'sprocket', 'idler', 'belt', 'chain', 'motor', 'spring'];

// 兩輪開口皮帶／鏈條長度（節圓）
function openLoopLen(r1, r2, C) {
  const d = r2 - r1;
  if (!(C > Math.abs(d))) return NaN;
  return 2 * Math.sqrt(C * C - d * d) + Math.PI * (r1 + r2) + 2 * d * Math.asin(d / C);
}
const htdR = n => (n * HTD5M.pitch) / (2 * Math.PI);
const chainR = (n, p) => p / (2 * Math.sin(Math.PI / n));
const evenUp = n => (n % 2 ? n + 1 : n);

export function createParts({ t, toast }) {
  const root = document.getElementById('partsView');
  let entries = load(); // [{ code, qty, name }]
  let parsed = [];      // 對應 entries 的解析結果 { label, parts: [{cat, spec, qty}], note, error }

  function load() {
    try {
      const a = JSON.parse(localStorage.getItem(STORE));
      return Array.isArray(a) ? a.filter(x => x && typeof x.code === 'string').slice(0, MAX_ENTRIES)
        .map(x => ({ code: x.code.slice(0, 20000), qty: Math.max(1, Math.min(99, Math.round(+x.qty) || 1)), name: String(x.name || '').slice(0, 40) })) : [];
    } catch (_) { return []; }
  }
  function save() { try { localStorage.setItem(STORE, JSON.stringify(entries)); } catch (_) { toast(t('mbSaveFailed')); } }

  const part = (cat, spec, qty = 1) => ({ cat, spec, qty });

  function fromBelt(d) {
    const parts = [];
    const bt = ['single', 'double', 'chain25', 'chain35'].includes(d.beltType) ? d.beltType : 'single';
    const chain = bt === 'chain25' || bt === 'chain35';
    const spec = bt === 'chain35' ? CHAIN35 : (chain ? CHAIN25 : HTD5M);
    const cname = bt === 'chain35' ? '#35' : '#25';
    const wheels = (Array.isArray(d.wheels) ? d.wheels : []).filter(w => w && typeof w === 'object').slice(0, 10).map(w => ({
      kind: w.kind === 'idler' ? 'idler' : 'pulley', teeth: Math.round(+w.teeth) || 18, od: +w.od || 22,
      side: w.side === 'outside' ? 'outside' : 'inside', x: +w.x || 0, y: +w.y || 0
    }));
    wheels.forEach(w => {
      if (w.kind === 'idler') parts.push(part('idler', fmtT('parts_idlerSpec', { d: +w.od.toFixed(1) })));
      else if (chain) parts.push(part('sprocket', fmtT('parts_sprocketSpec', { c: cname, n: w.teeth })));
      else parts.push(part('pulley', fmtT('parts_pulleySpec', { n: w.teeth })));
    });
    // 皮帶齒數／鏈條節數：目標是齒數就用目標，否則用目前位置算出的長度取整
    let n = 0, note = '';
    const tg = d.target && typeof d.target === 'object' ? d.target : {};
    if (tg.mode !== 'center' && Math.round(+tg.teeth) > 0) n = Math.round(+tg.teeth);
    else if (wheels.length >= 2) {
      let ordered = wheels, ccw = false;
      if (d.autoOrder !== false) {
        const ao = autoOrder(wheels, bt, spec);
        ordered = ao.order.filter(i => !ao.excluded.includes(i)).map(i => wheels[i]);
        ccw = true;
      }
      const s = solveMultiBelt(ordered, bt, spec, { ccw });
      if (s.valid) { n = chain ? evenUp(Math.ceil(s.totalLen / spec.pitch - 1e-6)) : Math.round(s.totalLen / spec.pitch); note = t('parts_lenFromPos'); }
    }
    if (n > 0) {
      if (chain) parts.push(part('chain', fmtT('parts_chainSpec', { c: cname, n })));
      else parts.push(part('belt', fmtT(bt === 'double' ? 'parts_beltSpecDouble' : 'parts_beltSpec', { n, l: n * 5 })));
    } else if (wheels.length >= 2) note = t('parts_lenUnknown');
    return { label: t(chain ? 'parts_kindChain' : 'parts_kindBelt'), parts, note };
  }

  function fromRatio(d) {
    const parts = [];
    const nodes = (Array.isArray(d.gearNodes) ? d.gearNodes : []).filter(n => n && typeof n === 'object').slice(0, 40);
    const dp = ty => (ty === 'gear10' ? 10 : ty === 'gear32' ? 32 : 20);
    const isGear = ty => ty === 'gear' || ty === 'gear10' || ty === 'gear32';
    const teethOf = n => Math.max(6, Math.min(400, Math.round(+n.teeth) || 18));
    nodes.forEach(n => {
      const N = teethOf(n);
      if (isGear(n.type)) parts.push(part('gear', fmtT('parts_gearSpec', { dp: dp(n.type), n: N })));
      else if (n.type === 'sprocket25' || n.type === 'sprocket35') parts.push(part('sprocket', fmtT('parts_sprocketSpec', { c: n.type === 'sprocket35' ? '#35' : '#25', n: N })));
      else parts.push(part('pulley', fmtT('parts_pulleySpec', { n: N })));
    });
    let unknown = false;
    (Array.isArray(d.gearLinks) ? d.gearLinks : []).forEach(l => {
      const A = nodes[l && l.a], B = nodes[l && l.b];
      if (!A || !B || (l.kind !== 'belt' && l.kind !== 'chain')) return;
      const C = Math.hypot((+A.x || 0) - (+B.x || 0), (+A.y || 0) - (+B.y || 0));
      if (l.kind === 'belt') {
        const L = openLoopLen(htdR(teethOf(A)), htdR(teethOf(B)), C);
        if (Number.isFinite(L)) { const n = Math.round(L / HTD5M.pitch); parts.push(part('belt', fmtT('parts_beltSpec', { n, l: n * 5 }))); } else unknown = true;
      } else {
        const c35 = A.type === 'sprocket35';
        const p = c35 ? CHAIN35.pitch : CHAIN25.pitch;
        const L = openLoopLen(chainR(teethOf(A), p), chainR(teethOf(B), p), C);
        if (Number.isFinite(L)) parts.push(part('chain', fmtT('parts_chainSpec', { c: c35 ? '#35' : '#25', n: evenUp(Math.ceil(L / p - 1e-6)) })));
        else unknown = true;
      }
    });
    return { label: t('parts_kindRatio'), parts, note: unknown ? t('parts_lenUnknown') : (parts.some(x => x.cat === 'belt' || x.cat === 'chain') ? t('parts_lenFromPos') : '') };
  }

  function fromCalc(d) {
    const v = d && d.v && typeof d.v === 'object' ? d.v : {};
    const parts = [];
    if (d.c === 'gearcd') {
      const dpv = [10, 20, 32].includes(+v.dp) ? +v.dp : 20;
      [v.n1, v.n2].forEach(n => { const N = Math.round(+n); if (N >= 4) parts.push(part('gear', fmtT('parts_gearSpec', { dp: dpv, n: N }))); });
      return { label: t('parts_kindGearcd'), parts, note: '' };
    }
    if (d.c === 'mech') {
      const k = Math.max(1, Math.min(12, Math.round(+v.motors) || 1));
      parts.push(part('motor', motorById(v.motor).name, k));
      return { label: t('parts_kindMech'), parts, note: '' };
    }
    if (d.c === 'spring' && v.kind === 'elevator') {
      const each = (+v.springLbf || 0) * LBF, need = (+v.eMass || 0) * G;
      const n = each > 0 ? Math.max(1, Math.round(need / each)) : 0;
      if (n) parts.push(part('spring', fmtT('parts_springSpec', { f: +(+v.springLbf).toFixed(1) }), n));
      return { label: t('parts_kindSpring'), parts, note: '' };
    }
    return { label: t('parts_kindCalc'), parts, note: t('parts_noParts') };
  }

  function fmtT(key, o) { return Object.entries(o).reduce((s, [k, val]) => s.split('{' + k + '}').join(String(val)), t(key)); }

  async function parseAll() {
    parsed = await Promise.all(entries.map(async e => {
      const r = await decodeCode(e.code).catch(() => null);
      if (!r || !r.data || typeof r.data !== 'object') return { label: t('parts_bad'), parts: [], error: true };
      try {
        return r.kind === 'B' ? fromBelt(r.data) : r.kind === 'G' ? fromRatio(r.data) : fromCalc(r.data);
      } catch (_) { return { label: t('parts_bad'), parts: [], error: true }; }
    }));
    // 之前存下來但讀不出來的代碼直接移除
    if (parsed.some(p => p.error)) {
      entries = entries.filter((_, i) => !parsed[i].error);
      parsed = parsed.filter(p => !p.error);
      save();
    }
  }

  // 同類同規格合併
  function merge(list) {
    const m = new Map();
    list.forEach(p => { const k = p.cat + '|' + p.spec; m.set(k, (m.get(k) || 0) + p.qty); });
    return [...m.entries()].map(([k, qty]) => { const [cat, spec] = k.split('|'); return { cat, spec, qty }; })
      .sort((a, b) => CAT_ORDER.indexOf(a.cat) - CAT_ORDER.indexOf(b.cat) || a.spec.localeCompare(b.spec, undefined, { numeric: true }));
  }
  const tableHtml = rows => rows.length
    ? `<table class="mb-table"><thead><tr><th>${escapeHtml(t('parts_colCat'))}</th><th>${escapeHtml(t('parts_colSpec'))}</th><th>${escapeHtml(t('parts_colQty'))}</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${escapeHtml(t('parts_cat_' + r.cat))}</td><td>${escapeHtml(r.spec)}</td><td class="num">${r.qty}</td></tr>`).join('')}</tbody></table>`
    : `<p class="mb-note">${escapeHtml(t('parts_none'))}</p>`;
  function totals() {
    const all = [];
    parsed.forEach((p, i) => { if (!p.error) p.parts.forEach(x => all.push({ ...x, qty: x.qty * entries[i].qty })); });
    return merge(all);
  }

  function render() {
    const tot = totals();
    root.innerHTML = `
      <div class="parts-layout">
        <section class="card card--flush" aria-labelledby="partsAddTitle">
          <div class="card-head"><h2 id="partsAddTitle">${escapeHtml(t('parts_addTitle'))}</h2></div>
          <div class="card-body parts-add">
            <p class="mb-note">${escapeHtml(t('parts_help'))}</p>
            <label class="field-label" for="partsInput">${escapeHtml(t('parts_inputLabel'))}</label>
            <textarea id="partsInput" class="share-code-input" spellcheck="false" autocomplete="off" placeholder="8725B1z.…&#10;8725G1z.…"></textarea>
            <p class="mb-note mb-bad" id="partsErr" role="alert" hidden></p>
            <div class="parts-actions">
              <button type="button" class="button button--primary" data-parts="add">${escapeHtml(t('parts_add'))}</button>
              <button type="button" class="button" data-parts="clear" ${entries.length ? '' : 'disabled'}>${escapeHtml(t('parts_clear'))}</button>
            </div>
          </div>
        </section>
        <section class="card card--flush" aria-labelledby="partsTotalTitle">
          <div class="card-head">
            <h2 id="partsTotalTitle">${escapeHtml(fmtT('parts_totalTitle', { n: entries.length }))}</h2>
            <button type="button" class="button button--sm" data-parts="copy" ${tot.length ? '' : 'disabled'}>${escapeHtml(t('parts_copy'))}</button>
          </div>
          <div class="card-body">${entries.length ? tableHtml(tot) : `<p class="mb-note">${escapeHtml(t('parts_empty'))}</p>`}</div>
        </section>
        ${entries.map((e, i) => {
          const p = parsed[i] || { label: '…', parts: [] };
          if (p.error) return '';
          return `
          <section class="card card--flush parts-entry" aria-labelledby="partsEntry_${i}">
            <div class="card-head">
              <h3 id="partsEntry_${i}"><span class="mb-wheel-num" aria-hidden="true">${i + 1}</span> ${escapeHtml(e.name || p.label)}</h3>
              <div class="parts-entry-tools">
                <label class="field-label" for="partsQty_${i}">${escapeHtml(t('parts_sets'))}</label>
                <div class="input-wrap parts-qty"><input type="number" inputmode="numeric" id="partsQty_${i}" data-parts-qty="${i}" min="1" max="99" step="1" value="${e.qty}"></div>
                <button type="button" class="icon-button" data-parts-del="${i}" aria-label="${escapeHtml(fmtT('parts_delAria', { n: i + 1 }))}" title="${escapeHtml(fmtT('parts_delAria', { n: i + 1 }))}"><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-close.svg#icon-close"></use></svg></button>
              </div>
            </div>
            <div class="card-body">
              <div class="field">
                <label class="field-label" for="partsName_${i}">${escapeHtml(t('parts_nameLabel'))}</label>
                <div class="input-wrap"><input type="text" id="partsName_${i}" data-parts-name="${i}" maxlength="40" value="${escapeHtml(e.name)}" placeholder="${escapeHtml(p.label)}"></div>
              </div>
              ${p.error ? `<div class="callout callout--danger mb-warn">${escapeHtml(t('parts_badHelp'))}</div>` : tableHtml(merge(p.parts))}
              ${p.note ? `<p class="mb-note">${escapeHtml(p.note)}</p>` : ''}
            </div>
          </section>`;
        }).join('')}
      </div>`;
  }

  async function addFromText(text) {
    const codes = [...new Set((String(text || '').match(CODE_RE) || []))];
    const err = root.querySelector('#partsErr');
    if (!codes.length) { err.textContent = t('parts_noCode'); err.hidden = false; return; }
    // 讀不出來的代碼直接略過，只用提示告訴使用者有幾個
    const good = [];
    for (const code of codes) {
      const r = await decodeCode(code).catch(() => null);
      if (r && r.data && typeof r.data === 'object') good.push(code);
    }
    const bad = codes.length - good.length;
    const room = MAX_ENTRIES - entries.length;
    const take = good.slice(0, room);
    if (!take.length && bad) { err.textContent = fmtT('parts_allBad', { n: bad }); err.hidden = false; toast(fmtT('parts_allBad', { n: bad })); return; }
    take.forEach(code => entries.push({ code, qty: 1, name: '' }));
    save();
    await parseAll();
    render();
    toast(fmtT('parts_added', { n: take.length }) + (bad ? ' ' + fmtT('parts_addedBad', { n: bad }) : '') + (good.length > room ? ' ' + fmtT('parts_full', { n: MAX_ENTRIES }) : ''));
  }

  root.addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.parts === 'add') await addFromText(root.querySelector('#partsInput').value);
    else if (b.dataset.parts === 'clear') { entries = []; parsed = []; save(); render(); toast(t('parts_cleared')); root.querySelector('#partsInput')?.focus(); }
    else if (b.dataset.parts === 'copy') {
      const lines = totals().map(r => `${t('parts_cat_' + r.cat)}\t${r.spec}\t${r.qty}`);
      const ok = await copyText([`${t('parts_colCat')}\t${t('parts_colSpec')}\t${t('parts_colQty')}`, ...lines].join('\n'));
      toast(t(ok ? 'parts_copied' : 'mbShareFailed'));
    } else if (b.dataset.partsDel !== undefined) {
      const i = +b.dataset.partsDel;
      entries.splice(i, 1); parsed.splice(i, 1); save(); render();
      (root.querySelector(`[data-parts-del="${Math.min(i, entries.length - 1)}"]`) || root.querySelector('#partsInput'))?.focus();
    }
  });
  root.addEventListener('change', e => {
    const q = e.target.dataset.partsQty;
    if (q === undefined) return;
    const n = Math.round(+e.target.value);
    const ok = Number.isFinite(n) && n >= 1 && n <= 99;
    e.target.setAttribute('aria-invalid', String(!ok));
    if (!ok) return;
    entries[+q].qty = n; save();
    const y = root.scrollTop; render(); root.scrollTop = y;
    root.querySelector(`#partsQty_${q}`)?.focus();
  });
  root.addEventListener('input', e => {
    const i = e.target.dataset.partsName;
    if (i === undefined) return;
    entries[+i].name = e.target.value.slice(0, 40); save();
    const h = root.querySelector(`#partsEntry_${i}`);
    if (h) h.lastChild.textContent = ' ' + (entries[+i].name || (parsed[+i] || {}).label || '');
  });
  root.addEventListener('paste', e => {
    // 在清單頁任何地方（不在輸入框裡）按 Ctrl+V，直接加入
    const tag = e.target.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    const text = e.clipboardData && e.clipboardData.getData('text');
    if (text && CODE_RE.test(text)) { CODE_RE.lastIndex = 0; e.preventDefault(); e.stopPropagation(); addFromText(text); }
    CODE_RE.lastIndex = 0;
  });

  return {
    async activate() { root.hidden = false; await parseAll(); render(); root.scrollTop = 0; },
    deactivate() { root.hidden = true; },
    refresh() { if (!root.hidden) render(); },
    isActive: () => !root.hidden,
    addFromText
  };
}

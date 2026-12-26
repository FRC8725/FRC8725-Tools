/**
 * 計算器共用頁面：左邊輸入、右邊結果。每個工具只要描述欄位與算法：
 *   {
 *     fields: { 欄位: { type: 'select'|'int'|'num'|'rows', value: 預設, options?(), range?: [min, max] } },
 *     groups: [[標題 key, [欄位…]]],
 *     hidden?(v): 目前不顯示的欄位,
 *     sources: [[名稱, 網址]],
 *     compute(v) → { tiles, notes: [{ tone, text }], table?: { title, head, rows, highlight }, chart?, refine?(runner) → Promise<同樣的結果> },
 *     worker?: URL（refine 用）, ratioField?: 可從齒輪比頁帶入的欄位,
 *   }
 * 文字 key 是 c_<工具>_<欄位>，後面加 _u 是單位、加 _h 是說明。
 */
import { escapeHtml, icon, qs, keepScroll } from '../../ui/dom.js';
import { selectField, statCard } from '../../ui/components.js';
import { toast, toastError } from '../../ui/toast.js';
import { createRunner } from '../../core/background.js';
import { mountSaves } from '../../core/saves.js';
import { shareCode, toastBadCode } from '../../core/share-ui.js';
import { readJson, writeJson } from '../../core/storage.js';
import { allTools, loadTool } from '../../core/registry.js';
import { t, hasText, pick } from '../../core/i18n.js';
import { setHtml, markInvalid, numberField, notices, bindTabs, panelHtml, tabCount } from '../../core/view.js';
import { createChart } from './chart.js';
import './text.js';

const MAX_ROWS = 20;
const ROW_RANGES = { mass: [0, 500], h: [-2000, 5000], x: [-2000, 2000], follow: [0, 1] };
const clamp = (value, [lo, hi]) => { const n = +value; return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : 0; };
const within = (n, [lo, hi]) => Number.isFinite(n) && n >= lo && n <= hi;

/** 存檔或分享代碼的內容 → 每個欄位都在合理範圍的輸入值。 */
export function sanitize(fields, raw) {
  const out = {};
  for (const [name, field] of Object.entries(fields)) {
    const given = raw && typeof raw === 'object' ? raw[name] : undefined;
    out[name] = structuredClone(field.value);
    if (field.type === 'rows') {
      if (!Array.isArray(given)) continue;
      out[name] = given.slice(0, MAX_ROWS).filter((row) => row && typeof row === 'object')
        .map((row) => ({ name: String(row.name || '').slice(0, 40), ...Object.fromEntries(Object.entries(ROW_RANGES).map(([key, range]) => [key, clamp(row[key], range)])) }));
    } else if (field.type === 'select') {
      if (field.options().some(([value]) => value === String(given))) out[name] = String(given);
    } else if (Number.isFinite(+given) && given !== '' && given !== null) {
      const n = clamp(given, field.range);
      out[name] = field.type === 'int' ? Math.round(n) : n;
    }
  }
  return out;
}

export function mountCalc(body, { tool, signal, shared }, definition) {
  const { fields, groups, compute } = definition;
  const key = `frc8725.tools.calc.${tool.id}`;
  let values = sanitize(fields, shared ? shared.v : readJson(key));
  let shown = null; // 目前畫面上的結果，報告用
  let timer = 0;
  const runner = definition.worker ? createRunner(definition.worker) : null;
  const e = (name, vars) => escapeHtml(t(name, vars));

  body.innerHTML = `
    <div class="x-bench">
      ${panelHtml([
        { id: 'input', label: t('tabInput'), html: '<div data-form></div>' },
        { id: 'saves', label: t('tabSaves') },
        { id: 'method', label: t('tabMethod'), html: `<section class="x-group"><h2>${e('c_method')}</h2><p>${e(`c_${tool.id}_method`)}</p><ul class="x-sources">${definition.sources.map(([name, url]) => `<li><a href="${url}" target="_blank" rel="noopener noreferrer">${escapeHtml(name)}</a></li>`).join('')}</ul></section>` },
      ], t('panelLabel'))}
      <div class="x-stage x-stage--flow" data-scroll-key="calc-result">
        <div class="grid grid--stats x-stats" data-tiles aria-live="polite"></div>
        <div class="x-notes" data-notes></div>
        <section class="card" data-chart hidden><h2 data-chart-title></h2><canvas class="x-chart" role="img"></canvas><p class="muted" data-chart-note></p></section>
        <section class="card" data-table hidden></section>
      </div>
    </div>`;
  const panel = qs('.x-panel', body);
  const form = qs('[data-form]', panel);
  const chart = createChart(qs('canvas', body), { signal });
  bindTabs(panel, { current: 'input', signal, onChange() {} });
  const saves = mountSaves(qs('[data-pane="saves"]', panel), {
    storageKey: `frc8725.tools.calcSaves.${tool.id}`,
    signal,
    valid: (entry) => !!entry.v,
    capture: () => ({ v: structuredClone(values) }),
    defaultName: () => `${pick(tool.title)} ${new Date().toLocaleDateString()}`,
    meta: (entry) => new Date(entry.savedAt || 0).toLocaleDateString(),
    onLoad: (entry) => setAll(entry.v),
    onShare: (entry) => shareCode('C', { c: tool.id, v: entry.v }),
    onCount: (count) => tabCount(panel, 'saves', count),
    text: { namePlaceholder: t('c_saveNamePh'), searchPlaceholder: t('c_saveSearchPh'), empty: t('c_saveEmpty') },
  });

  /* ---------- 輸入 ---------- */
  function fieldHtml(name) {
    const field = fields[name];
    const text = `c_${tool.id}_${name}`;
    const extra = (suffix) => (hasText(text + suffix) ? t(text + suffix) : '');
    const id = `calc-${name}`;
    if (field.type === 'rows') return `<div class="x-wide">${rowsHtml(name)}</div>`;
    if (field.type === 'select') return selectField({ id, name, label: t(text), options: field.options(), value: values[name], hint: extra('_h') });
    return numberField({ id, label: t(text), unit: extra('_u'), hint: extra('_h'), value: values[name], attrs: `data-name="${name}" min="${field.range[0]}" max="${field.range[1]}" step="${field.type === 'int' ? 1 : 'any'}"` });
  }
  function rowsHtml(name) {
    const rows = values[name];
    return `
      <p class="muted">${e(`c_${tool.id}_${name}_h`)}</p>
      <ul class="x-parts">${rows.map((row, i) => `
        <li class="x-part" data-row="${i}" data-rows="${name}">
          <div class="x-part-head"><label class="visually-hidden" for="row-name-${i}">${e('c_row_name')} ${i + 1}</label><input type="text" id="row-name-${i}" data-cell="name" maxlength="40" value="${escapeHtml(row.name)}" placeholder="${e('c_row_name')}">
          <button class="icon-button icon-button--danger" type="button" data-act="removeRow" aria-label="${e('c_row_del')} ${i + 1}"${rows.length <= 1 ? ' disabled' : ''}>${icon('icon-close')}</button></div>
          <div class="x-part-cells">${Object.entries(ROW_RANGES).map(([cell, [lo, hi]]) => `<div class="field"><label class="field-label" for="row-${cell}-${i}">${e(`c_row_${cell}`)}</label><input type="number" inputmode="decimal" id="row-${cell}-${i}" data-cell="${cell}" min="${lo}" max="${hi}" step="${cell === 'follow' ? 0.5 : 'any'}" value="${row[cell]}"></div>`).join('')}</div>
        </li>`).join('')}</ul>
      <button class="button button--sm" type="button" data-act="addRow" data-rows="${name}"${rows.length >= MAX_ROWS ? ' disabled' : ''}>${icon('icon-plus')}${e('c_row_add')}</button>`;
  }
  function renderForm(focusId = '') {
    const hidden = new Set(definition.hidden?.(values));
    keepScroll(form.parentElement, () => {
      form.innerHTML = groups.map(([title, names]) => {
        const visible = names.filter((name) => !hidden.has(name));
        return visible.length ? `
          <section class="x-group"><h2>${e(title)}</h2><div class="x-fields">${visible.map(fieldHtml).join('')}</div>
          ${names.includes(definition.ratioField) ? `<button class="button button--sm" type="button" data-act="fromRatio">${icon('icon-download')}${e('c_fromRatio')}</button>` : ''}</section>` : '';
      }).join('') + `<button class="button button--sm button--ghost" type="button" data-act="reset">${icon('icon-refresh')}${e('c_reset')}</button>`;
    });
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  }
  function setAll(raw) {
    values = sanitize(fields, raw);
    writeJson(key, values);
    renderForm();
    update();
  }
  /** 打字時稍等一下再算，連續輸入只算最後一次。 */
  function edited() {
    clearTimeout(timer);
    timer = setTimeout(() => { writeJson(key, values); update(); }, 60);
  }

  /* ---------- 結果 ---------- */
  function show(result) {
    shown = result;
    const { tiles, notes, table, chart: spec } = result;
    setHtml(qs('[data-tiles]', body), tiles.map(statCard).join(''));
    setHtml(qs('[data-notes]', body), notices(notes.map(({ tone, text }) => ({ tone, html: escapeHtml(text) }))));
    const tableCard = qs('[data-table]', body);
    tableCard.hidden = !table?.rows.length;
    if (!tableCard.hidden) {
      setHtml(tableCard, `<h2>${escapeHtml(table.title)}</h2><div class="x-table-wrap"><table class="data x-table"><thead><tr>${table.head.map((h) => `<th scope="col" class="x-end">${escapeHtml(h)}</th>`).join('')}</tr></thead>
        <tbody>${table.rows.map((row, i) => `<tr${i === table.highlight ? ' aria-current="true"' : ''}>${row.map((cell) => `<td class="num">${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    }
    const chartCard = qs('[data-chart]', body);
    chartCard.hidden = !spec;
    if (spec) {
      qs('[data-chart-title]', chartCard).textContent = spec.title;
      qs('[data-chart-note]', chartCard).textContent = (spec.series || []).filter((s) => s.label).map((s) => s.label).join(' · ');
      chart.show(spec);
    }
  }
  async function update() {
    const result = compute(values);
    // 還有背景計算時先留著上一張圖，避免畫面跳動
    show(result.refine && shown ? { ...result, chart: shown.chart, table: shown.table } : result);
    runner?.cancel();
    if (!result.refine) return;
    try { show(await result.refine(runner)); } catch (error) {
      if (error.name !== 'AbortError') { console.error(`[${tool.id}] 背景計算失敗`, error); toastError(t('c_refineFailed')); }
    }
  }

  /* ---------- 操作 ---------- */
  form.addEventListener('input', (event) => {
    const input = event.target;
    const { name, cell } = input.dataset;
    if (cell) {
      const item = input.closest('[data-rows]').dataset;
      const row = values[item.rows][+item.row];
      if (cell === 'name') row.name = input.value;
      else {
        const n = parseFloat(input.value);
        const ok = within(n, ROW_RANGES[cell]);
        markInvalid(input, !ok);
        if (!ok) return;
        row[cell] = n;
      }
      edited();
    } else if (name) {
      const n = parseFloat(input.value);
      const ok = within(n, fields[name].range) && (fields[name].type !== 'int' || Number.isInteger(n));
      markInvalid(input, !ok);
      if (!ok) return;
      values[name] = n;
      edited();
    }
  });
  form.addEventListener('change', (event) => {
    const { name, value, id } = event.target;
    if (event.target.tagName !== 'SELECT') return;
    values[name] = value;
    writeJson(key, values);
    renderForm(id);
    update();
  });
  const rowsChanged = (focusId) => { writeJson(key, values); renderForm(focusId); update(); };
  const actions = {
    addRow({ rows }) { values[rows].push({ name: '', mass: 1, h: 300, x: 0, follow: 0 }); rowsChanged(`row-name-${values[rows].length - 1}`); },
    removeRow(_, button) { const { rows, row } = button.closest('[data-row]').dataset; values[rows].splice(+row, 1); rowsChanged(`row-name-${Math.max(0, +row - 1)}`); },
    reset() { saves.clearCurrent(); setAll(null); toast(t('c_resetDone')); },
    async fromRatio() {
      const ratio = (await loadTool(allTools().find((x) => x.id === 'ratio'))).currentRatio();
      if (!ratio) { toast(t('c_noRatio')); return; }
      values[definition.ratioField] = +ratio.toFixed(3);
      rowsChanged(`calc-${definition.ratioField}`);
      toast(t('c_ratioIn', { g: ratio.toFixed(2) }));
    },
  };
  form.addEventListener('click', (event) => {
    const button = event.target.closest('[data-act]');
    if (button) actions[button.dataset.act](button.dataset, button);
  });

  writeJson(key, values);
  renderForm();
  update();
  if (shared) { if (shared.v) toast(t('c_shareLoaded')); else toastBadCode(); }

  return {
    report: () => `=== Team 8725 | ${pick(tool.title)} ===\n${shown.tiles.map((x) => `${x.label}: ${x.value} (${x.note || ''})`).join('\n')}\n${shown.notes.map((x) => `- ${x.text}`).join('\n')}\n`,
    share: () => shareCode('C', { c: tool.id, v: values }),
    cleanup() { clearTimeout(timer); writeJson(key, values); runner?.dispose(); },
  };
}

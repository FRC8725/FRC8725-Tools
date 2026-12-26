/** 零件清單：貼上多個分享代碼，列出每個配置用到的零件，合併成總表。 */
import { escapeHtml, icon, qs, setFieldError } from '../../ui/dom.js';
import { emptyState } from '../../ui/components.js';
import { confirmDialog } from '../../ui/dialog.js';
import { toast, toastError, toastSuccess } from '../../ui/toast.js';
import { CODES_IN_TEXT, copyText, decodeCode } from '../../core/share.js';
import { readJson, writeJson } from '../../core/storage.js';
import { setHtml, repaint, markInvalid } from '../../core/view.js';
import { t } from '../../core/i18n.js';
import { merge, partsOf } from './bom.js';
import './text.js';

const STORE = 'frc8725-parts-v1';
const MAX = 40;
const text = (value, max) => String(value || '').slice(0, max);
const e = (key, vars) => escapeHtml(t(key, vars));

/** 讀代碼並列出零件；讀不出來回傳 null。 */
async function parse(code) {
  const decoded = await decodeCode(code);
  if (!decoded?.data || typeof decoded.data !== 'object') return null;
  try { return partsOf(decoded); } catch { return null; }
}

export function mount(body, { signal }) {
  const saved = readJson(STORE, []);
  let entries = (Array.isArray(saved) ? saved : []).filter((x) => x && typeof x.code === 'string').slice(0, MAX)
    .map((x) => ({ code: text(x.code, 20000), qty: Math.max(1, Math.min(99, Math.round(+x.qty) || 1)), name: text(x.name, 40) }));

  body.innerHTML = `
    <div class="x-bench">
      <section class="card x-panel x-panel--form">
        <h2>${e('parts_addTitle')}</h2>
        <form class="stack" novalidate>
          <div class="field"><label class="field-label" for="parts-codes">${e('parts_inputLabel')}</label>
          <textarea id="parts-codes" name="codes" class="mono" rows="7" spellcheck="false" autocomplete="off" placeholder="8725B1z.…&#10;8725G1z.…"></textarea></div>
          <p class="muted">${e('parts_help')}</p>
          <div class="button-group"><button class="button button--primary" type="submit">${icon('icon-plus')}${e('parts_add')}</button><button class="button button--ghost" type="button" data-act="clear">${e('parts_clear')}</button></div>
        </form>
      </section>
      <div class="x-stage x-stage--flow" data-scroll-key="parts">
        <section class="card" data-total></section>
        <div class="x-entries" data-entries></div>
      </div>
    </div>`;
  const form = qs('form', body);
  const total = qs('[data-total]', body);
  const list = qs('[data-entries]', body);

  const save = () => { if (!writeJson(STORE, entries.map(({ code, qty, name }) => ({ code, qty, name })))) toastError(t('saveFailed')); };
  const totals = () => merge(entries.flatMap((entry) => entry.result.parts.map((p) => ({ ...p, qty: p.qty * entry.qty }))));
  const table = (rows) => (rows.length ? `
    <div class="x-table-wrap"><table class="data x-table"><thead><tr><th scope="col">${e('parts_colCat')}</th><th scope="col">${e('parts_colSpec')}</th><th scope="col" class="x-end">${e('parts_colQty')}</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${e(`parts_cat_${r.cat}`)}</td><td>${escapeHtml(r.spec)}</td><td class="num">${r.qty}</td></tr>`).join('')}</tbody></table></div>` : `<p class="muted">${e('parts_none')}</p>`);

  function renderTotal() {
    const rows = totals();
    qs('[data-act="clear"]', form).disabled = !entries.length;
    setHtml(total, entries.length ? `
      <div class="section-head"><h2>${e('parts_totalTitle', { n: entries.length })}</h2><button class="button button--sm" type="button" data-act="copy"${rows.length ? '' : ' disabled'}>${icon('icon-clipboard')}${e('parts_copy')}</button></div>
      ${table(rows)}` : emptyState({ title: t('parts_emptyTitle'), description: t('parts_empty'), iconName: 'icon-clipboard' }));
  }
  function render() {
    renderTotal();
    repaint(list, entries.map((entry, i) => `
      <section class="card x-entry" data-i="${i}">
        <div class="section-head"><h3><span class="x-wheel-num num" aria-hidden="true">${i + 1}</span><span data-title>${escapeHtml(entry.name || entry.result.label)}</span></h3>
        <button class="icon-button icon-button--danger" type="button" data-act="remove" data-key="remove-${i}" aria-label="${e('parts_delAria', { n: i + 1 })}">${icon('icon-trash')}</button></div>
        <div class="x-entry-fields">
          <div class="field"><label class="field-label" for="part-name-${i}">${e('parts_nameLabel')}</label><input type="text" id="part-name-${i}" data-f="name" maxlength="40" value="${escapeHtml(entry.name)}" placeholder="${escapeHtml(entry.result.label)}"></div>
          <div class="field"><label class="field-label" for="part-qty-${i}">${e('parts_sets')}</label><input type="number" inputmode="numeric" id="part-qty-${i}" data-f="qty" min="1" max="99" step="1" value="${entry.qty}"></div>
        </div>
        ${table(merge(entry.result.parts))}
        ${entry.result.note ? `<p class="field-hint">${escapeHtml(entry.result.note)}</p>` : ''}
      </section>`).join(''));
  }

  /** 讀不出來的代碼略過，只告訴使用者有幾個。 */
  async function addText(source) {
    const codes = [...new Set(String(source || '').match(CODES_IN_TEXT) || [])];
    const fail = (message) => { setFieldError(form, 'codes', message); toastError(message); };
    if (!codes.length) { fail(t('parts_noCode')); return; }
    const good = (await Promise.all(codes.map(async (code) => ({ code, qty: 1, name: '', result: await parse(code) })))).filter((x) => x.result);
    if (signal.aborted) return;
    const bad = codes.length - good.length;
    if (!good.length) { fail(t('parts_allBad', { n: bad })); return; }
    const room = MAX - entries.length;
    const added = good.slice(0, room);
    entries.push(...added);
    save();
    render();
    form.reset();
    setFieldError(form, 'codes', '');
    toastSuccess([t('parts_added', { n: added.length }), bad && t('parts_addedBad', { n: bad }), good.length > room && t('parts_full', { n: MAX })].filter(Boolean).join(' '));
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); addText(form.elements.codes.value); });
  form.addEventListener('input', () => setFieldError(form, 'codes', ''));
  body.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-act]');
    if (!button) return;
    const { act } = button.dataset;
    if (act === 'clear') {
      if (!await confirmDialog({ title: t('parts_clearTitle'), message: t('parts_clearMsg', { n: entries.length }), confirmLabel: t('parts_clear'), cancelLabel: t('cancel') })) return;
      entries = [];
      save();
      render();
      toast(t('parts_cleared'));
      form.elements.codes.focus();
    } else if (act === 'remove') {
      const i = +button.closest('[data-i]').dataset.i;
      entries.splice(i, 1);
      save();
      render();
      (qs(`[data-key="remove-${Math.min(i, entries.length - 1)}"]`, list) || form.elements.codes).focus();
    } else if (act === 'copy') {
      const rows = totals().map((r) => [t(`parts_cat_${r.cat}`), r.spec, r.qty]);
      const ok = await copyText([[t('parts_colCat'), t('parts_colSpec'), t('parts_colQty')], ...rows].map((row) => row.join('\t')).join('\n'));
      if (ok) toastSuccess(t('parts_copied')); else toastError(t('copyFailed'));
    }
  });
  list.addEventListener('input', (event) => {
    const { f } = event.target.dataset;
    const row = event.target.closest('[data-i]');
    const entry = entries[+row.dataset.i];
    if (f === 'name') {
      entry.name = event.target.value;
      qs('[data-title]', row).textContent = entry.name || entry.result.label;
    } else {
      const n = +event.target.value;
      const ok = Number.isInteger(n) && n >= 1 && n <= 99;
      markInvalid(event.target, !ok);
      if (!ok) return;
      entry.qty = n;
      renderTotal();
    }
    save();
  });

  (async () => {
    const results = await Promise.all(entries.map((entry) => parse(entry.code)));
    if (signal.aborted) return;
    const count = entries.length;
    entries = entries.map((entry, i) => ({ ...entry, result: results[i] })).filter((entry) => entry.result); // 以前存下但讀不出來的，直接移除
    if (entries.length !== count) save();
    render();
  })();

  return { paste: addText, focusPaste: () => form.elements.codes.focus() };
}

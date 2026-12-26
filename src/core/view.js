/** 畫面更新小工具：只在內容真的變了才動 DOM，並保住焦點與捲動位置。 */
import { escapeHtml, icon, keepScroll } from '../ui/dom.js';
import { infoTip } from '../ui/components.js';

const last = new WeakMap();

/** 內容跟上次一樣就不動 DOM；拖曳時每個畫格都會呼叫，大多數區塊其實沒變。 */
export function setHtml(node, html) {
  if (!node || last.get(node) === html) return false;
  last.set(node, html);
  node.innerHTML = html;
  return true;
}

/** 整塊重畫：捲動位置與目前焦點（用 id 或 data-key 找回來）都保留。 */
export function repaint(node, html) {
  const active = node.contains(document.activeElement) ? document.activeElement : null;
  const selector = active?.id ? `#${CSS.escape(active.id)}` : active?.dataset.key ? `[data-key="${CSS.escape(active.dataset.key)}"]` : '';
  keepScroll(node.parentElement || node, () => setHtml(node, html));
  if (active && !active.isConnected && selector) node.querySelector(selector)?.focus({ preventScroll: true });
}

export function markInvalid(input, bad) {
  if (bad) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

export const option = (value, label, current, extra = '') => `<option value="${escapeHtml(value)}"${String(value) === String(current) ? ' selected' : ''}${extra}>${escapeHtml(label)}</option>`;

/** 有單位的數字欄位；attrs 放 data-* 與範圍。 */
export function numberField({ id, label, value, unit = '', hint = '', attrs = '', disabled = false }) {
  return `
    <div class="field">
      <div class="field-head"><label class="field-label" for="${id}">${escapeHtml(label)}${unit ? `<span class="x-unit">${escapeHtml(unit)}</span>` : ''}</label>${hint ? infoTip(hint) : ''}</div>
      <input type="number" inputmode="decimal" id="${id}" value="${escapeHtml(value)}" ${attrs}${disabled ? ' disabled' : ''}>
    </div>`;
}

/** options 是已組好的 <option> 字串，需要停用個別選項時用；一般情況用 ui/components.js 的 selectField。 */
export function pickField({ id, label, options, hint = '', attrs = '' }) {
  return `
    <div class="field">
      <div class="field-head"><label class="field-label" for="${id}">${escapeHtml(label)}</label>${hint ? infoTip(hint) : ''}</div>
      <div class="select-wrap"><select id="${id}" ${attrs}>${options}</select>${icon('icon-chevron-down')}</div>
    </div>`;
}

/** 說明與提醒：同一段文字的多則訊息，錯誤排前面。items: [{ tone, html }] */
export const notices = (items) => items.map(({ tone, html }) => `<div class="callout callout--${tone}">${icon(tone === 'success' ? 'icon-check-circle' : tone === 'info' ? 'icon-info' : 'icon-alert')}<div>${html}</div></div>`).join('');

/** 面板分頁：一次只顯示一個 [data-pane]，記住這次停在哪一頁。 */
export function bindTabs(panel, { current, onChange, signal }) {
  const show = (id) => {
    panel.querySelectorAll('[data-tab]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.tab === id)));
    panel.querySelectorAll('[data-pane]').forEach((pane) => { pane.hidden = pane.dataset.pane !== id; });
    onChange(id);
  };
  panel.addEventListener('click', (event) => {
    const button = event.target.closest('[data-tab]');
    if (button) show(button.dataset.tab);
  }, { signal });
  show(current);
  return show;
}

/** 工作台左側的分頁面板。tabs: [{ id, label, html }] */
export function panelHtml(tabs, label) {
  return `
    <section class="card card--flush x-panel" aria-label="${escapeHtml(label)}">
      <div class="x-panel-tabs"><div class="segmented" role="group" aria-label="${escapeHtml(label)}">${tabs.map((tab) => `<button type="button" data-tab="${tab.id}" aria-pressed="false">${escapeHtml(tab.label)}<span class="x-tab-count num" data-count="${tab.id}" hidden></span></button>`).join('')}</div></div>
      ${tabs.map((tab) => `<div class="x-pane" data-pane="${tab.id}" data-scroll-key="${tab.id}" hidden>${tab.html || ''}</div>`).join('')}
    </section>`;
}

/** 分頁按鈕旁的數字；0 不顯示。 */
export function tabCount(panel, id, count, tone = '') {
  const node = panel.querySelector(`[data-count="${id}"]`);
  node.hidden = !count;
  node.textContent = count || '';
  node.dataset.tone = tone;
}

/** 可重複使用的樣板片段。回傳 HTML 字串，由頁面組裝。 */
import { icon, escapeHtml } from './dom.js';

/** 說明圖示：說明文字放進提示框，不佔畫面。讀屏會念出完整說明。 */
export function infoTip(text) {
  if (!text) return '';
  return `<button class="field-info" type="button" data-tooltip="${escapeHtml(text)}" aria-label="說明：${escapeHtml(text)}">${icon('icon-info')}</button>`;
}

/** 欄位標題列：標題（含必填星號）＋說明圖示。 */
function fieldHead(id, label, required, hint) {
  const labelHtml = `<label class="field-label" for="${escapeHtml(id)}">${escapeHtml(label)}${required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label>`;
  return hint ? `<div class="field-head">${labelHtml}${infoTip(hint)}</div>` : labelHtml;
}

/** 狀態徽章。meta 來自產品的列舉：{ label, tone, icon }；tone 依 design.json#tone。 */
export function badge({ label, tone = 'neutral', icon: iconName = '' }) {
  return `<span class="badge badge--${tone}">${iconName ? icon(iconName) : ''}${escapeHtml(label)}</span>`;
}

export function tag(label, iconName) {
  return `<span class="tag">${iconName ? icon(iconName) : ''}${escapeHtml(label)}</span>`;
}

export function emptyState({ title, description = '', action = '', iconName = 'icon-inbox', inline = false }) {
  return `
    <div class="empty${inline ? ' empty--inline' : ''}">
      ${icon(iconName)}
      <strong>${escapeHtml(title)}</strong>
      ${description ? `<p>${escapeHtml(description)}</p>` : ''}
      ${action}
    </div>`;
}

export function skeletonList(rows = 4) {
  return `<div class="skeleton-list">${'<div class="skeleton skeleton-row"></div>'.repeat(rows)}</div>`;
}

export function progressBlock(done, total) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return `
    <div class="progress">
      <div class="progress-track">
        <div class="progress-bar${percent === 100 ? ' is-done' : ''}" style="width:${percent}%"></div>
      </div>
      <p class="progress-meta">完成 ${done} / ${total}，進度 ${percent}%</p>
    </div>`;
}

/** 產生 select 欄位。options: [value, label][] */
export function selectField({ id, name, label, options, value = '', required = false, hint = '', disabled = false }) {
  const items = options
    .map(([optValue, optLabel]) => `<option value="${escapeHtml(optValue)}"${String(optValue) === String(value) ? ' selected' : ''}>${escapeHtml(optLabel)}</option>`)
    .join('');
  return `
    <div class="field" data-field="${escapeHtml(name)}">
      ${fieldHead(id, label, required, hint)}
      <div class="select-wrap">
        <select id="${escapeHtml(id)}" name="${escapeHtml(name)}"${required ? ' required' : ''}${disabled ? ' disabled' : ''}>${items}</select>
        ${icon('icon-chevron-down')}
      </div>
    </div>`;
}

export function textField({
  id, name, label, value = '', type = 'text', required = false, hint = '', placeholder = '', autocomplete = '', readonly = false,
}) {
  return `
    <div class="field" data-field="${escapeHtml(name)}">
      ${fieldHead(id, label, required, hint)}
      <input id="${escapeHtml(id)}" name="${escapeHtml(name)}" type="${escapeHtml(type)}" value="${escapeHtml(value)}"
        ${required ? ' required' : ''}${placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : ''}${autocomplete ? ` autocomplete="${escapeHtml(autocomplete)}"` : ''}${readonly ? ' readonly' : ''}>
    </div>`;
}

export function textareaField({ id, name, label, value = '', required = false, hint = '', placeholder = '', rows = 4 }) {
  return `
    <div class="field" data-field="${escapeHtml(name)}">
      ${fieldHead(id, label, required, hint)}
      <textarea id="${escapeHtml(id)}" name="${escapeHtml(name)}" rows="${rows}"${required ? ' required' : ''}${placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : ''}>${escapeHtml(value)}</textarea>
    </div>`;
}

export function statCard({ label, value, note = '', tone = '', href = '', iconName = '' }) {
  const cls = `stat${tone ? ` stat--${tone}` : ''}`;
  const inner = `
    <span class="stat-label">${iconName ? icon(iconName) : ''}${escapeHtml(label)}</span>
    <span class="stat-value">${escapeHtml(String(value))}</span>
    ${note ? `<span class="stat-note">${escapeHtml(note)}</span>` : ''}`;
  return href ? `<a class="${cls}" href="${escapeHtml(href)}">${inner}</a>` : `<div class="${cls}">${inner}</div>`;
}

export function callout(message, tone = 'info', iconName = 'icon-alert') {
  return `<div class="callout callout--${tone}">${icon(iconName)}<div>${escapeHtml(message)}</div></div>`;
}

export function breadcrumbs(items) {
  const parts = items
    .map((item, index) => {
      const isLast = index === items.length - 1;
      const node = isLast || !item.href
        ? `<span${isLast ? ' aria-current="page"' : ''}>${escapeHtml(item.label)}</span>`
        : `<a href="${escapeHtml(item.href)}">${escapeHtml(item.label)}</a>`;
      return index === 0 ? node : `<span aria-hidden="true">/</span>${node}`;
    })
    .join('');
  return `<nav class="breadcrumbs" aria-label="麵包屑">${parts}</nav>`;
}

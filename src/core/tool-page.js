/**
 * 每個工具共用的頁面外框：標題、上一步／下一步、貼上代碼、複製報告、分享代碼與快速鍵。
 *
 * 工具模組要匯出 mount(body, context)，回傳它支援的功能，沒有的就不寫，外框會自動不顯示按鈕：
 *   { undo, redo, report(): string, share(), paste(text), cleanup() }
 * context：{ tool, signal, shared（分享代碼內容，可能是 null）, onHistory(canUndo, canRedo) }
 */
import { escapeHtml, icon, qs } from '../ui/dom.js';
import { badge, infoTip } from '../ui/components.js';
import { toastSuccess, toastError } from '../ui/toast.js';
import { copyText } from './share.js';
import { t, pick } from './i18n.js';
import { loadTool } from './registry.js';

const STATUS = { beta: 'info', experimental: 'warning' };
export const statusBadge = (tool) => (STATUS[tool.status] ? badge({ label: t(`status_${tool.status}`), tone: STATUS[tool.status] }) : '');
export const isTyping = (event) => !!event.target.closest?.('input, textarea, select, [contenteditable="true"], .dialog');

export async function openToolPage(node, { signal, tool, shared, pasteCode }) {
  node.innerHTML = `
    <div class="page page--fill x-tool">
      <header class="page-head">
        <div class="row"><h1 class="page-title">${escapeHtml(pick(tool.title))}${infoTip(pick(tool.help))}</h1>${statusBadge(tool)}</div>
        <div class="page-head-actions" data-actions></div>
      </header>
      <div class="page-fill-body x-tool-body"><div class="skeleton x-tool-loading"></div></div>
    </div>`;
  const module = await loadTool(tool);
  if (signal.aborted) return null;

  const body = qs('.x-tool-body', node);
  const actions = qs('[data-actions]', node);
  let steps = [false, false];
  const syncSteps = () => {
    const undo = qs('[data-undo]', actions);
    if (undo) { undo.disabled = !steps[0]; qs('[data-redo]', actions).disabled = !steps[1]; }
  };
  body.innerHTML = '';
  const api = module.mount(body, { tool, signal, shared, onHistory(...next) { steps = next; syncSteps(); } });

  const button = (name, label, iconName, style = 'button--ghost') => `<button class="button ${style}" type="button" data-${name}>${icon(iconName)}${escapeHtml(label)}</button>`;
  actions.innerHTML = [
    api.undo && `<button class="icon-button" type="button" data-undo aria-label="${escapeHtml(t('undo'))}" aria-keyshortcuts="Control+Z">${icon('icon-chevron-left')}</button><button class="icon-button" type="button" data-redo aria-label="${escapeHtml(t('redo'))}" aria-keyshortcuts="Control+Y">${icon('icon-chevron-right')}</button>`,
    button('paste', t('pasteCode'), 'icon-download'),
    api.report && button('report', t('copyReport'), 'icon-clipboard', api.share ? 'button--ghost' : 'button--primary'),
    api.share && button('share', t('shareCode'), 'icon-link', 'button--primary'),
  ].filter(Boolean).join('');
  syncSteps();

  actions.addEventListener('click', async (event) => {
    const { dataset } = event.target.closest('button') || { dataset: {} };
    if ('undo' in dataset) api.undo();
    else if ('redo' in dataset) api.redo();
    else if ('paste' in dataset) { if (api.focusPaste) api.focusPaste(); else pasteCode(); }
    else if ('share' in dataset) api.share();
    else if ('report' in dataset) {
      const text = api.report();
      if (text && await copyText(text)) toastSuccess(t('reportCopied'));
      else toastError(t(text ? 'copyFailed' : 'reportEmpty'));
    }
  });
  if (api.undo) {
    document.addEventListener('keydown', (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || isTyping(event)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) api.redo(); else api.undo();
    }, { signal });
  }
  return api;
}

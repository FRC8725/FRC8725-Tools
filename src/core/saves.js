/** 命名配置：存在瀏覽器，可搜尋、載入、分享、刪除。皮帶、鏈條與各計算器共用。 */
import { escapeHtml, icon, qs } from '../ui/dom.js';
import { confirmDialog } from '../ui/dialog.js';
import { toast, toastError, toastSuccess } from '../ui/toast.js';
import { readJson, writeJson } from './storage.js';
import { setHtml } from './view.js';
import { t } from './i18n.js';

const squash = (text) => text.toLowerCase().replace(/\s+/g, '');

/**
 * @param {HTMLElement} root
 * @param {object} options
 * @param {string} options.storageKey
 * @param {(entry) => boolean} options.valid 排除壞掉的存檔
 * @param {() => object} options.capture 目前配置要存進去的欄位
 * @param {() => string} options.defaultName
 * @param {(entry) => string} options.meta 名稱下方的摘要
 * @param {(entry) => void} options.onLoad
 * @param {(entry) => void} options.onShare
 * @param {{ namePlaceholder: string, searchPlaceholder: string, empty: string }} options.text
 * @param {(count: number) => void} [options.onCount]
 */
export function mountSaves(root, { storageKey, valid, capture, defaultName, meta, onLoad, onShare, text, onCount, signal }) {
  let currentId = '';
  const read = () => { const list = readJson(storageKey, []); return Array.isArray(list) ? list.filter((e) => e && e.id && typeof e.name === 'string' && valid(e)) : []; };
  const write = (list) => { const ok = writeJson(storageKey, list); if (!ok) toastError(t('saveFailed')); return ok; };

  root.innerHTML = `
    <form class="inline-form" novalidate>
      <div class="field"><label class="field-label" for="save-name">${escapeHtml(t('saveName'))}</label><input type="text" id="save-name" maxlength="60" autocomplete="off" placeholder="${escapeHtml(text.namePlaceholder)}"></div>
      <button class="button button--primary" type="submit">${icon('icon-save')}${escapeHtml(t('save'))}</button>
    </form>
    <div class="toolbar-search" data-search><label class="visually-hidden" for="save-search">${escapeHtml(t('saveSearch'))}</label>${icon('icon-search')}<input type="search" id="save-search" placeholder="${escapeHtml(text.searchPlaceholder)}"></div>
    <ul class="x-saves" data-list></ul>`;
  const search = qs('#save-search', root);

  function render() {
    const list = read().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    const query = squash(search.value);
    const shown = list.filter((e) => !query || squash(e.name + meta(e)).includes(query));
    qs('[data-search]', root).hidden = !list.length;
    onCount?.(list.length);
    setHtml(qs('[data-list]', root), shown.length ? shown.map((e) => {
      const id = escapeHtml(e.id);
      const action = (name, iconName, key, danger = '') => `<button class="icon-button${danger}" type="button" data-${name}="${id}" aria-label="${escapeHtml(t(key, { name: e.name }))}">${icon(iconName)}</button>`;
      return `
        <li class="x-save"${e.id === currentId ? ' data-active' : ''}>
          <span class="x-save-copy"><strong class="truncate">${escapeHtml(e.name)}</strong><small class="num">${escapeHtml(meta(e))}</small></span>
          <button class="button button--sm" type="button" data-load="${id}">${escapeHtml(t('saveLoad'))}</button>
          ${action('share', 'icon-link', 'saveShareAria')}${action('delete', 'icon-trash', 'saveDeleteAria', ' icon-button--danger')}
        </li>`;
    }).join('') : `<li class="muted">${escapeHtml(list.length ? t('saveNoMatch') : text.empty)}</li>`);
  }

  async function save() {
    const input = qs('#save-name', root);
    const name = input.value.trim() || defaultName();
    const entry = { name, savedAt: Date.now(), ...capture() };
    const same = read().find((e) => e.name === name);
    if (same && !await confirmDialog({ title: t('saveOverwriteTitle'), message: t('saveOverwriteMsg', { name }), confirmLabel: t('saveOverwriteOk'), cancelLabel: t('cancel'), tone: 'primary' })) return;
    entry.id = same?.id || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const list = read();
    if (!write(same ? list.map((e) => (e.id === same.id ? entry : e)) : [...list, entry])) return;
    currentId = entry.id;
    input.value = '';
    render();
    toastSuccess(t(same ? 'saveUpdated' : 'saveDone', { name }));
  }

  root.querySelector('form').addEventListener('submit', (event) => { event.preventDefault(); save(); });
  search.addEventListener('input', render);
  root.addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    const id = button?.dataset.load || button?.dataset.share || button?.dataset.delete;
    const entry = id && read().find((e) => e.id === id);
    if (!entry) return;
    if (button.dataset.load) {
      onLoad(entry);
      currentId = entry.id;
      render();
      toast(t('saveLoaded', { name: entry.name }));
    } else if (button.dataset.share) onShare(entry);
    else if (await confirmDialog({ title: t('saveDeleteTitle'), message: t('saveDeleteMsg', { name: entry.name }), confirmLabel: t('saveDelete'), cancelLabel: t('cancel') })) {
      if (write(read().filter((e) => e.id !== id))) render();
    }
  }, { signal });
  render();
  /** 換成別的配置（範例、分享代碼）之後，取消「目前使用中」的標示。 */
  return { render, clearCurrent() { if (currentId) { currentId = ''; render(); } } };
}

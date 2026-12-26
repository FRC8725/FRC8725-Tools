/** 進入點：讀工具登記表、組導覽、把網址對到工具、處理分享代碼與語言。工具本身在 tools/<id>/。 */
import { escapeHtml, icon, qs } from './ui/dom.js';
import { defineRoutes, setOutlet, setNotFound, startRouter, currentPath, navigate } from './ui/router.js';
import { initShell, showOnly } from './ui/shell.js';
import { initTooltips } from './ui/tooltip.js';
import { toast } from './ui/toast.js';
import { homePage } from './home/index.js';
import { hasCode, decodeCode } from './core/share.js';
import { pasteDialog, toastBadCode } from './core/share-ui.js';
import { loadRegistry, allTools, toolForShare } from './core/registry.js';
import { openToolPage, isTyping } from './core/tool-page.js';
import { getLang, setLang, t, pick } from './core/i18n.js';
import './core/text.js';

const APP = 'FRC8725 Tools';
const LANG_KEY = 'frc8725.tools.lang';
const inbox = new Map(); // 工具 id → 等著載入的分享內容
let active = null; // 目前工具頁提供的功能

const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const pathOf = (tool) => tool.route.replace(/^#/, '');

/** 把解開的分享代碼交給對應的工具；目前頁面可以直接收代碼（零件清單）就不換頁。 */
function openShared(decoded) {
  const tool = decoded && toolForShare(decoded.kind, decoded.data);
  if (!tool) return false;
  inbox.set(tool.id, decoded.data);
  if (currentPath() === pathOf(tool)) refresh(); else navigate(pathOf(tool));
  return true;
}
const pasteCode = () => pasteDialog(openShared);

function toolPage(tool) {
  return (node, { signal }) => {
    const shared = inbox.get(tool.id) ?? null;
    inbox.delete(tool.id);
    active = null;
    openToolPage(node, { signal, tool, shared, pasteCode }).then((api) => {
      if (!api) return;
      if (signal.aborted) api.cleanup?.(); else active = api;
    }).catch((error) => {
      console.error(`[${tool.id}] 載入失敗`, error);
      if (!signal.aborted) node.innerHTML = `<div class="page"><div class="card"><div class="empty">${icon('icon-alert')}<strong>${escapeHtml(t('loadFailed'))}</strong><p>${escapeHtml(t('loadFailedHelp'))}</p><button class="button button--primary" type="button" data-retry>${icon('icon-refresh')}${escapeHtml(t('retry'))}</button></div></div></div>`;
      qs('[data-retry]', node)?.addEventListener('click', refresh);
    });
    return () => { active?.cleanup?.(); active = null; };
  };
}

function setRoutes() {
  defineRoutes([
    { path: '/', title: t('navHome'), page: homePage },
    ...allTools().flatMap((tool) => [pathOf(tool), ...(tool.aliases || [])].map((path) => ({ path, title: pick(tool.title), page: toolPage(tool) }))),
  ], APP);
}

/** 導覽列裡不由 shell 管的文字：語言、主題、鎖定。 */
function renderChrome() {
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
}

async function start() {
  setLang(localStorage.getItem(LANG_KEY) || 'zh');
  await loadRegistry();
  initTooltips();
  renderChrome();
  initShell({
    appKey: 'tools',
    nav: () => ({ main: [{ href: '#/', label: t('navHome'), iconName: 'icon-home' }, ...allTools().map((tool) => ({ href: `#${pathOf(tool)}`, label: pick(tool.title), iconName: tool.icon }))], manage: [] }),
    user: () => ({ name: 'Misty Panther', roleLabel: 'FRC Team 8725' }),
  });
  setOutlet(qs('#main-content'));
  setNotFound(() => navigate('/belt', { replace: true })); // 舊書籤一律回到皮帶計算
  setRoutes();

  qs('[data-lang]').addEventListener('click', () => {
    setLang(getLang() === 'zh' ? 'en' : 'zh');
    try { localStorage.setItem(LANG_KEY, getLang()); } catch { /* 這次有效，下次回到中文 */ }
    renderChrome();
    setRoutes();
    refresh();
  });
  // 在頁面任何地方貼上 8725 代碼就直接載入
  document.addEventListener('paste', async (event) => {
    const text = event.clipboardData?.getData('text') || '';
    if (isTyping(event) || document.querySelector('.dialog') || !hasCode(text)) return;
    event.preventDefault();
    if (active?.paste) { active.paste(text); return; }
    if (!openShared(await decodeCode(text))) toastBadCode();
  });

  // 舊版分享連結 #/belt?s=…：載入後把網址換乾淨，重新整理才不會蓋掉後來的修改
  const legacy = /[?&]s=/.test(window.location.hash) ? await decodeCode(window.location.hash) : null;
  if (/[?&]s=/.test(window.location.hash)) {
    const tool = legacy && toolForShare(legacy.kind, legacy.data);
    if (tool) inbox.set(tool.id, legacy.data); else toast(t('codeDlgBad'), 'error');
    window.history.replaceState(null, '', tool ? `#${pathOf(tool)}` : window.location.hash.split('?')[0]);
  }
  showOnly('app');
  startRouter();
}

start().catch((error) => {
  console.error('[app] 啟動失敗', error);
  const text = qs('.boot-text');
  if (text) text.textContent = '載入失敗，請重新整理頁面。 Failed to load, please refresh.';
});

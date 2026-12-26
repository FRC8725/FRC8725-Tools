/** 應用外殼：導覽列、行動版選單、Alt＋數字、更新提示。HTML 骨架見 starter/index.html。 */
import { icon, escapeHtml, qs } from './dom.js';
import { currentPath } from './router.js';
import { initRail } from './rail.js';

/**
 * @param {object} options
 * @param {string} options.appKey localStorage 前綴：frc8725.<appKey>.railLocked
 * @param {() => {main: object[], manage: object[]}} options.nav 依權限過濾後的項目：{ href, label, iconName, count? }
 * @param {() => {name: string, roleLabel: string, version?: string}} options.user
 * @returns {{ render: () => void }} 資料更新後呼叫 render()
 */
export function initShell({ appKey, nav, user }) {
  const shell = qs('#app-shell');
  const rail = qs('#rail');
  const items = () => { const { main, manage } = nav(); return [...main, ...manage]; };

  function render() {
    const { main, manage } = nav();
    const all = items();
    const current = `#${currentPath().split('?')[0]}`;
    const link = (item) => {
      const active = current === item.href || (item.href !== '#/' && current.startsWith(`${item.href}/`));
      return `
        <a class="nav-link${active ? ' is-active' : ''}" href="${escapeHtml(item.href)}"${active ? ' aria-current="page"' : ''} aria-label="${escapeHtml(item.label)}" aria-keyshortcuts="Alt+${all.indexOf(item) + 1}">
          ${icon(item.iconName)}<span>${escapeHtml(item.label)}</span>
          ${item.count ? `<span class="nav-count num">${escapeHtml(item.count)}</span>` : ''}
        </a>`;
    };
    qs('#nav-group').innerHTML = `
      ${main.map(link).join('')}
      ${manage.length ? `<p class="nav-section">管理</p>${manage.map(link).join('')}` : ''}`;
    const { name, roleLabel, version } = user();
    qs('#rail-user').innerHTML = `
      <div class="rail-user">
        ${icon('icon-user')}
        <span class="rail-user-copy"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(roleLabel)}</small></span>
      </div>
      ${version ? `<span class="app-version num">版本 ${escapeHtml(version)}</span>` : ''}`;
  }

  initRail({ shell, rail, key: `frc8725.${appKey}.railLocked` });

  /* 行動版選單：選頁或 Esc 收起，Esc 後焦點回到選單鈕 */
  const navToggle = qs('[data-nav-toggle]');
  const setOpen = (open) => {
    rail.classList.toggle('is-open', open);
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? '關閉導覽選單' : '開啟導覽選單');
  };
  navToggle.addEventListener('click', () => setOpen(!rail.classList.contains('is-open')));
  rail.addEventListener('click', (event) => { if (event.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && rail.classList.contains('is-open')) {
      setOpen(false);
      navToggle.focus();
      return;
    }
    /* Alt＋數字：依側邊欄順序切頁（Ctrl＋數字已被瀏覽器用來切分頁） */
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const item = items()[Number(event.code.replace(/^(Digit|Numpad)/, '')) - 1];
    if (!item) return;
    event.preventDefault();
    window.location.hash = item.href.slice(1);
  });

  window.addEventListener('hashchange', render);
  render();
  return { render };
}

/** boot｜auth｜app 三個畫面互斥。 */
export function showOnly(view) {
  qs('#boot-view').hidden = view !== 'boot';
  qs('#auth-view').hidden = view !== 'auth';
  qs('#app-shell').hidden = view !== 'app';
}

/** 有新部署：不自動重新整理（可能正在輸入），由使用者決定。 */
export function showUpdateNotice(version) {
  if (qs('.update-notice')) return;
  const notice = document.createElement('div');
  notice.className = 'update-notice';
  notice.setAttribute('role', 'status');
  notice.innerHTML = `
    <span>有新版本（${escapeHtml(version)}）</span>
    <button class="button button--primary button--sm" type="button" data-reload>重新載入</button>
    <button class="icon-button" type="button" data-dismiss aria-label="稍後再說">${icon('icon-close')}</button>`;
  qs('[data-reload]', notice).addEventListener('click', () => window.location.reload());
  qs('[data-dismiss]', notice).addEventListener('click', () => notice.remove());
  document.body.append(notice);
}

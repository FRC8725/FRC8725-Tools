/** Cross-app navigation. Copy verbatim with dialog.js, components.js and dom.js. */
import { escapeHtml, icon } from './dom.js';
import { openDialog } from './dialog.js';
import { skeletonList } from './components.js';

// Canonical ui/ and consumer src/ui/ share the same registry-relative image contract.
const REGISTRY_URL = new URL(import.meta.url.includes('/src/ui/') ? '../../data/apps.json' : '../data/apps.json', import.meta.url);

const DEFAULT_LABELS = {
  locale: 'zh', home: '回官網', switchApp: '切換 App', close: '關閉',
  current: '目前位置', private: '需隊員登入',
  public: '公開使用', password: '功能需密碼',
  publicGroup: '公開', privateGroup: '隊員專用',
  hint: '選擇要切換的 App',
  loading: '正在載入 App 清單…', empty: '目前沒有 App 可切換。',
  error: '無法載入 App 清單，請重試；也可使用側欄的「回官網」。', retry: '重試',
};

/**
 * @param {object} options
 * @param {Array|(() => Promise<Array>)} options.apps Local registry or lazy loader.
 * @param {string} options.current Registry id, e.g. 'MistTools'.
 * @param {object|(() => object)} [options.labels] Text overrides; locale is zh or en.
 * @param {HTMLElement} options.container Empty, stable slot inside .rail-foot .rail-actions.
 * @returns {{open: Function, close: Function, update: Function, destroy: Function}}
 * Requires #dialog-root. Keep the mobile menu open behind the modal so its trigger
 * stays visible for focus restoration. Call update() after a language change.
 */
export function mountAppSwitcher({ apps, current, labels = {}, container }) {
  if (!(container instanceof HTMLElement)) throw new TypeError('App switcher needs a container');
  let active = null;
  let cached = null;
  let destroyed = false;
  const text = () => {
    const overrides = typeof labels === 'function' ? labels() : labels;
    const groups = overrides.locale === 'en' ? { publicGroup: 'Public', privateGroup: 'Team members' } : {};
    return { ...DEFAULT_LABELS, ...groups, ...overrides };
  };

  function renderApps(items, copy) {
    if (!Array.isArray(items)) throw new TypeError('App registry must be an array');
    const visible = items.filter(app => app.id !== current);
    const cards = visible.map(app => {
      const url = new URL(app.url);
      if (url.protocol !== 'https:') throw new TypeError('App URLs must use HTTPS');
      // Paths in the registry are relative to data/apps.json, not the page URL.
      // The module lives at ui/ in canonical and src/ui/ in consumers.
      const image = app.image ? new URL(app.image, REGISTRY_URL) : null;
      if (image && (!['https:', 'http:'].includes(image.protocol) || image.origin !== REGISTRY_URL.origin)) {
        throw new TypeError('App images must be local HTTP(S) assets');
      }
      const name = typeof app.name === 'string' ? app.name : app.name[copy.locale] || app.name.zh;
      const description = app.description[copy.locale] || app.description.zh;
      const access = app.access === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';
      const note = access === 'PRIVATE' ? copy.private : copy.public;
      return { access, html: `<li role="listitem"><a class="app-tile" href="${escapeHtml(url.href)}">
        <span class="app-tile-media">
          ${image ? `<img src="${escapeHtml(image.href)}" alt="" loading="lazy" width="480" height="300">` : ''}
          <span class="app-tile-access badge badge--${access === 'PRIVATE' ? 'private' : 'success'}" title="${escapeHtml(note)}">${access === 'PRIVATE' ? icon('icon-lock') : ''}${access}</span>
        </span>
        <strong class="app-tile-title">${escapeHtml(name)}</strong>
        <span class="app-tile-description" title="${escapeHtml(description)}">${escapeHtml(description)}</span>
        ${app.passwordRequired ? `<span class="app-tile-note">${icon('icon-lock')}${escapeHtml(copy.password)}</span>` : ''}
        <span class="visually-hidden">${escapeHtml(note)}</span>
      </a></li>` };
    });
    return ['PUBLIC', 'PRIVATE'].map(access => {
      const group = cards.filter(card => card.access === access);
      const heading = access === 'PUBLIC' ? copy.publicGroup : copy.privateGroup;
      return group.length ? `<section class="app-switcher-group" aria-label="${escapeHtml(heading)}">
        <h3 class="app-switcher-heading">${escapeHtml(heading)}</h3>
        <ul class="app-switcher-grid" role="list">${group.map(card => card.html).join('')}</ul>
      </section>` : '';
    }).join('') || `<p role="status">${escapeHtml(copy.empty)}</p>`;
  }

  function open() {
    if (destroyed || active) return;
    const copy = text();
    // Pointer activation does not focus buttons in every browser.
    container.querySelector('button').focus();
    active = openDialog({
      title: copy.switchApp,
      body: `<p class="field-hint">${escapeHtml(copy.hint)}</p><div class="app-switcher" data-app-list></div>`,
      footer: `<button class="button button--ghost" type="button" data-dialog-close>${escapeHtml(copy.close)}</button>`,
      onMount(dialog) {
        dialog.classList.add('dialog--apps');
        const closeButton = dialog.querySelector('header button');
        closeButton.setAttribute('aria-label', copy.close);
        closeButton.title = copy.close;
      },
      onClose() { active = null; },
    });
    const instance = active;
    const list = instance.dialog.querySelector('[data-app-list]');
    async function load() {
      list.setAttribute('aria-busy', 'true');
      list.removeAttribute('role');
      list.innerHTML = `<p role="status">${escapeHtml(copy.loading)}</p><div aria-hidden="true">${skeletonList(3)}</div>`;
      try {
        const items = cached ?? await (typeof apps === 'function' ? apps() : apps);
        const html = renderApps(items, copy);
        if (active !== instance) return;
        cached = items;
        list.innerHTML = html;
      } catch {
        if (active !== instance) return;
        list.innerHTML = `<p role="alert">${escapeHtml(copy.error)}</p><button class="button button--ghost" type="button" data-retry>${escapeHtml(copy.retry)}</button>`;
        const retry = list.querySelector('[data-retry]');
        retry.addEventListener('click', () => {
          closeButtonFocus(instance.dialog);
          load();
        });
      } finally {
        list.removeAttribute('aria-busy');
      }
    }
    load();
  }

  function closeButtonFocus(dialog) { dialog.querySelector('header button').focus(); }
  function close() { active?.close(); }
  function update() {
    if (destroyed) return;
    const copy = text();
    container.innerHTML = `<a class="nav-link" href="https://frc8725.github.io/" title="${escapeHtml(copy.home)}">${icon('icon-home')}<span>${escapeHtml(copy.home)}</span></a>
      <button class="nav-link" type="button" aria-haspopup="dialog" title="${escapeHtml(copy.switchApp)}">${icon('icon-link')}<span>${escapeHtml(copy.switchApp)}</span></button>`;
    container.querySelector('button').addEventListener('click', open);
  }
  update();
  return { open, close, update, destroy() { close(); destroyed = true; container.replaceChildren(); } };
}

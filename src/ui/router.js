/** 以 hash 為基礎的路由，支援 :param 與離開頁面時的清理。 */

const routes = [];
let outlet = null;
let current = null;
let notFoundHandler = null;
let appName = '';

export function defineRoutes(list, name) {
  appName = name;
  routes.length = 0;
  list.forEach(({ path, page, title }) => {
    routes.push({ segments: path.split('/').filter(Boolean), page, title, path });
  });
}

export function setOutlet(node) {
  outlet = node;
}

export function setNotFound(handler) {
  notFoundHandler = handler;
}

export function currentPath() {
  const hash = window.location.hash.replace(/^#/, '');
  return hash || '/';
}

export function navigate(path, { replace = false } = {}) {
  const target = `#${path.startsWith('/') ? path : `/${path}`}`;
  if (replace) window.location.replace(target);
  else window.location.hash = target;
}

function match(path) {
  const parts = path.split('?')[0].split('/').filter(Boolean);
  for (const route of routes) {
    if (route.segments.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let index = 0; index < route.segments.length; index += 1) {
      const segment = route.segments[index];
      if (segment.startsWith(':')) params[segment.slice(1)] = decodeURIComponent(parts[index]);
      else if (segment !== parts[index]) { ok = false; break; }
    }
    if (ok) return { route, params };
  }
  return null;
}

function queryParams(path) {
  const index = path.indexOf('?');
  return index === -1 ? {} : Object.fromEntries(new URLSearchParams(path.slice(index + 1)).entries());
}

async function resolve() {
  const path = currentPath();
  const found = match(path);
  if (current?.cleanup) {
    try { current.cleanup(); } catch (error) { console.error('[router] cleanup 失敗', error); }
  }
  // 每個頁面共用同一個外框元素；頁面掛在外框上的事件要用 context.signal，
  // 離開頁面時一併移除，否則每進來一次就多一組（例如展開留言會疊開好幾個視窗）。
  current?.controller?.abort();
  current = null;
  if (!outlet) return;
  outlet.innerHTML = '';

  if (!found) {
    notFoundHandler?.(outlet, path);
    document.title = `找不到頁面 | ${appName}`;
    return;
  }
  document.title = `${found.route.title} | ${appName}`;
  const controller = new AbortController();
  const context = { params: found.params, query: queryParams(path), path, signal: controller.signal };
  current = { controller };
  try {
    const result = await found.route.page(outlet, context);
    const cleanup = typeof result === 'function' ? result : result?.cleanup;
    // 等待期間已換頁：不可覆蓋新頁的 current，否則新頁的監聽永遠不會被移除。
    if (controller.signal.aborted) { cleanup?.(); return; }
    current = { controller, cleanup };
  } catch (error) {
    if (controller.signal.aborted) return;
    console.error('[router] 頁面載入失敗', error);
    outlet.innerHTML = `
      <div class="page"><div class="card"><div class="empty">
        <strong>頁面載入失敗</strong>
        <p>資料讀取時發生問題，畫面可能不完整。請重新整理頁面；若持續發生，請聯絡管理員。</p>
        <button class="button button--ghost" type="button" onclick="window.location.reload()">重新整理</button>
      </div></div></div>`;
  }
  outlet.scrollTo?.(0, 0);
  window.scrollTo(0, 0);
}

export function startRouter() {
  window.addEventListener('hashchange', resolve);
  resolve();
}


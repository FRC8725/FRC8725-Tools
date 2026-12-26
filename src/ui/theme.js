/**
 * 深色／淺色主題。一般 script、沒有相依，任何框架都直接放進 <head>（樣式之前、不加 defer 或 async）。
 * 契約：<html data-theme="dark|light">、localStorage "frc8725.theme"、任何 [data-theme-toggle] 按鈕、document 的 "themechange" 事件。
 */
(() => {
  const KEY = 'frc8725.theme';
  const root = document.documentElement;
  const apply = (theme) => {
    root.dataset.theme = theme === 'light' ? 'light' : 'dark';
    document.dispatchEvent(new CustomEvent('themechange', { detail: root.dataset.theme }));
  };
  let stored = null;
  try { stored = localStorage.getItem(KEY); } catch { /* 儲存空間不可用：仍可切換，只是不記住 */ }
  apply(stored);
  document.addEventListener('click', (event) => {
    if (!event.target.closest?.('[data-theme-toggle]')) return;
    const next = root.dataset.theme === 'light' ? 'dark' : 'light';
    apply(next);
    try { localStorage.setItem(KEY, next); } catch { /* 同上 */ }
  });
  window.addEventListener('storage', (event) => { if (event.key === KEY) apply(event.newValue); });
})();

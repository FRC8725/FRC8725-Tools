/** Canonical theme preference. Storage is shared only within the same origin. */
import { icon } from './dom.js';

const KEY = 'frc8725.theme';
let preference = null;
let media;
let initialized = false;
const subscribers = new Set();
function readPreference() {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch { return null; }
}
function apply() {
  const theme = preference || (media?.matches ? 'light' : 'dark');
  document.documentElement.dataset.theme = theme;
  subscribers.forEach(update => update(theme));
  return theme;
}
export function initTheme() {
  if (!initialized) {
    initialized = true;
    media = window.matchMedia?.('(prefers-color-scheme: light)');
    preference = readPreference();
    media?.addEventListener('change', () => { if (!preference) apply(); });
    window.addEventListener('storage', event => {
      if (event.key === KEY || event.key === null) {
        preference = readPreference();
        apply();
      }
    });
  }
  return apply();
}
/** Pass null to resume following the system. Explicit choices persist. */
export function setTheme(theme) {
  if (theme !== null && theme !== 'light' && theme !== 'dark') throw new TypeError('Invalid theme');
  initTheme();
  preference = theme;
  try {
    if (theme === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch { /* Keep the in-memory choice when storage is unavailable. */ }
  return apply();
}
/** labels: {light, dark}; aria-pressed=true means light theme. Call destroy on unmount. */
export function mountThemeToggle(container, labels = {}) {
  if (!(container instanceof HTMLElement)) throw new TypeError('Theme toggle needs a container');
  initTheme();
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'nav-link theme-toggle';
  button.innerHTML = `${icon('icon-settings')}<span></span>`;
  const update = theme => {
    const label = theme === 'light' ? (labels.light || '白色主題（切換黑色）') : (labels.dark || '黑色主題（切換白色）');
    button.querySelector('span').textContent = label;
    button.setAttribute('aria-pressed', String(theme === 'light'));
    button.setAttribute('aria-label', label);
    button.title = label;
  };
  const click = () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  button.addEventListener('click', click);
  subscribers.add(update);
  update(document.documentElement.dataset.theme);
  container.append(button);
  return { destroy() { subscribers.delete(update); button.removeEventListener('click', click); button.remove(); } };
}

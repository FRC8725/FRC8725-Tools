/**
 * 側邊欄展開狀態。沒有相依，任何框架都可以在外殼掛載後呼叫一次；畫面順序由 base.css 的 transition-delay 決定。
 * 契約：shell.is-locked（鎖定展開）、shell.is-expanded（目前展開）、rail 內的 [data-rail-lock]、localStorage[key] = "1" | "0"。
 * @param {object} options
 * @param {HTMLElement} options.shell
 * @param {HTMLElement} options.rail
 * @param {string} options.key 例如 frc8725.<appKey>.railLocked
 * @param {AbortSignal} [options.signal] 卸載時移除所有監聽
 */
export function initRail({ shell, rail, key, signal }) {
  const lock = rail.querySelector('[data-rail-lock]');
  let locked = true;
  let hover = false;
  let focus = false;
  let held = false;   // 剛取消鎖定、指標還停在按鈕上：先維持收合，離開後才恢復滑過展開
  try { locked = localStorage.getItem(key) !== '0'; } catch { /* 儲存空間不可用 */ }

  const render = () => {
    shell.classList.toggle('is-locked', locked);
    shell.classList.toggle('is-expanded', locked || ((hover || focus) && !held));
  };
  const on = (node, type, handler) => node.addEventListener(type, (event) => { handler(event); render(); }, { signal });

  on(rail, 'pointerenter', (event) => { hover = event.pointerType !== 'touch'; });
  on(rail, 'pointerleave', () => { hover = false; held = false; });
  on(rail, 'focusin', (event) => {
    focus = event.target.matches(':focus-visible');
    if (event.target !== lock) held = false;
  });
  on(rail, 'focusout', (event) => { if (!rail.contains(event.relatedTarget)) { focus = false; held = false; } });
  on(lock, 'click', (event) => {
    locked = !locked;
    // 點在收合後仍屬於按鈕的範圍（或用鍵盤）就立刻收合；點在右側文字上則等指標離開，按鈕才不會從指標下消失。
    const inset = lock.getBoundingClientRect().left - rail.getBoundingClientRect().left;
    const reach = rail.getBoundingClientRect().left + parseFloat(getComputedStyle(shell).getPropertyValue('--rail-collapsed')) - inset;
    held = !locked && (event.detail === 0 || event.clientX < reach);
    try { localStorage.setItem(key, locked ? '1' : '0'); } catch { /* 儲存空間不可用 */ }
  });
  render();
}

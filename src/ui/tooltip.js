/**
 * 自繪提示框。操作說明不放在畫面上，一律放這裡：
 *   - 有 data-tooltip 的元素：顯示該屬性的文字
 *   - 只有圖示的按鈕（.icon-button）：沿用 aria-label
 * 滑鼠停留或鍵盤焦點都會出現；Esc、捲動、離開時收起。
 * 全站只需要在啟動時呼叫一次 initTooltips()。
 */
const SELECTOR = '[data-tooltip], .icon-button[aria-label]';
const SHOW_DELAY = 350;
const GAP = 6;

let tip = null;
let anchor = null;
let timer = 0;

function textOf(node) {
  return node.getAttribute('data-tooltip') || node.getAttribute('aria-label') || '';
}

function place() {
  if (!tip || !anchor) return;
  const box = anchor.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  const left = Math.min(Math.max(8, box.left + box.width / 2 - width / 2), window.innerWidth - width - 8);
  const below = box.bottom + GAP + height <= window.innerHeight - 8;
  tip.style.left = `${left}px`;
  tip.style.top = `${below ? box.bottom + GAP : box.top - GAP - height}px`;
}

function show(node, immediate = false) {
  const text = textOf(node);
  if (!text) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    anchor = node;
    tip.textContent = text;
    tip.hidden = false;
    place();
  }, immediate ? 0 : SHOW_DELAY);
}

function hide() {
  clearTimeout(timer);
  anchor = null;
  if (tip) tip.hidden = true;
}

export function initTooltips() {
  if (tip) return;
  tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);

  document.addEventListener('pointerover', (event) => {
    const node = event.target.closest?.(SELECTOR);
    if (node && node !== anchor) show(node);
  });
  document.addEventListener('pointerout', (event) => {
    const node = event.target.closest?.(SELECTOR);
    if (node && !node.contains(event.relatedTarget)) hide();
  });
  document.addEventListener('focusin', (event) => {
    const node = event.target.closest?.(SELECTOR);
    if (node && node.matches(':focus-visible')) show(node, true);
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide(); });
  window.addEventListener('scroll', hide, true);
  // 觸控沒有滑過：點資訊圖示時直接顯示。
  document.addEventListener('click', (event) => {
    const node = event.target.closest?.('.field-info');
    if (node) show(node, true);
  });
}

/** 上一步／下一步。快照是字串；打字用 later() 合併成一步，其他操作用 now() 立即記錄。 */
export function createHistory({ snapshot, restore, onChange = () => {}, limit = 80, wait = 350 }) {
  let stack = [];
  let at = -1;
  let timer = 0;
  let pending = false;
  let restoring = false;

  function now() {
    if (restoring) return;
    clearTimeout(timer);
    pending = false;
    const snap = snapshot();
    if (stack[at] === snap) return;
    stack = stack.slice(0, at + 1);
    stack.push(snap);
    if (stack.length > limit) stack.shift();
    at = stack.length - 1;
    onChange();
  }
  function later() {
    if (restoring) return;
    clearTimeout(timer);
    pending = true;
    timer = setTimeout(now, wait);
  }
  function go(step) {
    if (pending) now();
    const target = at + step;
    if (target < 0 || target >= stack.length) return false;
    at = target;
    restoring = true;
    try {
      restore(stack[at]);
      // 還原後的狀態可能跟快照有些微差異（正規化、自動張緊）；用還原後的樣子覆蓋這一格，
      // 否則下一次記錄會被當成新的修改，把後面的歷史截掉。
      stack[at] = snapshot();
    } finally { restoring = false; }
    onChange();
    return true;
  }
  return {
    now, later,
    undo: () => go(-1),
    redo: () => go(1),
    get canUndo() { return at > 0 || pending; },
    get canRedo() { return at < stack.length - 1; },
  };
}

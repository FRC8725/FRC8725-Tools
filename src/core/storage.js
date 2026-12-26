/** localStorage 包裝：讀不到或寫不進去都不讓頁面壞掉。 */
export function readJson(key, fallback = null) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch { return fallback; }
}

/** 回傳是否寫入成功（空間滿或被瀏覽器擋住時為 false）。 */
export function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

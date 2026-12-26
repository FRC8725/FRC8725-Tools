/** 工具登記表：讀 tools/tools.json，模組用到才下載。新增工具＝加一個資料夾＋在 JSON 加一筆。 */
const base = new URL('../tools/', import.meta.url);
let tools = [];
const loaded = new Map();

export async function loadRegistry() {
  const response = await fetch(new URL('tools.json', base));
  if (!response.ok) throw new Error(`tools.json: HTTP ${response.status}`);
  tools = (await response.json()).tools;
  return tools;
}

export const allTools = () => tools;

export function loadTool(tool) {
  if (!loaded.has(tool.id)) {
    const job = import(new URL(tool.module, base).href);
    loaded.set(tool.id, job);
    job.catch(() => loaded.delete(tool.id));
  }
  return loaded.get(tool.id);
}

/** 分享代碼屬於哪個工具：條件（when）符合的優先，其次是同種類但沒有條件的。 */
export function toolForShare(kind, data, list = tools) {
  const same = list.filter((tool) => tool.share?.kind === kind);
  const hit = same.find(({ share }) => share.when && Object.entries(share.when).every(([field, values]) => values.includes(data?.[field])));
  return hit || same.find(({ share }) => !share.when) || null;
}

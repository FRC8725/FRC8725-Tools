/**
 * 分享代碼：8725 + 種類（B 皮帶與鏈條／G 齒輪比／C 計算器）+ 版本 1 + z（壓縮）或 j（純 JSON）+ "." + base64url。
 * 例：8725B1z.y0rKz8nPS…　全程在瀏覽器處理，不經過伺服器；舊版連結（#/belt?s=…）也讀得到。
 */
const MAX_CODE_CHARS = 200000;
const MAX_JSON_BYTES = 1000000; // 解壓後上限，避免壓縮炸彈卡死頁面
const CODE = /8725([BGC])1([zj])\.([A-Za-z0-9_-]+)/;
const LEGACY = /#\/(belt|ratio)\?s=([A-Za-z0-9_-]+)/;
/** 一段文字裡的所有代碼與舊版連結。 */
export const CODES_IN_TEXT = /8725[BGC]1[zj]\.[A-Za-z0-9_-]+|#\/(?:belt|ratio)\?s=[A-Za-z0-9_-]+/g;
export const hasCode = (text) => CODE.test(text);

function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64Url(text) {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_JSON_BYTES) { await reader.cancel().catch(() => {}); throw new Error('too large'); }
    chunks.push(value);
  }
  return new Blob(chunks).text();
}

export async function encodeCode(kind, data) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  if (typeof CompressionStream !== 'undefined') {
    try {
      const packed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return `8725${kind}1z.${toBase64Url(new Uint8Array(await new Response(packed).arrayBuffer()))}`;
    } catch { /* 改用純 JSON */ }
  }
  return `8725${kind}1j.${toBase64Url(bytes)}`;
}

/** 接受代碼、含代碼的文字或連結；回傳 { kind, data }，讀不懂回傳 null。 */
export async function decodeCode(text) {
  const source = String(text || '').trim();
  if (source.length > MAX_CODE_CHARS) return null;
  const plain = (part) => new TextDecoder().decode(fromBase64Url(part));
  try {
    const code = source.match(CODE);
    if (code) {
      const [, kind, packing, body] = code;
      return { kind, data: JSON.parse(packing === 'z' ? await inflate(fromBase64Url(body)) : plain(body)) };
    }
    const legacy = source.match(LEGACY);
    if (legacy) return { kind: legacy[1] === 'belt' ? 'B' : 'G', data: JSON.parse(plain(legacy[2])) };
  } catch { /* 代碼不完整或壞掉 */ }
  return null;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 沒有剪貼簿權限（例如嵌在別的網頁）：用暫時的文字框複製
    const area = document.createElement('textarea');
    area.className = 'visually-hidden';
    area.value = text;
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* 維持 false */ }
    area.remove();
    return ok;
  }
}

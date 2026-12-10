// 分享：分享代碼、分享連結（#/belt?s=代碼），以及把畫布加上標註輸出成 PNG。
// 純前端，不經過伺服器；網址裡的資料只有輪子／齒輪的數值。

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// 分享代碼：8725 + 種類（B 皮帶／G 齒輪）+ 版本 1 + z（壓縮）或 j（純 JSON）+ "." + base64url
// 例：8725B1z.y0rKz8nPS…  代碼和分享連結用同一種編碼，對方貼上代碼或打開連結都能載入。
async function deflate(str) {
  if (typeof CompressionStream === 'undefined') return null;
  const cs = new Blob([new TextEncoder().encode(str)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(cs).arrayBuffer());
}
// 代碼長度與解壓後大小都有上限，避免惡意代碼（壓縮炸彈）把頁面卡死
const MAX_CODE_CHARS = 200000;
const MAX_JSON_BYTES = 1000000;
async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_JSON_BYTES) { try { await reader.cancel(); } catch (_) { /* 略過 */ } throw new Error('too large'); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return new TextDecoder().decode(all);
}
function bytesToB64u(bytes) {
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64uToBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
}

export async function encodeCode(kind, obj) {
  const json = JSON.stringify(obj);
  try {
    const z = await deflate(json);
    if (z) return `8725${kind}1z.${bytesToB64u(z)}`;
  } catch (_) { /* 改用純 JSON */ }
  return `8725${kind}1j.${toBase64Url(json)}`;
}

// 接受代碼本身、含代碼的分享連結，或舊版連結；回傳 { kind: 'B'|'G', data } 或 null
export async function decodeCode(text) {
  const raw = String(text || '').trim();
  if (raw.length > MAX_CODE_CHARS) return null;
  const m = raw.match(/8725([BGC])1([zj])\.([A-Za-z0-9_-]+)/);
  try {
    if (m) {
      const json = m[2] === 'z' ? await inflate(b64uToBytes(m[3])) : fromBase64Url(m[3]);
      return { kind: m[1], data: JSON.parse(json) };
    }
    const legacy = raw.match(/#\/(belt|ratio)\?s=([A-Za-z0-9_-]+)/);
    if (legacy) return { kind: legacy[1] === 'belt' ? 'B' : 'G', data: JSON.parse(fromBase64Url(legacy[2])) };
  } catch (_) { return null; }
  return null;
}

export async function shareUrl(route, kind, obj) {
  const base = location.href.split('#')[0];
  return `${base}#/${route}?s=${await encodeCode(kind, obj)}`;
}

// 從網址取出分享代碼（不解碼），並把 ?s= 從網址拿掉，避免重新整理又覆蓋一次
export function takeShareCodeFromHash() {
  const m = location.hash.match(/^#\/(belt|ratio)\?s=([A-Za-z0-9_.-]+)/);
  if (!m) return null;
  try { history.replaceState(null, '', `${location.pathname}${location.search}#/${m[1]}`); } catch (_) { location.hash = `#/${m[1]}`; }
  return { route: m[1], code: m[2].includes('.') ? m[2] : `#/${m[1]}?s=${m[2]}` };
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok;
  }
}

function cssColor(name, fallback) {
  const probe = document.createElement('span');
  probe.style.color = `var(${name})`;
  probe.hidden = true;
  document.body.appendChild(probe);
  const c = getComputedStyle(probe).color || fallback;
  probe.remove();
  return c;
}

// 把畫布圖像加上標題、摘要與表格，輸出 PNG 下載
// opts: { canvas, title, lines: [string], table: { head: [..], rows: [[..]] }, filename }
export function exportAnnotatedPng({ canvas, title, lines = [], table = null, filename }) {
  const dpr = canvas.width / Math.max(1, canvas.clientWidth || canvas.width);
  const W = canvas.width;
  const pad = Math.round(24 * dpr);
  const font = getComputedStyle(document.documentElement).getPropertyValue('--font-family').trim() || 'sans-serif';
  const col = {
    bg: cssColor('--color-bg', '#111'),
    surface: cssColor('--color-surface-1', '#1a1a1a'),
    text: cssColor('--color-text', '#eee'),
    muted: cssColor('--color-text-muted', '#999'),
    primary: cssColor('--color-primary', '#d4553b'),
    border: cssColor('--color-border-soft', '#333')
  };
  const titleH = Math.round(30 * dpr), lineH = Math.round(22 * dpr), rowH = Math.round(24 * dpr);
  const headH = pad + titleH + lines.length * lineH + pad / 2;
  const tableRows = table ? table.rows.length + 1 : 0;
  const tableH = table ? pad / 2 + tableRows * rowH + pad : pad / 2;
  const footH = Math.round(26 * dpr);
  const H = headH + canvas.height + tableH + footH;

  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const g = out.getContext('2d');
  g.fillStyle = col.bg;
  g.fillRect(0, 0, W, H);
  g.fillStyle = col.primary;
  g.fillRect(0, 0, W, Math.round(4 * dpr));

  g.textBaseline = 'top';
  g.fillStyle = col.text;
  g.font = `800 ${Math.round(20 * dpr)}px ${font}`;
  g.fillText(title, pad, pad);
  g.font = `500 ${Math.round(14 * dpr)}px ${font}`;
  lines.forEach((ln, i) => {
    g.fillStyle = i === 0 ? col.primary : col.muted;
    if (i === 0) g.font = `700 ${Math.round(15 * dpr)}px ${font}`;
    else g.font = `500 ${Math.round(14 * dpr)}px ${font}`;
    g.fillText(ln, pad, pad + titleH + i * lineH);
  });

  g.drawImage(canvas, 0, headH);
  g.strokeStyle = col.border;
  g.lineWidth = Math.max(1, dpr);
  g.strokeRect(0.5, headH + 0.5, W - 1, canvas.height - 1);

  if (table) {
    const y0 = headH + canvas.height + pad / 2;
    const cw = (W - pad * 2) / table.head.length;
    table.head.forEach((h, c) => {
      g.fillStyle = col.muted;
      g.font = `700 ${Math.round(12 * dpr)}px ${font}`;
      g.fillText(h, pad + c * cw, y0 + Math.round(5 * dpr));
    });
    table.rows.forEach((row, r) => {
      const y = y0 + (r + 1) * rowH;
      g.fillStyle = r % 2 ? col.bg : col.surface;
      g.fillRect(pad - Math.round(6 * dpr), y, W - pad * 2 + Math.round(12 * dpr), rowH);
      g.fillStyle = col.text;
      g.font = `500 ${Math.round(13 * dpr)}px ${font}`;
      row.forEach((cell, c) => g.fillText(String(cell), pad + c * cw, y + Math.round(5 * dpr)));
    });
  }

  g.fillStyle = col.muted;
  g.font = `500 ${Math.round(11 * dpr)}px ${font}`;
  g.fillText(`Team 8725 · FRC8725-Tools · ${new Date().toLocaleString()}`, pad, H - footH + Math.round(6 * dpr));

  return new Promise(resolve => {
    out.toBlob(blob => {
      if (!blob) { resolve(false); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      resolve(true);
    }, 'image/png');
  });
}

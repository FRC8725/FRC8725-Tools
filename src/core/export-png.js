/** 把畫布加上標題、摘要與表格，存成 PNG。 */
import { palette } from './canvas.js';

/** @param {{canvas, title: string, lines?: string[], table?: {head: string[], rows: string[][]}, filename: string}} options */
export async function exportPng({ canvas, title, lines = [], table = null, filename }) {
  const dpr = canvas.width / Math.max(1, canvas.clientWidth || canvas.width);
  const px = (value) => Math.round(value * dpr);
  const colors = palette();
  const pad = px(24);
  const rowHeight = px(24);
  const headHeight = pad + px(30) + lines.length * px(22) + pad / 2;
  const tableHeight = table ? pad / 2 + (table.rows.length + 1) * rowHeight + pad : pad / 2;

  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = headHeight + canvas.height + tableHeight + px(26);
  const ctx = out.getContext('2d');
  const write = (text, x, y, size, weight, color) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${px(size)}px ${colors.font}`;
    ctx.fillText(text, x, y);
  };
  ctx.textBaseline = 'top';
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.fillStyle = colors.primary;
  ctx.fillRect(0, 0, out.width, px(4));
  write(title, pad, pad, 20, 800, colors.text);
  lines.forEach((line, index) => write(line, pad, pad + px(30) + index * px(22), index ? 14 : 15, index ? 400 : 700, index ? colors.muted : colors.primary));

  ctx.drawImage(canvas, 0, headHeight);
  ctx.strokeStyle = colors.soft;
  ctx.lineWidth = Math.max(1, dpr);
  ctx.strokeRect(0.5, headHeight + 0.5, out.width - 1, canvas.height - 1);

  if (table) {
    const top = headHeight + canvas.height + pad / 2;
    const column = (out.width - pad * 2) / table.head.length;
    table.head.forEach((text, index) => write(text, pad + index * column, top + px(5), 12, 700, colors.muted));
    table.rows.forEach((row, index) => {
      const y = top + (index + 1) * rowHeight;
      ctx.fillStyle = index % 2 ? colors.bg : colors.surface;
      ctx.fillRect(pad - px(6), y, out.width - pad * 2 + px(12), rowHeight);
      row.forEach((cell, at) => write(String(cell), pad + at * column, y + px(5), 13, 400, colors.text));
    });
  }
  write(`Team 8725 · FRC8725-Tools · ${new Date().toLocaleString()}`, pad, out.height - px(20), 11, 400, colors.muted);

  const blob = await new Promise((done) => { out.toBlob(done, 'image/png'); });
  if (!blob) return false;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
  return true;
}

export const datedName = (name) => `${name}-${new Date().toISOString().slice(0, 10)}.png`;

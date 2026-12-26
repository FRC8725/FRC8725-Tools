/**
 * 畫布底座：尺寸與 dpr、每個畫格最多重畫一次、視角（平移／縮放）、主題顏色。
 * 顏色只在主題改變時讀一次 CSS，尺寸只在 ResizeObserver 通知時更新，畫圖時完全不碰版面。
 */
const COLORS = {
  bg: '--color-bg', surface: '--color-surface-1', surface2: '--color-surface-2', border: '--color-border', soft: '--color-border-soft',
  text: '--color-text', muted: '--color-text-muted', primary: '--color-primary', primarySurface: '--color-primary-surface',
  info: '--color-info', success: '--color-success', warning: '--color-warning', danger: '--color-danger', white: '--color-white', black: '--color-black',
};
let cached = null;
document.addEventListener('themechange', () => { cached = null; });

/** 目前主題的顏色（已解析，可直接給 canvas 用）與字型。 */
export function palette() {
  if (cached) return cached;
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  const out = {};
  for (const [name, variable] of Object.entries(COLORS)) {
    probe.style.color = `var(${variable})`;
    out[name] = getComputedStyle(probe).color;
  }
  probe.remove();
  const css = getComputedStyle(document.documentElement);
  out.font = css.getPropertyValue('--font-family').trim() || 'sans-serif';
  out.mono = css.getPropertyValue('--font-mono').trim() || 'monospace';
  cached = out;
  return out;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ signal: AbortSignal, draw: (stage) => void, onResize?: (stage) => void, zoom?: [number, number] }} options
 */
export function createStage(canvas, { signal, draw, onResize, zoom = [0.2, 40] }) {
  const ctx = canvas.getContext('2d');
  let queued = 0;

  const stage = {
    ctx, canvas, width: 0, height: 0, scale: 1, ox: 0, oy: 0,
    toScreen: (x, y) => ({ x: stage.ox + x * stage.scale, y: stage.oy - y * stage.scale }),
    toWorld: (x, y) => ({ x: (x - stage.ox) / stage.scale, y: (stage.oy - y) / stage.scale }),
    point(event) {
      const box = canvas.getBoundingClientRect();
      return { x: event.clientX - box.left, y: event.clientY - box.top };
    },
    /** 同一個畫格內的多次重畫要求合併成一次。 */
    request() {
      if (queued || signal.aborted) return;
      queued = requestAnimationFrame(() => { queued = 0; stage.paint(); });
    },
    paint() {
      if (!stage.width) return;
      const dpr = canvas.width / stage.width;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, stage.width, stage.height);
      draw(stage);
    },
    zoomAt(x, y, factor) {
      const before = stage.toWorld(x, y);
      stage.scale = Math.max(zoom[0], Math.min(zoom[1], stage.scale * factor));
      stage.ox = x - before.x * stage.scale;
      stage.oy = y + before.y * stage.scale;
      stage.request();
    },
    /** 把世界座標的範圍放進畫面中央。 */
    fit({ minX, minY, maxX, maxY }, { pad = 48, min = zoom[0], max = 12 } = {}) {
      const sx = (stage.width - pad * 2) / Math.max(1, maxX - minX);
      const sy = (stage.height - pad * 2) / Math.max(1, maxY - minY);
      stage.scale = Math.max(min, Math.min(sx, sy, max));
      stage.ox = stage.width / 2 - ((minX + maxX) / 2) * stage.scale;
      stage.oy = stage.height / 2 + ((minY + maxY) / 2) * stage.scale;
      stage.request();
    },
  };

  const measure = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    const changed = width !== stage.width || height !== stage.height;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    stage.width = width;
    stage.height = height;
    if (changed) onResize?.(stage);
    stage.paint(); // 改尺寸會清空畫布，同一個畫格就畫回來才不會閃
  };
  const observer = new ResizeObserver(measure);
  observer.observe(canvas);
  document.addEventListener('themechange', stage.request, { signal });
  document.fonts?.ready.then(stage.request);
  signal.addEventListener('abort', () => { observer.disconnect(); cancelAnimationFrame(queued); });
  return stage;
}

/** 格線與 X、Y 座標軸。 */
export function drawGrid(stage, colors, stepMm) {
  const { ctx, width: w, height: h, ox, oy } = stage;
  const step = stepMm * stage.scale;
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = colors.soft;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = ((ox % step) + step) % step; x < w; x += step) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, h); }
  for (let y = ((oy % step) + step) % step; y < h; y += step) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(w, Math.round(y) + 0.5); }
  ctx.stroke();
  ctx.globalAlpha = 1;

  const showX = oy >= 0 && oy <= h;
  const showY = ox >= 0 && ox <= w;
  ctx.strokeStyle = ctx.fillStyle = colors.muted;
  ctx.lineWidth = 1.5;
  ctx.font = `700 13px ${colors.font}`;
  if (showX) {
    ctx.beginPath(); ctx.moveTo(0, oy); ctx.lineTo(w - 10, oy); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(w - 2, oy); ctx.lineTo(w - 11, oy - 5); ctx.lineTo(w - 11, oy + 5); ctx.fill();
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
    ctx.fillText('X', w - 6, oy - 7);
  }
  if (showY) {
    ctx.beginPath(); ctx.moveTo(ox, h); ctx.lineTo(ox, 10); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ox, 2); ctx.lineTo(ox - 5, 11); ctx.lineTo(ox + 5, 11); ctx.fill();
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    ctx.fillText('Y', ox + 8, 4);
  }
}

/** 有底色的小標籤，中心點在 (x, y)。 */
export function drawLabel(ctx, text, x, y, { fill, color, border = '', font }) {
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const width = ctx.measureText(text).width + 12;
  ctx.beginPath();
  ctx.roundRect(x - width / 2, y - 10, width, 20, 4);
  ctx.fillStyle = fill;
  ctx.fill();
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = 1; ctx.stroke(); }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y + 0.5);
}

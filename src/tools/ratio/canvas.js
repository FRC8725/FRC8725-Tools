/** 齒輪比畫布：繪圖，以及拖曳、拉線、平移、縮放、右鍵／長按。 */
import { createStage, drawGrid, drawLabel, palette } from '../../core/canvas.js';
import { t } from '../../core/i18n.js';
import { sprocketShape, pulleyShape, chainArt, beltArt, paintDrive, phaseFrom, twoWheelLoop } from '../../shared/drive/drawing.js';
import { CHAIN_SPECS, BELT_PITCH, gearDP, isCoax, isGear, radiusOf } from './model.js';

const TAU = Math.PI * 2;
const CENTER_PX = 11;
const LONG_PRESS_MS = 520;

function gearShape(node) {
  const r = radiusOf(node);
  const module = 25.4 / gearDP(node);
  const outer = r + Math.min(r * 0.22, module * 0.95);
  const root = r - Math.min(r * 0.25, module * 1.1);
  const step = TAU / node.teeth;
  const path = new Path2D();
  for (let i = 0; i < node.teeth; i++) {
    for (const [offset, radius] of [[-0.34, root], [-0.16, outer], [0.16, outer], [0.34, root]]) {
      const a = (i + offset) * step;
      path.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
    }
  }
  path.closePath();
  return path;
}

const hexagon = (r) => {
  const path = new Path2D();
  for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3 + Math.PI / 6; path.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  path.closePath();
  return path;
};

/**
 * on：drag(i, x, y)、drop(i)、link(from, to)、menu(i)、locked(i)、select(i)
 * view()：{ selected, label(node, i) }
 */
export function createRatioCanvas(canvas, { getState, view, on, signal }) {
  const shapes = new Map(); // 外形只跟類型與齒數有關
  const loops = new Map(); // 皮帶／鏈條只跟兩端的位置與大小有關
  let hover = { i: -1, center: false };
  let action = null; // { kind: 'pan' | 'drag' | 'link', … }
  let space = false;
  let holdTimer = 0;
  const pointers = new Map();
  let pinch = null;

  const stage = createStage(canvas, { signal, draw, zoom: [0.4, 12], onResize: () => { if (!action) fit(); } });

  function fit() {
    const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const n of getState().gearNodes) {
      const r = radiusOf(n) + 15;
      box.minX = Math.min(box.minX, n.x - r); box.maxX = Math.max(box.maxX, n.x + r);
      box.minY = Math.min(box.minY, n.y - r); box.maxY = Math.max(box.maxY, n.y + r);
    }
    stage.fit(box, { min: 0.45, max: 5.5 });
  }

  function outline(node) {
    const key = `${node.type}:${node.teeth}`;
    if (!shapes.has(key)) {
      const r = radiusOf(node);
      const spec = CHAIN_SPECS[node.type];
      shapes.set(key, isGear(node) ? gearShape(node)
        : spec ? sprocketShape(node.teeth, r, (spec.pitch * (0.6 + 1 / Math.tan(Math.PI / node.teeth))) / 2, spec.rollerD)
          : pulleyShape(node.teeth, r - 0.5715));
    }
    return shapes.get(key);
  }
  function loopOf(link, A, B) {
    const key = [A.type, A.x, A.y, A.teeth, B.x, B.y, B.teeth].join();
    let art = loops.get(link);
    if (art?.key !== key) {
      const pts = twoWheelLoop({ x: A.x, y: A.y, r: radiusOf(A) }, { x: B.x, y: B.y, r: radiusOf(B) });
      art = { key, art: !pts ? null : CHAIN_SPECS[A.type] ? chainArt(pts, CHAIN_SPECS[A.type], 4000) : beltArt(pts) };
      loops.set(link, art);
    }
    return art.art;
  }

  function draw() {
    const { gearNodes: nodes, gearLinks } = getState();
    const { selected, label } = view();
    const { ctx, scale } = stage;
    const colors = palette();
    const px = 1 / scale;
    drawGrid(stage, colors, scale > 1.8 ? 10 : 25);
    const fine = (node) => (CHAIN_SPECS[node.type] ? CHAIN_SPECS[node.type].pitch * scale >= 5 : BELT_PITCH * scale >= 4);

    // 先備好皮帶、鏈條：輪子的齒溝要對齊帶齒或滾子
    if (loops.size > gearLinks.length) for (const link of loops.keys()) if (!gearLinks.includes(link)) loops.delete(link);
    const marks = nodes.map(() => []);
    const drives = [];
    for (const link of gearLinks) {
      const A = nodes[link.a], B = nodes[link.b];
      const art = link.kind === 'mesh' ? null : loopOf(link, A, B);
      if (!art) continue;
      marks[link.a].push(art.marks);
      marks[link.b].push(art.marks);
      drives.push({ art, detail: fine(A) });
    }

    ctx.save();
    ctx.translate(stage.ox, stage.oy);
    ctx.scale(scale, -scale);
    const circle = (r) => { ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); };
    // 大的先畫，小的才不會被蓋住
    nodes.map((_, i) => i).sort((a, b) => radiusOf(nodes[b]) - radiusOf(nodes[a])).forEach((i) => {
      const node = nodes[i];
      const r = radiusOf(node);
      const gear = isGear(node);
      const sprocket = !!CHAIN_SPECS[node.type];
      const strong = hover.i === i || selected === i;
      ctx.save();
      ctx.translate(node.x, node.y);
      if (strong) {
        ctx.strokeStyle = colors.primary;
        ctx.lineWidth = 1.5 * px;
        circle(r + (gear ? Math.min(r * 0.22, (25.4 / gearDP(node)) * 0.95) : 0) + 5 * px);
        ctx.stroke();
      }
      ctx.save();
      ctx.rotate(gear ? node.phase || 0 : phaseFrom(marks[i].flat(), node.x, node.y, r));
      ctx.fillStyle = gear ? colors.surface2 : sprocket ? colors.surface2 : colors.primarySurface;
      ctx.strokeStyle = strong || (!gear && !sprocket) ? colors.primary : colors.muted;
      ctx.lineWidth = (strong ? 2.5 : 1.5) * px;
      if (gear || fine(node)) { ctx.fill(outline(node)); ctx.stroke(outline(node)); } else { circle(r); ctx.fill(); ctx.stroke(); }
      ctx.restore();
      if (gear) {
        ctx.strokeStyle = colors.border;
        ctx.lineWidth = px;
        ctx.setLineDash([4 * px, 3 * px]);
        circle(r);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const bore = hexagon(Math.min(r * 0.36, Math.max(6, 7 * px)));
      ctx.fillStyle = colors.bg;
      ctx.strokeStyle = colors.border;
      ctx.lineWidth = px;
      ctx.fill(bore);
      ctx.stroke(bore);
      // 圓心：拉線的起點
      const linking = hover.i === i && hover.center;
      circle((linking ? 6.5 : 4.5) * px);
      ctx.fillStyle = linking ? colors.primary : colors.text;
      ctx.fill();
      ctx.restore();
    });
    for (const { art, detail } of drives) {
      if (detail) { paintDrive(ctx, art, colors, px); continue; }
      ctx.strokeStyle = art.kind === 'chain' ? colors.muted : colors.primary;
      ctx.lineWidth = 2 * px;
      ctx.stroke(art.line);
    }
    if (action?.kind === 'link') {
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.lineWidth = 2.2 * px;
      ctx.strokeStyle = colors.primary;
      ctx.beginPath();
      ctx.moveTo(nodes[action.i].x, nodes[action.i].y);
      ctx.lineTo(action.x, action.y);
      ctx.stroke();
    }
    ctx.restore();

    // 輸入／輸出一直顯示；名稱只在停留或選取時顯示。同軸的標籤排在最外圈之外，一層一層疊開
    const font = `600 12px ${colors.font}`;
    nodes.forEach((node, i) => {
      const peers = nodes.filter((other) => isCoax(node, other));
      const reach = Math.max(...peers.map(radiusOf)) * 1.12 * scale;
      const level = peers.indexOf(node);
      const c = stage.toScreen(node.x, node.y);
      if (hover.i === i || selected === i) drawLabel(ctx, label(node, i), c.x, c.y - reach - 16 - level * 22, { fill: colors.surface, color: colors.text, border: colors.border, font });
      if (node.role === 'none') return;
      drawLabel(ctx, t(node.role === 'input' ? 'roleInputTag' : 'roleOutputTag'), c.x, c.y + reach + 16 + level * 22, { fill: node.role === 'input' ? colors.success : colors.primary, color: node.role === 'input' ? colors.bg : colors.white, font });
    });
  }

  /* ---------- 操作 ---------- */
  function hit(p) {
    const { gearNodes } = getState();
    const order = gearNodes.map((n, i) => ({ i, r: radiusOf(n), c: stage.toScreen(n.x, n.y) })).sort((a, b) => a.r - b.r);
    const distance = ({ c }) => Math.hypot(p.x - c.x, p.y - c.y);
    const center = order.find((n) => distance(n) <= CENTER_PX);
    if (center) return { i: center.i, center: true };
    const body = order.find((n) => distance(n) <= n.r * 1.12 * stage.scale);
    return body ? { i: body.i, center: false } : { i: -1, center: false };
  }
  const startPan = (p) => ({ kind: 'pan', dx: p.x - stage.ox, dy: p.y - stage.oy });
  function stopAction() {
    clearTimeout(holdTimer);
    if (action?.frame) cancelAnimationFrame(action.frame);
    action = null;
  }
  const spread = () => { const [a, b] = [...pointers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)) }; };

  canvas.addEventListener('pointerdown', (event) => {
    const p = stage.point(event);
    pointers.set(event.pointerId, p);
    canvas.setPointerCapture(event.pointerId);
    canvas.focus({ preventScroll: true });
    event.preventDefault();
    if (pointers.size === 2) { finishDrag(); stopAction(); pinch = spread(); return; }
    if (action || pointers.size > 2) return;
    const target = hit(p);
    if (event.button === 1 || space || target.i < 0) { action = startPan(p); return; }
    if (event.button === 2) { pointers.delete(event.pointerId); canvas.releasePointerCapture(event.pointerId); on.menu(target.i); return; }
    if (event.pointerType === 'touch') holdTimer = setTimeout(() => { stopAction(); pointers.clear(); stage.request(); on.menu(target.i); }, LONG_PRESS_MS);
    on.select(target.i);
    const node = getState().gearNodes[target.i];
    const at = stage.toWorld(p.x, p.y);
    if (target.center) action = { kind: 'link', i: target.i, x: at.x, y: at.y };
    else if (node.locked) on.locked(target.i);
    else action = { kind: 'drag', i: target.i, dx: node.x - at.x, dy: node.y - at.y, moved: false };
    stage.request();
  });

  // 每個畫格只用最後的位置算一次
  function applyDrag() {
    if (action?.kind !== 'drag' || !action.next) return;
    const at = stage.toWorld(action.next.x, action.next.y);
    action.next = null;
    on.drag(action.i, +(at.x + action.dx).toFixed(2), +(at.y + action.dy).toFixed(2));
    stage.request();
  }
  function finishDrag() {
    if (action?.kind !== 'drag') return;
    cancelAnimationFrame(action.frame);
    applyDrag();
    if (action.moved) on.drop(action.i);
  }
  canvas.addEventListener('pointermove', (event) => {
    const p = stage.point(event);
    if (pointers.has(event.pointerId)) {
      const from = pointers.get(event.pointerId);
      if (Math.hypot(p.x - from.x, p.y - from.y) > 3) clearTimeout(holdTimer);
      else if (event.pointerType === 'touch' && action?.kind === 'drag' && !action.moved) return; // 手指微微抖動不算拖曳
      pointers.set(event.pointerId, p);
    }
    if (pinch && pointers.size === 2) {
      const now = spread();
      stage.ox += now.x - pinch.x;
      stage.oy += now.y - pinch.y;
      stage.zoomAt(now.x, now.y, now.d / pinch.d);
      pinch = now;
      return;
    }
    if (action?.kind === 'pan') {
      stage.ox = p.x - action.dx;
      stage.oy = p.y - action.dy;
      stage.request();
      return;
    }
    if (action?.kind === 'drag') {
      action.moved = true;
      action.next = p;
      action.frame ||= requestAnimationFrame(() => { if (action) { action.frame = 0; applyDrag(); } });
      return;
    }
    const next = hit(p);
    if (action?.kind === 'link') Object.assign(action, stage.toWorld(p.x, p.y));
    else canvas.style.cursor = next.center ? 'crosshair' : next.i >= 0 ? (getState().gearNodes[next.i].locked ? 'not-allowed' : 'move') : 'grab';
    if (action || next.i !== hover.i || next.center !== hover.center) { hover = next; stage.request(); }
  });
  const end = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pinch) { if (!pointers.size) pinch = null; return; }
    const done = action;
    finishDrag();
    stopAction();
    if (done?.kind === 'link' && event.type === 'pointerup') {
      const target = hit(stage.point(event));
      if (target.i >= 0 && target.i !== done.i) on.link(done.i, target.i);
    }
    if (event.pointerType === 'touch') hover = { i: -1, center: false };
    stage.request();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => { if (!action && hover.i >= 0) { hover = { i: -1, center: false }; stage.request(); } });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const p = stage.point(event);
    stage.zoomAt(p.x, p.y, Math.exp(-event.deltaY * 0.0015));
  }, { passive: false });
  canvas.addEventListener('keydown', (event) => {
    if (event.code === 'Space') { space = true; event.preventDefault(); return; }
    const { selected } = view();
    const node = getState().gearNodes[selected];
    if (!node) return;
    if (event.key === 'Enter') { on.menu(selected); return; }
    const step = event.shiftKey ? 10 : 1;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
    if (!move) return;
    event.preventDefault();
    if (node.locked) { on.locked(selected); return; }
    on.drag(selected, node.x + move[0], node.y + move[1]);
    on.nudged();
    stage.request();
  });
  window.addEventListener('keyup', (event) => { if (event.code === 'Space') space = false; }, { signal });
  signal.addEventListener('abort', stopAction);

  return {
    request: stage.request,
    fit,
    async snapshot(run) {
      const saved = { scale: stage.scale, ox: stage.ox, oy: stage.oy };
      hover = { i: -1, center: false };
      fit();
      stage.paint();
      try { await run(); } finally { Object.assign(stage, saved); stage.request(); }
    },
  };
}

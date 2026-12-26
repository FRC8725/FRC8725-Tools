/** 皮帶／鏈條畫布：繪圖與滑鼠、觸控、鍵盤操作。配置與計算都在 engine。 */
import { createStage, drawGrid, drawLabel, palette } from '../../core/canvas.js';
import { t } from '../../core/i18n.js';
import { pulleyPitchRadius } from './geometry.js';
import { sprocketShape, pulleyShape, chainArt, beltArt, paintDrive, phaseFrom, loopPolyline } from './drawing.js';
import { isChainType } from './model.js';
import { isDanger } from './engine.js';

const TAU = Math.PI * 2;
const HIT_PX = 18;

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} options
 * @param options.engine
 * @param {() => { selected: number, locus: Array }} options.view
 * @param {(mm: number) => string} options.length 長度顯示文字
 * @param {(w) => string} options.position 座標顯示文字
 * @param {object} options.on select(i, byUser)、drag(i, x, y)、drop(i)、add(x, y)、locked(i)
 */
export function createDriveCanvas(canvas, { engine, view, length, position, on, signal }) {
  let hovered = -1;
  let drag = null;
  let fitted = false;
  let art = { sol: null };

  const stage = createStage(canvas, { signal, draw, onResize: () => { if (!drag) fit(); } });

  function fit() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    engine.state.wheels.forEach((w, i) => {
      const r = Math.max(engine.radius(w), engine.sol?.valid ? engine.sol.wheels[i].r : 0) + engine.spec().totalH + 6;
      minX = Math.min(minX, w.x - r); maxX = Math.max(maxX, w.x + r);
      minY = Math.min(minY, w.y - r); maxY = Math.max(maxY, w.y + r);
    });
    stage.fit({ minX, minY, maxX, maxY });
    fitted = true;
  }

  // 配置沒變就重複使用已經算好的外形；看不清楚齒的時候不算
  function shapes(detail) {
    const { sol } = engine;
    if (art.sol !== sol) art = { sol, line: null, outlines: null };
    if (!sol?.valid) return art;
    const { wheels, beltType } = engine.state;
    const spec = engine.spec();
    const chain = isChainType(beltType);
    art.points ||= loopPolyline(sol, wheels);
    if (detail && !art.drive) {
      art.drive = chain ? chainArt(art.points, spec, Math.round(sol.totalLen / spec.pitch)) : beltArt(art.points, beltType === 'double');
      art.outlines = wheels.map((w) => {
        if (w.kind !== 'pulley') return null;
        const pitchR = pulleyPitchRadius(w.teeth, spec);
        const outline = chain ? sprocketShape(w.teeth, pitchR, engine.radius(w), spec.rollerD) : pulleyShape(w.teeth, engine.radius(w));
        const turned = new Path2D();
        const a = phaseFrom(art.drive.marks, w.x, w.y, pitchR);
        turned.addPath(outline, new DOMMatrix([Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), w.x, w.y]));
        return turned;
      });
    }
    if (!art.line) {
      art.line = new Path2D();
      art.points.forEach((p, i) => (i ? art.line.lineTo(p.x, p.y) : art.line.moveTo(p.x, p.y)));
      art.line.closePath();
    }
    return art;
  }

  function draw() {
    const { ctx, scale } = stage;
    const { wheels, target, tension, beltType } = engine.state;
    const { sol } = engine;
    const { selected, locus } = view();
    const colors = palette();
    const spec = engine.spec();
    const chain = isChainType(beltType);
    const px = 1 / scale;
    const detail = spec.pitch * scale >= (chain ? 5 : 4);
    const shape = shapes(detail);
    const usable = engine.tensionUsable();
    drawGrid(stage, colors, scale > 4 ? 10 : scale > 1.5 ? 25 : 50);

    // 以下全部用世界座標（mm）畫，線寬除以縮放比例
    ctx.save();
    ctx.translate(stage.ox, stage.oy);
    ctx.scale(scale, -scale);
    const line = (a, b) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
    ctx.strokeStyle = colors.primary;
    if (usable && tension.axis !== 'free') {
      const w = wheels[tension.idx];
      const [dx, dy] = engine.axisDir(tension.axis, tension.ref, w.x, w.y);
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([6 * px, 6 * px]);
      line({ x: w.x - dx * 2000, y: w.y - dy * 2000 }, { x: w.x + dx * 2000, y: w.y + dy * 2000 });
    }
    const measured = target.mode === 'center' && target.a !== target.b && wheels[target.a] && wheels[target.b];
    if (measured) {
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([4 * px, 4 * px]);
      line(wheels[target.a], wheels[target.b]);
    }
    ctx.setLineDash([]);
    if (usable && locus.length) {
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 2 * px;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const [a, b] of locus) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
      ctx.stroke();
      ctx.lineCap = 'butt';
    }

    const bad = new Set();
    for (const w of sol?.warnings || []) {
      if (!isDanger(w)) continue;
      bad.add(w.index);
      if (w.index2 !== undefined) bad.add(w.index2);
    }
    wheels.forEach((w, i) => {
      const r = engine.radius(w);
      const isPulley = w.kind === 'pulley';
      const main = isPulley ? colors.primary : colors.muted;
      const circle = (radius) => { const p = new Path2D(); p.arc(w.x, w.y, radius, 0, TAU); return p; };
      const outline = (detail && shape.outlines?.[i]) || circle(r);
      const alpha = sol?.valid && sol.wheels[i]?.excluded ? 0.45 : 1;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = isPulley ? colors.primarySurface : colors.surface2;
      ctx.fill(outline);
      ctx.strokeStyle = colors.primary;
      if (i === selected) { ctx.globalAlpha = 0.35; ctx.lineWidth = 6 * px; ctx.stroke(outline); ctx.globalAlpha = alpha; }
      if (i === tension.idx && target.mode === 'teeth') {
        ctx.setLineDash([3 * px, 3 * px]);
        ctx.lineWidth = 1.5 * px;
        ctx.stroke(circle(r + 6 * px));
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = bad.has(i) ? colors.danger : main;
      ctx.lineWidth = (i === selected ? 3 : 2) * px;
      ctx.stroke(outline);
      if (isPulley) {
        ctx.setLineDash([4 * px, 4 * px]);
        ctx.lineWidth = px;
        ctx.stroke(circle(pulleyPitchRadius(w.teeth, spec)));
        ctx.setLineDash([]);
      }
      ctx.fillStyle = main;
      ctx.fill(circle(3 * px));
    });
    ctx.globalAlpha = 1;

    if (shape.line) {
      ctx.strokeStyle = colors.primary;
      ctx.lineJoin = 'round';
      if (detail) {
        if (chain) { ctx.lineWidth = 1.5 * px; ctx.stroke(shape.line); }
        paintDrive(ctx, shape.drive, colors, px);
      } else {
        if (!chain) { ctx.globalAlpha = 0.35; ctx.lineWidth = Math.max(3 * px, spec.totalH); ctx.stroke(shape.line); ctx.globalAlpha = 1; }
        ctx.lineWidth = (chain ? 1.5 : 2) * px;
        ctx.stroke(shape.line);
      }
    }
    // 皮帶會撞到輪子的位置
    ctx.strokeStyle = colors.danger;
    ctx.lineWidth = 3 * px;
    for (const w of sol?.warnings || []) {
      if (w.code !== 'beltHitsWheel') continue;
      const d = 7 * px;
      line({ x: w.x - d, y: w.y - d }, { x: w.x + d, y: w.y + d });
      line({ x: w.x + d, y: w.y - d }, { x: w.x - d, y: w.y + d });
    }
    ctx.restore();

    // 標籤用畫面座標畫，文字才不會跟著縮放；平常只顯示滑鼠停留或選取中的輪子，避免互相重疊
    const font = `600 12px ${colors.font}`;
    if (measured) {
      const [a, b] = [wheels[target.a], wheels[target.b]];
      const mid = stage.toScreen((a.x + b.x) / 2, (a.y + b.y) / 2);
      drawLabel(ctx, length(engine.distance(target.a, target.b)), mid.x, mid.y, { fill: colors.surface, color: colors.text, font });
    }
    wheels.forEach((w, i) => {
      if (i !== hovered && i !== selected) return;
      const c = stage.toScreen(w.x, w.y);
      const gap = Math.max(engine.radius(w) * scale, 8) + 16;
      const name = `${i + 1} · ${w.kind === 'pulley' ? `${w.teeth}T` : `Ø${w.od}`}${w.locked ? ` · ${t('mbLockedShort')}` : ''}`;
      const isPulley = w.kind === 'pulley';
      drawLabel(ctx, name, c.x, c.y - gap, { fill: isPulley ? colors.primary : colors.surface2, color: isPulley ? colors.white : colors.text, font });
      if (i === selected) drawLabel(ctx, position(w), c.x, c.y + gap, { fill: colors.surface, color: colors.text, border: colors.border, font });
    });
  }

  function hit({ x, y }) {
    let best = -1;
    let bestD = Infinity;
    engine.state.wheels.forEach((w, i) => {
      const c = stage.toScreen(w.x, w.y);
      const d = Math.hypot(x - c.x, y - c.y);
      if (d <= Math.max(engine.radius(w) * stage.scale, HIT_PX) && d < bestD) { best = i; bestD = d; }
    });
    return best;
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button === 2 || drag) return;
    const p = stage.point(event);
    const i = hit(p);
    canvas.focus({ preventScroll: true });
    event.preventDefault();
    if (i >= 0) {
      const w = engine.state.wheels[i];
      on.select(i, true);
      if (w.locked) { on.locked(i); return; }
      const at = stage.toWorld(p.x, p.y);
      drag = { i, dx: w.x - at.x, dy: w.y - at.y, moved: false, frame: 0 };
    } else drag = { i: -1, sx: p.x, sy: p.y, ox: stage.ox, oy: stage.oy, moved: false };
    drag.id = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
  });

  // 滑鼠一秒可能送出上千次移動；每個畫格只用最後的位置算一次
  function applyDrag() {
    if (!drag?.next) return;
    const at = stage.toWorld(drag.next.x, drag.next.y);
    drag.next = null;
    on.drag(drag.i, at.x + drag.dx, at.y + drag.dy);
    stage.request();
  }
  canvas.addEventListener('pointermove', (event) => {
    const p = stage.point(event);
    if (!drag) {
      const h = hit(p);
      canvas.style.cursor = h < 0 ? 'grab' : engine.state.wheels[h].locked ? 'not-allowed' : 'move';
      if (event.pointerType === 'mouse' && h !== hovered) { hovered = h; stage.request(); }
      return;
    }
    if (event.pointerId !== drag.id) return;
    if (drag.i < 0) {
      if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 4) drag.moved = true;
      stage.ox = drag.ox + p.x - drag.sx;
      stage.oy = drag.oy + p.y - drag.sy;
      stage.request();
      return;
    }
    drag.moved = true;
    drag.next = p;
    drag.frame ||= requestAnimationFrame(() => { if (drag) { drag.frame = 0; applyDrag(); } });
  });
  const end = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    cancelAnimationFrame(drag.frame);
    applyDrag();
    const done = drag;
    drag = null;
    if (done.i >= 0) { if (done.moved) on.drop(done.i); } else if (!done.moved) on.select(-1, true); // 點空白處取消選取
    stage.request();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerleave', () => { if (hovered >= 0) { hovered = -1; stage.request(); } });
  canvas.addEventListener('dblclick', (event) => {
    const p = stage.point(event);
    if (hit(p) >= 0) return;
    const at = stage.toWorld(p.x, p.y);
    on.add(at.x, at.y);
  });
  canvas.addEventListener('keydown', (event) => {
    const { selected } = view();
    const w = engine.state.wheels[selected];
    const step = event.shiftKey ? 10 : event.altKey ? 0.5 : 1;
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
    if (!w || !move) return;
    event.preventDefault();
    if (w.locked) { on.locked(selected); return; }
    on.nudge(selected, w.x + move[0], w.y + move[1]);
    stage.request();
  });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const p = stage.point(event);
    stage.zoomAt(p.x, p.y, Math.exp(-event.deltaY * 0.0015));
  }, { passive: false });

  return {
    request: stage.request,
    fit,
    get dragging() { return !!drag; },
    get fitted() { return fitted; },
    /** 匯出圖片用：置中、收起標籤畫一次，做完還原視角。 */
    async snapshot(run) {
      const saved = { scale: stage.scale, ox: stage.ox, oy: stage.oy };
      hovered = -1;
      fit();
      stage.paint();
      try { await run(); } finally { Object.assign(stage, saved); stage.request(); }
    },
  };
}

import { escapeHtml as esc } from './ui/dom.js';
import { parseDxf, mirrorEntities, buildPart, writeDxf, scaleEntities, convexHull, pointInPolygon, boundsOf, polygonArea } from './dxf-core.js';

import { confirmDialog } from './ui/dialog.js';
import { placementGeometry, checkPlacements } from './nest-core.js';

const STORE = 'frc8725-nest-v1';
const DEFAULTS = { outputUnit: 'mm', units: 'file', sheetW: '', sheetH: '', spacing: 3, margin: 5, rotation: '90', allowInHoles: true, quality: 'normal', timeBudget: '5', includeSheet: true, preset: '' };
const unitScale = code => ({ 1: 25.4, 4: 1, 5: 10, 6: 1000 })[code] || 1;
const number = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
const path = points => points.length ? 'M' + points.map(p => `${p.x},${p.y}`).join('L') + 'Z' : '';
const onRing = (p, ring) => ring.some((a, i) => {
  const b = ring[(i + 1) % ring.length], dx = b.x-a.x, dy = b.y-a.y, length = dx*dx+dy*dy;
  const u = length ? Math.max(0, Math.min(1, ((p.x-a.x)*dx+(p.y-a.y)*dy)/length)) : 0;
  return Math.hypot(p.x-a.x-u*dx, p.y-a.y-u*dy) < 1e-7;
});
function segmentInside(a, b, ring) {
  const inside = p => pointInPolygon(p, ring) || onRing(p, ring);
  if (!inside(a) || !inside(b)) return false;
  const parameters = [0, 1], dx = b.x-a.x, dy = b.y-a.y;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i+1)%ring.length], ex = q.x-p.x, ey = q.y-p.y;
    const denominator = dx*ey-dy*ex;
    if (Math.abs(denominator) < 1e-12) continue;
    const u = ((p.x-a.x)*ey-(p.y-a.y)*ex)/denominator, v = ((p.x-a.x)*dy-(p.y-a.y)*dx)/denominator;
    if (u > 0 && u < 1 && v >= 0 && v <= 1) parameters.push(u);
  }
  parameters.sort((a,b) => a-b);
  return parameters.slice(1).every((u,i) => { const m = (u+parameters[i])/2; return inside({x:a.x+m*dx,y:a.y+m*dy}); });
}
function segmentTouchesRing(a, b, ring) {
  const cross = (u,v,w) => (v.x-u.x)*(w.y-u.y)-(v.y-u.y)*(w.x-u.x);
  return ring.some((p,i) => {
    const q = ring[(i+1)%ring.length];
    return cross(a,b,p)*cross(a,b,q) <= 0 && cross(p,q,a)*cross(p,q,b) <= 0 &&
      Math.max(a.x,b.x) >= Math.min(p.x,q.x) && Math.min(a.x,b.x) <= Math.max(p.x,q.x) &&
      Math.max(a.y,b.y) >= Math.min(p.y,q.y) && Math.min(a.y,b.y) <= Math.max(p.y,q.y);
  });
}

export function createNest({ t, toast }) {
  const root = document.getElementById('nestView');
  let settings = { ...DEFAULTS }, files = [], nextId = 1, worker = null, result = null, packed = [], progress = null, error = '', selection = '', pendingUploads = 0, dirty = false, activeSheet = 0, downloadOpen = false, runSettings = null;
  const cameras = new Map();
  let selected = null, mode = 'pan', history = [], future = [], automatic = null, manual = false, conflicts = [], suppressClick = false;
  const snapshot = () => structuredClone(result);
  function remember() { history.push({ result: snapshot(), manual }); future = []; if (history.length > 50) history.shift(); }
  function recompute() {
    for (let i=0;i<result.sheets.length;i++) {
      const sheet=result.sheets[i], points=result.placements.filter(p=>p.sheet===i).flatMap(p=>placementGeometry(packed.find(f=>f.id===p.partId),p).outer);
      sheet.bounds=boundsOf(points); sheet.utilization=100*sheet.area/(sheet.width*sheet.height); sheet.waste=100-sheet.utilization;
    }
    const area=result.sheets.reduce((a,s)=>a+s.width*s.height,0);
    result.waste=area ? 100*(1-result.totalArea/area) : 0;
    conflicts=checkPlacements(packed,result.placements,{...runSettings,sheets:result.sheets});
  }
  function edit(values, record = true, redraw = true) {
    if(selected == null || dirty || !result) return;
    const p=result.placements[selected], part=packed.find(f=>f.id===p.partId), b=placementGeometry(part,p).bounds;
    if(record) remember();
    if(values.angle != null) {
      p.angle=values.angle;
      const next=placementGeometry(part,p).bounds;
      p.x+=(b.minX+b.maxX-next.minX-next.maxX)/2; p.y+=(b.minY+b.maxY-next.minY-next.maxY)/2;
    }
    const next=placementGeometry(part,p).bounds;
    if(values.x != null) p.x+=values.x-next.minX;
    if(values.y != null) p.y+=values.y-next.minY;
    manual=true; recompute(); if(redraw) render();
  }
  function undo() { if(dirty) return; const previous=history.pop(); if(!previous) return; future.push({ result: snapshot(), manual }); result=previous.result;manual=previous.manual;recompute();render(); }
  function redo() { if(dirty) return; const next=future.pop(); if(!next) return; history.push({ result: snapshot(), manual }); result=next.result;manual=next.manual;recompute();render(); }
  // 上一步／下一步：跟皮帶頁一樣的圖示按鈕
  const UNDO_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>';
  const REDO_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13"/></svg>';
  const historyButtons = () => `<button type="button" class="icon-button" data-nest="undo" title="${esc(t('undoAria'))}" aria-label="${esc(t('undoAria'))}" ${history.length && !dirty ? '' : 'disabled'}>${UNDO_ICON}</button>`
    + `<button type="button" class="icon-button" data-nest="redo" title="${esc(t('redoAria'))}" aria-label="${esc(t('redoAria'))}" ${future.length && !dirty ? '' : 'disabled'}>${REDO_ICON}</button><span class="hud-divider"></span>`;
  const confirm = message => confirmDialog({title:text('confirmTitle'),message,confirmLabel:text('continue'),cancelLabel:text('cancel')});
  async function allowDownload() { return !conflicts.length || await confirm(text('conflictConfirm',{n:conflicts.length})); }
  function editor() {
    const p=selected == null ? null : result?.placements[selected], part=p && packed.find(f=>f.id===p.partId), b=p && placementGeometry(part,p).bounds;
    return '<div class="nest-editor">'+
      '<div class="nest-modes" role="group" aria-label="'+esc(text('mouseMode'))+'">'+['pan','move','rotate'].map(m=>button('mode',text(m), 'data-mode="'+m+'" aria-pressed="'+(mode===m)+'"')).join('')+'</div>'+
      button('reset',text('reset'),manual && !dirty ? '' : 'disabled')+
      (p ? '<strong class="nest-selected-name">'+esc(displayName(part))+'</strong>'+['x','y','angle'].map(k=>'<label class="nest-edit-field" for="nest-edit-'+k+'">'+esc(text('edit'+k))+'<input id="nest-edit-'+k+'" data-edit="'+k+'" type="number" step="any" value="'+(k==='angle'?p.angle:b[k==='x'?'minX':'minY']).toFixed(4).replace(/\.?0+$/,'')+'" '+(dirty?'disabled':'')+'></label>').join('')+button('rotateMinus',text('rotateMinus'),dirty?'disabled':'')+button('rotatePlus',text('rotatePlus'),dirty?'disabled':'') : '<span class="nest-select-help">'+esc(text('selectHelp'))+'</span>')+
      '<span class="nest-conflicts" role="status" aria-live="polite">'+(conflicts.length?esc(text('conflicts',{n:conflicts.length})): '')+'</span></div>';
  }
  try { const saved = JSON.parse(localStorage.getItem(STORE)); if (saved && typeof saved === 'object') for (const key of Object.keys(DEFAULTS)) if (key in saved && typeof saved[key] === typeof DEFAULTS[key]) settings[key] = saved[key]; } catch (_) { /* Settings are optional. */ }
  if (!['mm','inch'].includes(settings.outputUnit)) settings.outputUnit='mm';
  const text = (key, values = {}) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), t('nest_' + key));
  const reason = message => {
    if (/Binary DXF/i.test(message)) return 'binary';
    if (/group code|form pairs|ASCII DXF/i.test(message)) return 'invalidDxf';
    if (/ENTITIES section/i.test(message)) return 'noEntities';
    if (/outline|planar/i.test(message)) return 'noGeometry';
    if (/too many|too large|limit|complex|Spacing is too large/i.test(message)) return 'resourceLimit';
    if (/sheetW|sheetH|Invalid|Quantity/i.test(message)) return 'invalidSettings';
    return 'readError';
  };
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(settings)); } catch (_) { toast(text('saveFailed')); } };
  const scaleFor = f => settings.units === 'inch' ? 25.4 : settings.units === 'mm' ? 1 : unitScale(f.parsed.units);
  const parts = () => files.filter(f => f.parsed).map(f => {
    if (f.cachedScale === scaleFor(f) && f.cachedPart) return { ...f.cachedPart, quantity: f.quantity };
    try {
    const scaled = scaleEntities(f.parsed.entities, scaleFor(f), 0.05);
    const part = buildPart(f.mirrored ? mirrorEntities(scaled) : scaled);
    // Packing must also protect disconnected cuts and engraving outside the main contour.
    const points = part.entities.flatMap(e => e.points);
    const open = part.openPaths || [];
    const exteriorEngraving = open.some(line => line.slice(1).some((p,i) => !segmentInside(line[i],p,part.outer)));
    // Bound the containment work; large files get a safe envelope rather than freezing the UI.
    const exteriorGeometry = points.length * part.outer.length > 2000000 || points.some(p => !pointInPolygon(p,part.outer) && !onRing(p,part.outer));
    if (part.warnings.includes('disconnectedOutlines') || exteriorEngraving || exteriorGeometry) {
      part.outer = convexHull(points); part.holes = []; part.bounds = boundsOf(points); part.area = Math.abs(polygonArea(part.outer)); part.warnings.push('packingEnvelope');
    } else if (open.length && part.holes.length) {
      // A hole crossed by engraving is not empty machining space.
      const remaining = part.holes.filter(hole => !open.some(line => line.slice(1).some((p,i) => {
        const a = line[i];
        return pointInPolygon(a,hole) || pointInPolygon(p,hole) || segmentTouchesRing(a,p,hole);
      })));
      if (remaining.length !== part.holes.length) { part.holes = remaining; part.area = Math.abs(polygonArea(part.outer)) - remaining.reduce((a,h)=>a+Math.abs(polygonArea(h)),0); part.warnings.push('engravingHole'); }
    }
    delete f.error; f.cachedScale = scaleFor(f);
    f.cachedPart = { ...part, sampleError: part.entities.some(e => ['ARC','CIRCLE','ELLIPSE','SPLINE'].includes(e.type) || e.approximated || e.vertices?.some(p => p.bulge)) ? 0.05 : 0, id: f.id, name: f.name, mirrored: !!f.mirrored, sourceName: f.sourceName || f.name };
    return { ...f.cachedPart, quantity: f.quantity };
    } catch (e) { f.error = reason(e.message); return null; }
  }).filter(Boolean);
  const button = (action, label, extra = '') => `<button type="button" class="button" data-nest="${action}" ${extra}>${esc(label)}</button>`;
  function field(key, label, type = 'number', extra = '') {
    return `<div class="field"><label class="field-label" for="nest-${key}">${esc(text(label))}</label><div class="input-wrap"><input id="nest-${key}" data-setting="${key}" type="${type}" value="${esc(String(settings[key]))}" ${extra}></div></div>`;
  }
  function select(key, label, options) {
    return `<div class="field"><label class="field-label" for="nest-${key}">${esc(text(label))}</label><div class="select-wrap"><select id="nest-${key}" data-setting="${key}">${options.map(([value, name]) => `<option value="${value}" ${String(settings[key]) === value ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></div></div>`;
  }
  const check = (key, label) => `<label class="nest-check"><input id="nest-${key}" type="checkbox" data-setting="${key}" ${settings[key] ? 'checked' : ''}>${esc(text(label))}</label>`;
  function cancel(notify = false) { if (worker) { worker.terminate(); worker = null; progress = null; if (notify) toast(text('cancelled')); } }
  function invalidate() { cancel(); dirty = !!result; error = ''; downloadOpen = false; }
  function warning(f, part) {
    const messages = [];
    if (f.parsed.unsupported) messages.push(text('skipped', { n: f.parsed.unsupported }));
    if (![1,4,5,6].includes(f.parsed.units) && settings.units === 'file') messages.push(text('unknownUnits'));
    if (part.warnings?.includes('noClosedOutline')) messages.push(text('contourWarning'));
    if (part.warnings?.includes('packingEnvelope')) messages.push(text('packingEnvelope'));
    if (part.warnings?.includes('nestedIslands')) messages.push(text('nestedIslands'));
    if (part.warnings?.includes('engravingHole')) messages.push(text('engravingHole'));
    if (f.parsed.warnings?.length) messages.push(text('geometryWarning'));
    return messages.join(' ');
  }
  function render(focused = document.activeElement) {
    const focusSelector = focused?.dataset?.quantity ? `[data-quantity="${focused.dataset.quantity}"]` : focused?.id?.startsWith('nest-') ? `#${focused.id}` : null;
    const advancedOpen = root.querySelector('.nest-advanced')?.open;
    const scrollTop = root.querySelector('.form-pane')?.scrollTop || 0;
    const current = parts(), valid = current.some(p => p.quantity > 0), mixed = new Set(files.filter(f => f.parsed).map(f => f.parsed.units)).size > 1;
    const total = current.reduce((n,p) => n+p.quantity,0), sheet = result?.sheets[activeSheet];
    const selectedPlacement = selected == null ? null : result?.placements[selected];
    selection = selectedPlacement ? displayName(packed.find(p=>p.id===selectedPlacement.partId))+' · '+number(selectedPlacement.angle)+'°' : '';
    // 已用區域：前面的板材算整張，最後一張只算到最高零件＋邊距；剩下的板材可以留作餘料
    const used = (() => {
      if (!result?.sheets.length) return null;
      const margin = Number(runSettings?.margin) || 0, last = result.sheets.at(-1);
      const lastH = Math.min(last.height, last.bounds.maxY + margin);
      const area = result.sheets.reduce((t, sh, i) => t + sh.width * (i < result.sheets.length - 1 ? sh.height : lastH), 0);
      const util = area ? 100 * result.totalArea / area : 0;
      return { util, waste: 100 - util, offW: last.width, offH: Math.max(0, last.height - lastH) };
    })();
    const tile = (label, value, note, highlight = false, badge = '') => `<div data-stat="${label}" class="stat stat-tile ${highlight ? 'stat-tile--highlight' : ''}"><div class="stat-head"><span class="stat-label">${esc(text(label))}</span>${badge}</div><div class="stat-body"><span class="stat-value num">${esc(String(value))}</span><span class="stat-note num">${esc(note)}</span></div></div>`;
    root.innerHTML = `<section class="summary-strip summary-strip--3" aria-label="${esc(text('previewTitle'))}">
    ${tile('usedSheets', result ? result.sheets.length : '—', text('placedCount', { placed: result?.placements.length || 0, total }))}
    ${tile('utilization', used ? number(used.util)+'%' : '—', used ? text('wholeSheet', { n: number(100-result.waste) }) : '—', true)}
    ${tile('waste',used ? number(used.waste)+'%' : '—', used && used.offH > 1 ? text('offcut', { w: number(used.offW), h: number(used.offH) }) : '',false, '<span class="badge '+(result?.unplaced.length ? 'badge--warning' : result && !dirty ? 'badge--success' : '')+'">'+esc(text(!result || dirty ? 'notPacked' : result.unplaced.length ? 'hasUnplaced' : 'complete'))+'</span>')}
    </section><div class="workbench"><aside class="form-pane"><div class="pane-group">
      <section class="card card--flush"><div class="card-head"><h2>${esc(text('uploadTitle'))}</h2></div><div class="card-body nest-stack">
        <p>${esc(text('privacy'))}</p><p class="nest-note">${esc(text('outputUnits'))}</p>
        <button type="button" class="nest-drop" data-nest="upload">${esc(text('drop'))}</button><input type="file" id="nestFiles" accept=".dxf" multiple hidden>
        ${select('units', 'units', [['file', text('fileUnits')], ['mm', 'mm'], ['inch', 'inch']])}
        ${mixed && settings.units === 'file' ? `<p class="callout callout--warning">${esc(text('mixedUnits'))}</p>` : ''}
        <div class="nest-files">${files.map(f => {
          const p = current.find(p => p.id === f.id), b = p?.bounds;
          return `<article class="nest-file"><div class="nest-thumb">${p ? `<svg viewBox="${b.minX - 1} ${-b.maxY - 1} ${b.width + 2} ${b.height + 2}" role="img" aria-label="${esc(displayName(f))}"><g transform="scale(1,-1)"><path d="${path(p.outer)} ${p.holes.map(path).join(' ')}" fill-rule="evenodd"/></g></svg>` : ''}</div><div class="nest-file-info"><strong title="${esc(displayName(f))}">${esc(displayName(f))}</strong>${p ? `<p>${number(b.width)} × ${number(b.height)} mm</p><p class="nest-note">${esc(warning(f, p))}</p>` : `<p class="field-error">${esc(text('parseFailed'))} ${esc(text(f.error))}</p>`}</div>
          <div class="nest-file-controls"><div class="nest-quantity" role="group" aria-label="${esc(text('quantity')+': '+displayName(f))}">
          ${button('decrease','−',`data-id="${f.id}" aria-label="${esc(text('decrease'))}" ${!p || f.quantity === 0 ? 'disabled' : ''}`)}
          <input type="number" min="0" max="99" step="1" data-quantity="${f.id}" value="${f.quantity}" aria-label="${esc(text('quantity')+': '+displayName(f))}" ${p ? '' : 'disabled'}>
          ${button('increase','+',`data-id="${f.id}" aria-label="${esc(text('increase'))}" ${!p || f.quantity === 99 ? 'disabled' : ''}`)}</div>
          ${!f.mirrored ? button('mirror',text('mirror'),`data-id="${f.id}" ${!p || files.some(m=>m.originalId === f.id) ? 'disabled' : ''}`) : ''}
          ${button('remove',text('remove'),`data-id="${f.id}" aria-label="${esc(text('remove')+': '+displayName(f))}"`)}</div></article>`;
        }).join('') || `<p class="nest-note">${esc(text('empty'))}</p>`}</div>
      </div></section>
      <section class="card card--flush"><div class="card-head"><h2>${esc(text('settingsTitle'))}</h2></div><div class="card-body nest-stack">
        <div class="nest-fields">${field('sheetW', 'width', 'number', 'min="0.01" step="any"')}${field('sheetH', 'height', 'number', 'min="0.01" step="any"')}
        ${select('outputUnit', 'exportUnits', [['mm', 'mm'], ['inch', 'inch']])}${select('preset', 'preset', [['', text('custom')], ['600,400', '600 × 400 mm'], ['1220,610', '1220 × 610 mm'], ['1220,2440', '1220 × 2440 mm'], ['609.6,304.8', '24 × 12 in'], ['1219.2,609.6', '48 × 24 in']])}</div>
        <p class="nest-note" id="nestSheetHint">${esc(text('sheetHint'))}</p>
      </div></section><section class="card card--flush"><div class="card-body"><details class="nest-advanced"><summary>${esc(text('advanced'))}</summary><div class="nest-fields">
          ${field('spacing', 'spacing', 'number', 'min="0" step="any"')}${field('margin', 'margin', 'number', 'min="0" step="any"')}
          ${select('rotation', 'rotation', [['none', text('noRotation')], ['90', text('rotation90')], ['45', '45°'], ['15', '15°'], ['any', text('rotationAny')]])}
          ${select('quality', 'quality', ['fast', 'normal', 'fine'].map(k => [k, text(k)]))}
          ${select('timeBudget', 'timeBudget', [['2', text('budgetFast')], ['5', text('budgetNormal')], ['15', text('budgetThorough')]])}
          ${check('allowInHoles', 'allowInHoles')}${check('includeSheet', 'includeSheet')}
        </div></details>
        <div class="nest-actions"><button type="button" class="button button--primary" data-nest="start" ${!valid || worker || pendingUploads ? 'disabled' : ''}>${esc(text('start'))}</button>${worker ? button('cancel', text('cancel')) : ''}</div>
        <p class="nest-note" role="status" aria-live="polite" id="nestProgress">${esc(pendingUploads ? text('reading') : worker ? text('timeProgress', progress || { done: 0, total: 100 }) : !valid ? text(current.length ? 'zeroQuantity' : 'empty') : '')}</p>
        <progress id="nestProgressBar" max="100" value="${progress?.done || 0}" aria-label="${esc(text('timeBudget'))}" ${worker ? '' : 'hidden'}></progress>
        <p class="field-error" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
      </div></section>
      ${result?.unplaced.length ? `<section class="card card--flush"><div class="card-body callout callout--warning"><strong>${esc(text('unplaced'))}</strong><ul>${result.unplaced.map(p=>`<li>${esc(displayName(packed.find(f=>f.id === p.partId) || p))} × ${p.quantity || 1}</li>`).join('')}</ul></div></section>` : ''}
      </div></aside><section class="canvas-pane nest-canvas-pane" aria-label="${esc(text('previewTitle'))}">
      <div class="canvas-hud-row"><div class="canvas-hud-top">
      ${historyButtons()}
      ${button('zoomIn','+',`data-sheet="${activeSheet}" aria-label="${esc(text('zoomIn'))}" ${sheet ? '' : 'disabled'}`)}
      ${button('zoomOut','−',`data-sheet="${activeSheet}" aria-label="${esc(text('zoomOut'))}" ${sheet ? '' : 'disabled'}`)}
      ${button('fit',text('fit'),`data-sheet="${activeSheet}" ${sheet ? '' : 'disabled'}`)}
      ${result?.sheets.length > 1 ? button('previous','‹',`aria-label="${esc(text('previous'))}" ${activeSheet ? '' : 'disabled'}`)+ '<span>'+esc(text('sheetCounter',{n:activeSheet+1,total:result.sheets.length}))+'</span>'+button('next','›',`aria-label="${esc(text('next'))}" ${activeSheet === result.sheets.length-1 ? 'disabled' : ''}`) : ''}
      </div><span class="hud-hint" role="status">${esc(text(dirty ? 'dirty' : 'canvasHelp'))}</span>
      <div class="nest-download">${button('downloadMenu',text('download'),`aria-expanded="${downloadOpen}" aria-controls="nestDownloadMenu" ${!result?.placements.length || dirty ? 'disabled' : ''}`).replace('class="button"','class="button button--primary"')}
      ${downloadOpen ? '<div class="nest-download-menu" id="nestDownloadMenu">'+button('download',text('downloadCurrent'),`data-sheet="${activeSheet}"`)+button('separate',text('downloadSeparate'))+button('all',text('downloadAll'))+'</div>' : ''}</div></div>
      ${editor()}${sheet ? preview() : '<div class="nest-empty"><p>'+esc(text('previewEmpty'))+'</p></div>'}
      <div class="canvas-hud-bottom"><div class="legend-list">${(result ? packed : current).map((p,i)=>`<span class="legend-node"><span class="swatch nest-swatch-${i%6}"></span>${esc(displayName(p))}</span>`).join('')}</div><span id="nestSelection" role="status" aria-live="polite">${esc(selection)}</span></div>
      </section></div>`;
    root.querySelectorAll('[data-preview]').forEach(svg => applyCamera(svg));
    if (advancedOpen) root.querySelector('.nest-advanced').open = true;
    const pane = root.querySelector('.form-pane'); if (pane) pane.scrollTop = scrollTop;
    if (focusSelector) root.querySelector(focusSelector)?.focus({ preventScroll: true });
  }
  const displayName = f => (f.name || '') + (f.mirrored ? text('mirrorSuffix') : '');
  function preview() {
    const i = activeSheet, sheet = result.sheets[i], w = sheet.width, h = sheet.height, m = Number(runSettings.margin);
    const placed = result.placements.filter(p=>p.sheet === i);
    return `<svg class="nest-preview ${dirty ? 'is-stale' : ''}" data-preview="${i}" viewBox="0 0 ${w} ${h}" role="group" tabindex="0" aria-label="${esc(text('previewAria',{n:i+1,count:placed.length}))}">
    <g transform="translate(0,${h}) scale(1,-1)"><rect class="nest-sheet-outline" width="${w}" height="${h}"/><rect class="nest-margin" x="${m}" y="${m}" width="${Math.max(0,w-2*m)}" height="${Math.max(0,h-2*m)}"/>
    ${placed.map(p=>{const part = packed.find(f=>f.id === p.partId), label = displayName(part)+' · '+p.angle+'°'; return `<g transform="translate(${p.x},${p.y}) rotate(${p.angle})" class="nest-piece nest-tone-${packed.indexOf(part)%6} ${selected === result.placements.indexOf(p) ? 'is-selected' : ''} ${conflicts.includes(result.placements.indexOf(p)) ? 'is-conflict' : ''}" data-index="${result.placements.indexOf(p)}" aria-pressed="${selected === result.placements.indexOf(p)}" data-piece="${esc(label)}" tabindex="0" role="button" aria-label="${esc(label)}"><title>${esc(label)}</title><path d="${path(part.outer)} ${part.holes.map(path).join(' ')}" fill-rule="evenodd"/>${part.entities.map(e=>`<polyline class="nest-engrave" points="${e.points.map(p=>p.x+','+p.y).join(' ')}"/>`).join('')}</g>`;}).join('')}</g></svg>`;
  }
  async function upload(list) {
    pendingUploads++; invalidate(); render();
    for (const file of list) {
      const f = { id: String(nextId++), name: file.name, quantity: 1 };
      try {
        if (file.size > 25 * 1024 * 1024) { f.error = 'fileTooLarge'; files.push(f); continue; }
        const parsed = parseDxf(await file.text());
        const part = buildPart(parsed.entities);
        if (!part.outer?.length || !Number.isFinite(part.bounds.width) || !(part.bounds.width > 0 && part.bounds.height > 0)) throw new Error(text('noGeometry'));
        f.parsed = parsed;
      } catch (e) { f.error = reason(e.message); }
      files.push(f);
    }
    pendingUploads--; invalidate(); render();
  }
  async function start() {
    if (manual && !await confirm(text('replaceConfirm'))) return;
    if (pendingUploads || !parts().some(p=>p.quantity > 0)) return;
    const controls = [...root.querySelectorAll('input[data-setting]')];
    const invalid = controls.find(el => !el.checkValidity());
    if (invalid) { invalid.reportValidity(); return; }
    if (!settings.sheetW && settings.sheetH) { error = text('widthRequired'); render(); root.querySelector('#nest-sheetW').focus(); return; }
    packed = parts().filter(p=>p.quantity > 0); runSettings = {...settings}; dirty = false; activeSheet = 0; result = null; error = ''; cameras.clear(); selection = ''; selected=null;manual=false;history=[];future=[];conflicts=[];automatic=null;
    const config = { ...settings, sheetW: settings.sheetW === '' ? null : +settings.sheetW, sheetH: settings.sheetH === '' ? null : +settings.sheetH, rotation: ['15', '45'].includes(settings.rotation) ? 'step' : settings.rotation, step: +settings.rotation };
    try {
      const active = new Worker(new URL('./nest-worker.js', import.meta.url), { type: 'module' }); worker = active; progress = { done: 0, total: 100 };
      active.onmessage = ({ data }) => {
        if (worker !== active) return;
        if (data.type === 'progress') { progress = data; const live = root.querySelector('#nestProgress'); if (live) live.textContent = text('timeProgress', data); const bar = root.querySelector('#nestProgressBar'); if (bar) bar.value = data.done; }
        else { if (data.type === 'result') { result = data.result; automatic=snapshot(); recompute(); } else error = text('runFailed') + ' ' + text(reason(data.message || '')); cancel(); render(); }
      };
      active.onerror = () => { if (worker !== active) return; error = text('workerFailed'); cancel(); render(); };
      active.postMessage({ parts: packed, settings: config });
    } catch (_) { error = text('workerFailed'); cancel(); }
    render();
  }
  function download(sheet, all = false) {
    let offset = 0;
    const positions = new Map();
    for (let i = 0; i < result.sheets.length; i++) { positions.set(i, offset); offset += result.sheets[i].width + Math.max(10, +runSettings.spacing); }
    const placements = result.placements.filter(p => all || p.sheet === sheet).map(p => ({ ...p, part: packed.find(f => f.id === p.partId), x: p.x + (all ? positions.get(p.sheet) : 0) }));
    const sheets = result.sheets.filter((_, i) => all || i === sheet).map((s, i) => ({ ...s, x: all ? positions.get(i) : 0, y: 0 }));
    const dxf = writeDxf(placements, { units: settings.outputUnit, includeSheet: runSettings.includeSheet, sheetW: sheets[0]?.width, sheetH: sheets[0]?.height, sheets });
    const url = URL.createObjectURL(new Blob([dxf], { type: 'application/dxf' }));
    const a = document.createElement('a'); a.href = url; a.download = `nest-${new Date().toISOString().slice(0,10)}-${all ? 'all' : 'sheet' + (sheet + 1)}${settings.outputUnit === 'mm' ? '' : '-'+(settings.outputUnit === 'inch' ? 'in' : settings.outputUnit)}.dxf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function applyCamera(svg) {
    const sheet = result.sheets[+svg.dataset.preview];
    const c = cameras.get(+svg.dataset.preview) || { x: -sheet.width * .03, y: -sheet.height * .03, w: sheet.width * 1.06, h: sheet.height * 1.06 };
    svg.setAttribute('viewBox', `${c.x} ${c.y} ${c.w} ${c.h}`); cameras.set(+svg.dataset.preview, c);
  }
  function zoom(svg, factor) { const c = cameras.get(+svg.dataset.preview); const f = Math.max(.05, Math.min(20, c.w * factor / result.sheets[+svg.dataset.preview].width)); const w = result.sheets[+svg.dataset.preview].width * f, h = c.h * w / c.w; c.x += (c.w-w)/2; c.y += (c.h-h)/2; c.w = w; c.h = h; applyCamera(svg); }
  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-nest]'), piece = e.target.closest('[data-piece]');
    if (suppressClick && e.detail > 0) { suppressClick=false; return; }
    if (piece) { selected=+piece.dataset.index; selection=piece.dataset.piece; render(); return; }
    if (!b && e.target.closest('[data-preview]')) { selected=null;selection='';render(); }
    if (!b) return;
    const action = b.dataset.nest, i = +b.dataset.sheet;
    if (action === 'mode') {mode=b.dataset.mode;render();}
    else if (action === 'undo') undo();
    else if (action === 'redo') redo();
    else if (action === 'reset') {if(manual && !dirty) {remember();result=structuredClone(automatic);manual=false;recompute();render();}}
    else if (action === 'rotateMinus' || action === 'rotatePlus') {if(selected != null) edit({angle:result.placements[selected].angle+(action==='rotatePlus'?90:-90)});}
    else if (action === 'upload') root.querySelector('#nestFiles').click();
    else if (action === 'remove') { invalidate(); files = files.filter(f=>f.id !== b.dataset.id); render(); }
    else if (action === 'mirror') { const f = files.find(f=>f.id === b.dataset.id); if (!f?.parsed || f.mirrored || files.some(m=>m.originalId === f.id)) return; files.splice(files.indexOf(f)+1,0,{id:String(nextId++),name:f.name,sourceName:f.name,mirrored:true,originalId:f.id,quantity:1,parsed:f.parsed}); invalidate(); render(); }
    else if (action === 'increase' || action === 'decrease') { const f = files.find(f=>f.id === b.dataset.id); f.quantity = Math.max(0,Math.min(99,f.quantity+(action === 'increase' ? 1 : -1))); invalidate(); render(); }
    else if (action === 'previous' || action === 'next') { activeSheet = Math.max(0,Math.min(result.sheets.length-1,activeSheet+(action === 'next' ? 1 : -1))); selected=null;selection='';render(); }
    else if (action === 'downloadMenu') { if (!result || dirty) return; if (result.sheets.length === 1) {if(!conflicts.length || await allowDownload()) download(0);} else {downloadOpen = !downloadOpen; render();} }
    else if (action === 'separate') { if (!result || dirty) return; if(conflicts.length && !await allowDownload()) return; result.sheets.forEach((_,i)=>download(i)); downloadOpen = false; render(); }
    else if (action === 'start') await start();
    else if (action === 'cancel') { cancel(true); render(); }
    else if (action === 'download' || action === 'all') { if (result && !dirty && (!conflicts.length || await allowDownload())) download(i, action === 'all'); downloadOpen = false; render(); }
    else if (action === 'fit') { cameras.delete(i); applyCamera(root.querySelector(`[data-preview="${i}"]`)); }
    else if (action === 'zoomIn' || action === 'zoomOut') zoom(root.querySelector(`[data-preview="${i}"]`), action === 'zoomIn' ? .8 : 1.25);
  });
  root.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset?.edit) { applyEdit(el); return; }
    if (el.id === 'nestFiles') { upload(el.files); return; }
    if (el.dataset.quantity) { const f = files.find(f => f.id === el.dataset.quantity); if (!el.checkValidity() || !Number.isInteger(+el.value) || +el.value < 0 || +el.value > 99 || el.value === '') { el.reportValidity(); el.value = f.quantity; return; } f.quantity = +el.value; invalidate(); render(el); }
    const key = el.dataset.setting;
    if (!key) return;
    if (!el.checkValidity()) { el.reportValidity(); return; }
    settings[key] = el.type === 'checkbox' ? el.checked : ['spacing','margin'].includes(key) ? +el.value : el.value;
    if (key === 'preset' && el.value) [settings.sheetW, settings.sheetH] = el.value.split(',');
    if (key === 'sheetW' || key === 'sheetH') settings.preset = '';
    if (key !== 'outputUnit') invalidate(); save(); render(el);
  });
  root.addEventListener('dragover', e => { if (e.target.closest('.nest-drop')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  root.addEventListener('drop', e => { if (e.target.closest('.nest-drop')) { e.preventDefault(); upload(e.dataTransfer.files); } });
  root.addEventListener('wheel', e => { const svg = e.target.closest('[data-preview]'); if (!svg) return; e.preventDefault(); zoom(svg, e.deltaY > 0 ? 1.1 : .9); }, { passive: false });
  function applyEdit(el) {
    if(el.value.trim() === '' || !Number.isFinite(+el.value)) {el.reportValidity();return;}
    const p=result?.placements[selected]; if(!p)return;
    const b=placementGeometry(packed.find(f=>f.id===p.partId),p).bounds;
    const previous=el.dataset.edit==='angle'?p.angle:b[el.dataset.edit==='x'?'minX':'minY'];
    if(Math.abs(previous-Number(el.value))>0.00005) edit({[el.dataset.edit]:+el.value});
  }
  root.addEventListener('focusout', e=>{if(e.target.dataset.edit) applyEdit(e.target);});
  let drag = null;
  function svgPoint(svg,e) {
    const point=svg.createSVGPoint(); point.x=e.clientX;point.y=e.clientY;
    const p=point.matrixTransform(svg.getScreenCTM().inverse());
    return {x:p.x,y:result.sheets[+svg.dataset.preview].height-p.y};
  }
  root.addEventListener('pointerdown', e => {
    const svg=e.target.closest('[data-preview]'); if(!svg || e.button>0)return;
    e.preventDefault(); const piece=e.target.closest('[data-piece]');
    svg.setPointerCapture(e.pointerId);
    drag={svg,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,pointer:e.pointerId,moved:false};
    if(piece && !dirty && mode!=='pan') {
      selected=+piece.dataset.index;
      const p=result.placements[selected], b=placementGeometry(packed.find(f=>f.id===p.partId),p).bounds;
      drag.part=true;drag.origin={...p};drag.point=svgPoint(svg,e);drag.center={x:(b.minX+b.maxX)/2,y:(b.minY+b.maxY)/2};drag.angle=0;
      drag.last=Math.atan2(drag.point.y-drag.center.y,drag.point.x-drag.center.x);
    }
  });
  root.addEventListener('pointermove', e => {
    if(!drag || e.pointerId!==drag.pointer)return;
    if(!drag.moved && Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<3)return;
    if(!drag.moved && drag.part) remember(); drag.moved=true;
    if(drag.part) {
      const point=svgPoint(drag.svg,e);
      if(mode==='move') {
        const p=result.placements[selected];p.x=drag.origin.x+point.x-drag.point.x;p.y=drag.origin.y+point.y-drag.point.y;
        manual=true;recompute();
      } else {
        const a=Math.atan2(point.y-drag.center.y,point.x-drag.center.x);
        drag.angle+=Math.atan2(Math.sin(a-drag.last),Math.cos(a-drag.last))*180/Math.PI;drag.last=a;
        let angle=drag.origin.angle+drag.angle;if(e.shiftKey)angle=Math.round(angle/15)*15;
        edit({angle},false,false);
      }
      root.querySelectorAll('[data-index]').forEach(node=>{
        const i=+node.dataset.index,p=result.placements[i];node.setAttribute('transform','translate('+p.x+','+p.y+') rotate('+p.angle+')');
        node.classList.toggle('is-selected',i===selected);node.classList.toggle('is-conflict',conflicts.includes(i));node.setAttribute('aria-pressed',String(i===selected));
      });
      const status=root.querySelector('.nest-conflicts'); if(status)status.textContent=conflicts.length?text('conflicts',{n:conflicts.length}):'';
      const p=result.placements[selected], b=placementGeometry(packed.find(f=>f.id===p.partId),p).bounds;
      const liveSelection=root.querySelector('#nestSelection');if(liveSelection)liveSelection.textContent=displayName(packed.find(f=>f.id===p.partId))+' · '+number(p.angle)+'°';
      for(const [key,value] of Object.entries({x:b.minX,y:b.minY,angle:p.angle})) {
        const input=root.querySelector('[data-edit="'+key+'"]'); if(input)input.value=Number(value.toFixed(4));
      }
    } else {
      const c=cameras.get(+drag.svg.dataset.preview),rect=drag.svg.getBoundingClientRect(),scale=Math.max(c.w/rect.width,c.h/rect.height);
      c.x-=(e.clientX-drag.x)*scale;c.y-=(e.clientY-drag.y)*scale;applyCamera(drag.svg);
    }
    drag.x=e.clientX;drag.y=e.clientY;
  });
  const endDrag = e => { if(!drag || e.pointerId!==drag.pointer)return;const d=drag;drag=null;suppressClick=d.moved && e.type!=='pointercancel';setTimeout(()=>{suppressClick=false;},0);if(d.part)render(); };
  root.addEventListener('pointerup', endDrag); root.addEventListener('pointercancel', endDrag);
  // 點選單以外的地方就關閉下載選單
  root.ownerDocument?.addEventListener?.('pointerdown', e => { if (downloadOpen && !e.target.closest('.nest-download')) { downloadOpen = false; render(); } });
  root.addEventListener('keydown', e => {
    if(e.target.dataset?.edit && e.key==='Enter') {e.preventDefault();applyEdit(e.target);return;}
    if(e.target.closest('input, select, textarea'))return;
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z') {e.preventDefault(); if (e.shiftKey) redo(); else undo(); return;}
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='y') {e.preventDefault();redo();return;}
    if(e.key==='Escape') {selected=null;selection='';downloadOpen=false;render();return;}
    const piece=e.target.closest('[data-piece]'),svg=e.target.closest('[data-preview]');
    if(piece && ['Enter',' '].includes(e.key)) {e.preventDefault();selected=+piece.dataset.index;selection=piece.dataset.piece;render();root.querySelector('[data-index="'+selected+'"]')?.focus();return;}
    if(selected!=null && !dirty && (e.key.toLowerCase()==='r' || mode!=='pan' && e.key.startsWith('Arrow'))) {
      e.preventDefault();const p=result.placements[selected],b=placementGeometry(packed.find(f=>f.id===p.partId),p).bounds,n=e.shiftKey?10:1;
      if(e.key.toLowerCase()==='r')edit({angle:p.angle+(e.shiftKey?-90:90)});
      else edit({x:b.minX+(e.key==='ArrowRight'?n:e.key==='ArrowLeft'?-n:0),y:b.minY+(e.key==='ArrowUp'?n:e.key==='ArrowDown'?-n:0)});
      root.querySelector('[data-index="'+selected+'"]')?.focus();
    } else if(svg && e.key.startsWith('Arrow')) {
      e.preventDefault();const c=cameras.get(+svg.dataset.preview);c.x+=(e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0)*c.w/10;c.y+=(e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0)*c.h/10;applyCamera(svg);
    }
  });
  return { activate() { root.hidden = false; render(); }, deactivate() { root.hidden = true; cancel(); }, refresh() { if (!root.hidden) render(); } };
}

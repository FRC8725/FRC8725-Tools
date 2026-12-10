import { sprocketOutline, htdPulleyOutline, tracePoly, placeByChord, placeByArc, drawChain, drawBelt, phaseFrom, twoWheelLoop, drawAxes } from './drive-draw.js';
import { I18N } from './i18n.js';
import { toast } from './ui/toast.js';
import { confirmDialog } from './ui/dialog.js';
import { createMultiBelt } from './multi.js';
import { createCalcs } from './calcs.js';
import { encodeCode, decodeCode, takeShareCodeFromHash, copyText, exportAnnotatedPng } from './share.js';
import { openDialog } from './ui/dialog.js';
import { showCodeDialog } from './code-dialog.js';
import { createHome } from './home.js';
import { createParts } from './parts.js';
import { escapeHtml } from './ui/dom.js';

(function() {
  const PITCH = 5.0;                     // HTD-5M 齒距 5mm
  const BELT_THICK = 3.8;                // HTD-5M 皮帶總厚 H（MISUMI H5M：3.8mm）
  const TOOTH_H = 2.06;                  // 齒高 ht（MISUMI H5M）
  const PLD = 0.5715;                    // 節線差 a（MISUMI H5M）
  const BACK_TO_PITCH = BELT_THICK - TOOTH_H - PLD; // 皮帶背面到節線 ≈ 1.17mm
  const MM_PER_IN = 25.4;                // 1 inch = 25.4 mm
  // 畫布配色：一律從 tokens.css 的 CSS 變數讀取（含主題切換），程式內不寫色碼。
  const paint = { _raw: {} };
  function readColor(probe, name) {
    probe.style.color = `var(${name})`;
    const m = getComputedStyle(probe).color.match(/[\d.]+/g) || ['0', '0', '0'];
    return m.slice(0, 3).map(Number);
  }
  const rgb = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  const mix = (a, b, w) => a.map((v, i) => Math.round(v * w + b[i] * (1 - w)));
  function alpha(name, a) {
    const v = paint._raw[name] || [0, 0, 0];
    return `rgba(${v[0]}, ${v[1]}, ${v[2]}, ${a})`;
  }
  function refreshPaint() {
    const probe = document.createElement('span');
    probe.hidden = true;
    document.body.append(probe);
    const raw = {
      bg: readColor(probe, '--color-bg'),
      surface1: readColor(probe, '--color-surface-1'),
      surface2: readColor(probe, '--color-surface-2'),
      border: readColor(probe, '--color-border'),
      text: readColor(probe, '--color-text'),
      muted: readColor(probe, '--color-text-muted'),
      primary: readColor(probe, '--color-primary'),
      info: readColor(probe, '--color-info'),
      success: readColor(probe, '--color-success'),
      warning: readColor(probe, '--color-warning'),
      danger: readColor(probe, '--color-danger'),
      white: readColor(probe, '--color-white'),
      black: readColor(probe, '--color-black')
    };
    probe.remove();
    // 領域色由 token 混色得出：皮帶輪（主色 + 表面）、皮帶（主色 + 警示色）、惰輪（次要文字 + 表面）
    raw.pulley = mix(raw.primary, raw.surface2, 0.45);
    raw.belt = mix(raw.primary, raw.warning, 0.65);
    raw.idler = mix(raw.muted, raw.surface2, 0.75);
    raw.successStrong = mix(raw.success, raw.black, 0.45);
    paint._raw = raw;
    for (const k of Object.keys(raw)) paint[k] = rgb(raw[k]);
    const cs = getComputedStyle(document.documentElement);
    paint.font = cs.getPropertyValue('--font-family').trim() || 'sans-serif';
    paint.mono = cs.getPropertyValue('--font-mono').trim() || 'monospace';
  }

  const CALC_MODES = { 6: 'gearcd', 7: 'mech', 8: 'tip', 9: 'spring' };
  let multiFamily = 'belt';
  const state = {
    lang: 'zh',
    mode: 1, // 1: 找惰輪位置, 2: 算皮帶長度, 3: 齒輪比計算, 4: 齒輪齒數計數器(搭配相機)
    inTeeth: 18,
    outTeeth: 36,
    dx: 75.0,
    dy: 125.0,
    targetLen: 450.0,
    defaultOd: 22.0,
    units: {
      dx: 'mm',
      dy: 'mm',
      beltLen: 'mm',
      defaultOd: 'mm'
    },
    snap: true,
    showLocus: true,
    activeIdx: 0,
    idlers: [
      { od: 22, x: 32.0, y: 52.0, span: 'upper', wrap: 'outside', uOd: 'mm', uX: 'mm', uY: 'mm' },
      { od: 22, x: 68.0, y: 26.0, span: 'lower', wrap: 'inside', uOd: 'mm', uX: 'mm', uY: 'mm' }
    ],
    // 模式三：齒輪比計算狀態 (支援自訂名稱 name)
    gearNodes: [
      { id: 1, name: '', teeth: 18, type: 'gear', role: 'input', x: -75, y: 0, phase: 0 },
      { id: 2, name: '', teeth: 36, type: 'gear', role: 'none', x: -15, y: 0, phase: 0 },
      { id: 3, name: '', teeth: 18, type: 'pulley', role: 'none', x: 45, y: 0, phase: 0 },
      { id: 4, name: '', teeth: 36, type: 'pulley', role: 'output', x: 110, y: 0, phase: 0 }
    ],
    gearLinks: []
  };

  function setNavActive(id, on) {
    const el = document.getElementById(id);
    el.classList.toggle('is-active', on);
    if (on) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }

  function t(key) {
    return I18N[state.lang][key] || key;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getGearStageLabel(node, idx) {
    const customName = (node && node.name ? node.name : '').trim();
    return customName
      ? `#${idx + 1} ${customName}(${node.teeth}T)`
      : `#${idx + 1}(${node.teeth}T)`;
  }

  function getGearCardHeaderTitle(node, idx) {
    const pd = (nodeR(node) * 2).toFixed(2);
    const customName = (node && node.name ? node.name : '').trim();
    const prefix = customName
      ? `#0${idx + 1} · ${customName}`
      : `${t('gearObjTitle')} #0${idx + 1}`;
    return `${prefix} (PD: ${pd} mm)`;
  }

  function getGearContextTitle(node, idx) {
    const customName = (node && node.name ? node.name : '').trim();
    return customName
      ? `#0${idx + 1} · ${customName} (${node.teeth}T)`
      : `${t('ctxTitlePrefix')} #0${idx + 1} (${node.teeth}T)`;
  }

  // =========================================================================
  // 上一步 (Undo) 與 下一步 (Redo) 歷史紀錄管理器
  // =========================================================================
  const MAX_HISTORY = 60;
  let historyStack = [];
  let historyPtr = -1;
  let isRestoringHistory = false;
  let inputHistoryTimer = null;

  function serializeState() {
    return JSON.stringify({
      mode: state.mode === 5 ? 1 : state.mode,
      inTeeth: state.inTeeth,
      outTeeth: state.outTeeth,
      dx: state.dx,
      dy: state.dy,
      targetLen: state.targetLen,
      defaultOd: state.defaultOd,
      units: state.units,
      snap: state.snap,
      showLocus: state.showLocus,
      activeIdx: state.activeIdx,
      idlers: state.idlers,
      gearNodes: state.gearNodes,
      gearLinks: state.gearLinks
    });
  }

  function updateUndoRedoButtons() {
    const btnUndo = document.getElementById('btnUndo');
    const btnRedo = document.getElementById('btnRedo');
    if (btnUndo) btnUndo.disabled = historyPtr <= 0;
    if (btnRedo) btnRedo.disabled = historyPtr >= historyStack.length - 1;
  }

  function recordHistory() {
    if (isRestoringHistory) return;
    if (inputHistoryTimer) {
      clearTimeout(inputHistoryTimer);
      inputHistoryTimer = null;
    }
    const snap = serializeState();
    if (historyPtr >= 0 && historyStack[historyPtr] === snap) return;

    historyStack = historyStack.slice(0, historyPtr + 1);
    historyStack.push(snap);
    if (historyStack.length > MAX_HISTORY) {
      historyStack.shift();
    } else {
      historyPtr++;
    }
    updateUndoRedoButtons();
  }

  function scheduleInputHistory() {
    if (isRestoringHistory) return;
    if (inputHistoryTimer) clearTimeout(inputHistoryTimer);
    inputHistoryTimer = setTimeout(() => {
      recordHistory();
    }, 320);
  }

  function restoreSnapshot(snapStr) {
    isRestoringHistory = true;
    const data = JSON.parse(snapStr);
    const prevMode = state.mode;

    // 皮帶計算頁有自己的上一步／下一步；這裡只切換齒輪比與計數器
    if (data.mode === 3 || data.mode === 4) state.mode = data.mode;
    state.inTeeth = data.inTeeth;
    state.outTeeth = data.outTeeth;
    state.dx = data.dx;
    state.dy = data.dy;
    state.targetLen = data.targetLen;
    state.defaultOd = data.defaultOd;
    state.units = JSON.parse(JSON.stringify(data.units));
    state.snap = data.snap;
    state.showLocus = data.showLocus;
    state.activeIdx = data.activeIdx;
    state.idlers = JSON.parse(JSON.stringify(data.idlers));
    state.gearNodes = JSON.parse(JSON.stringify(data.gearNodes));
    state.gearLinks = JSON.parse(JSON.stringify(data.gearLinks));

    setNavActive('btnMode1', state.mode === 1);
    setNavActive('btnMode2', state.mode === 2);
    setNavActive('btnMode3', state.mode === 3);
    setNavActive('btnMode4', state.mode === 4);
    setNavActive('btnMode5', state.mode === 5);

    syncInputsFromState();
    syncModeAndZeroIdlerUI();
    renderIdlerCards();
    renderGearItemCards();
    locusDirty = true;
    if (prevMode !== state.mode) {
      if (state.mode === 4) startCameraMode();
      else stopCameraMode();
      resetView();
    }
    updateAll();
    updateUndoRedoButtons();
    isRestoringHistory = false;
  }

  function performUndo() {
    if (historyPtr <= 0) return;
    historyPtr--;
    restoreSnapshot(historyStack[historyPtr]);
    showToast(t('toastUndo'));
  }

  function performRedo() {
    if (historyPtr >= historyStack.length - 1) return;
    historyPtr++;
    restoreSnapshot(historyStack[historyPtr]);
    showToast(t('toastRedo'));
  }

  const view = {
    scale: 2.5,
    ox: 0,
    oy: 0,
    draggingIdx: -1,
    draggingOutputPulley: false,
    draggingGearBodyIdx: -1,
    linkingFromGearIdx: -1,
    linkingMouseWorld: { x: 0, y: 0 },
    hoverGearIdx: -1,
    hoverCenterIdx: -1,
    ctxTargetGearIdx: -1,
    panning: false,
    px: 0,
    py: 0
  };
  let cachedLocus = [];
  let locusDirty = true;
  let lastSol = null;
  let lastGearSolve = null;

  const canvas = document.getElementById('cadCanvas');
  const ctx = canvas.getContext('2d');
  let lastCanvasCssW = 0;
  let lastCanvasCssH = 0;

  // =========================================================================
  // 1:1 畫布像素與長寬比自適應同步器 (適配手機、平板與電腦螢幕尺寸)
  // =========================================================================
  function syncCanvasAspect() {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width));
    const cssH = Math.max(1, Math.round(rect.height));
    const dpr = window.devicePixelRatio || 1;
    const bufW = Math.round(cssW * dpr);
    const bufH = Math.round(cssH * dpr);

    if (canvas.width !== bufW || canvas.height !== bufH) {
      canvas.width = bufW;
      canvas.height = bufH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { width: cssW, height: cssH };
  }

  document.getElementById('formPane').addEventListener('wheel', () => {
    if (document.activeElement && document.activeElement.type === 'number' && document.getElementById('formPane').contains(document.activeElement)) {
      document.activeElement.blur();
    }
  }, { passive: true });

  function showToast(msg, isError = false) {
    toast(msg, isError ? 'error' : 'success');
  }


  function mmToUnit(valMm, unit, decMm = 2, decIn = 3) {
    if (unit === 'in') return +(valMm / MM_PER_IN).toFixed(decIn);
    return +valMm.toFixed(decMm);
  }

  function unitToMm(valInput, unit) {
    if (unit === 'in') return valInput * MM_PER_IN;
    return valInput;
  }

  function fmtDual(valMm, primaryUnit) {
    if (primaryUnit === 'in') {
      return `${(valMm / MM_PER_IN).toFixed(3)} in (${valMm.toFixed(1)} mm)`;
    }
    return `${valMm.toFixed(2)} mm`;
  }

  const isSprocket = n => !!n && (n.type === 'sprocket25' || n.type === 'sprocket35');
  // 齒輪：gear10 = 10DP、gear = 20DP（舊存檔相容）、gear32 = 32DP
  const GEAR_NODE_TYPES = ['gear10', 'gear', 'gear32', 'pulley', 'sprocket25', 'sprocket35'];
  const isGearType = n => !!n && (n.type === 'gear' || n.type === 'gear10' || n.type === 'gear32');
  const gearDP = n => (n.type === 'gear10' ? 10 : n.type === 'gear32' ? 32 : 20);
  // 齒輪比頁標題標籤：列出實際用到的規格
  function ratioSpecText() {
    const set = [];
    const add = x => { if (!set.includes(x)) set.push(x); };
    state.gearNodes.forEach(n => { if (isGearType(n)) add(gearDP(n) + 'DP'); else if (isSprocket(n)) add(n.type === 'sprocket35' ? '#35' : '#25'); else add('HTD-5M'); });
    return set.join(' · ') || 'HTD-5M';
  }
  function getPitchRadius(teeth) {
    return (teeth * PITCH) / (2 * Math.PI);
  }
  // 齒輪比頁每種物件的節圓半徑（mm）：齒輪 PD = N ÷ DP（英吋）；鏈輪 PD = p ÷ sin(π/N)；皮帶輪 HTD-5M
  function nodeR(n) {
    if (isGearType(n)) return (n.teeth * 25.4) / gearDP(n) / 2;
    if (isSprocket(n)) return (n.type === 'sprocket35' ? 9.525 : 6.35) / Math.sin(Math.PI / n.teeth) / 2;
    return getPitchRadius(n.teeth);
  }

  // =========================================================================
  // 模式三：齒輪比與傳動拓撲計算引擎
  // =========================================================================
  function arrangeGearNodesInOrder() {
    let curX = 0;
    const gap = 22;
    const radii = state.gearNodes.map(n => nodeR(n));
    const totalW = radii.reduce((acc, r, idx) => acc + r * 2 + (idx > 0 ? gap : 0), 0);
    curX = -totalW / 2;

    state.gearNodes.forEach((n, idx) => {
      const r = radii[idx];
      n.x = +(curX + r).toFixed(2);
      n.y = 0;
      n.phase = 0;
      curX += r * 2 + gap;
    });
  }

  function snapTwoGearsToMesh(idxFixed, idxMoving) {
    const g1 = state.gearNodes[idxFixed];
    const g2 = state.gearNodes[idxMoving];
    if (!g1 || !g2) return;

    const r1 = nodeR(g1);
    const r2 = nodeR(g2);
    const targetDist = r1 + r2;

    const oldX = g2.x, oldY = g2.y;
    const coaxialPeers = state.gearNodes.filter((n, i) => i !== idxMoving && i !== idxFixed && Math.hypot(n.x - oldX, n.y - oldY) < 1.0);

    let dx = g2.x - g1.x;
    let dy = g2.y - g1.y;
    let ang = Math.atan2(dy, dx);
    if (Math.hypot(dx, dy) < 1e-3) ang = 0;

    g2.x = +(g1.x + targetDist * Math.cos(ang)).toFixed(2);
    g2.y = +(g1.y + targetDist * Math.sin(ang)).toFixed(2);

    g2.phase = Math.PI + ang - (g1.teeth / g2.teeth) * (ang - (g1.phase || 0)) + Math.PI / g2.teeth;

    coaxialPeers.forEach(peer => {
      peer.x = g2.x;
      peer.y = g2.y;
    });
  }

  // 建立兩個物件之間的傳動（畫布拉線與卡片上的「連接到」共用）；回傳是否成功
  function linkGearNodes(srcIdx, dstIdx) {
    const nA = state.gearNodes[srcIdx], nB = state.gearNodes[dstIdx];
    if (!nA || !nB || srcIdx === dstIdx) return false;
    if (isGearType(nA) && isGearType(nB) && gearDP(nA) !== gearDP(nB)) { showToast(t('toastDpMismatch'), true); return false; }
    if (nA.type !== nB.type) { showToast(t('errPulleyGearLink'), true); return false; }
    state.gearLinks = state.gearLinks.filter(
      lk => !((lk.a === srcIdx && lk.b === dstIdx) || (lk.a === dstIdx && lk.b === srcIdx))
    );
    if (Math.hypot(nA.x - nB.x, nA.y - nB.y) < 1.0) nB.x += nodeR(nA) + nodeR(nB) + 15;
    if (nA.type === 'pulley') {
      state.gearLinks.push({ a: srcIdx, b: dstIdx, kind: 'belt' });
      showToast(t('toastBeltLinked'));
    } else if (isSprocket(nA)) {
      state.gearLinks.push({ a: srcIdx, b: dstIdx, kind: 'chain' });
      showToast(t('toastChainLinked'));
    } else {
      state.gearLinks.push({ a: srcIdx, b: dstIdx, kind: 'mesh' });
      if (nB.locked && !nA.locked) snapTwoGearsToMesh(dstIdx, srcIdx);
      else if (!nB.locked) snapTwoGearsToMesh(srcIdx, dstIdx);
      showToast(t('toastGearMeshed'));
    }
    return true;
  }

  function solveGearRatioSystem() {
    const n = state.gearNodes.length;
    const inputIdx = state.gearNodes.findIndex(it => it.role === 'input');
    const outputIdx = state.gearNodes.findIndex(it => it.role === 'output');

    if (inputIdx === -1 || outputIdx === -1 || inputIdx === outputIdx) {
      return { valid: false, reason: 'no_in_out', inputIdx, outputIdx };
    }

    const adj = Array.from({ length: n }, () => []);

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (Math.hypot(state.gearNodes[i].x - state.gearNodes[j].x, state.gearNodes[i].y - state.gearNodes[j].y) < 1.0) {
          adj[i].push({ to: j, speedMult: 1.0, dirMult: 1, kind: 'coaxial' });
          adj[j].push({ to: i, speedMult: 1.0, dirMult: 1, kind: 'coaxial' });
        }
      }
    }

    // 連線種類和物件不合（例如兩個不同 DP 的齒輪咬合、齒輪接皮帶）就不算出齒輪比
    const badLink = state.gearLinks.find(lk => {
      const A = state.gearNodes[lk.a], B = state.gearNodes[lk.b];
      if (!A || !B) return false;
      if (lk.kind === 'mesh') return !(isGearType(A) && isGearType(B) && gearDP(A) === gearDP(B));
      if (lk.kind === 'belt') return !(A.type === 'pulley' && B.type === 'pulley');
      if (lk.kind === 'chain') return !(isSprocket(A) && A.type === B.type);
      return false;
    });
    if (badLink) return { valid: false, reason: 'badLink', inputIdx, outputIdx };
    state.gearLinks.forEach(lk => {
      if (lk.a < 0 || lk.a >= n || lk.b < 0 || lk.b >= n) return;
      const na = state.gearNodes[lk.a];
      const nb = state.gearNodes[lk.b];
      const dir = lk.kind === 'mesh' ? -1 : 1;
      adj[lk.a].push({ to: lk.b, speedMult: na.teeth / nb.teeth, dirMult: dir, kind: lk.kind });
      adj[lk.b].push({ to: lk.a, speedMult: nb.teeth / na.teeth, dirMult: dir, kind: lk.kind });
    });

    // 先檢查迴路是否矛盾：整個連通區塊傳一次轉速，同一個物件從兩條路得到不同轉速或方向就是卡死的機構
    {
      const sp = new Array(n).fill(null);
      sp[inputIdx] = { s: 1, d: 1 };
      const q = [inputIdx];
      while (q.length) {
        const c = q.shift();
        for (const e of adj[c]) {
          const want = { s: sp[c].s * e.speedMult, d: sp[c].d * e.dirMult };
          if (!sp[e.to]) { sp[e.to] = want; q.push(e.to); continue; }
          if (Math.abs(sp[e.to].s - want.s) > 1e-6 * Math.max(1, want.s) || sp[e.to].d !== want.d) {
            return { valid: false, reason: 'conflict', inputIdx, outputIdx, at: e.to };
          }
        }
      }
    }

    const visited = new Array(n).fill(false);
    const queue = [{ idx: inputIdx, speed: 1.0, dir: 1, stages: [getGearStageLabel(state.gearNodes[inputIdx], inputIdx)] }];
    visited[inputIdx] = true;

    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur.idx === outputIdx) {
        const totalReduction = 1.0 / cur.speed;
        return {
          valid: true,
          inputIdx,
          outputIdx,
          outputSpeed: cur.speed,
          reductionRatio: totalReduction,
          dir: cur.dir,
          pathStr: cur.stages.join(' ➔ ')
        };
      }
      for (const edge of adj[cur.idx]) {
        if (!visited[edge.to]) {
          visited[edge.to] = true;
          const nextNode = state.gearNodes[edge.to];
          const sym = edge.kind === 'coaxial'
            ? (state.lang === 'en' ? ' ==[Coaxial]== ' : ' ==[共軸]== ')
            : (edge.kind === 'mesh' ? ' ⚙ ' : (edge.kind === 'chain' ? '  chain  ' : '  belt  '));
          queue.push({
            idx: edge.to,
            speed: cur.speed * edge.speedMult,
            dir: cur.dir * edge.dirMult,
            stages: [...cur.stages, `${sym}${getGearStageLabel(nextNode, edge.to)}`]
          });
        }
      }
    }

    return { valid: false, reason: 'unconnected', inputIdx, outputIdx };
  }

  // =========================================================================
  // 模式一 & 二：皮帶幾何解算器
  // =========================================================================
  function solveZeroIdlerCenterDist(inTeeth, outTeeth, targetLen) {
    const r1 = getPitchRadius(inTeeth);
    const r2 = getPitchRadius(outTeeth);
    const dr = Math.abs(r1 - r2);
    const minC = dr + 0.05;
    const minPossibleLen = Math.PI * (r1 + r2) + Math.PI * dr;
    if (targetLen <= minPossibleLen + 0.1) return null;

    let C = Math.max(minC + 1, (targetLen - Math.PI * (r1 + r2)) / 2);
    for (let i = 0; i < 12; i++) {
      const sq = Math.sqrt(Math.max(1e-9, C * C - dr * dr));
      const L = 2 * sq + Math.PI * (r1 + r2) + 2 * dr * Math.asin(Math.min(1, dr / C));
      const err = L - targetLen;
      if (Math.abs(err) < 1e-6) break;
      const dL = (2 * sq) / C;
      C = Math.max(minC, C - err / dL);
    }
    return C;
  }

  function updateXYForZeroIdlers(constraintAxis = null) {
    if (state.idlers.length !== 0) return true;
    const C = solveZeroIdlerCenterDist(state.inTeeth, state.outTeeth, state.targetLen);
    if (C === null) return false;

    if (constraintAxis === 'x') {
      const signY = state.dy < 0 ? -1 : 1;
      if (Math.abs(state.dx) >= C) {
        state.dx = (state.dx < 0 ? -1 : 1) * C;
        state.dy = 0;
      } else {
        state.dy = signY * Math.sqrt(Math.max(0, C * C - state.dx * state.dx));
      }
    } else if (constraintAxis === 'y') {
      const signX = state.dx < 0 ? -1 : 1;
      if (Math.abs(state.dy) >= C) {
        state.dy = (state.dy < 0 ? -1 : 1) * C;
        state.dx = 0;
      } else {
        state.dx = signX * Math.sqrt(Math.max(0, C * C - state.dy * state.dy));
      }
    } else {
      let ang = Math.atan2(state.dy, state.dx);
      if (Math.hypot(state.dx, state.dy) < 1e-4) ang = Math.atan2(125, 75);
      state.dx = C * Math.cos(ang);
      state.dy = C * Math.sin(ang);
    }

    const dxInput = document.getElementById('pulleyDx');
    const dyInput = document.getElementById('pulleyDy');
    if (document.activeElement !== dxInput) {
      dxInput.value = mmToUnit(state.dx, state.units.dx);
    }
    if (document.activeElement !== dyInput) {
      dyInput.value = mmToUnit(state.dy, state.units.dy);
    }
    return true;
  }

  function getTangent(c1, c2) {
    const dx = c2.x - c1.x, dy = c2.y - c1.y;
    const D = Math.hypot(dx, dy);
    const dr = c1.s * c1.r - c2.s * c2.r;
    if (D < 1e-5 || Math.abs(dr) >= D) return null;

    const alpha = Math.atan2(dy, dx) + Math.acos(Math.max(-1, Math.min(1, dr / D)));
    const nx = Math.cos(alpha), ny = Math.sin(alpha);
    const t1x = c1.x + c1.s * c1.r * nx, t1y = c1.y + c1.s * c1.r * ny;
    const t2x = c2.x + c2.s * c2.r * nx, t2y = c2.y + c2.s * c2.r * ny;
    return {
      t1x, t1y, t2x, t2y, nx, ny,
      a1: Math.atan2(t1y - c1.y, t1x - c1.x),
      a2: Math.atan2(t2y - c2.y, t2x - c2.x),
      len: Math.sqrt(Math.max(0, D * D - dr * dr))
    };
  }

  function solveBelt(customIdlers) {
    const rIn = getPitchRadius(state.inTeeth);
    const rOut = getPitchRadius(state.outTeeth);
    const pIn = { role: 'in', teeth: state.inTeeth, x: 0, y: 0, r: rIn, drawR: rIn, s: 1 };
    const pOut = { role: 'out', teeth: state.outTeeth, x: state.dx, y: state.dy, r: rOut, drawR: rOut, s: 1 };

    const list = customIdlers || state.idlers;
    const mainD = Math.hypot(state.dx, state.dy) || 1;
    const ux = state.dx / mainD, uy = state.dy / mainD;

    const upper = [], lower = [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const physicalR = it.od / 2;
      // 惰輪在節線上的半徑（Autodesk Inventor 公式）：
      // 壓背面（外壓）Dp = D + 2(H − a − ht)；撐齒面（內撐）Dp = D + 2(a + ht)
      const effInnerR = it.wrap === 'outside' ? (physicalR + BACK_TO_PITCH) : (physicalR + TOOTH_H + PLD);

      const node = {
        role: 'idler', idx: i, od: it.od, x: it.x, y: it.y,
        r: effInnerR,
        drawR: physicalR,
        s: it.wrap === 'inside' ? 1 : -1,
        wrap: it.wrap, span: it.span,
        proj: it.x * ux + it.y * uy
      };
      if (it.span === 'upper') upper.push(node); else lower.push(node);
    }
    upper.sort((a, b) => a.proj - b.proj);
    lower.sort((a, b) => b.proj - a.proj);

    const chain = [pIn, ...upper, pOut, ...lower];
    const n = chain.length;
    const segs = [];
    let totalLen = 0;

    for (let i = 0; i < n; i++) {
      const seg = getTangent(chain[i], chain[(i + 1) % n]);
      if (!seg) return { valid: false, pIn, pOut, chain: [], segs: [], mainD };
      segs.push(seg);
      totalLen += seg.len;
    }

    for (let i = 0; i < n; i++) {
      const w = chain[i];
      const prev = segs[(i - 1 + n) % n], next = segs[i];
      let dAng = w.s === 1 ? (prev.a2 - next.a1) : (next.a1 - prev.a2);
      dAng = ((dAng % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (w.role === 'idler' && dAng > 1.55 * Math.PI) dAng = 0;
      w.angIn = prev.a2;
      w.angOut = next.a1;
      w.wrapAngle = dAng;
      totalLen += w.r * dAng;
    }

    return { valid: true, pIn, pOut, chain, segs, totalLen, mainD };
  }

  function evalLenAt(idx, x, y) {
    const temp = state.idlers.map((it, i) => i === idx ? { ...it, x, y } : it);
    const res = solveBelt(temp);
    return res.valid ? res.totalLen : NaN;
  }

  function snapIdlerToTarget(idx, x0, y0) {
    if (!state.idlers[idx]) return { x: x0, y: y0 };
    let x = x0, y = y0;
    const eps = 0.08, target = state.targetLen;
    for (let k = 0; k < 7; k++) {
      const L0 = evalLenAt(idx, x, y);
      if (isNaN(L0)) break;
      const err = L0 - target;
      if (Math.abs(err) < 0.01) break;
      const Lx = evalLenAt(idx, x + eps, y);
      const Ly = evalLenAt(idx, x, y + eps);
      if (isNaN(Lx) || isNaN(Ly)) break;
      const gx = (Lx - L0) / eps, gy = (Ly - L0) / eps;
      const g2 = gx * gx + gy * gy;
      if (g2 < 1e-6) break;
      let sx = -(err * gx) / g2, sy = -(err * gy) / g2;
      const mag = Math.hypot(sx, sy);
      if (mag > 20) { sx = (sx / mag) * 20; sy = (sy / mag) * 20; }
      x += sx; y += sy;
    }
    return { x, y };
  }

  function rebuildLocusCache() {
    cachedLocus = [];
    locusDirty = false;
    if (state.mode === 3 || !state.showLocus) return;

    if (state.idlers.length === 0) {
      const C = solveZeroIdlerCenterDist(state.inTeeth, state.outTeeth, state.targetLen);
      if (C !== null && C > 0) {
        const steps = 90;
        for (let i = 0; i < steps; i++) {
          const a1 = (i * 2 * Math.PI) / steps;
          const a2 = ((i + 1) * 2 * Math.PI) / steps;
          cachedLocus.push([
            { x: C * Math.cos(a1), y: C * Math.sin(a1) },
            { x: C * Math.cos(a2), y: C * Math.sin(a2) }
          ]);
        }
      }
      return;
    }

    if (state.mode !== 1) return;

    const idx = Math.min(state.activeIdx, state.idlers.length - 1);
    const minX = Math.min(0, state.dx) - 95, maxX = Math.max(0, state.dx) + 95;
    const minY = Math.min(0, state.dy) - 95, maxY = Math.max(0, state.dy) + 95;
    const cols = 34, rows = 28;
    const dx = (maxX - minX) / cols, dy = (maxY - minY) / rows;
    const grid = [];

    for (let r = 0; r <= rows; r++) {
      const row = [];
      const wy = minY + r * dy;
      for (let c = 0; c <= cols; c++) {
        row.push(evalLenAt(idx, minX + c * dx, wy) - state.targetLen);
      }
      grid.push(row);
    }

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v00 = grid[r][c], v10 = grid[r][c + 1], v01 = grid[r + 1][c], v11 = grid[r + 1][c + 1];
        if (isNaN(v00) || isNaN(v10) || isNaN(v01) || isNaN(v11)) continue;
        const pts = [];
        const x0 = minX + c * dx, y0 = minY + r * dy;
        if (v00 * v10 <= 0 && v00 !== v10) pts.push({ x: x0 + (v00 / (v00 - v10)) * dx, y: y0 });
        if (v10 * v11 <= 0 && v10 !== v11) pts.push({ x: x0 + dx, y: y0 + (v10 / (v10 - v11)) * dy });
        if (v01 * v11 <= 0 && v01 !== v11) pts.push({ x: x0 + (v01 / (v01 - v11)) * dx, y: y0 + dy });
        if (v00 * v01 <= 0 && v00 !== v01) pts.push({ x: x0, y: y0 + (v00 / (v00 - v01)) * dy });
        if (pts.length >= 2) cachedLocus.push([pts[0], pts[1]]);
      }
    }
  }

  // =========================================================================
  // UI 同步與 DOM 渲染
  // =========================================================================
  function applyLanguageStaticText() {
    document.title = t('pageDocTitle');
    document.documentElement.lang = state.lang === 'en' ? 'en' : 'zh-Hant';
    const setText = (id, key) => { const el = document.getElementById(id); if (el) el.textContent = t(key); };
    setText('skipLink', 'skipLink');
    setText('brandSub', 'brandSub');
    setText('langLabel', 'langLabel');
    setText('expNote', 'camExperimentalNote');
    setText('navMode4Exp', 'badgeExperimental');
    setText('camCard1Exp', 'badgeExperimental');
    document.getElementById('cadCanvas').setAttribute('aria-label', t('canvasAria'));
    document.getElementById('btnCloseCtx').setAttribute('aria-label', t('closeCtxAria'));
    document.getElementById('btnUndo').setAttribute('aria-label', t('undoAria'));
    document.getElementById('btnRedo').setAttribute('aria-label', t('redoAria'));
    document.querySelectorAll('.unit-select').forEach(el => el.setAttribute('aria-label', t('unitAria')));
    syncThemeButton();
    syncShellLabels();

    document.getElementById('navSectionModeLabel').textContent = t('navSectionMode');
    document.getElementById('navMode1Text').textContent = t('navMode1');
    document.getElementById('navMode2Text').textContent = t('navMode2');
    document.getElementById('navMode3Text').textContent = t('navMode3');
    document.getElementById('navMode4Text').textContent = t('navMode4');
    document.getElementById('navMode5Text').textContent = t('navMode5');
    document.getElementById('navMode4SubText').textContent = t('navMode4Sub');
    document.getElementById('btnCopyAllText').textContent = t('copyReport');
    document.getElementById('btnPasteCodeText').textContent = t('topPasteCode');
    [['navHomeText', 'navHome'], ['navMode10Text', 'navMode10'], ['navChainText', 'navChain'], ['navMode6Text', 'navMode6'], ['navMode7Text', 'navMode7'], ['navMode8Text', 'navMode8'], ['navMode9Text', 'navMode9']]
      .forEach(([id, k]) => { const el = document.getElementById(id); if (el) el.textContent = t(k); });
    document.querySelectorAll('[data-nav-beta]').forEach(el => { el.textContent = t('navBeta'); });
    // 側欄收起時只剩圖示：用 title 顯示名稱；只有圖示的按鈕也補上 title
    document.querySelectorAll('.nav-link').forEach(el => { el.title = el.textContent.replace(/\s+/g, ' ').trim(); });
    document.querySelectorAll('button[aria-label]').forEach(el => { if (!el.textContent.trim()) el.title = el.getAttribute('aria-label'); });

    document.getElementById('statLabel1').textContent = t('stat1');
    document.getElementById('statLabel2').textContent = t('stat2');
    document.getElementById('statLabel3').textContent = t('stat3');
    document.getElementById('statLabel4').textContent = t('stat4');

    document.getElementById('card1Title').textContent = t('card1Title');
    document.getElementById('lblInTeeth').textContent = t('inTeeth');
    document.getElementById('lblOutTeeth').textContent = t('outTeeth');
    document.getElementById('unitInTeeth').textContent = t('unitTeeth');
    document.getElementById('unitOutTeeth').textContent = t('unitTeeth');

    document.getElementById('card2Title').textContent = t('card2Title');
    document.getElementById('lblBeltLength').textContent = t('beltLength');
    document.getElementById('lblBeltTeeth').textContent = t('beltTeeth');
    document.getElementById('unitBeltTeeth').textContent = t('unitTeeth');
    document.getElementById('lblLocusText').textContent = t('showLocus');

    document.getElementById('lblDefaultOd').textContent = t('defaultOd');
    document.getElementById('lblIdlerCount').textContent = t('idlerCount');
    document.getElementById('optIdler0').textContent = t('opt0');
    document.getElementById('optIdler1').textContent = t('opt1');
    document.getElementById('optIdler2').textContent = t('opt2');
    document.getElementById('optIdler3').textContent = t('opt3');
    document.getElementById('optIdler4').textContent = t('opt4');

    document.getElementById('btnUndo').title = t('undoTip');
    document.getElementById('btnRedo').title = t('redoTip');
    document.getElementById('btnResetView').textContent = t('resetView');
    document.getElementById('btnPreset').textContent = t('loadPreset');
    document.getElementById('btnRatioPng').textContent = t('mbExportPng');
    document.getElementById('btnShareCodeText').textContent = t('mbCopyCode');

    document.getElementById('legPulley').textContent = t('legPulley');
    document.getElementById('legIdler').textContent = t('legIdler');
    document.getElementById('legBelt').textContent = t('legBelt');
    document.getElementById('legLocus').textContent = t('legLocus');

    document.getElementById('gearCard1Title').textContent = t('gearCard1Title');
    document.getElementById('gearCard1Tag').textContent = t('gearCard1Tag');
    document.getElementById('btnGearAddGear').textContent = t('gearAddGear');
    document.getElementById('btnGearAddPulley').textContent = t('gearAddPulley');
    document.getElementById('btnGearAddSprocket').textContent = t('gearAddSprocket');
    document.getElementById('btnArrangeGears').textContent = t('btnArrangeGears');
    document.getElementById('btnClearGearLinks').textContent = t('btnClearGearLinks');
    document.getElementById('gearCard2Title').textContent = t('gearCard2Title');
    document.getElementById('gearCard3Title').textContent = t('gearCard3Title');
    document.getElementById('gearChainHelp').textContent = t('gearChainHelp');
    document.getElementById('btnChainAutoConnect').textContent = t('chainAutoConnect');
    document.getElementById('btnChainAutoConnect').title = t('chainAutoConnectHint');

    document.getElementById('lblCtxName').textContent = t('ctxNameLabel');
    document.getElementById('ctxNameInput').placeholder = t('gearNamePlaceholder');
    document.getElementById('lblCtxRole').textContent = t('ctxRoleLabel');
    document.getElementById('optRoleNone').textContent = t('optRoleNone');
    document.getElementById('optRoleInput').textContent = t('optRoleInput');
    document.getElementById('optRoleOutput').textContent = t('optRoleOutput');
    document.getElementById('btnCtxDisconnect').textContent = t('btnCtxDisconnect');

    document.getElementById('ratioBoxHeader').textContent = t('ratioBoxHeader');
    document.getElementById('ratioGuideTitle').textContent = t('ratioGuideTitle');
    document.getElementById('ratioGuideList').innerHTML = t('ratioGuideHTML');

    // 模式四語系綁定
    document.getElementById('camCard1Title').textContent = t('camCard1Title');
    document.getElementById('camResUnit').textContent = t('camResUnit');
    document.getElementById('lblCamOuterPx').textContent = t('lblCamOuterPx');
    document.getElementById('lblCamFpsReadout').textContent = t('lblCamFpsReadout');
    document.getElementById('lblCamDbBoost').textContent = t('lblCamDbBoost');
    document.getElementById('lblCamSysAcc').textContent = t('lblCamSysAcc');
    document.getElementById('btnCamCaptureVerify').textContent = t('btnCamCaptureVerify');
    document.getElementById('btnHudCamCapture').textContent = t('btnHudCamCapture');
    document.getElementById('camCard2Title').textContent = t('camCard2Title');
    document.getElementById('lblCamDeviceSelect').textContent = t('lblCamDeviceSelect');
    const optAuto = document.getElementById('optCamAuto');
    if (optAuto) optAuto.textContent = t('optCamAuto');
    document.getElementById('btnCamSwitchFacing').textContent = t('btnCamSwitchFacing');
    document.getElementById('btnHudCamFlip').textContent = t('btnCamSwitchFacing');
    document.getElementById('btnCamUploadImg').textContent = t('btnCamUploadImg');
    document.getElementById('lblSimTeeth').textContent = t('lblSimTeeth');
    document.getElementById('unitSimTeeth').textContent = t('unitTeeth');
    document.getElementById('camCard3Title').textContent = t('camCard3Title');
    document.getElementById('camAlgoBadge').textContent = t('camAlgoBadge');
    document.getElementById('lblCamRoiMode').textContent = t('lblCamRoiMode');
    document.getElementById('optRoiAuto').textContent = t('optRoiAuto');
    document.getElementById('optRoiGuide').textContent = t('optRoiGuide');
    document.getElementById('lblCamPolarity').textContent = t('lblCamPolarity');
    document.getElementById('optPolAuto').textContent = t('optPolAuto');
    document.getElementById('optPolDark').textContent = t('optPolDark');
    document.getElementById('optPolLight').textContent = t('optPolLight');
    document.getElementById('lblCamThresh').textContent = t('lblCamThresh');
    document.getElementById('lblCamProminence').textContent = t('lblCamProminence');
    document.getElementById('camCard4Title').textContent = t('camCard4Title');
    document.getElementById('lblDbAccProgress').textContent = t('lblDbAccProgress');
    document.getElementById('btnCamClearDb').textContent = t('btnCamClearDb');
    syncVerifyPopupLanguage();
  }

  function syncInputsFromState() {
    document.getElementById('inTeeth').value = state.inTeeth;
    document.getElementById('outTeeth').value = state.outTeeth;

    document.getElementById('unitDx').value = state.units.dx;
    document.getElementById('pulleyDx').step = state.units.dx === 'in' ? '0.05' : '0.5';
    document.getElementById('pulleyDx').value = mmToUnit(state.dx, state.units.dx);

    document.getElementById('unitDy').value = state.units.dy;
    document.getElementById('pulleyDy').step = state.units.dy === 'in' ? '0.05' : '0.5';
    document.getElementById('pulleyDy').value = mmToUnit(state.dy, state.units.dy);

    document.getElementById('unitBeltLen').value = state.units.beltLen;
    document.getElementById('beltLength').step = state.units.beltLen === 'in' ? '0.2' : '5';
    document.getElementById('beltLength').value = mmToUnit(state.targetLen, state.units.beltLen);
    document.getElementById('beltTeeth').value = +(state.targetLen / PITCH).toFixed(1);

    document.getElementById('unitDefaultOd').value = state.units.defaultOd;
    document.getElementById('defaultOd').step = state.units.defaultOd === 'in' ? '0.05' : '0.5';
    document.getElementById('defaultOd').value = mmToUnit(state.defaultOd, state.units.defaultOd);

    document.getElementById('idlerCount').value = String(state.idlers.length);
    document.getElementById('chkSnap').checked = state.snap;
    document.getElementById('chkLocus').checked = state.showLocus;
  }

  function syncModeAndZeroIdlerUI() {
    const isMode3 = state.mode === 3;
    const isMode4 = state.mode === 4;
    const isMode5 = state.mode === 5;
    const isBeltMode = state.mode === 1 || state.mode === 2;

    document.getElementById('beltSummaryStrip').style.display = isBeltMode ? 'grid' : 'none';
    document.getElementById('beltFormGroup').style.display = isBeltMode ? 'flex' : 'none';
    document.getElementById('gearFormGroup').style.display = isMode3 ? 'flex' : 'none';
    document.getElementById('cameraFormGroup').style.display = isMode4 ? 'flex' : 'none';
    document.getElementById('beltHudBottom').style.display = isBeltMode ? 'flex' : 'none';
    document.getElementById('ratioHudBox').style.display = isMode3 ? 'block' : 'none';
    document.getElementById('canvasHudHint').style.display = isBeltMode ? 'inline' : 'none';
    document.getElementById('canvasHudRow').classList.toggle('mode3-active', isMode3 || isMode4);

    if (!isMode4) {
      const vp = document.getElementById('camVerifyPopup');
      if (vp) vp.style.display = 'none';
    }

    // 切換左上角 CAD 工具列與相機快捷列
    document.getElementById('btnUndo').style.display = isMode4 ? 'none' : 'inline-flex';
    document.getElementById('btnRedo').style.display = isMode4 ? 'none' : 'inline-flex';
    document.getElementById('hudCadDivider').style.display = isMode4 ? 'none' : 'inline-block';
    document.getElementById('btnResetView').style.display = isMode4 ? 'none' : 'inline-flex';
    document.getElementById('btnPreset').style.display = isMode4 ? 'none' : 'inline-flex';
    document.getElementById('btnRatioPng').style.display = state.mode === 3 ? 'inline-flex' : 'none';
    document.getElementById('camHudQuickBar').style.display = isMode4 ? 'flex' : 'none';

    const specBadge = document.getElementById('topbarSpecBadge');
    if (specBadge) {
      specBadge.style.display = state.mode === 0 || state.mode === 10 ? 'none' : '';
      specBadge.textContent = isMode4 ? t('badgeExperimental')
        : (isMode5 && multiFamily === 'chain' ? 'ANSI #25 / #35' : (CALC_MODES[state.mode] ? 'FRC' : (state.mode === 3 ? ratioSpecText() : 'HTD-5M (Pitch 5mm)')));
      specBadge.className = isMode4 ? 'badge badge--warning' : 'tag';
    }

    if (!isMode3) {
      hideNodeContextMenu();
    } else if (view.ctxTargetGearIdx >= 0 && state.gearNodes[view.ctxTargetGearIdx]) {
      const node = state.gearNodes[view.ctxTargetGearIdx];
      document.getElementById('ctxPopupTitle').textContent = getGearContextTitle(node, view.ctxTargetGearIdx);
    }

    const isZero = state.idlers.length === 0;
    const showBeltPanel = (state.mode === 1) || isZero;
    document.getElementById('mode1Panel').style.display = showBeltPanel ? 'block' : 'none';

    const chainNow = isMode5 && multiFamily === 'chain';
    document.getElementById('topbarModeDesc').textContent = chainNow ? t('descChain') : t('descMode' + state.mode);
    if (chainNow) {
      document.getElementById('topbarModeTitle').textContent = t('topbarChain');
    } else if (state.mode === 0) {
      document.getElementById('topbarModeTitle').textContent = t('topbarMode0');
    } else if (state.mode === 10) {
      document.getElementById('topbarModeTitle').textContent = t('topbarMode10');
    } else if (CALC_MODES[state.mode]) {
      document.getElementById('topbarModeTitle').textContent = t('topbarMode' + state.mode);
    } else if (isMode5) {
      document.getElementById('topbarModeTitle').textContent = t('topbarMode5');
    } else if (isMode3) {
      document.getElementById('topbarModeTitle').textContent = t('topbarMode3');
    } else if (isMode4) {
      document.getElementById('topbarModeTitle').textContent = t('topbarMode4');
    } else if (isZero) {
      document.getElementById('topbarModeTitle').textContent =
        state.mode === 1 ? t('topbarZero1') : t('topbarZero2');
    } else {
      document.getElementById('topbarModeTitle').textContent =
        state.mode === 1 ? t('topbarMode1') : t('topbarMode2');
    }

    document.getElementById('idlerCardTitle').textContent =
      showBeltPanel ? t('card3Title3') : t('card3Title2');

    document.getElementById('beltPanelBadge').textContent = isZero ? t('badgeZeroIdler') : t('badgeMode1');
    document.getElementById('lblPulleyDx').textContent = isZero ? t('pulleyDxOut') : t('pulleyDx');
    document.getElementById('lblPulleyDy').textContent = isZero ? t('pulleyDyOut') : t('pulleyDy');
    document.getElementById('pulleyCardTag').textContent = isZero ? t('tagAutoSolveXY') : t('tagCoordRule');
    document.getElementById('lblSnapText').textContent = isZero ? t('snapZero') : t('snapIdler');
    document.getElementById('btnSnapNowText').textContent = isZero ? t('btnSnapZero') : t('btnSnapIdler');
    document.getElementById('idlerCardHint').textContent = isZero ? t('hintDragOutPulley') : t('hintDragIdler');
    document.getElementById('canvasHudHint').textContent = isZero ? t('hudHintZero') : t('hudHintIdler');
  }

  // 物件卡片：跟皮帶頁一樣，平常收成一行摘要，點一下展開；可固定（鎖住就不能在畫布上拖）
  let gearExpanded = -1, gearAllOpen = false;
  const LOCK_SVG = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  const UNLOCK_SVG = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>';
  const gearFamily = n => (isGearType(n) ? 'gear' : isSprocket(n) ? 'sprocket' : 'pulley');
  function gearTypeName(node) {
    if (isGearType(node)) return `${gearDP(node)}DP ${t('ratioGearShort')}`;
    if (isSprocket(node)) return t(node.type === 'sprocket35' ? 'typeSprocket35' : 'typeSprocket25');
    return t('mbLegendPulley');
  }
  function gearSummary(node) {
    const role = node.role === 'input' ? ' · ' + t('roleInputTag') : node.role === 'output' ? ' · ' + t('roleOutputTag') : '';
    return `${gearTypeName(node)} ${node.teeth}T${role}`;
  }
  const chevron = '<svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-chevron-down.svg#icon-chevron-down"></use></svg>';
  function renderGearItemCards() {
    const box = document.getElementById('gearItemList');
    const allBtn = document.getElementById('btnGearExpandAll');
    if (allBtn) allBtn.textContent = t(gearAllOpen ? 'mbCollapseAll' : 'mbExpandAll');
    box.innerHTML = state.gearNodes.map((node, i) => {
      const open = gearAllOpen || gearExpanded === i;
      const name = (node.name || '').trim();
      const fam = gearFamily(node);
      // 類型只有三種；齒輪多一格選 DP、鏈輪多一格選鏈號。兩個下拉的值都是完整型別，共用同一套處理
      const famVal = { pulley: 'pulley', gear: fam === 'gear' ? node.type : 'gear', sprocket: fam === 'sprocket' ? node.type : 'sprocket25' };
      const sizeOpts = fam === 'gear' ? [['gear10', '10 DP'], ['gear', '20 DP'], ['gear32', '32 DP']]
        : fam === 'sprocket' ? [['sprocket25', '#25'], ['sprocket35', '#35']] : null;
      return `
        <div class="mb-wheel${i === gearExpanded ? ' is-selected' : ''}${open ? '' : ' is-collapsed'}" data-gidx="${i}">
          <div class="mb-wheel-head">
            <button type="button" class="mb-wheel-toggle" data-gact="toggle" data-gidx="${i}" aria-expanded="${open}" aria-controls="gearBody_${i}">
              <span class="mb-wheel-num" aria-hidden="true">${i + 1}</span>
              <span class="mb-wheel-name">${escapeHtml(name || t('gearObjTitle') + ' ' + (i + 1))}</span>
              <span class="mb-wheel-sum num gear-card-title-text" data-gidx="${i}">${escapeHtml(gearSummary(node))}</span>
              <svg class="mb-wheel-chev" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
            </button>
            <span class="mb-wheel-tools">
              <button type="button" class="icon-button mb-lock${node.locked ? ' is-locked' : ''}" data-gact="lock" data-gidx="${i}" aria-pressed="${!!node.locked}" aria-label="${escapeHtml(t(node.locked ? 'gearUnlockAria' : 'gearLockAria').replace('{n}', i + 1))}" title="${escapeHtml(t(node.locked ? 'mbUnlock' : 'gearLock'))}">${node.locked ? LOCK_SVG : UNLOCK_SVG}</button>
              <button type="button" class="icon-button" data-gact="remove" data-gidx="${i}" aria-label="${escapeHtml(t('gearRemoveAria').replace('{n}', i + 1))}" title="${escapeHtml(t('gearRemoveAria').replace('{n}', i + 1))}" ${state.gearNodes.length <= 1 ? 'disabled' : ''}><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-close.svg#icon-close"></use></svg></button>
            </span>
          </div>
          <div class="mb-wheel-body" id="gearBody_${i}" ${open ? '' : 'hidden'}>
            <div class="field">
              <label class="field-label" for="gearName_${i}">${t('gearNameLabel')}</label>
              <div class="input-wrap">
                <input type="text" id="gearName_${i}" class="gear-name-inp" data-gidx="${i}" value="${escapeHtml(node.name || '')}" placeholder="${escapeHtml(t('gearNamePlaceholder'))}" maxlength="28" />
              </div>
            </div>
            <div class="form-grid form-grid--2">
              <div class="field">
                <label class="field-label" for="gearType_${i}">${t('gearTypeLabel')}</label>
                <div class="select-wrap"><select id="gearType_${i}" class="gear-type-sel" data-gidx="${i}">
                  <option value="${famVal.pulley}" ${fam === 'pulley' ? 'selected' : ''}>${escapeHtml(t('mbLegendPulley'))}</option>
                  <option value="${famVal.gear}" ${fam === 'gear' ? 'selected' : ''}>${escapeHtml(t('ratioGearShort'))}</option>
                  <option value="${famVal.sprocket}" ${fam === 'sprocket' ? 'selected' : ''}>${escapeHtml(t('mbLegendPulley_chain'))}</option>
                </select>${chevron}</div>
              </div>
              ${sizeOpts ? `<div class="field">
                <label class="field-label" for="gearSize_${i}">${t(fam === 'gear' ? 'gearDpLabel' : 'gearChainSizeLabel')}</label>
                <div class="select-wrap"><select id="gearSize_${i}" class="gear-type-sel" data-gidx="${i}">
                  ${sizeOpts.map(([v, l]) => `<option value="${v}" ${node.type === v ? 'selected' : ''}>${l}</option>`).join('')}
                </select>${chevron}</div>
              </div>` : `<div class="field"><span class="field-label">${t('gearPitchLabel')}</span><p class="mb-note">HTD-5M</p></div>`}
              <div class="field">
                <label class="field-label" for="gearTeeth_${i}">${t('gearTeethLabel')}</label>
                <div class="input-wrap">
                  <input type="number" id="gearTeeth_${i}" class="gear-teeth-inp" data-gidx="${i}" value="${node.teeth}" min="8" max="200" step="1" />
                  <span class="unit-addon">${t('unitTeeth')}</span>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="gearRole_${i}">${t('gearRoleLabel')}</label>
                <div class="select-wrap"><select id="gearRole_${i}" class="gear-role-sel" data-gidx="${i}">
                  <option value="none" ${node.role === 'none' ? 'selected' : ''}>${t('roleNoneTag')}</option>
                  <option value="input" ${node.role === 'input' ? 'selected' : ''}>${t('roleInputTag')}</option>
                  <option value="output" ${node.role === 'output' ? 'selected' : ''}>${t('roleOutputTag')}</option>
                </select>${chevron}</div>
              </div>
            </div>
            <p class="mb-note num">PD ${(nodeR(node) * 2).toFixed(2)} mm</p>
          </div>
        </div>`;
    }).join('');
    renderGearChain();
  }

  // ---------------------------------------------------------------
  // 連接順序列表：從輸入開始一路排下去；每兩個相鄰物件之間選連接方式。
  // 拖曳（或上下按鈕）改順序、改連接方式後，會重建傳動連線並重新排位置。
  // ---------------------------------------------------------------
  const CHAIN_KINDS = ['mesh', 'belt', 'chain', 'coax', 'none'];
  const isCoax = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1.0;
  function linkKindBetween(i, j) {
    const A = state.gearNodes[i], B = state.gearNodes[j];
    if (!A || !B) return 'none';
    const lk = state.gearLinks.find(l => (l.a === i && l.b === j) || (l.a === j && l.b === i));
    if (lk) return lk.kind;
    return isCoax(A, B) ? 'coax' : 'none';
  }
  // 目前的連線 → 列表順序：從輸入（沒有就從 #1）沿著連線走，走不到的接在後面
  function deriveGearChain() {
    const n = state.gearNodes.length;
    const start = Math.max(0, state.gearNodes.findIndex(x => x.role === 'input'));
    const order = [], seen = new Set();
    const neighbors = i => {
      const out = [];
      state.gearLinks.forEach(l => { if (l.a === i) out.push(l.b); else if (l.b === i) out.push(l.a); });
      state.gearNodes.forEach((o, j) => { if (j !== i && isCoax(o, state.gearNodes[i])) out.push(j); });
      return out;
    };
    const walk = i => {
      order.push(i); seen.add(i);
      neighbors(i).forEach(j => { if (!seen.has(j)) walk(j); });
    };
    walk(start);
    for (let i = 0; i < n; i++) if (!seen.has(i)) walk(i);
    const kinds = order.slice(1).map((j, k) => linkKindBetween(order[k], j));
    const represented = kinds.filter(k => k === 'mesh' || k === 'belt' || k === 'chain').length;
    return { order, kinds, branched: state.gearLinks.length > represented };
  }
  let gearChain = null, chainDrag = null;
  function chainIssues(order, kinds) {
    const N = state.gearNodes, out = [];
    const lbl = i => `#${i + 1}`;
    const f = (key, a, b, extra = {}) => Object.entries({ a: lbl(a), b: lbl(b), ...extra }).reduce((str, [k, v]) => str.split('{' + k + '}').join(v), t(key));
    kinds.forEach((k, idx) => {
      const a = order[idx], b = order[idx + 1], A = N[a], B = N[b];
      if (k === 'mesh') {
        if (!isGearType(A) || !isGearType(B)) out.push({ at: idx, text: f('chainErrMeshType', a, b) });
        else if (gearDP(A) !== gearDP(B)) out.push({ at: idx, text: f('chainErrDp', a, b, { da: gearDP(A), db: gearDP(B) }) });
      } else if (k === 'belt') {
        if (A.type !== 'pulley' || B.type !== 'pulley') out.push({ at: idx, text: f('chainErrBelt', a, b) });
      } else if (k === 'chain') {
        if (!isSprocket(A) || !isSprocket(B)) out.push({ at: idx, text: f('chainErrChainType', a, b) });
        else if (A.type !== B.type) out.push({ at: idx, text: f('chainErrChainSize', a, b) });
      } else if (k === 'none') {
        out.push({ at: idx, level: 'warning', text: f('chainErrNone', a, b) });
      }
    });
    // 幾何：沒連在一起也不同軸的兩個物件，一個的本體不能蓋到另一個的軸；皮帶、鏈條兩端的輪子不能互相重疊
    for (let i = 0; i < N.length; i++) {
      for (let j = i + 1; j < N.length; j++) {
        const d = Math.hypot(N[i].x - N[j].x, N[i].y - N[j].y);
        if (d < 1.0) continue;
        const kind = linkKindBetween(i, j);
        if (kind === 'mesh') continue;
        if (kind === 'belt' || kind === 'chain') {
          if (d < nodeR(N[i]) + nodeR(N[j])) out.push({ text: f('chainErrOverlap', i, j) });
          continue;
        }
        const big = nodeR(N[i]) >= nodeR(N[j]) ? i : j, small = big === i ? j : i;
        if (d < nodeR(N[big]) - 1) out.push({ text: f('chainErrShaft', big, small) });
      }
    }
    if (!N.some(x => x.role === 'input') || !N.some(x => x.role === 'output')) out.push({ text: t('chainErrNoIO') });
    return out;
  }
  function renderGearChain() {
    const box = document.getElementById('gearChainList');
    if (!box || chainDrag) return;
    gearChain = deriveGearChain();
    const { order, kinds, branched } = gearChain;
    const issues = chainIssues(order, kinds);
    box.innerHTML = order.map((i, pos) => {
      const node = state.gearNodes[i];
      const row = `
        <li class="gear-chain-item" draggable="true" data-pos="${pos}">
          <span class="gear-chain-grip" aria-hidden="true" title="${escapeHtml(t('chainDragHint'))}"><svg viewBox="0 0 24 24"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg></span>
          <span class="mb-wheel-num" aria-hidden="true">${i + 1}</span>
          <span class="gear-chain-name">${escapeHtml((node.name || '').trim() || t('gearObjTitle') + ' ' + (i + 1))} <small class="num">${escapeHtml(gearSummary(node))}</small></span>
          <span class="mb-wheel-tools">
            <button type="button" class="icon-button" data-cact="up" data-pos="${pos}" aria-label="${escapeHtml(t('chainUp').replace('{n}', i + 1))}" title="${escapeHtml(t('chainUp').replace('{n}', i + 1))}" ${pos === 0 ? 'disabled' : ''}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg></button>
            <button type="button" class="icon-button" data-cact="down" data-pos="${pos}" aria-label="${escapeHtml(t('chainDown').replace('{n}', i + 1))}" title="${escapeHtml(t('chainDown').replace('{n}', i + 1))}" ${pos === order.length - 1 ? 'disabled' : ''}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button>
          </span>
        </li>`;
      if (pos === order.length - 1) return row;
      const k = kinds[pos];
      const kBad = issues.find(x => x.at === pos);
      return row + `
        <li class="gear-chain-link${kBad ? (kBad.level === 'warning' ? ' is-warn' : ' is-bad') : ''}">
          <span class="gear-chain-arrow" aria-hidden="true">↓</span>
          <label class="visually-hidden" for="chainKind_${pos}">${escapeHtml(t('chainKindAria').replace('{a}', order[pos] + 1).replace('{b}', order[pos + 1] + 1))}</label>
          <div class="select-wrap"><select id="chainKind_${pos}" data-ckind="${pos}">
            ${CHAIN_KINDS.map(v => `<option value="${v}" ${v === k ? 'selected' : ''}>${escapeHtml(t('chainKind_' + v))}</option>`).join('')}
          </select>${chevron}</div>
        </li>`;
    }).join('');
    const err = document.getElementById('gearChainErrors');
    const errs = issues.filter(x => x.level !== 'warning'), warns = issues.filter(x => x.level === 'warning');
    const note = chainAutoNote ? `<div class="callout callout--success mb-warn">${escapeHtml(chainAutoNote)}</div>` : '';
    chainAutoNote = '';
    err.innerHTML = note + (branched ? `<p class="mb-note">${escapeHtml(t('chainBranchNote'))}</p>` : '') +
      (errs.length ? `<div class="callout callout--danger mb-warn">${errs.map(x => `<p>${escapeHtml(x.text)}</p>`).join('')}</div>` : '') +
      (warns.length ? `<div class="callout callout--warning mb-warn">${warns.map(x => `<p>${escapeHtml(x.text)}</p>`).join('')}</div>` : '') +
      (!errs.length && !warns.length ? `<p class="mb-note">${escapeHtml(t('chainOk'))}</p>` : '');
  }
  // 依列表重建連線、輸入輸出與位置（固定的物件不移動）
  function applyGearChain(order, kinds) {
    const N = state.gearNodes;
    state.gearLinks = [];
    N.forEach(x => { x.role = 'none'; });
    N[order[0]].role = 'input';
    let lastConnected = order[0];
    for (let idx = 0; idx < kinds.length; idx++) { if (kinds[idx] === 'none') break; lastConnected = order[idx + 1]; }
    if (lastConnected !== order[0]) N[lastConnected].role = 'output';
    const placed = new Set([order[0]]);
    for (let idx = 0; idx < kinds.length; idx++) {
      const a = order[idx], b = order[idx + 1], A = N[a], B = N[b], k = kinds[idx];
      if (k === 'mesh' || k === 'belt' || k === 'chain') state.gearLinks.push({ a, b, kind: k });
      if (B.locked) { placed.add(b); continue; }
      if (k === 'coax') { B.x = A.x; B.y = A.y; placed.add(b); continue; }
      const dist = nodeR(A) + nodeR(B) + (k === 'mesh' ? 0 : (k === 'none' ? 30 : 40));
      // 往右排；會撞到已經放好的物件就轉 45° 再試
      for (let tries = 0; tries < 8; tries++) {
        const ang = (tries % 2 ? 1 : -1) * Math.ceil(tries / 2) * Math.PI / 4;
        const x = A.x + Math.cos(ang) * dist, y = A.y - Math.sin(ang) * dist;
        const ok = [...placed].every(p => p === a || isCoax(N[p], A) || Math.hypot(N[p].x - x, N[p].y - y) >= nodeR(N[p]) + nodeR(B) + 2);
        if (ok || tries === 7) { B.x = +x.toFixed(2); B.y = +y.toFixed(2); break; }
      }
      placed.add(b);
    }
  }
  function moveChainItem(from, to) {
    if (!gearChain || from === to || to < 0 || to >= gearChain.order.length) return;
    const order = gearChain.order.slice(), kinds = gearChain.kinds.slice();
    const [m] = order.splice(from, 1);
    order.splice(to, 0, m);
    // 連接方式跟著位置走；新的相鄰組合不合用時，自動換成合用的方式
    const fixed = order.slice(1).map((j, k) => {
      const prev = kinds[k] || 'none';
      const A = state.gearNodes[order[k]], B = state.gearNodes[j];
      if (prev === 'coax' || prev === 'none') return prev;
      if (isGearType(A) && isGearType(B)) return 'mesh';
      if (A.type === 'pulley' && B.type === 'pulley') return 'belt';
      if (isSprocket(A) && isSprocket(B)) return 'chain';
      return prev;
    });
    applyGearChain(order, fixed);
    afterChainEdit();
    const btn = document.querySelector(`#gearChainList [data-cact="${to < from ? 'up' : 'down'}"][data-pos="${to}"]`);
    if (btn && !btn.disabled) btn.focus();
  }
  // 一鍵連接：照列表順序，相鄰兩個依類型自動選連接方式，並重新排位置（不重疊）
  //   同 DP 齒輪 → 咬合；皮帶輪 → 皮帶；同鏈號鏈輪 → 鏈條；其他組合 → 同軸（複合傳動的下一級）
  function autoConnectChain() {
    const g = deriveGearChain();
    const N = state.gearNodes;
    if (N.length < 2) { showToast(t('chainAutoNeedTwo')); return; }
    const order = g.order;
    const kinds = order.slice(1).map((j, k) => {
      const A = N[order[k]], B = N[j];
      if (isGearType(A) && isGearType(B) && gearDP(A) === gearDP(B)) return 'mesh';
      if (A.type === 'pulley' && B.type === 'pulley') return 'belt';
      if (isSprocket(A) && isSprocket(B) && A.type === B.type) return 'chain';
      return 'coax';
    });
    applyGearChain(order, kinds);
    afterChainEdit();
    const lbl = i => `#${i + 1}`;
    const parts = kinds.map((k, idx) => `${lbl(order[idx])}→${lbl(order[idx + 1])} ${t('chainKind_' + k)}`);
    const locked = order.some(i => N[i].locked);
    const msg = t('chainAutoDone').replace('{list}', parts.join('、')) + (locked ? ' ' + t('chainAutoLocked') : '') + ' ' + t('chainAutoUndo');
    chainAutoNote = msg;
    renderGearChain();
    showToast(msg);
  }
  let chainAutoNote = '';
  function afterChainEdit() {
    renderGearItemCards();
    updateAll();
    recordHistory();
  }

  function renderIdlerCards() {
    const box = document.getElementById('idlerList');
    if (state.idlers.length === 0) {
      const C = Math.hypot(state.dx, state.dy);
      const angDeg = (Math.atan2(state.dy, state.dx) * 180) / Math.PI;
      box.innerHTML = `
        <div class="idler-panel active">
          <div class="idler-panel-head">
            <div class="idler-name">
              <span>${t('zeroPanelTitle')}</span>
            </div>
            <button type="button" class="button button--sm btn-copy-zero">${t('copyXY')}</button>
          </div>
          <div class="rel-grid" id="zeroIdlerReadout">
            <div class="rel-block">
              <div class="rel-heading">${t('zeroOutHeading')}</div>
              <div class="rel-coord">${t('zeroXDist')} ${fmtDual(state.dx, state.units.dx)}</div>
              <div class="rel-coord">${t('zeroYDist')} ${fmtDual(state.dy, state.units.dy)}</div>
              <div class="rel-c">${t('zeroCenterC')} ${C.toFixed(2)} mm</div>
            </div>
            <div class="rel-block">
              <div class="rel-heading">${t('zeroGeoHeading')}</div>
              <div class="rel-coord">${t('zeroAngle')} ${angDeg.toFixed(1)}°</div>
              <div class="rel-coord">${t('zeroTargetBelt')} ${fmtDual(state.targetLen, state.units.beltLen)}</div>
              <div class="rel-c">${t('zeroHintText')}</div>
            </div>
          </div>
        </div>`;
      return;
    }

    box.innerHTML = state.idlers.map((it, i) => {
      const rx = it.x - state.dx, ry = it.y - state.dy;
      const dIn = Math.hypot(it.x, it.y), dOut = Math.hypot(rx, ry);
      const dispOd = mmToUnit(it.od, it.uOd);
      const dispX = mmToUnit(it.x, it.uX);
      const dispY = mmToUnit(it.y, it.uY);

      return `
        <div class="idler-panel ${i === state.activeIdx ? 'active' : ''}" data-idx="${i}">
          <div class="idler-panel-head">
            <div class="idler-name">
              <span>${t('idlerItemTitle')} #0${i + 1} ${i === state.activeIdx ? '· ACTIVE' : ''}</span>
            </div>
            <button type="button" class="button button--sm btn-copy-one" data-idx="${i}">${t('copyCoords')}</button>
          </div>
          <div class="form-grid form-grid--3">
            <div class="field">
              <label class="field-label" for="idlOd_${i}">${t('idlerOd')}</label>
              <div class="input-wrap">
                <input type="number" id="idlOd_${i}" class="idl-od" data-idx="${i}" value="${dispOd}" step="${it.uOd === 'in' ? '0.05' : '0.5'}" />
                <select aria-label="${t('unitAria')}" class="unit-select idl-u-od" data-idx="${i}">
                  <option value="mm" ${it.uOd === 'mm' ? 'selected' : ''}>mm</option>
                  <option value="in" ${it.uOd === 'in' ? 'selected' : ''}>in</option>
                </select>
              </div>
            </div>
            <div class="field">
              <label class="field-label" for="idlSpan_${i}">${t('beltSpan')}</label>
              <div class="select-wrap"><select id="idlSpan_${i}" class="idl-span" data-idx="${i}">
                <option value="upper" ${it.span === 'upper' ? 'selected' : ''}>${t('spanUpper')}</option>
                <option value="lower" ${it.span === 'lower' ? 'selected' : ''}>${t('spanLower')}</option>
              </select><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-chevron-down.svg#icon-chevron-down"></use></svg></div>
            </div>
            <div class="field">
              <label class="field-label" for="idlWrap_${i}">${t('wrapType')}</label>
              <div class="select-wrap"><select id="idlWrap_${i}" class="idl-wrap" data-idx="${i}">
                <option value="outside" ${it.wrap === 'outside' ? 'selected' : ''}>${t('wrapOutside')}</option>
                <option value="inside" ${it.wrap === 'inside' ? 'selected' : ''}>${t('wrapInside')}</option>
              </select><svg aria-hidden="true" viewBox="0 0 24 24"><use href="assets/icons/icon-chevron-down.svg#icon-chevron-down"></use></svg></div>
            </div>
          </div>
          <div class="form-grid form-grid--2">
            <div class="field">
              <label class="field-label" for="idlX_${i}">${t('xDistIn')}</label>
              <div class="input-wrap">
                <input type="number" id="idlX_${i}" class="idl-x" data-idx="${i}" value="${dispX}" step="${it.uX === 'in' ? '0.05' : '0.5'}" />
                <select aria-label="${t('unitAria')}" class="unit-select idl-u-x" data-idx="${i}">
                  <option value="mm" ${it.uX === 'mm' ? 'selected' : ''}>mm</option>
                  <option value="in" ${it.uX === 'in' ? 'selected' : ''}>in</option>
                </select>
              </div>
            </div>
            <div class="field">
              <label class="field-label" for="idlY_${i}">${t('yDistIn')}</label>
              <div class="input-wrap">
                <input type="number" id="idlY_${i}" class="idl-y" data-idx="${i}" value="${dispY}" step="${it.uY === 'in' ? '0.05' : '0.5'}" />
                <select aria-label="${t('unitAria')}" class="unit-select idl-u-y" data-idx="${i}">
                  <option value="mm" ${it.uY === 'mm' ? 'selected' : ''}>mm</option>
                  <option value="in" ${it.uY === 'in' ? 'selected' : ''}>in</option>
                </select>
              </div>
            </div>
          </div>
          <div class="rel-grid" id="idlRead_${i}">
            <div class="rel-block">
              <div class="rel-heading">${t('relIn')}</div>
              <div class="rel-coord">ΔX: ${fmtDual(it.x, it.uX)}</div>
              <div class="rel-coord">ΔY: ${fmtDual(it.y, it.uY)}</div>
              <div class="rel-c">${t('centerDistC')} ${dIn.toFixed(2)} mm</div>
            </div>
            <div class="rel-block">
              <div class="rel-heading">${t('relOut')}</div>
              <div class="rel-coord">ΔX: ${fmtDual(rx, it.uX)}</div>
              <div class="rel-coord">ΔY: ${fmtDual(ry, it.uY)}</div>
              <div class="rel-c">${t('centerDistC')} ${dOut.toFixed(2)} mm</div>
            </div>
          </div>
        </div>`;
    }).join('');
  }

  function updateZeroIdlerReadoutDOM() {
    if (state.idlers.length !== 0) return;
    const readEl = document.getElementById('zeroIdlerReadout');
    if (!readEl) return;
    const C = Math.hypot(state.dx, state.dy);
    const angDeg = (Math.atan2(state.dy, state.dx) * 180) / Math.PI;
    readEl.innerHTML = `
      <div class="rel-block">
        <div class="rel-heading">${t('zeroOutHeading')}</div>
        <div class="rel-coord">${t('zeroXDist')} ${fmtDual(state.dx, state.units.dx)}</div>
        <div class="rel-coord">${t('zeroYDist')} ${fmtDual(state.dy, state.units.dy)}</div>
        <div class="rel-c">${t('zeroCenterC')} ${C.toFixed(2)} mm</div>
      </div>
      <div class="rel-block">
        <div class="rel-heading">${t('zeroGeoHeading')}</div>
        <div class="rel-coord">${t('zeroAngle')} ${angDeg.toFixed(1)}°</div>
        <div class="rel-coord">${t('zeroTargetBelt')} ${fmtDual(state.targetLen, state.units.beltLen)}</div>
        <div class="rel-c">${t('zeroHintText')}</div>
      </div>`;
  }

  function updateFastIdlerReadout(i) {
    const it = state.idlers[i];
    if (!it) return;
    const odEl = document.getElementById('idlOd_' + i);
    const xEl = document.getElementById('idlX_' + i);
    const yEl = document.getElementById('idlY_' + i);
    if (odEl && document.activeElement !== odEl) odEl.value = mmToUnit(it.od, it.uOd);
    if (xEl && document.activeElement !== xEl) xEl.value = mmToUnit(it.x, it.uX);
    if (yEl && document.activeElement !== yEl) yEl.value = mmToUnit(it.y, it.uY);

    const readEl = document.getElementById('idlRead_' + i);
    if (readEl) {
      const rx = it.x - state.dx, ry = it.y - state.dy;
      const dIn = Math.hypot(it.x, it.y), dOut = Math.hypot(rx, ry);
      readEl.innerHTML = `
        <div class="rel-block">
          <div class="rel-heading">${t('relIn')}</div>
          <div class="rel-coord">ΔX: ${fmtDual(it.x, it.uX)}</div>
          <div class="rel-coord">ΔY: ${fmtDual(it.y, it.uY)}</div>
          <div class="rel-c">${t('centerDistC')} ${dIn.toFixed(2)} mm</div>
        </div>
        <div class="rel-block">
          <div class="rel-heading">${t('relOut')}</div>
          <div class="rel-coord">ΔX: ${fmtDual(rx, it.uX)}</div>
          <div class="rel-coord">ΔY: ${fmtDual(ry, it.uY)}</div>
          <div class="rel-c">${t('centerDistC')} ${dOut.toFixed(2)} mm</div>
        </div>`;
    }
  }

  // =========================================================================
  // 模式四：齒輪齒數計數器 (搭配 60fps 相機、物件辨識與齒輪輪廓峰值/頻域計數引擎)
  // =========================================================================
  const camVideo = document.getElementById('camVideoEl');
  const procCanvas = document.createElement('canvas');
  const PROC_W = 384, PROC_H = 288;
  procCanvas.width = PROC_W;
  procCanvas.height = PROC_H;
  const procCtx = procCanvas.getContext('2d', { willReadFrequently: true });

  const simCanvas = document.createElement('canvas');
  simCanvas.width = 640;
  simCanvas.height = 480;
  const simCtx = simCanvas.getContext('2d');

  // 預建 720 條極座標射線正餘弦表 (0.5 度解析度)
  const RAY_COUNT = 720;
  const COS_TABLE = new Float32Array(RAY_COUNT);
  const SIN_TABLE = new Float32Array(RAY_COUNT);
  for (let k = 0; k < RAY_COUNT; k++) {
    const a = (k * 2 * Math.PI) / RAY_COUNT;
    COS_TABLE[k] = Math.cos(a);
    SIN_TABLE[k] = Math.sin(a);
  }

  const GEAR_DB_STORAGE_KEY = 'frc8725_gear_vision_db_v1';
  const GEAR_VERIFY_STATS_KEY = 'frc8725.tools.gearVerifyStats';
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 64;
  thumbCanvas.height = 64;
  const thumbCtx = thumbCanvas.getContext('2d');

  const camState = {
    activeStream: null,
    rafId: null,
    sourceMode: 'camera', // 'camera' | 'sim' | 'photo'
    isMobile: false,
    facingMode: 'environment', // 手機預設 'environment' (後鏡頭)，電腦預設 'user' (前/外接鏡頭)
    selectedDeviceId: 'auto',
    frozen: false,
    simTeeth: 28,
    simAngle: 0,
    uploadedImage: null,
    roiMode: 'auto',      // 'auto': 全畫面物件辨識, 'guide': 中央導引框鎖定
    polarity: 'auto',     // 'auto' | 'dark' | 'light'
    threshOffset: 0,
    prominencePct: 16,
    verifyStats: { yes: 0, no: 0 },
    fps: 60,
    lastFrameTs: performance.now(),
    fpsSmooth: 60,
    frameCounter: 0,
    historyBuf: [],
    stableFrames: 0,
    lastStableTeeth: 0,
    gearDb: [],
    rejectedCount: 0,
    pendingVerifySample: null,
    verifyPopupOpen: false,
    verifyCooldownUntil: 0,
    lastVerifiedTeeth: -1,
    lastResult: {
      detected: false,
      stableTeeth: 0,
      peakTeeth: 0,
      specTeeth: 0,
      confidence: 0,
      dbBoost: 0,
      circularity: 0,
      relDepth: 0,
      cx: PROC_W / 2,
      cy: PROC_H / 2,
      rTip: 0,
      rRoot: 0,
      rPitch: 0,
      bbox: null,
      contourPts: [],
      toothTips: [],
      waveSignal: new Float32Array(RAY_COUNT)
    }
  };

  function loadGearDatabase() {
    try {
      const raw = localStorage.getItem(GEAR_DB_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          camState.gearDb = parsed.slice(0, 60);
        }
      }
    } catch (_) {}
  }

  function saveGearDatabase() {
    try {
      localStorage.setItem(GEAR_DB_STORAGE_KEY, JSON.stringify(camState.gearDb.slice(0, 60)));
    } catch (_) {}
  }

  // 實測正確率：只根據使用者在驗證彈窗回答「是／否」的次數計算；沒有回答時回傳 null。
  function loadVerifyStats() {
    try {
      const v = JSON.parse(localStorage.getItem(GEAR_VERIFY_STATS_KEY) || 'null');
      if (v && Number.isFinite(v.yes) && Number.isFinite(v.no)) camState.verifyStats = { yes: v.yes, no: v.no };
    } catch (_) {}
  }
  function saveVerifyStats() {
    try { localStorage.setItem(GEAR_VERIFY_STATS_KEY, JSON.stringify(camState.verifyStats)); } catch (_) {}
  }
  function getVerifyTotal() {
    return camState.verifyStats.yes + camState.verifyStats.no;
  }
  function getSystemRecognitionAccuracy() {
    const total = getVerifyTotal();
    return total ? +((camState.verifyStats.yes / total) * 100).toFixed(1) : null;
  }
  // 至少 20 次驗證且實測 ≥ 98% 才停止自動詢問
  function isAccuracyTargetReached() {
    const acc = getSystemRecognitionAccuracy();
    return acc !== null && getVerifyTotal() >= 20 && acc >= 98;
  }
  function formatAccuracy() {
    const acc = getSystemRecognitionAccuracy();
    if (acc === null) return t('camAccNone');
    return t('camAccFmt').replace('{acc}', acc.toFixed(1)).replace('{n}', getVerifyTotal());
  }

  // 比對資料庫中已驗證的齒輪輪廓特徵，計算信心度加成 (dbBoost) 與輔助齒數修正
  function queryGearDatabaseBoost(candTeeth, relDepth, circularity) {
    const db = camState.gearDb;
    if (!db || db.length === 0) {
      return { boost: 0, matchedTeeth: candTeeth };
    }
    let bestSim = 0;
    let bestTeeth = candTeeth;
    for (let i = 0; i < db.length; i++) {
      const item = db[i];
      const teethDiff = Math.abs(item.teeth - candTeeth);
      if (teethDiff <= 2) {
        const depthSim = Math.max(0, 1 - Math.abs((item.relDepth || 0.18) - relDepth) / 0.15);
        const circSim = Math.max(0, 1 - Math.abs((item.circularity || 82) - circularity) / 35);
        const toothSim = teethDiff === 0 ? 1.0 : (teethDiff === 1 ? 0.78 : 0.45);
        const sim = toothSim * 0.55 + depthSim * 0.25 + circSim * 0.20;
        if (sim > bestSim) {
          bestSim = sim;
          bestTeeth = item.teeth;
        }
      }
    }
    // 只依與已驗證樣本的特徵相似度加成（不因樣本數量自動提高）
    const matchBoost = bestSim >= 0.6 ? bestSim * 8.5 : 0;
    const totalBoost = +(Math.min(8.5, matchBoost)).toFixed(1);
    return {
      boost: totalBoost,
      matchedTeeth: bestSim >= 0.82 ? bestTeeth : candTeeth
    };
  }

  // 擷取當前辨識到的齒輪局部畫面縮圖 (64x64 DataURL) 存入驗證彈窗與資料庫
  function captureGearThumbnailDataUrl(res) {
    thumbCtx.fillStyle = paint.black;
    thumbCtx.fillRect(0, 0, 64, 64);
    if (res && res.detected && res.rTip > 8) {
      const pad = res.rTip * 1.25;
      const sx = Math.max(0, Math.round(res.cx - pad));
      const sy = Math.max(0, Math.round(res.cy - pad));
      const sw = Math.min(PROC_W - sx, Math.round(pad * 2));
      const sh = Math.min(PROC_H - sy, Math.round(pad * 2));
      if (sw > 8 && sh > 8) {
        thumbCtx.drawImage(procCanvas, sx, sy, sw, sh, 0, 0, 64, 64);
      } else {
        thumbCtx.drawImage(procCanvas, 0, 0, PROC_W, PROC_H, 0, 0, 64, 64);
      }
    } else {
      thumbCtx.drawImage(procCanvas, 0, 0, PROC_W, PROC_H, 0, 0, 64, 64);
    }
    try {
      return thumbCanvas.toDataURL('image/jpeg', 0.78);
    } catch (_) {
      return '';
    }
  }

  function syncVerifyPopupLanguage() {
    const titleEl = document.getElementById('verifyPopupTitle');
    const accTag = document.getElementById('verifyPopupAccTag');
    const teethEl = document.getElementById('verifyPopupTeeth');
    const descEl = document.getElementById('verifyPopupDesc');
    const yesBtn = document.getElementById('btnVerifyYes');
    const noBtn = document.getElementById('btnVerifyNo');

    if (titleEl) titleEl.textContent = t('verifyPopupTitle');
    if (yesBtn) yesBtn.textContent = t('btnVerifyYes');
    if (noBtn) noBtn.textContent = t('btnVerifyNo');
    if (accTag) {
      accTag.textContent = formatAccuracy();
      accTag.className = 'badge ' + (isAccuracyTargetReached() ? 'badge--success' : 'badge--neutral');
    }
    const teethVal = camState.pendingVerifySample
      ? camState.pendingVerifySample.teeth
      : (camState.lastResult && camState.lastResult.stableTeeth ? camState.lastResult.stableTeeth : '--');
    if (teethEl) {
      teethEl.textContent = state.lang === 'en'
        ? `Result: ${teethVal} Teeth (T)`
        : `判斷結果：${teethVal} 齒 (T)`;
    }
    if (descEl) {
      descEl.textContent = isAccuracyTargetReached() ? t('verifyPopupReachedDesc') : t('verifyPopupDesc');
    }
  }

  // 開啟右下角「此結果是否正確？」彈窗
  function triggerVerifyPopup(autoTriggered = false) {
    const res = camState.lastResult;
    if (!res || !res.detected || res.stableTeeth < 6) return;

    // 自動觸發時，若實測正確率已達標就不再打擾使用者
    if (autoTriggered && isAccuracyTargetReached()) return;

    const thumbUrl = captureGearThumbnailDataUrl(res);
    const nowStr = new Date().toTimeString().slice(0, 8);
    camState.pendingVerifySample = {
      id: Date.now(),
      teeth: res.stableTeeth,
      relDepth: +(res.relDepth || 0.18).toFixed(4),
      circularity: +res.circularity.toFixed(1),
      confidence: res.confidence,
      thumb: thumbUrl,
      time: nowStr
    };

    // 拍攝後鎖定畫面以提供清楚的判斷結果對照
    camState.frozen = true;
    camState.verifyPopupOpen = true;
    syncCamFreezeAndSimButtons();

    const popup = document.getElementById('camVerifyPopup');
    const thumbEl = document.getElementById('verifyPopupThumb');
    if (thumbEl && thumbUrl) thumbEl.src = thumbUrl;
    syncVerifyPopupLanguage();
    if (popup) {
      popup.style.display = 'flex';
      camState.verifyReturnFocus = document.activeElement;
      document.getElementById('btnVerifyYes').focus();
    }
  }

  function closeVerifyPopup(resumeCamera = true) {
    camState.verifyPopupOpen = false;
    camState.pendingVerifySample = null;
    const popup = document.getElementById('camVerifyPopup');
    if (popup) popup.style.display = 'none';
    const back = camState.verifyReturnFocus;
    camState.verifyReturnFocus = null;
    if (back && document.contains(back) && back.focus) back.focus();
    if (resumeCamera && camState.sourceMode !== 'photo') {
      camState.frozen = false;
    }
    syncCamFreezeAndSimButtons();
  }

  function handleVerifyAnswer(isCorrect) {
    const sample = camState.pendingVerifySample;
    if (sample) {
      if (isCorrect) camState.verifyStats.yes++;
      else camState.verifyStats.no++;
      saveVerifyStats();
    }

    if (isCorrect && sample) {
      camState.gearDb.unshift(sample);
      camState.lastVerifiedTeeth = sample.teeth;
      saveGearDatabase();
      renderCamDbList();
      closeVerifyPopup(true);
      camState.verifyCooldownUntil = performance.now() + 4500;
      showToast(`${t('toastCamDbAdded')}${camState.gearDb.length}${state.lang === 'en' ? '' : ' 筆'} · ${formatAccuracy()}`);
    } else {
      camState.rejectedCount++;
      camState.historyBuf = [];
      camState.stableFrames = 0;
      closeVerifyPopup(true);
      camState.verifyCooldownUntil = performance.now() + 2500;
      showToast(t('toastCamVerifyRejected'));
    }
    updateCameraSidebarDOM();
  }


  function detectIsMobileDevice() {
    const ua = navigator.userAgent || '';
    if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) return true;
    if (navigator.maxTouchPoints && navigator.maxTouchPoints > 2 && /Macintosh/.test(ua)) return true;
    return false;
  }

  async function refreshCameraDevicesList() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter(d => d.kind === 'videoinput');
      const sel = document.getElementById('camDeviceSelect');
      if (!sel) return;
      const prevVal = sel.value || 'auto';
      let html = `<option value="auto" id="optCamAuto">${t('optCamAuto')}</option>`;
      videoInputs.forEach((d, idx) => {
        const lbl = d.label || `Camera #${idx + 1}`;
        html += `<option value="${d.deviceId}">${lbl}</option>`;
      });
      sel.innerHTML = html;
      if ([...sel.options].some(o => o.value === prevVal)) {
        sel.value = prevVal;
      }
    } catch (_) {}
  }

  async function startRealCameraStream() {
    stopRealCameraStreamOnly();
    camState.isMobile = detectIsMobileDevice();
    const devBadge = document.getElementById('camDeviceTypeTag');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      activateSimFallback();
      return;
    }

    // 若使用者為手機則開啟手機後鏡頭 (environment)；若為電腦則開啟電腦前鏡頭或外接鏡頭
    let videoConstraints = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 60, min: 30 }
    };

    if (camState.selectedDeviceId && camState.selectedDeviceId !== 'auto') {
      videoConstraints.deviceId = { exact: camState.selectedDeviceId };
    } else if (camState.isMobile) {
      videoConstraints.facingMode = { ideal: camState.facingMode || 'environment' };
    } else {
      videoConstraints.facingMode = { ideal: camState.facingMode || 'user' };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false
      });
      if (state.mode !== 4) { stream.getTracks().forEach(tr => tr.stop()); return; }
      camState.activeStream = stream;
      camState.sourceMode = 'camera';
      camState.frozen = false;
      camVideo.srcObject = stream;
      await camVideo.play();
      await refreshCameraDevicesList();

      if (devBadge) {
        devBadge.textContent = camState.isMobile ? t('camDevMobileRear') : t('camDevDesktopCam');
        devBadge.className = 'badge badge--success';
      }
      document.getElementById('camSimPanel').style.display = 'none';
      syncCamFreezeAndSimButtons();
    } catch (err) {
      activateSimFallback();
    }
  }

  function activateSimFallback() {
    camState.sourceMode = 'sim';
    camState.frozen = false;
    const devBadge = document.getElementById('camDeviceTypeTag');
    if (devBadge) {
      devBadge.textContent = t('camDevSimMode');
      devBadge.className = 'badge badge--warning';
    }
    document.getElementById('camSimPanel').style.display = 'block';
    syncCamFreezeAndSimButtons();
    showToast(t('toastCamFallbackSim'));
  }

  function stopRealCameraStreamOnly() {
    if (camState.activeStream) {
      camState.activeStream.getTracks().forEach(tr => tr.stop());
      camState.activeStream = null;
    }
    if (camVideo) {
      camVideo.srcObject = null;
    }
  }

  function startCameraMode() {
    loadGearDatabase();
    loadVerifyStats();
    camState.isMobile = detectIsMobileDevice();
    camState.facingMode = camState.isMobile ? 'environment' : 'user';
    camState.historyBuf = [];
    camState.stableFrames = 0;
    camState.verifyCooldownUntil = performance.now() + 1200;
    renderCamDbList();
    if (camState.sourceMode === 'camera') {
      startRealCameraStream();
    } else {
      syncCamFreezeAndSimButtons();
    }
    if (!camState.rafId) {
      camState.lastFrameTs = performance.now();
      camState.rafId = requestAnimationFrame(cameraLoop60fps);
    }
  }

  function stopCameraMode() {
    closeVerifyPopup(false);
    if (camState.rafId) {
      cancelAnimationFrame(camState.rafId);
      camState.rafId = null;
    }
    stopRealCameraStreamOnly();
  }

  function syncCamFreezeAndSimButtons() {
    const btnFreeze = document.getElementById('btnCamToggleFreeze');
    const btnHudFreeze = document.getElementById('btnHudCamFreeze');
    const btnSim = document.getElementById('btnCamToggleSim');
    const btnHudSim = document.getElementById('btnHudCamSim');
    const devBadge = document.getElementById('camDeviceTypeTag');

    const isPausedOrPhoto = camState.frozen || camState.sourceMode === 'photo';
    const freezeTxt = isPausedOrPhoto ? t('btnCamResume') : t('btnCamFreeze');
    if (btnFreeze) btnFreeze.textContent = freezeTxt;
    if (btnHudFreeze) btnHudFreeze.textContent = freezeTxt;

    const isSim = camState.sourceMode === 'sim';
    const simTxt = isSim ? t('btnCamUseRealCam') : t('btnCamToggleSim');
    if (btnSim) btnSim.textContent = simTxt;
    if (btnHudSim) btnHudSim.textContent = simTxt;

    if (devBadge) {
      if (camState.sourceMode === 'photo') {
        devBadge.textContent = t('camDevPhotoMode');
        devBadge.className = 'badge badge--primary';
      } else if (camState.sourceMode === 'sim') {
        devBadge.textContent = t('camDevSimMode');
        devBadge.className = 'badge badge--warning';
      } else {
        devBadge.textContent = camState.isMobile ? t('camDevMobileRear') : t('camDevDesktopCam');
        devBadge.className = 'badge badge--success';
      }
    }
  }

  // 產生 60fps 擬真測試齒輪相機畫面 (供無鏡頭裝置或即時演算法驗證使用)
  function renderSimulatedGearFrame() {
    const W = simCanvas.width, H = simCanvas.height;
    simCtx.save();

    // 工業工作檯深色背景與光暈
    const grad = simCtx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, W * 0.65);
    grad.addColorStop(0, rgb(mix(paint._raw.white, paint._raw.black, 0.16)));
    grad.addColorStop(1, paint.black);
    simCtx.fillStyle = grad;
    simCtx.fillRect(0, 0, W, H);

    if (!camState.frozen) {
      camState.simAngle += 0.0045;
    }

    const teeth = camState.simTeeth;
    const cx = W / 2, cy = H / 2;
    const pitchR = Math.min(W, H) * 0.29;
    const mod = (2 * pitchR) / teeth;
    const outerR = pitchR + mod * 0.95;
    const rootR = Math.max(20, pitchR - mod * 1.12);
    const step = (2 * Math.PI) / teeth;

    simCtx.translate(cx, cy);
    simCtx.rotate(camState.simAngle);

    // 繪製高對比金屬鋁合金齒輪實體輪廓
    simCtx.beginPath();
    for (let i = 0; i < teeth; i++) {
      const aCenter = i * step;
      const a0 = aCenter - step * 0.34;
      const a1 = aCenter - step * 0.16;
      const a2 = aCenter + step * 0.16;
      const a3 = aCenter + step * 0.34;
      if (i === 0) simCtx.moveTo(Math.cos(a0) * rootR, Math.sin(a0) * rootR);
      else simCtx.lineTo(Math.cos(a0) * rootR, Math.sin(a0) * rootR);
      simCtx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
      simCtx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      simCtx.lineTo(Math.cos(a3) * rootR, Math.sin(a3) * rootR);
    }
    simCtx.closePath();
    simCtx.fillStyle = paint.white;
    simCtx.fill();

    // 繪製中央六角軸孔 (與背景同深色，測試外輪廓向內掃描不受軸孔影響)
    const hexR = rootR * 0.32;
    simCtx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      if (i === 0) simCtx.moveTo(Math.cos(a) * hexR, Math.sin(a) * hexR);
      else simCtx.lineTo(Math.cos(a) * hexR, Math.sin(a) * hexR);
    }
    simCtx.closePath();
    simCtx.fillStyle = paint.black;
    simCtx.fill();

    simCtx.restore();
  }

  // 核心電腦視覺：齒輪物件辨識 + 360° 極座標外輪廓追蹤 + 資料庫特徵比對加成
  function runGearVisionPipeline(sourceEl) {
    if (!camState.frozen) {
      procCtx.drawImage(sourceEl, 0, 0, PROC_W, PROC_H);
    }
    const imgData = procCtx.getImageData(0, 0, PROC_W, PROC_H);
    const data = imgData.data;
    const gray = new Uint8Array(PROC_W * PROC_H);

    // 1. 灰階轉換與 Otsu 直方圖統計
    const hist = new Int32Array(256);
    const marginX = camState.roiMode === 'guide' ? Math.round(PROC_W * 0.18) : Math.round(PROC_W * 0.05);
    const marginY = camState.roiMode === 'guide' ? Math.round(PROC_H * 0.14) : Math.round(PROC_H * 0.05);
    let roiPixels = 0;

    for (let y = 0; y < PROC_H; y++) {
      const rowOff = y * PROC_W;
      const inY = y >= marginY && y < PROC_H - marginY;
      for (let x = 0; x < PROC_W; x++) {
        const pIdx = (rowOff + x) * 4;
        const lum = (data[pIdx] * 77 + data[pIdx + 1] * 150 + data[pIdx + 2] * 29) >> 8;
        gray[rowOff + x] = lum;
        if (inY && x >= marginX && x < PROC_W - marginX) {
          hist[lum]++;
          roiPixels++;
        }
      }
    }

    // Otsu 自動最佳二值化門檻
    let sumAll = 0;
    for (let t = 0; t < 256; t++) sumAll += t * hist[t];
    let sumB = 0, wB = 0, maxVar = -1, otsuT = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = roiPixels - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sumAll - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        otsuT = t;
      }
    }

    const thresh = Math.max(15, Math.min(240, otsuT + camState.threshOffset));

    // 自動判斷齒輪是深色物件或淺色物件 (比較外圍邊框與中環區域平均亮度)
    let isDarkGear = false;
    if (camState.polarity === 'dark') {
      isDarkGear = true;
    } else if (camState.polarity === 'light') {
      isDarkGear = false;
    } else {
      let borderSum = 0, borderCnt = 0;
      let ringSum = 0, ringCnt = 0;
      const cx0 = PROC_W >> 1, cy0 = PROC_H >> 1;
      for (let y = marginY; y < PROC_H - marginY; y += 3) {
        for (let x = marginX; x < PROC_W - marginX; x += 3) {
          const d = Math.hypot(x - cx0, y - cy0);
          const v = gray[y * PROC_W + x];
          if (d > Math.min(PROC_W, PROC_H) * 0.36) {
            borderSum += v; borderCnt++;
          } else if (d > Math.min(PROC_W, PROC_H) * 0.12 && d < Math.min(PROC_W, PROC_H) * 0.28) {
            ringSum += v; ringCnt++;
          }
        }
      }
      const borderMean = borderCnt > 0 ? borderSum / borderCnt : 128;
      const ringMean = ringCnt > 0 ? ringSum / ringCnt : 128;
      isDarkGear = ringMean < borderMean;
    }

    const isForeground = (lum) => isDarkGear ? (lum < thresh) : (lum > thresh);

    // 2. 物件辨識階段 (Connected Components 尋找畫面中最佳齒輪候選區塊與 Bounding Box)
    const GRID_STEP = 3;
    const GW = Math.floor(PROC_W / GRID_STEP);
    const GH = Math.floor(PROC_H / GRID_STEP);
    const mask = new Uint8Array(GW * GH);
    const visited = new Uint8Array(GW * GH);

    for (let gy = 0; gy < GH; gy++) {
      const py = gy * GRID_STEP;
      if (py < marginY || py >= PROC_H - marginY) continue;
      for (let gx = 0; gx < GW; gx++) {
        const px = gx * GRID_STEP;
        if (px < marginX || px >= PROC_W - marginX) continue;
        if (isForeground(gray[py * PROC_W + px])) {
          mask[gy * GW + gx] = 1;
        }
      }
    }

    let bestBlob = null;
    let bestScore = -1;
    const qx = new Int32Array(GW * GH);
    const qy = new Int32Array(GW * GH);

    for (let gy = 1; gy < GH - 1; gy++) {
      for (let gx = 1; gx < GW - 1; gx++) {
        const idx = gy * GW + gx;
        if (!mask[idx] || visited[idx]) continue;

        let head = 0, tail = 0;
        qx[tail] = gx; qy[tail] = gy; tail++;
        visited[idx] = 1;

        let minX = gx, maxX = gx, minY = gy, maxY = gy;
        let sumX = 0, sumY = 0;

        while (head < tail) {
          const cx = qx[head], cy = qy[head]; head++;
          sumX += cx; sumY += cy;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          const nbs = [
            [cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]
          ];
          for (let n = 0; n < 4; n++) {
            const nx = nbs[n][0], ny = nbs[n][1];
            if (nx >= 0 && nx < GW && ny >= 0 && ny < GH) {
              const nIdx = ny * GW + nx;
              if (mask[nIdx] && !visited[nIdx]) {
                visited[nIdx] = 1;
                qx[tail] = nx; qy[tail] = ny; tail++;
              }
            }
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (bw < 10 || bh < 10 || tail < 35) continue;
        const aspect = bw / bh;
        if (aspect < 0.58 || aspect > 1.72) continue;

        const centerDist = Math.hypot((minX + maxX) * 0.5 - GW * 0.5, (minY + maxY) * 0.5 - GH * 0.5);
        const aspectScore = 1 - Math.abs(1 - aspect);
        const score = tail * aspectScore * Math.max(0.3, 1 - centerDist / (GW * 0.7));
        if (score > bestScore) {
          bestScore = score;
          bestBlob = {
            x0: minX * GRID_STEP,
            y0: minY * GRID_STEP,
            x1: (maxX + 1) * GRID_STEP,
            y1: (maxY + 1) * GRID_STEP,
            cx: ((minX + maxX) * 0.5) * GRID_STEP,
            cy: ((minY + maxY) * 0.5) * GRID_STEP
          };
        }
      }
    }

    if (!bestBlob) {
      camState.lastResult.detected = false;
      camState.stableFrames = 0;
      return;
    }

    // 3. 360° 極座標外輪廓由外向內掃描 + 圓心亞像素迭代收斂
    let cx = bestBlob.cx;
    let cy = bestBlob.cy;
    const maxSearchR = Math.min(
      Math.max(bestBlob.x1 - bestBlob.x0, bestBlob.y1 - bestBlob.y0) * 0.62,
      Math.min(PROC_W, PROC_H) * 0.47
    );
    const minSearchR = Math.max(8, maxSearchR * 0.22);
    const radii = new Float32Array(RAY_COUNT);

    for (let iter = 0; iter < 2; iter++) {
      let cosSum = 0, sinSum = 0;
      for (let k = 0; k < RAY_COUNT; k++) {
        const dx = COS_TABLE[k], dy = SIN_TABLE[k];
        let foundR = minSearchR;
        for (let r = maxSearchR; r >= minSearchR; r -= 0.75) {
          const px = Math.round(cx + dx * r);
          const py = Math.round(cy + dy * r);
          if (px < 1 || px >= PROC_W - 1 || py < 1 || py >= PROC_H - 1) continue;
          const lum = gray[py * PROC_W + px];
          if (isForeground(lum)) {
            foundR = r;
            break;
          }
        }
        radii[k] = foundR;
        cosSum += foundR * dx;
        sinSum += foundR * dy;
      }
      // 一階傅立葉偏心修正，使圓心精準收斂至齒輪節圓中心
      cx += (cosSum * 1.6) / RAY_COUNT;
      cy += (sinSum * 1.6) / RAY_COUNT;
    }

    // 計算齒頂圓半徑 (rTip)、齒根圓半徑 (rRoot) 與節圓半徑 (rPitch)
    const sortedR = Array.from(radii).sort((a, b) => a - b);
    const rRoot = sortedR[Math.floor(RAY_COUNT * 0.16)];
    const rTip = sortedR[Math.floor(RAY_COUNT * 0.86)];
    const rPitch = (rRoot + rTip) * 0.5;
    const toothDepth = rTip - rRoot;

    if (rTip < 16 || toothDepth < rPitch * 0.035 || toothDepth > rPitch * 0.68) {
      camState.lastResult.detected = false;
      camState.stableFrames = 0;
      return;
    }

    // 4. 結合外輪廓半徑波形與節圓亮度環信號，提升小齒數與高齒數辨識穩定度
    const rawWave = new Float32Array(RAY_COUNT);
    for (let k = 0; k < RAY_COUNT; k++) {
      const px = Math.min(PROC_W - 1, Math.max(0, Math.round(cx + COS_TABLE[k] * rPitch)));
      const py = Math.min(PROC_H - 1, Math.max(0, Math.round(cy + SIN_TABLE[k] * rPitch)));
      const lum = gray[py * PROC_W + px];
      const pitchFg = isDarkGear ? (thresh - lum) : (lum - thresh);
      const normR = (radii[k] - rPitch) / Math.max(1, toothDepth);
      rawWave[k] = normR * 0.72 + (pitchFg / 128) * 0.28;
    }

    // 環狀去趨勢 (消除相機傾斜造成的橢圓低頻基線) 與平滑濾波
    const detrended = new Float32Array(RAY_COUNT);
    const HALF_WIN = 14;
    for (let k = 0; k < RAY_COUNT; k++) {
      let localMean = 0;
      for (let j = -HALF_WIN; j <= HALF_WIN; j++) {
        localMean += rawWave[(k + j + RAY_COUNT) % RAY_COUNT];
      }
      detrended[k] = rawWave[k] - localMean / (HALF_WIN * 2 + 1);
    }

    const smoothWave = new Float32Array(RAY_COUNT);
    let sqSum = 0;
    for (let k = 0; k < RAY_COUNT; k++) {
      const v =
        0.2 * detrended[(k - 2 + RAY_COUNT) % RAY_COUNT] +
        0.25 * detrended[(k - 1 + RAY_COUNT) % RAY_COUNT] +
        0.3 * detrended[k] +
        0.25 * detrended[(k + 1) % RAY_COUNT];
      smoothWave[k] = v;
      sqSum += v * v;
    }
    const waveRms = Math.sqrt(sqSum / RAY_COUNT) || 1e-4;

    // 5. 頻域 DFT 諧波分析求出主週期齒數 (specTeeth: 8 ~ 96 齒)
    let bestZ = 18, maxHarmonicAmp = 0, totalHarmonicAmp = 0;
    for (let z = 8; z <= 96; z++) {
      let re = 0, im = 0;
      const freqStep = (2 * Math.PI * z) / RAY_COUNT;
      for (let k = 0; k < RAY_COUNT; k += 2) {
        const ang = freqStep * k;
        re += smoothWave[k] * Math.cos(ang);
        im -= smoothWave[k] * Math.sin(ang);
      }
      const amp = Math.hypot(re, im);
      totalHarmonicAmp += amp;
      if (amp > maxHarmonicAmp) {
        maxHarmonicAmp = amp;
        bestZ = z;
      }
    }
    const avgHarmonicAmp = totalHarmonicAmp / 89;
    const spectralSNR = maxHarmonicAmp / Math.max(1e-5, avgHarmonicAmp);

    // 6. 輪廓齒頂峰值搜尋與 2D 齒尖座標標記
    const expectedStep = RAY_COUNT / bestZ;
    const minPeakDist = Math.max(3, Math.round(expectedStep * 0.62));
    const promThresh = (camState.prominencePct / 100) * waveRms * 1.45;

    const peakIndices = [];
    for (let k = 0; k < RAY_COUNT; k++) {
      const v = smoothWave[k];
      if (v < promThresh) continue;
      const vPrev = smoothWave[(k - 1 + RAY_COUNT) % RAY_COUNT];
      const vNext = smoothWave[(k + 1) % RAY_COUNT];
      if (v >= vPrev && v >= vNext) {
        if (peakIndices.length === 0) {
          peakIndices.push(k);
        } else {
          const prevK = peakIndices[peakIndices.length - 1];
          if (k - prevK >= minPeakDist) {
            peakIndices.push(k);
          } else if (v > smoothWave[prevK]) {
            peakIndices[peakIndices.length - 1] = k;
          }
        }
      }
    }
    // 檢查首尾跨越 360° 邊界的重複峰值
    if (peakIndices.length > 1) {
      const firstK = peakIndices[0];
      const lastK = peakIndices[peakIndices.length - 1];
      if ((firstK + RAY_COUNT - lastK) < minPeakDist) {
        if (smoothWave[lastK] > smoothWave[firstK]) peakIndices.shift();
        else peakIndices.pop();
      }
    }

    const peakTeeth = peakIndices.length;
    const relDepth = toothDepth / Math.max(1, rTip);
    const circularity = Math.max(0, Math.min(100, (1 - toothDepth / (rTip * 1.15)) * 100));

    let rawFusedTeeth = (spectralSNR > 2.35 && Math.abs(peakTeeth - bestZ) <= 2) ? bestZ : peakTeeth;

    // 7. 查詢齒輪資料庫特徵比對加成
    const dbMatch = queryGearDatabaseBoost(rawFusedTeeth, relDepth, circularity);
    const fusedTeeth = dbMatch.matchedTeeth;

    // 多幀滑動穩定化濾波
    if (!camState.frozen && fusedTeeth >= 6 && fusedTeeth <= 120) {
      camState.historyBuf.push(fusedTeeth);
      if (camState.historyBuf.length > 18) camState.historyBuf.shift();
    }

    const freqMap = {};
    let modeTeeth = fusedTeeth, modeCount = 0;
    for (const val of camState.historyBuf) {
      freqMap[val] = (freqMap[val] || 0) + 1;
      if (freqMap[val] > modeCount) {
        modeCount = freqMap[val];
        modeTeeth = val;
      }
    }

    const stabilityRatio = camState.historyBuf.length > 0 ? modeCount / camState.historyBuf.length : 0.6;
    const baseConf = Math.min(1, spectralSNR / 3.4) * 50 + stabilityRatio * 36;
    const confidence = Math.round(
      Math.max(15, Math.min(99, baseConf + dbMatch.boost))
    );

    const contourPts = [];
    for (let k = 0; k < RAY_COUNT; k += 2) {
      contourPts.push({
        x: cx + COS_TABLE[k] * radii[k],
        y: cy + SIN_TABLE[k] * radii[k]
      });
    }

    const toothTips = peakIndices.map(k => ({
      x: cx + COS_TABLE[k] * rTip,
      y: cy + SIN_TABLE[k] * rTip,
      ang: (k * 2 * Math.PI) / RAY_COUNT
    }));

    camState.lastResult = {
      detected: true,
      stableTeeth: modeTeeth,
      peakTeeth,
      specTeeth: bestZ,
      confidence,
      dbBoost: dbMatch.boost,
      circularity,
      relDepth,
      cx,
      cy,
      rTip,
      rRoot,
      rPitch,
      bbox: {
        x: cx - rTip * 1.08,
        y: cy - rTip * 1.08,
        w: rTip * 2.16,
        h: rTip * 2.16
      },
      contourPts,
      toothTips,
      waveSignal: smoothWave
    };

    // 追蹤穩定幀數：當拍攝辨識穩定鎖定齒輪齒數後，自動提供判斷結果並彈出右下角「此結果是否正確？」驗證視窗
    if (!camState.frozen && !camState.verifyPopupOpen) {
      if (modeTeeth === camState.lastStableTeeth && confidence >= 78 && camState.historyBuf.length >= 14) {
        camState.stableFrames++;
      } else {
        camState.lastStableTeeth = modeTeeth;
        camState.stableFrames = 1;
      }

      if (
        camState.stableFrames >= 45 &&
        performance.now() > camState.verifyCooldownUntil &&
        !isAccuracyTargetReached()
      ) {
        camState.stableFrames = 0;
        triggerVerifyPopup(true);
      }
    }
  }

  function updateCameraSidebarDOM() {
    const res = camState.lastResult;
    const badge = document.getElementById('camDetectBadge');
    const teethEl = document.getElementById('camResTeeth');
    const confBadge = document.getElementById('camConfBadge');
    const confBar = document.getElementById('camConfBar');
    const methodHint = document.getElementById('camMethodHint');
    const fpsEl = document.getElementById('valCamFpsReadout');
    const liveFpsBadge = document.getElementById('camLiveFpsBadge');
    const dbBoostEl = document.getElementById('valCamDbBoost');
    const sysAccEl = document.getElementById('valCamSysAcc');
    const dbTargetBadge = document.getElementById('camDbTargetBadge');
    const dbAccProgText = document.getElementById('valDbAccProgressText');
    const dbAccBar = document.getElementById('valDbAccBar');
    const stTitle = document.getElementById('stTitle');
    const stBadge = document.getElementById('stBadge');
    const stDetail = document.getElementById('stDetail');

    const dispFps = Math.round(camState.fpsSmooth);
    const sysAcc = getSystemRecognitionAccuracy();
    const dbCount = camState.gearDb.length;
    const isReached = isAccuracyTargetReached();

    if (fpsEl) fpsEl.textContent = `${dispFps} FPS`;
    if (liveFpsBadge) {
      liveFpsBadge.textContent = camState.frozen ? `FROZEN · LOCKED` : `${dispFps} FPS · LIVE`;
    }

    if (dbBoostEl) {
      dbBoostEl.textContent = state.lang === 'en'
        ? `+${(res.dbBoost || 0).toFixed(1)}% (${dbCount} samples)`
        : `+${(res.dbBoost || 0).toFixed(1)}% (${dbCount} 筆)`;
    }
    if (sysAccEl) {
      sysAccEl.textContent = formatAccuracy();
    }
    if (dbTargetBadge) {
      dbTargetBadge.textContent = isReached ? t('camDbStatusReached') : t('camDbStatusLearning');
      dbTargetBadge.className = 'badge ' + (isReached ? 'badge--success' : 'badge--neutral');
    }
    if (dbAccProgText) {
      dbAccProgText.textContent = formatAccuracy();
    }
    if (dbAccBar) {
      dbAccBar.style.width = `${sysAcc === null ? 0 : sysAcc}%`;
      dbAccBar.classList.toggle('is-done', isReached);
      dbAccBar.parentElement.setAttribute('aria-valuenow', String(sysAcc === null ? 0 : Math.round(sysAcc)));
    }

    if (!res.detected || res.stableTeeth < 6) {
      badge.textContent = t('camDetectWaiting');
      badge.className = 'badge badge--warning';
      teethEl.textContent = '--';
      confBadge.textContent = `${t('camConfPrefix')} 0%`;
      confBar.style.width = '0%';
      confBar.classList.remove('is-done');
      if (methodHint) {
        methodHint.textContent = state.lang === 'en'
          ? 'Contour Peaks: -- T | Spectral: -- T | Circularity: --%'
          : '輪廓峰值: -- 齒 | 頻域週期: -- 齒 | 圓度: --%';
      }
      document.getElementById('valCamOuterPx').textContent = '-- / -- px';

      stTitle.textContent = t('navMode4');
      stBadge.textContent = t('camDetectWaiting');
      stBadge.className = 'badge badge--warning';
      stDetail.style.color = 'var(--color-warning)';
      stDetail.textContent = state.lang === 'en'
        ? 'Aim camera at a gear with clear background contrast'
        : '請將齒輪置於鏡頭畫面中，並保持齒緣與背景具清晰對比';
      return;
    }

    const Z = res.stableTeeth;

    badge.textContent = res.confidence >= 80 ? t('camDetectLocked') : t('camDetectTracking');
    badge.className = 'badge ' + (res.confidence >= 80 ? 'badge--success' : 'badge--primary');
    teethEl.textContent = String(Z);
    confBadge.textContent = `${t('camConfPrefix')} ${res.confidence}%`;
    confBadge.className = 'badge ' + (res.confidence >= 80 ? 'badge--success' : 'badge--warning');
    confBar.style.width = `${res.confidence}%`;
    confBar.classList.toggle('is-done', res.confidence >= 80);

    methodHint.textContent = state.lang === 'en'
      ? `Contour Peaks: ${res.peakTeeth}T | Spectral: ${res.specTeeth}T | Circularity: ${res.circularity.toFixed(0)}%`
      : `輪廓峰值: ${res.peakTeeth} 齒 | 頻域週期: ${res.specTeeth} 齒 | 圓度: ${res.circularity.toFixed(0)}%`;

    document.getElementById('valCamOuterPx').textContent = `${(res.rTip * 2).toFixed(0)} / ${(res.rRoot * 2).toFixed(0)} px`;

    stTitle.textContent = `${t('navMode4')} (${dispFps} FPS)`;
    stBadge.textContent = `${Z}T · ${res.confidence}%`;
    stBadge.className = 'badge ' + (res.confidence >= 80 ? 'badge--success' : 'badge--primary');
    stDetail.style.color = 'var(--color-success)';
    stDetail.textContent = state.lang === 'en'
      ? `Detected Gear: ${Z} Teeth (T) | Confidence (est.): ${res.confidence}% | Verified: ${formatAccuracy()}`
      : `辨識結果: ${Z} 齒 (T) | 估計信心度: ${res.confidence}% | 實測: ${formatAccuracy()}`;
  }

  function drawCameraCounterMode(rect) {
    let sourceEl = null;
    let srcW = 640, srcH = 480;

    if (camState.sourceMode === 'camera' && camVideo.readyState >= 2) {
      sourceEl = camVideo;
      srcW = camVideo.videoWidth || 1280;
      srcH = camVideo.videoHeight || 720;
    } else if (camState.sourceMode === 'photo' && camState.uploadedImage) {
      sourceEl = camState.uploadedImage;
      srcW = camState.uploadedImage.naturalWidth || 640;
      srcH = camState.uploadedImage.naturalHeight || 480;
    } else {
      renderSimulatedGearFrame();
      sourceEl = simCanvas;
      srcW = simCanvas.width;
      srcH = simCanvas.height;
    }

    runGearVisionPipeline(sourceEl);
    updateCameraSidebarDOM();

    // 計算等比例置中繪製區域
    const scale = Math.min(rect.width / srcW, rect.height / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const offX = (rect.width - drawW) * 0.5;
    const offY = (rect.height - drawH) * 0.5;

    ctx.fillStyle = paint.black;
    ctx.fillRect(0, 0, rect.width, rect.height);
    ctx.drawImage(procCanvas, offX, offY, drawW, drawH);

    // 座標轉換：procCanvas (384x288) -> 畫布顯示像素
    const sx = drawW / PROC_W;
    const sy = drawH / PROC_H;
    const p2c = (px, py) => ({ x: offX + px * sx, y: offY + py * sy });

    // 若為中央導引框模式，繪製導引準星圓框
    if (camState.roiMode === 'guide') {
      ctx.save();
      ctx.strokeStyle = alpha('white', 0.28);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(rect.width / 2, rect.height / 2, Math.min(drawW, drawH) * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const res = camState.lastResult;
    if (res.detected && res.stableTeeth >= 6) {
      const center = p2c(res.cx, res.cy);
      const rTipPx = res.rTip * sx;
      const rPitchPx = res.rPitch * sx;
      const rRootPx = res.rRoot * sx;

      // 1. 繪製物件辨識 Bounding Box 與角落強化標記
      if (res.bbox) {
        const tl = p2c(res.bbox.x, res.bbox.y);
        const bw = res.bbox.w * sx;
        const bh = res.bbox.h * sy;
        ctx.save();
        ctx.strokeStyle = alpha('primary', 0.55);
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(tl.x, tl.y, bw, bh);
        ctx.setLineDash([]);

        // 四角粗框
        const cl = Math.min(22, bw * 0.12);
        ctx.strokeStyle = paint.primary;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(tl.x, tl.y + cl); ctx.lineTo(tl.x, tl.y); ctx.lineTo(tl.x + cl, tl.y);
        ctx.moveTo(tl.x + bw - cl, tl.y); ctx.lineTo(tl.x + bw, tl.y); ctx.lineTo(tl.x + bw, tl.y + cl);
        ctx.moveTo(tl.x, tl.y + bh - cl); ctx.lineTo(tl.x, tl.y + bh); ctx.lineTo(tl.x + cl, tl.y + bh);
        ctx.moveTo(tl.x + bw - cl, tl.y + bh); ctx.lineTo(tl.x + bw, tl.y + bh); ctx.lineTo(tl.x + bw, tl.y + bh - cl);
        ctx.stroke();

        // 頂部辨識物件標籤
        const tagTxt = `GEAR OBJECT · ${res.stableTeeth}T (${res.confidence}%)`;
        ctx.font = `700 12px ${paint.mono}`;
        const tw = ctx.measureText(tagTxt).width + 14;
        ctx.fillStyle = paint.primary;
        ctx.beginPath();
        ctx.roundRect(tl.x, Math.max(58, tl.y - 24), tw, 21, 4);
        ctx.fill();
        ctx.fillStyle = paint.white;
        ctx.fillText(tagTxt, tl.x + 7, Math.max(58, tl.y - 24) + 15);
        ctx.restore();
      }

      // 2. 繪製辨識出的齒輪真實外輪廓線 (綠色高亮輪廓)
      if (res.contourPts.length > 2) {
        ctx.save();
        ctx.beginPath();
        res.contourPts.forEach((pt, idx) => {
          const p = p2c(pt.x, pt.y);
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
        ctx.strokeStyle = alpha('success', 0.88);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = alpha('success', 0.08);
        ctx.fill();
        ctx.restore();
      }

      // 3. 繪製節圓 (Pitch Circle)、齒根圓與中心十字準星
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = alpha('info', 0.75);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(center.x, center.y, rPitchPx, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = alpha('white', 0.25);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(center.x, center.y, rRootPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      drawCenterMarker(center, true);

      // 4. 在每一個辨識到的齒頂位置繪製計數標記點與每 5 齒編號
      ctx.save();
      res.toothTips.forEach((tip, i) => {
        const tp = p2c(tip.x, tip.y);
        const isFifth = (i + 1) % 5 === 0 || i === 0;
        ctx.beginPath();
        ctx.arc(tp.x, tp.y, isFifth ? 4.2 : 2.8, 0, Math.PI * 2);
        ctx.fillStyle = isFifth ? paint.primary : paint.success;
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = paint.black;
        ctx.stroke();

        if (isFifth) {
          const lx = center.x + Math.cos(tip.ang) * (rTipPx + 14);
          const ly = center.y + Math.sin(tip.ang) * (rTipPx + 14);
          ctx.fillStyle = paint.white;
          ctx.font = `700 10.5px ${paint.mono}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`#${i + 1}`, lx, ly);
        }
      });
      ctx.restore();

      // 5. 底部即時 360° 齒輪輪廓展開波形圖 (Polar Contour Waveform)
      const waveW = Math.min(560, rect.width - 32);
      const waveH = 54;
      const waveX = (rect.width - waveW) * 0.5;
      const waveY = rect.height - waveH - 12;

      ctx.save();
      ctx.fillStyle = alpha('black', 0.88);
      ctx.strokeStyle = alpha('white', 0.16);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(waveX, waveY, waveW, waveH, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = paint.muted;
      ctx.font = `600 10.5px ${paint.mono}`;
      ctx.textAlign = 'left';
      ctx.fillText(
        `360° CONTOUR PROFILE  |  COUNTED: ${res.stableTeeth} TEETH`,
        waveX + 10,
        waveY + 14
      );

      ctx.beginPath();
      const plotX0 = waveX + 10;
      const plotW = waveW - 20;
      const plotMidY = waveY + 35;
      for (let k = 0; k < RAY_COUNT; k += 2) {
        const px = plotX0 + (k / RAY_COUNT) * plotW;
        const py = plotMidY - Math.max(-14, Math.min(14, res.waveSignal[k] * 26));
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = paint.success;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }
  }

  function cameraLoop60fps(now) {
    if (state.mode !== 4) {
      camState.rafId = null;
      return;
    }
    const dt = now - camState.lastFrameTs;
    camState.lastFrameTs = now;
    if (dt > 0 && dt < 250) {
      const instFps = Math.min(60, 1000 / dt);
      camState.fpsSmooth = camState.fpsSmooth * 0.9 + instFps * 0.1;
    }
    const rect = syncCanvasAspect();
    drawCameraCounterMode(rect);
    camState.rafId = requestAnimationFrame(cameraLoop60fps);
  }

  function renderCamDbList() {
    const box = document.getElementById('camDbList');
    if (!box) return;
    if (!camState.gearDb || camState.gearDb.length === 0) {
      box.innerHTML = `<div class="field-hint">${t('camDbEmpty')}</div>`;
      return;
    }
    const isEn = state.lang === 'en';
    box.innerHTML = camState.gearDb.map((item, idx) => `
      <div class="cam-log-item">
        <div class="db-sample-left">
          ${item.thumb ? `<img class="db-sample-thumb" src="${item.thumb}" alt="${item.teeth}T" />` : ''}
          <div>
            <strong class="cam-log-title">#0${camState.gearDb.length - idx} · ${item.teeth} ${isEn ? 'Teeth (T)' : '齒 (T)'}</strong>
            <div class="cam-log-meta">${isEn ? `Circularity: ${item.circularity || 85}% · Verified in DB` : `圓度: ${item.circularity || 85}% · 已驗證入庫`}</div>
          </div>
        </div>
        <span class="cam-log-time">${item.time || ''}</span>
      </div>
    `).join('');
  }

  function updateAll() {
    const stTitle = document.getElementById('stTitle');
    const stBadge = document.getElementById('stBadge');
    const stDetail = document.getElementById('stDetail');

    if (state.mode === 0 || state.mode === 5 || CALC_MODES[state.mode]) return;
    if (state.mode === 4) {
      draw();
      return;
    }

    if (state.mode === 3) {
      renderGearChain();
      const sb = document.getElementById('topbarSpecBadge');
      if (sb) sb.textContent = ratioSpecText();
      const gSol = solveGearRatioSystem();
      lastGearSolve = gSol;

      const ratioMain = document.getElementById('ratioMainValue');
      const ratioSub = document.getElementById('ratioSubDetail');
      const ratioBadge = document.getElementById('ratioDirBadge');

      if (!gSol.valid) {
        ratioMain.textContent = '-- : --';
        ratioBadge.textContent = t('ratioStandby');
        ratioBadge.className = 'badge badge--warning';
        const msg = gSol.reason === 'no_in_out' ? t('ratioNoInOut') : (gSol.reason === 'conflict' ? t('ratioConflict').replace('{n}', gSol.at + 1) : gSol.reason === 'badLink' ? t('ratioBadLink') : t('ratioUnconnected'));
        ratioSub.textContent = msg;

        stTitle.textContent = t('navMode3');
        stBadge.textContent = t('ratioStandby');
        stBadge.className = 'badge badge--warning';
        stDetail.style.color = 'var(--color-warning)';
        stDetail.style.fontSize = '11.5px';
        stDetail.textContent = msg;
      } else {
        const redRatio = gSol.reductionRatio;
        const speedMult = gSol.outputSpeed;
        const dirText = gSol.dir === 1 ? t('ratioSameDir') : t('ratioRevDir');

        ratioMain.textContent = `1 : ${ redRatio.toFixed(2) }  (${ speedMult.toFixed(2) }x)`;
        ratioBadge.textContent = dirText;
        ratioBadge.className = 'badge badge--success';
        ratioSub.innerHTML = `${t('ratioSpeedMult')} <b>${speedMult.toFixed(3)}x</b> | ${t('ratioTorqueMult')} <b>${redRatio.toFixed(3)}x</b><br/><span class="ratio-result-note">${escapeHtml(gSol.pathStr)}</span>`;

        stTitle.textContent = `${t('navMode3')} (${dirText})`;
        stBadge.textContent = 'SOLVED';
        stBadge.className = 'badge badge--success';
        stDetail.style.color = 'var(--color-success)';
        const fullText = `Ratio = 1 : ${redRatio.toFixed(2)} | ${gSol.pathStr}`;
        stDetail.style.fontSize = fullText.length > 65 ? '11px' : '11.5px';
        stDetail.textContent = fullText;
      }

      draw();
      return;
    }

    stDetail.style.fontSize = '11.5px';

    if (locusDirty) rebuildLocusCache();
    const sol = solveBelt();
    lastSol = sol;

    document.getElementById('inPdText').textContent = `PD: ${(sol.pIn.r * 2).toFixed(2)} mm (${(sol.pIn.r * 2 / MM_PER_IN).toFixed(3)} in)`;
    document.getElementById('outPdText').textContent = `PD: ${(sol.pOut.r * 2).toFixed(2)} mm (${(sol.pOut.r * 2 / MM_PER_IN).toFixed(3)} in)`;
    document.getElementById('kpiCenterDist').textContent = `${sol.mainD.toFixed(2)} mm`;

    if (state.idlers.length === 0) {
      updateZeroIdlerReadoutDOM();
    }

    if (!sol.valid) {
      document.getElementById('resIntUp').textContent = t('overlapErr');
      document.getElementById('resExact').textContent = t('pullApartErr');
      document.getElementById('resIntDown').textContent = t('overlapErr');
      draw();
      return;
    }

    const L = sol.totalLen;
    const intUp = Math.floor(L) + 1;
    const intDown = Math.ceil(L) - 1;
    const t5Up = Math.ceil(L / PITCH), t5Down = Math.floor(L / PITCH);
    const tUnit = t('unitTeeth');

    document.getElementById('resIntUp').textContent = `${intUp} mm`;
    document.getElementById('resStdUp').textContent = `${t('stdUpper')} ${t5Up} ${tUnit} (${t5Up * 5} mm)`;
    document.getElementById('resExact').textContent = `${L.toFixed(2)} mm`;
    document.getElementById('resExactTeeth').textContent = `${(L / PITCH).toFixed(2)} ${tUnit} (${(L / MM_PER_IN).toFixed(2)} in)`;
    document.getElementById('resIntDown').textContent = `${intDown} mm`;
    document.getElementById('resStdDown').textContent = `${t('stdLower')} ${t5Down} ${tUnit} (${t5Down * 5} mm)`;

    const inTIM = (state.inTeeth * sol.pIn.wrapAngle) / (2 * Math.PI);
    const outTIM = (state.outTeeth * sol.pOut.wrapAngle) / (2 * Math.PI);
    const meshOk = inTIM >= 6 && outTIM >= 6;
    const meshBadge = document.getElementById('kpiMeshBadge');
    meshBadge.textContent = meshOk ? `1 : ${(state.outTeeth / state.inTeeth).toFixed(2)}` : 'LOW TIM (<6)';
    meshBadge.className = 'badge ' + (meshOk ? 'badge--success' : 'badge--warning');

    document.getElementById('wrapBar').textContent =
      `${t('meshWrap')} ${inTIM.toFixed(1)}T | ${t('meshOut')} ${outTIM.toFixed(1)}T`;

    if (state.idlers.length === 0) {
      const exactC = solveZeroIdlerCenterDist(state.inTeeth, state.outTeeth, state.targetLen);
      stTitle.textContent = `${t('stZeroTitle')} ${state.targetLen.toFixed(1)} mm (${(state.targetLen / 5).toFixed(0)}T)`;
      if (exactC === null) {
        stBadge.textContent = 'TOO SHORT';
        stBadge.className = 'badge badge--danger';
        stDetail.style.color = 'var(--color-danger)';
        stDetail.textContent = t('stZeroShort');
      } else {
        stBadge.textContent = 'X/Y SOLVED';
        stBadge.className = 'badge badge--primary';
        stDetail.style.color = 'var(--color-success)';
        stDetail.textContent = `${t('stZeroSolved')} X = ${state.dx.toFixed(2)} mm, Y = ${state.dy.toFixed(2)} mm (C = ${sol.mainD.toFixed(2)} mm)`;
      }
    } else if (state.mode === 1) {
      const diff = L - state.targetLen;
      stTitle.textContent = `${t('stMode1Title')} ${state.targetLen.toFixed(1)} mm (${(state.targetLen / 5).toFixed(0)}T)`;
      if (Math.abs(diff) <= 0.4) {
        stBadge.textContent = 'OPTIMAL';
        stBadge.className = 'badge badge--success';
        stDetail.style.color = 'var(--color-success)';
        stDetail.textContent = `${t('stOptimal')} ${L.toFixed(2)} mm (${t('stErrDiff')} ${diff >= 0 ? '+' : ''}${diff.toFixed(2)} mm)`;
      } else if (diff < 0) {
        stBadge.textContent = 'LOOSE';
        stBadge.className = 'badge badge--warning';
        stDetail.style.color = 'var(--color-warning)';
        stDetail.textContent = `${t('stLoose')} ${(-diff).toFixed(2)} mm (${t('stCurrent')} ${L.toFixed(2)} mm)`;
      } else {
        stBadge.textContent = 'OVER-TIGHT';
        stBadge.className = 'badge badge--danger';
        stDetail.style.color = 'var(--color-danger)';
        stDetail.textContent = `${t('stTight')} +${diff.toFixed(2)} mm (${t('stCurrent')} ${L.toFixed(2)} mm)`;
      }
    } else {
      stTitle.textContent = t('stMode2Title');
      stBadge.textContent = 'CALCULATED';
      stBadge.className = 'badge badge--primary';
      stDetail.style.color = 'var(--text-primary)';
      stDetail.textContent = `${t('stMode2Body')} ${intUp} mm | ${t('stMode2Exact')} ${L.toFixed(2)} mm | ${t('stMode2Lower')} ${intDown} mm`;
    }

    draw();
  }

  // =========================================================================
  // Canvas 視覺化渲染
  // =========================================================================
  function w2s(wx, wy) { return { x: view.ox + wx * view.scale, y: view.oy - wy * view.scale }; }
  function s2w(sx, sy) { return { x: (sx - view.ox) / view.scale, y: (view.oy - sy) / view.scale }; }

  function resetView() {
    const rect = syncCanvasAspect();
    lastCanvasCssW = rect.width;
    lastCanvasCssH = rect.height;

    if (state.mode === 4) {
      draw();
      return;
    }

    const padX = Math.min(165, Math.max(52, rect.width * 0.22));
    const padY = Math.min(175, Math.max(78, rect.height * 0.25));
    const topHudShift = rect.width <= 820 ? 12 : 4;

    if (state.mode === 3) {
      let minX = -60, maxX = 60, minY = -50, maxY = 50;
      state.gearNodes.forEach((n, idx) => {
        const r = nodeR(n) + 15;
        if (idx === 0) {
          minX = n.x - r; maxX = n.x + r;
          minY = n.y - r; maxY = n.y + r;
        } else {
          minX = Math.min(minX, n.x - r); maxX = Math.max(maxX, n.x + r);
          minY = Math.min(minY, n.y - r); maxY = Math.max(maxY, n.y + r);
        }
      });
      const sx = Math.max(40, rect.width - padX) / Math.max(70, maxX - minX);
      const sy = Math.max(40, rect.height - padY) / Math.max(70, maxY - minY);
      view.scale = Math.max(0.45, Math.min(5.5, Math.min(sx, sy)));
      view.ox = rect.width / 2 - ((minX + maxX) / 2) * view.scale;
      view.oy = rect.height / 2 + ((minY + maxY) / 2) * view.scale + (rect.width <= 820 ? topHudShift : -16);
      draw();
      return;
    }

    let minX = Math.min(0, state.dx) - 42, maxX = Math.max(0, state.dx) + 42;
    let minY = Math.min(0, state.dy) - 42, maxY = Math.max(0, state.dy) + 42;
    state.idlers.forEach(it => {
      minX = Math.min(minX, it.x - it.od); maxX = Math.max(maxX, it.x + it.od);
      minY = Math.min(minY, it.y - it.od); maxY = Math.max(maxY, it.y + it.od);
    });
    const sx = Math.max(40, rect.width - padX) / Math.max(70, maxX - minX);
    const sy = Math.max(40, rect.height - padY) / Math.max(70, maxY - minY);
    view.scale = Math.max(0.45, Math.min(6, Math.min(sx, sy)));
    view.ox = rect.width / 2 - ((minX + maxX) / 2) * view.scale;
    view.oy = rect.height / 2 + ((minY + maxY) / 2) * view.scale + topHudShift;
    draw();
  }

  // 畫布上方浮動工具列蓋住的高度（手機版工具列不浮在畫布上，為 0）
  function hudInset() {
    const cv = ctx.canvas;
    const hud = cv && cv.parentElement ? cv.parentElement.querySelector('.canvas-hud-row') : null;
    if (!hud || !cv || getComputedStyle(hud).position !== 'absolute') return 0;
    return Math.max(0, hud.getBoundingClientRect().bottom - cv.getBoundingClientRect().top + 6);
  }
  function drawGrid(rect) {
    const step = view.scale > 1.8 ? 10 : 25;
    const tl = s2w(0, 0), br = s2w(rect.width, rect.height);

    ctx.save();
    ctx.lineWidth = 1;
    for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
      const sx = w2s(x, 0).x;
      if (x === 0) continue; // 座標軸另外畫
      ctx.strokeStyle = alpha('text', 0.05);
      ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, rect.height); ctx.stroke();
    }
    for (let y = Math.floor(br.y / step) * step; y <= tl.y; y += step) {
      const sy = w2s(0, y).y;
      if (y === 0) continue;
      ctx.strokeStyle = alpha('text', 0.05);
      ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(rect.width, sy); ctx.stroke();
    }
    ctx.restore();
    drawAxes(ctx, w2s(0, 0), rect.width, rect.height, paint.muted, getComputedStyle(document.documentElement).getPropertyValue('--font-family').trim() || 'sans-serif', hudInset());
  }

  function drawCenterMarker(c, isHovered = false) {
    ctx.save();
    ctx.translate(c.x, c.y);
    const r = isHovered ? 6.5 : 4.8;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = isHovered ? paint.primary : paint.text;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = paint.bg;
    ctx.stroke();

    ctx.strokeStyle = isHovered ? paint.text : paint.primary;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-r - 3, 0); ctx.lineTo(r + 3, 0);
    ctx.moveTo(0, -r - 3); ctx.lineTo(0, r + 3);
    ctx.stroke();
    ctx.restore();
  }

  function drawPulley(w, label, isDraggableHighlight = false, showCenterIcon = false, isCenterHover = false, customFillHex = null) {
    const c = w2s(w.x, w.y), rPx = w.drawR * view.scale;
    ctx.save();
    ctx.translate(c.x, c.y);

    if (isDraggableHighlight) {
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 1.04 + 5, 0, Math.PI * 2);
      ctx.strokeStyle = paint.primary;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    ctx.beginPath(); ctx.arc(0, 0, rPx * 1.04, 0, Math.PI * 2);
    ctx.fillStyle = paint.surface1; ctx.fill(); ctx.strokeStyle = isDraggableHighlight ? paint.primary : paint.muted; ctx.lineWidth = 1.5; ctx.stroke();

    ctx.beginPath(); ctx.arc(0, 0, rPx * 0.93, 0, Math.PI * 2);
    ctx.fillStyle = customFillHex || paint.pulley;
    ctx.fill();

    ctx.fillStyle = paint.bg;
    for (let i = 0; i < w.teeth; i++) {
      const a = (i * 2 * Math.PI) / w.teeth;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * rPx * 0.96, Math.sin(a) * rPx * 0.96, Math.max(1.5, (rPx * Math.PI) / (w.teeth * 2.3)), 0, Math.PI * 2);
      ctx.fill();
    }

    const hexR = Math.min(rPx * 0.45, Math.max(6 * view.scale, 8));
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      if (i === 0) ctx.moveTo(Math.cos(a) * hexR, Math.sin(a) * hexR);
      else ctx.lineTo(Math.cos(a) * hexR, Math.sin(a) * hexR);
    }
    ctx.closePath(); ctx.fillStyle = paint.surface2; ctx.fill(); ctx.strokeStyle = paint.bg; ctx.stroke();
    ctx.restore();

    if (showCenterIcon) {
      drawCenterMarker(c, isCenterHover);
    }

    if (label) {
      ctx.fillStyle = isDraggableHighlight ? paint.primary : paint.text;
      ctx.font = `600 12px ${paint.font}`;
      ctx.textAlign = 'center';
      ctx.fillText(label, c.x, w.role === 'in' ? c.y + rPx + 20 : c.y - rPx - 12);
    }
  }

  function drawToothedGear(node, idx, isHovered = false, isCenterHover = false, labelOffset = 0, labelBaseRadiusPx = null) {
    const c = w2s(node.x, node.y);
    const pitchR = nodeR(node);
    const rPx = pitchR * view.scale;
    const teeth = node.teeth;
    const modulePx = (25.4 / gearDP(node)) * view.scale; // 模數 = 25.4 ÷ DP（mm）
    const addendum = Math.min(rPx * 0.22, modulePx * 0.95);
    const dedendum = Math.min(rPx * 0.25, modulePx * 1.10);
    const outerR = rPx + addendum;
    const rootR = Math.max(4, rPx - dedendum);
    const phase = -(node.phase || 0);

    ctx.save();
    ctx.translate(c.x, c.y);

    if (isHovered) {
      ctx.beginPath();
      ctx.arc(0, 0, outerR + 5, 0, Math.PI * 2);
      ctx.strokeStyle = paint.primary;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    const step = (2 * Math.PI) / teeth;
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
      const aCenter = phase + i * step;
      const a0 = aCenter - step * 0.34;
      const a1 = aCenter - step * 0.16;
      const a2 = aCenter + step * 0.16;
      const a3 = aCenter + step * 0.34;

      if (i === 0) ctx.moveTo(Math.cos(a0) * rootR, Math.sin(a0) * rootR);
      else ctx.lineTo(Math.cos(a0) * rootR, Math.sin(a0) * rootR);
      ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
      ctx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      ctx.lineTo(Math.cos(a3) * rootR, Math.sin(a3) * rootR);
    }
    ctx.closePath();
    ctx.fillStyle = paint.idler;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = paint.bg;
    ctx.stroke();

    ctx.beginPath();
    ctx.setLineDash([4, 3]);
    ctx.arc(0, 0, rPx, 0, Math.PI * 2);
    ctx.strokeStyle = alpha('text', 0.28);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);

    const hexR = Math.min(rootR * 0.48, Math.max(6 * view.scale, 8));
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 6;
      if (i === 0) ctx.moveTo(Math.cos(a) * hexR, Math.sin(a) * hexR);
      else ctx.lineTo(Math.cos(a) * hexR, Math.sin(a) * hexR);
    }
    ctx.closePath();
    ctx.fillStyle = paint.surface1;
    ctx.fill();
    ctx.strokeStyle = paint.bg;
    ctx.stroke();

    ctx.restore();

    drawCenterMarker(c, isCenterHover);
    drawGearNodeLabels(node, idx, c, labelBaseRadiusPx || outerR, labelOffset);
  }

  function drawGearNodeLabels(node, idx, c, outerR, labelOffset = 0) {
    const typeName = isGearType(node) ? `${gearDP(node)}DP ${state.lang === 'en' ? 'Gear' : '齒輪'}`
      : (isSprocket(node) ? `${node.type === 'sprocket35' ? '#35' : '#25'} ${state.lang === 'en' ? 'Sprocket' : '鏈輪'}` : (state.lang === 'en' ? 'Pulley' : '皮帶輪'));
    const customName = (node.name || '').trim();
    const baseText = customName
      ? `#0${idx + 1} ${customName} (${node.teeth}T)`
      : `#0${idx + 1} ${typeName} ${node.teeth}T`;
    const yPos = c.y - outerR - 10 - labelOffset * 18;
    // 名稱平常隱藏（避免互相重疊），滑鼠停在上面、或在清單裡展開這個物件時才顯示；輸入／輸出標籤一直顯示
    const showName = view.hoverGearIdx === idx || view.hoverCenterIdx === idx || gearExpanded === idx || view.ctxTargetGearIdx === idx;

    ctx.save();
    ctx.font = `600 11.5px ${paint.font}`;
    ctx.textAlign = 'center';
    if (showName) {
      const textW = ctx.measureText(baseText).width;
      ctx.fillStyle = alpha('bg', 0.78);
      ctx.beginPath();
      ctx.roundRect(c.x - textW / 2 - 5, yPos - 12, textW + 10, 16, 4);
      ctx.fill();
      ctx.fillStyle = paint.text;
      ctx.fillText(baseText, c.x, yPos);
    }

    if (node.role === 'input' || node.role === 'output') {
      const roleStr = node.role === 'input' ? t('roleInputTag') : t('roleOutputTag');
      const bgCol = node.role === 'input' ? paint.successStrong : paint.primary;
      const badgeW = ctx.measureText(roleStr).width + 12;
      const badgeH = 18;
      const bx = c.x - badgeW / 2;
      const by = c.y + outerR + 8 + labelOffset * 20;

      ctx.fillStyle = bgCol;
      ctx.beginPath();
      ctx.roundRect(bx, by, badgeW, badgeH, 4);
      ctx.fill();

      ctx.fillStyle = paint.white;
      ctx.font = `700 11px ${paint.font}`;
      ctx.fillText(roleStr, c.x, by + 13);
    }
    ctx.restore();
  }

  // 鏈條規格（與 multi-core 的 CHAIN25 / CHAIN35 相同）
  const RATIO_CHAIN = {
    sprocket25: { pitch: 6.35, rollerD: 3.302, plateH: 5.842 },
    sprocket35: { pitch: 9.525, rollerD: 5.08, plateH: 8.839 }
  };
  function drawGearRatioMode() {
    // 先算每條皮帶／鏈條的節線與帶齒／滾子位置，輪子的齒溝要對齊它們
    const toS = (x, y) => w2s(x, y);
    const loops = [];
    const marksByNode = state.gearNodes.map(() => []);
    state.gearLinks.forEach(lk => {
      const na = state.gearNodes[lk.a], nb = state.gearNodes[lk.b];
      if (!na || !nb || (lk.kind !== 'belt' && lk.kind !== 'chain')) return;
      const pts = twoWheelLoop({ x: na.x, y: na.y, r: nodeR(na) }, { x: nb.x, y: nb.y, r: nodeR(nb) });
      if (!pts) return;
      const spec = lk.kind === 'chain' ? RATIO_CHAIN[na.type] || RATIO_CHAIN.sprocket25 : null;
      const pitch = spec ? spec.pitch : PITCH;
      const detail = pitch * view.scale >= (spec ? 5 : 4);
      const marks = detail ? (spec ? placeByChord(pts, pitch, 4000) : placeByArc(pts, pitch)) : [];
      marksByNode[lk.a].push(...marks); marksByNode[lk.b].push(...marks);
      loops.push({ lk, pts, spec, detail });
    });

    const drawOrder = state.gearNodes
      .map((node, idx) => ({ node, idx, r: nodeR(node) }))
      .sort((a, b) => b.r - a.r);

    // 計算同心共軸群組的最大外徑與堆疊層數，確保同軸物件的文字標籤永遠排在最外圈之上且不重疊
    const labelOffsets = new Array(state.gearNodes.length).fill(0);
    const maxCoaxialRadiusPx = new Array(state.gearNodes.length).fill(0);

    for (let i = 0; i < state.gearNodes.length; i++) {
      let count = 0;
      let maxR = nodeR(state.gearNodes[i]) * 1.12;
      for (let j = 0; j < state.gearNodes.length; j++) {
        if (Math.hypot(state.gearNodes[i].x - state.gearNodes[j].x, state.gearNodes[i].y - state.gearNodes[j].y) < 1.0) {
          maxR = Math.max(maxR, nodeR(state.gearNodes[j]) * 1.12);
          if (j < i) count++;
        }
      }
      labelOffsets[i] = count;
      maxCoaxialRadiusPx[i] = maxR * view.scale;
    }

    drawOrder.forEach(({ node, idx, r }) => {
      const isHover = view.hoverGearIdx === idx;
      const isCenterHover = view.hoverCenterIdx === idx;
      const baseLabelRPx = maxCoaxialRadiusPx[idx];
      if (isGearType(node)) {
        drawToothedGear(node, idx, isHover, isCenterHover, labelOffsets[idx], baseLabelRPx);
      } else {
        const c = w2s(node.x, node.y);
        const spec = RATIO_CHAIN[node.type];
        const pitch = spec ? spec.pitch : PITCH;
        const detail = pitch * view.scale >= (spec ? 5 : 4);
        const phase = phaseFrom(marksByNode[idx], node.x, node.y, r);
        ctx.save();
        if (detail) {
          if (spec) tracePoly(ctx, sprocketOutline(node.teeth, r, (pitch * (0.6 + 1 / Math.tan(Math.PI / node.teeth))) / 2, spec.rollerD, phase), node.x, node.y, toS);
          else tracePoly(ctx, htdPulleyOutline(node.teeth, r - 0.5715, phase), node.x, node.y, toS);
        } else {
          ctx.beginPath(); ctx.arc(c.x, c.y, r * view.scale, 0, Math.PI * 2);
        }
        ctx.fillStyle = spec ? paint.surface2 : alpha('primary', 0.16);
        ctx.fill();
        ctx.lineWidth = isHover ? 2.5 : 1.5;
        ctx.strokeStyle = isHover ? paint.primary : (spec ? paint.muted : paint.primary);
        ctx.stroke();
        // 軸孔（六角）
        const hexR = Math.min(r * view.scale * 0.3, Math.max(6 * view.scale, 7));
        ctx.beginPath();
        for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3 + Math.PI / 6; ctx[k ? 'lineTo' : 'moveTo'](c.x + Math.cos(a) * hexR, c.y + Math.sin(a) * hexR); }
        ctx.closePath(); ctx.fillStyle = paint.bg; ctx.fill();
        ctx.restore();
        drawCenterMarker(c, isCenterHover);
        drawGearNodeLabels(node, idx, c, baseLabelRPx, labelOffsets[idx]);
      }
    });

    // 皮帶、鏈條畫在輪子上面：放大時畫齒／鏈板與滾子，縮小時畫一條節線
    loops.forEach(({ lk, pts, spec, detail }) => {
      if (detail && spec) { drawChain(ctx, pts, spec, view.scale, toS, paint, 4000); return; }
      if (detail) { drawBelt(ctx, pts, view.scale, toS, paint); return; }
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, k) => { const q = toS(p.x, p.y); ctx[k ? 'lineTo' : 'moveTo'](q.x, q.y); });
      ctx.closePath();
      ctx.strokeStyle = spec ? paint.muted : paint.primary;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    });

    if (view.linkingFromGearIdx >= 0) {
      const src = state.gearNodes[view.linkingFromGearIdx];
      if (src) {
        const p1 = w2s(src.x, src.y);
        const p2 = w2s(view.linkingMouseWorld.x, view.linkingMouseWorld.y);
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = paint.primary;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // 合併同一幀內的多次重繪請求
  let drawQueued = false;
  function draw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      drawNow();
    });
  }

  function drawNow() {
    if (state.mode === 0 || state.mode === 5 || CALC_MODES[state.mode]) return;
    const rect = syncCanvasAspect();
    ctx.clearRect(0, 0, rect.width, rect.height);

    if (state.mode === 4) {
      drawCameraCounterMode(rect);
      return;
    }

    drawGrid(rect);

    if (state.mode === 3) {
      drawGearRatioMode();
      return;
    }

    if (!lastSol) return;
    const sol = lastSol;
    const pInS = w2s(0, 0), pOutS = w2s(state.dx, state.dy);

    ctx.save();
    ctx.strokeStyle = alpha('text', 0.38);
    ctx.fillStyle = alpha('text', 0.03);
    ctx.lineWidth = 1.2;
    ctx.fillRect(Math.min(pInS.x, pOutS.x), Math.min(pInS.y, pOutS.y), Math.abs(pOutS.x - pInS.x), Math.abs(pOutS.y - pInS.y));
    ctx.strokeRect(Math.min(pInS.x, pOutS.x), Math.min(pInS.y, pOutS.y), Math.abs(pOutS.x - pInS.x), Math.abs(pOutS.y - pInS.y));
    ctx.restore();

    if ((state.mode === 1 || state.idlers.length === 0) && state.showLocus && cachedLocus.length > 0) {
      ctx.save();
      ctx.strokeStyle = paint.primary;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      for (let i = 0; i < cachedLocus.length; i++) {
        const p1 = w2s(cachedLocus[i][0].x, cachedLocus[i][0].y);
        const p2 = w2s(cachedLocus[i][1].x, cachedLocus[i][1].y);
        ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    const isZero = state.idlers.length === 0;
    drawPulley(sol.pIn, `${t('canvasInPulley')} ${state.inTeeth}T (0, 0)`, false);
    drawPulley(
      sol.pOut,
      `${t('canvasOutPulley')} ${state.outTeeth}T (X:${state.dx.toFixed(1)}, Y:${state.dy.toFixed(1)})`,
      isZero
    );

    sol.chain.forEach(w => {
      if (w.role !== 'idler') return;
      const c = w2s(w.x, w.y), rPx = w.drawR * view.scale;
      const sel = w.idx === state.activeIdx;
      ctx.save();
      if (sel) {
        ctx.beginPath(); ctx.arc(c.x, c.y, rPx + 5, 0, Math.PI * 2);
        ctx.strokeStyle = paint.primary; ctx.lineWidth = 1.5; ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(c.x, c.y, rPx, 0, Math.PI * 2);
      ctx.fillStyle = paint.idler; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = sel ? paint.primary : paint.surface1; ctx.stroke();
      ctx.beginPath(); ctx.arc(c.x, c.y, rPx * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = paint.surface1; ctx.fill(); ctx.strokeStyle = paint.muted; ctx.stroke();
      ctx.restore();

      ctx.fillStyle = sel ? paint.primary : paint.text;
      ctx.font = `600 11.5px ${paint.font}`;
      ctx.textAlign = 'center';
      ctx.fillText(
        `${t('canvasIdler')} #${w.idx + 1} (OD:${w.od.toFixed(1)}mm | ${w.wrap === 'outside' ? t('canvasOutside') : t('canvasInside')})`,
        c.x,
        c.y - rPx - 16
      );
      ctx.fillStyle = paint.text;
      ctx.font = `600 11px ${paint.mono}`;
      ctx.fillText(`(${w.x.toFixed(1)}, ${w.y.toFixed(1)})`, c.x, c.y - rPx - 3);
    });

    if (sol.valid) {
      // 第一條虛線是節線，第二條是皮帶背面
      const thickPx = BACK_TO_PITCH * view.scale;
      [0, thickPx].forEach((off, layer) => {
        ctx.save();
        ctx.setLineDash([8, 5]); ctx.lineWidth = layer === 0 ? 1.8 : 1.4;
        ctx.strokeStyle = ((state.mode === 1 || isZero) && Math.abs(sol.totalLen - state.targetLen) <= 0.4) ? paint.success : paint.belt;

        sol.segs.forEach(s => {
          const p1 = w2s(s.t1x, s.t1y), p2 = w2s(s.t2x, s.t2y);
          ctx.beginPath();
          ctx.moveTo(p1.x + s.nx * off, p1.y - s.ny * off);
          ctx.lineTo(p2.x + s.nx * off, p2.y - s.ny * off);
          ctx.stroke();
        });

        sol.chain.forEach(w => {
          if (w.wrapAngle <= 0.001) return;
          const c = w2s(w.x, w.y);
          const rad = w.r * view.scale + w.s * off;
          if (rad > 0.5) {
            ctx.beginPath(); ctx.arc(c.x, c.y, rad, -w.angIn, -w.angOut, w.s === -1); ctx.stroke();
          }
        });
        ctx.restore();
      });

      if (isZero) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = paint.primary;
        ctx.beginPath();
        ctx.moveTo(pInS.x, pInS.y);
        ctx.lineTo(pOutS.x, pOutS.y);
        ctx.stroke();
        ctx.restore();
      } else {
        const act = state.idlers[state.activeIdx];
        if (act) {
          const cIdl = w2s(act.x, act.y);
          ctx.save(); ctx.setLineDash([3, 4]); ctx.lineWidth = 1.2;
          ctx.strokeStyle = alpha('text', 0.35);
          ctx.beginPath(); ctx.moveTo(pInS.x, pInS.y); ctx.lineTo(cIdl.x, cIdl.y); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(pOutS.x, pOutS.y); ctx.lineTo(cIdl.x, cIdl.y); ctx.stroke();
          ctx.restore();
        }
      }
    }
  }

  // =========================================================================
  // 模式三：右鍵彈出式角色與名稱設定選單
  // =========================================================================
  function openNodeContextMenu(gIdx, screenX, screenY) {
    view.ctxTargetGearIdx = gIdx;
    const node = state.gearNodes[gIdx];
    const popup = document.getElementById('nodeContextPopup');
    document.getElementById('ctxPopupTitle').textContent = getGearContextTitle(node, gIdx);
    document.getElementById('ctxNameInput').value = node.name || '';
    document.getElementById('ctxRoleSelect').value = node.role;

    const canvasRect = canvas.getBoundingClientRect();
    const leftPx = Math.min(Math.max(12, canvasRect.width - 235), Math.max(12, screenX + 8));
    const topPx = Math.min(Math.max(12, canvasRect.height - 200), Math.max(12, screenY - 10));

    popup.style.left = `${leftPx}px`;
    popup.style.top = `${topPx}px`;
    popup.style.display = 'flex';
  }

  function hideNodeContextMenu() {
    document.getElementById('nodeContextPopup').style.display = 'none';
    view.ctxTargetGearIdx = -1;
  }

  document.getElementById('btnCloseCtx').addEventListener('click', hideNodeContextMenu);

  document.getElementById('ctxNameInput').addEventListener('input', e => {
    const idx = view.ctxTargetGearIdx;
    if (idx < 0 || !state.gearNodes[idx]) return;
    const node = state.gearNodes[idx];
    node.name = e.target.value;
    document.getElementById('ctxPopupTitle').textContent = getGearContextTitle(node, idx);
    const cardTitleEl = document.querySelector(`.gear-card-title-text[data-gidx="${idx}"]`);
    if (cardTitleEl) cardTitleEl.textContent = getGearCardHeaderTitle(node, idx);
    const cardNameInp = document.querySelector(`.gear-name-inp[data-gidx="${idx}"]`);
    if (cardNameInp && document.activeElement !== cardNameInp) cardNameInp.value = node.name;
    updateAll();
    scheduleInputHistory();
  });

  document.getElementById('ctxRoleSelect').addEventListener('change', e => {
    const idx = view.ctxTargetGearIdx;
    if (idx < 0 || !state.gearNodes[idx]) return;
    const newRole = e.target.value;

    if (newRole === 'input' || newRole === 'output') {
      state.gearNodes.forEach((n, i) => {
        if (i !== idx && n.role === newRole) n.role = 'none';
      });
    }
    state.gearNodes[idx].role = newRole;
    renderGearItemCards();
    updateAll();
    recordHistory();
    hideNodeContextMenu();
  });

  document.getElementById('btnCtxDisconnect').addEventListener('click', () => {
    const idx = view.ctxTargetGearIdx;
    if (idx < 0) return;
    state.gearLinks = state.gearLinks.filter(lk => lk.a !== idx && lk.b !== idx);
    updateAll();
    recordHistory();
    hideNodeContextMenu();
  });

  // =========================================================================
  // 事件與路由綁定 (含 Ctrl+Z / Ctrl+Y 快捷鍵與按鈕)
  // =========================================================================
  document.getElementById('btnUndo').addEventListener('click', performUndo);
  document.getElementById('btnRedo').addEventListener('click', performRedo);

  window.addEventListener('keydown', e => {
    if (e.code === 'Space' && (e.target === canvas || e.target === document.body)) spaceKey = true;
    if (e.key === 'Escape') {
      if (camState.verifyPopupOpen) { closeVerifyPopup(true); return; }
      const ctxPopup = document.getElementById('nodeContextPopup');
      if (ctxPopup && ctxPopup.style.display === 'flex') { hideNodeContextMenu(); canvas.focus(); return; }
      if (railEl.classList.contains('is-open')) { setNavOpen(false); navToggle.focus(); }
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (CALC_MODES[state.mode] || state.mode === 0) return;
      const tgt = e.target;
      const tag = (tgt && tgt.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (tgt && tgt.isContentEditable)) return;
      if (tgt && tgt.closest && tgt.closest('dialog, [role="dialog"]')) return;
      if (state.mode === 5) {
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) multi.redo(); else multi.undo(); }
        else if (k === 'y') { e.preventDefault(); multi.redo(); }
        return;
      }
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) performRedo();
        else performUndo();
      } else if (k === 'y') {
        e.preventDefault();
        performRedo();
      }
    }
  });

  function focusMain() {
    const mainEl = document.getElementById('main-content');
    if (mainEl) requestAnimationFrame(() => mainEl.focus({ preventScroll: true }));
  }
  function setMode(m, updateHash = true, saveHist = false) {
    if (m === 1 || m === 2) m = 5; // 舊的模式一、二已併入皮帶計算
    if (m === 11) { multiFamily = 'chain'; m = 5; } else if (m === 5) multiFamily = 'belt';
    state.mode = m;
    document.getElementById('btnShareCode').hidden = m === 4 || m === 0 || m === 10;
    document.getElementById('btnCopyAll').hidden = m === 0 || m === 10;
    setNavActive('btnMode10', m === 10);
    setNavActive('btnModeHome', m === 0);
    setNavActive('btnModeChain', m === 5 && multiFamily === 'chain');
    [6, 7, 8, 9].forEach(k => setNavActive('btnMode' + k, m === k));
    setNavActive('btnMode1', m === 1);
    setNavActive('btnMode2', m === 2);
    setNavActive('btnMode3', m === 3);
    setNavActive('btnMode4', m === 4);
    setNavActive('btnMode5', m === 5 && multiFamily !== 'chain');

    const isMulti = m === 5;
    const isCalc = !!CALC_MODES[m];
    const isHome = m === 0;
    const isParts = m === 10;
    document.getElementById('mainWorkbench').hidden = isMulti || isCalc || isHome || isParts;
    if (isMulti || isCalc || isHome || isParts) document.getElementById('beltSummaryStrip').style.display = 'none';

    syncModeAndZeroIdlerUI();

    if (m === 4) {
      startCameraMode();
    } else {
      stopCameraMode();
    }

    if (updateHash) {
      const h = ({ 10: '#/parts', 0: '#/home', 3: '#/ratio', 4: '#/counter', 5: multiFamily === 'chain' ? '#/chain' : '#/belt', 6: '#/gearcd', 7: '#/mech', 8: '#/tip', 9: '#/spring' })[m];
      history.replaceState(null, '', h);
    }
    if (isParts) {
      multi.deactivate();
      calcs.deactivate();
      home.deactivate();
      parts.activate();
      return;
    }
    parts.deactivate();
    if (isHome) {
      multi.deactivate();
      calcs.deactivate();
      home.activate();
      return;
    }
    home.deactivate();
    if (isMulti) {
      calcs.deactivate();
      multi.setFamily(multiFamily);
      multi.activate();
      return;
    }
    multi.deactivate();
    if (isCalc) {
      calcs.activate(CALC_MODES[m]);
      return;
    }
    calcs.deactivate();
    locusDirty = true;
    resetView();
    updateAll();
    if (saveHist) recordHistory();
  }

  document.getElementById('langSelect').addEventListener('change', e => {
    state.lang = e.target.value;
    applyLanguageStaticText();
    syncModeAndZeroIdlerUI();
    syncCamFreezeAndSimButtons();
    renderIdlerCards();
    renderGearItemCards();
    renderCamDbList();
    updateCameraSidebarDOM();
    multi.relabel();
    calcs.refresh();
    home.refresh();
    parts.refresh();
    updateAll();
  });

  // 舊網址 #/tension、#/length、#/multi 都導到皮帶計算
  // 齒輪比頁：分享連結與匯出圖片
  function applyRatioShared(d) {
    if (!d || !Array.isArray(d.gearNodes) || !d.gearNodes.length || d.gearNodes.length > 40 || !d.gearNodes.every(n => n && typeof n === 'object')) return false;
    const nodes = d.gearNodes.map((n, i) => ({
      id: Number.isFinite(+n.id) ? +n.id : i + 1,
      name: String(n.name || '').slice(0, 28),
      teeth: Math.max(6, Math.min(400, Math.round(+n.teeth) || 18)),
      type: GEAR_NODE_TYPES.includes(n.type) ? n.type : 'gear',
      role: ['input', 'output'].includes(n.role) ? n.role : 'none',
      x: Math.max(-5000, Math.min(5000, +n.x || 0)), y: Math.max(-5000, Math.min(5000, +n.y || 0)), phase: +n.phase || 0,
      locked: !!n.locked
    }));
    const links = (Array.isArray(d.gearLinks) ? d.gearLinks : [])
      .filter(l => l && Number.isInteger(l.a) && Number.isInteger(l.b) && l.a >= 0 && l.b >= 0 && l.a < nodes.length && l.b < nodes.length && l.a !== l.b)
      .map(l => ({ a: l.a, b: l.b, kind: l.kind === 'belt' || l.kind === 'chain' ? l.kind : 'mesh' }));
    state.gearNodes = nodes;
    state.gearLinks = links;
    if (state.mode !== 3) setMode(3, true);
    renderGearItemCards();
    resetView();
    updateAll();
    recordHistory();
    return true;
  }

  // 分享代碼：自動判斷是皮帶（B）還是齒輪（G），切到對應頁面載入
  async function loadShareCode(text) {
    try { return await loadShareCodeInner(text); } catch (_) { return false; }
  }
  async function loadShareCodeInner(text) {
    const r = await decodeCode(text);
    if (!r) return false;
    if (r.kind === 'B') {
      const chain = r.data && (r.data.beltType === 'chain25' || r.data.beltType === 'chain35');
      const want = chain ? 11 : 5;
      if (state.mode !== 5 || multiFamily !== (chain ? 'chain' : 'belt')) setMode(want, true);
      return multi.applyShared(r.data);
    }
    if (r.kind === 'C') {
      const id = calcs.applyShared(r.data);
      if (!id) return false;
      const m = +Object.keys(CALC_MODES).find(k => CALC_MODES[k] === id);
      if (state.mode === m) calcs.activate(id); else setMode(m, true);
      showToast(t('c_shareLoaded'));
      return true;
    }
    if (r.kind === 'G') {
      const ok = applyRatioShared(r.data);
      if (ok) showToast(t('ratioShareLoaded'));
      return ok;
    }
    return false;
  }
  function openPasteCodeDialog() {
    openDialog({
      title: t('codeDlgTitle'),
      body: `<p class="mb-note">${escapeHtml(t('codeDlgHelp'))}</p>
        <label class="field-label" for="shareCodeInput">${escapeHtml(t('codeDlgLabel'))}</label>
        <textarea id="shareCodeInput" class="share-code-input" spellcheck="false" autocomplete="off" placeholder="8725B1z.…"></textarea>
        <p class="mb-note mb-bad" id="shareCodeErr" role="alert" hidden></p>`,
      footer: `<button class="button button--ghost" type="button" data-dialog-close>${escapeHtml(t('cancel'))}</button>
        <button class="button button--primary" type="button" id="shareCodeLoad">${escapeHtml(t('codeDlgLoad'))}</button>`,
      onMount(dialog, close) {
        const go = async () => {
          const ok = await loadShareCode(dialog.querySelector('#shareCodeInput').value);
          if (ok) { close(); return; }
          const err = dialog.querySelector('#shareCodeErr');
          err.textContent = t('codeDlgBad');
          err.hidden = false;
        };
        dialog.querySelector('#shareCodeLoad').addEventListener('click', go);
        dialog.querySelector('#shareCodeInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go(); } });
      }
    });
  }
  document.getElementById('btnPasteCode').addEventListener('click', () => {
    // 零件清單頁：貼上代碼是加入清單，直接把游標放到輸入框
    if (state.mode === 10) { document.getElementById('partsInput')?.focus(); return; }
    openPasteCodeDialog();
  });
  // 在頁面任何非輸入框的地方 Ctrl+V 一串 8725 代碼，直接載入
  document.addEventListener('paste', async e => {
    const tg = e.target;
    if (tg && (tg.closest('input, textarea, select, [contenteditable="true"]') || tg.closest('dialog'))) return;
    if (document.querySelector('#dialog-root dialog[open], #dialog-root [role="dialog"]')) return;
    const txt = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (!/8725[BGC]1[zj]\./.test(txt)) return;
    e.preventDefault();
    if (state.mode === 10) { parts.addFromText(txt); return; }
    if (!(await loadShareCode(txt))) showToast(t('codeDlgBad'));
  });
  document.getElementById('btnShareCode').addEventListener('click', async () => {
    if (state.mode === 5) { multi.shareCode(); return; }
    if (CALC_MODES[state.mode]) { calcs.shareCode(); return; }
    if (state.mode !== 3) return;
    const payload = {
      gearNodes: state.gearNodes.map(n => ({ id: n.id, name: n.name, teeth: n.teeth, type: n.type, role: n.role, x: +(+n.x).toFixed(2), y: +(+n.y).toFixed(2), locked: !!n.locked || undefined })),
      gearLinks: state.gearLinks.map(l => ({ a: l.a, b: l.b, kind: l.kind }))
    };
    showCodeDialog(await encodeCode('G', payload), t, showToast);
  });
  document.getElementById('btnRatioPng').addEventListener('click', async () => {
    drawNow();
    const main = document.getElementById('ratioMainValue').textContent.trim();
    const sub = document.getElementById('ratioSubDetail').innerText.replace(/\s*\n+\s*/g, ' · ').trim();
    const dir = document.getElementById('ratioDirBadge').textContent.trim();
    const roleTxt = r => (r === 'input' ? t('roleInputTag') : (r === 'output' ? t('roleOutputTag') : t('roleNoneTag')));
    const rows = state.gearNodes.map((n, i) => [
      `${i + 1}${n.name ? ' ' + n.name : ''}`,
      `${n.type === 'pulley' ? t('mbLegendPulley') : (isSprocket(n) ? t(n.type === 'sprocket35' ? 'typeSprocket35' : 'typeSprocket25') : gearDP(n) + 'DP ' + t('ratioGearShort'))} ${n.teeth}T`,
      roleTxt(n.role),
      `${(+n.x).toFixed(1)}, ${(+n.y).toFixed(1)} mm`
    ]);
    await exportAnnotatedPng({
      canvas: document.getElementById('cadCanvas'),
      title: t('ratioExportTitle'),
      lines: [`${main} · ${dir}`, sub],
      table: { head: ['#', t('mbKind'), t('gearRoleLabel'), 'X, Y'], rows },
      filename: `frc8725-gear-ratio-${new Date().toISOString().slice(0, 10)}.png`
    });
  });

  function modeFromHash() {
    const hh = location.hash;
    if (hh === '' || hh === '#' || hh === '#/' || hh === '#/home') return 0;
    if (location.hash === '#/ratio' || location.hash.startsWith('#/ratio?')) return 3;
    if (location.hash === '#/counter') return 4;
    if (location.hash === '#/parts') return 10;
    if (location.hash === '#/chain') return 11;
    for (const [k, id] of Object.entries(CALC_MODES)) if (location.hash === '#/' + id) return +k;
    return 5;
  }
  window.addEventListener('hashchange', () => {
    const sh = takeShareCodeFromHash();
    if (sh) { loadShareCode(sh.code); return; }
    // 頁內錨點（例如「跳到主要內容」）不是路由，不切換頁面
    if (location.hash && !location.hash.startsWith('#/')) return;
    const m = modeFromHash();
    const curM = state.mode === 5 && multiFamily === 'chain' ? 11 : state.mode;
    if (m !== curM) setMode(m, m === 5 && location.hash !== '#/belt');
  });

  document.getElementById('btnMode1').addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(1, true, true); focusMain(); });
  document.getElementById('btnMode2').addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(2, true, true); focusMain(); });
  document.getElementById('btnMode3').addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(3, true, true); focusMain(); });
  document.getElementById('btnMode4').addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(4, true, true); focusMain(); });
  document.getElementById('btnMode10').addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(10, true, false); focusMain(); });
  document.getElementById('btnModeHome').addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(0, true, false); focusMain(); });
  document.getElementById('homeView').addEventListener('click', e => {
    const a = e.target.closest('[data-home-go]');
    if (!a) return;
    e.preventDefault();
    location.hash = a.dataset.homeGo;
  });
  document.getElementById('btnMode5').addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(5, true, false); focusMain(); });
  document.getElementById('btnModeChain').addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(11, true, false); focusMain(); });
  [6, 7, 8, 9].forEach(k => document.getElementById('btnMode' + k).addEventListener('click', e => { e.preventDefault(); setNavOpen(false); setMode(k, true, false); focusMain(); }));

  // 模式四：相機與齒數計數器事件綁定
  function toggleCamFreeze() {
    if (camState.sourceMode === 'photo') {
      closeVerifyPopup(false);
      camState.uploadedImage = null;
      camState.frozen = false;
      camState.historyBuf = [];
      camState.stableFrames = 0;
      camState.sourceMode = 'camera';
      startRealCameraStream();
      if (!camState.rafId && state.mode === 4) {
        camState.lastFrameTs = performance.now();
        camState.rafId = requestAnimationFrame(cameraLoop60fps);
      }
      return;
    }
    if (camState.frozen) {
      closeVerifyPopup(true);
    } else {
      triggerVerifyPopup(false);
    }
  }

  function switchCamFacing() {
    closeVerifyPopup(false);
    camState.facingMode = camState.facingMode === 'environment' ? 'user' : 'environment';
    camState.selectedDeviceId = 'auto';
    document.getElementById('camDeviceSelect').value = 'auto';
    startRealCameraStream();
  }

  function toggleCamSimMode() {
    closeVerifyPopup(false);
    if (camState.sourceMode === 'sim') {
      camState.sourceMode = 'camera';
      startRealCameraStream();
    } else {
      stopRealCameraStreamOnly();
      camState.sourceMode = 'sim';
      camState.frozen = false;
      camState.historyBuf = [];
      camState.stableFrames = 0;
      const devBadge = document.getElementById('camDeviceTypeTag');
      if (devBadge) {
        devBadge.textContent = t('camDevSimMode');
        devBadge.className = 'badge badge--warning';
      }
      document.getElementById('camSimPanel').style.display = 'block';
      syncCamFreezeAndSimButtons();
    }
  }

  document.getElementById('btnCamCaptureVerify').addEventListener('click', () => triggerVerifyPopup(false));
  document.getElementById('btnHudCamCapture').addEventListener('click', () => triggerVerifyPopup(false));
  document.getElementById('btnCamToggleFreeze').addEventListener('click', toggleCamFreeze);
  document.getElementById('btnHudCamFreeze').addEventListener('click', toggleCamFreeze);
  document.getElementById('btnCamSwitchFacing').addEventListener('click', switchCamFacing);
  document.getElementById('btnHudCamFlip').addEventListener('click', switchCamFacing);
  document.getElementById('btnCamToggleSim').addEventListener('click', toggleCamSimMode);
  document.getElementById('btnHudCamSim').addEventListener('click', toggleCamSimMode);

  document.getElementById('btnVerifyYes').addEventListener('click', () => handleVerifyAnswer(true));
  document.getElementById('btnVerifyNo').addEventListener('click', () => handleVerifyAnswer(false));

  document.getElementById('camDeviceSelect').addEventListener('change', e => {
    camState.selectedDeviceId = e.target.value;
    startRealCameraStream();
  });

  document.getElementById('camSimTeethSlider').addEventListener('input', e => {
    const val = parseInt(e.target.value, 10);
    if (!isNaN(val)) {
      camState.simTeeth = val;
      camState.historyBuf = [];
      camState.stableFrames = 0;
      closeVerifyPopup(true);
      document.getElementById('valSimTeethLabel').textContent = String(val);
    }
  });

  document.getElementById('camRoiMode').addEventListener('change', e => {
    camState.roiMode = e.target.value;
    camState.historyBuf = [];
  });

  document.getElementById('camPolarity').addEventListener('change', e => {
    camState.polarity = e.target.value;
    camState.historyBuf = [];
  });

  document.getElementById('camThreshSlider').addEventListener('input', e => {
    camState.threshOffset = parseInt(e.target.value, 10) || 0;
    document.getElementById('valCamThresh').textContent = String(camState.threshOffset);
  });

  document.getElementById('camPromSlider').addEventListener('input', e => {
    camState.prominencePct = parseInt(e.target.value, 10) || 16;
    document.getElementById('valCamProminence').textContent = String(camState.prominencePct);
  });

  document.getElementById('btnCamUploadImg').addEventListener('click', () => {
    document.getElementById('camImageInput').click();
  });

  document.getElementById('camImageInput').addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      stopRealCameraStreamOnly();
      camState.uploadedImage = img;
      camState.sourceMode = 'photo';
      camState.frozen = false;
      camState.historyBuf = [];
      camState.stableFrames = 0;
      const devBadge = document.getElementById('camDeviceTypeTag');
      if (devBadge) {
        devBadge.textContent = t('camDevPhotoMode');
        devBadge.className = 'badge badge--primary';
      }
      document.getElementById('camSimPanel').style.display = 'none';
      syncCamFreezeAndSimButtons();
      runGearVisionPipeline(img);
      updateCameraSidebarDOM();
      triggerVerifyPopup(false);
    };
    img.src = URL.createObjectURL(file);
    e.target.value = '';
  });

  document.getElementById('btnCamClearDb').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: t('confirmClearDbTitle'),
      message: t('confirmClearDbMsg').replace('{n}', camState.gearDb.length),
      confirmLabel: t('confirmClearDbOk'),
      cancelLabel: t('cancel'),
      tone: 'danger'
    });
    if (!ok) return;
    camState.gearDb = [];
    camState.verifyStats = { yes: 0, no: 0 };
    saveVerifyStats();
    saveGearDatabase();
    renderCamDbList();
    updateCameraSidebarDOM();
    showToast(t('toastCamDbCleared'));
  });

  // 模式三：跟皮帶頁一樣用按鈕新增物件；每張卡片有刪除鈕
  const GEAR_MAX = 12;
  function addGearNode(type) {
    if (state.gearNodes.length >= GEAR_MAX) { showToast(t('gearMaxReached').replace('{n}', GEAR_MAX), true); return; }
    const N = state.gearNodes;
    // 同類型就沿用上一個的 DP／鏈號，齒數與上一個同類型交錯（小、大）
    const lastSame = [...N].reverse().find(n => gearFamily(n) === (type === 'pulley' ? 'pulley' : type === 'gear' ? 'gear' : 'sprocket'));
    const fullType = lastSame ? lastSame.type : (type === 'gear' ? 'gear' : type === 'sprocket' ? 'sprocket25' : 'pulley');
    const teeth = lastSame ? (lastSame.teeth <= 24 ? 36 : 18) : 18;
    const node = { id: N.length + 1, name: '', teeth, type: fullType, role: N.length === 0 ? 'input' : 'none', x: 0, y: 0, phase: 0 };
    // 放在目前所有物件的右邊，不重疊
    if (N.length) {
      const right = Math.max(...N.map(n => n.x + nodeR(n)));
      const cy = N.reduce((a, n) => a + n.y, 0) / N.length;
      node.x = +(right + 22 + nodeR(node)).toFixed(2);
      node.y = +cy.toFixed(2);
    }
    N.push(node);
    gearExpanded = N.length - 1;
    renderGearItemCards();
    resetView();
    updateAll();
    recordHistory();
    document.getElementById('gearName_' + (N.length - 1))?.focus();
  }
  function removeGearNode(i) {
    const N = state.gearNodes;
    if (N.length <= 1 || !N[i]) return;
    const wasRole = N[i].role;
    N.splice(i, 1);
    state.gearLinks = state.gearLinks.filter(l => l.a !== i && l.b !== i).map(l => ({ ...l, a: l.a > i ? l.a - 1 : l.a, b: l.b > i ? l.b - 1 : l.b }));
    N.forEach((n, k) => { n.id = k + 1; });
    if (wasRole === 'input' && !N.some(n => n.role === 'input')) N[0].role = N[0].role === 'output' ? N[0].role : 'input';
    if (gearExpanded >= N.length) gearExpanded = -1;
    renderGearItemCards();
    updateAll();
    recordHistory();
    showToast(t('gearRemoved').replace('{n}', i + 1));
  }
  document.getElementById('btnGearAddGear').addEventListener('click', () => addGearNode('gear'));
  document.getElementById('btnGearAddPulley').addEventListener('click', () => addGearNode('pulley'));
  document.getElementById('btnGearAddSprocket').addEventListener('click', () => addGearNode('sprocket'));

  document.getElementById('btnArrangeGears').addEventListener('click', () => {
    arrangeGearNodesInOrder();
    resetView();
    updateAll();
    recordHistory();
  });

  document.getElementById('btnClearGearLinks').addEventListener('click', () => {
    state.gearLinks = [];
    updateAll();
    recordHistory();
  });

  document.getElementById('gearItemList').addEventListener('click', e => {
    const btn = e.target.closest('button[data-gact]');
    if (!btn) return;
    const i = +btn.dataset.gidx;
    const node = state.gearNodes[i];
    if (!node) return;
    if (btn.dataset.gact === 'toggle') {
      if (gearAllOpen) { gearAllOpen = false; gearExpanded = i; } else gearExpanded = gearExpanded === i ? -1 : i;
      renderGearItemCards();
      draw();
      document.querySelector(`#gearItemList button[data-gact="toggle"][data-gidx="${i}"]`)?.focus();
    } else if (btn.dataset.gact === 'remove') {
      removeGearNode(i);
      const next = document.querySelector(`#gearItemList button[data-gact="toggle"][data-gidx="${Math.min(i, state.gearNodes.length - 1)}"]`);
      (next || document.getElementById('btnGearAddGear')).focus();
    } else if (btn.dataset.gact === 'lock') {
      node.locked = !node.locked;
      renderGearItemCards();
      recordHistory();
      document.querySelector(`#gearItemList button[data-gact="lock"][data-gidx="${i}"]`)?.focus();
    }
  });
  document.getElementById('btnGearExpandAll').addEventListener('click', () => {
    gearAllOpen = !gearAllOpen;
    if (!gearAllOpen) gearExpanded = -1;
    renderGearItemCards();
  });
  document.getElementById('btnChainAutoConnect').addEventListener('click', autoConnectChain);
  const chainBox = document.getElementById('gearChainList');
  chainBox.addEventListener('click', e => {
    const btn = e.target.closest('button[data-cact]');
    if (!btn) return;
    const pos = +btn.dataset.pos;
    moveChainItem(pos, btn.dataset.cact === 'up' ? pos - 1 : pos + 1);
  });
  chainBox.addEventListener('change', e => {
    const sel = e.target.closest('select[data-ckind]');
    if (!sel || !gearChain) return;
    const kinds = gearChain.kinds.slice();
    kinds[+sel.dataset.ckind] = sel.value;
    applyGearChain(gearChain.order, kinds);
    afterChainEdit();
    document.getElementById(sel.id)?.focus();
  });
  // 拖曳排序（滑鼠）；觸控或鍵盤用上下按鈕
  chainBox.addEventListener('dragstart', e => {
    const li = e.target.closest('.gear-chain-item');
    if (!li) return;
    chainDrag = { from: +li.dataset.pos };
    li.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', li.dataset.pos); } catch (_) { /* 略過 */ }
  });
  chainBox.addEventListener('dragover', e => {
    if (!chainDrag) return;
    e.preventDefault();
    const li = e.target.closest('.gear-chain-item');
    chainBox.querySelectorAll('.gear-chain-item').forEach(x => x.classList.remove('is-drop-before', 'is-drop-after'));
    if (!li) return;
    const r = li.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    li.classList.add(after ? 'is-drop-after' : 'is-drop-before');
    let to = +li.dataset.pos + (after ? 1 : 0);
    if (to > chainDrag.from) to--;
    chainDrag.to = to;
  });
  const endChainDrag = () => {
    if (!chainDrag) return;
    const { from, to } = chainDrag;
    chainDrag = null;
    if (to !== undefined && to !== from) moveChainItem(from, to); else renderGearChain();
  };
  chainBox.addEventListener('drop', e => { e.preventDefault(); endChainDrag(); });
  chainBox.addEventListener('dragend', endChainDrag);

  document.getElementById('gearItemList').addEventListener('input', e => {
    const tEl = e.target;
    const idx = parseInt(tEl.dataset.gidx, 10);
    if (isNaN(idx) || !state.gearNodes[idx]) return;
    const node = state.gearNodes[idx];

    if (tEl.classList.contains('gear-name-inp')) {
      node.name = tEl.value;
      const titleEl = document.querySelector(`.gear-card-title-text[data-gidx="${idx}"]`);
      if (titleEl) titleEl.textContent = getGearCardHeaderTitle(node, idx);
      if (view.ctxTargetGearIdx === idx) {
        document.getElementById('ctxPopupTitle').textContent = getGearContextTitle(node, idx);
        const ctxInp = document.getElementById('ctxNameInput');
        if (ctxInp && document.activeElement !== ctxInp) ctxInp.value = node.name;
      }
      updateAll();
      scheduleInputHistory();
    } else if (tEl.classList.contains('gear-teeth-inp')) {
      const val = parseInt(tEl.value, 10);
      if (!isNaN(val) && val >= 8) {
        node.teeth = Math.min(200, val);
        state.gearLinks.forEach(lk => {
          if (lk.kind === 'mesh') {
            if (lk.a === idx) snapTwoGearsToMesh(lk.a, lk.b);
            else if (lk.b === idx) snapTwoGearsToMesh(lk.b, lk.a);
          }
        });
        const titleEl = document.querySelector(`.gear-card-title-text[data-gidx="${idx}"]`);
        if (titleEl) titleEl.textContent = getGearCardHeaderTitle(node, idx);
        if (view.ctxTargetGearIdx === idx) {
          document.getElementById('ctxPopupTitle').textContent = getGearContextTitle(node, idx);
        }
        updateAll();
        scheduleInputHistory();
      }
    } else if (tEl.classList.contains('gear-type-sel')) {
      const wasGear = isGearType(node);
      node.type = tEl.value;
      // 換齒輪 DP：跟它咬合的整串齒輪一起換成同一種 DP，並重新貼合中心距
      if (wasGear && isGearType(node)) {
        const seen = new Set([idx]), queue = [idx];
        while (queue.length) {
          const cur = queue.shift();
          state.gearLinks.forEach(lk => {
            if (lk.kind !== 'mesh') return;
            const other = lk.a === cur ? lk.b : (lk.b === cur ? lk.a : -1);
            if (other < 0 || seen.has(other) || !isGearType(state.gearNodes[other])) return;
            seen.add(other); queue.push(other);
            state.gearNodes[other].type = node.type;
            snapTwoGearsToMesh(cur, other);
          });
        }
      }
      state.gearLinks = state.gearLinks.filter(lk => {
        const na = state.gearNodes[lk.a], nb = state.gearNodes[lk.b];
        if (!na || !nb) return false;
        if (lk.kind === 'mesh') return isGearType(na) && isGearType(nb) && gearDP(na) === gearDP(nb);
        return na.type === nb.type;
      });
      renderGearItemCards();
      updateAll();
      recordHistory();
    } else if (tEl.classList.contains('gear-role-sel')) {
      const newRole = tEl.value;
      if (newRole === 'input' || newRole === 'output') {
        state.gearNodes.forEach((n, i) => {
          if (i !== idx && n.role === newRole) n.role = 'none';
        });
      }
      node.role = newRole;
      if (view.ctxTargetGearIdx === idx) {
        document.getElementById('ctxRoleSelect').value = newRole;
      }
      renderGearItemCards();
      updateAll();
      recordHistory();
    }
  });

  // 模式一 & 二 表單事件
  ['inTeeth', 'outTeeth'].forEach(id => {
    document.getElementById(id).addEventListener('input', e => {
      const val = parseFloat(e.target.value);
      if (isNaN(val)) return;
      if (id === 'inTeeth') state.inTeeth = Math.max(8, val);
      if (id === 'outTeeth') state.outTeeth = Math.max(8, val);
      if (state.idlers.length === 0) {
        updateXYForZeroIdlers();
      }
      locusDirty = true;
      updateAll();
      scheduleInputHistory();
    });
  });

  document.getElementById('pulleyDx').addEventListener('input', e => {
    const val = parseFloat(e.target.value);
    if (isNaN(val)) return;
    state.dx = unitToMm(val, state.units.dx);
    if (state.idlers.length === 0) {
      updateXYForZeroIdlers('x');
    } else {
      state.idlers.forEach((_, i) => updateFastIdlerReadout(i));
    }
    locusDirty = true;
    updateAll();
    scheduleInputHistory();
  });

  document.getElementById('unitDx').addEventListener('change', e => {
    state.units.dx = e.target.value;
    const inp = document.getElementById('pulleyDx');
    inp.step = state.units.dx === 'in' ? '0.05' : '0.5';
    inp.value = mmToUnit(state.dx, state.units.dx);
    if (state.idlers.length === 0) updateZeroIdlerReadoutDOM();
    recordHistory();
  });

  document.getElementById('pulleyDy').addEventListener('input', e => {
    const val = parseFloat(e.target.value);
    if (isNaN(val)) return;
    state.dy = unitToMm(val, state.units.dy);
    if (state.idlers.length === 0) {
      updateXYForZeroIdlers('y');
    } else {
      state.idlers.forEach((_, i) => updateFastIdlerReadout(i));
    }
    locusDirty = true;
    updateAll();
    scheduleInputHistory();
  });

  document.getElementById('unitDy').addEventListener('change', e => {
    state.units.dy = e.target.value;
    const inp = document.getElementById('pulleyDy');
    inp.step = state.units.dy === 'in' ? '0.05' : '0.5';
    inp.value = mmToUnit(state.dy, state.units.dy);
    if (state.idlers.length === 0) updateZeroIdlerReadoutDOM();
    recordHistory();
  });

  document.getElementById('beltLength').addEventListener('input', e => {
    const val = parseFloat(e.target.value);
    const mmVal = unitToMm(val, state.units.beltLen);
    if (!isNaN(mmVal) && mmVal > 30) {
      state.targetLen = mmVal;
      document.getElementById('beltTeeth').value = +(mmVal / PITCH).toFixed(1);
      if (state.idlers.length === 0) {
        updateXYForZeroIdlers();
      }
      locusDirty = true;
      updateAll();
      scheduleInputHistory();
    }
  });

  document.getElementById('unitBeltLen').addEventListener('change', e => {
    state.units.beltLen = e.target.value;
    const inp = document.getElementById('beltLength');
    inp.step = state.units.beltLen === 'in' ? '0.2' : '5';
    inp.value = mmToUnit(state.targetLen, state.units.beltLen);
    if (state.idlers.length === 0) updateZeroIdlerReadoutDOM();
    recordHistory();
  });

  document.getElementById('beltTeeth').addEventListener('input', e => {
    const val = parseFloat(e.target.value);
    if (!isNaN(val) && val > 6) {
      state.targetLen = val * PITCH;
      document.getElementById('beltLength').value = mmToUnit(state.targetLen, state.units.beltLen);
      if (state.idlers.length === 0) {
        updateXYForZeroIdlers();
      }
      locusDirty = true;
      updateAll();
      scheduleInputHistory();
    }
  });

  document.getElementById('chkSnap').addEventListener('change', e => {
    state.snap = e.target.checked;
    recordHistory();
  });
  document.getElementById('chkLocus').addEventListener('change', e => {
    state.showLocus = e.target.checked;
    locusDirty = true;
    updateAll();
    recordHistory();
  });

  document.getElementById('btnSnapNow').addEventListener('click', () => {
    if (state.idlers.length === 0) {
      if (updateXYForZeroIdlers()) {
        updateAll();
        recordHistory();
        showToast(`${t('toastZeroUpdated')}X=${state.dx.toFixed(2)}mm, Y=${state.dy.toFixed(2)}mm`);
      } else {
        showToast(t('toastTooShort'), true);
      }
      return;
    }
    const i = state.activeIdx;
    const p = snapIdlerToTarget(i, state.idlers[i].x, state.idlers[i].y);
    state.idlers[i].x = +p.x.toFixed(2);
    state.idlers[i].y = +p.y.toFixed(2);
    updateFastIdlerReadout(i);
    updateAll();
    recordHistory();
    showToast(`${t('idlerItemTitle')} #0${i + 1}: ${t('toastSnapped')}`);
  });

  document.getElementById('defaultOd').addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    const mmVal = unitToMm(v, state.units.defaultOd);
    if (!isNaN(mmVal) && mmVal > 2) {
      state.defaultOd = mmVal;
      state.idlers.forEach(it => { it.od = mmVal; });
      locusDirty = true;
      renderIdlerCards();
      updateAll();
      scheduleInputHistory();
    }
  });

  document.getElementById('unitDefaultOd').addEventListener('change', e => {
    const newU = e.target.value;
    state.units.defaultOd = newU;
    const inp = document.getElementById('defaultOd');
    inp.step = newU === 'in' ? '0.05' : '0.5';
    inp.value = mmToUnit(state.defaultOd, newU);
    state.idlers.forEach(it => { it.uOd = newU; });
    renderIdlerCards();
    recordHistory();
  });

  document.getElementById('idlerCount').addEventListener('change', e => {
    const cnt = parseInt(e.target.value, 10);
    while (state.idlers.length < cnt) {
      const idx = state.idlers.length, isUp = idx % 2 === 0;
      state.idlers.push({
        od: state.defaultOd,
        x: +(state.dx * (0.35 + 0.15 * idx) + (isUp ? -12 : 15)).toFixed(1),
        y: +(state.dy * (0.35 + 0.15 * idx) + (isUp ? 12 : -15)).toFixed(1),
        span: isUp ? 'upper' : 'lower',
        wrap: isUp ? 'outside' : 'inside',
        uOd: state.units.defaultOd,
        uX: state.units.dx,
        uY: state.units.dy
      });
    }
    state.idlers.length = cnt;
    state.activeIdx = Math.max(0, Math.min(state.activeIdx, cnt - 1));

    if (cnt === 0) {
      updateXYForZeroIdlers();
    }

    setMode(state.mode, false, false);
    renderIdlerCards();
    updateAll();
    recordHistory();
  });

  document.getElementById('idlerList').addEventListener('input', e => {
    const tEl = e.target, idx = parseInt(tEl.dataset.idx, 10);
    if (isNaN(idx)) return;
    const it = state.idlers[idx];
    state.activeIdx = idx;

    if (tEl.classList.contains('idl-od')) {
      const v = parseFloat(tEl.value);
      if (!isNaN(v) && v > 0) { it.od = unitToMm(v, it.uOd); locusDirty = true; }
    }
    if (tEl.classList.contains('idl-span')) { it.span = tEl.value; locusDirty = true; }
    if (tEl.classList.contains('idl-wrap')) {
      it.wrap = tEl.value;
      locusDirty = true;
      if (state.mode === 1 && state.snap) {
        const p = snapIdlerToTarget(idx, it.x, it.y);
        it.x = +p.x.toFixed(2);
        it.y = +p.y.toFixed(2);
      }
    }
    if (tEl.classList.contains('idl-x')) {
      const v = parseFloat(tEl.value);
      if (!isNaN(v)) it.x = unitToMm(v, it.uX);
    }
    if (tEl.classList.contains('idl-y')) {
      const v = parseFloat(tEl.value);
      if (!isNaN(v)) it.y = unitToMm(v, it.uY);
    }
    updateFastIdlerReadout(idx);
    updateAll();
    scheduleInputHistory();
  });

  document.getElementById('idlerList').addEventListener('change', e => {
    const tEl = e.target, idx = parseInt(tEl.dataset.idx, 10);
    if (isNaN(idx)) return;
    const it = state.idlers[idx];

    if (tEl.classList.contains('idl-u-od')) {
      it.uOd = tEl.value;
      const inp = document.getElementById('idlOd_' + idx);
      inp.step = it.uOd === 'in' ? '0.05' : '0.5';
      inp.value = mmToUnit(it.od, it.uOd);
    }
    if (tEl.classList.contains('idl-u-x')) {
      it.uX = tEl.value;
      const inp = document.getElementById('idlX_' + idx);
      inp.step = it.uX === 'in' ? '0.05' : '0.5';
      inp.value = mmToUnit(it.x, it.uX);
      updateFastIdlerReadout(idx);
    }
    if (tEl.classList.contains('idl-u-y')) {
      it.uY = tEl.value;
      const inp = document.getElementById('idlY_' + idx);
      inp.step = it.uY === 'in' ? '0.05' : '0.5';
      inp.value = mmToUnit(it.y, it.uY);
      updateFastIdlerReadout(idx);
    }
    recordHistory();
  });

  document.getElementById('idlerList').addEventListener('click', e => {
    const zeroCopyBtn = e.target.closest('.btn-copy-zero');
    if (zeroCopyBtn) {
      const C = Math.hypot(state.dx, state.dy);
      const txt = state.lang === 'en'
        ? `Pulley Distance (0 Idlers, Belt=${state.targetLen.toFixed(1)}mm) | X=${state.dx.toFixed(2)}mm (${(state.dx / MM_PER_IN).toFixed(3)}in), Y=${state.dy.toFixed(2)}mm (${(state.dy / MM_PER_IN).toFixed(3)}in) | Center C=${C.toFixed(2)}mm`
        : `兩皮帶輪距離 (0顆惰輪, 皮帶長=${state.targetLen.toFixed(1)}mm) | X=${state.dx.toFixed(2)}mm (${(state.dx / MM_PER_IN).toFixed(3)}in), Y=${state.dy.toFixed(2)}mm (${(state.dy / MM_PER_IN).toFixed(3)}in) | 中心距 C=${C.toFixed(2)}mm`;
      navigator.clipboard.writeText(txt);
      showToast(t('toastZeroCopied'));
      return;
    }

    const copyBtn = e.target.closest('.btn-copy-one');
    if (copyBtn) {
      const i = parseInt(copyBtn.dataset.idx, 10), it = state.idlers[i];
      const txt = state.lang === 'en'
        ? `Idler #0${i + 1} (OD=${it.od.toFixed(2)}mm) | Rel to Input: X=${it.x.toFixed(2)}mm (${(it.x / MM_PER_IN).toFixed(3)}in), Y=${it.y.toFixed(2)}mm (${(it.y / MM_PER_IN).toFixed(3)}in) | Rel to Output: X=${(it.x - state.dx).toFixed(2)}mm, Y=${(it.y - state.dy).toFixed(2)}mm`
        : `惰輪 #0${i + 1} (OD=${it.od.toFixed(2)}mm) | 相對輸入輪: X=${it.x.toFixed(2)}mm (${(it.x / MM_PER_IN).toFixed(3)}in), Y=${it.y.toFixed(2)}mm (${(it.y / MM_PER_IN).toFixed(3)}in) | 相對輸出輪: X=${(it.x - state.dx).toFixed(2)}mm, Y=${(it.y - state.dy).toFixed(2)}mm`;
      navigator.clipboard.writeText(txt);
      showToast(`${t('toastIdlerCopied')} (#0${i + 1})`);
      return;
    }
    const card = e.target.closest('.idler-panel');
    if (card && card.dataset.idx !== undefined && !e.target.closest('select') && !e.target.closest('input')) {
      const idx = parseInt(card.dataset.idx, 10);
      if (state.activeIdx !== idx) {
        state.activeIdx = idx;
        locusDirty = true;
        renderIdlerCards();
        updateAll();
      }
    }
  });

  // =========================================================================
  // 畫布滑鼠互動
  // =========================================================================
  let spaceKey = false;
  window.addEventListener('keyup', e => { if (e.code === 'Space') spaceKey = false; });

  function hitTestGearNode(wx, wy, screenX, screenY) {
    const order = state.gearNodes
      .map((node, idx) => ({ node, idx, r: nodeR(node) }))
      .sort((a, b) => a.r - b.r);

    for (const { node, idx } of order) {
      const cScr = w2s(node.x, node.y);
      if (Math.hypot(screenX - cScr.x, screenY - cScr.y) <= 11) {
        return { idx, part: 'center' };
      }
    }

    for (const { node, idx, r } of order) {
      if (Math.hypot(wx - node.x, wy - node.y) <= r * 1.12) {
        return { idx, part: 'body' };
      }
    }
    return null;
  }

  canvas.addEventListener('mousedown', e => {
    if (state.mode === 4) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const w = s2w(sx, sy);

    if (state.mode === 3) {
      if (e.button === 2) {
        const hit = hitTestGearNode(w.x, w.y, sx, sy);
        if (hit) {
          openNodeContextMenu(hit.idx, sx, sy);
          return;
        }
        hideNodeContextMenu();
        view.panning = true; view.px = sx - view.ox; view.py = sy - view.oy;
        return;
      }

      hideNodeContextMenu();

      if (e.button === 1 || spaceKey) {
        view.panning = true; view.px = sx - view.ox; view.py = sy - view.oy;
        return;
      }

      const hit = hitTestGearNode(w.x, w.y, sx, sy);
      if (hit) {
        if (hit.part === 'center') {
          view.linkingFromGearIdx = hit.idx;
          view.linkingMouseWorld = { x: w.x, y: w.y };
          draw();
          return;
        } else {
          if (state.gearNodes[hit.idx].locked) {
            showToast(t('gearLockedNoMove').replace('{n}', hit.idx + 1));
            return;
          }
          view.draggingGearBodyIdx = hit.idx;
          return;
        }
      }

      view.panning = true; view.px = sx - view.ox; view.py = sy - view.oy;
      return;
    }

    if (e.button === 1 || e.button === 2 || spaceKey) {
      view.panning = true; view.px = sx - view.ox; view.py = sy - view.oy; return;
    }

    if (state.idlers.length === 0) {
      const rOut = getPitchRadius(state.outTeeth);
      if (Math.hypot(w.x - state.dx, w.y - state.dy) <= Math.max(rOut + 6, 16 / view.scale)) {
        view.draggingOutputPulley = true;
        return;
      }
    }

    for (let i = state.idlers.length - 1; i >= 0; i--) {
      const it = state.idlers[i];
      if (Math.hypot(w.x - it.x, w.y - it.y) <= Math.max(it.od / 2 + 5, 14 / view.scale)) {
        view.draggingIdx = i;
        if (state.activeIdx !== i) {
          state.activeIdx = i;
          locusDirty = true;
          renderIdlerCards();
        }
        updateAll();
        return;
      }
    }
    view.panning = true; view.px = sx - view.ox; view.py = sy - view.oy;
  });

  window.addEventListener('mousemove', e => {
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (state.mode === 4) {
      if (sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height) {
        document.getElementById('mouseCoord').textContent =
          `CAM PX: (${Math.round(sx)}, ${Math.round(sy)}) | ${camState.actualFps || 60} FPS`;
      }
      canvas.style.cursor = 'crosshair';
      return;
    }
    const w = s2w(sx, sy);

    if (sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height) {
      document.getElementById('mouseCoord').textContent =
        `X: ${w.x.toFixed(1)} mm (${(w.x / MM_PER_IN).toFixed(2)} in) | Y: ${w.y.toFixed(1)} mm (${(w.y / MM_PER_IN).toFixed(2)} in)`;
    }

    if (state.mode === 3) {
      if (view.linkingFromGearIdx >= 0) {
        view.linkingMouseWorld = { x: w.x, y: w.y };
        const hit = hitTestGearNode(w.x, w.y, sx, sy);
        view.hoverGearIdx = hit ? hit.idx : -1;
        draw();
        return;
      }

      if (view.draggingGearBodyIdx >= 0) {
        const idx = view.draggingGearBodyIdx;
        const node = state.gearNodes[idx];
        node.x = +w.x.toFixed(2);
        node.y = +w.y.toFixed(2);

        state.gearLinks.forEach(lk => {
          if (lk.kind === 'mesh') {
            if (lk.a === idx) snapTwoGearsToMesh(lk.a, lk.b);
            else if (lk.b === idx) snapTwoGearsToMesh(lk.b, lk.a);
          }
        });

        updateAll();
        return;
      }

      if (view.panning) {
        view.ox = sx - view.px; view.oy = sy - view.py;
        draw();
        return;
      }

      const hit = hitTestGearNode(w.x, w.y, sx, sy);
      const prevHover = view.hoverGearIdx;
      const prevCenter = view.hoverCenterIdx;
      view.hoverGearIdx = hit ? hit.idx : -1;
      view.hoverCenterIdx = (hit && hit.part === 'center') ? hit.idx : -1;
      canvas.style.cursor = view.hoverCenterIdx >= 0 ? 'crosshair' : (view.hoverGearIdx >= 0 ? 'move' : 'grab');
      if (prevHover !== view.hoverGearIdx || prevCenter !== view.hoverCenterIdx) {
        draw();
      }
      return;
    }

    if (view.draggingOutputPulley && state.idlers.length === 0) {
      if (state.snap) {
        const C = solveZeroIdlerCenterDist(state.inTeeth, state.outTeeth, state.targetLen);
        if (C !== null) {
          const ang = Math.atan2(w.y, w.x);
          state.dx = +(C * Math.cos(ang)).toFixed(2);
          state.dy = +(C * Math.sin(ang)).toFixed(2);
        }
      } else {
        state.dx = +w.x.toFixed(2);
        state.dy = +w.y.toFixed(2);
      }
      document.getElementById('pulleyDx').value = mmToUnit(state.dx, state.units.dx);
      document.getElementById('pulleyDy').value = mmToUnit(state.dy, state.units.dy);
      updateAll();
      return;
    }

    if (view.draggingIdx >= 0) {
      const i = view.draggingIdx;
      let nx = w.x, ny = w.y;
      if (state.mode === 1 && state.snap) {
        const p = snapIdlerToTarget(i, nx, ny);
        nx = p.x; ny = p.y;
      }
      state.idlers[i].x = +nx.toFixed(2);
      state.idlers[i].y = +ny.toFixed(2);
      updateFastIdlerReadout(i);
      updateAll();
    } else if (view.panning) {
      view.ox = sx - view.px; view.oy = sy - view.py;
      draw();
    }
  });

  window.addEventListener('mouseup', e => {
    if (state.mode === 4) return;
    if (state.mode === 3) {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const w = s2w(sx, sy);

      if (view.linkingFromGearIdx >= 0) {
        const srcIdx = view.linkingFromGearIdx;
        view.linkingFromGearIdx = -1;
        const hit = hitTestGearNode(w.x, w.y, sx, sy);

        if (hit && hit.idx !== srcIdx) {
          linkGearNodes(srcIdx, hit.idx);
          recordHistory();
        }
        updateAll();
      }

      if (view.draggingGearBodyIdx >= 0) {
        const draggedIdx = view.draggingGearBodyIdx;
        view.draggingGearBodyIdx = -1;
        const draggedNode = state.gearNodes[draggedIdx];
        const rDragged = nodeR(draggedNode);

        for (let i = 0; i < state.gearNodes.length; i++) {
          if (i === draggedIdx) continue;
          const isLinked = state.gearLinks.some(
            lk => (lk.a === draggedIdx && lk.b === i) || (lk.a === i && lk.b === draggedIdx)
          );
          if (isLinked) continue;

          const other = state.gearNodes[i];
          const rOther = nodeR(other);
          const dist = Math.hypot(draggedNode.x - other.x, draggedNode.y - other.y);

          if (dist < (rDragged + rOther) * 0.72) {
            draggedNode.x = other.x;
            draggedNode.y = other.y;
            showToast(t('toastCoaxial'));
            break;
          }
        }
        updateAll();
        recordHistory();
      }

      view.panning = false;
      return;
    }

    if (view.draggingOutputPulley) {
      view.draggingOutputPulley = false;
      updateAll();
      recordHistory();
    }
    if (view.draggingIdx >= 0) {
      view.draggingIdx = -1;
      locusDirty = true;
      updateAll();
      recordHistory();
    }
    view.panning = false;
  });

  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => {
    if (state.mode === 4) {
      e.preventDefault();
      // 滾輪快速微調二值化門檻
      camState.threshOffset = Math.max(-55, Math.min(55, camState.threshOffset + (e.deltaY < 0 ? 2 : -2)));
      const sl = document.getElementById('camThreshSlider');
      const lbl = document.getElementById('valCamThresh');
      if (sl) sl.value = String(camState.threshOffset);
      if (lbl) lbl.textContent = (camState.threshOffset > 0 ? '+' : '') + camState.threshOffset;
      return;
    }
    e.preventDefault();
    hideNodeContextMenu();
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const wBefore = s2w(sx, sy);
    view.scale = Math.max(0.4, Math.min(12, view.scale * (e.deltaY < 0 ? 1.12 : 0.89)));
    view.ox = sx - wBefore.x * view.scale;
    view.oy = sy + wBefore.y * view.scale;
    draw();
  }, { passive: false });

  // 手機與平板觸控支援 (單指拖曳物件/圓心連線/平移 + 雙指縮放 + 長按開啟選單)
  let pinchDist0 = 0;
  let pinchScale0 = 1;
  let pinchWorldMid = { x: 0, y: 0 };
  let touchLongPressTimer = null;

  canvas.addEventListener('touchstart', e => {
    if (state.mode === 4) return;
    if (touchLongPressTimer) {
      clearTimeout(touchLongPressTimer);
      touchLongPressTimer = null;
    }

    if (e.touches.length === 2) {
      e.preventDefault();
      hideNodeContextMenu();
      view.panning = false;
      view.draggingIdx = -1;
      view.draggingOutputPulley = false;
      view.draggingGearBodyIdx = -1;
      view.linkingFromGearIdx = -1;

      const rect = canvas.getBoundingClientRect();
      const t0 = e.touches[0], t1 = e.touches[1];
      const mx = ((t0.clientX + t1.clientX) * 0.5) - rect.left;
      const my = ((t0.clientY + t1.clientY) * 0.5) - rect.top;
      pinchDist0 = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      pinchScale0 = view.scale;
      pinchWorldMid = s2w(mx, my);
      return;
    }

    if (e.touches.length === 1) {
      e.preventDefault();
      const touch = e.touches[0];
      canvas.dispatchEvent(new MouseEvent('mousedown', {
        clientX: touch.clientX,
        clientY: touch.clientY,
        button: 0,
        bubbles: true
      }));

      if (state.mode === 3) {
        const rect = canvas.getBoundingClientRect();
        const sx = touch.clientX - rect.left;
        const sy = touch.clientY - rect.top;
        const w = s2w(sx, sy);
        const hit = hitTestGearNode(w.x, w.y, sx, sy);
        if (hit) {
          touchLongPressTimer = setTimeout(() => {
            view.draggingGearBodyIdx = -1;
            view.linkingFromGearIdx = -1;
            openNodeContextMenu(hit.idx, sx, sy);
          }, 520);
        }
      }
    }
  }, { passive: false });

  canvas.addEventListener('touchmove', e => {
    if (state.mode === 4) return;
    if (touchLongPressTimer) {
      clearTimeout(touchLongPressTimer);
      touchLongPressTimer = null;
    }

    if (e.touches.length === 2) {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const t0 = e.touches[0], t1 = e.touches[1];
      const mx = ((t0.clientX + t1.clientX) * 0.5) - rect.left;
      const my = ((t0.clientY + t1.clientY) * 0.5) - rect.top;
      const dist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      view.scale = Math.max(0.4, Math.min(12, pinchScale0 * (dist / pinchDist0)));
      view.ox = mx - pinchWorldMid.x * view.scale;
      view.oy = my + pinchWorldMid.y * view.scale;
      draw();
      return;
    }

    if (e.touches.length === 1) {
      e.preventDefault();
      const touch = e.touches[0];
      window.dispatchEvent(new MouseEvent('mousemove', {
        clientX: touch.clientX,
        clientY: touch.clientY,
        button: 0
      }));
    }
  }, { passive: false });

  canvas.addEventListener('touchend', e => {
    if (touchLongPressTimer) {
      clearTimeout(touchLongPressTimer);
      touchLongPressTimer = null;
    }
    if (state.mode === 4) return;
    const touch = (e.changedTouches && e.changedTouches[0]) || { clientX: 0, clientY: 0 };
    window.dispatchEvent(new MouseEvent('mouseup', {
      clientX: touch.clientX,
      clientY: touch.clientY,
      button: 0
    }));
  });

  document.getElementById('btnResetView').addEventListener('click', () => {
    if (state.mode === 4) {
      camState.threshOffset = 0;
      camState.prominencePct = 16;
      const slT = document.getElementById('camThreshSlider');
      const lblT = document.getElementById('valCamThresh');
      const slP = document.getElementById('camPromSlider');
      const lblP = document.getElementById('valCamProminence');
      if (slT) slT.value = '0';
      if (lblT) lblT.textContent = '0';
      if (slP) slP.value = '16';
      if (lblP) lblP.textContent = '16';
      showToast(t('toastViewReset'));
      return;
    }
    resetView();
    showToast(t('toastViewReset'));
  });

  document.getElementById('btnPreset').addEventListener('click', () => {
    if (state.mode === 4) {
      camState.simTeeth = 28;
      camState.threshOffset = 0;
      camState.prominencePct = 16;
      camState.roiMode = 'auto';
      camState.polarity = 'auto';
      document.getElementById('camSimTeethSlider').value = '28';
      document.getElementById('valSimTeethLabel').textContent = '28';
      document.getElementById('camThreshSlider').value = '0';
      document.getElementById('valCamThresh').textContent = '0';
      document.getElementById('camPromSlider').value = '16';
      document.getElementById('valCamProminence').textContent = '16';
      document.getElementById('camRoiMode').value = 'auto';
      document.getElementById('camPolarity').value = 'auto';
      showToast(t('toastPreset'));
      return;
    }
    if (state.mode === 3) {
      state.gearNodes = [
        { id: 1, name: '', teeth: 18, type: 'gear', role: 'input', x: -70, y: 0, phase: 0 },
        { id: 2, name: '', teeth: 36, type: 'gear', role: 'none', x: -27, y: 0, phase: 0 },
        { id: 3, name: '', teeth: 18, type: 'pulley', role: 'none', x: -27, y: 0, phase: 0 },
        { id: 4, name: '', teeth: 36, type: 'pulley', role: 'output', x: 75, y: 0, phase: 0 }
      ];
      snapTwoGearsToMesh(0, 1);
      state.gearNodes[2].x = state.gearNodes[1].x;
      state.gearNodes[2].y = state.gearNodes[1].y;
      state.gearLinks = [
        { a: 0, b: 1, kind: 'mesh' },
        { a: 2, b: 3, kind: 'belt' }
      ];
      renderGearItemCards();
      resetView();
      updateAll();
      recordHistory();
      showToast(t('toastPreset'));
      return;
    }

    state.inTeeth = 18; state.outTeeth = 36; state.dx = 75; state.dy = 125;
    state.targetLen = 450; state.defaultOd = 22; state.activeIdx = 0;
    state.idlers = [
      { od: 22, x: 32.0, y: 52.0, span: 'upper', wrap: 'outside', uOd: state.units.defaultOd, uX: state.units.dx, uY: state.units.dy },
      { od: 22, x: 68.0, y: 26.0, span: 'lower', wrap: 'inside', uOd: state.units.defaultOd, uX: state.units.dx, uY: state.units.dy }
    ];
    if (state.mode === 1 && state.snap) {
      const p = snapIdlerToTarget(0, state.idlers[0].x, state.idlers[0].y);
      state.idlers[0].x = +p.x.toFixed(2); state.idlers[0].y = +p.y.toFixed(2);
    }
    locusDirty = true;
    syncInputsFromState();
    setMode(state.mode, false, false);
    renderIdlerCards();
    resetView();
    updateAll();
    recordHistory();
    showToast(t('toastPreset'));
  });

  document.getElementById('btnCopyAll').addEventListener('click', () => {
    if (CALC_MODES[state.mode]) {
      const tiles = [...document.querySelectorAll('#calcTiles .stat')].map(el => `${el.querySelector('.stat-label').textContent}: ${el.querySelector('.stat-value').textContent} (${el.querySelector('.stat-note').textContent})`);
      const notes = [...document.querySelectorAll('#calcWarn .callout')].map(el => `- ${el.textContent}`);
      copyText(`=== Team 8725 | ${document.getElementById('topbarModeTitle').textContent} ===\n${tiles.join('\n')}\n${notes.join('\n')}\n`).then(ok => showToast(t(ok ? 'toastReportCopied' : 'mbShareFailed')));
      return;
    }
    if (state.mode === 5) {
      const txt = multi.reportText();
      if (!txt) return;
      navigator.clipboard.writeText(txt);
      showToast(t('toastReportCopied'));
      return;
    }
    if (state.mode === 4) {
      const res = camState.lastResult;
      const Z = res.stableTeeth || res.peakTeeth || 0;
      const txt = `=== Team 8725 | Gear Tooth Counter Report (experimental) ===\n` +
        `Detected Teeth: ${Z} T (Contour Peak: ${res.peakTeeth}T / Spectral DFT: ${res.specTeeth}T)\n` +
        `Confidence: ${res.confidence.toFixed(1)}% (DB similarity: +${(res.dbBoost || 0).toFixed(1)}%) | Circularity: ${(res.circularity * 100).toFixed(1)}%\n` +
        `User-verified accuracy: ${formatAccuracy()} | DB samples: ${camState.gearDb.length} | Live Rate: ${Math.round(camState.fpsSmooth)} FPS\n`;
      navigator.clipboard.writeText(txt);
      showToast(t('toastReportCopied'));
      return;
    }
    if (state.mode === 3) {
      const gSol = solveGearRatioSystem();
      let txt = `=== FRC 8725 Misty Panther | Gear Ratio Report ===\n`;
      state.gearNodes.forEach((n, i) => {
        const customName = (n.name || '').trim();
        const namePart = customName ? ` [${customName}]` : '';
        txt += `#0${i + 1}${namePart}: ${n.type.toUpperCase()} ${n.teeth}T (${n.role.toUpperCase()}) @ (${n.x.toFixed(1)}, ${n.y.toFixed(1)})\n`;
      });
      if (gSol.valid) {
        txt += `Result Ratio: 1 : ${gSol.reductionRatio.toFixed(2)} (Speed: ${gSol.outputSpeed.toFixed(3)}x)\nPath: ${gSol.pathStr}\n`;
      }
      navigator.clipboard.writeText(txt);
      showToast(t('toastReportCopied'));
      return;
    }

    if (!lastSol || !lastSol.valid) return;
    const L = lastSol.totalLen;
    let txt = '';
    if (state.lang === 'en') {
      txt += `=== FRC 8725 Misty Panther | HTD-5M Belt Report ===\n`;
      txt += `Input Pulley: ${state.inTeeth}T (0, 0) | Output Pulley: ${state.outTeeth}T (X=${state.dx.toFixed(2)}mm, Y=${state.dy.toFixed(2)}mm | Center C=${lastSol.mainD.toFixed(2)}mm)\n`;
      txt += `1. Nearest Upper Int Belt Len: ${Math.floor(L) + 1} mm\n`;
      txt += `2. Exact Belt Length: ${L.toFixed(2)} mm (${(L / MM_PER_IN).toFixed(3)} in / ${(L / PITCH).toFixed(2)} T)\n`;
      txt += `3. Nearest Lower Int Belt Len: ${Math.ceil(L) - 1} mm\n`;
      state.idlers.forEach((it, i) => {
        txt += `[Idler #0${i + 1}] OD=${it.od.toFixed(2)}mm (${it.wrap === 'outside' ? 'Outside' : 'Inside'}): Rel to Input(${it.x.toFixed(2)}mm, ${it.y.toFixed(2)}mm) | Rel to Output(${(it.x - state.dx).toFixed(2)}mm, ${(it.y - state.dy).toFixed(2)}mm)\n`;
      });
    } else {
      txt += `=== FRC 8725 Misty Panther | HTD-5M 皮帶計算報告 ===\n`;
      txt += `輸入皮帶輪: ${state.inTeeth}T (0, 0) | 輸出皮帶輪: ${state.outTeeth}T (X=${state.dx.toFixed(2)}mm, Y=${state.dy.toFixed(2)}mm | 中心距 C=${lastSol.mainD.toFixed(2)}mm)\n`;
      txt += `1. 最接近大整數皮帶長: ${Math.floor(L) + 1} mm\n`;
      txt += `2. 實際算出皮帶長度: ${L.toFixed(2)} mm (${(L / MM_PER_IN).toFixed(3)} in / ${(L / PITCH).toFixed(2)} 齒)\n`;
      txt += `3. 最接近小整數皮帶長: ${Math.ceil(L) - 1} mm\n`;
      state.idlers.forEach((it, i) => {
        txt += `[惰輪 #0${i + 1}] OD=${it.od.toFixed(2)}mm (${it.wrap === 'outside' ? '外壓背側' : '內撐齒側'}): 相對輸入輪(${it.x.toFixed(2)}mm, ${it.y.toFixed(2)}mm) | 相對輸出輪(${(it.x - state.dx).toFixed(2)}mm, ${(it.y - state.dy).toFixed(2)}mm)\n`;
      });
    }
    navigator.clipboard.writeText(txt);
    showToast(t('toastReportCopied'));
  });

  function resize() {
    const prevW = lastCanvasCssW;
    const prevH = lastCanvasCssH;
    const rect = syncCanvasAspect();
    if (prevW === 0 || prevH === 0 || Math.abs(rect.width - prevW) > 16 || Math.abs(rect.height - prevH) > 48) {
      resetView();
    } else {
      if (rect.width !== prevW || rect.height !== prevH) {
        view.ox += (rect.width - prevW) * 0.5;
        view.oy += (rect.height - prevH) * 0.5;
        lastCanvasCssW = rect.width;
        lastCanvasCssH = rect.height;
      }
      draw();
    }
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => {
    setTimeout(resetView, 90);
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      resize();
    });
    ro.observe(canvas);
  }

  // =========================================================================
  // 外殼：手機漢堡選單、側邊欄收合、配色主題
  // =========================================================================
  const railEl = document.getElementById('rail');
  const shellEl = document.getElementById('app-shell');
  const navToggle = document.querySelector('[data-nav-toggle]');
  const sidebarToggle = document.querySelector('[data-sidebar-toggle]');
  const THEME_KEY = 'frc8725.tools.theme';
  const SIDEBAR_KEY = 'frc8725.tools.sidebarCollapsed';

  function setNavOpen(open) {
    railEl.classList.toggle('is-open', open);
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? t('navClose') : t('navOpen'));
  }
  function syncShellLabels() {
    const open = railEl.classList.contains('is-open');
    navToggle.setAttribute('aria-label', open ? t('navClose') : t('navOpen'));
    const collapsed = shellEl.classList.contains('is-collapsed');
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
    sidebarToggle.setAttribute('aria-label', collapsed ? t('sidebarExpand') : t('sidebarCollapse'));
  }
  navToggle.addEventListener('click', () => setNavOpen(!railEl.classList.contains('is-open')));
  sidebarToggle.addEventListener('click', () => {
    shellEl.classList.toggle('is-collapsed');
    try { localStorage.setItem(SIDEBAR_KEY, shellEl.classList.contains('is-collapsed') ? '1' : '0'); } catch (_) {}
    syncShellLabels();
  });
  try { if (localStorage.getItem(SIDEBAR_KEY) === '1') shellEl.classList.add('is-collapsed'); } catch (_) {}

  // 有滑鼠的桌面：側欄平常收成圖示列，滑鼠移過去（或鍵盤聚焦）時浮出展開，不推擠右側內容。
  // 觸控裝置維持原本的點擊收合按鈕。
  const hoverRailMQ = window.matchMedia('(min-width: 769px) and (hover: hover) and (pointer: fine)');
  let railLeaveTimer = 0;
  let railSavedCollapsed = shellEl.classList.contains('is-collapsed');
  function railPeek(open) {
    if (!shellEl.classList.contains('is-hover-rail')) return;
    clearTimeout(railLeaveTimer);
    if (open) {
      shellEl.classList.add('is-peek');
    } else {
      railLeaveTimer = setTimeout(() => {
        if (railEl.matches(':hover') || railEl.contains(document.activeElement)) return;
        shellEl.classList.remove('is-peek');
      }, 180);
    }
  }
  function applyHoverRail() {
    if (hoverRailMQ.matches) {
      if (!shellEl.classList.contains('is-hover-rail')) railSavedCollapsed = shellEl.classList.contains('is-collapsed');
      shellEl.classList.add('is-hover-rail');
      shellEl.classList.remove('is-peek', 'is-collapsed');
    } else if (shellEl.classList.contains('is-hover-rail')) {
      shellEl.classList.remove('is-hover-rail', 'is-peek');
      shellEl.classList.toggle('is-collapsed', railSavedCollapsed);
    }
    syncShellLabels();
  }
  railEl.addEventListener('mouseenter', () => railPeek(true));
  railEl.addEventListener('mouseleave', () => railPeek(false));
  railEl.addEventListener('focusin', () => railPeek(true));
  railEl.addEventListener('focusout', () => railPeek(false));
  railEl.addEventListener('click', e => { if (e.target.closest('.nav-link')) { e.target.closest('.nav-link').blur(); railPeek(false); } });
  hoverRailMQ.addEventListener('change', applyHoverRail);
  applyHoverRail();

  function currentTheme() {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  }
  function syncThemeButton() {
    const btn = document.getElementById('btnTheme');
    const light = currentTheme() === 'light';
    document.getElementById('btnThemeText').textContent = light ? t('themeToDark') : t('themeToLight');
    btn.setAttribute('aria-pressed', String(light));
    btn.setAttribute('title', t('themeAria'));
  }
  function applyTheme(theme) {
    if (theme === 'light') document.documentElement.dataset.theme = 'light';
    else delete document.documentElement.dataset.theme;
    try { localStorage.setItem(THEME_KEY, theme); } catch (_) {}
    refreshPaint();
    syncThemeButton();
    multi.refresh();
    calcs.refresh();
    draw();
  }
  document.getElementById('btnTheme').addEventListener('click', () => {
    applyTheme(currentTheme() === 'light' ? 'dark' : 'light');
  });

  // 初始化啟動
  const multi = createMultiBelt({
    t, toast, pasteCode: () => openPasteCodeDialog(),
    onKindChange: chain => {
      multiFamily = chain ? 'chain' : 'belt';
      if (state.mode !== 5) return;
      setNavActive('btnMode5', !chain);
      setNavActive('btnModeChain', chain);
      syncModeAndZeroIdlerUI();
    }
  });
  const calcs = createCalcs({
    t, toast, pasteCode: () => openPasteCodeDialog(),
    getRatio: () => { const g = solveGearRatioSystem(); return g && g.valid ? g.reductionRatio : null; }
  });
  const home = createHome({ t });
  const parts = createParts({ t, toast: msg => showToast(msg) });
  refreshPaint();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => draw());
  arrangeGearNodesInOrder();
  const pendingShare = takeShareCodeFromHash();
  state.mode = modeFromHash();

  applyLanguageStaticText();
  syncInputsFromState();
  if (state.mode === 1 && state.snap && state.idlers.length > 0) {
    const p = snapIdlerToTarget(0, state.idlers[0].x, state.idlers[0].y);
    state.idlers[0].x = +p.x.toFixed(2); state.idlers[0].y = +p.y.toFixed(2);
  }
  renderIdlerCards();
  renderGearItemCards();
  // 動態產生的純圖示按鈕也要有滑鼠提示（title 跟 aria-label 一樣）
  const titleIconButtons = rootEl => {
    const list = rootEl.matches && rootEl.matches('button[aria-label]') ? [rootEl] : [];
    if (rootEl.querySelectorAll) list.push(...rootEl.querySelectorAll('button[aria-label]'));
    list.forEach(el => { if (!el.title && !el.textContent.trim()) el.title = el.getAttribute('aria-label'); });
  };
  new MutationObserver(muts => muts.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) titleIconButtons(n); })))
    .observe(document.body, { childList: true, subtree: true });
  setMode(state.mode, state.mode === 5 && location.hash !== '#/belt', false);
  resetView();
  updateAll();
  recordHistory();
  if (pendingShare) loadShareCode(pendingShare.code).then(ok => { if (!ok) showToast(t('codeDlgBad')); });
})();

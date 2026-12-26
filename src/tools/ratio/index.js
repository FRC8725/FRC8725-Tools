/** 齒輪比計算：排物件、選連接方式，算總齒輪比、扭力、轉速與方向。 */
import { escapeHtml, icon, qs } from '../../ui/dom.js';
import { badge, selectField, statCard } from '../../ui/components.js';
import { openDialog } from '../../ui/dialog.js';
import { toast, toastError } from '../../ui/toast.js';
import { createHistory } from '../../core/history.js';
import { exportPng, datedName } from '../../core/export-png.js';
import { shareCode, toastBadCode } from '../../core/share-ui.js';
import { t, getLang } from '../../core/i18n.js';
import { setHtml, repaint, markInvalid, option, numberField, notices, bindTabs, panelHtml, tabCount } from '../../core/view.js';
import * as model from './model.js';
import { createRatioCanvas } from './canvas.js';
import './text.js';

const SIZES = { gear: [['gear10', '10 DP'], ['gear', '20 DP'], ['gear32', '32 DP']], sprocket: [['sprocket25', '#25'], ['sprocket35', '#35']] };
const REASONS = { noInOut: 'ratioNoInOut', badLink: 'ratioBadLink', conflict: 'ratioConflict', unconnected: 'ratioUnconnected' };

// 換頁、換語言都保留配置與上一步
let state = null;
let history = null;
let tab = 'items';
let live = null;

function openSession() {
  if (state) return;
  state = model.defaultState();
  history = createHistory({
    limit: 60,
    wait: 320,
    snapshot: () => JSON.stringify(state),
    restore: (snap) => { state = JSON.parse(snap); live?.restored(); },
    onChange: () => live?.historyChanged(),
  });
}

/** 目前算出的減速比，給機構計算帶入；還沒接好傳動時是 0。 */
export function currentRatio() {
  openSession();
  const result = model.solve(state);
  return result.valid ? result.ratio : 0;
}

export function mount(body, { signal, shared, onHistory }) {
  openSession();
  let ok = true;
  if (shared) {
    const next = model.fromShared(shared);
    ok = !!next;
    if (next) state = next;
  }
  history.now();

  const e = (key, vars) => escapeHtml(t(key, vars));
  let expanded = -1;
  let allOpen = false;
  let chain = null;
  let dragFrom = -1; // 列表拖曳中的位置；拖曳時不重畫列表
  let autoNote = '';

  const nameOf = (node, i) => (node.name || '').trim() || `${t('gearObjTitle')} ${i + 1}`;
  const typeName = (node) => (model.isGear(node) ? `${model.gearDP(node)}DP ${t('ratioGearShort')}` : model.isSprocket(node) ? t(node.type === 'sprocket35' ? 'typeSprocket35' : 'typeSprocket25') : t('mbLegendPulley'));
  const roleName = (role) => t({ input: 'roleInputTag', output: 'roleOutputTag', none: 'roleNoneTag' }[role]);
  const summary = (node) => `${typeName(node)} ${node.teeth}T${node.role === 'none' ? '' : ` · ${roleName(node.role)}`}`;

  body.innerHTML = `
    <div class="x-bench">
      ${panelHtml([
        { id: 'items', label: t('tabItems') },
        { id: 'links', label: t('tabLinks') },
        { id: 'guide', label: t('tabGuide'), html: `<section class="x-group"><h2>${e('ratioGuideTitle')}</h2><ul class="x-tips">${t('ratioGuideHTML')}</ul></section>` },
      ], t('panelLabel'))}
      <div class="x-stage">
        <div class="grid grid--stats x-stats" data-stats aria-live="polite"></div>
        <section class="card card--flush x-board" aria-label="${e('ratioCanvasAria')}">
          <div class="x-board-bar">
            <div class="row">
              <button class="button button--sm button--ghost" type="button" data-act="fit">${icon('icon-expand')}${e('mbFit')}</button>
              <button class="button button--sm button--ghost" type="button" data-act="arrange">${icon('icon-list')}${e('btnArrangeGears')}</button>
              <button class="button button--sm button--ghost" type="button" data-act="example">${icon('icon-box')}${e('ratioExample')}</button>
              <button class="button button--sm button--ghost" type="button" data-act="export">${icon('icon-download')}${e('mbExportPng')}</button>
            </div>
          </div>
          <canvas class="x-canvas" tabindex="0" role="img" aria-label="${e('ratioCanvasAria')}"></canvas>
          <div class="x-board-foot"><span>${e('ratioCanvasHint')}</span></div>
        </section>
        <p class="x-path num" data-path></p>
      </div>
    </div>`;
  const panel = qs('.x-panel', body);
  const itemsPane = qs('[data-pane="items"]', panel);
  const linksPane = qs('[data-pane="links"]', panel);
  itemsPane.innerHTML = '<div data-items></div>';
  linksPane.innerHTML = '<div data-links></div>';
  const itemsBox = itemsPane.firstElementChild;
  const linksBox = linksPane.firstElementChild;

  const board = createRatioCanvas(qs('canvas', body), {
    signal,
    getState: () => state,
    view: () => ({ selected: expanded, label: (node, i) => `#${i + 1} ${(node.name || '').trim() || typeName(node)} ${node.teeth}T` }),
    on: {
      select(i) { if (!allOpen && expanded !== i) { expanded = i; renderItems(); } },
      locked: (i) => toast(t('gearLockedNoMove', { n: i + 1 })),
      menu: openMenu,
      drag(i, x, y) { Object.assign(state.gearNodes[i], { x, y }); model.resnap(state, i); refresh(false); },
      nudged: () => history.later(),
      drop(i) { if (model.dropOnto(state, i)) toast(t('toastCoaxial')); commit(); },
      link(from, to) {
        const result = model.link(state, from, to);
        if (result.ok) toast(t(result.key)); else toastError(t(result.key));
        commit();
      },
    },
  });
  bindTabs(panel, { current: tab, signal, onChange(id) { tab = id; } });

  function commit({ fit = false } = {}) {
    history.now();
    refresh();
    if (fit) board.fit();
  }
  function refresh(forms = true) {
    if (forms) renderItems();
    renderLinks();
    renderResult();
    board.request();
  }
  live = {
    restored() { if (expanded >= state.gearNodes.length) expanded = -1; refresh(); },
    historyChanged: () => onHistory(history.canUndo, history.canRedo),
  };
  live.historyChanged();

  /* ---------- 結果 ---------- */
  /** 傳動路徑的文字；報告沿用舊格式，隊上貼過的紀錄才對得起來。 */
  const pathText = (path) => path.map(({ index, kind }) => {
    const node = state.gearNodes[index];
    const name = (node.name || '').trim();
    const stage = name ? `#${index + 1} ${name}(${node.teeth}T)` : `#${index + 1}(${node.teeth}T)`;
    const mark = { coax: getLang() === 'en' ? ' ==[Coaxial]== ' : ' ==[共軸]== ', mesh: ' \u2699 ', chain: '  chain  ', belt: '  belt  ' }[kind] || '';
    return mark + stage;
  }).join(' \u2794 ');
  const reasonText = (result) => t(REASONS[result.reason], { n: result.at + 1 });
  const ratioText = ({ ratio, speed }) => `1 : ${ratio.toFixed(2)}  (${speed.toFixed(2)}x)`;

  function renderResult() {
    const result = model.solve(state);
    const cards = result.valid ? [
      { label: t('ratioTotal'), value: `1 : ${result.ratio.toFixed(2)}`, note: t(result.ratio >= 1 ? 'ratioReduce' : 'ratioIncrease') },
      { label: t('ratioTorque'), value: `${result.ratio.toFixed(3)}x`, note: t('ratioNoLoss') },
      { label: t('ratioSpeed'), value: `${result.speed.toFixed(3)}x` },
      { label: t('ratioDir'), value: t(result.dir === 1 ? 'ratioSameDir' : 'ratioRevDir'), tone: 'success' },
    ] : [{ label: t('ratioTotal'), value: '-- : --' }, { label: t('ratioTorque'), value: '--' }, { label: t('ratioSpeed'), value: '--' }, { label: t('ratioDir'), value: t('ratioStandby'), tone: 'warning' }];
    setHtml(qs('[data-stats]', body), cards.map(statCard).join(''));
    setHtml(qs('[data-path]', body), result.valid
      ? `${e('ratioPath')}${result.path.map(({ index, kind }) => `${kind ? ` ${badge({ label: t(`chainKind_${kind}`) })} ` : ''}#${index + 1} ${escapeHtml((state.gearNodes[index].name || '').trim())} ${state.gearNodes[index].teeth}T`).join('')}`
      : `${icon('icon-info')}${escapeHtml(reasonText(result))}`);
  }

  /* ---------- 物件 ---------- */
  function itemHtml(node, i) {
    const open = allOpen || i === expanded;
    const family = model.familyOf(node);
    // 類型選單的值是完整型別：換大類時用預設的 DP／鏈號
    const families = [['pulley', 'mbLegendPulley'], ['gear', 'ratioGearShort'], ['sprocket', 'mbLegendPulley_chain']]
      .map(([name, key]) => [name === family ? node.type : { pulley: 'pulley', gear: 'gear', sprocket: 'sprocket25' }[name], t(key)]);
    return `
      <li class="x-wheel"${i === expanded ? ' data-active' : ''} data-i="${i}" data-kind="${family}">
        <div class="x-wheel-head">
          <button class="x-wheel-toggle" type="button" data-act="toggle" data-key="toggle-${i}" aria-expanded="${open}"${open ? ` aria-controls="item-${i}"` : ''}>
            <span class="x-wheel-num num" aria-hidden="true">${i + 1}</span>
            <span class="x-wheel-copy"><strong data-name="${i}">${escapeHtml(nameOf(node, i))}</strong><small class="num" data-summary="${i}">${escapeHtml(summary(node))}</small></span>
          </button>
          <button class="icon-button" type="button" data-act="lock" data-key="lock-${i}" aria-pressed="${!!node.locked}" aria-label="${e(node.locked ? 'gearUnlockAria' : 'gearLockAria', { n: i + 1 })}">${icon(node.locked ? 'icon-lock' : 'icon-unlock')}</button>
          <button class="icon-button icon-button--danger" type="button" data-act="remove" data-key="remove-${i}" aria-label="${e('gearRemoveAria', { n: i + 1 })}"${state.gearNodes.length <= 1 ? ' disabled' : ''}>${icon('icon-close')}</button>
        </div>
        ${open ? `
          <div class="x-fields x-wheel-body" id="item-${i}">
            <div class="field x-wide"><label class="field-label" for="name-${i}">${e('gearNameLabel')}</label><input type="text" id="name-${i}" data-f="name" maxlength="28" value="${escapeHtml(node.name || '')}" placeholder="${e('gearNamePlaceholder')}"></div>
            ${selectField({ id: `type-${i}`, name: 'type', label: t('gearTypeLabel'), value: node.type, options: families })}
            ${SIZES[family] ? selectField({ id: `size-${i}`, name: 'type', label: t(family === 'gear' ? 'gearDpLabel' : 'gearChainSizeLabel'), value: node.type, options: SIZES[family] })
              : `<div class="field"><span class="field-label">${e('gearPitchLabel')}</span><p class="x-static">HTD-5M</p></div>`}
            ${numberField({ id: `teeth-${i}`, label: t('gearTeethLabel'), value: node.teeth, attrs: 'data-f="teeth" min="8" max="200" step="1"' })}
            ${selectField({ id: `role-${i}`, name: 'role', label: t('gearRoleLabel'), value: node.role, options: ['none', 'input', 'output'].map((r) => [r, roleName(r)]) })}
            <p class="muted num x-wide" data-pd="${i}">PD ${(model.radiusOf(node) * 2).toFixed(2)} mm</p>
          </div>` : ''}
      </li>`;
  }
  function renderItems() {
    const full = state.gearNodes.length >= model.MAX_NODES ? ' disabled' : '';
    const add = (family, key) => `<button class="button button--sm" type="button" data-act="add" data-family="${family}" data-key="add-${family}"${full}>${icon('icon-plus')}${e(key)}</button>`;
    repaint(itemsBox, `
      <section class="x-group">
        <div class="section-head"><h2>${e('ratioItemsTitle')}</h2><button class="button button--sm button--quiet" type="button" data-act="all" data-key="all" aria-pressed="${allOpen}">${e(allOpen ? 'mbCollapseAll' : 'mbExpandAll')}</button></div>
        <ul class="x-wheels">${state.gearNodes.map(itemHtml).join('')}</ul>
        <div class="button-group">${add('gear', 'gearAddGear')}${add('pulley', 'gearAddPulley')}${add('sprocket', 'gearAddSprocket')}</div>
      </section>`);
  }

  /* ---------- 連接順序 ---------- */
  function renderLinks() {
    if (dragFrom >= 0) return;
    chain = model.deriveChain(state);
    const { order, kinds, branched } = chain;
    const issues = model.chainIssues(state, chain);
    const errors = issues.filter((x) => !x.warning);
    const warnings = issues.filter((x) => x.warning);
    tabCount(panel, 'links', issues.length, errors.length ? 'danger' : 'warning');
    const list = (items, tone) => (items.length ? [{ tone, html: items.map((x) => `<p>${e(x.key, x.vars)}</p>`).join('') }] : []);
    const move = (name, iconName, key, at, off) => `<button class="icon-button" type="button" data-act="${name}" data-pos="${at}" data-key="${name}-${at}" aria-label="${e(key, { n: order[at] + 1 })}"${off ? ' disabled' : ''}>${icon(iconName)}</button>`;
    repaint(linksBox, `
      <section class="x-group">
        <div class="section-head"><h2>${e('ratioLinksTitle')}</h2>
          <div class="row"><button class="button button--sm" type="button" data-act="clear" data-key="clear"${state.gearLinks.length ? '' : ' disabled'}>${e('btnClearGearLinks')}</button><button class="button button--sm button--primary" type="button" data-act="auto" data-key="auto" data-tooltip="${e('chainAutoConnectHint')}">${icon('icon-link')}${e('chainAutoConnect')}</button></div>
        </div>
        <p class="muted">${e('gearChainHelp')}</p>
        ${notices([
          ...(autoNote ? [{ tone: 'success', html: escapeHtml(autoNote) }] : []),
          ...(branched ? [{ tone: 'info', html: e('chainBranchNote') }] : []),
          ...list(errors, 'danger'), ...list(warnings, 'warning'),
          ...(issues.length || autoNote ? [] : [{ tone: 'success', html: e('chainOk') }]),
        ])}
        <ol class="x-chain">${order.map((i, at) => {
          const node = state.gearNodes[i];
          const issue = issues.find((x) => x.at === at);
          return `
            <li class="x-chain-item" draggable="true" data-pos="${at}">
              <span class="x-wheel-num num" aria-hidden="true">${i + 1}</span>
              <span class="x-wheel-copy"><strong>${escapeHtml(nameOf(node, i))}</strong><small class="num">${escapeHtml(summary(node))}</small></span>
              ${move('up', 'icon-sort-asc', 'chainUp', at, at === 0)}${move('down', 'icon-sort-desc', 'chainDown', at, at === order.length - 1)}
            </li>
            ${at === order.length - 1 ? '' : `<li class="x-chain-link" data-tone="${issue ? (issue.warning ? 'warning' : 'danger') : ''}">
              <label class="visually-hidden" for="link-${at}">${e('chainKindAria', { a: i + 1, b: order[at + 1] + 1 })}</label>
              <div class="select-wrap"><select id="link-${at}" data-link="${at}">${model.LINK_KINDS.map((k) => option(k, t(`chainKind_${k}`), kinds[at])).join('')}</select>${icon('icon-chevron-down')}</div>
            </li>`}`;
        }).join('')}</ol>
      </section>`);
  }
  function moveItem(from, to) {
    if (from === to || to < 0 || to >= chain.order.length) return;
    model.moveInChain(state, chain, from, to);
    commit();
    const button = qs(`[data-act="${to < from ? 'up' : 'down'}"][data-pos="${to}"]`, linksBox);
    if (button && !button.disabled) button.focus();
  }

  /* ---------- 操作 ---------- */
  const actions = {
    fit: () => board.fit(),
    arrange() { model.arrange(state); commit({ fit: true }); },
    example() { state = model.exampleState(); expanded = -1; commit({ fit: true }); toast(t('toastPreset')); },
    export: exportImage,
    add({ family }) {
      if (state.gearNodes.length >= model.MAX_NODES) { toastError(t('gearMaxReached', { n: model.MAX_NODES })); return; }
      model.addNode(state, family);
      expanded = state.gearNodes.length - 1;
      commit({ fit: true });
      qs(`#name-${expanded}`, itemsBox)?.focus();
    },
    all() { allOpen = !allOpen; if (!allOpen) expanded = -1; renderItems(); board.request(); },
    toggle(_, i) { if (allOpen) { allOpen = false; expanded = i; } else expanded = expanded === i ? -1 : i; renderItems(); board.request(); },
    lock(_, i) { const node = state.gearNodes[i]; node.locked = !node.locked; commit(); },
    remove(_, i) {
      model.removeNode(state, i);
      if (expanded >= state.gearNodes.length) expanded = -1;
      commit();
      qs(`[data-key="toggle-${Math.min(i, state.gearNodes.length - 1)}"]`, itemsBox)?.focus();
      toast(t('gearRemoved', { n: i + 1 }));
    },
    clear() { state.gearLinks = []; commit(); },
    auto() {
      if (state.gearNodes.length < 2) { toast(t('chainAutoNeedTwo')); return; }
      const { order, kinds } = model.autoConnect(state);
      const list = kinds.map((k, i) => `#${order[i] + 1}→#${order[i + 1] + 1} ${t(`chainKind_${k}`)}`).join(t('listComma'));
      autoNote = [t('chainAutoDone', { list }), order.some((i) => state.gearNodes[i].locked) && t('chainAutoLocked'), t('chainAutoUndo')].filter(Boolean).join(' ');
      commit();
      autoNote = '';
      toast(t('chainAutoShort'));
    },
    up: ({ pos }) => moveItem(+pos, +pos - 1),
    down: ({ pos }) => moveItem(+pos, +pos + 1),
  };
  body.addEventListener('click', (event) => {
    const button = event.target.closest('[data-act]');
    if (button) actions[button.dataset.act](button.dataset, +button.closest('[data-i]')?.dataset.i);
  });

  itemsBox.addEventListener('input', (event) => {
    const { f } = event.target.dataset;
    if (!f) return;
    const i = +event.target.closest('[data-i]').dataset.i;
    const node = state.gearNodes[i];
    if (f === 'name') node.name = event.target.value;
    else {
      const teeth = Math.round(+event.target.value);
      const bad = !(teeth >= 8 && teeth <= 200);
      markInvalid(event.target, bad);
      if (bad) return;
      node.teeth = teeth;
      model.resnap(state, i);
    }
    qs(`[data-name="${i}"]`, itemsBox).textContent = nameOf(node, i);
    qs(`[data-summary="${i}"]`, itemsBox).textContent = summary(node);
    qs(`[data-pd="${i}"]`, itemsBox).textContent = `PD ${(model.radiusOf(node) * 2).toFixed(2)} mm`;
    history.later();
    refresh(false);
  });
  itemsBox.addEventListener('change', (event) => {
    const { name, value } = event.target;
    if (name !== 'type' && name !== 'role') return;
    const i = +event.target.closest('[data-i]').dataset.i;
    if (name === 'type') model.setType(state, i, value); else model.setRole(state, i, value);
    commit();
  });
  linksBox.addEventListener('change', (event) => {
    const { link } = event.target.dataset;
    if (link === undefined) return;
    model.applyChain(state, chain.order, chain.kinds.map((kind, i) => (i === +link ? event.target.value : kind)));
    commit();
  });

  // 滑鼠拖曳排序；觸控與鍵盤用上下按鈕
  let dropTo = -1;
  const clearMarks = () => linksBox.querySelectorAll('[data-drop]').forEach((row) => row.removeAttribute('data-drop'));
  linksBox.addEventListener('dragstart', (event) => {
    const row = event.target.closest?.('.x-chain-item');
    if (!row) return;
    dragFrom = dropTo = +row.dataset.pos;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', row.dataset.pos);
  });
  linksBox.addEventListener('dragover', (event) => {
    if (dragFrom < 0) return;
    event.preventDefault();
    const row = event.target.closest('.x-chain-item');
    clearMarks();
    if (!row) return;
    const box = row.getBoundingClientRect();
    const after = event.clientY > box.top + box.height / 2;
    row.dataset.drop = after ? 'after' : 'before';
    const to = +row.dataset.pos + (after ? 1 : 0);
    dropTo = to > dragFrom ? to - 1 : to;
  });
  const endDrag = (event) => {
    if (dragFrom < 0) return;
    event.preventDefault();
    const from = dragFrom;
    dragFrom = -1;
    clearMarks();
    if (event.type === 'drop') moveItem(from, dropTo);
    renderLinks();
  };
  linksBox.addEventListener('drop', endDrag);
  linksBox.addEventListener('dragend', endDrag);

  /** 右鍵、長按或 Enter：直接在畫布上改名稱、角色或斷開連線。 */
  function openMenu(i) {
    const node = state.gearNodes[i];
    openDialog({
      title: `#${i + 1} ${nameOf(node, i)} (${node.teeth}T)`,
      body: `<form class="stack" novalidate>
        <div class="field"><label class="field-label" for="menu-name">${e('gearNameLabel')}</label><input type="text" id="menu-name" name="name" maxlength="28" value="${escapeHtml(node.name || '')}" placeholder="${e('gearNamePlaceholder')}"></div>
        ${selectField({ id: 'menu-role', name: 'role', label: t('gearRoleLabel'), value: node.role, options: ['none', 'input', 'output'].map((r) => [r, roleName(r)]) })}
      </form>`,
      footer: `<button class="button button--ghost" type="button" data-disconnect>${e('btnCtxDisconnect')}</button><button class="button button--primary" type="button" data-save>${e('done')}</button>`,
      onMount(dialog, close) {
        const form = dialog.querySelector('form');
        const save = () => { node.name = form.elements.name.value; if (form.elements.role.value !== node.role) model.setRole(state, i, form.elements.role.value); commit(); close(); };
        form.addEventListener('submit', (event) => { event.preventDefault(); save(); });
        dialog.querySelector('[data-save]').addEventListener('click', save);
        dialog.querySelector('[data-disconnect]').addEventListener('click', () => { model.disconnect(state, i); commit(); close(); });
      },
    });
  }

  function exportImage() {
    const result = model.solve(state);
    const lines = result.valid
      ? [`${ratioText(result)} · ${t(result.dir === 1 ? 'ratioSameDir' : 'ratioRevDir')}`, `${t('ratioSpeedMult')} ${result.speed.toFixed(3)}x | ${t('ratioTorqueMult')} ${result.ratio.toFixed(3)}x · ${pathText(result.path)}`]
      : [`-- : -- · ${t('ratioStandby')}`, reasonText(result)];
    const rows = state.gearNodes.map((n, i) => [`${i + 1}${n.name ? ` ${n.name}` : ''}`, `${typeName(n)} ${n.teeth}T`, roleName(n.role), `${(+n.x).toFixed(1)}, ${(+n.y).toFixed(1)} mm`]);
    const keep = expanded;
    expanded = -1;
    return board.snapshot(() => exportPng({
      canvas: qs('canvas', body), title: t('ratioExportTitle'), lines,
      table: { head: ['#', t('mbKind'), t('gearRoleLabel'), 'X, Y'], rows }, filename: datedName('frc8725-gear-ratio'),
    })).finally(() => { expanded = keep; });
  }
  function report() {
    const result = model.solve(state);
    let text = '=== FRC 8725 Misty Panther | Gear Ratio Report ===\n';
    state.gearNodes.forEach((n, i) => {
      const name = (n.name || '').trim();
      text += `#0${i + 1}${name ? ` [${name}]` : ''}: ${n.type.toUpperCase()} ${n.teeth}T (${n.role.toUpperCase()}) @ (${n.x.toFixed(1)}, ${n.y.toFixed(1)})\n`;
    });
    if (result.valid) text += `Result Ratio: 1 : ${result.ratio.toFixed(2)} (Speed: ${result.speed.toFixed(3)}x)\nPath: ${pathText(result.path)}\n`;
    return text;
  }

  refresh();
  if (shared) { if (ok) toast(t('ratioShareLoaded')); else toastBadCode(); }

  return {
    undo: () => history.undo(),
    redo: () => history.redo(),
    report,
    share: () => shareCode('G', model.toShared(state)),
    cleanup() { live = null; },
  };
}

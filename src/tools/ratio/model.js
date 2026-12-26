/** 齒輪比的資料與計算（純函式，不碰畫面）。state = { gearNodes, gearLinks }，欄位名稱與分享代碼相同。 */
export const MAX_NODES = 12;
export const TYPES = ['gear10', 'gear', 'gear32', 'pulley', 'sprocket25', 'sprocket35'];
export const LINK_KINDS = ['mesh', 'belt', 'chain', 'coax', 'none'];
export const CHAIN_SPECS = {
  sprocket25: { pitch: 6.35, rollerD: 3.302, plateH: 5.842 },
  sprocket35: { pitch: 9.525, rollerD: 5.08, plateH: 8.839 },
};
export const BELT_PITCH = 5;

const DP = { gear10: 10, gear: 20, gear32: 32 };
export const gearDP = (node) => DP[node.type];
export const isGear = (node) => !!node && node.type in DP;
export const isSprocket = (node) => !!node && node.type in CHAIN_SPECS;
export const familyOf = (node) => (isGear(node) ? 'gear' : isSprocket(node) ? 'sprocket' : 'pulley');
export const isCoax = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1;
const round2 = (v) => +v.toFixed(2);

/** 節圓半徑（mm）：齒輪 PD = N ÷ DP 英吋；鏈輪 PD = p ÷ sin(π/N)；皮帶輪 HTD-5M。 */
export function radiusOf(node) {
  if (isGear(node)) return (node.teeth * 25.4) / gearDP(node) / 2;
  if (isSprocket(node)) return CHAIN_SPECS[node.type].pitch / Math.sin(Math.PI / node.teeth) / 2;
  return (node.teeth * BELT_PITCH) / (2 * Math.PI);
}

const node = (id, teeth, type, role, x) => ({ id, name: '', teeth, type, role, x, y: 0, phase: 0 });

export function defaultState() {
  const state = { gearNodes: [node(1, 18, 'gear', 'input', -75), node(2, 36, 'gear', 'none', -15), node(3, 18, 'pulley', 'none', 45), node(4, 36, 'pulley', 'output', 110)], gearLinks: [] };
  arrange(state);
  return state;
}

export function exampleState() {
  const state = {
    gearNodes: [node(1, 18, 'gear', 'input', -70), node(2, 36, 'gear', 'none', -27), node(3, 18, 'pulley', 'none', -27), node(4, 36, 'pulley', 'output', 75)],
    gearLinks: [{ a: 0, b: 1, kind: 'mesh' }, { a: 2, b: 3, kind: 'belt' }],
  };
  const [, big, small] = state.gearNodes;
  snapMesh(state, 0, 1);
  Object.assign(small, { x: big.x, y: big.y });
  return state;
}

/** 分享代碼內容 → 狀態；格式不對回傳 null。 */
export function fromShared(data) {
  const list = data?.gearNodes;
  if (!Array.isArray(list) || !list.length || list.length > 40 || !list.every((n) => n && typeof n === 'object')) return null;
  const coord = (v) => Math.max(-5000, Math.min(5000, +v || 0));
  const gearNodes = list.map((n, i) => ({
    id: Number.isFinite(+n.id) ? +n.id : i + 1,
    name: String(n.name || '').slice(0, 28),
    teeth: Math.max(6, Math.min(400, Math.round(+n.teeth) || 18)),
    type: TYPES.includes(n.type) ? n.type : 'gear',
    role: ['input', 'output'].includes(n.role) ? n.role : 'none',
    x: coord(n.x), y: coord(n.y), phase: +n.phase || 0, locked: !!n.locked,
  }));
  const index = (v) => Number.isInteger(v) && v >= 0 && v < gearNodes.length;
  const gearLinks = (Array.isArray(data.gearLinks) ? data.gearLinks : [])
    .filter((l) => l && index(l.a) && index(l.b) && l.a !== l.b)
    .map((l) => ({ a: l.a, b: l.b, kind: l.kind === 'belt' || l.kind === 'chain' ? l.kind : 'mesh' }));
  return { gearNodes, gearLinks };
}

export const toShared = ({ gearNodes, gearLinks }) => ({
  gearNodes: gearNodes.map((n) => ({ id: n.id, name: n.name, teeth: n.teeth, type: n.type, role: n.role, x: round2(+n.x), y: round2(+n.y), locked: !!n.locked || undefined })),
  gearLinks: gearLinks.map(({ a, b, kind }) => ({ a, b, kind })),
});

/** 由左到右排成一列，間距 22 mm。 */
export function arrange({ gearNodes }) {
  const radii = gearNodes.map(radiusOf);
  let x = -radii.reduce((sum, r, i) => sum + r * 2 + (i ? 22 : 0), 0) / 2;
  gearNodes.forEach((n, i) => {
    Object.assign(n, { x: round2(x + radii[i]), y: 0, phase: 0 });
    x += radii[i] * 2 + 22;
  });
}

/** 把齒輪 moving 貼到 fixed 旁邊咬合，同軸的物件一起移動，並對好齒的相位。 */
export function snapMesh({ gearNodes }, fixed, moving) {
  const a = gearNodes[fixed], b = gearNodes[moving];
  if (!a || !b) return;
  const peers = gearNodes.filter((n, i) => i !== moving && i !== fixed && isCoax(n, b));
  const dx = b.x - a.x, dy = b.y - a.y;
  const angle = Math.hypot(dx, dy) < 1e-3 ? 0 : Math.atan2(dy, dx);
  const distance = radiusOf(a) + radiusOf(b);
  b.x = round2(a.x + distance * Math.cos(angle));
  b.y = round2(a.y + distance * Math.sin(angle));
  b.phase = Math.PI + angle - (a.teeth / b.teeth) * (angle - (a.phase || 0)) + Math.PI / b.teeth;
  for (const peer of peers) Object.assign(peer, { x: b.x, y: b.y });
}

/** 物件 i 動了或改了大小，跟它咬合的齒輪重新貼合。 */
export function resnap(state, i) {
  for (const { a, b, kind } of state.gearLinks) {
    if (kind !== 'mesh') continue;
    if (a === i) snapMesh(state, a, b);
    else if (b === i) snapMesh(state, b, a);
  }
}

/** 在畫布上連接兩個物件。回傳要顯示的文字 key 與是否成功。 */
export function link(state, from, to) {
  const { gearNodes } = state;
  const a = gearNodes[from], b = gearNodes[to];
  if (isGear(a) && isGear(b) && gearDP(a) !== gearDP(b)) return { ok: false, key: 'toastDpMismatch' };
  if (a.type !== b.type) return { ok: false, key: 'errPulleyGearLink' };
  state.gearLinks = state.gearLinks.filter((l) => !((l.a === from && l.b === to) || (l.a === to && l.b === from)));
  if (isCoax(a, b)) b.x += radiusOf(a) + radiusOf(b) + 15;
  const kind = { pulley: 'belt', sprocket: 'chain', gear: 'mesh' }[familyOf(a)];
  state.gearLinks.push({ a: from, b: to, kind });
  if (kind === 'mesh') {
    if (b.locked && !a.locked) snapMesh(state, to, from);
    else if (!b.locked) snapMesh(state, from, to);
  }
  return { ok: true, key: { belt: 'toastBeltLinked', chain: 'toastChainLinked', mesh: 'toastGearMeshed' }[kind] };
}

function linkFits({ a, b, kind }, gearNodes) {
  const A = gearNodes[a], B = gearNodes[b];
  if (kind === 'mesh') return isGear(A) && isGear(B) && gearDP(A) === gearDP(B);
  if (kind === 'belt') return A.type === 'pulley' && B.type === 'pulley';
  return isSprocket(A) && A.type === B.type;
}

/**
 * 從輸入算到輸出。成功：{ valid, ratio, speed, dir, path: [{ index, kind }] }；
 * 失敗：{ valid: false, reason: 'noInOut' | 'badLink' | 'conflict' | 'unconnected', at }
 */
export function solve({ gearNodes, gearLinks }) {
  const input = gearNodes.findIndex((n) => n.role === 'input');
  const output = gearNodes.findIndex((n) => n.role === 'output');
  if (input < 0 || output < 0) return { valid: false, reason: 'noInOut' };
  if (gearLinks.some((l) => !linkFits(l, gearNodes))) return { valid: false, reason: 'badLink' };

  const next = gearNodes.map(() => []);
  gearNodes.forEach((a, i) => {
    for (let j = i + 1; j < gearNodes.length; j++) {
      if (!isCoax(a, gearNodes[j])) continue;
      next[i].push({ to: j, speed: 1, dir: 1, kind: 'coax' });
      next[j].push({ to: i, speed: 1, dir: 1, kind: 'coax' });
    }
  });
  for (const { a, b, kind } of gearLinks) {
    const dir = kind === 'mesh' ? -1 : 1;
    const ratio = gearNodes[a].teeth / gearNodes[b].teeth;
    next[a].push({ to: b, speed: ratio, dir, kind });
    next[b].push({ to: a, speed: gearNodes[b].teeth / gearNodes[a].teeth, dir, kind });
  }

  // 轉速傳遍整個連通區塊；同一個物件從兩條路得到不同轉速或方向，機構就會卡死
  const seen = gearNodes.map(() => null);
  seen[input] = { speed: 1, dir: 1, from: -1, kind: '' };
  const queue = [input];
  for (const i of queue) {
    for (const edge of next[i]) {
      const want = { speed: seen[i].speed * edge.speed, dir: seen[i].dir * edge.dir, from: i, kind: edge.kind };
      const known = seen[edge.to];
      if (!known) { seen[edge.to] = want; queue.push(edge.to); continue; }
      if (Math.abs(known.speed - want.speed) > 1e-6 * Math.max(1, want.speed) || known.dir !== want.dir) return { valid: false, reason: 'conflict', at: edge.to };
    }
  }
  const end = seen[output];
  if (!end) return { valid: false, reason: 'unconnected' };
  const path = [];
  for (let i = output; i >= 0; i = seen[i].from) path.unshift({ index: i, kind: seen[i].kind });
  return { valid: true, ratio: 1 / end.speed, speed: end.speed, dir: end.dir, path };
}

/* ---------- 連接順序 ---------- */
export function kindBetween({ gearNodes, gearLinks }, i, j) {
  const hit = gearLinks.find((l) => (l.a === i && l.b === j) || (l.a === j && l.b === i));
  if (hit) return hit.kind;
  return isCoax(gearNodes[i], gearNodes[j]) ? 'coax' : 'none';
}

/** 目前的連線 → 列表順序：從輸入（沒有就從第一個）沿著連線走，走不到的接在後面。 */
export function deriveChain(state) {
  const { gearNodes, gearLinks } = state;
  const order = [];
  const seen = new Set();
  const walk = (i) => {
    order.push(i);
    seen.add(i);
    const near = gearLinks.flatMap((l) => (l.a === i ? [l.b] : l.b === i ? [l.a] : []));
    gearNodes.forEach((n, j) => { if (j !== i && isCoax(n, gearNodes[i])) near.push(j); });
    for (const j of near) if (!seen.has(j)) walk(j);
  };
  walk(Math.max(0, gearNodes.findIndex((n) => n.role === 'input')));
  gearNodes.forEach((_, i) => { if (!seen.has(i)) walk(i); });
  const kinds = order.slice(1).map((j, k) => kindBetween(state, order[k], j));
  const shown = kinds.filter((k) => k === 'mesh' || k === 'belt' || k === 'chain').length;
  return { order, kinds, branched: gearLinks.length > shown };
}

/** 連接的問題：{ key, vars, at（第幾個連接）, warning }。 */
export function chainIssues(state, { order, kinds }) {
  const { gearNodes: N } = state;
  const out = [];
  const add = (key, a, b, extra = {}) => out.push({ key, vars: { a: `#${a + 1}`, b: `#${b + 1}`, ...extra.vars }, ...extra.more });
  kinds.forEach((kind, at) => {
    const a = order[at], b = order[at + 1], A = N[a], B = N[b];
    const more = { at };
    if (kind === 'mesh') {
      if (!isGear(A) || !isGear(B)) add('chainErrMeshType', a, b, { more });
      else if (gearDP(A) !== gearDP(B)) add('chainErrDp', a, b, { more, vars: { da: gearDP(A), db: gearDP(B) } });
    } else if (kind === 'belt') {
      if (A.type !== 'pulley' || B.type !== 'pulley') add('chainErrBelt', a, b, { more });
    } else if (kind === 'chain') {
      if (!isSprocket(A) || !isSprocket(B)) add('chainErrChainType', a, b, { more });
      else if (A.type !== B.type) add('chainErrChainSize', a, b, { more });
    } else if (kind === 'none') add('chainErrNone', a, b, { more: { at, warning: true } });
  });
  // 沒有連在一起也不同軸：本體不能蓋到另一個的軸；皮帶、鏈條兩端的輪子不能重疊
  N.forEach((A, i) => {
    for (let j = i + 1; j < N.length; j++) {
      const B = N[j];
      const d = Math.hypot(A.x - B.x, A.y - B.y);
      const kind = d < 1 ? 'mesh' : kindBetween(state, i, j);
      if (kind === 'mesh') continue;
      const ra = radiusOf(A), rb = radiusOf(B);
      if (kind === 'belt' || kind === 'chain') { if (d < ra + rb) add('chainErrOverlap', i, j); continue; }
      if (d < Math.max(ra, rb) - 1) add('chainErrShaft', ...(ra >= rb ? [i, j] : [j, i]));
    }
  });
  if (!N.some((n) => n.role === 'input') || !N.some((n) => n.role === 'output')) out.push({ key: 'chainErrNoIO', vars: {} });
  return out;
}

/** 依列表重建連線、輸入輸出與位置（固定的物件不移動）。 */
export function applyChain(state, order, kinds) {
  const { gearNodes: N } = state;
  state.gearLinks = [];
  for (const n of N) n.role = 'none';
  N[order[0]].role = 'input';
  const cut = kinds.indexOf('none');
  const last = order[cut < 0 ? kinds.length : cut];
  if (last !== order[0]) N[last].role = 'output';
  const placed = [order[0]];
  kinds.forEach((kind, i) => {
    const a = order[i], b = order[i + 1], A = N[a], B = N[b];
    if (kind !== 'coax' && kind !== 'none') state.gearLinks.push({ a, b, kind });
    if (!B.locked) {
      if (kind === 'coax') Object.assign(B, { x: A.x, y: A.y });
      else {
        const distance = radiusOf(A) + radiusOf(B) + (kind === 'mesh' ? 0 : kind === 'none' ? 30 : 40);
        // 往右排；會撞到已經放好的物件就轉 45° 再試
        for (let tries = 0; tries < 8; tries++) {
          const angle = ((tries % 2 ? 1 : -1) * Math.ceil(tries / 2) * Math.PI) / 4;
          const x = A.x + Math.cos(angle) * distance, y = A.y - Math.sin(angle) * distance;
          const clear = placed.every((p) => p === a || isCoax(N[p], A) || Math.hypot(N[p].x - x, N[p].y - y) >= radiusOf(N[p]) + radiusOf(B) + 2);
          if (clear || tries === 7) { Object.assign(B, { x: round2(x), y: round2(y) }); break; }
        }
      }
    }
    placed.push(b);
  });
}

/** 兩個物件合用的連接方式；strict：DP 或鏈號不同就改成同軸（一鍵連接用）。 */
function fittingKind(A, B, strict) {
  if (isGear(A) && isGear(B) && (!strict || A.type === B.type)) return 'mesh';
  if (A.type === 'pulley' && B.type === 'pulley') return 'belt';
  if (isSprocket(A) && isSprocket(B) && (!strict || A.type === B.type)) return 'chain';
  return strict ? 'coax' : '';
}

/** 把第 from 個移到第 to 個；連接方式跟著位置走，不合用時換成合用的。 */
export function moveInChain(state, { order, kinds }, from, to) {
  const next = order.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  applyChain(state, next, kinds.map((kind, i) => (kind === 'coax' || kind === 'none' ? kind : fittingKind(state.gearNodes[next[i]], state.gearNodes[next[i + 1]], false) || kind)));
}

/** 一鍵連接：照列表順序，相鄰兩個依類型自動選連接方式。回傳用了哪些連接。 */
export function autoConnect(state) {
  const { order } = deriveChain(state);
  const kinds = order.slice(1).map((j, i) => fittingKind(state.gearNodes[order[i]], state.gearNodes[j], true));
  applyChain(state, order, kinds);
  return { order, kinds };
}

/* ---------- 增刪與修改 ---------- */
/** 同類型沿用上一個的 DP／鏈號，齒數小大交錯；放在所有物件右邊。 */
export function addNode({ gearNodes: N }, family) {
  const same = N.findLast((n) => familyOf(n) === family);
  const added = {
    id: N.length + 1, name: '', teeth: same && same.teeth <= 24 ? 36 : 18,
    type: same?.type || { gear: 'gear', pulley: 'pulley', sprocket: 'sprocket25' }[family],
    role: N.length ? 'none' : 'input', x: 0, y: 0, phase: 0,
  };
  if (N.length) {
    added.x = round2(Math.max(...N.map((n) => n.x + radiusOf(n))) + 22 + radiusOf(added));
    added.y = round2(N.reduce((sum, n) => sum + n.y, 0) / N.length);
  }
  N.push(added);
}

export function removeNode(state, i) {
  const { gearNodes: N } = state;
  const [gone] = N.splice(i, 1);
  const shift = (v) => (v > i ? v - 1 : v);
  state.gearLinks = state.gearLinks.filter((l) => l.a !== i && l.b !== i).map((l) => ({ ...l, a: shift(l.a), b: shift(l.b) }));
  N.forEach((n, k) => { n.id = k + 1; });
  if (gone.role === 'input' && N[0].role !== 'output') N[0].role = 'input';
}

/** 輸入、輸出各只能有一個。 */
export function setRole({ gearNodes }, i, role) {
  if (role !== 'none') for (const n of gearNodes) if (n.role === role) n.role = 'none';
  gearNodes[i].role = role;
}

/** 換類型。齒輪換 DP 時，咬合在一起的整串一起換；接不起來的連線拿掉。 */
export function setType(state, i, type) {
  const { gearNodes: N } = state;
  const wasGear = isGear(N[i]);
  N[i].type = type;
  if (wasGear && isGear(N[i])) {
    const queue = [i];
    for (const cur of queue) {
      for (const { a, b, kind } of state.gearLinks) {
        const other = a === cur ? b : b === cur ? a : -1;
        if (kind !== 'mesh' || other < 0 || queue.includes(other) || !isGear(N[other])) continue;
        queue.push(other);
        N[other].type = type;
        snapMesh(state, cur, other);
      }
    }
  }
  state.gearLinks = state.gearLinks.filter((l) => (l.kind === 'mesh' ? linkFits(l, N) : N[l.a].type === N[l.b].type));
}

export function disconnect(state, i) {
  state.gearLinks = state.gearLinks.filter((l) => l.a !== i && l.b !== i);
}

/** 拖曳放開：跟沒有連線的物件重疊夠多，就變成同一根軸。回傳是否對上。 */
export function dropOnto(state, i) {
  const { gearNodes: N, gearLinks } = state;
  const moved = N[i];
  const target = N.find((other, j) => j !== i
    && !gearLinks.some((l) => (l.a === i && l.b === j) || (l.a === j && l.b === i))
    && Math.hypot(moved.x - other.x, moved.y - other.y) < (radiusOf(moved) + radiusOf(other)) * 0.72);
  if (target) Object.assign(moved, { x: target.x, y: target.y });
  return !!target;
}

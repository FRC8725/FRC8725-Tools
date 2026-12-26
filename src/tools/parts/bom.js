/** 分享代碼的內容 → 用到的零件（純函式）。part = { cat, spec, qty } */
import { HTD5M, CHAIN25, CHAIN35, solveMultiBelt, autoOrder } from '../../shared/drive/geometry.js';
import { motorById, G } from '../../shared/calc/motors.js';
import { N_PER_LBF } from '../../shared/calc/format.js';
import { t } from '../../core/i18n.js';

const CATEGORIES = ['gear', 'pulley', 'sprocket', 'idler', 'belt', 'chain', 'motor', 'spring'];
const DP = { gear10: 10, gear: 20, gear32: 32 };
const part = (cat, spec, qty = 1) => ({ cat, spec, qty });
const objects = (list, max) => (Array.isArray(list) ? list.filter((x) => x && typeof x === 'object').slice(0, max) : []);
const evenUp = (n) => (n % 2 ? n + 1 : n); // 鏈條節數取偶數，不用半節
const chainLinks = (length, pitch) => evenUp(Math.ceil(length / pitch - 1e-6));

/** 兩輪開口皮帶或鏈條的節線長度。 */
function openLoop(r1, r2, center) {
  const d = r2 - r1;
  if (!(center > Math.abs(d))) return NaN;
  return 2 * Math.sqrt(center * center - d * d) + Math.PI * (r1 + r2) + 2 * d * Math.asin(d / center);
}

function fromBelt(data) {
  const type = ['single', 'double', 'chain25', 'chain35'].includes(data.beltType) ? data.beltType : 'single';
  const chain = type.startsWith('chain');
  const spec = { chain25: CHAIN25, chain35: CHAIN35 }[type] || HTD5M;
  const c = type === 'chain35' ? '#35' : '#25';
  const wheels = objects(data.wheels, 10).map((w) => ({
    kind: w.kind === 'idler' ? 'idler' : 'pulley', teeth: Math.round(+w.teeth) || 18, od: +w.od || 22,
    side: w.side === 'outside' ? 'outside' : 'inside', x: +w.x || 0, y: +w.y || 0,
  }));
  const parts = wheels.map((w) => {
    if (w.kind === 'idler') return part('idler', t('parts_idlerSpec', { d: +w.od.toFixed(1) }));
    return chain ? part('sprocket', t('parts_sprocketSpec', { c, n: w.teeth })) : part('pulley', t('parts_pulleySpec', { n: w.teeth }));
  });
  const label = t(chain ? 'parts_kindChain' : 'parts_kindBelt');

  // 目標是齒數就用目標，否則用目前位置算出的長度取整
  const target = data.target && typeof data.target === 'object' ? data.target : {};
  let n = target.mode === 'center' ? 0 : Math.max(0, Math.round(+target.teeth) || 0);
  let note = '';
  if (!n && wheels.length >= 2) {
    let ordered = wheels;
    if (data.autoOrder !== false) {
      const { order, excluded } = autoOrder(wheels, type, spec);
      ordered = order.filter((i) => !excluded.includes(i)).map((i) => wheels[i]);
    }
    const sol = solveMultiBelt(ordered, type, spec, { ccw: data.autoOrder !== false });
    if (sol.valid) n = chain ? chainLinks(sol.totalLen, spec.pitch) : Math.round(sol.totalLen / spec.pitch);
    note = t(n ? 'parts_lenFromPos' : 'parts_lenUnknown');
  }
  if (n) parts.push(chain ? part('chain', t('parts_chainSpec', { c, n })) : part('belt', t(type === 'double' ? 'parts_beltSpecDouble' : 'parts_beltSpec', { n, l: n * 5 })));
  return { label, parts, note };
}

function fromRatio(data) {
  const nodes = objects(data.gearNodes, 40).map((n) => ({ type: n.type, x: +n.x || 0, y: +n.y || 0, teeth: Math.max(6, Math.min(400, Math.round(+n.teeth) || 18)) }));
  const chainName = (n) => (n.type === 'sprocket35' ? '#35' : '#25');
  const parts = nodes.map((n) => {
    if (DP[n.type]) return part('gear', t('parts_gearSpec', { dp: DP[n.type], n: n.teeth }));
    if (n.type === 'sprocket25' || n.type === 'sprocket35') return part('sprocket', t('parts_sprocketSpec', { c: chainName(n), n: n.teeth }));
    return part('pulley', t('parts_pulleySpec', { n: n.teeth }));
  });
  let note = '';
  for (const link of objects(data.gearLinks)) {
    const A = nodes[link.a], B = nodes[link.b];
    if (!A || !B || (link.kind !== 'belt' && link.kind !== 'chain')) continue;
    const pitch = link.kind === 'belt' ? HTD5M.pitch : A.type === 'sprocket35' ? CHAIN35.pitch : CHAIN25.pitch;
    const radius = (n) => (link.kind === 'belt' ? (n.teeth * pitch) / (2 * Math.PI) : pitch / (2 * Math.sin(Math.PI / n.teeth)));
    const length = openLoop(radius(A), radius(B), Math.hypot(A.x - B.x, A.y - B.y));
    if (!Number.isFinite(length)) { note = t('parts_lenUnknown'); continue; }
    const n = Math.round(length / pitch);
    parts.push(link.kind === 'belt' ? part('belt', t('parts_beltSpec', { n, l: n * 5 })) : part('chain', t('parts_chainSpec', { c: chainName(A), n: chainLinks(length, pitch) })));
    note ||= t('parts_lenFromPos');
  }
  return { label: t('parts_kindRatio'), parts, note };
}

function fromCalc({ c, v: raw }) {
  const v = raw && typeof raw === 'object' ? raw : {};
  if (c === 'gearcd') {
    const dp = [10, 20, 32].includes(+v.dp) ? +v.dp : 20;
    return { label: t('parts_kindGearcd'), parts: [v.n1, v.n2].map((n) => Math.round(+n)).filter((n) => n >= 4).map((n) => part('gear', t('parts_gearSpec', { dp, n }))), note: '' };
  }
  if (c === 'mech') return { label: t('parts_kindMech'), parts: [part('motor', motorById(v.motor).name, Math.max(1, Math.min(12, Math.round(+v.motors) || 1)))], note: '' };
  if (c === 'spring' && v.kind === 'elevator') {
    const each = (+v.springLbf || 0) * N_PER_LBF;
    const n = each > 0 ? Math.max(1, Math.round(((+v.eMass || 0) * G) / each)) : 0;
    return { label: t('parts_kindSpring'), parts: n ? [part('spring', t('parts_springSpec', { f: +(+v.springLbf).toFixed(1) }), n)] : [], note: '' };
  }
  return { label: t('parts_kindCalc'), parts: [], note: t('parts_noParts') };
}

export const partsOf = ({ kind, data }) => ({ B: fromBelt, G: fromRatio, C: fromCalc }[kind](data));

/** 同類同規格合併，依零件種類與規格排序。 */
export function merge(list) {
  const rows = new Map();
  for (const { cat, spec, qty } of list) {
    const key = `${cat}|${spec}`;
    if (rows.has(key)) rows.get(key).qty += qty; else rows.set(key, { cat, spec, qty });
  }
  return [...rows.values()].sort((a, b) => CATEGORIES.indexOf(a.cat) - CATEGORIES.indexOf(b.cat) || a.spec.localeCompare(b.spec, undefined, { numeric: true }));
}

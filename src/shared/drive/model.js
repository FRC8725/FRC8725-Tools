/** 皮帶／鏈條配置的資料格式：範例、驗證、正規化。內部長度一律 mm。 */
import { HTD5M, CHAIN25, CHAIN35 } from './geometry.js';

export const MAX_WHEELS = 10;
export const COORD_MAX = 5000;
export const BELT_TYPES = ['single', 'double'];
export const CHAIN_TYPES = ['chain25', 'chain35'];
export const AXES = ['free', 'line', 'x', 'y'];
export const isChainType = (type) => CHAIN_TYPES.includes(type);
export const specOf = (type) => (type === 'chain25' ? CHAIN25 : type === 'chain35' ? CHAIN35 : HTD5M);
export const clone = (value) => JSON.parse(JSON.stringify(value));

export const clampNum = (value, lo, hi, fallback) => {
  const n = +value;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

const pulley = (teeth, x, y, side = 'inside') => ({ kind: 'pulley', teeth, od: 22, x, y, side });
const idler = (x, y, side) => ({ kind: 'idler', od: 22, x, y, side });

// target：目標（齒數或中心距）；tension：用哪個輪、往哪個方向調整來達成目標齒數
export const PRESETS = {
  two: {
    beltType: 'single',
    wheels: [pulley(18, 0, 0), pulley(36, 75, 125)],
    target: { mode: 'teeth', teeth: 90, center: 145, a: 0, b: 1 },
    tension: { idx: 1, axis: 'line', ref: 0, auto: true },
  },
  basic: {
    beltType: 'single',
    wheels: [pulley(18, 0, 0), idler(70, 18, 'outside'), pulley(36, 150, 0)],
    target: { mode: 'teeth', teeth: 90, center: 150, a: 0, b: 2 },
    tension: { idx: 1, axis: 'free', ref: 0, auto: true },
  },
  multi: {
    beltType: 'single',
    wheels: [pulley(30, 0, 0), pulley(30, 0, 120), pulley(30, 160, 120), pulley(30, 160, 0), idler(80, -30, 'inside')],
    target: { mode: 'teeth', teeth: 145, center: 120, a: 0, b: 1 },
    tension: { idx: 4, axis: 'y', ref: 0, auto: true },
  },
  serp: {
    beltType: 'double',
    wheels: [pulley(30, 0, 0), pulley(24, 60, -15, 'outside'), pulley(30, 120, 0), idler(60, -90, 'inside')],
    target: { mode: 'teeth', teeth: 105, center: 120, a: 0, b: 2 },
    tension: { idx: 3, axis: 'y', ref: 0, auto: true },
  },
};

/** 範例配置；鏈條沿用目前鏈號，座標依鏈節距放大（齒數與節數不變）。 */
export function presetState(name, beltType) {
  const raw = clone(PRESETS[name]);
  if (isChainType(beltType)) {
    const k = specOf(beltType).pitch / HTD5M.pitch;
    raw.beltType = beltType;
    for (const w of raw.wheels) {
      w.x *= k;
      w.y *= k;
      if (w.kind === 'idler') w.od = +(w.od * k).toFixed(1);
    }
    raw.target.center *= k;
  }
  return normalize(raw);
}

/**
 * 重建成只含已知欄位、型別與範圍都正確的物件，並補上舊版存檔缺的欄位。
 * 分享代碼、存檔、localStorage 都會經過這裡，避免把奇怪的內容寫進畫面。
 */
export function normalize(raw) {
  const st = {
    beltType: [...BELT_TYPES, ...CHAIN_TYPES].includes(raw.beltType) ? raw.beltType : 'single',
    unit: raw.unit === 'in' ? 'in' : 'mm',
    autoOrder: raw.autoOrder === undefined ? true : !!raw.autoOrder,
  };
  st.wheels = (Array.isArray(raw.wheels) ? raw.wheels : []).slice(0, MAX_WHEELS)
    .filter((w) => w && typeof w === 'object')
    .map((w) => ({
      kind: w.kind === 'idler' ? 'idler' : 'pulley',
      teeth: Math.round(clampNum(w.teeth, 10, 200, 18)),
      od: clampNum(w.od, 3, 300, 22),
      side: w.side === 'outside' ? 'outside' : 'inside',
      x: clampNum(w.x, -COORD_MAX, COORD_MAX, 0),
      y: clampNum(w.y, -COORD_MAX, COORD_MAX, 0),
      ...(w.locked ? { locked: true } : {}),
    }));
  const n = st.wheels.length;
  const index = (value, fallback) => (Number.isInteger(value) && value >= 0 && value < n ? value : fallback);
  const tension = raw.tension && typeof raw.tension === 'object' ? raw.tension : {};
  const target = raw.target && typeof raw.target === 'object' ? raw.target : { mode: 'teeth', teeth: tension.teeth || 0 };
  st.target = {
    mode: target.mode === 'center' ? 'center' : 'teeth',
    teeth: Math.round(clampNum(target.teeth, 0, 2000, 0)),
    center: clampNum(target.center, 0, COORD_MAX * 2, 0),
    a: index(target.a, 0),
    b: index(target.b, Math.min(1, n - 1)),
  };
  st.tension = {
    idx: index(tension.idx, -1),
    axis: AXES.includes(tension.axis) ? tension.axis : 'free',
    ref: index(tension.ref, 0),
    auto: !!(tension.auto ?? tension.snap ?? true),
  };
  return st;
}

/** 外部來的配置先檢查，太離譜的整份拒絕，不要硬修成別的東西。 */
export function validSetup(st) {
  return !!(st && typeof st === 'object' && Array.isArray(st.wheels) && st.wheels.length >= 2 && st.wheels.length <= MAX_WHEELS
    && st.wheels.every((w) => w && typeof w === 'object' && (w.kind === 'pulley' || w.kind === 'idler')
      && Number.isFinite(+w.x) && Math.abs(+w.x) < COORD_MAX && Number.isFinite(+w.y) && Math.abs(+w.y) < COORD_MAX
      && (w.kind === 'pulley' ? +w.teeth >= 10 && +w.teeth <= 200 : +w.od >= 3 && +w.od <= 300)));
}

/** 分享代碼內容：座標取三位小數，每種輪子只留用得到的尺寸。 */
export function sharePayload(state) {
  const st = clone(state);
  st.wheels = st.wheels.map((w) => ({
    kind: w.kind, side: w.side, x: +(+w.x).toFixed(3), y: +(+w.y).toFixed(3),
    ...(w.kind === 'pulley' ? { teeth: w.teeth } : { od: w.od }),
    ...(w.locked ? { locked: true } : {}),
  }));
  return st;
}

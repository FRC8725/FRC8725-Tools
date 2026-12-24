// 拼版基準測試：node bench.mjs <nest-core.js 路徑>
import { pathToFileURL } from 'node:url';
const { nest, checkPlacements } = await import(pathToFileURL(process.argv[2]).href);
// Examples: node scripts/bench-nest.mjs src/nest-core.js --timeBudget=2
//           node scripts/bench-nest.mjs src/nest-core.js --rotation=step --step=15 --case=1
const options = Object.fromEntries(process.argv.slice(3).map(arg => {
  const [key, ...rest] = arg.replace(/^--/, '').split('=');
  const raw = rest.join('=');
  return [key, raw === 'true' ? true : raw === 'false' ? false : raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw];
}));
const { case: onlyCase, check, ...config } = options;
const baseline = [
  { sheets: 1, utilization: 63.7, height: 361, seconds: .79 },
  { sheets: 2, utilization: 68.0, height: 292, seconds: 2.97 },
  { sheets: 1, utilization: 66.5, height: 470, seconds: .35 },
  { sheets: 1, utilization: 81.0, height: null, seconds: 38.3 },
];
const rows = [];
let caseIndex = 0;

const circle = (r, n = 48, cx = 0, cy = 0) => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos(2 * Math.PI * i / n), y: cy + r * Math.sin(2 * Math.PI * i / n) }));
const P = a => a.map(([x, y]) => ({ x, y }));
const rect = (w, h, x = 0, y = 0) => P([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
const stadium = (w, h) => { const r = h / 2, pts = []; for (let i = 0; i <= 16; i++) { const a = -Math.PI / 2 + Math.PI * i / 16; pts.push({ x: w - r + r * Math.cos(a), y: r + r * Math.sin(a) }); } for (let i = 0; i <= 16; i++) { const a = Math.PI / 2 + Math.PI * i / 16; pts.push({ x: r + r * Math.cos(a), y: r + r * Math.sin(a) }); } return pts; };
const mirror = ring => ring.map(p => ({ x: -p.x, y: p.y }));

const gusset = { outer: P([[0, 0], [200, 0], [200, 40], [40, 200], [0, 200]]), holes: [] };
const lbr = { outer: P([[0, 0], [120, 0], [120, 25], [25, 25], [25, 80], [0, 80]]), holes: [] };
const ring = { outer: circle(40), holes: [circle(20)] };
const tab = { outer: stadium(50, 20), holes: [] };
const frame = { outer: rect(300, 150), holes: [rect(200, 90, 50, 30)] };
const tri = { outer: P([[0, 0], [160, 0], [0, 90]]), holes: [] };
const plate = (w, h) => ({ outer: rect(w, h), holes: [] });

const sets = {
  'FRC 混合 40 件 / 1220×610': { parts: [[gusset, 3], [{ outer: mirror(gusset.outer), holes: [] }, 3], [lbr, 3], [{ outer: mirror(lbr.outer), holes: [] }, 3], [ring, 6], [tab, 20], [frame, 2]], s: { sheetW: 1220, sheetH: 610 } },
  'FRC 混合 40 件 / 600×400': { parts: null, s: { sheetW: 600, sheetH: 400 } },
  '三角板＋L 型 36 件 / 1220×610': { parts: [[tri, 16], [lbr, 12], [gusset, 8]], s: { sheetW: 1220, sheetH: 610 } },
  '各種矩形 50 件 / 自動矩形': { parts: [[plate(180, 60), 8], [plate(90, 90), 10], [plate(240, 40), 6], [plate(50, 30), 16], [plate(130, 110), 10]], s: {} },
};
sets['FRC 混合 40 件 / 600×400'].parts = sets['FRC 混合 40 件 / 1220×610'].parts;

const area = r => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p.x * q.y - q.x * p.y; }, 0) / 2);
for (const [name, { parts, s }] of Object.entries(sets)) {
  const old = baseline[caseIndex++];
  if (onlyCase && Number(onlyCase) !== caseIndex) continue;
  const input = parts.map(([p, q], i) => ({ id: i, name: 'p' + i, outer: p.outer, holes: p.holes, quantity: q }));
  const partArea = parts.reduce((t, [p, q]) => t + q * (area(p.outer) - p.holes.reduce((a, h) => a + area(h), 0)), 0);
  const t0 = performance.now();
  const settings = { spacing: 3, margin: 5, rotation: '90', quality: 'normal', ...s, ...config };
  const r = nest(input, settings);
  const ms = performance.now() - t0;
  // 已用區域：前面的板材算整張，最後一張只算到最高零件＋邊距（剩下的可留作餘料）
  const used = r.sheets.reduce((t, sh, i) => t + (i < r.sheets.length - 1 ? sh.width * sh.height : sh.width * Math.min(sh.height, sh.bounds.maxY + settings.margin)), 0);
  const utilization = 100 * partArea / used;
  rows.push({ scenario: name, sheets: `${old.sheets} -> ${r.sheets.length}`,
    'used utilization': `${old.utilization.toFixed(1)}% -> ${utilization.toFixed(1)}%`,
    'gain (pp)': (utilization-old.utilization).toFixed(1),
    'height (mm)': `${old.height ?? '-'} -> ${r.sheets.at(-1)?.bounds.maxY.toFixed(0)}`,
    'time (s)': `${old.seconds} -> ${(ms/1000).toFixed(2)}`, trials: r.searchTrials });
  if (check && (r.unplaced.length || r.totalParts !== input.reduce((t,p)=>t+p.quantity,0) || r.sheets.length > old.sheets || utilization <= old.utilization || ms > 6000 || checkPlacements(input, r.placements, {...settings,sheets:r.sheets}).length)) process.exitCode = 1;
}
console.log('Baseline: original normal quality, spacing=3, margin=5, rotation=90.');
console.log('Settings:', config);
console.table(rows);

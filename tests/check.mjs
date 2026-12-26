/** 純計算自我檢查：node tests/check.mjs（不用安裝套件） */
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { solveMultiBelt, checkInterference, HTD5M, CHAIN25 } from '../src/shared/drive/geometry.js';
import { normalize, validSetup } from '../src/shared/drive/model.js';
import { solve, chainIssues, deriveChain, autoConnect, exampleState, fromShared } from '../src/tools/ratio/model.js';
import { gearCenter } from '../src/tools/gearcd/gears.js';
import { analyze, WIDTH, HEIGHT } from '../src/tools/counter/vision.js';
import { encodeCode, decodeCode } from '../src/core/share.js';
import { merge } from '../src/tools/parts/bom.js';

const near = (a, b, tolerance = 0.01) => assert.ok(Math.abs(a - b) <= tolerance, `${a} ≠ ${b}`);
const pulley = (teeth, x, y = 0) => ({ kind: 'pulley', teeth, od: 22, side: 'inside', x, y });

// 皮帶、鏈條：等大兩輪的長度 = 2 × 中心距 + 齒數 × 節距
near(solveMultiBelt([pulley(20, 0), pulley(20, 150)], 'single', HTD5M, {}).totalLen, 400);
near(solveMultiBelt([pulley(18, 0), pulley(18, 100)], 'chain25', CHAIN25, {}).totalLen, 200 + 18 * 6.35);
const crowded = [pulley(20, 0), pulley(20, 10)];
assert.ok(checkInterference(crowded, solveMultiBelt(crowded, 'single', HTD5M, {}), HTD5M).length, '重疊的輪子要報錯');
assert.equal(validSetup({ wheels: [{ kind: '<b>', x: 0, y: 0 }, pulley(20, 0)] }), false);
assert.equal(normalize({ wheels: [pulley(9999, 0), pulley(20, 1e9)] }).wheels[0].teeth, 200);

// 齒輪比：18→36 咬合是 2:1 反轉；DP 不同不能算
const train = (type2, kind = 'mesh') => fromShared({ gearNodes: [{ type: 'gear', teeth: 18, role: 'input', x: 0, y: 0 }, { type: type2, teeth: 36, role: 'output', x: 34.29, y: 0 }], gearLinks: [{ a: 0, b: 1, kind }] });
const two = solve(train('gear'));
near(two.ratio, 2);
assert.equal(two.dir, -1);
assert.equal(solve(train('gear10')).valid, false);
const example = exampleState();
autoConnect(example);
assert.ok(solve(example).valid);
assert.equal(chainIssues(example, deriveChain(example)).filter((x) => !x.warning).length, 0);

near(gearCenter(14, 60, 20, 0.003).withExtra, 1.853, 1e-9);

// 數齒：合成一顆 24 齒的亮色齒輪
const frame = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
for (let y = 0; y < HEIGHT; y++) {
  for (let x = 0; x < WIDTH; x++) {
    const r = Math.hypot(x - 192, y - 144);
    frame.fill(r < (Math.cos(24 * Math.atan2(y - 144, x - 192)) > 0 ? 92 : 80) ? 230 : 20, (y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 4);
  }
}
assert.equal(analyze(frame, { roi: 'auto', polarity: 'auto', threshold: 0, prominence: 16 }).teeth, 24);

// 分享代碼：來回一致、壞掉的代碼不丟例外
const data = { beltType: 'single', name: '底盤 90 齒' };
assert.deepEqual(await decodeCode(`看這個 ${await encodeCode('B', data)}`), { kind: 'B', data });
assert.equal(await decodeCode('8725B1z.壞掉'), null);
assert.deepEqual(merge([{ cat: 'belt', spec: 'a', qty: 1 }, { cat: 'gear', spec: 'b', qty: 2 }, { cat: 'belt', spec: 'a', qty: 3 }]), [{ cat: 'gear', spec: 'b', qty: 2 }, { cat: 'belt', spec: 'a', qty: 4 }]);

// tools.json：檔案都在，代號與網址不重複
const { tools } = JSON.parse(readFileSync(new URL('../src/tools/tools.json', import.meta.url), 'utf8'));
const routes = tools.flatMap((tool) => [tool.route, ...(tool.aliases || [])]);
assert.equal(new Set(routes).size, routes.length, '網址重複');
for (const tool of tools) {
  for (const path of [`src/tools/${tool.module}`, tool.cover, `assets/icons/${tool.icon}.svg`]) assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${tool.id} 缺少 ${path}`);
  assert.ok(tool.title.zh && tool.title.en && tool.summary.zh && tool.summary.en, `${tool.id} 缺少文字`);
}
console.log(`通過：計算、分享代碼與 ${tools.length} 個工具的登記`);

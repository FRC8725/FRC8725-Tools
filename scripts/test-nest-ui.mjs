// Lightweight UI contract tests. No DOM emulation package or browser dependency.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createNest } from '../src/nest.js';
import { I18N } from '../src/i18n.js';
import { nest } from '../src/nest-core.js';
import { parseDxf, boundsOf } from '../src/dxf-core.js';
import { Worker as NodeWorker } from 'node:worker_threads';

const handlers = new Map(), storage = new Map(), downloads = [], notices = [], queries = [];
let language = 'zh', workerMode = 'complete', lastWorker;
const node = { textContent: '', focus() { document.activeElement = this; }, click() {}, reportValidity() {}, checkValidity: () => true };
const root = { hidden: true, innerHTML: '', addEventListener(type, handler) { handlers.set(type, handler); }, querySelector(selector) { queries.push(selector); return node; }, querySelectorAll: () => [] };
globalThis.document = { getElementById: () => root, createElement: () => ({ click() { downloads.push({ name: this.download, url: this.href }); } }) };
globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
globalThis.Worker = class {
  constructor() { lastWorker = this; this.stopped = false; }
  terminate() { this.stopped = true; }
  postMessage({ parts, settings }) {
    this.parts = parts;
    if (workerMode === 'pending') return;
    queueMicrotask(() => { if (!this.stopped) this.onmessage({ data: { type: 'result', result: nest(parts, settings) } }); });
  }
};
const ui = createNest({ t: key => { assert.ok(key in I18N[language], `Missing ${language} key: ${key}`); return I18N[language][key]; }, toast: s => notices.push(s) });
const tick = () => new Promise(resolve => setImmediate(resolve));
const click = (action, extra = {}) => handlers.get('click')({ target: { closest: selector => selector === '[data-nest]' ? { dataset: { nest: action, ...extra } } : null } });
const setting = (key, value) => handlers.get('change')({ target: { id: `nest-${key}`, dataset: { setting: key }, type: 'text', value, checkValidity: () => true } });
const sample = readFileSync(new URL('./samples/rectangle-60x30.dxf', import.meta.url), 'utf8');

ui.activate();
assert.equal(root.hidden, false);
assert.match(root.innerHTML, /data-nest="start" disabled/);
assert.match(root.innerHTML, /只在你的瀏覽器/);
console.log('PASS empty UI, disabled start, localized privacy');

handlers.get('change')({ target: { id: 'nestFiles', files: [
  { name: 'bracket<test>.dxf', size: sample.length, text: async () => sample },
  { name: 'bad.dxf', size: 5, text: async () => 'bad' }
] } });
await tick();
assert.match(root.innerHTML, /bracket&lt;test&gt;\.dxf/);
assert.match(root.innerHTML, /bad\.dxf/);
assert.match(root.innerHTML, /配對格式無效/);
assert.doesNotMatch(root.innerHTML, /data-nest="start" disabled/);
assert.match(root.innerHTML, /60 × 30 mm/);
console.log('PASS mixed valid/invalid upload, escaping, localized reason and dimensions');

// A render replaces the old control. Focus must move to the replacement field.
const quantity = { dataset: { quantity: '1' }, value: '2', checkValidity: () => true };
document.activeElement = quantity;
queries.length = 0;
handlers.get('change')({ target: quantity });
assert.equal(document.activeElement, node, 'quantity focus is restored after rendering');
assert.ok(queries.includes('[data-quantity="1"]'), 'restores the same quantity field');
document.activeElement = null;
console.log('PASS quantity focus restoration');

setting('preset', '600,400');
assert.equal(document.activeElement, node, 'setting focus is restored');
assert.equal(queries.at(-1), '#nest-preset');
assert.match(root.innerHTML, /id="nest-sheetW"[^>]*value="600"/);
assert.match(root.innerHTML, /id="nest-sheetH"[^>]*value="400"/);
const saved = JSON.parse(storage.get('frc8725-nest-v1'));
assert.equal(saved.sheetW, '600'); assert.equal(saved.sheetH, '400');
assert.ok(!JSON.stringify(saved).includes('bracket'));
handlers.get('change')({ target: { id: 'nest-allowInHoles', dataset: { setting: 'allowInHoles' }, type: 'checkbox', checked: true, checkValidity: () => true } });
assert.equal(queries.at(-1), '#nest-allowInHoles', 'checkbox focus is restored by id');
assert.match(root.innerHTML, /id="nest-allowInHoles"/);
setting('timeBudget', '2');
assert.equal(JSON.parse(storage.get('frc8725-nest-v1')).timeBudget,'2');
assert.match(root.innerHTML,/id="nest-timeBudget"/);
console.log('PASS sheet presets, optimization budget and settings-only persistence');

click('start'); await tick();
assert.match(root.innerHTML, /data-preview="0"/);
assert.match(root.innerHTML, /role="img"/);
assert.match(root.innerHTML, /data-nest="downloadMenu"/);
assert.match(root.innerHTML, /Sheets used|使用板材/);
assert.ok(lastWorker.stopped);
console.log('PASS worker result to preview, statistics, download and termination');

click('download', { sheet: '0' });
assert.match(downloads[0].name, /^nest-\d{4}-\d{2}-\d{2}-sheet1\.dxf$/);
const exported = parseDxf(await (await fetch(downloads[0].url)).text());
assert.ok(exported.entities.some(e => e.layer === 'SHEET'));
assert.equal(boundsOf(exported.entities.flatMap(e => e.points)).width, 600);
console.log('PASS download filename and exported sheet geometry');

language = 'en'; ui.refresh();
assert.match(root.innerHTML, /DXF files/);
assert.match(root.innerHTML, /group code\/value pairs are invalid/);
assert.match(root.innerHTML, /Sheets used/);
console.log('PASS language refresh retains files, errors and result');

workerMode = 'pending'; click('start');
const obsolete = lastWorker;
assert.match(root.innerHTML, /data-nest="cancel"/);
click('cancel');
assert.ok(obsolete.stopped);
const before = root.innerHTML;
obsolete.onmessage({ data: { type: 'result', result: { placements: [], sheets: [], unplaced: [], waste: 0 } } });
assert.equal(root.innerHTML, before);
assert.match(notices.at(-1), /cancelled/);
click('start'); ui.deactivate();
assert.ok(lastWorker.stopped); assert.equal(root.hidden, true);
console.log('PASS cancellation, stale-result guard and route deactivation');

ui.activate();
let release;
handlers.get('change')({ target: { id: 'nestFiles', files: [{ name: 'pending.dxf', size: sample.length, text: () => new Promise(resolve => { release = resolve; }) }] } });
assert.match(root.innerHTML, /data-nest="start" disabled/);
assert.match(root.innerHTML, /Reading DXF/);
const previousWorker = lastWorker;
click('start'); assert.equal(lastWorker, previousWorker);
release(sample); await tick();
assert.doesNotMatch(root.innerHTML, /data-preview/);
assert.match(root.innerHTML, /pending\.dxf/);
console.log('PASS pending uploads prevent stale runs and invalidate prior results');

// Start a clean UI instance to test conservative handling of engraving geometry.
createNest({ t: key => I18N.en[key], toast: () => {} }).activate();
const poly = vertices => '0\nLWPOLYLINE\n70\n1\n' + vertices.map(([x,y]) => `10\n${x}\n20\n${y}\n`).join('');
const wrap = entities => `0\nSECTION\n2\nENTITIES\n${entities}0\nENDSEC\n0\nEOF\n`;
const uShape = wrap(poly([[0,0],[30,0],[30,30],[20,30],[20,10],[10,10],[10,30],[0,30]]) + '0\nLINE\n10\n5\n20\n25\n11\n25\n21\n25\n');
const holeEngraving = wrap(poly([[0,0],[40,0],[40,40],[0,40]]) + poly([[10,10],[30,10],[30,30],[10,30]]) + '0\nLINE\n10\n5\n20\n20\n11\n35\n21\n20\n');
handlers.get('change')({ target: { id: 'nestFiles', files: [uShape,holeEngraving].map((s,i) => ({ name: `engraving-${i}.dxf`, size: s.length, text: async () => s })) } });
await tick();
click('start');
assert.equal(lastWorker.parts[0].outer.length, 4, 'U notch crossed by engraving must be enveloped');
assert.equal(lastWorker.parts[1].holes.length, 0, 'engraving crossing a hole must reserve that hole');
assert.match(root.innerHTML, /conservative convex envelope/);
assert.match(root.innerHTML, /Holes crossed by engraving/);
console.log('PASS complete engraving segments reserve concave gaps and crossed holes');

setting('units', 'inch');
handlers.get('change')({ target: { id: 'nestFiles', files: [{ name: 'extreme.dxf', size: 100, text: async () => wrap('0\nCIRCLE\n10\n0\n20\n0\n40\n100000000\n') }] } });
await tick();
assert.match(root.innerHTML, /Geometry or search exceeded browser limits/);
assert.match(root.innerHTML, /engraving-0\.dxf/);
assert.doesNotMatch(root.innerHTML, /data-nest="start" disabled/);
console.log('PASS unit resampling failures are isolated per file');

storage.clear(); workerMode = 'complete';
createNest({ t: key => I18N.en[key], toast: () => {} }).activate();
handlers.get('change')({ target: { id: 'nestFiles', files: [0,1].map(i => ({ name: `sheet-test-${i}.dxf`, size: sample.length, text: async () => sample })) } });
await tick(); setting('sheetW','70'); setting('sheetH','40'); click('start'); await tick();
assert.match(root.innerHTML, /data-preview="0"/);
assert.match(root.innerHTML, /Sheet 1 \/ 2/);
click('next'); assert.match(root.innerHTML, /data-preview="1"/);
click('previous'); assert.match(root.innerHTML, /data-preview="0"/);
click('downloadMenu');
assert.match(root.innerHTML, /data-nest="separate"/);
click('download', { sheet: '1' });
const currentSheet = parseDxf(await (await fetch(downloads.at(-1).url)).text());
assert.equal(currentSheet.entities.filter(e=>e.layer === 'SHEET').length,1);
assert.equal(boundsOf(currentSheet.entities.flatMap(e=>e.points)).width,70);
const downloadCount = downloads.length;
click('separate'); assert.equal(downloads.length,downloadCount+2);
assert.ok(downloads.at(-2).name.endsWith('sheet1.dxf'));
assert.ok(downloads.at(-1).name.endsWith('sheet2.dxf'));
click('all');
const combined = parseDxf(await (await fetch(downloads.at(-1).url)).text());
const sheetEntities = combined.entities.filter(e => e.layer === 'SHEET');
assert.equal(sheetEntities.length, 2);
assert.equal(boundsOf(sheetEntities.flatMap(e => e.points)).width, 150);
assert.equal(new Set(combined.entities.filter(e=>e.layer!=='SHEET').map(e=>e.layer)).size, 2);
console.log('PASS multi-sheet combined download keeps geometry and sheet offsets');

const actualWorker = new NodeWorker(`
  const { parentPort } = require('node:worker_threads');
  global.self = { postMessage: data => parentPort.postMessage(data) };
  import(${JSON.stringify(new URL('../src/nest-worker.js', import.meta.url).href)}).then(() => {
    parentPort.on('message', data => self.onmessage({ data }));
  });
`, { eval: true });
const messages = [];
try {
  const done = new Promise((resolve,reject) => {
    actualWorker.on('error',reject);
    actualWorker.on('message', data => { messages.push(data); if(data.type==='error') reject(Error(data.message)); if(data.type==='result') resolve(data.result); });
  });
  actualWorker.postMessage({ parts: lastWorker.parts, settings: { sheetW:70,sheetH:40,spacing:3,margin:5,rotation:'90',quality:'normal',allowInHoles:true } });
  const packedResult = await done;
  assert.equal(packedResult.placements.length, 2); assert.equal(packedResult.sheets.length, 2);
  assert.ok(messages.some(m=>m.type==='progress'&&m.done===100&&m.total===100));
} finally { await actualWorker.terminate(); }
console.log('PASS real worker module emits progress and result through message bridge');

// Mirror variants are independent rows, with zero quantities filtered before the worker.
storage.clear(); workerMode = 'complete';
createNest({ t:key=>I18N.en[key], toast:()=>{} }).activate();
handlers.get('change')({target:{id:'nestFiles',files:[{name:'asymmetric.dxf',size:sample.length,text:async()=>wrap(poly([[0,0],[30,0],[30,10],[10,10],[10,25],[0,25]]))}]}});
await tick();
assert.match(root.innerHTML,/summary-strip summary-strip--3/);
assert.match(root.innerHTML,/<aside class="form-pane">/);
assert.match(root.innerHTML,/canvas-pane nest-canvas-pane/);
click('increase',{id:'1'}); click('mirror',{id:'1'}); click('mirror',{id:'1'});
assert.equal((root.innerHTML.match(/<article class="nest-file">/g)||[]).length,2);
assert.match(root.innerHTML,/data-quantity="1" value="2"/);
assert.match(root.innerHTML,/data-quantity="2" value="1"/);
assert.match(root.innerHTML,/asymmetric.dxf [(]mirrored[)]/);
const thumbs=[...root.innerHTML.matchAll(/<path d="([^"]*)" fill-rule/g)].map(m=>m[1]);
assert.notEqual(thumbs[0],thumbs[1]);
click('start'); await tick();
assert.equal(lastWorker.parts.length,2); assert.equal(lastWorker.parts[1].mirrored,true);
assert.match(root.innerHTML,/asymmetric.dxf [(]mirrored[)] · [0-9]+°/);
click('decrease',{id:'1'}); click('decrease',{id:'1'});
assert.match(root.innerHTML,/Settings changed/); assert.match(root.innerHTML,/is-stale/);
click('start'); await tick(); assert.equal(lastWorker.parts.length,1);
click('decrease',{id:'2'}); assert.match(root.innerHTML,/data-nest="start" disabled/);
assert.match(root.innerHTML,/All quantities are 0/);
const prior=lastWorker; click('start'); assert.equal(lastWorker,prior);
click('increase',{id:'1'}); click('remove',{id:'2'}); click('mirror',{id:'1'});
assert.match(root.innerHTML,/data-quantity="3" value="1"/);
click('remove',{id:'1'}); assert.match(root.innerHTML,/data-quantity="3" value="1"/);
click('remove',{id:'3'}); assert.doesNotMatch(root.innerHTML,/<article class="nest-file">/);
console.log('PASS shared layout, mirror identity, thumbnail, stepper, zero quantity and dirty results');
// Manual editing uses stable placement indices; UI dimensions remain millimetres.
storage.clear(); workerMode='complete'; document.activeElement=null;
createNest({t:key=>{assert.ok(key in I18N.en,key);return I18N.en[key];},toast:()=>{}}).activate();
handlers.get('change')({target:{id:'nestFiles',files:[{name:'editable.dxf',size:sample.length,text:async()=>sample}]}});
await tick();setting('sheetW','200');setting('sheetH','200');click('start');await tick();
const piece={dataset:{index:'0',piece:'editable.dxf · 0°'},focus(){}};
const target={closest:selector=>selector==='[data-piece]'?piece:null};
const key=(value,extra={},from=target)=>handlers.get('keydown')({key:value,shiftKey:false,preventDefault(){},target:from,...extra});
const selectPiece=()=>handlers.get('click')({target});
const edit=(name,value,type='change')=>handlers.get(type)({target:{id:'nest-edit-'+name,dataset:{edit:name},value:String(value),reportValidity(){}}});
const value=name=>Number(root.innerHTML.match(new RegExp('data-edit="'+name+'"[^>]*value="([^"]*)"'))[1]);
assert.match(root.innerHTML,/data-mode="pan" aria-pressed="true"/);
selectPiece();assert.match(root.innerHTML,/is-selected/);assert.match(root.innerHTML,/aria-pressed="true"/);
edit('x',60);edit('y',60);
const originalX=value('x'),originalY=value('y');
const angleInput={dataset:{edit:'angle'},value:'37.5',reportValidity(){}};
key('Enter',{},angleInput);
assert.equal(value('angle'),37.5);
const rotatedWidth=60*Math.cos(37.5*Math.PI/180)+30*Math.sin(37.5*Math.PI/180);
assert.ok(Math.abs(value('x')+rotatedWidth/2-(originalX+30))<.0001,'angle input rotates around bounding-box center');
click('undo');assert.equal(value('angle'),0);assert.equal(value('x'),originalX);
click('redo');assert.equal(value('angle'),37.5,'redo reapplies the undone angle');
click('undo');assert.equal(value('angle'),0);
assert.doesNotMatch(root.innerHTML,/value="cm"/,'output units are only mm and inch');
edit('angle',37.5,'focusout');assert.equal(value('angle'),37.5);
key('z',{ctrlKey:true});assert.equal(value('angle'),0);
click('mode',{mode:'move'});assert.match(root.innerHTML,/data-mode="move" aria-pressed="true"/);
key('ArrowRight');assert.equal(value('x'),originalX+1);
key('ArrowUp',{shiftKey:true});assert.equal(value('y'),originalY+10);
key('r');assert.equal(value('angle'),90);key('R',{shiftKey:true});assert.equal(value('angle'),0);
for(let i=0;i<35;i++)edit('x',65+i);
for(let i=0;i<35;i++)key('z',{ctrlKey:true});
assert.equal(value('x'),originalX+1,'at least 35 independent undo steps retained');
click('reset');assert.equal(value('x'),5);assert.equal(value('y'),5);
click('undo');assert.equal(value('x'),originalX+1,'restore automatic layout is undoable');
click('reset');
handlers.get('click')({target:{closest:s=>s==='[data-preview]'?{}:null}});
assert.doesNotMatch(root.innerHTML,/data-edit="angle"/);
key('Enter');assert.match(root.innerHTML,/data-edit="angle"/);
setting('outputUnit','inch');assert.doesNotMatch(root.innerHTML,/is-stale/);
assert.equal(JSON.parse(storage.get('frc8725-nest-v1')).outputUnit,'inch');
click('download',{sheet:'0'});
assert.match(downloads.at(-1).name,/-sheet1-in.dxf$/);
const inFile=parseDxf(await (await fetch(downloads.at(-1).url)).text());assert.equal(inFile.units,1);
assert.ok(Math.abs(boundsOf(inFile.entities.flatMap(e=>e.points)).width-200/25.4)<1e-8);
console.log('PASS selection, arbitrary angle Enter/blur, center rotation, keyboard editing, 35-step undo, reset and output units');

// Pointer coordinates use the SVG screen matrix, independent of viewport scale.
const svg={dataset:{preview:'0'},setPointerCapture(){},createSVGPoint(){return {x:0,y:0,matrixTransform(){return {x:this.x/2,y:this.y/2};}};},getScreenCTM(){return {inverse(){return {};}};}};
const pointerTarget={closest:s=>s==='[data-preview]'?svg:s==='[data-piece]'?piece:null};
const pointer=(type,x,y,shiftKey=false)=>handlers.get(type)({type,target:pointerTarget,pointerId:1,button:0,clientX:x,clientY:y,shiftKey,preventDefault(){}});
click('mode',{mode:'move'});
pointer('pointerdown',40,360);pointer('pointermove',60,350);pointer('pointerup',60,350);
assert.equal(value('x'),15);assert.equal(value('y'),10);
click('undo');assert.equal(value('x'),5);assert.equal(value('y'),5);
click('mode',{mode:'rotate'});
// Rectangle center is (35,20); pointer angle changes from 0 to about 40 degrees.
pointer('pointerdown',110,360);pointer('pointermove',100,334,true);pointer('pointerup',100,334,true);
assert.equal(value('angle'),45);
click('undo');assert.equal(value('angle'),0);
await tick();
console.log('PASS pointer move uses SVG coordinates and rotation snaps to 15 degrees with Shift');

const originalQuery=root.querySelector;
let viewBox='';svg.setAttribute=(name,value)=>{if(name==='viewBox')viewBox=value;};svg.getBoundingClientRect=()=>({width:400,height:400});
root.querySelector=selector=>selector==='[data-preview="0"]'?svg:originalQuery.call(root,selector);
const canvasTarget={closest:selector=>selector==='[data-preview]'?svg:null};
click('fit',{sheet:'0'});click('mode',{mode:'pan'});
const partX=value('x'),initialCamera=+viewBox.split(' ')[0];
key('ArrowRight',{},canvasTarget);
assert.ok(+viewBox.split(' ')[0]>initialCamera);assert.equal(value('x'),partX,'pan mode arrows keep the part stationary');
click('mode',{mode:'move'});
const beforePan=+viewBox.split(' ')[0];
for(const [type,x] of [['pointerdown',100],['pointermove',120],['pointerup',120]])handlers.get(type)({type,target:canvasTarget,pointerId:2,button:0,clientX:x,clientY:100,preventDefault(){}});
assert.ok(+viewBox.split(' ')[0]<beforePan);assert.equal(value('x'),partX,'blank canvas still pans in move mode');
root.querySelector=originalQuery;await tick();
console.log('PASS pan mode arrow keys and blank-canvas pointer drag preserve placement coordinates');

// Exercise the actual shared confirmDialog with a minimal modal surface.
let modal=null;
const originalCreate=document.createElement;
globalThis.HTMLElement=class {};
document.body={style:{removeProperty(){}}};document.addEventListener=()=>{};document.removeEventListener=()=>{};
document.getElementById=id=>id==='dialog-root'?{append(){}}:root;
document.createElement=tag=>{
  if(tag!=='div')return originalCreate(tag);
  const events={};
  const control=name=>({addEventListener(type,handler){events[name]=handler;},focus(){}});
  const dialog={querySelector:s=>s==='[data-confirm]' || s==='[data-autofocus]' ? control('confirm') : s==='[data-cancel]'?control('cancel'):null};
  modal={events,removed:false,addEventListener(){},querySelector:()=>dialog,remove(){this.removed=true;}};
  return modal;
};
edit('x',-10);assert.match(root.innerHTML,/is-conflict/);assert.match(root.innerHTML,/1 parts have insufficient clearance/);
const beforeConflictDownload=downloads.length;
let pending=click('download',{sheet:'0'});assert.match(modal.innerHTML,/Download anyway/);modal.events.cancel();await pending;
assert.equal(downloads.length,beforeConflictDownload);
pending=click('download',{sheet:'0'});modal.events.confirm();await pending;assert.equal(downloads.length,beforeConflictDownload+1);
const beforeReplace=lastWorker;
pending=click('start');assert.match(modal.innerHTML,/replace manual adjustments/);modal.events.cancel();await pending;assert.equal(lastWorker,beforeReplace);
pending=click('start');modal.events.confirm();await pending;await tick();assert.notEqual(lastWorker,beforeReplace);
assert.doesNotMatch(root.innerHTML,/is-conflict/);assert.match(root.innerHTML,/data-nest="undo"[^>]*disabled/);
document.createElement=originalCreate;
console.log('PASS conflict marking, download cancel/confirm and replace-manual-layout cancel/confirm');
console.log('\n18/18 UI/worker contract tests passed (browser layout not exercised)');

/* Conservative grid nesting. No browser APIs: this module also runs in Node. */
const EPS = 1e-9;
const area = ring => Math.abs(ring.reduce((sum, p, i) => {
  const q = ring[(i + 1) % ring.length]; return sum + p.x * q.y - q.x * p.y;
}, 0) / 2);
function segmentBox(a, b, x, y, size) {
  let lo = 0, hi = 1;
  for (const [start, delta, min, max] of [[a.x, b.x - a.x, x, x + size], [a.y, b.y - a.y, y, y + size]]) {
    if (Math.abs(delta) < EPS) { if (start < min - EPS || start > max + EPS) return false; }
    else { const t1 = (min - start) / delta, t2 = (max - start) / delta; lo = Math.max(lo, Math.min(t1, t2)); hi = Math.min(hi, Math.max(t1, t2)); if (lo > hi + EPS) return false; }
  }
  return true;
}
function bounds(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}
function hullOf(points) {
  const sorted = [...points].sort((a,b)=>a.x-b.x || a.y-b.y);
  const cross = (a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const half = list => { const out=[]; for(const p of list) { while(out.length>1 && cross(out.at(-2),out.at(-1),p)<=EPS) out.pop(); out.push(p); } return out; };
  return [...half(sorted).slice(0,-1),...half(sorted.reverse()).slice(0,-1)];
}
// Four support calipers advance monotonically around the convex hull.
function orientation(points) {
  const hull = hullOf(points), n=hull.length;
  const original=bounds(points);
  let bestArea=original.width*original.height, base=original.width>=original.height ? 0 : 90;
  const support=[0,0,0,0];
  for(let i=0;i<n;i++) {
    const p=hull[i],q=hull[(i+1)%n], angle=Math.atan2(q.y-p.y,q.x-p.x), c=Math.cos(angle),s=Math.sin(angle);
    const axes=[[c,s],[-s,c],[-c,-s],[s,-c]];
    const values=axes.map(([x,y],k)=>{
      const dot=j=>hull[j].x*x+hull[j].y*y;
      if(i===0) for(let j=1;j<n;j++) { if(dot(j)>dot(support[k])) support[k]=j; }
      else for(let steps=0;steps<n && dot((support[k]+1)%n)>dot(support[k])+EPS;steps++) support[k]=(support[k]+1)%n;
      return dot(support[k]);
    });
    const w=values[0]+values[2],h=values[1]+values[3];
    if(w*h < bestArea-1e-6) { bestArea=w*h; base=-angle*180/Math.PI+(w<h?90:0); }
  }
  base=((base%180)+180)%180;
  return {base,hull};
}
function runs(bits, width, height, offset = 0) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const spans = [];
    for (let x = 0; x < width;) {
      if (!bits[y * width + x]) { x++; continue; }
      const start = x++; while (x < width && bits[y * width + x]) x++;
      spans.push([start - offset, x - offset]);
    }
    if (spans.length) rows.push({ y: y - offset, spans });
  }
  return rows;
}
function raster(part, angle, grid, settings) {
  const a = angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const rotate = p => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c });
  const outer = part.outer.map(rotate), holes = settings.allowInHoles ? (part.holes || []).map(h => h.map(rotate)) : [];
  const box = bounds(outer);
  // A sampled curve can extend beyond its chords. Pack the entire error envelope,
  // including its reach into holes and beyond the sampled bounding rectangle.
  // The square envelope contains the circular Hausdorff-error neighborhood after
  // any rotation, so this deliberately favors clearance over a tight curve fit.
  const error = Number(part.sampleError ?? 0);
  box.minX -= error; box.minY -= error; box.maxX += error; box.maxY += error;
  box.width += error * 2; box.height += error * 2;
  const move = ring => ring.map(p => ({ x: p.x - box.minX, y: p.y - box.minY }));
  const rings = [move(outer), ...holes.map(move)];
  const width = Math.max(1, Math.ceil((box.width - EPS) / grid)), height = Math.max(1, Math.ceil((box.height - EPS) / grid));
  if (width * height > 2000000) throw new Error('Raster too large; select a lower quality or larger dimensions.');
  const bits = new Uint8Array(width * height);
  let rasterOperations = 0;
  // Mark every boundary-touching cell first, including hole boundaries.
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    const x0 = Math.max(0, Math.floor((Math.min(p.x, q.x) - error) / grid) - 1), x1 = Math.min(width - 1, Math.floor((Math.max(p.x, q.x) + error) / grid));
    const y0 = Math.max(0, Math.floor((Math.min(p.y, q.y) - error) / grid) - 1), y1 = Math.min(height - 1, Math.floor((Math.max(p.y, q.y) + error) / grid));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (++rasterOperations > 30000000) throw new Error('Contour is too complex for this raster quality');
      if (segmentBox(p, q, x * grid - error, y * grid - error, grid + error * 2)) bits[y * width + x] = 1;
    }
  }
  // A cell that does not touch a boundary has constant membership throughout it.
  for (let y = 0; y < height; y++) {
    const interior = new Uint8Array(width), centerY = (y + .5) * grid;
    for (let r = 0; r < rings.length; r++) {
      const intersections = [], ring = rings[r];
      for (let i = 0; i < ring.length; i++) {
        if (++rasterOperations > 30000000) throw new Error('Contour is too complex for this raster quality');
        const p = ring[i], q = ring[(i + 1) % ring.length];
        if ((p.y > centerY) !== (q.y > centerY)) intersections.push(p.x + (centerY - p.y) * (q.x - p.x) / (q.y - p.y));
      }
      intersections.sort((a, b) => a - b);
      for (let i = 0; i + 1 < intersections.length; i += 2) {
        const start = Math.max(0, Math.ceil(intersections[i] / grid - .5));
        const end = Math.min(width, Math.ceil(intersections[i + 1] / grid - .5));
        if (end > start) interior.fill(r === 0 ? 1 : 0, start, end);
      }
    }
    for (let x = 0; x < width; x++) if (interior[x]) bits[y * width + x] = 1;
  }
  // Two closed cells offset by (dx,dy) have minimum separation
  // grid * hypot(max(abs(dx)-1,0), max(abs(dy)-1,0)). Block offsets
  // strictly below spacing; equality is safe. Material cells cover the full
  // contour/error envelope, so no extra cell-center diagonal padding is needed.
  const radius = settings.spacing > 0 ? Math.ceil(settings.spacing / grid) : 0;
  const dw = width + 2 * radius, dh = height + 2 * radius;
  if (dw * dh > 4000000 || radius > 500) throw new Error('Spacing is too large for this grid; reduce spacing or select fast quality.');
  const dilated = new Uint8Array(dw * dh);
  // Dilate intervals by the exact cell-to-cell distance (no per-pixel disks).
  const material = runs(bits, width, height);
  for (const row of material) for (let dy = -radius; dy <= radius; dy++) {
    const reach = settings.spacing / grid;
    const dx = settings.spacing > 0 ? Math.ceil(Math.sqrt(Math.max(0, reach * reach - Math.max(0, Math.abs(dy) - 1) ** 2))) : 0;
    for (const [start, end] of row.spans) dilated.fill(1, (row.y + radius + dy) * dw + start + radius - dx, (row.y + radius + dy) * dw + end + radius + dx);
  }
  return { angle, box, width, height, material, collision: runs(dilated, dw, dh, radius) };
}
function normalizedSettings(input) {
  const dimension = v => v === '' || v == null ? null : Number(v);
  const settings = { sheetW: null, sheetH: null, spacing: 3, margin: 5, rotation: '90', step: 45, allowInHoles: true, quality: 'normal', timeBudget: 5, seed: 8725, ...input };
  settings.sheetW = dimension(settings.sheetW); settings.sheetH = dimension(settings.sheetH);
  for (const key of ['spacing', 'margin']) { settings[key] = Number(settings[key]); if (!Number.isFinite(settings[key]) || settings[key] < 0) throw new Error(`Invalid ${key}`); }
  for (const key of ['sheetW', 'sheetH']) if (settings[key] != null && (!Number.isFinite(settings[key]) || settings[key] <= settings.margin * 2)) throw new Error(`Invalid ${key}: must exceed twice the margin`);
  if (['45','15'].includes(settings.rotation)) { settings.step=Number(settings.rotation); settings.rotation='step'; }
  if (!['none', '90', 'step', 'any'].includes(settings.rotation)) throw new Error('Invalid rotation');
  if (settings.rotation === 'step' && ![15, 30, 45].includes(Number(settings.step))) throw new Error('Invalid rotation step');
  settings.timeBudget = Number(settings.timeBudget);
  if (!Number.isFinite(settings.timeBudget) || settings.timeBudget <= 0 || settings.timeBudget > 60) throw new Error('Invalid timeBudget');
  return settings;
}
/** Seeded, work-bounded multi-start packing. Progress is elapsed budget percent. */
export function nest(parts, input = {}, onProgress = () => {}) {
  const settings = normalizedSettings(input);
  if (!['step','any'].includes(settings.rotation)) return nestSearch(parts, settings, onProgress);
  // Establish a quarter-turn incumbent before spending the remaining budget on
  // finer angles. More angles must not discard a good orthogonal arrangement.
  let previous = -1;
  const progress = value => { if (value > previous) { previous = value; onProgress(value,100); } };
  const orthogonal = nestSearch(parts, {...settings,rotation:'90',timeBudget:settings.timeBudget * .6}, done => progress(Math.floor(done * .6)));
  const fine = nestSearch(parts, {...settings,timeBudget:settings.timeBudget * .4}, done => progress(60 + Math.floor(done * .4)));
  const score = result => [result.unplaced.length, result.sheets.length,
    result.sheets.reduce((sum,sh,i) => sum + sh.width * (i === result.sheets.length-1 ? sh.bounds.maxY + settings.margin : sh.height),0)];
  const a = score(orthogonal), b = score(fine);
  const better = b.some((value,i) => value < a[i]-EPS && b.slice(0,i).every((x,k) => Math.abs(x-a[k]) <= EPS));
  const result = better ? fine : orthogonal;
  const trials = (orthogonal.searchTrials || 0) + (fine.searchTrials || 0);
  return {...result,searchTrials:trials};
}

function nestSearch(parts, input, onProgress) {
  const started = performance.now();
  const settings = normalizedSettings(input);
  if (!Array.isArray(parts)) throw new Error('Parts must be an array');
  let total = 0;
  const jobs = parts.map((part, i) => {
    if (!Array.isArray(part.outer) || part.outer.length < 3 || [...part.outer, ...(part.holes || []).flat()].some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) throw new Error('Invalid part contour');
    if (!Number.isFinite(Number(part.sampleError ?? 0)) || Number(part.sampleError ?? 0) < 0) throw new Error('Invalid curve sampling error');
    const quantity = Number(part.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) throw new Error('Quantity must be 1–99');
    total += quantity;
    const box = bounds(part.outer), materialArea = Math.max(0, area(part.outer) - (part.holes || []).reduce((s, h) => s + area(h), 0));
    if (box.width <= EPS || box.height <= EPS) throw new Error('Part has no material area');
    return { part, id: part.id ?? i, quantity, area: materialArea, box, ...orientation(part.outer) };
  }).sort((a, b) => b.area - a.area);
  if (total > 5000) throw new Error('At most 5000 copies can be packed in one run');
  if (!total) return { placements: [], sheets: [], unplaced: [], totalArea: 0, totalParts: 0, waste: 0 };
  const minSide = Math.min(...jobs.map(j => Math.min(j.box.width, j.box.height)));
  const maxSide = Math.max(...jobs.map(j => Math.max(j.box.width, j.box.height)));
  const quality = { fast: [1, 24, 600], normal: [1, 45, 1200], fine: [.2, 80, 2000] }[settings.quality] || [.5, 45, 1200];
  let grid = Math.max(quality[0], minSide / quality[1], maxSide / quality[2], (settings.sheetW ?? settings.sheetH ?? 0) / quality[2]);
  const increment = settings.rotation === 'none' ? 360 : settings.rotation === '90' ? 90 : settings.rotation === 'any' ? 5 : Number(settings.step);
  // 先決定每個零件要試的角度，再依總點陣量放大網格，細角度模式才不會超過記憶體上限
  for (const job of jobs) {
    const angles=[];
    const add = a => { a=((a%360)+360)%360; if(!angles.some(b=>Math.abs(a-b)<0.5 || Math.abs(Math.abs(a-b)-360)<0.5)) angles.push(a); };
    for(let a=0;a<360;a+=increment) add(settings.rotation==='none' ? 0 : job.base+a);
    if(['step','any'].includes(settings.rotation)) {
      // 只取凸包裡比較長的邊（曲線取樣出的短邊不算），讓長直邊貼齊板邊或其他零件
      const edges=job.hull.map((p,i)=>{const q=job.hull[(i+1)%job.hull.length];return {len:Math.hypot(q.x-p.x,q.y-p.y),a:-Math.atan2(q.y-p.y,q.x-p.x)*180/Math.PI};});
      const perimeter=edges.reduce((t,e)=>t+e.len,0);
      edges.filter(e=>e.len>=perimeter*0.06).sort((a,b)=>b.len-a.len).slice(0,6).forEach(e=>{for(let turn=0;turn<360;turn+=90) add(e.a+turn);});
    }
    job.angles=angles;
  }
  const CELL_BUDGET = 12000000;
  const estimate = jobs.reduce((t,j)=>t+j.angles.length*Math.pow((j.box.width+j.box.height)/grid+2,2)/2,0);
  if (estimate > CELL_BUDGET) grid *= Math.sqrt(estimate / CELL_BUDGET);
  let cells = 0;
  for (const job of jobs) {
    job.variants = [];
    const angles=job.angles;
    for (const angle of angles) {
      const variant = raster(job.part, angle, grid, settings); cells += variant.width * variant.height;
      if (cells > 16000000) throw new Error('Too many rasterized rotations; select a lower quality or fewer angles');
      const signature = JSON.stringify([variant.box.width.toFixed(6), variant.box.height.toFixed(6), variant.material]);
      if (!job.variants.some(v => v.signature === signature)) job.variants.push({ ...variant, signature });
    }
  }
  const totalArea = jobs.reduce((sum, j) => sum + j.area * j.quantity, 0);
  const orders = [jobs, [...jobs].sort((a, b) => b.box.height - a.box.height || b.area - a.area), [...jobs].sort((a, b) => b.box.width - a.box.width || b.area - a.area)]
    // Equivalent orderings cannot produce a different packing.
    .filter((order, index, all) => !all.slice(0, index).some(previous => previous.every((job, i) => job === order[i])));
  let work = 0;
  // Fine-angle masks have more spans per row; discount their row quota to keep
  // the same nominal wall-time envelope as quarter-turn masks.
  const maxEdges = Math.max(...jobs.map(j => j.part.outer.length + (j.part.holes || []).reduce((sum,h) => sum+h.length,0)));
  const workLimit = settings.timeBudget * 40000000 * Math.min(1, Math.sqrt(increment / 90), 96 / Math.min(96,maxEdges));
  const STOP = Symbol('search budget');
  let hasResult = false;
  function pack(sheetW, sheetH, order, progress, weight = 1) {
    const compact = weight === 2;
    const verticalWeight = compact ? .5 : weight;
    const availableW = sheetW - 2 * settings.margin;
    const availableH = sheetH == null ? null : sheetH - 2 * settings.margin;
    // Boundary cells may extend past the board, but the actual contour may not.
    const width = Math.ceil((availableW - EPS) / grid);
    if (width > 100000 || width <= 0) throw new Error('Sheet width is outside supported raster dimensions');
    const sheets = [], placements = [], unplaced = [];
    const newSheet = () => ({ freeRun: [], used: 0, area: 0, bounds: null });
    let done = 0, storedCells = 0;
    // Return x on success, otherwise the first x that could clear every current
    // obstacle. Clipping preserves collision envelopes extending off the board.
    function nextX(sheet, variant, x, y) {
      for (let ri = 0; ri < variant.collision.length; ri++) {
        const row = variant.collision[ri];
        if (++work % 16384 === 0 && hasResult && (work > workLimit || performance.now()-started > settings.timeBudget*1000)) throw STOP;
        const state = sheet.freeRun[y + row.y]; if (!state) continue;
        const { free, previous } = state;
        for (let si = 0; si < row.spans.length; si++) {
          const a = row.spans[si][0], b = row.spans[si][1];
          const start = Math.max(0, x + a), end = Math.min(width, x + b);
          if (start < end && free[start] < end - start) {
            // The first blocker is start + free[start]. Every blocker currently
            // inside this span must leave its left edge before it can fit.
            // Using the rightmost one also skips long solid occupied intervals.
            // This obstacle alone rules out [x,next). Returning immediately
            // avoids reading every remaining contour row at an invalid origin.
            return previous[end - 1] - a + 1;
          }
        }
      }
      return x;
    }
    for (const job of order) for (let copy = 1; copy <= job.quantity; copy++) {
      const eligible = job.variants.filter(v => v.box.width <= availableW + EPS && (availableH == null || v.box.height <= availableH + EPS));
      if (!eligible.length) { unplaced.push({ partId: job.id, copy: job.copyNumber ?? copy, name: job.part.name, reason: 'too-large' }); progress(++done, total); continue; }
      let chosen;
      for (let sheetIndex = 0; sheetIndex <= sheets.length; sheetIndex++) {
        const sheet = sheets[sheetIndex] || newSheet(); let best;
        for (const variant of eligible) {
          const lastY = availableH == null ? sheet.used + Math.ceil(settings.spacing / grid) + 3 : Math.floor((availableH - variant.box.height + EPS) / grid);
          const lastX = Math.floor((availableW - variant.box.width + EPS) / grid);
          // Later restarts also inspect a few higher rows: a small rise can
          // reveal a much smaller x and interlock sloped/concave contours.
          let found, firstY;
          for (let y = 0; y <= lastY && (!found || compact && y <= firstY + 64 / grid); y += found && compact ? Math.max(1, Math.round(4 / grid)) : settings.quality === 'normal' && total > 20 ? 2 : 1) {
            if (best && y + verticalWeight * variant.box.height / grid > best.top + EPS) break;
            for (let x = 0; x <= lastX;) {
              const next = nextX(sheet, variant, x, y);
              if (next === x) {
                const candidate = { variant, x, y, top: y + verticalWeight * variant.box.height / grid + (compact ? .4 * x : 0) };
                if (!found) firstY = y;
                if (!found || candidate.top < found.top - EPS) found = candidate;
                break;
              }
              x = next;
            }
          }
          if (found && (!best || found.top < best.top - EPS || Math.abs(found.top - best.top) <= EPS && (found.y < best.y || found.y === best.y && found.x < best.x))) best = found;
        }
        if (best) { chosen = { ...best, sheet, sheetIndex }; if (!sheets[sheetIndex]) sheets.push(sheet); break; }
        // An empty sheet must fit an eligible variant at 0,0.
      }
      const { variant, x, y, sheet, sheetIndex } = chosen;
      for (const row of variant.material) {
        let state = sheet.freeRun[y + row.y];
        if (!state) {
          storedCells += width;
          if (storedCells > 12000000) throw new Error('Packing raster memory limit reached; select fast quality or fewer copies');
          // Zero means occupied; positive entries encode the empty suffix length.
          // Only touched material rows are allocated (at most 96 MB per trial).
          state = { free: new Int32Array(width).fill(1), previous: new Int32Array(width) };
          sheet.freeRun[y + row.y] = state;
        }
        const { free, previous } = state;
        for (const [a, b] of row.spans) free.fill(0, x + a, x + b);
        let run = 0;
        for (let col = width - 1; col >= 0; col--) { run = free[col] === 0 ? 0 : run + 1; free[col] = run; }
        let blocked = -1;
        for (let col = 0; col < width; col++) { if (free[col] === 0) blocked = col; previous[col] = blocked; }
      }
      sheet.used = Math.max(sheet.used, y + variant.height); sheet.area += job.area;
      const minX = settings.margin + x * grid, minY = settings.margin + y * grid;
      const b = { minX, minY, maxX: minX + variant.box.width, maxY: minY + variant.box.height };
      if (!sheet.bounds) sheet.bounds = b;
      else { sheet.bounds.minX = Math.min(sheet.bounds.minX, b.minX); sheet.bounds.minY = Math.min(sheet.bounds.minY, b.minY); sheet.bounds.maxX = Math.max(sheet.bounds.maxX, b.maxX); sheet.bounds.maxY = Math.max(sheet.bounds.maxY, b.maxY); }
      placements.push({ partId: job.id, copy: job.copyNumber ?? copy, sheet: sheetIndex, x: minX - variant.box.minX, y: minY - variant.box.minY, angle: variant.angle });
      progress(++done, total);
    }
    const resultSheets = sheets.map(sheet => {
      const height = sheetH ?? sheet.bounds.maxY + settings.margin;
      const b = { ...sheet.bounds, width: sheet.bounds.maxX - sheet.bounds.minX, height: sheet.bounds.maxY - sheet.bounds.minY };
      const utilization = 100 * sheet.area / (sheetW * height);
      return { width: sheetW, height, bounds: b, utilization, waste: 100 - utilization, area: sheet.area };
    });
    const placedArea = resultSheets.reduce((s, sh) => s + sh.area, 0), sheetArea = resultSheets.reduce((s, sh) => s + sh.width * sh.height, 0);
    return { placements, sheets: resultSheets, unplaced, totalArea: placedArea, requestedArea: totalArea, totalParts: placements.length, waste: sheetArea ? 100 * (1 - placedArea / sheetArea) : 0, gridSize: grid };
  }
  // Fixed seeded restarts and a deterministic collision-work quota. Only complete
  // trials can replace the incumbent. A work quota, rather than a clock cutoff,
  // keeps results reproducible across runs; timeBudget is calibrated in seconds.
  let randomState = Number(settings.seed) >>> 0;
  const random = () => { randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0; return randomState / 4294967296; };
  const copies = order => order.flatMap(job => Array.from({length: job.quantity}, (_, i) => ({...job, quantity: 1, copyNumber: job.copyNumber ?? i + 1})));
  const moreOrders = [
    [...jobs].sort((a,b) => Math.max(b.box.width,b.box.height)-Math.max(a.box.width,a.box.height) || b.area-a.area),
    [...jobs].sort((a,b) => b.area/(b.box.width*b.box.height)-a.area/(a.box.width*a.box.height) || b.area-a.area)
  ];
  function search(widths, sheetH, trim = false) {
    let best, lastProgress = -1, trials = 0, improvedAt = 0;
    const progress = () => {
      const value = Math.min(99, Math.floor(100 * (performance.now() - started) / (settings.timeBudget * 1000)));
      if (value > lastProgress) { lastProgress = value; onProgress(value, 100); }
    };
    const consider = (width, order, weight = 1) => {
      const result = pack(width, sheetH, order, progress, weight);
      if (trim) for (const sh of result.sheets) {
        sh.width = sh.bounds.maxX + settings.margin;
        sh.utilization = 100 * sh.area / (sh.width * sh.height); sh.waste = 100 - sh.utilization;
      }
      const footprint = result.sheets.reduce((s, sh, i) => s + sh.width * (i === result.sheets.length - 1 ? sh.bounds.maxY + settings.margin : sh.height), 0);
      const score = [result.unplaced.length, result.sheets.length, footprint];
      if (!best || score.some((v,i) => v < best.score[i] - EPS && score.slice(0,i).every((x,k) => Math.abs(x-best.score[k]) <= EPS))) { best = { result, score, width, order: order.map(j => ({...j})), weight }; improvedAt=trials; }
      hasResult = true; trials++;
    };
    try {
      for (const width of widths) consider(width, jobs);
      for (const order of orders.slice(1)) consider(best.width, order, 1);
      for (let trial = 0; trial < Math.ceil(settings.timeBudget * 1500); trial++) {
        if(total<=15 && trials>=48 && trials-improvedAt>=32) break;
        if (trial < orders.length + moreOrders.length - 1 && trial % 2 === 0) consider(best.width, [...orders.slice(1), ...moreOrders][Math.floor(trial / 2)], 0);
        let order = (trial % 3 !== 2 ? copies(jobs) : jobs.map(j => ({...j}))).map(job => ({job, key: job.area ** (trial % 3 === 2 ? 0 : 1) * (0.9 + random() * 0.2)})).sort((a,b) => b.key-a.key).map(x => x.job);
        const local = trim ? trial % 3 !== 2 : trial >= 12 && trial % 4 === 3;
        if (local) {
          order = copies(best.order);
          for (let swap = 0; swap < 2; swap++) {
            const a = Math.floor(random()*order.length), b = Math.floor(random()*order.length);
            [order[a],order[b]] = [order[b],order[a]];
          }
        }
        for (const job of order) {
          if (local && random() > 0.25) continue;
          const shift = Math.floor(random()*job.variants.length);
          job.variants = [...job.variants.slice(shift), ...job.variants.slice(0,shift)];
        }
        const width = trim && trial >= 240 && trial % 3 === 0 ? Math.max(lower, Math.round((trial%6===0 ? best.width*(.8+random()*.4) : base*(.5+random()*1.5))/grid)*grid) : best.width;
        consider(width, order, !trim && trial >= 64 && trial % 4 === 0 ? 2 : local ? best.weight : [0, 0.5, 1][trial % 3]);
      }
    } catch (error) { if (error !== STOP) throw error; }
    onProgress(100,100);
    const result = best.result; result.searchTrials = trials;
    const sheetArea = result.sheets.reduce((s,sh) => s+sh.width*sh.height,0);
    result.waste = sheetArea ? 100*(1-result.totalArea/sheetArea) : 0;
    return result;
  }
  if (settings.sheetW != null) return search([settings.sheetW], settings.sheetH);
  if (settings.sheetH != null) {
    // Height-only sheets use the same algorithm on transposed geometry.
    const transposed = parts.map(part => ({ ...part, outer: part.outer.map(p => ({ x: p.y, y: p.x })), holes: (part.holes || []).map(r => r.map(p => ({ x: p.y, y: p.x }))) }));
    const result = nestSearch(transposed, { ...settings, sheetW: settings.sheetH, sheetH: null }, onProgress);
    result.placements = result.placements.map(p => ({ ...p, x: p.y, y: p.x, angle: (360 - p.angle) % 360 }));
    result.sheets = result.sheets.map(sh => ({ ...sh, width: sh.height, height: sh.width, bounds: { minX: sh.bounds.minY, minY: sh.bounds.minX, maxX: sh.bounds.maxY, maxY: sh.bounds.maxX, width: sh.bounds.height, height: sh.bounds.width } }));
    return result;
  }
  const lower = Math.max(...jobs.map(j => Math.min(...j.variants.map(v => v.width * grid)))) + settings.margin * 2;
  const base = Math.sqrt(totalArea) + settings.margin * 2;
  const widths = [...new Set([.7, .9, 1.1, 1.3, 1.6].map(f => Math.max(lower, Math.ceil(base * f / grid) * grid)))];
  return search(widths, null, true);
}

export const nestInChunks = nest;

/** World-space sampled contours, shared by editing, statistics and validation. */
export function placementGeometry(part, placement) {
  const a = placement.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const ring = points => points.map(p => ({ x: p.x*c-p.y*s+placement.x, y: p.x*s+p.y*c+placement.y }));
  const outer = ring(part.outer);
  return { outer, holes: (part.holes || []).map(ring), bounds: bounds(outer) };
}

/** Returns placement indices with insufficient clearance or sheet overflow.
 * Holes are empty only when allowInHoles is enabled. Curves use sampled rings.
 */
export function checkPlacements(parts, placements, settings = {}) {
  const inside = (p, ring) => {
    let yes = false;
    for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
      const a=ring[i],b=ring[j];
      if ((a.y>p.y)!==(b.y>p.y) && p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) yes=!yes;
    }
    return yes;
  };
  const pointDistance = (p,a,b) => {
    const x=b.x-a.x,y=b.y-a.y,t=Math.max(0,Math.min(1,((p.x-a.x)*x+(p.y-a.y)*y)/(x*x+y*y||1)));
    return Math.hypot(p.x-a.x-t*x,p.y-a.y-t*y);
  };
  const cross = (a,b,p) => (b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
  const distance = (a,b,c,d) => cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0 ? 0 : Math.min(pointDistance(a,c,d),pointDistance(b,c,d),pointDistance(c,a,b),pointDistance(d,a,b));
  const byId = new Map(parts.map((part,index) => [part.id ?? index,part]));
  const geometries = placements.map(p => placementGeometry(byId.get(p.partId),p));
  const conflicts = new Set(), margin = Number(settings.margin || 0), spacing = Number(settings.spacing || 0);
  const material = (p,g) => inside(p,g.outer) && !(settings.allowInHoles !== false && g.holes.some(h=>inside(p,h)));
  geometries.forEach((g,i) => {
    const sheet = settings.sheets?.[placements[i].sheet] || {width: settings.sheetW, height: settings.sheetH};
    const b=g.bounds;
    if (b.minX<margin-EPS || b.minY<margin-EPS || sheet.width && b.maxX>sheet.width-margin+EPS || sheet.height && b.maxY>sheet.height-margin+EPS) conflicts.add(i);
    for (let j=0;j<i;j++) {
      if (placements[i].sheet !== placements[j].sheet) continue;
      const other=geometries[j], ob=other.bounds;
      if (b.minX>ob.maxX+spacing || ob.minX>b.maxX+spacing || b.minY>ob.maxY+spacing || ob.minY>b.maxY+spacing) continue;
      let hit=g.outer.some(p=>material(p,other)) || other.outer.some(p=>material(p,g));
      const rings = shape => [shape.outer,...(settings.allowInHoles !== false ? shape.holes : [])];
      for (const r of rings(g)) for (const q of rings(other)) {
        if (hit) break;
        for (let a=0;a<r.length && !hit;a++) for (let k=0;k<q.length;k++) {
          const d=distance(r[a],r[(a+1)%r.length],q[k],q[(k+1)%q.length]);
          if (d<EPS || d<spacing-EPS) {hit=true;break;}
        }
      }
      if(hit) {conflicts.add(i);conflicts.add(j);}
    }
  });
  return [...conflicts].sort((a,b)=>a-b);
}

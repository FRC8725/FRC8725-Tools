/** 複製報告用的純文字。 */
import { isChainType } from './model.js';
import { warningText } from './words.js';

const NAMES = { single: 'Single-sided (HTD-5M)', double: 'Double-sided (DD5M)', chain25: '#25 roller chain', chain35: '#35 roller chain' };

export function driveReport(engine, words) {
  const { state, sol } = engine;
  if (!sol?.valid) return '';
  const { target, tension, wheels, beltType } = state;
  const chain = isChainType(beltType);
  const [Drive, drive, wheel, unit] = chain ? ['Chain', 'chain', 'sprocket', ' links'] : ['Belt', 'belt', 'pulley', 'T'];
  const { pitch } = engine.spec();
  const lines = [
    chain ? '=== Team 8725 | Multi-Sprocket Roller Chain Report ===' : '=== Team 8725 | Multi-Pulley HTD-5M Belt Report ===',
    `${Drive}: ${NAMES[beltType]}`,
  ];
  wheels.forEach((w, i) => {
    const r = sol.wheels[i];
    if (r.excluded) { lines.push(`#${i + 1} not touching ${drive} (inside loop)`); return; }
    const size = w.kind === 'pulley' ? `${w.teeth}T ${wheel}` : `OD ${w.od}mm idler`;
    const mesh = r.mesh !== null && r.contact === 'teeth' ? ` | mesh ${r.mesh}T` : '';
    lines.push(`#${i + 1} ${size} @ (${w.x}, ${w.y}) ${w.side} | pitch R ${r.r.toFixed(2)}mm | wrap ${r.wrapDeg.toFixed(1)}°${mesh}`);
  });
  lines.push(`${Drive} order: ${sol.order.map((i) => i + 1).join(' -> ')}`);
  lines.push(`Pitch length: ${sol.totalLen.toFixed(2)} mm (${sol.teethExact.toFixed(2)}${unit})`);
  if (target.mode === 'teeth' && target.teeth > 0) {
    lines.push(`Target ${drive}: ${target.teeth}${unit} (${engine.targetLength()} mm)${tension.idx >= 0 ? ` | tensioner: wheel ${tension.idx + 1} (${tension.axis})` : ''}`);
  }
  if (wheels[target.a] && wheels[target.b] && target.a !== target.b) {
    lines.push(`Center distance wheel ${target.a + 1}-${target.b + 1}: ${engine.distance(target.a, target.b).toFixed(2)} mm`);
  }
  lines.push(`Suggested ${drive}s: ${sol.teethUp}${unit} (${sol.teethUp * pitch} mm) / ${sol.teethDown}${unit} (${sol.teethDown * pitch} mm)`);
  for (const w of sol.warnings) lines.push(`! ${warningText(w, words)}`);
  return `${lines.join('\n')}\n`;
}

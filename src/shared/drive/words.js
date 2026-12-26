/** 皮帶與鏈條共用同一套文字：鏈條優先用 key_chain，沒有的話把通用文字裡的「皮帶」換成「鏈條」。 */
import { t, hasText, fill } from '../../core/i18n.js';
import { isDanger } from './engine.js';

const CHAIN_WORDS = [
  [/皮帶輪/g, '鏈輪'], [/皮帶/g, '鏈條'],
  [/\bPulley(s?)\b/g, 'Sprocket$1'], [/\bpulley(s?)\b/g, 'sprocket$1'],
  [/\bBelt(s?)\b/g, 'Chain$1'], [/\bbelt(s?)\b/g, 'chain$1'],
];

export function driveText(chain) {
  return (key, vars) => {
    if (!chain) return t(key, vars);
    if (hasText(`${key}_chain`)) return t(`${key}_chain`, vars);
    return fill(CHAIN_WORDS.reduce((text, [from, to]) => text.replace(from, to), t(key)), vars);
  };
}

const KEYS = {
  pulleyOnBack: 'mbWarnPulleyOnBack', wrapSuspicious: 'mbWarnWrap', noContact: 'mbWarnNoContact', spanHitsWheel: 'mbWarnSpan',
  pathCrossed: 'mbWarnCrossed', notOnBelt: 'mbWarnNotOnBelt', outsideNoContact: 'mbErrOutsideNoContact', wheelsOverlap: 'mbErrWheelsOverlap',
};

/** 警告的文字；輪子編號從 1 開始。 */
export function warningText(w, words) {
  let key = KEYS[w.code] || w.code;
  if (w.code === 'lowMesh') key = isDanger(w) ? 'mbErrLowMesh' : 'mbWarnLowMesh';
  if (w.code === 'beltHitsWheel') key = w.from === w.to ? 'mbErrHitArc' : 'mbErrHit';
  return words(key, { n: w.index + 1, m: w.mesh, f: w.from + 1, t: w.to + 1, a: w.a + 1, b: w.b + 1 });
}

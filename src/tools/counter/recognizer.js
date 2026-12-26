/** 把單張辨識結果變成穩定的齒數：比對已驗證樣本、多張畫面投票、估計信心度。 */
import { readJson, writeJson } from '../../core/storage.js';

const SAMPLES_KEY = 'frc8725_gear_vision_db_v1';
const STATS_KEY = 'frc8725.tools.gearVerifyStats';
const MAX_SAMPLES = 60;
const HISTORY = 18;

export function createRecognizer() {
  const saved = readJson(SAMPLES_KEY, []);
  const stats = readJson(STATS_KEY);
  let samples = Array.isArray(saved) ? saved.filter((s) => s && Number.isFinite(s.teeth)).slice(0, MAX_SAMPLES) : [];
  let yes = Number.isFinite(stats?.yes) && Number.isFinite(stats?.no) ? stats.yes : 0;
  let no = Number.isFinite(stats?.yes) && Number.isFinite(stats?.no) ? stats.no : 0;
  let history = [];
  let steady = 0;
  let lastTeeth = 0;

  /** 與已驗證樣本的相似度 → 信心度加成；夠像時採用樣本的齒數。 */
  function compare(teeth, relDepth, circularity) {
    let best = 0, match = teeth;
    for (const s of samples) {
      const gap = Math.abs(s.teeth - teeth);
      if (gap > 2) continue;
      const similar = [1, 0.78, 0.45][gap] * 0.55
        + Math.max(0, 1 - Math.abs((s.relDepth || 0.18) - relDepth) / 0.15) * 0.25
        + Math.max(0, 1 - Math.abs((s.circularity || 82) - circularity) / 35) * 0.2;
      if (similar > best) { best = similar; match = s.teeth; }
    }
    return { boost: +Math.min(8.5, best >= 0.6 ? best * 8.5 : 0).toFixed(1), teeth: best >= 0.82 ? match : teeth };
  }

  return {
    get samples() { return samples; },
    get total() { return yes + no; },
    /** 實測正確率（%）：只看使用者回答「是／否」的比例，沒回答過是 null。 */
    get accuracy() { return yes + no ? +((yes / (yes + no)) * 100).toFixed(1) : null; },
    /** 至少 20 次驗證且 98% 以上，就不再自動詢問。 */
    get trusted() { return yes + no >= 20 && this.accuracy >= 98; },
    forget() { history = []; steady = 0; },
    /** 連續 45 張都穩定在同一個齒數。 */
    takeSteady() { if (steady < 45) return false; steady = 0; return true; },

    /** live 為 false（畫面凍結）時只重算，不計入投票。 */
    read(shape, live) {
      if (!shape) { steady = 0; return null; }
      const { boost, teeth } = compare(shape.teeth, shape.relDepth, shape.circularity);
      if (live && teeth >= 6 && teeth <= 120) { history.push(teeth); if (history.length > HISTORY) history.shift(); }
      const votes = {};
      let stable = teeth, most = 0;
      for (const v of history) { votes[v] = (votes[v] || 0) + 1; if (votes[v] > most) { most = votes[v]; stable = v; } }
      const agreement = history.length ? most / history.length : 0.6;
      const confidence = Math.round(Math.max(15, Math.min(99, Math.min(1, shape.snr / 3.4) * 50 + agreement * 36 + boost)));
      if (live) {
        if (stable === lastTeeth && confidence >= 78 && history.length >= 14) steady++;
        else { lastTeeth = stable; steady = 1; }
      }
      return { ...shape, teeth: stable, confidence, boost };
    },

    answer(correct, sample) {
      if (correct) { yes++; samples = [sample, ...samples].slice(0, MAX_SAMPLES); writeJson(SAMPLES_KEY, samples); } else { no++; this.forget(); }
      writeJson(STATS_KEY, { yes, no });
    },
    clear() {
      samples = [];
      yes = no = 0;
      writeJson(SAMPLES_KEY, samples);
      writeJson(STATS_KEY, { yes, no });
    },
  };
}

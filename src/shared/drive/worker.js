/** 背景計算：張緊軌跡與一鍵修復，讓拖曳與輸入不會卡住。 */
import { createEngine } from './engine.js';
import { autoFix } from './autofix.js';

self.onmessage = ({ data: { job, state, hint, placed } }) => {
  const engine = createEngine(state, hint);
  if (job === 'locus') {
    engine.update();
    self.postMessage({ lines: engine.tensionLocus() });
    return;
  }
  engine.update();
  const result = autoFix(engine, placed);
  self.postMessage({ ...result, state: engine.state, hint: engine.orderHint });
};

import { nest } from './nest-core.js';

self.onmessage = event => {
  try {
    const { parts, settings } = event.data;
    const result = nest(parts, settings, (done, total) => self.postMessage({ type: 'progress', done, total }));
    self.postMessage({ type: 'result', result });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};

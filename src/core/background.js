/** 把重的計算交給 Worker。同一個 runner 一次只跑一件；新的工作或 cancel() 會直接終止舊的。 */
export function createRunner(url) {
  let worker = null;
  let reject = null;
  function stop(error) {
    const fail = reject;
    reject = null;
    worker?.terminate();
    worker = null;
    fail?.(error);
  }
  const cancel = () => { if (reject) stop(new DOMException('cancelled', 'AbortError')); };
  return {
    cancel,
    get busy() { return !!reject; },
    run(message) {
      cancel();
      worker ||= new Worker(url, { type: 'module' });
      return new Promise((resolve, fail) => {
        reject = fail;
        worker.onmessage = ({ data }) => { reject = null; resolve(data); };
        worker.onerror = (event) => { event.preventDefault(); stop(new Error(event.message || 'worker failed')); };
        worker.postMessage(message);
      });
    },
    dispose() { cancel(); worker?.terminate(); worker = null; },
  };
}

// Tiny request/response layer over postMessage.
export function client(worker, onEvent) {
  let n = 0;
  const waiting = new Map();
  worker.addEventListener('message', ({ data }) => {
    if (data.event) return onEvent?.(data);
    const w = waiting.get(data.id);
    if (!w) return;
    waiting.delete(data.id);
    data.error ? w.reject(new Error(data.error.message || data.error)) : w.resolve(data.result);
  });
  const failAll = (e) => {
    for (const w of waiting.values()) w.reject(new Error(e.message || 'Worker failed'));
    waiting.clear();
  };
  worker.addEventListener('error', failAll);
  const call = (name, args = [], transfer = []) =>
    new Promise((resolve, reject) => {
      const id = ++n;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, name, args }, transfer);
    });
  call.terminate = () => { worker.terminate(); failAll({ message: 'Stopped' }); };
  return call;
}

export function serve(methods) {
  self.addEventListener('message', async ({ data: { id, name, args } }) => {
    try {
      self.postMessage({ id, result: await methods[name](...args) });
    } catch (e) {
      console.error(e);
      self.postMessage({ id, error: { message: e?.message || String(e) } });
    }
  });
}

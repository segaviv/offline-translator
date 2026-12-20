import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import { readFile } from './files.js';
let ready;
export { ort };
export function setup(runtime, threads) {
  return (ready ??= (async () => {
    ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1;
    ort.env.wasm.wasmPaths = { mjs: new URL('../vendor/ort/ort-wasm-simd-threaded.mjs', import.meta.url).href };
    ort.env.wasm.wasmBinary = await readFile(runtime);
    ort.env.logLevel = 'error';
  })());
}
export const session = async (file) =>
  ort.InferenceSession.create(new Uint8Array(await readFile(file)), {
    executionProviders: ['wasm'], graphOptimizationLevel: 'all', logSeverityLevel: 3,
  });

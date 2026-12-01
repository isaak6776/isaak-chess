export interface StockfishProfile {
  file: 'stockfish-19.js' | 'stockfish-19-single.js';
  threaded: boolean;
  threads: number;
  hashMb: number;
}

export interface StockfishWorkerRuntime extends StockfishProfile {
  worker: Worker;
}

export function stockfishHashBudget(deviceMemoryGb: number | undefined): number {
  const memory = Number.isFinite(deviceMemoryGb) && deviceMemoryGb && deviceMemoryGb > 0
    ? deviceMemoryGb
    : 2;
  return Math.max(16, Math.min(256, Math.floor(memory * 32)));
}

export function stockfishThreadCount(hardwareConcurrency: number, canUseThreads: boolean): number {
  if (!canUseThreads || hardwareConcurrency < 2) return 1;
  return Math.max(1, Math.min(8, Math.floor(hardwareConcurrency) - 1));
}

export function stockfishProfile(
  options: {
    crossOriginIsolated: boolean;
    sharedArrayBuffer: boolean;
    hardwareConcurrency: number;
    deviceMemoryGb?: number;
  },
): StockfishProfile {
  const threaded = options.crossOriginIsolated &&
    options.sharedArrayBuffer &&
    options.hardwareConcurrency > 1;
  return {
    file: threaded ? 'stockfish-19.js' : 'stockfish-19-single.js',
    threaded,
    threads: stockfishThreadCount(options.hardwareConcurrency, threaded),
    hashMb: stockfishHashBudget(options.deviceMemoryGb),
  };
}

export function createFullStockfishWorker(): StockfishWorkerRuntime {
  const deviceMemoryGb = typeof navigator === 'undefined'
    ? undefined
    : (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const profile = stockfishProfile({
    crossOriginIsolated: globalThis.crossOriginIsolated === true,
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    hardwareConcurrency: typeof navigator === 'undefined' ? 1 : navigator.hardwareConcurrency,
    deviceMemoryGb,
  });
  const baseUrl = import.meta.env?.BASE_URL ?? './';
  const worker = new Worker(`${baseUrl}engine/${profile.file}`);
  return { ...profile, worker };
}

export function stockfishRuntimeLabel(profile: StockfishProfile, engineName: string): string {
  const threadLabel = profile.threads === 1 ? '1 thread' : `${profile.threads} threads`;
  return `${engineName} Full · NNUE · ${threadLabel} · Hash ${profile.hashMb} MB`;
}

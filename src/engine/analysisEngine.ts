import { cacheAnalysis, getCachedAnalysis, type CachedAnalysisLine } from './analysisCache';
import {
  createFullStockfishWorker,
  stockfishRuntimeLabel,
  type StockfishWorkerRuntime,
} from './stockfishRuntime';

export type AnalysisEngineState = 'loading' | 'ready' | 'analyzing' | 'error';

export interface EngineVariation extends CachedAnalysisLine {
  nodes?: number;
  nps?: number;
  seldepth?: number;
}

export interface EngineSearchStats {
  depth: number;
  nodes?: number;
  nps?: number;
}

interface SearchRequest {
  fen: string;
  depth: number;
  multipv: 1 | 3;
}

type StateListener = (state: AnalysisEngineState, message?: string) => void;
type VariationsListener = (variations: EngineVariation[]) => void;
type StatsListener = (stats: EngineSearchStats) => void;

export class StockfishAnalysisEngine {
  private readonly runtime: StockfishWorkerRuntime;
  private readonly worker: Worker;
  private readonly onState: StateListener;
  private readonly onVariations: VariationsListener;
  private readonly onStats: StatsListener;
  private ready = false;
  private searching = false;
  private ignoreCurrentSearch = false;
  private queuedSearch: SearchRequest | null = null;
  private activeSearch: SearchRequest | null = null;
  private engineName = '';
  private readonly variations = new Map<number, EngineVariation>();

  constructor(
    onState: StateListener,
    onVariations: VariationsListener,
    onStats: StatsListener = () => {},
  ) {
    this.onState = onState;
    this.onVariations = onVariations;
    this.onStats = onStats;
    this.runtime = createFullStockfishWorker();
    this.worker = this.runtime.worker;
    this.worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string') this.handleMessage(event.data);
    };
    this.worker.onerror = () => {
      this.fail('Não foi possível iniciar o Stockfish Full para análise.');
    };
    this.worker.postMessage('uci');
  }

  get runtimeInfo(): string {
    return this.engineName
      ? stockfishRuntimeLabel(this.runtime, this.engineName)
      : 'Stockfish 19 Full · NNUE';
  }

  private fail(message: string): void {
    this.ready = false;
    this.searching = false;
    this.queuedSearch = null;
    this.activeSearch = null;
    this.worker.terminate();
    this.onState('error', message);
  }

  private handleMessage(message: string): void {
    if (message.startsWith('id name ')) {
      this.engineName = message.slice('id name '.length).trim();
      return;
    }

    if (message === 'uciok') {
      if (!this.engineName.toLowerCase().startsWith('stockfish')) {
        this.fail('O worker respondeu, mas não foi possível verificar a identidade do Stockfish.');
        return;
      }
      this.worker.postMessage(`setoption name Hash value ${this.runtime.hashMb}`);
      if (this.runtime.threaded) {
        this.worker.postMessage(`setoption name Threads value ${this.runtime.threads}`);
      }
      this.worker.postMessage('setoption name MultiPV value 1');
      this.worker.postMessage('isready');
      return;
    }

    if (message === 'readyok') {
      this.ready = true;
      if (this.queuedSearch) {
        const nextSearch = this.queuedSearch;
        this.queuedSearch = null;
        this.beginSearch(nextSearch);
      } else {
        this.onState('ready', this.runtimeInfo);
      }
      return;
    }

    if (message.startsWith('info ') && !this.ignoreCurrentSearch) {
      const variation = this.parseInfo(message);
      if (variation) {
        this.variations.set(variation.multipv, variation);
        this.onVariations([...this.variations.values()].sort((a, b) => a.multipv - b.multipv));
        if (variation.multipv === 1) {
          this.onStats({
            depth: variation.depth,
            ...(variation.nodes === undefined ? {} : { nodes: variation.nodes }),
            ...(variation.nps === undefined ? {} : { nps: variation.nps }),
          });
        }
      }
      return;
    }

    if (message.startsWith('bestmove ')) {
      this.searching = false;
      const completedSearch = this.activeSearch;
      this.activeSearch = null;
      const ignoreResult = this.ignoreCurrentSearch;
      this.ignoreCurrentSearch = false;
      if (!ignoreResult && completedSearch) {
        const lines = [...this.variations.values()].sort((a, b) => a.multipv - b.multipv);
        cacheAnalysis(completedSearch.fen, completedSearch.depth, completedSearch.multipv, lines);
      }
      if (this.queuedSearch) {
        const nextSearch = this.queuedSearch;
        this.queuedSearch = null;
        this.beginSearch(nextSearch);
      } else {
        this.onState('ready', this.runtimeInfo);
      }
    }
  }

  private parseInfo(message: string): EngineVariation | undefined {
    const fields = message.split(/\s+/);
    const depthIndex = fields.indexOf('depth');
    const multipvIndex = fields.indexOf('multipv');
    const scoreIndex = fields.indexOf('score');
    const pvIndex = fields.indexOf('pv');
    if (depthIndex < 0 || scoreIndex < 0 || pvIndex < 0) return undefined;

    const depth = Number(fields[depthIndex + 1]);
    const multipv = multipvIndex < 0 ? 1 : Number(fields[multipvIndex + 1]);
    const scoreType = fields[scoreIndex + 1];
    const score = Number(fields[scoreIndex + 2]);
    const nodesIndex = fields.indexOf('nodes');
    const npsIndex = fields.indexOf('nps');
    const seldepthIndex = fields.indexOf('seldepth');
    const nodes = nodesIndex < 0 ? undefined : Number(fields[nodesIndex + 1]);
    const nps = npsIndex < 0 ? undefined : Number(fields[npsIndex + 1]);
    const seldepth = seldepthIndex < 0 ? undefined : Number(fields[seldepthIndex + 1]);
    if (
      !Number.isInteger(depth) ||
      !Number.isInteger(multipv) ||
      !Number.isFinite(score) ||
      (scoreType !== 'cp' && scoreType !== 'mate') ||
      (nodes !== undefined && !Number.isFinite(nodes)) ||
      (nps !== undefined && !Number.isFinite(nps)) ||
      (seldepth !== undefined && !Number.isInteger(seldepth))
    ) {
      return undefined;
    }

    return {
      depth,
      multipv,
      scoreType,
      score,
      pv: fields.slice(pvIndex + 1),
      ...(nodes === undefined ? {} : { nodes }),
      ...(nps === undefined ? {} : { nps }),
      ...(seldepth === undefined ? {} : { seldepth }),
    };
  }

  private beginSearch(request: SearchRequest): void {
    if (!this.ready) {
      this.queuedSearch = request;
      return;
    }
    const cached = getCachedAnalysis(request.fen, request.depth, request.multipv);
    if (cached) {
      this.variations.clear();
      this.onVariations(cached);
      this.onState('ready', `${this.runtimeInfo} · cache`);
      return;
    }
    this.variations.clear();
    this.activeSearch = request;
    this.onVariations([]);
    this.worker.postMessage(`setoption name MultiPV value ${request.multipv}`);
    this.worker.postMessage(`position fen ${request.fen}`);
    this.searching = true;
    this.onState('analyzing', this.runtimeInfo);
    this.worker.postMessage(`go depth ${request.depth}`);
  }

  analyze(fen: string, depth: number, multipv: 1 | 3 = 1): void {
    const request = { fen, depth, multipv };
    if (!this.ready) {
      this.queuedSearch = request;
      return;
    }
    if (this.searching) {
      this.queuedSearch = request;
      if (!this.ignoreCurrentSearch) {
        this.ignoreCurrentSearch = true;
        this.worker.postMessage('stop');
      }
      return;
    }
    this.beginSearch(request);
  }

  stop(): void {
    this.queuedSearch = null;
    if (this.searching && !this.ignoreCurrentSearch) {
      this.ignoreCurrentSearch = true;
      this.worker.postMessage('stop');
    } else if (!this.searching) {
      this.onState('ready', this.runtimeInfo);
    }
  }

  destroy(): void {
    this.worker.terminate();
  }
}

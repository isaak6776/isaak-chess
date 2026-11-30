export type AnalysisEngineState = 'loading' | 'ready' | 'analyzing' | 'error';

export interface EngineVariation {
  depth: number;
  multipv: number;
  scoreType: 'cp' | 'mate';
  score: number;
  pv: string[];
}

interface SearchRequest {
  fen: string;
  depth: number;
}

type StateListener = (state: AnalysisEngineState, message?: string) => void;
type VariationsListener = (variations: EngineVariation[]) => void;

export class StockfishAnalysisEngine {
  private readonly worker: Worker;
  private ready = false;
  private searching = false;
  private ignoreCurrentSearch = false;
  private queuedSearch: SearchRequest | null = null;
  private readonly variations = new Map<number, EngineVariation>();

  constructor(
    private readonly onState: StateListener,
    private readonly onVariations: VariationsListener,
  ) {
    this.worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`);
    this.worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string') this.handleMessage(event.data);
    };
    this.worker.onerror = () => {
      this.onState('error', 'Não foi possível iniciar o Stockfish para análise.');
    };
    this.worker.postMessage('uci');
  }

  private handleMessage(message: string): void {
    if (message === 'uciok') {
      this.worker.postMessage('setoption name MultiPV value 3');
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
        this.onState('ready');
      }
      return;
    }

    if (message.startsWith('info ') && !this.ignoreCurrentSearch) {
      const variation = this.parseInfo(message);
      if (variation) {
        this.variations.set(variation.multipv, variation);
        this.onVariations([...this.variations.values()].sort((a, b) => a.multipv - b.multipv));
      }
      return;
    }

    if (message.startsWith('bestmove ')) {
      this.searching = false;
      this.ignoreCurrentSearch = false;
      if (this.queuedSearch) {
        const nextSearch = this.queuedSearch;
        this.queuedSearch = null;
        this.beginSearch(nextSearch);
      } else {
        this.onState('ready');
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
    if (
      !Number.isInteger(depth) ||
      !Number.isInteger(multipv) ||
      !Number.isFinite(score) ||
      (scoreType !== 'cp' && scoreType !== 'mate')
    ) {
      return undefined;
    }

    return {
      depth,
      multipv,
      scoreType,
      score,
      pv: fields.slice(pvIndex + 1),
    };
  }

  private beginSearch(request: SearchRequest): void {
    if (!this.ready) {
      this.queuedSearch = request;
      return;
    }
    this.variations.clear();
    this.onVariations([]);
    this.searching = true;
    this.onState('analyzing');
    this.worker.postMessage(`position fen ${request.fen}`);
    this.worker.postMessage(`go depth ${request.depth}`);
  }

  analyze(fen: string, depth: number): void {
    const request = { fen, depth };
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
      this.onState('ready');
    }
  }

  destroy(): void {
    this.worker.terminate();
  }
}


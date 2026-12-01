export type EngineState = 'loading' | 'ready' | 'thinking' | 'error';

type EngineListener = (state: EngineState, message?: string) => void;
type BestMoveListener = (move: string) => void;

interface SearchRequest {
  fen: string;
  level: number;
}

export class StockfishEngine {
  private readonly worker: Worker;
  private readonly onState: EngineListener;
  private readonly onBestMove: BestMoveListener;
  private isReady = false;
  private pendingSearch = false;
  private ignoreCurrentResult = false;
  private queuedSearch: SearchRequest | null = null;

  constructor(onState: EngineListener, onBestMove: BestMoveListener) {
    this.onState = onState;
    this.onBestMove = onBestMove;
    const baseUrl = import.meta.env?.BASE_URL ?? './';
    this.worker = new Worker(`${baseUrl}engine/stockfish-19-lite-single.js`);
    this.worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data !== 'string') return;
      this.handleMessage(event.data);
    };
    this.worker.onerror = () => {
      this.onState('error', 'Não foi possível iniciar o Stockfish.');
    };
    this.worker.postMessage('uci');
  }

  private handleMessage(message: string): void {
    if (message === 'uciok') {
      this.worker.postMessage('isready');
    } else if (message === 'readyok') {
      this.isReady = true;
      if (this.queuedSearch) {
        const request = this.queuedSearch;
        this.queuedSearch = null;
        this.beginSearch(request);
      } else {
        this.onState('ready');
      }
    } else if (message.startsWith('bestmove ')) {
      const move = message.split(/\s+/)[1];
      this.pendingSearch = false;
      const ignoreResult = this.ignoreCurrentResult;
      this.ignoreCurrentResult = false;
      if (this.queuedSearch) {
        const request = this.queuedSearch;
        this.queuedSearch = null;
        this.beginSearch(request);
      } else {
        if (!ignoreResult && move && move !== '(none)') this.onBestMove(move);
        this.onState('ready');
      }
    }
  }

  private beginSearch({ fen, level }: SearchRequest): void {
    if (!this.isReady) return;
    this.pendingSearch = true;
    this.onState('thinking');
    this.worker.postMessage(`setoption name Skill Level value ${level}`);
    this.worker.postMessage(`position fen ${fen}`);
    if (level === 20) {
      this.worker.postMessage('go movetime 5000');
    } else {
      this.worker.postMessage(`go depth ${Math.min(10 + Math.floor(level / 2), 20)}`);
    }
  }

  search(fen: string, level: number, legalMoves: readonly string[] = []): void {
    if (level === 0) {
      this.queuedSearch = null;
      if (this.pendingSearch) {
        this.ignoreCurrentResult = true;
        this.worker.postMessage('stop');
      }
      const move = legalMoves[Math.floor(Math.random() * legalMoves.length)];
      if (move) this.onBestMove(move);
      return;
    }

    const request = { fen, level };
    if (!this.isReady || this.pendingSearch) {
      this.queuedSearch = request;
      if (this.pendingSearch && !this.ignoreCurrentResult) {
        this.ignoreCurrentResult = true;
        this.worker.postMessage('stop');
      }
      return;
    }
    this.beginSearch(request);
  }

  stop(): void {
    this.queuedSearch = null;
    if (this.pendingSearch) {
      this.ignoreCurrentResult = true;
      this.worker.postMessage('stop');
    } else {
      this.onState(this.isReady ? 'ready' : 'loading');
    }
  }

  destroy(): void {
    this.worker.terminate();
  }
}

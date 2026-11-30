export type EngineState = 'loading' | 'ready' | 'thinking' | 'error';

type EngineListener = (state: EngineState, message?: string) => void;
type BestMoveListener = (move: string) => void;

export class StockfishEngine {
  private readonly worker: Worker;
  private isReady = false;
  private pendingSearch = false;

  constructor(
    private readonly onState: EngineListener,
    private readonly onBestMove: BestMoveListener,
  ) {
    this.worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`);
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
      this.onState('ready');
    } else if (message.startsWith('bestmove ')) {
      const move = message.split(/\s+/)[1];
      this.pendingSearch = false;
      if (move && move !== '(none)') this.onBestMove(move);
      this.onState('ready');
    }
  }

  search(fen: string, level: number, legalMoves: readonly string[] = []): void {
    if (level === 0) {
      const move = legalMoves[Math.floor(Math.random() * legalMoves.length)];
      if (move) this.onBestMove(move);
      return;
    }

    if (!this.isReady || this.pendingSearch) return;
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

  stop(): void {
    this.worker.postMessage('stop');
    this.pendingSearch = false;
  }

  destroy(): void {
    this.worker.terminate();
  }
}

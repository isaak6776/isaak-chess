import type { ReviewLine, ReviewPosition } from './reviewModel';

export type ReviewEngineState = 'loading' | 'ready' | 'analyzing' | 'complete' | 'error';

interface ReviewRun {
  positions: ReviewPosition[];
  depth: number;
  currentIndex: number;
}

interface UciInfo extends ReviewLine {}

type StateListener = (state: ReviewEngineState, detail?: string) => void;
type PositionListener = (index: number, lines: ReviewLine[]) => void;
type ProgressListener = (completed: number, total: number) => void;

export class StockfishReviewEngine {
  private readonly worker: Worker;
  private ready = false;
  private searching = false;
  private restartAfterStop = false;
  private run: ReviewRun | null = null;
  private readonly lines = new Map<number, UciInfo>();

  constructor(
    private readonly onState: StateListener,
    private readonly onPosition: PositionListener,
    private readonly onProgress: ProgressListener,
  ) {
    this.worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`);
    this.worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string') this.handleMessage(event.data);
    };
    this.worker.onerror = () => {
      this.onState('error', 'Não foi possível iniciar o Stockfish para revisar a partida.');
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
      if (this.run) this.analyzeNextPosition();
      else this.onState('ready');
      return;
    }
    if (message.startsWith('info ')) {
      const info = this.parseInfo(message);
      if (info) {
        const previous = this.lines.get(info.multipv);
        if (!previous || info.depth >= previous.depth) {
          this.lines.set(info.multipv, info);
        }
      }
      return;
    }
    if (!message.startsWith('bestmove ')) return;

    this.searching = false;
    const activeRun = this.run;
    if (this.restartAfterStop) {
      this.restartAfterStop = false;
      this.lines.clear();
      if (this.run) this.analyzeNextPosition();
      else this.onState('ready');
      return;
    }
    if (!activeRun) {
      this.onState('ready');
      return;
    }
    const results = [...this.lines.values()].sort((a, b) => a.multipv - b.multipv);
    if (results.length === 0) {
      this.run = null;
      this.onState(
        'error',
        `Stockfish não retornou uma avaliação para a posição ${activeRun.currentIndex + 1}; nenhum resultado foi estimado.`,
      );
      return;
    }
    this.onPosition(activeRun.currentIndex, results);
    activeRun.currentIndex += 1;
    this.onProgress(activeRun.currentIndex, activeRun.positions.length);
    if (activeRun.currentIndex >= activeRun.positions.length) {
      this.run = null;
      this.onState('complete');
      return;
    }
    this.analyzeNextPosition();
  }

  private parseInfo(message: string): UciInfo | undefined {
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

  private analyzeNextPosition(): void {
    const activeRun = this.run;
    if (!this.ready || !activeRun || this.searching) return;
    const position = activeRun.positions[activeRun.currentIndex];
    if (!position) return;
    this.lines.clear();
    this.searching = true;
    this.onState('analyzing');
    this.worker.postMessage(`position fen ${position.fen}`);
    this.worker.postMessage(`go depth ${activeRun.depth}`);
  }

  start(positions: ReviewPosition[], depth: number): void {
    this.run = {
      positions,
      depth,
      currentIndex: 0,
    };
    this.onProgress(0, positions.length);
    if (this.searching) {
      this.restartAfterStop = true;
      this.worker.postMessage('stop');
      return;
    }
    if (this.ready) this.analyzeNextPosition();
  }

  stop(): void {
    this.run = null;
    if (this.searching) {
      this.restartAfterStop = false;
      this.worker.postMessage('stop');
    } else {
      this.onState('ready');
    }
  }

  destroy(): void {
    this.run = null;
    this.worker.terminate();
  }
}

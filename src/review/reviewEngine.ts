import { cacheAnalysis, getCachedAnalysis } from '../engine/analysisCache';
import {
  createFullStockfishWorker,
  stockfishRuntimeLabel,
  type StockfishWorkerRuntime,
} from '../engine/stockfishRuntime';
import type { ReviewLine, ReviewPosition } from './reviewModel';

export type ReviewEngineState = 'loading' | 'ready' | 'analyzing' | 'paused' | 'complete' | 'error';

interface ReviewRun {
  positions: ReviewPosition[];
  depth: number;
  multipv: 1 | 3;
  currentIndex: number;
  paused: boolean;
}

interface UciInfo extends ReviewLine {
  nodes?: number;
  nps?: number;
  seldepth?: number;
}

export interface ReviewSearchStats {
  position: number;
  depth: number;
  nodes?: number;
  nps?: number;
}

type StateListener = (state: ReviewEngineState, detail?: string) => void;
type PositionListener = (index: number, lines: ReviewLine[]) => void;
type ProgressListener = (completed: number, total: number) => void;
type StatsListener = (stats: ReviewSearchStats) => void;

export class StockfishReviewEngine {
  private readonly runtime: StockfishWorkerRuntime;
  private readonly worker: Worker;
  private readonly onState: StateListener;
  private readonly onPosition: PositionListener;
  private readonly onProgress: ProgressListener;
  private readonly onStats: StatsListener;
  private ready = false;
  private searching = false;
  private restartAfterStop = false;
  private run: ReviewRun | null = null;
  private engineName = '';
  private readonly lines = new Map<number, UciInfo>();

  constructor(
    onState: StateListener,
    onPosition: PositionListener,
    onProgress: ProgressListener,
    onStats: StatsListener = () => {},
  ) {
    this.onState = onState;
    this.onPosition = onPosition;
    this.onProgress = onProgress;
    this.onStats = onStats;
    this.runtime = createFullStockfishWorker();
    this.worker = this.runtime.worker;
    this.worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string') this.handleMessage(event.data);
    };
    this.worker.onerror = () => {
      this.fail('Não foi possível iniciar o Stockfish Full para revisar a partida.');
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
    this.run = null;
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
      if (this.run && !this.run.paused) this.analyzeNextPosition();
      else if (this.run?.paused) this.onState('paused');
      else this.onState('ready', this.runtimeInfo);
      return;
    }

    if (message.startsWith('info ')) {
      if (!this.run || this.run.paused) return;
      const info = this.parseInfo(message);
      if (info) {
        const previous = this.lines.get(info.multipv);
        if (!previous || info.depth >= previous.depth) {
          this.lines.set(info.multipv, info);
        }
        if (info.multipv === 1) {
          this.onStats({
            position: this.run.currentIndex + 1,
            depth: info.depth,
            ...(info.nodes === undefined ? {} : { nodes: info.nodes }),
            ...(info.nps === undefined ? {} : { nps: info.nps }),
          });
        }
      }
      return;
    }

    if (!message.startsWith('bestmove ')) return;
    this.searching = false;
    if (this.restartAfterStop) {
      this.restartAfterStop = false;
      this.lines.clear();
      if (this.run && !this.run.paused) this.analyzeNextPosition();
      else if (this.run?.paused) this.onState('paused');
      else this.onState('ready', this.runtimeInfo);
      return;
    }

    const activeRun = this.run;
    if (!activeRun || activeRun.paused) {
      this.lines.clear();
      this.onState(activeRun?.paused ? 'paused' : 'ready', this.runtimeInfo);
      return;
    }

    const results = [...this.lines.values()]
      .sort((left, right) => left.multipv - right.multipv)
      .map(({ depth, multipv, scoreType, score, pv }) => ({ depth, multipv, scoreType, score, pv }));
    if (results.length === 0) {
      this.run = null;
      this.onState(
        'error',
        `Stockfish não retornou uma avaliação para a posição ${activeRun.currentIndex + 1}; nenhum resultado foi estimado.`,
      );
      return;
    }
    const position = activeRun.positions[activeRun.currentIndex];
    if (position) {
      cacheAnalysis(position.fen, activeRun.depth, activeRun.multipv, results);
      this.onPosition(activeRun.currentIndex, results);
    }
    activeRun.currentIndex += 1;
    this.onProgress(activeRun.currentIndex, activeRun.positions.length);
    if (activeRun.currentIndex >= activeRun.positions.length) {
      this.run = null;
      this.onState('complete', this.runtimeInfo);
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

  private analyzeNextPosition(): void {
    const activeRun = this.run;
    if (!this.ready || !activeRun || activeRun.paused || this.searching) return;

    while (activeRun.currentIndex < activeRun.positions.length) {
      const position = activeRun.positions[activeRun.currentIndex];
      if (!position) break;
      const cached = getCachedAnalysis(position.fen, activeRun.depth, activeRun.multipv);
      if (!cached) break;
      this.onPosition(activeRun.currentIndex, cached);
      activeRun.currentIndex += 1;
      this.onProgress(activeRun.currentIndex, activeRun.positions.length);
    }

    if (activeRun.currentIndex >= activeRun.positions.length) {
      this.run = null;
      this.onState('complete', `${this.runtimeInfo} · cache`);
      return;
    }

    const position = activeRun.positions[activeRun.currentIndex];
    if (!position) return;
    this.lines.clear();
    this.worker.postMessage(`setoption name MultiPV value ${activeRun.multipv}`);
    this.worker.postMessage(`position fen ${position.fen}`);
    this.searching = true;
    this.onState('analyzing', this.runtimeInfo);
    this.worker.postMessage(`go depth ${activeRun.depth}`);
  }

  start(positions: ReviewPosition[], depth: number, multipv: 1 | 3 = 1): void {
    this.run = { positions, depth, multipv, currentIndex: 0, paused: false };
    this.onProgress(0, positions.length);
    if (this.searching) {
      this.restartAfterStop = true;
      this.worker.postMessage('stop');
      return;
    }
    if (this.ready) this.analyzeNextPosition();
    else this.onState('loading', this.runtimeInfo);
  }

  pause(): void {
    if (!this.run) return;
    this.run.paused = true;
    this.restartAfterStop = false;
    if (this.searching) this.worker.postMessage('stop');
    else this.onState('paused');
  }

  resume(): void {
    if (!this.run) return;
    this.run.paused = false;
    if (this.searching) {
      this.restartAfterStop = true;
      this.worker.postMessage('stop');
    } else if (this.ready) {
      this.analyzeNextPosition();
    }
  }

  stop(): void {
    this.run = null;
    this.restartAfterStop = false;
    if (this.searching) {
      this.worker.postMessage('stop');
    } else {
      this.onState('ready', this.runtimeInfo);
    }
  }

  destroy(): void {
    this.run = null;
    this.worker.terminate();
  }
}

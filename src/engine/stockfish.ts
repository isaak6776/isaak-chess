import { botStrengthForElo, type BotStrengthProfile } from './botStrength.ts';
import {
  choosePersonalityCandidate,
  type PersonalityBotId,
  type PersonalityCandidate,
} from './personalityBots.ts';
import {
  chooseAlienGambitCandidate,
  isAlienAttackPosition,
  type AlienGambitSettings,
} from './alienGambitMaster.ts';

export type EngineState = 'loading' | 'ready' | 'thinking' | 'error';

type EngineListener = (state: EngineState, message?: string) => void;
type BestMoveListener = (move: string) => void;

interface SearchRequest {
  fen: string;
  level: number;
  bot?: {
    id: PersonalityBotId;
    strength: BotStrengthProfile;
  };
  alienMaster?: {
    settings: AlienGambitSettings;
    bookMoves: readonly string[];
    strategyActive: boolean;
  };
}

interface UciCandidate extends PersonalityCandidate {
  depth: number;
  multipv: number;
}

export class StockfishEngine {
  private readonly worker: Worker;
  private readonly onState: EngineListener;
  private readonly onBestMove: BestMoveListener;
  private isReady = false;
  private pendingSearch = false;
  private ignoreCurrentResult = false;
  private queuedSearch: SearchRequest | null = null;
  private currentSearch: SearchRequest | null = null;
  private readonly uciOptions = new Set<string>();
  private readonly candidates = new Map<number, UciCandidate>();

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
    if (message.startsWith('option name ')) {
      const optionName = message.slice('option name '.length).split(/\s+/, 1)[0];
      if (optionName) this.uciOptions.add(optionName);
    } else if (message.startsWith('info ')) {
      if (this.currentSearch?.bot || this.currentSearch?.alienMaster) {
        const candidate = this.parseCandidate(message);
        const previous = candidate ? this.candidates.get(candidate.multipv) : undefined;
        if (candidate && (!previous || candidate.depth >= previous.depth)) {
          this.candidates.set(candidate.multipv, candidate);
        }
      }
    } else if (message === 'uciok') {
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
      const completedSearch = this.currentSearch;
      this.currentSearch = null;
      this.pendingSearch = false;
      const ignoreResult = this.ignoreCurrentResult;
      this.ignoreCurrentResult = false;
      if (this.queuedSearch) {
        const request = this.queuedSearch;
        this.queuedSearch = null;
        this.beginSearch(request);
      } else {
        if (!ignoreResult && move && move !== '(none)') {
          const personalityMove = completedSearch?.bot
            ? this.chooseCandidate(completedSearch, move)
            : null;
          const alienMove = completedSearch?.alienMaster
            ? this.chooseAlienMove(completedSearch, move)
            : null;
          this.onBestMove(personalityMove ?? alienMove ?? move);
        }
        this.candidates.clear();
        this.onState('ready');
      }
    }
  }

  private parseCandidate(message: string): UciCandidate | undefined {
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
    const move = fields[pvIndex + 1];
    if (
      !Number.isInteger(depth) ||
      !Number.isInteger(multipv) ||
      !Number.isFinite(score) ||
      (scoreType !== 'cp' && scoreType !== 'mate') ||
      !move
    ) {
      return undefined;
    }
    return { depth, multipv, scoreType, score, move };
  }

  private chooseCandidate(request: SearchRequest, engineMove: string): string | null {
    if (!request.bot) return null;
    const currentDepth = Math.max(...[...this.candidates.values()].map(({ depth }) => depth));
    if (!Number.isFinite(currentDepth)) return null;
    const currentLines = [...this.candidates.values()].filter(
      (candidate) => candidate.depth >= currentDepth - 1,
    );
    return choosePersonalityCandidate(
      request.fen,
      currentLines,
      request.bot.id,
      request.bot.strength.styleToleranceCp,
      engineMove,
    );
  }

  private chooseAlienMove(request: SearchRequest, engineMove: string): string | null {
    const alien = request.alienMaster;
    if (!alien) return null;
    const currentDepth = Math.max(...[...this.candidates.values()].map(({ depth }) => depth));
    if (!Number.isFinite(currentDepth)) return null;
    const candidates = [...this.candidates.values()].filter(
      (candidate) => candidate.depth >= currentDepth - 1,
    );
    return chooseAlienGambitCandidate(
      request.fen,
      candidates,
      engineMove,
      alien.settings,
      alien.bookMoves,
    );
  }

  private beginSearch(request: SearchRequest): void {
    const { fen, level } = request;
    if (!this.isReady) return;
    this.pendingSearch = true;
    this.currentSearch = request;
    this.candidates.clear();
    this.onState('thinking');
    const supportsLimitStrength = this.uciOptions.has('UCI_LimitStrength');
    const supportsElo = this.uciOptions.has('UCI_Elo');
    const useUciElo = Boolean(
      request.bot?.strength.usesUciElo && supportsLimitStrength && supportsElo,
    );
    if (supportsLimitStrength) {
      this.worker.postMessage(`setoption name UCI_LimitStrength value ${useUciElo}`);
    }
    if (useUciElo && request.bot) {
      this.worker.postMessage(`setoption name UCI_Elo value ${request.bot.strength.elo}`);
    }
    const skillLevel = request.alienMaster
      ? 20
      : request.bot
      ? useUciElo ? 20 : request.bot.strength.fallbackSkillLevel
      : level;
    this.worker.postMessage(`setoption name Skill Level value ${skillLevel}`);
    const alienStrategyActive = Boolean(
      request.alienMaster &&
      request.alienMaster.settings.mode === 'strategic' &&
      request.alienMaster.strategyActive,
    );
    this.worker.postMessage(
      `setoption name MultiPV value ${request.bot ? 3 : alienStrategyActive ? 50 : 1}`,
    );
    this.worker.postMessage(`position fen ${fen}`);
    if (request.alienMaster) {
      this.worker.postMessage(
        `go movetime ${alienStrategyActive || request.alienMaster.settings.mode === 'absolute' ? 5000 : 2500}`,
      );
    } else if (useUciElo && request.bot) {
      this.worker.postMessage(`go movetime ${request.bot.strength.moveTimeMs}`);
    } else if (request.bot) {
      this.worker.postMessage(`go depth ${request.bot.strength.fallbackDepth}`);
    } else if (level === 20) {
      this.worker.postMessage('go movetime 5000');
    } else {
      this.worker.postMessage(`go depth ${Math.min(10 + Math.floor(level / 2), 20)}`);
    }
  }

  search(
    fen: string,
    level: number,
    legalMoves: readonly string[] = [],
    bot?: { id: PersonalityBotId; elo: number },
    alienMaster?: { settings: AlienGambitSettings; bookMoves: readonly string[] },
  ): void {
    if (level === 0 && !bot && !alienMaster) {
      this.queuedSearch = null;
      if (this.pendingSearch) {
        this.ignoreCurrentResult = true;
        this.worker.postMessage('stop');
      }
      const move = legalMoves[Math.floor(Math.random() * legalMoves.length)];
      if (move) this.onBestMove(move);
      return;
    }

    const request: SearchRequest = {
      fen,
      level,
      ...(bot ? { bot: { id: bot.id, strength: botStrengthForElo(bot.elo) } } : {}),
      ...(alienMaster ? {
        alienMaster: {
          ...alienMaster,
          strategyActive: alienMaster.bookMoves.length > 0 || isAlienAttackPosition(fen),
        },
      } : {}),
    };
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

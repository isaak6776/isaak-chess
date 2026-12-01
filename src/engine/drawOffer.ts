import { Chess } from 'chess.js';

export interface DrawEvaluation {
  depth: number;
  scoreType: 'cp' | 'mate';
  score: number;
}

export const DRAW_OFFER_LIMIT = 3;

export class DrawOfferGuard {
  private offersUsed = 0;
  private pendingToken: number | null = null;
  private gameToken = 0;

  begin(): number | null {
    if (this.pendingToken !== null || this.offersUsed >= DRAW_OFFER_LIMIT) return null;
    this.offersUsed += 1;
    this.pendingToken = this.gameToken;
    return this.gameToken;
  }

  isCurrent(token: number): boolean {
    return token === this.gameToken && this.pendingToken === token;
  }

  finish(token: number): void {
    if (this.isCurrent(token)) this.pendingToken = null;
  }

  reset(): void {
    this.gameToken += 1;
    this.offersUsed = 0;
    this.pendingToken = null;
  }

  get used(): number {
    return this.offersUsed;
  }

  get inFlight(): boolean {
    return this.pendingToken !== null;
  }
}

export function evaluateDrawPosition(fen: string): Promise<DrawEvaluation> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(`${import.meta.env.BASE_URL}engine/stockfish-19-lite-single.js`);
    let bestEvaluation: DrawEvaluation | null = null;
    let settled = false;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timeout);
      worker.terminate();
      if (error) reject(error);
      else if (bestEvaluation) resolve(bestEvaluation);
      else reject(new Error('Stockfish não retornou uma avaliação da posição.'));
    };

    const timeout = globalThis.setTimeout(
      () => finish(new Error('A avaliação do empate excedeu o tempo limite.')),
      20000,
    );

    worker.onerror = () => finish(new Error('Não foi possível iniciar o Stockfish para avaliar o empate.'));
    worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data !== 'string') return;
      const message = event.data;
      if (message === 'uciok') {
        worker.postMessage('setoption name MultiPV value 1');
        worker.postMessage('isready');
      } else if (message === 'readyok') {
        worker.postMessage(`position fen ${fen}`);
        worker.postMessage('go depth 14');
      } else if (message.startsWith('info ')) {
        const fields = message.split(/\s+/);
        const depthIndex = fields.indexOf('depth');
        const scoreIndex = fields.indexOf('score');
        if (depthIndex < 0 || scoreIndex < 0) return;
        const depth = Number(fields[depthIndex + 1]);
        const scoreType = fields[scoreIndex + 1];
        const score = Number(fields[scoreIndex + 2]);
        if (
          !Number.isInteger(depth) ||
          !Number.isFinite(score) ||
          (scoreType !== 'cp' && scoreType !== 'mate') ||
          (bestEvaluation && depth < bestEvaluation.depth)
        ) {
          return;
        }
        bestEvaluation = { depth, scoreType, score };
      } else if (message.startsWith('bestmove ')) {
        finish();
      }
    };
    worker.postMessage('uci');
  });
}

function materialValue(piece: string): number {
  return ({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 } as Record<string, number>)[piece] ?? 0;
}

function materialAdvantage(chess: Chess, color: 'w' | 'b'): number {
  return chess.board().flat().reduce((balance, piece) => {
    if (!piece) return balance;
    const value = materialValue(piece.type) * 100;
    return balance + (piece.color === color ? value : -value);
  }, 0);
}

function opponentHasAdvancedPawn(chess: Chess, botColor: 'w' | 'b'): boolean {
  const opponent = botColor === 'w' ? 'b' : 'w';
  return chess.board().some((rank, rowIndex) =>
    rank.some((piece) => {
      if (!piece || piece.type !== 'p' || piece.color !== opponent) return false;
      return opponent === 'w' ? rowIndex <= 1 : rowIndex >= 6;
    }),
  );
}

export function shouldAcceptDrawOffer(
  fen: string,
  botColor: 'w' | 'b',
  evaluation: DrawEvaluation,
  repetitions: number,
  randomValue = Math.random(),
): boolean {
  const chess = new Chess(fen);
  const scoreFromBotPerspective = chess.turn() === botColor
    ? evaluation.score
    : -evaluation.score;
  if (evaluation.scoreType === 'mate') {
    if (scoreFromBotPerspective < 0) return true;
    if (scoreFromBotPerspective > 0) return randomValue < 0.02;
    return false;
  }

  const whiteScore = chess.turn() === 'w' ? evaluation.score : -evaluation.score;
  const botScore = botColor === 'w' ? whiteScore : -whiteScore;
  const material = materialAdvantage(chess, botColor);
  const promotionThreat = opponentHasAdvancedPawn(chess, botColor);

  if (botScore <= -300) return true;
  if (botScore <= -150) return randomValue < 0.9;
  if ((material <= -300 || promotionThreat) && botScore < -50) return randomValue < 0.85;
  if (repetitions >= 3 && Math.abs(botScore) <= 100) return randomValue < 0.8;
  if (botScore < -50) return randomValue < 0.55;
  if (Math.abs(botScore) <= 50) return randomValue < 0.4;
  if (botScore > 200 && material >= 300) return randomValue < 0.01;
  if (botScore > 200) return randomValue < 0.03;
  return randomValue < 0.15;
}

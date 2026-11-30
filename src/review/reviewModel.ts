import { Chess, type Move, type Square } from 'chess.js';
import { parsePgn, type AnalysisMove, movesForLine } from '../analysis/analysisModel.ts';

export type MoveGrade =
  | 'brilliant'
  | 'excellent'
  | 'good'
  | 'great'
  | 'error'
  | 'missed-chance'
  | 'capivarada';

export type GameEndReason = 'checkmate' | 'stalemate' | 'draw' | 'resignation' | 'agreement';

export interface ReviewPosition {
  fen: string;
  turn: 'w' | 'b';
  move?: AnalysisMove;
}

export interface ReviewLine {
  depth: number;
  multipv: number;
  scoreType: 'cp' | 'mate';
  score: number;
  pv: string[];
}

export interface PositionReview {
  index: number;
  fen: string;
  turn: 'w' | 'b';
  move?: AnalysisMove;
  evaluation: ReviewLine | null;
  lines: ReviewLine[];
}

export interface ReviewedMove {
  ply: number;
  move: AnalysisMove;
  before: PositionReview;
  after: PositionReview;
  bestMove: string | null;
  centipawnLoss: number;
  grade: MoveGrade;
  explanation: string;
  isCastle: boolean;
  castleName?: 'Roque Curto (lado do rei)' | 'Roque Longo (lado da dama)';
  missedOpportunity?: string;
  tactical: boolean;
  strategic: boolean;
  decisive: boolean;
}

export interface SavedGame {
  id: string;
  date: string;
  result: string;
  pgn: string;
  status?: 'in-progress' | 'completed';
  playerSide?: 'white' | 'black';
  level?: number;
  termination?: GameEndReason;
}

export const REVIEW_HISTORY_KEY = 'xadrez-base-review-history';

const GRADE_LABELS: Record<MoveGrade, string> = {
  brilliant: 'BRILHANTE',
  excellent: 'EXCELENTE',
  good: 'BOM',
  great: 'ÓTIMO',
  error: 'ERRO',
  'missed-chance': 'CHANCE PERDIDA',
  capivarada: 'CAPIVARADA',
};

const GRADE_ICONS: Record<MoveGrade, string> = {
  brilliant: '✦',
  excellent: '✓',
  good: '✓',
  great: '●',
  error: '⚠',
  'missed-chance': '↗',
  capivarada: '✕',
};

const GRADE_COLORS: Record<MoveGrade, string> = {
  brilliant: '#d2a8ff',
  excellent: '#81b64c',
  good: '#a5cf74',
  great: '#63a6f5',
  error: '#e5c353',
  'missed-chance': '#f29e38',
  capivarada: '#e05a50',
};

export function gradeLabel(grade: MoveGrade): string {
  return GRADE_LABELS[grade];
}

export function gradeIcon(grade: MoveGrade): string {
  return GRADE_ICONS[grade];
}

export function gradeColor(grade: MoveGrade): string {
  return GRADE_COLORS[grade];
}

export function reviewPositions(baseFen: string, moves: AnalysisMove[]): ReviewPosition[] {
  const chess = new Chess(baseFen);
  const positions: ReviewPosition[] = [
    { fen: chess.fen(), turn: chess.turn() },
  ];

  for (const move of moves) {
    const played = chess.move({
      from: move.from,
      to: move.to,
      ...(move.promotion ? { promotion: move.promotion } : {}),
    });
    positions.push({
      fen: chess.fen(),
      turn: chess.turn(),
      move: {
        color: played.color,
        from: played.from,
        to: played.to,
        san: played.san,
        ...(played.promotion ? { promotion: played.promotion } : {}),
      },
    });
  }
  return positions;
}

export function parseReviewPgn(pgn: string): { baseFen: string; moves: AnalysisMove[] } {
  return parsePgn(pgn);
}

export function positionsFromMoves(moves: Move[]): ReviewPosition[] {
  const line = movesForLine(moves);
  const baseFen = moves[0]?.before ?? new Chess().fen();
  return reviewPositions(baseFen, line);
}

export function scoreForWhite(line: ReviewLine | null, turn: 'w' | 'b'): number | null {
  if (!line) return null;
  if (line.scoreType === 'mate') {
    const sideScore = line.score > 0 ? 10000 : -10000;
    return turn === 'w' ? sideScore : -sideScore;
  }
  return turn === 'w' ? line.score : -line.score;
}

function scoreForMover(
  line: ReviewLine | null,
  positionTurn: 'w' | 'b',
  mover: 'w' | 'b',
): number | null {
  if (!line) return null;
  if (line.scoreType === 'mate') {
    const sideToMoveScore = line.score > 0 ? 10000 : -10000;
    const whiteScore = positionTurn === 'w' ? sideToMoveScore : -sideToMoveScore;
    return mover === 'w' ? whiteScore : -whiteScore;
  }
  const whiteScore = positionTurn === 'w' ? line.score : -line.score;
  return mover === 'w' ? whiteScore : -whiteScore;
}

function scoreAfterForMover(
  line: ReviewLine | null,
  positionTurn: 'w' | 'b',
  mover: 'w' | 'b',
): number | null {
  return scoreForMover(line, positionTurn, mover);
}

function classifyMove(
  before: PositionReview,
  after: PositionReview,
  move: AnalysisMove,
  isOnlyMove: boolean,
  isTopThree: boolean,
  isBestMove: boolean,
): { grade: MoveGrade; centipawnLoss: number } {
  if (move.san.includes('#')) return { grade: 'excellent', centipawnLoss: 0 };
  const beforeScore = scoreForMover(before.evaluation, before.turn, move.color);
  const afterScore = scoreAfterForMover(after.evaluation, after.turn, move.color);
  if (beforeScore === null || afterScore === null) {
    return { grade: 'great', centipawnLoss: 0 };
  }

  const centipawnLoss = Math.max(0, Math.round(beforeScore - afterScore));
  if (after.evaluation?.scoreType === 'mate' && afterScore < 0) {
    return {
      grade: beforeScore >= 150 ? 'missed-chance' : 'capivarada',
      centipawnLoss: Math.max(centipawnLoss, 1000),
    };
  }
  if (isBestMove && centipawnLoss <= 10) return { grade: 'excellent', centipawnLoss };
  if (isOnlyMove && centipawnLoss <= 20) return { grade: 'excellent', centipawnLoss };
  if (isTopThree && centipawnLoss <= 30) return { grade: 'good', centipawnLoss };
  if (centipawnLoss <= 80) return { grade: 'great', centipawnLoss };
  if (beforeScore >= 150 && afterScore <= 100 && centipawnLoss < 200) {
    return { grade: 'missed-chance', centipawnLoss };
  }
  if (centipawnLoss <= 200) return { grade: 'error', centipawnLoss };
  return { grade: 'capivarada', centipawnLoss };
}

function materialValue(piece: string): number {
  return ({ p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 } as Record<string, number>)[piece] ?? 0;
}

function isSacrifice(baseFen: string, moves: AnalysisMove[], ply: number): boolean {
  const position = new Chess(baseFen);
  for (const move of moves.slice(0, ply - 1)) {
    position.move({
      from: move.from,
      to: move.to,
      ...(move.promotion ? { promotion: move.promotion } : {}),
    });
  }
  const move = moves[ply - 1];
  if (!move) return false;
  const movingPiece = position.get(move.from as Square);
  if (!movingPiece || materialValue(movingPiece.type) < 3) return false;
  const capture = position.moves({ square: move.from as Square, verbose: true })
    .find((candidate) => candidate.to === move.to);
  if (!capture || capture.captured) return false;

  const after = new Chess(position.fen());
  try {
    after.move({
      from: move.from,
      to: move.to,
      ...(move.promotion ? { promotion: move.promotion } : {}),
    });
  } catch {
    return false;
  }
  return after.isCheck() || after.moves({ verbose: true }).some(
    (candidate) => candidate.to === move.to && candidate.captured,
  );
}

function moveExplanation(
  move: AnalysisMove,
  grade: MoveGrade,
  centipawnLoss: number,
  bestMove: string | null,
): string {
  if (grade === 'brilliant') {
    return 'Sacrifício tático encontrado pelo Stockfish que mantém a melhor avaliação da posição.';
  }
  if (grade === 'missed-chance') {
    return `Este lance deixou escapar uma posição vencedora e perde aproximadamente ${(centipawnLoss / 100).toFixed(1)} pontos; a melhor continuação era ${bestMove ?? 'a linha principal'}.`;
  }
  if (grade === 'error' || grade === 'capivarada') {
    return `Este lance perde aproximadamente ${(centipawnLoss / 100).toFixed(1)} pontos de avaliação em comparação com a melhor continuação${bestMove ? `, ${bestMove}` : ''}.`;
  }
  if (grade === 'excellent' && bestMove === move.from + move.to + (move.promotion ?? '')) {
    return 'Este foi o único lance que mantinha a vantagem.';
  }
  if (bestMove && bestMove !== move.from + move.to + (move.promotion ?? '')) {
    return `A melhor continuação era ${bestMove}; o lance jogado preserva a posição.`;
  }
  return 'Este lance mantém a avaliação da posição.';
}

export function classifyReviewedMoves(
  baseFen: string,
  moves: AnalysisMove[],
  positions: PositionReview[],
): ReviewedMove[] {
  return moves.map((move, index) => {
    const before = positions[index];
    const after = positions[index + 1];
    const lines = before?.lines ?? [];
    const bestLine = lines.find((line) => line.multipv === 1) ?? before?.evaluation ?? null;
    const bestMove = bestLine?.pv[0] ?? null;
    const legalMoveCount = new Chess(before?.fen ?? baseFen).moves().length;
    const onlyMove = legalMoveCount === 1;
    const bestMatch = bestMove === move.from + move.to + (move.promotion ?? '');
    const moveUci = move.from + move.to + (move.promotion ?? '');
    const topThree = lines.some((line) => line.pv[0] === moveUci);
    const classification = classifyMove(before, after, move, onlyMove, topThree, bestMatch);
    const brilliant =
      bestMatch &&
      classification.centipawnLoss <= 20 &&
      isSacrifice(baseFen, moves, index + 1);
    const grade = brilliant ? 'brilliant' : classification.grade;
    const isCastle = move.san === 'O-O' || move.san === 'O-O-O';
    const bestSan = bestLine?.pv[0]
      ? bestSanForPosition(before?.fen ?? baseFen, bestLine.pv[0])
      : null;
    const previousScore = scoreForWhite(before?.evaluation ?? null, before?.turn ?? 'w');
    const nextScore = scoreForWhite(after?.evaluation ?? null, after?.turn ?? 'w');
    const decisive =
      previousScore !== null &&
      nextScore !== null &&
      Math.abs(previousScore - nextScore) >= 300;
    const isMistake = ['error', 'capivarada', 'missed-chance'].includes(grade);
    const tactical =
      isMistake &&
      (move.san.includes('x') ||
        move.san.includes('+') ||
        move.san.includes('#') ||
        Boolean(bestSan?.includes('x') || bestSan?.includes('+') || bestSan?.includes('#')));
    const strategic = isMistake && !tactical;
    const opportunity =
      bestSan && !bestMatch && grade === 'missed-chance' && previousScore !== null &&
      ((move.color === 'w' && previousScore >= 150) || (move.color === 'b' && previousScore <= -150))
        ? `Você poderia obter vantagem significativa com o lance ${bestSan}.`
        : undefined;

    return {
      ply: index + 1,
      move,
      before,
      after,
      bestMove: bestSan,
      centipawnLoss: classification.centipawnLoss,
      grade,
      explanation: moveExplanation(move, grade, classification.centipawnLoss, bestSan),
      isCastle,
      ...(isCastle
        ? { castleName: move.san === 'O-O' ? 'Roque Curto (lado do rei)' : 'Roque Longo (lado da dama)' }
        : {}),
      ...(opportunity ? { missedOpportunity: opportunity } : {}),
      tactical,
      strategic,
      decisive,
    };
  });
}

function bestSanForPosition(fen: string, uci: string): string | null {
  if (uci.length < 4) return null;
  try {
    return new Chess(fen).move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci[4] ? { promotion: uci[4] } : {}),
    }).san;
  } catch {
    return null;
  }
}

export function accuracyScore(moves: ReviewedMove[], color: 'w' | 'b'): number | null {
  const playerMoves = moves.filter((review) => review.move.color === color);
  if (!playerMoves.length) return null;
  const averageLoss = playerMoves.reduce((sum, review) => sum + review.centipawnLoss, 0) /
    playerMoves.length;
  const accuracy = 103.1668 * Math.exp(-0.04354 * (averageLoss / 100)) - 3.1669;
  return Math.round(Math.max(0, Math.min(99.9, accuracy)) * 10) / 10;
}

export function accuracyQuality(accuracy: number | null): string {
  if (accuracy === null) return 'Sem lances para estimar';
  if (accuracy >= 95) return 'Muito alta (estimada)';
  if (accuracy >= 90) return 'Excelente';
  if (accuracy >= 80) return 'Muito Boa';
  if (accuracy >= 70) return 'Boa';
  if (accuracy >= 60) return 'Regular';
  return 'Necessita Melhoria';
}

export function countGrades(moves: ReviewedMove[]): Record<MoveGrade, number> {
  const counts = Object.fromEntries(
    (Object.keys(GRADE_LABELS) as MoveGrade[]).map((grade) => [grade, 0]),
  ) as Record<MoveGrade, number>;
  for (const move of moves) counts[move.grade] += 1;
  return counts;
}

function persistGameHistory(games: SavedGame[]): SavedGame[] {
  window.localStorage.setItem(REVIEW_HISTORY_KEY, JSON.stringify(games));
  return games;
}

export function saveInProgressGame(
  pgn: string,
  playerSide: 'white' | 'black',
  level: number,
): SavedGame[] {
  const existing = loadGameHistory();
  const activeGame = existing.find((item) => item.status === 'in-progress');
  const game: SavedGame = {
    id: activeGame?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    date: activeGame?.date ?? new Date().toISOString(),
    result: '*',
    pgn,
    status: 'in-progress',
    playerSide,
    level,
  };
  return persistGameHistory([
    game,
    ...existing.filter((item) => item.id !== game.id && item.status !== 'in-progress'),
  ].slice(0, 20));
}

export function saveCompletedGame(
  pgn: string,
  result: string,
  termination?: GameEndReason,
): SavedGame[] {
  const existing = loadGameHistory();
  const activeGame = existing.find((item) => item.status === 'in-progress');
  const game: SavedGame = {
    id: activeGame?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    date: activeGame?.date ?? new Date().toISOString(),
    result,
    pgn,
    status: 'completed',
    ...(activeGame?.playerSide ? { playerSide: activeGame.playerSide } : {}),
    ...(typeof activeGame?.level === 'number' ? { level: activeGame.level } : {}),
    ...(termination ? { termination } : {}),
  };
  return persistGameHistory([
    game,
    ...existing.filter(
      (item) => item.id !== game.id && item.pgn !== pgn && item.status !== 'in-progress',
    ),
  ].slice(0, 20));
}

export function loadGameHistory(): SavedGame[] {
  try {
    const raw = window.localStorage.getItem(REVIEW_HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item): SavedGame[] => {
      if (
        typeof item !== 'object' ||
        item === null ||
        !('id' in item) ||
        typeof item.id !== 'string' ||
        !('pgn' in item) ||
        typeof item.pgn !== 'string' ||
        !('date' in item) ||
        typeof item.date !== 'string'
      ) {
        return [];
      }
      const status = 'status' in item && item.status === 'in-progress'
        ? 'in-progress'
        : 'completed';
      return [{
        id: item.id,
        date: item.date,
        pgn: item.pgn,
        result: 'result' in item && typeof item.result === 'string' ? item.result : '*',
        status,
        ...('playerSide' in item &&
          (item.playerSide === 'white' || item.playerSide === 'black')
          ? { playerSide: item.playerSide }
          : {}),
        ...('level' in item &&
          typeof item.level === 'number' &&
          Number.isInteger(item.level) &&
          item.level >= 0 &&
          item.level <= 20
          ? { level: item.level }
          : {}),
        ...('termination' in item &&
          (item.termination === 'checkmate' ||
            item.termination === 'stalemate' ||
            item.termination === 'draw' ||
            item.termination === 'resignation' ||
            item.termination === 'agreement')
          ? { termination: item.termination }
          : {}),
      }];
    });
  } catch {
    return [];
  }
}

export function loadActiveGame(): SavedGame | null {
  return loadGameHistory().find((item) => item.status === 'in-progress') ?? null;
}

export function loadCompletedGames(): SavedGame[] {
  return loadGameHistory().filter((item) => item.status === 'completed');
}

export function importReviewPgn(pgn: string): { baseFen: string; moves: AnalysisMove[] } {
  return parseReviewPgn(pgn);
}

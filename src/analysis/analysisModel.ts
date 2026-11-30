import { Chess, DEFAULT_POSITION, validateFen, type Move } from 'chess.js';

export interface AnalysisMove {
  color: 'w' | 'b';
  from: string;
  to: string;
  san: string;
  promotion?: string;
}

export interface ImportedGame {
  baseFen: string;
  moves: AnalysisMove[];
}

export function movesForLine(moves: Move[]): AnalysisMove[] {
  return moves.map((move) => ({
    color: move.color,
    from: move.from,
    to: move.to,
    san: move.san,
    ...(move.promotion ? { promotion: move.promotion } : {}),
  }));
}

export function parseFen(input: string): string {
  const fen = input.trim();
  if (!fen) throw new Error('Cole uma posição FEN para importar.');
  const validation = validateFen(fen);
  if (!validation.ok) {
    throw new Error(`FEN inválido: ${validation.error ?? 'verifique a posição e os campos.'}`);
  }
  try {
    return new Chess(fen).fen();
  } catch {
    throw new Error('FEN inválido: a posição não pode ser carregada.');
  }
}

export function parsePgn(input: string): ImportedGame {
  if (!input.trim()) throw new Error('Cole um PGN para importar.');
  const chess = new Chess();
  try {
    chess.loadPgn(input);
  } catch {
    throw new Error('PGN inválido: confira a notação e tente novamente.');
  }

  const history = chess.history({ verbose: true });
  return {
    baseFen: history[0]?.before ?? chess.fen(),
    moves: movesForLine(history),
  };
}

export function positionAt(
  baseFen: string,
  moves: AnalysisMove[],
  ply: number,
): Chess {
  const chess = new Chess(baseFen);
  for (const move of moves.slice(0, ply)) {
    chess.move({
      from: move.from,
      to: move.to,
      ...(move.promotion ? { promotion: move.promotion } : {}),
    });
  }
  return chess;
}

export function exportPgn(baseFen: string, moves: AnalysisMove[]): string {
  const chess = new Chess(baseFen);
  if (baseFen !== DEFAULT_POSITION) {
    chess.setHeader('SetUp', '1');
    chess.setHeader('FEN', baseFen);
  }
  for (const move of moves) {
    chess.move({
      from: move.from,
      to: move.to,
      ...(move.promotion ? { promotion: move.promotion } : {}),
    });
  }
  return chess.pgn();
}

export function fenWithTurn(fen: string, turn: 'w' | 'b'): string {
  const fields = fen.split(' ');
  fields[1] = turn;
  fields[2] = '-';
  fields[3] = '-';
  fields[4] = '0';
  fields[5] = '1';
  return fields.join(' ');
}

export function uciMovesToSan(fen: string, pv: string[]): AnalysisMove[] {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return [];
  }
  const moves: AnalysisMove[] = [];

  for (const uci of pv) {
    if (uci.length < 4) break;
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {}),
      });
      moves.push({
        color: move.color,
        from: move.from,
        to: move.to,
        san: move.san,
        ...(move.promotion ? { promotion: move.promotion } : {}),
      });
    } catch {
      break;
    }
  }
  return moves;
}

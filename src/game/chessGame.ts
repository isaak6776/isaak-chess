import { Chess, type Color, type Move, type Square } from 'chess.js';

export type GameStatus =
  | 'playing'
  | 'check'
  | 'checkmate'
  | 'stalemate'
  | 'draw';

export type MoveResult =
  | { ok: true; move: Move }
  | { ok: false };

export class ChessGame {
  private readonly chess = new Chess();

  get fen(): string {
    return this.chess.fen();
  }

  get turn(): Color {
    return this.chess.turn();
  }

  get status(): GameStatus {
    if (this.chess.isCheckmate()) return 'checkmate';
    if (this.chess.isStalemate()) return 'stalemate';
    if (this.chess.isDraw()) return 'draw';
    if (this.chess.isCheck()) return 'check';
    return 'playing';
  }

  get isGameOver(): boolean {
    return this.chess.isGameOver();
  }

  get lastMove(): Move | undefined {
    const history = this.chess.history({ verbose: true });
    return history.at(-1);
  }

  get legalMoves(): Move[] {
    return this.chess.moves({ verbose: true });
  }

  getLegalDestinations(): Map<Square, Square[]> {
    const destinations = new Map<Square, Square[]>();

    for (const move of this.legalMoves) {
      const current = destinations.get(move.from) ?? [];
      if (!current.includes(move.to)) current.push(move.to);
      destinations.set(move.from, current);
    }

    return destinations;
  }

  getPieceColor(square: string): Color | undefined {
    try {
      return this.chess.get(square as Square)?.color;
    } catch {
      return undefined;
    }
  }

  getPiece(square: string) {
    try {
      return this.chess.get(square as Square);
    } catch {
      return undefined;
    }
  }

  setPiece(square: string, type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k', color: Color): void {
    this.chess.put({ type, color }, square as Square);
  }

  removePiece(square: string): void {
    this.chess.remove(square as Square);
  }

  clearPosition(): void {
    this.chess.clear();
  }

  setNextTurn(turn: Color): void {
    const fenParts = this.chess.fen().split(' ');
    fenParts[1] = turn;
    fenParts[2] = '-';
    fenParts[3] = '-';
    fenParts[4] = '0';
    fenParts[5] = '1';
    this.chess.load(fenParts.join(' '), { skipValidation: true });
  }

  play(from: string, to: string, promotion = 'q'): MoveResult {
    try {
      const move = this.chess.move({ from, to, promotion });
      return { ok: true, move };
    } catch {
      return { ok: false };
    }
  }

  reset(): void {
    this.chess.reset();
  }

  getSanHistory(): string[] {
    return this.chess.history();
  }

  getVerboseHistory(): Move[] {
    return this.chess.history({ verbose: true });
  }
}

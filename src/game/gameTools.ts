import { Chess, type Move } from 'chess.js';

export interface LocalTimeControl {
  id: 'untimed' | 'blitz-5' | 'rapid-10';
  label: string;
  baseSeconds: number;
  incrementSeconds: number;
}

export const LOCAL_TIME_CONTROLS: readonly LocalTimeControl[] = [
  { id: 'untimed', label: 'Sem relógio', baseSeconds: 0, incrementSeconds: 0 },
  { id: 'blitz-5', label: 'Blitz · 5+0', baseSeconds: 300, incrementSeconds: 0 },
  { id: 'rapid-10', label: 'Rápida · 10+5', baseSeconds: 600, incrementSeconds: 5 },
];

export function formatClock(milliseconds: number): string {
  const safeMs = Math.max(0, milliseconds);
  const totalSeconds = safeMs < 20_000
    ? Math.floor(safeMs / 1000)
    : Math.ceil(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safeMs % 1000) / 100);
  return totalSeconds < 20
    ? `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

const OPENINGS: ReadonlyArray<{ name: string; moves: readonly string[] }> = [
  { name: 'Defesa Caro-Kann · linha Alien Gambit fornecida', moves: ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Ng5', 'h6', 'Nxf7', 'Kxf7'] },
  { name: 'Defesa Caro-Kann', moves: ['e4', 'c6'] },
  { name: 'Defesa Siciliana', moves: ['e4', 'c5'] },
  { name: 'Defesa Francesa', moves: ['e4', 'e6'] },
  { name: 'Abertura Ruy Lopez', moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] },
  { name: 'Gambito da Dama', moves: ['d4', 'd5', 'c4'] },
  { name: 'Defesa Índia do Rei', moves: ['d4', 'Nf6', 'c4', 'g6'] },
  { name: 'Abertura do Peão do Rei', moves: ['e4'] },
  { name: 'Abertura do Peão da Dama', moves: ['d4'] },
];

export function identifyOpening(sanMoves: readonly string[]): string | null {
  const normalized = sanMoves.map((san) => san.replace(/[+#?!]+$/g, ''));
  const opening = OPENINGS
    .filter(({ moves }) =>
      moves.length <= normalized.length &&
      moves.every((move, index) => normalized[index] === move),
    )
    .sort((left, right) => right.moves.length - left.moves.length)[0];
  return opening?.name ?? null;
}

export interface CapturedMaterial {
  white: string[];
  black: string[];
}

const PIECE_GLYPHS: Readonly<Record<string, { white: string; black: string }>> = {
  p: { white: '♙', black: '♟' },
  n: { white: '♘', black: '♞' },
  b: { white: '♗', black: '♝' },
  r: { white: '♖', black: '♜' },
  q: { white: '♕', black: '♛' },
};

export function capturedMaterial(history: readonly Move[]): CapturedMaterial {
  const captured: CapturedMaterial = { white: [], black: [] };
  for (const move of history) {
    if (!move.captured) continue;
    const owner = move.color === 'w' ? 'white' : 'black';
    const glyphs = PIECE_GLYPHS[move.captured];
    const capturedColor = move.color === 'w' ? 'black' : 'white';
    if (glyphs) captured[owner].push(glyphs[capturedColor]);
  }
  return captured;
}

export interface MatePuzzle {
  id: string;
  fen: string;
}

export const MATE_IN_ONE_PUZZLES: readonly MatePuzzle[] = [
  { id: 'queen-corner', fen: '7k/8/5KQ1/8/8/8/8/8 w - - 0 1' },
  { id: 'rook-corner', fen: 'k7/8/2K5/8/8/8/8/R7 w - - 0 1' },
  { id: 'queen-net', fen: '7k/8/6K1/6Q1/8/8/8/8 w - - 0 1' },
];

export function isMateInOnePuzzle(fen: string): boolean {
  try {
    const chess = new Chess(fen);
    if (chess.isGameOver()) return false;
    return chess.moves({ verbose: true }).some((move) => {
      const position = new Chess(fen);
      position.move({ from: move.from, to: move.to, promotion: move.promotion });
      return position.isCheckmate();
    });
  } catch {
    return false;
  }
}

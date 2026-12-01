import { Chess, type Square } from 'chess.js';

export type PersonalityBotId =
  | 'pawnbot'
  | 'knightx'
  | 'bishopmind'
  | 'rookmaster'
  | 'queenai'
  | 'king-zero';

export interface PersonalityBot {
  id: PersonalityBotId;
  name: string;
  elo: number;
  description: string;
  personality: string;
  avatar: string;
  style: 'beginner' | 'aggressive' | 'positional' | 'strategic' | 'tactical' | 'master';
}

export const PERSONALITY_BOTS: PersonalityBot[] = [
  {
    id: 'pawnbot',
    name: 'PawnBot',
    elo: 400,
    description: 'Está aprendendo os fundamentos.',
    personality: 'Iniciante',
    avatar: '♟',
    style: 'beginner',
  },
  {
    id: 'knightx',
    name: 'KnightX',
    elo: 800,
    description: 'Gosta de atacar rapidamente.',
    personality: 'Agressivo',
    avatar: '♞',
    style: 'aggressive',
  },
  {
    id: 'bishopmind',
    name: 'BishopMind',
    elo: 1200,
    description: 'Desenvolvimento sólido.',
    personality: 'Posicional',
    avatar: '♝',
    style: 'positional',
  },
  {
    id: 'rookmaster',
    name: 'RookMaster',
    elo: 1600,
    description: 'Paciente e estratégico.',
    personality: 'Estratégico',
    avatar: '♜',
    style: 'strategic',
  },
  {
    id: 'queenai',
    name: 'QueenAI',
    elo: 2000,
    description: 'Extremamente tática.',
    personality: 'Tática',
    avatar: '♛',
    style: 'tactical',
  },
  {
    id: 'king-zero',
    name: 'King Zero',
    elo: 2300,
    description: 'Um mestre virtual implacável.',
    personality: 'Mestre',
    avatar: '♚',
    style: 'master',
  },
];

const PIECE_VALUES: Record<string, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

function materialBalance(chess: Chess, color: 'w' | 'b'): number {
  return chess.board().flat().reduce((sum, piece) => {
    if (!piece) return sum;
    const value = PIECE_VALUES[piece.type] ?? 0;
    return sum + (piece.color === color ? value : -value);
  }, 0);
}

function centerControl(chess: Chess, color: 'w' | 'b'): number {
  const center: Square[] = ['d4', 'e4', 'd5', 'e5'];
  return center.reduce((score, square) => {
    const piece = chess.get(square);
    if (!piece) return score;
    return score + (piece.color === color ? 13 : -13);
  }, 0);
}

function deterministicNoise(fen: string, move: string, spread: number): number {
  let hash = 2166136261;
  for (const character of `${fen}:${move}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return (Math.abs(hash >>> 0) % (spread * 2 + 1)) - spread;
}

function nextMoveCaptureThreat(chess: Chess): number {
  const opponentMoves = chess.moves({ verbose: true });
  let largestThreat = 0;
  for (const move of opponentMoves) {
    if (move.captured) {
      largestThreat = Math.max(largestThreat, PIECE_VALUES[move.captured] ?? 0);
    }
  }
  return largestThreat;
}

function scoreMove(
  fen: string,
  uci: string,
  style: PersonalityBot['style'],
): number {
  const before = new Chess(fen);
  const mover = before.turn();
  const piece = before.get(uci.slice(0, 2) as Square);
  if (!piece) return Number.NEGATIVE_INFINITY;
  const next = new Chess(fen);
  let move;
  try {
    move = next.move({
      from: uci.slice(0, 2) as Square,
      to: uci.slice(2, 4) as Square,
      ...(uci[4] ? { promotion: uci[4] as 'q' | 'r' | 'b' | 'n' } : {}),
    });
  } catch {
    return Number.NEGATIVE_INFINITY;
  }

  const material = materialBalance(next, mover) - materialBalance(before, mover);
  const center = centerControl(next, mover) - centerControl(before, mover);
  const givesCheck = next.isCheck();
  const promotes = move.isPromotion();
  const capture = move.captured ? PIECE_VALUES[move.captured] ?? 0 : 0;
  const development = (piece.type === 'n' || piece.type === 'b') &&
    (move.from[1] === (mover === 'w' ? '1' : '8')) ? 24 : 0;
  const castle = move.isKingsideCastle() || move.isQueensideCastle();
  const threat = next.isCheck() ? 0 : nextMoveCaptureThreat(next);
  const noise = style === 'beginner' ? deterministicNoise(fen, uci, 210) : 0;

  switch (style) {
    case 'beginner':
      return material + center * 0.2 + noise;
    case 'aggressive':
      return material + capture * 0.35 + (givesCheck ? 120 : 0) +
        (promotes ? 160 : 0) + center * 0.35 - threat * 0.2;
    case 'positional':
      return material + center * 1.8 + development + (castle ? 35 : 0) +
        (givesCheck ? 8 : 0) - threat * 0.55;
    case 'strategic':
      return material + center + development * 0.7 + (castle ? 65 : 0) +
        (promotes ? 200 : 0) - threat * 0.8;
    case 'tactical':
      return material + capture * 0.8 + (givesCheck ? 105 : 0) +
        (promotes ? 210 : 0) - threat * 0.35;
    case 'master':
      return material + center * 0.65 + capture * 0.15 + development * 0.5 +
        (castle ? 30 : 0) + (givesCheck ? 35 : 0) + (promotes ? 180 : 0) -
        threat * 0.7;
  }
}

export function choosePersonalityMove(
  fen: string,
  legalMoves: readonly string[],
  botId: PersonalityBotId,
): string | null {
  if (legalMoves.length === 0) return null;
  const bot = PERSONALITY_BOTS.find((item) => item.id === botId);
  if (!bot) throw new Error(`Personalidade de bot desconhecida: ${botId}`);
  const scored = legalMoves.map((move) => ({
    move,
    score: scoreMove(fen, move, bot.style),
  })).sort((left, right) => right.score - left.score || left.move.localeCompare(right.move));
  if (bot.style === 'beginner') {
    const candidates = scored.slice(0, Math.min(7, scored.length));
    const index = deterministicNoise(fen, bot.id, candidates.length - 1);
    return candidates[Math.abs(index)]?.move ?? scored[0]?.move ?? null;
  }
  return scored[0]?.move ?? null;
}

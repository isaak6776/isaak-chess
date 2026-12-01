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

export interface PersonalityCandidate {
  move: string;
  scoreType: 'cp' | 'mate';
  score: number;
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
  const occupancy = center.reduce((score, square) => {
    const piece = chess.get(square);
    if (!piece) return score;
    return score + (piece.color === color ? 13 : -13);
  }, 0);
  const pressure = center.reduce((score, square) => {
    let friendly = 0;
    let enemy = 0;
    for (let rank = 1; rank <= 8; rank += 1) {
      for (const file of FILES) {
        const from = `${file}${rank}` as Square;
        const piece = chess.get(from);
        if (!piece || from === square || !pieceAttacksSquare(chess, from, square, piece.type, piece.color)) {
          continue;
        }
        if (piece.color === color) friendly += 1;
        else enemy += 1;
      }
    }
    return score + friendly - enemy;
  }, 0);
  return occupancy + pressure * 3;
}

function deterministicNoise(fen: string, move: string, spread: number): number {
  let hash = 2166136261;
  for (const character of `${fen}:${move}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return (Math.abs(hash >>> 0) % (spread * 2 + 1)) - spread;
}

const FILES = 'abcdefgh';

function squareCoordinates(square: Square): [number, number] {
  return [FILES.indexOf(square[0] ?? ''), Number(square[1])];
}

function centralActivity(from: Square, to: Square): number {
  const centrality = (square: Square) => {
    const [file, rank] = squareCoordinates(square);
    return 7 - Math.abs(file - 3.5) - Math.abs(rank - 4.5);
  };
  return centrality(to) - centrality(from);
}

function pieceAttacksSquare(
  chess: Chess,
  from: Square,
  to: Square,
  pieceType: string,
  color: 'w' | 'b',
): boolean {
  const [fromFile, fromRank] = squareCoordinates(from);
  const [toFile, toRank] = squareCoordinates(to);
  const fileDelta = toFile - fromFile;
  const rankDelta = toRank - fromRank;
  const absFile = Math.abs(fileDelta);
  const absRank = Math.abs(rankDelta);

  if (pieceType === 'p') {
    return absFile === 1 && rankDelta === (color === 'w' ? 1 : -1);
  }
  if (pieceType === 'n') return (absFile === 1 && absRank === 2) || (absFile === 2 && absRank === 1);
  if (pieceType === 'k') return Math.max(absFile, absRank) === 1;

  const diagonal = absFile === absRank && absFile > 0;
  const straight = (fileDelta === 0) !== (rankDelta === 0);
  if (
    (pieceType === 'b' && !diagonal) ||
    (pieceType === 'r' && !straight) ||
    (pieceType === 'q' && !diagonal && !straight)
  ) {
    return false;
  }

  const fileStep = Math.sign(fileDelta);
  const rankStep = Math.sign(rankDelta);
  let file = fromFile + fileStep;
  let rank = fromRank + rankStep;
  while (file !== toFile || rank !== toRank) {
    if (chess.get(`${FILES[file]}${rank}` as Square)) return false;
    file += fileStep;
    rank += rankStep;
  }
  return true;
}

function attackedMaterial(chess: Chess, attacker: 'w' | 'b'): { value: number; forks: number } {
  const enemy = attacker === 'w' ? 'b' : 'w';
  const attacked = new Map<Square, number>();
  const targetsByPiece: number[] = [];

  for (let rank = 1; rank <= 8; rank += 1) {
    for (const file of FILES) {
      const from = `${file}${rank}` as Square;
      const piece = chess.get(from);
      if (!piece || piece.color !== attacker) continue;

      let valuableTargets = 0;
      for (let targetRank = 1; targetRank <= 8; targetRank += 1) {
        for (const targetFile of FILES) {
          const to = `${targetFile}${targetRank}` as Square;
          const target = chess.get(to);
          if (!target || target.color !== enemy || !pieceAttacksSquare(chess, from, to, piece.type, attacker)) {
            continue;
          }
          const value = target.type === 'k' ? 2000 : PIECE_VALUES[target.type] ?? 0;
          attacked.set(to, Math.max(attacked.get(to) ?? 0, value));
          if (value >= PIECE_VALUES.n) valuableTargets += 1;
        }
      }
      targetsByPiece.push(valuableTargets);
    }
  }

  return {
    value: [...attacked.values()].reduce((sum, value) => sum + value, 0),
    forks: targetsByPiece.reduce((sum, targets) => sum + Math.max(0, targets - 1), 0),
  };
}

function nextMoveCaptureThreat(chess: Chess, movedTo: Square): number {
  let largestThreat = 0;
  for (const move of chess.moves({ verbose: true })) {
    if (move.to !== movedTo || !move.captured) continue;
    const attacker = chess.get(move.from);
    const victimValue = PIECE_VALUES[move.captured] ?? 0;
    const attackerValue = attacker ? PIECE_VALUES[attacker.type] ?? 0 : 0;
    largestThreat = Math.max(largestThreat, victimValue - attackerValue);
  }
  return largestThreat;
}

function kingShield(chess: Chess, color: 'w' | 'b'): number {
  let kingSquare: Square | undefined;
  const pawns: Square[] = [];
  for (let rank = 1; rank <= 8; rank += 1) {
    for (const file of FILES) {
      const square = `${file}${rank}` as Square;
      const piece = chess.get(square);
      if (piece?.color !== color) continue;
      if (piece.type === 'k') kingSquare = square;
      if (piece.type === 'p') pawns.push(square);
    }
  }
  if (!kingSquare) return 0;

  const [kingFile, kingRank] = squareCoordinates(kingSquare);
  const direction = color === 'w' ? 1 : -1;
  return pawns.reduce((score, square) => {
    const [file, rank] = squareCoordinates(square);
    const forwardDistance = (rank - kingRank) * direction;
    return Math.abs(file - kingFile) <= 1 && forwardDistance >= 1 && forwardDistance <= 2
      ? score + 1
      : score;
  }, 0);
}

function kingApproach(before: Chess, mover: 'w' | 'b', from: Square, to: Square): number {
  const enemy = mover === 'w' ? 'b' : 'w';
  let kingSquare: Square | undefined;
  for (let rank = 1; rank <= 8; rank += 1) {
    for (const file of FILES) {
      const square = `${file}${rank}` as Square;
      const piece = before.get(square);
      if (piece?.color === enemy && piece.type === 'k') kingSquare = square;
    }
  }
  if (!kingSquare) return 0;
  const [kingFile, kingRank] = squareCoordinates(kingSquare);
  const [fromFile, fromRank] = squareCoordinates(from);
  const [toFile, toRank] = squareCoordinates(to);
  const distanceBefore = Math.max(Math.abs(fromFile - kingFile), Math.abs(fromRank - kingRank));
  const distanceAfter = Math.max(Math.abs(toFile - kingFile), Math.abs(toRank - kingRank));
  return distanceBefore - distanceAfter;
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
  const centerActivity = centralActivity(move.from, move.to);
  const castle = move.isKingsideCastle() || move.isQueensideCastle();
  const threat = nextMoveCaptureThreat(next, move.to);
  const beforeAttacks = attackedMaterial(before, mover);
  const afterAttacks = attackedMaterial(next, mover);
  const attackDelta = afterAttacks.value - beforeAttacks.value;
  const forkDelta = afterAttacks.forks - beforeAttacks.forks;
  const shieldDelta = kingShield(next, mover) - kingShield(before, mover);
  const approach = kingApproach(before, mover, move.from, move.to);
  const materialLead = materialBalance(before, mover);
  const noise = style === 'beginner' ? deterministicNoise(fen, uci, 210) : 0;

  switch (style) {
    case 'beginner':
      return material * 0.45 + center * 0.35 + development * 0.2 + noise;
    case 'aggressive':
      return material + capture * 0.3 + (givesCheck ? 190 : 0) +
        attackDelta * 0.2 + forkDelta * 55 + approach * 16 +
        (promotes ? 200 : 0) - threat * 0.2;
    case 'positional':
      return material + center * 2 + centerActivity * 16 + development * 1.2 + (castle ? 55 : 0) +
        attackDelta * 0.18 + shieldDelta * 28 - threat * 1.1;
    case 'strategic':
      return material + center * 0.8 + centerActivity * 12 + development * 0.7 + (castle ? 75 : 0) +
        shieldDelta * 34 + attackDelta * 0.12 +
        (materialLead > 150 ? capture * 0.25 : materialLead < -150 ? -capture * 0.1 : 0) -
        threat * 1.35;
    case 'tactical':
      return material + (givesCheck ? 155 : 0) + (promotes ? 300 : 0) +
        attackDelta * 0.5 + forkDelta * 80 - threat * 0.9;
    case 'master':
      return material * 1.35 + center * 0.8 + centerActivity * 10 + development * 0.8 +
        (castle ? 50 : 0) + (givesCheck ? 95 : 0) + (promotes ? 300 : 0) +
        attackDelta * 0.3 + forkDelta * 45 + shieldDelta * 18 - threat * 1.5;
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

export function choosePersonalityCandidate(
  fen: string,
  candidates: readonly PersonalityCandidate[],
  botId: PersonalityBotId,
  toleranceCp: number,
  engineMove: string,
): string | null {
  const baseline = candidates.find((candidate) => candidate.move === engineMove);
  const best = candidates
    .filter((candidate) => candidate.scoreType === 'cp')
    .reduce<PersonalityCandidate | undefined>(
      (current, candidate) => !current || candidate.score > current.score ? candidate : current,
      undefined,
    );
  if (
    !baseline ||
    baseline.scoreType !== 'cp' ||
    !best ||
    best.score - baseline.score > toleranceCp
  ) {
    return null;
  }

  const styleCandidates = candidates
    .filter((candidate) =>
      candidate.scoreType === 'cp' &&
      best.score - candidate.score <= toleranceCp,
    )
    .map((candidate) => candidate.move);
  return choosePersonalityMove(fen, styleCandidates, botId);
}

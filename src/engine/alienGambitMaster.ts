import { Chess, type Square } from 'chess.js';
import type { PersonalityBotId, PersonalityCandidate } from './personalityBots.ts';

export const ALIEN_GAMBIT_MASTER_ID = 'alien-gambit-master' as const;
export const ALIEN_GAMBIT_MASTER_STORAGE_KEY = 'xadrez-alien-gambit-master-v1';
export const ALIEN_GAMBIT_BOOK_STORAGE_KEY = 'xadrez-alien-gambit-book-v1';

export type AlienGambitMode = 'strategic' | 'absolute';
export type SelectableBotId = PersonalityBotId | typeof ALIEN_GAMBIT_MASTER_ID;

export interface AlienGambitSettings {
  mode: AlienGambitMode;
  toleranceCp: number;
}

export interface AlienGambitCandidate extends PersonalityCandidate {
  depth?: number;
  multipv?: number;
}

export const DEFAULT_ALIEN_GAMBIT_SETTINGS: AlienGambitSettings = {
  mode: 'strategic',
  toleranceCp: 300,
};

export interface AlienGambitBookGame {
  id: string;
  title: string;
  importedAt: string;
  provenance: 'source-provided-legality-checked' | 'user-imported-unverified';
  moves: Array<{ position: string; move: string }>;
}

interface AlienGambitBackup {
  version: 1;
  settings: AlienGambitSettings;
  games: AlienGambitBookGame[];
}

export const ALIEN_GAMBIT_MASTER = {
  id: ALIEN_GAMBIT_MASTER_ID,
  name: 'Alien Gambit Master',
  elo: null,
  description: 'Stockfish com modo estratégico, tolerância configurável e repertório importável.',
  personality: 'Especialista em estudo',
  avatar: '♟',
  style: 'alien',
} as const;

const MAX_TOLERANCE_CP = 300;
const MAX_BOOK_GAMES = 100;
const MAX_PGN_LENGTH = 100_000;
const MAX_BOOK_PLIES = 20;
const ALIEN_SOURCE_SAN = [
  'e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Ng5', 'h6', 'Nxf7', 'Kxf7',
] as const;

function createSourceLine(): AlienGambitBookGame {
  const chess = new Chess();
  const moves: AlienGambitBookGame['moves'] = [];
  for (const san of ALIEN_SOURCE_SAN) {
    const position = positionKey(chess.fen());
    const move = chess.move(san);
    moves.push({ position, move: `${move.from}${move.to}${move.promotion ?? ''}` });
  }
  return {
    id: 'source-provided-alien-gambit-line',
    title: 'Linha fornecida para Alien Gambit',
    importedAt: 'source-provided',
    provenance: 'source-provided-legality-checked',
    moves,
  };
}

const SOURCE_LINE = createSourceLine();

export function alienGambitSourceLine(): AlienGambitBookGame {
  return {
    ...SOURCE_LINE,
    moves: SOURCE_LINE.moves.map((move) => ({ ...move })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeSettings(value: unknown): AlienGambitSettings {
  if (!isRecord(value)) throw new Error('As configurações do Alien Gambit Master são inválidas.');
  const { mode, toleranceCp } = value;
  if (
    (mode !== 'strategic' && mode !== 'absolute') ||
    typeof toleranceCp !== 'number' ||
    !Number.isInteger(toleranceCp) ||
    toleranceCp < 0 ||
    toleranceCp > MAX_TOLERANCE_CP
  ) {
    throw new Error('As configurações do Alien Gambit Master são inválidas.');
  }
  return { mode, toleranceCp };
}

function normalizeGames(value: unknown): AlienGambitBookGame[] {
  if (!Array.isArray(value) || value.length > MAX_BOOK_GAMES) {
    throw new Error('A biblioteca de aberturas importada é inválida ou excede o limite.');
  }
  return value.map((game) => {
    if (
      !isRecord(game) ||
      typeof game.id !== 'string' ||
      typeof game.title !== 'string' ||
      typeof game.importedAt !== 'string' ||
      game.provenance !== 'user-imported-unverified' ||
      !Array.isArray(game.moves) ||
      game.moves.length > MAX_BOOK_PLIES
    ) {
      throw new Error('Uma partida da biblioteca de aberturas está inválida.');
    }
    const moves = game.moves.map((entry) => {
      if (
        !isRecord(entry) ||
        typeof entry.position !== 'string' ||
        typeof entry.move !== 'string'
      ) {
        throw new Error('Um lance da biblioteca de aberturas está inválido.');
      }
      return { position: entry.position, move: entry.move };
    });
    return {
      id: game.id,
      title: game.title,
      importedAt: game.importedAt,
      provenance: 'user-imported-unverified',
      moves,
    };
  });
}

export function loadAlienGambitSettings(): AlienGambitSettings {
  const raw = window.localStorage.getItem(ALIEN_GAMBIT_MASTER_STORAGE_KEY);
  return raw ? normalizeSettings(JSON.parse(raw) as unknown) : { ...DEFAULT_ALIEN_GAMBIT_SETTINGS };
}

export function saveAlienGambitSettings(settings: AlienGambitSettings): AlienGambitSettings {
  const normalized = normalizeSettings(settings);
  window.localStorage.setItem(ALIEN_GAMBIT_MASTER_STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function loadAlienGambitBook(): AlienGambitBookGame[] {
  const raw = window.localStorage.getItem(ALIEN_GAMBIT_BOOK_STORAGE_KEY);
  return raw ? normalizeGames(JSON.parse(raw) as unknown) : [];
}

function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function importAlienGambitPgn(pgn: string, title?: string): AlienGambitBookGame {
  if (!pgn.trim() || pgn.length > MAX_PGN_LENGTH) {
    throw new Error('O PGN está vazio ou excede o limite de 100 KB.');
  }
  const chess = new Chess();
  chess.loadPgn(pgn);
  const headers = chess.getHeaders();
  if (headers.SetUp === '1' || headers.FEN) {
    throw new Error('Importe PGNs iniciados na posição padrão; posições FEN personalizadas não são aceitas.');
  }
  const history = chess.history({ verbose: true }).slice(0, MAX_BOOK_PLIES);
  if (history.length === 0) throw new Error('O PGN não contém lances para adicionar ao repertório.');

  const replay = new Chess();
  const moves: AlienGambitBookGame['moves'] = [];
  for (const move of history) {
    moves.push({
      position: positionKey(replay.fen()),
      move: `${move.from}${move.to}${move.promotion ?? ''}`,
    });
    replay.move({ from: move.from, to: move.to, promotion: move.promotion });
  }

  const games = loadAlienGambitBook();
  if (games.length >= MAX_BOOK_GAMES) {
    throw new Error(`A biblioteca comporta no máximo ${MAX_BOOK_GAMES} partidas.`);
  }
  const game: AlienGambitBookGame = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: title?.trim() || headers.Event?.trim() || 'PGN importado pelo usuário',
    importedAt: new Date().toISOString(),
    provenance: 'user-imported-unverified',
    moves,
  };
  window.localStorage.setItem(
    ALIEN_GAMBIT_BOOK_STORAGE_KEY,
    JSON.stringify([...games, game]),
  );
  return game;
}

export function alienGambitBookMoves(fen: string): string[] {
  const key = positionKey(fen);
  return [...new Set(
    [SOURCE_LINE, ...loadAlienGambitBook()].flatMap((game) =>
      game.moves.filter((entry) => entry.position === key).map((entry) => entry.move),
    ),
  )];
}

export function chooseAlienGambitCandidate(
  fen: string,
  candidates: readonly AlienGambitCandidate[],
  engineMove: string,
  settings: AlienGambitSettings,
  bookMoves: readonly string[],
): string | null {
  if (settings.mode === 'absolute') return null;
  const chess = new Chess(fen);
  const legalMoves = new Set(
    chess.moves({ verbose: true }).map(
      (move) => `${move.from}${move.to}${move.promotion ?? ''}`,
    ),
  );
  const legalCandidates = candidates.filter((candidate) => legalMoves.has(candidate.move));
  const baseline = legalCandidates.find((candidate) => candidate.move === engineMove);
  const cpCandidates = legalCandidates.filter((candidate) => candidate.scoreType === 'cp');
  const best = cpCandidates.reduce<AlienGambitCandidate | undefined>(
    (current, candidate) => !current || candidate.score > current.score ? candidate : current,
    undefined,
  );
  if (
    !baseline ||
    baseline.scoreType !== 'cp' ||
    !best ||
    best.score - baseline.score > settings.toleranceCp
  ) {
    return null;
  }
  const acceptable = cpCandidates.filter(
    (candidate) => best.score - candidate.score <= settings.toleranceCp,
  );
  const repertoireMove = bookMoves.find((move) =>
    acceptable.some((candidate) => candidate.move === move),
  );
  if (repertoireMove) return repertoireMove;

  const mover = chess.turn();
  const enemy = mover === 'w' ? 'b' : 'w';
  const enemyKing = findKing(chess, enemy);
  if (
    mover !== 'w' ||
    !enemyKing ||
    !ALIEN_KING_ATTACK_SQUARES.has(enemyKing) ||
    !hasQueens(chess)
  ) {
    return null;
  }

  const beforePressure = kingPressure(chess, enemyKing, mover);
  const scored = acceptable
    .map((candidate) => ({
      move: candidate.move,
      score: scoreAlienMove(chess, candidate.move, enemyKing, beforePressure),
    }))
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || left.move.localeCompare(right.move));
  return scored[0]?.move ?? null;
}

const ALIEN_KING_ATTACK_SQUARES = new Set(['f7', 'e7', 'f8']);

export function isAlienAttackPosition(fen: string): boolean {
  const chess = new Chess(fen);
  const king = findKing(chess, 'b');
  return chess.turn() === 'w' &&
    Boolean(king && ALIEN_KING_ATTACK_SQUARES.has(king)) &&
    hasQueens(chess);
}

const ALIEN_TARGET_SAN: Readonly<Record<string, number>> = {
  Bc4: 30,
  Bd3: 20,
  Bb5: 15,
  Nf3: 10,
  g4: 10,
  f4: 30,
  Qf3: 30,
  Re1: 30,
  'O-O': 15,
};

function findKing(chess: Chess, color: 'w' | 'b'): Square | undefined {
  for (const rank of chess.board()) {
    for (const piece of rank) {
      if (piece?.color === color && piece.type === 'k') return piece.square;
    }
  }
  return undefined;
}

function hasQueens(chess: Chess): boolean {
  let whiteQueen = false;
  let blackQueen = false;
  for (const rank of chess.board()) {
    for (const piece of rank) {
      if (piece?.type === 'q') {
        if (piece.color === 'w') whiteQueen = true;
        else blackQueen = true;
      }
    }
  }
  return whiteQueen && blackQueen;
}

function kingPressure(chess: Chess, king: Square, attacker: 'w' | 'b'): number {
  let pressure = chess.attackers(king, attacker).length * 3;
  const file = 'abcdefgh'.indexOf(king[0] ?? '');
  const rank = Number(king[1]);
  for (let fileOffset = -1; fileOffset <= 1; fileOffset += 1) {
    for (let rankOffset = -1; rankOffset <= 1; rankOffset += 1) {
      if (fileOffset === 0 && rankOffset === 0) continue;
      const targetFile = 'abcdefgh'[file + fileOffset];
      const targetRank = rank + rankOffset;
      if (!targetFile || targetRank < 1 || targetRank > 8) continue;
      pressure += chess.attackers(`${targetFile}${targetRank}` as Square, attacker).length;
    }
  }
  return pressure;
}

function scoreAlienMove(
  before: Chess,
  uci: string,
  enemyKing: Square,
  beforePressure: number,
): number {
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const piece = before.get(from);
  if (!piece || before.turn() !== 'w') return Number.NEGATIVE_INFINITY;
  const after = new Chess(before.fen());
  let move;
  try {
    move = after.move({
      from,
      to,
      ...(uci[4] ? { promotion: uci[4] as 'q' | 'r' | 'b' | 'n' } : {}),
    });
  } catch {
    return Number.NEGATIVE_INFINITY;
  }

  const inCheck = after.isCheck();
  const enemyResponses = after.moves({ verbose: true });
  const forcesKingMove = inCheck && enemyResponses.length > 0 &&
    enemyResponses.every((reply) => after.get(reply.from)?.type === 'k');
  const pressureDelta = kingPressure(after, enemyKing, 'w') - beforePressure;
  const development = (piece.type === 'n' || piece.type === 'b') &&
    ['1', '8'].includes(from[1] ?? '') ? 40 : 0;
  const activity = Math.max(
    Math.abs('abcdefgh'.indexOf(to[0] ?? '') - 'abcdefgh'.indexOf(enemyKing[0] ?? '')),
    Math.abs(Number(to[1]) - Number(enemyKing[1])),
  ) <= 3;
  const center = ['d4', 'e4', 'd5', 'e5'].includes(to) ? 15 : 0;
  const targetPreference = ALIEN_TARGET_SAN[move.san.replace(/[+#]$/, '')] ?? 0;
  const opensLineToKing = (piece.type === 'b' || piece.type === 'r') &&
    after.attackers(enemyKing, 'w').includes(to) &&
    !before.attackers(enemyKing, 'w').includes(from);
  const queenTrade = move.captured === 'q' && piece.type === 'q';
  const attackingPieceTrade = Boolean(
    move.captured &&
    move.captured !== 'p' &&
    move.captured !== 'k' &&
    before.attackers(enemyKing, 'w').includes(from),
  );
  const passive = !inCheck && !move.captured && pressureDelta <= 0 && !development && !activity;

  let score =
    (forcesKingMove ? 120 : 0) +
    (inCheck ? 100 : 0) +
    (pressureDelta > 0 ? 100 + pressureDelta * 10 : 0) +
    (pressureDelta > 0 ? 80 : 0) +
    development +
    (activity ? 25 : 0) +
    (opensLineToKing ? 30 : 0) +
    center +
    targetPreference;
  if (queenTrade) score -= 100;
  if (attackingPieceTrade) score -= 75;
  if (passive) score -= 50;
  if (pressureDelta < 0 && !inCheck && !move.captured) score -= 150;
  return score;
}

export function exportAlienGambitBackup(): string {
  const backup: AlienGambitBackup = {
    version: 1,
    settings: loadAlienGambitSettings(),
    games: loadAlienGambitBook(),
  };
  return JSON.stringify(backup, null, 2);
}

export function importAlienGambitBackup(json: string): void {
  if (json.length > 2_000_000) throw new Error('O backup excede o limite de 2 MB.');
  const parsed: unknown = JSON.parse(json);
  if (!isRecord(parsed) || parsed.version !== 1) {
    throw new Error('Versão de backup do Alien Gambit Master não reconhecida.');
  }
  const settings = normalizeSettings(parsed.settings);
  const games = normalizeGames(parsed.games);
  window.localStorage.setItem(ALIEN_GAMBIT_MASTER_STORAGE_KEY, JSON.stringify(settings));
  window.localStorage.setItem(ALIEN_GAMBIT_BOOK_STORAGE_KEY, JSON.stringify(games));
}


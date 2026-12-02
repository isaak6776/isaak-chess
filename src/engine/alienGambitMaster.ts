import { Chess } from 'chess.js';
import {
  choosePersonalityCandidate,
  type PersonalityBotId,
  type PersonalityCandidate,
} from './personalityBots.ts';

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
  toleranceCp: 30,
};

export interface AlienGambitBookGame {
  id: string;
  title: string;
  importedAt: string;
  provenance: 'user-imported-unverified';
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

const MAX_TOLERANCE_CP = 200;
const MAX_BOOK_GAMES = 100;
const MAX_PGN_LENGTH = 100_000;
const MAX_BOOK_PLIES = 20;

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
    loadAlienGambitBook().flatMap((game) =>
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
  const baseline = candidates.find((candidate) => candidate.move === engineMove);
  const cpCandidates = candidates.filter((candidate) => candidate.scoreType === 'cp');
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
  const repertoireMove = acceptable.find((candidate) => bookMoves.includes(candidate.move));
  if (repertoireMove) return repertoireMove.move;
  return choosePersonalityCandidate(
    fen,
    cpCandidates,
    'king-zero',
    settings.toleranceCp,
    engineMove,
  );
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


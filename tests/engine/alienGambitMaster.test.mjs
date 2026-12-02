import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import {
  ALIEN_GAMBIT_BOOK_STORAGE_KEY,
  ALIEN_GAMBIT_MASTER_STORAGE_KEY,
  DEFAULT_ALIEN_GAMBIT_SETTINGS,
  alienGambitBookMoves,
  alienGambitSourceLine,
  chooseAlienGambitCandidate,
  exportAlienGambitBackup,
  importAlienGambitBackup,
  importAlienGambitPgn,
  isAlienAttackPosition,
  loadAlienGambitBook,
  loadAlienGambitSettings,
  saveAlienGambitSettings,
} from '../../src/engine/alienGambitMaster.ts';

const alienLinePgn = `[Event "Caro-Kann study"]

1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. f3 *`;

function installStorage() {
  const originalWindow = globalThis.window;
  const items = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => items.set(key, String(value)),
      removeItem: (key) => items.delete(key),
    },
  };
  return () => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  };
}

test('Alien Gambit settings persist independently and reject out-of-range tolerance', () => {
  const restoreWindow = installStorage();
  try {
    assert.deepEqual(loadAlienGambitSettings(), DEFAULT_ALIEN_GAMBIT_SETTINGS);
    assert.deepEqual(saveAlienGambitSettings({ mode: 'absolute', toleranceCp: 75 }), {
      mode: 'absolute',
      toleranceCp: 75,
    });
    assert.deepEqual(loadAlienGambitSettings(), { mode: 'absolute', toleranceCp: 75 });
    assert.throws(() => saveAlienGambitSettings({ mode: 'strategic', toleranceCp: 301 }), /inválidas/);
    assert.equal(window.localStorage.getItem(ALIEN_GAMBIT_MASTER_STORAGE_KEY) !== null, true);
    assert.equal(window.localStorage.getItem(ALIEN_GAMBIT_BOOK_STORAGE_KEY), null);
  } finally {
    restoreWindow();
  }
});

test('source-provided Alien Gambit line is legal and targets include Kxf7 responses', () => {
  const restoreWindow = installStorage();
  try {
    const sourceLine = alienGambitSourceLine();
    assert.equal(sourceLine.provenance, 'source-provided-legality-checked');
    assert.equal(sourceLine.moves.length, 12);
    const game = new Chess();
    for (const move of sourceLine.moves) {
      const applied = game.move({
        from: move.move.slice(0, 2),
        to: move.move.slice(2, 4),
        promotion: move.move[4] ?? 'q',
      });
      assert.ok(applied);
    }
    assert.equal(game.fen().split(' ')[1], 'w');
    assert.equal(game.get('f7')?.type, 'k');
    assert.equal(isAlienAttackPosition(game.fen()), true);
    assert.equal(isAlienAttackPosition(new Chess().fen()), false);

    const afterNxf7 = new Chess();
    for (const san of ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Ng5', 'h6', 'Nxf7']) {
      afterNxf7.move(san);
    }
    assert.deepEqual(alienGambitBookMoves(afterNxf7.fen()), ['e8f7']);

    for (const san of ['Kxf7']) afterNxf7.move(san);
    for (const san of ['Bc4+', 'Bd3', 'Bb5', 'Nf3', 'g4']) {
      const candidate = new Chess(afterNxf7.fen());
      assert.doesNotThrow(() => candidate.move(san));
    }
  } finally {
    restoreWindow();
  }
});

test('the source-provided line takes precedence over a competing imported repertoire move', () => {
  const restoreWindow = installStorage();
  try {
    importAlienGambitPgn('1. d4 d5 *');
    const candidates = [
      { move: 'd2d4', scoreType: 'cp', score: 0 },
      { move: 'e2e4', scoreType: 'cp', score: 0 },
    ];
    assert.equal(chooseAlienGambitCandidate(
      new Chess().fen(),
      candidates,
      'd2d4',
      { mode: 'strategic', toleranceCp: 300 },
      alienGambitBookMoves(new Chess().fen()),
    ), 'e2e4');
  } finally {
    restoreWindow();
  }
});

test('PGN import validates a legal game and offers only its moves at matching positions', () => {
  const restoreWindow = installStorage();
  try {
    assert.throws(() => importAlienGambitPgn('1. e5'), /legal|invalid|Invalid/i);
    const imported = importAlienGambitPgn(alienLinePgn, 'study.pgn');
    assert.equal(imported.title, 'study.pgn');
    assert.equal(imported.provenance, 'user-imported-unverified');
    assert.equal(loadAlienGambitBook().length, 1);
    const chess = new Chess();
    for (const san of ['e4', 'c6', 'd4', 'd5']) chess.move(san);
    assert.deepEqual(alienGambitBookMoves(chess.fen()), ['b1c3']);
    const transposed = new Chess();
    for (const san of ['d4', 'd5', 'e4', 'c6']) transposed.move(san);
    assert.equal(
      transposed.fen().split(' ').slice(0, 4).join(' '),
      chess.fen().split(' ').slice(0, 4).join(' '),
    );
    assert.deepEqual(alienGambitBookMoves(transposed.fen()), ['b1c3']);
    chess.move('Nc3');
    chess.move('dxe4');
    assert.deepEqual(alienGambitBookMoves(chess.fen()), ['c3e4', 'f2f3']);
    assert.equal(imported.moves.length, 7);
  } finally {
    restoreWindow();
  }
});

test('strategic choice respects Stockfish tolerance and prefers imported book moves', () => {
  const candidates = [
    { move: 'e2e4', scoreType: 'cp', score: 0 },
    { move: 'd2d4', scoreType: 'cp', score: -20 },
    { move: 'g1f3', scoreType: 'cp', score: -100 },
  ];
  assert.equal(chooseAlienGambitCandidate(
    new Chess().fen(),
    candidates,
    'e2e4',
    { mode: 'strategic', toleranceCp: 25 },
    ['d2d4'],
  ), 'd2d4');
  assert.equal(chooseAlienGambitCandidate(
    new Chess().fen(),
    candidates,
    'e2e4',
    { mode: 'strategic', toleranceCp: 10 },
    ['d2d4'],
  ), null);
  assert.equal(chooseAlienGambitCandidate(
    new Chess().fen(),
    candidates,
    'e2e4',
    { mode: 'absolute', toleranceCp: 200 },
    ['d2d4'],
  ), null);
});

test('illegal engine candidates are discarded before book selection', () => {
  const fen = new Chess().fen();
  assert.equal(chooseAlienGambitCandidate(
    fen,
    [
      { move: 'e2e4', scoreType: 'cp', score: 0 },
      { move: 'e2e5', scoreType: 'cp', score: 900 },
    ],
    'e2e4',
    { mode: 'strategic', toleranceCp: 300 },
    ['e2e4'],
  ), 'e2e4');
});

test('attack preference stays within 300 cp, then returns Stockfish choice beyond the limit', () => {
  const chess = new Chess();
  for (const san of ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Ng5', 'h6', 'Nxf7', 'Kxf7']) {
    chess.move(san);
  }
  const candidates = [
    { move: 'a2a3', scoreType: 'cp', score: 0 },
    { move: 'f1c4', scoreType: 'cp', score: -299 },
    { move: 'f1d3', scoreType: 'cp', score: -20 },
  ];
  assert.equal(chooseAlienGambitCandidate(
    chess.fen(),
    candidates,
    'a2a3',
    { mode: 'strategic', toleranceCp: 300 },
    [],
  ), 'f1c4');
  assert.equal(chooseAlienGambitCandidate(
    chess.fen(),
    [
      { move: 'a2a3', scoreType: 'cp', score: 0 },
      { move: 'f1c4', scoreType: 'cp', score: -301 },
    ],
    'a2a3',
    { mode: 'strategic', toleranceCp: 300 },
    [],
  ), null);
});

test('backup round-trips settings and repertoire, validating before persistence', () => {
  const restoreWindow = installStorage();
  try {
    importAlienGambitPgn(alienLinePgn);
    saveAlienGambitSettings({ mode: 'strategic', toleranceCp: 55 });
    const backup = exportAlienGambitBackup();
    window.localStorage.removeItem(ALIEN_GAMBIT_BOOK_STORAGE_KEY);
    window.localStorage.removeItem(ALIEN_GAMBIT_MASTER_STORAGE_KEY);
    importAlienGambitBackup(backup);
    assert.equal(loadAlienGambitBook().length, 1);
    assert.deepEqual(loadAlienGambitSettings(), { mode: 'strategic', toleranceCp: 55 });
    assert.throws(() => importAlienGambitBackup('{"version":2}'), /Versão/);
    assert.equal(loadAlienGambitBook().length, 1);
  } finally {
    restoreWindow();
  }
});

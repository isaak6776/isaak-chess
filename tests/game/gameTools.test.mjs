import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import {
  capturedMaterial,
  formatClock,
  identifyOpening,
  isMateInOnePuzzle,
  LOCAL_TIME_CONTROLS,
  MATE_IN_ONE_PUZZLES,
} from '../../src/game/gameTools.ts';
import { ChessGame } from '../../src/game/chessGame.ts';

test('clock presets and display formatting match the selected controls', () => {
  assert.deepEqual(
    LOCAL_TIME_CONTROLS.map(({ label, baseSeconds, incrementSeconds }) => [
      label,
      baseSeconds,
      incrementSeconds,
    ]),
    [
      ['Sem relógio', 0, 0],
      ['Blitz · 5+0', 300, 0],
      ['Rápida · 10+5', 600, 5],
    ],
  );
  assert.equal(formatClock(300_000), '5:00');
  assert.equal(formatClock(18_900), '0:18.9');
  assert.equal(formatClock(-500), '0:00.0');
});

test('opening identification reports only a matched opening prefix', () => {
  assert.equal(identifyOpening(['e4', 'c6']), 'Defesa Caro-Kann');
  assert.equal(
    identifyOpening(['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Ng5', 'h6', 'Nxf7', 'Kxf7']),
    'Defesa Caro-Kann · linha Alien Gambit fornecida',
  );
  assert.equal(identifyOpening(['c4', 'e5', 'Nf3']), null);
});

test('captured material belongs to the side that made each capture', () => {
  const game = new Chess();
  for (const move of ['e4', 'd5', 'exd5', 'Qxd5']) game.move(move);
  assert.deepEqual(capturedMaterial(game.history({ verbose: true })), {
    white: ['♟'],
    black: ['♙'],
  });
});

test('every bundled mate-in-one exercise has a legal verified solution', () => {
  assert.equal(MATE_IN_ONE_PUZZLES.length, 3);
  for (const puzzle of MATE_IN_ONE_PUZZLES) {
    assert.equal(isMateInOnePuzzle(puzzle.fen), true, puzzle.id);
  }
  assert.equal(isMateInOnePuzzle('not a FEN'), false);
});

test('game history preserves and resets its true starting FEN', () => {
  const startingFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const game = new ChessGame(startingFen);
  assert.equal(game.baseFen, startingFen);
  assert.equal(game.play('e7', 'e5').ok, true);
  assert.equal(game.baseFen, startingFen);
  assert.equal(game.positionAtPly(0).fen, startingFen);
  game.resetToPosition(game.fen);
  assert.deepEqual(game.getSanHistory(), []);
  assert.equal(game.baseFen, game.fen);
});

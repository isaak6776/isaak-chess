import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import {
  exportPgn,
  fenWithTurn,
  parseFen,
  parsePgn,
  positionAt,
  uciMovesToSan,
} from '../../src/analysis/analysisModel.ts';

const samplePgn = '1. e4 e5 2. Nf3 Nc6 *';

test('imports PGN, navigates plies, and exports the complete line', () => {
  const imported = parsePgn(samplePgn);
  assert.equal(imported.moves.length, 4);
  assert.equal(positionAt(imported.baseFen, imported.moves, 1).history()[0], 'e4');
  assert.equal(positionAt(imported.baseFen, imported.moves, 2).history()[1], 'e5');
  assert.match(exportPgn(imported.baseFen, imported.moves), /1\. e4 e5 2\. Nf3 Nc6 \*/);
});

test('validates and round-trips FEN positions', () => {
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  assert.equal(parseFen(fen), fen);
  assert.throws(() => parseFen('not a fen'), /FEN inválido/);
  assert.throws(() => parseFen('8/8/8/8/8/8/8/8 w - - 0 1'), /FEN inválido/);
});

test('rejects malformed PGN with a friendly error', () => {
  assert.throws(() => parsePgn('1. e4 this-is-not-a-move'), /PGN inválido/);
});

test('exports setup positions as PGN and converts real UCI PV moves to SAN', () => {
  const baseFen = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
  const imported = parsePgn(`[SetUp "1"]\n[FEN "${baseFen}"]\n\n1. Kf2 *`);
  assert.match(exportPgn(imported.baseFen, imported.moves), /\[SetUp "1"\]/);

  const variation = {
    depth: 12,
    multipv: 1,
    scoreType: 'cp',
    score: 24,
    pv: ['e2e4', 'e7e5'],
  };
  assert.deepEqual(
    uciMovesToSan(new Chess().fen(), variation.pv).map((move) => move.san),
    ['e4', 'e5'],
  );
  assert.deepEqual(uciMovesToSan('8/8/8/8/8/8/8/8 w - - 0 1', variation.pv), []);
});

test('editor turn changes clear stale castling and en-passant rights', () => {
  assert.equal(
    fenWithTurn('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq e6 0 1', 'b'),
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b - - 0 1',
  );
});

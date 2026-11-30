import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePgn } from '../../src/analysis/analysisModel.ts';
import {
  accuracyQuality,
  accuracyScore,
  classifyReviewedMoves,
  gradeLabel,
  loadActiveGame,
  loadCompletedGames,
  loadGameHistory,
  reviewPositions,
  saveCompletedGame,
  saveInProgressGame,
} from '../../src/review/reviewModel.ts';
import { coachCommentary } from '../../src/review/reviewCoach.ts';

function evaluatedPositions(baseFen, moves, scores, bestMoves = []) {
  return reviewPositions(baseFen, moves).map((position, index) => {
    const line = {
      depth: 12,
      multipv: 1,
      scoreType: 'cp',
      score: scores[index],
      pv: bestMoves[index] ? [bestMoves[index]] : [],
    };
    return {
      ...position,
      index,
      evaluation: line,
      lines: [line],
    };
  });
}

test('accuracy remains an estimate even for lossless play', () => {
  const parsed = parsePgn('1. e4 e5 *');
  const positions = evaluatedPositions(
    parsed.baseFen,
    parsed.moves,
    [35, -35, -35],
    ['e2e4', 'e7e5'],
  );
  const moves = classifyReviewedMoves(parsed.baseFen, parsed.moves, positions);
  assert.equal(accuracyScore(moves, 'w'), 99.9);
  assert.equal(accuracyScore(moves, 'b'), 99.9);
  assert.equal(accuracyQuality(99.9), 'Muito alta (estimada)');
  assert.equal(accuracyScore([], 'w'), null);
  assert.equal(accuracyQuality(null), 'Sem lances para estimar');
  assert.equal(accuracyQuality(90), 'Excelente');
  assert.equal(accuracyQuality(59), 'Necessita Melhoria');
  assert.equal(moves.length, parsed.moves.length);
});

test('classifies a measured evaluation drop and explains the best alternative', () => {
  const parsed = parsePgn('1. d4 *');
  const positions = evaluatedPositions(
    parsed.baseFen,
    parsed.moves,
    [200, -50],
    ['e2e4'],
  );
  const [review] = classifyReviewedMoves(parsed.baseFen, parsed.moves, positions);
  assert.equal(review.grade, 'missed-chance');
  assert.match(review.explanation, /perde aproximadamente 1\.5 pontos/);
  assert.equal(review.bestMove, 'e4');
  assert.match(review.missedOpportunity, /lance e4/);
  assert.ok(accuracyScore([review], 'w') < 100);
});

test('classifies and labels both castling sides', () => {
  const baseFen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const parsed = parsePgn(`[SetUp "1"]\n[FEN "${baseFen}"]\n\n1. O-O O-O-O *`);
  const positions = evaluatedPositions(
    parsed.baseFen,
    parsed.moves,
    [0, 0, 0],
    ['e1g1', 'e8c8'],
  );
  const reviews = classifyReviewedMoves(parsed.baseFen, parsed.moves, positions);
  assert.equal(reviews[0].isCastle, true);
  assert.equal(reviews[0].castleName, 'Roque Curto (lado do rei)');
  assert.equal(reviews[1].isCastle, true);
  assert.equal(reviews[1].castleName, 'Roque Longo (lado da dama)');
});

test('returns a visible label for every move classification', () => {
  const grades = [
    'brilliant', 'excellent', 'good', 'great', 'error',
    'missed-chance', 'capivarada',
  ];
  assert.ok(grades.every((grade) => gradeLabel(grade) && typeof grade === 'string'));
});

test('coach comments explain the move category and stay tied to the engine estimate', () => {
  const parsed = parsePgn('1. e4 *');
  const positions = evaluatedPositions(
    parsed.baseFen,
    parsed.moves,
    [35, -35],
    ['e2e4'],
  );
  const [review] = classifyReviewedMoves(parsed.baseFen, parsed.moves, positions);
  const analytical = coachCommentary(review, 'analytical');
  const supportive = coachCommentary(review, 'supportive');

  assert.match(analytical, /classificado como excelente/);
  assert.match(analytical, /Stockfish/);
  assert.match(supportive, /Boa leitura/);
  assert.notEqual(analytical, supportive);
});

test('autosaves an active game in history and converts it when completed', () => {
  const originalWindow = globalThis.window;
  const values = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  };

  try {
    const firstSave = saveInProgressGame('1. e4 *', 'white', 0);
    const activeId = firstSave[0].id;
    const updatedSave = saveInProgressGame('1. e4 e5 *', 'white', 0);

    assert.equal(updatedSave.length, 1);
    assert.equal(updatedSave[0].id, activeId);
    assert.equal(loadActiveGame().pgn, '1. e4 e5 *');

    const completed = saveCompletedGame('1. e4 e5 2. Nf3 1-0', '1-0', 'resignation');
    assert.equal(completed[0].id, activeId);
    assert.equal(completed[0].status, 'completed');
    assert.equal(completed[0].playerSide, 'white');
    assert.equal(completed[0].level, 0);
    assert.equal(completed[0].termination, 'resignation');
    assert.equal(loadActiveGame(), null);
    assert.equal(loadCompletedGames().length, 1);
    assert.equal(loadGameHistory().length, 1);
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});

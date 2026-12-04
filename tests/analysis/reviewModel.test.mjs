import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePgn } from '../../src/analysis/analysisModel.ts';
import {
  accuracyQuality,
  accuracyScore,
  boundReviewPly,
  classifyReviewedMoves,
  gradeLabel,
  loadActiveGame,
  loadCompletedGames,
  loadGameHistory,
  reviewPositions,
  saveCompletedGame,
  saveInProgressGame,
  reviewEmptyState,
  REVIEW_GRADE_THRESHOLDS,
  scoreForWhite,
  verifySavedGameReplay,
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
  assert.equal(accuracyScore(moves, 'w'), 100);
  assert.equal(accuracyScore(moves, 'b'), 100);
  assert.equal(accuracyQuality(100), 'Muito alta (estimada)');
  assert.equal(accuracyScore([], 'w'), null);
  assert.equal(accuracyQuality(null), 'Sem lances para estimar');
  assert.equal(accuracyQuality(90), 'Excelente');
  assert.equal(accuracyQuality(59), 'Necessita Melhoria');
  assert.equal(moves.length, parsed.moves.length);
  assert.equal(scoreForWhite({ scoreType: 'cp', score: 125, pv: [] }, 'w'), 125);
  assert.equal(scoreForWhite({ scoreType: 'cp', score: 125, pv: [] }, 'b'), -125);
  assert.equal(accuracyScore([{ move: { color: 'w' }, centipawnLoss: 100_000 }], 'w'), 0);
});

test('classifies measured loss from the mover perspective using published centipawn thresholds', () => {
  const parsed = parsePgn('1. d4 *');
  const positions = evaluatedPositions(
    parsed.baseFen,
    parsed.moves,
    [200, -50],
    ['e2e4'],
  );
  const [review] = classifyReviewedMoves(parsed.baseFen, parsed.moves, positions);
  assert.equal(review.grade, 'great');
  assert.equal(review.centipawnLoss, 150);
  assert.match(review.explanation, /perda estimada foi de 1\.50 peões/);
  assert.equal(review.bestMove, 'e4');
  assert.ok(accuracyScore([review], 'w') < 100);
  assert.deepEqual(REVIEW_GRADE_THRESHOLDS, {
    bestMoveMaxLoss: 10,
    excellentMaxLoss: 30,
    goodMaxLoss: 80,
    inaccuracyMaxLoss: 150,
    errorMaxLoss: 300,
  });
});

test('black move loss is calculated from black perspective while evaluations stay white-positive', () => {
  const parsed = parsePgn('1. e4 e5 *');
  const positions = evaluatedPositions(
    parsed.baseFen,
    parsed.moves,
    [0, 200, 100],
    ['e2e4', 'e7e5'],
  );
  const blackReply = classifyReviewedMoves(parsed.baseFen, parsed.moves, positions)[1];
  assert.equal(blackReply.move.color, 'b');
  assert.equal(scoreForWhite(positions[1].evaluation, 'b'), -200);
  assert.equal(blackReply.centipawnLoss, 300);
  assert.equal(blackReply.grade, 'error');
  positions[2].evaluation.score = 101;
  const blunder = classifyReviewedMoves(parsed.baseFen, parsed.moves, positions)[1];
  assert.equal(blunder.centipawnLoss, 301);
  assert.equal(blunder.grade, 'capivarada');
});

test('partial evaluations are omitted from move grades instead of receiving invented scores', () => {
  const parsed = parsePgn('1. e4 e5 *');
  const positions = evaluatedPositions(
    parsed.baseFen,
    parsed.moves,
    [35, -35, -35],
    ['e2e4', 'e7e5'],
  );
  positions[1].evaluation = null;
  assert.deepEqual(classifyReviewedMoves(parsed.baseFen, parsed.moves, positions), []);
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

  assert.match(analytical, /classificado como melhor lance/);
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
    const firstSave = saveInProgressGame('1. e4 *', 'white', 0, 'Bot teste');
    const activeId = firstSave[0].id;
    const updatedSave = saveInProgressGame('1. e4 e5 *', 'white', 0);

    assert.equal(updatedSave.length, 1);
    assert.equal(updatedSave[0].id, activeId);
    assert.equal(loadActiveGame().pgn, '1. e4 e5 *');
    assert.equal(loadActiveGame().opponent, 'Bot teste');
    assert.equal(loadActiveGame().moves[1].san, 'e5');
    assert.equal(loadActiveGame().moves[1].fenBefore, loadActiveGame().moves[0].fenAfter);

    const completed = saveCompletedGame('1. e4 e5 2. Nf3 1-0', '1-0', 'resignation', 'Bot teste');
    assert.equal(completed[0].id, activeId);
    assert.equal(completed[0].status, 'completed');
    assert.equal(completed[0].playerSide, 'white');
    assert.equal(completed[0].level, 0);
    assert.equal(completed[0].termination, 'resignation');
    assert.equal(completed[0].opponent, 'Bot teste');
    assert.ok(Number.isFinite(Date.parse(completed[0].date)));
    assert.equal(verifySavedGameReplay(completed[0]), true);
    assert.equal(completed[0].moves.length, 3);
    assert.equal(loadActiveGame(), null);
    assert.equal(loadCompletedGames().length, 1);
    assert.equal(loadGameHistory().length, 1);
    const duplicate = saveCompletedGame('1. e4 e5 2. Nf3 1-0', '1-0', 'resignation', 'Bot teste');
    assert.equal(duplicate.length, 1);
    assert.equal(duplicate[0].id, activeId);

    const newStart = saveInProgressGame('1. e4 *', 'white', 0, 'Bot teste');
    assert.notEqual(newStart[0].id, activeId);
    const secondGame = saveCompletedGame('1. e4 e5 2. Nf3 1-0', '1-0', 'resignation', 'Bot teste');
    assert.equal(secondGame.length, 2);
    assert.equal(secondGame[0].id, newStart[0].id);
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});

test('saved replay records preserve promotion, castling, captures, and en-passant metadata', () => {
  const originalWindow = globalThis.window;
  const values = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  };
  try {
    const ep = saveCompletedGame('1. e4 a6 2. e5 d5 3. exd6 1-0', '1-0', 'resignation', 'Stockfish');
    assert.equal(ep[0].moves[4].enPassant, true);
    assert.equal(ep[0].moves[4].captured, 'p');
    assert.equal(verifySavedGameReplay(ep[0]), true);

    const castlePgn = '[SetUp "1"]\n[FEN "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"]\n\n1. O-O O-O-O 1-0';
    const castled = saveCompletedGame(castlePgn, '1-0', 'resignation', 'Stockfish');
    assert.equal(castled[0].moves[0].san, 'O-O');
    assert.equal(castled[0].moves[1].san, 'O-O-O');
    assert.equal(verifySavedGameReplay(castled[0]), true);

    const promotionPgn = '[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/7K w - - 0 1"]\n\n1. a8=Q+ 1-0';
    const promoted = saveCompletedGame(promotionPgn, '1-0', 'resignation', 'Stockfish');
    assert.equal(promoted[0].moves[0].promotion, 'q');
    assert.equal(promoted[0].moves[0].san, 'a8=Q+');
    assert.equal(verifySavedGameReplay(promoted[0]), true);

    const noMoves = saveCompletedGame('[Result "0-1"]\n\n0-1', '0-1', 'resignation', 'Stockfish');
    assert.equal(noMoves[0].moves.length, 0);
    assert.equal(verifySavedGameReplay(noMoves[0]), true);

    const corrupted = { ...promoted[0], moves: [{ ...promoted[0].moves[0], fenAfter: 'corrupted' }] };
    assert.equal(verifySavedGameReplay(corrupted), false);
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('empty-history states and review navigation indices are explicit and bounded', () => {
  assert.deepEqual(reviewEmptyState(0, ''), {
    title: 'Nenhuma partida salva neste navegador',
    description: 'Jogue uma partida com um bot ou importe um PGN para iniciar uma revisão.',
  });
  assert.deepEqual(reviewEmptyState(3, 'Partida não encontrada.'), {
    title: 'Não foi possível carregar esta partida',
    description: 'Partida não encontrada.',
  });
  assert.deepEqual(reviewEmptyState(2, ''), {
    title: 'Nenhuma partida selecionada',
    description: 'Escolha uma partida do histórico ou importe um PGN válido com pelo menos um lance.',
  });
  assert.equal(boundReviewPly(-1, 5), 0);
  assert.equal(boundReviewPly(3, 5), 3);
  assert.equal(boundReviewPly(10, 5), 4);
  assert.equal(boundReviewPly(Number.NaN, 5), 0);
  assert.equal(boundReviewPly(3, 0), 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import { Chess } from 'chess.js';
import {
  ACCOUNT_REMEMBER_KEY,
  ACCOUNT_SESSION_KEY,
  ACCOUNT_STORAGE_KEY,
  calculateElo,
  createAccount,
  eloCategory,
  loadSessionProfile,
  loginAccount,
  logoutAccount,
  passwordRequirements,
  publicProfile,
  recordGameResult,
  updateBotPreference,
  updateProfile,
} from '../../src/platform/accountStore.ts';
import { ALIEN_GAMBIT_MASTER_ID } from '../../src/engine/alienGambitMaster.ts';
import {
  choosePersonalityCandidate,
  choosePersonalityMove,
  PERSONALITY_BOTS,
} from '../../src/engine/personalityBots.ts';

function installStorage() {
  const originalWindow = globalThis.window;
  const values = () => {
    const items = new Map();
    return {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => items.set(key, String(value)),
      removeItem: (key) => items.delete(key),
    };
  };
  const localStorage = values();
  const sessionStorage = values();
  globalThis.window = { localStorage, sessionStorage };
  return () => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  };
}

test('password requirements update for length, upper/lower case, and digit', () => {
  assert.deepEqual(passwordRequirements(''), [
    { label: 'Pelo menos 8 caracteres', valid: false },
    { label: 'Pelo menos 1 letra maiúscula', valid: false },
    { label: 'Pelo menos 1 letra minúscula', valid: false },
    { label: 'Pelo menos 1 número', valid: false },
  ]);
  assert.ok(passwordRequirements('Xadrez123').every((requirement) => requirement.valid));
  assert.equal(passwordRequirements('xadrez123').some((requirement) => !requirement.valid), true);
});

test('Elo categories honor every lower boundary and expected-score updates', () => {
  const boundaries = [
    [0, 'Iniciante'],
    [799, 'Iniciante'],
    [800, 'Aprendiz'],
    [999, 'Aprendiz'],
    [1000, 'Intermediário'],
    [1200, 'Avançado'],
    [1400, 'Competidor'],
    [1600, 'Especialista'],
    [1800, 'Candidato a Mestre'],
    [2000, 'Mestre'],
    [2200, 'Mestre Elite'],
  ];
  for (const [rating, expected] of boundaries) {
    assert.equal(eloCategory(rating), expected);
  }
  assert.equal(calculateElo(800, 800, 1), 816);
  assert.equal(calculateElo(800, 800, 0), 784);
  assert.equal(calculateElo(800, 800, 0.5), 800);
  assert.equal(calculateElo(0, 2300, 0), 0);
});

test('account creation, remember choice, private profile fields, and Elo records persist locally', async () => {
  const restoreWindow = installStorage();
  const originalCrypto = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });

  try {
    await assert.rejects(createAccount({
      username: 'ChessUser',
      email: 'chess@example.test',
      password: 'StrongPass123',
      acceptedTerms: false,
      keepSignedIn: false,
    }), /aceitar/);

    const created = await createAccount({
      username: 'ChessUser',
      email: 'chess@example.test',
      password: 'StrongPass123',
      acceptedTerms: true,
      keepSignedIn: false,
    });
    assert.equal(created.elo, 800);
    assert.notEqual(created.passwordHash, 'StrongPass123');
    assert.equal(window.sessionStorage.getItem(ACCOUNT_SESSION_KEY), created.id);
    assert.equal(window.localStorage.getItem(ACCOUNT_REMEMBER_KEY), null);
    assert.equal(loadSessionProfile().id, created.id);

    const stored = JSON.parse(window.localStorage.getItem(ACCOUNT_STORAGE_KEY));
    assert.notEqual(stored[0].passwordHash, 'StrongPass123');
    assert.equal(stored[0].email, 'chess@example.test');
    const publicData = publicProfile(created);
    assert.equal('email' in publicData, false);
    assert.equal('passwordHash' in publicData, false);
    assert.equal(publicData.averageAccuracy, null);

    const updated = updateProfile(created.id, {
      displayName: 'Jogadora',
      avatar: 'data:image/png;base64,AA==',
    });
    assert.equal(updated.displayName, 'Jogadora');
    assert.equal(updated.avatar, 'data:image/png;base64,AA==');
    assert.equal(updateBotPreference(created.id, 'bishopmind').preferredBotId, 'bishopmind');
    assert.equal(
      updateBotPreference(created.id, ALIEN_GAMBIT_MASTER_ID).preferredBotId,
      ALIEN_GAMBIT_MASTER_ID,
    );
    const afterWin = recordGameResult(created.id, 1, 800);
    assert.equal(afterWin.elo, 816);
    assert.equal(afterWin.bestElo, 816);
    assert.equal(afterWin.wins, 1);
    const afterDraw = recordGameResult(created.id, 0.5, 800);
    assert.equal(afterDraw.draws, 1);
    const unratedResult = recordGameResult(created.id, 1, null);
    assert.equal(unratedResult.elo, afterDraw.elo);
    assert.equal(unratedResult.wins, 2);

    const loggedIn = await loginAccount('chessuser', 'StrongPass123', true);
    assert.equal(loggedIn.id, created.id);
    assert.equal(window.localStorage.getItem(ACCOUNT_REMEMBER_KEY), created.id);
    assert.equal(window.sessionStorage.getItem(ACCOUNT_SESSION_KEY), null);
    assert.equal((await loginAccount('chess@example.test', 'StrongPass123', false)).id, created.id);
    await assert.rejects(loginAccount('chessuser', 'WrongPass123', false), /incorretos/);
    logoutAccount();
    assert.equal(loadSessionProfile(), null);
  } finally {
    restoreWindow();
    if (originalCrypto === undefined) delete globalThis.crypto;
    else Object.defineProperty(globalThis, 'crypto', { value: originalCrypto, configurable: true });
  }
});

test('personality bots select only legal moves and express distinct move preferences', () => {
  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const legalMoves = new Chess(fen).moves({ verbose: true }).map(
    (move) => `${move.from}${move.to}${move.promotion ?? ''}`,
  );
  const selected = PERSONALITY_BOTS.map((bot) =>
    choosePersonalityMove(fen, legalMoves, bot.id),
  );
  assert.ok(selected.every((move) => move && legalMoves.includes(move)));
  assert.ok(new Set(selected).size > 1);
  assert.equal(choosePersonalityMove(fen, [], 'king-zero'), null);
});

test('bot styles produce their advertised attacking, positional, strategic, and tactical choices', () => {
  const legalUci = (fen) => new Chess(fen).moves({ verbose: true }).map(
    (move) => `${move.from}${move.to}${move.promotion ?? ''}`,
  );

  const openingFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const positionalMove = choosePersonalityMove(openingFen, legalUci(openingFen), 'bishopmind');
  assert.ok(['b1c3', 'g1f3', 'e2e4', 'd2d4'].includes(positionalMove));

  const checkFen = '4k3/8/8/8/2Q5/8/8/4K3 w - - 0 1';
  const aggressiveMove = choosePersonalityMove(checkFen, legalUci(checkFen), 'knightx');
  const afterAttack = new Chess(checkFen);
  afterAttack.move({
    from: aggressiveMove.slice(0, 2),
    to: aggressiveMove.slice(2, 4),
    promotion: aggressiveMove[4] ?? 'q',
  });
  assert.equal(afterAttack.isCheck(), true);

  const castleFen = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';
  const strategicMove = choosePersonalityMove(castleFen, legalUci(castleFen), 'rookmaster');
  assert.ok(['e1c1', 'e1g1'].includes(strategicMove));

  const queenCaptureFen = '4k3/8/8/8/8/8/3q4/3QK3 w - - 0 1';
  const queenCaptureMoves = legalUci(queenCaptureFen);
  assert.equal(choosePersonalityMove(queenCaptureFen, queenCaptureMoves, 'queenai'), 'd1d2');
  assert.equal(choosePersonalityMove(queenCaptureFen, queenCaptureMoves, 'king-zero'), 'd1d2');
  assert.notEqual(choosePersonalityMove(queenCaptureFen, queenCaptureMoves, 'pawnbot'), 'd1d2');
});

test('personality preference stays within the Stockfish centipawn margin', () => {
  const fen = '4k3/8/8/8/2Q5/8/8/4K3 w - - 0 1';
  const candidates = [
    { move: 'e1e2', scoreType: 'cp', score: 0 },
    { move: 'c4c6', scoreType: 'cp', score: -10 },
    { move: 'c4b5', scoreType: 'cp', score: -100 },
  ];

  assert.equal(
    choosePersonalityCandidate(fen, candidates, 'knightx', 10, 'e1e2'),
    'c4c6',
  );
  assert.equal(
    choosePersonalityCandidate(fen, candidates, 'knightx', 5, 'e1e2'),
    'e1e2',
  );
  assert.equal(
    choosePersonalityCandidate(fen, candidates, 'knightx', 10, 'c4b5'),
    null,
  );
});

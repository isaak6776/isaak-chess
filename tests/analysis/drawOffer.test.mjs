import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POSITION } from 'chess.js';
import { shouldAcceptDrawOffer } from '../../src/engine/drawOffer.ts';

test('accepts a draw when the bot is losing and usually rejects one when clearly winning', () => {
  assert.equal(
    shouldAcceptDrawOffer(
      DEFAULT_POSITION,
      'w',
      { depth: 14, scoreType: 'cp', score: -300 },
      1,
      0.99,
    ),
    true,
  );
  assert.equal(
    shouldAcceptDrawOffer(
      DEFAULT_POSITION,
      'w',
      { depth: 14, scoreType: 'cp', score: 350 },
      1,
      0.5,
    ),
    false,
  );
});

test('interprets the Stockfish score from the bot perspective when the opponent is to move', () => {
  assert.equal(
    shouldAcceptDrawOffer(
      DEFAULT_POSITION.replace(' w ', ' b '),
      'w',
      { depth: 14, scoreType: 'mate', score: 3 },
      1,
      0.99,
    ),
    true,
  );
});

test('accepts a balanced draw offer sometimes and rarely accepts while delivering mate', () => {
  assert.equal(
    shouldAcceptDrawOffer(
      DEFAULT_POSITION,
      'w',
      { depth: 14, scoreType: 'cp', score: 0 },
      1,
      0.2,
    ),
    true,
  );
  assert.equal(
    shouldAcceptDrawOffer(
      DEFAULT_POSITION,
      'w',
      { depth: 14, scoreType: 'mate', score: 5 },
      1,
      0.5,
    ),
    false,
  );
});

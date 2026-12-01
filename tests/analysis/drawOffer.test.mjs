import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_POSITION } from 'chess.js';
import {
  DRAW_OFFER_LIMIT,
  DrawOfferGuard,
  shouldAcceptDrawOffer,
} from '../../src/engine/drawOffer.ts';

test('draw offers are serialized and limited to three attempts per game', () => {
  const guard = new DrawOfferGuard();
  const first = guard.begin();
  assert.equal(first, 0);
  assert.equal(guard.begin(), null);
  assert.equal(guard.used, 1);
  guard.finish(first);

  const second = guard.begin();
  assert.equal(second, 0);
  guard.finish(second);
  const third = guard.begin();
  assert.equal(third, 0);
  guard.finish(third);

  assert.equal(guard.used, DRAW_OFFER_LIMIT);
  assert.equal(guard.begin(), null);
});

test('a new game invalidates a pending draw response and resets the offer limit', () => {
  const guard = new DrawOfferGuard();
  const oldRequest = guard.begin();
  assert.notEqual(oldRequest, null);

  guard.reset();

  assert.equal(guard.isCurrent(oldRequest), false);
  assert.equal(guard.inFlight, false);
  assert.equal(guard.used, 0);
  assert.equal(guard.begin(), oldRequest + 1);
});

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

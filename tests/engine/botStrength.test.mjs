import assert from 'node:assert/strict';
import test from 'node:test';
import { botStrengthForElo } from '../../src/engine/botStrength.ts';

test('bot ratings map to Stockfish Elo limiting when supported and bounded skill fallbacks', () => {
  const expected = [
    { elo: 400, skill: 3, usesUciElo: false },
    { elo: 800, skill: 6, usesUciElo: false },
    { elo: 1200, skill: 9, usesUciElo: false },
    { elo: 1600, skill: 11, usesUciElo: true },
    { elo: 2000, skill: 14, usesUciElo: true },
    { elo: 2300, skill: 16, usesUciElo: true },
  ];

  for (const { elo, skill, usesUciElo } of expected) {
    const profile = botStrengthForElo(elo);
    assert.equal(profile.fallbackSkillLevel, skill);
    assert.equal(profile.usesUciElo, usesUciElo);
  }
});

test('higher-rated bots allow progressively smaller personality move deviations', () => {
  const tolerances = [400, 800, 1200, 1600, 2000, 2300]
    .map((elo) => botStrengthForElo(elo).styleToleranceCp);
  assert.deepEqual(tolerances, [300, 180, 100, 55, 25, 10]);
  assert.throws(() => botStrengthForElo(-1), RangeError);
});

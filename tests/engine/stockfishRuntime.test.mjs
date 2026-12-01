import assert from 'node:assert/strict';
import test from 'node:test';
import {
  stockfishHashBudget,
  stockfishProfile,
  stockfishThreadCount,
} from '../../src/engine/stockfishRuntime.ts';

test('Stockfish runtime selects threaded Full only with cross-origin isolation', () => {
  const isolated = stockfishProfile({
    crossOriginIsolated: true,
    sharedArrayBuffer: true,
    hardwareConcurrency: 8,
    deviceMemoryGb: 8,
  });
  const pages = stockfishProfile({
    crossOriginIsolated: false,
    sharedArrayBuffer: true,
    hardwareConcurrency: 8,
    deviceMemoryGb: 8,
  });

  assert.deepEqual(isolated, {
    file: 'stockfish-19.js',
    threaded: true,
    threads: 7,
    hashMb: 256,
  });
  assert.deepEqual(pages, {
    file: 'stockfish-19-single.js',
    threaded: false,
    threads: 1,
    hashMb: 256,
  });
});

test('Stockfish runtime bounds thread and hash budgets for constrained devices', () => {
  assert.equal(stockfishThreadCount(1, true), 1);
  assert.equal(stockfishThreadCount(16, true), 8);
  assert.equal(stockfishThreadCount(16, false), 1);
  assert.equal(stockfishHashBudget(undefined), 64);
  assert.equal(stockfishHashBudget(0.5), 16);
  assert.equal(stockfishHashBudget(64), 256);
});

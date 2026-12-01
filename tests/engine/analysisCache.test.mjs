import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cacheAnalysis,
  clearAnalysisCache,
  getCachedAnalysis,
} from '../../src/engine/analysisCache.ts';

const line = (multipv, depth = 18) => ({
  depth,
  multipv,
  scoreType: 'cp',
  score: 24,
  pv: ['e2e4', 'e7e5'],
});

test('analysis cache only returns results satisfying requested depth and MultiPV', () => {
  clearAnalysisCache();
  cacheAnalysis('fen-a', 18, 1, [line(1)]);
  cacheAnalysis('fen-b', 18, 3, [line(1), line(2), line(3)]);

  assert.equal(getCachedAnalysis('fen-a', 18, 1)?.[0]?.score, 24);
  assert.equal(getCachedAnalysis('fen-a', 20, 1), undefined);
  assert.equal(getCachedAnalysis('fen-a', 18, 3), undefined);
  assert.equal(getCachedAnalysis('fen-b', 18, 3)?.length, 3);
  clearAnalysisCache();
});

test('analysis cache returns independent copies of principal variations', () => {
  clearAnalysisCache();
  const result = line(1);
  cacheAnalysis('fen-copy', 18, 1, [result]);
  result.pv[0] = 'a2a3';

  const cached = getCachedAnalysis('fen-copy', 18, 1);
  assert.deepEqual(cached?.[0]?.pv, ['e2e4', 'e7e5']);
  if (cached?.[0]) cached[0].pv[0] = 'b2b3';
  assert.deepEqual(getCachedAnalysis('fen-copy', 18, 1)?.[0]?.pv, ['e2e4', 'e7e5']);
  clearAnalysisCache();
});

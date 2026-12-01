export interface CachedAnalysisLine {
  depth: number;
  multipv: number;
  scoreType: 'cp' | 'mate';
  score: number;
  pv: string[];
}

const MAX_CACHE_ENTRIES = 256;
const cache = new Map<string, CachedAnalysisLine[]>();

function keyFor(fen: string, depth: number, multipv: number): string {
  return `stockfish-19-full|${fen}|${depth}|${multipv}`;
}

export function getCachedAnalysis(
  fen: string,
  depth: number,
  multipv: number,
): CachedAnalysisLine[] | undefined {
  const key = keyFor(fen, depth, multipv);
  const lines = cache.get(key);
  if (!lines || lines.length < multipv || lines.some((line) => line.depth < depth)) return undefined;
  cache.delete(key);
  cache.set(key, lines);
  return lines.map((line) => ({ ...line, pv: [...line.pv] }));
}

export function cacheAnalysis(
  fen: string,
  depth: number,
  multipv: number,
  lines: readonly CachedAnalysisLine[],
): void {
  if (lines.length < multipv || lines.some((line) => line.depth < depth)) return;
  const key = keyFor(fen, depth, multipv);
  cache.delete(key);
  cache.set(key, lines.map((line) => ({ ...line, pv: [...line.pv] })));
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function clearAnalysisCache(): void {
  cache.clear();
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { StockfishEngine } from '../../src/engine/stockfish.ts';

class FakeWorker {
  static nextBestMoves = [];
  static instances = [];

  messages = [];
  onmessage = null;
  onerror = null;
  terminated = false;

  constructor(url) {
    this.url = url;
    FakeWorker.instances.push(this);
  }

  postMessage(message) {
    this.messages.push(message);
    if (message === 'uci') this.emit('uciok');
    else if (message === 'isready') this.emit('readyok');
    else if (message === 'stop') this.emit('bestmove e2e4');
    else if (message.startsWith('go ')) {
      const move = FakeWorker.nextBestMoves.shift();
      if (move) this.emit(`bestmove ${move}`);
    }
  }

  emit(data) {
    queueMicrotask(() => this.onmessage?.({ data }));
  }

  terminate() {
    this.terminated = true;
  }
}

function installWorker(nextBestMoves) {
  const originalWorker = globalThis.Worker;
  FakeWorker.nextBestMoves = [...nextBestMoves];
  FakeWorker.instances = [];
  globalThis.Worker = FakeWorker;
  return () => {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  };
}

test('Stockfish queues a move requested before the worker is ready', async () => {
  const restoreWorker = installWorker(['e7e5']);
  const moves = [];
  let engine;
  const moveReceived = new Promise((resolve) => {
    engine = new StockfishEngine(() => {}, (move) => {
      moves.push(move);
      resolve(move);
    });
  });

  try {
    engine.search('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 10);
    assert.equal(await moveReceived, 'e7e5');
    assert.ok(FakeWorker.instances[0].messages.includes('go depth 15'));
    assert.deepEqual(moves, ['e7e5']);
  } finally {
    engine.destroy();
    restoreWorker();
  }
});

test('a newer Stockfish search replaces an in-flight result', async () => {
  const restoreWorker = installWorker([null, 'd7d5']);
  const moves = [];
  let resolveMove;
  const moveReceived = new Promise((resolve) => {
    resolveMove = resolve;
  });
  let resolveReady;
  const engineReady = new Promise((resolve) => {
    resolveReady = resolve;
  });
  const engine = new StockfishEngine(
    (state) => {
      if (state === 'ready') resolveReady();
    },
    (move) => {
      moves.push(move);
      resolveMove(move);
    },
  );

  try {
    await engineReady;
    engine.search('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 10);
    engine.search('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 12);
    assert.equal(await moveReceived, 'd7d5');
    assert.deepEqual(moves, ['d7d5']);
    assert.ok(FakeWorker.instances[0].messages.includes(
      'position fen rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    ));
  } finally {
    engine.destroy();
    restoreWorker();
  }
});

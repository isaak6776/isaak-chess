import assert from 'node:assert/strict';
import test from 'node:test';
import { Chess } from 'chess.js';
import { StockfishEngine } from '../../src/engine/stockfish.ts';

class FakeWorker {
  static nextBestMoves = [];
  static candidateLines = [];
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
    if (message === 'uci') {
      this.emit('option name Skill Level type spin default 20 min 0 max 20');
      this.emit('option name UCI_LimitStrength type check default false');
      this.emit('option name UCI_Elo type spin default 1350 min 1320 max 3190');
      this.emit('option name MultiPV type spin default 1 min 1 max 500');
      this.emit('uciok');
    }
    else if (message === 'isready') this.emit('readyok');
    else if (message === 'stop') this.emit('bestmove e2e4');
    else if (message.startsWith('go ')) {
      const candidates = FakeWorker.candidateLines.length
        ? FakeWorker.candidateLines
        : [
          'info depth 18 multipv 1 score cp 0 pv e1e2',
          'info depth 18 multipv 2 score cp -10 pv c4c6',
          'info depth 18 multipv 3 score cp -100 pv c4b5',
        ];
      for (const candidate of candidates) this.emit(candidate);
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

function installWorker(nextBestMoves, candidateLines = []) {
  const originalWorker = globalThis.Worker;
  FakeWorker.nextBestMoves = [...nextBestMoves];
  FakeWorker.candidateLines = [...candidateLines];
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

test('a personality bot uses its target Elo and only biases near-equal Stockfish lines', async () => {
  const restoreWorker = installWorker(['e1e2']);
  const fen = '4k3/8/8/8/2Q5/8/8/4K3 w - - 0 1';
  const moves = [];
  let engine;
  const moveReceived = new Promise((resolve) => {
    engine = new StockfishEngine(() => {}, (move) => {
      moves.push(move);
      resolve(move);
    });
  });

  try {
    engine.search(fen, 0, ['e1e2', 'c4c6'], { id: 'knightx', elo: 2300 });
    assert.equal(await moveReceived, 'c4c6');
    const messages = FakeWorker.instances[0].messages;
    assert.ok(messages.includes('setoption name UCI_LimitStrength value true'));
    assert.ok(messages.includes('setoption name UCI_Elo value 2300'));
    assert.ok(messages.includes('setoption name Skill Level value 20'));
    assert.ok(messages.includes('setoption name MultiPV value 3'));
    assert.ok(messages.includes('go movetime 2000'));
    assert.deepEqual(moves, ['c4c6']);
  } finally {
    engine.destroy();
    restoreWorker();
  }
});

test('low-rated personality bots use the rating-mapped Skill Level fallback', async () => {
  const restoreWorker = installWorker(['e2e4']);
  let engine;
  const engineReady = new Promise((resolve) => {
    engine = new StockfishEngine((state) => {
      if (state === 'ready') resolve();
    }, () => {});
  });

  try {
    await engineReady;
    engine.search(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      0,
      ['e2e4'],
      { id: 'pawnbot', elo: 400 },
    );
    await new Promise((resolve) => setImmediate(resolve));
    const messages = FakeWorker.instances[0].messages;
    assert.ok(messages.includes('setoption name UCI_LimitStrength value false'));
    assert.ok(messages.includes('setoption name Skill Level value 3'));
    assert.ok(messages.includes('go depth 11'));
  } finally {
    engine.destroy();
    restoreWorker();
  }
});

test('Alien Gambit Master prefers a sourced book move within tolerance and keeps absolute mode engine-led', async () => {
  const restoreWorker = installWorker(['e1e2', 'e1e2']);
  const fen = '4k3/8/8/8/2Q5/8/8/4K3 w - - 0 1';
  const requests = [
    {
      expected: 'c4c6',
      settings: { mode: 'strategic', toleranceCp: 10 },
    },
    {
      expected: 'e1e2',
      settings: { mode: 'absolute', toleranceCp: 200 },
    },
  ];

  try {
    for (const request of requests) {
      const moveReceived = new Promise((resolve) => {
        const engine = new StockfishEngine(() => {}, (move) => resolve({ engine, move }));
        engine.search(fen, 0, [], undefined, {
          settings: request.settings,
          bookMoves: ['c4c6'],
        });
      });
      const { engine, move } = await moveReceived;
      try {
        assert.equal(move, request.expected);
        const messages = FakeWorker.instances.at(-1).messages;
        assert.ok(messages.includes(
          `setoption name MultiPV value ${request.settings.mode === 'strategic' ? 50 : 1}`,
        ));
        assert.ok(messages.includes(
          'go movetime 5000',
        ));
      } finally {
        engine.destroy();
      }
    }
  } finally {
    restoreWorker();
  }
});

test('Alien attack search uses 50 candidates and a move within the configured 300 cp', async () => {
  const restoreWorker = installWorker(
    ['a2a3'],
    [
      'info depth 18 multipv 1 score cp 0 pv a2a3',
      'info depth 18 multipv 2 score cp -299 pv f1c4',
      'info depth 18 multipv 3 score cp -20 pv f1d3',
    ],
  );
  const chess = new Chess();
  for (const san of ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Nf6', 'Ng5', 'h6', 'Nxf7', 'Kxf7']) {
    chess.move(san);
  }
  const received = new Promise((resolve) => {
    const engine = new StockfishEngine(() => {}, (move) => resolve({ engine, move }));
    engine.search(chess.fen(), 0, [], undefined, {
      settings: { mode: 'strategic', toleranceCp: 300 },
      bookMoves: [],
    });
  });
  const { engine, move } = await received;
  try {
    assert.equal(move, 'f1c4');
    const messages = FakeWorker.instances[0].messages;
    assert.ok(messages.includes('setoption name MultiPV value 50'));
    assert.ok(messages.includes('go movetime 5000'));
  } finally {
    engine.destroy();
    restoreWorker();
  }
});

test('Alien strategy falls back to single-PV Stockfish search outside its opening and attack', async () => {
  const restoreWorker = installWorker(['e2e4']);
  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const received = new Promise((resolve) => {
    const engine = new StockfishEngine(() => {}, (move) => resolve({ engine, move }));
    engine.search(fen, 0, [], undefined, {
      settings: { mode: 'strategic', toleranceCp: 300 },
      bookMoves: [],
    });
  });
  const { engine, move } = await received;
  try {
    assert.equal(move, 'e2e4');
    const messages = FakeWorker.instances[0].messages;
    assert.ok(messages.includes('setoption name MultiPV value 1'));
    assert.ok(messages.includes('setoption name Skill Level value 20'));
    assert.ok(messages.includes('go movetime 2500'));
  } finally {
    engine.destroy();
    restoreWorker();
  }
});

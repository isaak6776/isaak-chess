import { useCallback, useEffect, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Color, Key } from 'chessground/types';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import { ChessGame, type GameStatus } from '../game/chessGame';
import { StockfishEngine, type EngineState } from '../engine/stockfish';
import AnalysisPage from '../analysis/AnalysisPage';

function App() {
  const [activePage, setActivePage] = useState<'play' | 'analysis'>('play');
  const boardElement = useRef<HTMLDivElement>(null);
  const board = useRef<Api | null>(null);
  const game = useRef(new ChessGame());
  const engine = useRef<StockfishEngine | null>(null);
  const playerColor = useRef<Color>('white');
  const selectedSquare = useRef<Key | null>(null);
  const pointerOrigin = useRef<Key | null>(null);
  const illegalMoveTimeout = useRef<number | undefined>(undefined);
  const isEditingRef = useRef(false);
  const [playerSide, setPlayerSide] = useState<Color>('white');
  const [level, setLevel] = useState(10);
  const [engineState, setEngineState] = useState<EngineState>('loading');
  const [gameStatus, setGameStatus] = useState<GameStatus>('playing');
  const [illegalMove, setIllegalMove] = useState(false);
  const [moveCount, setMoveCount] = useState(0);
  const [isEditingPosition, setIsEditingPosition] = useState(false);
  const [editTurn, setEditTurn] = useState<'w' | 'b'>('w');
  const [selectedEditPiece, setSelectedEditPiece] = useState<{ type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'; color: 'w' | 'b' } | null>(null);
  const [eraseEditPiece, setEraseEditPiece] = useState(false);

  const showIllegalMove = useCallback(() => {
    setIllegalMove(true);
    if (illegalMoveTimeout.current !== undefined) {
      window.clearTimeout(illegalMoveTimeout.current);
    }
    illegalMoveTimeout.current = window.setTimeout(() => setIllegalMove(false), 1800);
  }, []);

  const refreshBoard = useCallback(() => {
    const currentGame = game.current;
    const currentBoard = board.current;
    selectedSquare.current = null;
    if (!currentBoard) return;
    const lastMove = currentGame.lastMove;
    currentBoard.set({
      fen: currentGame.fen,
      turnColor: currentGame.turn === 'w' ? 'white' : 'black',
      check: currentGame.status === 'check',
      lastMove: lastMove ? [lastMove.from as Key, lastMove.to as Key] : undefined,
      movable: {
        color:
          isEditingRef.current
            ? undefined
            : !currentGame.isGameOver && currentGame.turn === (playerColor.current === 'white' ? 'w' : 'b')
            ? playerColor.current
            : undefined,
        dests: currentGame.getLegalDestinations() as Map<Key, Key[]>,
      },
    });
    setGameStatus(currentGame.status);
    setMoveCount(currentGame.getSanHistory().length);
  }, []);

  const makeMove = useCallback(
    (from: string, to: string) => {
      if (isEditingRef.current) return;
      setIllegalMove(false);
      const result = game.current.play(from, to);
      if (!result.ok) {
        showIllegalMove();
        refreshBoard();
        return;
      }

      refreshBoard();
      if (!game.current.isGameOver && game.current.turn !== (playerColor.current === 'white' ? 'w' : 'b')) {
        engine.current?.search(game.current.fen, level);
      }
    },
    [level, refreshBoard, showIllegalMove],
  );

  useEffect(() => {
    const gameInstance = game.current;
    const stockfish = new StockfishEngine(
      setEngineState,
      (move) => {
        const from = move.slice(0, 2);
        const to = move.slice(2, 4);
        const promotion = move[4] ?? 'q';
        const result = gameInstance.play(from, to, promotion);
        if (result.ok) refreshBoard();
      },
    );
    engine.current = stockfish;
    return () => {
      stockfish.destroy();
      engine.current = null;
    };
  }, [refreshBoard]);

  useEffect(() => {
    if (!boardElement.current) return;
    const chessground = Chessground(boardElement.current, {
      fen: game.current.fen,
      orientation: playerSide,
      coordinates: true,
      animation: { enabled: true, duration: 180 },
      movable: {
        color: 'white',
        dests: game.current.getLegalDestinations() as Map<Key, Key[]>,
        events: {
          after: (origin, destination) => makeMove(origin, destination),
        },
      },
      draggable: { enabled: !isEditingPosition, showGhost: true },
      selectable: { enabled: !isEditingPosition },
    });
    board.current = chessground;
    refreshBoard();

    const squareAt = (event: MouseEvent | TouchEvent): Key | null => {
      const rect = boardElement.current?.getBoundingClientRect();
      const point = 'changedTouches' in event ? event.changedTouches[0] ?? event.touches[0] : event;
      if (!rect || !point || point.clientX < rect.left || point.clientX >= rect.right ||
          point.clientY < rect.top || point.clientY >= rect.bottom) {
        return null;
      }

      const column = Math.floor(((point.clientX - rect.left) / rect.width) * 8);
      const row = Math.floor(((point.clientY - rect.top) / rect.height) * 8);
      const file = playerSide === 'white' ? column : 7 - column;
      const rank = playerSide === 'white' ? 7 - row : row;
      return `${'abcdefgh'[file]}${rank + 1}` as Key;
    };
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      pointerOrigin.current = squareAt(event);
    };
    const onPointerUp = (event: MouseEvent | TouchEvent) => {
      const origin = pointerOrigin.current;
      const destination = squareAt(event);
      pointerOrigin.current = null;
      if (!destination) {
        selectedSquare.current = null;
        return;
      }

      if (isEditingPosition) {
        if (eraseEditPiece) {
          game.current.removePiece(destination);
        } else if (selectedEditPiece) {
          game.current.removePiece(destination);
          game.current.setPiece(destination, selectedEditPiece.type, selectedEditPiece.color);
        } else if (origin && origin !== destination) {
          const piece = game.current.getPiece(origin);
          if (piece) {
            game.current.removePiece(origin);
            game.current.removePiece(destination);
            game.current.setPiece(destination, piece.type, piece.color);
          }
        }
        refreshBoard();
        return;
      }

      const legalDestinations = game.current.getLegalDestinations() as Map<Key, Key[]>;
      if (origin && origin !== destination && game.current.getPieceColor(origin)) {
        if (!legalDestinations.has(origin)) {
          selectedSquare.current = null;
          showIllegalMove();
        } else if (legalDestinations.has(destination)) {
          selectedSquare.current = destination;
        } else {
          selectedSquare.current = null;
          if (!legalDestinations.get(origin)?.includes(destination)) showIllegalMove();
        }
        return;
      }

      const selected = selectedSquare.current;
      if (selected && destination !== selected) {
        if (legalDestinations.has(destination)) {
          selectedSquare.current = destination;
        } else {
          selectedSquare.current = null;
          if (!legalDestinations.get(selected)?.includes(destination)) showIllegalMove();
        }
      } else {
        selectedSquare.current = legalDestinations.has(destination) ? destination : null;
      }
    };
    const element = boardElement.current;
    const onContextMenu = (event: MouseEvent) => {
      if (!isEditingPosition) return;
      event.preventDefault();
      const square = squareAt(event);
      if (square) {
        game.current.removePiece(square);
        refreshBoard();
      }
    };
    element.addEventListener('mousedown', onPointerDown, true);
    element.addEventListener('touchstart', onPointerDown, { capture: true, passive: true });
    element.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('mouseup', onPointerUp, true);
    document.addEventListener('touchend', onPointerUp, true);

    return () => {
      element.removeEventListener('mousedown', onPointerDown, true);
      element.removeEventListener('touchstart', onPointerDown, true);
      element.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('mouseup', onPointerUp, true);
      document.removeEventListener('touchend', onPointerUp, true);
      chessground.destroy();
      board.current = null;
    };
  }, [eraseEditPiece, isEditingPosition, makeMove, playerSide, refreshBoard, selectedEditPiece, showIllegalMove]);

  const startNewGame = (side: Color = playerSide) => {
    engine.current?.stop();
    isEditingRef.current = false;
    setIsEditingPosition(false);
    playerColor.current = side;
    setPlayerSide(side);
    game.current.reset();
    setIllegalMove(false);
    selectedSquare.current = null;
    refreshBoard();
    if (side === 'black' && engineState === 'ready') {
      engine.current?.search(game.current.fen, level);
    }
  };

  const beginPositionEditing = () => {
    engine.current?.stop();
    isEditingRef.current = true;
    setIsEditingPosition(true);
    setEditTurn(game.current.turn);
    setSelectedEditPiece(null);
    setEraseEditPiece(false);
    refreshBoard();
  };

  const finishPositionEditing = () => {
    isEditingRef.current = false;
    setIsEditingPosition(false);
    game.current.setNextTurn(editTurn);
    setSelectedEditPiece(null);
    setEraseEditPiece(false);
    refreshBoard();
    if (editTurn !== (playerSide === 'white' ? 'w' : 'b') && engineState === 'ready') {
      engine.current?.search(game.current.fen, level);
    }
  };

  const clearPosition = () => {
    game.current.clearPosition();
    game.current.setNextTurn(editTurn);
    refreshBoard();
  };

  useEffect(() => {
    if (playerSide === 'black' && moveCount === 0 && engineState === 'ready') {
      engine.current?.search(game.current.fen, level);
    }
  }, [engineState, level, moveCount, playerSide]);

  const currentTurn = game.current.turn === 'w' ? 'white' : 'black';
  const engineThinking = engineState === 'thinking';
  const moveHistory = game.current.getVerboseHistory();
  const pieceNames: Record<string, string> = {
    p: 'Peão',
    n: 'Cavalo',
    b: 'Bispo',
    r: 'Torre',
    q: 'Dama',
    k: 'Rei',
  };
  const statusText =
    gameStatus === 'checkmate'
      ? `Xeque-mate — ${currentTurn === 'white' ? 'pretas' : 'brancas'} vencem`
      : gameStatus === 'stalemate'
        ? 'Empate por afogamento'
        : gameStatus === 'draw'
          ? 'Partida empatada'
          : gameStatus === 'check'
            ? 'Xeque'
            : engineThinking
              ? 'Stockfish está pensando…'
              : currentTurn === playerSide
                ? 'Sua vez'
                : 'Vez do Stockfish';

  return (
    <main className="min-h-screen bg-[#161512] text-[#e8e6e3]">
      <header className="flex h-16 items-center justify-between border-b border-white/10 px-5 sm:px-8">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#81b64c] text-2xl text-[#161512]">
            ♞
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-wide">XADREZ</h1>
            <p className="text-[11px] text-[#8f8d89]">Fundação de jogo</p>
          </div>
        </div>
        <nav className="flex items-center gap-1" aria-label="Menu principal">
          <button
            className={`main-nav-button ${activePage === 'play' ? 'active' : ''}`}
            aria-current={activePage === 'play' ? 'page' : undefined}
            onClick={() => setActivePage('play')}
          >
            Jogar
          </button>
          <button
            className={`main-nav-button ${activePage === 'analysis' ? 'active' : ''}`}
            aria-current={activePage === 'analysis' ? 'page' : undefined}
            onClick={() => setActivePage('analysis')}
          >
            Análise
          </button>
        </nav>
      </header>

      <div className={`${activePage === 'play' ? '' : 'hidden'} mx-auto grid max-w-6xl gap-8 px-4 py-8 md:grid-cols-[minmax(0,660px)_300px] md:items-center md:px-8`}>
        <section className="mx-auto w-full max-w-[660px]">
          <div className="mb-3 flex items-center gap-3 rounded-lg bg-[#262522] px-4 py-3">
            <div className={`player-icon ${currentTurn === 'black' ? 'piece-black' : ''}`}>♟</div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">
                {currentTurn === playerSide ? 'Você' : 'Stockfish'}
              </p>
              <p className="text-xs text-[#a6a39d]">{statusText}</p>
            </div>
            {engineThinking && <span className="thinking-dot" aria-label="Pensando" />}
          </div>
          <div className="board-frame">
            <div ref={boardElement} className="chess-board" aria-label="Tabuleiro de xadrez" />
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-[#8f8d89]">
            <span>{playerSide === 'white' ? '♙ Brancas' : '♟ Pretas'} — você</span>
            <span>{moveCount === 0 ? 'Nova partida' : `${Math.ceil(moveCount / 2)} lances`}</span>
          </div>
        </section>

        <aside className="rounded-xl border border-white/10 bg-[#211f1c] p-5">
          <div className="mb-5">
            <h2 className="text-base font-bold">Jogar contra Stockfish</h2>
            <p className="mt-1 text-xs leading-5 text-[#a6a39d]">
              Motor de xadrez real, executado localmente no navegador.
            </p>
          </div>

          {!isEditingPosition ? (
            <button className="edit-position-button mb-5" onClick={beginPositionEditing}>
              <span aria-hidden="true">✎</span>
              Editar posição
            </button>
          ) : (
            <div className="position-editor mb-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#c5c3bd]">
                  Editar posição
                </h3>
                <button className="text-xs font-bold text-[#a5cf74]" onClick={finishPositionEditing}>
                  Concluir
                </button>
              </div>

              <p className="mb-2 text-[11px] text-[#a6a39d]">Próximo lance</p>
              <div className="edit-turn-menu mb-3">
                <button
                  className={editTurn === 'w' ? 'active' : ''}
                  onClick={() => setEditTurn('w')}
                >
                  ♙ Brancas
                </button>
                <button
                  className={editTurn === 'b' ? 'active' : ''}
                  onClick={() => setEditTurn('b')}
                >
                  ♟ Pretas
                </button>
              </div>

              <p className="mb-2 text-[11px] text-[#a6a39d]">
                Selecione uma peça e clique no tabuleiro
              </p>
              <div className="piece-palette">
                {([
                  ['p', '♙', '♟'], ['n', '♘', '♞'], ['b', '♗', '♝'], ['r', '♖', '♜'], ['q', '♕', '♛'], ['k', '♔', '♚'],
                ] as const).map(([type, whiteSymbol, blackSymbol]) =>
                  (['w', 'b'] as const).map((color) => (
                    <button
                      key={`${color}-${type}`}
                      className={`${selectedEditPiece?.type === type && selectedEditPiece.color === color ? 'active' : ''} ${color === 'b' ? 'black-piece' : ''}`}
                      title={`${color === 'w' ? 'Brancas' : 'Pretas'} — ${pieceNames[type]}`}
                      onClick={() => {
                        setEraseEditPiece(false);
                        setSelectedEditPiece({ type, color });
                      }}
                    >
                      {color === 'w' ? whiteSymbol : blackSymbol}
                    </button>
                  )),
                )}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  className={`erase-button ${eraseEditPiece ? 'active' : ''}`}
                  onClick={() => {
                    setEraseEditPiece(true);
                    setSelectedEditPiece(null);
                  }}
                >
                  Apagar casa
                </button>
                <button className="clear-button" onClick={clearPosition}>
                  Limpar tabuleiro
                </button>
              </div>
            </div>
          )}

          <div className="mb-5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#c5c3bd]">
                Histórico de lances
              </h3>
              <span className="text-[10px] text-[#8f8d89]">
                {moveHistory.length} {moveHistory.length === 1 ? ' lance' : ' lances'}
              </span>
            </div>
            <div className="move-history" aria-label="Histórico da partida">
              {moveHistory.length === 0 ? (
                <p className="px-2 py-5 text-center text-xs text-[#77746f]">
                  Nenhum lance realizado
                </p>
              ) : (
                Array.from({ length: Math.ceil(moveHistory.length / 2) }, (_, index) => {
                  const whiteMove = moveHistory[index * 2];
                  const blackMove = moveHistory[index * 2 + 1];
                  const renderMove = (move: typeof moveHistory[number]) => (
                    <div className="move-detail">
                      <span className="move-san">{move.san}</span>
                      <span className="move-route" title={`${pieceNames[move.piece]} de ${move.from} para ${move.to}`}>
                        {move.from} → {move.to}
                      </span>
                    </div>
                  );

                  return (
                    <div className="move-row" key={index}>
                      <span className="move-number">{index + 1}.</span>
                      {whiteMove ? renderMove(whiteMove) : <span />}
                      {blackMove ? renderMove(blackMove) : <span />}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <label className="mb-2 block text-xs font-semibold text-[#c5c3bd]" htmlFor="side">
            Seu lado
          </label>
          <select
            id="side"
            className="control-select mb-5"
            value={playerSide}
            onChange={(event) => startNewGame(event.target.value as Color)}
          >
            <option value="white">Brancas</option>
            <option value="black">Pretas</option>
          </select>

          <div className="mb-2 flex items-center justify-between">
            <label className="text-xs font-semibold text-[#c5c3bd]" htmlFor="level">
              Dificuldade
            </label>
            <span className="rounded bg-[#34322e] px-2 py-1 text-xs font-bold text-[#a5cf74]">
              {level} / 20
            </span>
          </div>
          <input
            id="level"
            className="level-slider mb-1"
            type="range"
            min="1"
            max="20"
            value={level}
            onChange={(event) => setLevel(Number(event.target.value))}
          />
          <div className="mb-6 flex justify-between text-[10px] text-[#8f8d89]">
            <span>Iniciante</span>
            <span>Avançado</span>
          </div>

          <button className="primary-button" onClick={() => startNewGame()}>
            Nova partida
          </button>
          <div className="mt-4 flex items-center gap-2 text-xs text-[#a6a39d]" aria-live="polite">
            <span className={`engine-indicator ${engineState}`} />
            {engineState === 'loading'
              ? 'Carregando Stockfish…'
              : engineState === 'error'
                ? 'Falha ao carregar o motor'
                : engineThinking
                  ? 'Stockfish está pensando…'
                  : 'Stockfish pronto'}
          </div>
          {engineState === 'error' && (
            <p className="mt-2 text-xs text-red-300">Verifique se os arquivos do motor foram carregados.</p>
          )}
          <div className="mt-5 h-5 text-center text-xs text-[#e7b45a]" aria-live="polite">
            {illegalMove ? 'Movimento ilegal' : ''}
          </div>
          {gameStatus !== 'playing' && gameStatus !== 'check' && (
            <p className="mt-2 text-center text-sm font-semibold text-[#a5cf74]">{statusText}</p>
          )}
        </aside>
      </div>
      <AnalysisPage active={activePage === 'analysis'} />
    </main>
  );
}

export default App;

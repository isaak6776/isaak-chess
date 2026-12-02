import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Color, Key } from 'chessground/types';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
import { DEFAULT_POSITION } from 'chess.js';
import { ChessGame, type GameStatus } from '../game/chessGame';
import { StockfishEngine, type EngineState } from '../engine/stockfish';
import { BOT_LEVELS } from '../engine/botLevels';
import {
  DRAW_OFFER_LIMIT,
  DrawOfferGuard,
  evaluateDrawPosition,
  shouldAcceptDrawOffer,
} from '../engine/drawOffer';
import AnalysisPage from '../analysis/AnalysisPage';
import ReviewPage from '../review/ReviewPage';
import { exportPgn, movesForLine } from '../analysis/analysisModel';
import {
  loadActiveGame,
  loadGameHistory,
  parseReviewPgn,
  saveCompletedGame,
  saveInProgressGame,
  type GameEndReason,
  type SavedGame,
} from '../review/reviewModel';
import EntryScreen from '../platform/EntryScreen';
import BotSelectionPage from '../platform/BotSelectionPage';
import ProfilePanel from '../platform/ProfilePanel';
import {
  eloCategory,
  loadSessionProfile,
  logoutAccount,
  recordGameResult,
  type PlayerProfile,
  updateBotPreference,
} from '../platform/accountStore';
import {
  PERSONALITY_BOTS,
  type PersonalityBot,
} from '../engine/personalityBots';
import {
  ALIEN_GAMBIT_MASTER,
  ALIEN_GAMBIT_MASTER_ID,
  alienGambitBookMoves,
  loadAlienGambitSettings,
  saveAlienGambitSettings,
  type AlienGambitSettings,
  type SelectableBotId,
} from '../engine/alienGambitMaster';

const OnlineChessPage = lazy(() => import('../online/OnlineChessPage'));

type GameResult = '1-0' | '0-1' | '1/2-1/2';

interface FinalOutcome {
  title: string;
  details: string;
  result: GameResult;
  termination: GameEndReason;
  pgn: string;
}

function pgnWithResult(pgn: string, result: GameResult): string {
  return pgn
    .replace(/\[Result "(?:1-0|0-1|1\/2-1\/2|\*)"\]/, `[Result "${result}"]`)
    .replace(/(?:1-0|0-1|1\/2-1\/2|\*)\s*$/, result);
}

function positionRepetitions(
  fen: string,
  history: Array<{ before: string; after: string }>,
): number {
  const identity = fen.split(' ').slice(0, 4).join(' ');
  const positions = history.length
    ? [history[0]?.before ?? fen, ...history.map((move) => move.after)]
    : [fen];
  return positions.filter((position) => position.split(' ').slice(0, 4).join(' ') === identity).length;
}

function restoreGame(saved: SavedGame | null): ChessGame {
  const restored = new ChessGame();
  if (!saved?.pgn) return restored;

  try {
    const parsed = parseReviewPgn(saved.pgn);
    for (const move of parsed.moves) {
      const result = restored.play(move.from, move.to, move.promotion);
      if (!result.ok) throw new Error('A partida salva contém um lance inválido.');
    }
    return restored;
  } catch (reason) {
    console.error('Não foi possível restaurar a partida salva.', reason);
    return new ChessGame();
  }
}

function App() {
  const [account, setAccount] = useState<PlayerProfile | null>(() => loadSessionProfile());
  const [guest, setGuest] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [activePage, setActivePage] = useState<'home' | 'play' | 'analysis' | 'review' | 'bots' | 'online'>('home');
  const [onlineVisited, setOnlineVisited] = useState(false);
  const [initialGame] = useState(() => {
    const saved = account ? loadActiveGame() : null;
    return { saved, game: restoreGame(saved) };
  });
  const boardElement = useRef<HTMLDivElement>(null);
  const board = useRef<Api | null>(null);
  const game = useRef(initialGame.game);
  const engine = useRef<StockfishEngine | null>(null);
  const drawOfferGuard = useRef(new DrawOfferGuard());
  const playerColor = useRef<Color>(initialGame.saved?.playerSide ?? 'white');
  const gameEnded = useRef(false);
  const selectedSquare = useRef<Key | null>(null);
  const pointerOrigin = useRef<Key | null>(null);
  const illegalMoveTimeout = useRef<number | undefined>(undefined);
  const isEditingRef = useRef(false);
  const isStandardGame = useRef(true);
  const restoredGamePending = useRef(Boolean(initialGame.saved));
  const [completedGames, setCompletedGames] = useState<SavedGame[]>(() => account ? loadGameHistory() : []);
  const [playerSide, setPlayerSide] = useState<Color>(initialGame.saved?.playerSide ?? 'white');
  const [level, setLevel] = useState(initialGame.saved?.level ?? 10);
  const [selectedBotId, setSelectedBotId] = useState<SelectableBotId | null>(
    () => account?.preferredBotId ?? null,
  );
  const [alienSettings, setAlienSettings] = useState<AlienGambitSettings>(
    () => loadAlienGambitSettings(),
  );
  const levelRef = useRef(level);
  levelRef.current = level;
  const [engineState, setEngineState] = useState<EngineState>('loading');
  const [gameStatus, setGameStatus] = useState<GameStatus>(() => game.current.status);
  const [illegalMove, setIllegalMove] = useState(false);
  const [moveCount, setMoveCount] = useState(() => game.current.getSanHistory().length);
  const [isEditingPosition, setIsEditingPosition] = useState(false);
  const [showRestoredNotice, setShowRestoredNotice] = useState(Boolean(initialGame.saved));
  const [finalOutcome, setFinalOutcome] = useState<FinalOutcome | null>(null);
  const [drawOfferState, setDrawOfferState] = useState<'idle' | 'analyzing' | 'declined' | 'error'>('idle');
  const [reviewRequest, setReviewRequest] = useState<{ id: number; pgn: string } | null>(null);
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
            : !currentGame.isGameOver &&
                !gameEnded.current &&
                currentGame.turn === (playerColor.current === 'white' ? 'w' : 'b')
            ? playerColor.current
            : undefined,
        dests: currentGame.getLegalDestinations() as Map<Key, Key[]>,
      },
    });
    setGameStatus(currentGame.status);
    setMoveCount(currentGame.getSanHistory().length);
  }, []);

  const finishGame = useCallback((
    result: GameResult,
    termination: GameEndReason,
    title: string,
    details: string,
  ) => {
    if (gameEnded.current) return;
    gameEnded.current = true;
    engine.current?.stop();
    const pgn = exportPgn(
      DEFAULT_POSITION,
      movesForLine(game.current.getVerboseHistory()),
    );
    const finalPgn = pgnWithResult(pgn, result);
    if (isStandardGame.current && account) {
      try {
        setCompletedGames(saveCompletedGame(finalPgn, result, termination));
      } catch (reason) {
        console.error('Não foi possível registrar o resultado da partida.', reason);
      }
      const whiteScore: 0 | 0.5 | 1 = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
      const playerScore: 0 | 0.5 | 1 = playerColor.current === 'white'
        ? whiteScore
        : whiteScore === 0.5 ? 0.5 : whiteScore === 1 ? 0 : 1;
      const selectedBot = PERSONALITY_BOTS.find((bot) => bot.id === selectedBotId);
      const configuredRating = Number(BOT_LEVELS[levelRef.current]?.elo.replace(/[^\d]/g, ''));
      const opponentElo = selectedBot?.elo ??
        (Number.isFinite(configuredRating) && configuredRating > 0 ? configuredRating : null);
      try {
        setAccount(recordGameResult(account.id, playerScore, opponentElo));
      } catch (reason) {
        console.error('Não foi possível atualizar o ELO da conta local.', reason);
      }
    }
    setFinalOutcome({ title, details, result, termination, pgn: finalPgn });
    setDrawOfferState('idle');
    refreshBoard();
  }, [account, refreshBoard, selectedBotId]);

  const persistCurrentGame = useCallback(() => {
    if (!account || !isStandardGame.current || gameEnded.current) return;

    const moves = movesForLine(game.current.getVerboseHistory());
    const pgn = moves.length > 0 ? exportPgn(DEFAULT_POSITION, moves) : '';
    try {
      if (game.current.isGameOver) {
        const status = game.current.status;
        if (status === 'checkmate') {
          const winner = game.current.turn === 'w' ? 'black' : 'white';
          finishGame(
            winner === 'white' ? '1-0' : '0-1',
            'checkmate',
            winner === 'white' ? 'Vitória das Brancas' : 'Vitória das Pretas',
            'Xeque-mate.',
          );
        } else {
          finishGame(
            '1/2-1/2',
            status === 'stalemate' ? 'stalemate' : 'draw',
            'Empate',
            status === 'stalemate' ? 'A partida terminou por afogamento.' : 'A partida terminou empatada.',
          );
        }
        return;
      }

      setCompletedGames(saveInProgressGame(pgn, playerColor.current, levelRef.current));
    } catch (reason) {
      console.error('Não foi possível salvar a partida em andamento.', reason);
    }
  }, [account, finishGame]);

  const applyEngineMove = useCallback((move: string) => {
    if (gameEnded.current) return;
    const from = move.slice(0, 2);
    const to = move.slice(2, 4);
    const promotion = move[4] ?? 'q';
    const result = game.current.play(from, to, promotion);
    if (result.ok) {
      refreshBoard();
      persistCurrentGame();
    }
  }, [persistCurrentGame, refreshBoard]);

  const requestBotMove = useCallback((difficulty: number, botId = selectedBotId) => {
    const legalMoves = game.current.legalMoves.map(
      ({ from, to, promotion }) => `${from}${to}${promotion ?? ''}`,
    );
    if (botId === ALIEN_GAMBIT_MASTER_ID) {
      const fen = game.current.fen;
      engine.current?.search(fen, difficulty, legalMoves, undefined, {
        settings: loadAlienGambitSettings(),
        bookMoves: alienGambitBookMoves(fen),
      });
      return;
    }
    const personalityBot = PERSONALITY_BOTS.find((bot) => bot.id === botId);
    if (personalityBot) {
      engine.current?.search(game.current.fen, difficulty, legalMoves, {
        id: personalityBot.id,
        elo: personalityBot.elo,
      });
      return;
    }
    engine.current?.search(game.current.fen, difficulty, legalMoves);
  }, [selectedBotId]);

  const makeMove = useCallback(
    (from: string, to: string) => {
      if (isEditingRef.current || gameEnded.current) return;
      setIllegalMove(false);
      const result = game.current.play(from, to);
      if (!result.ok) {
        showIllegalMove();
        refreshBoard();
        return;
      }

      refreshBoard();
      persistCurrentGame();
      if (!game.current.isGameOver && game.current.turn !== (playerColor.current === 'white' ? 'w' : 'b')) {
        requestBotMove(level);
      }
    },
    [level, persistCurrentGame, refreshBoard, requestBotMove, showIllegalMove],
  );

  useEffect(() => {
    if (
      gameStatus !== 'checkmate' &&
      gameStatus !== 'stalemate' &&
      gameStatus !== 'draw'
    ) {
      return;
    }
    if (moveCount === 0 || gameEnded.current) return;

    if (gameStatus === 'checkmate') {
      const winner = game.current.turn === 'w' ? 'black' : 'white';
      finishGame(
        winner === 'white' ? '1-0' : '0-1',
        'checkmate',
        winner === 'white' ? 'Vitória das Brancas' : 'Vitória das Pretas',
        'Xeque-mate.',
      );
    } else {
      finishGame(
        '1/2-1/2',
        gameStatus === 'stalemate' ? 'stalemate' : 'draw',
        'Empate',
        gameStatus === 'stalemate' ? 'A partida terminou por afogamento.' : 'A partida terminou empatada.',
      );
    }
  }, [finishGame, gameStatus, moveCount]);

  useEffect(() => {
    const stockfish = new StockfishEngine(
      setEngineState,
    applyEngineMove,
    );
    engine.current = stockfish;
    return () => {
      stockfish.destroy();
      engine.current = null;
    };
  }, [applyEngineMove]);

  useEffect(() => {
    if (!boardElement.current || activePage !== 'play') return;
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
  }, [activePage, eraseEditPiece, isEditingPosition, makeMove, playerSide, refreshBoard, selectedEditPiece, showIllegalMove]);

  const startNewGame = (side: Color = playerSide, botId: SelectableBotId | null = selectedBotId) => {
    engine.current?.stop();
    isEditingRef.current = false;
    isStandardGame.current = true;
    restoredGamePending.current = false;
    setShowRestoredNotice(false);
    gameEnded.current = false;
    setFinalOutcome(null);
    drawOfferGuard.current.reset();
    setDrawOfferState('idle');
    setIsEditingPosition(false);
    playerColor.current = side;
    setPlayerSide(side);
    setSelectedBotId(botId);
    game.current.reset();
    setIllegalMove(false);
    selectedSquare.current = null;
    refreshBoard();
    persistCurrentGame();
    if (side === 'black' && (engineState === 'ready' || level === 0 || botId)) {
      requestBotMove(level, botId);
    }
  };

  const beginPositionEditing = () => {
    engine.current?.stop();
    isStandardGame.current = false;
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
    if (
      editTurn !== (playerSide === 'white' ? 'w' : 'b') &&
      (engineState === 'ready' || level === 0)
    ) {
      requestBotMove(level);
    }
  };

  const clearPosition = () => {
    game.current.clearPosition();
    game.current.setNextTurn(editTurn);
    refreshBoard();
  };

  useEffect(() => {
    if (engineState !== 'ready' && (level !== 0 || selectedBotId !== null)) return;
    if (restoredGamePending.current) {
      restoredGamePending.current = false;
      if (
        !game.current.isGameOver &&
        game.current.turn !== (playerColor.current === 'white' ? 'w' : 'b')
      ) {
        requestBotMove(level);
      }
      return;
    }
    if (playerSide === 'black' && moveCount === 0) {
      requestBotMove(level);
    }
  }, [engineState, level, moveCount, playerSide, requestBotMove, selectedBotId]);

  const currentTurn = game.current.turn === 'w' ? 'white' : 'black';
  const botLevel = BOT_LEVELS[level] ?? BOT_LEVELS[10];
  const selectedBot = PERSONALITY_BOTS.find((bot) => bot.id === selectedBotId) ??
    (selectedBotId === ALIEN_GAMBIT_MASTER_ID ? ALIEN_GAMBIT_MASTER : null);
  const botName = selectedBot?.name ?? (level === 0 ? 'Bot aleatório' : `Stockfish · nível ${level}`);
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
                ? `${botName} está pensando…`
              : currentTurn === playerSide
                ? 'Sua vez'
                  : `Vez do ${botName}`;

  const resignGame = () => {
    if (
      gameEnded.current ||
      game.current.isGameOver ||
      !window.confirm('Tem certeza que deseja desistir?')
    ) return;
    const winner = playerSide === 'white' ? 'Pretas' : 'Brancas';
    finishGame(
      playerSide === 'white' ? '0-1' : '1-0',
      'resignation',
      'Vitória por desistência',
      `Vitória das ${winner}.`,
    );
  };

  const offerDraw = async () => {
    if (gameEnded.current || game.current.isGameOver || engineThinking) return;
    const requestToken = drawOfferGuard.current.begin();
    if (requestToken === null) return;
    const fen = game.current.fen;
    const botColor = playerColor.current === 'white' ? 'b' : 'w';
    setDrawOfferState('analyzing');
    try {
      const evaluation = await evaluateDrawPosition(fen);
      if (!drawOfferGuard.current.isCurrent(requestToken)) return;
      if (gameEnded.current || game.current.fen !== fen) {
        setDrawOfferState('idle');
        return;
      }
      const accepts = shouldAcceptDrawOffer(
        fen,
        botColor,
        evaluation,
        positionRepetitions(fen, game.current.getVerboseHistory()),
      );
      if (accepts) {
        finishGame(
          '1/2-1/2',
          'agreement',
          'Empate',
          `O bot aceitou a oferta de empate (avaliação Stockfish, profundidade ${evaluation.depth}).`,
        );
      } else {
        setDrawOfferState('declined');
      }
    } catch (reason) {
      console.error('Não foi possível avaliar a oferta de empate.', reason);
      if (drawOfferGuard.current.isCurrent(requestToken)) {
        setDrawOfferState('error');
      }
    } finally {
      if (drawOfferGuard.current.isCurrent(requestToken)) {
        drawOfferGuard.current.finish(requestToken);
      }
    }
  };

  const enterAccount = (profile: PlayerProfile) => {
    setAccount(profile);
    setGuest(false);
    setCompletedGames(loadGameHistory());
    const saved = loadActiveGame();
    gameEnded.current = false;
    isStandardGame.current = true;
    isEditingRef.current = false;
    setIsEditingPosition(false);
    setSelectedBotId(profile.preferredBotId);
    if (saved) {
      game.current = restoreGame(saved);
      playerColor.current = saved.playerSide ?? 'white';
      setPlayerSide(playerColor.current);
      setLevel(saved.level ?? 10);
      restoredGamePending.current = true;
      setShowRestoredNotice(true);
    } else {
      game.current = new ChessGame();
      playerColor.current = 'white';
      setPlayerSide('white');
      setShowRestoredNotice(false);
      restoredGamePending.current = false;
    }
    setGameStatus(game.current.status);
    setMoveCount(game.current.getSanHistory().length);
    setActivePage('home');
  };

  const continueAsGuest = () => {
    setAccount(null);
    setGuest(true);
    setCompletedGames([]);
    setSelectedBotId(null);
    game.current = new ChessGame();
    playerColor.current = 'white';
    setPlayerSide('white');
    gameEnded.current = false;
    isStandardGame.current = true;
    restoredGamePending.current = false;
    setShowRestoredNotice(false);
    setGameStatus(game.current.status);
    setMoveCount(0);
    setActivePage('home');
  };

  const signOut = () => {
    logoutAccount();
    gameEnded.current = true;
    engine.current?.stop();
    setAccount(null);
    setGuest(false);
    setCompletedGames([]);
    setProfileOpen(false);
    setActivePage('home');
  };

  const challengeBot = (bot: PersonalityBot | typeof ALIEN_GAMBIT_MASTER) => {
    setLevel(0);
    levelRef.current = 0;
    setSelectedBotId(bot.id);
    if (account) setAccount(updateBotPreference(account.id, bot.id));
    setActivePage('play');
    startNewGame(playerSide, bot.id);
  };

  const selectStockfish = () => {
    setSelectedBotId(null);
    setLevel(10);
    levelRef.current = 10;
    if (account) setAccount(updateBotPreference(account.id, null));
    persistCurrentGame();
  };

  if (!account && !guest) {
    return <EntryScreen onEnter={enterAccount} onGuest={continueAsGuest} />;
  }

  return (
    <main className="min-h-screen bg-[#161512] text-[#e8e6e3]">
      <header className="site-header flex min-h-16 flex-wrap items-center justify-between gap-y-2 border-b border-white/10 px-5 py-2 sm:px-8">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#81b64c] text-2xl text-[#161512]">
            ♞
          </div>
          <div>
            <p className="owner-signature">DONO: isaak oni-chan🫣</p>
            <h1 className="text-sm font-bold tracking-wide">XADREZ</h1>
            <p className="text-[11px] text-[#8f8d89]">Fundação de jogo</p>
          </div>
        </div>
        <nav className="main-nav flex items-center gap-1" aria-label="Menu principal">
          <button
            className={`main-nav-button ${activePage === 'home' ? 'active' : ''}`}
            aria-current={activePage === 'home' ? 'page' : undefined}
            onClick={() => setActivePage('home')}
          >
            Início
          </button>
          <button
            className={`main-nav-button ${activePage === 'play' ? 'active' : ''}`}
            aria-current={activePage === 'play' ? 'page' : undefined}
            onClick={() => setActivePage('play')}
          >
            Jogar
          </button>
          <button
            className={`main-nav-button ${activePage === 'online' ? 'active' : ''}`}
            aria-current={activePage === 'online' ? 'page' : undefined}
            onClick={() => {
              setOnlineVisited(true);
              setActivePage('online');
            }}
          >
            Online
          </button>
          <button
            className={`main-nav-button ${activePage === 'bots' ? 'active' : ''}`}
            aria-current={activePage === 'bots' ? 'page' : undefined}
            onClick={() => setActivePage('bots')}
          >
            Bots
          </button>
          <button
            className={`main-nav-button ${activePage === 'analysis' ? 'active' : ''}`}
            aria-current={activePage === 'analysis' ? 'page' : undefined}
            onClick={() => setActivePage('analysis')}
          >
            Análise
          </button>
          <button
            className={`main-nav-button ${activePage === 'review' ? 'active' : ''}`}
            aria-current={activePage === 'review' ? 'page' : undefined}
            onClick={() => setActivePage('review')}
          >
            Revisar Partida
          </button>
        </nav>
        <div className="account-header">
          <button className="account-profile-button" onClick={() => setProfileOpen(true)}>
            <span className="account-avatar">
              {account?.avatar ? <img src={account.avatar} alt="" /> : account ? '♞' : '♟'}
            </span>
            <span>{account?.displayName ?? 'Convidado'}{account && <small>{account.elo} ELO · {eloCategory(account.elo)}</small>}</span>
          </button>
          <button className="account-logout-button" onClick={account ? signOut : () => setProfileOpen(true)}>
            {account ? 'Sair' : 'Perfil'}
          </button>
        </div>
      </header>

      <section className={`${activePage === 'home' ? '' : 'hidden'} home-page mx-auto max-w-6xl px-4 py-10 sm:px-8`}>
        <div className="home-welcome">
          <span className="home-knight" aria-hidden="true">♞</span>
          <div>
            <p className="home-eyebrow">ISAAK CHESS · ESTUDE NO SEU RITMO</p>
            <h2>Jogue. Analise. Evolua.</h2>
            <p>
              {account
                ? `Olá, ${account.displayName}. Seu progresso fica salvo neste navegador.`
                : 'Convidado: suas partidas e estatísticas não serão salvas.'}
            </p>
          </div>
        </div>

        <div className="home-options" aria-label="Opções disponíveis">
          <button className="home-option" onClick={() => setActivePage('bots')}>
            <span className="home-option-icon" aria-hidden="true">♛</span>
            <span className="home-option-title">Desafiar um bot</span>
            <span className="home-option-copy">Escolha entre sete adversários com estilos e configurações próprios.</span>
            <span className="home-option-action">Ver adversários →</span>
          </button>
          <button className="home-option" onClick={() => setActivePage('play')}>
            <span className="home-option-icon" aria-hidden="true">♟</span>
            <span className="home-option-title">Jogar contra o bot</span>
            <span className="home-option-copy">Enfrente Stockfish em 20 níveis ou experimente o nível aleatório.</span>
            <span className="home-option-action">Abrir jogo →</span>
          </button>
          <button
            className="home-option"
            onClick={() => {
              setOnlineVisited(true);
              setActivePage('online');
            }}
          >
            <span className="home-option-icon" aria-hidden="true">♟</span>
            <span className="home-option-title">Jogar online</span>
            <span className="home-option-copy">Encontre pessoas, escolha o relógio e desafie-se em variantes.</span>
            <span className="home-option-action">Procurar partida →</span>
          </button>
          <button className="home-option" onClick={() => setActivePage('analysis')}>
            <span className="home-option-icon" aria-hidden="true">⌕</span>
            <span className="home-option-title">Analisar posição ou PGN</span>
            <span className="home-option-copy">Importe PGN/FEN, navegue pelos lances e consulte as variantes do motor.</span>
            <span className="home-option-action">Abrir análise →</span>
          </button>
          <button className="home-option" onClick={() => setActivePage('review')}>
            <span className="home-option-icon" aria-hidden="true">▤</span>
            <span className="home-option-title">Revisar partida</span>
            <span className="home-option-copy">Revise jogos salvos ou cole um PGN para receber um relatório de lances.</span>
            <span className="home-option-action">Abrir revisão →</span>
          </button>
        </div>

        <section className="home-suggestions" aria-labelledby="home-suggestions-title">
          <div>
            <p className="home-eyebrow">IDEIAS PARA SUA PRÓXIMA SESSÃO</p>
            <h3 id="home-suggestions-title">Sugestões</h3>
          </div>
          <ul>
            <li><span>01</span>Compare como joga o bot nos níveis 0 e 20.</li>
            <li><span>02</span>Traga um PGN ou FEN de uma posição que queira entender.</li>
            <li><span>03</span>Depois de jogar, revise os lances e confira as principais alternativas.</li>
          </ul>
        </section>
      </section>

      <div className={activePage === 'bots' ? '' : 'hidden'}>
        <BotSelectionPage
          profile={account}
          guest={guest}
          selectedBot={selectedBotId}
          onSelect={(bot) => setSelectedBotId(bot.id)}
          onChallenge={challengeBot}
          settings={alienSettings}
          onSettingsChange={(settings) => setAlienSettings(saveAlienGambitSettings(settings))}
        />
      </div>

      <div className={`${activePage === 'play' ? '' : 'hidden'} mx-auto grid max-w-6xl gap-8 px-4 py-8 md:grid-cols-[minmax(0,660px)_300px] md:items-center md:px-8`}>
        <section className="mx-auto w-full max-w-[660px]">
          <div className="mb-3 flex items-center gap-3 rounded-lg bg-[#262522] px-4 py-3">
            <div className={`player-icon ${currentTurn === 'black' ? 'piece-black' : ''}`}>
              {currentTurn !== playerSide && selectedBot ? selectedBot.avatar : '♟'}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">
                {currentTurn === playerSide ? 'Você' : botName}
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
          {showRestoredNotice && (
            <p className="mt-2 text-xs text-[#a5cf74]" role="status">
              Partida em andamento restaurada automaticamente deste navegador.
            </p>
          )}
        </section>

        <aside className="rounded-xl border border-white/10 bg-[#211f1c] p-5">
          <div className="mb-5">
            <h2 className="text-base font-bold">Jogar contra o bot</h2>
            <p className="mt-1 text-xs leading-5 text-[#a6a39d]">
              {selectedBot
                ? `${selectedBot.name}${selectedBot.elo === null ? '' : ` · ${selectedBot.elo} ELO de referência`} · estilo ${selectedBot.personality.toLocaleLowerCase('pt-BR')}.`
                : 'Nível 0 joga aleatoriamente; nos demais níveis, Stockfish real roda localmente.'}
            </p>
          </div>

          {selectedBot && (
            <div className="selected-bot-panel">
              <span className={`bot-avatar bot-avatar-${selectedBot.style}`}>{selectedBot.avatar}</span>
              <div><strong>{selectedBot.name}{selectedBot.elo === null ? '' : ` · ${selectedBot.elo} ELO`}</strong><small>{selectedBot.personality} · {selectedBot.description}</small></div>
              <button onClick={() => setActivePage('bots')}>Trocar</button>
              <button
                disabled={engineThinking}
                onClick={selectStockfish}
              >
                Stockfish
              </button>
            </div>
          )}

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

          {!selectedBot && (
            <>
              <div className="mb-2 flex items-center justify-between">
                <label className="text-xs font-semibold text-[#c5c3bd]" htmlFor="level">
                  Dificuldade
                </label>
                <span className="rounded bg-[#34322e] px-2 py-1 text-xs font-bold text-[#a5cf74]">
                  {level} / 20 · {botLevel.elo === 'sem Elo' ? botLevel.elo : `${botLevel.elo} Elo`}
                </span>
              </div>
              <input
                id="level"
                className="level-slider mb-1"
                type="range"
                min="0"
                max="20"
                value={level}
                onChange={(event) => setLevel(Number(event.target.value))}
              />
              <div className="mb-6 flex justify-between text-[10px] text-[#8f8d89]">
                <span>0 · Aleatório</span>
                <span>20 · Força total</span>
              </div>
              <p className="mb-5 text-xs leading-5 text-[#a6a39d]" aria-live="polite">
                <strong className="text-[#c5c3bd]">{botLevel.title}:</strong> {botLevel.description}
                <br />
                Elo é uma estimativa e pode variar conforme posição e tempo de busca. Nível 0 não tem rating comparável.
              </p>
            </>
          )}

          <button className="primary-button" onClick={() => startNewGame()}>
            Nova partida
          </button>
          {!gameEnded.current && !isEditingPosition && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button className="clear-button" onClick={resignGame}>Desistir</button>
              <button
                className="edit-position-button"
                onClick={offerDraw}
                disabled={
                  drawOfferGuard.current.inFlight ||
                  drawOfferGuard.current.used >= DRAW_OFFER_LIMIT ||
                  engineThinking
                }
              >
                {drawOfferState === 'analyzing'
                  ? 'Avaliando…'
                  : engineThinking ? 'Aguarde o bot…'
                    : drawOfferGuard.current.used >= DRAW_OFFER_LIMIT
                      ? 'Limite de empates atingido'
                      : `Oferecer Empate (${drawOfferGuard.current.used}/${DRAW_OFFER_LIMIT})`}
              </button>
            </div>
          )}
          {drawOfferState === 'declined' && (
            <p className="mt-2 text-center text-xs text-[#e7b45a]" role="status">
              O bot recusou o empate.
            </p>
          )}
          {drawOfferState === 'error' && (
            <p className="mt-2 text-center text-xs text-red-300" role="alert">
              Não foi possível avaliar a oferta de empate.
            </p>
          )}
          <div className="mt-4 flex items-center gap-2 text-xs text-[#a6a39d]" aria-live="polite">
            <span className={`engine-indicator ${engineState}`} />
            {engineState === 'loading'
              ? 'Carregando Stockfish…'
              : engineState === 'error'
                ? 'Falha ao carregar o motor'
                : engineThinking
                  ? `${botName} está pensando…`
                    : selectedBot
                      ? `${selectedBot.name} pronto`
                      : level === 0
                    ? 'Bot aleatório pronto'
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
      {onlineVisited && (
        <div className={activePage === 'online' ? '' : 'hidden'}>
          <Suspense fallback={<p className="platform-page online-page" role="status">Carregando modo online…</p>}>
            <OnlineChessPage active={activePage === 'online'} />
          </Suspense>
        </div>
      )}
      <ReviewPage
        active={activePage === 'review'}
        history={completedGames}
        reviewRequest={reviewRequest}
      />
      {profileOpen && (
        <ProfilePanel
          profile={account}
          onClose={() => setProfileOpen(false)}
          onUpdate={setAccount}
        />
      )}
      {finalOutcome && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <section
            className="w-full max-w-md rounded-2xl border border-white/10 bg-[#211f1c] p-6 text-center shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="final-result-title"
          >
            <div className="mb-3 text-4xl" aria-hidden="true">♟</div>
            <h2 id="final-result-title" className="text-2xl font-extrabold">{finalOutcome.title}</h2>
            <p className="mt-2 text-sm text-[#a6a39d]">{finalOutcome.details}</p>
            <div className="mt-6 grid gap-2">
              <button className="primary-button" onClick={() => startNewGame()}>
                Jogar Novamente
              </button>
              <button
                className="edit-position-button"
                onClick={() => {
                  setFinalOutcome(null);
                  setActivePage('home');
                }}
              >
                Voltar ao Menu
              </button>
              <button
                className="edit-position-button"
                disabled={game.current.getSanHistory().length === 0}
                onClick={() => {
                  setReviewRequest({ id: Date.now(), pgn: finalOutcome.pgn });
                  setFinalOutcome(null);
                  setActivePage('review');
                }}
              >
                Analisar Partida
              </button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}

export default App;

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Color, Key } from 'chessground/types';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.brown.css';
import 'chessground/assets/chessground.cburnett.css';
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
  capturedMaterial,
  formatClock,
  identifyOpening,
  LOCAL_TIME_CONTROLS,
  type LocalTimeControl,
} from '../game/gameTools';
import {
  ALIEN_GAMBIT_MASTER,
  ALIEN_GAMBIT_MASTER_ID,
  alienGambitBookMoves,
  loadAlienGambitSettings,
  saveAlienGambitSettings,
  type AlienGambitSettings,
  type SelectableBotId,
} from '../engine/alienGambitMaster';
import TrainingPage from '../platform/TrainingPage';

const OnlineChessPage = lazy(() => import('../online/OnlineChessPage'));
const GAME_TIME_CONTROL_KEY = 'xadrez-base-time-control-v1';
const GAME_BOARD_THEME_KEY = 'xadrez-base-board-theme-v1';
const GAME_PIECE_THEME_KEY = 'xadrez-base-piece-theme-v1';
const GAME_SOUND_KEY = 'xadrez-base-game-sounds-v1';
type BoardTheme = 'classic' | 'ocean' | 'high-contrast';
type PieceTheme = 'classic' | 'high-contrast';
const PROMOTION_SYMBOLS = {
  white: { q: '♕', r: '♖', b: '♗', n: '♘' },
  black: { q: '♛', r: '♜', b: '♝', n: '♞' },
} as const;

function storedTimeControl(): LocalTimeControl {
  const saved = window.localStorage.getItem(GAME_TIME_CONTROL_KEY);
  return LOCAL_TIME_CONTROLS.find((control) => control.id === saved) ?? LOCAL_TIME_CONTROLS[0]!;
}

function storedBoardTheme(): BoardTheme {
  const saved = window.localStorage.getItem(GAME_BOARD_THEME_KEY);
  return saved === 'ocean' || saved === 'high-contrast' ? saved : 'classic';
}

function storedPieceTheme(): PieceTheme {
  return window.localStorage.getItem(GAME_PIECE_THEME_KEY) === 'high-contrast'
    ? 'high-contrast'
    : 'classic';
}

function playMoveSound(kind: 'move' | 'capture' | 'check' | 'end'): void {
  try {
    const AudioContextConstructor = window.AudioContext;
    if (!AudioContextConstructor) return;
    const context = new AudioContextConstructor();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const frequencies = { move: 480, capture: 300, check: 720, end: 220 };
    oscillator.frequency.value = frequencies[kind];
    oscillator.type = 'sine';
    gain.gain.setValueAtTime(0.055, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.09);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.09);
    window.setTimeout(() => void context.close(), 150);
  } catch {
    // Audio is an optional browser capability; a blocked sound must not interrupt a legal move.
  }
}

type GameResult = '1-0' | '0-1' | '1/2-1/2';

interface FinalOutcome {
  title: string;
  details: string;
  result: GameResult;
  termination: GameEndReason;
  pgn: string;
}

function pgnWithResult(pgn: string, result: GameResult): string {
  if (!pgn.trim()) return `[Result "${result}"]\n\n${result}`;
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
  if (!saved?.pgn) return new ChessGame();

  try {
    const parsed = parseReviewPgn(saved.pgn);
    const restored = new ChessGame(parsed.baseFen);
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
  const [activePage, setActivePage] = useState<'home' | 'play' | 'analysis' | 'review' | 'bots' | 'online' | 'training'>('home');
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
  const clockRemaining = useRef({ w: 0, b: 0 });
  const clockLastTick = useRef(Date.now());
  const clockStartedRef = useRef(false);
  const premove = useRef<{ from: string; to: string; position: string } | null>(null);
  const engineThinkingRef = useRef(false);
  const requestBotMoveRef = useRef<(difficulty: number) => void>(() => {});
  const selectedSquare = useRef<Key | null>(null);
  const pointerOrigin = useRef<Key | null>(null);
  const illegalMoveTimeout = useRef<number | undefined>(undefined);
  const isEditingRef = useRef(false);
  const isStandardGame = useRef(true);
  const restoredGamePending = useRef(Boolean(initialGame.saved));
  const [completedGames, setCompletedGames] = useState<SavedGame[]>(() => loadGameHistory());
  const [playerSide, setPlayerSide] = useState<Color>(initialGame.saved?.playerSide ?? 'white');
  const [boardOrientation, setBoardOrientation] = useState<Color>(initialGame.saved?.playerSide ?? 'white');
  const [boardTheme, setBoardTheme] = useState<BoardTheme>(() => storedBoardTheme());
  const [pieceTheme, setPieceTheme] = useState<PieceTheme>(() => storedPieceTheme());
  const [soundEnabled, setSoundEnabled] = useState(() => window.localStorage.getItem(GAME_SOUND_KEY) === 'true');
  const [timeControl, setTimeControl] = useState<LocalTimeControl>(() => storedTimeControl());
  const [clockNow, setClockNow] = useState(Date.now());
  const [clockStarted, setClockStarted] = useState(false);
  const [promotionRequest, setPromotionRequest] = useState<{ from: string; to: string } | null>(null);
  const [keyboardFrom, setKeyboardFrom] = useState('');
  const [keyboardTo, setKeyboardTo] = useState('');
  const [premoveLabel, setPremoveLabel] = useState('');
  const [reviewPly, setReviewPly] = useState<number | null>(null);
  const [gameNotice, setGameNotice] = useState('');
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
  const [reviewRequest, setReviewRequest] = useState<{
    id: number;
    pgn: string;
    gameId?: string;
  } | null>(null);
  const [analysisRequest, setAnalysisRequest] = useState<{ id: number; pgn: string } | null>(null);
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

  useEffect(() => {
    if (activePage !== 'review') setFinalOutcome(null);
  }, [activePage]);

  const refreshBoard = useCallback(() => {
    const currentGame = game.current;
    const displayedGame = reviewPly === null ? currentGame : currentGame.positionAtPly(reviewPly);
    const currentBoard = board.current;
    selectedSquare.current = null;
    if (!currentBoard) return;
    const lastMove = displayedGame.lastMove;
    currentBoard.set({
      fen: displayedGame.fen,
      orientation: boardOrientation,
      turnColor: displayedGame.turn === 'w' ? 'white' : 'black',
      check: displayedGame.status === 'check',
      lastMove: lastMove ? [lastMove.from as Key, lastMove.to as Key] : undefined,
      movable: {
        color:
          isEditingRef.current
            ? undefined
            : reviewPly === null &&
                !currentGame.isGameOver &&
                !gameEnded.current &&
                currentGame.turn === (playerColor.current === 'white' ? 'w' : 'b')
            ? playerColor.current
            : undefined,
        dests: displayedGame.getLegalDestinations() as Map<Key, Key[]>,
      },
    });
    setGameStatus(currentGame.status);
    setMoveCount(currentGame.getSanHistory().length);
  }, [boardOrientation, reviewPly]);

  const finishGame = useCallback((
    result: GameResult,
    termination: GameEndReason,
    title: string,
    details: string,
  ) => {
    if (gameEnded.current) return;
    gameEnded.current = true;
    clockStartedRef.current = false;
    setClockStarted(false);
    if (soundEnabled) playMoveSound('end');
    engine.current?.stop();
    const pgn = exportPgn(game.current.baseFen, movesForLine(game.current.getVerboseHistory()));
    const finalPgn = pgnWithResult(pgn, result);
    let completedGameId: string | undefined;
    const personality = PERSONALITY_BOTS.find((bot) => bot.id === selectedBotId);
    const opponent = selectedBotId === ALIEN_GAMBIT_MASTER_ID
      ? ALIEN_GAMBIT_MASTER.name
      : personality?.name ?? `Stockfish · nível ${levelRef.current}`;
    if (isStandardGame.current) {
      try {
        const savedGames = saveCompletedGame(finalPgn, result, termination, opponent);
        setCompletedGames(savedGames);
        completedGameId = savedGames.find((saved) =>
          saved.status === 'completed' && saved.pgn === finalPgn,
        )?.id;
      } catch (reason) {
        console.error('Não foi possível registrar o resultado da partida.', reason);
      }
    }
    if (isStandardGame.current && account) {
      const whiteScore: 0 | 0.5 | 1 = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
      const playerScore: 0 | 0.5 | 1 = playerColor.current === 'white'
        ? whiteScore
        : whiteScore === 0.5 ? 0.5 : whiteScore === 1 ? 0 : 1;
      const configuredRating = Number(BOT_LEVELS[levelRef.current]?.elo.replace(/[^\d]/g, ''));
      const opponentElo = personality?.elo ??
        (Number.isFinite(configuredRating) && configuredRating > 0 ? configuredRating : null);
      try {
        setAccount(recordGameResult(account.id, playerScore, opponentElo));
      } catch (reason) {
        console.error('Não foi possível atualizar o ELO da conta local.', reason);
      }
    }
    setFinalOutcome({ title, details, result, termination, pgn: finalPgn });
    setReviewRequest({ id: Date.now(), pgn: finalPgn, ...(completedGameId ? { gameId: completedGameId } : {}) });
    setActivePage('review');
    setDrawOfferState('idle');
    refreshBoard();
  }, [account, refreshBoard, selectedBotId, soundEnabled]);

  const persistCurrentGame = useCallback(() => {
    if (!isStandardGame.current || gameEnded.current) return;

    const moves = movesForLine(game.current.getVerboseHistory());
    const pgn = moves.length > 0 ? exportPgn(game.current.baseFen, moves) : '';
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

      const opponent = selectedBotId === ALIEN_GAMBIT_MASTER_ID
        ? ALIEN_GAMBIT_MASTER.name
        : PERSONALITY_BOTS.find((bot) => bot.id === selectedBotId)?.name ??
          `Stockfish · nível ${levelRef.current}`;
      setCompletedGames(saveInProgressGame(pgn, playerColor.current, levelRef.current, opponent));
    } catch (reason) {
      console.error('Não foi possível salvar a partida em andamento.', reason);
    }
  }, [finishGame, selectedBotId]);

  const commitClockForMove = useCallback((mover: 'w' | 'b') => {
    if (timeControl.baseSeconds === 0) return;
    const now = Date.now();
    if (clockStartedRef.current) {
      clockRemaining.current[mover] = Math.max(
        0,
        clockRemaining.current[mover] - (now - clockLastTick.current),
      );
      clockRemaining.current[mover] += timeControl.incrementSeconds * 1000;
    } else {
      clockStartedRef.current = true;
      setClockStarted(true);
    }
    clockLastTick.current = now;
    setClockNow(now);
  }, [timeControl]);

  const applyEngineMove = useCallback((move: string) => {
    if (gameEnded.current) return;
    const previousFen = game.current.fen;
    const mover = game.current.turn;
    const from = move.slice(0, 2);
    const to = move.slice(2, 4);
    const promotion = move[4] ?? 'q';
    const result = game.current.play(from, to, promotion);
    if (result.ok) {
      commitClockForMove(mover);
      if (soundEnabled) {
        playMoveSound(
          game.current.status === 'check' || game.current.status === 'checkmate'
            ? 'check'
            : result.move.isCapture() ? 'capture' : 'move',
        );
      }
      refreshBoard();
      persistCurrentGame();
      const queued = premove.current;
      if (queued) {
        premove.current = null;
        if (queued.position === previousFen && game.current.turn ===
          (playerColor.current === 'white' ? 'w' : 'b')) {
          const premoveResult = game.current.play(queued.from, queued.to);
          if (premoveResult.ok) {
            commitClockForMove(game.current.turn === 'w' ? 'b' : 'w');
            if (soundEnabled) {
              playMoveSound(
                game.current.status === 'check' || game.current.status === 'checkmate' ? 'check' :
                  premoveResult.move.isCapture() ? 'capture' : 'move',
              );
            }
            setPremoveLabel('');
            refreshBoard();
            persistCurrentGame();
            if (!game.current.isGameOver) requestBotMoveRef.current(level);
          } else {
            setPremoveLabel('Pré-jogada cancelada: lance inválido nesta posição.');
          }
        } else {
          setPremoveLabel('Pré-jogada cancelada: a posição mudou.');
        }
      }
    } else if (premove.current) {
      premove.current = null;
      setPremoveLabel('Pré-jogada cancelada: a posição mudou.');
    }
  }, [commitClockForMove, level, persistCurrentGame, refreshBoard, soundEnabled]);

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
  requestBotMoveRef.current = (difficulty) => requestBotMove(difficulty);

  const makeMove = useCallback(
    (from: string, to: string, promotion = 'q') => {
      if (isEditingRef.current || gameEnded.current || reviewPly !== null) return;
      setIllegalMove(false);
      const mover = game.current.turn;
      const result = game.current.play(from, to, promotion);
      if (!result.ok) {
        showIllegalMove();
        refreshBoard();
        return;
      }

      premove.current = null;
      setPremoveLabel('');
      commitClockForMove(mover);
      if (soundEnabled) {
        playMoveSound(
          game.current.status === 'check' || game.current.status === 'checkmate'
            ? 'check'
            : result.move.isCapture() ? 'capture' : 'move',
        );
      }
      refreshBoard();
      persistCurrentGame();
      if (!game.current.isGameOver && game.current.turn !== (playerColor.current === 'white' ? 'w' : 'b')) {
        requestBotMove(level);
      }
    },
    [commitClockForMove, level, persistCurrentGame, refreshBoard, requestBotMove, reviewPly, showIllegalMove, soundEnabled],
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
      (state) => {
        engineThinkingRef.current = state === 'thinking';
        setEngineState(state);
        if (state !== 'thinking' && premove.current && state === 'error') {
          premove.current = null;
          setPremoveLabel('Pré-jogada cancelada: o motor não conseguiu responder.');
        }
      },
    applyEngineMove,
    );
    engine.current = stockfish;
    return () => {
      stockfish.destroy();
      engine.current = null;
    };
  }, [applyEngineMove]);

  useEffect(() => {
    window.localStorage.setItem(GAME_TIME_CONTROL_KEY, timeControl.id);
  }, [timeControl]);

  useEffect(() => {
    if (clockStartedRef.current || moveCount > 0) return;
    const initialTime = timeControl.baseSeconds * 1000;
    clockRemaining.current = { w: initialTime, b: initialTime };
    clockLastTick.current = Date.now();
    setClockNow(Date.now());
  }, [moveCount, timeControl]);

  useEffect(() => {
    if (!clockStarted || timeControl.baseSeconds === 0) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClockNow(now);
      if (gameEnded.current || game.current.isGameOver) return;
      const side = game.current.turn;
      const remaining = clockRemaining.current[side] - (now - clockLastTick.current);
      if (remaining <= 0) {
        clockRemaining.current[side] = 0;
        const winner = side === 'w' ? 'black' : 'white';
        const draw = game.current.isInsufficientMaterial;
        finishGame(
          draw ? '1/2-1/2' : winner === 'white' ? '1-0' : '0-1',
          'timeout',
          draw ? 'Empate por tempo' : 'Vitória pelo tempo',
          draw ? 'O relógio zerou, mas o adversário não tinha material para dar mate.' : `Vitória das ${winner === 'white' ? 'brancas' : 'pretas'} pelo tempo.`,
        );
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [clockStarted, finishGame, moveCount, timeControl]);

  useEffect(() => {
    window.localStorage.setItem(GAME_BOARD_THEME_KEY, boardTheme);
  }, [boardTheme]);

  useEffect(() => {
    window.localStorage.setItem(GAME_PIECE_THEME_KEY, pieceTheme);
  }, [pieceTheme]);

  useEffect(() => {
    window.localStorage.setItem(GAME_SOUND_KEY, String(soundEnabled));
  }, [soundEnabled]);

  useEffect(() => {
    if (!boardElement.current || activePage !== 'play') return;
    const displayedGame = reviewPly === null ? game.current : game.current.positionAtPly(reviewPly);
    const chessground = Chessground(boardElement.current, {
      fen: displayedGame.fen,
      orientation: boardOrientation,
      coordinates: true,
      animation: { enabled: true, duration: 180 },
      movable: {
        color: 'white',
        dests: displayedGame.getLegalDestinations() as Map<Key, Key[]>,
        events: {
            after: (origin, destination) => {
              const piece = game.current.getPiece(origin);
              if (
                piece?.type === 'p' &&
                ((piece.color === 'w' && destination[1] === '8') ||
                  (piece.color === 'b' && destination[1] === '1'))
              ) {
                setPromotionRequest({ from: origin, to: destination });
                return;
              }
              makeMove(origin, destination);
            },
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
      const file = boardOrientation === 'white' ? column : 7 - column;
      const rank = boardOrientation === 'white' ? 7 - row : row;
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

      if (reviewPly !== null) return;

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
      if (engineThinkingRef.current) {
        const selected = selectedSquare.current;
        if (
          selected &&
          selected !== destination &&
          game.current.getPieceColor(selected) === (playerColor.current === 'white' ? 'w' : 'b')
        ) {
          premove.current = { from: selected, to: destination, position: game.current.fen };
          setPremoveLabel(`Pré-jogada preparada: ${selected}–${destination}. Será validada após o lance do bot.`);
          selectedSquare.current = null;
          board.current?.selectSquare(null);
          return;
        }
        if (
          origin === destination &&
          game.current.getPieceColor(destination) === (playerColor.current === 'white' ? 'w' : 'b')
        ) {
          selectedSquare.current = destination;
          board.current?.selectSquare(destination);
          return;
        }
      }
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
  }, [activePage, boardOrientation, eraseEditPiece, isEditingPosition, makeMove, refreshBoard, reviewPly, selectedEditPiece, showIllegalMove]);

  const startNewGame = (side: Color = playerSide, botId: SelectableBotId | null = selectedBotId) => {
    setActivePage('play');
    engine.current?.stop();
    isEditingRef.current = false;
    isStandardGame.current = true;
    restoredGamePending.current = false;
    setShowRestoredNotice(false);
    gameEnded.current = false;
    setFinalOutcome(null);
    setPromotionRequest(null);
    setReviewPly(null);
    premove.current = null;
    setPremoveLabel('');
    clockRemaining.current = {
      w: timeControl.baseSeconds * 1000,
      b: timeControl.baseSeconds * 1000,
    };
    clockStartedRef.current = side === 'black' && timeControl.baseSeconds > 0;
    setClockStarted(clockStartedRef.current);
    clockLastTick.current = Date.now();
    setClockNow(Date.now());
    drawOfferGuard.current.reset();
    setDrawOfferState('idle');
    setIsEditingPosition(false);
    playerColor.current = side;
    setPlayerSide(side);
    setBoardOrientation(side);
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

  const undoOneMove = () => {
    engine.current?.stop();
    engineThinkingRef.current = false;
    const playerTurn = playerColor.current === 'white' ? 'w' : 'b';
    let undone = false;
    do {
      if (!game.current.undo()) break;
      undone = true;
    } while (game.current.turn !== playerTurn);
    if (!undone) return;
    gameEnded.current = false;
    setFinalOutcome(null);
    setPromotionRequest(null);
    setReviewPly(null);
    premove.current = null;
    setPremoveLabel('');
    clockStartedRef.current = false;
    setClockStarted(false);
    const initialTime = timeControl.baseSeconds * 1000;
    clockRemaining.current = { w: initialTime, b: initialTime };
    clockLastTick.current = Date.now();
    setClockNow(Date.now());
    drawOfferGuard.current.reset();
    refreshBoard();
    persistCurrentGame();
    if (game.current.turn !== playerTurn && !game.current.isGameOver) {
      clockStartedRef.current = timeControl.baseSeconds > 0;
      setClockStarted(clockStartedRef.current);
      requestBotMove(level);
    }
  };

  const restartGame = () => {
    if (game.current.getSanHistory().length > 0 &&
      !window.confirm('Reiniciar a partida e apagar os lances atuais?')) return;
    startNewGame();
  };

  const copyGamePgn = async () => {
    const rawPgn = exportPgn(game.current.baseFen, movesForLine(game.current.getVerboseHistory()));
    const pgn = finalOutcome ? pgnWithResult(rawPgn, finalOutcome.result) : rawPgn;
    try {
      await navigator.clipboard.writeText(pgn);
      setGameNotice('PGN copiado.');
    } catch (reason) {
      console.error('Não foi possível copiar o PGN.', reason);
      setGameNotice('Não foi possível copiar. Use Análise para exportar/baixar o PGN.');
    }
  };

  const downloadGamePgn = () => {
    const rawPgn = exportPgn(game.current.baseFen, movesForLine(game.current.getVerboseHistory()));
    const pgn = finalOutcome ? pgnWithResult(rawPgn, finalOutcome.result) : rawPgn;
    const url = URL.createObjectURL(new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `xadrez-${new Date().toISOString().slice(0, 10)}.pgn`;
    link.click();
    URL.revokeObjectURL(url);
    setGameNotice('PGN baixado.');
  };

  const analyzeCurrentGame = () => {
    const pgn = exportPgn(game.current.baseFen, movesForLine(game.current.getVerboseHistory()));
    setAnalysisRequest({ id: Date.now(), pgn });
    setActivePage('analysis');
  };

  const beginPositionEditing = () => {
    engine.current?.stop();
    game.current.resetToPosition(game.current.fen);
    gameEnded.current = false;
    setFinalOutcome(null);
    clockStartedRef.current = false;
    setClockStarted(false);
    premove.current = null;
    setPremoveLabel('');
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
    game.current.resetToPosition(game.current.fen);
    setSelectedEditPiece(null);
    setEraseEditPiece(false);
    refreshBoard();
    if (
      editTurn !== (playerSide === 'white' ? 'w' : 'b') &&
      (engineState === 'ready' || level === 0 || selectedBotId !== null)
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
  const legalMoveCandidates = game.current.legalMoves;
  const keyboardOrigins = [...new Set(legalMoveCandidates.map((move) => move.from))];
  const keyboardDestinations = legalMoveCandidates
    .filter((move) => move.from === keyboardFrom)
    .map((move) => move.to);
  const visibleHistory = reviewPly === null ? moveHistory : moveHistory.slice(0, reviewPly);
  const captured = capturedMaterial(visibleHistory);
  const openingName = identifyOpening(visibleHistory.map((move) => move.san));
  const clockValue = (side: 'w' | 'b') => {
    if (timeControl.baseSeconds === 0) return '—';
    const elapsed = clockStartedRef.current &&
      !gameEnded.current &&
      game.current.turn === side
      ? clockNow - clockLastTick.current
      : 0;
    return formatClock(clockRemaining.current[side] - elapsed);
  };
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
    setCompletedGames(loadGameHistory());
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
    setCompletedGames(loadGameHistory());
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
          <button
            className={`main-nav-button ${activePage === 'training' ? 'active' : ''}`}
            aria-current={activePage === 'training' ? 'page' : undefined}
            onClick={() => setActivePage('training')}
          >
            Treino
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
                : 'Convidado: partidas salvas localmente; perfil e rating pessoal ficam indisponíveis.'}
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
          <button className="home-option" onClick={() => setActivePage('training')}>
            <span className="home-option-icon" aria-hidden="true">♟</span>
            <span className="home-option-title">Treino tático</span>
            <span className="home-option-copy">Pratique xeque-mate em um lance com posições verificadas pelo motor de regras.</span>
            <span className="home-option-action">Resolver exercícios →</span>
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
          <div className={`board-frame board-theme-${boardTheme} piece-theme-${pieceTheme}`}>
            <div
              ref={boardElement}
              className="chess-board"
              aria-label="Tabuleiro de xadrez. Use as casas destacadas para escolher lances legais."
              role="application"
            />
          </div>
          {timeControl.baseSeconds > 0 && (
            <div className="game-clocks" aria-label="Relógio de xadrez">
              <span className={game.current.turn === 'w' && clockStarted ? 'active' : ''}>Brancas <strong>{clockValue('w')}</strong></span>
              <span className={game.current.turn === 'b' && clockStarted ? 'active' : ''}>Pretas <strong>{clockValue('b')}</strong></span>
            </div>
          )}
          <div className="game-board-actions">
            <button type="button" onClick={() => setBoardOrientation((side) => side === 'white' ? 'black' : 'white')}>
              Virar tabuleiro
            </button>
            <button
              type="button"
              onClick={undoOneMove}
              disabled={moveCount === 0 || gameEnded.current || isEditingPosition}
            >
              Desfazer lance
            </button>
            <button type="button" onClick={restartGame}>Reiniciar</button>
          </div>
          <details className="keyboard-move-controls">
            <summary>Jogar usando teclado ou leitor de tela</summary>
            <div className="keyboard-move-fields">
              <label>
                Origem
                <select
                  className="control-select"
                  value={keyboardFrom}
                  onChange={(event) => {
                    setKeyboardFrom(event.target.value);
                    setKeyboardTo('');
                  }}
                  disabled={engineThinking || gameEnded.current || reviewPly !== null}
                >
                  <option value="">Escolher casa</option>
                  {keyboardOrigins.map((square) => <option key={square} value={square}>{square}</option>)}
                </select>
              </label>
              <label>
                Destino
                <select
                  className="control-select"
                  value={keyboardTo}
                  onChange={(event) => setKeyboardTo(event.target.value)}
                  disabled={!keyboardFrom || engineThinking || gameEnded.current || reviewPly !== null}
                >
                  <option value="">Escolher casa</option>
                  {keyboardDestinations.map((square) => <option key={square} value={square}>{square}</option>)}
                </select>
              </label>
              <button
                type="button"
                className="primary-button"
                disabled={!keyboardFrom || !keyboardTo || engineThinking || gameEnded.current || reviewPly !== null}
                onClick={() => {
                  const move = legalMoveCandidates.find(
                    (candidate) => candidate.from === keyboardFrom && candidate.to === keyboardTo,
                  );
                  if (!move) return;
                  if (move.promotion) setPromotionRequest({ from: keyboardFrom, to: keyboardTo });
                  else makeMove(keyboardFrom, keyboardTo);
                  setKeyboardFrom('');
                  setKeyboardTo('');
                }}
              >
                Jogar lance
              </button>
            </div>
          </details>
          <div className="captured-material" aria-label="Peças capturadas">
            <span>Tomadas pelas brancas <strong>{captured.white.join(' ') || '—'}</strong></span>
            <span>Tomadas pelas pretas <strong>{captured.black.join(' ') || '—'}</strong></span>
          </div>
          {openingName && <p className="opening-label">Abertura: {openingName}</p>}
          {reviewPly !== null && (
            <p className="history-review-banner" role="status">
              Revendo após {reviewPly} {reviewPly === 1 ? 'lance' : 'lances'}.
              <button onClick={() => setReviewPly(null)}>Voltar à posição atual</button>
            </p>
          )}
          {moveCount > 0 && (
            <button className="history-start-button" onClick={() => setReviewPly(0)}>
              Rever posição inicial
            </button>
          )}
          {premoveLabel && <p className="premove-status" role="status">{premoveLabel}</p>}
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
                  const renderMove = (move: typeof moveHistory[number], ply: number) => (
                    <button
                      type="button"
                      className={`move-detail move-history-button ${reviewPly === ply ? 'active' : ''}`}
                      onClick={() => setReviewPly(ply)}
                      aria-label={`Rever após o lance ${ply}: ${move.san}`}
                    >
                      <span className="move-san">{move.san}</span>
                      <span className="move-route" title={`${pieceNames[move.piece]} de ${move.from} para ${move.to}`}>
                        {move.from} → {move.to}
                      </span>
                    </button>
                  );

                  return (
                    <div className="move-row" key={index}>
                      <span className="move-number">{index + 1}.</span>
                      {whiteMove ? renderMove(whiteMove, index * 2 + 1) : <span />}
                      {blackMove ? renderMove(blackMove, index * 2 + 2) : <span />}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <label className="mb-2 block text-xs font-semibold text-[#c5c3bd]" htmlFor="game-time-control">
            Relógio (próxima partida)
          </label>
          <select
            id="game-time-control"
            className="control-select mb-4"
            value={timeControl.id}
            disabled={clockStarted || moveCount > 0}
            onChange={(event) => {
              const next = LOCAL_TIME_CONTROLS.find((control) => control.id === event.target.value);
              if (next) setTimeControl(next);
            }}
          >
            {LOCAL_TIME_CONTROLS.map((control) => (
              <option key={control.id} value={control.id}>{control.label}</option>
            ))}
          </select>

          <div className="game-preferences">
            <label>
              <span>Tabuleiro</span>
              <select
                className="control-select"
                value={boardTheme}
                onChange={(event) => setBoardTheme(event.target.value as BoardTheme)}
              >
                <option value="classic">Clássico</option>
                <option value="ocean">Oceano</option>
                <option value="high-contrast">Alto contraste</option>
              </select>
            </label>
            <label>
              <span>Peças</span>
              <select
                className="control-select"
                value={pieceTheme}
                onChange={(event) => setPieceTheme(event.target.value as PieceTheme)}
              >
                <option value="classic">Clássicas</option>
                <option value="high-contrast">Alto contraste</option>
              </select>
            </label>
            <label className="sound-toggle">
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(event) => setSoundEnabled(event.target.checked)}
              />
              Sons de lances e partida
            </label>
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
          <div className="game-board-actions game-export-actions">
            <button type="button" onClick={() => void copyGamePgn()}>Copiar PGN</button>
            <button type="button" onClick={downloadGamePgn}>Baixar PGN</button>
            <button type="button" onClick={analyzeCurrentGame}>Analisar posição/partida</button>
          </div>
          {gameNotice && <p className="game-notice" role="status">{gameNotice}</p>}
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
      <AnalysisPage active={activePage === 'analysis'} initialPgn={analysisRequest} />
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
      <div className={activePage === 'training' ? '' : 'hidden'}>
        <TrainingPage active={activePage === 'training'} />
      </div>
      {profileOpen && (
        <ProfilePanel
          profile={account}
          onClose={() => setProfileOpen(false)}
          onUpdate={setAccount}
        />
      )}
      {finalOutcome && activePage === 'play' && (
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
                onClick={() => {
                  setFinalOutcome(null);
                  setActivePage('review');
                }}
              >
                Ver análise em andamento
              </button>
            </div>
          </section>
        </div>
      )}
      {promotionRequest && (
        <div className="promotion-overlay" role="presentation">
          <section
            className="promotion-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="promotion-title"
          >
            <h2 id="promotion-title">Escolha a peça da promoção</h2>
            <div className="promotion-options">
              {([
                ['q', 'Dama'],
                ['r', 'Torre'],
                ['b', 'Bispo'],
                ['n', 'Cavalo'],
              ] as const).map(([piece, name]) => (
                <button
                  type="button"
                  key={piece}
                  aria-label={`Promover a ${name}`}
                  onClick={() => {
                    makeMove(promotionRequest.from, promotionRequest.to, piece);
                    setPromotionRequest(null);
                  }}
                >
                  {PROMOTION_SYMBOLS[playerSide][piece]}
                  <span>{name}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="promotion-cancel"
              onClick={() => {
                setPromotionRequest(null);
                refreshBoard();
              }}
            >
              Cancelar
            </button>
          </section>
        </div>
      )}
    </main>
  );
}

export default App;

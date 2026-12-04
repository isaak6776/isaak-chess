import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Color, Key, Role } from 'chessground/types';
import { Chess } from 'chess.js';
import {
  exportPgn,
  fenWithTurn,
  movesForLine,
  parseFen,
  parsePgn,
  positionAt,
  uciMovesToSan,
  type AnalysisMove,
} from './analysisModel';
import {
  StockfishAnalysisEngine,
  type AnalysisEngineState,
  type EngineSearchStats,
  type EngineVariation,
} from '../engine/analysisEngine';

const INITIAL_FEN = new Chess().fen();
const EMPTY_FEN = '8/8/8/8/8/8/8/8 w - - 0 1';
const DEPTHS = [
  { depth: 8, label: '8' },
  { depth: 14, label: '14' },
  { depth: 18, label: '18' },
  { depth: 20, label: '20' },
  { depth: 25, label: '25' },
  { depth: 30, label: '30' },
  { depth: 35, label: '35' },
  { depth: 40, label: '40' },
  { depth: 45, label: '45' },
  { depth: 50, label: '50' },
] as const;
const PIECE_SET = [
  { role: 'pawn', white: '♙', black: '♟', name: 'Peão' },
  { role: 'knight', white: '♘', black: '♞', name: 'Cavalo' },
  { role: 'bishop', white: '♗', black: '♝', name: 'Bispo' },
  { role: 'rook', white: '♖', black: '♜', name: 'Torre' },
  { role: 'queen', white: '♕', black: '♛', name: 'Dama' },
  { role: 'king', white: '♔', black: '♚', name: 'Rei' },
] as const;

interface SelectedPiece {
  role: Role;
  color: Color;
}

interface PointerPoint {
  clientX: number;
  clientY: number;
}

interface SearchState {
  fen: string;
  depth: number;
  multipv: 1 | 3;
  enabled: boolean;
  ply: number;
}

function squareAt(
  event: MouseEvent | TouchEvent,
  element: HTMLDivElement,
): Key | null {
  const rect = element.getBoundingClientRect();
  const point: PointerPoint | undefined =
    'changedTouches' in event
      ? event.changedTouches[0] ?? event.touches[0]
      : event;
  if (
    !point ||
    point.clientX < rect.left ||
    point.clientX >= rect.right ||
    point.clientY < rect.top ||
    point.clientY >= rect.bottom
  ) {
    return null;
  }
  const file = Math.floor(((point.clientX - rect.left) / rect.width) * 8);
  const rank = 7 - Math.floor(((point.clientY - rect.top) / rect.height) * 8);
  return `${'abcdefgh'[file]}${rank + 1}` as Key;
}

function formatScore(
  variation: EngineVariation | undefined,
  turn: 'w' | 'b',
): { label: string; detail: string; whiteAdvantage: number } {
  if (!variation) return { label: '—', detail: 'Aguardando avaliação', whiteAdvantage: 0.5 };
  const score = turn === 'w' ? variation.score : -variation.score;
  if (variation.scoreType === 'mate') {
    const label = `#${score > 0 ? '+' : ''}${score}`;
    return {
      label,
      detail: 'Mate detectado',
      whiteAdvantage: score > 0 ? 1 : score < 0 ? 0 : 0.5,
    };
  }
  const pawns = score / 100;
  return {
    label: `${pawns > 0 ? '+' : ''}${pawns.toFixed(2)}`,
    detail: `${score > 0 ? '+' : ''}${score} centipawns`,
    whiteAdvantage: 1 / (1 + Math.exp(-score / 350)),
  };
}

function downloadText(contents: string, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

export default function AnalysisPage({
  active,
  initialPgn,
}: {
  active: boolean;
  initialPgn?: { id: number; pgn: string } | null;
}) {
  const boardElement = useRef<HTMLDivElement>(null);
  const board = useRef<Api | null>(null);
  const engine = useRef<StockfishAnalysisEngine | null>(null);
  const importedRequest = useRef<number | null>(null);
  const currentGame = useRef(new Chess());
  const isEditingRef = useRef(false);
  const pointerOrigin = useRef<Key | null>(null);
  const selectedPieceRef = useRef<SelectedPiece | null>(null);
  const eraseModeRef = useRef(false);
  const editTurnRef = useRef<'w' | 'b'>('w');
  const searchStateRef = useRef<SearchState>({
    fen: INITIAL_FEN,
    depth: 18,
    multipv: 1,
    enabled: true,
    ply: 0,
  });
  const [baseFen, setBaseFen] = useState(INITIAL_FEN);
  const [moves, setMoves] = useState<AnalysisMove[]>([]);
  const [ply, setPly] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [editingFen, setEditingFen] = useState(INITIAL_FEN);
  const [editTurn, setEditTurn] = useState<'w' | 'b'>('w');
  const [selectedPiece, setSelectedPiece] = useState<SelectedPiece | null>(null);
  const [eraseMode, setEraseMode] = useState(false);
  const [depth, setDepth] = useState(18);
  const [multipv, setMultipv] = useState<1 | 3>(1);
  const [analysisMode, setAnalysisMode] = useState<'quick' | 'deep' | 'custom'>('quick');
  const [analysisEnabled, setAnalysisEnabled] = useState(true);
  const [engineState, setEngineState] = useState<AnalysisEngineState>('loading');
  const [variations, setVariations] = useState<EngineVariation[]>([]);
  const [engineStats, setEngineStats] = useState<EngineSearchStats>({ depth: 0 });
  const [engineMessage, setEngineMessage] = useState('');
  const [pgnText, setPgnText] = useState('');
  const [fenText, setFenText] = useState('');
  const [error, setError] = useState('');

  const positionGame = useMemo(() => positionAt(baseFen, moves, ply), [baseFen, moves, ply]);
  const currentFen = isEditing ? editingFen : positionGame.fen();
  const legalDestinations = useMemo(() => {
    const destinations = new Map<Key, Key[]>();
    for (const move of positionGame.moves({ verbose: true })) {
      const origin = move.from as Key;
      const destination = move.to as Key;
      const current = destinations.get(origin) ?? [];
      if (!current.includes(destination)) current.push(destination);
      destinations.set(origin, current);
    }
    return destinations;
  }, [positionGame]);

  currentGame.current = positionGame;
  isEditingRef.current = isEditing;
  searchStateRef.current = {
    fen: currentFen,
    depth,
    multipv,
    enabled: analysisEnabled && !isEditing,
    ply,
  };
  selectedPieceRef.current = selectedPiece;
  eraseModeRef.current = eraseMode;
  editTurnRef.current = editTurn;

  useEffect(() => {
    if (!active) {
      engine.current?.destroy();
      engine.current = null;
      setEngineState('loading');
      setVariations([]);
      return;
    }

    const analysisEngine = new StockfishAnalysisEngine(
      (state, detail) => {
        setEngineState(state);
        if (detail) setEngineMessage(detail);
      },
      setVariations,
      setEngineStats,
    );
    engine.current = analysisEngine;
    return () => {
      analysisEngine.destroy();
      if (engine.current === analysisEngine) engine.current = null;
    };
  }, [active]);

  useEffect(() => {
    if (!active || !engine.current) return;
    if (analysisEnabled && !isEditing) {
      setEngineStats({ depth: 0 });
      engine.current.analyze(currentFen, depth, multipv);
    } else {
      engine.current.stop();
    }
  }, [active, analysisEnabled, currentFen, depth, isEditing, multipv]);

  useEffect(() => {
    if (!active || !boardElement.current) return;
    const element = boardElement.current;
    const api = Chessground(element, {
      fen: currentFen,
      orientation: 'white',
      coordinates: true,
      animation: { enabled: true, duration: 160 },
      movable: {
        color: 'both',
        dests: legalDestinations,
        events: {
          after: (origin, destination) => {
            if (isEditingRef.current) {
              const updatedFen = fenWithTurn(api.getFen(), editTurnRef.current);
              setEditingFen(updatedFen);
              return;
            }
            const game = currentGame.current;
            const currentPly = searchStateRef.current.ply;
            try {
              const move = game.move({ from: origin, to: destination, promotion: 'q' });
              const playedMove = movesForLine([move])[0];
              setMoves((currentMoves) => [
                ...currentMoves.slice(0, currentPly),
                playedMove,
              ]);
              setPly(currentPly + 1);
            } catch {
              api.set({ fen: game.fen() });
            }
          },
        },
      },
      draggable: { enabled: true, showGhost: true },
      selectable: { enabled: true },
    });
    board.current = api;

    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      pointerOrigin.current = squareAt(event, element);
    };
    const onPointerUp = (event: MouseEvent | TouchEvent) => {
      if (!isEditingRef.current) return;
      const square = squareAt(event, element);
      const origin = pointerOrigin.current;
      pointerOrigin.current = null;
      if (!square || (origin && origin !== square && api.state.pieces.has(origin))) return;
      if ('button' in event && event.button !== 0) return;

      if (eraseModeRef.current) {
        api.setPieces(new Map([[square, undefined]]));
      } else if (selectedPieceRef.current) {
        api.newPiece(selectedPieceRef.current, square);
      }
      const updatedFen = fenWithTurn(api.getFen(), editTurnRef.current);
      setEditingFen(updatedFen);
    };
    const onContextMenu = (event: MouseEvent) => {
      if (!isEditingRef.current) return;
      event.preventDefault();
      const square = squareAt(event, element);
      if (!square) return;
      api.setPieces(new Map([[square, undefined]]));
      setEditingFen(fenWithTurn(api.getFen(), editTurnRef.current));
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
      api.destroy();
      board.current = null;
    };
  }, [active]);

  useEffect(() => {
    if (!active || !board.current) return;
    board.current.set({
      fen: currentFen,
      turnColor: currentFen.split(' ')[1] === 'b' ? 'black' : 'white',
      movable: {
        free: isEditing,
        color: 'both',
        dests: isEditing ? new Map() : legalDestinations,
      },
    });
  }, [active, currentFen, isEditing, legalDestinations]);

  const goToPly = (nextPly: number) => {
    setPly(Math.max(0, Math.min(moves.length, nextPly)));
    setError('');
  };

  const importPgn = (text: string) => {
    try {
      const imported = parsePgn(text);
      setBaseFen(imported.baseFen);
      setMoves(imported.moves);
      setPly(imported.moves.length);
      setPgnText(text);
      setError('');
      setIsEditing(false);
      setAnalysisEnabled(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível importar o PGN.');
    }
  };

  useEffect(() => {
    if (!active || !initialPgn || importedRequest.current === initialPgn.id) return;
    importedRequest.current = initialPgn.id;
    importPgn(initialPgn.pgn);
  }, [active, initialPgn?.id, initialPgn?.pgn]);

  const importFen = (text: string) => {
    try {
      const fen = parseFen(text);
      setBaseFen(fen);
      setMoves([]);
      setPly(0);
      setFenText(fen);
      setError('');
      setIsEditing(false);
      setAnalysisEnabled(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível importar o FEN.');
    }
  };

  const onPgnFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setPgnText(text);
    importPgn(text);
    event.target.value = '';
  };

  const beginEditing = () => {
    engine.current?.stop();
    setVariations([]);
    setEditingFen(currentFen);
    setEditTurn(currentFen.split(' ')[1] === 'b' ? 'b' : 'w');
    setSelectedPiece(null);
    setEraseMode(false);
    setError('');
    setIsEditing(true);
  };

  const finishEditing = () => {
    try {
      const fen = parseFen(fenWithTurn(editingFen, editTurn));
      setBaseFen(fen);
      setMoves([]);
      setPly(0);
      setEditingFen(fen);
      setIsEditing(false);
      setError('');
      setAnalysisEnabled(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'A posição precisa ser válida para analisar.');
    }
  };

  const changeEditTurn = (turn: 'w' | 'b') => {
    setEditTurn(turn);
    setEditingFen((fen) => fenWithTurn(fen, turn));
  };

  const restoreInitialPosition = () => {
    setEditingFen(INITIAL_FEN);
    board.current?.set({ fen: INITIAL_FEN });
  };

  const clearBoard = () => {
    const emptyFen = fenWithTurn(EMPTY_FEN, editTurn);
    setEditingFen(emptyFen);
    board.current?.set({ fen: emptyFen });
  };

  const importCurrentPgn = () => importPgn(pgnText);
  const importCurrentFen = () => importFen(fenText);
  const exportCurrentPgn = () => {
    const text = exportPgn(baseFen, moves);
    setPgnText(text);
    downloadText(text, 'partida.pgn', 'application/x-chess-pgn');
    setError('');
  };
  const exportCurrentFen = () => {
    setFenText(currentFen);
    downloadText(currentFen, 'posicao.fen', 'text/plain');
    setError('');
  };

  const topVariation = variations.find((variation) => variation.multipv === 1);
  const score = formatScore(topVariation, positionGame.turn());
  const displayedDepth = topVariation?.depth ?? engineStats.depth;
  const formattedNps = engineStats.nps
    ? `${new Intl.NumberFormat('pt-BR').format(engineStats.nps)} nós/s`
    : '— nós/s';
  const applyAnalysisMode = (mode: 'quick' | 'deep') => {
    const nextDepth = mode === 'quick' ? 18 : 40;
    const nextMultipv = 1;
    setAnalysisMode(mode);
    setDepth(nextDepth);
    setMultipv(nextMultipv);
    setEngineStats({ depth: 0 });
  };

  return (
    <section className={`${active ? '' : 'hidden'} analysis-layout mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,650px)_minmax(310px,1fr)] lg:px-8`}>
      <div className="min-w-0">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold">Análise</h1>
            <p className="mt-1 text-xs text-[#9b9993]">
              Estude posições e partidas com Stockfish.
            </p>
          </div>
          <span className="max-w-[65%] rounded-full bg-[#302e2a] px-3 py-1 text-xs text-[#a5cf74]">
            {engineState === 'error'
              ? engineMessage || 'Motor indisponível'
              : engineState === 'loading'
                ? 'Carregando motor…'
                : engineState === 'analyzing'
                  ? `${analysisMode === 'quick' ? 'Rápida' : analysisMode === 'deep' ? 'Profunda' : 'Personalizada'} · d${displayedDepth || 0}/${depth} · ${formattedNps}`
                  : engineMessage || 'Stockfish pronto'}
          </span>
        </div>

        <div className="analysis-board-shell">
          <div ref={boardElement} className="analysis-board" aria-label="Tabuleiro de análise" />
        </div>

        <div className="analysis-navigation">
          <button onClick={() => goToPly(0)} disabled={ply === 0} aria-label="Primeira posição">|◀</button>
          <button onClick={() => goToPly(ply - 1)} disabled={ply === 0} aria-label="Lance anterior">◀</button>
          <span>{ply === 0 ? 'Posição inicial' : `Lance ${Math.ceil(ply / 2)}${ply % 2 ? '…' : '.'}`} / {Math.ceil(moves.length / 2)}</span>
          <button onClick={() => goToPly(ply + 1)} disabled={ply >= moves.length} aria-label="Próximo lance">▶</button>
          <button onClick={() => goToPly(moves.length)} disabled={ply >= moves.length} aria-label="Último lance">▶|</button>
        </div>

        <div className="analysis-move-list" aria-label="Lances da partida">
          {moves.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-[#77746f]">Importe uma partida ou faça lances no tabuleiro.</p>
          ) : (
            Array.from({ length: Math.ceil(moves.length / 2) }, (_, index) => {
              const whitePly = index * 2 + 1;
              const blackPly = whitePly + 1;
              return (
                <div className="analysis-move-row" key={index}>
                  <span>{index + 1}.</span>
                  {[whitePly, blackPly].map((movePly) => {
                    const move = moves[movePly - 1];
                    return move ? (
                      <button
                        key={movePly}
                        className={ply === movePly ? 'active' : ''}
                        aria-current={ply === movePly ? 'step' : undefined}
                        onClick={() => goToPly(movePly)}
                      >
                        {move.san}
                      </button>
                    ) : <span key={movePly} />;
                  })}
                </div>
              );
            })
          )}
        </div>
      </div>

      <aside className="analysis-sidebar">
        <section className="analysis-card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="analysis-section-title">Avaliação</h2>
            <span className="text-xs text-[#99968f]">
              {topVariation ? `Stockfish · d${displayedDepth}` : 'Aguardando análise'}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <div className="evaluation-track" aria-label={`Avaliação ${score.label}`}>
              <div className="evaluation-white" style={{ height: `${score.whiteAdvantage * 100}%` }} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="evaluation-score">{score.label}</p>
              <p className="mt-1 text-xs text-[#9b9993]">{score.detail}</p>
              <p className="mt-3 text-xs text-[#9b9993]">
                Profundidade <strong className="text-[#e8e6e3]">{displayedDepth || '—'}</strong>
              </p>
              <p className="mt-1 text-xs text-[#9b9993]">
                Velocidade <strong className="text-[#e8e6e3]">{formattedNps}</strong>
              </p>
            </div>
          </div>
        </section>

        <section className="analysis-card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="analysis-section-title">Análise do motor</h2>
            <button
              className={`analysis-toggle ${analysisEnabled ? 'is-on' : ''}`}
              onClick={() => setAnalysisEnabled((enabled) => !enabled)}
            >
              {analysisEnabled ? 'Pausar' : 'Retomar'}
            </button>
          </div>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <button
              className={`depth-option ${analysisMode === 'quick' ? 'active' : ''}`}
              onClick={() => applyAnalysisMode('quick')}
            >
              Análise rápida · d18
            </button>
            <button
              className={`depth-option ${analysisMode === 'deep' ? 'active' : ''}`}
              onClick={() => applyAnalysisMode('deep')}
            >
              Análise profunda · d40
            </button>
          </div>
          <div className="mb-3">
            <label className="engine-setting">
              Variações (MultiPV)
              <select
                value={multipv}
                onChange={(event) => {
                  const nextMultipv = Number(event.target.value) as 1 | 3;
                  setMultipv(nextMultipv);
                  setAnalysisMode(
                    depth === 18 && nextMultipv === 1
                      ? 'quick'
                      : depth === 40 && nextMultipv === 1 ? 'deep' : 'custom',
                  );
                  setEngineStats({ depth: 0 });
                }}
              >
                <option value={1}>1 · mais rápido</option>
                <option value={3}>3 · comparar</option>
              </select>
            </label>
          </div>
          <p className="mb-2 text-[11px] text-[#85827c]">Limite de profundidade</p>
          <div className="mb-4 grid grid-cols-2 gap-2">
            {DEPTHS.map((option) => (
              <button
                key={option.depth}
                className={`depth-option ${depth === option.depth ? 'active' : ''}`}
                onClick={() => {
                  setDepth(option.depth);
                  setAnalysisMode(
                    option.depth === 18 && multipv === 1
                      ? 'quick'
                      : option.depth === 40 && multipv === 1 ? 'deep' : 'custom',
                  );
                  setEngineStats({ depth: 0 });
                }}
              >
                d{option.label}
              </button>
            ))}
          </div>
          <p className="mb-4 text-[11px] text-[#85827c]">
            Stockfish Full 19 com NNUE. A análise profunda pode levar bastante tempo; interrompa e retome quando quiser.
          </p>

          <h3 className="analysis-subtitle">Melhor lance e variantes</h3>
          <div className="analysis-variations">
            {variations.length === 0 ? (
              <p className="py-3 text-xs text-[#85827c]">
                {engineState === 'error' ? 'Não foi possível iniciar o motor.' : 'Aguardando linhas do Stockfish…'}
              </p>
            ) : (
              variations.map((variation) => {
                const sanLine = uciMovesToSan(currentFen, variation.pv);
                const lineScore = formatScore(variation, positionGame.turn());
                return (
                  <div className="analysis-variation" key={variation.multipv}>
                    <div className="flex items-center justify-between gap-2">
                      <strong>{variation.multipv === 1 ? 'Melhor lance' : `Variante ${variation.multipv}`}</strong>
                      <span>{lineScore.label}</span>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-[#c5c3bd]">
                      {sanLine.length
                        ? sanLine.slice(0, 10).map((move) => move.san).join(' ')
                        : '—'}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="analysis-card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="analysis-section-title">Editor de posição</h2>
            {!isEditing ? (
              <button className="analysis-text-button" onClick={beginEditing}>Editar</button>
            ) : (
              <button className="analysis-text-button" onClick={finishEditing}>Concluir</button>
            )}
          </div>
          {isEditing ? (
            <>
              <p className="mb-2 text-[11px] text-[#99968f]">Arraste peças; selecione uma para adicionar ao tabuleiro.</p>
              <div className="piece-palette analysis-piece-palette">
                {PIECE_SET.flatMap((piece) => ([
                  { role: piece.role, color: 'white' as const, label: piece.white, name: `Brancas — ${piece.name}` },
                  { role: piece.role, color: 'black' as const, label: piece.black, name: `Pretas — ${piece.name}` },
                ])).map((piece) => (
                  <button
                    key={`${piece.color}-${piece.role}`}
                    title={piece.name}
                    className={`${piece.color === 'black' ? 'black-piece' : ''} ${selectedPiece?.role === piece.role && selectedPiece.color === piece.color ? 'active' : ''}`}
                    onClick={() => {
                      setEraseMode(false);
                      setSelectedPiece(piece);
                    }}
                  >
                    {piece.label}
                  </button>
                ))}
              </div>
              <div className="edit-turn-menu mt-3">
                <button className={editTurn === 'w' ? 'active' : ''} onClick={() => changeEditTurn('w')}>Brancas jogam</button>
                <button className={editTurn === 'b' ? 'active' : ''} onClick={() => changeEditTurn('b')}>Pretas jogam</button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className={`erase-button ${eraseMode ? 'active' : ''}`} onClick={() => { setEraseMode(true); setSelectedPiece(null); }}>Apagar casa</button>
                <button className="clear-button" onClick={clearBoard}>Limpar tabuleiro</button>
                <button className="clear-button col-span-2" onClick={restoreInitialPosition}>Posição inicial</button>
              </div>
            </>
          ) : (
            <p className="text-xs text-[#99968f]">Monte uma posição, escolha quem joga e conclua para analisar.</p>
          )}
        </section>

        <section className="analysis-card">
          <h2 className="analysis-section-title mb-3">Importar e exportar</h2>
          <label className="analysis-label" htmlFor="pgn-input">PGN</label>
          <textarea
            id="pgn-input"
            className="analysis-textarea"
            rows={4}
            value={pgnText}
            onChange={(event) => setPgnText(event.target.value)}
            placeholder="Cole uma partida PGN aqui"
          />
          <div className="my-2 flex flex-wrap gap-2">
            <button className="analysis-small-button" onClick={importCurrentPgn}>Importar PGN</button>
            <label className="analysis-small-button cursor-pointer">
              Abrir arquivo
              <input className="sr-only" type="file" accept=".pgn,.txt,text/plain" onChange={onPgnFile} />
            </label>
            <button className="analysis-small-button" onClick={exportCurrentPgn}>Exportar PGN</button>
          </div>

          <label className="analysis-label mt-4" htmlFor="fen-input">FEN</label>
          <textarea
            id="fen-input"
            className="analysis-textarea"
            rows={2}
            value={fenText}
            onChange={(event) => setFenText(event.target.value)}
            placeholder="Cole uma posição FEN aqui"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button className="analysis-small-button" onClick={importCurrentFen}>Importar FEN</button>
            <button className="analysis-small-button" onClick={exportCurrentFen}>Exportar FEN</button>
          </div>
          {error && <p className="mt-3 text-xs leading-5 text-[#ef9a8d]" role="alert">{error}</p>}
        </section>
      </aside>
    </section>
  );
}

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Chess } from 'chess.js';
import {
  accuracyQuality,
  accuracyScore,
  classifyReviewedMoves,
  countGrades,
  gradeColor,
  gradeIcon,
  gradeLabel,
  importReviewPgn,
  reviewPositions as createReviewPositions,
  scoreForWhite,
  type MoveGrade,
  type PositionReview,
  type ReviewedMove,
  type SavedGame,
} from './reviewModel';
import {
  StockfishReviewEngine,
  type ReviewEngineState,
  type ReviewSearchStats,
} from './reviewEngine';
import { uciMovesToSan, type AnalysisMove } from '../analysis/analysisModel';
import { coachCommentary, type CoachStyle } from './reviewCoach';

const DEPTHS = [8, 14, 18, 20, 25, 30, 35] as const;

function scoreLabel(position: PositionReview | undefined): string {
  const line = position?.evaluation;
  if (!line) return '—';
  if (line.scoreType === 'mate') {
    const sideScore = position.turn === 'w' ? line.score : -line.score;
    return `#${sideScore > 0 ? '+' : ''}${sideScore}`;
  }
  const whiteScore = scoreForWhite(line, position.turn) ?? 0;
  const pawns = whiteScore / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function evaluationForGraph(position: PositionReview): number | undefined {
  const line = position.evaluation;
  if (!line) return undefined;
  if (line.scoreType === 'mate') {
    const score = position.turn === 'w' ? line.score : -line.score;
    return score > 0 ? 1000 : score < 0 ? -1000 : 0;
  }
  return scoreForWhite(line, position.turn) ?? undefined;
}

function qualityColor(grade: MoveGrade): string {
  return gradeColor(grade);
}

function resultFromPgn(pgn: string): string {
  const header = pgn.match(/\[Result\s+"(1-0|0-1|1\/2-1\/2|\*)"\]/);
  const movetext = pgn.match(/(?:^|\s)(1-0|0-1|1\/2-1\/2|\*)\s*$/);
  return header?.[1] ?? movetext?.[1] ?? '*';
}

export default function ReviewPage({
  active,
  history,
  reviewRequest,
}: {
  active: boolean;
  history: SavedGame[];
  reviewRequest: { id: number; pgn: string } | null;
}) {
  const engine = useRef<StockfishReviewEngine | null>(null);
  const pendingReview = useRef<{
    positions: PositionReview[];
    depth: number;
    multipv: 1 | 3;
  } | null>(null);
  const [pgnText, setPgnText] = useState('');
  const [importedPgn, setImportedPgn] = useState('');
  const [positions, setPositions] = useState<PositionReview[]>([]);
  const [reviewMoves, setReviewMoves] = useState<ReviewedMove[]>([]);
  const [selectedPly, setSelectedPly] = useState(0);
  const [coachStyle, setCoachStyle] = useState<CoachStyle>('analytical');
  const [voiceState, setVoiceState] = useState<'idle' | 'speaking' | 'unavailable'>('idle');
  const [analysisMode, setAnalysisMode] = useState<'quick' | 'deep' | 'custom'>('quick');
  const [depth, setDepth] = useState(18);
  const [multipv, setMultipv] = useState<1 | 3>(1);
  const [engineState, setEngineState] = useState<ReviewEngineState>('ready');
  const [progress, setProgress] = useState({ completed: 0, total: 0 });
  const [engineStats, setEngineStats] = useState<ReviewSearchStats | null>(null);
  const [engineInfo, setEngineInfo] = useState('');
  const [error, setError] = useState('');

  const selectedMove = reviewMoves.find((review) => review.ply === selectedPly);
  const selectedPosition = positions[selectedPly];
  const whiteAccuracy = accuracyScore(reviewMoves, 'w');
  const blackAccuracy = accuracyScore(reviewMoves, 'b');
  const gradeCounts = countGrades(reviewMoves);
  const topLines = selectedPosition?.lines ?? [];

  useEffect(() => {
    if (!active) {
      engine.current?.stop();
      return;
    }

    const reviewEngine = new StockfishReviewEngine(
      (state, detail) => {
        setEngineState(state);
        if (state === 'error') setError(detail ?? 'Stockfish não está disponível.');
        else if (detail) setEngineInfo(detail);
      },
      (index, lines) => {
        setPositions((current) =>
          current.map((position, positionIndex) => {
            if (positionIndex !== index) return position;
            return {
              ...position,
              evaluation: lines.find((line) => line.multipv === 1) ?? lines[0] ?? null,
              lines,
            };
          }),
        );
      },
      (completed, total) => setProgress({ completed, total }),
      setEngineStats,
    );
    engine.current = reviewEngine;
    if (pendingReview.current) {
      const request = pendingReview.current;
      pendingReview.current = null;
      reviewEngine.start(request.positions, request.depth, request.multipv);
    }
    return () => {
      reviewEngine.destroy();
      if (engine.current === reviewEngine) engine.current = null;
    };
  }, [active]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    return () => window.speechSynthesis.cancel();
  }, []);

  useEffect(() => {
    if (
      progress.total > 0 &&
      progress.completed >= progress.total &&
      positions.length === progress.total
    ) {
      const classified = classifyReviewedMoves(
        positions[0]?.fen ?? new Chess().fen(),
        positions.slice(1).map((position) => position.move).filter(
          (move): move is AnalysisMove => Boolean(move),
        ),
        positions,
      );
      setReviewMoves(classified);
    }
  }, [positions, progress]);

  const startReview = (pgn: string) => {
    try {
      const imported = importReviewPgn(pgn);
      if (imported.moves.length === 0) {
        throw new Error('A partida precisa conter ao menos um lance para revisão.');
      }
      const nextPositions: PositionReview[] = createReviewPositions(
        imported.baseFen,
        imported.moves,
      ).map((position, index) => ({
        ...position,
        index,
        evaluation: null,
        lines: [],
      }));
      setImportedPgn(pgn);
      setPgnText(pgn);
      setPositions(nextPositions);
      setReviewMoves([]);
      setSelectedPly(imported.moves.length);
      setProgress({ completed: 0, total: nextPositions.length });
      setEngineState('analyzing');
      setError('');
      setEngineStats(null);
      if (engine.current) {
        engine.current.start(nextPositions, depth, multipv);
      } else {
        pendingReview.current = { positions: nextPositions, depth, multipv };
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível iniciar a revisão.');
    }
  };

  const loadSavedGame = (saved: SavedGame) => startReview(saved.pgn);

  const loadCurrentPgn = () => startReview(pgnText);

  const chooseAnalysisMode = (mode: 'quick' | 'deep') => {
    const nextDepth = mode === 'quick' ? 18 : 30;
    const nextMultipv = mode === 'quick' ? 1 : 3;
    setAnalysisMode(mode);
    setDepth(nextDepth);
    setMultipv(nextMultipv);
  };

  const speakSelectedMove = () => {
    if (!selectedMove || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setVoiceState('unavailable');
      return;
    }

    const synthesis = window.speechSynthesis;
    synthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      coachCommentary(selectedMove, coachStyle),
    );
    utterance.lang = 'pt-BR';
    utterance.rate = 0.94;
    utterance.pitch = coachStyle === 'analytical' ? 0.9 : 1;
    const portugueseVoice = synthesis.getVoices().find(
      (voice) => voice.lang.toLowerCase() === 'pt-br',
    ) ?? synthesis.getVoices().find(
      (voice) => voice.lang.toLowerCase().startsWith('pt'),
    );
    if (portugueseVoice) utterance.voice = portugueseVoice;
    utterance.onend = () => setVoiceState('idle');
    utterance.onerror = () => setVoiceState('unavailable');
    setVoiceState('speaking');
    synthesis.speak(utterance);
  };

  const stopSpeech = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setVoiceState('idle');
  };

  useEffect(() => {
    if (active && reviewRequest) startReview(reviewRequest.pgn);
  }, [active, reviewRequest]);

  const onPgnFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setPgnText(text);
      startReview(text);
    } catch {
      setError('Não foi possível ler esse arquivo PGN.');
    }
    event.target.value = '';
  };

  const graphPoints = useMemo(() => {
    const width = 660;
    const height = 190;
    const padding = 22;
    const plotted = positions.flatMap((position, index) => {
      const value = evaluationForGraph(position);
      if (value === undefined) return [];
      const x = positions.length <= 1
        ? width / 2
        : padding + (index / (positions.length - 1)) * (width - padding * 2);
      const bounded = Math.max(-600, Math.min(600, value));
      const y = padding + ((600 - bounded) / 1200) * (height - padding * 2);
      return [{ index, x, y, value }];
    });
    return { width, height, plotted };
  }, [positions]);

  const opportunityCount = reviewMoves.filter((review) => review.missedOpportunity).length;
  const decisiveMoves = reviewMoves.filter((review) => review.decisive);
  const tacticalCount = reviewMoves.filter((review) => review.tactical).length;
  const strategicCount = reviewMoves.filter((review) => review.strategic).length;
  const bestLine = topLines.find((line) => line.multipv === 1) ?? selectedPosition?.evaluation;
  const bestVariation = selectedPosition && bestLine
    ? uciMovesToSan(selectedPosition.fen, bestLine.pv)
    : [];
  const result = resultFromPgn(importedPgn);
  const whiteWins = result === '1-0';
  const blackWins = result === '0-1';
  const completedSummary = reviewMoves.length > 0 && engineState === 'complete';
  const formattedNps = engineStats?.nps
    ? `${new Intl.NumberFormat('pt-BR').format(engineStats.nps)} nós/s`
    : '— nós/s';
  const cancelReview = () => {
    pendingReview.current = null;
    engine.current?.stop();
    setEngineState('ready');
    setEngineStats(null);
  };

  return (
    <section className={`${active ? '' : 'hidden'} review-page mx-auto max-w-7xl px-4 py-6 sm:px-8`}>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Revisar Partida</h1>
          <p className="mt-1 text-sm text-[#9b9993]">
            Relatório de desempenho calculado com Stockfish.
          </p>
        </div>
        {progress.total > 0 && (engineState === 'analyzing' || engineState === 'paused') && (
          <div className="review-progress">
            {progress.completed} / {progress.total} posições
            {engineState === 'analyzing'
              ? <button onClick={() => engine.current?.pause()}>Pausar</button>
              : <button onClick={() => engine.current?.resume()}>Retomar</button>}
            <button onClick={cancelReview}>Cancelar</button>
          </div>
        )}
      </header>

      <div className="review-input-card">
        <div className="review-input-grid">
          <div className="min-w-0">
            <label htmlFor="review-pgn" className="review-label">Revisar PGN</label>
            <textarea
              id="review-pgn"
              className="analysis-textarea"
              rows={3}
              value={pgnText}
              onChange={(event) => setPgnText(event.target.value)}
              placeholder="Cole a partida PGN que deseja revisar"
            />
            <div className="review-engine-options">
              <div className="review-mode-buttons">
                <button
                  className={analysisMode === 'quick' ? 'active' : ''}
                  onClick={() => chooseAnalysisMode('quick')}
                >
                  Análise rápida · d18
                </button>
                <button
                  className={analysisMode === 'deep' ? 'active' : ''}
                  onClick={() => chooseAnalysisMode('deep')}
                >
                  Análise profunda · d30
                </button>
              </div>
              <label className="engine-setting">
                MultiPV
                <select
                  value={multipv}
                  onChange={(event) => {
                    const nextMultipv = Number(event.target.value) as 1 | 3;
                    setMultipv(nextMultipv);
                    setAnalysisMode(
                      depth === 18 && nextMultipv === 1
                        ? 'quick'
                        : depth === 30 && nextMultipv === 3 ? 'deep' : 'custom',
                    );
                  }}
                >
                  <option value={1}>1 · velocidade</option>
                  <option value={3}>3 · comparação</option>
                </select>
              </label>
              <div className="review-depth-options">
                <span>Profundidade máxima</span>
                <div>
                  {DEPTHS.map((option) => (
                    <button
                      key={option}
                      className={depth === option ? 'active' : ''}
                      onClick={() => {
                        setDepth(option);
                        setAnalysisMode(
                          option === 18 && multipv === 1
                            ? 'quick'
                            : option === 30 && multipv === 3 ? 'deep' : 'custom',
                        );
                      }}
                    >
                      d{option}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button className="analysis-small-button" onClick={loadCurrentPgn}>Analisar partida</button>
              <label className="analysis-small-button cursor-pointer">
                Importar arquivo PGN
                <input className="sr-only" type="file" accept=".pgn,.txt,text/plain" onChange={onPgnFile} />
              </label>
            </div>
          </div>
          <div>
            <h2 className="review-label">Última partida e histórico</h2>
            {history.length === 0 ? (
              <p className="review-empty-history">
                Partidas jogadas contra o Stockfish neste navegador aparecerão aqui.
              </p>
            ) : (
              <div className="review-history-list">
                {history.map((saved, index) => (
                  <button
                    className="review-history-item"
                    key={saved.id}
                    onClick={() => loadSavedGame(saved)}
                    disabled={!saved.pgn}
                  >
                    <span>
                      {saved.status === 'in-progress'
                        ? 'Partida em andamento'
                        : index === 0 ? 'Última partida' : `Partida ${index + 1}`}
                    </span>
                    <span>
                      {saved.status === 'in-progress'
                        ? 'Em andamento'
                        : saved.termination === 'resignation'
                          ? 'Vitória por desistência'
                          : saved.termination === 'agreement'
                            ? 'Empate por acordo'
                            : saved.result}
                    </span>
                    <small>{new Date(saved.date).toLocaleString()}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {error && <p className="mt-3 text-sm text-[#ef9a8d]" role="alert">{error}</p>}
      </div>

      {positions.length > 0 && (
        <>
          {completedSummary && (
            <section className="review-summary" aria-label="Resumo da partida">
              <div className="review-summary-score">
                <span>Precisão estimada das brancas</span>
                <strong>{whiteAccuracy === null ? '—' : `${whiteAccuracy.toFixed(1)}%`}</strong>
                <small>{accuracyQuality(whiteAccuracy)}</small>
              </div>
              <div className="review-summary-score">
                <span>Precisão estimada das pretas</span>
                <strong>{blackAccuracy === null ? '—' : `${blackAccuracy.toFixed(1)}%`}</strong>
                <small>{accuracyQuality(blackAccuracy)}</small>
              </div>
              <div className="review-summary-counts">
                <Count grade="brilliant" count={gradeCounts.brilliant} />
                <Count grade="excellent" count={gradeCounts.excellent} />
                <Count grade="good" count={gradeCounts.good} />
                <Count grade="great" count={gradeCounts.great} />
                <Count grade="error" count={gradeCounts.error} />
                <Count grade="missed-chance" count={gradeCounts['missed-chance']} />
                <Count grade="capivarada" count={gradeCounts.capivarada} />
              </div>
            </section>
          )}
          {completedSummary && (
            <p className="review-method-note">
              Estimativa baseada na perda média de avaliação por lance. Stockfish analisou cada posição
              localmente com limite solicitado d{depth}; não é uma medida de certeza e pode variar com
              a posição, o dispositivo e a versão do motor.
            </p>
          )}

          <div className="review-workspace">
            <section className="review-main-column">
              <div className="review-board-card">
                <div className="review-board-heading">
                  <span>{whiteWins ? 'Brancas venceram' : blackWins ? 'Pretas venceram' : result === '1/2-1/2' ? 'Empate' : 'Revisão da partida'}</span>
                  <span>{positions.length - 1} lances</span>
                </div>
                <div className="review-board-grid">
                  <div className="review-standalone-board" aria-label={`Posição após lance ${selectedPly}`}>
                    <ReviewPositionBoard fen={selectedPosition?.fen ?? positions[0]?.fen ?? new Chess().fen()} />
                  </div>
                  <EvaluationChart
                    width={graphPoints.width}
                    height={graphPoints.height}
                    points={graphPoints.plotted}
                    selectedPly={selectedPly}
                    moves={reviewMoves}
                    onSelect={setSelectedPly}
                  />
                </div>
                <div className="review-nav">
                  <button onClick={() => setSelectedPly(0)} disabled={selectedPly === 0}>|◀</button>
                  <button onClick={() => setSelectedPly((ply) => Math.max(0, ply - 1))} disabled={selectedPly === 0}>◀ Lance anterior</button>
                  <span>{selectedPly === 0 ? 'Posição inicial' : `Após lance ${Math.ceil(selectedPly / 2)}${selectedPly % 2 ? '…' : '.'}`}</span>
                  <button onClick={() => setSelectedPly((ply) => Math.min(positions.length - 1, ply + 1))} disabled={selectedPly >= positions.length - 1}>Próximo lance ▶</button>
                  <button onClick={() => setSelectedPly(positions.length - 1)} disabled={selectedPly >= positions.length - 1}>▶|</button>
                </div>
              </div>

              <div className="review-moves-card">
                <h2 className="review-card-title">Lances da partida</h2>
                <div className="review-move-list">
                  {reviewMoves.map((review) => (
                    <button
                      className={`review-move-cell ${selectedPly === review.ply ? 'active' : ''}`}
                      key={review.ply}
                      onClick={() => setSelectedPly(review.ply)}
                      title={review.explanation}
                    >
                      <span className="review-move-turn">
                        {Math.ceil(review.ply / 2)}{review.move.color === 'w' ? '.' : '…'}
                      </span>
                      {review.isCastle && <span className="review-castle-icon" aria-label={review.castleName}>♜</span>}
                      <span>{review.move.san}</span>
                      <span
                        className="review-grade-dot"
                        style={{ backgroundColor: qualityColor(review.grade) }}
                        aria-label={gradeLabel(review.grade)}
                      />
                    </button>
                  ))}
                </div>
              </div>
            </section>

            <aside className="review-side-column">
              {selectedMove && (
                <section className="review-card">
                  <div className="review-move-heading">
                    <span
                      className="review-grade-icon"
                      style={{ backgroundColor: `${gradeColor(selectedMove.grade)}25`, color: gradeColor(selectedMove.grade) }}
                    >
                      {gradeIcon(selectedMove.grade)}
                    </span>
                    <div>
                      <small className="review-grade-source">Tipo de avaliação · estimativa do motor</small>
                      <h2 style={{ color: gradeColor(selectedMove.grade) }}>{gradeLabel(selectedMove.grade)}</h2>
                      <p>Lance {Math.ceil(selectedMove.ply / 2)}{selectedMove.move.color === 'w' ? '.' : '…'} {selectedMove.move.san}</p>
                    </div>
                  </div>
                  {selectedMove.isCastle && (
                    <p className="review-castle-callout">♜ {selectedMove.castleName}</p>
                  )}
                  <p className="review-explanation">{selectedMove.explanation}</p>
                  {selectedMove.missedOpportunity && (
                    <p className="review-opportunity">{selectedMove.missedOpportunity}</p>
                  )}
                  <section className={`review-coach-card ${coachStyle}`} aria-label="Treinadores de xadrez">
                    <div className="review-coach-heading">
                      <div>
                        <small>COMENTÁRIO DE TREINO</small>
                        <strong>{coachStyle === 'analytical' ? 'Íris · análise direta' : 'Tom · treino encorajador'}</strong>
                      </div>
                      <span aria-hidden="true">{coachStyle === 'analytical' ? 'I' : 'T'}</span>
                    </div>
                    <p>{coachCommentary(selectedMove, coachStyle)}</p>
                    <div className="review-coach-actions">
                      <div className="review-coach-select" aria-label="Escolher treinador">
                        <button
                          className={coachStyle === 'analytical' ? 'active' : ''}
                          onClick={() => setCoachStyle('analytical')}
                          aria-pressed={coachStyle === 'analytical'}
                        >
                          Íris
                        </button>
                        <button
                          className={coachStyle === 'supportive' ? 'active' : ''}
                          onClick={() => setCoachStyle('supportive')}
                          aria-pressed={coachStyle === 'supportive'}
                        >
                          Tom
                        </button>
                      </div>
                      <button className="review-coach-speak" onClick={voiceState === 'speaking' ? stopSpeech : speakSelectedMove}>
                        {voiceState === 'speaking' ? 'Parar voz' : 'Ouvir'}
                      </button>
                    </div>
                    <small className="review-voice-note" role="status">
                      {voiceState === 'unavailable'
                        ? 'Voz do navegador indisponível neste dispositivo.'
                        : 'Fala autoral · voz em português do navegador, se disponível.'}
                    </small>
                  </section>
                  <div className="review-eval-pair">
                    <div><small>Avaliação antes</small><strong>{scoreLabel(selectedMove.before)}</strong></div>
                    <span>→</span>
                    <div><small>Avaliação depois</small><strong>{scoreLabel(selectedMove.after)}</strong></div>
                  </div>
                  <div className="review-best-move">
                    <small>Melhor lance Stockfish</small>
                    <strong>{selectedMove.bestMove ?? '—'}</strong>
                    <small>Lance realizado · {selectedMove.move.san}</small>
                    <span>Diferença: {(selectedMove.centipawnLoss / 100).toFixed(2)} pontos</span>
                  </div>
                  <div className="review-principal-line">
                    <div><strong>Melhor continuação</strong><small>Profundidade {bestLine?.depth ?? '—'}</small></div>
                    <p>{bestVariation.slice(0, 12).map((move) => move.san).join(' ') || 'Aguardando Stockfish…'}</p>
                  </div>
                  <div className="review-principal-line">
                    <strong>Top 3 lances</strong>
                    <ol className="mt-2 grid gap-1">
                      {topLines.slice(0, 3).map((line) => {
                        const variation = selectedPosition
                          ? uciMovesToSan(selectedPosition.fen, line.pv)
                          : [];
                        return (
                          <li key={line.multipv}>
                            {line.multipv}. {variation[0]?.san ?? '—'} · {line.scoreType === 'mate'
                              ? `mate em ${line.score}`
                              : `${(line.score / 100).toFixed(2)} peões`}
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                </section>
              )}

              {completedSummary && (
                <section className="review-card">
                  <h2 className="review-card-title">Destaques da partida</h2>
                  <div className="review-training-list">
                    <p>
                      <span>Melhor lance</span>
                      <strong>{[...reviewMoves].sort((a, b) => a.centipawnLoss - b.centipawnLoss)[0]?.move.san ?? '—'}</strong>
                    </p>
                    <p>
                      <span>Pior lance</span>
                      <strong>{[...reviewMoves].sort((a, b) => b.centipawnLoss - a.centipawnLoss)[0]?.move.san ?? '—'}</strong>
                    </p>
                    <p>
                      <span>Momento decisivo</span>
                      <strong>
                        {(decisiveMoves[0] ?? [...reviewMoves].sort((a, b) => b.centipawnLoss - a.centipawnLoss)[0])?.move.san ?? '—'}
                      </strong>
                    </p>
                  </div>
                </section>
              )}

              {completedSummary && (
                <section className="review-card">
                  <h2 className="review-card-title">Principais Pontos de Melhoria</h2>
                  <div className="review-training-list">
                    <p><span>Erros táticos</span><strong>{tacticalCount}</strong></p>
                    <p><span>Erros estratégicos</span><strong>{strategicCount}</strong></p>
                    <p><span>Oportunidades perdidas</span><strong>{opportunityCount}</strong></p>
                    <p><span>Momentos decisivos</span><strong>{decisiveMoves.length}</strong></p>
                  </div>
                  {decisiveMoves.length > 0 && (
                    <div className="mt-3 grid gap-2">
                      {decisiveMoves.map((review) => (
                        <button className="review-decisive-link" key={review.ply} onClick={() => setSelectedPly(review.ply)}>
                          Lance {Math.ceil(review.ply / 2)} · {review.move.san} · mudou a avaliação
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}

              <section className="review-card">
                <h2 className="review-card-title">Progresso da revisão</h2>
                <p className="review-progress-copy">
                  {engineState === 'error'
                    ? 'Não foi possível analisar a partida com Stockfish.'
                    : engineState === 'complete'
                      ? `Análise concluída · profundidade solicitada d${depth}`
                      : engineState === 'analyzing'
                        ? `Stockfish analisando posição ${progress.completed + 1} de ${progress.total} · profundidade solicitada d${depth}`
                        : engineState === 'paused'
                          ? 'Análise pausada. Retome para continuar de onde parou.'
                          : 'Carregue uma partida para começar.'}
                </p>
                {engineInfo && <p className="review-engine-runtime">{engineInfo}</p>}
                <p className="review-engine-stats">
                  Profundidade atual: {engineStats?.depth ?? '—'} · {formattedNps}
                </p>
                {(engineState === 'analyzing' || engineState === 'paused') && (
                  <div className="review-progress-track">
                    <span style={{ width: `${progress.total ? progress.completed / progress.total * 100 : 0}%` }} />
                  </div>
                )}
              </section>
            </aside>
          </div>
        </>
      )}
    </section>
  );
}
function Count({ grade, count }: { grade: MoveGrade; count: number }) {
  return (
    <div className="review-count-item">
      <span style={{ color: gradeColor(grade) }}>{gradeIcon(grade)}</span>
      <strong>{count}</strong>
      <small>{gradeLabel(grade)}</small>
    </div>
  );
}

function ReviewPositionBoard({ fen }: { fen: string }) {
  const position = useMemo(() => {
    try {
      return new Chess(fen).board();
    } catch {
      return new Chess().board();
    }
  }, [fen]);
  const symbols: Record<string, string> = {
    wp: '♙', wn: '♘', wb: '♗', wr: '♖', wq: '♕', wk: '♔',
    bp: '♟', bn: '♞', bb: '♝', br: '♜', bq: '♛', bk: '♚',
  };
  return (
    <div className="review-static-board">
      {position.flatMap((row, rank) =>
        row.map((piece, file) => (
          <div
            className={`review-static-square ${(rank + file) % 2 === 0 ? 'light' : 'dark'}`}
            key={`${rank}-${file}`}
          >
            {piece && <span className={piece.color === 'b' ? 'black' : 'white'}>{symbols[`${piece.color}${piece.type}`]}</span>}
          </div>
        )),
      )}
    </div>
  );
}

function EvaluationChart({
  width,
  height,
  points,
  selectedPly,
  moves,
  onSelect,
}: {
  width: number;
  height: number;
  points: Array<{ index: number; x: number; y: number; value: number }>;
  selectedPly: number;
  moves: ReviewedMove[];
  onSelect: (ply: number) => void;
}) {
  const line = points.map((point) => `${point.x},${point.y}`).join(' ');
  const middle = height / 2;
  return (
    <div className="review-chart-wrap">
      <div className="review-chart-heading"><strong>Avaliação da partida</strong><small>Brancas ↑ · Pretas ↓</small></div>
      <svg
        className="review-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Gráfico interativo de avaliação da partida"
      >
        <line x1="20" y1={middle} x2={width - 20} y2={middle} className="review-chart-zero" />
        {line && <polyline points={line} className="review-chart-line" />}
        {points.map((point) => {
          const review = moves.find((move) => move.ply === point.index);
          const isCritical = review && ['error', 'capivarada', 'missed-chance'].includes(review.grade);
          return (
            <circle
              key={point.index}
              cx={point.x}
              cy={point.y}
              r={selectedPly === point.index ? 6 : isCritical ? 5 : 3.2}
              fill={isCritical ? gradeColor(review.grade) : selectedPly === point.index ? '#a5cf74' : '#77b4ef'}
              className="review-chart-point"
              role="button"
              tabIndex={0}
              aria-label={`Após lance ${point.index}: ${(point.value / 100).toFixed(2)}`}
              onClick={() => onSelect(point.index)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') onSelect(point.index);
              }}
            />
          );
        })}
      </svg>
      <div className="review-chart-legend">
        <span><i className="legend-line" /> Avaliação Stockfish</span>
        <span><i className="legend-critical" /> Erro crítico</span>
      </div>
    </div>
  );
}

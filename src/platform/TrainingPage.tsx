import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import { MATE_IN_ONE_PUZZLES } from '../game/gameTools';

export default function TrainingPage({ active }: { active: boolean }) {
  const boardElement = useRef<HTMLDivElement>(null);
  const board = useRef<Api | null>(null);
  const fenRef = useRef(MATE_IN_ONE_PUZZLES[0]?.fen ?? new Chess().fen());
  const [puzzleIndex, setPuzzleIndex] = useState(0);
  const [message, setMessage] = useState('Encontre um xeque-mate em um lance.');
  const [solved, setSolved] = useState(false);
  const puzzle = MATE_IN_ONE_PUZZLES[puzzleIndex];

  const legalDestinations = useMemo(() => {
    if (!puzzle) return new Map<Key, Key[]>();
    const chess = new Chess(puzzle.fen);
    const destinations = new Map<Key, Key[]>();
    for (const move of chess.moves({ verbose: true })) {
      const current = destinations.get(move.from as Key) ?? [];
      current.push(move.to as Key);
      destinations.set(move.from as Key, current);
    }
    return destinations;
  }, [puzzle]);

  useEffect(() => {
    if (!active || !boardElement.current || !puzzle) return;
    const chess = new Chess(puzzle.fen);
    fenRef.current = puzzle.fen;
    const api = Chessground(boardElement.current, {
      fen: puzzle.fen,
      orientation: 'white',
      coordinates: true,
      movable: {
        color: chess.turn() === 'w' ? 'white' : 'black',
        dests: legalDestinations,
        events: {
          after: (from, to) => {
            const game = new Chess(fenRef.current);
            try {
              game.move({ from, to, promotion: 'q' });
              if (game.isCheckmate()) {
                fenRef.current = game.fen();
                setSolved(true);
                setMessage('Correto: xeque-mate confirmado pelas regras do xadrez.');
                api.set({ fen: game.fen(), movable: { color: undefined } });
              } else {
                setMessage('Esse lance é legal, mas não dá xeque-mate. Tente outra jogada.');
                api.set({ fen: fenRef.current });
              }
            } catch {
              api.set({ fen: fenRef.current });
              setMessage('Lance ilegal. Escolha um destino legal.');
            }
          },
        },
      },
      draggable: { enabled: true, showGhost: true },
      selectable: { enabled: true },
    });
    board.current = api;
    return () => {
      api.destroy();
      board.current = null;
    };
  }, [active, legalDestinations, puzzle, puzzleIndex]);

  const nextPuzzle = () => {
    const next = (puzzleIndex + 1) % MATE_IN_ONE_PUZZLES.length;
    setPuzzleIndex(next);
    setSolved(false);
    setMessage('Encontre um xeque-mate em um lance.');
  };

  return (
    <section className="platform-page training-page">
      <header className="platform-page-heading">
        <p className="entry-eyebrow">TREINO LOCAL · SEM RATING</p>
        <h2>Problemas de xeque-mate em um lance</h2>
        <p>
          Posições de exercício embutidas e verificadas com chess.js. A resposta só é aceita quando
          o lance legal encerra a partida em xeque-mate.
        </p>
      </header>
      <div className="training-layout">
        <div>
          <div className="board-frame training-board">
            <div ref={boardElement} className="chess-board" aria-label="Tabuleiro do exercício de xadrez" />
          </div>
          <p className="training-status" role="status" aria-live="polite">{message}</p>
        </div>
        <aside className="training-card">
          <h3>Exercício {puzzleIndex + 1} de {MATE_IN_ONE_PUZZLES.length}</h3>
          <p>As brancas jogam. Encontre um lance que dê xeque-mate imediatamente.</p>
          <p className="training-verification">
            {solved ? 'Solução verificada pela regra de xeque-mate.' : 'A posição é validada localmente pelo motor de regras.'}
          </p>
          <button className="primary-button" onClick={nextPuzzle}>Próximo exercício</button>
        </aside>
      </div>
    </section>
  );
}

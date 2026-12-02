import { useRef, useState } from 'react';
import { PERSONALITY_BOTS, type PersonalityBot } from '../engine/personalityBots';
import {
  ALIEN_GAMBIT_MASTER,
  exportAlienGambitBackup,
  importAlienGambitBackup,
  importAlienGambitPgn,
  loadAlienGambitBook,
  loadAlienGambitSettings,
  type AlienGambitSettings,
  type SelectableBotId,
} from '../engine/alienGambitMaster';
import type { PlayerProfile } from './accountStore';

type BotOption = PersonalityBot | typeof ALIEN_GAMBIT_MASTER;

export default function BotSelectionPage({
  profile,
  guest,
  selectedBot,
  onSelect,
  onChallenge,
  settings,
  onSettingsChange,
}: {
  profile: PlayerProfile | null;
  guest: boolean;
  selectedBot: SelectableBotId | null;
  onSelect: (bot: BotOption) => void;
  onChallenge: (bot: BotOption) => void;
  settings: AlienGambitSettings;
  onSettingsChange: (settings: AlienGambitSettings) => void;
}) {
  const [bookCount, setBookCount] = useState(() => loadAlienGambitBook().length);
  const [libraryMessage, setLibraryMessage] = useState('');
  const pgnInput = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const options: BotOption[] = [...PERSONALITY_BOTS, ALIEN_GAMBIT_MASTER];
  const selected = options.find((bot) => bot.id === selectedBot) ?? null;
  const importPgn = async (file?: File) => {
    if (!file) return;
    try {
      const imported = importAlienGambitPgn(await file.text(), file.name);
      setBookCount(loadAlienGambitBook().length);
      setLibraryMessage(`PGN importado: ${imported.title}. As linhas importadas não foram verificadas por fonte externa.`);
    } catch (error) {
      setLibraryMessage(error instanceof Error ? error.message : 'Falha ao importar o PGN.');
    } finally {
      if (pgnInput.current) pgnInput.current.value = '';
    }
  };
  const importBackup = async (file?: File) => {
    if (!file) return;
    try {
      importAlienGambitBackup(await file.text());
      const restoredSettings = loadAlienGambitSettings();
      onSettingsChange(restoredSettings);
      setBookCount(loadAlienGambitBook().length);
      setLibraryMessage('Backup restaurado neste navegador.');
    } catch (error) {
      setLibraryMessage(error instanceof Error ? error.message : 'Falha ao restaurar o backup.');
    } finally {
      if (backupInput.current) backupInput.current.value = '';
    }
  };
  const downloadBackup = () => {
    const url = URL.createObjectURL(new Blob([exportAlienGambitBackup()], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'alien-gambit-master-backup.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section className="platform-page bot-selection-page">
      <header className="platform-page-heading">
        <p className="entry-eyebrow">ESCOLHA SEU ADVERSÁRIO</p>
        <h2>Sete adversários. Um tabuleiro.</h2>
        <p>
          O Stockfish aplica o Elo-alvo quando disponível; o estilo só influencia entre lances próximos.
          Ratings são estimativas e variam com o dispositivo e o tempo de busca.
        </p>
        {profile ? (
          <div className="challenge-matchup">
            <span>Seu ELO <strong>{profile.elo}</strong></span>
            <b>VS</b>
            <span>{selected ? selected.name : 'Escolha um bot'} <strong>{selected ? selected.elo ?? 'sem rating' : '—'}</strong></span>
          </div>
        ) : guest ? (
          <p className="guest-rating-note">Convidado · partidas sem ELO nem histórico persistente</p>
        ) : null}
      </header>
      <div className="bot-card-grid">
        {options.map((bot) => (
          <BotCard
            bot={bot}
            selected={selectedBot === bot.id}
            onSelect={() => onSelect(bot)}
            key={bot.id}
          />
        ))}
      </div>
      <section className="alien-master-panel" aria-labelledby="alien-master-title">
        <div>
          <p className="entry-eyebrow">BOT INDEPENDENTE · REPERTÓRIO LOCAL</p>
          <h3 id="alien-master-title">Alien Gambit Master</h3>
          <p>
            Usa Stockfish local. A linha de entrada fornecida (1.e4 c6 2.d4 d5 3.Nc3 dxe4
            4.Nxe4 Nf6 5.Ng5 h6 6.Nxf7 Kxf7) foi validada quanto à legalidade, não quanto à força
            teórica. PGNs importados são referências do usuário, não teoria verificada.
          </p>
        </div>
        <label>
          Modo de jogo
          <select
            value={settings.mode}
            onChange={(event) => onSettingsChange({
              ...settings,
              mode: event.target.value as AlienGambitSettings['mode'],
            })}
          >
            <option value="strategic">Estratégico · prioriza referências e estilo</option>
            <option value="absolute">Melhor lance encontrado pelo Stockfish</option>
          </select>
        </label>
        <label>
          Tolerância de estratégia: {settings.toleranceCp} centipawns (máx. 300)
          <input
            type="range"
            min="0"
            max="300"
            step="10"
            value={settings.toleranceCp}
            disabled={settings.mode === 'absolute'}
            onChange={(event) => onSettingsChange({
              ...settings,
              toleranceCp: Number(event.target.value),
            })}
          />
        </label>
        <div className="alien-library-actions">
          <span>1 linha fornecida + {bookCount} {bookCount === 1 ? 'PGN importado' : 'PGNs importados'}</span>
          <button type="button" onClick={() => pgnInput.current?.click()}>Importar PGN</button>
          <button type="button" onClick={downloadBackup}>Exportar backup</button>
          <button type="button" onClick={() => backupInput.current?.click()}>Restaurar backup</button>
          <input
            ref={pgnInput}
            type="file"
            accept=".pgn,text/plain"
            hidden
            onChange={(event) => void importPgn(event.target.files?.[0])}
          />
          <input
            ref={backupInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => void importBackup(event.target.files?.[0])}
          />
        </div>
        <p className="alien-library-message">
          Busca estratégica: MultiPV 50 por até 5 s; a profundidade real varia e não é garantida.
          Sem lance de repertório e fora do ataque Alien ativo, o bot retorna à busca Stockfish normal.
          Alvos condicionais
          (Bc4+, Bd3, Bb5, Nf3, g4; depois de Bc4+: Nf3, f4, Qf3, Re1 ou roque) não são sequências
          forçadas: respostas pretas são geradas legalmente pelo motor. A árvore não se treina nem
          expande sozinha; ela usa a linha fornecida e os PGNs importados.
        </p>
        {libraryMessage && <p className="alien-library-message" role="status">{libraryMessage}</p>}
      </section>
      {selected && (
        <div className="bot-challenge-action">
          <p>
            Seu ELO <strong>{profile?.elo ?? 'Convidado'}</strong>
            <span>VS</span>
            <strong>{selected.name}{selected.elo === null ? '' : ` · ${selected.elo} ELO`}</strong>
          </p>
          <button className="entry-primary" onClick={() => onChallenge(selected)}>Desafiar {selected.name}</button>
        </div>
      )}
    </section>
  );
}

function BotCard({
  bot,
  selected,
  onSelect,
}: {
  bot: BotOption;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <article className={`bot-card ${selected ? 'selected' : ''}`}>
      <div className={`bot-avatar bot-avatar-${bot.style}`} aria-label={`Avatar ${bot.name}`}>{bot.avatar}</div>
      <div className="bot-card-title">
        <h3>{bot.name}</h3>
        <span>{bot.elo === null ? 'Stockfish' : `${bot.elo} ELO`}</span>
      </div>
      <p className="bot-personality">{bot.personality}</p>
      <p className="bot-description">{bot.description}</p>
      <button className="entry-secondary" onClick={onSelect} aria-pressed={selected}>
        {selected ? 'Adversário selecionado' : 'Desafiar'}
      </button>
    </article>
  );
}

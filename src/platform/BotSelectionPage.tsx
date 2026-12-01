import { PERSONALITY_BOTS, type PersonalityBot, type PersonalityBotId } from '../engine/personalityBots';
import type { PlayerProfile } from './accountStore';

export default function BotSelectionPage({
  profile,
  guest,
  selectedBot,
  onSelect,
  onChallenge,
}: {
  profile: PlayerProfile | null;
  guest: boolean;
  selectedBot: PersonalityBotId | null;
  onSelect: (bot: PersonalityBot) => void;
  onChallenge: (bot: PersonalityBot) => void;
}) {
  const selected = PERSONALITY_BOTS.find((bot) => bot.id === selectedBot) ?? null;
  return (
    <section className="platform-page bot-selection-page">
      <header className="platform-page-heading">
        <p className="entry-eyebrow">ESCOLHA SEU ADVERSÁRIO</p>
        <h2>Seis estilos. Um tabuleiro.</h2>
        <p>
          O Stockfish aplica o Elo-alvo quando disponível; o estilo só influencia entre lances próximos.
          Ratings são estimativas e variam com o dispositivo e o tempo de busca.
        </p>
        {profile ? (
          <div className="challenge-matchup">
            <span>Seu ELO <strong>{profile.elo}</strong></span>
            <b>VS</b>
            <span>{selected ? selected.name : 'Escolha um bot'} <strong>{selected ? selected.elo : '—'}</strong></span>
          </div>
        ) : guest ? (
          <p className="guest-rating-note">Convidado · partidas sem ELO nem histórico persistente</p>
        ) : null}
      </header>
      <div className="bot-card-grid">
        {PERSONALITY_BOTS.map((bot) => (
          <BotCard
            bot={bot}
            selected={selectedBot === bot.id}
            onSelect={() => onSelect(bot)}
            key={bot.id}
          />
        ))}
      </div>
      {selected && (
        <div className="bot-challenge-action">
          <p>Seu ELO <strong>{profile?.elo ?? 'Convidado'}</strong><span>VS</span><strong>{selected.name} · {selected.elo} ELO</strong></p>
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
  bot: PersonalityBot;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <article className={`bot-card ${selected ? 'selected' : ''}`}>
      <div className={`bot-avatar bot-avatar-${bot.style}`} aria-label={`Avatar ${bot.name}`}>{bot.avatar}</div>
      <div className="bot-card-title">
        <h3>{bot.name}</h3>
        <span>{bot.elo} ELO</span>
      </div>
      <p className="bot-personality">{bot.personality}</p>
      <p className="bot-description">{bot.description}</p>
      <button className="entry-secondary" onClick={onSelect} aria-pressed={selected}>
        {selected ? 'Adversário selecionado' : 'Desafiar'}
      </button>
    </article>
  );
}

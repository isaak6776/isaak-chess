import { useRef, useState, type ChangeEvent } from 'react';
import { eloCategory, publicProfile, updateProfile, type PlayerProfile } from './accountStore';

export default function ProfilePanel({
  profile,
  onClose,
  onUpdate,
}: {
  profile: PlayerProfile | null;
  onClose: () => void;
  onUpdate: (profile: PlayerProfile) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(profile?.displayName ?? 'Convidado');
  const [avatar, setAvatar] = useState(profile?.avatar ?? null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const chooseAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    setSaved(false);
    if (!file.type.startsWith('image/')) {
      setError('Escolha um arquivo de imagem.');
      event.target.value = '';
      return;
    }
    if (file.size > 1_000_000) {
      setError('O avatar deve ter até 1 MB.');
      event.target.value = '';
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Não foi possível ler a imagem.'));
        reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
        reader.readAsDataURL(file);
      });
      setAvatar(dataUrl);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível carregar o avatar.');
    } finally {
      event.target.value = '';
    }
  };

  const save = () => {
    if (!profile) return;
    setError('');
    setSaved(false);
    try {
      const updated = updateProfile(profile.id, { displayName: name, avatar });
      onUpdate(updated);
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível atualizar o perfil.');
    }
  };

  const publicData = profile ? publicProfile(profile) : null;

  return (
    <div className="platform-overlay" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="profile-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-title">
        <header className="profile-dialog-header">
          <div>
            <p className="entry-eyebrow">JOGADOR</p>
            <h2 id="profile-title">{profile ? 'Seu perfil' : 'Perfil de convidado'}</h2>
          </div>
          <button aria-label="Fechar perfil" onClick={onClose}>×</button>
        </header>
        {!profile ? (
          <div className="guest-profile">
            <span className="profile-avatar">♟</span>
            <p>Você está jogando como convidado.</p>
            <p>Esta sessão não salva ELO, histórico, estatísticas nem conquistas.</p>
          </div>
        ) : (
          <>
            <div className="profile-identity">
              <button className="profile-avatar-button" onClick={() => fileInput.current?.click()} aria-label="Alterar avatar">
                {avatar ? <img src={avatar} alt="Avatar do jogador" /> : <span>♞</span>}
                <i>Alterar</i>
              </button>
              <input ref={fileInput} className="sr-only" type="file" accept="image/*" onChange={chooseAvatar} />
              <label className="profile-name-field">
                Nome do jogador
                <input value={name} onChange={(event) => { setName(event.target.value); setSaved(false); }} maxLength={32} />
              </label>
            </div>
            <div className="profile-rating-card">
              <div><small>ELO ATUAL</small><strong>{publicData?.elo}</strong><span>{eloCategory(profile.elo)}</span></div>
              <div><small>MELHOR ELO</small><strong>{profile.bestElo}</strong></div>
            </div>
            <div className="profile-stat-grid">
              <Stat label="Vitórias" value={profile.wins} />
              <Stat label="Derrotas" value={profile.losses} />
              <Stat label="Empates" value={profile.draws} />
              <Stat label="Accuracy média" value={publicData?.averageAccuracy === null
                ? '—'
                : `${publicData?.averageAccuracy.toFixed(1)}%`} />
            </div>
            <p className="profile-privacy-note">
              O perfil público mostra apenas nome, ELO, accuracy disponível, estatísticas e avatar. Seu e-mail e dados internos não são exibidos.
              A accuracy só aparece quando há partidas avaliadas; ainda não há estimativa neste perfil.
            </p>
            {error && <p className="entry-error" role="alert">{error}</p>}
            {saved && <p className="profile-saved" role="status">Perfil atualizado neste dispositivo.</p>}
            <div className="profile-actions">
              <button className="entry-secondary" onClick={save}>Salvar perfil</button>
              <button className="entry-back" onClick={onClose}>Fechar</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div><small>{label}</small><strong>{value}</strong></div>;
}

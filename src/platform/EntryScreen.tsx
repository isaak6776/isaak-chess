import { useMemo, useState, type FormEvent } from 'react';
import {
  createAccount,
  loginAccount,
  passwordRequirements,
  type PlayerProfile,
} from './accountStore';

type EntryView = 'welcome' | 'register' | 'login';

const privacySections = [
  {
    title: 'Quais dados podem ser armazenados',
    body: 'O perfil local pode armazenar nome de usuário, e-mail, preferências, avatar, ELO, estatísticas e histórico de partidas. A senha é transformada em hash com PBKDF2 antes de ser guardada; ela não é enviada a um servidor.',
  },
  {
    title: 'Privacidade e visibilidade',
    body: 'Este aplicativo não tem serviço de contas, comunidade ou sincronização entre dispositivos. Nenhum dado é publicado ou compartilhado com outros usuários. O perfil público do aplicativo contém somente nome, ELO, accuracy disponível, estatísticas e avatar autorizado; e-mail, hash de senha e dados internos não são apresentados na interface pública.',
  },
  {
    title: 'Cookies e armazenamento',
    body: 'O aplicativo usa armazenamento local do navegador para contas, partidas, estatísticas e preferências. Não utiliza cookies de rastreamento próprios. Recursos de hospedagem podem aplicar registros técnicos essenciais, conforme as políticas do provedor.',
  },
  {
    title: 'Sessão e persistência',
    body: '“Permanecer conectado” mantém o identificador da sessão neste dispositivo. Se desmarcado, a sessão fica restrita à sessão do navegador e é removida ao fechar a aba/navegador. Dados do perfil continuam armazenados neste navegador até que sejam removidos.',
  },
  {
    title: 'Partidas e estatísticas',
    body: 'Partidas, ELO e estatísticas são mantidos localmente para o funcionamento do perfil. Convidados não criam um perfil permanente e não persistem ELO, histórico ou conquistas.',
  },
  {
    title: 'Limitações e exclusão',
    body: 'Por não haver backend, não existe recuperação de senha, verificação de e-mail nem sincronização. Os dados ficam acessíveis a quem puder usar o mesmo perfil do navegador ou inspecionar seu armazenamento. Evite reutilizar senhas importantes. A exclusão pode ser solicitada ao responsável pelo aplicativo; como esta versão não possui servidor nem canal de solicitação, você pode remover os dados pelo armazenamento do navegador.',
  },
];

export default function EntryScreen({
  onEnter,
  onGuest,
}: {
  onEnter: (profile: PlayerProfile) => void;
  onGuest: () => void;
}) {
  const [view, setView] = useState<EntryView>('welcome');
  const [showTerms, setShowTerms] = useState(false);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [keepSignedIn, setKeepSignedIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requirements = useMemo(() => passwordRequirements(password), [password]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    if (busy) return;
    if (view === 'register' && password !== confirmation) {
      setError('As senhas não coincidem.');
      return;
    }
    if (view === 'register' && !acceptedTerms) {
      setError('Leia e aceite os Termos de Uso e a Política de Privacidade para continuar.');
      return;
    }
    setBusy(true);
    try {
      const profile = view === 'register'
        ? await createAccount({ username, email, password, acceptedTerms, keepSignedIn })
        : await loginAccount(email, password, keepSignedIn);
      onEnter(profile);
    } catch (reason) {
      setError(reason instanceof Error
        ? reason.message
        : 'Não foi possível acessar a conta local.');
    } finally {
      setBusy(false);
    }
  };

  const openForm = (nextView: 'register' | 'login') => {
    setView(nextView);
    setError('');
  };

  return (
    <main className="entry-screen">
      <div className="entry-particles" aria-hidden="true">
        {Array.from({ length: 18 }, (_, index) => <i key={index} />)}
      </div>
      <section className="entry-card">
        <div className="entry-mark" aria-hidden="true">♞</div>
        <p className="entry-eyebrow">XADREZ · SEU PRÓXIMO MOVIMENTO</p>
        <h1>{view === 'welcome' ? 'Entre no tabuleiro.' : view === 'register' ? 'Crie seu perfil.' : 'Bem-vindo de volta.'}</h1>
        <p className="entry-intro">
          {view === 'welcome'
            ? 'Acompanhe sua evolução, desafie adversários e estude no seu ritmo.'
            : view === 'register'
              ? 'Seu perfil e suas estatísticas ficam neste navegador.'
              : 'Acesse a conta salva neste dispositivo.'}
        </p>

        {view === 'welcome' ? (
          <div className="entry-actions">
            <button className="entry-primary" onClick={() => openForm('register')}>Criar conta</button>
            <button className="entry-secondary" onClick={() => openForm('login')}>Entrar</button>
            <button className="entry-guest" onClick={onGuest}>Continuar como Convidado</button>
          </div>
        ) : (
          <form className="entry-form" onSubmit={submit}>
            {view === 'register' && (
              <>
                <label>
                  Nome de usuário
                  <input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={24} />
                </label>
                <label>
                  E-mail
                  <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
                </label>
              </>
            )}
            {view === 'login' && (
              <label>
                E-mail ou nome de usuário
                <input autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required />
              </label>
            )}
            <label>
              Senha
              <input type="password" autoComplete={view === 'register' ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} required />
            </label>
            {view === 'register' && (
              <>
                <ul className="password-checks" aria-label="Requisitos da senha">
                  {requirements.map((requirement) => (
                    <li className={requirement.valid ? 'valid' : 'invalid'} key={requirement.label}>
                      {requirement.valid ? '✓' : '✗'} {requirement.label}
                    </li>
                  ))}
                </ul>
                <label>
                  Confirmar senha
                  <input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
                </label>
                <label className="entry-checkbox">
                  <input type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} required />
                  <span>Li e concordo com os <button type="button" className="terms-link" onClick={() => setShowTerms(true)}>Termos de Uso e Política de Privacidade</button>.</span>
                </label>
              </>
            )}
            <label className="entry-checkbox">
              <input type="checkbox" checked={keepSignedIn} onChange={(event) => setKeepSignedIn(event.target.checked)} />
              <span>Permanecer conectado neste dispositivo</span>
            </label>
            {error && <p className="entry-error" role="alert">{error}</p>}
            <button
              className="entry-primary"
              type="submit"
              disabled={busy || (view === 'register' && (
                requirements.some((item) => !item.valid) ||
                !acceptedTerms ||
                password !== confirmation
              ))}
            >
              {busy ? 'Aguarde…' : view === 'register' ? 'Criar conta' : 'Entrar'}
            </button>
            <button className="entry-back" type="button" onClick={() => { setView('welcome'); setError(''); }}>
              Voltar às opções
            </button>
          </form>
        )}
        {view === 'welcome' && (
          <p className="entry-local-note">
            Contas demonstrativas: sem servidor ou sincronização. Dados e login ficam neste navegador.
          </p>
        )}
      </section>

      {showTerms && (
        <div className="platform-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setShowTerms(false);
        }}>
          <section className="terms-dialog" role="dialog" aria-modal="true" aria-labelledby="terms-title">
            <header>
              <div>
                <p className="entry-eyebrow">TRANSPARÊNCIA E DADOS</p>
                <h2 id="terms-title">Termos de Uso e Política de Privacidade</h2>
              </div>
              <button aria-label="Fechar termos" onClick={() => setShowTerms(false)}>×</button>
            </header>
            <p className="terms-disclaimer">
              Aplicação estática experimental: as informações abaixo descrevem o armazenamento local
              desta versão e não substituem aconselhamento jurídico.
            </p>
            <div className="terms-sections">
              {privacySections.map((section) => (
                <article key={section.title}>
                  <h3>{section.title}</h3>
                  <p>{section.body}</p>
                </article>
              ))}
            </div>
            <button className="entry-primary" onClick={() => setShowTerms(false)}>Fechar</button>
          </section>
        </div>
      )}
    </main>
  );
}

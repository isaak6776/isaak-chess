import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Chess } from 'chess.js';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { Key } from 'chessground/types';
import type { Session } from '@supabase/supabase-js';
import { isOnlineConfigured, supabase } from './supabaseClient';

type OnlineVariant = 'standard' | 'king_of_the_hill';
type QueueState = 'idle' | 'searching' | 'matched' | 'error';

interface OnlineProfile {
  user_id: string;
  username: string;
  elo: number;
}

interface OnlineMatch {
  id: string;
  white_player: string;
  black_player: string;
  variant: OnlineVariant;
  fen: string;
  ply: number;
  white_time_ms: number;
  black_time_ms: number;
  base_seconds: number;
  increment_seconds: number;
  last_move_at: string;
  status: 'active' | 'finished';
  result: '1-0' | '0-1' | '1/2-1/2' | null;
  termination: string | null;
}

const TIME_CONTROLS = [
  { label: 'Bullet · 1+0', baseSeconds: 60, incrementSeconds: 0 },
  { label: 'Blitz · 3+2', baseSeconds: 180, incrementSeconds: 2 },
  { label: 'Blitz · 5+3', baseSeconds: 300, incrementSeconds: 3 },
  { label: 'Rapid · 10+0', baseSeconds: 600, incrementSeconds: 0 },
] as const;

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error && 'message' in error) {
    return String(error.message);
  }
  return 'Ocorreu um erro inesperado na conexão online.';
}

function formatClock(milliseconds: number): string {
  const safeMs = Math.max(0, milliseconds);
  const totalSeconds = Math.ceil(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const tenths = Math.floor((safeMs % 1000) / 100);
  return totalSeconds < 20
    ? `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function matchResultText(match: OnlineMatch): string {
  if (match.termination === 'king_of_the_hill') return 'Vitória: rei chegou ao centro!';
  if (match.termination === 'timeout') return 'Partida encerrada pelo tempo.';
  if (match.termination === 'resignation') return 'Partida encerrada por desistência.';
  if (match.termination === 'checkmate') return 'Xeque-mate.';
  if (match.result === '1/2-1/2') return 'Empate.';
  return match.result === '1-0' ? 'Vitória das brancas.' : 'Vitória das pretas.';
}

export default function OnlineChessPage({ active }: { active: boolean }) {
  const boardElement = useRef<HTMLDivElement>(null);
  const board = useRef<Api | null>(null);
  const polling = useRef(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<OnlineProfile | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [variant, setVariant] = useState<OnlineVariant>('standard');
  const [timeControl, setTimeControl] = useState<(typeof TIME_CONTROLS)[number]>(TIME_CONTROLS[2]);
  const [queueState, setQueueState] = useState<QueueState>('idle');
  const [searchingCount, setSearchingCount] = useState(0);
  const [match, setMatch] = useState<OnlineMatch | null>(null);
  const [opponentName, setOpponentName] = useState('Oponente');
  const [clockNow, setClockNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [connectionState, setConnectionState] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [reconnectKey, setReconnectKey] = useState(0);
  const timeoutClaimed = useRef(false);
  const submitMoveCallback = useRef<(from: string, to: string) => Promise<void>>(async () => {});
  const invokeGameActionCallback = useRef<(body: {
    action: 'move' | 'resign' | 'timeout';
    matchId: string;
    from?: string;
    to?: string;
    promotion?: string;
  }) => Promise<void>>(async () => {});

  const refreshProfile = useCallback(async (userId: string) => {
    const client = supabase;
    if (!client) return;
    const { data, error: profileError } = await client
      .from('online_profiles')
      .select('user_id, username, elo')
      .eq('user_id', userId)
      .maybeSingle();
    if (profileError) throw profileError;
    setProfile(data as OnlineProfile | null);
  }, []);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let mounted = true;
    void client.auth.getSession().then(async ({ data, error: sessionError }) => {
      if (!mounted) return;
      if (sessionError) {
        setError(getErrorMessage(sessionError));
        return;
      }
      setSession(data.session);
      if (data.session) {
        try {
          await refreshProfile(data.session.user.id);
        } catch (reason) {
          if (mounted) setError(getErrorMessage(reason));
        }
      }
    });
    const { data: listener } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (!nextSession) {
        setProfile(null);
        setMatch(null);
      } else {
        window.setTimeout(() => {
          void refreshProfile(nextSession.user.id).catch((reason: unknown) => {
            if (mounted) setError(getErrorMessage(reason));
          });
        }, 0);
      }
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [refreshProfile]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const client = supabase;
    if (!client || !profile) return;
    let cancelled = false;
    void client
      .from('online_matches')
      .select('*')
      .or(`white_player.eq.${profile.user_id},black_player.eq.${profile.user_id}`)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(async ({ data, error: matchError }) => {
        if (matchError) throw matchError;
        if (!data || cancelled) return;
        const restoredMatch = data as OnlineMatch;
        setMatch(restoredMatch);
        const opponentId = restoredMatch.white_player === profile.user_id
          ? restoredMatch.black_player
          : restoredMatch.white_player;
        const { data: opponent } = await client
          .from('online_profiles')
          .select('username')
          .eq('user_id', opponentId)
          .maybeSingle();
        if (!cancelled && opponent?.username) setOpponentName(opponent.username);
      }, (reason: unknown) => {
        if (!cancelled) setError(getErrorMessage(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [profile]);

  useEffect(() => {
    const client = supabase;
    if (!client || !session || !profile || !active || queueState !== 'searching') return;
    let cancelled = false;
    const search = async () => {
      if (polling.current || cancelled) return;
      polling.current = true;
      try {
        const { data, error: searchError } = await client.rpc('search_online_match', {
          p_variant: variant,
          p_base_seconds: timeControl.baseSeconds,
          p_increment_seconds: timeControl.incrementSeconds,
        });
        if (searchError) throw searchError;
        if (cancelled || !data || typeof data !== 'object') return;
        const result = data as { status?: string; match_id?: string | null; searching_count?: number };
        setSearchingCount(Number(result.searching_count) || 0);
        if (result.status === 'matched' && result.match_id) {
          setQueueState('matched');
          setMessage('Adversário encontrado! Carregando tabuleiro…');
          const { data: matchData, error: matchError } = await client
            .from('online_matches')
            .select('*')
            .eq('id', result.match_id)
            .single();
          if (matchError) throw matchError;
          if (cancelled) return;
          const foundMatch = matchData as OnlineMatch;
          setMatch(foundMatch);
          const opponentId = foundMatch.white_player === profile.user_id
            ? foundMatch.black_player
            : foundMatch.white_player;
          const { data: opponent } = await client
            .from('online_profiles')
            .select('username')
            .eq('user_id', opponentId)
            .maybeSingle();
          if (opponent?.username) setOpponentName(opponent.username);
          setQueueState('idle');
          setMessage('');
        }
        setError('');
      } catch (reason) {
        if (!cancelled) {
          setError(getErrorMessage(reason));
          setQueueState('error');
          void client.rpc('cancel_online_search');
        }
      } finally {
        polling.current = false;
      }
    };
    void search();
    const interval = window.setInterval(() => void search(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [active, profile, queueState, session, timeControl, variant]);

  useEffect(() => {
    const client = supabase;
    if (!client || !match) return;
    setConnectionState('connecting');
    let reconnectTimer: number | undefined;
    const channel = client
      .channel(`online-match:${match.id}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'online_matches', filter: `id=eq.${match.id}` },
        (payload) => {
          setMatch(payload.new as OnlineMatch);
          setConnectionState('connected');
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setConnectionState('connected');
          if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
          void client
            .from('online_matches')
            .select('*')
            .eq('id', match.id)
            .single()
            .then(({ data, error: refreshError }) => {
              if (!refreshError && data) setMatch(data as OnlineMatch);
            });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setConnectionState('reconnecting');
          reconnectTimer = window.setTimeout(() => {
            setReconnectKey((key) => key + 1);
          }, 5000);
        }
      });
    return () => {
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      void client.removeChannel(channel);
    };
  }, [match?.id, reconnectKey, session?.user.id]);

  useEffect(() => {
    if (!supabase || !match || !profile || !boardElement.current) return;
    const chess = new Chess(match.fen);
    const side = match.white_player === profile.user_id ? 'white' : 'black';
    const api = Chessground(boardElement.current!, {
      fen: match.fen,
      orientation: side,
      coordinates: true,
      animation: { enabled: true, duration: 160 },
      movable: {
        color: match.status === 'active' && (chess.turn() === 'w' ? 'white' : 'black') === side
          ? side
          : undefined,
        dests: legalDestinations(chess),
        events: {
          after: (from, to) => {
            void submitMoveCallback.current(from, to);
          },
        },
      },
    });
    board.current = api;
    return () => {
      api.destroy();
      if (board.current === api) board.current = null;
    };
  }, [match, profile, session]);

  const cancelSearch = useCallback(async () => {
    if (!supabase) return;
    const { error: cancelError } = await supabase.rpc('cancel_online_search');
    if (cancelError) setError(getErrorMessage(cancelError));
    setQueueState('idle');
    setSearchingCount(0);
  }, []);

  const handleSignOut = async () => {
    const client = supabase;
    if (!client) return;
    if (queueState === 'searching') await cancelSearch();
    const { error: signOutError } = await client.auth.signOut();
    if (signOutError) setError(getErrorMessage(signOutError));
  };

  const startSearch = async () => {
    if (!supabase || !session || !profile) return;
    setError('');
    setMessage('');
    setQueueState('searching');
  };

  const handleAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (authMode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { username: username.trim() } },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setMessage('Confira seu e-mail para confirmar a conta; depois entre para jogar online.');
        } else {
          const { error: createError } = await supabase.rpc('create_online_profile', {
            p_username: username.trim(),
          });
          if (createError) throw createError;
          await refreshProfile(data.session.user.id);
        }
      } else {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInError) throw signInError;
        await refreshProfile(data.user.id);
      }
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const createProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    try {
      const { error: createError } = await supabase.rpc('create_online_profile', {
        p_username: username.trim(),
      });
      if (createError) throw createError;
      if (session) await refreshProfile(session.user.id);
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const invokeGameAction = useCallback(async (body: {
    action: 'move' | 'resign' | 'timeout';
    matchId: string;
    from?: string;
    to?: string;
    promotion?: string;
  }) => {
    if (!supabase) return;
    try {
      const { data, error: actionError } = await supabase.functions.invoke('online-game', { body });
      if (actionError) {
        setError(getErrorMessage(actionError));
        if (match) {
          const { data: refreshed } = await supabase
            .from('online_matches')
            .select('*')
            .eq('id', match.id)
            .maybeSingle();
          if (refreshed) setMatch(refreshed as OnlineMatch);
        }
        return;
      }
      const nextMatch = (data as { match?: OnlineMatch } | null)?.match;
      if (nextMatch) {
        setMatch(nextMatch);
        setError('');
      }
    } catch (reason) {
      setError(getErrorMessage(reason));
    }
  }, [match]);

  const submitMove = useCallback(async (from: string, to: string) => {
    if (!match || busy) return;
    setBusy(true);
    try {
      const chess = new Chess(match.fen);
      const move = chess.move({ from, to });
      await invokeGameAction({
        action: 'move',
        matchId: match.id,
        from,
        to,
        ...(move.promotion ? { promotion: move.promotion } : {}),
      });
    } catch (reason) {
      setError(getErrorMessage(reason));
      board.current?.set({ fen: match.fen });
    } finally {
      setBusy(false);
    }
  }, [busy, invokeGameAction, match]);
  submitMoveCallback.current = submitMove;
  invokeGameActionCallback.current = invokeGameAction;

  useEffect(() => {
    if (!active && queueState === 'searching') void cancelSearch();
  }, [active, cancelSearch, queueState]);

  useEffect(() => {
    if (!supabase || !match || match.status !== 'active') return;
    timeoutClaimed.current = false;
    const timer = window.setInterval(() => {
      if (timeoutClaimed.current) return;
      const chess = new Chess(match.fen);
      const elapsed = Math.max(0, Date.now() - new Date(match.last_move_at).getTime());
      const remaining = chess.turn() === 'w'
        ? match.white_time_ms - elapsed
        : match.black_time_ms - elapsed;
      if (remaining > -1500) return;
      timeoutClaimed.current = true;
      void invokeGameActionCallback.current({ action: 'timeout', matchId: match.id })
        .finally(() => window.setTimeout(() => { timeoutClaimed.current = false; }, 2000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [match?.id, match?.ply, match?.status]);

  const leaveMatch = async () => {
    if (!match) return;
    const confirmLeave = window.confirm('Desistir da partida online?');
    if (!confirmLeave) return;
    setBusy(true);
    await invokeGameAction({ action: 'resign', matchId: match.id });
    setBusy(false);
  };

  const onlineClock = useMemo(() => {
    if (!match) return { white: 0, black: 0 };
    const chess = new Chess(match.fen);
    const elapsed = match.status === 'active'
      ? Math.max(0, clockNow - new Date(match.last_move_at).getTime())
      : 0;
    return {
      white: Math.max(0, match.white_time_ms - (chess.turn() === 'w' ? elapsed : 0)),
      black: Math.max(0, match.black_time_ms - (chess.turn() === 'b' ? elapsed : 0)),
    };
  }, [clockNow, match]);

  const legalMoves = match ? new Chess(match.fen).moves().length : 0;

  if (!isOnlineConfigured || !supabase) {
    return (
      <section className="platform-page online-page">
        <header className="platform-page-heading">
          <p className="entry-eyebrow">PARTIDAS EM TEMPO REAL</p>
          <h2>Jogue online</h2>
        </header>
        <div className="online-setup-card" role="status">
          <h3>Integração preparada; conexão ainda não configurada</h3>
          <p>
            Para abrir a fila online, configure um projeto Supabase com Auth, banco de dados,
            Realtime e Edge Functions.
          </p>
          <ol>
            <li>Defina <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code> no build do site.</li>
            <li>Aplique a migration <code>supabase/migrations/20261201000000_online_chess.sql</code>.</li>
            <li>Publique a Edge Function <code>online-game</code> e configure a chave service-role somente no Supabase.</li>
          </ol>
          <p className="online-security-note">
            Nenhuma fila ou quantidade de jogadores é simulada enquanto o backend não estiver conectado.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="platform-page online-page">
      <header className="platform-page-heading">
        <p className="entry-eyebrow">PARTIDAS EM TEMPO REAL</p>
        <h2>Jogue online</h2>
        <p>Relógio, fila e lances são validados pelo servidor. A conexão pode ser retomada ao recarregar a página.</p>
      </header>

      {error && <p className="online-error" role="alert">{error}</p>}
      {message && <p className="online-message" role="status">{message}</p>}

      {!session ? (
        <form className="online-auth-card" onSubmit={handleAuth}>
          <h3>{authMode === 'login' ? 'Entre para procurar partida' : 'Crie sua conta online'}</h3>
          {authMode === 'signup' && (
            <label>
              Nome público
              <input
                autoComplete="nickname"
                minLength={3}
                maxLength={24}
                pattern="[A-Za-z0-9_]{3,24}"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="3–24 letras, números ou _"
              />
            </label>
          )}
          <label>
            E-mail
            <input autoComplete="email" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label>
            Senha
            <input autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} type="password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <button className="entry-primary" type="submit" disabled={busy}>
            {busy ? 'Conectando…' : authMode === 'login' ? 'Entrar online' : 'Criar conta online'}
          </button>
          <button className="online-text-button" type="button" onClick={() => setAuthMode((mode) => mode === 'login' ? 'signup' : 'login')}>
            {authMode === 'login' ? 'Ainda não tenho conta online' : 'Já tenho uma conta online'}
          </button>
          <small>As contas online usam autenticação segura do Supabase e são separadas dos perfis locais.</small>
        </form>
      ) : !profile ? (
        <form className="online-auth-card" onSubmit={createProfile}>
          <h3>Escolha seu nome público</h3>
          <p>Ele será mostrado ao seu oponente; seu e-mail nunca é exibido.</p>
          <label>
            Nome público
            <input
              autoComplete="nickname"
              minLength={3}
              maxLength={24}
              pattern="[A-Za-z0-9_]{3,24}"
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="3–24 letras, números ou _"
            />
          </label>
          <button className="entry-primary" type="submit" disabled={busy}>Salvar perfil online</button>
        </form>
      ) : (
        <>
          <div className="online-toolbar">
            <span>Conectado como <strong>{profile.username}</strong> · {profile.elo} Elo</span>
            <button
              className="online-text-button"
              onClick={() => void handleSignOut()}
            >
              Sair da conta online
            </button>
          </div>

          {!match && (
            <div className="online-queue-card">
              <label>
                Variante
                <select value={variant} disabled={queueState === 'searching'} onChange={(event) => setVariant(event.target.value as OnlineVariant)}>
                  <option value="standard">Xadrez clássico</option>
                  <option value="king_of_the_hill">Rei da Colina</option>
                </select>
              </label>
              <label>
                Tempo
                <select
                  value={`${timeControl.baseSeconds}+${timeControl.incrementSeconds}`}
                  disabled={queueState === 'searching'}
                  onChange={(event) => {
                    const selected = TIME_CONTROLS.find((control) =>
                      `${control.baseSeconds}+${control.incrementSeconds}` === event.target.value,
                    );
                    if (selected) setTimeControl(selected);
                  }}
                >
                  {TIME_CONTROLS.map((control) => (
                    <option key={control.label} value={`${control.baseSeconds}+${control.incrementSeconds}`}>
                      {control.label}
                    </option>
                  ))}
                </select>
              </label>
              {queueState === 'searching' ? (
                <div className="online-search-state" aria-live="polite">
                  <span className="online-search-pulse" />
                  <strong>Procurando partida…</strong>
                  <span>{searchingCount} {searchingCount === 1 ? 'pessoa procurando partida' : 'pessoas procurando partida'}</span>
                  <button className="online-secondary-button" onClick={() => void cancelSearch()}>Cancelar busca</button>
                </div>
              ) : (
                <button className="entry-primary" disabled={queueState === 'matched' || busy} onClick={() => void startSearch()}>
                  {queueState === 'error' ? 'Tentar novamente' : 'Procurar adversário'}
                </button>
              )}
              <small>O pareamento busca jogadores na mesma variante e controle de tempo, com rating próximo.</small>
            </div>
          )}

          {match && profile && (
            <div className="online-game-layout">
              <div className="online-game-main">
                <div className="online-player-row">
                  <span>{opponentName}</span>
                  <strong className={match.white_player === profile.user_id ? 'online-clock' : `online-clock ${onlineClock.black < 10000 ? 'low' : ''}`}>
                    {formatClock(match.white_player === profile.user_id ? onlineClock.black : onlineClock.white)}
                  </strong>
                </div>
                <div className="online-board" ref={boardElement} />
                <div className="online-player-row">
                  <span>{profile.username} · {profile.elo}</span>
                  <strong className={`online-clock ${onlineClock[match.white_player === profile.user_id ? 'white' : 'black'] < 10000 ? 'low' : ''}`}>
                    {formatClock(onlineClock[match.white_player === profile.user_id ? 'white' : 'black'])}
                  </strong>
                </div>
                <div className="online-connection" role="status">
                  {connectionState === 'connected' ? 'Conectado · partida sincronizada' : 'Reconectando…'}
                </div>
              </div>
              <aside className="online-game-details">
                <h3>{match.variant === 'king_of_the_hill' ? 'Rei da Colina' : 'Xadrez clássico'}</h3>
                <p>{Math.floor(match.base_seconds / 60)}+{match.increment_seconds} · {legalMoves} lances legais</p>
                <p>Lance {Math.floor(match.ply / 2) + 1}</p>
                {match.status === 'finished' ? (
                  <>
                    <strong className="online-result">{matchResultText(match)}</strong>
                    <button className="entry-primary" onClick={() => setMatch(null)}>Nova partida</button>
                  </>
                ) : (
                  <button className="online-secondary-button" disabled={busy} onClick={() => void leaveMatch()}>
                    {busy ? 'Aguarde…' : 'Desistir'}
                  </button>
                )}
              </aside>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function legalDestinations(chess: Chess): Map<Key, Key[]> {
  const destinations = new Map<Key, Key[]>();
  for (const move of chess.moves({ verbose: true })) {
    const from = move.from as Key;
    const to = move.to as Key;
    const existing = destinations.get(from) ?? [];
    if (!existing.includes(to)) existing.push(to);
    destinations.set(from, existing);
  }
  return destinations;
}

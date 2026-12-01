import { createClient } from 'npm:@supabase/supabase-js@2';
import { Chess, type Square } from 'npm:chess.js@1.4.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface MatchRow {
  id: string;
  white_player: string;
  black_player: string;
  variant: 'standard' | 'king_of_the_hill';
  fen: string;
  ply: number;
  white_time_ms: number;
  black_time_ms: number;
  base_seconds: number;
  increment_seconds: number;
  last_move_at: string;
  status: 'active' | 'finished';
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function resultForTimeout(chess: InstanceType<typeof Chess>, flaggingColor: 'w' | 'b') {
  if (chess.isInsufficientMaterial()) {
    return { result: '1/2-1/2', termination: 'draw' } as const;
  }
  return {
    result: flaggingColor === 'w' ? '0-1' : '1-0',
    termination: 'timeout',
  } as const;
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return response({ error: 'method_not_allowed' }, 405);

  const authorization = request.headers.get('Authorization');
  const token = authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return response({ error: 'authentication_required' }, 401);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return response({ error: 'server_configuration_missing' }, 503);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return response({ error: 'invalid_session' }, 401);

  let body: { action?: string; matchId?: string; from?: string; to?: string; promotion?: string };
  try {
    body = await request.json();
  } catch {
    return response({ error: 'invalid_json' }, 400);
  }
  if (
    !body.matchId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.matchId) ||
    !['move', 'resign', 'timeout'].includes(body.action ?? '')
  ) {
    return response({ error: 'invalid_request' }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: matchData, error: matchError } = await admin
    .from('online_matches')
    .select('*')
    .eq('id', body.matchId)
    .maybeSingle();
  if (matchError) return response({ error: 'match_unavailable' }, 500);
  const match = matchData as MatchRow | null;
  if (!match || (match.white_player !== authData.user.id && match.black_player !== authData.user.id)) {
    return response({ error: 'match_not_found' }, 404);
  }
  if (match.status !== 'active') return response({ error: 'match_finished' }, 409);

  let chess: Chess;
  try {
    chess = new Chess(match.fen);
  } catch {
    return response({ error: 'invalid_match_position' }, 500);
  }

  const now = new Date();
  const elapsedMs = Math.max(0, now.getTime() - new Date(match.last_move_at).getTime());
  const turn = chess.turn();
  const whiteRemaining = Math.max(0, Number(match.white_time_ms) - (turn === 'w' ? elapsedMs : 0));
  const blackRemaining = Math.max(0, Number(match.black_time_ms) - (turn === 'b' ? elapsedMs : 0));
  const playerColor = match.white_player === authData.user.id ? 'w' : 'b';
  let result: '1-0' | '0-1' | '1/2-1/2' | null = null;
  let termination: 'checkmate' | 'draw' | 'timeout' | 'resignation' | 'king_of_the_hill' | null = null;
  let nextFen = match.fen;
  let nextPly = match.ply;
  let nextWhiteRemaining = whiteRemaining;
  let nextBlackRemaining = blackRemaining;

  if (whiteRemaining === 0 || blackRemaining === 0) {
    const flaggedColor = whiteRemaining === 0 ? 'w' : 'b';
    const timeoutResult = resultForTimeout(chess, flaggedColor);
    result = timeoutResult.result;
    termination = timeoutResult.termination;
  } else if (body.action === 'resign') {
    result = playerColor === 'w' ? '0-1' : '1-0';
    termination = 'resignation';
  } else if (body.action === 'timeout') {
    return response({ error: 'clock_has_not_expired' }, 409);
  } else {
    if (playerColor !== turn) return response({ error: 'not_your_turn' }, 409);
    if (!body.from || !body.to || !/^[a-h][1-8]$/.test(body.from) || !/^[a-h][1-8]$/.test(body.to)) {
      return response({ error: 'invalid_move' }, 400);
    }

    try {
      chess.move({
        from: body.from,
        to: body.to,
        ...(body.promotion ? { promotion: body.promotion } : {}),
      });
    } catch {
      return response({ error: 'illegal_move' }, 422);
    }
    nextFen = chess.fen();
    nextPly += 1;
    const incrementMs = match.increment_seconds * 1000;
    if (turn === 'w') nextWhiteRemaining = whiteRemaining + incrementMs;
    else nextBlackRemaining = blackRemaining + incrementMs;

    const kingReachedHill =
      match.variant === 'king_of_the_hill' &&
      ['d4', 'e4', 'd5', 'e5'].some((square) => {
        const king = chess.get(square as Square);
        return king?.type === 'k' && king.color === turn;
      });
    if (kingReachedHill) {
      result = turn === 'w' ? '1-0' : '0-1';
      termination = 'king_of_the_hill';
    } else if (chess.isCheckmate()) {
      result = turn === 'w' ? '1-0' : '0-1';
      termination = 'checkmate';
    } else if (chess.isDraw()) {
      result = '1/2-1/2';
      termination = 'draw';
    }
  }

  const finished = result !== null;
  const { data: updated, error: updateError } = await admin
    .from('online_matches')
    .update({
      fen: nextFen,
      ply: nextPly,
      white_time_ms: nextWhiteRemaining,
      black_time_ms: nextBlackRemaining,
      last_move_at: now.toISOString(),
      status: finished ? 'finished' : 'active',
      result,
      termination,
      ...(finished ? { finished_at: now.toISOString() } : {}),
    })
    .eq('id', match.id)
    .eq('ply', match.ply)
    .eq('status', 'active')
    .select('*')
    .maybeSingle();

  if (updateError) return response({ error: 'move_save_failed' }, 500);
  if (!updated) return response({ error: 'match_changed_retry' }, 409);
  return response({ match: updated, server_time: now.toISOString() });
});

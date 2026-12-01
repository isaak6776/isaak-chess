create extension if not exists pgcrypto;

create table if not exists public.online_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (char_length(username) between 3 and 24),
  elo integer not null default 800 check (elo between 0 and 4000),
  created_at timestamptz not null default now()
);

create table if not exists public.matchmaking_queue (
  user_id uuid primary key references auth.users (id) on delete cascade,
  variant text not null check (variant in ('standard', 'king_of_the_hill')),
  base_seconds integer not null check (base_seconds between 60 and 1800),
  increment_seconds integer not null check (increment_seconds between 0 and 30),
  elo integer not null check (elo between 0 and 4000),
  queued_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now()
);

create index if not exists matchmaking_queue_bucket_idx
  on public.matchmaking_queue (variant, base_seconds, increment_seconds, queued_at);

create table if not exists public.online_matches (
  id uuid primary key default gen_random_uuid(),
  white_player uuid not null references auth.users (id),
  black_player uuid not null references auth.users (id),
  variant text not null check (variant in ('standard', 'king_of_the_hill')),
  base_seconds integer not null check (base_seconds between 60 and 1800),
  increment_seconds integer not null check (increment_seconds between 0 and 30),
  fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  ply integer not null default 0 check (ply >= 0),
  white_time_ms bigint not null,
  black_time_ms bigint not null,
  last_move_at timestamptz not null default now(),
  status text not null default 'active' check (status in ('active', 'finished')),
  result text check (result in ('1-0', '0-1', '1/2-1/2')),
  termination text check (termination in ('checkmate', 'draw', 'timeout', 'resignation', 'king_of_the_hill')),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (white_player <> black_player),
  check ((status = 'active' and result is null and finished_at is null)
    or (status = 'finished' and result is not null and finished_at is not null))
);

create index if not exists online_matches_players_idx
  on public.online_matches (white_player, black_player, status);

alter table public.online_profiles enable row level security;
alter table public.matchmaking_queue enable row level security;
alter table public.online_matches enable row level security;

drop policy if exists "Public can read online player cards" on public.online_profiles;
create policy "Public can read online player cards"
  on public.online_profiles for select to authenticated using (true);

drop policy if exists "Players can read their matches" on public.online_matches;
create policy "Players can read their matches"
  on public.online_matches for select to authenticated
  using (auth.uid() = white_player or auth.uid() = black_player);

grant select on public.online_profiles, public.online_matches to authenticated;
revoke all on public.matchmaking_queue from anon, authenticated;
revoke insert, update, delete on public.online_matches from anon, authenticated;
revoke insert, update, delete on public.online_profiles from anon, authenticated;

create or replace function public.create_online_profile(p_username text)
returns public.online_profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_username text := btrim(p_username);
  v_profile public.online_profiles;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if v_username !~ '^[[:alnum:]_]{3,24}$' then
    raise exception 'username_invalid' using errcode = '22023';
  end if;

  insert into public.online_profiles (user_id, username)
  values (v_user_id, v_username)
  on conflict (user_id) do update set username = excluded.username
  returning * into v_profile;
  return v_profile;
end;
$$;

create or replace function public.search_online_match(
  p_variant text,
  p_base_seconds integer,
  p_increment_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_elo integer;
  v_opponent uuid;
  v_match_id uuid;
  v_white uuid;
  v_black uuid;
  v_count integer;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_variant not in ('standard', 'king_of_the_hill') then
    raise exception 'variant_invalid' using errcode = '22023';
  end if;
  if p_base_seconds not between 60 and 1800
    or p_increment_seconds not between 0 and 30 then
    raise exception 'time_control_invalid' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext(
    p_variant || ':' || p_base_seconds::text || ':' || p_increment_seconds::text
  ));

  delete from public.matchmaking_queue
  where heartbeat_at < now() - interval '30 seconds';

  select id into v_match_id
  from public.online_matches
  where status = 'active'
    and (white_player = v_user_id or black_player = v_user_id)
  order by created_at desc
  limit 1;
  if v_match_id is not null then
    return jsonb_build_object('status', 'matched', 'match_id', v_match_id, 'searching_count', 0);
  end if;

  select elo into v_elo from public.online_profiles where user_id = v_user_id;
  if v_elo is null then
    raise exception 'online_profile_required' using errcode = '22023';
  end if;

  insert into public.matchmaking_queue (
    user_id, variant, base_seconds, increment_seconds, elo, queued_at, heartbeat_at
  ) values (
    v_user_id, p_variant, p_base_seconds, p_increment_seconds, v_elo, now(), now()
  )
  on conflict (user_id) do update set
    queued_at = case
      when public.matchmaking_queue.variant = excluded.variant
        and public.matchmaking_queue.base_seconds = excluded.base_seconds
        and public.matchmaking_queue.increment_seconds = excluded.increment_seconds
      then public.matchmaking_queue.queued_at
      else now()
    end,
    variant = excluded.variant,
    base_seconds = excluded.base_seconds,
    increment_seconds = excluded.increment_seconds,
    elo = excluded.elo,
    heartbeat_at = now();

  select user_id into v_opponent
  from public.matchmaking_queue
  where variant = p_variant
    and base_seconds = p_base_seconds
    and increment_seconds = p_increment_seconds
    and user_id <> v_user_id
    and heartbeat_at >= now() - interval '30 seconds'
    and abs(elo - v_elo) <= 300
  order by abs(elo - v_elo), queued_at
  for update skip locked
  limit 1;

  if v_opponent is not null then
    delete from public.matchmaking_queue where user_id in (v_user_id, v_opponent);
    if random() < 0.5 then
      v_white := v_user_id;
      v_black := v_opponent;
    else
      v_white := v_opponent;
      v_black := v_user_id;
    end if;
    insert into public.online_matches (
      white_player, black_player, variant, base_seconds, increment_seconds,
      white_time_ms, black_time_ms
    ) values (
      v_white, v_black, p_variant, p_base_seconds, p_increment_seconds,
      p_base_seconds::bigint * 1000, p_base_seconds::bigint * 1000
    ) returning id into v_match_id;
    return jsonb_build_object('status', 'matched', 'match_id', v_match_id, 'searching_count', 0);
  end if;

  select count(*) into v_count
  from public.matchmaking_queue
  where variant = p_variant
    and base_seconds = p_base_seconds
    and increment_seconds = p_increment_seconds
    and heartbeat_at >= now() - interval '30 seconds';

  return jsonb_build_object('status', 'searching', 'match_id', null, 'searching_count', v_count);
end;
$$;

create or replace function public.cancel_online_search()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.matchmaking_queue where user_id = auth.uid();
$$;

revoke all on function public.create_online_profile(text) from public;
revoke all on function public.search_online_match(text, integer, integer) from public;
revoke all on function public.cancel_online_search() from public;
grant execute on function public.create_online_profile(text) to authenticated;
grant execute on function public.search_online_match(text, integer, integer) to authenticated;
grant execute on function public.cancel_online_search() to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.online_matches;
exception
  when duplicate_object then null;
end;
$$;

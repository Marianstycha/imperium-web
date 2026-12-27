-- =====================================================================
-- IMPERIUM — Souboj vědomostí: samostatná webová verze (GitHub Pages + Supabase)
-- Backend = stejný projekt kin jako Filmový kvíz (Lovable Cloud / Supabase).
-- Tabulky imperium_* + anonymní RPC (SECURITY DEFINER — bez toho anon nic
-- nezapíše ani neuvidí). Hráči NEPOTŘEBUJÍ žádný účet: jen odkaz + PIN.
-- Spustit JEDNOU v SQL editoru projektu kin, poté imperium_questions_seed.sql.
-- Bezpečné i opakovaně (IF NOT EXISTS / OR REPLACE). Žádná jiná data se nemění.
-- Herní pravidla zrcadlí js/engine.js a js/server.js (autorita = server).
-- =====================================================================

create table if not exists public.imperium_questions (
  id text primary key,
  type text not null check (type in ('mc','est')),
  cat text not null,
  q text not null,
  options jsonb,            -- mc: pole 4 odpovědí
  correct int,              -- mc: index správné odpovědi
  answer numeric,           -- est: správné číslo
  unit text,                -- est: jednotka
  explanation text
);

create table if not exists public.imperium_rooms (
  pin text primary key,
  host_token text not null,
  status text not null default 'lobby',   -- lobby | playing
  settings jsonb not null default '{}'::jsonb,
  state jsonb,                            -- herní stav (engine), null v lobby
  question_opened_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.imperium_players (
  id text primary key,
  room_pin text not null references public.imperium_rooms(pin) on delete cascade,
  device_token text not null,
  name text not null,
  character text not null default 'kral',
  is_ai boolean not null default false,
  personality text,
  ready boolean not null default false,
  joined_at timestamptz not null default now(),
  unique (room_pin, device_token)
);

-- Přístup jen přes RPC (SECURITY DEFINER). Přímý přístup anon nemá.
alter table public.imperium_questions enable row level security;
alter table public.imperium_rooms enable row level security;
alter table public.imperium_players enable row level security;

-- ---------- pomocné ----------
create or replace function public.imperium_unique_name(p_pin text, p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare v text := coalesce(nullif(trim(p_name), ''), 'Vládce'); i int := 2;
begin
  if not exists (select 1 from imperium_players where room_pin = p_pin and name = v) then return v; end if;
  while exists (select 1 from imperium_players where room_pin = p_pin and name = v || ' ' || i) loop i := i + 1; end loop;
  return v || ' ' || i;
end $$;

create or replace function public.imperium_pick_question(p_state jsonb, p_type text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  -- čistý tvar otázky pro herní stav: jen klíče id/type/cat/q/o/c/a/u/x
  -- (get_state pak u otevřené otázky maže 'c' resp. 'a' — jiný klíč s odpovědí ve stavu není)
  select jsonb_build_object('id', q.id, 'type', q.type, 'cat', q.cat, 'q', q.q, 'o', q.options, 'c', q.correct, 'a', q.answer, 'u', q.unit, 'x', q.explanation)
  into v from imperium_questions q
  where q.type = p_type and not (coalesce(p_state -> 'usedQuestions', '[]'::jsonb) @> jsonb_build_array(q.id))
  order by random() limit 1;
  if v is null then
    select jsonb_build_object('id', q.id, 'type', q.type, 'cat', q.cat, 'q', q.q, 'o', q.options, 'c', q.correct, 'a', q.answer, 'u', q.unit, 'x', q.explanation)
    into v from imperium_questions q where q.type = p_type order by random() limit 1;
  end if;
  return v;
end $$;

create or replace function public.imperium_scores(p_state jsonb) returns jsonb
language plpgsql immutable as $$
declare v jsonb := '{}'::jsonb; t jsonb;
begin
  for t in select * from jsonb_array_elements(p_state -> 'territories') loop
    if t ->> 'owner' is not null then
      v := jsonb_set(v, array[t ->> 'owner'], to_jsonb(coalesce((v ->> (t ->> 'owner'))::int, 0) +
        case t ->> 'type' when 'castle' then 1000 when 'strategic' then 300 else 200 end));
    end if;
  end loop;
  return v;
end $$;

-- ---------- místnosti ----------
create or replace function public.imperium_create_room(p_device_token text, p_name text, p_character text, p_settings jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_pin text; v_id text := 'p' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
begin
  loop
    v_pin := lpad((100000 + floor(random() * 900000))::int::text, 6, '0');
    exit when not exists (select 1 from imperium_rooms where pin = v_pin);
  end loop;
  insert into imperium_rooms(pin, host_token, settings) values (v_pin, p_device_token, coalesce(p_settings, '{}'::jsonb));
  insert into imperium_players(id, room_pin, device_token, name, character)
  values (v_id, v_pin, p_device_token, imperium_unique_name(v_pin, p_name), coalesce(p_character, 'kral'));
  return jsonb_build_object('ok', true, 'pin', v_pin, 'playerId', v_id);
end $$;

create or replace function public.imperium_join_room(p_pin text, p_device_token text, p_name text, p_character text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; v_id text; v_count int;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found then return jsonb_build_object('error', 'room_not_found', 'message', 'Místnost s tímto PINem neexistuje. Zkontroluj PIN u hostitele a zkus to znovu.'); end if;
  select id into v_id from imperium_players where room_pin = p_pin and device_token = p_device_token;
  if v_id is not null then return jsonb_build_object('ok', true, 'pin', p_pin, 'playerId', v_id, 'rejoined', true); end if; -- idempotentní
  if r.status <> 'lobby' then return jsonb_build_object('error', 'already_started', 'message', 'Hra v této místnosti už běží.'); end if;
  select count(*) into v_count from imperium_players where room_pin = p_pin;
  if v_count >= 6 then return jsonb_build_object('error', 'full', 'message', 'Místnost je plná (max. 6 hráčů).'); end if;
  v_id := 'p' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
  insert into imperium_players(id, room_pin, device_token, name, character)
  values (v_id, p_pin, p_device_token, imperium_unique_name(p_pin, p_name), coalesce(p_character, 'kral'));
  return jsonb_build_object('ok', true, 'pin', p_pin, 'playerId', v_id);
end $$;

create or replace function public.imperium_lobby_action(p_pin text, p_device_token text, p_character text, p_ready boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update imperium_players set character = coalesce(p_character, character), ready = coalesce(p_ready, ready)
  where room_pin = p_pin and device_token = p_device_token;
  if not found then return jsonb_build_object('error', 'not_in_room'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.imperium_add_bot(p_pin text, p_device_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; v_count int; v_id text := 'p' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
  names text[] := array['Král Počítač I.','Moudrá Sovana','Rytíř Algoritm','Královna Databáze','Baron Binár','Vévoda Vektor'];
  pers text[] := array['beginner','advanced','expert','aggressive','defensive','careful','wild'];
  chars text[] := array['kral','kralovna','rytir','princezna','carodej','viking','pirat','cisar'];
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found then return jsonb_build_object('error', 'room_not_found'); end if;
  if r.host_token <> p_device_token then return jsonb_build_object('error', 'host_only'); end if;
  if r.status <> 'lobby' then return jsonb_build_object('error', 'already_started'); end if;
  select count(*) into v_count from imperium_players where room_pin = p_pin;
  if v_count >= 6 then return jsonb_build_object('error', 'full'); end if;
  insert into imperium_players(id, room_pin, device_token, name, character, is_ai, personality, ready)
  values (v_id, p_pin, 'ai_' || v_id, names[(v_count % 6) + 1], chars[(v_count % 8) + 1], true, pers[(v_count % 7) + 1], true);
  return jsonb_build_object('ok', true, 'playerId', v_id);
end $$;

-- ---------- stav pro klienta (bez správných odpovědí) ----------
create or replace function public.imperium_get_state(p_pin text, p_device_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; v_me text; v_state jsonb; v_players jsonb;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found then return jsonb_build_object('error', 'room_not_found', 'message', 'Místnost s tímto PINem neexistuje.'); end if;
  select id into v_me from imperium_players where room_pin = p_pin and device_token = p_device_token;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'character', character, 'isAI', is_ai, 'ready', ready) order by joined_at), '[]'::jsonb)
  into v_players from imperium_players where room_pin = p_pin;
  v_state := r.state;
  if v_state is not null then
    if v_state ->> 'phase' = 'division' then
      v_state := jsonb_set(v_state, '{division,question}', (v_state -> 'division' -> 'question') - 'a');
      v_state := jsonb_set(v_state, '{division,myAnswered}', to_jsonb(coalesce((v_state -> 'division' -> 'answers') ? v_me, false)));
      v_state := jsonb_set(v_state, '{division,answeredCount}', to_jsonb((select count(*) from jsonb_object_keys(coalesce(v_state -> 'division' -> 'answers', '{}'::jsonb)))));
      v_state := jsonb_set(v_state, '{division,answers}', '{}'::jsonb);
    end if;
    if v_state ->> 'phase' = 'duel' then
      if v_state -> 'duel' ->> 'stage' = 'mc' then v_state := jsonb_set(v_state, '{duel,question}', (v_state -> 'duel' -> 'question') - 'c'); end if;
      if v_state -> 'duel' -> 'estQuestion' is not null then v_state := jsonb_set(v_state, '{duel,estQuestion}', (v_state -> 'duel' -> 'estQuestion') - 'a'); end if;
      v_state := jsonb_set(v_state, '{duel,answered}', jsonb_build_object(
        'attacker', coalesce((v_state -> 'duel' -> 'answers') ? (v_state -> 'duel' ->> 'attacker'), false),
        'defender', coalesce((v_state -> 'duel' -> 'answers') ? (v_state -> 'duel' ->> 'defender'), false)));
      v_state := jsonb_set(v_state, '{duel,answers}', '{}'::jsonb);
    end if;
    if v_state -> 'finalDuel' is not null then
      if v_state -> 'finalDuel' -> 'question' is not null then v_state := jsonb_set(v_state, '{finalDuel,question}', (v_state -> 'finalDuel' -> 'question') - 'a'); end if;
      v_state := jsonb_set(v_state, '{finalDuel,myAnswered}', to_jsonb(coalesce((v_state -> 'finalDuel' -> 'answers') ? v_me, false)));
      v_state := jsonb_set(v_state, '{finalDuel,answers}', '{}'::jsonb);
    end if;
    v_state := jsonb_set(v_state, '{scores}', imperium_scores(r.state));
  end if;
  return jsonb_build_object('ok', true, 'pin', p_pin, 'status', r.status, 'isHost', r.host_token = p_device_token,
    'myPlayerId', v_me, 'players', v_players, 'state', v_state);
end $$;

-- POZN.: imperium_start_game, imperium_submit_answer, imperium_pick_territory,
-- imperium_attack, imperium_next_turn, imperium_rematch a imperium_drive_ai
-- jsou definovány v souboru imperium_game_rpcs.sql (druhá část migrace).

grant execute on all functions in schema public to anon, authenticated;

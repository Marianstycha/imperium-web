-- =====================================================================
-- IMPERIUM v4 — CRITICAL FIX balíček (nasadit přes Lovable query_database
-- do projektu kin d4be445c; jen CREATE OR REPLACE funkcí imperium_*):
--  1) imperium_resolve_division: oprava "missing FROM-clause entry for
--     table x" (řazení přes klíče jsonb místo neexistujícího aliasu tabulky)
--  2) imperium_timeout_sweep (NOVÁ): automatické vyhodnocení po vypršení
--     časového limitu; volá ji imperium_get_state při každém pollingu
--  3) imperium_get_state: volá sweep + vrací settings místnosti (lobby
--     pak ukazuje správný počet trůnů podle nastavení hostitele)
--  4) imperium_join_room / imperium_add_bot: kapacita podle
--     settings.players hostitele (dřív natvrdo 6)
--  5) imperium_build_state: barvy hráčů dle speku (rubín, královská modř,
--     smaragd, zlato, fialová, tyrkys)
-- =====================================================================

create or replace function public.imperium_timeout_sweep(p_pin text) returns void
language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; s jsonb; d jsonb; v_pid text; att_ok boolean; def_ok boolean; v_q jsonb; v_aa numeric; v_dd numeric; v_reset boolean := false;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found or r.state is null or r.status <> 'playing' or r.question_opened_at is null then return; end if;
  s := r.state;
  if s ->> 'phase' not in ('division','duel','final') then return; end if;
  if extract(epoch from (now() - r.question_opened_at)) < coalesce((s -> 'settings' ->> 'answerSeconds')::int, 20) + 12 then return; end if;

  if s ->> 'phase' = 'division' then
    for v_pid in select e ->> 'id' from jsonb_array_elements(imperium_alive(s)) e loop
      if not ((s -> 'division' -> 'answers') ? v_pid) then
        s := jsonb_set(s, array['division','answers', v_pid], jsonb_build_object('value', -1000000000, 'ms', 999999, 'timeout', true));
      end if;
    end loop;
    s := imperium_resolve_division(s);
    s := imperium_log(s, 'Čas vypršel — chybějící odhady byly uzavřeny automaticky.');
  elsif s ->> 'phase' = 'final' then
    if s -> 'finalDuel' -> 'question' is null then
      v_q := imperium_pick_question(s, 'est');
      s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
      s := jsonb_set(s, '{finalDuel,question}', v_q);
      update imperium_rooms set state = s, question_opened_at = now(), version = version + 1, updated_at = now() where pin = p_pin;
      return;
    end if;
    for v_pid in select t from jsonb_array_elements_text(s -> 'finalDuel' -> 'tied') as t loop
      if not ((s -> 'finalDuel' -> 'answers') ? v_pid) then
        s := jsonb_set(s, array['finalDuel','answers', v_pid], jsonb_build_object('value', -1000000000, 'ms', 999999, 'timeout', true));
      end if;
    end loop;
    v_q := s -> 'finalDuel' -> 'question';
    select e ->> 'id' into v_pid from jsonb_array_elements(imperium_alive(s)) e
    where (s -> 'finalDuel' -> 'tied') @> to_jsonb(e ->> 'id')
    order by abs((s -> 'finalDuel' -> 'answers' -> (e ->> 'id') ->> 'value')::numeric - (v_q ->> 'a')::numeric),
             (s -> 'finalDuel' -> 'answers' -> (e ->> 'id') ->> 'ms')::int
    limit 1;
    s := jsonb_set(s, '{winner}', to_jsonb(v_pid));
    s := jsonb_set(s, '{phase}', '"finished"');
    s := imperium_log(s, 'Závěrečný odhad rozhodl (čas vypršel). Vítězem je ' || (imperium_player(s, v_pid) ->> 'name') || '!');
  else -- duel
    d := s -> 'duel';
    if not ((d -> 'answers') ? (d ->> 'attacker')) then
      s := jsonb_set(s, array['duel','answers', d ->> 'attacker'],
        case when d ->> 'stage' = 'mc' then jsonb_build_object('chosen', -1, 'ms', 999999, 'timeout', true)
             else jsonb_build_object('value', -1000000000, 'ms', 999999, 'timeout', true) end);
    end if;
    if not ((d -> 'answers') ? (d ->> 'defender')) then
      s := jsonb_set(s, array['duel','answers', d ->> 'defender'],
        case when d ->> 'stage' = 'mc' then jsonb_build_object('chosen', -1, 'ms', 999999, 'timeout', true)
             else jsonb_build_object('value', -1000000000, 'ms', 999999, 'timeout', true) end);
    end if;
    d := s -> 'duel';
    if d ->> 'stage' = 'mc' then
      att_ok := (d -> 'answers' -> (d ->> 'attacker') ->> 'chosen')::int = (d -> 'question' ->> 'c')::int;
      def_ok := (d -> 'answers' -> (d ->> 'defender') ->> 'chosen')::int = (d -> 'question' ->> 'c')::int;
      if att_ok and not def_ok then
        s := imperium_finish_duel(s, true, 'Útočník odpověděl správně, obránce neodpověděl včas.');
      elsif not att_ok then
        s := imperium_finish_duel(s, false, case when def_ok then 'Obránce odpověděl správně a území ubránil.' else 'Čas vypršel a oba chybovali — území zůstává obránci.' end);
      else
        v_q := imperium_pick_question(s, 'est');
        s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
        s := jsonb_set(s, '{duel,stage}', '"est"');
        s := jsonb_set(s, '{duel,estQuestion}', v_q);
        s := jsonb_set(s, '{duel,answers}', '{}'::jsonb);
        v_reset := true;
      end if;
    else
      v_q := d -> 'estQuestion';
      v_aa := abs((d -> 'answers' -> (d ->> 'attacker') ->> 'value')::numeric - (v_q ->> 'a')::numeric);
      v_dd := abs((d -> 'answers' -> (d ->> 'defender') ->> 'value')::numeric - (v_q ->> 'a')::numeric);
      if v_aa < v_dd then s := imperium_finish_duel(s, true, 'Odhadová otázka: útočník byl přesnější.');
      elsif v_dd < v_aa then s := imperium_finish_duel(s, false, 'Odhadová otázka: obránce byl přesnější.');
      elsif (d -> 'answers' -> (d ->> 'attacker') ->> 'ms')::int < (d -> 'answers' -> (d ->> 'defender') ->> 'ms')::int then s := imperium_finish_duel(s, true, 'Stejná odchylka — rozhodla rychlost útočníka.');
      else s := imperium_finish_duel(s, false, 'Úplná shoda — území zůstává obránci.'); end if;
    end if;
  end if;
  update imperium_rooms set state = s, version = version + 1, updated_at = now(),
    question_opened_at = case when v_reset then now() else question_opened_at end
    where pin = p_pin;
  perform imperium_drive_ai(p_pin);
end $$;

create or replace function public.imperium_resolve_division(p_state jsonb) returns jsonb
language plpgsql immutable as $$
declare v_q jsonb := p_state -> 'division' -> 'question'; v_arr jsonb;
begin
  -- OPRAVA v4: poddotaz má alias s a sloupec x je jsonb hodnota, NE tabulka;
  -- x.diff proto padalo na "missing FROM-clause entry for table x".
  -- Řazení musí číst klíče uvnitř jsonb: (x ->> 'diff') atd.
  select jsonb_agg(x order by (x ->> 'diff')::numeric, (x ->> 'ms')::numeric, (x ->> 'rot')::int) into v_arr from (
    select jsonb_build_object('pid', e ->> 'id',
      'diff', abs((p_state -> 'division' -> 'answers' -> (e ->> 'id') ->> 'value')::numeric - (v_q ->> 'a')::numeric),
      'ms', (p_state -> 'division' -> 'answers' -> (e ->> 'id') ->> 'ms')::numeric,
      'rot', 0) as x
    from jsonb_array_elements(imperium_alive(p_state)) e
  ) s;
  p_state := jsonb_set(p_state, '{division,order}', (select jsonb_agg(x -> 'pid') from jsonb_array_elements(v_arr) x));
  p_state := jsonb_set(p_state, '{division,results}', v_arr);
  p_state := jsonb_set(p_state, '{division,resolved}', 'true');
  p_state := jsonb_set(p_state, '{division,pickPointer}', '0');
  p_state := jsonb_set(p_state, '{phase}', '"division_pick"');
  return imperium_log(p_state, 'Odhadová otázka rozhodla o pořadí rozdělování.');
end $$;

create or replace function public.imperium_get_state(p_pin text, p_device_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; v_me text; v_state jsonb; v_players jsonb;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found then return jsonb_build_object('error', 'room_not_found', 'message', 'Místnost s tímto PINem neexistuje.'); end if;
  perform imperium_timeout_sweep(p_pin); -- v4: automatické vyhodnocení po vypršení limitu
  select * into r from imperium_rooms where pin = p_pin;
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
    'settings', r.settings, 'myPlayerId', v_me, 'players', v_players, 'state', v_state);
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
  if v_count >= coalesce((r.settings ->> 'players')::int, 6) then return jsonb_build_object('error', 'full', 'message', 'Místnost je plná (max. ' || coalesce((r.settings ->> 'players')::int, 6) || ' hráčů).'); end if;
  v_id := 'p' || substr(md5(random()::text || clock_timestamp()::text), 1, 10);
  insert into imperium_players(id, room_pin, device_token, name, character)
  values (v_id, p_pin, p_device_token, imperium_unique_name(p_pin, p_name), coalesce(p_character, 'kral'));
  return jsonb_build_object('ok', true, 'pin', p_pin, 'playerId', v_id);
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
  if v_count >= coalesce((r.settings ->> 'players')::int, 6) then return jsonb_build_object('error', 'full', 'message', 'Místnost je plná.'); end if;
  insert into imperium_players(id, room_pin, device_token, name, character, is_ai, personality, ready)
  values (v_id, p_pin, 'ai_' || v_id, names[(v_count % 6) + 1], chars[(v_count % 8) + 1], true, pers[(v_count % 7) + 1], true);
  return jsonb_build_object('ok', true, 'playerId', v_id);
end $$;

create or replace function public.imperium_build_state(p_pin text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r imperium_rooms; v_players jsonb; v_np int; v_n int; v_cols int; v_rows int;
  names text[] := array['Praha','Karlštejn','Kutná Hora','Mělník','Krkonoše','Český Krumlov','Tábor','Plzeň','Loket','Cheb','Karlovy Vary','Bečov','Žatec','Litoměřice','Děčín','Šumava','České Švýcarsko','Liberec','Jizerské hory','Orlické hory','Pardubice','Hradec Králové','Kuks','Adršpach','Broumov','Moravský Krumlov','Brno','Olomouc','Kroměříž','Telč','Třebíč','Jihlava','Znojmo','Mikulov','Lednice','Beskydy','Ostrava','Opava','Štramberk','Rožnov','Bouzov','Konopiště'];
  kinds text[] := array['castle-city','castle','town','town','mountain','castle','town','town','castle','town','town','castle','town','town','town','forest','forest','town','mountain','mountain','town','town','village','forest','town','castle','town','town','town','town','town','town','town','town','castle','mountain','town','town','village','village','castle','castle'];
  colors text[] := array['#c8102e','#1450a0','#1d9e57','#d9a514','#7a3fa0','#0e9db0'];
  xs float[] := '{}'; ys float[] := '{}'; neis jsonb[] := '{}';
  v_terr jsonb := '[]'::jsonb; i int; j int; gx int; gy int;
  v_cand int[]; v_castles int[] := '{}'; v_strat int; v_deg int;
  v_seen int[]; v_queue int[]; v_cur int; v_nb int; v_best int; v_bd float; v_d float;
  v_state jsonb; v_order jsonb;
begin
  select * into r from imperium_rooms where pin = p_pin;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'character', character, 'isAI', is_ai, 'personality', personality) order by joined_at), '[]'::jsonb)
  into v_players from imperium_players where room_pin = p_pin;
  v_np := jsonb_array_length(v_players);
  v_n := (array[15,21,28,35,42])[greatest(2, least(6, v_np)) - 1];
  v_cols := ceil(sqrt(v_n * 1.5))::int; v_rows := ceil(v_n::float / v_cols)::int;
  for i in 0..v_n - 1 loop
    gx := i % v_cols; gy := i / v_cols;
    xs := xs || (8 + (gx + 0.5) * (84.0 / v_cols) + (random() - 0.5) * 3);
    ys := ys || (10 + (gy + 0.5) * (80.0 / v_rows) + (random() - 0.5) * 3);
    neis := neis || '[]'::jsonb;
  end loop;
  -- sousedství: 2 nejbližší vždy, 3. pokud je blízko
  for i in 1..v_n loop
    declare ord int[]; begin
      select array_agg(k order by d) into ord from (
        select k, sqrt(power(xs[i]-xs[k],2) + power(ys[i]-ys[k],2)) as d from generate_series(1, v_n) k where k <> i
      ) s;
      for j in 1..least(3, v_n - 1) loop
        if j <= 2 or sqrt(power(xs[i]-xs[ord[j]],2) + power(ys[i]-ys[ord[j]],2)) < 26 then
          if not (neis[i] @> to_jsonb(ord[j] - 1)) then neis[i] := neis[i] || to_jsonb(ord[j] - 1); end if;
          if not (neis[ord[j]] @> to_jsonb(i - 1)) then neis[ord[j]] := neis[ord[j]] || to_jsonb(i - 1); end if;
        end if;
      end loop;
    end;
  end loop;
  -- propojenost mapy
  for guard in 1..10 loop
    v_seen := array[1]; v_queue := array[1];
    while array_length(v_queue, 1) > 0 loop
      v_cur := v_queue[1]; v_queue := v_queue[2:];
      for v_nb in select (e::int) + 1 from jsonb_array_elements_text(neis[v_cur]) e loop
        if not (v_nb = any(v_seen)) then v_seen := v_seen || v_nb; v_queue := v_queue || v_nb; end if;
      end loop;
    end loop;
    exit when array_length(v_seen, 1) = v_n;
    select k into i from generate_series(1, v_n) k where not (k = any(v_seen)) limit 1;
    v_best := v_seen[1]; v_bd := 1e9;
    foreach j in array v_seen loop
      v_d := sqrt(power(xs[i]-xs[j],2) + power(ys[i]-ys[j],2));
      if v_d < v_bd then v_bd := v_d; v_best := j; end if;
    end loop;
    neis[i] := neis[i] || to_jsonb(v_best - 1); neis[v_best] := neis[v_best] || to_jsonb(i - 1);
  end loop;
  -- hlavní hrady: rozprostřené indexy
  v_cand := array[0, v_cols - 1, v_n - 1, v_n - v_cols, v_n / 2, v_n / 2 + v_cols - 1];
  for i in 0..v_np - 1 loop v_castles := v_castles || v_cand[(i % array_length(v_cand, 1)) + 1]; end loop;
  v_strat := greatest(2, round(v_n * 0.2)::int);
  for i in 0..v_n - 1 loop
    v_deg := jsonb_array_length(neis[i + 1]);
    v_terr := v_terr || jsonb_build_object(
      'id', 't' || i, 'name', names[i + 1], 'kind', kinds[i + 1],
      'x', xs[i + 1], 'y', ys[i + 1],
      'type', case when i = any(v_castles) then 'castle'
                   when v_deg >= 4 and v_strat > 0 then 'strategic' else 'normal' end,
      'owner', null, 'castleLevel', case when i = any(v_castles) then 3 else 0 end,
      'neighbors', (select jsonb_agg('t' || (e::int)) from jsonb_array_elements_text(neis[i + 1]) e));
    if not (i = any(v_castles)) and v_deg >= 4 and v_strat > 0 then v_strat := v_strat - 1; end if;
  end loop;
  -- vlastníci hradů
  for i in 0..v_np - 1 loop
    v_terr := jsonb_set(v_terr, array[v_castles[i + 1]::text], jsonb_set(v_terr -> v_castles[i + 1], '{owner}', to_jsonb(v_players -> i ->> 'id')));
  end loop;
  select jsonb_agg((e || jsonb_build_object('color', colors[ord::int], 'ready', true, 'eliminated', false,
      'abilities', jsonb_build_object('fifty', 1, 'time', 1, 'swap', 1, 'shield', 1))) order by ord)
  into v_players from jsonb_array_elements(v_players) with ordinality as t(e, ord);
  select jsonb_agg(e ->> 'id') into v_order from jsonb_array_elements(v_players) e;
  v_state := jsonb_build_object(
    'phase', 'lobby', 'round', 1, 'totalRounds', coalesce((r.settings ->> 'rounds')::int, 6),
    'settings', jsonb_build_object('mode', coalesce(r.settings ->> 'mode', 'classic'), 'answerSeconds', coalesce((r.settings ->> 'answerSeconds')::int, 20), 'abilities', coalesce((r.settings ->> 'abilities')::boolean, false)),
    'players', v_players, 'territories', v_terr, 'division', null, 'duel', null, 'finalDuel', null,
    'turnIndex', 0, 'turnOrder', v_order, 'log', jsonb_build_array('Hlavní hrady byly přiděleny. Království čeká na rozdělení!'),
    'winner', null, 'usedQuestions', '[]'::jsonb);
  return v_state;
end $$;

--  6) imperium_next_turn_state: oprava "column v does not exist"
--     (jsonb_each_text vrací sloupec value, ne v) — padal konec kol.

create or replace function public.imperium_next_turn_state(p_state jsonb) returns jsonb
language plpgsql immutable as $$
declare v_alive jsonb; v_scores jsonb; v_top int; v_tied jsonb; v_first jsonb;
begin
  p_state := jsonb_set(p_state, '{phase}', '"battle"');
  p_state := jsonb_set(p_state, '{duel}', 'null');
  p_state := jsonb_set(p_state, '{turnIndex}', to_jsonb((p_state ->> 'turnIndex')::int + 1));
  v_alive := imperium_alive(p_state);
  if (p_state ->> 'turnIndex')::int >= jsonb_array_length(v_alive) then
    p_state := jsonb_set(p_state, '{turnIndex}', '0');
    p_state := jsonb_set(p_state, '{round}', to_jsonb((p_state ->> 'round')::int + 1));
    -- rotace pořadí hráčů mezi koly
    select jsonb_agg(e) into v_first from (select e, row_number() over () rn from jsonb_array_elements(p_state -> 'players') e) s where rn > 1;
    p_state := jsonb_set(p_state, '{players}', coalesce(v_first, '[]'::jsonb) || (p_state -> 'players' -> 0));
    if (p_state ->> 'round')::int > (p_state ->> 'totalRounds')::int then
      v_scores := imperium_scores(p_state);
      select max((je.value)::int) into v_top from jsonb_each_text(v_scores) je; -- OPRAVA v4: sloupec se jmenuje value, ne v
      select jsonb_agg(e) into v_tied from jsonb_array_elements(v_alive) e where (v_scores ->> (e ->> 'id'))::int = v_top;
      if jsonb_array_length(v_tied) = 1 then
        p_state := jsonb_set(p_state, '{phase}', '"finished"');
        p_state := jsonb_set(p_state, '{winner}', to_jsonb(v_tied -> 0 ->> 'id'));
      else
        p_state := jsonb_set(p_state, '{phase}', '"final"');
        p_state := jsonb_set(p_state, '{finalDuel}', jsonb_build_object('tied', (select jsonb_agg(e -> 'id') from jsonb_array_elements(v_tied) e), 'answers', '{}'::jsonb, 'question', null));
        p_state := imperium_log(p_state, 'Shoda na čele! O vítězi rozhodne závěrečná odhadová otázka.');
      end if;
      return p_state;
    end if;
  end if;
  if jsonb_array_length(v_alive) = 1 then
    p_state := jsonb_set(p_state, '{phase}', '"finished"');
    p_state := jsonb_set(p_state, '{winner}', to_jsonb(v_alive -> 0 ->> 'id'));
    p_state := imperium_log(p_state, (v_alive -> 0 ->> 'name') || ' ovládl(a) celé království!');
  end if;
  return p_state;
end $$;

grant execute on all functions in schema public to anon, authenticated;

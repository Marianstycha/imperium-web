-- IMPERIUM — ZBÝVAJÍCÍ část nasazení (po částečném nasazení 27.12.: tabulky + pomocné funkce už v DB jsou).
-- Obsahuje: RPC místností ze schématu + seed otázek (2 hromadné inserty) + herní RPC.
-- Lze spustit celé najednou v SQL editoru projektu kin, nebo po částech přes Lovable query_database.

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
  if v_count >= coalesce((r.settings ->> 'players')::int, 6) then return jsonb_build_object('error', 'full', 'message', 'Místnost je plná (max. ' || coalesce((r.settings ->> 'players')::int, 6) || ' hráčů).'); end if;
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
  if v_count >= coalesce((r.settings ->> 'players')::int, 6) then return jsonb_build_object('error', 'full', 'message', 'Místnost je plná.'); end if;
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

-- POZN.: imperium_start_game, imperium_submit_answer, imperium_pick_territory,
-- imperium_attack, imperium_next_turn, imperium_rematch a imperium_drive_ai
-- jsou definovány v souboru imperium_game_rpcs.sql (druhá část migrace).

grant execute on all functions in schema public to anon, authenticated;

-- ---------- seed otázek ----------
insert into public.imperium_questions(id,type,cat,q,options,correct,explanation) values ('mc01','mc','Česká republika','Která řeka je nejdelší na území Česka?','["Labe","Vltava","Morava","Ohře"]'::jsonb,1,'Vltava měří 430 km, Labe na našem území 370 km.'),('mc02','mc','Česká republika','Ve kterém městě stojí hrad Karlštejn?','["Je to vesnice u Berouna","V Praze","V Kutné Hoře","V Mělníku"]'::jsonb,0,'Karlštejn leží ve stejnojmenné obci v okrese Beroun.'),('mc03','mc','Česká republika','Které město je proslulé lázeňskými oplatky a kolonádou?','["Luhačovice","Karlovy Vary","Teplice","Poděbrady"]'::jsonb,1,'Karlovy Vary jsou největší české lázně.'),('mc04','mc','Česká republika','Jak se jmenuje nejvyšší hora Česka?','["Praděd","Lysá hora","Sněžka","Klínovec"]'::jsonb,2,'Sněžka měří 1 603 m n. m.'),('mc05','mc','Česká republika','Který hrad je největší hradní komplex na světě podle Guinnessovy knihy?','["Karlštejn","Pražský hrad","Český Krumlov","Loket"]'::jsonb,1,'Pražský hrad má rozlohu téměř 70 000 m².'),('mc06','mc','Česká republika','Ve kterém kraji leží Karlovy Vary?','["Ústeckém","Plzeňském","Karlovarském","Libereckém"]'::jsonb,2,'Karlovarský kraj je nejmenší kraj Česka.'),('mc07','mc','Historie','Který panovník založil Karlštejn a Karlovu univerzitu?','["Václav IV.","Karel IV.","Rudolf II.","Přemysl Otakar II."]'::jsonb,1,'Karel IV., král český a císař římský.'),('mc08','mc','Historie','Ve kterém roce vzniklo Československo?','["1914","1918","1938","1945"]'::jsonb,1,'ČSR vznikla 28. října 1918.'),('mc09','mc','Historie','Kdo byl prvním prezidentem Československa?','["Edvard Beneš","Klement Gottwald","Tomáš G. Masaryk","Václav Havel"]'::jsonb,2,'T. G. Masaryk byl prezidentem v letech 1918–1935.'),('mc10','mc','Historie','Bitva na Bílé hoře se odehrála v roce…','["1526","1620","1648","1740"]'::jsonb,1,'Bitva na Bílé hoře proběhla 8. listopadu 1620.'),('mc11','mc','Historie','Který český král je nazýván „král železný a zlatý“?','["Václav II.","Přemysl Otakar II.","Jiří z Poděbrad","Karel IV."]'::jsonb,1,'Přemysl Otakar II. padl v bitvě na Moravském poli roku 1278.'),('mc12','mc','Historie','Sametová revoluce začala v roce…','["1968","1985","1989","1993"]'::jsonb,2,'Události odstartovaly 17. listopadu 1989.'),('mc13','mc','Zeměpis','Jaké je hlavní město Polska?','["Krakov","Varšava","Gdaňsk","Poznaň"]'::jsonb,1,'Varšava je hlavním městem od 16. století.'),('mc14','mc','Zeměpis','Která je největší poušť světa (mimo polární oblasti)?','["Gobi","Sahara","Kalahari","Atacama"]'::jsonb,1,'Sahara má rozlohu asi 9,2 milionu km².'),('mc15','mc','Zeměpis','Kterým oceánem protéká Golfský proud?','["Tichým","Indickým","Atlantským","Severním ledovým"]'::jsonb,2,'Golfský proud otepluje západní pobřeží Evropy.'),('mc16','mc','Zeměpis','Mount Everest leží na hranici Nepálu a…','["Indie","Číny","Bhútánu","Pákistánu"]'::jsonb,1,'Everest (8 849 m) stojí na hranici Nepálu a Tibetu (Číny).'),('mc17','mc','Zeměpis','Která země má nejvíce obyvatel?','["Čína","USA","Indie","Indonésie"]'::jsonb,2,'Indie předstihla Čínu v roce 2023.'),('mc18','mc','Zeměpis','Hlavním městem Austrálie je…','["Sydney","Melbourne","Canberra","Perth"]'::jsonb,2,'Canberra byla pro hlavní město účelově vybudována.'),('mc19','mc','České filmy','Kdo režíroval film Pelíšky?','["Jan Svěrák","Jan Hřebejk","Jiří Menzel","Zdeněk Svěrák"]'::jsonb,1,'Pelíšky (1999) režíroval Jan Hřebejk.'),('mc20','mc','České filmy','Který český film získal Oscara za nejlepší cizojazyčný film?','["Kolja","Pelíšky","Musíme si pomáhat","Vesničko má středisková"]'::jsonb,0,'Kolja Jana Svěráka získal Oscara v roce 1997.'),('mc21','mc','Filmy','Kdo hraje Jacka ve filmu Titanic?','["Brad Pitt","Leonardo DiCaprio","Tom Cruise","Matt Damon"]'::jsonb,1,'Leonardo DiCaprio ztvárnil Jacka Dawsona.'),('mc22','mc','Filmy','Ve kterém filmu zazní hláška „Ať tě provází Síla“?','["Star Trek","Avatar","Star Wars","Pán prstenů"]'::jsonb,2,'Star Wars (Hvězdné války) George Lucase.'),('mc23','mc','Pohádky','Kdo napsal pohádku O chytré kmotře a knihu Devatero pohádek?','["Božena Němcová","Karel Čapek","Jan Drda","Václav Čtvrtek"]'::jsonb,1,'Devatero pohádek napsal Karel Čapek.'),('mc24','mc','Pohádky','Jak se jmenuje čert v pohádce S čerty nejsou žerty?','["Lucifer","Janek","Dorota","Petr"]'::jsonb,1,'Mladého čerta Janka hraje Ondřej Vetchý.'),('mc25','mc','Příroda','Které zvíře je největší suchozemský savec?','["Hroch","Slon africký","Žirafa","Nosorožec"]'::jsonb,1,'Slon africký může vážit až 6 tun.'),('mc26','mc','Příroda','Kolik nohou má pavouk?','["6","8","10","12"]'::jsonb,1,'Pavouci mají 8 nohou, hmyz jen 6.'),('mc27','mc','Příroda','Který strom je českým národním stromem?','["Dub","Buk","Lípa","Smrk"]'::jsonb,2,'Lípa malolistá je národním stromem Česka.'),('mc28','mc','Zvířata','Jak se říká mláděti koně?','["Hříbě","Telátko","Jehně","Kůzle"]'::jsonb,0,'Mládě koně je hříbě.'),('mc29','mc','Příroda','Který pták je největší na světě?','["Tučňák císařský","Pštros","Albatros","Kondor"]'::jsonb,1,'Pštros dvouprstý měří až 2,7 m.'),('mc30','mc','Věda','Jaký je chemický vzorec vody?','["CO₂","H₂O","O₂","NaCl"]'::jsonb,1,'Voda = dva atomy vodíku a jeden kyslíku.'),('mc31','mc','Věda','Která planeta je nejblíže Slunci?','["Venuše","Mars","Merkur","Země"]'::jsonb,2,'Merkur oběhne Slunce za 88 dní.'),('mc32','mc','Věda','Kdo formuloval teorii relativity?','["Isaac Newton","Albert Einstein","Niels Bohr","Galileo Galilei"]'::jsonb,1,'Albert Einstein, speciální relativita 1905.'),('mc33','mc','Sport','Kolik hráčů jednoho fotbalového týmu je současně na hřišti?','["9","10","11","12"]'::jsonb,2,'Fotbal hraje 11 proti 11.'),('mc34','mc','Sport','Ve kterém sportu se uděluje Stanley Cup?','["Basketbal","Lední hokej","Baseball","Americký fotbal"]'::jsonb,1,'Stanley Cup je trofej vítěze NHL.'),('mc35','mc','Hudba','Kdo složil symfonickou báseň Vltava?','["Antonín Dvořák","Bedřich Smetana","Leoš Janáček","Bohuslav Martinů"]'::jsonb,1,'Vltava je druhá část cyklu Má vlast (1874).'),('mc36','mc','Hudba','Kolik strun má klasická kytara?','["4","5","6","7"]'::jsonb,2,'Klasická kytara má 6 strun.'),('mc37','mc','Literatura','Kdo napsal Babičku?','["Karolina Světlá","Božena Němcová","Alois Jirásek","Karel Hynek Mácha"]'::jsonb,1,'Babička Boženy Němcové vyšla v roce 1855.'),('mc38','mc','Literatura','Jak se jmenuje čarodějnický učedník v knihách J. K. Rowlingové?','["Ron Weasley","Harry Potter","Frodo Pytlík","Percy Jackson"]'::jsonb,1,'Harry Potter a kámen mudrců vyšel v roce 1997.'),('mc39','mc','Umění','Kdo namaloval obraz Mona Lisa?','["Michelangelo","Rembrandt","Leonardo da Vinci","Claude Monet"]'::jsonb,2,'Leonardo da Vinci, počátek 16. století.'),('mc40','mc','Technologie','Co znamená zkratka „www“?','["World Wide Web","Web World Wide","Wide World Web","World Web Window"]'::jsonb,0,'World Wide Web vytvořil Tim Berners-Lee v CERNu.'),('mc41','mc','Gastronomie','Z jakého masa se tradičně dělá svíčková na smetaně?','["Vepřového","Hovězího","Kuřecího","Telecího"]'::jsonb,1,'Svíčková je hovězí maso z kýty (falešná svíčková).'),('mc42','mc','Logika','Kolik měsíců má 28 dní?','["1","2","11","Všech 12"]'::jsonb,3,'Každý měsíc má aspoň 28 dní.'),('mc43','mc','Matematika','Kolik je 7 × 8?','["54","56","48","64"]'::jsonb,1,'7 × 8 = 56.'),('mc44','mc','Matematika','Které číslo následuje v řadě 2, 6, 12, 20, …?','["28","30","32","36"]'::jsonb,1,'Rozdíly rostou: +4, +6, +8, +10 → 30.'),('mc45','mc','Historie','Karlova univerzita byla založena v roce…','["1212","1348","1420","1620"]'::jsonb,1,'Založena 7. dubna 1348 Karlem IV.'),('mc46','mc','Zeměpis','Která řeka protéká Prahou?','["Labe","Sázava","Vltava","Berounka"]'::jsonb,2,'Vltava se u Mělníka vlévá do Labe.'),('mc47','mc','Sport','Kolik zlatých medailí získala gymnastka Věra Čáslavská na OH?','["3","5","7","9"]'::jsonb,2,'Věra Čáslavská získala 7 zlatých olympijských medailí.'),('mc48','mc','Všeobecné znalosti','Kolik barev má duha (základních, podle tradice)?','["5","6","7","8"]'::jsonb,2,'Tradičně sedm: červená až fialová.') on conflict (id) do nothing;
insert into public.imperium_questions(id,type,cat,q,answer,unit,explanation) values ('es01','est','Česká republika','Kolik obyvatel má Praha (v milionech, na desetiny)?',1.4,'mil.','Praha má přibližně 1,4 milionu obyvatel.'),('es02','est','Zeměpis','Jak vysoká je Sněžka (metry nad mořem)?',1603,'m','Sněžka měří 1 603 m n. m.'),('es03','est','Zeměpis','Jak dlouhá je řeka Vltava (km)?',430,'km','Vltava měří 430 km.'),('es04','est','Historie','V jakém roce byl položen základní kámen Karlova mostu? (9. 7. v 5:31 podle legendy)',1357,'rok','Karlův most se začal stavět v roce 1357.'),('es05','est','Zeměpis','Kolik kilometrů měří státní hranice Česka celkem (přibližně)?',2320,'km','Hranice Česka měří asi 2 320 km.'),('es06','est','Příroda','Kolik kilogramů váží dospělý slon africký (tun přepočti na kg — udej kg)?',6000,'kg','Velký samec slona váží kolem 6 000 kg.'),('es07','est','Věda','Jaká je rychlost světla ve vakuu (tisíce km/s)?',300,'tis. km/s','Světlo letí rychlostí asi 300 tisíc km/s.'),('es08','est','Věda','Kolik kostí má dospělý člověk?',206,'kostí','Dospělý člověk má 206 kostí.'),('es09','est','Filmy','V jakém roce měl premiéru film Pelíšky?',1999,'rok','Pelíšky měly premiéru v roce 1999.'),('es10','est','Sport','Jak dlouhý je maraton (km, na jedno desetinné místo)?',42.2,'km','Maraton měří 42,195 km.'),('es11','est','Zeměpis','Kolik metrů měří Eiffelova věž včetně antény?',330,'m','Eiffelova věž měří 330 m.'),('es12','est','Příroda','Kolik dní trvá březost slonice (přibližně)?',640,'dní','Slonice je březí asi 22 měsíců, tedy ~640 dní.'),('es13','est','Historie','V jakém roce přistáli lidé poprvé na Měsíci?',1969,'rok','Apollo 11 přistálo 20. července 1969.'),('es14','est','Česká republika','Kolik schodů vede na rozhlednu Petřín (přibližně)?',299,'schodů','Na Petřínskou rozhlednu vede 299 schodů.'),('es15','est','Matematika','Kolik sekund má jeden den?',86400,'s','24 × 60 × 60 = 86 400 sekund.'),('es16','est','Zeměpis','Kolik kilometrů je vzdušnou čarou z Prahy do Karlových Varů (přibližně)?',110,'km','Vzdušnou čarou asi 110 km, po silnici ~130 km.'),('es17','est','Příroda','Jak rychle běží gepard (km/h, maximálně)?',100,'km/h','Gepard vyvine krátce až ~100 km/h.'),('es18','est','Hudba','V jakém roce se narodil Bedřich Smetana?',1824,'rok','Bedřich Smetana se narodil 2. března 1824.'),('es19','est','Všeobecné znalosti','Kolik písmen má česká abeceda včetně písmen s diakritikou?',42,'písmen','Česká abeceda má 42 písmen.'),('es20','est','Zeměpis','Kolik obyvatel má Česká republika (v milionech, na desetiny)?',10.9,'mil.','Česko má přibližně 10,9 milionu obyvatel.'),('es21','est','Filmy','Kolik minut trvá film Pelíšky (přibližně)?',115,'min','Pelíšky trvají asi 115 minut.'),('es22','est','Historie','Jak dlouho vládl Karel IV. jako český král (let)?',32,'let','Karel IV. vládl 1346–1378, tedy 32 let.'),('es23','est','Příroda','Kolik zubů má dospělý člověk včetně zubů moudrosti?',32,'zubů','Úplný chrup dospělého má 32 zubů.'),('es24','est','Sport','V jakém roce se konaly olympijské hry v Tokiu, kde zazářila Věra Čáslavská (3 zlaté)?',1964,'rok','Tokio 1964 — Čáslavská tam získala 3 zlaté medaile.') on conflict (id) do nothing;

-- =====================================================================
-- IMPERIUM — herní RPC (2. část migrace, spustit po imperium_schema.sql
-- a imperium_questions_seed.sql). Zrcadlí js/engine.js + js/server.js.
-- Veškerá autorita je na serveru; klient nikdy nedostane správnou odpověď
-- před uzavřením otázky (imperium_get_state je skrývá).
-- =====================================================================

-- ---------- stavba mapy a nové hry ----------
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

create or replace function public.imperium_start_game(p_pin text, p_device_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; v_state jsonb; v_q jsonb; v_cnt int;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found then return jsonb_build_object('error', 'room_not_found'); end if;
  if r.host_token <> p_device_token then return jsonb_build_object('error', 'host_only', 'message', 'Hru může spustit jen hostitel.'); end if;
  select count(*) into v_cnt from imperium_players where room_pin = p_pin;
  if v_cnt < 2 then return jsonb_build_object('error', 'need_players', 'message', 'Ke hře jsou potřeba aspoň 2 hráči (přidej AI soupeře, nebo počkej na hráče).'); end if;
  if exists (select 1 from imperium_players where room_pin = p_pin and not ready) then return jsonb_build_object('error', 'not_ready', 'message', 'Všichni hráči musí být připraveni.'); end if;
  v_state := imperium_build_state(p_pin);
  v_q := imperium_pick_question(v_state, 'est');
  v_state := jsonb_set(v_state, '{usedQuestions}', jsonb_build_array(v_q ->> 'id'));
  v_state := jsonb_set(v_state, '{phase}', '"division"');
  v_state := jsonb_set(v_state, '{division}', jsonb_build_object('questionId', v_q ->> 'id', 'question', v_q, 'answers', '{}'::jsonb, 'order', '[]'::jsonb, 'pickPointer', 0, 'resolved', false));
  update imperium_rooms set state = v_state, status = 'playing', question_opened_at = now(), version = version + 1, updated_at = now() where pin = p_pin;
  perform imperium_drive_ai(p_pin);
  return jsonb_build_object('ok', true);
end $$;

-- ---------- pomocné nad stavem ----------
create or replace function public.imperium_terr(p_state jsonb, p_tid text) returns jsonb
language sql immutable as $$
  select e from jsonb_array_elements(p_state -> 'territories') e where e ->> 'id' = p_tid limit 1 $$;

create or replace function public.imperium_set_terr(p_state jsonb, p_tid text, p_patch jsonb) returns jsonb
language plpgsql immutable as $$
declare v jsonb := '[]'::jsonb; e jsonb;
begin
  for e in select * from jsonb_array_elements(p_state -> 'territories') loop
    if e ->> 'id' = p_tid then e := e || p_patch; end if;
    v := v || e;
  end loop;
  return jsonb_set(p_state, '{territories}', v);
end $$;

create or replace function public.imperium_player(p_state jsonb, p_pid text) returns jsonb
language sql immutable as $$
  select e from jsonb_array_elements(p_state -> 'players') e where e ->> 'id' = p_pid limit 1 $$;

create or replace function public.imperium_log(p_state jsonb, p_msg text) returns jsonb
language sql immutable as $$
  select jsonb_set(p_state, '{log}', (p_state -> 'log') || to_jsonb(p_msg)) $$;

create or replace function public.imperium_alive(p_state jsonb) returns jsonb
language sql immutable as $$
  select coalesce(jsonb_agg(e), '[]'::jsonb) from jsonb_array_elements(p_state -> 'players') e where not coalesce((e ->> 'eliminated')::boolean, false) $$;

-- rozdělení: vyhodnocení pořadí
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

create or replace function public.imperium_current_picker(p_state jsonb) returns text
language plpgsql immutable as $$
declare v_order jsonb := p_state -> 'division' -> 'order'; v_ptr int := (p_state -> 'division' ->> 'pickPointer')::int; i int; v_pid text;
begin
  if not exists (select 1 from jsonb_array_elements(p_state -> 'territories') e where e ->> 'owner' is null) then return null; end if;
  for i in 0..jsonb_array_length(v_order) * 2 loop
    v_pid := v_order ->> ((v_ptr + i) % jsonb_array_length(v_order));
    if exists (select 1 from jsonb_array_elements(p_state -> 'players') e where e ->> 'id' = v_pid and not coalesce((e ->> 'eliminated')::boolean, false)) then return v_pid; end if;
  end loop;
  return null;
end $$;

create or replace function public.imperium_pickable(p_state jsonb, p_pid text) returns jsonb
language plpgsql immutable as $$
declare v_adj jsonb; v_all jsonb;
begin
  select coalesce(jsonb_agg(e), '[]'::jsonb) into v_all from jsonb_array_elements(p_state -> 'territories') e where e ->> 'owner' is null;
  select coalesce(jsonb_agg(e), '[]'::jsonb) into v_adj from jsonb_array_elements(p_state -> 'territories') e
  where e ->> 'owner' is null and exists (
    select 1 from jsonb_array_elements_text(e -> 'neighbors') n
    where (imperium_terr(p_state, n) ->> 'owner') = p_pid);
  if jsonb_array_length(v_adj) > 0 then return v_adj; end if;
  return v_all;
end $$;

-- dokončení souboje
create or replace function public.imperium_finish_duel(p_state jsonb, p_won boolean, p_reason text) returns jsonb
language plpgsql immutable as $$
declare d jsonb := p_state -> 'duel'; t jsonb; att jsonb; def jsonb; e jsonb;
begin
  t := imperium_terr(p_state, d ->> 'territoryId');
  att := imperium_player(p_state, d ->> 'attacker'); def := imperium_player(p_state, d ->> 'defender');
  p_state := jsonb_set(p_state, '{duel,result}', jsonb_build_object('attackerWon', p_won, 'reason', p_reason));
  if p_won then
    if t ->> 'type' = 'castle' then
      if (t ->> 'castleLevel')::int - 1 <= 0 then
        if p_state -> 'settings' ->> 'mode' = 'family' then
          p_state := imperium_set_terr(p_state, t ->> 'id', jsonb_build_object('owner', d ->> 'attacker', 'castleLevel', 3));
          p_state := imperium_log(p_state, (att ->> 'name') || ' dobyl(a) hrad ' || (t ->> 'name') || '! (Rodinný režim: nikdo nevypadává.)');
        else
          for e in select * from jsonb_array_elements(p_state -> 'territories') loop
            if e ->> 'owner' = (d ->> 'defender') then p_state := imperium_set_terr(p_state, e ->> 'id', jsonb_build_object('owner', d ->> 'attacker')); end if;
          end loop;
          p_state := jsonb_set(p_state, '{players}', (select jsonb_agg(case when x ->> 'id' = (d ->> 'defender') then x || '{"eliminated":true}'::jsonb else x end) from jsonb_array_elements(p_state -> 'players') x));
          p_state := imperium_log(p_state, (att ->> 'name') || ' dobyl(a) hlavní hrad! ' || (def ->> 'name') || ' přechází do role diváka.');
        end if;
      else
        p_state := imperium_set_terr(p_state, t ->> 'id', jsonb_build_object('castleLevel', (t ->> 'castleLevel')::int - 1));
        p_state := imperium_log(p_state, 'Obrana hradu ' || (t ->> 'name') || ' oslabena (' || ((t ->> 'castleLevel')::int - 1) || '/3).');
      end if;
    else
      p_state := imperium_set_terr(p_state, t ->> 'id', jsonb_build_object('owner', d ->> 'attacker'));
      p_state := imperium_log(p_state, (att ->> 'name') || ' dobyl(a) území ' || (t ->> 'name') || '.');
    end if;
  else
    p_state := imperium_log(p_state, (def ->> 'name') || ' ubránil(a) ' || (t ->> 'name') || '.');
  end if;
  p_state := jsonb_set(p_state, '{phase}', '"duel_result"');
  return p_state;
end $$;

-- další tah / konec hry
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

-- ---------- odpovědi ----------
create or replace function public.imperium_submit_answer(p_pin text, p_device_token text, p_chosen int, p_value numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; v_me text; s jsonb; v_ms int; d jsonb; att_ok boolean; def_ok boolean; v_q jsonb; v_aa numeric; v_dd numeric;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found or r.state is null then return jsonb_build_object('error', 'no_game'); end if;
  select id into v_me from imperium_players where room_pin = p_pin and device_token = p_device_token;
  if v_me is null then return jsonb_build_object('error', 'not_in_room'); end if;
  s := r.state;
  v_ms := greatest(0, (extract(epoch from (now() - coalesce(r.question_opened_at, now()))) * 1000)::int);
  if s ->> 'phase' = 'division' then
    if (s -> 'division' -> 'answers') ? v_me then return jsonb_build_object('error', 'duplicate'); end if;
    s := jsonb_set(s, array['division','answers', v_me], jsonb_build_object('value', p_value, 'ms', v_ms));
    if (select count(*) from jsonb_object_keys(s -> 'division' -> 'answers')) >= jsonb_array_length(imperium_alive(s)) then
      s := imperium_resolve_division(s);
    end if;
  elsif s ->> 'phase' = 'duel' then
    d := s -> 'duel';
    if v_me <> (d ->> 'attacker') and v_me <> (d ->> 'defender') then return jsonb_build_object('error', 'not_in_duel'); end if;
    if (d -> 'answers') ? v_me then return jsonb_build_object('error', 'duplicate'); end if;
    if d ->> 'stage' = 'mc' then
      s := jsonb_set(s, array['duel','answers', v_me], jsonb_build_object('chosen', p_chosen, 'ms', v_ms));
    else
      s := jsonb_set(s, array['duel','answers', v_me], jsonb_build_object('value', p_value, 'ms', v_ms));
    end if;
    d := s -> 'duel';
    if (d -> 'answers') ? (d ->> 'attacker') and (d -> 'answers') ? (d ->> 'defender') then
      if d ->> 'stage' = 'mc' then
        att_ok := (d -> 'answers' -> (d ->> 'attacker') ->> 'chosen')::int = (d -> 'question' ->> 'c')::int;
        def_ok := (d -> 'answers' -> (d ->> 'defender') ->> 'chosen')::int = (d -> 'question' ->> 'c')::int;
        if att_ok and not def_ok then
          s := imperium_finish_duel(s, true, 'Útočník odpověděl správně, obránce chyboval.');
        elsif not att_ok then
          s := imperium_finish_duel(s, false, case when def_ok then 'Obránce odpověděl správně a území ubránil.' else 'Oba chybovali — území zůstává obránci.' end);
        else
          v_q := imperium_pick_question(s, 'est');
          s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
          s := jsonb_set(s, '{duel,stage}', '"est"');
          s := jsonb_set(s, '{duel,estQuestion}', v_q);
          s := jsonb_set(s, '{duel,answers}', '{}'::jsonb);
          update imperium_rooms set state = s, question_opened_at = now(), version = version + 1, updated_at = now() where pin = p_pin;
          perform imperium_drive_ai(p_pin);
          return jsonb_build_object('ok', true, 'tiebreak', true);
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
  elsif s ->> 'phase' = 'final' then
    if not ((s -> 'finalDuel' -> 'tied') @> to_jsonb(v_me)) then return jsonb_build_object('error', 'invalid'); end if;
    if (s -> 'finalDuel' -> 'answers') ? v_me then return jsonb_build_object('error', 'duplicate'); end if;
    if s -> 'finalDuel' -> 'question' is null then
      v_q := imperium_pick_question(s, 'est');
      s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
      s := jsonb_set(s, '{finalDuel,question}', v_q);
    end if;
    s := jsonb_set(s, array['finalDuel','answers', v_me], jsonb_build_object('value', p_value, 'ms', v_ms));
    if (select count(*) from jsonb_object_keys(s -> 'finalDuel' -> 'answers')) >= jsonb_array_length(s -> 'finalDuel' -> 'tied') then
      v_q := s -> 'finalDuel' -> 'question';
      select e ->> 'id' into v_me from jsonb_array_elements(imperium_alive(s)) e
      where (s -> 'finalDuel' -> 'tied') @> to_jsonb(e ->> 'id')
      order by abs((s -> 'finalDuel' -> 'answers' -> (e ->> 'id') ->> 'value')::numeric - (v_q ->> 'a')::numeric),
               (s -> 'finalDuel' -> 'answers' -> (e ->> 'id') ->> 'ms')::int
      limit 1;
      s := jsonb_set(s, '{winner}', to_jsonb(v_me));
      s := jsonb_set(s, '{phase}', '"finished"');
      s := imperium_log(s, 'Závěrečný odhad rozhodl. Vítězem je ' || (imperium_player(s, v_me) ->> 'name') || '!');
    end if;
  else
    return jsonb_build_object('error', 'invalid_phase');
  end if;
  update imperium_rooms set state = s, version = version + 1, updated_at = now() where pin = p_pin;
  perform imperium_drive_ai(p_pin);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.imperium_pick_territory(p_pin text, p_device_token text, p_territory_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; v_me text; s jsonb; t jsonb;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found or r.state is null then return jsonb_build_object('error', 'no_game'); end if;
  select id into v_me from imperium_players where room_pin = p_pin and device_token = p_device_token;
  if v_me is null then return jsonb_build_object('error', 'not_in_room'); end if;
  s := r.state;
  if s ->> 'phase' <> 'division_pick' then return jsonb_build_object('error', 'invalid_phase'); end if;
  if imperium_current_picker(s) is distinct from v_me then return jsonb_build_object('error', 'not_your_turn', 'message', 'Teď vybírá jiný hráč.'); end if;
  t := imperium_terr(s, p_territory_id);
  if t is null or (t ->> 'owner') is not null then return jsonb_build_object('error', 'not_neutral', 'message', 'Toto území už někomu patří.'); end if;
  if not exists (select 1 from jsonb_array_elements(imperium_pickable(s, v_me)) e where e ->> 'id' = p_territory_id) then
    return jsonb_build_object('error', 'not_pickable', 'message', 'Můžeš vybrat jen svítící sousední území.');
  end if;
  s := imperium_set_terr(s, p_territory_id, jsonb_build_object('owner', v_me));
  s := jsonb_set(s, '{division,pickPointer}', to_jsonb((s -> 'division' ->> 'pickPointer')::int + 1));
  s := imperium_log(s, (imperium_player(s, v_me) ->> 'name') || ' získal(a) území ' || (t ->> 'name') || '.');
  if not exists (select 1 from jsonb_array_elements(s -> 'territories') e where e ->> 'owner' is null) then
    s := jsonb_set(s, '{phase}', '"battle"'); s := jsonb_set(s, '{round}', '1'); s := jsonb_set(s, '{turnIndex}', '0');
    s := imperium_log(s, 'Království je rozděleno. Bitva začíná!');
  end if;
  update imperium_rooms set state = s, version = version + 1, updated_at = now() where pin = p_pin;
  perform imperium_drive_ai(p_pin);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.imperium_attack(p_pin text, p_device_token text, p_territory_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; v_me text; s jsonb; t jsonb; v_turn jsonb; v_q jsonb;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found or r.state is null then return jsonb_build_object('error', 'no_game'); end if;
  select id into v_me from imperium_players where room_pin = p_pin and device_token = p_device_token;
  if v_me is null then return jsonb_build_object('error', 'not_in_room'); end if;
  s := r.state;
  if s ->> 'phase' <> 'battle' then return jsonb_build_object('error', 'invalid_phase'); end if;
  v_turn := jsonb_array_element(imperium_alive(s), (s ->> 'turnIndex')::int % greatest(1, jsonb_array_length(imperium_alive(s))));
  if v_turn ->> 'id' <> v_me then return jsonb_build_object('error', 'not_your_turn', 'message', 'Nejsi na tahu.'); end if;
  t := imperium_terr(s, p_territory_id);
  if t is null or (t ->> 'owner') is null or (t ->> 'owner') = v_me then return jsonb_build_object('error', 'bad_target'); end if;
  if not exists (
    select 1 from jsonb_array_elements(s -> 'territories') mine
    join jsonb_array_elements_text(mine -> 'neighbors') n on n = p_territory_id
    where mine ->> 'owner' = v_me
  ) then return jsonb_build_object('error', 'not_adjacent', 'message', 'Útočit můžeš jen na sousední území.'); end if;
  v_q := imperium_pick_question(s, 'mc');
  s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
  s := jsonb_set(s, '{phase}', '"duel"');
  s := jsonb_set(s, '{duel}', jsonb_build_object('attacker', v_me, 'defender', t ->> 'owner', 'territoryId', p_territory_id, 'stage', 'mc', 'question', v_q, 'answers', '{}'::jsonb, 'result', null));
  s := imperium_log(s, (imperium_player(s, v_me) ->> 'name') || ' útočí na ' || (t ->> 'name') || '!');
  update imperium_rooms set state = s, question_opened_at = now(), version = version + 1, updated_at = now() where pin = p_pin;
  perform imperium_drive_ai(p_pin);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.imperium_next_turn(p_pin text, p_device_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; s jsonb; v_q jsonb;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found or r.state is null then return jsonb_build_object('error', 'no_game'); end if;
  s := r.state;
  if s ->> 'phase' <> 'duel_result' then return jsonb_build_object('error', 'invalid_phase'); end if;
  s := imperium_next_turn_state(s);
  if s ->> 'phase' = 'final' and (s -> 'finalDuel' -> 'question') is null then
    v_q := imperium_pick_question(s, 'est');
    s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
    s := jsonb_set(s, '{finalDuel,question}', v_q);
  end if;
  update imperium_rooms set state = s, question_opened_at = now(), version = version + 1, updated_at = now() where pin = p_pin;
  perform imperium_drive_ai(p_pin);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.imperium_rematch(p_pin text, p_device_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r imperium_rooms;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found then return jsonb_build_object('error', 'room_not_found'); end if;
  if r.host_token <> p_device_token then return jsonb_build_object('error', 'host_only'); end if;
  update imperium_players set ready = is_ai where room_pin = p_pin;
  update imperium_rooms set state = null, status = 'lobby', version = version + 1, updated_at = now() where pin = p_pin;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- AI řidič (boti jednají po každé akci, stejně jako js/server.js) ----------
create or replace function public.imperium_ai_accuracy(p_personality text) returns float
language sql immutable as $$
  select case p_personality when 'beginner' then 0.35 when 'advanced' then 0.55 when 'expert' then 0.8
    when 'aggressive' then 0.6 when 'defensive' then 0.55 when 'careful' then 0.65 when 'wild' then 0.45 else 0.55 end $$;

create or replace function public.imperium_drive_ai(p_pin text) returns void
language plpgsql security definer set search_path = public as $$
declare r imperium_rooms; s jsonb; i int; v_pid text; pl jsonb; v_q jsonb; v_acc float; v_chosen int; v_val numeric; d jsonb; v_turn jsonb; v_t jsonb;
begin
  select * into r from imperium_rooms where pin = p_pin;
  if not found or r.state is null then return; end if;
  s := r.state;
  for i in 1..200 loop
    if s ->> 'phase' = 'division' then
      select e ->> 'id' into v_pid from jsonb_array_elements(s -> 'players') e
      where coalesce((e ->> 'isAI')::boolean, false) and not coalesce((e ->> 'eliminated')::boolean, false)
        and not ((s -> 'division' -> 'answers') ? (e ->> 'id')) limit 1;
      exit when v_pid is null;
      pl := imperium_player(s, v_pid); v_acc := imperium_ai_accuracy(pl ->> 'personality');
      v_q := s -> 'division' -> 'question';
      v_val := greatest(0, round(((v_q ->> 'a')::numeric + (v_q ->> 'a')::numeric * (1.1 - v_acc) * (random() * 2 - 1)) * 10) / 10);
      s := jsonb_set(s, array['division','answers', v_pid], jsonb_build_object('value', v_val, 'ms', 1500 + (random() * 4000)::int));
      if (select count(*) from jsonb_object_keys(s -> 'division' -> 'answers')) >= jsonb_array_length(imperium_alive(s)) then s := imperium_resolve_division(s); end if;
    elsif s ->> 'phase' = 'division_pick' then
      v_pid := imperium_current_picker(s);
      exit when v_pid is null;
      pl := imperium_player(s, v_pid);
      exit when pl is null or not coalesce((pl ->> 'isAI')::boolean, false);
      select e into v_t from jsonb_array_elements(imperium_pickable(s, v_pid)) e
      order by case e ->> 'type' when 'castle' then 1000 when 'strategic' then 300 else 200 end desc limit 1;
      exit when v_t is null;
      s := imperium_set_terr(s, v_t ->> 'id', jsonb_build_object('owner', v_pid));
      s := jsonb_set(s, '{division,pickPointer}', to_jsonb((s -> 'division' ->> 'pickPointer')::int + 1));
      s := imperium_log(s, (pl ->> 'name') || ' získal(a) území ' || (v_t ->> 'name') || '.');
      if not exists (select 1 from jsonb_array_elements(s -> 'territories') e where e ->> 'owner' is null) then
        s := jsonb_set(s, '{phase}', '"battle"'); s := jsonb_set(s, '{round}', '1'); s := jsonb_set(s, '{turnIndex}', '0');
        s := imperium_log(s, 'Království je rozděleno. Bitva začíná!');
      end if;
    elsif s ->> 'phase' = 'battle' then
      v_turn := jsonb_array_element(imperium_alive(s), (s ->> 'turnIndex')::int % greatest(1, jsonb_array_length(imperium_alive(s))));
      exit when v_turn is null or not coalesce((v_turn ->> 'isAI')::boolean, false);
      select t into v_t from jsonb_array_elements(s -> 'territories') t
      where (t ->> 'owner') is not null and (t ->> 'owner') <> (v_turn ->> 'id')
        and exists (select 1 from jsonb_array_elements(s -> 'territories') mine
                    join jsonb_array_elements_text(mine -> 'neighbors') n on n = (t ->> 'id')
                    where mine ->> 'owner' = (v_turn ->> 'id'))
      order by case t ->> 'type' when 'castle' then 1000 when 'strategic' then 300 else 200 end desc limit 1;
      if v_t is null then s := imperium_next_turn_state(s); continue; end if;
      v_q := imperium_pick_question(s, 'mc');
      s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
      s := jsonb_set(s, '{phase}', '"duel"');
      s := jsonb_set(s, '{duel}', jsonb_build_object('attacker', v_turn ->> 'id', 'defender', v_t ->> 'owner', 'territoryId', v_t ->> 'id', 'stage', 'mc', 'question', v_q, 'answers', '{}'::jsonb, 'result', null));
      s := imperium_log(s, (v_turn ->> 'name') || ' útočí na ' || (v_t ->> 'name') || '!');
    elsif s ->> 'phase' = 'duel' then
      d := s -> 'duel';
      select pid into v_pid from (select (d ->> 'attacker') as pid union all select (d ->> 'defender')) u
      where coalesce((imperium_player(s, pid) ->> 'isAI')::boolean, false) and not ((d -> 'answers') ? pid) limit 1;
      exit when v_pid is null;
      pl := imperium_player(s, v_pid); v_acc := imperium_ai_accuracy(pl ->> 'personality');
      if d ->> 'stage' = 'mc' then
        if random() < v_acc then v_chosen := (d -> 'question' ->> 'c')::int;
        else select e into v_chosen from (select e from generate_series(0,3) e where e <> (d -> 'question' ->> 'c')::int order by random() limit 1) z; end if;
        s := jsonb_set(s, array['duel','answers', v_pid], jsonb_build_object('chosen', v_chosen, 'ms', 2000 + (random() * 3000)::int));
      else
        if d -> 'estQuestion' is null then
          v_q := imperium_pick_question(s, 'est');
          s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
          s := jsonb_set(s, '{duel,estQuestion}', v_q); d := s -> 'duel';
        end if;
        v_q := d -> 'estQuestion';
        v_val := greatest(0, round(((v_q ->> 'a')::numeric + (v_q ->> 'a')::numeric * (1.1 - v_acc) * (random() * 2 - 1)) * 10) / 10);
        s := jsonb_set(s, array['duel','answers', v_pid], jsonb_build_object('value', v_val, 'ms', 2000 + (random() * 3000)::int));
      end if;
      -- po AI odpovědi může být souboj kompletní → vyhodnoť stejně jako u lidí
      d := s -> 'duel';
      if (d -> 'answers') ? (d ->> 'attacker') and (d -> 'answers') ? (d ->> 'defender') then
        if d ->> 'stage' = 'mc' then
          declare a_ok boolean := (d -> 'answers' -> (d ->> 'attacker') ->> 'chosen')::int = (d -> 'question' ->> 'c')::int;
                  d_ok boolean := (d -> 'answers' -> (d ->> 'defender') ->> 'chosen')::int = (d -> 'question' ->> 'c')::int;
          begin
            if a_ok and not d_ok then s := imperium_finish_duel(s, true, 'Útočník odpověděl správně, obránce chyboval.');
            elsif not a_ok then s := imperium_finish_duel(s, false, case when d_ok then 'Obránce odpověděl správně a území ubránil.' else 'Oba chybovali — území zůstává obránci.' end);
            else
              v_q := imperium_pick_question(s, 'est');
              s := jsonb_set(s, '{usedQuestions}', (s -> 'usedQuestions') || to_jsonb(v_q ->> 'id'));
              s := jsonb_set(s, '{duel,stage}', '"est"'); s := jsonb_set(s, '{duel,estQuestion}', v_q); s := jsonb_set(s, '{duel,answers}', '{}'::jsonb);
            end if;
          end;
        else
          v_q := d -> 'estQuestion';
          declare aa numeric := abs((d -> 'answers' -> (d ->> 'attacker') ->> 'value')::numeric - (v_q ->> 'a')::numeric);
                  dd numeric := abs((d -> 'answers' -> (d ->> 'defender') ->> 'value')::numeric - (v_q ->> 'a')::numeric);
          begin
            if aa < dd then s := imperium_finish_duel(s, true, 'Odhadová otázka: útočník byl přesnější.');
            elsif dd < aa then s := imperium_finish_duel(s, false, 'Odhadová otázka: obránce byl přesnější.');
            elsif (d -> 'answers' -> (d ->> 'attacker') ->> 'ms')::int < (d -> 'answers' -> (d ->> 'defender') ->> 'ms')::int then s := imperium_finish_duel(s, true, 'Stejná odchylka — rozhodla rychlost útočníka.');
            else s := imperium_finish_duel(s, false, 'Úplná shoda — území zůstává obránci.'); end if;
          end;
        end if;
      end if;
    else
      exit;
    end if;
  end loop;
  update imperium_rooms set state = s, version = version + 1, updated_at = now() where pin = p_pin;
end $$;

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

grant execute on all functions in schema public to anon, authenticated;

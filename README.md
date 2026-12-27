# IMPERIUM – Souboj vědomostí

Samostatná webová verze hry (mimo Muse Spaces): statický web na GitHub Pages +
Supabase backend s anonymními RPC. **Hráči nepotřebují žádný účet** — otevřou
odkaz v prohlížeči, hostitel jim řekne 6místný PIN a hrají. Každý na vlastním
telefonu, hra je primárně **na šířku** (na výšku se ukáže výzva k otočení).

## Jak se hraje

1. Hostitel: **Vytvořit hru** → v královské síni uvidí PIN místnosti.
2. Ostatní: otevřou stejný odkaz → **Připojit se PINem** → zadají PIN → vyberou postavu → **Jsem připraven**.
3. Hostitel spustí hru. Chybějící hráče lze doplnit AI soupeři.
4. Průběh: rozdělení Českého království odhadovou otázkou → dobývání území
   vědomostními souboji (oba správně = odhadový rozstřel) → hlavní hrady mají
   3 obrany → body: hrad 1 000, strategické území 300, běžné 200 → korunovace
   vítěze a okamžitá odveta. Režim Rodinná bitva: nikdo nevypadává.
5. **Hrát proti AI** funguje i úplně bez backendu (lokální režim v prohlížeči,
   dvě karty téhož prohlížeče = dva hráči na jednom zařízení).

## Architektura

| Soubor | Účel |
|---|---|
| `index.html`, `style.css` | Obrazovky + kreslená grafická knihovna (hrady, města, postavy panovníků) v jednom autorském stylu |
| `js/questions.js` | Banka 72 ručně psaných otázek (48 výběrových + 24 odhadových) s vysvětleními |
| `js/engine.js` | Čistý herní engine (mapa, pravidla soubojů, hrady, bodování) — sdílený klientem, lokálním serverem i testy |
| `js/server.js` | Autoritativní herní server pro lokální režim + AI soupeři (7 osobností) |
| `js/backend.js` | Přepínač backendů: Supabase RPC (online) / lokální (offline, AI) |
| `js/app.js` | Klient: malovaná mapa ve tvaru Česka (organické buňky, zlaté hranice), game feel (zvuky WebAudio, haptika, animace, konfety/ohňostroj) |
| `config.js` | Veřejná konfigurace Supabase (stejný projekt kin jako Filmový kvíz; jen publishable klíč) |
| `supabase/imperium_schema.sql` | Tabulky `imperium_*` + RPC místností a stavu (SECURITY DEFINER) |
| `supabase/imperium_game_rpcs.sql` | Herní RPC: start, odpovědi, výběr území, útok, tahy, odveta, AI řidič |
| `supabase/imperium_questions_seed.sql` | Seed 72 otázek do databáze |
| `tests/test-multiplayer.mjs` | Lokální test dvěma hráči (`node tests/test-multiplayer.mjs`) |

Online synchronizace = polling `imperium_get_state` (1,5 s). Server je jediná
autorita: správné odpovědi se klientovi před uzavřením otázky neposílají
(get_state je maže), join je idempotentní podle tokenu zařízení, duplicitní
přezdívku server sám odliší číslem.

## Nasazení

1. **GitHub:** repo `Marianstycha/imperium-web` (public) → Settings → Pages →
   Source: `main` / root. Výsledná adresa: https://marianstycha.github.io/imperium-web/
2. **Supabase (projekt kin, stejný jako Filmový kvíz):** v SQL editoru spustit
   postupně `imperium_schema.sql`, `imperium_questions_seed.sql`,
   `imperium_game_rpcs.sql`. Nic jiného se v projektu nemění (prefix `imperium_`).
3. Ověřit dvěma relacemi: založit místnost, druhým prohlížečem/telefonem se
   připojit PINem bez jakéhokoli účtu.

## Známá omezení této verze

- Strategické schopnosti z etapy 3 (50:50 atd.) nejsou v této samostatné verzi
  zapnuté — klient správnou odpověď nezná, takže je musí vydávat server;
  naplánováno jako další krok.
- Profily/trofeje/turnaje ze Space verze tu nejsou; jádro hry, multiplayer,
  AI, rodinný režim a odveta ano.
- Otázek je 72 (ručně psaných) — ne 10 000; banka se rozšiřuje přes tabulku
  `imperium_questions`.

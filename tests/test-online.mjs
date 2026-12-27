// IMPERIUM — ŽIVÝ online test přes Supabase RPC (dvě nezávislé relace bez účtu).
// Ověřuje: identitu dvou hráčů, kapacitu lobby dle nastavení, start hry,
// odhadové vyhodnocení (oprava "missing FROM-clause entry for table x"),
// dělení území, souboje, bodování a dokončení KOMPLETNÍ hry až po vítěze.
// Druhý scénář ověřuje serverový timeout sweep (hráč neodpoví → hra pokračuje).
// Spuštění: node tests/test-online.mjs
import { createRequire } from "module";
const require = createRequire(import.meta.url);
global.window = globalThis;
require("../js/questions.js");
const Engine = require("../js/engine.js");

const CFG = { url: "https://c--744cf569-aebf-4c1b-97ca-103a8d5ec523-prod.lovable.cloud", key: "sb_publishable_szDTe2tRH1iceqZJ4dOdoQ_tAueJR9j" };
async function rpc(name, args){
  const r = await fetch(CFG.url + "/rest/v1/rpc/" + name, { method: "POST", headers: { apikey: CFG.key, Authorization: "Bearer " + CFG.key, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch(e){}
  if (!r.ok) return { error: "server", message: (d && (d.message || d.hint)) || t };
  return d;
}
const HOST = "tok-online-host-" + Date.now(), GUEST = "tok-online-guest-" + Date.now(), THIRD = "tok-online-third-" + Date.now();
let fails = 0;
function check(name, cond, extra){ console.log((cond ? "✓" : "✗") + " " + name + (extra ? " — " + extra : "")); if (!cond) fails++; }
const sleep = ms => new Promise(r=>setTimeout(r, ms));

// ============ SCÉNÁŘ 1: kompletní hra dvou hráčů ============
console.log("— Scénář 1: kompletní hra (2 hráči, 4 kola) —");
const created = await rpc("imperium_create_room", { p_device_token: HOST, p_name: "Hostitel", p_character: "kral", p_settings: { players: 2, mode: "classic", rounds: 4, answerSeconds: 20, abilities: true } });
check("create_room OK + PIN", !!created.pin, JSON.stringify(created).slice(0,120));
const PIN = created.pin;
const joined = await rpc("imperium_join_room", { p_pin: PIN, p_device_token: GUEST, p_name: "Host", p_character: "rytir" });
check("join_room druhého hráče OK", !!joined.ok, JSON.stringify(joined).slice(0,120));
check("dva hráči = dvě různé identity", created.playerId !== joined.playerId, created.playerId + " vs " + joined.playerId);
let stH = await rpc("imperium_get_state", { p_pin: PIN, p_device_token: HOST });
check("lobby: hostitel vidí 2 hráče", stH.players && stH.players.length === 2);
check("get_state vrací settings hostitele (players=2)", stH.settings && stH.settings.players === 2, JSON.stringify(stH.settings));
const third = await rpc("imperium_join_room", { p_pin: PIN, p_device_token: THIRD, p_name: "Třetí", p_character: "cisar" });
check("třetí hráč odmítnut — kapacita dle nastavení (2)", !!third.error, JSON.stringify(third).slice(0,140));
await rpc("imperium_lobby_action", { p_pin: PIN, p_device_token: HOST, p_character: null, p_ready: true });
await rpc("imperium_lobby_action", { p_pin: PIN, p_device_token: GUEST, p_character: null, p_ready: true });
const started = await rpc("imperium_start_game", { p_pin: PIN, p_device_token: HOST });
check("start_game OK", !!started.ok, JSON.stringify(started).slice(0,140));
let st = await rpc("imperium_get_state", { p_pin: PIN, p_device_token: HOST });
check("fáze division, 15 území", st.state && st.state.phase === "division" && st.state.territories.length === 15, st.state && st.state.phase + "/" + (st.state.territories||[]).length);
check("odhadová otázka neprozrazuje odpověď", st.state.division.question.a === undefined);
// --- klíčový test opravené chyby: oba odešlou odhad → resolve_division ---
let r = await rpc("imperium_submit_answer", { p_pin: PIN, p_device_token: HOST, p_chosen: null, p_value: 123 });
check("submit_answer hostitele bez DB chyby", !!r.ok, JSON.stringify(r).slice(0,160));
r = await rpc("imperium_submit_answer", { p_pin: PIN, p_device_token: GUEST, p_chosen: null, p_value: 456 });
check("submit_answer hosta bez DB chyby (resolve_division)", !!r.ok, JSON.stringify(r).slice(0,160));
st = await rpc("imperium_get_state", { p_pin: PIN, p_device_token: HOST });
check("po vyhodnocení fáze division_pick", st.state.phase === "division_pick", st.state.phase);
check("výsledky odhadu: pořadí 2 hráčů, číselné odchylky", Array.isArray(st.state.division.results) && st.state.division.results.length === 2 && st.state.division.results.every(x=>typeof x.diff === "number"), JSON.stringify(st.state.division.results));
// dělení území
const tokOf = pid => pid === created.playerId ? HOST : GUEST;
let guard = 0;
while (st.state.phase === "division_pick" && guard++ < 40){
  const picker = Engine.currentPicker(st.state);
  if (!picker) break;
  const opts = Engine.pickableTerritories(st.state, picker);
  const rr = await rpc("imperium_pick_territory", { p_pin: PIN, p_device_token: tokOf(picker), p_territory_id: opts[0].id });
  if (!rr.ok){ check("pick_territory", false, JSON.stringify(rr)); break; }
  st = await rpc("imperium_get_state", { p_pin: PIN, p_device_token: HOST });
}
check("mapa rozdělena, začala bitva", st.state.phase === "battle", st.state.phase);
const sumScores = s => Object.values(s.state.scores).reduce((a,b)=>a+b,0);
const sumValues = s => s.state.territories.reduce((a,t)=>a + Engine.valueOf(t), 0);
check("součet skóre = součet hodnot území", sumScores(st) === sumValues(st), sumScores(st) + "=" + sumValues(st));
// bitva až do konce hry
let duels = 0, castleHits = 0, lastCastleLevels = {}, attWins = 0, seenResults = new Set();
guard = 0;
while (st.state.phase !== "finished" && guard++ < 800){
  const S = st.state;
  S.territories.filter(t=>t.type==="castle").forEach(t=>{ if (lastCastleLevels[t.id] !== undefined && t.castleLevel < lastCastleLevels[t.id]) castleHits++; lastCastleLevels[t.id] = t.castleLevel; });
  if (S.phase === "battle"){
    const turn = Engine.currentTurnPlayer(S);
    const targets = Engine.attackableTargets(S, turn.id);
    if (!targets.length){ check("hráč na tahu má cíl", false); break; }
    // preferuj hrady, ať se otestuje obrana
    const tgt = targets.find(t=>t.type==="castle") || targets[0];
    const rr = await rpc("imperium_attack", { p_pin: PIN, p_device_token: tokOf(turn.id), p_territory_id: tgt.id });
    if (!rr.ok){ check("attack", false, JSON.stringify(rr).slice(0,160)); break; }
  } else if (S.phase === "duel"){
    const d = S.duel;
    // deterministické odpovědi z lokální banky (stejná data jako seed v DB):
    // útočník správně, obránce špatně → ověří se i dobytí území a poškození hradu
    const bank = globalThis.IMPERIUM_QUESTIONS;
    for (const pid of [d.attacker, d.defender]){
      const answered = pid === d.attacker ? d.answered.attacker : d.answered.defender;
      if (answered) continue;
      let payload;
      if (d.stage === "mc"){
        const q = bank.find(x=>x.id === d.question.id);
        payload = { p_chosen: pid === d.attacker ? q.c : (q.c + 1) % 4, p_value: null };
      } else {
        const q = bank.find(x=>x.id === (d.estQuestion || {}).id);
        payload = { p_chosen: null, p_value: pid === d.attacker ? q.a : q.a + 500 };
      }
      const rr = await rpc("imperium_submit_answer", { p_pin: PIN, p_device_token: tokOf(pid), ...payload });
      if (!rr.ok){ check("duel submit_answer", false, JSON.stringify(rr).slice(0,160)); }
    }
    duels++;
  } else if (S.phase === "duel_result"){
    const key = S.duel.territoryId + "|" + S.duel.result.reason + "|" + guard;
    if (!seenResults.has(key)){ seenResults.add(key); if (S.duel.result.attackerWon) attWins++; }
    const rr = await rpc("imperium_next_turn", { p_pin: PIN, p_device_token: HOST });
    if (!rr.ok){ check("next_turn", false, JSON.stringify(rr).slice(0,160)); break; }
  } else if (S.phase === "final"){
    for (const pid of S.finalDuel.tied){
      const rr = await rpc("imperium_submit_answer", { p_pin: PIN, p_device_token: tokOf(pid), p_chosen: null, p_value: 55 });
      if (!rr.ok){ check("final submit_answer", false, JSON.stringify(rr).slice(0,160)); }
    }
  } else { check("neznámá fáze", false, S.phase); break; }
  st = await rpc("imperium_get_state", { p_pin: PIN, p_device_token: HOST });
}
check("KOMPLETNÍ hra dohrána až po vítěze", st.state.phase === "finished", "fáze " + st.state.phase + ", tahů " + guard);
check("vítěz je jeden z hráčů", [created.playerId, joined.playerId].includes(st.state.winner), st.state.winner);
check("proběhly souboje", duels > 0, duels + " soubojových kroků");
check("útočník aspoň jednou vyhrál souboj (dobytí území online)", attWins > 0, attWins + " vyhraných útoků");
check("konečný součet skóre sedí", sumScores(st) === sumValues(st), sumScores(st) + "=" + sumValues(st));
console.log("  (útoky na hrad zaznamenány: " + castleHits + ")");

// ============ SCÉNÁŘ 2: timeout sweep ============
console.log("— Scénář 2: timeout (host neodpoví → server sám vyhodnotí) —");
const c2 = await rpc("imperium_create_room", { p_device_token: HOST, p_name: "Hostitel", p_character: "kral", p_settings: { players: 2, mode: "classic", rounds: 4, answerSeconds: 1, abilities: true } });
const j2 = await rpc("imperium_join_room", { p_pin: c2.pin, p_device_token: GUEST, p_name: "Host", p_character: "rytir" });
await rpc("imperium_lobby_action", { p_pin: c2.pin, p_device_token: HOST, p_character: null, p_ready: true });
await rpc("imperium_lobby_action", { p_pin: c2.pin, p_device_token: GUEST, p_character: null, p_ready: true });
await rpc("imperium_start_game", { p_pin: c2.pin, p_device_token: HOST });
r = await rpc("imperium_submit_answer", { p_pin: c2.pin, p_device_token: HOST, p_chosen: null, p_value: 999 });
check("timeout scénář: hostitel odpověděl", !!r.ok);
// GUEST záměrně NEodpovídá; polling get_state musí po ~13 s spustit sweep
let st2 = null, swept = false;
for (let i = 0; i < 25; i++){
  await sleep(1500);
  st2 = await rpc("imperium_get_state", { p_pin: c2.pin, p_device_token: HOST });
  if (st2.state && st2.state.phase === "division_pick"){ swept = true; break; }
}
check("timeout sweep sám vyhodnotil dělení (fáze division_pick)", swept, st2 && st2.state && st2.state.phase);
if (swept) check("timeout odpověď má ms=999999 a jednoznačně nejhorší odchylku", st2.state.division.results.some(x=>x.ms === 999999) && Math.max(...st2.state.division.results.map(x=>x.diff)) === (st2.state.division.results.find(x=>x.ms===999999)||{}).diff && (st2.state.division.results.find(x=>x.ms===999999)||{}).diff > 1e8, JSON.stringify(st2.state.division.results));

console.log(fails === 0 ? "\nVŠECHNY ONLINE TESTY PROŠLY" : "\nSELHALO: " + fails);
process.exit(fails ? 1 : 0);

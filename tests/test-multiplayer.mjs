// IMPERIUM — lokální ověření dvěma oddělenými „hráči" (dva device tokeny,
// jeden autoritativní server = stejná logika jako LocalBackend v prohlížeči).
// Spuštění: node tests/test-multiplayer.mjs
import { createRequire } from "module";
const require = createRequire(import.meta.url);
global.window = globalThis;
require("../js/questions.js");
const { ImperiumServer } = require("../js/server.js");
const Engine = require("../js/engine.js");
const questions = globalThis.IMPERIUM_QUESTIONS;

let fails = 0;
function check(name, cond, extra){
  console.log((cond ? "✓" : "✗") + " " + name + (extra ? " — " + extra : ""));
  if (!cond) fails++;
}

const server = new ImperiumServer(questions, {});
const HOST = "token-hostitele-A", GUEST = "token-hosta-B";

// 1) Hostitel založí místnost
const created = server.createRoom({ deviceToken: HOST, name: "Vládce", character: "kral", settings: { players: 3, mode: "classic", rounds: 6, answerSeconds: 20 } });
check("create_room vrací PIN", !!created.pin && /^\d{6}$/.test(created.pin), "PIN " + created.pin);

// 2) Druhý hráč (jiný token, bez účtu) se připojí stejným PINem a STEJNOU výchozí přezdívkou
const joined = server.joinRoom({ pin: created.pin, deviceToken: GUEST, name: "Vládce", character: "rytir" });
check("join_room druhým hráčem OK", !!joined.ok);
let st = server.getState({ pin: created.pin, deviceToken: HOST });
check("hostitel vidí v lobby 2 hráče", st.players.length === 2, st.players.map(p=>p.name).join(", "));
check("duplicitní přezdívka automaticky odlišena", st.players[0].name !== st.players[1].name, st.players.map(p=>p.name).join(" vs "));
// idempotence: opakované připojení stejného hosta nevytvoří duplikát
const rejoined = server.joinRoom({ pin: created.pin, deviceToken: GUEST, name: "Vládce" });
st = server.getState({ pin: created.pin, deviceToken: HOST });
check("opakovaný join je idempotentní (stále 2 hráči)", rejoined.ok && st.players.length === 2);
// špatný PIN
const bad = server.joinRoom({ pin: "000000", deviceToken: "token-x", name: "X" });
check("špatný PIN vrací českou chybu", !!bad.error && /neexistuje/.test(bad.message || ""));

// 3) AI doplní třetího hráče, všichni připraveni, hostitel spustí hru
server.addBot({ pin: created.pin, deviceToken: HOST });
server.lobbyAction({ pin: created.pin, deviceToken: HOST, ready: true });
server.lobbyAction({ pin: created.pin, deviceToken: GUEST, ready: true });
const started = server.startGame({ pin: created.pin, deviceToken: HOST });
check("start_game OK", !!started.ok, started.message || "");
st = server.getState({ pin: created.pin, deviceToken: GUEST });
check("hra běží, fáze rozdělování", st.state && st.state.phase === "division", st.state && st.state.phase);
check("mapa má 21 území pro 3 hráče", st.state.territories.length === 21, String(st.state.territories.length));
check("každý hráč má hlavní hrad (1000 b)", st.state.players.every(p=> (st.state.scores[p.id] || 0) >= 1000));
check("odhadová otázka NEprozrazuje správnou odpověď", st.state.division.question.a === undefined);

// 4) Rozdělení: host odpoví přesně, host blízko; AI odpovídá sama
const q = questions.find(x=>x.id === st.state.division.question.id);
server.submitAnswer({ pin: created.pin, deviceToken: HOST, value: q.a });
server.submitAnswer({ pin: created.pin, deviceToken: GUEST, value: q.a + 5 });
st = server.getState({ pin: created.pin, deviceToken: HOST });
check("po odpovědích je fáze výběru území", st.state.phase === "division_pick", st.state.phase);
check("hostitel (přesný odhad) vybírá první", Engine.currentPicker(st.state) === st.players.find(p=>p.name.startsWith("Vládce") && !p.isAI).id || Engine.currentPicker(st.state) === created.playerId);
// výběr území všemi, dokud není mapa rozdělená (střídavě podle toho, kdo je na řadě)
let guard = 0;
while (st.state.phase === "division_pick" && guard++ < 60){
  const picker = Engine.currentPicker(st.state);
  const token = picker === created.playerId ? HOST : picker === joined.playerId ? GUEST : null;
  if (!token) break; // AI vybírá sama v driveAI — pokud je na řadě AI a nevybrala, je chyba
  const opts = Engine.pickableTerritories(st.state, picker);
  const r = server.pickTerritory({ pin: created.pin, deviceToken: token, territoryId: opts[0].id });
  if (r.error){ check("pick_territory hráče na řadě", false, r.error); break; }
  st = server.getState({ pin: created.pin, deviceToken: HOST });
}
check("mapa je plně rozdělená a začala bitva", st.state.phase === "battle", st.state.phase + " po " + guard + " tazích");
check("žádné neutrální území nezbylo", st.state.territories.every(t=>t.owner));
const totalScore = Object.values(st.state.scores).reduce((a,b)=>a+b,0);
const expectedTotal = st.state.territories.reduce((a,t)=>a + Engine.valueOf(t), 0);
check("součet skóre = součet hodnot území (žádné duplicitní body)", totalScore === expectedTotal, totalScore + " = " + expectedTotal);

// 5) Alespoň jeden souboj: hráč na tahu zaútočí, oba odpoví
guard = 0;
let duelDone = false;
while (guard++ < 40 && !duelDone){
  const S = st.state;
  if (S.phase === "finished") break;
  if (S.phase === "battle"){
    const turn = Engine.currentTurnPlayer(S);
    const token = turn.id === created.playerId ? HOST : turn.id === joined.playerId ? GUEST : null;
    if (!token){ // AI na tahu odehraje sama přes jakoukoli akci serveru — simuluj pollingovým getState + nextTurn není možný; použij interní driveAI
      server.driveAI(server.store[created.pin]); server.save && server.save();
      st = server.getState({ pin: created.pin, deviceToken: HOST }); continue;
    }
    const targets = Engine.attackableTargets(S, turn.id);
    if (!targets.length){ break; }
    const r = server.attack({ pin: created.pin, deviceToken: token, territoryId: targets[0].id });
    check("útok hráče na tahu přijat", !!r.ok, r.error || "");
    st = server.getState({ pin: created.pin, deviceToken: HOST });
    continue;
  }
  if (S.phase === "duel"){
    const d = S.duel;
    // oba lidští účastníci odpoví (AI strana odpovídá sama v driveAI)
    for (const [tok, pid] of [[HOST, created.playerId],[GUEST, joined.playerId]]){
      if ((d.attacker === pid || d.defender === pid)){
        const full = questions.find(x=>x.id === (d.stage === "mc" ? d.question.id : (d.estQuestion || {}).id));
        if (!full) continue;
        const payload = d.stage === "mc" ? { chosen: full.c } : { value: full.a };
        server.submitAnswer({ pin: created.pin, deviceToken: tok, ...payload });
      }
    }
    st = server.getState({ pin: created.pin, deviceToken: HOST });
    if (st.state.phase === "duel" && st.state.duel.stage === "est"){ // rozstřel: odpověz i odhadem
      const d2 = st.state.duel; const full = questions.find(x=>x.id === (d2.estQuestion || {}).id);
      if (full){ for (const [tok, pid] of [[HOST, created.playerId],[GUEST, joined.playerId]]){ if (d2.attacker === pid || d2.defender === pid) server.submitAnswer({ pin: created.pin, deviceToken: tok, value: full.a }); } }
      st = server.getState({ pin: created.pin, deviceToken: HOST });
    }
    continue;
  }
  if (S.phase === "duel_result"){
    check("souboj vyhodnocen serverem", !!S.duel.result, S.duel.result && S.duel.result.reason);
    duelDone = true;
    const r = server.nextTurn({ pin: created.pin, deviceToken: HOST });
    check("next_turn po souboji OK", !!r.ok);
    st = server.getState({ pin: created.pin, deviceToken: HOST });
    break;
  }
  if (S.phase === "division" || S.phase === "division_pick"){ break; }
  break;
}
check("proběhl aspoň jeden kompletní souboj", duelDone);
check("po souboji hra pokračuje (battle/finished)", ["battle","finished","duel","duel_result"].includes(st.state.phase), st.state.phase);

console.log(fails === 0 ? "\nVŠECHNY TESTY PROŠLY" : "\nSELHALO: " + fails);
process.exit(fails ? 1 : 0);

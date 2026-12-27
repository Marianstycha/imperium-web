// IMPERIUM — KOMPLETNÍ lokální hry od založení místnosti po vítěze.
// Scénáře: A) klasická hra 2 lidé + AI, B) obléhání hradu (3 úrovně obrany →
// dobytí → vyřazení), C) rodinný režim (hrad padne, nikdo nevypadává),
// D) timeout odpovědi (sentinel), E) identita relací backendu (dvě karty =
// dva hráči; vědomý reconnect), F) skóre a reconnect uprostřed hry.
// Spuštění: node tests/test-full-games.mjs
import { createRequire } from "module";
import vm from "vm";
import fs from "fs";
const require = createRequire(import.meta.url);
global.window = globalThis;
require("../js/questions.js");
require("../js/mapdata.js");
const { ImperiumServer } = require("../js/server.js");
const Engine = require("../js/engine.js");
const Q = globalThis.IMPERIUM_QUESTIONS;
const bank = id => Q.find(x=>x.id === id);

let fails = 0;
function check(name, cond, extra){ console.log((cond ? "✓" : "✗") + " " + name + (extra ? " — " + extra : "")); if (!cond) fails++; }
function scoreSum(st){ return Object.values(Engine.scores(st)).reduce((a,b)=>a+b,0); }
function valueSum(st){ return st.territories.reduce((a,t)=>a + Engine.valueOf(t), 0); }

// Obecný řidič lidských tahů: útočník (řízený) odpovídá správně, soupeř špatně.
function playGame(server, pin, tokens, opts = {}){
  const tokOf = pid => tokens[pid];
  let guard = 0, tiebreakSeen = false, firstDuel = true;
  const log = [];
  while (guard++ < 3000){
    const st = server.getState({ pin, deviceToken: tokens.host });
    if (st.error) { log.push("getState error " + st.error); break; }
    const S = st.state;
    if (!S || S.phase === "finished") break;
    // invariant součtu platí až po rozdělení mapy (neutrální území nemají vlastníka)
    if (["battle","duel","duel_result","final","finished"].includes(S.phase) && scoreSum(S) !== valueSum(S)) { log.push("SKÓRE NESOUHLASÍ ve fázi " + S.phase); break; }
    if (S.phase === "division"){
      for (const p of S.players){
        if (p.isAI || S.division.answers && false) continue;
        const tok = tokOf(p.id); if (!tok) continue;
        // odpověz jen pokud ještě neodpověděl (poznáme z čerstvého stavu serveru)
        const room = server.store[pin];
        if (room.state.division.answers[p.id]) continue;
        const q = bank(S.division.question.id);
        const val = opts.divisionValues ? opts.divisionValues(p, q) : q.a + (p.id === tokens.hostPid ? 0 : 40);
        server.submitAnswer({ pin, deviceToken: tok, value: val });
      }
      continue;
    }
    if (S.phase === "division_pick"){
      const picker = Engine.currentPicker(S);
      if (!picker) break;
      const pl = S.players.find(p=>p.id===picker);
      if (pl.isAI) { log.push("AI nevybrala sama"); break; }
      const opts2 = Engine.pickableTerritories(S, picker);
      let pick = opts2[0];
      if (opts.pickStrategy) pick = opts.pickStrategy(S, picker, opts2) || pick;
      const r = server.pickTerritory({ pin, deviceToken: tokOf(picker), territoryId: pick.id });
      if (r.error){ log.push("pick error " + r.error); break; }
      continue;
    }
    if (S.phase === "battle"){
      const turn = Engine.currentTurnPlayer(S);
      if (turn.isAI){ log.push("AI tah se neodehrál sám"); break; }
      const targets = Engine.attackableTargets(S, turn.id);
      if (!targets.length){ log.push("hráč na tahu nemá cíl"); break; }
      let tgt = targets[0];
      if (opts.targetStrategy) tgt = opts.targetStrategy(S, turn.id, targets) || tgt;
      const r = server.attack({ pin, deviceToken: tokOf(turn.id), territoryId: tgt.id });
      if (r.error){ log.push("attack error " + r.error); break; }
      continue;
    }
    if (S.phase === "duel"){
      const d = S.duel;
      if (d.stage === "est") tiebreakSeen = true;
      const room = server.store[pin];
      for (const pid of [d.attacker, d.defender]){
        if (room.state.duel.answers[pid]) continue;
        const pl = S.players.find(p=>p.id===pid);
        if (pl.isAI) continue;
        const tok = tokOf(pid); if (!tok) continue;
        if (d.stage === "mc"){
          const q = bank(d.question.id);
          let chosen;
          if (opts.duelStyle === "bothCorrectFirst" && firstDuel) chosen = q.c; // vynutí rozstřel
          else chosen = pid === (opts.strongPid || tokens.hostPid) ? q.c : (q.c + 1) % 4;
          // v režimu "strong útočí": silný hráč vyhrává bez ohledu na roli
          if (opts.strongPid) chosen = pid === opts.strongPid ? q.c : (q.c + 1) % 4;
          server.submitAnswer({ pin, deviceToken: tok, chosen });
        } else {
          const q = bank((room.state.duel.estQuestion || {}).id);
          const strong = opts.strongPid || tokens.hostPid;
          server.submitAnswer({ pin, deviceToken: tok, value: pid === strong ? q.a : q.a + 900 });
        }
      }
      firstDuel = false;
      continue;
    }
    if (S.phase === "duel_result"){
      const r = server.nextTurn({ pin, deviceToken: tokens.host });
      if (r.error){ log.push("nextTurn error " + r.error); break; }
      continue;
    }
    if (S.phase === "final"){
      const room = server.store[pin];
      for (const pid of S.finalDuel.tied){
        if (room.state.finalDuel.answers[pid]) continue;
        const pl = S.players.find(p=>p.id===pid);
        if (pl.isAI) continue;
        const q = bank((room.state.finalDuel.question || {}).id) || bank(S.finalDuel.tied[0] && "x");
        const qq = room.state.finalDuel.question;
        server.submitAnswer({ pin, deviceToken: tokOf(pid), value: qq ? bank(qq.id).a + (pid === tokens.hostPid ? 0 : 30) : 10 });
      }
      continue;
    }
    log.push("neznámá fáze " + S.phase); break;
  }
  const fin = server.getState({ pin, deviceToken: tokens.host });
  return { state: fin.state, log, tiebreakSeen, guard };
}

function makeRoom(server, nHumans, settings){
  const toks = { host: "tok-host-" + Math.random().toString(36).slice(2,8) };
  const created = server.createRoom({ deviceToken: toks.host, name: "Hostitel", character: "kral", settings });
  const ids = { hostPid: created.playerId };
  toks[created.playerId] = toks.host;
  const guestToks = [];
  for (let i = 1; i < nHumans; i++){
    const gt = "tok-guest" + i + "-" + Math.random().toString(36).slice(2,8);
    const j = server.joinRoom({ pin: created.pin, deviceToken: gt, name: "Hráč" + (i+1), character: "rytir" });
    guestToks.push(gt); toks[j.playerId] = gt; if (i === 1) ids.guestPid = j.playerId;
  }
  return { pin: created.pin, toks, ids, guestToks };
}

// ---------- Scénář A: kompletní klasická hra 2 lidé + 1 AI ----------
console.log("— A: kompletní hra (2 lidé + AI, klasika, 4 kola) —");
{
  const server = new ImperiumServer(Q, {});
  const { pin, toks } = makeRoom(server, 2, { players: 3, mode: "classic", rounds: 4, answerSeconds: 20 });
  server.addBot({ pin, deviceToken: toks.host });
  server.lobbyAction({ pin, deviceToken: toks.host, ready: true });
  const st0 = server.getState({ pin, deviceToken: toks.host });
  server.lobbyAction({ pin, deviceToken: toks[st0.players.find(p=>!p.isAI && p.id !== st0.myPlayerId).id], ready: true });
  const started = server.startGame({ pin, deviceToken: toks.host });
  check("A: start OK", !!started.ok);
  const res = playGame(server, pin, toks, { duelStyle: "bothCorrectFirst" });
  check("A: hra dohrána do finále (finished)", res.state && res.state.phase === "finished", res.log.join("; ") || (res.state && res.state.phase));
  check("A: vítěz určen", !!res.state.winner);
  check("A: proběhl odhadový rozstřel (oba správně)", res.tiebreakSeen);
  check("A: konečné skóre souhlasí", res.state && scoreSum(res.state) === valueSum(res.state), res.state && (scoreSum(res.state) + "=" + valueSum(res.state)));
}

// ---------- Scénář B: obléhání hradu 3→2→1→dobytí → vyřazení ----------
console.log("— B: obléhání hlavního hradu (klasika, 2 hráči) —");
{
  const server = new ImperiumServer(Q, {});
  const { pin, toks, ids } = makeRoom(server, 2, { players: 2, mode: "classic", rounds: 30, answerSeconds: 20 });
  server.lobbyAction({ pin, deviceToken: toks.host, ready: true });
  server.lobbyAction({ pin, deviceToken: toks[ids.guestPid], ready: true });
  server.startGame({ pin, deviceToken: toks.host });
  const enemyCastle = () => server.store[pin].state.territories.find(t=>t.type==="castle" && t.owner === ids.guestPid);
  const distTo = (S, t) => { const c = S.territories.find(x=>x.type==="castle" && x.owner === ids.guestPid); return Math.hypot(t.x - c.x, t.y - c.y); };
  let minCastleLevel = 3, castleConquered = false;
  const res = playGame(server, pin, toks, {
    strongPid: ids.hostPid,
    divisionValues: (p, q) => p.id === ids.hostPid ? q.a : q.a + 500,
    pickStrategy: (S, picker, opts) => opts.slice().sort((a,b)=>distTo(S,a)-distTo(S,b))[0],
    targetStrategy: (S, pid, targets) => {
      const c = enemyCastle();
      if (c && targets.some(t=>t.id===c.id)) return c;
      return targets.slice().sort((a,b)=>distTo(S,a)-distTo(S,b))[0];
    }
  });
  // úroveň hradu během hry sledujeme zpětně z logu enginu
  const S = server.store[pin].state;
  check("B: hra skončila vítězstvím silného hráče", S.phase === "finished" && S.winner === ids.hostPid, S.phase + "/" + S.winner);
  check("B: obránce byl vyřazen (eliminated)", S.players.find(p=>p.id===ids.guestPid).eliminated === true);
  check("B: vítěz vlastní všechna území vč. hradu", S.territories.every(t=>t.owner === ids.hostPid));
  const levels = S.log.filter(l=>/Obrana hradu/.test(l)).length;
  check("B: hrad byl před dobytím oslaben (záznamy o obraně)", levels >= 1, levels + " oslabení v logu");
  check("B: log potvrzuje dobytí hlavního hradu", S.log.some(l=>/dobyl\(a\) hlavní hrad/.test(l)));
}

// ---------- Scénář C: rodinný režim ----------
console.log("— C: rodinný režim (hrad padne, nikdo nevypadává) —");
{
  const server = new ImperiumServer(Q, {});
  const { pin, toks, ids } = makeRoom(server, 2, { players: 2, mode: "family", rounds: 30, answerSeconds: 20 });
  server.lobbyAction({ pin, deviceToken: toks.host, ready: true });
  server.lobbyAction({ pin, deviceToken: toks[ids.guestPid], ready: true });
  server.startGame({ pin, deviceToken: toks.host });
  const guestCastleId = server.store[pin].state.territories.find(t=>t.type==="castle" && t.owner === ids.guestPid).id;
  const distTo = (S, t) => { const c = S.territories.find(x=>x.type==="castle" && x.owner === ids.guestPid); return c ? Math.hypot(t.x - c.x, t.y - c.y) : 999; };
  playGame(server, pin, toks, {
    strongPid: ids.hostPid,
    divisionValues: (p, q) => p.id === ids.hostPid ? q.a : q.a + 500,
    pickStrategy: (S, picker, opts) => opts.slice().sort((a,b)=>distTo(S,a)-distTo(S,b))[0],
    targetStrategy: (S, pid, targets) => {
      const c = S.territories.find(x=>x.type==="castle" && x.owner === ids.guestPid);
      if (c && targets.some(t=>t.id===c.id)) return c;
      return targets.slice().sort((a,b)=>distTo(S,a)-distTo(S,b))[0];
    }
  });
  const S = server.store[pin].state;
  const taken = S.territories.find(t=>t.id === guestCastleId);
  check("C: původní hrad hosta dobyt vítězem a obrana obnovena na 3/3", taken.owner === ids.hostPid && taken.castleLevel === 3 && S.log.some(l=>/Rodinný režim/.test(l)), S.log.filter(l=>/hrad/.test(l)).slice(-2).join(" | "));
  check("C: nikdo nebyl vyřazen", S.players.every(p=>!p.eliminated));
}

// ---------- Scénář D: timeout odpovědi ----------
console.log("— D: timeout (sentinel odpovědi) —");
{
  const server = new ImperiumServer(Q, {});
  const { pin, toks, ids } = makeRoom(server, 2, { players: 2, mode: "classic", rounds: 4, answerSeconds: 20 });
  server.lobbyAction({ pin, deviceToken: toks.host, ready: true });
  server.lobbyAction({ pin, deviceToken: toks[ids.guestPid], ready: true });
  server.startGame({ pin, deviceToken: toks.host });
  const S0 = server.store[pin].state;
  const q = bank(S0.division.question.id);
  server.submitAnswer({ pin, deviceToken: toks.host, value: q.a + 5 });           // skoro přesně
  server.submitAnswer({ pin, deviceToken: toks[ids.guestPid], value: -1000000000 }); // timeout sentinel
  const S = server.store[pin].state;
  check("D: dělení se vyhodnotilo i s timeout odpovědí", S.phase === "division_pick", S.phase);
  check("D: timeout hráč je v pořadí poslední", S.division.order[S.division.order.length-1] === ids.guestPid);
  // timeout v souboji: chosen -1 = špatná odpověď
  const res = playGame(server, pin, toks, {});
  check("D: hra po timeoutu normálně doběhla", res.state && res.state.phase === "finished", res.log.join("; "));
}

// ---------- Scénář E: identita relací (dvě karty) ----------
console.log("— E: identita backendu (sessionStorage per karta) —");
{
  const sharedLocal = {};
  function makeTab(){
    const sessionStore = {};
    const sandbox = {
      console, setInterval, clearInterval, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error("offline")),
      localStorage: { getItem: k => (k in sharedLocal ? sharedLocal[k] : null), setItem: (k,v)=>{ sharedLocal[k] = String(v); }, removeItem: k=>{ delete sharedLocal[k]; } },
      sessionStorage: { getItem: k => (k in sessionStore ? sessionStore[k] : null), setItem: (k,v)=>{ sessionStore[k] = String(v); }, removeItem: k=>{ delete sessionStore[k]; } },
    };
    sandbox.window = sandbox; sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(new URL("../js/questions.js", import.meta.url), "utf8"), sandbox);
    vm.runInContext(fs.readFileSync(new URL("../js/engine.js", import.meta.url), "utf8"), sandbox);
    vm.runInContext(fs.readFileSync(new URL("../js/server.js", import.meta.url), "utf8"), sandbox);
    vm.runInContext(fs.readFileSync(new URL("../js/backend.js", import.meta.url), "utf8"), sandbox);
    return sandbox;
  }
  const tab1 = makeTab(), tab2 = makeTab();
  const t1 = tab1.ImperiumBackend.deviceToken();
  const t2 = tab2.ImperiumBackend.deviceToken();
  check("E: dvě karty = dva různé tokeny (dva hráči)", t1 !== t2, t1.slice(0,14) + " vs " + t2.slice(0,14));
  check("E: token je v rámci karty stabilní (reconnect po obnovení)", tab1.ImperiumBackend.deviceToken() === t1);
  tab1.ImperiumBackend.saveResume("123456", true);
  const adopted = tab2.ImperiumBackend.adoptResumeToken();
  check("E: vědomý reconnect převezme původní identitu", adopted === t1 && tab2.ImperiumBackend.deviceToken() === t1);
  const tab3 = makeTab();
  check("E: nová karta bez reconnectu má vlastní identitu", tab3.ImperiumBackend.deviceToken() !== t1);
}

// ---------- Scénář F: reconnect uprostřed hry + lobby kapacita ----------
console.log("— F: reconnect a kapacita lobby —");
{
  const server = new ImperiumServer(Q, {});
  const { pin, toks, ids } = makeRoom(server, 2, { players: 2, mode: "classic", rounds: 4, answerSeconds: 20 });
  const third = server.joinRoom({ pin, deviceToken: "tok-third", name: "Třetí" });
  check("F: třetí hráč odmítnut při nastavení 2 hráčů", !!third.error);
  server.lobbyAction({ pin, deviceToken: toks.host, ready: true });
  server.lobbyAction({ pin, deviceToken: toks[ids.guestPid], ready: true });
  server.startGame({ pin, deviceToken: toks.host });
  const before = server.getState({ pin, deviceToken: toks[ids.guestPid] });
  const rejoin = server.joinRoom({ pin, deviceToken: toks[ids.guestPid], name: "Někdo jiný" });
  const after = server.getState({ pin, deviceToken: toks[ids.guestPid] });
  check("F: reconnect stejným tokenem = stejný hráč", rejoin.ok && rejoin.playerId === ids.guestPid && after.myPlayerId === before.myPlayerId);
  check("F: počet hráčů se reconnectem nemění", after.players.length === 2);
  const stH = server.getState({ pin, deviceToken: toks.host });
  check("F: getState vrací settings (lobby trůny)", stH.settings && stH.settings.players === 2);
}

console.log(fails === 0 ? "\nVŠECHNY KOMPLETNÍ HRY A SCÉNÁŘE PROŠLY" : "\nSELHALO: " + fails);
process.exit(fails ? 1 : 0);

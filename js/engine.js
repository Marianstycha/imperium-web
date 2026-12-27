// IMPERIUM — čistý herní engine (sdílí ho prohlížeč, lokální server i testy).
// Pravidla přesně dle zadání etap 1–3. Žádné DOM, žádná síť — jen stav a přechody.
(function (root) {
"use strict";
function mulberry32(seed){ return function(){ seed|=0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

const NAMES = [
 ["Praha","castle-city"],["Karlštejn","castle"],["Kutná Hora","town"],["Mělník","town"],["Krkonoše","mountain"],
 ["Český Krumlov","castle"],["Tábor","town"],["Plzeň","town"],["Loket","castle"],["Cheb","town"],
 ["Karlovy Vary","town"],["Bečov","castle"],["Žatec","town"],["Litoměřice","town"],["Děčín","town"],
 ["Šumava","forest"],["České Švýcarsko","forest"],["Liberec","town"],["Jizerské hory","mountain"],["Orlické hory","mountain"],
 ["Pardubice","town"],["Hradec Králové","town"],["Kuks","village"],["Adršpach","forest"],["Broumov","town"],
 ["Moravský Krumlov","castle"],["Brno","town"],["Olomouc","town"],["Kroměříž","town"],["Telč","town"],
 ["Třebíč","town"],["Jihlava","town"],["Znojmo","town"],["Mikulov","town"],["Lednice","castle"],
 ["Beskydy","mountain"],["Ostrava","town"],["Opava","town"],["Štramberk","village"],["Rožnov","village"],
 ["Bouzov","castle"],["Konopiště","castle"]
];
const COUNTS = {2:15, 3:21, 4:28, 5:35, 6:42};
const COLORS = ["#c8102e","#1450a0","#1d9e57","#d9a514","#7a3fa0","#0e9db0"];
const CHARACTERS = ["kral","kralovna","rytir","princezna","carodej","viking","pirat","cisar"];

function territoryCount(n){ return COUNTS[n] || 21; }

function buildMapGrid(playerCount, seed){
  const n = territoryCount(playerCount);
  const rnd = mulberry32(seed || 12345);
  const cols = Math.ceil(Math.sqrt(n * 1.5));
  const rows = Math.ceil(n / cols);
  const terr = [];
  for (let i = 0; i < n; i++){
    const gx = i % cols, gy = Math.floor(i / cols);
    terr.push({
      id: "t" + i, name: NAMES[i][0], kind: NAMES[i][1],
      x: 8 + (gx + 0.5) * (84 / cols) + (rnd() - 0.5) * 3,
      y: 10 + (gy + 0.5) * (80 / rows) + (rnd() - 0.5) * 3,
      type: "normal", owner: null, castleLevel: 0, neighbors: []
    });
  }
  // sousedství: každý uzel spoj s nejbližšími (do vzdálenosti) + pojistka propojenosti
  const dist = (a,b)=> Math.hypot(a.x-b.x, a.y-b.y);
  const link = (a,b)=>{ if(!a.neighbors.includes(b.id)) a.neighbors.push(b.id); if(!b.neighbors.includes(a.id)) b.neighbors.push(a.id); };
  terr.forEach(t=>{
    const sorted = terr.filter(o=>o!==t).sort((a,b)=>dist(t,a)-dist(t,b));
    link(t, sorted[0]); link(t, sorted[1]);
    if (dist(t, sorted[2]) < 26) link(t, sorted[2]);
  });
  // propojenost: BFS, případné osamocené skupiny připoj k nejbližšímu uzlu hlavní skupiny
  for (let guard = 0; guard < 10; guard++){
    const seen = new Set([terr[0].id]); const q = [terr[0]];
    while(q.length){ const cur = q.shift(); cur.neighbors.forEach(id=>{ if(!seen.has(id)){ seen.add(id); q.push(terr.find(t=>t.id===id)); } }); }
    if (seen.size === n) break;
    const outside = terr.find(t=>!seen.has(t.id));
    const inside = terr.filter(t=>seen.has(t.id)).sort((a,b)=>dist(outside,a)-dist(outside,b))[0];
    link(outside, inside);
  }
  // strategická území (~20 %): uzly s nejvíce sousedy mimo hrady
  const byDeg = [...terr].sort((a,b)=> b.neighbors.length - a.neighbors.length);
  const stratCount = Math.max(2, Math.round(n * 0.2));
  // hlavní hrady: rozprostřené pozice (rohy + středy hran)
  const castleIdx = [];
  const cand = [0, cols-1, n-1, n-cols, Math.floor(n/2), Math.floor(n/2)+cols-1].filter((v,i,a)=> v>=0 && v<n && a.indexOf(v)===i);
  for (let i = 0; i < playerCount; i++) castleIdx.push(cand[i % cand.length]);
  byDeg.forEach(t=>{ if (!castleIdx.includes(terr.indexOf(t)) && terr.filter(o=>o.type==="strategic").length < stratCount) t.type = "strategic"; });
  return { territories: terr, castleIdx };
}


function buildMap(playerCount, seed){
  // Skutečná geografická mapa ČR (ImperiumMaps): regiony ze skutečných okresů, sousedství z reálných hranic.
  const M = (typeof window !== "undefined" ? window : globalThis).ImperiumMaps;
  const variant = M && M.cz && M.cz.variants ? M.cz.variants[territoryCount(playerCount)] : null;
  if (variant && variant.regions && variant.regions.length === territoryCount(playerCount)){
    const terr = variant.regions.map((r, i)=>({
      id: "t" + i, name: r.n, kind: r.k,
      x: r.x, y: r.y,
      type: "normal", owner: null, castleLevel: 0,
      neighbors: (r.nb || []).map(j => "t" + j)
    }));
    const castleIdx = (variant.castles || []).slice(0, playerCount);
    // strategická území (~20 %): uzly s nejvíce sousedy mimo hrady
    const byDeg = [...terr].sort((a, b)=> b.neighbors.length - a.neighbors.length);
    const stratCount = Math.max(2, Math.round(terr.length * 0.2));
    byDeg.forEach(t=>{ if (!castleIdx.includes(terr.indexOf(t)) && terr.filter(o=>o.type==="strategic").length < stratCount) t.type = "strategic"; });
    return { territories: terr, castleIdx };
  }
  return buildMapGrid(playerCount, seed);
}

function valueOf(t){ return t.type === "castle" ? 1000 : t.type === "strategic" ? 300 : 200; }
function scores(state){
  const s = {}; state.players.forEach(p=> s[p.id] = 0);
  state.territories.forEach(t=>{ if (t.owner) s[t.owner] = (s[t.owner]||0) + valueOf(t); });
  return s;
}
function alivePlayers(state){ return state.players.filter(p=>!p.eliminated); }
function ownedBy(state, pid){ return state.territories.filter(t=>t.owner===pid); }

function newGame(players, settings, seed){
  const map = buildMap(players.length, seed);
  const st = {
    phase: "lobby", round: 1, totalRounds: settings.rounds || 6,
    settings: { mode: settings.mode || "classic", answerSeconds: settings.answerSeconds || 20, abilities: !!settings.abilities },
    players: players.map((p,i)=>({ id:p.id, name:p.name, character:p.character||CHARACTERS[i%CHARACTERS.length], color:COLORS[i%COLORS.length], isAI:!!p.isAI, ready:false, eliminated:false, abilities:{fifty:1, time:1, swap:1, shield:1} })),
    territories: map.territories, division: null, duel: null, finalDuel: null,
    turnIndex: 0, turnOrder: players.map(p=>p.id), log: [], winner: null, usedQuestions: []
  };
  // přidělení hlavních hradů
  map.castleIdx.forEach((ti, i)=>{
    const t = st.territories[ti]; t.type = "castle"; t.castleLevel = 3; t.owner = st.players[i].id;
  });
  st.log.push("Hlavní hrady byly přiděleny. Království čeká na rozdělení!");
  return st;
}

// ---------- Rozdělování území ----------
function startDivision(st, question){
  st.phase = "division"; st.usedQuestions.push(question.id);
  st.division = { questionId: question.id, question, answers: {}, order: [], pickPointer: 0, resolved: false };
}
function divisionAnswer(st, pid, value, ms){
  if (st.phase !== "division" || st.division.answers[pid]) return { error: "invalid" };
  st.division.answers[pid] = { value: Number(value), ms };
  if (Object.keys(st.division.answers).length >= alivePlayers(st).length) resolveDivision(st);
  return { ok: true };
}
function resolveDivision(st){
  const q = st.division.question; const rot = st.round; // rotující pořadí při úplné shodě
  const arr = alivePlayers(st).map((p,i)=>({ pid: p.id, diff: Math.abs(st.division.answers[p.id].value - q.a), ms: st.division.answers[p.id].ms, rot: (i + rot) % 99 }));
  arr.sort((a,b)=> a.diff - b.diff || a.ms - b.ms || a.rot - b.rot);
  st.division.order = arr.map(a=>a.pid); st.division.results = arr; st.division.resolved = true;
  st.phase = "division_pick"; st.division.pickPointer = 0;
  st.log.push("Odhadová otázka rozhodla o pořadí rozdělování.");
}
function currentPicker(st){
  if (st.phase !== "division_pick") return null;
  const order = st.division.order; let guard = 0;
  while (guard++ < 100){
    const pid = order[st.division.pickPointer % order.length];
    if (!st.territories.some(t=>!t.owner)) { finishDivision(st); return null; }
    if (st.players.find(p=>p.id===pid && !p.eliminated)) return pid;
    st.division.pickPointer++;
  }
  return null;
}
function pickableTerritories(st, pid){
  const neutral = st.territories.filter(t=>!t.owner);
  const adj = neutral.filter(t=> t.neighbors.some(nid => { const nt = st.territories.find(x=>x.id===nid); return nt && nt.owner === pid; }));
  return adj.length ? adj : neutral; // náhradní pravidlo: když není sousední neutrální, smí kamkoli
}
function pickTerritory(st, pid, tid){
  if (st.phase !== "division_pick") return { error: "invalid_phase" };
  if (currentPicker(st) !== pid) return { error: "not_your_turn" };
  const t = st.territories.find(x=>x.id===tid);
  if (!t || t.owner) return { error: "not_neutral" };
  if (!pickableTerritories(st, pid).some(x=>x.id===tid)) return { error: "not_pickable" };
  t.owner = pid; st.division.pickPointer++;
  st.log.push(st.players.find(p=>p.id===pid).name + " získal(a) území " + t.name + ".");
  if (!st.territories.some(x=>!x.owner)) finishDivision(st);
  return { ok: true };
}
function finishDivision(st){
  st.phase = "battle"; st.round = 1; st.turnIndex = 0;
  st.log.push("Království je rozděleno. Bitva začíná!");
}
function currentTurnPlayer(st){
  const alive = alivePlayers(st); if (!alive.length) return null;
  return alive[st.turnIndex % alive.length];
}
function attackableTargets(st, pid){
  const mine = ownedBy(st, pid);
  const ids = new Set();
  mine.forEach(t=> t.neighbors.forEach(nid=>{ const nt = st.territories.find(x=>x.id===nid); if (nt && nt.owner && nt.owner !== pid) ids.add(nt.id); }));
  return st.territories.filter(t=>ids.has(t.id));
}
function startDuel(st, pid, tid, mcQuestion){
  if (st.phase !== "battle") return { error: "invalid_phase" };
  const turn = currentTurnPlayer(st); if (!turn || turn.id !== pid) return { error: "not_your_turn" };
  const t = st.territories.find(x=>x.id===tid);
  if (!t || !t.owner || t.owner === pid) return { error: "bad_target" };
  if (!attackableTargets(st, pid).some(x=>x.id===tid)) return { error: "not_adjacent" };
  st.usedQuestions.push(mcQuestion.id);
  st.phase = "duel";
  st.duel = { attacker: pid, defender: t.owner, territoryId: tid, stage: "mc", question: mcQuestion, answers: {}, result: null };
  st.log.push(st.players.find(p=>p.id===pid).name + " útočí na " + t.name + "!");
  return { ok: true };
}
function duelAnswer(st, pid, payload, ms){
  const d = st.duel; if (!d || (pid !== d.attacker && pid !== d.defender)) return { error: "not_in_duel" };
  if (d.answers[pid]) return { error: "duplicate" };
  d.answers[pid] = { ...payload, ms };
  if (!(d.attacker in d.answers) || !(d.defender in d.answers)) return { ok: true, waiting: true };
  if (d.stage === "mc"){
    const attOk = d.answers[d.attacker].chosen === d.question.c;
    const defOk = d.answers[d.defender].chosen === d.question.c;
    if (attOk && !defOk) return finishDuel(st, true, "Útočník odpověděl správně, obránce chyboval.");
    if (!attOk) return finishDuel(st, false, defOk ? "Obránce odpověděl správně a území ubránil." : "Oba chybovali — území zůstává obránci.");
    // oba správně → rozhodující odhadová otázka
    d.stage = "est"; d.answers = {}; return { ok: true, tiebreak: true };
  } else {
    const q = d.estQuestion;
    const aA = Math.abs(d.answers[d.attacker].value - q.a), aD = Math.abs(d.answers[d.defender].value - q.a);
    if (aA < aD) return finishDuel(st, true, "Odhadová otázka: útočník byl přesnější.");
    if (aD < aA) return finishDuel(st, false, "Odhadová otázka: obránce byl přesnější.");
    if (d.answers[d.attacker].ms < d.answers[d.defender].ms) return finishDuel(st, true, "Stejná odchylka — rozhodla rychlost útočníka.");
    return finishDuel(st, false, "Úplná shoda — území zůstává obránci.");
  }
}
function setTiebreakQuestion(st, q){ st.duel.estQuestion = q; st.usedQuestions.push(q.id); }
function finishDuel(st, attackerWon, reason){
  const d = st.duel; const t = st.territories.find(x=>x.id===d.territoryId);
  const att = st.players.find(p=>p.id===d.attacker), def = st.players.find(p=>p.id===d.defender);
  d.result = { attackerWon, reason };
  if (attackerWon){
    if (t.type === "castle"){
      t.castleLevel--;
      st.log.push("Obrana hradu " + t.name + " oslabena (" + t.castleLevel + "/3).");
      if (t.castleLevel <= 0){
        if (st.settings.mode === "family"){
          t.owner = d.attacker; t.castleLevel = 3;
          st.log.push(att.name + " dobyl(a) hrad " + t.name + "! (Rodinný režim: nikdo nevypadává.)");
        } else {
          const losersTerr = ownedBy(st, d.defender);
          losersTerr.forEach(x=> x.owner = d.attacker);
          const dp = st.players.find(p=>p.id===d.defender); dp.eliminated = true;
          st.log.push(att.name + " dobyl(a) hlavní hrad! " + def.name + " přechází do role diváka.");
        }
      }
    } else {
      t.owner = d.attacker;
      st.log.push(att.name + " dobyl(a) území " + t.name + ".");
    }
  } else {
    st.log.push(def.name + " ubránil(a) " + t.name + ".");
  }
  st.phase = "duel_result";
  return { ok: true, resolved: true, attackerWon, reason };
}
function nextTurn(st){
  if (st.phase === "duel_result" || st.phase === "battle"){
    st.phase = "battle"; st.duel = null;
    st.turnIndex++;
    if (st.turnIndex >= alivePlayers(st).length){
      st.turnIndex = 0; st.round++;
      // rotace pořadí mezi koly
      st.players.push(st.players.shift());
      if (st.round > st.totalRounds) return startFinal(st);
    }
    // přeskoč vyřazené
    let guard = 0;
    while (currentTurnPlayer(st) && currentTurnPlayer(st).eliminated && guard++ < 10) st.turnIndex++;
    const alive = alivePlayers(st);
    if (alive.length === 1){ st.phase = "finished"; st.winner = alive[0].id; st.log.push(alive[0].name + " ovládl(a) celé království!"); }
  }
  return { ok: true };
}
function startFinal(st){
  const s = scores(st); const top = Math.max(...Object.values(s));
  const tied = alivePlayers(st).filter(p=> s[p.id] === top);
  if (tied.length === 1){ st.phase = "finished"; st.winner = tied[0].id; return { ok: true }; }
  st.phase = "final"; st.finalDuel = { tied: tied.map(p=>p.id), answers: {}, question: null };
  st.log.push("Shoda na čele! O vítězi rozhodne závěrečná odhadová otázka.");
  return { ok: true, final: true };
}
function finalAnswer(st, pid, value, ms, question){
  const f = st.finalDuel; if (!f || !f.tied.includes(pid) || f.answers[pid]) return { error: "invalid" };
  if (!f.question) f.question = question;
  f.answers[pid] = { value: Number(value), ms };
  if (Object.keys(f.answers).length < f.tied.length) return { ok: true, waiting: true };
  const q = f.question;
  const arr = f.tied.map(pid2=>({ pid: pid2, diff: Math.abs(f.answers[pid2].value - q.a), ms: f.answers[pid2].ms }));
  arr.sort((a,b)=> a.diff - b.diff || a.ms - b.ms);
  st.winner = arr[0].pid; st.phase = "finished";
  st.log.push("Závěrečný odhad rozhodl. Vítězem je " + st.players.find(p=>p.id===st.winner).name + "!");
  return { ok: true, winner: st.winner };
}

const API = { buildMap, newGame, territoryCount, valueOf, scores, alivePlayers, ownedBy, startDivision, divisionAnswer, currentPicker, pickableTerritories, pickTerritory, currentTurnPlayer, attackableTargets, startDuel, duelAnswer, setTiebreakQuestion, nextTurn, finalAnswer, COLORS, CHARACTERS };
if (typeof module !== "undefined" && module.exports) module.exports = API;
root.ImperiumEngine = API;
})(typeof window !== "undefined" ? window : globalThis);

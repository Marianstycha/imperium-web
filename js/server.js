// IMPERIUM — autoritativní herní server (logika nad úložištěm místností).
// Stejný kód běží: (a) v prohlížeči jako lokální režim (dvě karty = dva hráči,
// úložiště localStorage), (b) v Node testech. Živý multiplayer po nasazení
// zajišťují zrcadlové RPC funkce v Supabase (supabase/imperium_schema.sql).
(function (root) {
"use strict";
const Engine = (typeof module !== "undefined" && module.exports) ? require("./engine.js") : root.ImperiumEngine;

function clone(o){ return JSON.parse(JSON.stringify(o)); }

class ImperiumServer {
  constructor(questions, store){
    this.questions = questions;
    this.store = store || {}; // { pin: room }
    this.seq = 1;
  }
  save(){ if (this.onSave) this.onSave(this.store); }
  room(pin){ return this.store[pin] || null; }
  newPin(){ let pin; do { pin = String(Math.floor(100000 + Math.random() * 900000)); } while (this.store[pin]); return pin; }
  findPlayer(room, deviceToken){ return room.players.find(p=>p.deviceToken === deviceToken) || null; }
  uniqueName(room, name){
    name = (name || "Vládce").trim() || "Vládce";
    if (!room.players.some(p=>p.name === name)) return name;
    let i = 2; while (room.players.some(p=>p.name === name + " " + i)) i++;
    return name + " " + i;
  }
  pickQuestion(state, type){
    const used = new Set(state ? state.usedQuestions : []);
    const pool = this.questions.filter(q=> q.type === type && !used.has(q.id));
    const src = pool.length ? pool : this.questions.filter(q=>q.type===type);
    return clone(src[Math.floor(Math.random() * src.length)]);
  }
  // ---------- místnosti ----------
  createRoom({ deviceToken, name, character, settings }){
    const pin = this.newPin();
    const room = { pin, hostToken: deviceToken, status: "lobby", settings: settings || {}, players: [], state: null, createdAt: Date.now(), questionOpenedAt: null };
    this.store[pin] = room;
    const p = this.addPlayer(room, deviceToken, name, character, false);
    this.save();
    return { ok: true, pin, playerId: p.id };
  }
  addPlayer(room, deviceToken, name, character, isAI){
    const idx = room.players.length;
    const p = { id: "p" + (this.seq++) + "_" + Math.random().toString(36).slice(2,7), deviceToken, name: this.uniqueName(room, name), character: character || Engine.CHARACTERS[idx % Engine.CHARACTERS.length], isAI: !!isAI, ready: false };
    room.players.push(p); return p;
  }
  joinRoom({ pin, deviceToken, name, character }){
    const room = this.room(pin);
    if (!room) return { error: "room_not_found", message: "Místnost s tímto PINem neexistuje. Zkontroluj PIN u hostitele a zkus to znovu." };
    const existing = this.findPlayer(room, deviceToken);
    if (existing) return { ok: true, pin, playerId: existing.id, rejoined: true }; // idempotentní
    if (room.status !== "lobby") return { error: "already_started", message: "Hra v této místnosti už běží." };
    const maxP = (room.settings && room.settings.players) || 6;
    if (room.players.length >= maxP) return { error: "full", message: "Místnost je plná (max. " + maxP + " hráčů)." };
    const p = this.addPlayer(room, deviceToken, name, character, false);
    this.save();
    return { ok: true, pin, playerId: p.id };
  }
  lobbyAction({ pin, deviceToken, character, ready }){
    const room = this.room(pin); if (!room) return { error: "room_not_found" };
    const p = this.findPlayer(room, deviceToken); if (!p) return { error: "not_in_room" };
    if (character) p.character = character;
    if (typeof ready === "boolean") p.ready = ready;
    this.save(); return { ok: true };
  }
  addBot({ pin, deviceToken, personality }){
    const room = this.room(pin); if (!room) return { error: "room_not_found" };
    if (room.hostToken !== deviceToken) return { error: "host_only" };
    if (room.status !== "lobby") return { error: "already_started" };
    if (room.players.length >= ((room.settings && room.settings.players) || 6)) return { error: "full", message: "Místnost je plná." };
    const names = ["Král Počítač I.","Moudrá Sovana","Rytíř Algoritm","Královna Databáze","Baron Binár","Vévoda Vektor"];
    const bot = this.addPlayer(room, "ai_" + Math.random().toString(36).slice(2,9), names[room.players.length % names.length], null, true);
    bot.ready = true; bot.personality = personality || ["beginner","advanced","expert","aggressive","defensive","careful","wild"][room.players.length % 7];
    this.save(); return { ok: true, playerId: bot.id };
  }
  startGame({ pin, deviceToken }){
    const room = this.room(pin); if (!room) return { error: "room_not_found" };
    if (room.hostToken !== deviceToken) return { error: "host_only", message: "Hru může spustit jen hostitel." };
    if (room.players.length < 2) return { error: "need_players", message: "Ke hře jsou potřeba aspoň 2 hráči (přidej AI soupeře, nebo počkej na hráče)." };
    if (!room.players.every(p=>p.ready)) return { error: "not_ready", message: "Všichni hráči musí být připraveni." };
    const st = Engine.newGame(room.players.map(p=>({ id: p.id, name: p.name, character: p.character, isAI: p.isAI })), room.settings, Math.floor(Math.random()*1e9));
    room.state = st; room.status = "playing";
    Engine.startDivision(st, this.pickQuestion(st, "est"));
    room.questionOpenedAt = Date.now();
    this.driveAI(room);
    this.save();
    return { ok: true };
  }
  // ---------- herní akce ----------
  myPlayer(room, deviceToken){ const p = this.findPlayer(room, deviceToken); return p ? p.id : null; }
  submitAnswer({ pin, deviceToken, chosen, value }){
    const room = this.room(pin); if (!room || !room.state) return { error: "no_game" };
    const pid = this.myPlayer(room, deviceToken); if (!pid) return { error: "not_in_room" };
    const st = room.state; const ms = Date.now() - (room.questionOpenedAt || Date.now());
    let r;
    if (st.phase === "division") r = Engine.divisionAnswer(st, pid, value, ms);
    else if (st.phase === "duel"){
      if (st.duel.stage === "est" && !st.duel.estQuestion){ Engine.setTiebreakQuestion(st, this.pickQuestion(st, "est")); room.questionOpenedAt = Date.now(); }
      r = Engine.duelAnswer(st, pid, st.duel.stage === "mc" ? { chosen } : { value }, ms);
      if (r.tiebreak){ Engine.setTiebreakQuestion(st, this.pickQuestion(st, "est")); room.questionOpenedAt = Date.now(); }
    }
    else if (st.phase === "final"){ r = Engine.finalAnswer(st, pid, value, ms, this.pickQuestion(st, "est")); }
    else return { error: "invalid_phase" };
    if (r && r.error) return r;
    this.driveAI(room); this.save();
    return { ok: true, ...r };
  }
  pickTerritory({ pin, deviceToken, territoryId }){
    const room = this.room(pin); if (!room || !room.state) return { error: "no_game" };
    const pid = this.myPlayer(room, deviceToken); if (!pid) return { error: "not_in_room" };
    const r = Engine.pickTerritory(room.state, pid, territoryId);
    if (r.error) return r;
    this.driveAI(room); this.save(); return { ok: true };
  }
  attack({ pin, deviceToken, territoryId }){
    const room = this.room(pin); if (!room || !room.state) return { error: "no_game" };
    const pid = this.myPlayer(room, deviceToken); if (!pid) return { error: "not_in_room" };
    const r = Engine.startDuel(room.state, pid, territoryId, this.pickQuestion(room.state, "mc"));
    if (r.error) return r;
    room.questionOpenedAt = Date.now();
    this.driveAI(room); this.save(); return { ok: true };
  }
  nextTurn({ pin, deviceToken }){
    const room = this.room(pin); if (!room || !room.state) return { error: "no_game" };
    const st = room.state;
    if (st.phase !== "duel_result") return { error: "invalid_phase" };
    Engine.nextTurn(st);
    if (st.phase === "final" && st.finalDuel && !st.finalDuel.question){
      st.finalDuel.question = this.pickQuestion(st, "est");
      if (!st.usedQuestions.includes(st.finalDuel.question.id)) st.usedQuestions.push(st.finalDuel.question.id);
      room.questionOpenedAt = Date.now();
    }
    this.driveAI(room); this.save(); return { ok: true };
  }
  rematch({ pin, deviceToken }){
    const room = this.room(pin); if (!room) return { error: "room_not_found" };
    if (room.hostToken !== deviceToken) return { error: "host_only" };
    room.players.forEach(p=> p.ready = p.isAI);
    room.state = null; room.status = "lobby"; this.save(); return { ok: true };
  }
  // ---------- AI ----------
  aiAccuracy(room, player){
    const per = (room.players.find(p=>p.id===player.id) || {}).personality || "advanced";
    return { beginner: 0.35, advanced: 0.55, expert: 0.8, aggressive: 0.6, defensive: 0.55, careful: 0.65, wild: 0.45 }[per] || 0.55;
  }
  aiAnswerValue(room, st, player, question){
    if (question.type === "est"){
      const acc = this.aiAccuracy(room, player);
      const spread = question.a * (1.1 - acc) * (Math.random() * 2 - 1);
      return Math.max(0, Math.round((question.a + spread) * 10) / 10);
    }
    const acc = this.aiAccuracy(room, player);
    if (Math.random() < acc) return question.c;
    const wrong = [0,1,2,3].filter(i=>i!==question.c);
    return wrong[Math.floor(Math.random()*wrong.length)];
  }
  driveAI(room){
    const st = room.state; if (!st) return;
    let steps = 0;
    while (steps++ < 200){
      if (st.phase === "division"){
        const ai = st.players.find(p=> p.isAI && !st.division.answers[p.id] && !p.eliminated);
        if (!ai) break;
        Engine.divisionAnswer(st, ai.id, this.aiAnswerValue(room, st, ai, st.division.question), 1500 + Math.random()*4000);
        continue;
      }
      if (st.phase === "division_pick"){
        const picker = Engine.currentPicker(st);
        const pl = st.players.find(p=>p.id===picker);
        if (!pl || !pl.isAI) break;
        const opts = Engine.pickableTerritories(st, picker);
        opts.sort((a,b)=> Engine.valueOf(b) - Engine.valueOf(a));
        Engine.pickTerritory(st, picker, opts[0].id);
        continue;
      }
      if (st.phase === "battle"){
        const turn = Engine.currentTurnPlayer(st);
        if (!turn || !turn.isAI) break;
        const targets = Engine.attackableTargets(st, turn.id);
        if (!targets.length){ Engine.nextTurn(st); continue; }
        targets.sort((a,b)=> Engine.valueOf(b) - Engine.valueOf(a));
        Engine.startDuel(st, turn.id, targets[0].id, this.pickQuestion(st, "mc"));
        room.questionOpenedAt = Date.now();
        continue;
      }
      if (st.phase === "duel"){
        const d = st.duel;
        const aiSide = [d.attacker, d.defender].find(pid => { const pl = st.players.find(p=>p.id===pid); return pl && pl.isAI && !d.answers[pid]; });
        if (!aiSide) break;
        const pl = st.players.find(p=>p.id===aiSide);
        if (d.stage === "mc"){
          const chosen = this.aiAnswerValue(room, st, pl, d.question);
          const r = Engine.duelAnswer(st, aiSide, { chosen }, 2000 + Math.random()*3000);
          if (r.tiebreak) Engine.setTiebreakQuestion(st, this.pickQuestion(st, "est"));
        } else {
          if (!d.estQuestion) Engine.setTiebreakQuestion(st, this.pickQuestion(st, "est"));
          Engine.duelAnswer(st, aiSide, { value: this.aiAnswerValue(room, st, pl, d.estQuestion) }, 2000 + Math.random()*3000);
        }
        continue;
      }
      if (st.phase === "duel_result"){
        // výsledek si chvíli prohlíží lidé; AI tah posune hostitel tlačítkem / dalším kolem pollingu
        break;
      }
      if (st.phase === "final"){
        if (st.finalDuel && !st.finalDuel.question){
          st.finalDuel.question = this.pickQuestion(st, "est");
          if (!st.usedQuestions.includes(st.finalDuel.question.id)) st.usedQuestions.push(st.finalDuel.question.id);
        }
        break;
      }
      break;
    }
    // finálový odhad AI: správná hodnota dle přesnosti
    if (st.phase === "final" && st.finalDuel && st.finalDuel.question){
      st.finalDuel.tied.forEach(pid=>{
        const pl = st.players.find(p=>p.id===pid);
        if (pl && pl.isAI && !st.finalDuel.answers[pid]){
          st.finalDuel.answers[pid] = { value: this.aiAnswerValue(room, st, pl, st.finalDuel.question), ms: 2500 };
        }
      });
      if (Object.keys(st.finalDuel.answers).length >= st.finalDuel.tied.length && st.phase === "final"){
        // vyhodnocení přes engine: dočasně odeber a přehraj
        const q = st.finalDuel.question; const ans = { ...st.finalDuel.answers };
        st.finalDuel.answers = {}; st.phase = "final";
        const first = st.finalDuel.tied[0];
        Engine.finalAnswer(st, first, ans[first].value, ans[first].ms, q);
        st.finalDuel.tied.forEach(pid=>{ if (pid !== first && st.phase === "final") Engine.finalAnswer(st, pid, ans[pid].value, ans[pid].ms, q); });
      }
    }
  }
  // ---------- stav pro klienta (bez správných odpovědí) ----------
  getState({ pin, deviceToken }){
    const room = this.room(pin);
    if (!room) return { error: "room_not_found", message: "Místnost s tímto PINem neexistuje." };
    const me = this.findPlayer(room, deviceToken);
    const out = { ok: true, pin, status: room.status, isHost: room.hostToken === deviceToken, myPlayerId: me ? me.id : null, settings: room.settings || {},
      players: room.players.map(p=>({ id: p.id, name: p.name, character: p.character, isAI: p.isAI, ready: p.ready })) };
    if (room.state){
      const st = clone(room.state);
      // skrýt správné odpovědi u otevřených otázek
      if (st.division && st.phase === "division"){ delete st.division.question.a; st.division.myAnswered = !!(room.state.division.answers[me && me.id]); st.division.answeredCount = Object.keys(room.state.division.answers).length; st.division.answers = {}; }
      if (st.duel && st.phase === "duel"){
        if (st.duel.stage === "mc") delete st.duel.question.c;
        if (st.duel.estQuestion) delete st.duel.estQuestion.a;
        st.duel.answered = { attacker: !!room.state.duel.answers[room.state.duel.attacker], defender: !!room.state.duel.answers[room.state.duel.defender] };
        st.duel.answers = {};
      }
      if (st.finalDuel){
        if (st.finalDuel.question) delete st.finalDuel.question.a;
        st.finalDuel.myAnswered = !!(me && room.state.finalDuel.answers[me.id]);
        st.finalDuel.answeredCount = Object.keys(room.state.finalDuel.answers).length;
        st.finalDuel.answers = {};
      }
      st.scores = Engine.scores(room.state);
      out.state = st;
    }
    return out;
  }
}
if (typeof module !== "undefined" && module.exports) module.exports = { ImperiumServer };
root.ImperiumServer = ImperiumServer;
})(typeof window !== "undefined" ? window : globalThis);

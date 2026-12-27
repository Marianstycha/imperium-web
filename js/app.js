// IMPERIUM — klient: obrazovky, malovaná mapa Česka, game feel (zvuky, haptika, animace).
(function(){
"use strict";
const $ = s=>document.querySelector(s);
const Q = window.IMPERIUM_QUESTIONS, Engine = window.ImperiumEngine;
const CHARS = [ ["kral","Král"],["kralovna","Královna"],["rytir","Rytíř"],["princezna","Princezna"],["carodej","Čaroděj"],["viking","Viking"],["pirat","Pirát"],["cisar","Císař"] ];
const CHNAME = Object.fromEntries(CHARS);

// ---------- zvuk (originální syntéza, WebAudio) ----------
const AudioFX = {
  ctx:null, muted: localStorage.getItem("imperium_muted")==="1", musicTimer:null,
  ac(){ if(!this.ctx){ try{ this.ctx = new (window.AudioContext||window.webkitAudioContext)(); }catch(e){} } if(this.ctx && this.ctx.state==="suspended") this.ctx.resume(); return this.ctx; },
  tone(f, t0, dur, type, vol, slide){
    if (this.muted) return; const ctx = this.ac(); if(!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type||"triangle"; o.frequency.setValueAtTime(f, ctx.currentTime+t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, ctx.currentTime+t0+dur);
    g.gain.setValueAtTime(0, ctx.currentTime+t0); g.gain.linearRampToValueAtTime(vol||.16, ctx.currentTime+t0+.02);
    g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime+t0+dur);
    o.connect(g).connect(ctx.destination); o.start(ctx.currentTime+t0); o.stop(ctx.currentTime+t0+dur+.05);
  },
  click(){ this.tone(660,0,.07,"triangle",.10); },
  confirm(){ this.tone(523,0,.1,"triangle",.13); this.tone(784,.07,.14,"triangle",.13); },
  correct(){ [523,659,784,1047].forEach((f,i)=>this.tone(f,i*.08,.22,"triangle",.15)); },
  wrong(){ this.tone(220,0,.25,"sawtooth",.07,160); this.tone(147,.05,.3,"sawtooth",.06); },
  fanfare(){ [392,523,659,784].forEach((f,i)=>this.tone(f,i*.11,.34,"square",.07)); [523,659,784,1047].forEach((f,i)=>this.tone(f,.22+i*.11,.4,"triangle",.13)); },
  drum(){ this.tone(90,0,.28,"sine",.3,50); this.tone(90,.18,.28,"sine",.25,50); },
  flag(){ this.tone(880,0,.12,"triangle",.1,1320); this.tone(1175,.09,.18,"triangle",.09); },
  coin(){ this.tone(1319,0,.09,"square",.06); this.tone(1760,.07,.16,"square",.06); },
  musicStart(){
    if (this.musicTimer || this.muted) return;
    const motif = [262,330,392,523, 392,330,392,262, 294,370,440,587, 440,392,330,262];
    let i = 0;
    this.musicTimer = setInterval(()=>{ if(!this.muted) this.tone(motif[i%motif.length], 0, .5, "triangle", .028); if(i%4===0 && !this.muted) this.tone(motif[i%motif.length]/2, 0, .9, "sine", .022); i++; }, 460);
  },
  musicStop(){ if (this.musicTimer){ clearInterval(this.musicTimer); this.musicTimer = null; } }
};
function vibrate(p){ try{ if (navigator.vibrate) navigator.vibrate(p); }catch(e){} }
function tapFx(){ AudioFX.click(); vibrate(12); }

// ---------- profil ----------
const profile = {
  name: localStorage.getItem("imperium_name") || "",
  character: localStorage.getItem("imperium_char") || "kral",
  save(){ localStorage.setItem("imperium_name", this.name); localStorage.setItem("imperium_char", this.character); }
};

// ---------- session ----------
let backend = null, pin = null, pollTimer = null, lastState = null, myAbilities = { fifty:true, time:true };
function localBackend(){ return new window.ImperiumBackend.LocalBackend(Q); }
function onlineBackend(){ return new window.ImperiumBackend.SupabaseBackend(window.IMPERIUM_CONFIG); }
function setSession(b, p){
  backend = b; pin = p;
  if (p) sessionStorage.setItem("imperium_session", JSON.stringify({ pin: p, online: !!b.online }));
  clearInterval(pollTimer);
  if (p) pollTimer = setInterval(refresh, b.online ? 1500 : 700);
}
function clearSession(){ clearInterval(pollTimer); backend = null; pin = null; lastState = null; sessionStorage.removeItem("imperium_session"); }

// ---------- obrazovky ----------
function show(id){
  document.querySelectorAll(".screen").forEach(s=>s.classList.remove("active"));
  $("#screen-" + id).classList.add("active");
}
document.querySelectorAll("[data-nav]").forEach(b=> b.addEventListener("click", ()=>{ tapFx(); show(b.dataset.nav); }));

// ---------- ilustrovaná scéna (menu / úvod) ----------
function sceneSVG(){
  return `<svg viewBox="0 0 200 100" preserveAspectRatio="xMidYMid slice">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fb2e8"/><stop offset=".55" stop-color="#cfe6f7"/><stop offset="1" stop-color="#f7e3b0"/></linearGradient>
  <linearGradient id="grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#79b657"/><stop offset="1" stop-color="#3e7d37"/></linearGradient></defs>
  <rect width="200" height="100" fill="url(#sky)"/>
  <circle cx="168" cy="16" r="9" fill="#ffe9a8" stroke="#f3c34c" stroke-width="2"/>
  <g class="cloud" style="animation-duration:52s"><ellipse cx="30" cy="14" rx="14" ry="4.5" fill="#fff" opacity=".92"/><ellipse cx="42" cy="11" rx="10" ry="4" fill="#fff" opacity=".9"/></g>
  <g class="cloud" style="animation-duration:74s; animation-delay:-30s"><ellipse cx="120" cy="9" rx="11" ry="3.6" fill="#fff" opacity=".85"/><ellipse cx="130" cy="7" rx="8" ry="3" fill="#fff" opacity=".8"/></g>
  <g class="bird" style="animation-duration:19s"><path d="M0 20 q3-3 6 0 q3-3 6 0" stroke="#33455e" stroke-width="1.1" fill="none"/></g>
  <g class="bird" style="animation-duration:26s; animation-delay:-9s"><path d="M0 27 q2.4-2.4 5 0 q2.6-2.4 5 0" stroke="#33455e" stroke-width="1" fill="none"/></g>
  <path d="M0 62 L38 34 L62 54 L84 30 L112 56 L138 38 L168 58 L200 44 V100 H0 Z" fill="#7d8fa8"/>
  <path d="M0 70 L46 48 L86 66 L126 50 L200 68 V100 H0 Z" fill="url(#grass)"/>
  <path d="M84 30 l6 9-4 2-3-3-3 3-4-2 Z" fill="#fff"/><path d="M38 34 l5 7-3 2-3-2-3 2-3-2 Z" fill="#fff"/>
  <g transform="translate(118,6) scale(0.62)"><use href="#art-castle"/></g>
  <g transform="translate(14,52) scale(0.34)"><use href="#art-town"/></g>
  <g transform="translate(160,58) scale(0.3)"><use href="#art-village"/></g>
  <g transform="translate(52,64) scale(0.3)"><use href="#art-forest"/></g>
  <g transform="translate(96,72) scale(0.26)"><use href="#art-mill"/></g>
  <path d="M60 100 q10-16 26-20 q18-4 26-14" stroke="#5aa7d6" stroke-width="3.4" fill="none" opacity=".8" stroke-linecap="round"/>
  <path d="M20 100 q30-8 44-22 q10-10 22-14" stroke="#d9b878" stroke-width="2.6" fill="none" stroke-dasharray="4 3" opacity=".75"/>
  ${[8,26,44,150,182].map((x,i)=>`<g transform="translate(${x},${66+(i%3)*7}) scale(0.17)"><use href="#art-pine"/></g>`).join("")}
  </svg>`;
}
$("#intro-scene").innerHTML = sceneSVG();
$("#menu-scene").innerHTML = sceneSVG();
$("#backend-note").textContent = "Hraje se v prohlížeči — bez stahování a bez registrace. Stačí odkaz a PIN.";

// ---------- výběr postavy ----------
const charRow = $("#char-row");
CHARS.forEach(([id,label])=>{
  const b = document.createElement("button");
  b.className = "char-pick" + (profile.character===id ? " sel" : ""); b.title = label; b.dataset.char = id;
  b.innerHTML = `<svg viewBox="0 0 100 100"><use href="#char-${id}"/></svg>`;
  b.addEventListener("click", ()=>{ tapFx(); profile.character = id; profile.save(); document.querySelectorAll(".char-pick").forEach(x=>x.classList.toggle("sel", x.dataset.char===id)); });
  charRow.appendChild(b);
});
const nameInp = $("#inp-name"); nameInp.value = profile.name;
nameInp.addEventListener("change", ()=>{ profile.name = nameInp.value.trim(); profile.save(); });
function myName(){ return (nameInp.value || "").trim() || "Vládce"; }

$("#btn-enter").addEventListener("click", ()=>{ AudioFX.ac(); AudioFX.fanfare(); AudioFX.musicStart(); vibrate(30); show("menu"); maybeRejoin(); });
$("#btn-rules").addEventListener("click", ()=>{ tapFx(); $("#rules-overlay").hidden = false; });
$("#btn-rules-close").addEventListener("click", ()=>{ tapFx(); $("#rules-overlay").hidden = true; });

function maybeRejoin(){
  try {
    const s = JSON.parse(sessionStorage.getItem("imperium_session") || "null");
    if (s && s.pin && !document.getElementById("btn-rejoin")){
      const b = document.createElement("button");
      b.className = "btn btn-gold"; b.id = "btn-rejoin"; b.textContent = "↩ Návrat do hry (PIN " + s.pin + ")";
      b.addEventListener("click", async ()=>{ tapFx(); setSession(s.online ? onlineBackend() : localBackend(), s.pin); show("lobby"); await refresh(); });
      document.querySelector(".menu-grid").appendChild(b);
    }
  } catch(e){}
}

// ---------- vytvořit / připojit / sólo ----------
async function enterRoom(b, result, errEl){
  if (!result || result.error){ if (errEl) errEl.textContent = (result && result.message) || "Nepodařilo se vstoupit do místnosti."; AudioFX.wrong(); return false; }
  setSession(b, result.pin); AudioFX.confirm(); show("lobby"); await refresh(); return true;
}
$("#btn-create").addEventListener("click", async ()=>{
  tapFx(); const err = $("#create-err"); err.textContent = "";
  const settings = { players: +$("#sel-players").value, mode: $("#sel-mode").value, rounds: +$("#sel-rounds").value, answerSeconds: +$("#sel-time").value, abilities: true };
  const b = onlineBackend();
  const r = await b.createRoom({ name: myName(), character: profile.character, settings });
  if (r.error && (r.error === "server" || r.error === "network")){
    err.textContent = "Online server zatím není nasazený — hra se spustí v lokálním režimu na tomto zařízení (proti AI / dvě karty).";
    const lb = localBackend(); const lr = await lb.createRoom({ name: myName(), character: profile.character, settings });
    await enterRoom(lb, lr, err); return;
  }
  await enterRoom(b, r, err);
});
$("#btn-join").addEventListener("click", async ()=>{
  tapFx(); const err = $("#join-err"); err.textContent = "";
  const p = $("#inp-pin").value.replace(/\D/g,"");
  if (p.length !== 6){ err.textContent = "PIN musí mít 6 číslic."; AudioFX.wrong(); return; }
  const b = onlineBackend();
  const r = await b.joinRoom({ pin: p, name: myName(), character: profile.character });
  if (r.error && r.error === "server"){ err.textContent = "Online server zatím není nasazený (místnost nelze ověřit)."; AudioFX.wrong(); return; }
  await enterRoom(b, r, err);
});
$("#btn-solo").addEventListener("click", async ()=>{
  tapFx();
  const settings = { players: 3, mode: "classic", rounds: 6, answerSeconds: 20, abilities: true };
  const b = localBackend();
  const r = await b.createRoom({ name: myName(), character: profile.character, settings });
  if (r.error){ alert(r.message || "Chyba"); return; }
  setSession(b, r.pin);
  await b.addBot({ pin: r.pin }); await b.addBot({ pin: r.pin });
  await b.lobbyAction({ pin: r.pin, ready: true });
  const s = await b.startGame({ pin: r.pin });
  if (s.error){ alert(s.message || "Hru nelze spustit."); return; }
  AudioFX.fanfare(); show("game"); await refresh();
});

// ---------- lobby ----------
$("#btn-leave").addEventListener("click", ()=>{ tapFx(); clearSession(); hideOverlays(); show("menu"); });
$("#btn-addbot").addEventListener("click", async ()=>{ tapFx(); const r = await backend.addBot({ pin }); if (r.error) $("#lobby-err").textContent = r.message || "AI nelze přidat."; await refresh(); });
$("#btn-ready").addEventListener("click", async ()=>{
  tapFx();
  const me = lastState && lastState.players.find(p=>p.id===lastState.myPlayerId);
  const r = await backend.lobbyAction({ pin, ready: !(me && me.ready) });
  if (r.error) $("#lobby-err").textContent = r.message || "Chyba."; await refresh();
});
$("#btn-start").addEventListener("click", async ()=>{
  tapFx(); const r = await backend.startGame({ pin });
  if (r.error){ $("#lobby-err").textContent = r.message || "Hru nelze spustit."; AudioFX.wrong(); return; }
  AudioFX.fanfare(); vibrate([40,60,40]); await refresh();
});
function renderLobby(st){
  $("#lobby-pin").textContent = st.pin;
  const th = $("#thrones"); th.innerHTML = "";
  const max = (st.settings && st.settings.players) || 6;
  for (let i = 0; i < Math.max(max, st.players.length); i++){
    const p = st.players[i];
    const d = document.createElement("div");
    if (!p){ d.className = "throne empty"; d.innerHTML = `<div class="crown-seat">👑</div><div class="nm">Volný trůn</div><div class="st">čeká na hráče…</div>`; }
    else {
      d.className = "throne" + (p.ready ? " ready" : "");
      d.innerHTML = `<svg viewBox="0 0 100 100"><use href="#char-${p.character}"/></svg><div class="nm">${esc(p.name)}${p.id===st.myPlayerId?" (ty)":""}</div><div class="st">${p.isAI?"🤖 AI soupeř":(p.ready?"✓ Připraven":"⏳ Čeká…")}</div>`;
    }
    th.appendChild(d);
  }
  const me = st.players.find(p=>p.id===st.myPlayerId);
  $("#btn-ready").textContent = me && me.ready ? "✓ Připraven (zrušit)" : "✓ Jsem připraven";
  $("#btn-start").style.display = st.isHost ? "" : "none";
  $("#btn-addbot").style.display = st.isHost ? "" : "none";
}

// ---------- mapa Česka: silueta + organické buňky ----------
const CZ = [[3,30],[8,22],[15,17],[22,13],[31,12],[38,7],[46,8],[53,4],[60,7],[68,6],[75,9],[82,7],[89,11],[95,16],[97,22],[93,27],[96,33],[92,40],[94,47],[89,52],[90,59],[84,61],[78,57],[74,62],[66,60],[60,63],[52,60],[45,63],[38,60],[31,62],[24,58],[18,60],[12,55],[6,52],[3,45],[6,38],[2,34]];
function pointInPoly(x, y, poly){ let inside = false; for (let i=0, j=poly.length-1; i<poly.length; j=i++){ const [xi,yi]=poly[i], [xj,yj]=poly[j]; if (((yi>y)!==(yj>y)) && (x < (xj-xi)*(y-yi)/(yj-yi)+xi)) inside = !inside; } return inside; }
function clipHalf(poly, a, b){
  // ponechá body, které nejsou dál od a než od b (Voronoiova hrana)
  const out = [];
  for (let i=0; i<poly.length; i++){
    const p = poly[i], q = poly[(i+1)%poly.length];
    const dp = (p[0]-a[0])**2 + (p[1]-a[1])**2 - ((p[0]-b[0])**2 + (p[1]-b[1])**2);
    const dq = (q[0]-a[0])**2 + (q[1]-a[1])**2 - ((q[0]-b[0])**2 + (q[1]-b[1])**2);
    if (dp <= 0) out.push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)){
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0]-p[0])*t, p[1] + (q[1]-p[1])*t]);
    }
  }
  return out;
}
function voronoiCells(pts){
  return pts.map((p,i)=>{
    let cell = CZ.map(pt=>[pt[0], pt[1]]);
    pts.forEach((q,j)=>{ if (i!==j) cell = clipHalf(cell, p, q); });
    return cell;
  });
}
const NEUTRAL_SHADES = ["#8fbf6d","#7fb45f","#a3c97a","#6fa856","#97c06e","#86b763"];
function terrPoints(st){
  return st.territories.map(t=>{
    let x = t.x, y = t.y * 0.64 + 2;
    if (!pointInPoly(x, y, CZ)){ x = x + (50-x)*0.55; y = y + (32-y)*0.55; }
    return [x, y];
  });
}
function playerById(st, id){ return st.players.find(p=>p.id===id); }
function renderMap(st, opts){
  const pts = terrPoints(st);
  const cells = voronoiCells(pts);
  const owners = {}; st.players.forEach(p=> owners[p.id] = p);
  let s = `<svg viewBox="0 0 100 66" preserveAspectRatio="xMidYMid meet">
  <defs>
    <filter id="wc"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="0.55"/></filter>
    <clipPath id="czclip"><polygon points="${CZ.map(p=>p.join(",")).join(" ")}"/></clipPath>
  </defs>
  <rect width="100" height="66" fill="#22355c"/>
  <path d="M0 50 Q30 42 55 48 T100 44 V66 H0 Z" fill="#1a2c4e"/>
  <g clip-path="url(#czclip)">
    <rect width="100" height="66" fill="#79a95c"/>
    <path d="M-2 44 Q18 34 30 40 T58 30 Q76 24 102 30" stroke="#5aa7d6" stroke-width="2.6" fill="none" opacity=".85"/>
    <path d="M20 -2 Q26 18 20 34 Q16 48 24 68" stroke="#5aa7d6" stroke-width="1.7" fill="none" opacity=".7"/>
    <path d="M64 -2 Q60 16 68 30 Q74 44 70 68" stroke="#5aa7d6" stroke-width="1.4" fill="none" opacity=".6"/>
    ${cells.map((cell,i)=>{
      const t = st.territories[i];
      const owner = t.owner ? owners[t.owner] : null;
      const fill = owner ? owner.color || playerColor(st, t.owner) : NEUTRAL_SHADES[i % NEUTRAL_SHADES.length];
      const cls = ["terr", opts.pickable && opts.pickable.includes(t.id) ? "pickable" : "", opts.targetable && opts.targetable.includes(t.id) ? "targetable" : ""].join(" ");
      return `<polygon class="${cls}" data-tid="${t.id}" points="${cell.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ")}" fill="${fill}" fill-opacity="${owner?0.88:0.92}" stroke="#8a5f08" stroke-width="1.05"/>`;
    }).join("")}
    ${cells.map((cell,i)=>`<polygon points="${cell.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ")}" fill="none" stroke="#ffe9a8" stroke-width="0.42" opacity=".9" pointer-events="none"/>`).join("")}
  </g>`;
  // kreslené prvky území
  st.territories.forEach((t,i)=>{
    const [x,y] = pts[i];
    const art = t.type === "castle" ? "art-castle" : t.kind === "castle" ? "art-castle" : t.kind === "town" ? "art-town" : t.kind === "village" ? (i%3===0 ? "art-mill" : "art-village") : t.kind === "mountain" ? "art-mountain" : "art-forest";
    const size = t.type === "castle" ? 12.5 : 8.6;
    s += `<g transform="translate(${(x-size/2).toFixed(1)},${(y-size*0.92).toFixed(1)}) scale(${(size/100).toFixed(3)})" pointer-events="none"><use href="#${art}"/></g>`;
    if (t.owner){
      const col = playerColor(st, t.owner);
      s += `<g transform="translate(${(x+size*0.30).toFixed(1)},${(y-size*0.98).toFixed(1)})" pointer-events="none"><rect x="0" y="0" width="0.5" height="5.4" fill="#4a3410"/><path class="flagwave" d="M0.5 0.3 q3.4-1.2 6 0 q-2.8 1.6-6 1.4 Z" fill="${col}" stroke="#3a2a08" stroke-width="0.22"/></g>`;
    }
    const val = Engine.valueOf(t);
    s += `<g pointer-events="none"><rect x="${(x-4.6).toFixed(1)}" y="${(y+1.1).toFixed(1)}" width="9.2" height="3.6" rx="1.8" fill="#fdf3d0" stroke="#8a5f08" stroke-width="0.3"/><text x="${x}" y="${(y+3.9).toFixed(1)}" text-anchor="middle" font-size="2.9" font-weight="800" fill="#6d4a08">${val}</text></g>`;
    if (t.type === "castle"){
      for (let li = 0; li < 3; li++){
        const sx = x - 3.4 + li * 3.4, sy = y - size * 0.98 - 4.6;
        s += `<path d="M${sx} ${sy} h3 v2.6 q0 2-1.5 2.8 q-1.5-.8-1.5-2.8 Z" fill="${li < t.castleLevel ? "#f3c34c" : "#5a5148"}" stroke="#6d4a08" stroke-width="0.28" pointer-events="none"/>`;
      }
    }
  });
  // mraky a ptáci nad mapou
  s += `<g class="cloud" style="animation-duration:64s" opacity=".8"><ellipse cx="6" cy="6" rx="7" ry="2.2" fill="#fff"/><ellipse cx="11" cy="4.8" rx="5" ry="1.9" fill="#fff"/></g>
        <g class="cloud" style="animation-duration:88s; animation-delay:-40s" opacity=".65"><ellipse cx="4" cy="11" rx="6" ry="1.9" fill="#fff"/><ellipse cx="8.6" cy="10" rx="4" ry="1.6" fill="#fff"/></g>
        <g class="bird" style="animation-duration:23s"><path d="M0 9 q1.6-1.6 3.2 0 q1.6-1.6 3.2 0" stroke="#22354f" stroke-width=".5" fill="none"/></g>`;
  // kompas
  s += `<g transform="translate(93.4,57.6)" opacity=".92"><circle r="4.6" fill="#fdf3d0" stroke="#8a5f08" stroke-width=".5"/><path d="M0-4 L1.1 0 L0 4 L-1.1 0Z" fill="#c8102e"/><path d="M-4 0 L0 1.1 L4 0 L0-1.1Z" fill="#8a5f08"/><text y="-5.6" text-anchor="middle" font-size="2.6" font-weight="800" fill="#fdf3d0">S</text></g>`;
  s += `</svg>`;
  return s;
}
function playerColor(st, pid){ const p = playerById(st, pid); return p ? (p.color || Engine.COLORS[st.players.indexOf(p)] || "#888") : "#888"; }

// ---------- herní obrazovka ----------
let selectedTerr = null, questionTimer = null, questionDeadline = 0, currentQKey = null;
function hideOverlays(){ $("#duel-overlay").hidden = true; $("#finale-overlay").hidden = true; stopTimer(); }
function stopTimer(){ if (questionTimer){ clearInterval(questionTimer); questionTimer = null; } }
async function refresh(){
  if (!backend || !pin) return;
  const st = await backend.getState({ pin });
  if (!st || st.error){ return; }
  lastState = st;
  if (st.status === "lobby"){ show("lobby"); renderLobby(st); return; }
  if (st.state){ show("game"); renderGame(st); }
}
function renderGame(st){
  const S = st.state;
  // horní lišta hráčů
  const turn = Engine.currentTurnPlayer(S);
  $("#game-top").innerHTML = S.players.map(p=>{
    const dead = p.eliminated ? " dead" : "";
    const isTurn = S.phase === "battle" && turn && turn.id === p.id ? " turn" : "";
    return `<div class="player-chip${dead}${isTurn}" style="border-color:${playerColor(S,p.id)}"><svg viewBox="0 0 100 100"><use href="#char-${p.character}"/></svg>${esc(p.name)} <span class="sc">${S.scores[p.id] || 0} b</span></div>`;
  }).join("");
  // akce podle fáze
  const opts = { pickable: [], targetable: [] };
  let phaseHtml = "", bottomHtml = "";
  const me = st.myPlayerId;
  if (S.phase === "division"){
    phaseHtml = `<h3>🗺 Rozdělování království</h3><div class="phase-text">Všichni odpovídají na odhadovou otázku. Podle přesnosti si pak budete vybírat území.</div>`;
    openEstimateOverlay(st, "division");
  } else if (S.phase === "division_pick"){
    const picker = Engine.currentPicker(S);
    const res = (S.division.results || []).map((r,i)=> `${i+1}. ${esc(playerById(S,r.pid).name)} (odchylka ${Math.round(r.diff * 10) / 10})`).join("<br>");
    phaseHtml = `<h3>🗺 Rozdělování území</h3><div class="phase-text">${!picker ? "Rozdělování končí…" : picker === me ? "<b>Vyber si území!</b> Svítící území jsou tvoje možnosti." : "Území si vybírá <b>" + esc(playerById(S,picker).name) + "</b>…"}</div><div class="log">${res}</div>`;
    if (picker && picker === me) opts.pickable = Engine.pickableTerritories(S, me).map(t=>t.id);
    hideDuel();
  } else if (S.phase === "battle"){
    const isMe = turn && turn.id === me;
    phaseHtml = `<h3>⚔ Dobývání — kolo ${S.round}/${S.totalRounds}</h3><div class="phase-text">${isMe ? "<b>Jsi na tahu!</b> Klepni na svítící nepřátelské území a zaútoč." : "Na tahu je <b>" + esc(turn.name) + "</b>."}</div>`;
    if (isMe) opts.targetable = Engine.attackableTargets(S, me).map(t=>t.id);
    hideDuel();
  } else if (S.phase === "duel"){
    phaseHtml = `<h3>⚔ Souboj!</h3><div class="phase-text">${esc(playerById(S,S.duel.attacker).name)} útočí na ${esc(terrName(S,S.duel.territoryId))}.</div>`;
    openDuelOverlay(st);
  } else if (S.phase === "duel_result"){
    phaseHtml = `<h3>⚔ Souboj rozhodnut</h3><div class="phase-text">${esc(S.duel.result.reason)}</div>`;
    openDuelResult(st);
  } else if (S.phase === "final"){
    phaseHtml = `<h3>👑 Závěrečný odhad</h3><div class="phase-text">Shoda na čele! Rozhodne poslední odhadová otázka.</div>`;
    openEstimateOverlay(st, "final");
  } else if (S.phase === "finished"){
    hideDuel(); openFinale(st); return;
  }
  phaseHtml += `<div class="log">${S.log.slice(-7).reverse().map(esc).join("<br>")}</div>`;
  $("#side-panel").innerHTML = phaseHtml;
  bottomHtml = `<button class="btn" id="btn-sound">${AudioFX.muted ? "🔇 Zvuk: vyp" : "🔊 Zvuk: zap"}</button>
    <button class="btn" id="btn-quit-game">Opustit hru</button>`;
  if (selectedTerr){
    const t = S.territories.find(x=>x.id===selectedTerr);
    if (t) bottomHtml = `<span class="phase-text" style="color:#ffe9a8">${esc(t.name)} — ${t.type==="castle" ? "hlavní hrad (" + t.castleLevel + "/3)" : t.type==="strategic" ? "strategické území" : "území"}, ${Engine.valueOf(t)} b${t.owner ? ", vládce: " + esc(playerById(S,t.owner).name) : ", neutrální"}</span>` + bottomHtml;
  }
  $("#game-bottom").innerHTML = bottomHtml;
  $("#btn-sound").addEventListener("click", ()=>{ AudioFX.muted = !AudioFX.muted; localStorage.setItem("imperium_muted", AudioFX.muted ? "1" : "0"); if (AudioFX.muted) AudioFX.musicStop(); else AudioFX.musicStart(); renderGame(st); });
  $("#btn-quit-game").addEventListener("click", ()=>{ tapFx(); clearSession(); hideOverlays(); show("menu"); });
  $("#map-wrap").innerHTML = renderMap(S, opts);
  document.querySelectorAll(".terr").forEach(el=>{
    el.addEventListener("click", async ()=>{
      tapFx(); selectedTerr = el.dataset.tid;
      if (opts.pickable.includes(selectedTerr)){
        const r = await backend.pickTerritory({ pin, territoryId: selectedTerr });
        if (r.error) flashMsg(r.message || "Toto území teď vybrat nejde."); else { AudioFX.flag(); vibrate(25); }
      } else if (opts.targetable.includes(selectedTerr)){
        AudioFX.drum(); vibrate([30,40,30]);
        const r = await backend.attack({ pin, territoryId: selectedTerr });
        if (r.error) flashMsg(r.message || "Útok teď nejde.");
      }
      await refresh();
    });
  });
}
function terrName(st, id){ const S = st.state || st; const t = S.territories.find(x=>x.id===id); return t ? t.name : ""; }
function flashMsg(m){ const sp = $("#side-panel"); if (sp) sp.insertAdjacentHTML("afterbegin", `<div class="err">${esc(m)}</div>`); }

// ---------- otázkové překryvy ----------
function timerRingHTML(sec){
  return `<div class="timer-ring"><svg width="56" height="56"><circle cx="28" cy="28" r="24" fill="#fdf3d0" stroke="#d8c491" stroke-width="5"/><circle id="timer-arc" cx="28" cy="28" r="24" fill="none" stroke="#c8102e" stroke-width="5" stroke-dasharray="151" stroke-dashoffset="0" stroke-linecap="round"/></svg><div class="timer-num" id="timer-num">${sec}</div></div>`;
}
function startTimer(seconds, onTimeout){
  stopTimer(); questionDeadline = Date.now() + seconds * 1000;
  const arc = document.getElementById("timer-arc"), num = document.getElementById("timer-num");
  questionTimer = setInterval(()=>{
    const left = Math.max(0, (questionDeadline - Date.now()) / 1000);
    if (num) num.textContent = Math.ceil(left);
    if (arc) arc.style.strokeDashoffset = String(151 * (1 - left / seconds));
    if (left <= 0){ stopTimer(); onTimeout(); }
  }, 120);
}
function fighterHTML(st, pid, side){
  const p = playerById(st.state, pid);
  return `<div class="duel-fighter ${side}" id="fighter-${side}"><svg viewBox="0 0 100 100"><use href="#char-${p.character}"/></svg><div class="nm" style="color:${playerColor(st.state,pid)}">${esc(p.name)}</div><div class="tiny" id="fighter-state-${side}"></div></div>`;
}
function openEstimateOverlay(st, kind){
  const S = st.state;
  const q = kind === "division" ? S.division.question : (S.finalDuel && S.finalDuel.question) || null;
  const qKey = kind + ":" + (q ? q.id : "wait");
  const overlay = $("#duel-overlay");
  if (kind === "final" && !q){ overlay.hidden = true; return; } // otázku uvidíš po odeslání soupeřů / server ji drží skrytou
  const mine = kind === "division" ? S.division.myAnswered : (S.finalDuel.tied.includes(st.myPlayerId) ? !!S.finalDuel.myAnswered : false);
  const inGame = kind === "division" ? true : S.finalDuel.tied.includes(st.myPlayerId);
  if (!overlay.hidden && currentQKey === qKey) { updateAnsweredLine(kind, st); return; }
  currentQKey = qKey; overlay.hidden = false;
  $("#duel-stage").innerHTML = `
    <div style="text-align:center"><span class="cat-badge">${kind === "division" ? "🗺 Rozdělování království" : "👑 Závěrečný odhad"} • ${esc(q.cat)}</span></div>
    <div class="question-text">${esc(q.q)}</div>
    <div style="display:flex; justify-content:center">${timerRingHTML(S.settings.answerSeconds)}</div>
    ${inGame && !mine ? `<div class="est-row"><input class="est-input" id="est-val" type="number" inputmode="decimal" placeholder="Tvůj odhad"><span style="font-weight:800">${esc(q.u || "")}</span><button class="btn btn-gold" id="est-send">Odeslat odhad</button></div>` : `<div class="duel-msg">${mine ? "✓ Odhad odeslán. Čeká se na ostatní…" : "Tato otázka rozhoduje mezi finalisty."}</div>`}
    <div class="duel-msg" id="est-line"></div>`;
  if (inGame && !mine){
    const send = async ()=>{
      const v = parseFloat(document.getElementById("est-val").value);
      if (isNaN(v)){ document.getElementById("est-line").textContent = "Nejdřív napiš číslo."; return; }
      stopTimer(); AudioFX.confirm(); vibrate(20);
      const r = await backend.submitAnswer({ pin, value: v });
      if (r.error) document.getElementById("est-line").textContent = r.message || "Odeslání se nezdařilo.";
      currentQKey = null; await refresh();
    };
    document.getElementById("est-send").addEventListener("click", send);
    startTimer(S.settings.answerSeconds, async ()=>{ const inp = document.getElementById("est-val"); if (inp && document.getElementById("est-send")){ inp.value = "0"; send(); } });
  }
  updateAnsweredLine(kind, st);
}
function updateAnsweredLine(kind, st){
  const el = document.getElementById("est-line"); if (!el) return;
  if (kind === "division") el.textContent = `Odpovědělo ${st.state.division.answeredCount} z ${st.state.players.filter(p=>!p.eliminated).length} hráčů`;
}
function openDuelOverlay(st){
  const S = st.state, d = S.duel;
  const isMc = d.stage === "mc";
  const q = isMc ? d.question : d.estQuestion;
  if (!q){ return; } // rozstřel: otázka se připravuje
  const qKey = "duel:" + d.territoryId + ":" + d.stage + ":" + q.id;
  const overlay = $("#duel-overlay");
  const iAmIn = st.myPlayerId === d.attacker || st.myPlayerId === d.defender;
  const myAnswered = st.myPlayerId === d.attacker ? d.answered.attacker : d.answered.defender;
  if (!overlay.hidden && currentQKey === qKey){ updateDuelStates(st); return; }
  currentQKey = qKey; overlay.hidden = false;
  const abilities = "";
  $("#duel-stage").innerHTML = `
    <div class="duel-head">${fighterHTML(st, d.attacker, "left")}<div class="vs-medal">VS</div>${fighterHTML(st, d.defender, "right")}</div>
    <div style="text-align:center; margin-top:2px"><span class="cat-badge">${isMc ? "⚔ Souboj o území " + esc(terrName(st, d.territoryId)) : "🎯 Rozhodující odhadová otázka"} • ${esc(q.cat)}</span></div>
    <div class="question-text">${esc(q.q)}</div>
    <div style="display:flex; justify-content:center">${timerRingHTML(S.settings.answerSeconds)}</div>
    ${isMc ? `<div class="answers">${q.o.map((o,i)=>`<button class="answer-btn" data-ans="${i}">${esc(o)}</button>`).join("")}</div>`
           : (iAmIn && !myAnswered ? `<div class="est-row"><input class="est-input" id="est-val" type="number" inputmode="decimal" placeholder="Tvůj odhad"><span style="font-weight:800">${esc(q.u || "")}</span><button class="btn btn-gold" id="est-send">Odeslat odhad</button></div>` : `<div class="duel-msg">Rozhoduje přesnost odhadu…</div>`)}
    ${abilities}
    <div class="duel-msg" id="duel-line">${iAmIn ? (myAnswered ? "✓ Odpověď odeslána. Čeká se na soupeře…" : "") : "Souboj sleduješ jako divák."}</div>`;
  AudioFX.drum();
  updateDuelStates(st);
  if (iAmIn && !myAnswered){
    if (isMc){
      document.querySelectorAll(".answer-btn").forEach(b=> b.addEventListener("click", async ()=>{
        stopTimer(); AudioFX.confirm(); vibrate(20);
        document.querySelectorAll(".answer-btn").forEach(x=>x.classList.toggle("sel", x===b));
        const r = await backend.submitAnswer({ pin, chosen: +b.dataset.ans });
        if (r.error) document.getElementById("duel-line").textContent = r.message || "Odeslání se nezdařilo.";
        await refresh();
      }));
      startTimer(S.settings.answerSeconds, async ()=>{ await backend.submitAnswer({ pin, chosen: -1 }); await refresh(); });
    } else {
      const send = async ()=>{
        const v = parseFloat(document.getElementById("est-val").value);
        if (isNaN(v)){ document.getElementById("duel-line").textContent = "Nejdřív napiš číslo."; return; }
        stopTimer(); AudioFX.confirm();
        const r = await backend.submitAnswer({ pin, value: v });
        if (r.error) document.getElementById("duel-line").textContent = r.message || "Odeslání se nezdařilo.";
        await refresh();
      };
      document.getElementById("est-send").addEventListener("click", send);
      startTimer(S.settings.answerSeconds, async ()=>{ await backend.submitAnswer({ pin, value: -1 }); await refresh(); });
    }
  }
}
function updateDuelStates(st){
  const d = st.state.duel; if (!d) return;
  const a = document.getElementById("fighter-state-left"), b = document.getElementById("fighter-state-right");
  if (a) a.textContent = d.answered.attacker ? "✓ odpověděl" : "🤔 přemýšlí…";
  if (b) b.textContent = d.answered.defender ? "✓ odpověděl" : "🤔 přemýšlí…";
}
function openDuelResult(st){
  const S = st.state, d = S.duel;
  const qKey = "result:" + d.territoryId + ":" + (d.result ? d.result.reason : "");
  const overlay = $("#duel-overlay");
  if (!overlay.hidden && currentQKey === qKey) return;
  currentQKey = qKey; overlay.hidden = false; stopTimer();
  const winnerId = d.result.attackerWon ? d.attacker : d.defender;
  const iWon = winnerId === st.myPlayerId;
  if (playerById(S, winnerId)) { if (iWon) { AudioFX.correct(); AudioFX.flag(); } else if (st.myPlayerId === d.attacker || st.myPlayerId === d.defender) AudioFX.wrong(); else AudioFX.coin(); }
  vibrate(iWon ? [30,50,30] : 40);
  const canContinue = st.isHost || st.myPlayerId === d.attacker;
  $("#duel-stage").innerHTML = `
    <div class="duel-head">
      <div class="duel-fighter left ${d.result.attackerWon ? "happy" : "sad"}"><svg viewBox="0 0 100 100"><use href="#char-${playerById(S,d.attacker).character}"/></svg><div class="nm">${esc(playerById(S,d.attacker).name)}</div></div>
      <div class="vs-medal">${d.result.attackerWon ? "🏆" : "🛡"}</div>
      <div class="duel-fighter right ${!d.result.attackerWon ? "happy" : "sad"}"><svg viewBox="0 0 100 100"><use href="#char-${playerById(S,d.defender).character}"/></svg><div class="nm">${esc(playerById(S,d.defender).name)}</div></div>
    </div>
    <div class="question-text" style="font-size:clamp(17px,3vw,23px)">${esc(d.result.reason)}</div>
    ${d.stage === "mc" || d.question ? `<div class="explain">Otázka: ${esc(d.question.q)}<br>Správná odpověď: <b>${esc(d.question.o[d.question.c])}</b>${d.question.x ? " — " + esc(d.question.x) : ""}</div>` : ""}
    <div class="row-btns">${canContinue ? `<button class="btn btn-gold" id="btn-next-turn">Pokračovat ▶</button>` : `<span class="phase-text">Čeká se, až hostitel pokračuje…</span>`}</div>`;
  const btn = document.getElementById("btn-next-turn");
  if (btn) btn.addEventListener("click", async ()=>{ tapFx(); currentQKey = null; hideDuel(); await backend.nextTurn({ pin }); await refresh(); });
}
function hideDuel(){ $("#duel-overlay").hidden = true; currentQKey = null; stopTimer(); }

// ---------- finále ----------
let finaleAnim = null;
function openFinale(st){
  const S = st.state;
  const overlay = $("#finale-overlay");
  if (!overlay.hidden) return;
  overlay.hidden = false; AudioFX.fanfare(); AudioFX.musicStop(); vibrate([60,80,60,80,120]);
  const winner = playerById(S, S.winner);
  const rows = [...S.players].sort((a,b)=> (S.scores[b.id]||0) - (S.scores[a.id]||0)).map((p,i)=>
    `<tr><td>${i+1}.</td><td>${esc(p.name)}${p.eliminated ? " (divák)" : ""}</td><td><b>${S.scores[p.id] || 0} b</b></td><td>${Engine.ownedBy(S, p.id).length} území</td></tr>`).join("");
  $("#finale-card").innerHTML = `
    <div style="font-size:34px">👑</div>
    <svg class="winner-art" viewBox="0 0 100 100"><use href="#char-${winner.character}"/></svg>
    <h2 class="gold-title">${esc(winner.name)}</h2>
    <p class="phase-text">je korunován(a) vládcem IMPERIA!</p>
    <table class="finale-table"><tr><th>#</th><th>Hráč</th><th>Skóre</th><th>Území</th></tr>${rows}</table>
    <div class="row-btns">
      ${st.isHost ? `<button class="btn btn-gold" id="btn-rematch">⚔ Okamžitá odveta</button>` : ""}
      <button class="btn btn-blue" id="btn-finale-menu">Hlavní menu</button>
    </div>`;
  const rem = document.getElementById("btn-rematch");
  if (rem) rem.addEventListener("click", async ()=>{ tapFx(); await backend.rematch({ pin }); overlay.hidden = true; show("lobby"); await refresh(); });
  document.getElementById("btn-finale-menu").addEventListener("click", ()=>{ tapFx(); overlay.hidden = true; clearSession(); hideOverlays(); show("menu"); });
  startFinaleFx();
}
function startFinaleFx(){
  const cv = document.getElementById("finale-canvas"), ctx = cv.getContext("2d");
  cv.width = innerWidth; cv.height = innerHeight;
  const parts = [];
  const colors = ["#f3c34c","#c8102e","#1450a0","#1d8a4e","#ffe9a8","#7a3fa0"];
  for (let i=0;i<130;i++) parts.push({ x: Math.random()*cv.width, y: -20 - Math.random()*cv.height*.5, w: 5+Math.random()*5, h: 8+Math.random()*7, vy: 1.4+Math.random()*2.2, vx: -0.6+Math.random()*1.2, r: Math.random()*Math.PI, vr: -0.1+Math.random()*.2, c: colors[i%colors.length], fire: false });
  let rockets = 0;
  cancelAnimationFrame(finaleAnim);
  const t0 = performance.now();
  (function frame(t){
    ctx.clearRect(0,0,cv.width,cv.height);
    parts.forEach(p=>{ p.y += p.vy; p.x += p.vx + Math.sin(p.y/30)*.5; p.r += p.vr; if (p.y > cv.height + 20){ p.y = -20; p.x = Math.random()*cv.width; }
      ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.w/2,-p.h/2,p.w,p.h); ctx.restore(); });
    if (t - t0 < 5000 && Math.random() < .05 && rockets < 14){
      rockets++;
      const fx = Math.random()*cv.width, fy = 60 + Math.random()*cv.height*.35, fc = colors[rockets%colors.length];
      for (let i=0;i<26;i++){ const a = i/26*Math.PI*2; parts.push({ x: fx, y: fy, w: 3.4, h: 3.4, vy: Math.sin(a)*2.4, vx: Math.cos(a)*2.4, r: a, vr: 0, c: fc, fire: true }); }
    }
    for (let i=parts.length-1;i>=0;i--){ if (parts[i].fire){ parts[i].vy += .03; parts[i].x += parts[i].vx; parts[i].y += parts[i].vy; } }
    if (!document.getElementById("finale-overlay").hidden && t - t0 < 12000) finaleAnim = requestAnimationFrame(frame);
    else ctx.clearRect(0,0,cv.width,cv.height);
  })(t0);
}

function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c])); }
profile.name && (nameInp.value = profile.name);
})();

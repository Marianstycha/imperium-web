// IMPERIUM — klient: obrazovky, malovaná mapa Česka, game feel (zvuky, haptika, animace).
(function(){
"use strict";
const $ = s=>document.querySelector(s);
const Q = window.IMPERIUM_QUESTIONS, Engine = window.ImperiumEngine;
const CHARS = [ ["kral","Král"],["kralovna","Královna"],["rytir","Rytíř"],["princezna","Princezna"],["carodej","Čaroděj"],["viking","Viking"],["pirat","Pirát"],["cisar","Císař"] ];
const CHNAME = Object.fromEntries(CHARS);
function icon(n, cls){ return `<svg class="ic ${cls || ""}" aria-hidden="true"><use href="#i-${n}"/></svg>`; }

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
let lastLobbySig = ""; // podpis stavu lobby — překreslovat jen při změně, jinak trůny při každém pollu problikávají
function localBackend(){ return new window.ImperiumBackend.LocalBackend(Q); }
function onlineBackend(){ return new window.ImperiumBackend.SupabaseBackend(window.IMPERIUM_CONFIG); }
function setSession(b, p){
  backend = b; pin = p;
  if (p){ sessionStorage.setItem("imperium_session", JSON.stringify({ pin: p, online: !!b.online })); window.ImperiumBackend.saveResume(p, !!b.online); }
  clearInterval(pollTimer);
  if (p) pollTimer = setInterval(refresh, b.online ? 1500 : 700);
}
function clearSession(){ clearInterval(pollTimer); backend = null; pin = null; lastState = null; sessionStorage.removeItem("imperium_session"); window.ImperiumBackend.clearResume(); const rb = document.getElementById("btn-rejoin"); if (rb) rb.remove(); }

// ---------- obrazovky ----------
function show(id){
  document.querySelectorAll(".screen").forEach(s=>s.classList.remove("active"));
  $("#screen-" + id).classList.add("active");
}
document.querySelectorAll("[data-nav]").forEach(b=> b.addEventListener("click", ()=>{ tapFx(); show(b.dataset.nav); }));

// ---------- ilustrovaná scéna (menu / úvod) ----------
function sceneSVG(){
  return `<svg viewBox="0 0 200 100" preserveAspectRatio="xMidYMid slice">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1c33"/><stop offset=".45" stop-color="#2c4f7c"/><stop offset=".78" stop-color="#c97a35"/><stop offset="1" stop-color="#f0c078"/></linearGradient>
  <linearGradient id="grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a7d46"/><stop offset="1" stop-color="#1f4423"/></linearGradient>
  <radialGradient id="sunglow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#fff3c4" stop-opacity=".95"/><stop offset=".4" stop-color="#ffe9a8" stop-opacity=".45"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></radialGradient></defs>
  <rect width="200" height="100" fill="url(#sky)"/>
  <circle cx="170" cy="17" r="26" fill="url(#sunglow)"/>
  <circle cx="170" cy="17" r="9.5" fill="#ffedb5" stroke="#f3c34c" stroke-width="2"/>
  <g class="cloud" style="animation-duration:52s"><ellipse cx="30" cy="13" rx="14" ry="4.5" fill="#fff" opacity=".94"/><ellipse cx="42" cy="10" rx="10" ry="4" fill="#fff" opacity=".92"/></g>
  <g class="cloud" style="animation-duration:74s; animation-delay:-30s"><ellipse cx="118" cy="8" rx="11" ry="3.6" fill="#fff" opacity=".87"/><ellipse cx="128" cy="6" rx="8" ry="3" fill="#fff" opacity=".82"/></g>
  <g class="bird" style="animation-duration:19s"><path d="M0 20 q3-3 6 0 q3-3 6 0" stroke="#33455e" stroke-width="1.1" fill="none"/></g>
  <g class="bird" style="animation-duration:26s; animation-delay:-9s"><path d="M0 27 q2.4-2.4 5 0 q2.6-2.4 5 0" stroke="#33455e" stroke-width="1" fill="none"/></g>
  <path d="M0 58 L34 32 L58 50 L82 26 L110 52 L136 34 L166 54 L200 40 V100 H0 Z" fill="#42536a"/>
  <path d="M0 58 L34 32 L58 50 L82 26 L110 52 L136 34 L166 54 L200 40 V64 L0 70 Z" fill="rgba(0,0,0,.13)"/>
  <path d="M76 38 L82 26 L89 39 L84 44 L79 41 L74 44 Z" fill="#fff"/><path d="M28 40 L34 32 L40 41 L36 45 L31 42 Z" fill="#fff"/>
  <path d="M0 66 L44 48 L84 64 L124 50 L200 64 V100 H0 Z" fill="url(#grass)"/>
  <path d="M0 78 L60 66 L110 80 L200 70 V100 H0 Z" fill="#2c5a30"/>
  <path d="M96 100 L118 74 L150 66 L138 100 Z" fill="#79b657" opacity=".8"/>
  <path d="M8 100 L30 80 L58 74 L44 100 Z" fill="#a9c46a" opacity=".75"/>
  <g transform="translate(112,-2) scale(0.78)"><use href="#art-castle"/></g>
  <g transform="translate(8,44) scale(0.42)"><use href="#art-knight"/></g>
  <g transform="translate(196,46) scale(-0.42,0.42)"><use href="#art-knight"/></g>
  <g transform="translate(14,54) scale(0.34)"><use href="#art-town"/></g>
  <g transform="translate(158,60) scale(0.3)"><use href="#art-village"/></g>
  <g transform="translate(52,64) scale(0.3)"><use href="#art-forest"/></g>
  <g transform="translate(88,72) scale(0.27)"><use href="#art-mill"/></g>
  <path d="M58 100 q10-16 26-20 q18-4 26-14" stroke="#5aa7d6" stroke-width="3.6" fill="none" opacity=".85" stroke-linecap="round"/>
  <path d="M58 100 q10-16 26-20 q18-4 26-14" stroke="#bfe2f7" stroke-width="1.2" fill="none" opacity=".7" stroke-linecap="round"/>
  <path d="M18 100 q30-8 44-22 q10-10 22-14" stroke="#e0c07c" stroke-width="2.8" fill="none" stroke-dasharray="4 3" opacity=".8"/>
  ${[6,26,46,148,184].map((x,i)=>`<g transform="translate(${x},${64+(i%3)*7}) scale(0.19)"><use href="#art-pine"/></g>`).join("")}
  ${[70,132,168].map((x,i)=>`<g transform="translate(${x},${70+(i%2)*8}) scale(0.16)"><use href="#art-tree"/></g>`).join("")}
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
    if (document.getElementById("btn-rejoin")) return;
    // 1) stejná karta po obnovení stránky: relace v sessionStorage (token sedí)
    const s = JSON.parse(sessionStorage.getItem("imperium_session") || "null");
    // 2) nová karta / restart prohlížeče: záznam v localStorage — token se
    //    převezme až vědomým kliknutím, aby se dvě karty neslily do 1 hráče
    const res = window.ImperiumBackend.resumeInfo();
    const cand = (s && s.pin) ? { pin: s.pin, online: s.online, adopt: false }
               : (res && res.pin) ? { pin: res.pin, online: res.online, adopt: true } : null;
    if (!cand) return;
    const b = document.createElement("button");
    b.className = "btn btn-gold"; b.id = "btn-rejoin";
    b.innerHTML = icon("back") + " Návrat do hry (PIN " + cand.pin + ")";
    b.addEventListener("click", async ()=>{ tapFx(); if (cand.adopt) window.ImperiumBackend.adoptResumeToken(); setSession(cand.online ? onlineBackend() : localBackend(), cand.pin); show("lobby"); await refresh(); });
    document.querySelector(".menu-grid").appendChild(b);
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
$("#btn-panel-toggle").addEventListener("click", ()=>{
  const sp = $("#side-panel"); const open = sp.classList.toggle("open");
  $("#btn-panel-toggle").innerHTML = open ? "✕ Skrýt záznam" : icon("scroll") + " Záznam hry";
  tapFx();
});
function renderLobby(st){
  $("#lobby-pin").textContent = st.pin;
  const th = $("#thrones"); th.innerHTML = "";
  const max = (st.settings && st.settings.players) || 6;
  for (let i = 0; i < Math.max(max, st.players.length); i++){
    const p = st.players[i];
    const d = document.createElement("div");
    if (!p){ d.className = "throne empty"; d.innerHTML = `<div class="crown-seat">${icon("crown")}</div><div class="nm">Volný trůn</div><div class="st">čeká na hráče…</div>`; }
    else {
      d.className = "throne" + (p.ready ? " ready" : "");
      d.innerHTML = `<svg viewBox="0 0 100 100"><use href="#char-${p.character}"/></svg><div class="nm">${esc(p.name)}${p.id===st.myPlayerId?" (ty)":""}</div><div class="st">${p.isAI?icon("bot")+" AI soupeř":(p.ready?"✓ Připraven":icon("hourglass")+" Čeká…")}</div>`;
    }
    th.appendChild(d);
  }
  const me = st.players.find(p=>p.id===st.myPlayerId);
  $("#btn-ready").textContent = me && me.ready ? "✓ Připraven (zrušit)" : "✓ Jsem připraven";
  $("#btn-start").style.display = st.isHost ? "" : "none";
  $("#btn-addbot").style.display = st.isHost ? "" : "none";
}

// ---------- mapa Česka v3: malovaná, přes celou obrazovku, velká území ----------
const CZ = [[3,30],[8,22],[15,17],[22,13],[31,12],[38,7],[46,8],[53,4],[60,7],[68,6],[75,9],[82,7],[89,11],[95,16],[97,22],[93,27],[96,33],[92,40],[94,47],[89,52],[90,59],[84,61],[78,57],[74,62],[66,60],[60,63],[52,60],[45,63],[38,60],[31,62],[24,58],[18,60],[12,55],[6,52],[3,45],[6,38],[2,34]];
function pointInPoly(x, y, poly){ let inside = false; for (let i=0, j=poly.length-1; i<poly.length; j=i++){ const [xi,yi]=poly[i], [xj,yj]=poly[j]; if (((yi>y)!==(yj>y)) && (x < (xj-xi)*(y-yi)/(yj-yi)+xi)) inside = !inside; } return inside; }
function clipHalf(poly, a, b){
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
function voronoiCells(pts, poly){
  return pts.map((p,i)=>{
    let cell = poly.map(pt=>[pt[0], pt[1]]);
    pts.forEach((q,j)=>{ if (i!==j) cell = clipHalf(cell, p, q); });
    return cell;
  });
}
// svislá komprese souřadnic: silueta Česka pak vyplní šířku i výšku telefonu na šířku
const CY = y => 33 + (y - 33) * 0.70;
const CZY = CZ.map(p=>[p[0], CY(p[1])]);
function shade(hex, f){
  const n = parseInt(hex.slice(1), 16);
  let r = (n>>16)&255, g = (n>>8)&255, b = n&255;
  if (f >= 1){ r += (255-r)*(f-1); g += (255-g)*(f-1); b += (255-b)*(f-1); }
  else { r *= f; g *= f; b *= f; }
  return "rgb(" + (r|0) + "," + (g|0) + "," + (b|0) + ")";
}
function terrPoints(st){
  return st.territories.map(t=>{
    let x = t.x, y = t.y * 0.64 + 2;
    if (!pointInPoly(x, y, CZ)){ x = x + (50-x)*0.55; y = y + (32-y)*0.55; }
    return [x, CY(y)];
  });
}
function playerById(st, id){ return st.players.find(p=>p.id===id); }
function renderMapLegacy(st, opts){
  const pts = terrPoints(st);
  const cells = voronoiCells(pts, CZY);
  const owners = {}; st.players.forEach(p=> owners[p.id] = p);
  const n = st.territories.length;
  const nameFs = n > 35 ? 1.95 : n > 28 ? 2.25 : 2.6;
  const valFs = n > 35 ? 4.0 : 4.6;
  const grads = st.players.map((p,i)=>{
    const c = p.color || Engine.COLORS[i] || "#888888";
    return `<linearGradient id="tg${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(c,1.38)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${shade(c,.66)}"/></linearGradient>`;
  }).join("");
  const ngrads = ["#7fb45f","#8cbf68","#74aa52"].map((c,i)=>
    `<linearGradient id="ng${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(c,1.3)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${shade(c,.7)}"/></linearGradient>`).join("");
  const polyPts = cell => cell.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ");
  const centroid = cell => [cell.reduce((a,p)=>a+p[0],0)/cell.length, cell.reduce((a,p)=>a+p[1],0)/cell.length];
  let s = `<svg viewBox="0 9.5 100 47.5" preserveAspectRatio="xMidYMid meet">
  <defs>
    ${grads}${ngrads}
    <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe9a8"/><stop offset=".45" stop-color="#f3c34c"/><stop offset=".55" stop-color="#d99a1f"/><stop offset="1" stop-color="#a96f0d"/></linearGradient>
    <filter id="rough3" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.055" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="1.15"/></filter>
    <filter id="paint3" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="11" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.6 0.6 0.6 0 0"/></filter>
    <radialGradient id="mapbg3" cx="0.5" cy="0.4" r="0.9"><stop offset="0" stop-color="#66784a"/><stop offset=".45" stop-color="#445430"/><stop offset=".78" stop-color="#26331a"/><stop offset="1" stop-color="#131b09"/></radialGradient>
    <clipPath id="czclip3"><polygon points="${CZY.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ")}"/></clipPath>
  </defs>
  <rect x="0" y="9.5" width="100" height="47.5" fill="url(#mapbg3)"/>
  <path d="M0 21 L13 13.5 L25 18.5 L37 12.5 L51 17.5 L65 11.5 L79 16.5 L91 12.5 L100 15.5 V57 H0 Z" fill="#1d2812" opacity=".5"/>
  <path d="M0 57 V49.5 L16 52.5 L34 48.5 L54 52.5 L74 49.5 L100 51.5 V57 Z" fill="#121a08" opacity=".55"/>
  <g clip-path="url(#czclip3)">
    <rect x="0" y="9.5" width="100" height="47.5" fill="#5d7a3d"/>
    <g filter="url(#rough3)">
    ${cells.map((cell,i)=>{
      const t = st.territories[i];
      const owner = t.owner ? owners[t.owner] : null;
      const fillId = owner ? "tg" + st.players.indexOf(owner) : "ng" + (i % 3);
      const cls = ["terr", opts.pickable && opts.pickable.includes(t.id) ? "pickable" : "", opts.targetable && opts.targetable.includes(t.id) ? "targetable" : "", opts.selected === t.id ? "selected" : ""].join(" ");
      const [cx, cyy] = centroid(cell);
      return `<polygon class="${cls}" data-tid="${t.id}" points="${polyPts(cell)}" fill="url(#${fillId})" stroke="#2e1c05" stroke-width="1.55" stroke-linejoin="round"/><polygon points="${polyPts(cell)}" transform="translate(${cx.toFixed(1)} ${cyy.toFixed(1)}) scale(.84) translate(${(-cx).toFixed(1)} ${(-cyy).toFixed(1)})" fill="#ffffff" opacity=".08" pointer-events="none"/>`;
    }).join("")}
    ${cells.map(cell=>`<polygon points="${polyPts(cell)}" fill="none" stroke="url(#gold)" stroke-width="0.5" opacity=".9" pointer-events="none"/>`).join("")}
    </g>
    <rect x="0" y="9.5" width="100" height="47.5" filter="url(#paint3)" opacity=".10" pointer-events="none"/>
    ${st.territories.map((t,i)=> t.neighbors.map(nid=>{
      const j = st.territories.findIndex(x=>x.id===nid);
      if (j <= i) return "";
      return `<line x1="${pts[i][0].toFixed(1)}" y1="${pts[i][1].toFixed(1)}" x2="${pts[j][0].toFixed(1)}" y2="${pts[j][1].toFixed(1)}" stroke="#e6cf9c" stroke-width="0.5" stroke-dasharray="1.5 1.1" opacity=".35" pointer-events="none"/>`;
    }).join("")).join("")}
    <g fill="none" stroke-linecap="round" pointer-events="none">
      <path d="M-2 31 Q12 25 24 28 T50 23 Q64 19 82 21 T103 17" stroke="#3d6f96" stroke-width="2.6" opacity=".45"/>
      <path d="M-2 31 Q12 25 24 28 T50 23 Q64 19 82 21 T103 17" stroke="#7db9de" stroke-width="1.5" opacity=".6"/>
      <path d="M31 58 Q34 45 31 34 Q29 26 34 13" stroke="#3d6f96" stroke-width="2.2" opacity=".45"/>
      <path d="M31 58 Q34 45 31 34 Q29 26 34 13" stroke="#7db9de" stroke-width="1.25" opacity=".6"/>
      <path d="M88 58 Q84 44 88 31 Q91 20 87 10" stroke="#3d6f96" stroke-width="2" opacity=".4"/>
      <path d="M88 58 Q84 44 88 31 Q91 20 87 10" stroke="#7db9de" stroke-width="1.1" opacity=".55"/>
      <path d="M-2 24 Q9 21 17 25 T31 28" stroke="#7db9de" stroke-width="1" opacity=".5"/>
    </g>
  </g>
  <g filter="url(#rough3)" pointer-events="none">
    <polygon points="${CZY.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ")}" fill="none" stroke="#2e1c05" stroke-width="2.3"/>
    <polygon points="${CZY.map(p=>p[0].toFixed(1)+","+p[1].toFixed(1)).join(" ")}" fill="none" stroke="url(#gold)" stroke-width="1.0" opacity=".95"/>
  </g>`;
  // kreslené prvky území + popisky
  const rnd = (i,k)=>{ const v = Math.sin(i*127.1 + k*311.7) * 43758.5453; return v - Math.floor(v); };
  st.territories.forEach((t,i)=>{
    const [x,y] = pts[i];
    const isCastle = t.type === "castle" || t.kind === "castle";
    const art = isCastle ? "art-castle" : t.kind === "town" ? "art-town" : t.kind === "village" ? (i%3===0 ? "art-mill" : "art-village") : t.kind === "mountain" ? "art-mountain" : t.kind === "forest" ? "art-forest" : null;
    const size = isCastle ? 17.5 : t.kind === "town" ? 12 : t.kind === "mountain" ? 11.5 : art ? 10.5 : 0;
    if (art){
      s += `<g transform="translate(${(x-size/2).toFixed(1)},${(y+1.2-size*0.90).toFixed(1)}) scale(${(size/100).toFixed(3)})" pointer-events="none"><use href="#${art}"/></g>`;
    } else {
      const dx = (rnd(i,1) > .5 ? 1 : -1) * (3.6 + rnd(i,2)*1.8), dy = (rnd(i,3)-.5)*2.6;
      const treeArt = rnd(i,4) > .45 ? "art-tree" : "art-pine";
      s += `<g transform="translate(${(x+dx-2.6).toFixed(1)},${(y+dy-4.4).toFixed(1)}) scale(0.052)" pointer-events="none"><use href="#${treeArt}"/></g>`;
      if (rnd(i,5) > .55) s += `<g transform="translate(${(x-dx-2.2).toFixed(1)},${(y-dy-3.6).toFixed(1)}) scale(0.044)" pointer-events="none"><use href="#art-pine"/></g>`;
    }
    if (t.owner){
      const col = playerColor(st, t.owner);
      const fx = x + (art ? size*0.33 : 2.2), fy = y - (art ? size*0.94 : 3.4);
      s += `<g transform="translate(${fx.toFixed(1)},${fy.toFixed(1)})" pointer-events="none"><rect x="0" y="0" width="0.55" height="6.6" fill="#3a2708"/><path class="flagwave" d="M0.55 0.3 q4.2-1.5 7.2 0 q-3.4 2-7.2 1.7 Z" fill="${col}" stroke="#2e1c05" stroke-width="0.28"/></g>`;
    }
    if (t.type === "strategic"){
      s += `<path d="M${x} ${(y-8.6).toFixed(1)} l1.05 2.15 2.35.3-1.7 1.65.4 2.35-2.1-1.1-2.1 1.1.4-2.35-1.7-1.65 2.35-.3 Z" fill="url(#gold)" stroke="#7a5200" stroke-width="0.3" pointer-events="none"/>`;
    }
    const val = Engine.valueOf(t);
    s += `<text x="${x}" y="${(y+6.1).toFixed(1)}" text-anchor="middle" font-size="${valFs}" font-weight="900" fill="#fff7da" stroke="#38230a" stroke-width="1.05" paint-order="stroke" pointer-events="none">${val}</text>`;
    s += `<text x="${x}" y="${(y+9.6).toFixed(1)}" text-anchor="middle" font-size="${nameFs}" font-weight="800" fill="#fffdf2" stroke="rgba(38,24,4,.92)" stroke-width="0.8" paint-order="stroke" pointer-events="none">${t.name}</text>`;
    if (t.type === "castle"){
      for (let li = 0; li < 3; li++){
        const sx = x - 5.2 + li * 3.6, sy = y - size * 0.90 - 3.6;
        s += `<path d="M${sx.toFixed(1)} ${sy.toFixed(1)} h3.2 v2.4 q0 1.9-1.6 2.7 q-1.6-.8-1.6-2.7 Z" fill="${li < t.castleLevel ? "url(#gold)" : "#57493a"}" stroke="#38230a" stroke-width="0.3" pointer-events="none"/>`;
      }
    }
  });
  // mraky a ptáci nad mapou
  s += `<g class="cloud" style="animation-duration:64s" opacity=".85"><ellipse cx="6" cy="13.5" rx="7" ry="1.6" fill="#fff"/><ellipse cx="11" cy="12.7" rx="5" ry="1.4" fill="#fff"/></g>
        <g class="cloud" style="animation-duration:88s; animation-delay:-40s" opacity=".65"><ellipse cx="4" cy="17" rx="6" ry="1.4" fill="#fff"/><ellipse cx="8.6" cy="16.3" rx="4" ry="1.2" fill="#fff"/></g>
        <g class="bird" style="animation-duration:23s"><path d="M0 15 q1.6-1.6 3.2 0 q1.6-1.6 3.2 0" stroke="#22354f" stroke-width=".5" fill="none"/></g>`;
  // kompas
  s += `<g transform="translate(93.8,50.6)" pointer-events="none"><circle r="4.7" fill="url(#gold)" stroke="#6d4a08" stroke-width=".55"/><circle r="3.3" fill="#fdf3d0" stroke="#8a5f08" stroke-width=".35"/><path d="M0-3.1 L0.95 0 L0 3.1 L-0.95 0Z" fill="#c8102e"/><path d="M-3.1 0 L0 0.95 L3.1 0 L0-0.95Z" fill="#8a5f08"/><text y="-5.9" text-anchor="middle" font-size="2.7" font-weight="900" fill="#ffe9a8" stroke="#38230a" stroke-width=".5" paint-order="stroke">S</text></g>`;
  // zlatý rám mapy
  s += `<rect x="0.9" y="10.4" width="98.2" height="45.7" fill="none" stroke="#2e1c05" stroke-width="1.7" pointer-events="none"/><rect x="0.9" y="10.4" width="98.2" height="45.7" fill="none" stroke="url(#gold)" stroke-width="0.65" pointer-events="none"/>`;
  s += `</svg>`;
  return s;
}

// ---------- geografická mapa ČR v4: skutečné obrysy okresů, tmavý luxusní atlas ----------
function renderMap(st, opts){
  const M = window.ImperiumMaps;
  const V = M && M.cz && M.cz.variants ? M.cz.variants[String(st.territories.length)] : null;
  if (V && V.regions && V.regions.length === st.territories.length) return renderMapGeo(st, opts, V);
  return renderMapLegacy(st, opts);
}
function ringPathD(ring){ return "M" + ring.map(p=>p[0]+","+p[1]).join("L") + "Z"; }
function regionPathD(r){ return (r.p || []).map(ringPathD).join("") + (r.h || []).map(ringPathD).join(""); }
function renderMapGeo(st, opts, V){
  const M = window.ImperiumMaps.cz;
  const byName = {}; V.regions.forEach(r=> byName[r.n] = r);
  const regOf = (t, i) => byName[t.name] || V.regions[i];
  const owners = {}; st.players.forEach(p=> owners[p.id] = p);
  const n = st.territories.length;
  const nameFs = n > 35 ? 1.65 : n > 28 ? 1.85 : 2.05;
  const valFs = n > 35 ? 2.9 : 3.2;
  const grads = st.players.map((p,i)=>{
    const c = p.color || Engine.COLORS[i] || "#888888";
    return `<linearGradient id="tg${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(c,1.52)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${shade(c,.8)}"/></linearGradient>`;
  }).join("");
  const ngrads = ["#a2987f","#8f8672","#aca186"].map((c,i)=>
    `<linearGradient id="ng${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${shade(c,1.3)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${shade(c,.76)}"/></linearGradient>`).join("");
  const allD = st.territories.map((t,i)=> regionPathD(regOf(t,i))).join("");
  const relief = M.relief || { rivers: [], ridges: [], forests: [] };
  const dust = Array.from({length: 26}, (_,i)=>{
    const rx = ((Math.sin(i*91.7)*43758.5)%1+1)%1, ry = ((Math.sin(i*47.3)*12543.2)%1+1)%1;
    return `<circle cx="${(4+rx*92).toFixed(1)}" cy="${(3+ry*42).toFixed(1)}" r="${(0.14+ (i%3)*0.07).toFixed(2)}" fill="#f6c453" opacity="${(0.10+(i%4)*0.05).toFixed(2)}" class="dust" style="animation-delay:${(i%5)*0.7}s"/>`;
  }).join("");
  let s = `<svg viewBox="0 0 100 48" preserveAspectRatio="xMidYMid meet">
  <defs>
    ${grads}${ngrads}
    <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe9a8"/><stop offset=".45" stop-color="#f3c34c"/><stop offset=".55" stop-color="#d99a1f"/><stop offset="1" stop-color="#a96f0d"/></linearGradient>
    <radialGradient id="mapbg4" cx="0.5" cy="0.38" r="0.95"><stop offset="0" stop-color="#33475e"/><stop offset=".5" stop-color="#1d2c3d"/><stop offset=".82" stop-color="#101a26"/><stop offset="1" stop-color="#070c13"/></radialGradient>
    <radialGradient id="vin4" cx="0.5" cy="0.46" r="0.75"><stop offset=".62" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".5"/></radialGradient>
    <filter id="soft4" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="0.55"/></filter>
    <filter id="paint4" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.55 0.55 0.55 0 0"/></filter>
    <clipPath id="czclip4"><path d="${allD}"/></clipPath>
  </defs>
  <rect x="0" y="0" width="100" height="48" fill="url(#mapbg4)"/>
  ${dust}
  <path d="${allD}" fill="#000" opacity=".5" transform="translate(0.8,1.2)" filter="url(#soft4)"/>
  <path d="${allD}" fill="none" stroke="url(#gold)" stroke-width="2.2" opacity=".95"/>
  <path d="${allD}" fill="none" stroke="#120c04" stroke-width="1.3"/>
  ${st.territories.map((t,i)=>{
    const owner = t.owner ? owners[t.owner] : null;
    const fillId = owner ? "tg" + st.players.indexOf(owner) : "ng" + (i % 3);
    const conquered = st.phase === "duel_result" && st.duel && st.duel.territoryId === t.id && st.duel.result && st.duel.result.attackerWon;
    const cls = ["terr", opts.pickable && opts.pickable.includes(t.id) ? "pickable" : "", opts.targetable && opts.targetable.includes(t.id) ? "targetable" : "", opts.selected === t.id ? "selected" : "", conquered ? "conquered" : ""].join(" ");
    return `<path class="${cls}" data-tid="${t.id}" d="${regionPathD(regOf(t,i))}" fill="url(#${fillId})" fill-rule="evenodd"/>`;
  }).join("")}
  <g clip-path="url(#czclip4)">
    <rect x="0" y="0" width="100" height="48" filter="url(#paint4)" opacity=".05" pointer-events="none"/>
    ${relief.forests.map(f=>`<g opacity=".62" pointer-events="none"><g transform="translate(${(f[0]-1.5).toFixed(1)},${(f[1]-2.6).toFixed(1)}) scale(0.032)"><use href="#art-pine"/></g><g transform="translate(${(f[0]+0.4).toFixed(1)},${(f[1]-2.0).toFixed(1)}) scale(0.026)"><use href="#art-pine"/></g><g transform="translate(${(f[0]-0.5).toFixed(1)},${(f[1]-3.1).toFixed(1)}) scale(0.024)"><use href="#art-tree"/></g></g>`).join("")}
    ${relief.ridges.map(r=>`<path d="M${r.map(p=>p[0]+","+p[1]).join("L")}" fill="none" stroke="#0d0906" stroke-width="1.7" opacity=".32" stroke-linejoin="round" pointer-events="none"/><path d="M${r.map(p=>p[0]+","+p[1]).join("L")}" fill="none" stroke="#efe3c2" stroke-width="0.55" opacity=".38" transform="translate(-0.2,-0.2)" stroke-linejoin="round" pointer-events="none"/>`).join("")}
    ${relief.rivers.map(rv=>`<path d="M${rv.p.map(p=>p[0]+","+p[1]).join("L")}" fill="none" stroke="#2c5a7d" stroke-width="1.8" opacity=".5" stroke-linejoin="round" pointer-events="none"/><path d="M${rv.p.map(p=>p[0]+","+p[1]).join("L")}" fill="none" stroke="#9fd2f2" stroke-width="0.9" opacity=".85" stroke-linejoin="round" pointer-events="none"/>`).join("")}
    ${relief.rivers.filter(rv=>["Vltava","Labe","Morava","Ohře"].includes(rv.n)).map(rv=>{ const p = rv.p[Math.floor(rv.p.length*0.55)]; return `<text x="${p[0]}" y="${(p[1]-1.1).toFixed(1)}" font-size="1.55" font-style="italic" font-weight="700" fill="#cfe9fa" stroke="rgba(10,20,30,.8)" stroke-width="0.45" paint-order="stroke" opacity=".9" pointer-events="none">${rv.n}</text>`; }).join("")}
  </g>
  ${st.territories.map((t,i)=>{
    const r = regOf(t,i);
    return `<path d="${regionPathD(r)}" fill="none" stroke="#160f04" stroke-width="0.7" opacity=".9" pointer-events="none"/><path d="${regionPathD(r)}" fill="none" stroke="url(#gold)" stroke-width="0.25" opacity=".7" pointer-events="none"/>`;
  }).join("")}`;
  st.territories.forEach((t,i)=>{
    const r = regOf(t,i); const x = r.x, y = r.y;
    const isCastle = t.type === "castle";
    const art = isCastle ? "art-castle" : t.kind === "castle" ? "art-castle" : null;
    const size = isCastle ? 9.8 : 6.8;
    if (art) s += `<g transform="translate(${(x-size/2).toFixed(1)},${(y+0.7-size*0.90).toFixed(1)}) scale(${(size/100).toFixed(3)})" pointer-events="none"><use href="#${art}"/></g>`;
    if (t.owner){
      const col = playerColor(st, t.owner);
      const fx = x + (art ? size*0.36 : 2.4), fy = y - (art ? size*0.92 : 3.2);
      s += `<g transform="translate(${fx.toFixed(1)},${fy.toFixed(1)})" pointer-events="none"><rect x="0" y="0" width="0.5" height="5.2" fill="#241703"/><path class="flagwave" d="M0.5 0.3 q3.6-1.3 6.2 0 q-2.9 1.7-6.2 1.5 Z" fill="${col}" stroke="#160f04" stroke-width="0.25"/></g>`;
    }
    if (t.type === "strategic") s += `<path d="M${(x+3.6).toFixed(1)} ${(y+2.6).toFixed(1)} l0.85 1.75 1.9.25-1.4 1.35.35 1.9-1.7-.9-1.7.9.35-1.9-1.4-1.35 1.9-.25 Z" fill="url(#gold)" stroke="#7a5200" stroke-width="0.25" pointer-events="none"/>`;
    const val = Engine.valueOf(t);
    const anch = x < 13 ? "start" : x > 87 ? "end" : "middle";
    const lx = x < 13 ? x - 1.5 : x > 87 ? x + 1.5 : x;
    const dy = (isCastle ? 1.6 : 0) + (i % 2 ? 0.9 : 0); // rozestup popisků proti srážkám sousedů
    const coinR = n > 35 ? 1.8 : 1.95, coinFs = n > 35 ? 2.25 : 2.45, coinY = y + 3.1 + dy;
    s += `<g pointer-events="none"><circle cx="${x}" cy="${coinY.toFixed(1)}" r="${coinR}" fill="url(#gold)" stroke="#5d3c05" stroke-width="0.38"/><circle cx="${x}" cy="${coinY.toFixed(1)}" r="${(coinR*0.7).toFixed(2)}" fill="none" stroke="rgba(93,60,5,.55)" stroke-width="0.28"/><text x="${x}" y="${(coinY + coinFs*0.36).toFixed(1)}" text-anchor="middle" font-size="${coinFs}" font-weight="900" fill="#33230a">${val}</text></g>`;
    s += `<text x="${lx}" y="${(y+7.5+dy).toFixed(1)}" text-anchor="${anch}" font-size="${nameFs}" font-weight="800" fill="#fffdf2" stroke="rgba(16,10,2,.92)" stroke-width="0.7" paint-order="stroke" pointer-events="none">${t.name}</text>`;
    if (isCastle){
      for (let li = 0; li < 3; li++){
        const sx = x - 3.5 + li * 2.4, sy = y - size * 0.90 - 2.5;
        s += `<path d="M${sx.toFixed(1)} ${sy.toFixed(1)} h2.1 v1.6 q0 1.25-1.05 1.8 q-1.05-.55-1.05-1.8 Z" fill="${li < t.castleLevel ? "url(#gold)" : "#4a4238"}" stroke="#241703" stroke-width="0.25" pointer-events="none"/>`;
      }
    }
  });
  s += `<g transform="translate(94.6,42.6)" pointer-events="none"><circle r="3.9" fill="url(#gold)" stroke="#6d4a08" stroke-width=".5"/><circle r="2.7" fill="#1d2c3d" stroke="#8a5f08" stroke-width=".3"/><path d="M0-2.5 L0.8 0 L0 2.5 L-0.8 0Z" fill="#e04848"/><path d="M-2.5 0 L0 0.8 L2.5 0 L0-0.8Z" fill="#f6c453"/><text y="-5" text-anchor="middle" font-size="2.3" font-weight="900" fill="#ffe9a8" stroke="#241703" stroke-width=".5" paint-order="stroke">S</text></g>`;
  s += `<rect x="0" y="0" width="100" height="48" fill="url(#vin4)" pointer-events="none"/>`;
  s += `<rect x="0.7" y="0.7" width="98.6" height="46.6" fill="none" stroke="#120c04" stroke-width="1.5" pointer-events="none"/><rect x="0.7" y="0.7" width="98.6" height="46.6" fill="none" stroke="url(#gold)" stroke-width="0.55" pointer-events="none"/>`;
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
  if (st.status === "lobby"){
    show("lobby");
    const sig = st.pin + "|" + (st.settings ? st.settings.players : "") + "|" + st.players.map(p=>[p.id, p.ready?1:0, p.isAI?1:0, p.name].join(":")).join("|");
    if (sig !== lastLobbySig){ lastLobbySig = sig; renderLobby(st); }
    return;
  }
  lastLobbySig = "";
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
    phaseHtml = `<h3>${icon("map")} Rozdělování království</h3><div class="phase-text">Všichni odpovídají na odhadovou otázku. Podle přesnosti si pak budete vybírat území.</div>`;
    openEstimateOverlay(st, "division");
  } else if (S.phase === "division_pick"){
    const picker = Engine.currentPicker(S);
    const res = (S.division.results || []).map((r,i)=> `${i+1}. ${esc(playerById(S,r.pid).name)} (odchylka ${Math.round(r.diff * 10) / 10})`).join("<br>");
    phaseHtml = `<h3>${icon("map")} Rozdělování území</h3><div class="phase-text">${!picker ? "Rozdělování končí…" : picker === me ? "<b>Vyber si území!</b> Svítící území jsou tvoje možnosti." : "Území si vybírá <b>" + esc(playerById(S,picker).name) + "</b>…"}</div><div class="log">${res}</div>`;
    if (picker && picker === me) opts.pickable = Engine.pickableTerritories(S, me).map(t=>t.id);
    hideDuel();
  } else if (S.phase === "battle"){
    const isMe = turn && turn.id === me;
    phaseHtml = `<h3>${icon("swords")} Dobývání — kolo ${S.round}/${S.totalRounds}</h3><div class="phase-text">${isMe ? "<b>Jsi na tahu!</b> Klepni na svítící nepřátelské území a zaútoč." : "Na tahu je <b>" + esc(turn.name) + "</b>."}</div>`;
    if (isMe) opts.targetable = Engine.attackableTargets(S, me).map(t=>t.id);
    hideDuel();
  } else if (S.phase === "duel"){
    phaseHtml = `<h3>${icon("swords")} Souboj!</h3><div class="phase-text">${esc(playerById(S,S.duel.attacker).name)} útočí na ${esc(terrName(S,S.duel.territoryId))}.</div>`;
    openDuelOverlay(st);
  } else if (S.phase === "duel_result"){
    phaseHtml = `<h3>${icon("swords")} Souboj rozhodnut</h3><div class="phase-text">${esc(S.duel.result.reason)}</div>`;
    openDuelResult(st);
  } else if (S.phase === "final"){
    phaseHtml = `<h3>${icon("crown")} Závěrečný odhad</h3><div class="phase-text">Shoda na čele! Rozhodne poslední odhadová otázka.</div>`;
    openEstimateOverlay(st, "final");
  } else if (S.phase === "finished"){
    hideDuel(); openFinale(st); return;
  }
  phaseHtml += `<div class="log">${S.log.slice(-7).reverse().map(esc).join("<br>")}</div>`;
  $("#side-panel").innerHTML = phaseHtml;
  bottomHtml = `<button class="btn" id="btn-sound">${AudioFX.muted ? icon("mute") + " Zvuk: vyp" : icon("sound") + " Zvuk: zap"}</button>
    <button class="btn" id="btn-quit-game">Opustit hru</button>`;
  if (selectedTerr){
    const t = S.territories.find(x=>x.id===selectedTerr);
    if (t) bottomHtml = `<span class="phase-text" style="color:#ffe9a8">${esc(t.name)} — ${t.type==="castle" ? "hlavní hrad (" + t.castleLevel + "/3)" : t.type==="strategic" ? "strategické území" : "území"}, ${Engine.valueOf(t)} b${t.owner ? ", vládce: " + esc(playerById(S,t.owner).name) : ", neutrální"}</span>` + bottomHtml;
  }
  $("#game-bottom").innerHTML = bottomHtml;
  $("#btn-sound").addEventListener("click", ()=>{ AudioFX.muted = !AudioFX.muted; localStorage.setItem("imperium_muted", AudioFX.muted ? "1" : "0"); if (AudioFX.muted) AudioFX.musicStop(); else AudioFX.musicStart(); renderGame(st); });
  $("#btn-quit-game").addEventListener("click", ()=>{ tapFx(); clearSession(); hideOverlays(); show("menu"); });
  $("#map-wrap").innerHTML = renderMap(S, Object.assign({}, opts, { selected: selectedTerr }));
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
function timerRingHTML(sec, small){
  return `<div class="timer-ring${small ? " small" : ""}"><svg width="92" height="92" viewBox="0 0 92 92"><circle cx="46" cy="46" r="38" fill="#141f2c" stroke="#8a5f08" stroke-width="6"/><circle id="timer-arc" cx="46" cy="46" r="38" fill="none" stroke="#f6c453" stroke-width="6.5" stroke-dasharray="238.8" stroke-dashoffset="0" stroke-linecap="round"/></svg><div class="timer-num" id="timer-num">${sec}</div></div>`;
}
function startTimer(seconds, onTimeout){
  stopTimer(); questionDeadline = Date.now() + seconds * 1000;
  const arc = document.getElementById("timer-arc"), num = document.getElementById("timer-num");
  questionTimer = setInterval(()=>{
    const left = Math.max(0, (questionDeadline - Date.now()) / 1000);
    if (num) num.textContent = Math.ceil(left);
    if (arc){ arc.style.strokeDashoffset = String(238.8 * (1 - left / seconds)); arc.style.stroke = left <= 5.05 ? "#ff5347" : "#f6c453"; }
    if (left <= 5.05 && left > 0.05 && Math.ceil(left) !== Math.ceil(left + 0.12)) AudioFX.tone(1180, 0, .06, "square", .05);
    if (left <= 0){ stopTimer(); onTimeout(); }
  }, 120);
}
function fighterHTML(st, pid, side){
  const p = playerById(st.state, pid);
  const col = playerColor(st.state, pid);
  const initial = esc((p.name || "?").trim().charAt(0).toUpperCase() || "?");
  return `<div class="duel-fighter ${side}" id="fighter-${side}" style="--pc:${col}"><svg viewBox="0 0 100 100"><use href="#char-${p.character}"/></svg><svg class="crest" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6 20 5.4v6c0 5-3.4 8.9-8 10.9C7.4 20.3 4 16.4 4 11.4v-6Z" fill="${col}" stroke="#f6c453" stroke-width="1.5"/><text x="12" y="15.8" text-anchor="middle" font-size="10" font-weight="900" fill="#ffffff" stroke="rgba(0,0,0,.5)" stroke-width="0.5" paint-order="stroke">${initial}</text></svg><div class="nm" style="color:${col}">${esc(p.name)}</div><div class="tiny">${st.state.scores ? (st.state.scores[pid] || 0) + " b" : ""}</div><div class="tiny" id="fighter-state-${side}"></div></div>`;
}

function attachKeypad(){
  const inp = document.getElementById("est-val");
  if (!inp || document.querySelector(".est-keypad")) return;
  inp.readOnly = true; inp.setAttribute("inputmode", "none");
  const pad = document.createElement("div");
  pad.className = "est-keypad";
  pad.innerHTML = ["1","2","3","4","5","6","7","8","9","⌫","0","✓"].map(k=>`<button type="button" class="pad-key${k==="✓" ? " pad-ok" : ""}" data-k="${k}">${k}</button>`).join("");
  const row = inp.closest(".est-row"); if (row) row.after(pad); else inp.after(pad);
  pad.querySelectorAll(".pad-key").forEach(b=> b.addEventListener("click", ()=>{
    const k = b.dataset.k; tapFx();
    if (k === "⌫") inp.value = inp.value.slice(0, -1);
    else if (k === "✓"){ const send = document.getElementById("est-send"); if (send) send.click(); }
    else if (inp.value.length < 9) inp.value += k;
  }));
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
    <div class="duel-mid"><span class="cat-badge">${kind === "division" ? icon("map") + " Rozdělování království" : icon("crown") + " Závěrečný odhad"} • ${esc(q.cat)}</span>${timerRingHTML(S.settings.answerSeconds, true)}</div>
    <div class="question-text">${esc(q.q)}</div>
    ${inGame && !mine ? `<div class="est-row"><input class="est-input" id="est-val" type="number" inputmode="decimal" placeholder="Tvůj odhad"><span style="font-weight:800">${esc(q.u || "")}</span><button class="btn btn-gold" id="est-send">Odeslat odhad</button></div>` : `<div class="duel-msg">${mine ? "✓ Odhad odeslán. Čeká se na ostatní…" : "Tato otázka rozhoduje mezi finalisty."}</div>`}
    <div class="duel-msg" id="est-line"></div>`;
  attachKeypad();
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
    // timeout: sentinel -1e9 = jednoznačně nejhorší odhad (stejně jako serverový sweep)
    startTimer(S.settings.answerSeconds, async ()=>{ stopTimer(); await backend.submitAnswer({ pin, value: -1000000000 }); currentQKey = null; await refresh(); });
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
    <div class="duel-mid"><span class="cat-badge">${isMc ? icon("swords") + " Souboj o území " + esc(terrName(st, d.territoryId)) : icon("target") + " Rozhodující odhadová otázka"} • ${esc(q.cat)}</span>${timerRingHTML(S.settings.answerSeconds, true)}</div>
    <div class="question-text">${esc(q.q)}</div>
    ${isMc ? `<div class="answers">${q.o.map((o,i)=>`<button class="answer-btn" data-ans="${i}">${esc(o)}</button>`).join("")}</div>`
           : (iAmIn && !myAnswered ? `<div class="est-row"><input class="est-input" id="est-val" type="number" inputmode="decimal" placeholder="Tvůj odhad"><span style="font-weight:800">${esc(q.u || "")}</span><button class="btn btn-gold" id="est-send">Odeslat odhad</button></div>` : `<div class="duel-msg">Rozhoduje přesnost odhadu…</div>`)}
    ${abilities}
    <div class="duel-msg" id="duel-line">${iAmIn ? (myAnswered ? "✓ Odpověď odeslána. Čeká se na soupeře…" : "") : "Souboj sleduješ jako divák."}</div>`;
  attachKeypad();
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
      startTimer(S.settings.answerSeconds, async ()=>{ await backend.submitAnswer({ pin, value: -1000000000 }); await refresh(); });
    }
  }
}
function updateDuelStates(st){
  const d = st.state.duel; if (!d) return;
  const a = document.getElementById("fighter-state-left"), b = document.getElementById("fighter-state-right");
  if (a) a.innerHTML = d.answered.attacker ? "✓ odpověděl" : icon("hourglass") + " přemýšlí…";
  if (b) b.innerHTML = d.answered.defender ? "✓ odpověděl" : icon("hourglass") + " přemýšlí…";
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
      <div class="vs-medal">${icon(d.result.attackerWon ? "trophy" : "shield", "ic-lg")}</div>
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
    <div class="finale-crown">${icon("crown")}</div>
    <svg class="winner-art" viewBox="0 0 100 100"><use href="#char-${winner.character}"/></svg>
    <h2 class="gold-title">${esc(winner.name)}</h2>
    <p class="phase-text">je korunován(a) vládcem IMPERIA!</p>
    <table class="finale-table"><tr><th>#</th><th>Hráč</th><th>Skóre</th><th>Území</th></tr>${rows}</table>
    <div class="row-btns">
      ${st.isHost ? `<button class="btn btn-gold" id="btn-rematch">${icon("swords")} Okamžitá odveta</button>` : ""}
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

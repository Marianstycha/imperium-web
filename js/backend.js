// IMPERIUM — backendová vrstva klienta.
// Dva režimy se stejným rozhraním:
//  1) Online (Supabase): anonymní RPC imperium_* — hráč nepotřebuje žádný účet.
//  2) Lokální (LocalBackend): autoritativní ImperiumServer v prohlížeči,
//     úložiště localStorage — dvě karty/prohlížeče na jednom zařízení = dva hráči,
//     a plná hra proti AI i bez sítě.
(function (root) {
"use strict";
function deviceToken(){
  let t = localStorage.getItem("imperium_device");
  if (!t){ t = "dev_" + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("imperium_device", t); }
  return t;
}

class SupabaseBackend {
  constructor(cfg){ this.api = cfg.SUPABASE_URL.replace(/\/$/,"") + "/rest/v1/rpc/"; this.headers = { "apikey": cfg.SUPABASE_ANON_KEY, "Authorization": "Bearer " + cfg.SUPABASE_ANON_KEY, "Content-Type": "application/json" }; this.online = true; }
  async rpc(name, args){
    let r;
    try { r = await fetch(this.api + name, { method: "POST", headers: this.headers, body: JSON.stringify(args || {}) }); }
    catch(e){ return { error: "network", message: "Nelze se spojit se serverem. Zkontroluj připojení k internetu." }; }
    const text = await r.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch(e){}
    if (!r.ok) return { error: "server", message: (data && (data.message || data.hint)) || "Server vrátil chybu. Zkus to prosím znovu." };
    return data;
  }
  createRoom(a){ return this.rpc("imperium_create_room", { p_device_token: deviceToken(), p_name: a.name, p_character: a.character, p_settings: a.settings || {} }); }
  joinRoom(a){ return this.rpc("imperium_join_room", { p_pin: a.pin, p_device_token: deviceToken(), p_name: a.name, p_character: a.character }); }
  lobbyAction(a){ return this.rpc("imperium_lobby_action", { p_pin: a.pin, p_device_token: deviceToken(), p_character: a.character || null, p_ready: typeof a.ready === "boolean" ? a.ready : null }); }
  addBot(a){ return this.rpc("imperium_add_bot", { p_pin: a.pin, p_device_token: deviceToken() }); }
  startGame(a){ return this.rpc("imperium_start_game", { p_pin: a.pin, p_device_token: deviceToken() }); }
  getState(a){ return this.rpc("imperium_get_state", { p_pin: a.pin, p_device_token: deviceToken() }); }
  submitAnswer(a){ return this.rpc("imperium_submit_answer", { p_pin: a.pin, p_device_token: deviceToken(), p_chosen: a.chosen ?? null, p_value: a.value ?? null }); }
  pickTerritory(a){ return this.rpc("imperium_pick_territory", { p_pin: a.pin, p_device_token: deviceToken(), p_territory_id: a.territoryId }); }
  attack(a){ return this.rpc("imperium_attack", { p_pin: a.pin, p_device_token: deviceToken(), p_territory_id: a.territoryId }); }
  nextTurn(a){ return this.rpc("imperium_next_turn", { p_pin: a.pin, p_device_token: deviceToken() }); }
  rematch(a){ return this.rpc("imperium_rematch", { p_pin: a.pin, p_device_token: deviceToken() }); }
}

class LocalBackend {
  constructor(questions){
    this.online = false;
    let store = {};
    try { store = JSON.parse(localStorage.getItem("imperium_rooms") || "{}"); } catch(e){}
    this.server = new root.ImperiumServer(questions, store);
    this.server.onSave = (s)=>{ try { localStorage.setItem("imperium_rooms", JSON.stringify(s)); } catch(e){} };
  }
  reload(){ // jiná karta mohla mezitím změnit místnosti — vždy pracuj s čerstvým úložištěm
    try { this.server.store = JSON.parse(localStorage.getItem("imperium_rooms") || "{}"); } catch(e){}
  }
  async wrap(fn){ this.reload(); try { const r = fn(); this.server.save(); return r; } catch(e){ return { error: "local", message: String(e && e.message || e) }; } }
  createRoom(a){ return this.wrap(()=> this.server.createRoom({ deviceToken: deviceToken(), name: a.name, character: a.character, settings: a.settings })); }
  joinRoom(a){ return this.wrap(()=> this.server.joinRoom({ pin: a.pin, deviceToken: deviceToken(), name: a.name, character: a.character })); }
  lobbyAction(a){ return this.wrap(()=> this.server.lobbyAction({ pin: a.pin, deviceToken: deviceToken(), character: a.character, ready: a.ready })); }
  addBot(a){ return this.wrap(()=> this.server.addBot({ pin: a.pin, deviceToken: deviceToken() })); }
  startGame(a){ return this.wrap(()=> this.server.startGame({ pin: a.pin, deviceToken: deviceToken() })); }
  getState(a){ return this.wrap(()=> this.server.getState({ pin: a.pin, deviceToken: deviceToken() })); }
  submitAnswer(a){ return this.wrap(()=> this.server.submitAnswer({ pin: a.pin, deviceToken: deviceToken(), chosen: a.chosen, value: a.value })); }
  pickTerritory(a){ return this.wrap(()=> this.server.pickTerritory({ pin: a.pin, deviceToken: deviceToken(), territoryId: a.territoryId })); }
  attack(a){ return this.wrap(()=> this.server.attack({ pin: a.pin, deviceToken: deviceToken(), territoryId: a.territoryId })); }
  nextTurn(a){ return this.wrap(()=> this.server.nextTurn({ pin: a.pin, deviceToken: deviceToken() })); }
  rematch(a){ return this.wrap(()=> this.server.rematch({ pin: a.pin, deviceToken: deviceToken() })); }
}

root.ImperiumBackend = { SupabaseBackend, LocalBackend, deviceToken };
})(window);

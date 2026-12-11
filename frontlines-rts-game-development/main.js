// main.js - Core engine: Game simulation, pixel renderer, lobby/menu flow, host/client sync.
import { generateEarth, NATIONS, TERRAIN } from './earthMap.js';
import { DEFAULT_SETTINGS, DIFFICULTY, cloneSettings, modeInfo, renderLobbySettings } from './lobbySettings.js';
import { tickEconomy, recomputeNetworks, areFriends, fmt } from './economy.js';
import { BUILDINGS, hpFor, buildAt, upgradeBuilding, canBuildAt } from './buildings.js';
import * as Combat from './combat.js';
import * as GU from './groundUnits.js';
import * as AU from './airUnits.js';
import * as WP from './weapons.js';
import { HostNet, ClientNet, rleEncode, rleDecode } from './networkP2P.js';
import { createUI, getIcon, toast, installCheatListener } from './ui.js';

const $ = (id) => document.getElementById(id);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
function hsl2hex(h, s, l) {
  s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const x = (v) => Math.round(v * 255).toString(16).padStart(2, '0'); return '#' + x(f(0)) + x(f(8)) + x(f(4));
}
const SYL = ['ka', 'zor', 'mi', 'ra', 'tul', 'ven', 'bo', 'dra', 'sa', 'li', 'gor', 'nu', 'ash', 'kel', 'tor', 'ys', 'mar', 'qui', 'fen', 'ur'];
const botName = () => { const n = 2 + ((Math.random() * 2) | 0); let s = ''; for (let i = 0; i < n; i++) s += SYL[(Math.random() * SYL.length) | 0]; return s[0].toUpperCase() + s.slice(1); };

/* =====================================================================
   GAME  (host = authoritative simulation; client = mirror of snapshots)
   ===================================================================== */
export class Game {
  constructor(settings, isClient = false) {
    this.settings = settings; this.isClient = isClient;
    this.map = generateEarth(settings.compactMap);
    this.w = this.map.w; this.h = this.map.h; this.scale = this.w / 400;
    const N = this.w * this.h;
    this.owner = new Uint16Array(N); this.posIdx = new Int32Array(N); this.visit = new Int32Array(N); this.label = new Int32Array(N); this.stampN = 0;
    this.players = [null]; this.buildings = []; this.bAt = new Map(); this.bMap = new Map(); this.units = []; this.attacks = [];
    this.effects = []; this.fxOut = []; this.dirty = []; this.delta = [];
    this.time = 0; this.phase = 'spawn'; this.spawnLeft = settings.randomSpawn ? 0 : 25; this.doomsdaysLaunched = 0;
    this.nextB = 1; this.nextU = 1; this.localId = 0; this.winner = null; this.teamsOn = false;
    this.acc1 = 0; this.slowN = 0; this.pendingAlly = new Set(); this.uMap = new Map();
    this.cent = null; this.centT = 0; this.net = false;
    this.hooks = { notify() {}, event() {}, askAlly() {}, over() {} };
  }
  nameOf(p) { if (!p) return '?'; return (this.settings.anonymousNames && p.id !== this.localId) ? (p.human ? 'Player ' + p.id : 'Anon ' + p.id) : p.name; }
  notify(pid, text, kind) { this.hooks.notify(pid, text, kind); }
  event(text, kind) { this.hooks.event(text, kind); }

  addPlayer({ name, human = false, nation = false, peerId = null, team = -1, color = null }) {
    const id = this.players.length, s = this.settings;
    const p = { id, name, human, nation, peerId, team, alive: true, spawned: false, tl: [], tiles: 0, troops: 25000, workers: 15000, gold: s.startingGold || 0,
      troopRatio: human ? 0.6 : 0.7, attackPct: 40, bought: {}, buildings: [], allies: new Map(), infGold: false, infTroops: false, color: '#ffffff', rgb: [255, 255, 255],
      maxPop: 0, income: 0, ai: null, dps: [], speed: 1, growthMul: 1, spawnHint: null };
    if (color) this.setColor(p, color);
    this.players.push(p); return p;
  }
  setColor(p, hex) { p.color = hex; p.rgb = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]; }
  finalizeColors() {
    for (let i = 1; i < this.players.length; i++) {
      const p = this.players[i];
      if (this.teamsOn && p.team >= 0) this.setColor(p, hsl2hex((p.team * 137.5 + 20) % 360, 68, 38 + ((i * 13) % 7) * 4));
      else this.setColor(p, hsl2hex((i * 137.508) % 360, 55 + ((i * 7) % 25), 46 + ((i * 11) % 14)));
    }
  }
  assignTeams() {
    const mi = modeInfo(this.settings); this.teamsOn = mi.teams;
    const ps = this.players.slice(1);
    if (!mi.teams) { ps.forEach((p) => (p.team = -1)); return; }
    const humans = ps.filter((p) => p.human), nations = ps.filter((p) => p.nation), bots = ps.filter((p) => !p.human && !p.nation);
    if (mi.hvn) { humans.forEach((p) => (p.team = 0)); [...nations, ...bots].forEach((p) => (p.team = 1)); }
    else if (mi.size) [...humans, ...nations, ...shuffle(bots)].forEach((p, i) => (p.team = Math.floor(i / mi.size)));
    else [...humans, ...shuffle([...nations, ...bots])].forEach((p, i) => (p.team = i % mi.count));
  }
  populateAI() {
    const s = this.settings;
    if (s.nations) for (const [name, lon, lat] of shuffle([...NATIONS]).slice(0, s.compactMap ? 18 : 36)) { const p = this.addPlayer({ name, nation: true }); p.spawnHint = [lon, lat]; Combat.initBot(p, s.botDifficulty); }
    for (let i = 0; i < s.botCount; i++) { const p = this.addPlayer({ name: botName() }); Combat.initBot(p, s.botDifficulty); }
  }
  roster() { return this.players.slice(1).map((p) => [p.id, p.name, p.color, p.human ? 1 : 0, p.nation ? 1 : 0, p.team]); }
  loadRoster(r) { for (const [id, name, color, human, nation, team] of r) { const p = this.addPlayer({ name, human: !!human, nation: !!nation, team, color }); p.spawned = true; } const mi = modeInfo(this.settings); this.teamsOn = mi.teams; }

  // ---------- map / ownership ----------
  setOwner(t, no) {
    const old = this.owner[t]; if (old === no) return;
    if (old) { const po = this.players[old], i = this.posIdx[t], last = po.tl.pop(); if (last !== t) { po.tl[i] = last; this.posIdx[last] = i; } po.tiles = po.tl.length; }
    this.owner[t] = no;
    if (no) { const pn = this.players[no]; this.posIdx[t] = pn.tl.length; pn.tl.push(t); pn.tiles = pn.tl.length; }
    this.dirty.push(t); if (this.net) this.delta.push(t, no);
    const b = this.bAt.get(t);
    if (b) { if (no === 0) this.removeBuilding(b, 'lost'); else this.transferBuilding(b, no); }
  }
  canSpawnAt(t, R, ignore = 0) {
    const w = this.w, h = this.h, x0 = t % w, y0 = (t / w) | 0;
    if (this.map.terrain[t] === 0) return false;
    for (let y = y0 - R; y <= y0 + R; y++) for (let x = x0 - R; x <= x0 + R; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const o = this.owner[y * w + x]; if (o && o !== ignore) return false;
    }
    return true;
  }
  claimSpawn(p, t) {
    const w = this.w, R = p.human || p.nation ? 3 : 2, x0 = t % w, y0 = (t / w) | 0;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy > R * R + 1) continue;
      const x = x0 + dx, y = y0 + dy; if (x < 0 || y < 0 || x >= w || y >= this.h) continue;
      const n = y * w + x; if (this.map.terrain[n] !== 0 && this.owner[n] === 0) this.setOwner(n, p.id);
    }
    p.spawned = true; p.spawnTile = t;
  }
  trySpawn(p, t) {
    if (!(t >= 0 && t < this.owner.length) || !this.canSpawnAt(t, 3, p.id)) return false;
    for (const x of p.tl.slice()) this.setOwner(x, 0);
    this.claimSpawn(p, t); return true;
  }
  spawnRandom(p) {
    const ll = this.map.landList;
    for (let i = 0; i < 400; i++) { const t = ll[(Math.random() * ll.length) | 0], R = Math.max(2, 7 - ((i / 60) | 0)); if (this.canSpawnAt(t, R)) { this.claimSpawn(p, t); return true; } }
    return false;
  }
  spawnAIs() {
    for (let i = 1; i < this.players.length; i++) {
      const p = this.players[i]; if (p.human || p.spawned) continue;
      let done = false;
      if (p.spawnHint) {
        const c = this.map.lonLatToTile(p.spawnHint[0], p.spawnHint[1]);
        if (c >= 0) { const cx = c % this.w, cy = (c / this.w) | 0; for (let r = 0; r < 14 && !done; r++) for (let dy = -r; dy <= r && !done; dy++) for (let dx = -r; dx <= r; dx++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= this.w || y >= this.h) continue; if (this.canSpawnAt(y * this.w + x, 3)) { this.claimSpawn(p, y * this.w + x); done = true; break; } } }
      }
      if (!done) this.spawnRandom(p);
      if (!p.spawned) p.alive = false;
    }
  }
  endSpawn() {
    for (let i = 1; i < this.players.length; i++) { const p = this.players[i]; if (p.human && !p.spawned && !this.spawnRandom(p)) p.alive = false; }
    this.phase = 'play'; this.event('Game started - good luck!');
  }

  // ---------- buildings / units ----------
  addBuilding(ownerId, type, t, delay) {
    const p = this.players[ownerId];
    const b = { id: this.nextB++, type, owner: ownerId, tile: t, x: t % this.w, y: (t / this.w) | 0, level: 1, hp: hpFor(1), maxHp: hpFor(1), ready: delay <= 0, readyAt: this.time + delay, dead: false, order: 'light' };
    this.buildings.push(b); this.bAt.set(t, b); this.bMap.set(b.id, b); p.buildings.push(b);
    return b;
  }
  buildingById(id) { const b = this.bMap.get(id); return b && !b.dead ? b : null; }
  unitById(id) { const u = this.uMap.get(id); return u && !u.dead ? u : null; }
  removeBuilding(b, reason) {
    if (b.dead) return;
    b.dead = true; this.bAt.delete(b.tile); this.bMap.delete(b.id);
    const p = this.players[b.owner]; if (p) { const i = p.buildings.indexOf(b); if (i >= 0) p.buildings.splice(i, 1); }
    if (b.tank) b.tank.dead = true; if (b.bomber) b.bomber.dead = true;
    if (reason === 'bomb' || reason === 'destroyed') this.addFx('boom', b.x + 0.5, b.y + 0.5, 1.5, 0.5);
  }
  transferBuilding(b, no) {
    const old = this.players[b.owner]; if (old) { const i = old.buildings.indexOf(b); if (i >= 0) old.buildings.splice(i, 1); }
    if (b.tank) { b.tank.dead = true; b.tank = null; } if (b.bomber) { b.bomber.dead = true; b.bomber = null; }
    b.owner = no; this.players[no].buildings.push(b); b.net = null;
  }
  damageBuilding(b, dmg, by) {
    if (b.dead) return;
    b.hp -= dmg;
    if (b.hp <= 0) {
      this.notify(b.owner, `Your ${BUILDINGS[b.type].name} was destroyed!`, 'bad');
      if (by && by !== b.owner) this.notify(by, `Destroyed enemy ${BUILDINGS[b.type].name}`, 'good');
      const t = b.tile; this.removeBuilding(b, 'destroyed'); void t;
    }
  }
  newUnit(props) { const u = Object.assign({ id: this.nextU++, dead: false }, props); this.units.push(u); this.uMap.set(u.id, u); return u; }
  addFx(type, x, y, r, dur) { const f = { type, x, y, r, dur, age: 0 }; this.effects.push(f); if (this.net) this.fxOut.push([type, x, y, r, dur]); }
  ageEffects(dt) { for (const f of this.effects) f.age += dt; if (this.effects.length) this.effects = this.effects.filter((f) => f.age < f.dur); }

  // delegates (modules call these so they never import each other)
  launchAttack(atk, tgt, troops, opts) { return Combat.launchAttack(this, atk, tgt, troops, opts); }
  launchTransport(p, t, pct) { return GU.launchTransport(this, p, t, pct); }
  launchBomb(p, kind, x, y) { return WP.launchBomb(this, p, kind, x, y); }

  // ---------- main simulation tick (dt = 0.1s) ----------
  tick(dt) {
    this.time += dt; this.ageEffects(dt);
    if (this.isClient || this.phase === 'over') return;
    if (this.phase === 'spawn') {
      this.spawnLeft -= dt;
      const hs = this.players.filter((p) => p && p.human);
      if (hs.length && hs.every((h) => h.spawned) && this.spawnLeft > 3) this.spawnLeft = 3;
      if (this.spawnLeft <= 0) this.endSpawn();
      return;
    }
    for (let i = 1; i < this.players.length; i++) {
      const p = this.players[i]; if (!p.alive || !p.spawned) continue;
      tickEconomy(this, p, dt);
      if (p.ai) Combat.tickBot(this, p, dt);
    }
    Combat.updateAttacks(this, dt);
    for (const b of this.buildings) {
      if (b.dead) continue;
      if (!b.ready) { if (this.time >= b.readyAt) b.ready = true; else continue; }
      switch (b.type) {
        case 'factory': GU.tickTrain(this, b, dt); break;
        case 'port': GU.tickPort(this, b, dt); break;
        case 'tankfactory': GU.tickTankFactory(this, b, dt); break;
        case 'airport': AU.tickAirport(this, b, dt); break;
        case 'artillery': Combat.tickArtillery(this, b, dt); break;
        default: break;
      }
    }
    GU.updateGroundUnits(this, dt); AU.updateAir(this, dt); WP.updateWeapons(this, dt); Combat.updateShells(this, dt);
    if (this.units.some((u) => u.dead)) { for (const u of this.units) if (u.dead) this.uMap.delete(u.id); this.units = this.units.filter((u) => !u.dead); }
    this.buildings = this.buildings.filter((b) => !b.dead);
    this.acc1 += dt; if (this.acc1 >= 1) { this.acc1 -= 1; this.slowTick(); }
  }
  slowTick() {
    this.slowN++;
    for (let i = 1; i < this.players.length; i++) {
      const p = this.players[i]; if (!p.alive) continue;
      if (p.spawned && p.tiles === 0) {
        p.alive = false; this.event(`${this.nameOf(p)} was eliminated`);
        for (const u of this.units) if (u.owner === p.id && u.type !== 'bomb') u.dead = true;
        for (const b of p.buildings.slice()) this.removeBuilding(b, 'lost');
        continue;
      }
      p.dps = p.buildings.filter((b) => b.type === 'defense' && b.ready && !b.dead);
      for (const [id, exp] of p.allies) if (exp !== Infinity && exp <= this.time) { p.allies.delete(id); const o = this.players[id]; if (o) o.allies.delete(p.id); if (p.human) this.notify(p.id, `Alliance with ${this.nameOf(o)} expired`); }
      if (this.slowN % 5 === 0 && p.buildings.length) recomputeNetworks(this, p);
    }
    this.checkWin();
  }
  checkWin() {
    const alive = this.players.filter((p) => p && p.alive && p.spawned);
    const thr = this.settings.winThreshold / 100 * this.map.land;
    let win = null;
    const mk = (ps, name) => ({ name, color: ps[0].color, ids: ps.map((p) => p.id) });
    if (this.teamsOn) {
      const m = new Map(); for (const p of alive) { if (!m.has(p.team)) m.set(p.team, []); m.get(p.team).push(p); }
      for (const [tm, ps] of m) if (ps.reduce((s, p) => s + p.tiles, 0) >= thr) win = mk(ps, 'Team ' + (tm + 1));
      if (!win && m.size === 1 && this.players.length > 2) { const [tm, ps] = [...m][0]; win = mk(ps, 'Team ' + (tm + 1)); }
    } else {
      for (const p of alive) if (p.tiles >= thr) win = mk([p], this.nameOf(p));
      if (!win && alive.length === 1 && this.players.length > 2) win = mk(alive, this.nameOf(alive[0]));
    }
    if (!win && this.settings.gameLength > 0 && this.time >= this.settings.gameLength * 60) {
      const top = [...alive].sort((a, b) => b.tiles - a.tiles)[0]; if (top) win = mk([top], this.nameOf(top));
    }
    if (win) { this.phase = 'over'; this.winner = win; this.hooks.over(win); }
  }
  computeCentroids() {
    const n = this.players.length, sx = new Float64Array(n), sy = new Float64Array(n), c = new Int32Array(n), w = this.w, o = this.owner;
    for (let t = 0; t < o.length; t++) { const k = o[t]; if (k) { sx[k] += t % w; sy[k] += (t / w) | 0; c[k]++; } }
    this.cent = { sx, sy, c };
  }

  // ---------- commands (from local UI or remote peers) ----------
  applyCommand(pid, c) {
    const p = this.players[pid]; if (!p || this.phase === 'over' || !c) return;
    const fail = (m) => this.notify(pid, m || 'Action failed', 'bad');
    const res = (r) => { if (r && r.ok === false) fail(r.msg); return r; };
    if (c.k === 'spawn') { if (this.phase !== 'spawn') return fail('Spawn phase is over'); if (!this.trySpawn(p, c.t)) fail('Cannot spawn there (land only, away from others)'); return; }
    if (c.k === 'cheat') { p.infGold = true; p.infTroops = true; return; }
    if (c.k === 'ratio') { p.troopRatio = Math.max(0, Math.min(1, +c.v)); return; }
    if (c.k === 'allyResp') {
      const key = c.from + '>' + pid; if (!this.pendingAlly.has(key)) return; this.pendingAlly.delete(key);
      const a = this.players[c.from]; if (c.yes && a && a.alive) Combat.formAlliance(this, a, p); else if (a && a.human) this.notify(a.id, `${this.nameOf(p)} declined your alliance`, 'bad'); return;
    }
    if (this.phase !== 'play' || !p.alive) return;
    const inB = (t) => t >= 0 && t < this.owner.length;
    switch (c.k) {
      case 'attack': {
        if (!inB(c.t) || this.map.terrain[c.t] === 0) return;
        const o = this.owner[c.t]; if (o === pid) return;
        if (o && areFriends(this, pid, o)) return fail('Cannot attack an ally');
        if (o && (p.infTroops || this.settings.infiniteTroops)) { Combat.instantAnnex(this, pid, o, c.t); return; }
        const pct = Math.min(100, Math.max(1, c.pct || 40)) / 100, troops = Math.max(1, Math.floor(p.troops * pct));
        if (p.troops < 10) return fail('Not enough troops');
        if (!this.launchAttack(pid, o, troops, {})) { const r = this.launchTransport(p, c.t, pct); if (!r.ok) fail(r.msg || 'No land route - and no sea route'); }
        return;
      }
      case 'boat': if (inB(c.t)) res(this.launchTransport(p, c.t, Math.min(100, Math.max(1, c.pct || 40)) / 100)); return;
      case 'build': { if (!inB(c.t)) return; const r = buildAt(this, p, c.type, c.t); if (!r.ok) fail(r.msg); else if (r.upgraded) this.notify(pid, `${BUILDINGS[c.type].name} upgraded to Lv${r.b.level}`, 'good'); return; }
      case 'upgrade': { const b = this.buildingById(c.bid); const r = upgradeBuilding(this, p, b); if (!r.ok) fail(r.msg); else this.notify(pid, `${BUILDINGS[b.type].name} upgraded to Lv${b.level}`, 'good'); return; }
      case 'bomb': if (inB(c.t)) res(this.launchBomb(p, c.kind, (c.t % this.w) + 0.5, ((c.t / this.w) | 0) + 0.5)); return;
      case 'para': if (inB(c.t)) res(AU.launchParas(this, p, c.t, Math.min(100, Math.max(1, c.pct || 40)) / 100)); return;
      case 'aim': { const b = this.buildingById(c.bid); if (!b) return; if (b.type === 'tankfactory') res(GU.orderTank(this, p, b, c.x0, c.y0, c.x1, c.y1)); else if (b.type === 'airport') res(AU.orderBomber(this, p, b, c.x0, c.y0, c.x1, c.y1)); return; }
      case 'recall': { const b = this.buildingById(c.bid); if (!b) return; if (b.type === 'tankfactory') res(GU.recallTank(this, p, b)); else if (b.type === 'airport') res(AU.recallBomber(this, p, b)); return; }
      case 'tankClass': GU.setTankClass(this, p, this.buildingById(c.bid), c.cls); return;
      case 'warship': res(GU.buyWarship(this, p, this.buildingById(c.bid))); return;
      case 'moveShips': if (inB(c.t)) res(GU.moveWarships(this, p, c.t)); return;
      case 'ally': { const r = Combat.proposeAlliance(this, p, c.to); this.notify(pid, r.msg, r.ok ? 'good' : 'bad'); return; }
      case 'unally': { const o = this.players[c.to]; if (o) Combat.breakAlliance(this, p, o); return; }
      default: return;
    }
  }

  // ---------- network serialisation ----------
  snapshot() {
    const ps = [];
    for (let i = 1; i < this.players.length; i++) {
      const p = this.players[i];
      ps.push([p.id, Math.round(p.troops), Math.round(p.workers), p.infGold ? 1e15 : Math.round(p.gold), p.tiles, p.alive ? 1 : 0, (p.infGold ? 1 : 0) | (p.infTroops ? 2 : 0) | (p.spawned ? 4 : 0), Math.round(p.maxPop), Math.round(p.income), p.troopRatio, [...p.allies.keys()], p.human ? p.bought : 0]);
    }
    const us = this.units.filter((u) => !u.dead).map((u) => [u.id, u.type, +u.x.toFixed(2), +u.y.toFixed(2), u.owner, u.cls || u.kind || '', u.maxHp ? u.hp / u.maxHp : 1, +(u.hdg || 0).toFixed(2), u.tx || 0, u.ty || 0, u.state || '']);
    return { t: 's', time: this.time, phase: this.phase, spawnLeft: this.spawnLeft, doom: this.doomsdaysLaunched, players: ps, units: us };
  }
  applySnapshot(s) {
    this.time = s.time; this.phase = s.phase; this.spawnLeft = s.spawnLeft; this.doomsdaysLaunched = s.doom;
    for (const e of s.players) {
      const p = this.players[e[0]]; if (!p) continue;
      p.troops = e[1]; p.workers = e[2]; p.gold = e[3]; p.tiles = e[4]; p.alive = !!e[5]; p.infGold = !!(e[6] & 1); p.infTroops = !!(e[6] & 2); p.spawned = !!(e[6] & 4);
      p.maxPop = e[7]; p.income = e[8]; p.troopRatio = e[9]; p.allies = new Map(e[10].map((id) => [id, Infinity])); if (e[11]) p.bought = e[11];
    }
    this.units = s.units.map((e) => ({ id: e[0], type: e[1], x: e[2], y: e[3], owner: e[4], cls: e[5], kind: e[5], hp: e[6], maxHp: 1, hdg: e[7], tx: e[8], ty: e[9], state: e[10] }));
  }
  buildingsSnapshot() { return { t: 'b', list: this.buildings.filter((b) => !b.dead).map((b) => [b.id, b.type, b.owner, b.tile, b.level, Math.round(b.hp), b.maxHp, b.ready ? 1 : 0, b.order || '', Math.round(b.prog || 0), b.progMax || 0, b.tank && !b.tank.dead ? b.tank.state : '', b.bomber && !b.bomber.dead ? b.bomber.state : '']) }; }
  applyBuildings(list) {
    this.buildings = []; this.bAt.clear(); this.bMap.clear();
    for (let i = 1; i < this.players.length; i++) this.players[i].buildings = [];
    for (const e of list) {
      const p = this.players[e[2]]; if (!p) continue;
      const b = { id: e[0], type: e[1], owner: e[2], tile: e[3], x: e[3] % this.w, y: (e[3] / this.w) | 0, level: e[4], hp: e[5], maxHp: e[6], ready: !!e[7], order: e[8], prog: e[9], progMax: e[10], tank: e[11] ? { state: e[11], dead: false } : null, bomber: e[12] ? { state: e[12], dead: false } : null, dead: false };
      this.buildings.push(b); this.bAt.set(b.tile, b); this.bMap.set(b.id, b); p.buildings.push(b);
    }
  }
  applyDelta(d) { for (let i = 0; i < d.length; i += 2) { this.owner[d[i]] = d[i + 1]; this.dirty.push(d[i]); } }
}

/* =====================================================================
   RENDERER (crisp pixel look: nearest-neighbour scaling, no smoothing)
   ===================================================================== */
export class Renderer {
  constructor(canvas, game) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.game = game;
    this.mapCanvas = document.createElement('canvas'); this.mapCanvas.width = game.w; this.mapCanvas.height = game.h;
    this.mctx = this.mapCanvas.getContext('2d'); this.img = this.mctx.createImageData(game.w, game.h);
    this.seen = new Uint32Array(game.w * game.h); this.stamp = 0;
    this.cam = { x: 0, y: 0, z: 3 }; this.ov = {}; this.mini = null;
    for (let t = 0; t < game.w * game.h; t++) this.paint(t);
    this.mctx.putImageData(this.img, 0, 0);
    this.resize(); this.fit();
  }
  resize() { this.canvas.width = window.innerWidth; this.canvas.height = window.innerHeight; this.clamp(); }
  fit() { const g = this.game; this.minZ = Math.min(this.canvas.width / g.w, this.canvas.height / g.h) * 0.9; this.cam.z = this.minZ * 1.05; this.cam.x = (this.canvas.width - g.w * this.cam.z) / 2; this.cam.y = (this.canvas.height - g.h * this.cam.z) / 2; }
  clamp() {
    const g = this.game, c = this.cam, cw = this.canvas.width, ch = this.canvas.height, mw = g.w * c.z, mh = g.h * c.z;
    this.minZ = Math.min(cw / g.w, ch / g.h) * 0.9;
    c.x = mw <= cw ? (cw - mw) / 2 : Math.min(60, Math.max(cw - mw - 60, c.x));
    c.y = mh <= ch ? (ch - mh) / 2 : Math.min(60, Math.max(ch - mh - 60, c.y));
  }
  screenToTile(sx, sy) { const x = (sx - this.cam.x) / this.cam.z, y = (sy - this.cam.y) / this.cam.z, g = this.game; const ix = Math.floor(x), iy = Math.floor(y); return { x, y, t: (ix < 0 || iy < 0 || ix >= g.w || iy >= g.h) ? -1 : iy * g.w + ix }; }
  zoomAt(sx, sy, f) { const c = this.cam, nz = Math.max(this.minZ, Math.min(40, c.z * f)), k = nz / c.z; c.x = sx - (sx - c.x) * k; c.y = sy - (sy - c.y) * k; c.z = nz; this.clamp(); }
  centerOn(x, y, z) { if (z) this.cam.z = z; this.cam.x = this.canvas.width / 2 - x * this.cam.z; this.cam.y = this.canvas.height / 2 - y * this.cam.z; this.clamp(); }

  paint(t) {
    const g = this.game, w = g.w, d = this.img.data, o = g.owner[t], b = g.map.baseRGB, i = t * 4, j = t * 3;
    let r = b[j], gg = b[j + 1], bb = b[j + 2];
    if (o) {
      const p = g.players[o];
      if (p) {
        const c = p.rgb; r = r * 0.35 + c[0] * 0.65; gg = gg * 0.35 + c[1] * 0.65; bb = bb * 0.35 + c[2] * 0.65;
        const x = t % w, y = (t / w) | 0, ow = g.owner;
        if ((x > 0 && ow[t - 1] !== o) || (x < w - 1 && ow[t + 1] !== o) || (y > 0 && ow[t - w] !== o) || (y < g.h - 1 && ow[t + w] !== o)) { r = c[0] * 0.55; gg = c[1] * 0.55; bb = c[2] * 0.55; }
      }
    }
    d[i] = r; d[i + 1] = gg; d[i + 2] = bb; d[i + 3] = 255;
  }
  repaintDirty() {
    const g = this.game; if (!g.dirty.length) return;
    const w = g.w, h = g.h, st = ++this.stamp, seen = this.seen;
    if (g.dirty.length > w * h / 3) { for (let t = 0; t < w * h; t++) this.paint(t); }
    else for (const t of g.dirty) {
      const x = t % w, y = (t / w) | 0;
      const m = (tt) => { if (seen[tt] !== st) { seen[tt] = st; this.paint(tt); } };
      m(t); if (x > 0) m(t - 1); if (x < w - 1) m(t + 1); if (y > 0) m(t - w); if (y < h - 1) m(t + w);
    }
    g.dirty.length = 0; this.mctx.putImageData(this.img, 0, 0);
  }

  draw() {
    const g = this.game, ctx = this.ctx, z = this.cam.z, cw = this.canvas.width, ch = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#0c1a2e'; ctx.fillRect(0, 0, cw, ch);
    this.repaintDirty();
    ctx.drawImage(this.mapCanvas, Math.round(this.cam.x), Math.round(this.cam.y), Math.round(g.w * z), Math.round(g.h * z));
    if (!g.cent || g.centT !== Math.floor(g.time / 2)) { g.computeCentroids(); g.centT = Math.floor(g.time / 2); }
    this.drawLabels(); this.drawBuildings(); this.drawUnits(); this.drawEffects(); this.drawOverlay(); this.drawMini();
  }
  sx(x) { return x * this.cam.z + this.cam.x; } sy(y) { return y * this.cam.z + this.cam.y; }
  drawLabels() {
    const g = this.game, ctx = this.ctx, z = this.cam.z, cen = g.cent; if (!cen) return;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (let i = 1; i < g.players.length; i++) {
      const p = g.players[i]; if (!p.alive || p.tiles < 12 || !cen.c[i]) continue;
      const name = g.nameOf(p), avail = Math.sqrt(p.tiles) * z * 1.5, size = Math.min(24, avail / Math.max(3, name.length) * 1.1);
      if (size < 7) continue;
      const x = this.sx(cen.sx[i] / cen.c[i] + 0.5), y = this.sy(cen.sy[i] / cen.c[i] + 0.5);
      if (x < -100 || y < -50 || x > this.canvas.width + 100 || y > this.canvas.height + 50) continue;
      ctx.font = `${size}px "Press Start 2P", monospace`; ctx.lineWidth = Math.max(2, size / 5); ctx.strokeStyle = '#000'; ctx.fillStyle = '#fff';
      ctx.strokeText(name, x, y); ctx.fillText(name, x, y);
      if (size >= 9) { const s2 = size * 0.75; ctx.font = `${s2}px "VT323", monospace`; const tr = fmt(p.troops); ctx.lineWidth = 3; ctx.strokeText(tr, x, y + size * 0.95); ctx.fillStyle = '#ffe9a0'; ctx.fillText(tr, x, y + size * 0.95); }
    }
  }
  drawBuildings() {
    const g = this.game, ctx = this.ctx, z = this.cam.z, s = Math.max(12, Math.min(30, z * 3.2)), cw = this.canvas.width, ch = this.canvas.height;
    for (const b of g.buildings) {
      if (b.dead) continue;
      const x = this.sx(b.x + 0.5), y = this.sy(b.y + 0.5); if (x < -s || y < -s || x > cw + s || y > ch + s) continue;
      const p = g.players[b.owner]; if (!p) continue;
      const icon = getIcon(b.type, p.color);
      ctx.globalAlpha = b.ready ? 1 : 0.45; ctx.drawImage(icon, Math.round(x - s / 2), Math.round(y - s / 2), s, s); ctx.globalAlpha = 1;
      if (b.level > 1 && s >= 14) { ctx.font = '8px "Press Start 2P", monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = '#000'; ctx.fillText('L' + b.level, x + s / 2 - 13, y + s / 2 - 8); ctx.fillStyle = '#ffd23f'; ctx.fillText('L' + b.level, x + s / 2 - 14, y + s / 2 - 9); }
      if (b.hp < b.maxHp) { ctx.fillStyle = '#000'; ctx.fillRect(x - s / 2, y + s / 2 + 1, s, 4); ctx.fillStyle = b.hp / b.maxHp > 0.4 ? '#58c26a' : '#e04848'; ctx.fillRect(x - s / 2 + 1, y + s / 2 + 2, (s - 2) * b.hp / b.maxHp, 2); }
    }
  }
  drawUnits() {
    const g = this.game, ctx = this.ctx, z = this.cam.z, s = Math.max(9, Math.min(24, z * 2.4));
    for (const u of g.units) {
      if (u.dead) continue;
      const x = this.sx(u.x), y = this.sy(u.y), p = g.players[u.owner];
      if (x < -40 || y < -40 || x > this.canvas.width + 40 || y > this.canvas.height + 40) continue;
      if (u.type === 'shell') { ctx.fillStyle = '#ffe9a0'; ctx.fillRect(x - 2, y - 2, 4, 4); continue; }
      if (u.type === 'bomb') {
        const sx = this.sx(u.sx !== undefined ? u.sx : u.x), sy = this.sy(u.sy !== undefined ? u.sy : u.y);
        ctx.strokeStyle = 'rgba(255,200,80,.6)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(x, y); ctx.stroke();
        ctx.fillStyle = u.kind === 'doomsday' ? '#ff2a2a' : u.kind === 'hydrogen' ? '#ffa02a' : '#fff'; const r = u.kind === 'doomsday' ? 7 : 4; ctx.fillRect(x - r, y - r, r * 2, r * 2); continue;
      }
      const col = p ? p.color : '#fff';
      let key = u.type, size = s;
      if (u.type === 'trade' || u.type === 'transport') { key = 'ship'; size = s * 0.8; } else if (u.type === 'warship') { key = 'ship'; size = s * 1.15; }
      else if (u.type === 'plane') { key = 'plane'; size = s * 0.85; } else if (u.type === 'bomber') { key = 'plane'; size = s * 1.3; } else if (u.type === 'para') key = 'para';
      if (u.type === 'tank') size = s * (u.cls === 'superheavy' ? 1.5 : u.cls === 'heavy' ? 1.25 : 1);
      const icon = getIcon(key, col);
      if (key === 'plane') { ctx.save(); ctx.translate(x, y); ctx.rotate(u.hdg || 0); ctx.drawImage(icon, -size / 2, -size / 2, size, size); ctx.restore(); }
      else ctx.drawImage(icon, Math.round(x - size / 2), Math.round(y - size / 2), size, size);
      if (u.maxHp && u.hp < u.maxHp) { ctx.fillStyle = '#000'; ctx.fillRect(x - size / 2, y + size / 2, size, 3); ctx.fillStyle = '#58c26a'; ctx.fillRect(x - size / 2, y + size / 2, size * Math.max(0, u.hp / u.maxHp), 3); }
    }
  }
  drawEffects() {
    const g = this.game, ctx = this.ctx, z = this.cam.z;
    for (const f of g.effects) {
      if (f.type !== 'boom') continue;
      const k = f.age / f.dur, r = Math.max(3, f.r * z * (0.25 + 0.75 * Math.min(1, k * 1.5))), x = this.sx(f.x), y = this.sy(f.y);
      ctx.globalAlpha = Math.max(0, 1 - k) * 0.7; ctx.fillStyle = k < 0.4 ? '#fff' : '#ff9a2a';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.globalAlpha = Math.max(0, 1 - k); ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3; ctx.strokeRect(x - r * 1.15, y - r * 1.15, r * 2.3, r * 2.3);
      ctx.globalAlpha = 1;
    }
  }
  drawOverlay() {
    const g = this.game, ctx = this.ctx, z = this.cam.z, ov = this.ov || {}, me = g.players[g.localId];
    if (g.phase === 'spawn' && me && me.spawned && me.spawnTile !== undefined) {
      const x = this.sx((me.spawnTile % g.w) + 0.5), y = this.sy(((me.spawnTile / g.w) | 0) + 0.5), r = (14 + 4 * Math.sin(performance.now() / 150)) * Math.max(1, z / 4);
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3; ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    }
    if (ov.selId) {
      const b = g.buildingById(ov.selId);
      if (b) {
        const x = this.sx(b.x + 0.5), y = this.sy(b.y + 0.5), s = Math.max(12, Math.min(30, z * 3.2)) + 6;
        ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2; ctx.strokeRect(x - s / 2, y - s / 2, s, s);
        let rng = 0;
        if (b.type === 'artillery') rng = Combat.artilleryRange(g, b); else if (b.type === 'sam') rng = WP.samRange(g, b);
        if (rng) { ctx.strokeStyle = 'rgba(255,210,63,.6)'; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.arc(x, y, rng * z, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); }
      }
    }
    if (ov.aim) {
      const a = ov.aim, sel = ov.selId ? g.buildingById(ov.selId) : null;
      let wdt = 3; if (sel && sel.type === 'tankfactory') wdt = GU.TANKS[sel.order || 'light'].width; else wdt = 3;
      ctx.lineCap = 'butt'; ctx.strokeStyle = 'rgba(255,210,63,.35)'; ctx.lineWidth = Math.max(3, wdt * z);
      ctx.beginPath(); ctx.moveTo(this.sx(a.x0), this.sy(a.y0)); ctx.lineTo(this.sx(a.x1), this.sy(a.y1)); ctx.stroke();
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(this.sx(a.x0), this.sy(a.y0)); ctx.lineTo(this.sx(a.x1), this.sy(a.y1)); ctx.stroke();
      ctx.fillStyle = '#ffd23f'; ctx.fillRect(this.sx(a.x1) - 4, this.sy(a.y1) - 4, 8, 8);
    }
    const hv = ov.hover;
    if (hv && hv.t >= 0 && ov.mode && !ov.aim) {
      const m = ov.mode, hx = this.sx(Math.floor(hv.x)), hy = this.sy(Math.floor(hv.y)), hs = Math.max(z, 4);
      if (m.kind === 'place') {
        const ok = me && canBuildAt(g, me, m.type, hv.t).ok; const icon = getIcon(m.type, me ? me.color : '#fff'), s = Math.max(12, Math.min(30, z * 3.2));
        ctx.globalAlpha = 0.75; ctx.drawImage(icon, hx + hs / 2 - s / 2, hy + hs / 2 - s / 2, s, s); ctx.globalAlpha = 1;
        ctx.strokeStyle = ok ? '#58c26a' : '#e04848'; ctx.lineWidth = 2; ctx.strokeRect(hx - 1, hy - 1, hs + 2, hs + 2);
      } else if (m.kind === 'bomb') {
        const r = WP.bombRadius(g, m.bomb, hv.x, hv.y, g.localId) * z;
        ctx.strokeStyle = '#ff4040'; ctx.fillStyle = 'rgba(255,60,40,.2)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(this.sx(hv.x), this.sy(hv.y), r, 0, 6.283); ctx.fill(); ctx.stroke();
      } else { ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2; ctx.strokeRect(hx - 2, hy - 2, hs + 4, hs + 4); }
    }
  }
  drawMini() {
    if (!this.mini) return;
    const g = this.game, m = this.mini, mc = m.getContext('2d'), c = this.cam, z = c.z;
    mc.imageSmoothingEnabled = false; mc.drawImage(this.mapCanvas, 0, 0, m.width, m.height);
    const k = m.width / g.w;
    mc.strokeStyle = '#fff'; mc.lineWidth = 1;
    mc.strokeRect(-c.x / z * k, -c.y / z * k, this.canvas.width / z * k, this.canvas.height / z * k);
  }
}

/* =====================================================================
   MENU / LOBBY / SESSION FLOW
   ===================================================================== */
const state = { role: null, settings: cloneSettings(DEFAULT_SETTINGS), name: 'Commander', hostNet: null, clientNet: null, game: null, session: null, ui: null, pendingCheat: false, lobbyPlayers: [] };

function showScreen(id) { for (const s of ['screenMenu', 'screenLobby', 'screenGame']) $(s).classList.toggle('hidden', s !== id); }
function getName() { return ($('nameInput').value || 'Commander').trim().slice(0, 16) || 'Commander'; }

function renderPlayers(list) {
  const names = list || [state.name + ' (host)', ...(state.hostNet ? state.hostNet.peers().map((p) => p.name) : [])];
  state.lobbyPlayers = names;
  $('playerList').innerHTML = names.map((n) => `<li>&#9632; ${n.replace(/[<>&]/g, '')}</li>`).join('');
}
function broadcastLobby() { if (state.hostNet) state.hostNet.broadcast({ t: 'lobby', settings: state.settings, players: state.lobbyPlayers }); }

async function createLobby() {
  state.name = getName(); state.role = 'host';
  showScreen('screenLobby');
  $('btnStart').classList.remove('hidden');
  renderLobbySettings($('lobbySettings'), state.settings, { onChange: broadcastLobby });
  renderPlayers();
  const hn = new HostNet(); state.hostNet = hn;
  hn.on('join', () => { renderPlayers(); broadcastLobby(); }).on('leave', () => { renderPlayers(); broadcastLobby(); })
    .on('cmd', (peerId, c) => { const g = state.game; if (!g) return; const p = g.players.find((x) => x && x.peerId === peerId); if (p) g.applyCommand(p.id, c); });
  $('inviteCode').textContent = '...';
  try { const code = await hn.open(); $('inviteCode').textContent = code; $('lobbyMsg').textContent = 'Share the code - friends join via JOIN on the menu.'; $('lobbyMsg').style.color = '#8fd18f'; }
  catch (e) { $('inviteCode').textContent = 'OFFLINE'; $('lobbyMsg').textContent = 'Invite codes unavailable (' + (e.message || e) + '). Solo play still works.'; }
}

async function joinLobby() {
  const code = $('joinInput').value.trim().toUpperCase();
  if (!code) { $('menuMsg').textContent = 'Enter an invite code'; return; }
  state.name = getName(); $('menuMsg').textContent = 'Connecting...'; $('menuMsg').style.color = '#8fb1ee';
  const cn = new ClientNet(); state.clientNet = cn; state.role = 'client';
  cn.on('lobby', (m) => { renderLobbySettings($('lobbySettings'), m.settings, { readonly: true }); renderPlayers(m.players); })
    .on('start', (m) => startClientGame(m))
    .on('closed', () => { if (!state.game) { toast('Host disconnected', 'bad'); setTimeout(() => location.reload(), 1200); } else toast('Host disconnected', 'bad'); });
  try {
    await cn.connect(code, state.name);
    showScreen('screenLobby'); $('btnStart').classList.add('hidden'); $('inviteCode').textContent = code;
    $('lobbyMsg').textContent = 'Connected! Waiting for the host to start...'; $('lobbyMsg').style.color = '#8fd18f';
  } catch (e) { $('menuMsg').style.color = '#ff9b9b'; $('menuMsg').textContent = e.message || 'Could not connect'; cn.close(); }
}

function startHostGame() {
  const s = cloneSettings(state.settings), game = new Game(s);
  const hn = state.hostNet;
  game.net = !!hn; // record tile deltas from the very first spawn so clients stay in sync
  const me = game.addPlayer({ name: state.name, human: true }); game.localId = me.id;
  const peers = hn ? hn.peers() : [];
  const pidOf = new Map();
  for (const pr of peers) { const p = game.addPlayer({ name: pr.name, human: true, peerId: pr.id }); pidOf.set(pr.id, p.id); }
  game.populateAI(); game.assignTeams(); game.finalizeColors(); game.spawnAIs();
  if (s.randomSpawn) { for (const p of game.players) if (p && p.human) game.spawnRandom(p); game.phase = 'play'; game.event('Game started - good luck!'); }
  if (hn) { game.net = true; for (const pr of peers) hn.sendTo(pr.id, { t: 'start', settings: s, roster: game.roster(), you: pidOf.get(pr.id), phase: game.phase, spawnLeft: game.spawnLeft }); }
  beginSession(game, 'host');
}
function startClientGame(m) {
  const game = new Game(m.settings, true);
  game.loadRoster(m.roster); game.localId = m.you; game.phase = m.phase; game.spawnLeft = m.spawnLeft;
  const cn = state.clientNet;
  cn.on('d', (d) => { game.applyDelta(d.d); for (const f of d.fx || []) game.addFx(...f); })
    .on('s', (s) => game.applySnapshot(s))
    .on('b', (b) => game.applyBuildings(b.list))
    .on('r', (r) => { rleDecode(r.o, game.owner); for (let t = 0; t < game.owner.length; t++) game.dirty.push(t); })
    .on('evt', (e) => state.ui && state.ui.logEvent(e.text, e.kind))
    .on('toast', (e) => toast(e.text, e.kind))
    .on('over', (e) => { game.phase = 'over'; state.ui && state.ui.showEnd(e.winner); })
    .on('ally', (e) => state.ui && state.ui.askAlly(e.from));
  beginSession(game, 'client');
}

function beginSession(game, role) {
  showScreen('screenGame'); state.game = game;
  const renderer = new Renderer($('gameCanvas'), game);
  const net = role === 'host' ? state.hostNet : state.clientNet;
  const session = {
    game, renderer, role, net, localId: game.localId,
    send(c) { if (role === 'client') net.sendCmd(c); else game.applyCommand(game.localId, c); },
    leave() { location.reload(); },
  };
  state.session = session;
  const ui = createUI(session); state.ui = ui;
  game.hooks = {
    notify(pid, text, kind) { if (pid === game.localId) toast(text, kind); else { const p = game.players[pid]; if (p && p.peerId && net) net.sendTo(p.peerId, { t: 'toast', text, kind }); } },
    event(text, kind) { ui.logEvent(text, kind); if (role === 'host' && net) net.broadcast({ t: 'evt', text, kind }); },
    askAlly(toId, fromId) { if (toId === game.localId) ui.askAlly(fromId); else { const p = game.players[toId]; if (p && p.peerId && net) net.sendTo(p.peerId, { t: 'ally', from: fromId }); } },
    over(w) { ui.showEnd(w); if (net) net.broadcast({ t: 'over', winner: w }); },
  };
  if (state.pendingCheat) { session.send({ k: 'cheat' }); state.pendingCheat = false; }
  // focus camera on own spawn (or map centre)
  renderer.fit();
  window.addEventListener('resize', () => { renderer.resize(); ui.onResize && ui.onResize(); });

  // simulation loop (setInterval keeps running in background tabs)
  let last = performance.now(), acc = 0, n = 0;
  setInterval(() => {
    const now = performance.now(); acc += (now - last) / 1000; last = now; if (acc > 2) acc = 2;
    while (acc >= 0.1) {
      game.tick(0.1); acc -= 0.1; n++;
      if (role === 'host' && net && game.net) {
        if (n % 2 === 0) {
          if (game.delta.length || game.fxOut.length) { net.broadcast({ t: 'd', d: game.delta, fx: game.fxOut }); game.delta = []; game.fxOut = []; }
          net.broadcast(game.snapshot());
        }
        if (n % 10 === 0) net.broadcast(game.buildingsSnapshot());
        if (n % 150 === 0) net.broadcast({ t: 'r', o: rleEncode(game.owner) });
      } else if (role === 'host') { game.delta.length = 0; game.fxOut.length = 0; }
    }
  }, 50);
  let lf = performance.now();
  const frame = (now) => { const dt = Math.min(0.1, (now - lf) / 1000); lf = now; ui.update(dt); renderer.draw(); requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
}

// ---------- boot ----------
installCheatListener(() => {
  if (state.session) state.session.send({ k: 'cheat' }); else state.pendingCheat = true;
  toast('CHEAT ACTIVATED: INFINITE GOLD & TROOPS', 'cheat');
  // the final "8" of the code also selects the Tank Factory hotkey - cancel that build mode
  setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })), 0);
});
$('btnCreate').onclick = createLobby;
$('btnJoin').onclick = joinLobby;
$('joinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinLobby(); });
$('btnStart').onclick = startHostGame;
$('btnBack').onclick = () => location.reload();
$('btnCopy').onclick = () => { const c = $('inviteCode').textContent; if (navigator.clipboard) navigator.clipboard.writeText(c).then(() => toast('Invite code copied', 'good')); };

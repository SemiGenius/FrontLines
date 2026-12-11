// groundUnits.js - tanks (bulldozer swaths), trains, and naval units (trade ships, transports, warships).
import { TERRAIN, findWaterPath, adjWater } from './earthMap.js';
import { areFriends, maxPopulation, priceOf, canAfford, spend, recordPurchase, industrialScale, fmt } from './economy.js';
import { isEnabled } from './buildings.js';

export const TANKS = {
  light:      { name: 'Light',      base: 5000,    pct: 0.005, build: 45,   speed: 3.2, width: 3 },
  medium:     { name: 'Medium',     base: 15000,   pct: 0.03,  build: 100,  speed: 2.4, width: 5 },
  heavy:      { name: 'Heavy',      base: 150000,  pct: 0.08,  build: 360,  speed: 1.6, width: 9 },
  superheavy: { name: 'Superheavy', base: 1500000, pct: 0.15,  build: 1500, speed: 1.0, width: 15 },
};
export const tankValue = (game, p, cls) => TANKS[cls].base + TANKS[cls].pct * maxPopulation(game, p);

// ------------- Tanks -------------
export function tickTankFactory(game, b, dt) {
  if (b.tank && b.tank.dead) b.tank = null;
  if (b.tank) { b.prog = 0; return; }
  const p = game.players[b.owner]; if (!p) return;
  b.order = b.order || 'light';
  const def = TANKS[b.order], scale = industrialScale(b);
  b.scale = scale; b.progMax = def.build;
  b.prog = (b.prog || 0) + dt * scale * (game.settings.instantBuild ? 20 : 1);
  if (b.prog >= def.build) {
    b.prog = 0;
    const hp = tankValue(game, p, b.order);
    b.tank = game.newUnit({ type: 'tank', owner: p.id, cls: b.order, x: b.x + 0.5, y: b.y + 0.5, hp, maxHp: hp, home: b.id, wps: [], state: 'idle', hdg: 0 });
    game.notify(p.id, `${def.name} tank ready (${fmt(hp)} troop-equiv.)`, 'good');
  }
}
export function setTankClass(game, p, b, cls) {
  if (!b || b.owner !== p.id || b.type !== 'tankfactory' || !TANKS[cls]) return;
  b.order = cls;
}
export function orderTank(game, p, b, x0, y0, x1, y1) {
  if (!b || b.owner !== p.id || b.type !== 'tankfactory') return { ok: false, msg: 'Select a Tank Factory' };
  const u = b.tank;
  if (!u || u.dead) return { ok: false, msg: 'No tank ready at this factory' };
  if (u.state !== 'idle') return { ok: false, msg: 'Tank is already deployed' };
  const cl = (v, m) => Math.max(0.5, Math.min(m - 0.5, v));
  u.wps = [{ x: cl(x0, game.w), y: cl(y0, game.h) }, { x: cl(x1, game.w), y: cl(y1, game.h) }];
  u.state = 'out';
  return { ok: true };
}
export function recallTank(game, p, b) {
  if (b && b.tank && !b.tank.dead && b.owner === p.id) { b.tank.state = 'return'; b.tank.wps = []; return { ok: true }; }
  return { ok: false, msg: 'No tank to recall' };
}

function updateTank(game, u, dt) {
  const home = game.buildingById(u.home);
  if (!home || home.dead || home.owner !== u.owner) { u.dead = true; return; }
  const def = TANKS[u.cls];
  if (u.state === 'idle') { u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.02 * dt); u.x = home.x + 0.5; u.y = home.y + 0.5; return; }
  if (u.state === 'out' && u.hp < u.maxHp * 0.35) { u.state = 'return'; u.wps = []; game.notify(u.owner, 'Tank damaged - returning to factory', 'bad'); }
  let tx, ty;
  if (u.state === 'out') { if (!u.wps.length) { u.state = 'return'; return; } tx = u.wps[0].x; ty = u.wps[0].y; }
  else { tx = home.x + 0.5; ty = home.y + 0.5; }
  const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy), step = def.speed * dt;
  const ox = u.x, oy = u.y;
  if (d <= step) {
    u.x = tx; u.y = ty;
    if (u.state === 'out') u.wps.shift(); else { u.state = 'idle'; return; }
  } else { u.x += dx / d * step; u.y += dy / d * step; }
  if (d > 0.001) u.hdg = Math.atan2(dy, dx);
  const t = Math.floor(u.y) * game.w + Math.floor(u.x);
  if (game.map.terrain[t] === 0) { u.x = ox; u.y = oy; u.state = 'return'; u.wps = []; return; }
  if (u.state === 'out') sweep(game, u, def);
}
function sweep(game, u, def) {
  const px = -Math.sin(u.hdg), py = Math.cos(u.hdg), half = (def.width - 1) / 2, w = game.w, h = game.h;
  for (let k = -half; k <= half + 0.01; k += 0.7) {
    const x = Math.floor(u.x + px * k), y = Math.floor(u.y + py * k);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const t = y * w + x, tt = game.map.terrain[t];
    if (tt === 0) continue;
    const o = game.owner[t];
    if (o === u.owner || (o && areFriends(game, u.owner, o))) continue;
    if (o) {
      const v = game.players[o], dens = v.troops / Math.max(1, v.tiles), cost = dens * 0.35 * TERRAIN[tt].def;
      if (u.hp <= cost) { u.hp = 0; break; }
      u.hp -= cost; v.troops = Math.max(0, v.troops - dens * 0.8);
    }
    game.setOwner(t, u.owner);
  }
  if (u.hp <= 0) { u.dead = true; game.addFx('boom', u.x, u.y, 2, 0.6); game.notify(u.owner, 'Your tank was destroyed!', 'bad'); }
}

// ------------- Trains (visual + gold) -------------
export function tickTrain(game, b, dt) {
  if (b.train && !b.train.dead) return;
  b.tt = (b.tt || 0) + dt;
  if (b.tt < 22 / b.level) return;
  b.tt = 0;
  const p = game.players[b.owner]; if (!p) return;
  const opts = p.buildings.filter((o) => o !== b && !o.dead && o.ready && ['city', 'factory', 'port'].includes(o.type) && Math.hypot(o.x - b.x, o.y - b.y) < 140 * game.scale && Math.hypot(o.x - b.x, o.y - b.y) > 3);
  if (!opts.length) return;
  const d = opts[(Math.random() * opts.length) | 0];
  b.train = game.newUnit({ type: 'train', owner: p.id, x: b.x + 0.5, y: b.y + 0.5, tx: d.x + 0.5, ty: d.y + 0.5, hdg: 0, level: b.level });
}

// ------------- Naval helpers -------------
function followPath(game, u, dt, speed) {
  let step = speed * dt;
  while (step > 0 && u.pi < u.path.length) {
    const t = u.path[u.pi], tx = (t % game.w) + 0.5, ty = ((t / game.w) | 0) + 0.5, dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
    if (d <= step) { u.x = tx; u.y = ty; u.pi++; step -= d; } else { u.x += dx / d * step; u.y += dy / d * step; u.hdg = Math.atan2(dy, dx); step = 0; }
  }
  return u.pi >= u.path.length;
}

// ------------- Ports: trade ships -------------
export function tickPort(game, b, dt) {
  b.ships = (b.ships || []).filter((s) => !s.dead);
  b.pt = (b.pt || 0) + dt;
  if (b.pt < 34 / b.level || b.ships.length >= Math.min(3, b.level + 1)) return;
  b.pt = 0;
  b.bad = b.bad || new Set();
  const ports = game.buildings.filter((o) => o !== b && o.type === 'port' && o.ready && !o.dead && !b.bad.has(o.id));
  if (!ports.length) return;
  const friendly = ports.filter((o) => areFriends(game, b.owner, o.owner));
  const pool = (friendly.length && Math.random() < 0.75) ? friendly : ports;
  const d = pool[(Math.random() * pool.length) | 0];
  const a0 = adjWater(game.map, b.tile), a1 = adjWater(game.map, d.tile);
  const path = findWaterPath(game.map, a0, a1);
  if (!path) { b.bad.add(d.id); return; }
  const s = game.newUnit({ type: 'trade', owner: b.owner, x: (a0 % game.w) + 0.5, y: ((a0 / game.w) | 0) + 0.5, path, pi: 0, hdg: 0, src: b.id, dst: d.id, value: (6000 + path.length * 140) * (1 + 0.25 * (b.level - 1)), hp: 40, maxHp: 40 });
  b.ships.push(s);
}

// ------------- Transports (amphibious landings) -------------
function nearestShore(game, tx, ty, p) {
  const w = game.w, h = game.h, map = game.map;
  for (let r = 0; r <= 25; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = tx + dx, y = ty + dy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const t = y * w + x;
      if (map.terrain[t] === 0 || game.owner[t] === p.id) continue;
      if (game.owner[t] && areFriends(game, p.id, game.owner[t])) continue;
      if (adjWater(map, t) >= 0) return t;
    }
  }
  return -1;
}
export function launchTransport(game, p, target, pct) {
  const w = game.w, map = game.map;
  if (map.terrain[target] === 0) return { ok: false, msg: 'Target is water' };
  const landT = nearestShore(game, target % w, (target / w) | 0, p);
  if (landT < 0) return { ok: false, msg: 'No landing site near target' };
  const w1 = adjWater(map, landT), lx = landT % w, ly = (landT / w) | 0;
  let best = -1, bd = 1e9;
  for (let i = 0; i < Math.min(500, p.tl.length); i++) {
    const t = p.tl.length > 500 ? p.tl[(Math.random() * p.tl.length) | 0] : p.tl[i];
    const d = Math.hypot((t % w) - lx, ((t / w) | 0) - ly);
    if (d < bd && adjWater(map, t) >= 0) { bd = d; best = t; }
  }
  if (best < 0) return { ok: false, msg: 'You have no coastline to launch from' };
  const w0 = adjWater(map, best), path = findWaterPath(map, w0, w1);
  if (!path) return { ok: false, msg: 'No sea route to target' };
  const troops = Math.floor(p.troops * pct);
  if (troops < 100) return { ok: false, msg: 'Not enough troops' };
  if (!(p.infTroops || game.settings.infiniteTroops)) p.troops -= troops;
  game.newUnit({ type: 'transport', owner: p.id, x: (w0 % w) + 0.5, y: ((w0 / w) | 0) + 0.5, path, pi: 0, hdg: 0, troops, landT, hp: 30, maxHp: 30 });
  return { ok: true };
}
function landTransport(game, u) {
  const p = game.players[u.owner]; u.dead = true;
  if (!p || !p.alive) return;
  const T = u.landT, o = game.owner[T];
  if (o === u.owner) { p.troops += u.troops; return; }
  if (o && areFriends(game, u.owner, o)) { p.troops += u.troops; return; }
  let troops = u.troops;
  if (o) {
    const v = game.players[o], dens = v.troops / Math.max(1, v.tiles), cost = dens * TERRAIN[game.map.terrain[T]].def;
    if (troops < cost) { game.notify(u.owner, 'Landing party was wiped out!', 'bad'); return; }
    troops -= cost; v.troops = Math.max(0, v.troops - dens * 0.8);
  }
  game.setOwner(T, u.owner);
  game.launchAttack(u.owner, o, troops, { seeds: [T], prepaid: true });
}

// ------------- Warships -------------
export function buyWarship(game, p, port) {
  if (!isEnabled(game, 'warship')) return { ok: false, msg: 'Warships are disabled' };
  if (!port || port.type !== 'port' || port.owner !== p.id || !port.ready) return { ok: false, msg: 'Select one of your ports' };
  const price = priceOf(game, p, 'warship');
  if (!canAfford(game, p, price)) return { ok: false, msg: `Need ${fmt(price)} gold` };
  const wt = adjWater(game.map, port.tile); if (wt < 0) return { ok: false, msg: 'Port has no sea access' };
  spend(game, p, price); recordPurchase(p, 'warship');
  game.newUnit({ type: 'warship', owner: p.id, x: (wt % game.w) + 0.5, y: ((wt / game.w) | 0) + 0.5, hdg: 0, hp: 250, maxHp: 250, home: port.id, path: null, pi: 0, cd: 0, scan: 0 });
  return { ok: true };
}
export function moveWarships(game, p, t) {
  const map = game.map; let dest = t;
  if (map.terrain[dest] !== 0) dest = adjWater(map, dest);
  if (dest < 0) return { ok: false, msg: 'No water there' };
  let n = 0;
  for (const u of game.units) {
    if (u.type !== 'warship' || u.owner !== p.id || u.dead) continue;
    const from = (Math.floor(u.y) * game.w) + Math.floor(u.x);
    const path = findWaterPath(map, from, dest);
    if (path) { u.path = path; u.pi = 0; u.manual = true; u.target = 0; n++; }
  }
  return n ? { ok: true } : { ok: false, msg: 'No warship can reach that sea' };
}
function updateWarship(game, u, dt) {
  const p = game.players[u.owner]; if (!p) { u.dead = true; return; }
  u.cd -= dt; u.scan -= dt;
  u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.004 * dt);
  const R = 22 * game.scale;
  if (u.scan <= 0) {
    u.scan = 1.5;
    let best = null, bd = R;
    for (const o of game.units) {
      if (o.dead || o === u || !['transport', 'warship', 'trade'].includes(o.type) || areFriends(game, u.owner, o.owner)) continue;
      const d = Math.hypot(o.x - u.x, o.y - u.y);
      if (d < bd) { bd = d; best = o; }
    }
    u.target = best ? best.id : 0;
    if (best && (!u.manual || u.pi >= (u.path ? u.path.length : 0))) {
      const to = Math.floor(best.y) * game.w + Math.floor(best.x), from = Math.floor(u.y) * game.w + Math.floor(u.x);
      const path = findWaterPath(game.map, from, to);
      if (path) { u.path = path; u.pi = 0; u.manual = false; }
    }
  }
  const tg = u.target ? game.unitById(u.target) : null;
  if (tg && !tg.dead) {
    if (Math.hypot(tg.x - u.x, tg.y - u.y) < 4 * Math.max(1, game.scale) && u.cd <= 0) {
      u.cd = 1.6;
      if (tg.type === 'transport') { tg.dead = true; game.addFx('boom', tg.x, tg.y, 2, 0.5); game.notify(tg.owner, 'Your transport ship was sunk!', 'bad'); game.notify(u.owner, 'Enemy transport sunk', 'good'); }
      else if (tg.type === 'trade') { tg.dead = true; p.gold += tg.value * 0.6 * (game.settings.goldMultiplier || 1); game.notify(u.owner, `Captured a trade ship (+${fmt(tg.value * 0.6)})`, 'good'); }
      else if (tg.type === 'warship') { tg.hp -= 45; u.hp -= 20; game.addFx('boom', tg.x, tg.y, 1.5, 0.4); if (tg.hp <= 0) { tg.dead = true; game.addFx('boom', tg.x, tg.y, 3, 0.7); game.notify(u.owner, 'Enemy warship destroyed', 'good'); game.notify(tg.owner, 'Your warship was sunk', 'bad'); } }
      if (u.hp <= 0) { u.dead = true; game.addFx('boom', u.x, u.y, 3, 0.7); game.notify(u.owner, 'Your warship was sunk', 'bad'); return; }
    }
  }
  if (u.path && u.pi < u.path.length) { if (followPath(game, u, dt, 4.2)) { u.path = null; u.manual = false; } }
}

// ------------- Dispatcher -------------
export function updateGroundUnits(game, dt) {
  for (const u of game.units) {
    if (u.dead) continue;
    switch (u.type) {
      case 'tank': updateTank(game, u, dt); break;
      case 'train': {
        const dx = u.tx - u.x, dy = u.ty - u.y, d = Math.hypot(dx, dy), s = 8 * dt;
        u.hdg = Math.atan2(dy, dx);
        if (d <= s) {
          u.dead = true; const p = game.players[u.owner];
          if (p) p.gold += (4000 + d * 0 + Math.hypot(u.tx - u.x, u.ty - u.y) * 90 + 3000) * u.level * (game.settings.goldMultiplier || 1);
        } else { u.x += dx / d * s; u.y += dy / d * s; }
        break;
      }
      case 'trade': {
        if (followPath(game, u, dt, 5)) {
          u.dead = true;
          const gm = game.settings.goldMultiplier || 1, p = game.players[u.owner], d = game.buildingById(u.dst);
          if (p) p.gold += u.value * gm;
          if (d && d.owner !== u.owner && game.players[d.owner]) game.players[d.owner].gold += u.value * 0.5 * gm;
        }
        break;
      }
      case 'transport': if (followPath(game, u, dt, 6)) landTransport(game, u); break;
      case 'warship': updateWarship(game, u, dt); break;
      default: break;
    }
  }
}

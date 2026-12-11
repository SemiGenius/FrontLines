// airUnits.js - airports: trade planes, paratroopers, bombers (Lv3+).
import { areFriends, industrialScale, fmt } from './economy.js';
import { isEnabled } from './buildings.js';
import { TERRAIN } from './earthMap.js';

export const BOMBER_BUILD = 240; // base seconds, scaled by industry
export const samRangeOf = (game, b) => (20 + 6 * (b.level - 1)) * game.scale;

export function paraMaxPct(game, p) {
  let lv = 0;
  for (const b of p.buildings) if (b.type === 'airport' && b.ready && !b.dead) lv += b.level;
  return lv ? Math.min(0.7, 0.06 + 0.06 * lv) : 0;
}

export function tickAirport(game, b, dt) {
  const p = game.players[b.owner]; if (!p) return;
  // trade planes
  b.planes = (b.planes || []).filter((u) => !u.dead);
  b.pt = (b.pt || 0) + dt;
  if (isEnabled(game, 'tradeplane') && b.pt > 40 / b.level && b.planes.length < Math.min(3, b.level)) {
    b.pt = 0;
    const dests = game.buildings.filter((o) => o !== b && !o.dead && o.ready && (o.type === 'airport' || o.type === 'port') && areFriends(game, b.owner, o.owner));
    if (dests.length) {
      const d = dests[(Math.random() * dests.length) | 0];
      b.planes.push(game.newUnit({ type: 'plane', owner: b.owner, x: b.x + 0.5, y: b.y + 0.5, tx: d.x + 0.5, ty: d.y + 0.5, hdg: 0, src: b.id, dst: d.id, level: b.level }));
    }
  }
  // bombers (Level 3+)
  if (b.bomber && b.bomber.dead) b.bomber = null;
  if (b.level >= 3 && isEnabled(game, 'bomber') && !b.bomber) {
    b.prog = (b.prog || 0) + dt * industrialScale(b) * (game.settings.instantBuild ? 20 : 1);
    b.progMax = BOMBER_BUILD;
    if (b.prog >= BOMBER_BUILD) {
      b.prog = 0;
      b.bomber = game.newUnit({ type: 'bomber', owner: b.owner, x: b.x + 0.5, y: b.y + 0.5, hp: 400, maxHp: 400, home: b.id, state: 'idle', wps: [], hdg: 0, cd: 0 });
      game.notify(b.owner, 'Bomber ready at airport', 'good');
    }
  } else if (b.level < 3) b.prog = 0;
}

export function launchParas(game, p, target, pct) {
  if (!isEnabled(game, 'paratroopers')) return { ok: false, msg: 'Paratroopers are disabled' };
  const max = paraMaxPct(game, p);
  if (max <= 0) return { ok: false, msg: 'You need an Airport' };
  if (game.map.terrain[target] === 0) return { ok: false, msg: 'Cannot drop into the ocean' };
  const o = game.owner[target];
  if (o && areFriends(game, p.id, o)) return { ok: false, msg: 'Cannot drop on friendly land' };
  const tx = (target % game.w) + 0.5, ty = ((target / game.w) | 0) + 0.5;
  let src = null, bd = 1e9;
  for (const b of p.buildings) if (b.type === 'airport' && b.ready && !b.dead) { const d = Math.hypot(b.x - tx, b.y - ty); if (d < bd) { bd = d; src = b; } }
  if (!src) return { ok: false, msg: 'No airport ready' };
  const troops = Math.floor(p.troops * Math.min(pct, max));
  if (troops < 200) return { ok: false, msg: 'Not enough troops to drop' };
  if (!(p.infTroops || game.settings.infiniteTroops)) p.troops -= troops;
  game.newUnit({ type: 'para', owner: p.id, x: src.x + 0.5, y: src.y + 0.5, tx, ty, hdg: 0, troops, troops0: troops, hit: new Set() });
  return { ok: true, max };
}

export function orderBomber(game, p, b, x0, y0, x1, y1) {
  if (!b || b.owner !== p.id || b.type !== 'airport') return { ok: false, msg: 'Select an Airport' };
  if (b.level < 3) return { ok: false, msg: 'Bombers need a Level 3 Airport' };
  const u = b.bomber;
  if (!u || u.dead) return { ok: false, msg: 'No bomber ready at this airport' };
  if (u.state !== 'idle') return { ok: false, msg: 'Bomber already deployed' };
  u.a = { x: x0, y: y0 }; u.b = { x: x1, y: y1 }; u.state = 'toStart';
  return { ok: true };
}
export function recallBomber(game, p, b) {
  if (b && b.bomber && !b.bomber.dead && b.owner === p.id) { b.bomber.state = 'return'; return { ok: true }; }
  return { ok: false, msg: 'No bomber to recall' };
}

function carpet(game, u, owner) {
  const w = game.w, h = game.h, cx = u.x, cy = u.y, r = 2.2 * Math.max(1, game.scale);
  const hits = new Map();
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const dx = x + 0.5 - cx, dy = y + 0.5 - cy; if (dx * dx + dy * dy > r * r) continue;
    const o = game.owner[y * w + x];
    if (o && !areFriends(game, owner, o)) hits.set(o, (hits.get(o) || 0) + 1);
  }
  game.addFx('boom', cx, cy, r, 0.5);
  for (const [o, n] of hits) {
    const v = game.players[o];
    const k = Math.min(0.5, n / Math.max(1, v.tiles) * 4);
    v.troops *= 1 - k; v.workers *= 1 - k * 0.5;
  }
  for (const b of game.buildings) {
    if (b.dead || areFriends(game, owner, b.owner)) continue;
    if (Math.hypot(b.x + 0.5 - cx, b.y + 0.5 - cy) <= r + 1) game.damageBuilding(b, 45, owner);
  }
}

export function updateAir(game, dt) {
  for (const u of game.units) {
    if (u.dead) continue;
    if (u.type === 'plane') {
      const dx = u.tx - u.x, dy = u.ty - u.y, d = Math.hypot(dx, dy), s = 3 * dt;
      u.hdg = Math.atan2(dy, dx);
      if (d <= s) {
        u.dead = true;
        const p = game.players[u.owner], dst = game.buildingById(u.dst), src = game.buildingById(u.src);
        const dist = src ? Math.hypot(src.x - u.tx, src.y - u.ty) : 50, val = (12000 + dist * 400) * (1 + 0.25 * (u.level - 1)) * (game.settings.goldMultiplier || 1);
        if (p) p.gold += val;
        if (dst && dst.owner !== u.owner && game.players[dst.owner]) game.players[dst.owner].gold += val * 0.5;
      } else { u.x += dx / d * s; u.y += dy / d * s; }
    } else if (u.type === 'para') updatePara(game, u, dt);
    else if (u.type === 'bomber') updateBomber(game, u, dt);
  }
}

function updatePara(game, u, dt) {
  const dx = u.tx - u.x, dy = u.ty - u.y, d = Math.hypot(dx, dy), s = 2.6 * dt;
  u.hdg = Math.atan2(dy, dx);
  for (const b of game.buildings) {
    if (b.type !== 'sam' || !b.ready || b.dead || u.hit.has(b.id) || areFriends(game, b.owner, u.owner)) continue;
    if (Math.hypot(b.x - u.x, b.y - u.y) <= samRangeOf(game, b)) {
      u.hit.add(b.id);
      u.troops -= u.troops0 * Math.min(0.8, 0.3 + 0.05 * b.level);
      game.addFx('boom', u.x, u.y, 1.5, 0.4);
      if (u.troops <= 0) { u.dead = true; game.notify(u.owner, 'Paratroopers shot down by SAM!', 'bad'); return; }
    }
  }
  if (d > s) { u.x += dx / d * s; u.y += dy / d * s; return; }
  u.dead = true;
  const p = game.players[u.owner]; if (!p || !p.alive) return;
  const w = game.w, cx = Math.floor(u.tx), cy = Math.floor(u.ty), T = cy * w + cx, tgtOwner = game.owner[T];
  if (tgtOwner && areFriends(game, u.owner, tgtOwner)) { p.troops += u.troops; return; }
  let troops = u.troops;
  const seeds = [];
  for (const [ox, oy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = cx + ox, y = cy + oy; if (x < 0 || y < 0 || x >= w || y >= game.h) continue;
    const t = y * w + x, o = game.owner[t];
    if (game.map.terrain[t] === 0 || o === u.owner || o !== tgtOwner) continue;
    if (o) {
      const v = game.players[o], dens = v.troops / Math.max(1, v.tiles), cost = dens * TERRAIN[game.map.terrain[t]].def;
      if (troops < cost) break;
      troops -= cost; v.troops = Math.max(0, v.troops - dens * 0.8);
    } else troops -= 6;
    game.setOwner(t, u.owner); seeds.push(t);
  }
  if (seeds.length && troops > 0) game.launchAttack(u.owner, tgtOwner, troops, { seeds, prepaid: true });
  else if (troops > 0) p.troops += troops;
}

function updateBomber(game, u, dt) {
  const home = game.buildingById(u.home);
  if (!home || home.dead || home.owner !== u.owner) { u.dead = true; return; }
  const speed = 4;
  if (u.state === 'idle') { u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.02 * dt); u.x = home.x + 0.5; u.y = home.y + 0.5; return; }
  // SAM damage
  for (const b of game.buildings) {
    if (b.type !== 'sam' || !b.ready || b.dead || areFriends(game, b.owner, u.owner)) continue;
    if (Math.hypot(b.x - u.x, b.y - u.y) <= samRangeOf(game, b)) u.hp -= (20 + 8 * b.level) * dt;
  }
  if (u.hp <= 0) { u.dead = true; game.addFx('boom', u.x, u.y, 3, 0.8); game.notify(u.owner, 'Your bomber was shot down!', 'bad'); return; }
  if (u.hp < u.maxHp * 0.4 && u.state !== 'return') u.state = 'return';
  let tx, ty;
  if (u.state === 'toStart') { tx = u.a.x; ty = u.a.y; } else if (u.state === 'bombing') { tx = u.b.x; ty = u.b.y; } else { tx = home.x + 0.5; ty = home.y + 0.5; }
  const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy), s = speed * dt;
  if (d > 0.001) u.hdg = Math.atan2(dy, dx);
  if (u.state === 'bombing') { u.cd -= dt; if (u.cd <= 0) { u.cd = 0.3; carpet(game, u, u.owner); } }
  if (d <= s) {
    u.x = tx; u.y = ty;
    if (u.state === 'toStart') u.state = 'bombing'; else if (u.state === 'bombing') u.state = 'return'; else u.state = 'idle';
  } else { u.x += dx / d * s; u.y += dy / d * s; }
}

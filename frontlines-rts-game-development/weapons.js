// weapons.js - Atom / Hydrogen / Doomsday bombs, SAM interception, detonation.
import { areFriends, priceOf, canAfford, spend, fmt } from './economy.js';
import { isEnabled } from './buildings.js';

// radius in tiles at a 400-wide map; scaled by game.scale
export const BOMBS = {
  atom:     { name: 'Atom Bomb',     radius: 5,  speed: 16 },
  hydrogen: { name: 'Hydrogen Bomb', radius: 10, speed: 12 },
  doomsday: { name: 'DOOMSDAY BOMB', radius: 70, speed: 8 },
};
export const samRange = (game, b) => (20 + 6 * (b.level - 1)) * game.scale;

// Doomsday: base 7x Hydrogen radius, each enemy SAM covering the target shrinks it by 0.5x Hydrogen.
export function bombRadius(game, kind, tx, ty, ownerId) {
  const H = BOMBS.hydrogen.radius * game.scale;
  if (kind === 'atom') return BOMBS.atom.radius * game.scale;
  if (kind === 'hydrogen') return H;
  let n = 0;
  for (const b of game.buildings) {
    if (b.type !== 'sam' || !b.ready || b.dead || areFriends(game, b.owner, ownerId)) continue;
    if (Math.hypot(b.x - tx, b.y - ty) <= samRange(game, b)) n++;
  }
  return Math.max(H, 7 * H - 0.5 * H * n);
}

export function launchBomb(game, p, kind, tx, ty) {
  const def = BOMBS[kind];
  if (!def) return { ok: false, msg: 'Unknown weapon' };
  if (!isEnabled(game, kind)) return { ok: false, msg: def.name + ' is disabled in this lobby' };
  let silo = null, bd = 1e9;
  for (const b of p.buildings) if (b.type === 'silo' && b.ready && !b.dead) { const d = Math.hypot(b.x - tx, b.y - ty); if (d < bd) { bd = d; silo = b; } }
  if (!silo) return { ok: false, msg: 'You need a ready Missile Silo' };
  const price = priceOf(game, p, kind);
  if (!canAfford(game, p, price)) return { ok: false, msg: `Need ${fmt(price)} gold` };
  spend(game, p, price);
  if (kind === 'doomsday') game.doomsdaysLaunched++;
  const tile = Math.floor(ty) * game.w + Math.floor(tx), victim = game.owner[tile] ? game.players[game.owner[tile]] : null;
  game.newUnit({ type: 'bomb', kind, owner: p.id, x: silo.x + 0.5, y: silo.y + 0.5, sx: silo.x + 0.5, sy: silo.y + 0.5, tx, ty, hdg: 0, tried: new Set() });
  game.event(`${game.nameOf(p)} launched a ${def.name.toUpperCase()}${victim ? ' at ' + game.nameOf(victim) : ''}!`, kind === 'doomsday' ? 'doom' : 'war');
  return { ok: true };
}

export function updateWeapons(game, dt) {
  for (const u of game.units) {
    if (u.type !== 'bomb' || u.dead) continue;
    const def = BOMBS[u.kind], dx = u.tx - u.x, dy = u.ty - u.y, d = Math.hypot(dx, dy), s = def.speed * game.scale * dt;
    u.hdg = Math.atan2(dy, dx);
    if (u.kind !== 'doomsday') {
      for (const b of game.buildings) {
        if (b.type !== 'sam' || !b.ready || b.dead || u.tried.has(b.id) || areFriends(game, b.owner, u.owner)) continue;
        if (Math.hypot(b.x - u.x, b.y - u.y) <= samRange(game, b)) {
          u.tried.add(b.id);
          if (Math.random() < (u.kind === 'atom' ? 0.8 : 0.5) + 0.05 * (b.level - 1)) {
            u.dead = true; game.addFx('boom', u.x, u.y, 3 * game.scale, 0.8);
            game.event(`A SAM intercepted ${game.nameOf(game.players[u.owner])}'s ${def.name}!`);
            break;
          }
        }
      }
      if (u.dead) continue;
    }
    if (d <= s) { u.dead = true; detonate(game, u); } else { u.x += dx / d * s; u.y += dy / d * s; }
  }
}

function detonate(game, u) {
  const r = bombRadius(game, u.kind, u.tx, u.ty, u.owner), cx = u.tx, cy = u.ty, w = game.w, h = game.h, owner = game.owner;
  const lost = new Map();
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, Math.ceil(cx + r)); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d2 = dx * dx + dy * dy;
      if (d2 > r * r) continue;
      const t = y * w + x, o = owner[t];
      if (!o) continue;
      if (Math.sqrt(d2) < r * 0.55 || Math.random() < 0.6) { lost.set(o, (lost.get(o) || 0) + 1); game.setOwner(t, 0); }
    }
  }
  for (const b of game.buildings) { if (!b.dead && Math.hypot(b.x + 0.5 - cx, b.y + 0.5 - cy) <= r * 0.8) game.removeBuilding(b, 'bomb'); }
  for (const o of game.units) { if (!o.dead && o.type !== 'bomb' && o.type !== 'shell' && Math.hypot(o.x - cx, o.y - cy) <= r * 0.9) { o.dead = true; } }
  for (const [o, n] of lost) {
    const v = game.players[o]; if (!v) continue;
    const frac = n / (v.tiles + n), k = Math.min(0.95, frac * 1.4);
    v.troops *= 1 - k; v.workers *= 1 - k;
  }
  game.addFx('boom', cx, cy, r, u.kind === 'doomsday' ? 4 : 2);
  let total = 0; for (const n of lost.values()) total += n;
  game.event(`${BOMBS[u.kind].name} detonated: ${total} tiles devastated (radius ${r.toFixed(0)})`, u.kind === 'doomsday' ? 'doom' : 'war');
}

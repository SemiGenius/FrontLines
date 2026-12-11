// combat.js - land attacks, instant annexation (God Mode), artillery, diplomacy and bot AI.
import { TERRAIN } from './earthMap.js';
import { areFriends, priceOf, canAfford, maxPopulation } from './economy.js';
import { BUILDINGS, canBuildAt, buildAt, upgradeBuilding, isEnabled } from './buildings.js';
import { DIFFICULTY } from './lobbySettings.js';

const isInfT = (game, p) => p.infTroops || game.settings.infiniteTroops;

function pushNeighbors(game, at, t) {
  const w = game.w, h = game.h, owner = game.owner, terr = game.map.terrain, x = t % w, y = (t / w) | 0;
  const tryN = (n) => { if (owner[n] === at.tgt && terr[n] !== 0 && !at.inQ.has(n)) { at.inQ.add(n); at.q.push(n); } };
  if (x > 0) tryN(t - 1); if (x < w - 1) tryN(t + 1); if (y > 0) tryN(t - w); if (y < h - 1) tryN(t + w);
}

// opts: {seeds:[tiles], prepaid:boolean}
export function launchAttack(game, atkId, tgtId, troops, opts = {}) {
  const a = game.players[atkId];
  if (!a || !a.alive) return false;
  if (tgtId && areFriends(game, atkId, tgtId)) return false;
  troops = Math.floor(opts.prepaid ? troops : Math.min(troops, a.troops));
  if (troops < 1) return false;
  let at = game.attacks.find((x) => !x.done && x.atk === atkId && x.tgt === tgtId);
  const isNew = !at;
  if (isNew) at = { atk: atkId, tgt: tgtId, troops: 0, q: [], inQ: new Set(), done: false };
  const before = at.q.length;
  if (opts.seeds) for (const s of opts.seeds) pushNeighbors(game, at, s);
  else for (let i = 0; i < a.tl.length; i++) pushNeighbors(game, at, a.tl[i]);
  if (at.q.length === 0 && before === 0) return false;
  at.troops += troops;
  if (!opts.prepaid && !isInfT(game, a)) a.troops -= troops;
  if (isNew) game.attacks.push(at);
  return true;
}

function finish(game, at) {
  at.done = true;
  const a = game.players[at.atk];
  if (a && a.alive && at.troops > 0 && !isInfT(game, a)) a.troops += at.troops;
}

function dpSum(tgt, x, y, R) {
  const L = tgt.dps; if (!L || !L.length) return 0;
  let s = 0;
  for (const b of L) { const dx = b.x - x, dy = b.y - y; if (Math.abs(dx) <= R && Math.abs(dy) <= R && dx * dx + dy * dy <= R * R) s += b.level; }
  return s;
}

export function updateAttacks(game, dt) {
  const w = game.w, owner = game.owner, terr = game.map.terrain, R = 9 * game.scale;
  for (const at of game.attacks) {
    if (at.done) continue;
    const a = game.players[at.atk], tgt = at.tgt ? game.players[at.tgt] : null;
    if (!a || !a.alive || (tgt && !tgt.alive) || (tgt && areFriends(game, at.atk, at.tgt))) { finish(game, at); continue; }
    const infT = isInfT(game, a);
    let budget = Math.min(150, Math.floor(Math.sqrt(at.troops) / 14 * (a.speed || 1)) + 1);
    if (infT) budget = Math.min(150, budget * 2);
    const dens = tgt ? tgt.troops / Math.max(1, tgt.tiles) : 0;
    let guard = budget * 6;
    while (budget > 0 && guard-- > 0 && at.q.length && (at.troops > 0 || infT)) {
      const qi = (Math.random() * at.q.length) | 0, t = at.q[qi];
      at.q[qi] = at.q[at.q.length - 1]; at.q.pop(); at.inQ.delete(t);
      if (owner[t] !== at.tgt) continue;
      const x = t % w, y = (t / w) | 0;
      let n = 0;
      if (x > 0 && owner[t - 1] === at.atk) n++; if (x < w - 1 && owner[t + 1] === at.atk) n++;
      if (y > 0 && owner[t - w] === at.atk) n++; if (y < game.h - 1 && owner[t + w] === at.atk) n++;
      if (n === 0) continue;
      const tr = TERRAIN[terr[t]];
      const dp = tgt ? dpSum(tgt, x, y, R) : 0;
      const acc = tr.speed * (0.55 + 0.15 * n) / (1 + 0.2 * dp);
      if (Math.random() > acc) { at.q.push(t); at.inQ.add(t); budget -= 0.25; continue; }
      let loss, dloss = 0;
      if (tgt) { loss = Math.max(1, dens * tr.def * (1 + 0.3 * dp) * 0.9 + 1); dloss = dens * 0.75; } else loss = 5 * tr.def + 1;
      if (!infT && at.troops < loss) { at.troops = 0; break; }
      if (!infT) at.troops -= loss;
      if (tgt) tgt.troops = Math.max(0, tgt.troops - dloss);
      game.setOwner(t, at.atk);
      pushNeighbors(game, at, t);
      budget--;
    }
    if ((at.troops <= 0 && !infT) || at.q.length === 0) finish(game, at);
  }
  game.attacks = game.attacks.filter((x) => !x.done);
}

// God Mode: capture the whole contiguous territory of the clicked enemy tile in one sweep.
export function instantAnnex(game, atkId, tgtId, start) {
  const w = game.w, h = game.h, owner = game.owner;
  const a = game.players[atkId], victim = game.players[tgtId];
  if (!a || !victim) return 0;
  if (start === undefined || owner[start] !== tgtId) start = victim.tl[0];
  if (start === undefined) return 0;
  const st = [start], seen = new Set([start]);
  let n = 0;
  while (st.length) {
    const c = st.pop();
    if (owner[c] !== tgtId) continue;
    game.setOwner(c, atkId); n++;
    const x = c % w, y = (c / w) | 0;
    const tryN = (m) => { if (owner[m] === tgtId && !seen.has(m)) { seen.add(m); st.push(m); } };
    if (x > 0) tryN(c - 1); if (x < w - 1) tryN(c + 1); if (y > 0) tryN(c - w); if (y < h - 1) tryN(c + w);
  }
  victim.troops *= 0.5;
  game.event(`${game.nameOf(a)} ANNEXED ${game.nameOf(victim)} (${n} tiles)!`);
  return n;
}

// ---------------- Artillery ----------------
export const artilleryRange = (game, b) => (14 + 6 * (b.level - 1)) * game.scale;
export const shellDamage = (b) => Math.round(30 * (1 + 0.6 * (b.level - 1))); // base: 3 shells kill a level-1 building (90 hp)

export function tickArtillery(game, b, dt) {
  b.cd = (b.cd || 0) - dt;
  if (b.cd > 0) return;
  const p = game.players[b.owner]; if (!p) return;
  const R = artilleryRange(game, b), w = game.w, h = game.h, owner = game.owner;
  b.cd = 3.2 / (1 + 0.15 * (b.level - 1));
  let target = null;
  const attackers = game.attacks.filter((a) => a.tgt === p.id && !a.done);
  if (attackers.length) {
    for (let i = 0; i < 40 && !target; i++) {
      const ang = Math.random() * 6.283, rad = Math.sqrt(Math.random()) * R;
      const x = Math.floor(b.x + Math.cos(ang) * rad), y = Math.floor(b.y + Math.sin(ang) * rad);
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const t = y * w + x, o = owner[t];
      if (!o || !attackers.some((a) => a.atk === o)) continue;
      if (owner[t - 1] !== p.id && owner[t + 1] !== p.id && owner[t - w] !== p.id && owner[t + w] !== p.id) continue;
      target = { mode: 1, x: x + 0.5, y: y + 0.5, o };
    }
  }
  if (!target) {
    const mine = game.attacks.filter((a) => a.atk === p.id && a.tgt && !a.done);
    let best = null, bd = 1e9;
    for (const a of mine) {
      const v = game.players[a.tgt]; if (!v) continue;
      for (const vb of v.buildings) { if (vb.dead) continue; const d = Math.hypot(vb.x - b.x, vb.y - b.y); if (d <= R && d < bd) { bd = d; best = vb; } }
    }
    if (best) target = { mode: 2, x: best.x + 0.5, y: best.y + 0.5, b: best };
  }
  if (!target) { b.cd = 1; return; }
  const dist = Math.hypot(target.x - b.x - 0.5, target.y - b.y - 0.5);
  const u = game.newUnit({ type: 'shell', owner: p.id, x: b.x + 0.5, y: b.y + 0.5, sx: b.x + 0.5, sy: b.y + 0.5, tx: target.x, ty: target.y, life: Math.max(0.4, dist / 22), age: 0 });
  u.fn = () => {
    game.addFx('boom', target.x, target.y, 1.6 * Math.max(1, game.scale), 0.5);
    if (target.mode === 1) {
      const at = game.attacks.find((a) => !a.done && a.atk === target.o && a.tgt === p.id);
      if (at) at.troops = Math.max(0, at.troops - (250 * b.level + 0.015 * at.troops));
    } else if (target.b && !target.b.dead) game.damageBuilding(target.b, shellDamage(b), p.id);
  };
}
export function updateShells(game, dt) {
  for (const u of game.units) {
    if (u.type !== 'shell' || u.dead) continue;
    u.age += dt;
    const f = Math.min(1, u.age / u.life);
    u.x = u.sx + (u.tx - u.sx) * f; u.y = u.sy + (u.ty - u.sy) * f;
    if (f >= 1) { u.dead = true; if (u.fn) u.fn(); }
  }
}

// ---------------- Diplomacy ----------------
export function formAlliance(game, a, b) {
  const dur = game.settings.allianceDuration, exp = dur > 0 ? game.time + dur : Infinity;
  a.allies.set(b.id, exp); b.allies.set(a.id, exp);
  for (const at of game.attacks) if ((at.atk === a.id && at.tgt === b.id) || (at.atk === b.id && at.tgt === a.id)) at.q.length = 0;
  game.event(`${game.nameOf(a)} and ${game.nameOf(b)} formed an alliance`);
}
export function breakAlliance(game, a, b) {
  if (!a.allies.has(b.id)) return;
  a.allies.delete(b.id); b.allies.delete(a.id);
  game.event(`${game.nameOf(a)} broke the alliance with ${game.nameOf(b)}`);
}
export function proposeAlliance(game, a, bId) {
  const b = game.players[bId];
  if (!b || !b.alive || a.id === bId) return { ok: false, msg: 'Invalid target' };
  if (areFriends(game, a.id, bId)) return { ok: false, msg: 'Already friends' };
  if (b.human) {
    game.pendingAlly.add(a.id + '>' + bId);
    game.hooks.askAlly(bId, a.id);
    return { ok: true, msg: 'Alliance request sent' };
  }
  const stronger = b.tiles > a.tiles * 1.5;
  const chance = 0.25 + (stronger ? -0.1 : 0.25);
  if (Math.random() < chance) { formAlliance(game, a, b); return { ok: true, msg: 'Alliance formed!' }; }
  return { ok: false, msg: `${b.name} declined your offer` };
}

// ---------------- Bot AI (tribes & nations) ----------------
export function initBot(p, diffKey) {
  const d = DIFFICULTY[diffKey] || DIFFICULTY.balanced;
  p.ai = { d, t: Math.random() * d.interval, bt: 6 + Math.random() * 12, nt: 60 + Math.random() * 120 };
  p.growthMul = d.growth;
  p.troopRatio = p.nation ? 0.6 : 0.75;
}

export function tickBot(game, p, dt) {
  const ai = p.ai; if (!ai || p.tiles === 0) return;
  ai.t -= dt; ai.bt -= dt; ai.nt -= dt;
  if (p.nation && ai.bt <= 0) { ai.bt = 7 + Math.random() * 7; botBuild(game, p); }
  if (p.nation && ai.d.nuke > 0 && ai.nt <= 0) { ai.nt = 70 + Math.random() * 60 / ai.d.nuke; botNuke(game, p); }
  if (ai.t > 0) return;
  ai.t = ai.d.interval * (0.6 + Math.random() * 0.8);
  if (p.troops < p.maxPop * 0.1 || p.troops < 800) return;
  const w = game.w, h = game.h, owner = game.owner, terr = game.map.terrain, counts = new Map();
  const N = Math.min(24, p.tl.length);
  for (let i = 0; i < N; i++) {
    const t = p.tl[(Math.random() * p.tl.length) | 0], x = t % w, y = (t / w) | 0, k = (Math.random() * 4) | 0;
    const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0), ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
    const n = ny * w + nx;
    if (terr[n] === 0) continue;
    const o = owner[n]; if (o === p.id) continue;
    counts.set(o, (counts.get(o) || 0) + 1);
  }
  const frac = ai.d.frac * (0.7 + Math.random() * 0.6), send = p.troops * frac;
  const hostile = [...counts.keys()].filter((o) => o !== 0 && !areFriends(game, p.id, o));
  let target = -1;
  if (counts.has(0) && (Math.random() < 0.65 || hostile.length === 0)) target = 0;
  else if (hostile.length) {
    hostile.sort((x, y) => { const a = game.players[x], b = game.players[y]; return a.troops / Math.max(1, a.tiles) - b.troops / Math.max(1, b.tiles); });
    const v = game.players[hostile[0]];
    if (send > v.troops * 0.5 || Math.random() < 0.15 * ai.d.nuke + 0.05) target = v.id;
    else if (counts.has(0)) target = 0;
  }
  if (target >= 0) { if (launchAttack(game, p.id, target, send)) return; }
  // stuck on an island or boxed in: try a naval landing on neutral land
  if (p.tl.length > 8 && Math.random() < 0.5) {
    const ll = game.map.landList, own = p.tl[(Math.random() * p.tl.length) | 0], ox = own % w, oy = (own / w) | 0;
    for (let i = 0; i < 30; i++) {
      const t = ll[(Math.random() * ll.length) | 0];
      if (owner[t] !== 0 || Math.hypot((t % w) - ox, ((t / w) | 0) - oy) > 90 * game.scale) continue;
      game.launchTransport(p, t, 0.3); break;
    }
  }
}

function botBuild(game, p) {
  const c = {}; for (const b of p.buildings) if (!b.dead) c[b.type] = (c[b.type] || 0) + 1;
  const tiles = p.tiles, want = [];
  if ((c.city || 0) < 2 + Math.floor(tiles / 160)) want.push('city');
  if ((c.port || 0) < 2) want.push('port');
  if ((c.defense || 0) < 1 + Math.floor(tiles / 220)) want.push('defense');
  if ((c.factory || 0) < Math.ceil((c.city || 0) / 2)) want.push('factory');
  if (p.ai.d.nuke > 0) { if (!c.silo) want.push('silo'); if ((c.sam || 0) < 1 + Math.floor(tiles / 400)) want.push('sam'); }
  if ((c.artillery || 0) < Math.floor(tiles / 300)) want.push('artillery');
  for (const type of want) {
    if (!isEnabled(game, type)) continue;
    const price = priceOf(game, p, type);
    if (!canAfford(game, p, price)) return; // save up
    for (let i = 0; i < 25; i++) {
      const t = p.tl[(Math.random() * p.tl.length) | 0];
      if (!canBuildAt(game, p, type, t).ok || game.bAt.has(t)) continue;
      if (buildAt(game, p, type, t).ok) return;
    }
  }
  if (p.gold > 2.5 * priceOf(game, p, 'city') && p.buildings.length) {
    const cities = p.buildings.filter((b) => b.type === 'city' && b.ready && !b.dead);
    if (cities.length) upgradeBuilding(game, p, cities[(Math.random() * cities.length) | 0]);
  }
}

function botNuke(game, p) {
  if (!isEnabled(game, 'atom') || !p.buildings.some((b) => b.type === 'silo' && b.ready && !b.dead)) return;
  if (!canAfford(game, p, priceOf(game, p, 'atom'))) return;
  const cands = game.players.filter((o) => o && o.alive && o.id !== p.id && !areFriends(game, p.id, o.id) && o.buildings.length);
  if (!cands.length) return;
  cands.sort((a, b) => b.tiles - a.tiles);
  const v = cands[Math.min(cands.length - 1, (Math.random() * 3) | 0)], bt = v.buildings[(Math.random() * v.buildings.length) | 0];
  if (bt) game.launchBomb(p, 'atom', bt.x + 0.5, bt.y + 0.5);
}

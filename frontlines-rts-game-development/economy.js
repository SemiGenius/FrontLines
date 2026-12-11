// economy.js - population, gold, price ladders, industrial networks, relations.
export const GROWTH_EXP = 0.69; // peak of x^0.69*(1-x) sits at ~41% of max population

export const LADDERS = {
  city: [125e3, 250e3, 500e3, 1e6],
  factory: [125e3, 250e3, 500e3, 1e6],
  port: [125e3, 250e3, 500e3, 1e6],
  defense: [50e3, 100e3, 150e3, 200e3, 250e3],
  warship: [250e3, 500e3, 750e3, 1e6],
  silo: [1e6],
  sam: [1.5e6, 3e6],
  artillery: [200e3, 400e3, 800e3, 1.5e6],
  tankfactory: [300e3, 600e3, 1.2e6, 2.5e6],
  airport: [400e3, 800e3, 1.6e6, 3e6],
  atom: [750e3],
  hydrogen: [5e6],
};
// Factory shares its price ladder with Port.
const GROUP = { factory: 'portfactory', port: 'portfactory' };

export function fmt(n) {
  if (n === undefined || n === null || isNaN(n)) return '0';
  if (!isFinite(n) || n > 1e14) return '∞';
  const a = Math.abs(n);
  const trim = (s) => s.replace(/\.0+$|(\.\d*?)0+$/, '$1');
  if (a >= 1e9) return trim((n / 1e9).toFixed(2)) + 'B';
  if (a >= 1e6) return trim((n / 1e6).toFixed(a >= 1e7 ? 1 : 2)) + 'M';
  if (a >= 1e3) return trim((n / 1e3).toFixed(a >= 1e5 ? 0 : 1)) + 'K';
  return String(Math.floor(n));
}

export function priceOf(game, p, key) {
  if (key === 'doomsday') return 25e6 + 15e6 * game.doomsdaysLaunched;
  const L = LADDERS[key];
  if (!L) return 0;
  const n = p.bought[GROUP[key] || key] || 0;
  if (n < L.length) return L[n];
  if (L.length === 1) return L[0];
  const step = L[L.length - 1] - L[L.length - 2];
  return L[L.length - 1] + (n - L.length + 1) * step;
}
export const isInfGold = (game, p) => p.infGold || game.settings.infiniteGold;
export const canAfford = (game, p, amt) => isInfGold(game, p) || p.gold >= amt;
export function spend(game, p, amt) { if (isInfGold(game, p)) return true; if (p.gold < amt) return false; p.gold -= amt; return true; }
export function recordPurchase(p, key) { const g = GROUP[key] || key; p.bought[g] = (p.bought[g] || 0) + 1; }

export function maxPopulation(game, p) {
  let cityLv = 0;
  for (const b of p.buildings) if (b.type === 'city' && b.ready && !b.dead) cityLv += b.level;
  return (Math.pow(Math.max(p.tiles, 1), 0.6) * 1000 + 50000) * 2 + cityLv * 250000;
}

export function incomeRate(game, p) {
  return Math.pow(Math.max(p.workers, 0), 0.7) * 1.5 * (game.settings.goldMultiplier || 1);
}

// bell-curve shape used by the HUD (x = pop / maxPop)
export const growthCurve = (x) => Math.pow(Math.max(x, 0), GROWTH_EXP) * (1 - x);

export function tickEconomy(game, p, dt) {
  const max = maxPopulation(game, p); p.maxPop = max;
  if (p.infTroops || game.settings.infiniteTroops) { p.troops = max * 0.8; p.workers = Math.max(max * 0.2, 1); }
  else {
    const P = p.troops + p.workers;
    if (P < max) {
      const g = (10 + Math.pow(P, GROWTH_EXP) / 4) * (1 - P / max) * 2 * (p.growthMul || 1) * dt;
      p.troops += g * p.troopRatio; p.workers += g * (1 - p.troopRatio);
    } else {
      const k = Math.min(0.5, 0.05 * dt * (P - max) / P + 0.0005);
      p.troops *= 1 - k; p.workers *= 1 - k;
    }
    const P2 = p.troops + p.workers, target = p.troopRatio * P2, shift = (target - p.troops) * Math.min(1, 0.4 * dt);
    p.troops += shift; p.workers -= shift;
    if (p.workers < 1) p.workers = 1;
  }
  p.income = incomeRate(game, p);
  if (isInfGold(game, p)) p.gold = 1e15; else p.gold += p.income * dt;
}

// Flood-fills the player's territory around industrial buildings so production can scale with the connected network.
export function recomputeNetworks(game, p) {
  const w = game.w, owner = game.owner, stamp = ++game.stampN, nets = [];
  for (const b of p.buildings) {
    if (b.dead || !b.ready || !['city', 'factory', 'tankfactory', 'airport'].includes(b.type)) continue;
    let net;
    if (game.visit[b.tile] === stamp) net = nets[game.label[b.tile]];
    else {
      net = { cities: 0, factories: 0, tankFactories: 0, airports: 0 };
      const id = nets.length; nets.push(net);
      const st = [b.tile]; game.visit[b.tile] = stamp; game.label[b.tile] = id;
      while (st.length) {
        const c = st.pop(), x = c % w, y = (c / w) | 0;
        const tryN = (n) => { if (owner[n] === p.id && game.visit[n] !== stamp) { game.visit[n] = stamp; game.label[n] = id; st.push(n); } };
        if (x > 0) tryN(c - 1); if (x < w - 1) tryN(c + 1); if (y > 0) tryN(c - w); if (y < game.h - 1) tryN(c + w);
      }
    }
    if (b.type === 'city') net.cities += b.level; else if (b.type === 'factory') net.factories += b.level;
    else if (b.type === 'tankfactory') net.tankFactories += 1; else net.airports += 1;
    b.net = net;
  }
}
export function industrialScale(b) {
  const n = b.net || { cities: 0, factories: 0, tankFactories: 1, airports: 1 };
  return (1 + 0.4 * (b.level - 1)) * (1 + 0.3 * n.cities + 0.25 * n.factories + 0.5 * Math.max(0, n.tankFactories - 1) + 0.25 * Math.max(0, n.airports - 1));
}

export function areFriends(game, aId, bId) {
  if (aId === bId) return true;
  const a = game.players[aId], b = game.players[bId];
  if (!a || !b) return false;
  if (game.teamsOn && a.team >= 0 && a.team === b.team) return true;
  const e = a.allies.get(bId);
  return e !== undefined && (e === Infinity || e > game.time);
}

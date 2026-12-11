// buildings.js - building definitions, placement, upgrades (HP & effectiveness scale with level).
import { priceOf, canAfford, spend, recordPurchase, fmt } from './economy.js';

export const BUILDINGS = {
  city:        { name: 'City',         key: '1', coast: false, build: 5,  desc: '+250K max population per level' },
  factory:     { name: 'Factory',      key: '2', coast: false, build: 6,  desc: 'Spawns trains that earn gold; boosts industry' },
  port:        { name: 'Port',         key: '3', coast: true,  build: 6,  desc: 'Trade ships, warships. Coastal only' },
  defense:     { name: 'Defense Post', key: '4', coast: false, build: 4,  desc: 'Slows enemy push, more attacker casualties' },
  silo:        { name: 'Missile Silo', key: '5', coast: false, build: 12, desc: 'Required to launch bombs' },
  sam:         { name: 'SAM Launcher', key: '6', coast: false, build: 10, desc: 'Intercepts bombs & paratroopers, shrinks Doomsday' },
  artillery:   { name: 'Artillery',    key: '7', coast: false, build: 8,  desc: 'Auto-fires at attackers / enemy buildings' },
  tankfactory: { name: 'Tank Factory', key: '8', coast: false, build: 10, desc: 'Builds 1 tank (bulldozer) at a time' },
  airport:     { name: 'Airport',      key: '9', coast: false, build: 12, desc: 'Trade planes, paratroopers; Lv3 = bombers' },
};
export const BUILD_ORDER = Object.keys(BUILDINGS);
export const MAX_LEVEL = 10;

export const hpFor = (level) => Math.round(90 * (1 + 0.5 * (level - 1)));
export const isEnabled = (game, type) => game.settings.enabled[type] !== false;

export function isCoastal(game, t) {
  const w = game.w, h = game.h, terr = game.map.terrain, x = t % w, y = (t / w) | 0;
  return (x > 0 && terr[t - 1] === 0) || (x < w - 1 && terr[t + 1] === 0) || (y > 0 && terr[t - w] === 0) || (y < h - 1 && terr[t + w] === 0);
}

export function canBuildAt(game, p, type, t) {
  const def = BUILDINGS[type];
  if (!def) return { ok: false, msg: 'Unknown building' };
  if (!isEnabled(game, type)) return { ok: false, msg: def.name + ' is disabled in this lobby' };
  if (game.owner[t] !== p.id) return { ok: false, msg: 'Build on your own territory' };
  const ex = game.bAt.get(t);
  if (ex && ex.type !== type) return { ok: false, msg: 'Tile occupied' };
  if (def.coast && !isCoastal(game, t)) return { ok: false, msg: def.name + ' must be on the coast' };
  return { ok: true };
}

export function buildAt(game, p, type, t) {
  const ex = game.bAt.get(t);
  if (ex && ex.type === type && ex.owner === p.id) return upgradeBuilding(game, p, ex);
  const c = canBuildAt(game, p, type, t);
  if (!c.ok) return c;
  const price = priceOf(game, p, type);
  if (!canAfford(game, p, price)) return { ok: false, msg: `Need ${fmt(price)} gold` };
  spend(game, p, price); recordPurchase(p, type);
  const b = game.addBuilding(p.id, type, t, game.settings.instantBuild ? 0 : BUILDINGS[type].build);
  return { ok: true, b };
}

export function upgradeBuilding(game, p, b) {
  if (!b || b.dead || b.owner !== p.id) return { ok: false, msg: 'Not your building' };
  if (!b.ready) return { ok: false, msg: 'Still under construction' };
  if (b.level >= MAX_LEVEL) return { ok: false, msg: 'Max level reached' };
  const price = priceOf(game, p, b.type);
  if (!canAfford(game, p, price)) return { ok: false, msg: `Need ${fmt(price)} gold` };
  spend(game, p, price); recordPurchase(p, b.type);
  b.level++; b.maxHp = hpFor(b.level); b.hp = b.maxHp;
  return { ok: true, b, upgraded: true };
}

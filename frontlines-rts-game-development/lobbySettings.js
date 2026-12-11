// lobbySettings.js - OG OpenFront private-lobby options + Frontlines extras.
export const UNIT_TOGGLES = [
  ['city', 'City'], ['factory', 'Factory (Rail)'], ['port', 'Port'], ['defense', 'Defense Post'], ['warship', 'Warship'],
  ['silo', 'Missile Silo'], ['sam', 'SAM Launcher'], ['artillery', 'Artillery'], ['tankfactory', 'Tank Factory'],
  ['airport', 'Airport'], ['atom', 'Atom Bomb'], ['hydrogen', 'Hydrogen Bomb'], ['doomsday', 'Doomsday Bomb'],
  ['tradeplane', 'Trade Planes'], ['paratroopers', 'Paratroopers'], ['bomber', 'Bombers'],
];

export const DEFAULT_SETTINGS = {
  mode: 'ffa',            // ffa | teams | duos | trios | squads | hvn
  teamCount: 2,           // 2-7 when mode === 'teams'
  botDifficulty: 'balanced',
  botCount: 60,           // 0-400
  nations: true,
  instantBuild: false, randomSpawn: false, infiniteGold: false, infiniteTroops: false,
  compactMap: false, anonymousNames: false,
  gameLength: 0,          // minutes, 0 = unlimited
  allianceDuration: 120,  // seconds, 0 = permanent
  winThreshold: 80,       // % of land
  startingGold: 50000,
  goldMultiplier: 1,
  enabled: Object.fromEntries(UNIT_TOGGLES.map(([k]) => [k, true])),
};

export const DIFFICULTY = {
  relaxed:    { label: 'Relaxed',    interval: 9,   frac: 0.20, growth: 0.9,  nuke: 0 },
  balanced:   { label: 'Balanced',   interval: 5.5, frac: 0.30, growth: 1.0,  nuke: 0 },
  intense:    { label: 'Intense',    interval: 3.2, frac: 0.42, growth: 1.1,  nuke: 0.5 },
  impossible: { label: 'Impossible', interval: 1.8, frac: 0.55, growth: 1.25, nuke: 1 },
};

export function cloneSettings(s) { return JSON.parse(JSON.stringify(s)); }

// returns {teams:boolean, size:number|null, count:number|null, hvn:boolean}
export function modeInfo(s) {
  switch (s.mode) {
    case 'teams': return { teams: true, size: null, count: s.teamCount, hvn: false };
    case 'duos': return { teams: true, size: 2, count: null, hvn: false };
    case 'trios': return { teams: true, size: 3, count: null, hvn: false };
    case 'squads': return { teams: true, size: 4, count: null, hvn: false };
    case 'hvn': return { teams: true, size: null, count: 2, hvn: true };
    default: return { teams: false, size: null, count: null, hvn: false };
  }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function renderLobbySettings(root, settings, opts = {}) {
  const ro = !!opts.readonly, dis = ro ? 'disabled' : '';
  const sel = (k, list, cur) => `<select data-k="${k}" ${dis}>${list.map(([v, l]) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const chk = (k, label, cur) => `<label class="field"><span>${label}</span><input type="checkbox" data-k="${k}" ${cur ? 'checked' : ''} ${dis}></label>`;
  const num = (k, label, cur, min, max, step = 1) => `<label class="field"><span>${label}</span><input type="number" data-k="${k}" value="${cur}" min="${min}" max="${max}" step="${step}" ${dis}></label>`;
  root.innerHTML = `
  <div class="sgroup"><h4>GAME MODE</h4>
    <label class="field"><span>Mode</span>${sel('mode', [['ffa', 'Free for All'], ['teams', 'Teams'], ['duos', 'Duos'], ['trios', 'Trios'], ['squads', 'Squads'], ['hvn', 'Humans vs. Nations']], settings.mode)}</label>
    ${settings.mode === 'teams' ? `<label class="field"><span>Number of Teams</span>${sel('teamCount', [2, 3, 4, 5, 6, 7].map((n) => [n, n + ' teams']), settings.teamCount)}</label>` : ''}
  </div>
  <div class="sgroup"><h4>BOTS &amp; NATIONS</h4>
    <label class="field"><span>Bot Difficulty</span>${sel('botDifficulty', Object.entries(DIFFICULTY).map(([k, v]) => [k, v.label]), settings.botDifficulty)}</label>
    <label class="field"><span>Bot Count: <b id="lbl_botCount">${settings.botCount}</b></span><input type="range" data-k="botCount" min="0" max="400" step="5" value="${settings.botCount}" ${dis}></label>
    ${chk('nations', 'Nations (AI that builds cities &amp; infrastructure)', settings.nations)}
  </div>
  <div class="sgroup"><h4>MATCH MODIFIERS</h4>
    ${chk('instantBuild', 'Instant Build', settings.instantBuild)}
    ${chk('randomSpawn', 'Random Spawn', settings.randomSpawn)}
    ${chk('infiniteGold', 'Infinite Gold', settings.infiniteGold)}
    ${chk('infiniteTroops', 'Infinite Troops', settings.infiniteTroops)}
    ${chk('compactMap', 'Compact Map', settings.compactMap)}
    ${chk('anonymousNames', 'Anonymous Names', settings.anonymousNames)}
  </div>
  <div class="sgroup"><h4>RULES</h4>
    ${num('gameLength', 'Game Length (minutes, 0=∞)', settings.gameLength, 0, 180)}
    ${num('allianceDuration', 'Alliance Duration (sec, 0=∞)', settings.allianceDuration, 0, 3600, 10)}
    ${num('winThreshold', 'Win Threshold (% land)', settings.winThreshold, 10, 100)}
    ${num('startingGold', 'Starting Gold', settings.startingGold, 0, 1000000000, 10000)}
    ${num('goldMultiplier', 'Gold Multiplier (x)', settings.goldMultiplier, 0.1, 100, 0.1)}
  </div>
  <div class="sgroup"><h4>UNIT / BUILDING TOGGLES</h4><div class="togglegrid">
    ${UNIT_TOGGLES.map(([k, l]) => `<label><input type="checkbox" data-k="en.${k}" ${settings.enabled[k] !== false ? 'checked' : ''} ${dis}> ${l}</label>`).join('')}
  </div></div>`;
  if (ro) return;
  root.oninput = root.onchange = (e) => {
    const el = e.target, k = el.dataset && el.dataset.k;
    if (!k) return;
    let v;
    if (el.type === 'checkbox') v = el.checked;
    else if (el.type === 'number' || el.type === 'range') v = Number(el.value);
    else v = el.value;
    if (el.tagName === 'SELECT' && !isNaN(Number(v)) && k === 'teamCount') v = Number(v);
    if (k.startsWith('en.')) settings.enabled[k.slice(3)] = v; else settings[k] = v;
    if (k === 'botCount') { const l = root.querySelector('#lbl_botCount'); if (l) l.textContent = v; }
    if (k === 'mode' && e.type === 'change') renderLobbySettings(root, settings, opts);
    if (opts.onChange) opts.onChange(settings);
  };
}

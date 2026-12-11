// ui.js - pixel sprites, HUD, radial menu, build bar, input handling, cheat-code listener.
import { BUILDINGS, BUILD_ORDER, isEnabled, MAX_LEVEL } from './buildings.js';
import { priceOf, fmt, growthCurve, GROWTH_EXP, areFriends, canAfford } from './economy.js';
import { BOMBS } from './weapons.js';
import { TANKS, tankValue } from './groundUnits.js';
import { paraMaxPct, BOMBER_BUILD } from './airUnits.js';

/* ---------------- Pixel sprites (8x8) ---------------- */
const PAL = { k: '#0d1117', w: '#f4f4f4', y: '#ffd23f', r: '#e04040', g: '#9aa3ad', b: '#3a78d8', o: '#e08a2c' };
const SPR = {
  city: ['...kk...', '..kxxk..', '.kkxxkk.', '.kxwxwxk', '.kxxxxxk', '.kxwxwxk', '.kxxxxxk', '.kkkkkkk'],
  factory: ['..k..k..', '..k..k..', '..kk.kk.', '.kxxkxxk', '.kxxxxxk', '.kxwxwxk', '.kxxxxxk', '.kkkkkkk'],
  port: ['...kk...', '..kxxk..', '...kk...', '.kkxxkk.', '...kk...', 'k..kk..k', 'kkxkkxkk', '.kkkkkk.'],
  defense: ['kkkkkkkk', 'kxxxxxxk', 'kxwxxwxk', 'kxxwwxxk', 'kxxxxxxk', '.kxxxxk.', '..kxxk..', '...kk...'],
  silo: ['...kk...', '..kwwk..', '..kxxk..', '.kkxxkk.', '.kxxxxk.', '.kxrrxk.', 'kkxxxxkk', 'kkkkkkkk'],
  sam: ['....kk..', '...kxk..', '..kxk...', '.kxk.kk.', 'kxk.kxxk', 'kkkkkxxk', 'kxxxxxxk', 'kkkkkkkk'],
  artillery: ['........', '......kk', '.....kxk', 'kk..kxk.', 'kxkkxk..', 'kxxxxkk.', 'kkkxxxk.', '.kkkkk..'],
  tankfactory: ['........', '..kk....', '.kxxkkkk', 'kxxxxxxk', 'kxwxwxxk', 'kkkkkkkk', 'kgkgkgkg', '.kkkkkk.'],
  airport: ['...kk...', '...kk...', 'kk.kk.kk', '.kkxxkk.', '..kxxk..', '...kk...', '..kxxk..', '..kkkk..'],
  tank: ['........', '...kk...', '..kxxkkk', 'kkkxxxxk', 'kxxxxxxk', 'kgkgkgkk', '.kkkkkk.', '........'],
  train: ['........', '........', 'kkkkkkk.', 'kxwxwxk.', 'kxxxxxk.', 'kgkkkgk.', '........', '........'],
  ship: ['........', '....k...', '...kxk..', '..kxxxk.', 'kkkkkkkk', 'kxxxxxxk', '.kkkkkk.', '........'],
  plane: ['....k...', '....kk..', 'kkkkkxk.', 'kxxxxxxk', 'kkkkkxk.', '....kk..', '....k...', '........'],
  para: ['..kkkk..', '.kxxxxk.', 'kxwxxwxk', 'k.k..k.k', '..k..k..', '...kk...', '...kk...', '........'],
  bomb: ['...kk...', '..kxxk..', '.kxxxxk.', '.kxwxxk.', '.kxxxxk.', '..kxxk..', '...kk...', '........'],
};
const iconCache = new Map();
function shade(hex, f) { const n = (i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))); return `rgb(${n(1)},${n(3)},${n(5)})`; }
export function getIcon(type, color) {
  const key = type + color; let c = iconCache.get(key); if (c) return c;
  const spr = SPR[type] || SPR.city; c = document.createElement('canvas'); c.width = c.height = 8;
  const x = c.getContext('2d');
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const ch = spr[j][i]; if (ch === '.') continue;
    x.fillStyle = ch === 'x' ? color : ch === 'd' ? shade(color, 0.6) : PAL[ch]; x.fillRect(i, j, 1, 1);
  }
  iconCache.set(key, c); return c;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------------- Toasts & cheat code ---------------- */
export function toast(text, kind = '') {
  const box = document.getElementById('toasts'); if (!box) return;
  const d = document.createElement('div'); d.className = 'toast ' + kind; d.textContent = text; box.appendChild(d);
  while (box.children.length > 4) box.removeChild(box.firstChild);
  setTimeout(() => d.remove(), 4000);
}
const CHEAT = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', '6', '5', '4', '8'];
export function installCheatListener(onActivate) {
  let buf = [];
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    buf.push(e.key); if (buf.length > CHEAT.length) buf.shift();
    if (buf.length === CHEAT.length && buf.every((k, i) => k === CHEAT[i])) { buf = []; onActivate(); }
  });
}

/* ---------------- HUD ---------------- */
export function createUI(session) {
  const { game, renderer } = session, canvas = renderer.canvas, hud = document.getElementById('hud');
  const me = () => game.players[game.localId];
  const send = (c) => session.send(c);
  const S = { mode: null, sel: 0, atk: 40, radial: null, last: { x: 0, y: 0 }, selKey: '', keys: new Set(), hudT: 0 };
  const total = game.map.land;

  hud.innerHTML = `
    <div id="lb" class="panel"></div>
    <div id="hoverInfo" class="panel" style="position:absolute;top:8px;left:50%;transform:translateX(-50%);font-size:17px;padding:2px 10px;pointer-events:none"></div>
    <div id="topRight"><div class="panel"><div class="px" id="clock">00:00</div><div id="phaseInfo" style="font-size:16px;color:#8fb1ee"></div>
      <button class="pxbtn sm danger" id="btnLeave" style="margin-top:4px">LEAVE</button></div></div>
    <canvas id="mini"></canvas>
    <div id="events"></div>
    <div id="banner" class="hidden"></div>
    <div id="allyBox" class="hidden panel"></div>
    <div id="botLeft" class="panel">
      <div class="statrow"><span>GOLD</span><b id="goldV">0</b><span id="incV" style="color:#8fd18f"></span></div>
      <div class="statrow"><span style="color:#7fb0ff">TROOPS</span><b id="troopV">0</b></div>
      <div class="statrow"><span style="color:#ffd870">WORKERS</span><b id="workV">0</b></div>
      <div class="bar"><div class="t" id="popT"></div><div class="w" id="popW"></div><div class="mark" style="left:41%"></div></div>
      <div class="statrow" style="font-size:16px"><span id="popLbl"></span><span id="maxLbl"></span></div>
      <canvas id="bell" width="150" height="36"></canvas>
      <div class="statrow" style="font-size:16px"><span>WORKERS</span><b id="ratioLbl">60%</b><span>TROOPS</span></div>
      <input type="range" id="ratio" min="0" max="100" value="60">
      <div class="statrow"><span>ATTACK</span><b id="atkLbl">40%</b></div>
      <input type="range" id="atk" min="1" max="100" value="40">
    </div>
    <div id="buildBar"></div>
    <div id="selPanel" class="panel hidden"></div>
    <div id="radial"></div>
    <div id="endScreen" class="hidden"></div>`;
  const $ = (id) => hud.querySelector('#' + id);
  const mini = $('mini'); mini.width = 190; mini.height = Math.round(190 * game.h / game.w); mini.style.top = '128px'; renderer.mini = mini;
  $('btnLeave').onclick = () => { if (confirm('Leave the game?')) session.leave(); };

  /* ----- build bar ----- */
  const ITEMS = [
    ...BUILD_ORDER.map((t) => ({ id: t, key: BUILDINGS[t].key, label: BUILDINGS[t].name.split(' ')[0], icon: t, en: t, price: () => priceOf(game, me(), t), mode: { kind: 'place', type: t } })),
    { id: 'warship', key: '0', label: 'Warship', icon: 'ship', en: 'warship', price: () => priceOf(game, me(), 'warship'), run: buyWarship },
    { id: 'atom', key: 'B', label: 'A-Bomb', icon: 'bomb', en: 'atom', price: () => priceOf(game, me(), 'atom'), mode: { kind: 'bomb', bomb: 'atom' } },
    { id: 'hydrogen', key: 'H', label: 'H-Bomb', icon: 'bomb', en: 'hydrogen', price: () => priceOf(game, me(), 'hydrogen'), mode: { kind: 'bomb', bomb: 'hydrogen' } },
    { id: 'doomsday', key: 'X', label: 'Doomsday', icon: 'bomb', en: 'doomsday', price: () => priceOf(game, me(), 'doomsday'), mode: { kind: 'bomb', bomb: 'doomsday' } },
    { id: 'para', key: 'P', label: 'Paradrop', icon: 'para', en: 'paratroopers', price: () => -1, mode: { kind: 'para' } },
    { id: 'boat', key: 'T', label: 'Boat', icon: 'ship', en: null, price: () => -1, mode: { kind: 'boat' } },
  ];
  const bar = $('buildBar');
  for (const it of ITEMS) {
    const d = document.createElement('div'); d.className = 'bbtn'; d.dataset.id = it.id;
    d.innerHTML = `<span class="k">${it.key}</span><canvas width="8" height="8"></canvas><div class="nm">${it.label}</div><div class="pr"></div>`;
    d.querySelector('canvas').getContext('2d').drawImage(getIcon(it.icon, '#ffd23f'), 0, 0);
    d.onclick = () => activate(it);
    bar.appendChild(d); it.el = d; it.pr = d.querySelector('.pr');
  }
  function activate(it) {
    if (it.run) { it.run(); return; }
    if (S.mode && S.mode.id === it.id) { setMode(null); return; }
    setMode({ ...it.mode, id: it.id });
  }
  function setMode(m) {
    S.mode = m; renderer.ov.mode = m;
    for (const it of ITEMS) it.el.classList.toggle('active', !!m && m.id === it.id);
    if (m) toast(modeHint(m), ''); 
  }
  function modeHint(m) {
    switch (m.kind) {
      case 'place': return `Click your territory to place ${BUILDINGS[m.type].name} (Esc cancels)`;
      case 'bomb': return `Click target for ${BOMBS[m.bomb].name} (Esc cancels)`;
      case 'para': return 'Click anywhere to drop paratroopers';
      case 'boat': return 'Click a coast to send a transport boat';
      case 'aim': return 'Click & DRAG on the map to draw the path';
      default: return '';
    }
  }
  function buyWarship() {
    const m = me(); let port = S.sel ? game.buildingById(S.sel) : null;
    if (!port || port.type !== 'port') port = game.buildings.find((b) => b.type === 'port' && b.owner === m.id && b.ready);
    if (!port) return toast('You need a Port first', 'bad');
    send({ k: 'warship', bid: port.id });
  }

  /* ----- selection panel ----- */
  const sel = $('selPanel');
  function select(b) { S.sel = b ? b.id : 0; renderer.ov.selId = S.sel; S.selKey = ''; if (!b) sel.classList.add('hidden'); refreshSel(true); if (S.mode && S.mode.kind === 'aim' && !b) setMode(null); }
  function selInfo(b) {
    const out = [];
    if (!b.ready) return 'Under construction...';
    if (b.type === 'city') out.push('+' + fmt(250000 * b.level) + ' max population');
    if (b.type === 'artillery') out.push(`Shell dmg ${Math.round(30 * (1 + 0.6 * (b.level - 1)))} / range ${(14 + 6 * (b.level - 1))}`);
    if (b.type === 'tankfactory') {
      const t = b.tank; const cls = TANKS[b.order || 'light'];
      out.push(t ? `Tank: ${t.state.toUpperCase()}` : `Building ${cls.name}: ${b.progMax ? Math.min(100, Math.floor(b.prog / b.progMax * 100)) : 0}%`);
    }
    if (b.type === 'airport') {
      out.push(`Para cap: ${(paraMaxPct(game, me()) * 100).toFixed(0)}% of troops`);
      if (b.level < 3) out.push('Bombers unlock at Lv3'); else out.push(b.bomber ? `Bomber: ${b.bomber.state.toUpperCase()}` : `Bomber build: ${Math.min(100, Math.floor((b.prog || 0) / BOMBER_BUILD * 100))}%`);
    }
    return out.join('<br>');
  }
  function refreshSel(force) {
    const b = S.sel ? game.buildingById(S.sel) : null;
    if (!b || b.owner !== game.localId) { if (S.sel) { S.sel = 0; renderer.ov.selId = 0; } sel.classList.add('hidden'); return; }
    sel.classList.remove('hidden');
    const key = b.id + ':' + b.level + ':' + (b.order || '') + ':' + b.ready + ':' + (S.mode ? S.mode.kind : '');
    if (key !== S.selKey || force) {
      S.selKey = key;
      const m = me(), def = BUILDINGS[b.type];
      let h = `<h3>${def.name.toUpperCase()} Lv${b.level}</h3><div>HP <span id="selHp"></span></div><div id="selStat" style="margin:4px 0"></div>`;
      if (b.type === 'tankfactory') {
        h += `<div class="cls">${Object.entries(TANKS).map(([k, v]) => `<button class="pxbtn sm ${b.order === k ? 'sel' : ''}" data-a="cls:${k}" title="${fmt(tankValue(game, m, k))} troop-equivalent">${v.name}</button>`).join('')}</div>
          <button class="pxbtn sm" data-a="aim">&#10140; AIM TANK (drag)</button><button class="pxbtn sm" data-a="recall">RECALL TANK</button>`;
      }
      if (b.type === 'airport') {
        h += `<button class="pxbtn sm" data-a="para">PARADROP</button>`;
        if (b.level >= 3) h += `<button class="pxbtn sm" data-a="aim">&#10140; AIM BOMBER (drag)</button><button class="pxbtn sm" data-a="recall">RECALL BOMBER</button>`;
      }
      if (b.type === 'port') h += `<button class="pxbtn sm" data-a="warship">BUY WARSHIP (${fmt(priceOf(game, m, 'warship'))})</button>`;
      if (b.type === 'silo') h += ['atom', 'hydrogen', 'doomsday'].map((k) => `<button class="pxbtn sm danger" data-a="bomb:${k}">${BOMBS[k].name} (${fmt(priceOf(game, m, k))})</button>`).join('');
      h += `<button class="pxbtn sm gold" data-a="upgrade">${b.level >= MAX_LEVEL ? 'MAX LEVEL' : 'UPGRADE (' + fmt(priceOf(game, m, b.type)) + ')'}</button><button class="pxbtn sm" data-a="close">CLOSE</button>`;
      sel.innerHTML = h;
    }
    $('selHp').textContent = `${Math.round(b.hp)}/${b.maxHp}`;
    $('selStat').innerHTML = selInfo(b);
  }
  sel.addEventListener('click', (e) => {
    const a = e.target.dataset && e.target.dataset.a; if (!a) return;
    const b = game.buildingById(S.sel); if (!b) return;
    if (a === 'close') select(null);
    else if (a === 'upgrade') send({ k: 'upgrade', bid: b.id });
    else if (a.startsWith('cls:')) send({ k: 'tankClass', bid: b.id, cls: a.slice(4) });
    else if (a === 'aim') setMode({ kind: 'aim', id: 'aim', bid: b.id });
    else if (a === 'recall') send({ k: 'recall', bid: b.id });
    else if (a === 'warship') send({ k: 'warship', bid: b.id });
    else if (a === 'para') setMode({ kind: 'para', id: 'para' });
    else if (a.startsWith('bomb:')) setMode({ kind: 'bomb', bomb: a.slice(5), id: a.slice(5) });
    // optimistic highlight for class buttons (host/client both get real data on next sync)
    if (a.startsWith('cls:')) { b.order = a.slice(4); S.selKey = ''; }
  });

  /* ----- radial menu ----- */
  const radial = $('radial');
  function closeRadial() { radial.innerHTML = ''; S.radial = null; }
  function openRadial(sx, sy, ti) {
    const m = me(); if (!m || ti.t < 0 || game.phase !== 'play') return;
    S.radial = { sx, sy, ti };
    showRing(sx, sy, mainItems(ti), ti);
  }
  function showRing(sx, sy, items, ti) {
    radial.innerHTML = ''; radial.style.left = sx + 'px'; radial.style.top = sy + 'px';
    const c = document.createElement('div'); c.className = 'center'; radial.appendChild(c);
    const n = items.length, R = Math.max(70, n * 13);
    items.forEach((it, i) => {
      const a = i / n * Math.PI * 2 - Math.PI / 2, b = document.createElement('div');
      b.className = 'rb' + (it.off ? ' off' : ''); b.style.left = Math.cos(a) * R + 'px'; b.style.top = Math.sin(a) * R + 'px';
      b.innerHTML = esc(it.l) + (it.s ? `<small>${esc(it.s)}</small>` : '');
      b.onmousedown = (e) => e.stopPropagation();
      b.onclick = (e) => { e.stopPropagation(); if (it.sub) showRing(sx, sy, it.sub(), ti); else { closeRadial(); if (it.f) it.f(); } };
      radial.appendChild(b);
    });
  }
  function mainItems(ti) {
    const m = me(), t = ti.t, o = game.owner[t], land = game.map.terrain[t] !== 0, items = [], b = game.bAt.get(t);
    if (land && o !== m.id) {
      items.push({ l: 'ATTACK', f: () => send({ k: 'attack', t, pct: S.atk }) });
      items.push({ l: 'BOAT', f: () => send({ k: 'boat', t, pct: S.atk }) });
      if (isEnabled(game, 'paratroopers')) items.push({ l: 'PARADROP', s: (paraMaxPct(game, m) * 100).toFixed(0) + '% max', off: paraMaxPct(game, m) <= 0, f: () => send({ k: 'para', t, pct: S.atk }) });
    }
    if (land && o === m.id) items.push({ l: 'BUILD', sub: () => BUILD_ORDER.map((ty) => ({ l: BUILDINGS[ty].name, s: fmt(priceOf(game, m, ty)), off: !isEnabled(game, ty), f: () => send({ k: 'build', type: ty, t }) })) });
    if (b && b.owner === m.id) { items.push({ l: 'SELECT', f: () => select(b) }); items.push({ l: 'UPGRADE', s: fmt(priceOf(game, m, b.type)), f: () => send({ k: 'upgrade', bid: b.id }) }); }
    if (!land) items.push({ l: 'WARSHIPS HERE', f: () => send({ k: 'moveShips', t }) });
    items.push({ l: 'BOMB', sub: () => ['atom', 'hydrogen', 'doomsday'].map((k) => ({ l: BOMBS[k].name, s: fmt(priceOf(game, m, k)), off: !isEnabled(game, k), f: () => send({ k: 'bomb', kind: k, t }) })) });
    if (land && o && o !== m.id) {
      if (areFriends(game, m.id, o)) { if (!game.teamsOn || game.players[o].team !== m.team) items.push({ l: 'BREAK ALLY', f: () => send({ k: 'unally', to: o }) }); }
      else items.push({ l: 'ALLIANCE', f: () => send({ k: 'ally', to: o }) });
    }
    items.push({ l: 'CANCEL' });
    return items;
  }

  /* ----- input ----- */
  const rectOf = () => canvas.getBoundingClientRect();
  let drag = null, aim = null;
  function buildingNear(x, y) {
    let best = null, bd = Math.max(0.9, 10 / renderer.cam.z);
    for (const b of game.buildings) { if (b.dead) continue; const d = Math.hypot(b.x + 0.5 - x, b.y + 0.5 - y); if (d < bd) { bd = d; best = b; } }
    return best;
  }
  function leftClick(ti) {
    const m = me(); if (!m || ti.t < 0) return;
    if (game.phase === 'spawn') { send({ k: 'spawn', t: ti.t }); return; }
    const md = S.mode;
    if (md) {
      if (md.kind === 'place') { send({ k: 'build', type: md.type, t: ti.t }); if (!S.shift) setMode(null); }
      else if (md.kind === 'bomb') { send({ k: 'bomb', kind: md.bomb, t: ti.t }); setMode(null); }
      else if (md.kind === 'para') { send({ k: 'para', t: ti.t, pct: S.atk }); setMode(null); }
      else if (md.kind === 'boat') { send({ k: 'boat', t: ti.t, pct: S.atk }); setMode(null); }
      return;
    }
    const b = buildingNear(ti.x, ti.y);
    if (b && b.owner === m.id) { select(b); return; }
    select(null);
    if (game.map.terrain[ti.t] !== 0 && game.owner[ti.t] !== m.id) send({ k: 'attack', t: ti.t, pct: S.atk });
  }
  canvas.addEventListener('mousedown', (e) => {
    closeRadial();
    const r = rectOf(), sx = e.clientX - r.left, sy = e.clientY - r.top, ti = renderer.screenToTile(sx, sy);
    S.last = { x: sx, y: sy };
    if (e.button === 0) {
      if (S.mode && S.mode.kind === 'aim') { aim = { x0: ti.x, y0: ti.y, x1: ti.x, y1: ti.y }; renderer.ov.aim = aim; return; }
      drag = { sx, sy, cx: renderer.cam.x, cy: renderer.cam.y, moved: false, btn: 0, ctrl: e.ctrlKey || e.metaKey };
    } else if (e.button === 1) { e.preventDefault(); drag = { sx, sy, cx: renderer.cam.x, cy: renderer.cam.y, moved: true, btn: 1 }; }
  });
  window.addEventListener('mousemove', (e) => {
    const r = rectOf(), sx = e.clientX - r.left, sy = e.clientY - r.top, ti = renderer.screenToTile(sx, sy);
    if (e.target === canvas) {
      renderer.ov.hover = ti; S.last = { x: sx, y: sy };
      const o = ti.t >= 0 ? game.owner[ti.t] : 0, p = o ? game.players[o] : null, terr = ti.t >= 0 ? ['Ocean', 'Plains', 'Forest', 'Desert', 'Mountains', 'Tundra'][game.map.terrain[ti.t]] : '';
      $('hoverInfo').textContent = ti.t < 0 ? '' : `${terr}${p ? ' - ' + game.nameOf(p) : ''}`;
    }
    if (aim) { aim.x1 = ti.x; aim.y1 = ti.y; }
    else if (drag) {
      const dx = sx - drag.sx, dy = sy - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) > 5) drag.moved = true;
      if (drag.moved) { renderer.cam.x = drag.cx + dx; renderer.cam.y = drag.cy + dy; renderer.clamp(); }
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (aim) {
      const a = aim; aim = null; renderer.ov.aim = null;
      if (Math.hypot(a.x1 - a.x0, a.y1 - a.y0) < 1.5) toast('Drag a longer line to aim', 'bad');
      else send({ k: 'aim', bid: S.mode ? S.mode.bid : S.sel, x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 });
      setMode(null); return;
    }
    if (drag) {
      const d = drag; drag = null;
      if (!d.moved && d.btn === 0 && e.target === canvas) {
        const ti = renderer.screenToTile(d.sx, d.sy);
        if (d.ctrl) openRadial(d.sx, d.sy, ti); else leftClick(ti);
      }
    }
  });
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault(); const r = rectOf(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (S.mode) { setMode(null); return; }
    openRadial(sx, sy, renderer.screenToTile(sx, sy));
  });
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); const r = rectOf(); renderer.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.2 : 1 / 1.2); }, { passive: false });
  // minimap navigation
  let miniDown = false;
  const miniGo = (e) => { const r = mini.getBoundingClientRect(); renderer.centerOn((e.clientX - r.left) / r.width * game.w, (e.clientY - r.top) / r.height * game.h); };
  mini.addEventListener('mousedown', (e) => { miniDown = true; miniGo(e); });
  window.addEventListener('mousemove', (e) => { if (miniDown) miniGo(e); });
  window.addEventListener('mouseup', () => { miniDown = false; });

  /* ----- keyboard ----- */
  const KEYMAP = {}; for (const it of ITEMS) KEYMAP[it.key.toLowerCase()] = it;
  window.addEventListener('keydown', (e) => {
    if (document.getElementById('screenGame').classList.contains('hidden')) return;
    if (e.target && (e.target.tagName === 'INPUT' && e.target.type !== 'range')) return;
    if (e.key.startsWith('Arrow')) e.preventDefault();
    S.shift = e.shiftKey;
    const k = e.key.toLowerCase();
    S.keys.add(k);
    if (e.repeat) return;
    if (k === 'escape') { setMode(null); closeRadial(); select(null); }
    else if (KEYMAP[k] && !e.ctrlKey && !e.metaKey) activate(KEYMAP[k]);
    else if (k === 'u' && S.sel) send({ k: 'upgrade', bid: S.sel });
    else if (k === 'q') setAtk(S.atk - 5); else if (k === 'e') setAtk(S.atk + 5);
    else if (k === ' ') { const m = me(); if (m && m.spawnTile !== undefined) renderer.centerOn((m.spawnTile % game.w), ((m.spawnTile / game.w) | 0), Math.max(renderer.cam.z, 6)); }
  });
  window.addEventListener('keyup', (e) => { S.keys.delete(e.key.toLowerCase()); S.shift = e.shiftKey; });

  /* ----- sliders ----- */
  function setAtk(v) { S.atk = Math.max(1, Math.min(100, Math.round(v))); $('atk').value = S.atk; }
  $('atk').oninput = (e) => setAtk(+e.target.value);
  $('ratio').oninput = (e) => { send({ k: 'ratio', v: +e.target.value / 100 }); const m = me(); if (m) m.troopRatio = +e.target.value / 100; };

  /* ----- HUD refresh ----- */
  function drawBell(P, max) {
    const c = $('bell'), x = c.getContext('2d'), W = c.width, H = c.height, peakX = GROWTH_EXP / (1 + GROWTH_EXP), peakV = growthCurve(peakX);
    x.fillStyle = '#0a1124'; x.fillRect(0, 0, W, H);
    x.strokeStyle = '#58c26a'; x.lineWidth = 2; x.beginPath();
    for (let i = 0; i <= W; i += 2) { const v = growthCurve(i / W) / peakV, y = H - 5 - v * (H - 11); if (i) x.lineTo(i, y); else x.moveTo(i, y); }
    x.stroke();
    x.strokeStyle = '#ffffff55'; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(W * 0.41, 2); x.lineTo(W * 0.41, H); x.stroke(); x.setLineDash([]);
    x.fillStyle = '#ffd23f'; x.font = '10px monospace'; x.fillText('41%', W * 0.41 + 3, 10);
    const f = Math.max(0, Math.min(1, P / Math.max(1, max))), v = growthCurve(f) / peakV;
    x.fillStyle = '#fff'; x.fillRect(f * W - 3, H - 5 - v * (H - 11) - 3, 6, 6);
  }
  function refreshHUD() {
    const m = me(); if (!m) return;
    // leaderboard
    const alive = game.players.filter((p) => p && p.alive && p.tiles > 0).sort((a, b) => b.tiles - a.tiles);
    const top = alive.slice(0, 5), rows = top.map((p, i) => ({ p, i }));
    const mi = alive.indexOf(m); if (mi >= 5) rows.push({ p: m, i: mi });
    $('lb').innerHTML = rows.map(({ p, i }) => `<div class="row ${p === m ? 'me' : ''}"><span>${i + 1}.</span><span class="sw" style="background:${p.color}"></span><span>${esc(game.nameOf(p).slice(0, 12))}</span><span style="margin-left:auto">${(p.tiles / total * 100).toFixed(1)}%</span></div>`).join('') || '<div>-</div>';
    // clock
    const T = game.time, mm = String(Math.floor(T / 60)).padStart(2, '0'), ss = String(Math.floor(T % 60)).padStart(2, '0');
    $('clock').textContent = `${mm}:${ss}`;
    const s = game.settings; $('phaseInfo').textContent = (game.phase === 'spawn' ? 'SPAWN PHASE' : game.phase === 'over' ? 'GAME OVER' : (s.gameLength ? `${Math.max(0, Math.ceil(s.gameLength - T / 60))} min left` : `Win at ${s.winThreshold}%`)) + ` | ${alive.length} alive`;
    // banner
    const ban = $('banner');
    if (game.phase === 'spawn') { ban.classList.remove('hidden'); ban.innerHTML = m.spawned ? `SPAWN SET - click to move it<br>Starting in ${Math.ceil(game.spawnLeft)}s` : `CHOOSE YOUR SPAWN<br>Click on land (${Math.ceil(game.spawnLeft)}s)`; }
    else ban.classList.add('hidden');
    // stats
    const P = m.troops + m.workers, max = Math.max(1, m.maxPop || 1);
    $('goldV').textContent = fmt(m.gold); $('incV').textContent = '+' + fmt(m.income || 0) + '/s';
    $('troopV').textContent = fmt(m.troops) + (m.infTroops ? ' ∞' : ''); $('workV').textContent = fmt(m.workers);
    $('popT').style.width = Math.min(100, m.troops / max * 100) + '%'; $('popW').style.width = Math.min(100 - m.troops / max * 100, m.workers / max * 100) + '%';
    $('popLbl').textContent = `Pop ${fmt(P)} (${(P / max * 100).toFixed(0)}%)`; $('maxLbl').textContent = `Max ${fmt(max)}`;
    drawBell(P, max);
    const rs = $('ratio'); if (document.activeElement !== rs) rs.value = Math.round(m.troopRatio * 100);
    $('ratioLbl').textContent = Math.round(m.troopRatio * 100) + '% troops';
    $('atkLbl').textContent = `${S.atk}% (${fmt(m.troops * S.atk / 100)})`;
    // build bar
    for (const it of ITEMS) {
      const en = it.en ? isEnabled(game, it.en) : true, pr = it.price();
      it.pr.textContent = pr < 0 ? (it.id === 'para' ? (paraMaxPct(game, m) * 100).toFixed(0) + '%' : 'free') : fmt(pr);
      it.el.classList.toggle('off', !en || (pr > 0 && !canAfford(game, m, pr)));
      it.el.style.display = en ? '' : 'none';
    }
    refreshSel(false);
  }

  /* ----- events / alliance / end ----- */
  function logEvent(text, kind) {
    const d = document.createElement('div'); d.textContent = text; if (kind === 'doom') d.style.borderColor = '#ff3030'; else if (kind === 'war') d.style.borderColor = '#ff9a2a';
    const ev = $('events'); ev.appendChild(d); while (ev.children.length > 7) ev.removeChild(ev.firstChild); setTimeout(() => d.remove(), 14000);
  }
  function askAlly(from) {
    const p = game.players[from], box = $('allyBox'); if (!p) return;
    box.classList.remove('hidden');
    box.innerHTML = `<div style="margin-bottom:6px">${esc(game.nameOf(p))} proposes an alliance</div><button class="pxbtn sm gold" id="aY">ACCEPT</button> <button class="pxbtn sm danger" id="aN">DECLINE</button>`;
    const done = (yes) => { send({ k: 'allyResp', from, yes }); box.classList.add('hidden'); };
    box.querySelector('#aY').onclick = () => done(true); box.querySelector('#aN').onclick = () => done(false);
    setTimeout(() => box.classList.add('hidden'), 20000);
  }
  function showEnd(w) {
    const e = $('endScreen'), won = w.ids && w.ids.includes(game.localId);
    e.classList.remove('hidden');
    e.innerHTML = `<div class="box"><h2>${won ? 'VICTORY!' : 'GAME OVER'}</h2><div style="font-size:24px;margin-bottom:16px">Winner: <b style="color:${w.color}">${esc(w.name)}</b></div><button class="pxbtn big" id="endBtn">MAIN MENU</button></div>`;
    e.querySelector('#endBtn').onclick = () => session.leave();
  }

  /* ----- per-frame ----- */
  function update(dt) {
    const sp = 700 * dt;
    if (S.keys.has('w') || S.keys.has('arrowup')) renderer.cam.y += sp;
    if (S.keys.has('s') || S.keys.has('arrowdown')) renderer.cam.y -= sp;
    if (S.keys.has('a') || S.keys.has('arrowleft')) renderer.cam.x += sp;
    if (S.keys.has('d') || S.keys.has('arrowright')) renderer.cam.x -= sp;
    renderer.clamp();
    S.hudT -= dt; if (S.hudT <= 0) { S.hudT = 0.2; refreshHUD(); }
  }
  // initial camera: centre on own spawn when it appears
  let centered = false;
  const origUpdate = update;
  function updateWrap(dt) {
    origUpdate(dt);
    const m = me();
    if (!centered && m && m.spawned) {
      let tx, ty;
      if (m.spawnTile !== undefined) { tx = m.spawnTile % game.w; ty = (m.spawnTile / game.w) | 0; }
      else if (game.cent && game.cent.c[m.id]) { tx = game.cent.sx[m.id] / game.cent.c[m.id]; ty = game.cent.sy[m.id] / game.cent.c[m.id]; }
      if (tx !== undefined) { centered = true; renderer.centerOn(tx, ty, Math.max(renderer.cam.z, 5)); }
    }
  }
  refreshHUD();
  return { update: updateWrap, logEvent, askAlly, showEnd, onResize: () => renderer.clamp() };
}

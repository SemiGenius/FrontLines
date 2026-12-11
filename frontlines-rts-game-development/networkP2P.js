// networkP2P.js - serverless multiplayer over WebRTC using PeerJS' free public broker.
// Host PC = authoritative simulation. Friends join with a short invite code.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PREFIX = 'frontlines-';
const randCode = () => Array.from({ length: 5 }, () => ALPHABET[(Math.random() * ALPHABET.length) | 0]).join('');
const peerAvailable = () => typeof window !== 'undefined' && typeof window.Peer === 'function';

export class HostNet {
  constructor() { this.peer = null; this.conns = new Map(); this.names = new Map(); this.code = null; this.h = {}; }
  on(ev, fn) { this.h[ev] = fn; return this; }
  emit(ev, ...a) { if (this.h[ev]) this.h[ev](...a); }
  open() {
    return new Promise((resolve, reject) => {
      if (!peerAvailable()) return reject(new Error('PeerJS not loaded'));
      let tries = 0;
      const attempt = () => {
        const code = randCode();
        const peer = new window.Peer(PREFIX + code.toLowerCase(), { debug: 0 });
        const to = setTimeout(() => { try { peer.destroy(); } catch (e) {} reject(new Error('Broker timeout')); }, 12000);
        peer.on('open', () => { clearTimeout(to); this.peer = peer; this.code = code; this.bind(peer); resolve(code); });
        peer.on('error', (err) => {
          clearTimeout(to);
          if (err && err.type === 'unavailable-id' && tries++ < 5) { try { peer.destroy(); } catch (e) {} attempt(); }
          else if (!this.peer) reject(err);
        });
      };
      attempt();
    });
  }
  bind(peer) {
    peer.on('connection', (conn) => {
      conn.on('open', () => { this.conns.set(conn.peer, conn); });
      conn.on('data', (m) => {
        if (!m || !m.t) return;
        if (m.t === 'hello') { this.names.set(conn.peer, String(m.name || 'Player').slice(0, 16)); this.emit('join', conn.peer, this.names.get(conn.peer)); }
        else if (m.t === 'cmd') this.emit('cmd', conn.peer, m.c);
      });
      const drop = () => { this.conns.delete(conn.peer); this.names.delete(conn.peer); this.emit('leave', conn.peer); };
      conn.on('close', drop); conn.on('error', drop);
    });
  }
  peers() { return [...this.conns.keys()].filter((id) => this.names.has(id)).map((id) => ({ id, name: this.names.get(id) })); }
  sendTo(id, msg) { const c = this.conns.get(id); if (c && c.open) try { c.send(msg); } catch (e) {} }
  broadcast(msg) { for (const c of this.conns.values()) if (c.open) try { c.send(msg); } catch (e) {} }
  close() { try { if (this.peer) this.peer.destroy(); } catch (e) {} }
}

export class ClientNet {
  constructor() { this.peer = null; this.conn = null; this.h = {}; }
  on(ev, fn) { this.h[ev] = fn; return this; }
  connect(code, name) {
    return new Promise((resolve, reject) => {
      if (!peerAvailable()) return reject(new Error('PeerJS not loaded'));
      const peer = new window.Peer({ debug: 0 });
      this.peer = peer;
      const to = setTimeout(() => reject(new Error('Could not reach host (check the code)')), 15000);
      peer.on('error', (e) => { clearTimeout(to); reject(new Error(e && e.type === 'peer-unavailable' ? 'No lobby with that code' : (e && e.type) || 'Connection error')); });
      peer.on('open', () => {
        const conn = peer.connect(PREFIX + code.toLowerCase(), { reliable: true });
        this.conn = conn;
        conn.on('open', () => { clearTimeout(to); conn.send({ t: 'hello', name }); resolve(); });
        conn.on('data', (m) => { if (m && m.t && this.h[m.t]) this.h[m.t](m); if (this.h['*']) this.h['*'](m); });
        conn.on('close', () => { if (this.h.closed) this.h.closed(); });
        conn.on('error', () => { if (this.h.closed) this.h.closed(); });
      });
    });
  }
  sendCmd(c) { if (this.conn && this.conn.open) try { this.conn.send({ t: 'cmd', c }); } catch (e) {} }
  close() { try { if (this.peer) this.peer.destroy(); } catch (e) {} }
}

// Run-length encoding of the tile-owner array (periodic resync insurance for clients).
export function rleEncode(arr) {
  const out = []; let v = arr[0], c = 1;
  for (let i = 1; i < arr.length; i++) { if (arr[i] === v) c++; else { out.push(v, c); v = arr[i]; c = 1; } }
  out.push(v, c); return out;
}
export function rleDecode(rle, target) {
  let i = 0;
  for (let k = 0; k < rle.length; k += 2) { const v = rle[k], c = rle[k + 1]; target.fill(v, i, i + c); i += c; }
}

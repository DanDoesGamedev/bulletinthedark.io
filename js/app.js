/* Bullet In The Dark - app layer: transport, host/client sessions, rendering, HUD, sound, lobby UI. */
import { DIRS, hitTest, Sim } from './sim.js';

const json = (name) => fetch(new URL(`../data/${name}.json`, import.meta.url)).then((r) => r.json());
const [TUNABLES, LOBBY_SETTINGS, MODE_ROWS, ADDONS, FX] = await Promise.all(['tunables', 'lobby-settings', 'modes', 'addons', 'fx'].map(json));
const MODES = Object.fromEntries(MODE_ROWS.map((m) => [m.id, m]));
const DEFAULT_MODE = MODE_ROWS[0].id;
const $ = (s) => document.querySelector(s);

// Transport timings and limits (not feel).
const NET = {
  hostInterpMult: 1.5, snapKeepMs: 1500, inputKeepaliveMs: 200, cursorSendMs: 33,
  lobbyPingMs: 1000, peerTimeoutMs: 6000, joinTimeoutMs: 12000, maxPlayers: 8,
};
const ROOM_PREFIX = 'bulletinthedark-v2-';
const HOST_ID = 'host';
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16) || 'Player';

// ---------------------------------------------------------------- Player settings (this device only)
// Each row steps through its values. Shown on the title screen and in the pause menu.
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SETTINGS = [
  { key: 'volume', label: 'Sound', values: [100, 60, 30, 0], names: ['100%', '60%', '30%', 'off'], start: store.get('bitd.muted', '0') === '1' ? 0 : 100 },
  { key: 'shake', label: 'Screen shake', values: [1, 0], names: ['on', 'off'], start: calm ? 0 : 1 },
  { key: 'crosshair', label: 'Crosshairs', values: [1, 1.5], names: ['normal', 'large'], start: 1 },
];
const Prefs = Object.fromEntries(SETTINGS.map((o) => { const v = Number(store.get('bitd.' + o.key, o.start)); return [o.key, o.values.includes(v) ? v : o.start]; }));
function setPref(key, v) { Prefs[key] = v; store.set('bitd.' + key, v); Sfx.level(); UI.settings(); }
const prefText = (o) => `${o.label}: ${o.names[o.values.indexOf(Prefs[o.key])]}`;
const nextPref = (o) => setPref(o.key, o.values[(o.values.indexOf(Prefs[o.key]) + 1) % o.values.length]);

// ---------------------------------------------------------------- Sound
const Sfx = {
  ctx: null, master: null, out: null, loud: Prefs.volume || 100,
  unlock() {
    if (!this.ctx) {
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
      this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination); this.level();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  level() { if (this.master) this.master.gain.value = Prefs.volume / 100; },
  toggle() { if (Prefs.volume) this.loud = Prefs.volume; setPref('volume', Prefs.volume ? 0 : this.loud); },
  tone(f, dur, type, vol, f2, when) {
    const c = this.ctx, t = c.currentTime + (when || 0);
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol, freq) {
    const c = this.ctx, n = Math.floor(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = b; f.type = 'bandpass'; f.frequency.value = freq; g.gain.value = vol;
    s.connect(f).connect(g).connect(this.out); s.start();
  },
  /** `side` is -1 (left) to 1 (right), so a shot is heard from where it landed. */
  play(name, side) {
    if (!Prefs.volume || !this.ctx || this.ctx.state !== 'running') return;
    this.out = this.master;
    if (side && this.ctx.createStereoPanner) { const p = this.ctx.createStereoPanner(); p.pan.value = side * FX.panWidth; p.connect(this.master); this.out = p; }
    switch (name) {
      case 'shot': this.noise(0.22, 1.2, 900); this.noise(0.5, 0.25, 260); this.tone(110, 0.18, 'square', 0.12, 40); break;
      case 'kill': this.tone(160, 0.25, 'sawtooth', 0.12, 50); break;
      case 'pulse': this.tone(880, 0.2, 'sine', 0.025); this.tone(1320, 0.25, 'sine', 0.018, null, 0.06); break;
      case 'tick': this.tone(440, 0.08, 'square', 0.05); break;
      case 'command': this.tone(330, 0.16, 'square', 0.06); this.tone(247, 0.26, 'square', 0.06, null, 0.17); break;
      case 'crate': this.tone(196, 0.12, 'triangle', 0.09, 98); this.noise(0.1, 0.35, 500); break;
      case 'reload': this.noise(0.05, 0.6, 2400); this.tone(1200, 0.05, 'square', 0.03, null, 0.09); break;
      case 'dry': this.noise(0.03, 0.5, 3200); this.tone(180, 0.04, 'square', 0.04); break;
      case 'join': this.tone(523, 0.09, 'triangle', 0.06); this.tone(784, 0.14, 'triangle', 0.06, null, 0.08); break;
      case 'late': this.tone(660, 0.05, 'square', 0.03); break;
      case 'lightsOut': this.noise(0.08, 0.5, 300); this.tone(120, 0.7, 'sine', 0.14, 38); break;
      case 'go': this.tone(880, 0.18, 'square', 0.06); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.08, null, i * 0.11)); break;
      case 'lose': [392, 330, 262].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.07, null, i * 0.14)); break;
    }
  },
};

// ---------------------------------------------------------------- Input
const Input = {
  keys: new Set(), stick: null, cx: null, cy: null, shot: 0, sx: 0, sy: 0, st: -1,
  /** What gets sent to the host. Directions are arena directions, so a rotated (portrait) view maps them first. */
  state() {
    const k = this.keys, on = (...c) => (c.some((x) => k.has(x)) ? 1 : 0);
    let x = on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft'), y = on('KeyS', 'ArrowDown') - on('KeyW', 'ArrowUp');
    let run = on('ShiftLeft', 'ShiftRight');
    if (this.stick) ({ x, y, run } = this.stick);
    if (View.rot) [x, y] = [y, -x];
    return {
      u: y < 0 ? 1 : 0, d: y > 0 ? 1 : 0, l: x < 0 ? 1 : 0, r: x > 0 ? 1 : 0, run,
      cx: this.cx, cy: this.cy, shot: this.shot, sx: this.sx, sy: this.sy, st: this.st,
    };
  },
  aim(x, y) {
    const T = View.game.T;
    x = Math.min(T.arenaW, Math.max(0, x)); y = Math.min(T.arenaH, Math.max(0, y));
    View.mouse = [x, y]; this.cx = Math.round(x); this.cy = Math.round(y);
    App.onLocalInput();
  },
};
const GAME_KEYS = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
addEventListener('pointerdown', () => Sfx.unlock());
addEventListener('keydown', (ev) => {
  Sfx.unlock();
  if (ev.target && ev.target.matches && ev.target.matches('input, select, textarea')) return;
  if (!View.game) return;
  const c = ev.code;
  if (GAME_KEYS.includes(c)) ev.preventDefault();
  if (c === 'KeyM' && !ev.repeat) { Sfx.toggle(); View.toast(prefText(SETTINGS[0])); return; }
  Input.keys.add(c);
  App.onLocalInput();
});
addEventListener('keyup', (ev) => { Input.keys.delete(ev.code); App.onLocalInput(); });
addEventListener('blur', () => { Input.keys.clear(); Touch.reset(); App.onLocalInput(); });

// Mouse or pen = crosshair, independent of the character. Touch is handled below.
const cvEl = document.getElementById('cv');
cvEl.addEventListener('pointermove', (ev) => { if (View.game && ev.pointerType !== 'touch') Input.aim(...View.toArena(ev)); });
cvEl.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') View.mouse = null; });
cvEl.addEventListener('pointerdown', (ev) => {
  if (!View.game || ev.pointerType === 'touch' || ev.button !== 0) return;
  ev.preventDefault();
  View.fire(...View.toArena(ev));
});
cvEl.addEventListener('contextmenu', (ev) => { if (View.game) ev.preventDefault(); });

// Touch, anywhere on screen: drag = thumbstick (further = run), tap = aim, double tap = shoot.
// While one thumb holds the stick, a second finger can tap, or drag the crosshair.
const Touch = {
  live: new Map(), stickId: null, lastTap: null,
  down(ev) {
    document.body.classList.add('touch');
    this.live.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, at: performance.now(), dragging: false });
  },
  move(ev) {
    const p = this.live.get(ev.pointerId); if (!p) return;
    const dx = ev.clientX - p.x, dy = ev.clientY - p.y, d = Math.hypot(dx, dy);
    if (!p.dragging) {
      if (d < TUNABLES.touchDragPx) return;
      p.dragging = true;
      if (this.stickId === null) { this.stickId = ev.pointerId; UI.stick(p.x, p.y); }
    }
    if (ev.pointerId !== this.stickId) { Input.aim(...View.toArena(ev)); return; }
    const part = (v) => (Math.abs(v) > d * Math.sin(Math.PI / 8) ? Math.sign(v) : 0); // snaps to the 8 shared directions
    Input.stick = d < TUNABLES.touchDragPx ? { x: 0, y: 0, run: 0 } : { x: part(dx), y: part(dy), run: d > TUNABLES.touchRunPx ? 1 : 0 };
    const reach = Math.min(1, TUNABLES.touchRunPx / Math.max(1, d));
    UI.stick(p.x, p.y, dx * reach, dy * reach, Input.stick.run);
    App.onLocalInput();
  },
  up(ev, cancelled) {
    const p = this.live.get(ev.pointerId); if (!p) return;
    this.live.delete(ev.pointerId);
    if (ev.pointerId === this.stickId) { this.stickId = null; Input.stick = null; UI.stick(null); App.onLocalInput(); return; }
    const now = performance.now();
    if (cancelled || p.dragging || now - p.at > TUNABLES.touchTapMs) return;
    const L = this.lastTap, twice = L && now - L.at < TUNABLES.touchDoubleTapMs && Math.hypot(L.x - ev.clientX, L.y - ev.clientY) < TUNABLES.touchDoubleTapPx;
    this.lastTap = twice ? null : { x: ev.clientX, y: ev.clientY, at: now };
    // Fingers are blunt: a tap snaps to the nearest character within reach, never your own.
    const at = View.snap(...View.toArena(ev), TUNABLES.touchSnapPx / View.scale);
    Input.aim(...at);
    if (twice) View.fire(...at);
  },
  reset() { this.live.clear(); this.stickId = null; this.lastTap = null; Input.stick = null; UI.stick(null); },
};
const onStage = (ev) => View.game && ev.pointerType === 'touch' && !ev.target.closest('button, a, #ddgd-menu');
addEventListener('pointerdown', (ev) => { if (onStage(ev)) Touch.down(ev); });
addEventListener('pointermove', (ev) => { if (View.game) Touch.move(ev); });
addEventListener('pointerup', (ev) => { if (View.game) Touch.up(ev); });
addEventListener('pointercancel', (ev) => { if (View.game) Touch.up(ev, true); });

// ---------------------------------------------------------------- Transport
// Interface: host -> { send(pid,msg), broadcast(msg), peers(), close() }; client -> { send(msg), close() }.
// Swap these two factories to move to Socket.io or another relay without touching game code.
function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let s = '';
  for (let i = 0; i < 5; i++) s += A[(Math.random() * A.length) | 0];
  return s;
}
function peerErrorText(e) {
  const t = e && e.type;
  if (t === 'peer-unavailable') return 'No room with that code. Check it, or ask the host to make a new room.';
  if (t === 'unavailable-id') return 'That room code is already taken. Try creating the room again.';
  if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') return "Can't reach the matchmaking server. Check your connection.";
  if (t === 'browser-incompatible') return 'This browser does not support peer-to-peer connections.';
  return 'Connection error' + (t ? ' (' + t + ')' : '') + '.';
}
function nullHostTransport() { return { send() {}, broadcast() {}, peers() { return []; }, close() {} }; }
function peerHostTransport(code, h) {
  const peer = new Peer(ROOM_PREFIX + code);
  const conns = new Map();
  peer.on('open', () => h.onOpen());
  peer.on('error', (e) => h.onError(e));
  peer.on('disconnected', () => { try { peer.reconnect(); } catch { /* live connections keep working */ } });
  peer.on('connection', (conn) => {
    conn.on('open', () => { conns.set(conn.peer, conn); });
    conn.on('data', (d) => h.onMessage(conn.peer, d));
    conn.on('close', () => { if (conns.delete(conn.peer)) h.onPeerLeave(conn.peer); });
    conn.on('error', () => {});
  });
  return {
    send(pid, msg) { const c = conns.get(pid); if (c && c.open) c.send(msg); },
    broadcast(msg) { for (const c of conns.values()) if (c.open) c.send(msg); },
    peers() { return [...conns.keys()]; },
    close() { try { peer.destroy(); } catch { /* already gone */ } },
  };
}
function peerClientTransport(code, h) {
  const peer = new Peer();
  let conn = null, closed = false;
  peer.on('open', () => {
    conn = peer.connect(ROOM_PREFIX + code, { reliable: true });
    conn.on('open', () => h.onOpen());
    conn.on('data', (d) => h.onMessage(d));
    conn.on('close', () => { if (!closed) h.onClose(); });
    conn.on('error', (e) => h.onError(e));
  });
  peer.on('error', (e) => h.onError(e));
  return {
    send(msg) { if (conn && conn.open) conn.send(msg); },
    close() { closed = true; try { peer.destroy(); } catch { /* already gone */ } },
  };
}
// Worker-driven tick: keeps the host simulating even when its tab is in the background.
function makeTicker(hz, fn) {
  let w = null, id = null;
  try {
    const url = URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},' + (1000 / hz) + ')'], { type: 'text/javascript' }));
    w = new Worker(url); w.onmessage = fn;
  } catch { id = setInterval(fn, 1000 / hz); }
  return { stop() { if (w) w.terminate(); if (id) clearInterval(id); } };
}

// ---------------------------------------------------------------- Host session (authoritative)
class HostSession {
  constructor(name, solo, onReady, onFail) {
    this.solo = solo; this.code = solo ? null : makeCode(); this.opened = false;
    this.players = new Map([[HOST_ID, { name, score: 0 }]]);
    const m = store.get('bitd.mode', DEFAULT_MODE); this.modeId = MODES[m] ? m : DEFAULT_MODE;
    this.tun = loadTun();
    const on = store.get('bitd.addons', '').split(','); this.addons = ADDONS.map((a) => a.id).filter((id) => on.includes(id));
    this.inputs = new Map(); this.sim = null; this.ticker = null; this.endTimer = null; this.ending = false;
    this.last = 0; this.snapAcc = 0; this.seen = new Map();
    this.reaper = setInterval(() => this.reapSilent(), NET.lobbyPingMs);
    if (solo) { this.tr = nullHostTransport(); setTimeout(onReady, 0); return; }
    this.tr = peerHostTransport(this.code, {
      onOpen: () => { this.opened = true; onReady(); },
      onError: (e) => {
        if (!this.opened || e.type === 'unavailable-id') { onFail(peerErrorText(e)); return; }
        if (e.type !== 'peer-unavailable') UI.status('#lobbyMsg', peerErrorText(e), true);
      },
      onPeerLeave: (pid) => this.dropPlayer(pid),
      onMessage: (pid, msg) => this.onMsg(pid, msg),
    });
  }
  onMsg(pid, m) {
    if (!m || typeof m !== 'object') return;
    this.seen.set(pid, performance.now());
    if (m.t === 'hello') {
      if (this.players.size >= NET.maxPlayers && !this.players.has(pid)) { this.tr.send(pid, { t: 'full' }); return; }
      this.players.set(pid, { name: cleanName(m.name), score: 0 });
      this.broadcastLobby();
      if (this.sim) this.tr.send(pid, Object.assign({ t: 'start', you: -1, pid }, this.startInfo()));
    } else if (m.t === 'in' && this.players.has(pid)) {
      const num = (v) => (Number.isFinite(v) ? v : null);
      this.inputs.set(pid, {
        u: m.u ? 1 : 0, d: m.d ? 1 : 0, l: m.l ? 1 : 0, r: m.r ? 1 : 0, run: m.run ? 1 : 0,
        cx: num(m.cx), cy: num(m.cy), shot: Number.isFinite(m.shot) ? m.shot | 0 : 0,
        sx: num(m.sx), sy: num(m.sy), st: Number.isInteger(m.st) ? m.st : -1,
      });
    }
  }
  reapSilent() {
    // Abrupt tab closes don't always fire a close event, so silent peers are dropped after a timeout.
    const now = performance.now();
    for (const pid of [...this.players.keys()]) if (pid !== HOST_ID && now - (this.seen.get(pid) || 0) > NET.peerTimeoutMs) this.dropPlayer(pid);
  }
  dropPlayer(pid) {
    if (!this.players.delete(pid)) return;
    this.inputs.delete(pid);
    if (this.sim) this.sim.removePlayer(pid);
    this.broadcastLobby();
  }
  lobbyState() {
    return {
      t: 'lobby', code: this.code, mode: this.modeId, addons: this.addons, tun: this.tun, inGame: !!this.sim,
      players: [...this.players].map(([id, p]) => [id, p.name, p.score]),
    };
  }
  broadcastLobby() {
    const s = this.lobbyState();
    for (const pid of this.tr.peers()) if (this.players.has(pid)) this.tr.send(pid, Object.assign({ you: pid }, s));
    UI.lobbyState(Object.assign({ you: HOST_ID }, s), true);
  }
  setMode(id) { if (MODES[id]) { this.modeId = id; store.set('bitd.mode', id); this.broadcastLobby(); } }
  setAddon(id, on) {
    this.addons = ADDONS.map((a) => a.id).filter((a) => (a === id ? on : this.addons.includes(a)));
    store.set('bitd.addons', this.addons.join()); this.broadcastLobby();
  }
  setTun(key, val) { this.tun[key] = val; saveTun(this.tun); this.broadcastLobby(); }
  resetTun() { this.tun = Object.assign({}, TUNABLES); saveTun(this.tun); this.broadcastLobby(); }
  startMatch() { for (const p of this.players.values()) p.score = 0; this.startRound(); }
  startInfo() {
    return {
      mode: this.modeId, tun: this.sim.T, statues: this.sim.statues, startX: this.sim.startX, finishX: this.sim.finishX,
      roster: this.sim.roster.map((pid) => [pid, (this.players.get(pid) || {}).name || '?']),
    };
  }
  startRound() {
    this.ending = false;
    this.sim = new Sim({ tun: Object.assign({}, this.tun), mode: MODES[this.modeId], addons: ADDONS.filter((a) => this.addons.includes(a.id)), playerIds: [...this.players.keys()] });
    const info = this.startInfo();
    for (const pid of this.tr.peers()) {
      if (!this.players.has(pid)) continue;
      const you = this.sim.playerEnt.get(pid);
      this.tr.send(pid, Object.assign({ t: 'start', you: you == null ? -1 : you, pid }, info));
    }
    this.broadcastLobby();
    View.startGame(Object.assign({ you: this.sim.playerEnt.get(HOST_ID), pid: HOST_ID }, info), 'host');
    if (this.ticker) this.ticker.stop();
    this.last = performance.now(); this.snapAcc = 0;
    this.ticker = makeTicker(this.sim.T.tickRate, () => this.tick());
  }
  tick() {
    if (!this.sim) return;
    const now = performance.now();
    if (this.solo && window.DDGDMenu?.isOpen) { this.last = now; return; } // practice pauses
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    this.inputs.set(HOST_ID, Input.state());
    this.sim.step(dt, this.inputs);
    const ev = this.sim.events.splice(0);
    if (ev.length) { View.onEvents(ev); this.tr.broadcast({ t: 'ev', l: ev }); }
    const snap = this.sim.snapshot();
    View.onSnap(snap, this.sim.privateFor(HOST_ID));
    this.snapAcc += dt;
    const every = 1 / this.sim.T.snapshotRate;
    if (this.snapAcc >= every) {
      this.snapAcc = Math.min(this.snapAcc - every, every);
      for (const pid of this.tr.peers()) this.tr.send(pid, { t: 's', s: snap, me: this.sim.privateFor(pid) });
    }
    if (this.sim.over && !this.ending) this.endRound();
  }
  endRound() {
    this.ending = true;
    const { winner, reason } = this.sim.over;
    const wp = winner != null ? this.players.get(winner) : null;
    if (wp) wp.score++;
    const pts = this.sim.T.pointsToWin;
    const champ = [...this.players].find(([, p]) => p.score >= pts);
    const msg = {
      t: 'end', winner: wp ? wp.name : null, winnerPid: wp ? winner : null, reason,
      reveal: this.sim.reveal().map(([pid, eid]) => [eid, (this.players.get(pid) || {}).name || '?', this.sim.colourOf(pid)]),
      scores: [...this.players].map(([id, p]) => [id, p.name, p.score]),
      champion: champ ? champ[1].name : null, champPid: champ ? champ[0] : null,
    };
    this.tr.broadcast(msg);
    View.onEnd(msg, HOST_ID);
    const wait = this.sim.T.roundEndSeconds * 1000 * (champ ? 1.5 : 1);
    this.endTimer = setTimeout(() => {
      if (!champ) { this.startRound(); return; }
      if (this.ticker) this.ticker.stop();
      this.sim = null;
      View.endGame(); UI.show('lobby'); this.broadcastLobby();
    }, wait);
  }
  destroy() { if (this.ticker) this.ticker.stop(); clearTimeout(this.endTimer); clearInterval(this.reaper); this.tr.close(); }
}
function loadTun() {
  const t = Object.assign({}, TUNABLES);
  try { const saved = JSON.parse(store.get('bitd.tun', '{}')); for (const { key: k } of LOBBY_SETTINGS) if (Number.isFinite(saved[k])) t[k] = saved[k]; } catch { /* ignore */ }
  return t;
}
function saveTun(t) { const o = {}; for (const { key: k } of LOBBY_SETTINGS) o[k] = t[k]; store.set('bitd.tun', JSON.stringify(o)); }

// ---------------------------------------------------------------- Client session
class ClientSession {
  constructor(name, code, onFail) {
    this.pid = null; this.lastKey = ''; this.lastAt = 0; this.dead = false;
    const fail = (text) => { if (this.dead) return; this.dead = true; onFail(text); };
    const timeout = setTimeout(() => fail("Couldn't connect. The code may be wrong, or one of your networks blocks peer-to-peer connections."), NET.joinTimeoutMs);
    this.tr = peerClientTransport(code, {
      onOpen: () => {
        clearTimeout(timeout);
        this.tr.send({ t: 'hello', name });
        this.keep = setInterval(() => this.keepalive(), NET.cursorSendMs);
      },
      onMessage: (m) => this.onMsg(m),
      onClose: () => fail('The host left the room.'),
      onError: (e) => { clearTimeout(timeout); fail(peerErrorText(e)); },
    });
  }
  keepalive() {
    if (View.game) { this.sendInput(); return; }
    const now = performance.now();
    if (now - this.lastAt > NET.lobbyPingMs) { this.lastAt = now; this.tr.send({ t: 'ping' }); }
  }
  sendInput() {
    if (!View.game) return;
    const s = Input.state(), key = [s.u, s.d, s.l, s.r, s.run, s.shot, s.cx, s.cy].join();
    const now = performance.now(), urgent = s.shot !== this.lastShot;
    if (key === this.lastKey && now - this.lastAt < NET.inputKeepaliveMs) return;
    if (!urgent && key !== this.lastKey && now - this.lastAt < NET.cursorSendMs) return; // keepalive tick sends the rest
    this.lastKey = key; this.lastAt = now; this.lastShot = s.shot;
    this.tr.send(Object.assign({ t: 'in' }, s));
  }
  onMsg(m) {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'lobby':
        this.pid = m.you;
        UI.lobbyState(m, false);
        if (!m.inGame && View.game) View.endGame();
        if (!m.inGame) UI.show('lobby');
        break;
      case 'full': App.fail('That room is full.'); break;
      case 'start': View.startGame(m, 'client'); break;
      case 's': View.onSnap(m.s, m.me); break;
      case 'ev': View.onEvents(Array.isArray(m.l) ? m.l : []); break;
      case 'end': View.onEnd(m, this.pid); break;
    }
  }
  destroy() { this.dead = true; clearInterval(this.keep); this.tr.close(); }
}

// ---------------------------------------------------------------- View (canvas + HUD)
const View = {
  cv: $('#cv'), ctx: $('#cv').getContext('2d'), scale: 1, dpr: 1, sizeKey: '',
  game: null, attract: null, toastUntil: 0, mouse: null, frame: null, rot: false, shake: [0, 0], shakeUntil: 0, up: [0, -1], right: [1, 0], hudH: 0, keysH: 0,

  resize() {
    const W = innerWidth, H = innerHeight, dpr = window.devicePixelRatio || 1;
    const T = this.game ? this.game.T : TUNABLES;
    const key = [W, H, dpr, !!this.game, T.arenaW, T.arenaH, this.hudH, this.keysH].join();
    if (key === this.sizeKey) return;
    this.sizeKey = key;
    // Portrait screens turn the arena a quarter turn (its right edge points down) so it fills the phone.
    this.rot = !!this.game && H > W * 1.1;
    this.up = this.rot ? [-1, 0] : [0, -1]; this.right = this.rot ? [0, -1] : [1, 0];
    const aw = this.rot ? T.arenaH : T.arenaW, ah = this.rot ? T.arenaW : T.arenaH;
    let s, top;
    if (this.game) {
      const hudTop = Math.max(FX.hudTop, this.hudH + 6), hudBottom = Math.max(FX.hudBottom, this.keysH + 20);
      s = Math.min(W / aw, (H - hudTop - hudBottom) / ah);
      top = hudTop + (H - hudTop - hudBottom - ah * s) / 2;
    } else {
      s = Math.max(W / aw, H / ah);
      top = (H - ah * s) / 2;
    }
    const cw = aw * s, ch = ah * s;
    Object.assign(this.cv.style, { width: cw + 'px', height: ch + 'px', left: (W - cw) / 2 + 'px', top: top + 'px' });
    this.cv.width = Math.round(cw * dpr); this.cv.height = Math.round(ch * dpr);
    this.scale = s; this.dpr = dpr;
  },
  toArena(ev) {
    const r = this.cv.getBoundingClientRect(), x = (ev.clientX - r.left) / this.scale, y = (ev.clientY - r.top) / this.scale;
    return this.rot ? [y, this.game.T.arenaH - x] : [x, y];
  },
  /** Arena coordinates for everything drawn after this. */
  project(T) {
    const k = this.dpr * this.scale, [sx, sy] = this.shake;
    if (this.rot) this.ctx.setTransform(0, k, -k, 0, T.arenaH * k + sx, sy); else this.ctx.setTransform(k, 0, 0, k, sx, sy);
  },
  /** Label font that never drops below its size in screen px on small screens. */
  font(px) { return `700 ${px / Math.min(1, this.scale)}px ui-monospace, Menlo, Consolas, monospace`; },
  /** Upright text at an arena point, offset (dx, dy) in screen directions. */
  label(text, x, y, dx = 0, dy = 0) {
    const ctx = this.ctx;
    ctx.save(); ctx.translate(x, y); if (this.rot) ctx.rotate(-Math.PI / 2);
    ctx.fillText(String(text), dx, dy); ctx.restore();
  },
  snap(x, y, reach) {
    const g = this.game, fr = this.frame, i = fr ? hitTest(fr.ents, x, y, reach, g.you) : -1;
    if (i < 0 || (g.mode.dark && !this.lit(fr.ents[i]))) return [x, y]; // never snap to someone you can't see
    return [fr.ents[i].x, fr.ents[i].y];
  },
  /** Where a crosshair is drawn: your own follows the pointer at once, others come from the host. */
  crossAt(c, i) { const g = this.game; return this.mouse && g.roster[i] && g.roster[i][0] === g.pid ? this.mouse : [c.x, c.y]; },
  /** Blackout: is this point inside anyone's torch? */
  lit(e) {
    const g = this.game;
    return this.frame.cross.some((c, i) => { const [x, y] = this.crossAt(c, i); return c.present && Math.hypot(x - e.x, y - e.y) < g.T.torchRadius; });
  },

  startGame(info, role) {
    const T = Object.assign({}, TUNABLES, info.tun || {});
    this.game = {
      role, T, mode: MODES[info.mode] || MODES[DEFAULT_MODE], statues: Array.isArray(info.statues) ? info.statues : [],
      startX: +info.startX || 0, finishX: +info.finishX || 0, you: Number.isInteger(info.you) ? info.you : -1,
      roster: Array.isArray(info.roster) ? info.roster : [], pid: info.pid,
      snaps: [], fx: [], end: null, lastCount: null,
      delay: role === 'host' ? (1000 / T.tickRate) * NET.hostInterpMult : T.interpDelayMs,
    };
    this.attract = null; this.mouse = null; this.frame = null; Touch.reset();
    UI.show('game'); UI.banner(null);
    this.resize();
  },
  endGame() { this.game = null; UI.banner(null); },
  onSnap(s, me) {
    const g = this.game; if (!g || !s || !Array.isArray(s.e)) return;
    const now = performance.now();
    g.snaps.push({ t: now, s, me });
    while (g.snaps.length > 2 && g.snaps[0].t < now - NET.snapKeepMs) g.snaps.shift();
  },
  onEvents(list) {
    const g = this.game; if (!g) return;
    const t0 = performance.now() + g.delay;
    for (const ev of list) if (ev && typeof ev.k === 'string') g.fx.push(Object.assign({ t0, played: false }, ev));
  },
  onEnd(m, myPid) {
    const g = this.game; if (!g) return;
    g.end = m;
    UI.scores(m.scores);
    const mine = m.winnerPid != null && m.winnerPid === myPid;
    let title;
    if (m.winner) title = mine ? 'You win the round' : m.winner + ' wins the round';
    else title = { time: 'Time up. Nobody scores.', noBullets: 'Out of bullets. Nobody scores.', allDead: 'Everyone got shot. Nobody scores.' }[m.reason] || 'Nobody scores.';
    const rows = (m.scores || []).slice().sort((p, q) => q[2] - p[2]).map(([pid, n, pts]) => [n + (pid === myPid ? ' (you)' : ''), pts, this.colourOf(pid)]);
    const next = m.champion ? (m.champPid === myPid ? 'You win the match' : m.champion + ' wins the match') + '. Back to the lobby shortly.'
      : `Rings show who was who. First to ${g.T.pointsToWin}. Next round soon.`;
    UI.banner(title, rows, next);
    Sfx.play(mine ? 'win' : 'lose');
  },
  colourOf(pid) {
    const i = this.game ? this.game.roster.findIndex(([p]) => p === pid) : -1;
    return i < 0 ? null : FX.revealColors[i % FX.revealColors.length];
  },
  fire(x, y) {
    const g = this.game, fr = this.frame;
    if (!g || !fr || !fr.me || fr.ph !== 'play' || g.end) return;
    if (fr.me.bullets <= 0) { Sfx.play('dry'); return; }
    Input.shot++; Input.sx = Math.round(x); Input.sy = Math.round(y);
    Input.st = hitTest(fr.ents, x, y, g.T.charRadius + g.T.shotTolerance, g.you); // favour the shooter: send what you saw
    App.onLocalInput();
  },
  toast(text) { UI.banner(text); this.toastUntil = performance.now() + FX.toastMs; },

  sample(now) {
    const g = this.game, S = g.snaps;
    if (!S.length) return null;
    const rt = now - g.delay;
    let a = S[0], b = S[0];
    for (let i = S.length - 1; i >= 0; i--) { if (S[i].t <= rt) { a = S[i]; b = S[i + 1] || S[i]; break; } }
    const span = b.t - a.t, k = span > 0 ? Math.min(1, Math.max(0, (rt - a.t) / span)) : 1;
    const ea = a.s.e, eb = b.s.e, n = eb.length / 3, ents = new Array(n);
    for (let i = 0; i < n; i++) {
      const j = i * 3, fb = eb[j + 2];
      let x = eb[j] / 4, y = eb[j + 1] / 4;
      if (j + 2 < ea.length && (ea[j + 2] & 8) && (fb & 8)) {
        const ax = ea[j] / 4, ay = ea[j + 1] / 4;
        if (Math.abs(x - ax) < g.T.arenaW / 2) { x = ax + (x - ax) * k; y = ay + (y - ay) * k; } // skip lerp on wraps
      }
      const f = k < 0.5 && j + 2 < ea.length ? ea[j + 2] : fb;
      ents[i] = { x, y, dir: f & 7, alive: !!(f & 8), moving: !!(f & 16), running: !!(f & 32), pips: (fb >> 6) & 7 };
    }
    const xa = Array.isArray(a.s.x) ? a.s.x : [], xb = Array.isArray(b.s.x) ? b.s.x : [], cross = [];
    for (let j = 0; j + 2 < xb.length; j += 3) {
      let cx = xb[j], cy = xb[j + 1];
      if (j + 2 < xa.length) { cx = xa[j] + (cx - xa[j]) * k; cy = xa[j + 1] + (cy - xa[j + 1]) * k; }
      const f = xb[j + 2];
      cross.push({ x: cx, y: cy, alive: !!(f & 1), bullet: !!(f & 2), present: !!(f & 4) });
    }
    const last = S[S.length - 1];
    return { ents, cross, corpses: Array.isArray(b.s.c) ? b.s.c : [], box: b.s.b, cmd: Number.isInteger(b.s.cm) ? b.s.cm : -1, crate: b.s.cr, ph: b.s.ph, pt: +b.s.pt || 0, tl: +b.s.tl || 0, me: last.me };
  },

  drawWorld(o) {
    const { T, mode, ents, now } = o, ctx = this.ctx, r = T.charRadius;
    const [ux, uy] = this.up, [rx, ry] = this.right;
    this.project(T);
    ctx.fillStyle = FX.ground; ctx.fillRect(0, 0, T.arenaW, T.arenaH);
    // Paving: a faint checker, so walking speed is easy to read against it.
    ctx.fillStyle = FX.tile;
    for (let y = 0, row = 0; y < T.arenaH; y += FX.tileSize, row++) for (let x = (row % 2) * FX.tileSize; x < T.arenaW; x += FX.tileSize * 2) ctx.fillRect(x, y, FX.tileSize, FX.tileSize);

    if (mode.win === 'finish') {
      ctx.fillStyle = FX.zone; ctx.fillRect(0, 0, o.startX, T.arenaH);
      const sq = r;
      for (let y = 0, row = 0; y < T.arenaH; y += sq, row++) {
        for (let c = 0; c < 2; c++) if ((row + c) % 2 === 0) { ctx.fillStyle = FX.finishA; ctx.fillRect(o.finishX + c * sq, y, sq, sq); }
      }
    }
    if (o.crate) this.drawCrate(o);
    const claimed = new Set((o.me && o.me.claimed) || []);
    (o.statues || []).forEach(([sx, sy], i) => {
      const R = T.statueRadius * FX.statueDraw;
      const hex = (x, y) => { ctx.beginPath(); for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; ctx.lineTo(x + Math.cos(a) * R, y + Math.sin(a) * R); } ctx.closePath(); };
      ctx.fillStyle = FX.shadow; hex(sx - ux * 4, sy - uy * 4); ctx.fill();
      hex(sx, sy);
      ctx.fillStyle = claimed.has(i) ? (o.myColour || FX.accent) : FX.ground; ctx.fill();
      ctx.strokeStyle = FX.accent; ctx.lineWidth = 2; ctx.stroke();
    });

    ctx.strokeStyle = FX.corpse; ctx.lineWidth = 2.5;
    for (const c of o.corpses || []) {
      ctx.fillStyle = FX.stain; ctx.beginPath(); ctx.arc(c[0], c[1], r * 1.25, 0, Math.PI * 2); ctx.fill();
      const d = r * 0.7; ctx.beginPath();
      ctx.moveTo(c[0] - d, c[1] - d); ctx.lineTo(c[0] + d, c[1] + d); ctx.moveTo(c[0] + d, c[1] - d); ctx.lineTo(c[0] - d, c[1] + d);
      ctx.stroke();
    }

    // Shadows first, so no character's shadow falls on another. Drawn the same for everyone.
    ctx.fillStyle = FX.shadow; ctx.beginPath();
    for (const e of ents) if (e.alive) { const x = e.x - ux * r * 0.35, y = e.y - uy * r * 0.35; ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); }
    ctx.fill();
    const t = now / 1000;
    ents.forEach((e, i) => {
      if (!e.alive) return;
      const hz = e.running ? FX.runBobHz : FX.bobHz;
      const bob = e.moving ? Math.abs(Math.sin(t * hz + i * 1.7)) * FX.bobAmp : 0;
      const bx = e.x + ux * bob, by = e.y + uy * bob;
      const [dx, dy] = DIRS[e.dir];
      ctx.fillStyle = FX.body; ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = FX.outline; ctx.lineWidth = 1; ctx.stroke(); // keeps overlapping characters apart
      ctx.fillStyle = FX.notch; ctx.beginPath();
      ctx.arc(bx + dx * r * FX.notchOffset, by + dy * r * FX.notchOffset, r * FX.notchSize, 0, Math.PI * 2); ctx.fill();
      const n = e.pips || (e.claimed ? e.claimed.size : 0);
      if (n > 0) {
        ctx.fillStyle = FX.accent;
        const lift = r + FX.pipLift;
        for (let k = 0; k < n; k++) {
          const off = (k - (n - 1) / 2) * FX.pipGap;
          ctx.beginPath(); ctx.arc(bx + ux * lift + rx * off, by + uy * lift + ry * off, FX.pipR, 0, Math.PI * 2); ctx.fill();
        }
      }
    });

    if (o.dark) this.drawDark(o, now);
    if (o.box) this.drawWalls(o);

    if (o.self != null && ents[o.self] && ents[o.self].alive) {
      const e = ents[o.self];
      ctx.strokeStyle = FX.accent; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(e.x, e.y, r + 5, 0, Math.PI * 2); ctx.stroke();
    }
    if (o.reveal) {
      ctx.font = this.font(12); ctx.textAlign = 'center';
      o.reveal.forEach(([eid, name, slot]) => {
        const e = ents[eid]; if (!e) return;
        const col = FX.revealColors[slot % FX.revealColors.length];
        ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.setLineDash(e.alive ? [] : [4, 4]);
        ctx.beginPath(); ctx.arc(e.x, e.y, r + 7, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        const half = ctx.measureText(String(name)).width / 2, sx = this.rot ? T.arenaH - e.y : e.x, wide = this.rot ? T.arenaH : T.arenaW;
        ctx.fillStyle = col; this.label(name, e.x, e.y, Math.max(half - sx, 0) - Math.max(sx + half - wide, 0), -r - 12);
      });
    }
    if (o.fx) this.drawFx(o, now);
    if (o.cross) this.drawCross(o);
  },

  drawCrate(o) {
    const ctx = this.ctx, [x, y, k] = o.crate, R = o.T.crateRadius, h = R * 0.42;
    ctx.strokeStyle = FX.crate; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = FX.crate; ctx.fillRect(x - h, y - h, h * 2, h * 2);
    ctx.strokeStyle = FX.ground; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x - h, y - h); ctx.lineTo(x + h, y + h); ctx.moveTo(x + h, y - h); ctx.lineTo(x - h, y + h); ctx.stroke();
    if (k > 0) { ctx.strokeStyle = FX.accent; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, R, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); ctx.stroke(); }
  },

  /** Everything outside the closing walls is out of bounds. */
  drawWalls(o) {
    const ctx = this.ctx, { T } = o, r = T.charRadius, l = o.box[0] - r, t = o.box[1] - r, w = o.box[2] + r - l, h = o.box[3] + r - t;
    ctx.fillStyle = FX.dark; ctx.beginPath(); ctx.rect(0, 0, T.arenaW, T.arenaH); ctx.rect(l, t, w, h); ctx.fill('evenodd');
    ctx.strokeStyle = FX.danger; ctx.lineWidth = 2; ctx.strokeRect(l, t, w, h);
  },

  /** Darkness with a hole at every crosshair, plus a brief flash where a shot landed. */
  drawDark(o, now) {
    const D = this.darkCv || (this.darkCv = document.createElement('canvas')), main = this.ctx, d = D.getContext('2d');
    if (D.width !== this.cv.width || D.height !== this.cv.height) { D.width = this.cv.width; D.height = this.cv.height; }
    d.setTransform(1, 0, 0, 1, 0, 0); d.globalCompositeOperation = 'source-over';
    d.clearRect(0, 0, D.width, D.height); d.fillStyle = FX.dark; d.fillRect(0, 0, D.width, D.height);
    d.setTransform(main.getTransform()); d.globalCompositeOperation = 'destination-out';
    const hole = (x, y, r, a) => {
      const g = d.createRadialGradient(x, y, r * FX.torchCore, x, y, r);
      g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, 'rgba(0,0,0,0)');
      d.fillStyle = g; d.beginPath(); d.arc(x, y, r, 0, Math.PI * 2); d.fill();
    };
    o.cross.forEach((c, i) => { if (c.present) hole(...this.crossAt(c, i), o.T.torchRadius, 1); });
    if (o.crate) hole(o.crate[0], o.crate[1], o.T.crateRadius * 2, 1); // the crate has its own lamp
    for (const f of this.game.fx) if (f.k === 'shot' && now >= f.t0) hole(f.x, f.y, o.T.torchRadius * FX.flashScale, Math.max(0, 1 - (now - f.t0) / (FX.shotSec * 1000)));
    // Warm lamplight inside each circle.
    o.cross.forEach((c, i) => {
      if (!c.present) return;
      const [x, y] = this.crossAt(c, i), g = main.createRadialGradient(x, y, 0, x, y, o.T.torchRadius);
      g.addColorStop(0, FX.lamp); g.addColorStop(1, 'rgba(0,0,0,0)');
      main.globalAlpha = o.dark; main.fillStyle = g; main.beginPath(); main.arc(x, y, o.T.torchRadius, 0, Math.PI * 2); main.fill(); main.globalAlpha = 1;
    });
    main.save(); main.setTransform(1, 0, 0, 1, 0, 0); main.globalAlpha = o.dark; main.drawImage(D, 0, 0); main.restore();
  },

  drawCross(o) {
    const ctx = this.ctx, g = this.game, R = FX.crossR * Prefs.crosshair;
    ctx.font = this.font(11); ctx.textAlign = 'left';
    o.cross.forEach((c, i) => {
      if (!c.present || !g.roster[i]) return;
      const name = g.roster[i][1];
      const [x, y] = this.crossAt(c, i);
      const col = FX.revealColors[i % FX.revealColors.length];
      ctx.globalAlpha = c.bullet ? 1 : FX.crossDimAlpha;
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, R * 0.6, 0, Math.PI * 2);
      ctx.moveTo(x - R, y); ctx.lineTo(x - R * 0.35, y); ctx.moveTo(x + R * 0.35, y); ctx.lineTo(x + R, y);
      ctx.moveTo(x, y - R); ctx.lineTo(x, y - R * 0.35); ctx.moveTo(x, y + R * 0.35); ctx.lineTo(x, y + R);
      ctx.stroke();
      // Name on whichever side has room.
      const text = String(name) + (c.alive ? '' : ' (shot)'), sx = this.rot ? g.T.arenaH - y : x, flip = sx + R + 3 + ctx.measureText(text).width > (this.rot ? g.T.arenaH : g.T.arenaW);
      ctx.textAlign = flip ? 'right' : 'left';
      ctx.fillStyle = col; this.label(text, x, y, flip ? -R - 3 : R + 3, 2 - R);
      ctx.globalAlpha = 1;
    });
  },

  drawFx(o, now) {
    const ctx = this.ctx, T = o.T, g = this.game;
    const dur = { shot: FX.shotSec, kill: FX.killSec, pulse: FX.pulseSec, reload: FX.pulseSec };
    g.fx = g.fx.filter((f) => now < f.t0 + (dur[f.k] || 0) * 1000 + 1);
    for (const f of g.fx) {
      if (now < f.t0) continue;
      if (!f.played) {
        f.played = true;
        const along = f.x == null ? 0 : this.rot ? 1 - (2 * f.y) / T.arenaH : (2 * f.x) / T.arenaW - 1;
        if (f.k !== 'over') Sfx.play(f.k === 'go' && o.mode.dark ? 'lightsOut' : f.k, along);
        if (f.k === 'shot' && Prefs.shake) this.shakeUntil = now + FX.shakeSec * 1000;
      }
      const p = (now - f.t0) / ((dur[f.k] || 1) * 1000);
      ctx.globalAlpha = Math.max(0, 1 - p);
      if (f.k === 'shot') {
        const col = FX.revealColors[((f.c | 0) + FX.revealColors.length) % FX.revealColors.length];
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(f.x, f.y, T.charRadius * 0.8 * (1 - p), 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(f.x, f.y, T.charRadius * (1 + 2.5 * p), 0, Math.PI * 2);
        for (let k = 0; k < 6; k++) { // sparks
          const a = k * Math.PI / 3 + f.x, c = Math.cos(a), s = Math.sin(a), d = T.charRadius * (1.2 + 3 * p);
          ctx.moveTo(f.x + c * d, f.y + s * d); ctx.lineTo(f.x + c * d * 1.35, f.y + s * d * 1.35);
        }
        ctx.stroke();
      } else if (f.k === 'kill') {
        ctx.strokeStyle = FX.danger; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(f.x, f.y, T.charRadius * (1 + 2 * p), 0, Math.PI * 2); ctx.stroke();
      } else if (f.k === 'reload') {
        ctx.strokeStyle = FX.accent; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(f.x, f.y, T.crateRadius * (1 + 0.5 * p), 0, Math.PI * 2); ctx.stroke();
      } else if (f.k === 'pulse' && o.statues[f.i]) {
        const [sx, sy] = o.statues[f.i];
        ctx.globalAlpha *= FX.pulseAlpha;
        ctx.strokeStyle = FX.accent; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sx, sy, T.statueRadius * (1 + 0.9 * p), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  },

  drawGame(now) {
    const g = this.game, fr = this.sample(now);
    this.frame = fr;
    const jolt = Math.max(0, this.shakeUntil - now) / (FX.shakeSec * 1000) * FX.shakePx * this.dpr;
    this.shake = jolt ? [Math.sin(now * 0.09) * jolt, Math.cos(now * 0.11) * jolt] : [0, 0];
    if (!fr) { this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.fillStyle = FX.ground; this.ctx.fillRect(0, 0, this.cv.width, this.cv.height); return; }
    this.drawWorld({
      T: g.T, mode: g.mode, ents: fr.ents, corpses: fr.corpses, statues: g.statues, startX: g.startX, finishX: g.finishX,
      me: fr.me, now, fx: true, cross: fr.cross, box: fr.box, crate: fr.crate, myColour: this.colourOf(g.pid), reveal: g.end ? g.end.reveal : null,
      dark: g.mode.dark && !g.end ? (fr.ph === 'countdown' ? Math.max(0, 1 - fr.pt / FX.lightsOutSec) : 1) : 0,
      self: g.T.selfMarker && g.you >= 0 && !g.end ? g.you : null,
    });
    if (fr.ph === 'countdown') {
      const n = Math.ceil(fr.pt);
      if (n !== g.lastCount) { g.lastCount = n; if (n > 0) Sfx.play('tick'); }
      const ctx = this.ctx;
      ctx.font = '700 96px ui-monospace, Menlo, Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = FX.accent; this.label(Math.max(1, n), g.T.arenaW / 2, g.T.arenaH / 2);
      ctx.textBaseline = 'alphabetic';
    }
    UI.call(fr.cmd >= 0 && !g.end ? this.commandText(fr.cmd) : '');
    UI.hud(g, fr);
    if (this.toastUntil && now > this.toastUntil) { this.toastUntil = 0; if (!g.end) UI.banner(null); }
  },

  commandText(i) {
    const c = ADDONS.find((a) => a.id === 'commands').commands[i]; if (!c) return '';
    if (c.dir == null) return c.text;
    const [x, y] = DIRS[c.dir], across = x * this.right[0] + y * this.right[1], upward = x * this.up[0] + y * this.up[1];
    return c.text.replace('{dir}', upward > 0.5 ? 'up \u2191' : upward < -0.5 ? 'down \u2193' : across > 0 ? 'right \u2192' : 'left \u2190');
  },

  drawAttract(now) {
    if (!this.attract) {
      this.attract = { sim: new Sim({ mode: { spawn: 'anywhere' }, tun: Object.assign({}, TUNABLES, { npcCount: FX.attractNpcs, roundSeconds: 1e9, countdownSeconds: 0 }), playerIds: [] }), last: now };
    }
    const a = this.attract, dt = Math.min(0.1, (now - a.last) / 1000); a.last = now;
    a.sim.step(dt, null);
    this.drawWorld({ T: a.sim.T, mode: a.sim.mode, ents: a.sim.ents, corpses: [], statues: [], now });
    this.ctx.fillStyle = FX.attractDim; this.ctx.fillRect(0, 0, a.sim.T.arenaW, a.sim.T.arenaH);
  },
};

// ---------------------------------------------------------------- DOM UI
const UI = {
  lobby: null, isHost: false, hudCache: {},
  show(which) {
    for (const id of ['menu', 'lobby']) $('#' + id).classList.toggle('hidden', id !== which);
    const game = which === 'game';
    $('#hud').classList.toggle('hidden', !game); if (!game) this.call(''); $('#hudKeys').classList.toggle('hidden', !game);
    document.body.classList.toggle('ingame', game);
    if (!game) { this.banner(null); View.game = null; }
    View.sizeKey = '';
  },
  status(sel, text, err) { const el = $(sel); el.textContent = text || ''; el.classList.toggle('err', !!err); },
  /** Result box, or a short notice when there are no rows. rows: [name, points, colour] */
  banner(title, rows, note) {
    const b = $('#banner');
    b.classList.toggle('hidden', !title); if (!title) return;
    const add = (tag, text, parent = b) => { const el = document.createElement(tag); el.textContent = text; parent.appendChild(el); return el; };
    b.replaceChildren(); add('h2', title);
    if (rows) {
      const ol = add('ol', '');
      for (const [name, pts, colour] of rows) { const li = add('li', '', ol); add('i', '', li).style.background = colour || 'transparent'; add('span', name, li); add('b', pts, li); }
    }
    if (note) add('p', note);
  },
  settings() {
    const box = $('#settings');
    if (!box.children.length) for (const o of SETTINGS) { const b = document.createElement('button'); b.className = 'ghost'; b.addEventListener('click', () => nextPref(o)); box.appendChild(b); }
    SETTINGS.forEach((o, i) => { box.children[i].textContent = prefText(o); });
  },
  /** Thumbstick under the finger: origin, knob offset, running. No arguments hides it. */
  stick(x, y, dx = 0, dy = 0, run) {
    const el = $('#stick');
    el.classList.toggle('hidden', x == null); if (x == null) return;
    el.style.left = x + 'px'; el.style.top = y + 'px'; el.classList.toggle('run', !!run);
    el.firstElementChild.style.transform = `translate(${dx}px, ${dy}px)`;
  },
  /** Crowd command, called across the top of the arena. */
  call(text) {
    if (this.hudCache.call === text) return;
    this.hudCache.call = text;
    const el = $('#call'); el.textContent = text; el.classList.toggle('hidden', !text); el.style.top = View.cv.offsetTop + 10 + 'px';
  },
  scores(list) { if (this.lobby && Array.isArray(list)) this.lobby.players = list; },
  lobbyState(s, isHost) {
    if (this.lobby && this.lobby.code === s.code && s.players.length > this.lobby.players.length) Sfx.play('join');
    this.lobby = s; this.isHost = isHost;
    $('#roomCode').textContent = s.code || 'SOLO';
    $('#btnCopy').classList.toggle('hidden', !s.code);
    const pl = $('#plist'); pl.replaceChildren();
    for (const [id, name, score] of s.players || []) {
      const li = document.createElement('li');
      const n = document.createElement('span'); n.textContent = name;
      const tag = document.createElement('span'); tag.className = 'tag';
      tag.textContent = [id === HOST_ID ? 'host' : '', id === s.you ? 'you' : '', score ? score + ' pts' : ''].filter(Boolean).join(' · ');
      li.append(n, tag); pl.appendChild(li);
    }
    const options = (box, type, rows, onChange) => {
      if (box.children.length) return;
      for (const m of rows) {
        const lab = document.createElement('label'); lab.className = 'mode';
        const inp = document.createElement('input'); inp.type = type; inp.name = box.id; inp.value = m.id;
        inp.addEventListener('change', () => App.host && onChange(m.id, inp.checked));
        const b = document.createElement('b'); b.textContent = m.name;
        const sp = document.createElement('span'); sp.textContent = m.blurb;
        lab.append(inp, b, sp); box.appendChild(lab);
      }
    };
    options($('#modes'), 'radio', MODE_ROWS, (id) => App.host.setMode(id));
    options($('#addons'), 'checkbox', ADDONS, (id, on) => App.host.setAddon(id, on));
    for (const inp of $('#modes').querySelectorAll('input')) { inp.checked = inp.value === s.mode; inp.disabled = !isHost; }
    for (const inp of $('#addons').querySelectorAll('input')) { inp.checked = (s.addons || []).includes(inp.value); inp.disabled = !isHost; }
    const tw = $('#tunables');
    if (!tw.children.length) {
      for (const { key: k, label, min, max, step } of LOBBY_SETTINGS) {
        const l = document.createElement('label'); l.textContent = label; l.htmlFor = 'tun-' + k;
        const inp = document.createElement('input'); inp.type = 'number'; inp.id = 'tun-' + k; inp.min = min; inp.max = max; inp.step = step;
        inp.addEventListener('change', () => {
          if (!App.host) return;
          let v = Number(inp.value); if (!Number.isFinite(v)) v = TUNABLES[k];
          v = Math.min(max, Math.max(min, v)); inp.value = v; App.host.setTun(k, v);
        });
        tw.append(l, inp);
      }
    }
    for (const { key: k } of LOBBY_SETTINGS) {
      const inp = $('#tun-' + k);
      if (document.activeElement !== inp) inp.value = s.tun && Number.isFinite(s.tun[k]) ? s.tun[k] : TUNABLES[k];
      inp.disabled = !isHost;
    }
    $('#btnTunReset').classList.toggle('hidden', !isHost);
    $('#btnStart').classList.toggle('hidden', !isHost);
    if (!isHost) this.status('#lobbyMsg', s.inGame ? 'Round in progress. You will join the next one.' : 'Waiting for the host to start.');
    else this.status('#lobbyMsg', s.code ? (s.players.length < 2 ? 'Share the link. You can start alone to test.' : '') : 'Solo practice: just you and the crowd.');
  },
  hud(g, fr) {
    const set = (id, v) => { if (this.hudCache[id] !== v) { this.hudCache[id] = v; $(id).textContent = v; } };
    set('#hudMode', g.mode.name);
    const tl = Math.ceil(fr.tl);
    const late = fr.ph === 'play' && !g.end && tl <= FX.lateSec;
    if (late && tl !== g.lastLate) { g.lastLate = tl; Sfx.play('late'); }
    $('#hudTime').classList.toggle('late', late);
    set('#hudTime', Math.floor(tl / 60) + ':' + String(tl % 60).padStart(2, '0'));
    const me = fr.me;
    let status = 'Watching. You join next round.';
    if (me) {
      status = (me.alive ? '' : 'Shot · ') + (me.bullets > 0 ? me.bullets + ' bullet' + (me.bullets > 1 ? 's' : '') : 'no bullet');
      if (g.statues.length) status += ' · ' + g.statues.map((_, i) => (me.claimed.includes(i) ? '◆' : '◇')).join('');
    }
    set('#hudStatus', status);
    const rows = fr.cross.map((c, i) => [i, c]).filter(([i, c]) => c.present && g.roster[i]);
    const score = new Map(((this.lobby && this.lobby.players) || []).map(([id, , pts]) => [id, pts]));
    const key = rows.map(([i, c]) => [i, c.alive, c.bullet, score.get(g.roster[i][0])].join()).join('|');
    if (this.hudCache.roster !== key) {
      this.hudCache.roster = key;
      const ul = $('#hudRoster'); ul.replaceChildren();
      for (const [i, c] of rows) {
        const [pid, name] = g.roster[i], li = document.createElement('li');
        const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = FX.revealColors[i % FX.revealColors.length];
        const nm = document.createElement('span'); nm.textContent = name + (pid === g.pid ? ' (you)' : ''); if (!c.alive) nm.className = 'dead';
        const pts = document.createElement('b'); pts.textContent = score.get(pid) || 0;
        const bl = document.createElement('span'); bl.className = 'bl' + (c.bullet ? ' on' : ''); bl.title = c.bullet ? 'has a bullet' : 'bullet spent';
        li.append(sw, nm, pts, bl); ul.appendChild(li);
      }
    }
  },
};

// ---------------------------------------------------------------- App controller
const App = {
  host: null, client: null,
  onLocalInput() { if (this.client) this.client.sendInput(); },
  name() { const n = cleanName($('#name').value); store.set('bitd.name', n); return n; },
  peerOk() {
    if (typeof window.Peer === 'function') return true;
    UI.status('#menuMsg', "The networking library didn't load (offline or blocked). Practice mode still works.", true);
    return false;
  },
  hostRoom(solo) {
    this.leave(true);
    if (!solo && !this.peerOk()) return;
    UI.status('#menuMsg', solo ? '' : 'Opening room...');
    this.host = new HostSession(this.name(), solo, () => {
      UI.status('#menuMsg', ''); UI.show('lobby'); this.host.broadcastLobby();
    }, (text) => this.fail(text));
  },
  joinRoom() {
    const code = $('#joinCode').value.trim().toUpperCase();
    if (!/^[A-Z]{5}$/.test(code)) { UI.status('#menuMsg', 'Room codes are 5 letters.', true); return; }
    this.leave(true);
    if (!this.peerOk()) return;
    UI.status('#menuMsg', 'Joining ' + code + '...');
    this.client = new ClientSession(this.name(), code, (text) => this.fail(text));
  },
  fail(text) { this.leave(); UI.status('#menuMsg', text, true); },
  leave(quiet) {
    if (this.host) { this.host.destroy(); this.host = null; }
    if (this.client) { this.client.destroy(); this.client = null; }
    View.endGame(); UI.show('menu');
    if (!quiet) UI.status('#menuMsg', '');
  },
};

// ---------------------------------------------------------------- Wire up
$('#name').value = store.get('bitd.name', 'Player' + ((Math.random() * 90 + 10) | 0));
const roomParam = new URLSearchParams(location.search).get('room');
if (roomParam) { $('#joinCode').value = roomParam.toUpperCase().slice(0, 5); $('#name').focus(); }
UI.settings();
$('#btnHost').addEventListener('click', () => App.hostRoom(false));
$('#btnSolo').addEventListener('click', () => App.hostRoom(true));
$('#btnJoin').addEventListener('click', () => App.joinRoom());
window.DDGDMenu?.setup({
  playing: () => $('#menu').classList.contains('hidden'),
  get pausable() { return !!App.host?.solo; },
  settings: SETTINGS.map((o) => ({ label: () => prefText(o), click: () => nextPref(o) })),
});
$('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') App.joinRoom(); });
$('#btnLeave').addEventListener('click', () => App.leave());
$('#btnStart').addEventListener('click', () => { if (App.host) App.host.startMatch(); });
$('#btnTunReset').addEventListener('click', () => { if (App.host) App.host.resetTun(); });
$('#btnCopy').addEventListener('click', async () => {
  const url = location.origin + location.pathname + '?room=' + (UI.lobby && UI.lobby.code);
  if (navigator.share && document.body.classList.contains('touch')) { try { await navigator.share({ title: 'Bullet In The Dark', url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(url); UI.status('#lobbyMsg', 'Invite link copied.'); }
  catch { UI.status('#lobbyMsg', 'Copy failed. Share this: ' + url); }
});
addEventListener('beforeunload', () => App.leave(true));
addEventListener('resize', () => { View.sizeKey = ''; });
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
// The arena sits between the HUD and the key hints, however many lines those wrap to.
new ResizeObserver(() => { View.hudH = $('#hud').offsetHeight; View.keysH = $('#hudKeys').offsetHeight; }).observe($('#hud'));
new ResizeObserver(() => { View.keysH = $('#hudKeys').offsetHeight; }).observe($('#hudKeys'));

function frame(now) {
  requestAnimationFrame(frame);
  View.resize();
  if (View.game) View.drawGame(now); else View.drawAttract(now);
}
requestAnimationFrame(frame);
window.BITD = { App, View, UI }; // handy for debugging in devtools

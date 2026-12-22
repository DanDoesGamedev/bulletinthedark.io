/* Bullet In The Dark - app layer: transport, host/client sessions, rendering, HUD, sound, lobby UI. */
import { DIRS, hitTest, Sim } from './sim.js';

const json = (name) => fetch(new URL(`../data/${name}.json`, import.meta.url)).then((r) => r.json());
const [TUNABLES, LOBBY_SETTINGS, MODE_ROWS, FX] = await Promise.all(['tunables', 'lobby-settings', 'modes', 'fx'].map(json));
const MODES = Object.fromEntries(MODE_ROWS.map((m) => [m.id, m]));
const DEFAULT_MODE = MODE_ROWS[0].id;
const $ = (s) => document.querySelector(s);

// Transport timings and limits (not feel).
const NET = {
  hostInterpMult: 1.5, snapKeepMs: 1500, inputKeepaliveMs: 200, cursorSendMs: 33,
  lobbyPingMs: 1000, peerTimeoutMs: 6000, joinTimeoutMs: 12000, maxPlayers: 8,
};
const ROOM_PREFIX = 'bulletinthedark-v1-';
const HOST_ID = 'host';
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 16) || 'Player';

// ---------------------------------------------------------------- Sound
const Sfx = {
  ctx: null, muted: store.get('bitd.muted', '0') === '1',
  unlock() {
    if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; } }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(f, dur, type, vol, f2, when) {
    const c = this.ctx, t = c.currentTime + (when || 0);
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol, freq) {
    const c = this.ctx, n = Math.floor(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = b; f.type = 'bandpass'; f.frequency.value = freq; g.gain.value = vol;
    s.connect(f).connect(g).connect(c.destination); s.start();
  },
  play(name) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    switch (name) {
      case 'shot': this.noise(0.22, 1.2, 900); this.tone(110, 0.18, 'square', 0.12, 40); break;
      case 'kill': this.tone(160, 0.25, 'sawtooth', 0.12, 50); break;
      case 'pulse': this.tone(880, 0.2, 'sine', 0.025); this.tone(1320, 0.25, 'sine', 0.018, null, 0.06); break;
      case 'tick': this.tone(440, 0.08, 'square', 0.05); break;
      case 'go': this.tone(880, 0.18, 'square', 0.06); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.08, null, i * 0.11)); break;
      case 'lose': [392, 330, 262].forEach((f, i) => this.tone(f, 0.25, 'triangle', 0.07, null, i * 0.14)); break;
    }
  },
};

// ---------------------------------------------------------------- Input
const Input = {
  keys: new Set(), cx: null, cy: null, shot: 0, sx: 0, sy: 0, st: -1,
  state() {
    const k = this.keys;
    return {
      u: k.has('KeyW') || k.has('ArrowUp') ? 1 : 0, d: k.has('KeyS') || k.has('ArrowDown') ? 1 : 0,
      l: k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0, r: k.has('KeyD') || k.has('ArrowRight') ? 1 : 0,
      run: k.has('ShiftLeft') || k.has('ShiftRight') ? 1 : 0,
      cx: this.cx, cy: this.cy, shot: this.shot, sx: this.sx, sy: this.sy, st: this.st,
    };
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
  if (c === 'KeyM' && !ev.repeat) { Sfx.muted = !Sfx.muted; store.set('bitd.muted', Sfx.muted ? '1' : '0'); View.toast(Sfx.muted ? 'Sound off' : 'Sound on'); return; }
  Input.keys.add(c);
  App.onLocalInput();
});
addEventListener('keyup', (ev) => { Input.keys.delete(ev.code); App.onLocalInput(); });
addEventListener('blur', () => { Input.keys.clear(); App.onLocalInput(); });
// Mouse = crosshair, independent of the keyboard-driven character.
const cvEl = document.getElementById('cv');
const toArena = (ev) => { const r = cvEl.getBoundingClientRect(); return [(ev.clientX - r.left) / View.scale, (ev.clientY - r.top) / View.scale]; };
cvEl.addEventListener('mousemove', (ev) => {
  if (!View.game) return;
  const [x, y] = toArena(ev); View.mouse = [x, y]; Input.cx = Math.round(x); Input.cy = Math.round(y);
  App.onLocalInput();
});
cvEl.addEventListener('mouseleave', () => { View.mouse = null; });
cvEl.addEventListener('mousedown', (ev) => {
  if (!View.game || ev.button !== 0) return;
  Sfx.unlock(); ev.preventDefault();
  const [x, y] = toArena(ev); View.fire(x, y);
});
cvEl.addEventListener('contextmenu', (ev) => { if (View.game) ev.preventDefault(); });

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
      t: 'lobby', code: this.code, mode: this.modeId, tun: this.tun, inGame: !!this.sim,
      players: [...this.players].map(([id, p]) => [id, p.name, p.score]),
    };
  }
  broadcastLobby() {
    const s = this.lobbyState();
    for (const pid of this.tr.peers()) if (this.players.has(pid)) this.tr.send(pid, Object.assign({ you: pid }, s));
    UI.lobbyState(Object.assign({ you: HOST_ID }, s), true);
  }
  setMode(id) { if (MODES[id]) { this.modeId = id; store.set('bitd.mode', id); this.broadcastLobby(); } }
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
    this.sim = new Sim({ tun: Object.assign({}, this.tun), mode: MODES[this.modeId], playerIds: [...this.players.keys()] });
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
      reveal: this.sim.reveal().map(([pid, eid]) => [eid, (this.players.get(pid) || {}).name || '?']),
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
  game: null, attract: null, toastUntil: 0, mouse: null, frame: null,

  resize() {
    const W = innerWidth, H = innerHeight, dpr = window.devicePixelRatio || 1;
    const T = this.game ? this.game.T : TUNABLES;
    const key = [W, H, dpr, !!this.game, T.arenaW, T.arenaH].join();
    if (key === this.sizeKey) return;
    this.sizeKey = key;
    let s, top;
    if (this.game) {
      s = Math.min(W / T.arenaW, (H - FX.hudTop - FX.hudBottom) / T.arenaH);
      top = FX.hudTop + (H - FX.hudTop - FX.hudBottom - T.arenaH * s) / 2;
    } else {
      s = Math.max(W / T.arenaW, H / T.arenaH);
      top = (H - T.arenaH * s) / 2;
    }
    const cw = T.arenaW * s, ch = T.arenaH * s;
    Object.assign(this.cv.style, { width: cw + 'px', height: ch + 'px', left: (W - cw) / 2 + 'px', top: top + 'px' });
    this.cv.width = Math.round(cw * dpr); this.cv.height = Math.round(ch * dpr);
    this.scale = s; this.dpr = dpr;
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
    this.attract = null; this.mouse = null; this.frame = null;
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
    const lines = (m.scores || []).map(([, n, s]) => n + '  ' + s);
    if (m.champion) lines.push('', (m.champPid === myPid ? 'You win the match' : m.champion + ' wins the match') + '. Back to the lobby shortly.');
    else lines.push('', 'Rings show who was who. Next round starting soon.');
    UI.banner(title, lines);
    Sfx.play(mine ? 'win' : 'lose');
  },
  colourOf(pid) {
    const i = this.game ? this.game.roster.findIndex(([p]) => p === pid) : -1;
    return i < 0 ? null : FX.revealColors[i % FX.revealColors.length];
  },
  fire(x, y) {
    const g = this.game, fr = this.frame;
    if (!g || !fr || !fr.me || fr.me.bullets <= 0 || fr.ph !== 'play' || g.end) return;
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
    return { ents, cross, corpses: Array.isArray(b.s.c) ? b.s.c : [], ph: b.s.ph, pt: +b.s.pt || 0, tl: +b.s.tl || 0, me: last.me };
  },

  drawWorld(o) {
    const { T, mode, ents, now } = o, ctx = this.ctx, r = T.charRadius;
    ctx.setTransform(this.dpr * this.scale, 0, 0, this.dpr * this.scale, 0, 0);
    ctx.fillStyle = FX.ground; ctx.fillRect(0, 0, T.arenaW, T.arenaH);
    ctx.strokeStyle = FX.tile; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = FX.tileSize; x < T.arenaW; x += FX.tileSize) { ctx.moveTo(x, 0); ctx.lineTo(x, T.arenaH); }
    for (let y = FX.tileSize; y < T.arenaH; y += FX.tileSize) { ctx.moveTo(0, y); ctx.lineTo(T.arenaW, y); }
    ctx.stroke();

    if (mode.win === 'finish') {
      ctx.fillStyle = FX.zone; ctx.fillRect(0, 0, o.startX, T.arenaH);
      const sq = r;
      for (let y = 0, row = 0; y < T.arenaH; y += sq, row++) {
        for (let c = 0; c < 2; c++) if ((row + c) % 2 === 0) { ctx.fillStyle = FX.finishA; ctx.fillRect(o.finishX + c * sq, y, sq, sq); }
      }
    }
    const claimed = new Set((o.me && o.me.claimed) || []);
    (o.statues || []).forEach(([sx, sy], i) => {
      const R = T.statueRadius * FX.statueDraw;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; ctx.lineTo(sx + Math.cos(a) * R, sy + Math.sin(a) * R); }
      ctx.closePath();
      ctx.fillStyle = claimed.has(i) ? (o.myColour || FX.accent) : FX.ground; ctx.fill();
      ctx.strokeStyle = FX.accent; ctx.lineWidth = 2; ctx.stroke();
    });

    ctx.strokeStyle = FX.corpse; ctx.lineWidth = 2.5;
    for (const c of o.corpses || []) {
      const d = r * 0.7; ctx.beginPath();
      ctx.moveTo(c[0] - d, c[1] - d); ctx.lineTo(c[0] + d, c[1] + d); ctx.moveTo(c[0] + d, c[1] - d); ctx.lineTo(c[0] - d, c[1] + d);
      ctx.stroke();
    }

    const t = now / 1000;
    ents.forEach((e, i) => {
      if (!e.alive) return;
      const hz = e.running ? FX.runBobHz : FX.bobHz;
      const bob = e.moving ? -Math.abs(Math.sin(t * hz + i * 1.7)) * FX.bobAmp : 0;
      const [dx, dy] = DIRS[e.dir];
      ctx.fillStyle = FX.body; ctx.beginPath(); ctx.arc(e.x, e.y + bob, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = FX.notch; ctx.beginPath();
      ctx.arc(e.x + dx * r * FX.notchOffset, e.y + bob + dy * r * FX.notchOffset, r * FX.notchSize, 0, Math.PI * 2); ctx.fill();
      const n = e.pips || (e.claimed ? e.claimed.size : 0);
      if (n > 0) {
        ctx.fillStyle = FX.accent;
        const x0 = e.x - ((n - 1) * FX.pipGap) / 2, py = e.y + bob - r - FX.pipLift;
        for (let k = 0; k < n; k++) { ctx.beginPath(); ctx.arc(x0 + k * FX.pipGap, py, FX.pipR, 0, Math.PI * 2); ctx.fill(); }
      }
    });

    if (o.self != null && ents[o.self] && ents[o.self].alive) {
      const e = ents[o.self];
      ctx.strokeStyle = FX.accent; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(e.x, e.y, r + 5, 0, Math.PI * 2); ctx.stroke();
    }
    if (o.reveal) {
      ctx.font = '700 12px ui-monospace, Menlo, Consolas, monospace'; ctx.textAlign = 'center';
      o.reveal.forEach(([eid, name], i) => {
        const e = ents[eid]; if (!e) return;
        const col = FX.revealColors[i % FX.revealColors.length];
        ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.setLineDash(e.alive ? [] : [4, 4]);
        ctx.beginPath(); ctx.arc(e.x, e.y, r + 7, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = col; ctx.fillText(String(name), e.x, e.y - r - 12);
      });
    }
    if (o.fx) this.drawFx(o, now);
    if (o.cross) this.drawCross(o);
  },

  drawCross(o) {
    const ctx = this.ctx, g = this.game, R = FX.crossR;
    ctx.font = '700 11px ui-monospace, Menlo, Consolas, monospace'; ctx.textAlign = 'left';
    o.cross.forEach((c, i) => {
      if (!c.present || !g.roster[i]) return;
      const [pid, name] = g.roster[i], mine = pid === g.pid;
      const [x, y] = mine && this.mouse ? this.mouse : [c.x, c.y];
      const col = FX.revealColors[i % FX.revealColors.length];
      ctx.globalAlpha = c.bullet ? 1 : FX.crossDimAlpha;
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, R * 0.6, 0, Math.PI * 2);
      ctx.moveTo(x - R, y); ctx.lineTo(x - R * 0.35, y); ctx.moveTo(x + R * 0.35, y); ctx.lineTo(x + R, y);
      ctx.moveTo(x, y - R); ctx.lineTo(x, y - R * 0.35); ctx.moveTo(x, y + R * 0.35); ctx.lineTo(x, y + R);
      ctx.stroke();
      ctx.fillStyle = col; ctx.fillText(String(name) + (c.alive ? '' : ' (shot)'), x + R + 3, y - R + 2);
      ctx.globalAlpha = 1;
    });
  },

  drawFx(o, now) {
    const ctx = this.ctx, T = o.T, g = this.game;
    const dur = { shot: FX.shotSec, kill: FX.killSec, pulse: FX.pulseSec, go: 0, over: 0 };
    g.fx = g.fx.filter((f) => now < f.t0 + (dur[f.k] || 0) * 1000 + 1);
    for (const f of g.fx) {
      if (now < f.t0) continue;
      if (!f.played) { f.played = true; if (f.k !== 'over') Sfx.play(f.k); }
      const p = (now - f.t0) / ((dur[f.k] || 1) * 1000);
      ctx.globalAlpha = Math.max(0, 1 - p);
      if (f.k === 'shot') {
        const col = FX.revealColors[((f.c | 0) + FX.revealColors.length) % FX.revealColors.length];
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(f.x, f.y, T.charRadius * 0.8 * (1 - p), 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(f.x, f.y, T.charRadius * (1 + 2.5 * p), 0, Math.PI * 2); ctx.stroke();
      } else if (f.k === 'kill') {
        ctx.strokeStyle = FX.danger; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(f.x, f.y, T.charRadius * (1 + 2 * p), 0, Math.PI * 2); ctx.stroke();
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
    if (!fr) { this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.fillStyle = FX.ground; this.ctx.fillRect(0, 0, this.cv.width, this.cv.height); return; }
    this.drawWorld({
      T: g.T, mode: g.mode, ents: fr.ents, corpses: fr.corpses, statues: g.statues, startX: g.startX, finishX: g.finishX,
      me: fr.me, now, fx: true, cross: fr.cross, myColour: this.colourOf(g.pid), reveal: g.end ? g.end.reveal : null,
      self: g.T.selfMarker && g.you >= 0 && !g.end ? g.you : null,
    });
    if (fr.ph === 'countdown') {
      const n = Math.ceil(fr.pt);
      if (n !== g.lastCount) { g.lastCount = n; if (n > 0) Sfx.play('tick'); }
      const ctx = this.ctx;
      ctx.font = '700 96px ui-monospace, Menlo, Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = FX.accent; ctx.fillText(String(Math.max(1, n)), g.T.arenaW / 2, g.T.arenaH / 2);
      ctx.textBaseline = 'alphabetic';
    }
    UI.hud(g, fr);
    if (this.toastUntil && now > this.toastUntil) { this.toastUntil = 0; if (!g.end) UI.banner(null); }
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
    $('#hud').classList.toggle('hidden', !game); $('#hudKeys').classList.toggle('hidden', !game);
    document.body.classList.toggle('ingame', game);
    if (!game) { this.banner(null); View.game = null; }
    View.sizeKey = '';
  },
  status(sel, text, err) { const el = $(sel); el.textContent = text || ''; el.classList.toggle('err', !!err); },
  banner(title, lines) {
    const b = $('#banner');
    if (!title) { b.classList.add('hidden'); return; }
    b.replaceChildren();
    const h = document.createElement('h2'); h.textContent = title; b.appendChild(h);
    for (const l of lines || []) { const p = document.createElement('div'); p.textContent = l || ' '; b.appendChild(p); }
    b.classList.remove('hidden');
  },
  scores(list) { if (this.lobby && Array.isArray(list)) this.lobby.players = list; },
  lobbyState(s, isHost) {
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
    const modes = $('#modes');
    if (!modes.children.length) {
      for (const m of MODE_ROWS) {
        const lab = document.createElement('label'); lab.className = 'mode';
        const inp = document.createElement('input'); inp.type = 'radio'; inp.name = 'mode'; inp.value = m.id;
        inp.addEventListener('change', () => App.host && App.host.setMode(m.id));
        const b = document.createElement('b'); b.textContent = m.name;
        const sp = document.createElement('span'); sp.textContent = m.blurb;
        lab.append(inp, b, sp); modes.appendChild(lab);
      }
    }
    for (const inp of modes.querySelectorAll('input')) { inp.checked = inp.value === s.mode; inp.disabled = !isHost; }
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
    set('#hudTime', Math.floor(tl / 60) + ':' + String(tl % 60).padStart(2, '0'));
    set('#hudScores', ((this.lobby && this.lobby.players) || []).map(([, n, s]) => n + ' ' + s).join('  ·  '));
    const me = fr.me;
    let status = 'Spectating. You join next round.';
    if (me) {
      status = (me.alive ? 'You: alive' : 'You: shot') + ' · ' + (me.bullets > 0 ? me.bullets + ' bullet' + (me.bullets > 1 ? 's' : '') : 'no bullet');
      if (g.statues.length) status += ' · statues ' + g.statues.map((_, i) => (me.claimed.includes(i) ? '◆' : '◇')).join('');
    }
    set('#hudStatus', status);
    const rows = fr.cross.map((c, i) => [i, c]).filter(([i, c]) => c.present && g.roster[i]);
    const key = rows.map(([i, c]) => i + ':' + c.alive + c.bullet).join('|');
    if (this.hudCache.roster !== key) {
      this.hudCache.roster = key;
      const ul = $('#hudRoster'); ul.replaceChildren();
      for (const [i, c] of rows) {
        const li = document.createElement('li');
        const sw = document.createElement('span'); sw.className = 'sw'; sw.style.background = FX.revealColors[i % FX.revealColors.length];
        const nm = document.createElement('span'); nm.textContent = g.roster[i][1] + (g.roster[i][0] === g.pid ? ' (you)' : '');
        if (!c.alive) nm.className = 'dead';
        const bl = document.createElement('span'); bl.className = 'bl'; bl.textContent = c.bullet ? '● loaded' : '○ spent';
        li.append(sw, nm, bl); ul.appendChild(li);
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
$('#btnHost').addEventListener('click', () => App.hostRoom(false));
$('#btnSolo').addEventListener('click', () => App.hostRoom(true));
$('#btnJoin').addEventListener('click', () => App.joinRoom());
window.DDGDMenu?.setup({
  playing: () => $('#menu').classList.contains('hidden'),
  get pausable() { return !!App.host?.solo; },
  settings: [{ label: () => `Sound: ${Sfx.muted ? 'off' : 'on'}`, click: () => { Sfx.muted = !Sfx.muted; store.set('bitd.muted', Sfx.muted ? '1' : '0'); } }],
});
$('#joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') App.joinRoom(); });
$('#btnLeave').addEventListener('click', () => App.leave());
$('#btnStart').addEventListener('click', () => { if (App.host) App.host.startMatch(); });
$('#btnTunReset').addEventListener('click', () => { if (App.host) App.host.resetTun(); });
$('#btnCopy').addEventListener('click', async () => {
  const url = location.origin + location.pathname + '?room=' + (UI.lobby && UI.lobby.code);
  try { await navigator.clipboard.writeText(url); UI.status('#lobbyMsg', 'Invite link copied.'); }
  catch { UI.status('#lobbyMsg', 'Copy failed. Share this: ' + url); }
});
addEventListener('beforeunload', () => App.leave(true));
addEventListener('resize', () => { View.sizeKey = ''; });

function frame(now) {
  requestAnimationFrame(frame);
  View.resize();
  if (View.game) View.drawGame(now); else View.drawAttract(now);
}
requestAnimationFrame(frame);
window.BITD = { App, View, UI }; // handy for debugging in devtools

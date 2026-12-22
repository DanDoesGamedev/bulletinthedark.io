/* Bullet In The Dark - simulation core.
 * Pure JS, no DOM. Runs on the host only; clients just render snapshots.
 * Numbers come from data/tunables.json and rules from data/modes.json. Add a mode = add a row there
 * (and a rule hook below if it needs a new win/spawn rule).
 *
 * Core rules: you walk a character and aim a separate crosshair.
 * Everyone sees everyone's crosshair. You get one hitscan bullet per round. Shot = dead, no respawns.
 * Dead players keep their crosshair and, if unspent, their bullet.
 */

// 8 directions, index 0 = east, clockwise (screen y down). Players and NPCs share this grid
// so movement angle never distinguishes a human from the crowd.
export const DIRS = [];
for (let i = 0; i < 8; i++) {
  const a = i * Math.PI / 4;
  DIRS.push([Math.round(Math.cos(a) * 1e6) / 1e6, Math.round(Math.sin(a) * 1e6) / 1e6]);
}
export function dirIndex(vx, vy) {
  return ((Math.round(Math.atan2(vy, vx) / (Math.PI / 4)) % 8) + 8) % 8;
}

export function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/** Nearest alive entity whose body is within `reach` of (x,y); skips entity `skip`. */
export function hitTest(ents, x, y, reach, skip) {
  let best = -1, bestD = reach;
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (i === skip || !e.alive) continue;
    const d = Math.hypot(e.x - x, e.y - y);
    if (d <= bestD) { bestD = d; best = i; }
  }
  return best;
}

const NO_INPUT = { u: 0, d: 0, l: 0, r: 0, run: 0, shot: 0 };

export class Sim {
  /** opts: { tun (all of data/tunables.json, edited), mode (a data/modes.json row), playerIds:[pid] (roster order = colour order), seed } */
  constructor(opts) {
    const T = this.T = opts.tun;
    this.mode = opts.mode;
    this.rand = mulberry32(opts.seed != null ? opts.seed : (Math.random() * 2147483647) | 0);
    this.ents = [];
    this.corpses = [];
    this.events = [];
    this.playerEnt = new Map();
    this.roster = (opts.playerIds || []).slice();
    this.present = new Set(this.roster);
    this.bullets = new Map(this.roster.map((p) => [p, T.bulletsPerRound]));
    this.cursor = new Map(this.roster.map((p) => [p, [T.arenaW / 2, T.arenaH / 2]]));
    this.lastShot = new Map();
    this.over = null;
    this.phase = 'countdown';
    this.phaseT = T.countdownSeconds;
    this.timeLeft = T.roundSeconds;
    this.startX = T.arenaW * T.raceStartFrac;
    this.finishX = T.arenaW * T.raceFinishFrac;
    this.statues = (this.mode.statues || []).map(([fx, fy]) => [fx * T.arenaW, fy * T.arenaH]);

    const kinds = [];
    for (let i = 0; i < T.npcCount; i++) kinds.push(null);
    for (const pid of this.roster) kinds.push(pid);
    // Shuffle so entity index order leaks nothing about who is human.
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = (this.rand() * (i + 1)) | 0;
      [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
    }
    for (const pid of kinds) this.addEnt(pid);
  }

  rr(a, b) { return a + this.rand() * (b - a); }

  spawnPos(zone) {
    const T = this.T, m = T.margin;
    const maxX = zone === 'startZone' ? this.startX : T.arenaW - m;
    for (let tries = 0; tries < 20; tries++) {
      const x = this.rr(m, maxX), y = this.rr(m, T.arenaH - m);
      if (this.statues.every(([sx, sy]) => Math.hypot(sx - x, sy - y) > T.statueRadius * 2)) return [x, y];
    }
    return [this.rr(m, maxX), this.rr(m, T.arenaH - m)];
  }

  addEnt(pid) {
    const [x, y] = this.spawnPos(this.mode.spawn);
    const e = {
      id: this.ents.length, kind: pid == null ? 'npc' : 'player', pid: pid == null ? null : pid,
      x, y, dir: (this.rand() * 8) | 0, moving: false, running: false, alive: true,
      ai: { t: this.rr(0, this.T.npcIdleMax) }, claimed: new Set(), inStatue: -1,
    };
    this.ents.push(e);
    if (pid != null) this.playerEnt.set(pid, e.id);
    return e;
  }

  removePlayer(pid) {
    this.present.delete(pid);
    const id = this.playerEnt.get(pid);
    if (id == null) return;
    const e = this.ents[id];
    e.kind = 'npc'; e.pid = null; e.ai = { t: 0 }; // their character quietly joins the crowd
    this.playerEnt.delete(pid);
  }

  colourOf(pid) { return this.roster.indexOf(pid); }

  pickDir() {
    if (this.mode.npcBias === 'east' && this.rand() < this.T.raceEastBias) return [7, 0, 1][(this.rand() * 3) | 0];
    return (this.rand() * 8) | 0;
  }

  aiTick(e, dt) {
    const T = this.T, a = e.ai;
    a.t -= dt;
    if (a.t <= 0) {
      if (this.rand() < T.npcIdleChance) {
        e.moving = false; e.running = false; a.t = this.rr(T.npcIdleMin, T.npcIdleMax);
      } else {
        e.dir = this.pickDir(); e.moving = true;
        e.running = this.rand() < T.npcRunChance;
        a.t = e.running ? this.rr(T.npcRunMin, T.npcRunMax) : this.rr(T.npcWalkMin, T.npcWalkMax);
      }
    }
    if (e.moving) this.move(e, dt);
  }

  move(e, dt) {
    const T = this.T, m = T.margin;
    const sp = e.running ? T.runSpeed : T.walkSpeed;
    const [dx, dy] = DIRS[e.dir];
    let nx = e.x + dx * sp * dt, ny = e.y + dy * sp * dt;
    let hit = false;
    if (nx < m) { nx = m; hit = true; }
    if (nx > T.arenaW - m) { nx = T.arenaW - m; hit = true; }
    if (ny < m) { ny = m; hit = true; }
    if (ny > T.arenaH - m) { ny = T.arenaH - m; hit = true; }
    e.x = nx; e.y = ny;
    if (hit && e.kind === 'npc') {
      // Race: NPCs that walk off the east edge rejoin at the west edge so the crowd keeps flowing.
      if (this.mode.win === 'finish' && nx >= T.arenaW - m) e.x = m;
      else e.dir = (e.dir + 4) % 8;
    }
  }

  playerMove(e, inp, dt) {
    const vx = (inp.r ? 1 : 0) - (inp.l ? 1 : 0), vy = (inp.d ? 1 : 0) - (inp.u ? 1 : 0);
    if (vx || vy) {
      e.dir = dirIndex(vx, vy); e.moving = true; e.running = !!inp.run;
      this.move(e, dt);
    } else { e.moving = false; e.running = false; }
  }

  /** Hitscan. `eid` is the client's own pick from what it saw (favour-the-shooter), validated here. */
  tryShoot(pid, sx, sy, eid) {
    const T = this.T;
    if ((this.bullets.get(pid) || 0) <= 0) return;
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
    this.bullets.set(pid, this.bullets.get(pid) - 1);
    const own = this.playerEnt.has(pid) ? this.playerEnt.get(pid) : -1;
    let target = -1;
    const pick = this.ents[eid];
    if (Number.isInteger(eid) && eid !== own && pick && pick.alive && Math.hypot(pick.x - sx, pick.y - sy) <= T.shotValidateRadius) target = eid;
    else target = hitTest(this.ents, sx, sy, T.charRadius + T.shotTolerance, own);
    this.events.push({ k: 'shot', x: Math.round(sx), y: Math.round(sy), c: this.colourOf(pid), hit: target !== -1 });
    if (target !== -1) this.kill(this.ents[target]);
  }

  kill(t) {
    t.alive = false; t.moving = false; t.running = false;
    this.corpses.push([Math.round(t.x), Math.round(t.y)]);
    this.events.push({ k: 'kill', x: Math.round(t.x), y: Math.round(t.y) });
  }

  statueTick(e) {
    const T = this.T;
    let inside = -1;
    for (let i = 0; i < this.statues.length; i++) {
      const [sx, sy] = this.statues[i];
      if (Math.hypot(sx - e.x, sy - e.y) < T.statueRadius) { inside = i; break; }
    }
    // Players and NPCs follow the same rule: every touch pulses and counts toward their pips,
    // so neither the pulse nor the pip count separates a human from the crowd.
    if (inside !== -1 && inside !== e.inStatue) {
      // NPCs cap one short of a full set: 5 pips only ever appears on the winning player.
      if (e.kind === 'player' || e.claimed.has(inside) || e.claimed.size < this.statues.length - 1) e.claimed.add(inside);
      this.events.push({ k: 'pulse', i: inside });
    }
    e.inStatue = inside;
  }

  checkWin() {
    const players = [...this.playerEnt].map(([, id]) => this.ents[id]);
    const alive = players.filter((e) => e.alive);
    const w = this.mode.win;
    if (w === 'finish') {
      const p = alive.find((e) => e.x >= this.finishX);
      if (p) return { winner: p.pid, reason: 'finish' };
    } else if (w === 'lastAlive') {
      if (players.length >= 2 && alive.length <= 1) return { winner: alive.length ? alive[0].pid : null, reason: 'lastAlive' };
      let left = 0; for (const p of this.present) left += this.bullets.get(p) || 0;
      if (players.length >= 2 && left === 0) return { winner: null, reason: 'noBullets' };
    } else if (w === 'allStatues') {
      const p = alive.find((e) => e.claimed.size >= this.statues.length);
      if (p) return { winner: p.pid, reason: 'statues' };
    }
    if (players.length >= 1 && alive.length === 0) return { winner: null, reason: 'allDead' };
    if (this.timeLeft <= 0) return { winner: null, reason: 'time' };
    return null;
  }

  /** inputs: Map pid -> {u,d,l,r,run, cx,cy, shot(seq), sx,sy, st(target eid)} */
  step(dt, inputs) {
    if (this.over) return;
    const T = this.T;
    // Crosshairs move in every phase, for living and dead players alike.
    for (const pid of this.present) {
      const inp = (inputs && inputs.get(pid)) || NO_INPUT;
      if (Number.isFinite(inp.cx) && Number.isFinite(inp.cy)) {
        this.cursor.set(pid, [Math.min(T.arenaW, Math.max(0, inp.cx)), Math.min(T.arenaH, Math.max(0, inp.cy))]);
      }
    }
    if (this.phase === 'countdown') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) { this.phase = 'play'; this.events.push({ k: 'go' }); }
      return;
    }
    this.timeLeft -= dt;
    for (const pid of this.present) {
      const inp = (inputs && inputs.get(pid)) || NO_INPUT;
      const seq = inp.shot | 0;
      if (!this.lastShot.has(pid)) { this.lastShot.set(pid, seq); continue; } // clicks before "go" don't count
      if (seq > this.lastShot.get(pid)) { this.lastShot.set(pid, seq); this.tryShoot(pid, inp.sx, inp.sy, inp.st); }
    }
    const hasStatues = this.statues.length > 0;
    for (const e of this.ents) {
      if (!e.alive) continue;
      if (e.kind === 'npc') this.aiTick(e, dt);
      else this.playerMove(e, (inputs && inputs.get(e.pid)) || NO_INPUT, dt);
      if (hasStatues) this.statueTick(e);
    }
    const res = this.checkWin();
    if (res) { this.over = res; this.events.push({ k: 'over' }); }
  }

  /** Public state, identical for every viewer.
   *  e = [x*4, y*4, flags] per entity (flags: dir 0-2, alive 3, moving 4, running 5, statues touched 6-8); x = [cx, cy, flags] per roster slot (1 alive, 2 has bullet, 4 present). */
  snapshot() {
    const e = new Array(this.ents.length * 3);
    let i = 0;
    for (const n of this.ents) {
      e[i++] = Math.round(n.x * 4); e[i++] = Math.round(n.y * 4);
      e[i++] = n.dir | (n.alive ? 8 : 0) | (n.moving ? 16 : 0) | (n.running ? 32 : 0) | (Math.min(7, n.claimed.size) << 6);
    }
    const x = [];
    for (const pid of this.roster) {
      const c = this.cursor.get(pid) || [0, 0], id = this.playerEnt.get(pid);
      const alive = id != null && this.ents[id].alive;
      x.push(Math.round(c[0]), Math.round(c[1]),
        (alive ? 1 : 0) | ((this.bullets.get(pid) || 0) > 0 ? 2 : 0) | (this.present.has(pid) ? 4 : 0));
    }
    return { ph: this.phase, pt: Math.max(0, this.phaseT), tl: Math.max(0, this.timeLeft), e, x, c: this.corpses.slice() };
  }

  /** Private state for one player only. */
  privateFor(pid) {
    const id = this.playerEnt.get(pid);
    if (id == null) return null;
    const e = this.ents[id];
    return { eid: id, alive: e.alive, bullets: this.bullets.get(pid) || 0, claimed: [...e.claimed] };
  }

  reveal() { return [...this.playerEnt].map(([pid, id]) => [pid, id]); }
}

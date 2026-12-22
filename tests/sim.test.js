import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Sim } from '../js/sim.js';

const json = (n) => JSON.parse(readFileSync(new URL(`../data/${n}.json`, import.meta.url)));
const TUN = json('tunables');
const MODES = Object.fromEntries(json('modes').map((m) => [m.id, m]));
const DT = 1 / TUN.tickRate;

/** A running round (countdown skipped). */
function round(mode, { players = ['a', 'b'], tun = {}, seed = 1 } = {}) {
  const sim = new Sim({ tun: { ...TUN, countdownSeconds: 0, ...tun }, mode, playerIds: players, seed });
  sim.step(DT, new Map());
  return sim;
}
const ent = (sim, pid) => sim.ents[sim.playerEnt.get(pid)];
const input = (o) => ({ u: 0, d: 0, l: 0, r: 0, run: 0, shot: 0, st: -1, ...o });

test('every mode runs a full round and always ends', () => {
  for (const mode of Object.values(MODES)) {
    const sim = round(mode, { tun: { roundSeconds: 5 } });
    for (let i = 0; i < 6 / DT; i++) sim.step(DT, new Map());
    assert.ok(sim.over, mode.id);
  }
});

test('race: reaching the finish wins', () => {
  const sim = round(MODES.race);
  ent(sim, 'a').x = sim.finishX + 1;
  sim.step(DT, new Map());
  assert.deepEqual(sim.over, { winner: 'a', reason: 'finish' });
});

test('statues: touching all five wins', () => {
  const sim = round(MODES.statues, { tun: { npcCount: 0 } });
  for (const [x, y] of sim.statues) { Object.assign(ent(sim, 'a'), { x, y }); sim.step(DT, new Map()); }
  assert.equal(sim.over.winner, 'a');
});

test('one bullet: a hit kills, a second shot does nothing', () => {
  const sim = round(MODES.statues, { players: ['a', 'b', 'c'], tun: { npcCount: 0 } });
  const shoot = (seq, pid) => { const t = ent(sim, pid); sim.step(DT, new Map([['a', input({ shot: seq, sx: t.x, sy: t.y })]])); };
  sim.step(DT, new Map([['a', input()]]));
  Object.assign(ent(sim, 'a'), { x: 50, y: 50 }); Object.assign(ent(sim, 'b'), { x: 500, y: 90 }); Object.assign(ent(sim, 'c'), { x: 700, y: 500 });
  shoot(1, 'b'); assert.equal(ent(sim, 'b').alive, false);
  shoot(2, 'c'); assert.equal(ent(sim, 'c').alive, true);
});

test('snapshots do not say who is human', () => {
  const sim = round(MODES.race);
  assert.deepEqual(Object.keys(sim.snapshot()).filter((k) => /pid|kind|player/i.test(k)), []);
});

test('blackout: last player standing wins, and only with two or more players', () => {
  const sim = round(MODES.blackout);
  assert.equal(sim.over, null);
  sim.kill(ent(sim, 'b')); sim.step(DT, new Map());
  assert.deepEqual(sim.over, { winner: 'a', reason: 'lastAlive' });
  const solo = round(MODES.blackout, { players: ['a'] });
  solo.step(DT, new Map()); assert.equal(solo.over, null);
});

const ADDONS = json('addons');
const addon = (id) => [ADDONS.find((a) => a.id === id)];
const run = (sim, secs, inputs = new Map()) => { for (let i = 0; i < secs / DT && !sim.over; i++) sim.step(DT, inputs); };
const withAddon = (id, mode, tun = {}, players = ['a', 'b']) => {
  const sim = new Sim({ tun: { ...TUN, countdownSeconds: 0, ...tun }, mode, addons: addon(id), playerIds: players, seed: 3 });
  sim.step(DT, new Map()); return sim;
};

test('crowd commands: every NPC obeys each command within the delay, then wanders again', () => {
  const list = ADDONS[0].commands;
  for (let i = 0; i < list.length; i++) {
    const sim = withAddon('commands', MODES.blackout);
    sim.cmdWait = 0; sim.step(DT, new Map()); sim.cmd.i = i;
    run(sim, TUN.commandDelayMax + 0.1);
    for (const e of sim.ents.filter((n) => n.kind === 'npc')) {
      assert.equal(e.moving, list[i].move); assert.equal(e.running, !!list[i].run);
      if (list[i].dir != null) assert.equal(e.dir, list[i].dir);
    }
    run(sim, TUN.commandSeconds + 2);
    assert.equal(sim.cmd, null);
    assert.ok(new Set(sim.ents.map((e) => e.dir)).size > 2);
  }
});

test('armoury: standing at the crate gives a spent player a bullet, never more than the round allows', () => {
  const sim = withAddon('armoury', MODES.blackout, { npcCount: 0 });
  sim.bullets.set('a', 0); sim.bullets.set('b', 0);
  run(sim, TUN.crateEvery + 0.2);
  assert.ok(sim.crate, 'a crate appears, and no bullets left does not end the round');
  const { x, y } = sim.crate; Object.assign(ent(sim, 'a'), { x, y }); Object.assign(ent(sim, 'b'), { x: x > 480 ? 20 : 900, y });
  run(sim, TUN.crateHold + 0.2);
  assert.equal(sim.crate, null); assert.equal(sim.bullets.get('a'), 1); assert.equal(sim.bullets.get('b'), 0);
});

test('armoury: NPCs loiter at crates and sometimes use them up', () => {
  const sim = withAddon('armoury', MODES.blackout, { roundSeconds: 600 });
  let visits = 0, taken = 0;
  for (let i = 0; i < 200 / DT; i++) {
    sim.step(DT, new Map());
    if (sim.crate && sim.ents.some((e) => e.kind === 'npc' && e.hold > 0.5)) visits++;
    taken += sim.events.splice(0).filter((e) => e.k === 'reload').length;
  }
  assert.ok(visits > 0); assert.ok(taken > 0);
});

test('closing walls: everyone ends inside, and every goal stays reachable', () => {
  for (const mode of Object.values(MODES)) {
    const sim = withAddon('walls', mode, { roundSeconds: 20 });
    run(sim, 19.5);
    const [l, t, r, b] = sim.box;
    for (const e of sim.ents) assert.ok(!e.alive || (e.x >= l && e.x <= r && e.y >= t && e.y <= b), mode.id);
    for (const [x, y] of sim.statues) assert.ok(x > l && x < r && y > t && y < b, 'statue walled off');
    if (mode.win === 'finish') assert.ok(sim.finishX < r);
  }
});

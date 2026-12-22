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

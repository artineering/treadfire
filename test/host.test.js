// Host controls and Auto bot skill, on a room driven directly (no sockets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TICK_RATE } from '../game/shared/constants.js';
import { makeRoom, fakeWs, startRound, ticks } from './helpers.js';

function join(room, name, opts) {
  const ws = fakeWs();
  const pl = room.join(ws, { name }, { test: true, ...opts });
  return { pl, ws };
}

test('a kicked player is refused from the same address for a while; others and the host are not', () => {
  const room = makeRoom();
  const { pl: host } = join(room, 'Host', { host: true, ip: '10.0.0.1' });
  const { pl: v, ws } = join(room, 'Pest', { ip: '10.0.0.2' });
  room.hostCommand(host, 'kick', v.id);
  assert.ok(ws.msgs().some(m => m.t === 'error' && m.code === 'kicked'));
  assert.equal(room.players.has(v.id), false);
  assert.equal(join(room, 'Pest again', { ip: '10.0.0.2' }).pl, 'kicked');
  assert.equal(typeof join(room, 'Friend', { ip: '10.0.0.3' }).pl, 'object');
  // The ban runs out.
  room.bans.set('10.0.0.2', Date.now() - 1);
  assert.equal(typeof join(room, 'Pest later', { ip: '10.0.0.2' }).pl, 'object');
});

test('the next pick takes only real maps and modes, and an empty pick goes back to the rotation', () => {
  const room = makeRoom();
  const { pl: host, ws } = join(room, 'Host', { host: true });
  room.hostCommand(host, 'next', 'mesas:beacon');
  assert.deepEqual(room.match.nextPick, ['mesas', 'beacon']);
  assert.deepEqual(ws.msgs().at(-1).picked, ['mesas', 'beacon'], 'the ack tells the panel');
  room.hostCommand(host, 'next', 'constructor:brawl');
  assert.equal(room.match.nextPick, null, 'a prototype key is not a map');
  room.hostCommand(host, 'next', 'mesas:beacon');
  room.hostCommand(host, 'next', '');
  assert.equal(room.match.nextPick, null);
  assert.equal(ws.msgs().at(-1).picked, null);
});

test('Auto skill: Easy for a lone human, Medium after a minute of play or 3 kills ahead, Medium with two humans', () => {
  const room = makeRoom();
  room.settings.skill = 'auto';
  const { pl: a } = join(room, 'A');
  startRound(room, 'dustbowl', 'brawl');
  assert.equal(room.bots.skillNow(), 'easy');
  a.stats.kills = 3;
  assert.equal(room.bots.skillNow(), 'medium');
  a.stats.deaths = 1;
  assert.equal(room.bots.skillNow(), 'easy');
  ticks(room, 61 * TICK_RATE);
  assert.equal(room.bots.skillNow(), 'medium');
  startRound(room, 'dustbowl', 'brawl');
  assert.equal(room.bots.skillNow(), 'easy', 'a new round starts gentle again');
  join(room, 'B');
  assert.equal(room.bots.skillNow(), 'medium');
});

import { describe, expect, test } from 'vitest';
import { createLine } from '../src/shared/bad-line';
import {
  asSent,
  cleanName,
  DEFAULT_SETTINGS,
  MAX_INPUTS,
  MAX_MESSAGE,
  readClientMessage,
  readInputs,
  writeInputs,
  type SentInput,
} from '../src/shared/protocol';
import { InputQueue } from '../src/server/input-queue';
import { coralIslands as map } from '../src/sim/maps/coral-islands';
import { createRng, nextRandom } from '../src/sim/rng';
import { createRoom, stepRoom } from '../src/sim/room';
import { addOwn, readSnapshot, writeShared, type TimedEvent } from '../src/sim/snapshot';

const input = (steerX = 0): SentInput => ({ steerX, steerY: 0, fire: false, boost: false, touch: false });

describe('messages from players', () => {
  test.each([
    'not json', '[]', 'null', '1', '{}', '{"t":"nope"}', '{"t":"hello"}', '{"t":"hello","v":"1","name":"a"}',
    '{"t":"hello","v":1,"name":{}}', '{"t":"join"}', '{"t":"join","code":"ABC"}', '{"t":"join","code":"AEIO"}',
    '{"t":"create"}', '{"t":"hello","v":1,"name":"a","key":"short"}', '{"t":"hello","v":1,"name":"a","key":7}',
    '{"t":"find"}', '{"t":"find","modes":[],"maps":["coral-islands"]}', '{"t":"find","modes":["solo"],"maps":["moon"]}',
    '{"t":"find","modes":["solo"],"maps":["coral-islands","coral-islands"]}', '{"t":"create","settings":{"map":"moon","mode":"solo","skill":"easy","pace":"slow"}}',
    '{"t":"create","settings":{"map":"red-canyon","mode":"trio","skill":"easy","pace":"slow"}}', '{"t":"create","settings":{"map":"red-canyon","skill":"easy","pace":"slow"}}',
    '{"t":"team"}', '{"t":"team","team":2}', '{"t":"team","team":"1"}',
    '{"t":"set","settings":{"map":"coral-islands","mode":"solo","skill":"__proto__","pace":"slow"}}',
  ])('refuses %s', (text) => expect(readClientMessage(text)).toBeNull());

  test('accepts good ones, and drops anything extra', () => {
    expect(readClientMessage('{"t":"join","code":" bcdf ","admin":true}')).toEqual({ t: 'join', code: 'BCDF' });
    const settings = { ...DEFAULT_SETTINGS, cheat: 1 };
    expect(readClientMessage(JSON.stringify({ t: 'create', settings }))).toEqual({ t: 'create', settings: DEFAULT_SETTINGS });
  });

  test('names are plain, short and never empty', () => {
    expect(cleanName('  Sky   Fox ')).toBe('Sky Fox');
    expect(cleanName('a'.repeat(50))).toHaveLength(14);
    expect(cleanName('\u202Eevil\u200B\n')).toBe('evil');
    expect(cleanName(`x${'\u0301'.repeat(40)}`).length).toBeLessThan(5);
    expect(cleanName(' \u0000 ')).toBe('Pilot');
    expect(cleanName('Zoë 飛行')).toBe('Zoë 飛行');
    expect(cleanName('<b>x</b>')).toBe('<b>x</b>');
  });
});

describe('inputs', () => {
  const packet = { round: 3, first: 70_000, view: 123_456, inputs: [{ ...input(0.5), fire: true }, { ...input(-1), touch: true }] };

  test('arrive as they were predicted', () => {
    const read = readInputs(writeInputs(packet))!;
    expect(read).toMatchObject({ round: 3, first: 70_000, view: 123_456 });
    expect(read.inputs[0]).toMatchObject({ steerX: asSent(0.5), fire: true, touch: false });
    expect(read.inputs[1]).toMatchObject({ steerX: -1, touch: true });
    expect(asSent(Number.NaN)).toBe(0);
    expect(asSent(9)).toBe(1);
  });

  test('damaged ones are refused', () => {
    const good = writeInputs(packet);
    expect(readInputs(good.slice(0, -1))).toBeNull();
    expect(readInputs(new Uint8Array(0))).toBeNull();
    expect(readInputs(new Uint8Array(MAX_MESSAGE))).toBeNull();
    const flags = good.slice();
    flags[13] = 255;
    expect(readInputs(flags)).toBeNull();
    expect(readInputs(writeInputs({ ...packet, inputs: Array.from({ length: MAX_INPUTS + 1 }, () => input()) }))).toBeNull();
    const rng = createRng(4);
    for (let i = 0; i < 5000; i++) {
      const noise = Uint8Array.from({ length: Math.floor(nextRandom(rng) * 40) }, () => nextRandom(rng) * 256);
      const read = readInputs(noise);
      for (const v of read?.inputs ?? []) expect(Math.abs(v.steerX) <= 1 && Math.abs(v.steerY) <= 1).toBe(true);
    }
  });
});

describe('the queue of inputs', () => {
  const add = (q: InputQueue, first: number, count: number): void =>
    q.add({ round: 1, first, view: first, inputs: Array.from({ length: count }, (_, i) => input((first + i) / 1000)) });

  test('uses one input per tick, in order, however they arrive', () => {
    const q = new InputQueue(1);
    add(q, 4, 3);
    add(q, 1, 3);
    const used = Array.from({ length: 6 }, () => Math.round(q.next().input.steerX * 1000));
    expect(used).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('sending many more inputs never makes a plane act faster', () => {
    const q = new InputQueue(1);
    for (let i = 0; i < 10; i++) add(q, 1 + i * 100, 100);
    for (let i = 0; i < 100; i++) q.next();
    expect(q.length).toBeLessThanOrEqual(60);
    expect(q.ack).toBeLessThanOrEqual(130);
  });

  test('late inputs are dropped, and a silent player flies straight', () => {
    const q = new InputQueue(1);
    add(q, 1, 3);
    for (let i = 0; i < 40; i++) q.next();
    expect(q.next().input).toEqual(input());
    const { ack } = q;
    add(q, 1, 3);
    expect(q.length).toBe(0);
    add(q, ack + 1, 3);
    expect(q.next().input.steerX).toBeCloseTo((ack + 1) / 1000);
  });

  test('ignores inputs from another round', () => {
    const q = new InputQueue(2);
    add(q, 1, 3);
    expect(q.length).toBe(0);
  });
});

test('a snapshot survives the trip', () => {
  const room = createRoom(map, 3, Array.from({ length: 8 }, (_, i) => (i ? { name: `B${i}`, bot: 'hard' as const } : { name: 'P' })));
  const events: TimedEvent[] = [];
  let net = 0;
  let largest = 0;
  while (room.phase !== 'results') {
    stepRoom(room, []);
    net++;
    if (room.phase !== 'countdown') for (const event of room.world.events) if (event.type !== 'splash') events.push({ net, event });
    if (net % 3) continue;
    const me = room.world.fighters[0]!;
    const bytes = addOwn(writeShared(room, net, events, { stats: true, cut: false }), me.alive ? me : null, 9);
    largest = Math.max(largest, bytes.length);
    const s = readSnapshot(bytes)!;
    expect(s).toMatchObject({ net, phase: room.phase, worldTick: room.world.tick, leader: room.world.leader, cut: false });
    s.planes.forEach((p, i) => {
      const f = room.world.fighters[i]!;
      expect(p !== null).toBe(f.alive);
      if (!p) return;
      expect(Math.hypot(p.x - f.x, p.y - f.y, p.z - f.z)).toBeLessThan(0.1);
      expect(Math.abs(p.yaw - f.yaw)).toBeLessThan(0.001);
      expect(Math.abs(p.pitch - f.pitch)).toBeLessThan(0.006);
      expect(p.health).toBe(Math.ceil(f.health));
    });
    expect(s.stats!.map((x) => x.score)).toEqual(room.world.fighters.map((f) => f.score));
    expect(s.events.map((e) => [e.net, e.event.type])).toEqual(events.map((e) => [e.net, e.event.type]));
    s.events.forEach(({ event }, i) => {
      if (event.type === 'out' || event.type === 'assist' || event.type === 'pickup' || event.type === 'over') {
        expect(event).toEqual(events[i]!.event);
      }
    });
    if (s.own) expect(s.own).toMatchObject({ ack: 9, plane: { boostSpent: me.boostSpent } });
    events.length = 0;
  }
  expect(largest).toBeLessThan(700);
});

test('the pretend bad line delays and stalls, but never reorders', () => {
  const rng = createRng(2);
  const arrival = createLine({ delay: 150, jitter: 40, loss: 0.05 }, () => nextRandom(rng));
  let last = 0;
  let stalls = 0;
  for (let now = 0; now < 20_000; now += 33) {
    const at = arrival(now);
    expect(at).toBeGreaterThanOrEqual(Math.max(last, now + 75));
    if (at > now + 200) stalls++;
    last = at;
  }
  expect(stalls).toBeGreaterThan(5);
});

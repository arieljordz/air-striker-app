import { describe, expect, test } from 'vitest';
import { findTarget } from '../src/client/targeting';
import { GameRoom } from '../src/server/game-room';
import { DEFAULT_SETTINGS, type RoomInfo, type RoundInfo, type ServerMessage } from '../src/shared/protocol';
import { COMBAT, SCORE, TICK_RATE } from '../src/sim/const';
import { coralIslands } from '../src/sim/maps/coral-islands';
import { frostPeaks } from '../src/sim/maps/frost-peaks';
import type { MapData } from '../src/sim/maps/types';
import { ranking } from '../src/sim/scoring';
import type { Fighter, World } from '../src/sim/state';
import { clearView, inCloud } from '../src/sim/terrain';
import { createWorld, stepWorld } from '../src/sim/world';

/** Planes 0, 2, 4 and 6 are on team 0, the others on team 1. */
function sky(count = 8, map: MapData = coralIslands): World {
  const world = createWorld(map, 1, Array.from({ length: count }, (_, i) => ({ name: `P${i}`, team: i % 2 })));
  world.tick = 10 * TICK_RATE;
  return world;
}

const f = (world: World, id: number): Fighter => world.fighters[id]!;
const trigger = { steerX: 0, steerY: 0, fire: true, boost: false };

/** Puts one plane right in front of another, both flying the same way high over the sea. */
function lineUp(world: World, shooter: number, target: number, away = 150): void {
  world.fighters.forEach((p, i) => Object.assign(p, { x: -1200 + i * 40, y: 600, z: 1000, yaw: 0, pitch: 0 }));
  Object.assign(f(world, shooter), { x: 1300, y: 420, z: 0 });
  Object.assign(f(world, target), { x: 1300, y: 420, z: -away });
}

const shootFor = (world: World, shooter: number, seconds: number): void => {
  const inputs = world.fighters.map((_, i) => (i === shooter ? trigger : undefined));
  for (let i = 0; i < seconds * TICK_RATE; i++) stepWorld(world, inputs);
};

describe('two teams', () => {
  test('shots hurt the other team, and pass through teammates', () => {
    const friend = sky();
    lineUp(friend, 0, 2);
    shootFor(friend, 0, 1);
    expect(f(friend, 2).health).toBe(COMBAT.health);
    const enemy = sky();
    lineUp(enemy, 0, 1);
    shootFor(enemy, 0, 1);
    expect(f(enemy, 1).health).toBeLessThan(COMBAT.health);
    // A teammate in between gives no cover either
    const between = sky();
    lineUp(between, 0, 1);
    Object.assign(f(between, 2), { x: 1300, y: 420, z: -70 });
    shootFor(between, 0, 1);
    expect(f(between, 2).health).toBe(COMBAT.health);
    expect(f(between, 1).health).toBeLessThan(COMBAT.health);
  });

  test('aiming help ignores teammates', () => {
    const world = sky();
    lineUp(world, 0, 2);
    expect(findTarget(world, f(world, 0))).toBeNull();
    lineUp(world, 0, 1);
    expect(findTarget(world, f(world, 0))!.locked).toBe(true);
  });

  test('sides start apart', () => {
    const { fighters } = sky();
    const middle = (team: number): number => {
      const side = fighters.filter((p) => p.team === team);
      return side.reduce((sum, p) => sum + p.x, 0) / side.length;
    };
    expect(Math.abs(middle(0) - middle(1))).toBeGreaterThan(1000);
    expect(new Set(fighters.map((p) => `${p.x} ${p.z}`)).size).toBe(8);
  });

  test('the last team flying wins, and those already down share it', () => {
    const world = sky(4);
    f(world, 0).health = 0;
    stepWorld(world, []);
    expect(world.over).toBe(false);
    expect(f(world, 0).place).toBe(0);
    f(world, 1).health = 0;
    stepWorld(world, []);
    f(world, 3).health = 0;
    stepWorld(world, []);
    expect(world.over).toBe(true);
    expect(world.fighters.map((p) => p.place)).toEqual([1, 2, 1, 2]);
    expect(world.fighters.map((p) => p.score)).toEqual([SCORE.teamWin, 0, SCORE.teamWin, 0]);
    expect(world.events).toContainEqual({ type: 'over', winners: [0, 2] });
    expect(ranking(world).map((p) => p.team)).toEqual([0, 0, 1, 1]);
  });

  test.each([
    ['the team with more points', { score: 100 }, [2, 1]],
    ['the team with more eliminations when points are level', { eliminations: 1 }, [2, 1]],
    ['both when everything is level', {}, [1, 1]],
  ])('last planes falling together: the win goes to %s', (_, blue, places) => {
    const world = sky(4);
    for (const id of [0, 1]) Object.assign(f(world, id), { alive: false, out: true, health: 0 });
    // Earned by a plane that is already down
    Object.assign(f(world, 1), blue);
    f(world, 2).health = f(world, 3).health = 0;
    stepWorld(world, []);
    expect(world.over).toBe(true);
    expect([f(world, 0).place, f(world, 1).place]).toEqual(places);
  });
});

describe('hiding', () => {
  const cloud = frostPeaks.cloudBanks[0]!;
  const peak = frostPeaks.land[0]!;

  test('a plane in thick cloud cannot be locked on to, by players or bots', () => {
    const world = createWorld(frostPeaks, 3, [{ name: 'A' }, { name: 'B', bot: 'hard' }]);
    const [a, b] = [f(world, 0), f(world, 1)];
    Object.assign(b, { x: cloud.x, y: cloud.y, z: cloud.z - 330, yaw: Math.PI, pitch: 0 });
    Object.assign(a, { x: cloud.x, y: cloud.y, z: cloud.z, yaw: 0, pitch: 0 });
    expect(inCloud(frostPeaks, a.x, a.y, a.z)).toBe(true);
    expect(inCloud(frostPeaks, b.x, b.y, b.z)).toBe(false);
    expect(findTarget(world, b)).toBeNull();
    expect(findTarget(world, a)!.locked).toBe(true);
    for (let i = 0; i < TICK_RATE / 2; i++) stepWorld(world, []);
    expect(b.bot!.state).not.toBe('hunt');
  });

  test('peaks block the view', () => {
    const y = 200;
    const east = { x: peak.x + 500, y, z: peak.z };
    const west = { x: peak.x - 500, y, z: peak.z };
    expect(clearView(frostPeaks, east, west)).toBe(false);
    expect(clearView(frostPeaks, { ...east, y: 640 }, { ...west, y: 640 })).toBe(true);
  });
});

/** A room without any network, that remembers the latest messages each player got. */
function room(mode: 'solo' | 'teams', players: number, open = false) {
  const heard = new Map<number, Partial<{ room: RoomInfo; round: RoundInfo }>>();
  const game = new GameRoom('TEST', { ...DEFAULT_SETTINGS, mode }, () => 5, open);
  const join = (id: number): void => {
    heard.set(id, {});
    game.add({
      id,
      name: `P${id}`,
      rtt: () => 0,
      send: (message) => {
        if (typeof message !== 'string') return;
        const m = JSON.parse(message) as ServerMessage;
        if (m.t === 'room' || m.t === 'round') Object.assign(heard.get(id)!, { [m.t]: m });
      },
    });
  };
  for (let id = 1; id <= players; id++) join(id);
  const sides = (): number[] => heard.get(1)!.round!.planes.map((p) => p.team!);
  return { game, heard, join, sides };
}

describe('teams in a room', () => {
  test('friends pick their sides, up to four on each', () => {
    const { game, heard, sides } = room('teams', 6);
    const picked = (): number[] => heard.get(1)!.room!.members.map((m) => m.team);
    expect(picked()).toEqual([0, 1, 0, 1, 0, 1]);
    game.pickTeam(2, 0);
    expect(picked()).toEqual([0, 0, 0, 1, 0, 1]);
    game.pickTeam(4, 0);
    expect(picked()).toEqual([0, 0, 0, 1, 0, 1]);
    game.start();
    expect(sides()).toEqual([0, 0, 0, 1, 0, 1, 1, 1]);
    expect(heard.get(1)!.round!.planes.map((p) => p.bot)).toEqual([...Array<boolean>(6).fill(false), true, true]);
    game.pickTeam(1, 1);
    expect(picked()[0]).toBe(0);
  });

  test('a free for all has no sides', () => {
    const { game, sides } = room('solo', 2);
    game.start();
    expect(sides().every((team) => team === undefined)).toBe(true);
  });

  test('matches between strangers keep both sides level, also after people leave', () => {
    const { game, heard, sides } = room('teams', 6, true);
    game.start();
    const people = (): number => sides().filter((team, i) => team === 0 && !heard.get(1)!.round!.planes[i]!.bot).length;
    expect(people()).toBe(3);
    // Everyone else on the first player's side leaves
    game.remove(3);
    game.remove(5);
    const { round } = heard.get(1)!.round!;
    for (let i = 0; i < 400 * TICK_RATE && heard.get(1)!.round!.round === round; i++) game.step();
    expect(heard.get(1)!.round!.round).toBe(round + 1);
    expect(people()).toBe(2);
    expect(sides().filter((team) => team === 0)).toHaveLength(4);
  });
});

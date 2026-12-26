import { expect, test } from 'vitest';
import { huntersOf } from '../src/sim/bots';
import { BOT, COMBAT, FLIGHT, TICK_RATE } from '../src/sim/const';
import { coralIslands as map } from '../src/sim/maps/coral-islands';
import type { BotSkill, World } from '../src/sim/state';
import { createWorld, planesLeft, stepWorld } from '../src/sim/world';

const bots = (skills: BotSkill[], seed: number): World =>
  createWorld(map, seed, skills.map((bot, i) => ({ name: `Bot ${i}`, bot })));

const all = (skill: BotSkill): BotSkill[] => Array<BotSkill>(8).fill(skill);

test('bots obey the hunting limit and get no unfair advantage', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const world = bots(all('hard'), seed);
    let mostHunters = 0;
    let topSpeed = 0;
    let topHealth = 0;
    let topDamage = 0;
    for (let i = 0; i < 60 * TICK_RATE; i++) {
      stepWorld(world, []);
      for (const f of world.fighters) {
        mostHunters = Math.max(mostHunters, huntersOf(world, f.id));
        topSpeed = Math.max(topSpeed, f.speed);
        topHealth = Math.max(topHealth, f.health);
      }
      for (const b of world.bullets) if (b.live) topDamage = Math.max(topDamage, b.damage);
    }
    expect(mostHunters).toBeLessThanOrEqual(BOT.maxHunters);
    expect(topSpeed).toBeLessThanOrEqual(FLIGHT.boostSpeed);
    expect(topHealth).toBeLessThanOrEqual(COMBAT.health);
    expect(topDamage).toBeLessThanOrEqual(COMBAT.damage * 2);
  }
});

test('bots rarely crash, and do shoot each other down', () => {
  let crashes = 0;
  let shotDown = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const world = bots(all('normal'), seed);
    for (let i = 0; i < 120 * TICK_RATE && planesLeft(world) > 1; i++) {
      stepWorld(world, []);
      for (const e of world.events) if (e.type === 'out') e.cause === 'crash' ? crashes++ : shotDown++;
    }
  }
  expect(shotDown).toBeGreaterThan(40);
  expect(crashes).toBeLessThan(shotDown * 0.1);
});

test('higher skill wins more', () => {
  const score = { easy: 0, hard: 0 };
  for (let seed = 1; seed <= 10; seed++) {
    const mix = Array.from({ length: 8 }, (_, i): BotSkill => ((i + seed) % 2 ? 'easy' : 'hard'));
    const world = bots(mix, seed);
    for (let i = 0; i < 120 * TICK_RATE && planesLeft(world) > 1; i++) stepWorld(world, []);
    world.fighters.forEach((f, i) => (score[mix[i] as 'easy' | 'hard'] += f.eliminations));
  }
  expect(score.hard).toBeGreaterThan(score.easy * 1.5);
});

test('the same seed plays out the same fight', () => {
  const play = (seed: number): unknown => {
    const world = bots(all('normal'), seed);
    for (let i = 0; i < 40 * TICK_RATE; i++) stepWorld(world, []);
    return world.fighters;
  };
  expect(play(3)).toEqual(play(3));
  expect(play(3)).not.toEqual(play(4));
});

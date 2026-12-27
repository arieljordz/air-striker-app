import { angleOff, createLead, createMotion, leadShot, motionOf, steerTowards } from './aim';
import { BOT, BOT_SKILL, COMBAT, DT, FLIGHT, TICK_RATE } from './const';
import { idleInput, type PlaneInput } from './flight';
import type { MapData } from './maps/types';
import { clamp, wrapAngle } from './math';
import { nextRandom, randomRange } from './rng';
import { NOBODY, type BotBrain, type BotSkill, type Fighter, type World } from './state';
import { pickupReady } from './storm';
import { clearView, hitsObstacle, inCloud, isAboveLand, surfaceHeight } from './terrain';

const me = createMotion();
const them = createMotion();
const lead = createLead();
const heading = { yaw: 0, pitch: 0 };

export function createBrain(skill: BotSkill, world: World): BotBrain {
  return {
    skill,
    state: 'roam',
    stateTime: 0,
    // Spread out, so bots do not all decide on the same tick
    think: nextRandom(world.rng) * BOT_SKILL[skill].reaction,
    target: NOBODY,
    seen: createMotion(),
    seenAge: 0,
    sees: false,
    aimYaw: 0,
    aimPitch: 0,
    goal: { x: 0, y: 200, z: 0 },
    escape: { yaw: 0, pitch: 0 },
    input: idleInput(),
  };
}

/** Produces the same kind of input a player would. Nothing else about the plane is changed. */
export function thinkBot(world: World, f: Fighter, brain: BotBrain): PlaneInput {
  const skill = BOT_SKILL[brain.skill];
  const { input } = brain;
  brain.stateTime -= DT;
  brain.seenAge += DT;
  brain.think -= DT;
  if (brain.think <= 0) {
    decide(world, f, brain);
    brain.think = skill.reaction * randomRange(world.rng, 0.8, 1.2);
  }

  input.fire = false;
  input.boost = false;
  if (brain.state === 'hunt') {
    motionOf(f, me);
    const { seen, seenAge } = brain;
    Object.assign(them, seen);
    them.x += seen.vx * seenAge;
    them.y += seen.vy * seenAge;
    them.z += seen.vz * seenAge;
    leadShot(me, them, lead);
    heading.yaw = lead.yaw + brain.aimYaw;
    heading.pitch = lead.pitch + brain.aimPitch;
    const distance = Math.hypot(them.x - f.x, them.y - f.y, them.z - f.z);
    input.fire = brain.sees && distance < skill.fireRange && lead.time < COMBAT.bulletLife && angleOff(f, heading) < BOT.fireCone;
    input.boost = distance > BOT.boostBeyond && f.boost > 0.3 && angleOff(f, heading) < 0.4;
  } else if (brain.state === 'break') {
    heading.yaw = brain.escape.yaw;
    heading.pitch = brain.escape.pitch;
    input.boost = true;
  } else {
    const { goal } = brain;
    heading.yaw = Math.atan2(goal.x - f.x, f.z - goal.z);
    heading.pitch = Math.atan2(goal.y - f.y, Math.hypot(goal.x - f.x, goal.z - f.z));
  }

  let turn: number = skill.turn;
  const { storm } = world;
  if (Math.hypot(f.x, f.z) > world.map.radius - BOT.edgeMargin) {
    heading.yaw = Math.atan2(-f.x, f.z);
    input.boost = false;
  }
  if (storm.active) {
    const margin = Math.min(BOT.stormMargin, storm.radius * BOT.stormMarginShare);
    const out = Math.hypot(f.x - storm.x, f.z - storm.z) - storm.radius;
    if (out > -margin) heading.yaw = Math.atan2(storm.x - f.x, f.z - storm.z);
    if (out > 0) input.boost = true;
  }
  if (avoidGround(world.map, f)) {
    // Staying alive is not a matter of skill
    turn = 1;
    input.boost = false;
  }
  heading.pitch = clamp(heading.pitch, -0.9, 0.9);
  const steer = steerTowards(heading, f);
  input.steerX = clamp(steer.x, -turn, turn);
  input.steerY = clamp(steer.y, -turn, turn);
  return input;
}

function decide(world: World, f: Fighter, brain: BotBrain): void {
  const { rng } = world;
  const beingHit = f.lastHitBy !== NOBODY && world.tick - f.lastHitTick < TICK_RATE;

  if (brain.state === 'break' && brain.stateTime <= 0) roam(world, f, brain);

  if (brain.state === 'hunt') {
    const target = world.fighters[brain.target];
    if (!target?.alive) {
      roam(world, f, brain);
    } else {
      const distance = Math.hypot(target.x - f.x, target.y - f.y, target.z - f.z);
      brain.sees = visible(world, f, target);
      const hurt = beingHit && (f.health < BOT.badlyHurt || nextRandom(rng) < BOT.dodgeChance);
      if (distance < BOT.tooClose || hurt || brain.stateTime <= 0) breakAway(world, f, brain);
      else if (brain.sees) look(world, target, brain);
      else if (brain.seenAge > BOT.memory) roam(world, f, brain);
    }
  }

  if (brain.state === 'roam') {
    if (beingHit && nextRandom(rng) < BOT.dodgeChance) {
      breakAway(world, f, brain);
      return;
    }
    const target = chooseTarget(world, f);
    if (target) {
      brain.state = 'hunt';
      brain.target = target.id;
      brain.sees = true;
      brain.stateTime = randomRange(rng, BOT.huntSeconds[0], BOT.huntSeconds[1]);
      look(world, target, brain);
      return;
    }
    const { goal } = brain;
    if (brain.stateTime <= 0 || Math.hypot(goal.x - f.x, goal.y - f.y, goal.z - f.z) < 40) roam(world, f, brain);
  }
}

/** Clouds, land and buildings hide planes from bots, as they do from players. */
const visible = (world: World, f: Fighter, other: Fighter): boolean =>
  !inCloud(world.map, other.x, other.y, other.z) && clearView(world.map, f, other);

/** Notes where the target is now, with a fresh aiming mistake. */
function look(world: World, target: Fighter, brain: BotBrain): void {
  const { aimError } = BOT_SKILL[brain.skill];
  motionOf(target, brain.seen);
  brain.seenAge = 0;
  brain.aimYaw = (nextRandom(world.rng) - nextRandom(world.rng)) * aimError;
  brain.aimPitch = (nextRandom(world.rng) - nextRandom(world.rng)) * aimError;
}

/** The nearest plane that is not already hunted by enough bots. Being ahead counts as nearer. */
function chooseTarget(world: World, f: Fighter): Fighter | null {
  const wounded = f.health < BOT.seekRepairBelow;
  let best: Fighter | null = null;
  let bestScore: number = wounded ? BOT.sight * 0.35 : BOT.sight;
  for (const other of world.fighters) {
    if (other.team === f.team || !other.alive || huntersOf(world, other.id) >= BOT.maxHunters) continue;
    const distance = Math.hypot(other.x - f.x, other.y - f.y, other.z - f.z);
    const turnNeeded = Math.abs(wrapAngle(Math.atan2(other.x - f.x, f.z - other.z) - f.yaw));
    const score = distance * (0.7 + turnNeeded * 0.25);
    if (score < bestScore && visible(world, f, other)) {
      bestScore = score;
      best = other;
    }
  }
  return best;
}

export function huntersOf(world: World, id: number): number {
  let n = 0;
  for (const f of world.fighters) if (f.alive && f.bot?.state === 'hunt' && f.bot.target === id) n++;
  return n;
}

function breakAway(world: World, f: Fighter, brain: BotBrain): void {
  const { rng } = world;
  brain.state = 'break';
  brain.target = NOBODY;
  brain.stateTime = randomRange(rng, BOT.breakSeconds[0], BOT.breakSeconds[1]);
  const cover = coverFor(world, f);
  if (cover) {
    // Dives in and out of sight. The way there is found like any other way
    brain.stateTime = randomRange(rng, BOT.coverSeconds[0], BOT.coverSeconds[1]);
    brain.escape.yaw = Math.atan2(cover.x - f.x, f.z - cover.z);
    brain.escape.pitch = Math.atan2(cover.y - f.y, Math.hypot(cover.x - f.x, cover.z - f.z));
    return;
  }
  const side = nextRandom(rng) < 0.5 ? -1 : 1;
  brain.escape.yaw = wrapAngle(f.yaw + side * randomRange(rng, 0.7, 2));
  brain.escape.pitch = randomRange(rng, -0.35, 0.55);
}

/** A low spot nearby that can be flown to directly, or null when the bot stays in the open. */
function coverFor(world: World, f: Fighter): { x: number; y: number; z: number } | null {
  const { map, rng } = world;
  if (!map.cover.length || nextRandom(rng) > BOT.coverChance) return null;
  const near = map.cover.filter((c) => {
    const away = Math.hypot(c.x - f.x, c.z - f.z);
    const turn = Math.abs(wrapAngle(Math.atan2(c.x - f.x, f.z - c.z) - f.yaw));
    return away > 150 && away < BOT.coverWithin && turn < 2 && isSafe(world, c.x, c.z) && clearView(map, f, c);
  });
  return near[Math.floor(nextRandom(rng) * near.length)] ?? null;
}

/** Picks somewhere to go: a repair when hurt, the nearest enemy when the sky is empty, or a random spot. */
function roam(world: World, f: Fighter, brain: BotBrain): void {
  const { map, rng } = world;
  const { goal } = brain;
  brain.state = 'roam';
  brain.target = NOBODY;
  brain.stateTime = randomRange(rng, 6, 12);

  const choice = nextRandom(rng);
  let nearest = Infinity;
  if (f.health < BOT.seekRepairBelow || choice < 0.25) {
    map.pickups.forEach((spot, i) => {
      if (!pickupReady(world, i) || !isSafe(world, spot.x, spot.z) || (f.health < BOT.seekRepairBelow && spot.kind !== 'repair')) return;
      const distance = Math.hypot(spot.x - f.x, spot.y - f.y, spot.z - f.z);
      if (distance < nearest) {
        nearest = distance;
        goal.x = spot.x;
        goal.y = spot.y;
        goal.z = spot.z;
      }
    });
    if (nearest < Infinity) return;
  }
  if (choice < 0.75) {
    for (const other of world.fighters) {
      if (other.team === f.team || !other.alive || inCloud(map, other.x, other.y, other.z)) continue;
      const distance = Math.hypot(other.x - f.x, other.z - f.z);
      if (distance >= nearest) continue;
      nearest = distance;
      goal.x = other.x;
      goal.y = other.y;
      goal.z = other.z;
    }
    if (nearest < Infinity) return;
  }
  const cover = coverFor(world, f);
  if (cover) {
    Object.assign(goal, cover);
    return;
  }
  const angle = randomRange(rng, 0, Math.PI * 2);
  const { storm } = world;
  const away = Math.sqrt(nextRandom(rng)) * storm.radius * 0.7;
  goal.x = storm.x + Math.cos(angle) * away;
  goal.z = storm.z + Math.sin(angle) * away;
  goal.y = surfaceHeight(map, goal.x, goal.z) + randomRange(rng, 60, 260);
}

const isSafe = (world: World, x: number, z: number): boolean =>
  Math.hypot(x - world.storm.x, z - world.storm.z) < world.storm.radius * 0.85;

/**
 * Seconds until this way meets land or an obstacle, or Infinity when it is clear.
 * Follows the curve the plane really flies while it turns and climbs towards that direction.
 */
function blockedIn(map: MapData, f: Fighter, yaw: number, pitch: number): number {
  const turn = wrapAngle(yaw - f.yaw);
  let { x, y, z } = f;
  let before = 0;
  for (const t of BOT.lookahead) {
    // The direction halfway through this step, a moment behind the stick
    const turning = Math.max(0, (before + t) / 2 - BOT.stickDelay);
    const facing = f.yaw + clamp(turn, -FLIGHT.turnRate * turning, FLIGHT.turnRate * turning);
    const climb = f.pitch + clamp(pitch - f.pitch, -FLIGHT.climbRate * turning, FLIGHT.climbRate * turning);
    const reach = f.speed * (t - before);
    x += Math.sin(facing) * Math.cos(climb) * reach;
    y += Math.sin(climb) * reach;
    z -= Math.cos(facing) * Math.cos(climb) * reach;
    before = t;
    if (hitsObstacle(map, x, y, z, BOT.obstacleMargin)) return t;
    if (isAboveLand(map, x, y - BOT.groundMargin, z)) continue;
    if (y - surfaceHeight(map, x, z) < BOT.groundMargin) return t;
    // Walls beside the way count too
    const [sideX, sideZ] = [Math.cos(facing) * BOT.sideMargin, Math.sin(facing) * BOT.sideMargin];
    if (y < surfaceHeight(map, x + sideX, z + sideZ) || y < surfaceHeight(map, x - sideX, z - sideZ)) return t;
  }
  return Infinity;
}

const blocked = (map: MapData, f: Fighter, yaw: number, pitch: number): boolean => blockedIn(map, f, yaw, pitch) < Infinity;

/** Ways out, as turn and climb, from the smallest change to the largest. */
const WAYS_OUT: readonly (readonly [number, number])[] = [
  [0, 0.35],
  [0.45, 0.2],
  [-0.45, 0.2],
  [0, 0.8],
  [0.9, 0.3],
  [-0.9, 0.3],
  [1.5, 0.4],
  [-1.5, 0.4],
  [1.2, 0.9],
  [-1.2, 0.9],
];

/** Between canyon walls, turning along with them comes before climbing out. */
const WAYS_ALONG: readonly (readonly [number, number])[] = [
  [0.35, 0],
  [-0.35, 0],
  [0.7, 0.05],
  [-0.7, 0.05],
  [1.1, 0.1],
  [-1.1, 0.1],
];

/** Changes `heading` when the way ahead, or the way the bot wants to go, is not clear. */
function avoidGround(map: MapData, f: Fighter): boolean {
  const left = blockedIn(map, f, f.yaw, f.pitch);
  if (left === Infinity) {
    // Only look a short turn ahead: the plane cannot face the far side at once
    const soon = f.yaw + clamp(wrapAngle(heading.yaw - f.yaw), -0.6, 0.6);
    const climb = f.pitch + clamp(heading.pitch - f.pitch, -0.5, 0.5);
    if (!blocked(map, f, soon, climb)) return false;
    if (!blocked(map, f, soon, Math.max(0, f.pitch))) {
      heading.pitch = Math.max(0, f.pitch);
      return false;
    }
    heading.yaw = f.yaw;
    heading.pitch = f.pitch;
    return true;
  }
  const sunk = map.ground !== undefined && f.y < map.ground.height && left >= BOT.turnTime;
  // The first clear way, or else the one that stays clear the longest
  let longest = 0;
  for (const [turn, climb] of sunk ? [...WAYS_ALONG, ...WAYS_OUT] : WAYS_OUT) {
    const clear = blockedIn(map, f, f.yaw + turn, climb);
    if (clear <= longest) continue;
    longest = clear;
    heading.yaw = f.yaw + turn;
    heading.pitch = climb;
    if (clear === Infinity) break;
  }
  return true;
}

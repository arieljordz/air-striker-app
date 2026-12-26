import { angleOff, createLead, createMotion, leadShot, motionOf, steerTowards } from './aim';
import { BOT, BOT_SKILL, COMBAT, DT, TICK_RATE } from './const';
import { idleInput, type PlaneInput } from './flight';
import type { MapData } from './maps/types';
import { clamp, wrapAngle } from './math';
import { nextRandom, randomRange } from './rng';
import { NOBODY, type BotBrain, type BotSkill, type Fighter, type World } from './state';
import { pickupReady } from './storm';
import { hitsObstacle, isAboveLand, surfaceHeight } from './terrain';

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
    input.fire = distance < skill.fireRange && lead.time < COMBAT.bulletLife && angleOff(f, heading) < BOT.fireCone;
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
      const hurt = beingHit && (f.health < BOT.badlyHurt || nextRandom(rng) < BOT.dodgeChance);
      if (distance < BOT.tooClose || hurt || brain.stateTime <= 0) breakAway(world, f, brain);
      else look(world, target, brain);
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
      brain.stateTime = randomRange(rng, BOT.huntSeconds[0], BOT.huntSeconds[1]);
      look(world, target, brain);
      return;
    }
    const { goal } = brain;
    if (brain.stateTime <= 0 || Math.hypot(goal.x - f.x, goal.y - f.y, goal.z - f.z) < 40) roam(world, f, brain);
  }
}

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
    if (other.id === f.id || !other.alive || huntersOf(world, other.id) >= BOT.maxHunters) continue;
    const distance = Math.hypot(other.x - f.x, other.y - f.y, other.z - f.z);
    const turnNeeded = Math.abs(wrapAngle(Math.atan2(other.x - f.x, f.z - other.z) - f.yaw));
    const score = distance * (0.7 + turnNeeded * 0.25);
    if (score < bestScore) {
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
  const side = nextRandom(rng) < 0.5 ? -1 : 1;
  brain.escape.yaw = wrapAngle(f.yaw + side * randomRange(rng, 0.7, 2));
  brain.escape.pitch = randomRange(rng, -0.35, 0.55);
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
      if (other.id === f.id || !other.alive) continue;
      const distance = Math.hypot(other.x - f.x, other.z - f.z);
      if (distance >= nearest) continue;
      nearest = distance;
      goal.x = other.x;
      goal.y = other.y;
      goal.z = other.z;
    }
    if (nearest < Infinity) return;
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

function blocked(map: MapData, f: Fighter, yaw: number, pitch: number): boolean {
  const flat = Math.cos(pitch) * f.speed;
  for (const t of BOT.lookahead) {
    const x = f.x + Math.sin(yaw) * flat * t;
    const y = f.y + Math.sin(pitch) * f.speed * t;
    const z = f.z - Math.cos(yaw) * flat * t;
    if (hitsObstacle(map, x, y, z, BOT.obstacleMargin)) return true;
    if (isAboveLand(map, x, y - BOT.groundMargin, z)) continue;
    if (y - surfaceHeight(map, x, z) < BOT.groundMargin) return true;
  }
  return false;
}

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
];

/** Changes `heading` when the way ahead, or the way the bot wants to go, is not clear. */
function avoidGround(map: MapData, f: Fighter): boolean {
  if (!blocked(map, f, f.yaw, f.pitch)) {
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
  for (const [turn, climb] of WAYS_OUT) {
    if (blocked(map, f, f.yaw + turn, climb)) continue;
    heading.yaw = f.yaw + turn;
    heading.pitch = climb;
    return true;
  }
  heading.yaw = f.yaw + 1.2;
  heading.pitch = 0.9;
  return true;
}

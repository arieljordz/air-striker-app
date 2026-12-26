import { BOOST, BOUNDS, DT, FLIGHT, GROUND, PLANE_RADIUS } from './const';
import type { MapData, SpawnPoint } from './maps/types';
import { clamp, clamp01, damp, lerp, wrapAngle } from './math';
import { hitsObstacle, isAboveLand, surfaceHeight, surfaceSlope } from './terrain';

/** What a player or a bot asks for. Steering is -1 to 1: right and climb are positive. */
export interface PlaneInput {
  steerX: number;
  steerY: number;
  fire: boolean;
  boost: boolean;
}

export const idleInput = (): PlaneInput => ({ steerX: 0, steerY: 0, fire: false, boost: false });

/**
 * Yaw 0 faces -Z and grows to the right. Pitch is positive when climbing.
 * Roll is positive when banking right, and only affects how the plane looks.
 */
export interface Plane {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  yawRate: number;
  pitchRate: number;
  speed: number;
  /** Boost left, 0 to 1. */
  boost: number;
  boosting: boolean;
  /** Set when boost runs out, until the button is released. */
  boostSpent: boolean;
  alive: boolean;
  outOfBounds: boolean;
}

export function createPlane(spawn: SpawnPoint): Plane {
  return {
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    yaw: spawn.yaw,
    pitch: 0,
    roll: 0,
    yawRate: 0,
    pitchRate: 0,
    speed: FLIGHT.normalSpeed,
    boost: 1,
    boosting: false,
    boostSpent: false,
    alive: true,
    outOfBounds: false,
  };
}

const steerValue = (v: number): number => (Number.isFinite(v) ? clamp(v, -1, 1) : 0);

/** Moves one plane by one tick. Players and bots both use this. */
export function stepPlane(p: Plane, input: PlaneInput, map: MapData): void {
  if (!p.alive) return;
  updateBoost(p, input.boost);

  let steerX = steerValue(input.steerX);
  let steerY = steerValue(input.steerY);

  const fromCentre = Math.hypot(p.x, p.z);
  p.outOfBounds = fromCentre > map.radius;
  if (p.outOfBounds) {
    const control = clamp01((fromCentre - map.radius) / BOUNDS.edgeBlend);
    const turnBack = wrapAngle(Math.atan2(-p.x, p.z) - p.yaw);
    steerX = lerp(steerX, clamp(turnBack * 2, -1, 1), control);
  }

  // Looks ahead, so a fast climb starts to level out before it reaches the ceiling
  const soonHeight = p.y + Math.max(0, Math.sin(p.pitch)) * p.speed * BOUNDS.ceilingLookahead;
  if (soonHeight > map.ceiling) {
    const control = clamp01((soonHeight - map.ceiling) / BOUNDS.ceilingBlend);
    steerY = lerp(steerY, clamp((BOUNDS.ceilingPitch - p.pitch) * 3, -1, 1), control);
  }

  steerY = lerp(steerY, GROUND.pullUpStrength, pullUpUrgency(p, map));
  turn(p, steerX, steerY);

  const level = Math.cos(p.pitch) * p.speed * DT;
  p.x += Math.sin(p.yaw) * level;
  p.z -= Math.cos(p.yaw) * level;
  p.y += Math.sin(p.pitch) * p.speed * DT;

  meetGround(p, map);
  if (hitsObstacle(map, p.x, p.y, p.z, PLANE_RADIUS)) p.alive = false;
}

function updateBoost(p: Plane, wanted: boolean): void {
  if (!wanted) p.boostSpent = false;
  p.boosting = wanted && !p.boostSpent && p.boost > 0;
  if (p.boosting) {
    p.boost -= DT / BOOST.drainSeconds;
    if (p.boost <= 0) {
      p.boost = 0;
      p.boostSpent = true;
    }
  } else {
    p.boost = Math.min(1, p.boost + DT / BOOST.refillSeconds);
  }
  const target = p.boosting ? FLIGHT.boostSpeed : FLIGHT.normalSpeed;
  p.speed += (target - p.speed) * damp(FLIGHT.speedResponse, DT);
}

function turn(p: Plane, steerX: number, steerY: number): void {
  const agility = p.boosting ? FLIGHT.boostTurnFactor : 1;
  const follow = damp(FLIGHT.steerResponse, DT);
  p.yawRate += (steerX * FLIGHT.turnRate * agility - p.yawRate) * follow;
  p.pitchRate += (steerY * FLIGHT.climbRate * agility - p.pitchRate) * follow;

  p.yaw = wrapAngle(p.yaw + p.yawRate * DT);
  p.pitch += p.pitchRate * DT;
  p.pitch -= p.pitch * FLIGHT.levelRate * clamp01(1 - Math.abs(steerY)) * DT;
  if (Math.abs(p.pitch) > FLIGHT.maxPitch) {
    p.pitch = Math.sign(p.pitch) * FLIGHT.maxPitch;
    p.pitchRate = 0;
  }
  p.roll += (steerX * FLIGHT.maxBank - p.roll) * damp(FLIGHT.bankResponse, DT);
}

/** 0 when clear, 1 when the plane must climb now. Rock faces are ignored on purpose. */
function pullUpUrgency(p: Plane, map: MapData): number {
  const longest = GROUND.pullUpLookahead[GROUND.pullUpLookahead.length - 1]!;
  const forward = Math.cos(p.pitch) * p.speed;
  const climb = Math.sin(p.pitch) * p.speed;
  let urgency = 0;
  for (const t of GROUND.pullUpLookahead) {
    const x = p.x + Math.sin(p.yaw) * forward * t;
    const z = p.z - Math.cos(p.yaw) * forward * t;
    const y = p.y + climb * t;
    if (isAboveLand(map, x, y - GROUND.pullUpClearance, z)) continue;
    const clearance = y - surfaceHeight(map, x, z);
    if (clearance >= GROUND.pullUpClearance) continue;
    if (surfaceSlope(map, x, z) > GROUND.steepSlope) break;
    const nearness = lerp(1, 0.6, t / longest);
    urgency = Math.max(urgency, clamp01((GROUND.pullUpClearance - clearance) / GROUND.pullUpClearance) * nearness);
  }
  return urgency;
}

function meetGround(p: Plane, map: MapData): void {
  if (isAboveLand(map, p.x, p.y - GROUND.minClearance, p.z)) return;
  const ground = surfaceHeight(map, p.x, p.z);
  const clearance = p.y - ground;
  if (clearance >= GROUND.minClearance) return;
  if (surfaceSlope(map, p.x, p.z) > GROUND.steepSlope) {
    if (clearance < GROUND.crashClearance) p.alive = false;
    return;
  }
  p.y = ground + GROUND.minClearance;
  if (p.pitch < 0) {
    p.pitch = lerp(p.pitch, 0, 0.25);
    p.pitchRate = Math.max(0, p.pitchRate);
  }
}

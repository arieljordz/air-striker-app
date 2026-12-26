/** Every balance number lives here. Units: metres, seconds, radians. */

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

const DEG = Math.PI / 180;

export const FLIGHT = {
  normalSpeed: 95,
  boostSpeed: 160,
  /** How quickly speed approaches its target, per second. */
  speedResponse: 2.2,

  turnRate: 1.25,
  climbRate: 1.05,
  /** Turning is a little wider while boosting. */
  boostTurnFactor: 0.8,
  /** How quickly turning follows the stick, per second. */
  steerResponse: 6,
  maxPitch: 65 * DEG,
  /** How quickly the plane levels out when the stick is released, per second. */
  levelRate: 0.45,
  maxBank: 62 * DEG,
  bankResponse: 5,
} as const;

export const BOOST = {
  drainSeconds: 3,
  refillSeconds: 8,
} as const;

export const GROUND = {
  /** Planes never sink closer than this to water or gentle ground. */
  minClearance: 8,
  /** The automatic pull-up aims to stay above this. */
  pullUpClearance: 14,
  pullUpLookahead: [0.2, 0.5, 0.85, 1.2],
  /** The automatic pull-up may climb harder than the player can. */
  pullUpStrength: 1.7,
  /** Ground steeper than this destroys a plane instead of lifting it. */
  steepSlope: Math.tan(35 * DEG),
  /** Distance from the plane's centre at which rock counts as hit. */
  crashClearance: 2.5,
  slopeSample: 3,
} as const;

export const BOUNDS = {
  /** Distance past the edge over which "Turn back" takes full control. */
  edgeBlend: 120,
  ceilingBlend: 60,
  ceilingLookahead: 0.8,
  ceilingPitch: -20 * DEG,
} as const;

export const PLANE_RADIUS = 2.5;

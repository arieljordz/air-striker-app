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

export const COMBAT = {
  health: 100,
  shotsPerSecond: 11,
  damage: 10,
  bulletSpeed: 430,
  bulletLife: 1.5,
  /** Room for every plane firing without a pause. */
  maxBullets: 160,
  /** Bullets passing this close to a plane's centre hit it. */
  hitRadius: 5,
  gunSpacing: 2.2,
  gunForward: 3,
  overheatSeconds: 3,
  overheatLock: 1.5,
  /** Time for a hot gun to cool fully while not firing. */
  coolSeconds: 1.6,
  aimAssist: 4 * DEG,
  aimAssistTouch: 6 * DEG,
  /** A crash this soon after being hit counts for the shooter. */
  crashCreditSeconds: 6,
} as const;

export const PICKUPS = {
  reach: 16,
  returnSeconds: 30,
  repair: 40,
  doubleDamageSeconds: 8,
} as const;

/** Skill changes only reactions, aim and turning. Bots never get extra health, speed or damage. */
export const BOT_SKILL = {
  easy: { reaction: 0.75, aimError: 0.085, turn: 0.62, fireRange: 380 },
  normal: { reaction: 0.45, aimError: 0.05, turn: 0.8, fireRange: 460 },
  hard: { reaction: 0.22, aimError: 0.022, turn: 1, fireRange: 540 },
} as const;

export const BOT = {
  maxHunters: 3,
  sight: 1000,
  tooClose: 75,
  badlyHurt: 35,
  seekRepairBelow: 60,
  huntSeconds: [8, 14],
  breakSeconds: [1.8, 3.2],
  coverSeconds: [3, 6],
  /** Chance per decision to break away while being hit. */
  dodgeChance: 0.35,
  /** Chance to head for cover when breaking away or with nobody in sight, and how far it may be. */
  coverChance: 0.7,
  coverWithin: 900,
  /** Seconds a bot keeps chasing a plane it can no longer see. */
  memory: 2.5,
  fireCone: 0.055,
  boostBeyond: 480,
  lookahead: [0.25, 0.5, 0.8, 1.1, 1.5, 2.1],
  /** Seconds before a plane answers the stick, when working out where a turn leads. */
  stickDelay: 0.15,
  /** With less time than this before a canyon wall, a bot climbs instead of turning along it. */
  turnTime: 1.5,
  groundMargin: 20,
  sideMargin: 16,
  obstacleMargin: 13,
  edgeMargin: 160,
  /** Distance kept from the storm wall, as a share of the safe radius when that is smaller. */
  stormMargin: 140,
  stormMarginShare: 0.3,
} as const;

export const ROUND = {
  countdownSeconds: 5,
  gunLockSeconds: 3,
  resultsSeconds: 12,
} as const;

/** Times are seconds from the start of the round. */
export const STORM = {
  startAt: 90,
  closedAt: 240,
  finalAt: 270,
  /** The first wall stands this far outside the arena edge. */
  startMargin: 60,
  endRadius: 300,
  /** Health lost per second outside the safe area, when the storm starts and once it has closed. */
  damageStart: 5,
  damageEnd: 15,
  /** At the end everyone loses health: this much per second, growing by this much each second. */
  finalLoss: 1,
  finalLossGrowth: 0.2,
  warnBefore: 10,
} as const;

/** Storm speeds a private room can choose. The normal one is used everywhere else. */
export const STORM_PACE = {
  slow: { startAt: 120, closedAt: 250, finalAt: 270 },
  normal: { startAt: STORM.startAt, closedAt: STORM.closedAt, finalAt: STORM.finalAt },
  fast: { startAt: 45, closedAt: 140, finalAt: 170 },
} as const;
export type StormPace = keyof typeof STORM_PACE;
export const stormTimes = (pace: StormPace): (typeof STORM_PACE)[StormPace] => STORM_PACE[pace];

export const LAG = {
  /** Shots are judged by what the shooter saw, but never further back than 200 ms. */
  maxTicks: 12,
} as const;

export const PICKUP_KINDS = ['repair', 'boost', 'double'] as const;

export const SCORE = {
  elimination: 100,
  maxMultiplier: 5,
  assist: 40,
  assistDamage: 30,
  assistSeconds: 8,
  leaderBonus: 50,
  places: [500, 250, 100],
  teamWin: 300,
} as const;

/** The most planes in one of the two teams. */
export const TEAM_SIZE = 4;

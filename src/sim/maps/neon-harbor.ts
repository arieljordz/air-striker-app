import { createRng, nextRandom, randomRange } from '../rng';
import { block, pillar, toCut } from './build';
import { ringSpawns } from './spawns';
import type { Cut, MapData, Obstacle } from './types';

const RADIUS = 1450;
const STREET = 5;
/** From one street to the next. */
const BLOCK = 142;
const PINK = 0xff4fa0;
const CYAN = 0x35e0ff;
const AMBER = 0xffb63d;
const VIOLET = 0xa06bff;
const NEON = [PINK, CYAN, AMBER, VIOLET];
const WALLS = [0x2b3560, 0x352f5e, 0x24405f, 0x3d3557];

const cuts: Cut[] = [
  // The harbour, open to the south
  { path: [[60, 2300], [60, 860]], width: 860, bank: 40, floor: -8, wobble: 0 },
  // The river
  { path: [[60, 860], [-140, 260], [110, -330], [-60, -900], [-90, -2300]], width: 190, bank: 40, floor: -8, wobble: 0 },
  // A canal to the east
  { path: [[20, -120], [560, -60], [1000, 160], [2300, 240]], width: 110, bank: 40, floor: -8, wobble: 0 },
];

/** Open squares, where the storm can close in. */
const PLAZAS = [
  { x: 640, z: -640, radius: 235 },
  { x: -720, z: -120, radius: 235 },
  { x: 760, z: 520, radius: 210 },
];
/** Towers are tallest around these spots. */
const CENTRES = [
  { x: 390, z: -330 },
  { x: -430, z: -560 },
  { x: -470, z: 380 },
];

/** City blocks on a grid, with streets wide enough to fly along. */
function city(): Obstacle[] {
  const rng = createRng(77);
  const made: Obstacle[] = [];
  for (let row = -10; row <= 10; row++) {
    for (let column = -10; column <= 10; column++) {
      const x = Math.round(column * BLOCK + randomRange(rng, -10, 10));
      const z = Math.round(row * BLOCK + randomRange(rng, -10, 10));
      const [chance, tall, size, style] = [nextRandom(rng), nextRandom(rng), nextRandom(rng), nextRandom(rng)];
      if (Math.hypot(x, z) > RADIUS || toCut(cuts, x, z) < 78) continue;
      if (PLAZAS.some((p) => Math.hypot(p.x - x, p.z - z) < p.radius)) continue;
      const centre = Math.min(...CENTRES.map((c) => Math.hypot(c.x - x, c.z - z)));
      const downtown = Math.max(0, 1 - centre / 430);
      if (chance > 0.8 + downtown * 0.2) continue;

      const height = Math.round(28 + tall * 62 + downtown * (90 + tall * 120));
      const width = Math.round(48 + size * 22);
      const wall = { colour: WALLS[Math.floor(style * WALLS.length)]!, finish: 'lit' } as const;
      const neon = { colour: NEON[Math.floor(chance * 40) % NEON.length]!, finish: 'glow' } as const;
      const roof = STREET - 4 + height;
      if (height > 110 && style > 0.72) {
        made.push(pillar(x, z, STREET - 4, width / 2, height, wall), pillar(x, z, roof - 9, width / 2 + 1.5, 6, neon));
        continue;
      }
      made.push(block(x, z, STREET - 4, width, height, width, 0, wall));
      if (height > 120) made.push(block(x, z, roof, width * 0.62, height * 0.26, width * 0.62, 0, wall));
      if (height > 120 || tall > 0.66) made.push(block(x, z, roof - 8, width + 3, 6, width + 3, 0, neon));
    }
  }
  return made;
}

/** A bridge high enough to fly under. `yaw` turns the roadway. */
function bridge(x: number, z: number, yaw: number, length: number, colour: number): Obstacle[] {
  const neon = { colour, finish: 'glow' } as const;
  const steel = { colour: 0x5a658c };
  const part = (along: number, across: number, base: number, width: number, height: number, depth: number, look: typeof neon | typeof steel) =>
    block(
      x + Math.cos(yaw) * along + Math.sin(yaw) * across,
      z - Math.sin(yaw) * along + Math.cos(yaw) * across,
      base, width, height, depth, yaw, look,
    );
  return [
    part(0, 0, 46, length, 8, 24, steel),
    part(0, 0, 50, length, 6, 6, neon),
    ...[-length * 0.36, length * 0.36].flatMap((along) => [
      part(along, -15, -10, 9, 136, 9, steel),
      part(along, 15, -10, 9, 136, 9, steel),
      part(along, 0, 112, 10, 9, 38, neon),
    ]),
  ];
}

/** A harbour crane reaching over the water. */
function crane(x: number, z: number, reach: 1 | -1): Obstacle[] {
  const colour = 0xd9553f;
  return [
    block(x, z, 0, 12, 92, 12, 0, { colour }),
    block(x + reach * 34, z, 84, 116, 9, 10, 0, { colour }),
    block(x + reach * 90, z, 92, 7, 7, 7, 0, { colour: AMBER, finish: 'glow' }),
  ];
}

const ship = (x: number, z: number, yaw: number, length: number, cargo: number): Obstacle[] => [
  block(x, z, -4, length, 17, 26, yaw, { colour: 0x3a4468 }),
  block(x - Math.cos(yaw) * length * 0.32, z + Math.sin(yaw) * length * 0.32, 13, 22, 20, 20, yaw, { colour: 0xc9cfe6, finish: 'lit' }),
  block(x + Math.cos(yaw) * length * 0.12, z - Math.sin(yaw) * length * 0.12, 13, length * 0.45, 9, 20, yaw, { colour: cargo }),
];

export const neonHarbor: MapData = {
  id: 'neon-harbor',
  name: 'Neon Harbor',
  description: 'Night city. Cover between towers, lights on every plane.',
  seed: 3310,
  radius: RADIUS,
  ceiling: 420,
  seaLevel: 0,
  seabed: -14,
  ground: { height: STREET, cuts },
  land: [],
  obstacles: [
    ...city(),
    ...bridge(-40, 560, 0.32, 330, CYAN),
    ...bridge(-15, -36, 0.4, 330, PINK),
    ...bridge(25, -615, -0.29, 320, AMBER),
    ...bridge(780, 50, 1.11, 240, VIOLET),
    ...crane(-395, 960, 1),
    ...crane(-395, 1110, 1),
    ...crane(515, 1010, -1),
    ...ship(-150, 1190, 1.3, 150, 0x8d3f4f),
    ...ship(220, 960, 0.5, 130, 0x2f7a78),
    ...ship(330, 1290, 1.9, 110, 0x9a7a34),
    // A lighthouse at the harbour mouth
    pillar(60, 1390, -10, 11, 88, { colour: 0xe8e4f4 }),
    pillar(60, 1390, 78, 8, 9, { colour: AMBER, finish: 'glow' }),
  ],
  spawns: ringSpawns(8, 1200, 280),
  pickups: [
    { kind: 'boost', x: -40, y: 24, z: 560 }, // under the bridges
    { kind: 'double', x: -15, y: 24, z: -36 },
    { kind: 'double', x: 780, y: 24, z: 50 },
    { kind: 'repair', x: 640, y: 60, z: -640 },
    { kind: 'repair', x: -720, y: 60, z: -120 },
    { kind: 'repair', x: 60, y: 60, z: 1080 },
    { kind: 'repair', x: -80, y: 170, z: -1080 },
    { kind: 'boost', x: 760, y: 70, z: 520 },
    { kind: 'boost', x: -640, y: 260, z: 800 },
  ],
  stormEnds: [
    { x: 60, z: 1080 },
    { x: 640, z: -640 },
    { x: -720, z: -120 },
    { x: 760, z: 500 },
  ],
  cover: [
    ...cuts.flatMap(({ path }) => path.filter(([x, z]) => Math.hypot(x, z) < 1200).map(([x, z]) => ({ x, y: 85, z }))),
    ...PLAZAS.map(({ x, z }) => ({ x, y: 70, z })),
    // Streets downtown
    { x: 355, y: 75, z: -355 },
    { x: -497, y: 75, z: -497 },
    { x: -497, y: 75, z: 355 },
  ],
  clouds: { count: 12, minHeight: 640, maxHeight: 820 },
  cloudBanks: [],
  searchlights: [
    { x: 640, z: -640 },
    { x: -720, z: -120 },
    { x: 760, z: 520 },
    { x: -420, z: 850 },
    { x: 560, z: 930 },
  ],
  streets: BLOCK,
  trees: { kind: 'palm', count: 0, lowest: 0, highest: 0 },
  look: {
    skyTop: 0x0a0f33,
    skyHorizon: 0x4a2f78,
    sun: 0xbfcaff,
    sunDirection: [-0.4, 0.55, -0.6],
    sunStrength: 1.5,
    ambientSky: 0x7c86d8,
    ambientGround: 0x5a3f80,
    ambientStrength: 1.7,
    fogDensity: 0.00052,
    waterShallow: 0x1c3a6e,
    waterDeep: 0x101d4c,
    sand: 0x3d3f66,
    grass: 0x2f3358,
    highGrass: 0x2f3358,
    rock: 0x4a4c74,
    obstacle: 0x3a4468,
    cloud: 0x4b4380,
    night: true,
  },
};

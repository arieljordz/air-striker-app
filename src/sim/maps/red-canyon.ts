import { randomRange } from '../rng';
import { alongPath, block, pillar, scatter, toCut } from './build';
import { ringSpawns } from './spawns';
import type { Cut, MapData, Obstacle } from './types';

const RIM = 150;
const RADIUS = 1500;

const canyon = (width: number, floor: number, path: Cut['path']): Cut => ({ path, width, bank: 42, floor, wobble: 13 });
/** Wide and round, so there is room to turn and to fight. */
const basin = (x: number, z: number, width: number, floor: number): Cut => ({ path: [[x, z]], width, bank: 46, floor, wobble: 24 });

const cuts: Cut[] = [
  // The river, from west to east
  canyon(125, -7, [[-1900, 260], [-1180, 140], [-720, -140], [-260, -70], [0, 0], [270, 90], [650, -90], [1120, 110], [1900, -50]]),
  // North to south
  canyon(105, 5, [[130, -1900], [70, -1220], [-170, -830], [40, -420], [0, 0], [-130, 430], [120, 830], [-30, 1260], [70, 1900]]),
  // North-east loop
  canyon(98, 7, [[650, -90], [780, -540], [430, -920], [70, -1220]]),
  // South-west loop
  canyon(98, 7, [[-720, -140], [-840, 400], [-480, 840], [120, 830]]),
  // South-east, joining the river to the south
  canyon(98, 7, [[1120, 110], [880, 560], [480, 800], [120, 830]]),
  basin(0, 0, 430, -7),
  basin(780, -540, 440, 6),
  basin(-840, 400, 460, 6),
  basin(880, 560, 380, 6),
  basin(-170, -830, 380, 5),
];

/** A stone arch from wall to wall over a canyon that runs from one point to the other. `t` is how far along. */
function arch([ax, az]: [number, number], [bx, bz]: [number, number], t: number, span: number, top = 128): Obstacle[] {
  const long = Math.hypot(bx - ax, bz - az);
  const [ux, uz] = [(bx - ax) / long, (bz - az) / long];
  const yaw = Math.atan2(-ux, -uz);
  const part = (across: number, width: number, height: number, up: number, depth: number): Obstacle =>
    block(ax + (bx - ax) * t - uz * across, az + (bz - az) * t + ux * across, up - height, width, height, depth, yaw);
  return [
    { ...part(0, span, 22, top, 30), colour: 0xe0764a },
    part(span * 0.36, span * 0.28, 24, top - 18, 36),
    part(-span * 0.36, span * 0.28, 24, top - 18, 36),
    part(span * 0.45, span * 0.14, 34, top - 36, 40),
    part(-span * 0.45, span * 0.14, 34, top - 36, 40),
  ];
}

export const redCanyon: MapData = {
  id: 'red-canyon',
  name: 'Red Canyon',
  description: 'Desert sunset. Low chases through tight gaps.',
  seed: 9021,
  radius: RADIUS,
  ceiling: 390,
  seaLevel: 0,
  seabed: -12,
  ground: { height: RIM, cuts, closes: [1040, 1440] },
  land: [
    // Flat-topped hills on the desert
    ...scatter(31, 24, RADIUS * 1.05, 230, (x, z) => toCut(cuts, x, z) > 190, (x, z, rng) => ({
      x, z, radius: randomRange(rng, 110, 190), height: randomRange(rng, 205, 285), sharpness: 0.42, roughness: 10,
    })),
    // Low dunes
    ...scatter(57, 40, RADIUS * 1.1, 150, (x, z) => toCut(cuts, x, z) > 170, (x, z, rng) => ({
      x, z, radius: randomRange(rng, 120, 170), height: randomRange(rng, 156, 166), sharpness: 0.5, roughness: 4,
    })),
  ],
  obstacles: [
    ...arch([-720, -140], [-260, -70], 0.4, 215),
    ...arch([270, 90], [650, -90], 0.45, 215),
    ...arch([-170, -830], [40, -420], 0.62, 195),
    ...arch([-130, 430], [120, 830], 0.4, 195, 120),
    ...arch([780, -540], [430, -920], 0.72, 190),
    ...arch([-720, -140], [-840, 400], 0.3, 190),
    ...arch([-480, 840], [120, 830], 0.5, 190, 120),
    ...arch([1120, 110], [880, 560], 0.3, 190),
    // Stone needles in the wide parts
    pillar(-60, 105, -8, 13, 122),
    pillar(105, -70, -8, 16, 138),
    pillar(850, -610, 5, 15, 120),
    pillar(700, -480, 5, 12, 88),
    pillar(-900, 330, 5, 17, 132),
    pillar(-770, 470, 5, 12, 94),
    pillar(930, 610, 5, 13, 110),
    pillar(-215, -780, 5, 12, 100),
  ],
  spawns: ringSpawns(8, 1210, 300),
  pickups: [
    { kind: 'boost', x: -536, y: 60, z: -112 }, // under the arches
    { kind: 'double', x: 441, y: 60, z: 9 },
    { kind: 'double', x: -180, y: 56, z: 835 },
    { kind: 'boost', x: 528, y: 62, z: -814 },
    { kind: 'repair', x: 20, y: 70, z: 20 },
    { kind: 'repair', x: 780, y: 60, z: -550 },
    { kind: 'repair', x: -840, y: 60, z: 400 },
    { kind: 'repair', x: 870, y: 60, z: 540 },
    { kind: 'boost', x: 0, y: 270, z: 1080 },
    { kind: 'boost', x: -1010, y: 330, z: -560 },
  ],
  stormEnds: [
    { x: 0, z: 0 },
    { x: 780, z: -540 },
    { x: -840, z: 400 },
    { x: 860, z: 540 },
    { x: -170, z: -830 },
  ],
  // All along every canyon inside the arena
  cover: cuts.flatMap(({ path }) => alongPath(path).filter(([x, z]) => Math.hypot(x, z) < 1300).map(([x, z]) => ({ x, y: 72, z }))),
  clouds: { count: 16, minHeight: 560, maxHeight: 760 },
  cloudBanks: [],
  searchlights: [],
  trees: { kind: 'cactus', count: 420, lowest: 4, highest: 172 },
  look: {
    skyTop: 0x4b3f8f,
    skyHorizon: 0xffa564,
    sun: 0xffc27a,
    sunDirection: [-0.72, 0.34, 0.5],
    sunStrength: 3,
    ambientSky: 0xe8a9a0,
    ambientGround: 0xa0563c,
    ambientStrength: 1.35,
    fogDensity: 0.00046,
    waterShallow: 0x5fc6b0,
    waterDeep: 0x1d7f8a,
    sand: 0xf0b878,
    grass: 0xd98a50,
    highGrass: 0xe89a58,
    rock: 0xb84a30,
    rockBand: 0xe07a4c,
    obstacle: 0xc75a38,
    cloud: 0xffc9b0,
  },
};

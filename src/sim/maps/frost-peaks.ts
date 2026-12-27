import { block, pillar } from './build';
import { ringSpawns } from './spawns';
import type { Cut, LandFeature, MapData } from './types';

const ICE = 0xb4e8fb;
const PALE_ICE = 0xd6f3fc;

const lake = (x: number, z: number, width: number): Cut => ({ path: [[x, z]], width, bank: 80, floor: -9, wobble: 34 });

/** A tall peak with lower shoulders, so the way up is not the same from every side. */
function mountain(x: number, z: number, radius: number, height: number, turn: number): LandFeature[] {
  const shoulder = (angle: number, size: number): LandFeature => ({
    x: Math.round(x + Math.sin(angle) * radius * 0.5),
    z: Math.round(z + Math.cos(angle) * radius * 0.5),
    radius: radius * 0.62 * size,
    height: height * 0.56 * size,
    sharpness: 1.25,
    roughness: 22,
  });
  return [
    { x, z, radius, height, sharpness: 1.45, roughness: height * 0.12 },
    shoulder(turn, 1),
    shoulder(turn + 2.3, 0.85),
    shoulder(turn + 4.1, 0.7),
  ];
}

export const frostPeaks: MapData = {
  id: 'frost-peaks',
  name: 'Frost Peaks',
  description: 'Pale morning. Clouds hide planes, peaks block shots.',
  seed: 6203,
  radius: 1700,
  ceiling: 700,
  seaLevel: 0,
  seabed: -14,
  ground: {
    height: 16,
    cuts: [
      lake(-60, 520, 520),
      lake(760, -330, 420),
      lake(-830, -300, 400),
      lake(240, -1050, 360),
      { path: [[-60, 520], [330, 200], [760, -330]], width: 70, bank: 70, floor: -7, wobble: 26 },
      { path: [[-60, 520], [-420, 1000], [-560, 2100]], width: 80, bank: 70, floor: -7, wobble: 26 },
    ],
  },
  land: [
    ...mountain(-90, -210, 430, 430, 0.4),
    ...mountain(-560, 330, 330, 320, 1.9),
    ...mountain(620, 380, 390, 390, 3.1),
    ...mountain(330, -560, 300, 290, 5.0),
    ...mountain(-430, -790, 370, 370, 0.9),
    ...mountain(1220, -120, 330, 340, 2.2),
    ...mountain(860, -950, 360, 350, 4.2),
    ...mountain(-1240, 120, 350, 370, 1.2),
    ...mountain(360, 1080, 340, 330, 2.7),
    ...mountain(-1010, 900, 330, 310, 5.6),
    ...mountain(1050, 960, 340, 360, 0.2),
    ...mountain(-1140, -840, 320, 330, 3.6),
    // Beyond the edge, for the view
    ...mountain(-280, -1850, 420, 430, 1),
    ...mountain(1750, 520, 400, 420, 2),
    ...mountain(-1800, -320, 400, 410, 3),
    ...mountain(160, 1880, 400, 380, 4),
  ],
  obstacles: [
    // Pillars of ice
    pillar(40, 640, -20, 16, 110, { colour: ICE }),
    pillar(-30, 700, -20, 11, 84, { colour: PALE_ICE }),
    pillar(850, -270, -20, 14, 100, { colour: ICE }),
    pillar(-890, -360, -20, 14, 96, { colour: ICE }),
    pillar(190, -1110, -20, 13, 92, { colour: PALE_ICE }),
    // An ice arch over the lake
    block(-205, 480, -14, 26, 100, 32, 0.5, { colour: ICE }),
    block(-117, 432, -14, 26, 100, 32, 0.5, { colour: ICE }),
    block(-161, 456, 82, 132, 24, 30, 0.5, { colour: PALE_ICE }),
  ],
  spawns: ringSpawns(8, 1430, 470),
  pickups: [
    { kind: 'double', x: -161, y: 42, z: 456 }, // under the ice arch
    { kind: 'boost', x: 330, y: 70, z: 200 },
    { kind: 'repair', x: 760, y: 60, z: -340 },
    { kind: 'repair', x: -830, y: 60, z: -280 },
    { kind: 'repair', x: -60, y: 130, z: 830 },
    { kind: 'repair', x: 240, y: 60, z: -1030 },
    { kind: 'double', x: 440, y: 260, z: -160 }, // inside a cloud
    { kind: 'boost', x: -500, y: 280, z: -230 },
    { kind: 'boost', x: 700, y: 250, z: 760 },
  ],
  stormEnds: [
    { x: -60, z: 640 },
    { x: 760, z: -390 },
    { x: -800, z: -300 },
    { x: 260, z: -1120 },
  ],
  cover: [
    { x: -60, y: 90, z: 520 },
    { x: 760, y: 90, z: -330 },
    { x: -830, y: 90, z: -300 },
    { x: 240, y: 90, z: -1050 },
    { x: 330, y: 80, z: 200 },
    { x: -420, y: 90, z: 1000 },
    { x: 440, y: 260, z: -160 }, // inside clouds
    { x: -500, y: 280, z: -230 },
    { x: 720, y: 270, z: -620 },
    { x: -760, y: 240, z: 640 },
  ],
  clouds: { count: 20, minHeight: 620, maxHeight: 820 },
  cloudBanks: [
    { x: 440, y: 260, z: -160, radius: 210, height: 72 },
    { x: -500, y: 280, z: -230, radius: 200, height: 70 },
    { x: 60, y: 230, z: 760, radius: 190, height: 62 },
    { x: 720, y: 270, z: -620, radius: 200, height: 70 },
    { x: -760, y: 240, z: 640, radius: 190, height: 66 },
    { x: 980, y: 260, z: 380, radius: 190, height: 66 },
    { x: 60, y: 300, z: -980, radius: 200, height: 72 },
    { x: -870, y: 260, z: -480, radius: 180, height: 64 },
    { x: 60, y: 400, z: 180, radius: 200, height: 66 },
    { x: 690, y: 250, z: 960, radius: 180, height: 62 },
    { x: -260, y: 290, z: 1230, radius: 180, height: 62 },
    { x: -1270, y: 330, z: -330, radius: 180, height: 64 },
  ],
  searchlights: [],
  trees: { kind: 'pine', count: 760, lowest: 12, highest: 120 },
  look: {
    skyTop: 0x7fb4dc,
    skyHorizon: 0xe9eef6,
    sun: 0xfff0dc,
    sunDirection: [0.62, 0.42, -0.5],
    sunStrength: 2.4,
    ambientSky: 0xd4e4f7,
    ambientGround: 0x9fb2cc,
    ambientStrength: 2.3,
    fogDensity: 0.0005,
    waterShallow: 0xb4e6ee,
    waterDeep: 0x5aa9c8,
    sand: 0xd3dfe9,
    grass: 0xeaf1f7,
    highGrass: 0xffffff,
    rock: 0x74839a,
    rockBand: 0x7e8da4,
    snowLine: 165,
    obstacle: ICE,
    cloud: 0xc9d6e8,
  },
};

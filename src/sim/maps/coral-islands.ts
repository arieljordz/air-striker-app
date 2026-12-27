import { ringSpawns } from './spawns';
import type { MapData } from './types';

export const coralIslands: MapData = {
  id: 'coral-islands',
  name: 'Coral Islands',
  description: 'Bright noon over open sea. Best for beginners.',
  seed: 4127,
  radius: 1800,
  ceiling: 700,
  seaLevel: 0,
  seabed: -22,
  land: [
    // Main island, with two peaks
    { x: 0, z: 0, radius: 460, height: 42, sharpness: 0.8, roughness: 5 },
    { x: 70, z: -50, radius: 210, height: 225, sharpness: 1.5, roughness: 26 },
    { x: -140, z: 95, radius: 140, height: 125, sharpness: 1.4, roughness: 16 },
    // North-east
    { x: 790, z: -430, radius: 320, height: 34, sharpness: 0.8, roughness: 5 },
    { x: 840, z: -470, radius: 145, height: 150, sharpness: 1.5, roughness: 18 },
    // North-west
    { x: -820, z: -390, radius: 360, height: 38, sharpness: 0.8, roughness: 5 },
    { x: -880, z: -430, radius: 170, height: 185, sharpness: 1.5, roughness: 20 },
    { x: -720, z: -300, radius: 95, height: 85, sharpness: 1.3, roughness: 10 },
    // South-west, low and open
    { x: -620, z: 780, radius: 310, height: 28, sharpness: 0.8, roughness: 5 },
    // South-east
    { x: 660, z: 800, radius: 340, height: 36, sharpness: 0.8, roughness: 5 },
    { x: 720, z: 850, radius: 135, height: 125, sharpness: 1.5, roughness: 16 },
    // Small islets
    { x: 1260, z: 240, radius: 170, height: 16, sharpness: 0.8, roughness: 3 },
    { x: -1330, z: 220, radius: 180, height: 18, sharpness: 0.8, roughness: 3 },
    { x: 120, z: -1180, radius: 240, height: 26, sharpness: 0.8, roughness: 4 },
    { x: 60, z: 1330, radius: 160, height: 15, sharpness: 0.8, roughness: 3 },
  ],
  obstacles: [
    // Stone arch to fly through
    { kind: 'box', x: 372, y: 32, z: -838, width: 30, height: 120, depth: 38, yaw: 0.35 },
    { kind: 'box', x: 475, y: 32, z: -876, width: 30, height: 120, depth: 38, yaw: 0.35 },
    { kind: 'box', x: 423.5, y: 102, z: -857, width: 146, height: 26, depth: 34, yaw: 0.35 },
    // Sea stacks
    { kind: 'cylinder', x: -330, y: 26, z: -800, radius: 19, height: 110 },
    { kind: 'cylinder', x: -400, y: 12, z: -865, radius: 15, height: 80 },
    { kind: 'cylinder', x: -275, y: 4, z: -885, radius: 12, height: 62 },
    { kind: 'cylinder', x: 40, y: 22, z: 800, radius: 18, height: 100 },
    { kind: 'cylinder', x: 105, y: 8, z: 865, radius: 14, height: 70 },
    { kind: 'cylinder', x: 1010, y: 18, z: 330, radius: 17, height: 92 },
  ],
  spawns: ringSpawns(8, 1450, 260),
  pickups: [
    { kind: 'boost', x: 423, y: 48, z: -857 }, // under the arch
    { kind: 'double', x: -35, y: 95, z: 25 }, // between the main peaks
    { kind: 'repair', x: -620, y: 60, z: 780 },
    { kind: 'repair', x: 1010, y: 130, z: -150 },
    { kind: 'repair', x: -330, y: 150, z: -800 },
    { kind: 'repair', x: 330, y: 90, z: 520 },
    { kind: 'boost', x: -1000, y: 110, z: 160 },
    { kind: 'boost', x: 72, y: 60, z: 832 }, // between the sea stacks
    { kind: 'double', x: 1100, y: 70, z: 700 },
  ],
  stormEnds: [
    { x: -620, z: 780 },
    { x: 1180, z: 260 },
    { x: -300, z: -800 },
    { x: 330, z: -900 },
    { x: -1100, z: 220 },
    { x: 80, z: 1050 },
  ],
  clouds: { count: 34, minHeight: 330, maxHeight: 620 },
  cover: [],
  cloudBanks: [],
  searchlights: [],
  trees: { kind: 'palm', count: 620, lowest: 4, highest: 70 },
  look: {
    skyTop: 0x1f8fe0,
    skyHorizon: 0xc9efff,
    sun: 0xfff2cf,
    sunDirection: [0.45, 0.78, 0.35],
    sunStrength: 2.7,
    ambientSky: 0xbfe6ff,
    ambientGround: 0x7fae8a,
    ambientStrength: 1.5,
    fogDensity: 0.00034,
    waterShallow: 0x5cf0d8,
    waterDeep: 0x0b86b8,
    sand: 0xffe6a3,
    grass: 0x74cf4e,
    highGrass: 0x3fa64a,
    rock: 0x9b8878,
    obstacle: 0xd9a878,
    cloud: 0xffffff,
  },
};

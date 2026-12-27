/** A raised piece of land. Overlapping pieces use whichever is higher. */
export interface LandFeature {
  x: number;
  z: number;
  radius: number;
  height: number;
  /** 1 is a rounded hill. Higher values make a sharper peak. */
  sharpness: number;
  /** Size of the bumps in metres. */
  roughness: number;
}

/**
 * Ground that covers the whole map at one height, with canyons, rivers and lakes cut into it.
 * Without it, everything between the pieces of land is open sea.
 */
export interface Ground {
  height: number;
  cuts: Cut[];
  /**
   * Distances from the centre between which the cuts rise gently to the surface. Without this,
   * "Turn back" at the edge of the arena would steer planes into canyon walls.
   */
  closes?: [from: number, to: number];
}

/** A cut along a line of points. One point makes a round basin. */
export interface Cut {
  path: [x: number, z: number][];
  /** Width of the flat bottom. */
  width: number;
  /** How far the sides take to climb back up. Small values make deadly walls. */
  bank: number;
  floor: number;
  /** How far the sides wander in and out, in metres. */
  wobble: number;
}

/** Obstacles must be at least 6 m thick, so nothing can pass through one between two steps. */
export type Obstacle = (
  | { kind: 'box'; x: number; y: number; z: number; width: number; height: number; depth: number; yaw: number }
  | { kind: 'cylinder'; x: number; y: number; z: number; radius: number; height: number }
  | { kind: 'sphere'; x: number; y: number; z: number; radius: number }
) & {
  /** Left out, the map's usual obstacle colour is used. */
  colour?: number;
  /** `lit` has rows of bright windows, `glow` shines all over. */
  finish?: 'lit' | 'glow';
};

/** A thick cloud that hides planes. Flattened like a cushion. */
export interface CloudBank {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export type PickupKind = 'repair' | 'boost' | 'double';

export interface PickupSpot {
  kind: PickupKind;
  x: number;
  y: number;
  z: number;
}

export interface MapLook {
  skyTop: number;
  skyHorizon: number;
  sun: number;
  /** Direction towards the sun. */
  sunDirection: [number, number, number];
  sunStrength: number;
  ambientSky: number;
  ambientGround: number;
  ambientStrength: number;
  fogDensity: number;
  waterShallow: number;
  waterDeep: number;
  sand: number;
  grass: number;
  highGrass: number;
  rock: number;
  obstacle: number;
  cloud: number;
  /** A second rock colour, in level bands. */
  rockBand?: number;
  /** Above about this height, rock is covered in the `highGrass` colour. For snow. */
  snowLine?: number;
  /** Night: stars in the sky, and lights on the planes. */
  night?: boolean;
}

/** Everything that makes a place. Positions are measured to the centre of a shape. */
export interface MapData {
  id: string;
  name: string;
  description: string;
  seed: number;
  /** Radius of the round arena. */
  radius: number;
  ceiling: number;
  seaLevel: number;
  seabed: number;
  ground?: Ground;
  land: LandFeature[];
  obstacles: Obstacle[];
  spawns: SpawnPoint[];
  pickups: PickupSpot[];
  /** Places where the storm may close in. The air around each must be easy to fly in. */
  stormEnds: { x: number; z: number }[];
  /** Low spots between walls or towers, where bots go to shake someone off. */
  cover: { x: number; y: number; z: number }[];
  /** Only for show. */
  clouds: { count: number; minHeight: number; maxHeight: number };
  cloudBanks: CloudBank[];
  /** Beams that sweep the sky. Only for show. */
  searchlights: { x: number; z: number }[];
  /** Distance between streets lined with lamps. Only for show. */
  streets?: number;
  /** Only for show. They grow between these heights and stay below the lowest flying height. */
  trees: { kind: 'palm' | 'pine' | 'cactus'; count: number; lowest: number; highest: number };
  look: MapLook;
}

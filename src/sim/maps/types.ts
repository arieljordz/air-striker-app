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

export type Obstacle =
  | { kind: 'box'; x: number; y: number; z: number; width: number; height: number; depth: number; yaw: number }
  | { kind: 'cylinder'; x: number; y: number; z: number; radius: number; height: number }
  | { kind: 'sphere'; x: number; y: number; z: number; radius: number };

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
  land: LandFeature[];
  obstacles: Obstacle[];
  spawns: SpawnPoint[];
  pickups: PickupSpot[];
  /** Places where the storm may close in. The air around each must be easy to fly in. */
  stormEnds: { x: number; z: number }[];
  clouds: { count: number; minHeight: number; maxHeight: number };
  trees: number;
  look: MapLook;
}

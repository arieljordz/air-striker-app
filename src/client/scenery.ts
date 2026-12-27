import {
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  FogExp2,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  LinearFilter,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  OctahedronGeometry,
  Points,
  RedFormat,
  RingGeometry,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Texture,
  Vector3,
  type Material,
} from 'three';
import { GROUND } from '../sim/const';
import type { MapData } from '../sim/maps/types';
import { clamp01, lerp, smoothstep } from '../sim/math';
import { createRng, hash2, nextRandom, randomRange } from '../sim/rng';
import { inCloud, isLevel, landHeight, surfaceSlope } from '../sim/terrain';
import { createCityLights, createStreetLamps, Searchlights } from './city-lights';
import { merge, tint } from './geometry';

/** How thick the air is with the camera inside a cloud. */
const CLOUD_FOG = 0.013;

export interface Scenery {
  update(time: number, cameraPosition: Vector3): void;
  /** Shows or hides trees, small clouds and searchlights, which the rules do not use. */
  setExtras(on: boolean): void;
  /** Takes everything out of the scene and gives its memory back. */
  dispose(): void;
}

/** Draws a map from the same data the simulation collides with. */
export function buildScenery(scene: Scene, map: MapData): Scenery {
  const { look } = map;
  const sunDirection = new Vector3(...look.sunDirection).normalize();
  const fog = new FogExp2(look.skyHorizon, look.fogDensity);
  scene.fog = fog;
  const place = new Group();
  scene.add(place);

  const sun = new DirectionalLight(look.sun, look.sunStrength);
  sun.position.copy(sunDirection);
  place.add(sun, new HemisphereLight(look.ambientSky, look.ambientGround, look.ambientStrength));

  const sky = createSky(map, sunDirection);
  const water = createWater(map, sunDirection);
  const searchlights = new Searchlights(map);
  const extras = [searchlights.group, createClouds(map), createTrees(map)];
  place.add(sky, water, createObstacles(map), createCityLights(map), createStreetLamps(map), ...extras);
  if (map.cloudBanks.length) place.add(createCloudBanks(map));
  addLand(place, map);
  let mist = 0;

  return {
    update(time, cameraPosition) {
      sky.position.copy(cameraPosition);
      water.material.uniforms.time!.value = time;
      searchlights.update(time);
      // Inside a cloud everything turns white
      const { x, y, z } = cameraPosition;
      mist += ((inCloud(map, x, y, z) ? 1 : 0) - mist) * 0.15;
      if (mist < 0.002) mist = 0;
      fog.density = lerp(look.fogDensity, CLOUD_FOG, mist);
      water.material.uniforms.hazeDensity!.value = fog.density;
      sky.material.uniforms.mist!.value = mist;
    },
    setExtras(on) {
      for (const part of extras) part.visible = on;
    },
    dispose() {
      scene.remove(place);
      place.traverse((node) => {
        if (node instanceof InstancedMesh) node.dispose();
        if (!(node instanceof Mesh || node instanceof Points)) return;
        (node.geometry as BufferGeometry).dispose();
        const material = node.material as Material & Record<string, unknown>;
        for (const value of Object.values(material)) if (value instanceof Texture) value.dispose();
        const uniforms = (material as { uniforms?: Record<string, { value: unknown }> }).uniforms ?? {};
        for (const { value } of Object.values(uniforms)) if (value instanceof Texture) value.dispose();
        material.dispose();
      });
    },
  };
}

function createSky(map: MapData, sunDirection: Vector3): Mesh<SphereGeometry, ShaderMaterial> {
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new Color(map.look.skyTop) },
      horizon: { value: new Color(map.look.skyHorizon) },
      sunColour: { value: new Color(map.look.sun) },
      sunDirection: { value: sunDirection },
      mist: { value: 0 },
      stars: { value: map.look.night ? 1 : 0 },
    },
    vertexShader: `
      varying vec3 dir;
      void main() {
        dir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 top, horizon, sunColour, sunDirection;
      uniform float mist, stars;
      varying vec3 dir;
      float dice(vec3 p) { return fract(sin(dot(p, vec3(12.99, 78.23, 37.72))) * 43758.55); }
      void main() {
        vec3 d = normalize(dir);
        vec3 c = mix(horizon, top, pow(clamp(d.y, 0.0, 1.0), 0.55));
        float s = max(dot(d, sunDirection), 0.0);
        c += sunColour * (smoothstep(0.9988, 0.9992, s) + pow(s, 48.0) * 0.35);
        if (stars > 0.0) {
          vec3 grid = floor(d * 150.0);
          float spot = 1.0 - smoothstep(0.1, 0.38, length(fract(d * 150.0) - 0.5));
          c += spot * step(0.988, dice(grid)) * dice(grid + 3.0) * smoothstep(0.06, 0.4, d.y);
        }
        gl_FragColor = vec4(mix(c, horizon, mist), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(new SphereGeometry(8000, 24, 16), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

function createWater(map: MapData, sunDirection: Vector3): Mesh<CircleGeometry, ShaderMaterial> {
  // A small picture of the sea depth, for turquoise shallows and foam on the beaches.
  const size = 256;
  const extent = map.radius + 200;
  const depth = new Uint8Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) / size - 0.5) * 2 * extent;
      const z = ((j + 0.5) / size - 0.5) * 2 * extent;
      depth[j * size + i] = clamp01((map.seaLevel - landHeight(map, x, z)) / (map.seaLevel - map.seabed)) * 255;
    }
  }
  const depthMap = new DataTexture(depth, size, size, RedFormat);
  depthMap.minFilter = LinearFilter;
  depthMap.magFilter = LinearFilter;
  depthMap.needsUpdate = true;

  const material = new ShaderMaterial({
    uniforms: {
      depthMap: { value: depthMap },
      extent: { value: extent },
      time: { value: 0 },
      shallow: { value: new Color(map.look.waterShallow) },
      deep: { value: new Color(map.look.waterDeep) },
      haze: { value: new Color(map.look.skyHorizon) },
      hazeDensity: { value: map.look.fogDensity },
      sunDirection: { value: sunDirection },
      foamStrength: { value: map.look.night ? 0.12 : 0.8 },
      swellStrength: { value: map.look.night ? 0.22 : 1 },
    },
    vertexShader: `
      varying vec3 world;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        world = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform sampler2D depthMap;
      uniform float extent, time, hazeDensity, foamStrength, swellStrength;
      uniform vec3 shallow, deep, haze, sunDirection;
      varying vec3 world;
      void main() {
        vec2 uv = world.xz / (2.0 * extent) + 0.5;
        float inside = step(max(abs(uv.x - 0.5), abs(uv.y - 0.5)), 0.5);
        float d = mix(1.0, texture2D(depthMap, uv).r, inside);
        float dist = distance(cameraPosition, world);

        // Two crossing swells, faded out with distance so they never shimmer
        vec2 p = world.xz;
        float a = p.x * 0.055 + p.y * 0.031 + time * 0.9;
        float b = p.x * -0.038 + p.y * 0.062 - time * 0.7;
        float near = exp(-dist * 0.0016);
        float swell = sin(a + sin(b) * 1.4) * sin(b * 1.7 + sin(a * 0.6));

        vec3 c = mix(shallow, deep, smoothstep(0.05, 0.95, d));
        c += (smoothstep(0.55, 0.62, swell) * 0.10 - smoothstep(0.5, 0.6, -swell) * 0.05) * near * swellStrength;

        float foam = 1.0 - smoothstep(0.03, 0.09, d + sin(time * 1.1 + a) * 0.018);
        c = mix(c, vec3(1.0), foam * foamStrength);

        vec3 view = normalize(cameraPosition - world);
        vec3 n = normalize(vec3(cos(a) * 0.09, 1.0, cos(b) * 0.09));
        c += pow(max(dot(reflect(-sunDirection, n), view), 0.0), 90.0) * 0.55;

        float f = dist * hazeDensity;
        c = mix(haze, c, exp(-f * f));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new Mesh(new CircleGeometry(7500, 48).rotateX(-Math.PI / 2), material);
  mesh.position.y = map.seaLevel;
  return mesh;
}

const TILE = 320;
const CELL = 8;

/** Colours land by height and steepness, from the shore up. */
function landColours(map: MapData): (c: Color, x: number, y: number, z: number, steep: number) => Color {
  const { look } = map;
  const [sand, grass, highGrass, rock] = [look.sand, look.grass, look.highGrass, look.rock].map((hex) => new Color(hex)) as [Color, Color, Color, Color];
  const band = new Color(look.rockBand ?? look.rock);
  const stone = new Color();
  return (c, x, y, z, steep) => {
    const above = y - map.seaLevel;
    c.copy(sand).lerp(grass, smoothstep((above - 5) / 4));
    c.lerp(highGrass, smoothstep((above - 14) / 50));
    // Fully rock-coloured exactly where the ground becomes deadly
    stone.copy(rock).lerp(band, smoothstep(Math.sin(above * 0.21 + Math.sin(x * 0.01) + Math.sin(z * 0.013)) + 0.5));
    if (look.snowLine !== undefined) {
      const ragged = Math.sin(x * 0.05) * 14 + Math.sin(z * 0.043 + x * 0.02) * 16;
      stone.lerp(highGrass, smoothstep((above + ragged - look.snowLine) / 45) * 0.92);
    }
    c.lerp(stone, smoothstep((steep / GROUND.steepSlope - 0.75) / 0.25));
    // Wide plains get a little variety
    if (map.ground) c.multiplyScalar(0.95 + hash2(x / CELL, z / CELL, map.seed) * 0.08);
    return c;
  };
}

/** Builds land in tiles, so land behind the camera is skipped, and leaves out open sea. */
function addLand(place: Group, map: MapData): void {
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const reach = Math.ceil((map.radius + 200) / TILE);
  for (let tz = -reach; tz < reach; tz++) {
    for (let tx = -reach; tx < reach; tx++) {
      const geometry = landTile(map, tx * TILE, tz * TILE);
      if (geometry) place.add(new Mesh(geometry, material));
    }
  }
  if (!map.ground) return;
  // Level ground goes on to the horizon
  const beyond = tint(new RingGeometry(reach * TILE, 7500, 48).rotateX(-Math.PI / 2), 0xffffff);
  const colour = landColours({ ...map, ground: undefined })(new Color(), 0, map.ground.height, 0, 0);
  beyond.getAttribute('color').array.forEach((_, i, all) => ((all as Float32Array)[i] = colour.toArray()[i % 3]!));
  const far = new Mesh(beyond, material);
  far.position.y = map.ground.height - 0.5;
  place.add(far);
}

function landTile(map: MapData, x0: number, z0: number): BufferGeometry | null {
  const touched = map.land.some((f) => {
    const nx = Math.max(x0, Math.min(f.x, x0 + TILE));
    const nz = Math.max(z0, Math.min(f.z, z0 + TILE));
    return Math.hypot(nx - f.x, nz - f.z) < f.radius;
  });
  if (!touched && !map.ground) return null;

  // Level ground needs far fewer corners
  const size = map.ground && isLevel(map, x0, z0, TILE) ? TILE / 8 : CELL;
  const n = TILE / size + 1;
  const positions = new Float32Array(n * n * 3);
  const colours = new Float32Array(n * n * 3);
  const colour = landColours(map);
  const c = new Color();

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 3;
      positions[k] = x0 + i * size;
      positions[k + 2] = z0 + j * size;
      positions[k + 1] = landHeight(map, positions[k]!, positions[k + 2]!);
    }
  }
  const surfaceAt = (v: number): number => Math.max(map.seaLevel, positions[v * 3 + 1]!);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const v = j * n + i;
      const [x, y, z] = [positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!];
      // The corners around it tell enough, except close to where the ground becomes deadly
      const inner = i > 0 && j > 0 && i < n - 1 && j < n - 1;
      const rough = inner ? Math.hypot(surfaceAt(v + 1) - surfaceAt(v - 1), surfaceAt(v + n) - surfaceAt(v - n)) / (2 * size) : GROUND.steepSlope;
      const clear = rough < GROUND.steepSlope * 0.35 || rough > GROUND.steepSlope * 1.8;
      colour(c, x, y, z, clear ? rough : surfaceSlope(map, x, z)).toArray(colours, v * 3);
    }
  }

  const index: number[] = [];
  const dry = (v: number): boolean => positions[v * 3 + 1]! > map.seaLevel - 1;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const d = a + n;
      const e = d + 1;
      if (dry(a) || dry(b) || dry(d) || dry(e)) index.push(a, d, b, b, d, e);
    }
  }
  if (!index.length) return null;

  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(positions, 3));
  g.setAttribute('color', new BufferAttribute(colours, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function createObstacles(map: MapData): Mesh {
  const parts = map.obstacles.filter((o) => !o.finish).map((o) => {
    const shape =
      o.kind === 'box'
        ? new BoxGeometry(o.width, o.height, o.depth).rotateY(o.yaw)
        : o.kind === 'cylinder'
          ? new CylinderGeometry(o.radius, o.radius, o.height, 11)
          : new IcosahedronGeometry(o.radius, 2);
    return tint(shape.translate(o.x, o.y, o.z), o.colour ?? map.look.obstacle);
  });
  return new Mesh(merge(parts), new MeshLambertMaterial({ vertexColors: true, flatShading: true }));
}

function createClouds(map: MapData): InstancedMesh {
  const puffs = 6;
  const rng = createRng(map.seed + 1);
  const mesh = new InstancedMesh(
    new IcosahedronGeometry(1, 1),
    new MeshLambertMaterial({ color: map.look.cloud, emissive: map.look.skyHorizon, emissiveIntensity: 0.35, flatShading: true }),
    map.clouds.count * puffs,
  );
  const spot = new Object3D();
  let n = 0;
  for (let i = 0; i < map.clouds.count; i++) {
    const angle = randomRange(rng, 0, Math.PI * 2);
    const away = Math.sqrt(nextRandom(rng)) * map.radius * 1.5;
    const height = randomRange(rng, map.clouds.minHeight, map.clouds.maxHeight);
    const size = randomRange(rng, 22, 46);
    for (let j = 0; j < puffs; j++) {
      const along = (j / (puffs - 1) - 0.5) * 2;
      const s = size * (1.05 - Math.abs(along) * 0.55) * randomRange(rng, 0.8, 1.15);
      spot.position.set(
        Math.cos(angle) * away + along * size * 2.1,
        height + randomRange(rng, -0.12, 0.2) * size,
        Math.sin(angle) * away + randomRange(rng, -0.6, 0.6) * size,
      );
      spot.scale.set(s, s * 0.62, s * 0.9);
      spot.rotation.y = randomRange(rng, 0, 6);
      spot.updateMatrix();
      mesh.setMatrixAt(n++, spot.matrix);
    }
  }
  return mesh;
}

/** Thick clouds, drawn where the rules say planes are hidden. */
function createCloudBanks(map: MapData): InstancedMesh {
  const puffs = 15;
  const rng = createRng(map.seed + 3);
  const mesh = new InstancedMesh(
    new IcosahedronGeometry(1, 2),
    new MeshLambertMaterial({ color: map.look.cloud, emissive: map.look.skyHorizon, emissiveIntensity: 0.3, flatShading: true }),
    map.cloudBanks.length * puffs,
  );
  const spot = new Object3D();
  map.cloudBanks.forEach((bank, b) => {
    for (let i = 0; i < puffs; i++) {
      // The first fills the middle, the rest sit around it
      const angle = i * 2.4 + b;
      const away = i ? 0.35 + 0.33 * ((i * 0.618) % 1) : 0;
      const size = i ? randomRange(rng, 0.34, 0.5) : 0.74;
      spot.position.set(
        bank.x + Math.cos(angle) * away * bank.radius,
        bank.y + (i ? randomRange(rng, -0.3, 0.32) * bank.height : 0),
        bank.z + Math.sin(angle) * away * bank.radius,
      );
      spot.scale.set(size * bank.radius, (i ? size * 1.25 : 0.86) * bank.height, size * bank.radius);
      spot.rotation.y = randomRange(rng, 0, 6);
      spot.updateMatrix();
      mesh.setMatrixAt(b * puffs + i, spot.matrix);
    }
  });
  return mesh;
}

function pine(): BufferGeometry {
  const tier = (radius: number, height: number, up: number, colour: number): BufferGeometry =>
    tint(new ConeGeometry(radius, height, 6, 1, true).translate(0, up, 0), colour);
  return merge([
    tint(new CylinderGeometry(0.28, 0.36, 1.4, 4, 1, true).translate(0, 0.6, 0), 0x6b5346),
    tier(1.9, 2.8, 2.2, 0x2f6b5c),
    tier(1.45, 2.4, 3.8, 0x3b7d6a),
    tier(1.0, 2, 5.2, 0xf3f8fc),
  ]);
}

function cactus(): BufferGeometry {
  const green = 0x5f8a4a;
  const arm = (side: number, up: number): BufferGeometry[] => [
    tint(new CylinderGeometry(0.26, 0.26, 1.3, 5).rotateZ(Math.PI / 2).translate(side * 0.8, up, 0), green),
    tint(new CylinderGeometry(0.24, 0.27, 1.7, 5).translate(side * 1.35, up + 0.75, 0), 0x6f9a56),
  ];
  return merge([tint(new CylinderGeometry(0.4, 0.48, 5, 6).translate(0, 2.4, 0), green), ...arm(1, 2.2), ...arm(-1, 2.9)]);
}

function palm(): BufferGeometry {
  const leaves = Array.from({ length: 5 }, (_, i) =>
    tint(
      new OctahedronGeometry(1)
        .scale(2, 0.16, 0.55)
        .translate(1.7, 0, 0)
        .rotateZ(-0.35)
        .rotateY((i / 5) * Math.PI * 2)
        .translate(0, 5.4, 0),
      i % 2 ? 0x2f9e4f : 0x45b85a,
    ),
  );
  return merge([tint(new CylinderGeometry(0.2, 0.34, 5.6, 4, 1, true).translate(0, 2.7, 0), 0xa87b4f), ...leaves]);
}

const TREES = { palm, pine, cactus };

function createTrees(map: MapData): InstancedMesh {
  const { kind, count, lowest, highest } = map.trees;
  const mesh = new InstancedMesh(TREES[kind](), new MeshLambertMaterial({ vertexColors: true, flatShading: true }), count);

  const rng = createRng(map.seed + 2);
  const spot = new Object3D();
  let placed = 0;
  for (let tries = 0; placed < count && tries < count * 12; tries++) {
    // On islands, look on land only
    const f = map.ground ? { x: 0, z: 0, radius: map.radius * 1.1 } : map.land[Math.floor(nextRandom(rng) * map.land.length)]!;
    const angle = randomRange(rng, 0, Math.PI * 2);
    const away = Math.sqrt(nextRandom(rng)) * f.radius;
    const x = f.x + Math.cos(angle) * away;
    const z = f.z + Math.sin(angle) * away;
    const y = landHeight(map, x, z);
    if (y < map.seaLevel + lowest || y > map.seaLevel + highest || surfaceSlope(map, x, z) > 0.4) continue;
    spot.position.set(x, y - 0.2, z);
    spot.rotation.set(randomRange(rng, -0.12, 0.12), randomRange(rng, 0, 6), randomRange(rng, -0.12, 0.12));
    // Kept below the height that planes are held above gentle ground
    spot.scale.setScalar(randomRange(rng, 0.75, 1.15));
    spot.updateMatrix();
    mesh.setMatrixAt(placed++, spot.matrix);
  }
  mesh.count = placed;
  return mesh;
}

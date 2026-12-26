import {
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedMesh,
  LinearFilter,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  OctahedronGeometry,
  RedFormat,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { GROUND } from '../sim/const';
import type { MapData } from '../sim/maps/types';
import { clamp01, smoothstep } from '../sim/math';
import { createRng, nextRandom, randomRange } from '../sim/rng';
import { landHeight, surfaceSlope } from '../sim/terrain';
import { merge, tint } from './geometry';

export interface Scenery {
  update(time: number, cameraPosition: Vector3): void;
}

/** Draws a map from the same data the simulation collides with. */
export function buildScenery(scene: Scene, map: MapData): Scenery {
  const { look } = map;
  const sunDirection = new Vector3(...look.sunDirection).normalize();
  scene.fog = new FogExp2(look.skyHorizon, look.fogDensity);

  const sun = new DirectionalLight(look.sun, look.sunStrength);
  sun.position.copy(sunDirection);
  scene.add(sun, new HemisphereLight(look.ambientSky, look.ambientGround, look.ambientStrength));

  const sky = createSky(map, sunDirection);
  const water = createWater(map, sunDirection);
  scene.add(sky, water, createObstacles(map), createClouds(map), createTrees(map));
  addLand(scene, map);

  return {
    update(time, cameraPosition) {
      sky.position.copy(cameraPosition);
      water.material.uniforms.time!.value = time;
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
    },
    vertexShader: `
      varying vec3 dir;
      void main() {
        dir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 top, horizon, sunColour, sunDirection;
      varying vec3 dir;
      void main() {
        vec3 d = normalize(dir);
        vec3 c = mix(horizon, top, pow(clamp(d.y, 0.0, 1.0), 0.55));
        float s = max(dot(d, sunDirection), 0.0);
        c += sunColour * (smoothstep(0.9988, 0.9992, s) + pow(s, 48.0) * 0.35);
        gl_FragColor = vec4(c, 1.0);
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
      uniform float extent, time, hazeDensity;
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
        c += (smoothstep(0.55, 0.62, swell) * 0.10 - smoothstep(0.5, 0.6, -swell) * 0.05) * near;

        float foam = 1.0 - smoothstep(0.03, 0.09, d + sin(time * 1.1 + a) * 0.018);
        c = mix(c, vec3(1.0), foam * 0.8);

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

/** Builds land in tiles, so land behind the camera is skipped, and leaves out open sea. */
function addLand(scene: Scene, map: MapData): void {
  const material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const reach = Math.ceil((map.radius + 200) / TILE);
  for (let tz = -reach; tz < reach; tz++) {
    for (let tx = -reach; tx < reach; tx++) {
      const geometry = landTile(map, tx * TILE, tz * TILE);
      if (geometry) scene.add(new Mesh(geometry, material));
    }
  }
}

function landTile(map: MapData, x0: number, z0: number): BufferGeometry | null {
  const touched = map.land.some((f) => {
    const nx = Math.max(x0, Math.min(f.x, x0 + TILE));
    const nz = Math.max(z0, Math.min(f.z, z0 + TILE));
    return Math.hypot(nx - f.x, nz - f.z) < f.radius;
  });
  if (!touched) return null;

  const n = TILE / CELL + 1;
  const positions = new Float32Array(n * n * 3);
  const colours = new Float32Array(n * n * 3);
  const sand = new Color(map.look.sand);
  const grass = new Color(map.look.grass);
  const highGrass = new Color(map.look.highGrass);
  const rock = new Color(map.look.rock);
  const c = new Color();

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = (j * n + i) * 3;
      const x = x0 + i * CELL;
      const z = z0 + j * CELL;
      const y = landHeight(map, x, z);
      positions.set([x, y, z], k);
      const above = y - map.seaLevel;
      c.copy(sand).lerp(grass, smoothstep((above - 5) / 4));
      c.lerp(highGrass, smoothstep((above - 14) / 50));
      // Fully rock-coloured exactly where the ground becomes deadly
      const steep = surfaceSlope(map, x, z) / GROUND.steepSlope;
      c.lerp(rock, smoothstep((steep - 0.75) / 0.25)).toArray(colours, k);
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
  const parts = map.obstacles.map((o) => {
    const shape =
      o.kind === 'box'
        ? new BoxGeometry(o.width, o.height, o.depth).rotateY(o.yaw)
        : o.kind === 'cylinder'
          ? new CylinderGeometry(o.radius, o.radius, o.height, 11)
          : new IcosahedronGeometry(o.radius, 2);
    return tint(shape.translate(o.x, o.y, o.z), map.look.obstacle);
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

function createTrees(map: MapData): InstancedMesh {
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
  const palm = merge([tint(new CylinderGeometry(0.2, 0.34, 5.6, 4, 1, true).translate(0, 2.7, 0), 0xa87b4f), ...leaves]);
  const mesh = new InstancedMesh(palm, new MeshLambertMaterial({ vertexColors: true, flatShading: true }), map.trees);

  const rng = createRng(map.seed + 2);
  const spot = new Object3D();
  let placed = 0;
  for (let tries = 0; placed < map.trees && tries < map.trees * 12; tries++) {
    const f = map.land[Math.floor(nextRandom(rng) * map.land.length)]!;
    const angle = randomRange(rng, 0, Math.PI * 2);
    const away = Math.sqrt(nextRandom(rng)) * f.radius;
    const x = f.x + Math.cos(angle) * away;
    const z = f.z + Math.sin(angle) * away;
    const y = landHeight(map, x, z);
    if (y < map.seaLevel + 4 || y > map.seaLevel + 70 || surfaceSlope(map, x, z) > 0.4) continue;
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

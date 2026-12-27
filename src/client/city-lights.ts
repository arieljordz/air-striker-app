import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Points,
  PointsMaterial,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
} from 'three';
import type { MapData, Obstacle } from '../sim/maps/types';
import { createRng, nextRandom } from '../sim/rng';
import { hitsObstacle, surfaceHeight } from '../sim/terrain';
import { merge, tint } from './geometry';

/** One picture holds this many windows, each 4 m wide and high. */
const COLUMNS = 16;
const ROWS = 32;
const WINDOW = 4;

function windowPicture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  const cell = 8;
  canvas.width = COLUMNS * cell;
  canvas.height = ROWS * cell;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const rng = createRng(5);
  const lights = ['#ffd58a', '#ffe9c2', '#ffbf66', '#8fe3ff', '#ff9ccb'];
  for (let y = 0; y < ROWS; y++) {
    // Whole floors are dark now and then
    const busy = nextRandom(rng) * 0.6 + 0.08;
    for (let x = 0; x < COLUMNS; x++) {
      if (nextRandom(rng) > busy) continue;
      ctx.globalAlpha = 0.45 + nextRandom(rng) * 0.55;
      ctx.fillStyle = lights[Math.floor(nextRandom(rng) ** 2 * lights.length)]!;
      ctx.fillRect(x * cell + 2, y * cell + 2, cell - 4, cell - 3);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Spreads the window picture over the walls at true size, and leaves roofs dark. */
function windows(shape: BufferGeometry, o: Obstacle, shift: number): BufferGeometry {
  const uv = shape.getAttribute('uv');
  const normal = shape.getAttribute('normal');
  const high = ('height' in o ? o.height : 0) / (ROWS * WINDOW);
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(normal.getY(i)) > 0.5) {
      uv.setXY(i, 0, 0);
      continue;
    }
    const long =
      o.kind === 'box' ? (Math.abs(normal.getX(i)) > 0.5 ? o.depth : o.width) : o.kind === 'cylinder' ? o.radius * 2 * Math.PI : 0;
    // Whole windows only, and a different part of the picture on each building
    const across = Math.max(1, Math.round(long / WINDOW)) / COLUMNS;
    uv.setXY(i, uv.getX(i) * across + (shift % COLUMNS) / COLUMNS, uv.getY(i) * high + (shift % ROWS) / ROWS);
  }
  return shape;
}

function shapeOf(o: Obstacle): BufferGeometry {
  if (o.kind === 'box') return new BoxGeometry(o.width, o.height, o.depth);
  return o.kind === 'cylinder' ? new CylinderGeometry(o.radius, o.radius, o.height, 16) : new SphereGeometry(o.radius, 16, 10);
}

const stand = (g: BufferGeometry, o: Obstacle): BufferGeometry => g.rotateY(o.kind === 'box' ? o.yaw : 0).translate(o.x, o.y, o.z);

/** Buildings with windows, and shining signs. */
export function createCityLights(map: MapData): Group {
  const group = new Group();
  const lit = map.obstacles.filter((o) => o.finish === 'lit');
  const glow = map.obstacles.filter((o) => o.finish === 'glow');
  if (lit.length) {
    const parts = lit.map((o, i) => tint(stand(windows(shapeOf(o), o, i * 7), o), o.colour ?? map.look.obstacle, true));
    group.add(
      new Mesh(merge(parts), new MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: 0xffffff, emissiveMap: windowPicture() })),
    );
  }
  if (glow.length) {
    const parts = glow.map((o) => tint(stand(shapeOf(o), o), o.colour ?? 0xffffff));
    group.add(new Mesh(merge(parts), new MeshBasicMaterial({ vertexColors: true })));
  }
  return group;
}

/** Rows of lamps along the streets, so the ground can be seen at night. */
export function createStreetLamps(map: MapData): Points {
  const spots: number[] = [];
  const { streets, radius, ground } = map;
  if (streets && ground) {
    const count = Math.ceil(radius / streets);
    const lamp = (x: number, z: number): void => {
      if (Math.hypot(x, z) > radius || surfaceHeight(map, x, z) < ground.height - 0.5) return;
      if (!hitsObstacle(map, x, ground.height + 5, z, 2)) spots.push(x, ground.height + 5, z);
    };
    for (let i = -count; i <= count; i++) {
      const street = (i + 0.5) * streets;
      for (let along = -radius; along < radius; along += streets / 4) {
        lamp(street - 9, along);
        lamp(along, street - 9);
      }
    }
  }
  const shape = new BufferGeometry();
  shape.setAttribute('position', new Float32BufferAttribute(spots, 3));
  return new Points(shape, new PointsMaterial({ color: 0xffc06a, size: 3.4, transparent: true, opacity: 0.95 }));
}

const BEAM = 700;

/** Beams that sweep the sky. They fade towards the top. */
export class Searchlights {
  readonly group = new Group();

  constructor(map: MapData) {
    if (!map.searchlights.length) return;
    const shape = tint(new CylinderGeometry(34, 2.5, BEAM, 14, 6, true).translate(0, BEAM / 2, 0), 0x9fb4ff);
    const [place, colour] = [shape.getAttribute('position'), shape.getAttribute('color')];
    for (let i = 0; i < place.count; i++) {
      const fade = (1 - place.getY(i) / BEAM) ** 1.4 * 0.24;
      colour.setXYZ(i, colour.getX(i) * fade, colour.getY(i) * fade, colour.getZ(i) * fade);
    }
    const material = new MeshBasicMaterial({
      vertexColors: true, blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, fog: false,
    });
    for (const { x, z } of map.searchlights) {
      const beam = new Mesh(shape, material);
      beam.position.set(x, map.ground?.height ?? 0, z);
      beam.renderOrder = 1;
      this.group.add(beam);
    }
  }

  update(time: number): void {
    this.group.children.forEach((beam, i) => {
      beam.rotation.set(Math.sin(time * 0.23 + i * 2.1) * 0.5, 0, Math.cos(time * 0.19 + i * 1.3) * 0.5);
    });
  }
}

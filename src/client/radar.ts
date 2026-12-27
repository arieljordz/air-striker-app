import { STORM, stormTimes } from '../sim/const';
import type { World } from '../sim/state';
import type { MapData } from '../sim/maps/types';
import { clamp01 } from '../sim/math';
import { outsideStorm, pickupReady, timeOf } from '../sim/storm';
import { hitsObstacle, inCloud, surfaceHeight } from '../sim/terrain';
import type { PlaneView } from './camera';
import { cssColour } from './fleet';
import { PICKUP_COLOURS } from './pickup-models';

const RANGE = 1200;
const SIZE = 320;
const MIDDLE = SIZE / 2;
const DRAW_EVERY = 3;

const PICTURE = 200;
/** The picture reaches this far past the edge of the arena. */
const PAST = 300;

/** The land seen from above, lighter where it is higher. Water stays clear. */
function drawLand(map: MapData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PICTURE;
  const ctx = canvas.getContext('2d')!;
  const picture = ctx.createImageData(PICTURE, PICTURE);
  const reach = map.radius + PAST;
  const tint = map.look.night ? [120, 110, 210] : map.ground ? [225, 205, 180] : [116, 207, 78];
  for (let j = 0; j < PICTURE; j++) {
    for (let i = 0; i < PICTURE; i++) {
      const x = ((i + 0.5) / PICTURE - 0.5) * 2 * reach;
      const z = ((j + 0.5) / PICTURE - 0.5) * 2 * reach;
      const ground = surfaceHeight(map, x, z);
      const high = hitsObstacle(map, x, ground + 25, z, 1) ? 1 : clamp01((ground - map.seaLevel) / 260);
      if (ground <= map.seaLevel && high < 1) continue;
      const at = (j * PICTURE + i) * 4;
      tint.forEach((v, k) => (picture.data[at + k] = v));
      picture.data[at + 3] = 45 + high * 150;
    }
  }
  ctx.putImageData(picture, 0, 0);
  return canvas;
}

/** A round map with the watched plane in the middle, always pointing up. */
export class Radar {
  private readonly ctx: CanvasRenderingContext2D;
  private frame = 0;
  private land: { map: MapData; picture: HTMLCanvasElement } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = canvas.height = SIZE;
    this.ctx = canvas.getContext('2d')!;
  }

  draw(world: World, subject: number, me: PlaneView, view: (id: number) => PlaneView): void {
    if (this.frame++ % DRAW_EVERY) return;
    const { ctx } = this;
    const { map, storm } = world;
    const scale = MIDDLE / RANGE;
    const cos = Math.cos(me.yaw);
    const sin = Math.sin(me.yaw);
    const toX = (x: number, z: number): number => MIDDLE + ((x - me.x) * cos + (z - me.z) * sin) * scale;
    const toY = (x: number, z: number): number => MIDDLE + ((z - me.z) * cos - (x - me.x) * sin) * scale;
    const circle = (x: number, z: number, radius: number): void => {
      ctx.moveTo(toX(x, z) + radius * scale, toY(x, z));
      ctx.arc(toX(x, z), toY(x, z), radius * scale, 0, Math.PI * 2);
    };

    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(MIDDLE, MIDDLE, MIDDLE - 3, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgb(13 60 88 / 0.72)';
    ctx.fillRect(0, 0, SIZE, SIZE);

    if (this.land?.map !== map) this.land = { map, picture: drawLand(map) };
    const reach = map.radius + PAST;
    ctx.save();
    ctx.translate(MIDDLE, MIDDLE);
    ctx.rotate(-me.yaw);
    ctx.scale(scale, scale);
    ctx.drawImage(this.land.picture, -reach - me.x, -reach - me.z, reach * 2, reach * 2);
    ctx.restore();

    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgb(255 244 220 / 0.5)';
    ctx.beginPath();
    circle(0, 0, map.radius);
    ctx.stroke();

    if (storm.active) {
      // Everything except the safe area
      ctx.fillStyle = 'rgb(122 77 255 / 0.55)';
      ctx.beginPath();
      ctx.rect(0, 0, SIZE, SIZE);
      circle(storm.x, storm.z, storm.radius);
      ctx.fill('evenodd');
    }
    if (timeOf(world) >= stormTimes(world.pace).startAt - STORM.warnBefore) {
      ctx.setLineDash([9, 7]);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      circle(storm.endX, storm.endZ, STORM.endRadius);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (outsideStorm(storm, me.x, me.z)) {
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(MIDDLE, MIDDLE);
      ctx.lineTo(toX(storm.x, storm.z), toY(storm.x, storm.z));
      ctx.stroke();
    }

    map.pickups.forEach((spot, i) => {
      if (!pickupReady(world, i)) return;
      ctx.fillStyle = `#${PICKUP_COLOURS[spot.kind].getHexString()}`;
      ctx.fillRect(toX(spot.x, spot.z) - 5, toY(spot.x, spot.z) - 5, 10, 10);
    });

    const team = world.fighters[subject]?.team;
    for (const f of world.fighters) {
      if (!f.alive || f.id === subject) continue;
      if (f.team !== team && inCloud(map, f.x, f.y, f.z)) continue;
      const v = view(f.id);
      this.plane(toX(v.x, v.z), toY(v.x, v.z), v.yaw - me.yaw, cssColour(world, f.id), 11, f.id === world.leader, world.teams && f.team === team);
    }
    this.plane(MIDDLE, MIDDLE, 0, '#fff', 13, subject === world.leader);
    ctx.restore();

    ctx.lineWidth = 5;
    ctx.strokeStyle = '#fff4dc';
    ctx.beginPath();
    ctx.arc(MIDDLE, MIDDLE, MIDDLE - 4, 0, Math.PI * 2);
    ctx.stroke();
  }

  private plane(x: number, y: number, turn: number, colour: string, size: number, leader: boolean, friend = false): void {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    if (leader) {
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffd24a';
      ctx.beginPath();
      ctx.arc(0, 0, size * 1.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (friend) {
      // Teammates are round, so colour is not the only difference
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.85, 0, Math.PI * 2);
      ctx.fillStyle = colour;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.restore();
      return;
    }
    ctx.rotate(turn);
    ctx.beginPath();
    ctx.moveTo(0, -size * 1.2);
    ctx.lineTo(size * 0.85, size);
    ctx.lineTo(0, size * 0.5);
    ctx.lineTo(-size * 0.85, size);
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#0d2c40';
    ctx.stroke();
    ctx.restore();
  }
}

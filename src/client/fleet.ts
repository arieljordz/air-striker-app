import { ConeGeometry, CylinderGeometry, Mesh, MeshBasicMaterial, Vector3, type Scene } from 'three';
import type { Fighter, GameEvent, World } from '../sim/state';
import { COMBAT } from '../sim/const';
import type { MapData } from '../sim/maps/types';
import { clamp, lerp, wrapAngle } from '../sim/math';
import { hitsObstacle, surfaceHeight } from '../sim/terrain';
import type { PlaneView } from './camera';
import type { Effects } from './effects';
import { merge, tint } from './geometry';
import { createPlaneModel, type PlaneModel } from './plane-model';

export const PLANE_COLOURS = [0xff5a4d, 0x3d8bff, 0xffc21a, 0x9a63f5, 0x27b86f, 0xff8a1f, 0xff74b8, 0x14b3bd] as const;

export const cssColour = (id: number): string => `#${PLANE_COLOURS[id]!.toString(16).padStart(6, '0')}`;

const SMOKE_BELOW = 0.4;
const FIRE_BELOW = 0.2;
const PUFF_EVERY = 0.035;
const WINGTIP = 5.4;

interface Seat {
  model: PlaneModel;
  view: PlaneView;
  before: PlaneView;
  /** A shot-down plane tumbles for a moment before it explodes. This is only for show. */
  wreck: { vx: number; vy: number; vz: number; spin: number; time: number } | null;
  gone: boolean;
  puffIn: number;
}

const blank = (): PlaneView => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0 });

function copyView(from: PlaneView, to: PlaneView): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
  to.yaw = from.yaw;
  to.pitch = from.pitch;
  to.roll = from.roll;
  to.speed = from.speed;
}

function createCrown(): Mesh {
  const points = Array.from({ length: 5 }, (_, i) => {
    const angle = (i / 5) * Math.PI * 2;
    return tint(new ConeGeometry(0.42, 1.1, 4).translate(Math.cos(angle) * 0.95, 0.8, Math.sin(angle) * 0.95), 0xffd24a);
  });
  const band = tint(new CylinderGeometry(1.25, 1.1, 0.7, 10), 0xffc21a);
  return new Mesh(merge([band, ...points]), new MeshBasicMaterial({ vertexColors: true, fog: false }));
}

/** Draws every plane, blended between ticks, with its shadow, smoke and wreck. */
export class Fleet {
  private readonly seats: Seat[];
  private readonly tip = new Vector3();
  private readonly crown = createCrown();
  onExplode: (x: number, y: number, z: number) => void = () => {};

  constructor(
    scene: Scene,
    private readonly map: MapData,
    private readonly effects: Effects,
  ) {
    scene.add(this.crown);
    this.seats = PLANE_COLOURS.map((colour) => {
      const model = createPlaneModel(colour);
      scene.add(model.root, model.shadow);
      return { model, view: blank(), before: blank(), wreck: null, gone: true, puffIn: 0 };
    });
  }

  view(id: number): PlaneView {
    return this.seats[id]!.view;
  }

  /** True while a plane, or its falling wreck, can still be seen. */
  visible(id: number): boolean {
    return !this.seats[id]!.gone;
  }

  reset(world: World): void {
    this.seats.forEach((seat, i) => {
      const f = world.fighters[i];
      seat.gone = !f?.alive;
      seat.wreck = null;
      if (!f) return;
      copyView(f, seat.before);
      copyView(f, seat.view);
    });
  }

  beforeTick(world: World): void {
    for (const f of world.fighters) copyView(f, this.seats[f.id]!.before);
  }

  onEvent(world: World, e: GameEvent): void {
    if (e.type !== 'out') return;
    const f = world.fighters[e.victim]!;
    const seat = this.seats[e.victim]!;
    copyView(f, seat.view);
    if (e.cause === 'crash') {
      this.explode(seat);
      return;
    }
    const flat = Math.cos(f.pitch) * f.speed;
    seat.wreck = {
      vx: Math.sin(f.yaw) * flat,
      vy: Math.sin(f.pitch) * f.speed,
      vz: -Math.cos(f.yaw) * flat,
      spin: (f.roll < 0 ? -1 : 1) * 7,
      time: 0,
    };
    this.effects.hit(f.x, f.y, f.z);
  }

  private explode(seat: Seat): void {
    const { x, y, z } = seat.view;
    const ground = surfaceHeight(this.map, x, z);
    this.effects.explode(x, Math.max(y, ground + 1), z, ground <= this.map.seaLevel && y < ground + 12);
    this.onExplode(x, y, z);
    seat.wreck = null;
    seat.gone = true;
  }

  update(world: World, alpha: number, dt: number, camera: Vector3): void {
    this.seats.forEach((seat, i) => {
      const f = world.fighters[i];
      if (f?.alive) blend(seat, f, alpha);
      else if (seat.wreck) this.fall(seat, seat.wreck, dt);
      this.draw(seat, f, dt);
    });
    const leader = world.fighters[world.leader];
    this.crown.visible = !!leader?.alive;
    if (leader?.alive) {
      const v = this.view(leader.id);
      this.crown.position.set(v.x, v.y + 3.8, v.z);
      // Small on the plane being followed, readable on the others
      this.crown.scale.setScalar(clamp(this.crown.position.distanceTo(camera) / 45, 0.55, 5));
      this.crown.rotation.y += dt * 1.5;
    }
  }

  private fall(seat: Seat, wreck: NonNullable<Seat['wreck']>, dt: number): void {
    const v = seat.view;
    wreck.time += dt;
    wreck.vy -= 32 * dt;
    v.x += wreck.vx * dt;
    v.y += wreck.vy * dt;
    v.z += wreck.vz * dt;
    v.roll += wreck.spin * dt;
    v.pitch = lerp(v.pitch, -0.95, Math.min(1, dt * 1.6));
    const low = v.y < surfaceHeight(this.map, v.x, v.z) + 2;
    if (low || wreck.time > 4 || hitsObstacle(this.map, v.x, v.y, v.z, 2)) this.explode(seat);
  }

  private draw(seat: Seat, f: Fighter | undefined, dt: number): void {
    const { model, view: v } = seat;
    const { root, shadow } = model;
    root.visible = !seat.gone;
    shadow.visible = false;
    if (seat.gone) return;
    root.position.set(v.x, v.y, v.z);
    root.rotation.set(v.pitch, -v.yaw, -v.roll);
    root.updateMatrixWorld();
    if (!seat.wreck) model.spin(dt * v.speed * 0.45);

    // The shadow shows how close the ground is
    const ground = surfaceHeight(this.map, v.x, v.z);
    const fade = 1 - (v.y - ground) / 170;
    if (fade > 0) {
      shadow.visible = true;
      shadow.position.set(v.x, ground + 0.7, v.z);
      shadow.rotation.y = -v.yaw;
      (shadow.material as MeshBasicMaterial).opacity = Math.min(1, fade) * 0.4;
    }

    seat.puffIn -= dt;
    if (seat.puffIn > 0 || dt === 0 || !f) return;
    seat.puffIn = PUFF_EVERY;
    const health = f.health / COMBAT.health;
    if (seat.wreck || health < SMOKE_BELOW) this.effects.damageSmoke(v.x, v.y + 0.5, v.z, !!seat.wreck || health < FIRE_BELOW);
    if (f.boosting && f.alive) {
      for (const side of [-WINGTIP, WINGTIP]) {
        root.localToWorld(this.tip.set(side, -0.2, 0.2));
        this.effects.trail(this.tip.x, this.tip.y, this.tip.z);
      }
    }
  }
}

function blend(seat: Seat, f: Fighter, alpha: number): void {
  const { view: v, before: b } = seat;
  v.x = lerp(b.x, f.x, alpha);
  v.y = lerp(b.y, f.y, alpha);
  v.z = lerp(b.z, f.z, alpha);
  v.yaw = b.yaw + wrapAngle(f.yaw - b.yaw) * alpha;
  v.pitch = lerp(b.pitch, f.pitch, alpha);
  v.roll = lerp(b.roll, f.roll, alpha);
  v.speed = lerp(b.speed, f.speed, alpha);
}

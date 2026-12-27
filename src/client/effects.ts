import { BoxGeometry, Color, IcosahedronGeometry, InstancedMesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, Scene, Vector3 } from 'three';
import { DT } from '../sim/const';
import type { Bullet } from '../sim/state';

const MAX_PUFFS = 800;
/** Numbers kept per puff: position, velocity, colour, size, growth, age, life, weight. */
const FIELDS = 14;
const TOO_FAR = 1600;

const FIRE = [new Color(2.6, 1.5, 0.35), new Color(2.4, 0.75, 0.2), new Color(2.6, 2.1, 0.9)];
const SMOKE = [new Color(0x3b424c), new Color(0x575f69), new Color(0x7d858e)];
const WHITE = new Color(1.3, 1.35, 1.4);
const SPARK = new Color(3, 2.3, 0.8);
const DUST = new Color(0xc9b593);

const rand = (min: number, max: number): number => min + Math.random() * (max - min);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

/** All puffs share one draw and one block of memory. Nothing is created while playing. */
export class Effects {
  private readonly puffs = new InstancedMesh(
    new IcosahedronGeometry(1, 0),
    new MeshLambertMaterial({ flatShading: true }),
    MAX_PUFFS,
  );
  private readonly data = new Float32Array(MAX_PUFFS * FIELDS);
  /** Share of puffs to draw, from 0 to 1. Lower is faster. */
  amount = 1;
  private next = 0;
  private readonly tracers: InstancedMesh;
  private readonly spot = new Object3D();
  private readonly camera = new Vector3();
  private readonly mine = new Color(0xfff27a);
  private readonly theirs = new Color(0xff7a4a);

  constructor(scene: Scene, maxBullets: number) {
    this.tracers = new InstancedMesh(
      new BoxGeometry(0.34, 0.34, 12),
      new MeshBasicMaterial({ fog: false }),
      maxBullets,
    );
    for (let i = 0; i < MAX_PUFFS; i++) this.puffs.setColorAt(i, WHITE);
    for (let i = 0; i < maxBullets; i++) this.tracers.setColorAt(i, WHITE);
    this.puffs.count = this.tracers.count = 0;
    this.puffs.frustumCulled = this.tracers.frustumCulled = false;
    scene.add(this.puffs, this.tracers);
  }

  clear(): void {
    this.data.fill(0);
  }

  private puff(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    colour: Color, size: number, growth: number, life: number, weight = 0,
  ): void {
    if ((x - this.camera.x) ** 2 + (z - this.camera.z) ** 2 > TOO_FAR ** 2) return;
    if (this.amount < 1 && Math.random() > this.amount) return;
    const d = this.data;
    const o = this.next * FIELDS;
    this.next = (this.next + 1) % MAX_PUFFS;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = colour.r;
    d[o + 7] = colour.g;
    d[o + 8] = colour.b;
    d[o + 9] = size;
    d[o + 10] = growth;
    d[o + 11] = 0;
    d[o + 12] = life;
    d[o + 13] = weight;
  }

  hit(x: number, y: number, z: number): void {
    for (let i = 0; i < 6; i++) {
      this.puff(x, y, z, rand(-35, 35), rand(-20, 35), rand(-35, 35), SPARK, rand(0.25, 0.55), 0, rand(0.15, 0.35), 40);
    }
  }

  splash(x: number, y: number, z: number, water: boolean): void {
    for (let i = 0; i < 4; i++) {
      this.puff(x, y, z, rand(-5, 5), rand(8, 20), rand(-5, 5), water ? WHITE : DUST, rand(0.5, 1), 1, rand(0.3, 0.55), 35);
    }
  }

  damageSmoke(x: number, y: number, z: number, burning: boolean): void {
    this.puff(x, y, z, rand(-3, 3), rand(2, 7), rand(-3, 3), pick(SMOKE), rand(0.7, 1.1), 2.2, rand(0.6, 1));
    if (burning) this.puff(x, y, z, rand(-4, 4), rand(0, 6), rand(-4, 4), pick(FIRE), rand(0.8, 1.4), 0, rand(0.15, 0.35));
  }

  trail(x: number, y: number, z: number): void {
    this.puff(x, y, z, 0, 0, 0, WHITE, 0.26, 0, 0.45);
  }

  explode(x: number, y: number, z: number, overWater: boolean): void {
    for (let i = 0; i < 18; i++) {
      this.puff(x, y, z, rand(-26, 26), rand(-12, 32), rand(-26, 26), pick(FIRE), rand(2, 4.6), 3, rand(0.3, 0.7));
    }
    for (let i = 0; i < 14; i++) {
      this.puff(x, y, z, rand(-14, 14), rand(0, 22), rand(-14, 14), pick(SMOKE), rand(1.8, 3.4), 3.5, rand(0.9, 1.8));
    }
    for (let i = 0; i < 10; i++) {
      this.puff(x, y, z, rand(-45, 45), rand(5, 55), rand(-45, 45), pick(SMOKE), rand(0.4, 0.9), 0, rand(0.8, 1.5), 45);
    }
    if (!overWater) return;
    for (let i = 0; i < 14; i++) {
      this.puff(x, y, z, rand(-16, 16), rand(18, 46), rand(-16, 16), WHITE, rand(1, 2.2), 1.5, rand(0.7, 1.2), 45);
    }
  }

  collect(x: number, y: number, z: number, colour: Color): void {
    for (let i = 0; i < 16; i++) {
      this.puff(x, y, z, rand(-24, 24), rand(-24, 24), rand(-24, 24), colour, rand(0.5, 1), 0, rand(0.3, 0.6));
    }
  }

  /** `ours` tells which planes' shots are drawn in the friendly colour. */
  update(dt: number, bullets: readonly Bullet[], ours: (owner: number) => boolean, alpha: number, camera: Vector3): void {
    this.camera.copy(camera);
    const { data: d, spot, puffs, tracers } = this;
    let shown = 0;
    const colours = puffs.instanceColor!.array;
    for (let i = 0; i < MAX_PUFFS; i++) {
      const o = i * FIELDS;
      const life = d[o + 12]!;
      const age = (d[o + 11]! += dt);
      if (age >= life) continue;
      const drag = Math.exp(-2.2 * dt);
      d[o + 3]! *= drag;
      d[o + 4] = d[o + 4]! * drag - d[o + 13]! * dt;
      d[o + 5]! *= drag;
      d[o]! += d[o + 3]! * dt;
      d[o + 1]! += d[o + 4]! * dt;
      d[o + 2]! += d[o + 5]! * dt;
      const left = 1 - age / life;
      const size = (d[o + 9]! + d[o + 10]! * age) * Math.min(1, left * 2.2);
      spot.position.set(d[o]!, d[o + 1]!, d[o + 2]!);
      spot.rotation.set(i, i * 1.7 + age * 2, 0);
      spot.scale.setScalar(size);
      spot.updateMatrix();
      puffs.setMatrixAt(shown, spot.matrix);
      colours[shown * 3] = d[o + 6]!;
      colours[shown * 3 + 1] = d[o + 7]!;
      colours[shown * 3 + 2] = d[o + 8]!;
      shown++;
    }
    puffs.count = shown;
    puffs.instanceMatrix.needsUpdate = true;
    puffs.instanceColor!.needsUpdate = true;

    shown = 0;
    const behind = DT * (1 - alpha);
    for (const b of bullets) {
      if (!b.live) continue;
      spot.position.set(b.x - b.vx * behind, b.y - b.vy * behind, b.z - b.vz * behind);
      spot.scale.setScalar(1);
      spot.lookAt(spot.position.x + b.vx, spot.position.y + b.vy, spot.position.z + b.vz);
      spot.updateMatrix();
      tracers.setMatrixAt(shown, spot.matrix);
      tracers.setColorAt(shown, ours(b.owner) ? this.mine : this.theirs);
      shown++;
    }
    tracers.count = shown;
    tracers.instanceMatrix.needsUpdate = true;
    tracers.instanceColor!.needsUpdate = true;
  }
}

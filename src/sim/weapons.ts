import { angleOff, createLead, createMotion, leadShot, motionOf, type Aim } from './aim';
import { COMBAT, DT, SCORE, TICK_RATE } from './const';
import { clamp01 } from './math';
import { createPastPlane, pastPlane } from './past';
import type { Bullet, Fighter, World } from './state';
import { hitsObstacle, inCloud, isAboveLand, surfaceHeight } from './terrain';

const me = createMotion();
const them = createMotion();
const lead = createLead();
const best = createLead();
const was = createPastPlane();
const wasNext = createPastPlane();

export const createBullets = (): Bullet[] =>
  Array.from({ length: COMBAT.maxBullets }, () => ({ ...createMotion(), live: false, owner: 0, life: 0, damage: 0, lag: 0 }));

/** Runs one plane's gun for a tick. */
export function updateGun(world: World, f: Fighter, trigger: boolean): void {
  if (stepGun(f, trigger)) fire(world, f);
}

/** Heat, waiting and double damage only. Returns true when a shot leaves the gun. Prediction repeats this. */
export function stepGun(f: Fighter, trigger: boolean): boolean {
  f.doubleDamage = Math.max(0, f.doubleDamage - DT);
  if (f.overheated > 0) {
    f.overheated = Math.max(0, f.overheated - DT);
    f.heat = f.overheated / COMBAT.overheatLock;
    f.gunWait = 0;
    return false;
  }
  f.gunWait -= DT;
  if (!trigger) {
    f.gunWait = Math.max(0, f.gunWait);
    f.heat = Math.max(0, f.heat - DT / COMBAT.coolSeconds);
    return false;
  }
  const shoots = f.gunWait <= 0;
  if (shoots) f.gunWait += 1 / COMBAT.shotsPerSecond;
  f.heat = clamp01(f.heat + DT / COMBAT.overheatSeconds);
  if (f.heat >= 1) f.overheated = COMBAT.overheatLock;
  return shoots;
}

export function fire(world: World, f: Fighter): void {
  const b = world.bullets.find((o) => !o.live);
  if (!b) return;
  const aim = assistedAim(world, f);
  const side = f.leftGun ? -COMBAT.gunSpacing : COMBAT.gunSpacing;
  f.leftGun = !f.leftGun;

  motionOf(f, me);
  const flat = Math.cos(aim.pitch);
  const dx = Math.sin(aim.yaw) * flat;
  const dy = Math.sin(aim.pitch);
  const dz = -Math.cos(aim.yaw) * flat;
  // The guns sit on the wings, which tilt as the plane banks
  const across = Math.cos(f.roll) * side;
  b.x = f.x + Math.cos(f.yaw) * across + dx * COMBAT.gunForward;
  b.y = f.y - Math.sin(f.roll) * side + dy * COMBAT.gunForward;
  b.z = f.z + Math.sin(f.yaw) * across + dz * COMBAT.gunForward;
  b.vx = me.vx + dx * COMBAT.bulletSpeed;
  b.vy = me.vy + dy * COMBAT.bulletSpeed;
  b.vz = me.vz + dz * COMBAT.bulletSpeed;
  b.owner = f.id;
  b.life = COMBAT.bulletLife;
  b.damage = COMBAT.damage * (f.doubleDamage > 0 ? 2 : 1);
  b.lag = f.lag;
  b.live = true;
  world.events.push({ type: 'shot', plane: f.id, x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz });
}

/** Straight ahead, or bent to a target that is almost lined up. Bots aim for themselves. */
function assistedAim(world: World, f: Fighter): Aim {
  if (f.bot) return f;
  let closest: number = f.touch ? COMBAT.aimAssistTouch : COMBAT.aimAssist;
  let found = false;
  motionOf(f, me);
  for (const other of world.fighters) {
    if (other.team === f.team || !other.alive) continue;
    motionOf(f.lag ? pastPlane(world, other.id, f.lag, was) : other, them);
    if (inCloud(world.map, them.x, them.y, them.z)) continue;
    leadShot(me, them, lead);
    if (lead.time > COMBAT.bulletLife) continue;
    const off = angleOff(f, lead);
    if (off < closest) {
      closest = off;
      Object.assign(best, lead);
      found = true;
    }
  }
  return found ? best : f;
}

/**
 * Moves bullets, testing the whole path of each against the path of every plane.
 * `onHit` takes the health. Online clients leave it out, because only the server decides that.
 */
export function moveBullets(world: World, onHit?: typeof hurt): void {
  const { map } = world;
  for (const b of world.bullets) {
    if (!b.live) continue;
    const { team } = world.fighters[b.owner]!;
    const x = b.x + b.vx * DT;
    const y = b.y + b.vy * DT;
    const z = b.z + b.vz * DT;

    let first = 2;
    let victim: Fighter | null = null;
    for (const f of world.fighters) {
      if (!f.alive || f.team === team) continue;
      let when: number;
      if (b.lag) {
        pastPlane(world, f.id, b.lag + 1, was);
        pastPlane(world, f.id, b.lag, wasNext);
        when = timeOfHit(b.x - was.x, b.y - was.y, b.z - was.z, x - wasNext.x, y - wasNext.y, z - wasNext.z);
      } else {
        when = timeOfHit(b.x - f.fromX, b.y - f.fromY, b.z - f.fromZ, x - f.x, y - f.y, z - f.z);
      }
      if (when < first) {
        first = when;
        victim = f;
      }
    }

    // Two samples a tick are about 5 m apart, much closer than the thinnest obstacle
    for (let t = 0.5; t <= 1 && t <= first; t += 0.5) {
      const sx = b.x + (x - b.x) * t;
      const sy = b.y + (y - b.y) * t;
      const sz = b.z + (z - b.z) * t;
      const struck = hitsObstacle(map, sx, sy, sz, 0.1);
      if (!struck && isAboveLand(map, sx, sy, sz)) continue;
      const ground = surfaceHeight(map, sx, sz);
      if (!struck && sy > ground) continue;
      const water = sy <= ground && ground <= map.seaLevel;
      world.events.push({ type: 'splash', x: sx, y: Math.max(sy, ground), z: sz, water });
      victim = null;
      b.live = false;
      break;
    }

    if (victim) b.live = false;
    if (victim && onHit) {
      onHit(world, victim, b.damage, b.owner);
      world.events.push({
        type: 'hit',
        victim: victim.id,
        by: b.owner,
        x: b.x + (x - b.x) * first,
        y: b.y + (y - b.y) * first,
        z: b.z + (z - b.z) * first,
      });
    }
    b.x = x;
    b.y = y;
    b.z = z;
    b.life -= DT;
    if (b.life <= 0) b.live = false;
  }
}

/** When a point moving from a to b first enters the hit ball around the origin: 0 to 1, or 2 for a miss. */
export function timeOfHit(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const c = ax * ax + ay * ay + az * az - COMBAT.hitRadius ** 2;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy + dz * dz;
  const b = ax * dx + ay * dy + az * dz;
  const inside = b * b - a * c;
  if (b >= 0 || inside < 0) return 2;
  const t = (-b - Math.sqrt(inside)) / a;
  return t <= 1 ? t : 2;
}

/** Takes health but does not decide who is out. That happens once per tick, for everyone together. */
export function hurt(world: World, f: Fighter, amount: number, by: number): void {
  // Already finished by another bullet this tick
  if (f.health <= 0) return;
  const oldest = world.tick - SCORE.assistSeconds * TICK_RATE;
  f.recentDamage = f.recentDamage.filter((d) => d.tick >= oldest);
  f.recentDamage.push({ by, amount: Math.min(f.health, amount), tick: world.tick });
  f.health = Math.max(0, f.health - amount);
  f.lastHitBy = by;
  f.lastHitTick = world.tick;
}

import { angleOff, createLead, createMotion, leadShot, motionOf, type Lead } from '../sim/aim';
import { COMBAT } from '../sim/const';
import type { Fighter, World } from '../sim/state';
import { inCloud } from '../sim/terrain';

export interface Target {
  lead: Lead;
  /** Angle between the nose and the lead point. */
  off: number;
  /** Close enough to the nose for aim assist to bend shots onto it. */
  locked: boolean;
}

const SHOW_WITHIN = 0.55;
const me = createMotion();
const them = createMotion();
const lead = createLead();
const found: Target = { lead: createLead(), off: 0, locked: false };

/**
 * The enemy in range that is closest to the nose, and where to point to hit it.
 * `ahead` moves enemies along their course by that many seconds, for slow connections.
 */
export function findTarget(world: World, f: Fighter, ahead = 0): Target | null {
  if (!f.alive) return null;
  motionOf(f, me);
  found.off = SHOW_WITHIN;
  let any = false;
  for (const other of world.fighters) {
    if (other.team === f.team || !other.alive || inCloud(world.map, other.x, other.y, other.z)) continue;
    motionOf(other, them);
    them.x += them.vx * ahead;
    them.y += them.vy * ahead;
    them.z += them.vz * ahead;
    leadShot(me, them, lead);
    const off = angleOff(f, lead);
    if (lead.time > COMBAT.bulletLife || off >= found.off) continue;
    found.off = off;
    Object.assign(found.lead, lead);
    any = true;
  }
  found.locked = any && found.off < (f.touch ? COMBAT.aimAssistTouch : COMBAT.aimAssist);
  return any ? found : null;
}

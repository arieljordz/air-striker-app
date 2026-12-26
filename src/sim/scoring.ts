import { COMBAT, SCORE, TICK_RATE } from './const';
import { NOBODY, type Fighter, type World } from './state';

/** What the next elimination is multiplied by. */
export const multiplierOf = (f: Fighter): number => Math.min(SCORE.maxMultiplier, f.eliminations + 1);

/** Score decides, then eliminations. 0 means the planes are level. */
const compare = (a: Fighter, b: Fighter): number => b.score - a.score || b.eliminations - a.eliminations;

/** Order for the scoreboard: planes still flying first, then by finishing place. */
export function ranking(world: World): Fighter[] {
  const flying = (f: Fighter): number => (f.place === 0 ? 0 : f.place);
  return [...world.fighters].sort((a, b) => flying(a) - flying(b) || compare(a, b) || a.id - b.id);
}

/**
 * Runs once per tick for everyone together, so planes that fall in the same tick are treated the same.
 * Hands out eliminations, assists, places and the win.
 */
export function resolveEliminations(world: World): void {
  const fallen = world.fighters.filter((f) => !f.out && (!f.alive || f.health <= 0));
  if (!fallen.length) return;
  const { leader } = world;

  const outs = fallen.map((f) => {
    const cause = !f.alive ? ('crash' as const) : f.stormed ? ('storm' as const) : ('shot' as const);
    const recent = world.tick - f.lastHitTick <= COMBAT.crashCreditSeconds * TICK_RATE;
    f.alive = false;
    f.out = true;
    f.health = 0;
    return { f, cause, by: f.lastHitBy !== NOBODY && recent ? f.lastHitBy : null };
  });

  for (const { f, cause, by } of outs) {
    let points = 0;
    if (by !== null && !world.over) points = reward(world, f, by, f.id === leader);
    world.events.push({ type: 'out', victim: f.id, by, cause, points });
  }
  if (world.over) return;

  // Points from this tick count before places are decided
  const flying = world.fighters.filter((f) => f.alive);
  fallen.sort(compare);
  let place = 0;
  fallen.forEach((f, i) => {
    if (i === 0 || compare(fallen[i - 1]!, f) !== 0) place = flying.length + 1 + i;
    f.place = place;
  });
  if (flying.length <= 1) {
    for (const f of flying) f.place = 1;
    world.over = true;
  }
  const settled = world.over ? [...fallen, ...flying] : fallen;
  for (const f of settled) f.score += SCORE.places[f.place - 1] ?? 0;

  world.leader = findLeader(world);
  if (world.over) {
    world.events.push({ type: 'over', winners: world.fighters.filter((f) => f.place === 1).map((f) => f.id) });
  }
}

/** Gives the shooter and any helpers their points. Returns what the shooter earned. */
function reward(world: World, victim: Fighter, by: number, wasLeader: boolean): number {
  const shooter = world.fighters[by]!;
  const points = SCORE.elimination * multiplierOf(shooter) + (wasLeader ? SCORE.leaderBonus : 0);
  shooter.eliminations++;
  shooter.score += points;

  const since = world.tick - SCORE.assistSeconds * TICK_RATE;
  for (const helper of world.fighters) {
    if (helper.id === by || helper.id === victim.id) continue;
    let dealt = 0;
    for (const d of victim.recentDamage) if (d.by === helper.id && d.tick >= since) dealt += d.amount;
    if (dealt < SCORE.assistDamage) continue;
    helper.assists++;
    helper.score += SCORE.assist;
    world.events.push({ type: 'assist', plane: helper.id, victim: victim.id });
  }
  return points;
}

/** The flying plane with the most points. A level score does not take the crown from its holder. */
function findLeader(world: World): number {
  const holder = world.fighters[world.leader];
  let best = holder?.alive && holder.score > 0 ? holder : null;
  for (const f of world.fighters) if (f.alive && f.score > (best?.score ?? 0)) best = f;
  return best?.id ?? NOBODY;
}

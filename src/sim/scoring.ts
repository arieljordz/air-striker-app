import { COMBAT, SCORE, TICK_RATE } from './const';
import { NOBODY, type Fighter, type World } from './state';

/** What the next elimination is multiplied by. */
export const multiplierOf = (f: Fighter): number => Math.min(SCORE.maxMultiplier, f.eliminations + 1);

/** Score decides, then eliminations. 0 means the planes are level. */
type Points = Pick<Fighter, 'score' | 'eliminations'>;
const compare = (a: Points, b: Points): number => b.score - a.score || b.eliminations - a.eliminations;

/** What a team, or a plane on its own, has earned together. */
function totalOf(world: World, team: number): Points {
  const total = { score: 0, eliminations: 0 };
  for (const f of world.fighters) {
    if (f.team !== team) continue;
    total.score += f.score;
    total.eliminations += f.eliminations;
  }
  return total;
}

const compareTeams = (world: World, a: number, b: number): number => compare(totalOf(world, a), totalOf(world, b));

/**
 * Order for the scoreboard: planes still flying first, then by finishing place.
 * Teams stay together, with the winning or leading one first.
 */
export function ranking(world: World): Fighter[] {
  const teams = (a: Fighter, b: Fighter): number =>
    world.teams && a.team !== b.team ? compareTeams(world, a.team, b.team) || a.team - b.team : 0;
  return [...world.fighters].sort((a, b) => a.place - b.place || teams(a, b) || compare(a, b) || a.id - b.id);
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
  if (world.teams) decideTeams(world);
  else decidePlaces(world, fallen);

  world.leader = findLeader(world);
  if (world.over) {
    world.events.push({ type: 'over', winners: world.fighters.filter((f) => f.place === 1).map((f) => f.id) });
  }
}

/** The last team with a plane flying wins, and those already shot down share it. */
function decideTeams(world: World): void {
  const [red, blue] = [0, 1].map((team) => world.fighters.some((f) => f.alive && f.team === team));
  if (red && blue) return;
  world.over = true;
  // Both gone in the same tick: points decide, and level teams share the win
  const ahead = red !== blue ? (red ? -1 : 1) : compareTeams(world, 0, 1);
  for (const f of world.fighters) {
    f.place = ahead === 0 || f.team === (ahead < 0 ? 0 : 1) ? 1 : 2;
    if (f.place === 1) f.score += SCORE.teamWin;
  }
}

/** Everyone for themselves: gives places to the planes that just fell, and to the last one flying. */
function decidePlaces(world: World, fallen: Fighter[]): void {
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

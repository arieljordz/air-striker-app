import { ranking } from '../sim/scoring';
import type { World } from '../sim/state';
import { cssColour, TEAM_NAMES } from './fleet';

/** Fills a table with every plane in finishing order. Names are always written as text, never as HTML. */
export function fillScoreboard(body: HTMLTableSectionElement, world: World, me: number): void {
  const order = ranking(world);
  const rows = order.flatMap((f, i) => {
    const row = document.createElement('tr');
    row.classList.toggle('me', f.id === me);
    row.classList.toggle('gone', f.out);
    const cell = (text: string | number): HTMLTableCellElement => {
      const td = row.insertCell();
      td.textContent = String(text);
      return td;
    };
    cell(world.teams ? '' : f.place || '');
    const name = cell(f.name);
    name.style.setProperty('--plane', cssColour(world, f.id));
    if (f.bot) {
      const tag = document.createElement('small');
      tag.textContent = 'bot';
      name.append(' ', tag);
    }
    cell(f.score);
    cell(f.eliminations);
    cell(f.assists);
    if (!world.teams || order[i - 1]?.team === f.team) return [row];
    // Each team has a line of its own above its planes
    const side = order.filter((o) => o.team === f.team);
    const sum = (of: (o: (typeof side)[number]) => number): string => String(side.reduce((n, o) => n + of(o), 0));
    const head = document.createElement('tr');
    head.className = 'team';
    head.style.setProperty('--plane', cssColour(world, f.id));
    for (const text of [f.place ? String(f.place) : '', TEAM_NAMES[f.team]!, sum((o) => o.score), sum((o) => o.eliminations), sum((o) => o.assists)]) {
      head.insertCell().textContent = text;
    }
    return [head, row];
  });
  body.replaceChildren(...rows);
}

export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

import { ranking } from '../sim/scoring';
import type { World } from '../sim/state';
import { cssColour } from './fleet';

/** Fills a table with every plane in finishing order. Names are always written as text, never as HTML. */
export function fillScoreboard(body: HTMLTableSectionElement, world: World, me: number): void {
  const rows = ranking(world).map((f) => {
    const row = document.createElement('tr');
    row.classList.toggle('me', f.id === me);
    row.classList.toggle('gone', f.out);
    const cell = (text: string | number): HTMLTableCellElement => {
      const td = row.insertCell();
      td.textContent = String(text);
      return td;
    };
    cell(f.place || '');
    const name = cell(f.name);
    name.style.setProperty('--plane', cssColour(f.id));
    if (f.bot) {
      const tag = document.createElement('small');
      tag.textContent = 'bot';
      name.append(' ', tag);
    }
    cell(f.score);
    cell(f.eliminations);
    cell(f.assists);
    return row;
  });
  body.replaceChildren(...rows);
}

export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

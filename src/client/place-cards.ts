import { MAPS, type MapName } from '../shared/protocol';
import { PLACES } from '../sim/maps';

/** Fills an element with one card for each place: a picture, a name and a line about it. */
export function fillPlaceCards(box: HTMLElement, name: string, type: 'radio' | 'checkbox'): HTMLInputElement[] {
  return MAPS.map((id) => {
    const card = document.createElement('label');
    card.className = 'place';
    const input = document.createElement('input');
    Object.assign(input, { type, name, value: id });
    const face = document.createElement('span');
    const picture = document.createElement('img');
    Object.assign(picture, { src: `/places/${id}.webp`, alt: '', width: 320, height: 180, draggable: false });
    const title = document.createElement('b');
    title.textContent = PLACES[id].name;
    const about = document.createElement('small');
    about.textContent = PLACES[id].description;
    face.append(picture, title, about);
    card.append(input, face);
    box.append(card);
    return input;
  });
}

/** Place cards where several can be ticked, with an "Any place" switch. At least one is always chosen. */
export class PlacePicker {
  private readonly cards: HTMLInputElement[];

  constructor(box: HTMLElement, private readonly any: HTMLInputElement, chosen: readonly string[], changed: () => void) {
    this.cards = fillPlaceCards(box, 'find-place', 'checkbox');
    const known = this.cards.filter((c) => chosen.includes(c.value));
    this.tick(known.length ? known : this.cards);
    for (const card of this.cards) {
      card.addEventListener('change', () => {
        // From "Any", a tap on one card means only that one
        if (this.any.checked) this.tick([card]);
        else this.tick(this.cards.some((c) => c.checked) ? this.cards.filter((c) => c.checked) : this.cards);
        changed();
      });
    }
    any.addEventListener('change', () => {
      this.tick(this.cards);
      changed();
    });
  }

  private tick(chosen: HTMLInputElement[]): void {
    const all = chosen.length === this.cards.length;
    for (const card of this.cards) card.checked = !all && chosen.includes(card);
    this.any.checked = all;
  }

  get chosen(): MapName[] {
    return this.any.checked ? [...MAPS] : this.cards.filter((c) => c.checked).map((c) => c.value as MapName);
  }

  set disabled(on: boolean) {
    for (const input of [...this.cards, this.any]) input.disabled = on;
  }
}

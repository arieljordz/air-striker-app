import { randomInt } from 'node:crypto';

/** Never part of an ordinary name, so these count anywhere in it. */
const ANYWHERE = ['fuck', 'nigger', 'nigga', 'faggot', 'bitch', 'whore', 'hitler', 'rapist', 'putangina', 'asshole', 'motherf'];
/** These hide inside ordinary words and place names, so only a whole word counts. */
const WHOLE = ['cunt', 'shit', 'fag', 'rape', 'slut', 'cock', 'nazi', 'kkk', 'penis', 'puta', 'spic', 'kike', 'tranny', 'retard'];

const LOOKALIKES: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

/** Matches a word with any letter drawn out, but not with one missing. */
const stretched = (word: string): string => word.replace(/(.)\1*/g, (run, letter: string) => `${letter}{${run.length},}`);

const anywhere = new RegExp(ANYWHERE.map(stretched).join('|'));
const whole = new RegExp(`^(?:${WHOLE.map(stretched).join('|')})s?$`);

/** Swaps an offensive name for "Pilot" and a number. It catches the obvious ones, not every one. */
export function politeName(name: string): string {
  const plain = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[013457@$!]/g, (c) => LOOKALIKES[c]!);
  const letters = plain.replace(/[^\p{L}]/gu, '');
  const words = plain.split(/[^\p{L}]+/u);
  return anywhere.test(letters) || [letters, ...words].some((w) => whole.test(w)) ? `Pilot ${randomInt(100, 1000)}` : name;
}

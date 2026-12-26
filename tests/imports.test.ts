import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const src = resolve(import.meta.dirname, '../src');
const allowed: Record<string, string[]> = {
  shared: ['shared'],
  sim: ['sim', 'shared'],
  client: ['client', 'sim', 'shared'],
  server: ['server', 'sim', 'shared'],
};

const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => join(src, f));

const folderOf = (file: string): string => relative(src, file).split(/[\\/]/)[0]!;

test('folders only import what they are allowed to', () => {
  const broken: string[] = [];
  for (const file of files) {
    const folder = folderOf(file);
    const text = readFileSync(file, 'utf8');
    for (const [, target] of text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const ok = target!.startsWith('.')
        ? allowed[folder]!.includes(folderOf(resolve(dirname(file), target!)))
        : folder === 'client' || folder === 'server';
      if (!ok) broken.push(`${relative(src, file)} -> ${target}`);
    }
  }
  expect(files.length).toBeGreaterThan(5);
  expect(broken).toEqual([]);
});

test('the simulation never uses the browser, the clock or unseeded randomness', () => {
  const banned = /Math\.random|Date\.now|new Date|performance\.|\bwindow\b|\bdocument\b|\bfetch\(|setTimeout|WebSocket/;
  const broken = files.filter((f) => folderOf(f) === 'sim' && banned.test(readFileSync(f, 'utf8')));
  expect(broken).toEqual([]);
});

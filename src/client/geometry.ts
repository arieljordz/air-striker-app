import { BufferAttribute, Color, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Gives a shape one flat colour so many shapes can be merged into a single draw. */
export function tint(geometry: BufferGeometry, hex: number, keepPicture = false): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (!keepPicture) g.deleteAttribute('uv');
  const color = new Color(hex);
  const count = g.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  g.setAttribute('color', new BufferAttribute(colors, 3));
  return g;
}

export function merge(parts: BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

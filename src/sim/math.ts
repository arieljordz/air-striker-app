export const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);
export const clamp01 = (v: number): number => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Wraps an angle to -PI..PI. */
export function wrapAngle(a: number): number {
  const t = Math.PI * 2;
  a = (a + Math.PI) % t;
  return (a < 0 ? a + t : a) - Math.PI;
}

/** Share of the way to move towards a target in `dt`, whatever the frame rate. */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

export function smoothstep(t: number): number {
  t = clamp01(t);
  return t * t * (3 - 2 * t);
}

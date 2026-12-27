import type { IncomingMessage } from 'node:http';

/** Lets through `perSecond` on average, and up to `burst` at once after a pause. */
export class Allowance {
  private left: number;
  private last: number;

  constructor(
    private readonly perSecond: number,
    private readonly burst: number,
    now: number,
  ) {
    this.left = burst;
    this.last = now;
  }

  take(now: number): boolean {
    this.left = Math.min(this.burst, this.left + ((now - this.last) / 1000) * this.perSecond);
    this.last = now;
    if (this.left < 1) return false;
    this.left--;
    return true;
  }
}

/**
 * Only the game's own page may connect. `allowed` lists page addresses. Without it, as in
 * development, the page must come from the same host as the server.
 */
export function originAllowed(req: IncomingMessage, allowed: readonly string[]): boolean {
  const { origin, host } = req.headers;
  if (!origin || !host) return false;
  if (allowed.length) return allowed.includes(origin);
  try {
    return new URL(origin).hostname === new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
}

/**
 * Behind a hosting proxy every connection seems to come from the proxy, so its header is used.
 * A sender may be able to fake it, which only dodges the limit per address. The total still holds.
 */
export function addressOf(req: IncomingMessage, behindProxy: boolean): string {
  const forwarded = behindProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0]!.trim() : '';
  return forwarded || (req.socket.remoteAddress ?? 'unknown');
}

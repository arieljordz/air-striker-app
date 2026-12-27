/** A pretend bad connection, used in development and tests to see how online play copes. */
export interface LineSettings {
  /** Round trip in milliseconds. Each direction takes half. */
  delay: number;
  /** Up to this much extra, in milliseconds, picked at random for each message. */
  jitter: number;
  /** Share of messages lost, 0 to 1. */
  loss: number;
}

/**
 * Works out when each message arrives. WebSockets run on TCP, so nothing really goes missing and
 * the order never changes: a lost message is sent again, and everything behind it waits.
 */
export function createLine(line: LineSettings, random: () => number): (now: number) => number {
  let last = 0;
  return (now) => {
    let arrives = now + line.delay / 2 + random() * line.jitter;
    while (random() < line.loss) arrives += Math.max(200, line.delay * 1.5);
    last = Math.max(last, arrives);
    return last;
  };
}

/** Reads `?lag=150&jitter=30&loss=2` from a page address. Loss is a percentage. */
export function lineFrom(query: URLSearchParams): LineSettings | null {
  const read = (key: string, most: number): number => Math.min(most, Math.max(0, Number(query.get(key)) || 0));
  const line = { delay: read('lag', 2000), jitter: read('jitter', 1000), loss: read('loss', 50) / 100 };
  return line.delay || line.jitter || line.loss ? line : null;
}

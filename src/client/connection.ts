import { createLine, type LineSettings } from '../shared/bad-line';
import { PROTOCOL, SOCKET_PATH, type ClientMessage, type ServerMessage } from '../shared/protocol';

export type ConnectionState =
  | 'connecting'
  /** Taking long enough that the free server is probably asleep. */
  | 'waking'
  | 'open'
  /** Was open, and dropped. */
  | 'lost'
  /** Never opened, and has stopped trying. */
  | 'failed';

export interface ConnectionEvents {
  onState(state: ConnectionState): void;
  onMessage(message: ServerMessage): void;
  onBytes(bytes: Uint8Array): void;
}

const ATTEMPT_MS = 20_000;
const WAKING_AFTER_MS = 3000;
const GIVE_UP_MS = 180_000;
const LONGEST_PAUSE_MS = 8000;

/** Where the game server is, or null when this page was built without one. */
export function serverAddress(): string | null {
  const set = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
  if (set) return set.replace(/^http/, 'ws').replace(/\/+$/, '') + SOCKET_PATH;
  if (!import.meta.env.DEV) return null;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${SOCKET_PATH}`;
}

/** One connection to the server. Keeps trying while the server wakes up, but not after it has dropped. */
export class Connection {
  private socket: WebSocket | null = null;
  private state: ConnectionState = 'connecting';
  private readonly started = performance.now();
  private tries = 0;
  private retry = 0;
  private done = false;
  private readonly sendAt: ((now: number) => number) | null;
  private readonly hearAt: ((now: number) => number) | null;

  constructor(
    private readonly url: string,
    private readonly name: string,
    private readonly events: ConnectionEvents,
    badLine: LineSettings | null,
  ) {
    this.sendAt = badLine && createLine(badLine, Math.random);
    this.hearAt = badLine && createLine(badLine, Math.random);
    this.attempt();
  }

  send(message: ClientMessage | Uint8Array<ArrayBuffer>): void {
    const data = message instanceof Uint8Array ? message : JSON.stringify(message);
    this.later(this.sendAt, () => {
      if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(data);
    });
  }

  close(): void {
    this.done = true;
    clearTimeout(this.retry);
    this.socket?.close();
  }

  private later(line: ((now: number) => number) | null, act: () => void): void {
    if (!line) act();
    else setTimeout(act, line(performance.now()) - performance.now());
  }

  private become(state: ConnectionState): void {
    if (this.done || state === this.state) return;
    this.state = state;
    if (state === 'lost' || state === 'failed') this.close();
    this.events.onState(state);
  }

  private attempt(): void {
    if (this.done) return;
    const socket = new WebSocket(this.url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    const tooSlow = setTimeout(() => socket.close(), ATTEMPT_MS);
    const waking = setTimeout(() => this.become('waking'), WAKING_AFTER_MS);

    socket.onopen = () => this.send({ t: 'hello', v: PROTOCOL, name: this.name });
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      clearTimeout(tooSlow);
      clearTimeout(waking);
      this.later(this.hearAt, () => this.hear(data));
    };
    socket.onclose = () => {
      clearTimeout(tooSlow);
      clearTimeout(waking);
      if (this.done) return;
      if (this.state === 'open') return this.become('lost');
      if (performance.now() - this.started > GIVE_UP_MS) return this.become('failed');
      if (this.tries > 0) this.become('waking');
      this.retry = window.setTimeout(() => this.attempt(), Math.min(LONGEST_PAUSE_MS, 1000 * 1.6 ** this.tries++));
    };
  }

  private hear(data: string | ArrayBuffer): void {
    if (this.done) return;
    if (typeof data !== 'string') {
      this.events.onBytes(new Uint8Array(data));
      return;
    }
    const message = JSON.parse(data) as ServerMessage;
    if (message.t === 'welcome') this.become('open');
    this.events.onMessage(message);
  }
}

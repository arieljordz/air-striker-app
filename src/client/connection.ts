import { createLine, type LineSettings } from '../shared/bad-line';
import { MOVED, PROTOCOL, RESTARTING, SOCKET_PATH, type ClientMessage, type ServerMessage } from '../shared/protocol';

export type ConnectionState =
  | 'connecting'
  /** Taking long enough that the free server is probably asleep. */
  | 'waking'
  | 'open'
  /** Dropped or put down for a moment, and trying to get back in. */
  | 'returning'
  /** Was open, and could not get back in. */
  | 'lost'
  /** The same player connected somewhere else. */
  | 'moved'
  /** The server restarted, so every room is gone. */
  | 'restarted'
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
/** The server keeps a seat for 30 s after it notices, which can take a little while. */
const GIVE_UP_RETURN_MS = 50_000;
const RETURN_ATTEMPT_MS = 6000;
const LONGEST_RETURN_PAUSE_MS = 3000;
/** The server closes with this when it will not have the player back. */
const REFUSED = 1008;

/** Where the game server is, or null when this page was built without one. */
export function serverAddress(): string | null {
  const set = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
  if (set) return set.replace(/^http/, 'ws').replace(/\/+$/, '') + SOCKET_PATH;
  if (!import.meta.env.DEV) return null;
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${SOCKET_PATH}`;
}

/** One player's connection. Keeps trying while the server wakes up, and gets back in after a drop. */
export class Connection {
  state: ConnectionState = 'connecting';
  private socket: WebSocket | null = null;
  private since = performance.now();
  private tries = 0;
  private retry = 0;
  private done = false;
  private resting = false;
  private readonly sendAt: ((now: number) => number) | null;
  private readonly hearAt: ((now: number) => number) | null;

  constructor(
    private readonly url: string,
    private readonly name: string,
    /** Proves to the server who this is. Never shown or logged. */
    public key: string | null,
    private readonly events: ConnectionEvents,
    badLine: LineSettings | null,
  ) {
    this.sendAt = badLine && createLine(badLine, Math.random);
    this.hearAt = badLine && createLine(badLine, Math.random);
    this.attempt();
  }

  send(message: ClientMessage | Uint8Array<ArrayBuffer>): void {
    const { socket } = this;
    const data = message instanceof Uint8Array ? message : JSON.stringify(message);
    this.later(this.sendAt, () => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(data);
    });
  }

  /** Gives up the seat as well. */
  leave(): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ t: 'leave' } satisfies ClientMessage));
    this.close();
  }

  /** Hangs up while the phone is locked or shows another app. The server keeps the seat for a while. */
  rest(): void {
    if (this.done || this.resting) return;
    this.resting = true;
    this.hangUp();
    this.become('returning');
  }

  wake(): void {
    if (!this.resting) return;
    this.resting = false;
    this.startOver();
  }

  /** For when messages have stopped but the browser has not noticed. */
  redial(): void {
    if (this.done || this.resting) return;
    this.hangUp();
    this.become('returning');
    this.startOver();
  }

  private startOver(): void {
    this.since = performance.now();
    this.tries = 0;
    this.attempt();
  }

  private close(): void {
    this.done = true;
    this.hangUp();
  }

  private hangUp(): void {
    clearTimeout(this.retry);
    const { socket } = this;
    this.socket = null;
    socket?.close();
  }

  private later(line: ((now: number) => number) | null, act: () => void): void {
    if (!line) act();
    else setTimeout(act, line(performance.now()) - performance.now());
  }

  private become(state: ConnectionState): void {
    if (this.done || state === this.state) return;
    this.state = state;
    if (state === 'lost' || state === 'failed' || state === 'moved' || state === 'restarted') this.close();
    this.events.onState(state);
  }

  private attempt(): void {
    if (this.done || this.resting) return;
    const returning = this.state === 'returning';
    const socket = new WebSocket(this.url);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    const tooSlow = setTimeout(() => ended(0), returning ? RETURN_ATTEMPT_MS : ATTEMPT_MS);
    const waking = returning ? 0 : setTimeout(() => socket === this.socket && this.become('waking'), WAKING_AFTER_MS);
    const settle = (): void => {
      clearTimeout(tooSlow);
      clearTimeout(waking);
    };
    /** Also called when an attempt takes too long, because closing a stuck socket can take a while itself. */
    const ended = (code: number): void => {
      settle();
      if (socket !== this.socket) return;
      this.hangUp();
      this.dropped(code);
    };

    socket.onopen = () => {
      this.send({ t: 'hello', v: PROTOCOL, name: this.name, ...(this.key ? { key: this.key } : {}) });
    };
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      settle();
      this.later(this.hearAt, () => {
        if (socket === this.socket) this.hear(data);
      });
    };
    socket.onclose = ({ code }) => ended(code);
  }

  private dropped(code: number): void {
    if (this.done) return;
    if (code === MOVED) return this.become('moved');
    if (code === RESTARTING && (this.state === 'open' || this.state === 'returning')) return this.become('restarted');
    const waited = performance.now() - this.since;
    if (this.state === 'open') {
      if (code === REFUSED) return this.become('lost');
      this.become('returning');
      return this.startOver();
    }
    if (this.state === 'returning') {
      if (waited > GIVE_UP_RETURN_MS) return this.become('lost');
      this.again(300, LONGEST_RETURN_PAUSE_MS);
      return;
    }
    if (waited > GIVE_UP_MS) return this.become('failed');
    if (this.tries > 0) this.become('waking');
    this.again(1000, LONGEST_PAUSE_MS);
  }

  private again(first: number, longest: number): void {
    this.retry = window.setTimeout(() => this.attempt(), Math.min(longest, first * 1.6 ** this.tries++));
  }

  private hear(data: string | ArrayBuffer): void {
    if (this.done) return;
    if (typeof data !== 'string') {
      this.events.onBytes(new Uint8Array(data));
      return;
    }
    const message = JSON.parse(data) as ServerMessage;
    if (message.t === 'welcome') {
      this.key = message.key;
      this.become('open');
    }
    this.events.onMessage(message);
  }
}

import type { InputPacket, SentInput } from '../shared/protocol';

const NEUTRAL: SentInput = { steerX: 0, steerY: 0, fire: false, boost: false, touch: false };
/** Inputs to hold before starting, to ride out uneven arrival. */
const START_WITH = 3;
/** The most inputs kept. More than this means the sender is far ahead or misbehaving. */
const MOST = 60;
/** Ticks without input before the plane flies straight on. */
const GIVE_UP = 20;
/** How often the wait may grow by one tick when inputs keep arriving late. */
const GROW_EVERY = 15;
/** How often the wait may shrink by one tick when inputs arrive early. */
const SHRINK_EVERY = 120;
const SPARE = 3;
/** Ticks without input before a bot should take over. */
const SILENT = 90;

export interface NextInput {
  input: SentInput;
  /** The server tick the player was looking at. */
  view: number;
}

/**
 * Hands out one input per tick, in order. Every input belongs to one tick: if it arrives after that
 * tick was played, it is dropped, so sending faster or in bursts never moves a plane faster.
 */
export class InputQueue {
  /** The last input used. Sent back so the client knows what to replay. */
  ack = 0;
  private readonly waiting = new Map<number, NextInput>();
  private started = false;
  private lastUsed: NextInput = { input: NEUTRAL, view: 0 };
  private missing = 0;
  private sinceGrow = 0;
  private sinceShrink = 0;
  private leastSpare = MOST;

  /** `asleep` counts the player as silent until their first inputs arrive. */
  constructor(
    private readonly round: number,
    asleep = false,
  ) {
    if (asleep) this.missing = SILENT;
  }

  get silent(): boolean {
    return this.missing >= SILENT;
  }

  get length(): number {
    return this.waiting.size;
  }

  add(packet: InputPacket): void {
    if (packet.round !== (this.round & 255)) return;
    packet.inputs.forEach((input, i) => {
      const id = packet.first + i;
      if (id > this.ack && id <= this.ack + MOST) this.waiting.set(id, { input, view: packet.view + i });
    });
  }

  next(): NextInput {
    if (!this.started) {
      if (this.waiting.size < START_WITH) {
        this.missing++;
        return this.lastUsed;
      }
      this.started = true;
      this.ack = Math.min(...this.waiting.keys()) - 1;
    }
    this.sinceGrow++;
    this.sinceShrink++;

    let found = this.waiting.get(this.ack + 1);
    if (!found) {
      this.missing++;
      this.leastSpare = 0;
      if (this.sinceGrow >= GROW_EVERY && this.missing < GIVE_UP) {
        // Play one extra tick without using up an input, which gives later ones more time to arrive
        this.sinceGrow = 0;
      } else {
        this.ack++;
      }
      if (this.missing >= GIVE_UP) return { input: NEUTRAL, view: this.lastUsed.view + this.missing };
      return { input: this.lastUsed.input, view: this.lastUsed.view + this.missing };
    }

    this.take(this.ack + 1);
    this.leastSpare = Math.min(this.leastSpare, this.waiting.size);
    if (this.sinceShrink >= SHRINK_EVERY) {
      // After a long hold-up many inputs may be waiting. Half of them go at once.
      for (let drop = Math.ceil((this.leastSpare - SPARE) / 2); drop > 0; drop--) {
        const after = this.waiting.get(this.ack + 1);
        if (!after) break;
        this.take(this.ack + 1);
        found = after;
      }
      this.sinceShrink = 0;
      this.leastSpare = MOST;
    }
    this.missing = 0;
    this.lastUsed = found;
    return found;
  }

  private take(id: number): void {
    this.waiting.delete(id);
    this.ack = id;
  }
}

/** From best looking to fastest. */
export const LEVELS = [
  { share: 1, cap: 2, effects: 1, extras: true },
  { share: 1, cap: 1.5, effects: 0.75, extras: true },
  { share: 0.8, cap: 1, effects: 0.5, extras: false },
  { share: 0.6, cap: 0.75, effects: 0.35, extras: false },
] as const;

export const QUALITY_CHOICES = { high: 0, medium: 1, low: 2 } as const;

/** Drawn pixels for each pixel of the page. */
export const pixelsAt = (level: number, screen: number): number =>
  Math.min(screen * LEVELS[level]!.share, LEVELS[level]!.cap);

/** Seconds of frames to average before deciding anything. */
const WINDOW = 2;
const TOO_SLOW = 1 / 45;
const SMOOTH = 1 / 55;
/** Longer frames are pauses, such as another tab, and say nothing about speed. */
const PAUSE = 0.25;
const FIRST_WAIT = 20;
const LONGEST_WAIT = 320;
/** A raise that turns slow within this many seconds was a mistake. */
const TRIAL = 12;
const HOLD = 90;

/** Lowers quality when frames get slow, and tries raising it again after a long smooth stretch. */
export class AutoQuality {
  private time = 0;
  private frames = 0;
  private smooth = 0;
  private wait = FIRST_WAIT;
  private sinceRaise = Infinity;
  /** The average frame before each drop that has not helped yet. */
  private noHelp: number[] = [];
  private hold = 0;

  constructor(public level: number) {}

  /** Starts measuring afresh, for example after loading a place. */
  reset(): void {
    this.time = this.frames = this.smooth = 0;
  }

  /** Call for every frame shown. Returns true when the level changed. */
  frame(seconds: number): boolean {
    if (seconds > PAUSE) {
      this.reset();
      return false;
    }
    this.time += seconds;
    this.frames++;
    this.sinceRaise += seconds;
    this.hold -= seconds;
    if (this.time < WINDOW) return false;
    const average = this.time / this.frames;
    this.time = this.frames = 0;
    return average > TOO_SLOW ? this.lower(average) : this.keep(average);
  }

  private lower(average: number): boolean {
    this.smooth = 0;
    if (this.noHelp.length && average < this.noHelp.at(-1)! * 0.92) this.noHelp = [];
    if (this.hold > 0) return false;
    if (this.noHelp.length === 2) {
      // Something else sets the pace, such as a battery saver at 30 frames, so looks come back
      this.level -= 2;
      this.noHelp = [];
      this.hold = HOLD;
      return true;
    }
    if (this.level >= LEVELS.length - 1) return false;
    if (this.sinceRaise < TRIAL) this.wait = Math.min(this.wait * 2, LONGEST_WAIT);
    this.sinceRaise = Infinity;
    this.noHelp.push(average);
    this.level++;
    return true;
  }

  private keep(average: number): boolean {
    this.noHelp = [];
    this.smooth = average < SMOOTH ? this.smooth + WINDOW : 0;
    if (this.smooth < this.wait || this.level === 0) return false;
    this.smooth = this.sinceRaise = 0;
    this.level--;
    return true;
  }
}

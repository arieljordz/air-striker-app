import { steerTowards, type Aim } from '../sim/aim';
import { idleInput, type Plane, type PlaneInput } from '../sim/flight';
import { clamp, damp } from '../sim/math';
import { saved } from './saved';
import { holdAim, moveAim, stickValue } from './steering';

type Mode = 'mouse' | 'keys' | 'touch';

const STEER_KEYS: Record<string, [number, number]> = {
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
};
const BOOST_KEYS = ['ShiftLeft', 'ShiftRight', 'KeyE'];
const KEY_RESPONSE = 9;
const STICK_RADIUS = 56;

/** 1, or -1 when the player wants up and down swapped. */
const upright = (): number => (saved.invert ? -1 : 1);

/** Turns mouse, keyboard and touch into the same input a bot would produce. */
export class Controls {
  readonly input: PlaneInput = idleInput();
  readonly aim: Aim = { yaw: 0, pitch: 0 };
  mode: Mode = 'mouse';
  /** Controls do nothing while menus are open. */
  active = false;

  private readonly keys = new Set<string>();
  private readonly stick = { x: 0, y: 0 };
  private stickPointer: number | null = null;
  private stickStart = { x: 0, y: 0 };
  private mouseBoost = false;
  private mouseFire = false;
  private touchBoost = false;
  private touchFire = false;
  /** Used when the browser will not lock the pointer: distance from the screen centre. */
  private cursor = { x: 0, y: 0 };
  private wasLocked = false;

  constructor(
    private readonly surface: HTMLElement,
    private readonly plane: () => Plane,
    onPause: () => void,
  ) {
    addEventListener('keydown', (e) => this.onKey(e, true));
    addEventListener('keyup', (e) => this.onKey(e, false));
    addEventListener('blur', () => this.release());

    surface.addEventListener('mousemove', (e) => {
      if (!this.active || this.mode === 'touch') return;
      this.mode = 'mouse';
      if (this.locked) {
        moveAim(this.aim, this.plane(), e.movementX * saved.sensitivity, e.movementY * saved.sensitivity * upright());
      } else {
        this.cursor = { x: e.clientX - innerWidth / 2, y: e.clientY - innerHeight / 2 };
      }
    });
    surface.addEventListener('mousedown', (e) => {
      if (!this.active) return;
      if (e.button === 2) this.mouseBoost = true;
      if (e.button === 0 && this.mode !== 'touch') this.mouseFire = true;
      if (this.mode !== 'touch' && !this.locked) this.lockPointer();
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 2) this.mouseBoost = false;
      if (e.button === 0) this.mouseFire = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      if (this.wasLocked && !this.locked && this.active) onPause();
      this.wasLocked = this.locked;
    });
    this.bindTouch();
  }

  get locked(): boolean {
    return document.pointerLockElement === this.surface;
  }

  /** Browsers may refuse, for example just after Esc. Steering then follows the visible cursor. */
  async lockPointer(): Promise<void> {
    try {
      await this.surface.requestPointerLock();
    } catch {
      this.cursor = { x: 0, y: 0 };
    }
  }

  start(): void {
    this.release();
    this.active = true;
    this.centreAim();
  }

  stop(): void {
    this.active = false;
    this.release();
    if (this.locked) document.exitPointerLock();
  }

  centreAim(): void {
    const p = this.plane();
    this.aim.yaw = p.yaw;
    this.aim.pitch = p.pitch;
  }

  /** Called once per tick. */
  update(dt: number): PlaneInput {
    const plane = this.plane();
    const { input } = this;
    let x = 0;
    let y = 0;
    for (const key of this.keys) {
      const steer = STEER_KEYS[key];
      if (steer) {
        x += steer[0];
        y += steer[1];
        this.mode = 'keys';
      }
    }

    if (this.mode === 'mouse') {
      if (!this.locked) {
        const reach = (innerHeight * 0.42) / saved.sensitivity;
        this.aim.yaw = plane.yaw + clamp(this.cursor.x / reach, -1, 1) * 0.6;
        this.aim.pitch = plane.pitch - clamp(this.cursor.y / reach, -1, 1) * 0.6 * upright();
      }
      holdAim(this.aim, plane);
      const steer = steerTowards(this.aim, plane);
      input.steerX = steer.x;
      input.steerY = steer.y;
    } else {
      if (this.mode === 'touch') ({ x, y } = this.stick);
      y *= upright();
      const follow = this.mode === 'touch' ? 1 : damp(KEY_RESPONSE, dt);
      input.steerX += (clamp(x, -1, 1) - input.steerX) * follow;
      input.steerY += (clamp(y, -1, 1) - input.steerY) * follow;
      this.centreAim();
    }
    input.fire = this.mouseFire || this.touchFire || this.keys.has('Space');
    input.boost = this.mouseBoost || this.touchBoost || BOOST_KEYS.some((k) => this.keys.has(k));
    return input;
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (!down) {
      this.keys.delete(e.code);
      return;
    }
    if (!this.active || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code in STEER_KEYS || BOOST_KEYS.includes(e.code) || e.code === 'Space' || e.code === 'Tab') {
      e.preventDefault();
      this.keys.add(e.code);
    }
  }

  private release(): void {
    this.keys.clear();
    this.mouseBoost = this.mouseFire = false;
    this.touchBoost = this.touchFire = false;
    this.stick.x = this.stick.y = 0;
    this.stickPointer = null;
    this.cursor = { x: 0, y: 0 };
    Object.assign(this.input, idleInput());
    document.getElementById('stick')?.classList.remove('held');
    document.getElementById('boost-button')?.classList.remove('held');
    document.getElementById('fire-button')?.classList.remove('held');
  }

  private bindTouch(): void {
    const stickEl = document.getElementById('stick')!;
    const knob = document.getElementById('knob')!;

    this.surface.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      this.mode = 'touch';
      document.body.classList.add('touch');
      const fromThumb = saved.leftHanded ? innerWidth - e.clientX : e.clientX;
      if (!this.active || this.stickPointer !== null || fromThumb > innerWidth * 0.6) return;
      this.stickPointer = e.pointerId;
      this.stickStart = { x: e.clientX, y: e.clientY };
      this.surface.setPointerCapture(e.pointerId);
      stickEl.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      knob.style.transform = '';
      stickEl.classList.add('held');
    });
    this.surface.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointer) return;
      const dx = e.clientX - this.stickStart.x;
      const dy = e.clientY - this.stickStart.y;
      Object.assign(this.stick, stickValue(dx, dy, STICK_RADIUS / saved.sensitivity));
      const shown = Math.min(1, STICK_RADIUS / Math.max(1, Math.hypot(dx, dy)));
      knob.style.transform = `translate(${dx * shown}px, ${dy * shown}px)`;
    });
    const endStick = (e: PointerEvent): void => {
      if (e.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.stick.x = this.stick.y = 0;
      stickEl.classList.remove('held');
    };
    this.surface.addEventListener('pointerup', endStick);
    this.surface.addEventListener('pointercancel', endStick);

    this.bindButton('boost-button', (on) => (this.touchBoost = on));
    this.bindButton('fire-button', (on) => (this.touchFire = on));
  }

  private bindButton(id: string, set: (on: boolean) => void): void {
    const button = document.getElementById(id)!;
    const change = (down: boolean) => (e: PointerEvent) => {
      e.preventDefault();
      if (down) button.setPointerCapture(e.pointerId);
      const on = down && this.active;
      set(on);
      button.classList.toggle('held', on);
    };
    button.addEventListener('pointerdown', change(true));
    button.addEventListener('pointerup', change(false));
    button.addEventListener('pointercancel', change(false));
  }
}

import { Vector3, type PerspectiveCamera, type WebGLRenderer } from 'three';
import type { Aim } from '../sim/aim';
import { COMBAT, ROUND, stormTimes, type StormPace } from '../sim/const';
import type { Room } from '../sim/room';
import type { Fighter, World } from '../sim/state';
import { gunsLocked, outsideStorm, timeOf } from '../sim/storm';
import { inCloud } from '../sim/terrain';
import { planesLeft } from '../sim/world';
import type { PlaneView } from './camera';
import { cssColour, PLANE_COLOURS } from './fleet';
import { Radar } from './radar';
import type { Target } from './targeting';

const ARROWS_WITHIN = 1100;
const FEED_LINES = 4;
const FEED_MS = 6000;
const el = (id: string): HTMLElement => document.getElementById(id)!;

/** Writes to the page only when a value changes. */
function field(id: string): (text: string) => void {
  const node = el(id);
  let last: string | null = null;
  return (text) => {
    if (text !== last) node.textContent = last = text;
  };
}

function bar(id: string): (value: number, state?: string) => void {
  const box = el(id);
  const fill = box.querySelector<HTMLElement>('.fill')!;
  return (value, state = '') => {
    fill.style.transform = `scaleX(${value.toFixed(3)})`;
    if (box.dataset.state !== state) box.dataset.state = state;
  };
}

const minutes = (seconds: number): string => {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function stormText(time: number, pace: StormPace): string {
  const { startAt, closedAt, finalAt } = stormTimes(pace);
  if (time < startAt) return `Storm in ${minutes(startAt - time)}`;
  if (time < closedAt) return `Storm closes in ${minutes(closedAt - time)}`;
  if (time < finalAt) return `Health drains in ${minutes(finalAt - time)}`;
  return 'Everyone is losing health';
}

/** Plays a CSS animation again from the start. */
function replay(node: HTMLElement, name: string): void {
  node.classList.remove(name);
  void node.offsetWidth;
  node.classList.add(name);
}

export class Hud {
  private readonly speed = field('speed');
  private readonly height = field('height');
  private readonly left = field('left');
  private readonly score = field('score');
  private readonly multiplier = field('multiplier');
  private readonly stormClock = field('storm-clock');
  private readonly count = field('count');
  private readonly radar = new Radar(el('radar') as HTMLCanvasElement);
  private readonly feedBox = el('feed');
  private readonly warning = field('warning');
  private readonly extra = field('extra');
  private readonly debugText = field('debug');
  private readonly health = bar('health');
  private readonly boost = bar('boost');
  private readonly heat = bar('heat');
  private readonly aimMark = el('aim');
  private readonly noseMark = el('nose');
  private readonly leadMark = el('lead');
  private readonly hurtEdge = el('hurt');
  private readonly toastBox = el('toast');
  private readonly debugBox = el('debug');
  private readonly foes: HTMLElement[];
  private painted: World | null = null;
  private readonly point = new Vector3();
  private debugOn = new URLSearchParams(location.search).has('debug');
  private frames = 0;
  private slowest = 0;
  private since = 0;

  constructor() {
    this.debugBox.hidden = !this.debugOn;
    this.foes = PLANE_COLOURS.map(() => {
      const node = document.createElement('div');
      node.className = 'foe';
      el('foes').append(node);
      return node;
    });
    addEventListener('keydown', (e) => {
      if (e.code !== 'Backquote') return;
      this.debugOn = !this.debugOn;
      this.debugBox.hidden = !this.debugOn;
    });
  }

  toast(text: string): void {
    this.toastBox.textContent = text;
    replay(this.toastBox, 'show');
  }

  /** Adds a line to the list of eliminations. */
  feed(text: string, mine: boolean): void {
    const line = document.createElement('li');
    line.textContent = text;
    line.classList.toggle('mine', mine);
    this.feedBox.append(line);
    while (this.feedBox.children.length > FEED_LINES) this.feedBox.firstElementChild!.remove();
    setTimeout(() => line.remove(), FEED_MS);
  }

  clearFeed(): void {
    this.feedBox.replaceChildren();
    this.toastBox.classList.remove('show');
  }

  confirmHit(): void {
    replay(this.noseMark, 'hit');
  }

  hurt(): void {
    replay(this.hurtEdge, 'show');
  }

  /** `me` is the plane on screen: the player's own, or the one being watched. */
  update(
    room: Readonly<Room>,
    me: Fighter,
    flying: boolean,
    views: (id: number) => PlaneView,
    camera: PerspectiveCamera,
    aim: Aim | null,
    target: Target | null,
    multiplier: number,
  ): void {
    const { world } = room;
    const view = views(me.id);
    const time = timeOf(world);
    const counting = room.phase === 'countdown';
    this.score(String(me.score));
    this.multiplier(`Next elimination x${multiplier}${world.leader === me.id ? ', leading' : ''}`);
    this.stormClock(counting ? `Round ${room.round}` : stormText(time, world.pace));
    this.count(counting ? String(Math.ceil(room.clock)) : time < 0.8 && flying ? 'Go!' : '');
    this.radar.draw(world, me.id, view, views);
    this.speed(String(Math.round(view.speed * 3.6)));
    this.height(String(Math.round(view.y)));
    const ours = world.fighters.filter((f) => f.alive && f.team === me.team).length;
    this.left(world.teams ? `${ours} v ${planesLeft(world) - ours}` : String(planesLeft(world)));
    this.warning(!me.alive || !flying ? '' : me.outOfBounds ? 'Turn back' : outsideStorm(world.storm, me.x, me.z) ? 'Get back inside the storm wall' : '');
    this.extra(
      !counting && gunsLocked(world)
        ? `Guns ready in ${Math.ceil(ROUND.gunLockSeconds - time)}`
        : me.doubleDamage > 0
          ? `Double damage ${Math.ceil(me.doubleDamage)}`
          : '',
    );
    const health = me.health / COMBAT.health;
    this.health(health, health < 0.4 ? 'low' : '');
    this.boost(me.boost, me.boostSpent ? 'low' : me.boosting ? 'on' : '');
    this.heat(me.heat, me.overheated > 0 ? 'low' : me.heat > 0.7 ? 'hot' : '');
    this.markAim(this.noseMark, view, me.alive && flying ? view : null, camera);
    this.markAim(this.aimMark, view, me.alive ? aim : null, camera);
    this.markAim(this.leadMark, view, target?.lead ?? null, camera);
    this.leadMark.classList.toggle('locked', !!target?.locked);
    if (this.painted !== world) {
      this.painted = world;
      world.fighters.forEach((f) => this.foes[f.id]!.style.setProperty('--foe', cssColour(world, f.id)));
    }
    this.foes.forEach((node, id) => {
      const f = world.fighters[id];
      const friend = f?.team === me.team;
      node.classList.toggle('friend', friend);
      node.classList.toggle('leader', id === world.leader);
      this.markFoe(node, id !== me.id && f?.alive && me.alive && (friend || !inCloud(world.map, f.x, f.y, f.z)) ? views(id) : null, view, camera);
    });
  }

  /** Shows a direction from the plane as a point on the screen. */
  private markAim(node: HTMLElement, from: PlaneView, aim: Aim | null, camera: PerspectiveCamera): void {
    if (aim) {
      const reach = 400;
      const flat = Math.cos(aim.pitch) * reach;
      this.point
        .set(from.x + Math.sin(aim.yaw) * flat, from.y + Math.sin(aim.pitch) * reach, from.z - Math.cos(aim.yaw) * flat)
        .project(camera);
    }
    const on = aim !== null && this.point.z < 1;
    node.style.visibility = on ? '' : 'hidden';
    if (on) this.move(node, this.point.x, this.point.y, 0);
  }

  /** A pointer above enemies on screen, or an arrow at the edge towards near ones that are not. */
  private markFoe(node: HTMLElement, foe: PlaneView | null, me: PlaneView, camera: PerspectiveCamera): void {
    const distance = foe ? Math.hypot(foe.x - me.x, foe.y - me.y, foe.z - me.z) : 0;
    let on = foe !== null;
    if (foe) {
      const p = this.point.set(foe.x, foe.y + 5 + distance * 0.012, foe.z).applyMatrix4(camera.matrixWorldInverse);
      const ahead = p.z < 0;
      const angle = Math.atan2(p.y, p.x);
      p.applyMatrix4(camera.projectionMatrix);
      const inside = ahead && Math.abs(p.x) < 0.96 && Math.abs(p.y) < 0.94;
      if (inside) {
        this.move(node, p.x, p.y, Math.PI);
      } else {
        on = distance < ARROWS_WITHIN;
        this.move(node, Math.cos(angle) * 0.88, Math.sin(angle) * 0.8, Math.PI / 2 - angle);
      }
      node.classList.toggle('edge', !inside);
      node.style.opacity = String(Math.max(0.45, 1 - distance / 2200));
    }
    node.style.visibility = on ? '' : 'hidden';
  }

  private move(node: HTMLElement, x: number, y: number, turn: number): void {
    const px = (x * 0.5 + 0.5) * innerWidth;
    const py = (0.5 - y * 0.5) * innerHeight;
    node.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) rotate(${turn.toFixed(2)}rad)`;
  }

  debug(frameSeconds: number, workMs: number, renderer: WebGLRenderer, more = ''): void {
    this.frames++;
    this.slowest = Math.max(this.slowest, frameSeconds);
    this.since += frameSeconds;
    if (this.since < 0.5) return;
    if (this.debugOn) {
      const { calls, triangles } = renderer.info.render;
      this.debugText(
        `${Math.round(this.frames / this.since)} fps\n` +
          `slowest frame ${(this.slowest * 1000).toFixed(0)} ms\n` +
          `script ${workMs.toFixed(1)} ms\n` +
          `${calls} draws, ${Math.round(triangles / 1000)}k triangles\n` +
          `${renderer.domElement.width} x ${renderer.domElement.height}${more}`,
      );
    }
    this.frames = this.slowest = this.since = 0;
  }
}

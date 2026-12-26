import { Scene, WebGLRenderer } from 'three';
import { APP_NAME } from '../shared/app';
import { BOT_SKILL, COMBAT, DT } from '../sim/const';
import { idleInput, type PlaneInput } from '../sim/flight';
import { coralIslands } from '../sim/maps/coral-islands';
import type { BotSkill, Fighter, GameEvent, World } from '../sim/state';
import { createWorld, planesLeft, stepWorld } from '../sim/world';
import { ChaseCamera } from './camera';
import { Controls } from './controls';
import { Effects } from './effects';
import { Fleet } from './fleet';
import { Hud } from './hud';
import { PICKUP_COLOURS, PickupModels } from './pickup-models';
import { buildScenery } from './scenery';
import { findTarget, type Target } from './targeting';
import './style.css';

/** `over` means the player is out or has won. The fight goes on behind the message. */
type Screen = 'title' | 'flying' | 'paused' | 'over';

const PLAYER = 0;
const BOT_NAMES = ['Biscuit', 'Marmalade', 'Domino', 'Pepper', 'Waffles', 'Comet', 'Tumbleweed'];
const PICKUP_TEXT = { repair: 'Repaired', boost: 'Full boost', double: 'Double damage' };
const END_DELAY = 1.4;
const MAX_TICKS_PER_FRAME = 6;
const map = coralIslands;
/** The title screen plane circles the main island. */
const TITLE_START = { x: -520, y: 95, z: 0, yaw: 0 };
const TITLE_INPUT = { ...idleInput(), steerX: 0.146 };
const VICTORY_INPUT = { ...idleInput(), steerX: 0.3, steerY: 0.12 };

document.title = APP_NAME;
document.getElementById('name')!.textContent = APP_NAME;

const stage = document.getElementById('stage')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const againButton = document.getElementById('again') as HTMLButtonElement;
const endTitle = document.getElementById('end-title')!;
const endText = document.getElementById('end-text')!;
const coarse = matchMedia('(pointer: coarse)');
const portraitPhone = matchMedia('(orientation: portrait) and (pointer: coarse)');
document.body.classList.toggle('touch', coarse.matches);

/** Until there is a practice menu, bot skill comes from the address: ?bots=easy, normal or hard. */
const wanted = new URLSearchParams(location.search).get('bots') ?? '';
const botSkill: BotSkill = Object.hasOwn(BOT_SKILL, wanted) ? (wanted as BotSkill) : 'normal';

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
stage.append(renderer.domElement);

const scene = new Scene();
const scenery = buildScenery(scene, map);
const pickups = new PickupModels(scene, map);
const effects = new Effects(scene, COMBAT.maxBullets);
const fleet = new Fleet(scene, map, effects);
const chase = new ChaseCamera(map);
const hud = new Hud();

let screen: Screen = 'title';
let world: World = titleWorld();
/** Seconds since the player was shot down or won, or null while still fighting. */
let ending: number | null = null;
let autoFireResting = false;
let target: Target | null = null;

const player = (): Fighter => world.fighters[PLAYER]!;
const viewOf = (id: number) => fleet.view(id);
const planes = (n: number): string => `${n} ${n === 1 ? 'plane' : 'planes'}`;
const controls = new Controls(stage, player, pause);

function titleWorld(): World {
  const w = createWorld(map, 1, [{ name: '' }]);
  Object.assign(w.fighters[PLAYER]!, TITLE_START);
  return w;
}

function setScreen(next: Screen): void {
  screen = next;
  document.body.dataset.screen = next;
  playButton.textContent = next === 'paused' ? 'Keep flying' : 'Fly';
}

function enter(next: World): void {
  world = next;
  ending = null;
  target = null;
  autoFireResting = false;
  effects.clear();
  fleet.reset(world);
  chase.snap(player());
}

function startFight(): void {
  const bots = BOT_NAMES.map((name) => ({ name, bot: botSkill }));
  enter(createWorld(map, Date.now(), [{ name: 'You' }, ...bots]));
  fly();
}

function fly(): void {
  setScreen('flying');
  controls.start();
  (document.activeElement as HTMLElement | null)?.blur();
  if (coarse.matches) void goFullscreen();
  else void controls.lockPointer();
}

function pause(): void {
  if (screen !== 'flying') return;
  controls.stop();
  setScreen('paused');
}

/** Works on Android. iPhones refuse, which is fine: the rotate screen covers them. */
async function goFullscreen(): Promise<void> {
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await (window.screen.orientation as unknown as { lock(o: string): Promise<void> }).lock('landscape');
  } catch {
    // Nothing to do
  }
}

playButton.addEventListener('click', () => (screen === 'paused' ? fly() : startFight()));
againButton.addEventListener('click', startFight);
document.getElementById('pause')!.addEventListener('click', pause);
addEventListener('keydown', (e) => {
  if (e.code === 'Escape') pause();
  if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && screen === 'over') startFight();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
portraitPhone.addEventListener('change', () => {
  if (portraitPhone.matches) pause();
});

function resize(): void {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, coarse.matches ? 1.5 : 2));
  renderer.setSize(width, height);
  chase.camera.aspect = width / Math.max(1, height);
  chase.camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

function playerInput(): PlaneInput {
  if (screen === 'title') return TITLE_INPUT;
  if (screen === 'over') return VICTORY_INPUT;
  const me = player();
  const input = controls.update(DT);
  me.touch = controls.mode === 'touch';
  target = findTarget(world, me);
  if (me.touch) {
    // Auto-fire rests before the gun overheats, as a careful player would
    if (me.heat > 0.88) autoFireResting = true;
    if (me.heat < 0.35) autoFireResting = false;
    input.fire ||= !!target?.locked && !autoFireResting;
  }
  return input;
}

function tick(): void {
  fleet.beforeTick(world);
  stepWorld(world, [playerInput()]);
  for (const e of world.events) onEvent(e);
  if (screen === 'title') return;
  if (ending === null && player().alive && planesLeft(world) === 1) finish('Last plane flying!', '');
  if (ending === null) return;
  ending += DT;
  if (ending > END_DELAY && screen === 'flying') {
    controls.stop();
    setScreen('over');
    againButton.focus();
  }
}

function finish(title: string, how: string): void {
  ending = 0;
  target = null;
  endTitle.textContent = title;
  endText.textContent = `${how}You shot down ${planes(player().eliminations)}.`;
}

function onEvent(e: GameEvent): void {
  fleet.onEvent(world, e);
  if (e.type === 'hit') {
    effects.hit(e.x, e.y, e.z);
    if (e.by === PLAYER) hud.confirmHit();
    if (e.victim === PLAYER) hud.hurt();
  } else if (e.type === 'splash') {
    effects.splash(e.x, e.y, e.z, e.water);
  } else if (e.type === 'pickup') {
    const spot = map.pickups[e.spot]!;
    effects.collect(spot.x, spot.y, spot.z, PICKUP_COLOURS[e.kind]);
    if (e.plane === PLAYER) hud.toast(PICKUP_TEXT[e.kind]);
  } else if (e.victim === PLAYER && ending === null) {
    const by = e.by === null ? '' : `${world.fighters[e.by]!.name} (bot) got you. `;
    finish(e.crashed ? 'Crashed!' : 'Shot down!', `${by}${planes(planesLeft(world))} still flying. `);
  } else if (e.by === PLAYER) {
    hud.toast(`${world.fighters[e.victim]!.name} is down!`);
  }
}

function draw(alpha: number, dt: number, time: number): void {
  fleet.update(world, alpha, dt);
  const me = player();
  const view = fleet.view(PLAYER);
  if (me.alive) {
    chase.orbit = screen === 'title' ? 2.35 : screen === 'over' ? chase.orbit + dt * 0.5 : 0;
    chase.update(view, me.boosting, dt);
  } else {
    chase.watch(view, dt);
  }
  effects.update(dt, world.bullets, PLAYER, alpha, chase.camera.position);
  pickups.update(world, time);
  scenery.update(time, chase.camera.position);
  renderer.render(scene, chase.camera);
}

let last = performance.now();
let owed = 0;
let clock = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  const elapsed = Math.max(0, (now - last) / 1000);
  last = now;
  const started = performance.now();
  // In portrait, flying waits behind the rotate screen
  const running = screen !== 'paused' && !(portraitPhone.matches && screen === 'flying');
  if (running) {
    owed = Math.min(owed + elapsed, MAX_TICKS_PER_FRAME * DT);
    clock += elapsed;
    while (owed >= DT) {
      tick();
      owed -= DT;
    }
  }
  draw(owed / DT, running ? Math.min(elapsed, 0.1) : 0, clock);
  if (screen === 'flying') {
    const aim = controls.mode === 'mouse' ? controls.aim : null;
    hud.update(world, player(), fleet.view(PLAYER), viewOf, chase.camera, aim, target);
  }
  hud.debug(elapsed, performance.now() - started, renderer);
}

setScreen('title');
enter(world);
resize();
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  // For browser checks in development only. Left out of the real build.
  Object.assign(window, { airStriker: { world: () => world, controls, renderer, tick, draw } });
}

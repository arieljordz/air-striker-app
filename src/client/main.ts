import { Scene, WebGLRenderer } from 'three';
import { APP_NAME } from '../shared/app';
import { DT } from '../sim/const';
import { createPlane, idleInput, stepPlane, type Plane } from '../sim/flight';
import { coralIslands } from '../sim/maps/coral-islands';
import { lerp, wrapAngle } from '../sim/math';
import { surfaceHeight } from '../sim/terrain';
import { ChaseCamera, type PlaneView } from './camera';
import { Controls } from './controls';
import { Hud } from './hud';
import { createPlaneModel } from './plane-model';
import { buildScenery } from './scenery';
import './style.css';

type Screen = 'title' | 'flying' | 'paused';

const CRASH_PAUSE = 1.3;
const MAX_TICKS_PER_FRAME = 6;
const map = coralIslands;
/** The title screen plane circles the main island. */
const TITLE_START = { x: -520, y: 95, z: 0, yaw: 0 };
const TITLE_INPUT = { ...idleInput(), steerX: 0.146 };

document.title = APP_NAME;
document.getElementById('name')!.textContent = APP_NAME;

const stage = document.getElementById('stage')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const coarse = matchMedia('(pointer: coarse)');
const portraitPhone = matchMedia('(orientation: portrait) and (pointer: coarse)');
document.body.classList.toggle('touch', coarse.matches);

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
stage.append(renderer.domElement);

const scene = new Scene();
const scenery = buildScenery(scene, map);
const model = createPlaneModel(0xff5a4d);
scene.add(model.root, model.shadow);

const chase = new ChaseCamera(map);
const hud = new Hud();

let screen: Screen = 'title';
let plane = createPlane(TITLE_START);
let before: Plane = { ...plane };
let crashedFor = 0;
let nextSpawn = 0;
const view: PlaneView = { ...plane };

const controls = new Controls(stage, () => plane, pause);

function setScreen(next: Screen): void {
  screen = next;
  document.body.dataset.screen = next;
  playButton.textContent = next === 'paused' ? 'Keep flying' : 'Fly';
}

function placePlane(at: Plane): void {
  plane = at;
  before = { ...plane };
  crashedFor = 0;
  chase.snap(plane);
  controls.centreAim();
}

function play(): void {
  if (screen === 'title') {
    chase.orbit = 0;
    placePlane(createPlane(map.spawns[nextSpawn++ % map.spawns.length]!));
  }
  setScreen('flying');
  controls.start();
  playButton.blur();
  if (coarse.matches) void goFullscreen();
  else void controls.lockPointer();
}

function pause(): void {
  if (screen !== 'flying') return;
  controls.stop();
  setScreen('paused');
}

/** Works on Android. iPhones refuse, which is fine. */
async function goFullscreen(): Promise<void> {
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await (screenOrientation as unknown as { lock(o: string): Promise<void> }).lock('landscape');
  } catch {
    // The rotate screen covers this case.
  }
}
const screenOrientation = window.screen.orientation;

playButton.addEventListener('click', play);
document.getElementById('pause')!.addEventListener('click', pause);
addEventListener('keydown', (e) => {
  if (e.code === 'Escape') pause();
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

function tick(): void {
  Object.assign(before, plane);
  if (screen === 'title') {
    stepPlane(plane, TITLE_INPUT, map);
    return;
  }
  stepPlane(plane, controls.update(DT), map);
  if (!plane.alive) {
    crashedFor += DT;
    if (crashedFor > CRASH_PAUSE) placePlane(createPlane(map.spawns[nextSpawn++ % map.spawns.length]!));
  }
}

function blend(alpha: number): void {
  view.x = lerp(before.x, plane.x, alpha);
  view.y = lerp(before.y, plane.y, alpha);
  view.z = lerp(before.z, plane.z, alpha);
  view.yaw = before.yaw + wrapAngle(plane.yaw - before.yaw) * alpha;
  view.pitch = lerp(before.pitch, plane.pitch, alpha);
  view.roll = lerp(before.roll, plane.roll, alpha);
  view.speed = lerp(before.speed, plane.speed, alpha);
}

function draw(dt: number, time: number): void {
  const { root, shadow } = model;
  root.visible = plane.alive;
  root.position.set(view.x, view.y, view.z);
  root.rotation.set(view.pitch, -view.yaw, -view.roll);
  model.spin(dt * view.speed * 0.45);

  // The shadow shows how close the ground is
  const ground = surfaceHeight(map, view.x, view.z);
  const fade = 1 - (view.y - ground) / 170;
  shadow.visible = plane.alive && fade > 0;
  shadow.position.set(view.x, ground + 0.7, view.z);
  shadow.rotation.y = -view.yaw;
  (shadow.material as { opacity: number }).opacity = fade * 0.4;

  chase.orbit = screen === 'title' ? 2.35 : 0;
  chase.update(view, plane.boosting, dt);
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
    blend(owed / DT);
  }
  draw(running ? Math.min(elapsed, 0.1) : 0, clock);
  if (screen === 'flying') hud.update(plane, view, chase.camera, controls.mode === 'mouse' ? controls.aim : null);
  hud.debug(elapsed, performance.now() - started, renderer);
}

setScreen('title');
chase.snap(plane);
resize();
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  // For browser checks in development only. Left out of the real build.
  Object.assign(window, { airStriker: { plane: () => plane, controls, renderer, place: placePlane, createPlane, tick, blend, draw } });
}

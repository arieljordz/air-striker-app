import { Scene, WebGLRenderer } from 'three';
import { APP_NAME, BOT_NAMES } from '../shared/app';
import { MAPS, MODES, readCode, type ModeName, type RoundInfo } from '../shared/protocol';
import { BOT_SKILL, COMBAT, DT, STORM, stormTimes, TEAM_SIZE } from '../sim/const';
import { idleInput, type PlaneInput } from '../sim/flight';
import { PLACES } from '../sim/maps';
import type { MapData } from '../sim/maps/types';
import { multiplierOf } from '../sim/scoring';
import type { BotSkill, Fighter, GameEvent, World } from '../sim/state';
import { outsideStorm, timeOf } from '../sim/storm';
import { createWorld, stepWorld } from '../sim/world';
import { ChaseCamera } from './camera';
import { Controls } from './controls';
import { Effects } from './effects';
import { Fleet, TEAM_NAMES } from './fleet';
import { HighScoreScreen } from './high-scores';
import { Hud } from './hud';
import { Online } from './online';
import { OnlineLink } from './online-link';
import { PICKUP_COLOURS, PickupModels } from './pickup-models';
import { fillPlaceCards } from './place-cards';
import { AutoQuality, LEVELS, pixelsAt, QUALITY_CHOICES } from './quality';
import { practiceRoom, type RoomLink } from './room-link';
import { bestKey, bestScore, offerScore, save, saved } from './saved';
import { buildScenery, type Scenery } from './scenery';
import { fillScoreboard, ordinal } from './scoreboard';
import { bindSettings, isCalm } from './settings';
import { Sound } from './sound';
import { StormWall } from './storm-wall';
import { findTarget, type Target } from './targeting';
import './style.css';

/** `flying` covers the countdown too. `watching` is after the player is out, `results` after the round. */
type Screen = 'title' | 'practice' | 'find' | 'friends' | 'lobby' | 'scores' | 'settings' | 'flying' | 'watching' | 'results' | 'paused';

const PICKUP_TEXT = { repair: 'Repaired', boost: 'Full boost', double: 'Double damage' };
/** Seconds to watch a plane fall, or a win, before moving on. */
const END_DELAY = 1.6;
const MAX_TICKS_PER_FRAME = 6;
/** Online, time goes on without this device, so it catches up further after a slow frame. */
const MAX_TICKS_ONLINE = 30;
/** Ticks per frame while skipping to the results. */
const SKIP_TICKS = 400;
/** Lets the screen show a new choice before the slow work of building a place. */
const BUILD_DELAY = 200;
const IDLE_INPUT = idleInput();
const VICTORY_INPUT = { ...idleInput(), steerX: 0.3, steerY: 0.12 };

document.title = APP_NAME;
document.getElementById('name')!.textContent = APP_NAME;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const stage = byId('stage');
const playButton = byId('play');
const leaveButton = byId('leave');
const nextButton = byId('next-round');
const skipButton = byId<HTMLButtonElement>('skip');
const soundButton = byId('sound');
const boardPanel = byId('board');
const boardBody = byId<HTMLTableSectionElement>('board-rows');
const resultBody = byId<HTMLTableSectionElement>('result-rows');
const skillInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="skill"]')];
const modeInputs = [...document.querySelectorAll<HTMLInputElement>('input[name="mode"]')];
const placeInputs = fillPlaceCards(byId('practice-places'), 'place', 'radio');
const coarse = matchMedia('(pointer: coarse)');
const portraitPhone = matchMedia('(orientation: portrait) and (pointer: coarse)');
document.body.classList.toggle('touch', coarse.matches);

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
stage.append(renderer.domElement);

const autoQuality = new AutoQuality(
  LEVELS[saved.autoLevel ?? -1] ? saved.autoLevel! : coarse.matches ? 1 : 0,
);
const quality = (): number => (saved.quality === 'auto' ? autoQuality.level : QUALITY_CHOICES[saved.quality]);

const scene = new Scene();
/** The place that is built right now. Its parts are replaced together. */
let place = openPlace(PLACES[MAPS.find((m) => m === saved.place) ?? MAPS[0]]);
const stormWall = new StormWall(scene);
const effects = new Effects(scene, COMBAT.maxBullets);
const fleet = new Fleet(scene, effects);
const chase = new ChaseCamera(place.map);
const hud = new Hud();
const sound = new Sound();
const highScores = new HighScoreScreen();

let screen: Screen = 'title';
let pausedFrom: Screen = 'flying';
/** Settings open from the title and from a paused round. */
let settingsFrom: Screen = 'title';
/** Null on the title screen, where bots fight on their own. */
let link: RoomLink | null = null;
let titleWorld = newTitleWorld();
let round = 0;
let skill: BotSkill = Object.hasOwn(BOT_SKILL, saved.skill) ? saved.skill : 'normal';
let mode: ModeName = MODES.find((m) => m === saved.mode) ?? 'solo';
/** The world that is on screen. */
let shown: World | null = null;
/** The plane the camera follows. */
let subject = 0;
/** Seconds since the followed plane went down. */
let downFor = 0;
/** Seconds since the round ended, or null while it is on. */
let overFor: number | null = null;
let skipping = false;
let boardOpen = false;
let autoFireResting = false;
let target: Target | null = null;
let outsideFor = 0;
let killedBy: number | null = null;

const world = (): World => link?.room.world ?? titleWorld;
const playerId = (): number => link?.me ?? 0;
const player = (): Fighter => world().fighters[playerId()]!;
const viewOf = (id: number) => fleet.view(id);
const nameOf = (id: number): string => (id === playerId() ? 'You' : world().fighters[id]!.name);
const controls = new Controls(stage, player, pause);

function openPlace(map: MapData): { map: MapData; scenery: Scenery; pickups: PickupModels } {
  const scenery = buildScenery(scene, map);
  scenery.setExtras(LEVELS[quality()]!.extras);
  autoQuality.reset();
  return { map, scenery, pickups: new PickupModels(scene, map) };
}

/** Puts the current quality into effect. */
function applyQuality(): void {
  const { effects: amount, extras } = LEVELS[quality()]!;
  effects.amount = amount;
  place.scenery.setExtras(extras);
  resize();
}

/** Builds another place, if it is not the one that is there. Call before entering a world in it. */
function goTo(map: MapData): boolean {
  if (place.map === map) return false;
  place.scenery.dispose();
  place.pickups.dispose();
  place = openPlace(map);
  chase.map = map;
  return true;
}

function newTitleWorld(): World {
  return createWorld(place.map, Date.now(), BOT_NAMES.map((name) => ({ name, bot: 'normal' as const })));
}

/** Where the keyboard starts on each screen. Finding a match and joining friends start in a text box. */
const FIRST_BUTTON: Partial<Record<Screen, string>> = {
  title: 'play-find',
  practice: 'start-practice',
  paused: 'play',
  lobby: 'start-room',
  scores: 'scores-back',
  settings: 'settings-back',
};

function setScreen(next: Screen): void {
  const moved = next !== screen;
  screen = next;
  if (next !== 'title') byId('notice').textContent = '';
  document.body.dataset.screen = next;
  document.body.classList.toggle('online', !!link?.online);
  document.body.classList.toggle('open-match', !!link?.online && !!online.room?.open);
  resize();
  playButton.textContent = next === 'paused' ? 'Keep flying' : 'Practice';
  const first = FIRST_BUTTON[next];
  if (moved && first) byId(first).focus({ preventScroll: true });
}

/** Called for every new world: the title scene, a new practice and each new round. */
function enterWorld(): void {
  subject = Math.max(0, playerId());
  downFor = 0;
  overFor = null;
  target = null;
  skipping = false;
  autoFireResting = false;
  outsideFor = 0;
  killedBy = null;
  shown = world();
  effects.clear();
  fleet.reset(shown);
  hud.clearFeed();
  chase.snap(world().fighters[subject]!);
}

// Playing online

const online = new Online({
  onRoom: ({ settings }) => {
    dropRound(PLACES[settings.map]);
    showTitleScene(PLACES[settings.map]);
    if (screen !== 'lobby') setScreen('lobby');
  },
  onRound: (start: RoundInfo) => {
    const map = PLACES[start.map];
    goTo(map);
    if (link instanceof OnlineLink && link.room.map === map) link.begin(start);
    else link = new OnlineLink(start, map, (bytes) => online.send(bytes));
    enterRound();
  },
  onBytes: (bytes) => {
    if (link instanceof OnlineLink) link.receive(bytes);
  },
  onSkipping: () => {
    if (link instanceof OnlineLink) link.skipping = true;
  },
  onNotice: (text) => hud.toast(text),
  onReturning: (returning) => document.body.classList.toggle('returning', returning && !!link),
  onGone: (why) => {
    toTitle();
    byId('notice').textContent = why;
  },
});

function openFriends(): void {
  setScreen('friends');
  online.focus();
}

function openFind(): void {
  setScreen('find');
  if (!online.hasName) online.focus();
}

/** The chosen place shows behind the choices. */
function openPractice(): void {
  setScreen('practice');
  showTitleScene(practicePlace());
  showChoices();
}

const practicePlace = (): MapData => PLACES[MAPS.find((m) => m === saved.place) ?? MAPS[0]];

/** Has bots fight over a place behind the menus. Does nothing if they already do. */
function showTitleScene(map: MapData): void {
  const moved = goTo(map);
  if (!moved && titleWorld.map === map && world() === shown) return;
  titleWorld = newTitleWorld();
  enterWorld();
  resize();
}

function findAnother(): void {
  dropRound();
  setScreen('find');
  online.findAnother();
}

/** Stops the current round, if any, and brings back the title scene. */
function dropRound(map = practicePlace()): void {
  if (!link) return;
  link = null;
  controls.stop();
  showBoard(false);
  showTitleScene(map);
}

function startPractice(): void {
  goTo(practicePlace());
  const teams = mode === 'teams';
  // The player and the first three bots against the rest
  const bots = BOT_NAMES.map((name, i) => ({ name, bot: skill, ...(teams ? { team: i < TEAM_SIZE - 1 ? 0 : 1 } : {}) }));
  link = practiceRoom(place.map, Date.now(), { name: 'You', ...(teams ? { team: 0 } : {}) }, bots);
  enterRound();
}

function enterRound(): void {
  round = link!.room.round;
  showBoard(false);
  enterWorld();
  if (link!.me >= 0) {
    fly();
    return;
  }
  controls.stop();
  byId('out-title').textContent = 'You fly in the next round';
  byId('out-how').textContent = '';
  setScreen('watching');
}

function fly(): void {
  setScreen('flying');
  controls.start();
  (document.activeElement as HTMLElement | null)?.blur();
  if (coarse.matches) void goFullscreen();
  else void controls.lockPointer();
}

function pause(): void {
  if (screen !== 'flying' && screen !== 'watching') return;
  pausedFrom = screen;
  controls.stop();
  showBoard(false);
  setScreen('paused');
}

function resume(): void {
  if (pausedFrom === 'flying') fly();
  else setScreen(pausedFrom);
}

function leave(): void {
  online.leave();
  toTitle();
}

function toTitle(): void {
  document.body.classList.remove('returning');
  dropRound();
  setScreen('title');
}

function openScores(): void {
  setScreen('scores');
  highScores.open();
}

function closeScores(): void {
  highScores.close();
  toTitle();
}

function openSettings(): void {
  settingsFrom = screen;
  setScreen('settings');
}

function closeSettings(): void {
  setScreen(settingsFrom);
  byId('open-settings').focus({ preventScroll: true });
}

/** True while a menu covers a round. Practice waits meanwhile. Online, the plane flies straight on. */
const halted = (): boolean => screen === 'paused' || (screen === 'settings' && link !== null);

/** Works on Android. iPhones refuse, which is fine: the rotate screen covers them. */
async function goFullscreen(): Promise<void> {
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await (window.screen.orientation as unknown as { lock(o: string): Promise<void> }).lock('landscape');
  } catch {
    // Nothing to do
  }
}

// Watching after being shot down

function watchFrom(killer: number | null): void {
  const me = player();
  byId('out-title').textContent = world().teams ? 'You are down' : `You finished ${ordinal(me.place)}`;
  const hope = world().teams ? ' If your team wins, so do you.' : '';
  byId('out-how').textContent = (killer === null ? 'You are out of this round.' : `${nameOf(killer)} got you.`) + hope;
  controls.stop();
  setScreen('watching');
  const choice = killer !== null && mayWatch(killer) ? killer : nextFlying(playerId(), 1);
  if (choice !== null) follow(choice);
}

/** In teams, players watch only their own side for as long as anyone on it is flying. */
function mayWatch(id: number): boolean {
  const { fighters, teams } = world();
  if (!fighters[id]!.alive) return false;
  const me = teams ? fighters[playerId()] : undefined;
  return !me || fighters[id]!.team === me.team || !fighters.some((f) => f.alive && f.team === me.team);
}

function nextFlying(from: number, step: 1 | -1): number | null {
  const { fighters } = world();
  for (let i = 1; i <= fighters.length; i++) {
    const f = fighters[(from + step * i + fighters.length * i) % fighters.length]!;
    if (mayWatch(f.id)) return f.id;
  }
  return null;
}

function follow(id: number): void {
  subject = id;
  downFor = 0;
  chase.snap(fleet.view(id));
}

function watchNext(step: 1 | -1): void {
  const id = nextFlying(subject, step);
  if (screen === 'watching' && id !== null) follow(id);
}

function skip(): void {
  if (screen !== 'watching' || link?.online) return;
  skipping = true;
  skipButton.disabled = true;
  skipButton.textContent = 'Skipping...';
}

// Results

function showResults(): void {
  const w = world();
  const me = w.fighters[playerId()];
  const winners = w.fighters.filter((f) => f.place === 1);
  byId('result-title').textContent = resultTitle(w, me, winners);
  byId('result-score').textContent = me ? scoreText(me.score) : 'You fly in the next round.';
  byId('to-menu').textContent = !link!.online ? 'Menu' : online.room?.open ? 'Leave match' : 'Leave room';
  byId('to-room').hidden = !link!.online || !online.isHost;
  fillScoreboard(resultBody, w, playerId());
  controls.stop();
  showBoard(false);
  setScreen('results');
  if (!link!.online) nextButton.focus();
  const last = winners.find((f) => f.alive);
  if (last && !winners.some((f) => f.alive && f.id === subject)) follow(last.id);
}

function resultTitle({ teams }: World, me: Fighter | undefined, winners: Fighter[]): string {
  const shared = teams ? new Set(winners.map((f) => f.team)).size > 1 : winners.length > 1;
  if (!me) return shared ? 'Shared win' : `${(teams ? TEAM_NAMES[winners[0]!.team] : winners[0]?.name) ?? 'Nobody'} wins`;
  if (me.place === 1) return shared ? 'Shared win!' : teams ? 'Your team wins!' : 'You win!';
  return teams ? 'Your team lost' : `You finished ${ordinal(me.place)}`;
}

/** Personal bests are for practice, where nobody can help. */
function scoreText(score: number): string {
  if (link!.online) {
    if (online.ranked && score > 0) return `${score} points. Sent to the high scores.`;
    return `${score} points.${online.room?.open && !online.ranked ? ' High scores need 2 real players at the start.' : ''}`;
  }
  const key = bestKey(place.map.id, mode, skill);
  if (offerScore(key, score)) return `${score} points. New personal best!`;
  const best = bestScore(key);
  return `${score} points.${best ? ` Your best is ${best}.` : ''}`;
}

function showBoard(open: boolean): void {
  boardOpen = open && (screen === 'flying' || screen === 'watching');
  boardPanel.hidden = !boardOpen;
  if (boardOpen) fillScoreboard(boardBody, world(), playerId());
}

// Menu

/** Shows what is chosen for practice, and the best score with those choices. */
function showChoices(): void {
  const { id } = practicePlace();
  for (const input of placeInputs) input.checked = input.value === id;
  for (const input of modeInputs) input.checked = input.value === mode;
  for (const input of skillInputs) input.checked = input.value === skill;
  const best = bestScore(bestKey(id, mode, skill));
  byId('best').textContent = best ? `Your best here: ${best}` : '';
}

function showSound(): void {
  soundButton.textContent = sound.isMuted ? 'Sound is off' : 'Sound is on';
  soundButton.setAttribute('aria-pressed', String(!sound.isMuted));
}

function toggleSound(): void {
  sound.toggleMute();
  showSound();
}

for (const input of skillInputs) {
  input.addEventListener('change', () => {
    skill = input.value as BotSkill;
    save({ skill });
    showChoices();
  });
}
for (const input of modeInputs) {
  input.addEventListener('change', () => {
    mode = input.value as ModeName;
    save({ mode });
    showChoices();
  });
}
let building = 0;
for (const input of placeInputs) {
  input.addEventListener('change', () => {
    save({ place: input.value });
    showChoices();
    clearTimeout(building);
    building = window.setTimeout(() => screen === 'practice' && showTitleScene(practicePlace()), BUILD_DELAY);
  });
}
playButton.addEventListener('click', () => (screen === 'paused' ? resume() : openPractice()));
byId('start-practice').addEventListener('click', startPractice);
byId('practice-back').addEventListener('click', toTitle);
byId('open-scores').addEventListener('click', openScores);
byId('scores-back').addEventListener('click', closeScores);
byId('open-settings').addEventListener('click', openSettings);
byId('settings-back').addEventListener('click', closeSettings);
leaveButton.addEventListener('click', leave);
soundButton.addEventListener('click', toggleSound);
nextButton.addEventListener('click', () => {
  link?.nextRound();
  if (link) enterRound();
});
byId('to-menu').addEventListener('click', leave);
byId('to-room').addEventListener('click', () => online.backToRoom());
byId('play-friends').addEventListener('click', openFriends);
byId('play-find').addEventListener('click', openFind);
byId('new-match').addEventListener('click', findAnother);
byId('friends-back').addEventListener('click', leave);
byId('find-back').addEventListener('click', leave);
byId('leave-room').addEventListener('click', leave);
// A tap is needed to go full screen, and joining is the last one before the host starts
for (const id of ['create-room', 'join-room', 'play-find', 'start-find']) {
  byId(id).addEventListener('click', () => {
    if (coarse.matches) void goFullscreen();
  });
}
byId('watch-next').addEventListener('click', () => watchNext(1));
skipButton.addEventListener('click', skip);
byId('pause').addEventListener('click', pause);
byId('board-button').addEventListener('click', () => showBoard(!boardOpen));

// Browsers only allow sound after one of these
for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, () => sound.unlock());

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // Holding Enter must not run through one screen after another
  if (e.repeat && e.code === 'Enter' && e.target instanceof HTMLButtonElement) e.preventDefault();
  if (e.code === 'Escape' && screen === 'scores') closeScores();
  else if (e.code === 'Escape' && screen === 'settings') closeSettings();
  if (e.code === 'Escape' && (screen === 'friends' || screen === 'find')) leave();
  if (e.code === 'Escape' && screen === 'practice') toTitle();
  if (e.target instanceof HTMLInputElement && e.target.type === 'text') return;
  if (e.code === 'KeyM' && !e.repeat) toggleSound();
  if (e.code === 'Escape') pause();
  if (e.code === 'Tab' && (screen === 'flying' || screen === 'watching')) {
    e.preventDefault();
    if (!boardOpen) showBoard(true);
  }
  if (screen === 'watching') {
    if (e.code === 'ArrowRight') watchNext(1);
    if (e.code === 'ArrowLeft') watchNext(-1);
    if (e.code === 'Enter') {
      e.preventDefault();
      skip();
    }
  }
});
addEventListener('keyup', (e) => {
  if (e.code === 'Tab') showBoard(false);
});
addEventListener('blur', () => showBoard(false));
document.addEventListener('visibilitychange', () => {
  // A phone cuts off hidden pages at some point anyway, so hang up properly and return to the seat later
  if (!document.hidden) online.wake();
  else if (!coarse.matches || !online.rest()) pause();
});
portraitPhone.addEventListener('change', () => {
  if (portraitPhone.matches) pause();
});

function resize(): void {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  renderer.setPixelRatio(pixelsAt(quality(), devicePixelRatio));
  renderer.setSize(width, height);
  chase.camera.aspect = width / Math.max(1, height);
  // Keeps the title plane clear of the name
  if (!link) chase.camera.setViewOffset(width, height, -width * 0.24, height * 0.16, width, height);
  else chase.camera.clearViewOffset();
  chase.camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);

// The round

function playerInput(): PlaneInput {
  if (screen === 'results') return VICTORY_INPUT;
  // Online rounds go on behind the menu
  if (halted() || playerId() < 0) return IDLE_INPUT;
  const me = player();
  const input = controls.update(DT);
  me.touch = controls.mode === 'touch';
  target = findTarget(world(), me, link!.ahead);
  if (me.touch && saved.autoFire) {
    // Auto-fire rests before the gun overheats, as a careful player would
    if (me.heat > 0.88) autoFireResting = true;
    if (me.heat < 0.35) autoFireResting = false;
    input.fire ||= !!target?.locked && !autoFireResting;
  }
  return input;
}

function titleTick(): void {
  fleet.beforeTick(titleWorld);
  stepWorld(titleWorld, []);
  for (const e of titleWorld.events) showEvent(e);
  if (!titleWorld.fighters[subject]!.alive) downFor += DT;
  if (downFor < END_DELAY * 2) return;
  const id = nextFlying(subject, 1);
  if (!titleWorld.over && id !== null) {
    follow(id);
    return;
  }
  titleWorld = newTitleWorld();
  enterWorld();
}

function tick(): void {
  if (!link) {
    titleTick();
    return;
  }
  const { room } = link;
  const before = world();
  const time = timeOf(before);
  const clockBefore = room.clock;
  const wasCounting = room.phase === 'countdown';
  fleet.beforeTick(before);
  link.tick(playerInput());

  if (room.round !== round) {
    enterRound();
    return;
  }
  const jumped = link.cut;
  if (jumped) {
    link.cut = false;
    effects.clear();
    fleet.reset(world());
    chase.snap(fleet.view(subject));
    if (!world().fighters[subject]!.alive) downFor = END_DELAY * 2;
    if (room.phase === 'results') overFor = END_DELAY;
  }
  if (wasCounting) {
    countDown(clockBefore, room.clock);
    return;
  }
  for (const e of room.world.events) {
    showEvent(e);
    tellPlayer(e);
  }
  if (room.phase === 'round') {
    if (!jumped) warnOfStorm(time, timeOf(room.world));
    if (!room.world.fighters[subject]!.alive) downFor += DT;
    if (downFor > END_DELAY) {
      if (screen === 'flying') watchFrom(killedBy);
      else watchNext(1);
    }
    return;
  }
  overFor = (overFor ?? 0) + DT;
  if (overFor > END_DELAY && screen !== 'results') showResults();
}

function countDown(from: number, to: number): void {
  if (to <= 0) sound.count(true);
  else if (Math.ceil(to) < Math.ceil(from) && to <= 3) sound.count(false);
}

function warnOfStorm(from: number, to: number): void {
  const { startAt, finalAt } = stormTimes(world().pace);
  const crossed = (time: number): boolean => from < time && to >= time;
  const warn = (text: string): void => {
    hud.toast(text);
    sound.stormWarning();
  };
  if (crossed(startAt - STORM.warnBefore)) warn(`Storm in ${STORM.warnBefore} seconds`);
  if (crossed(startAt)) warn('The storm is closing in');
  if (crossed(finalAt)) warn('Every plane is losing health');
  const me = world().fighters[playerId()];
  if (!me?.alive || !outsideStorm(world().storm, me.x, me.z)) {
    outsideFor = 0;
    return;
  }
  if (outsideFor <= 0) {
    sound.outside();
    outsideFor = 1.2;
  }
  outsideFor -= DT;
}

fleet.onExplode = (x, y, z) => {
  if (link) sound.explosion(chase.camera, x, y, z);
};

/** What everyone can see. */
function showEvent(e: GameEvent): void {
  fleet.onEvent(world(), e);
  if (e.type === 'hit') effects.hit(e.x, e.y, e.z);
  else if (e.type === 'splash') effects.splash(e.x, e.y, e.z, e.water);
  else if (e.type === 'pickup') {
    const spot = place.map.pickups[e.spot]!;
    effects.collect(spot.x, spot.y, spot.z, PICKUP_COLOURS[e.kind]);
  }
}

/** What matters to this player: sounds, messages and the list of eliminations. */
function tellPlayer(e: GameEvent): void {
  const me = playerId();
  switch (e.type) {
    case 'shot':
      sound.shot(e.plane === subject, chase.camera, e.x, e.y, e.z);
      break;
    case 'hit':
      if (e.by === me) {
        hud.confirmHit();
        sound.hitConfirmed();
      }
      if (e.victim === me) {
        hud.hurt();
        sound.damaged();
      }
      break;
    case 'pickup':
      if (e.plane !== me) break;
      hud.toast(PICKUP_TEXT[e.kind]);
      sound.pickup();
      break;
    case 'assist':
      if (e.plane !== me) break;
      hud.toast(`Assist on ${nameOf(e.victim)}`);
      sound.assist();
      break;
    case 'out': {
      const lost = e.victim === me && e.by !== null ? 'you' : nameOf(e.victim);
      const text =
        e.by !== null
          ? `${nameOf(e.by)} shot down ${lost}`
          : e.cause === 'crash'
            ? `${lost} crashed`
            : `The storm took ${lost}`;
      hud.feed(text, e.by === me || e.victim === me);
      if (e.victim === me) {
        killedBy = e.by;
        target = null;
      } else if (e.by === me) {
        hud.toast(`${lost} is down! +${e.points}`);
        sound.elimination();
      }
      break;
    }
    case 'over':
      if (e.winners.includes(me)) sound.victory();
      else if (me >= 0) sound.defeat();
      break;
  }
}

/** Plays the rest of the round quickly, a slice per frame so the page never freezes. */
function skipAhead(): void {
  if (!link!.skip(SKIP_TICKS)) return;
  skipping = false;
  effects.clear();
  fleet.reset(world());
  showResults();
}

function draw(alpha: number, dt: number, time: number): void {
  const w = world();
  fleet.update(w, alpha, dt, chase.camera.position);
  const followed = w.fighters[subject]!;
  const view = fleet.view(subject);
  if (followed.alive) {
    chase.orbit = !link ? 2.6 : screen === 'results' && !chase.calm ? chase.orbit + dt * 0.5 : 0;
    chase.update(view, followed.boosting, dt);
  } else {
    chase.watch(view, dt);
  }
  const team = link && w.teams ? followed.team : null;
  effects.update(dt, w.bullets, (id) => id === subject || w.fighters[id]!.team === team, alpha, chase.camera.position);
  place.pickups.update(w, time);
  stormWall.update(w, time);
  place.scenery.update(time, chase.camera.position);
  renderer.render(scene, chase.camera);
}

function drawHud(): void {
  const room = link!.room;
  if (screen === 'results') {
    byId('result-clock').textContent = `Next round in ${Math.max(0, Math.ceil(room.clock))}`;
    return;
  }
  const w = room.world;
  const flying = screen === 'flying';
  const followed = w.fighters[subject]!;
  const aim = flying && controls.mode === 'mouse' ? controls.aim : null;
  hud.update(room, followed, flying, viewOf, chase.camera, aim, flying ? target : null, multiplierOf(followed));
  if (screen === 'watching') {
    byId('watched').textContent = link!.skipping ? 'Finishing the round quickly...' : `Watching ${followed.name}`;
  }
  if (boardOpen) fillScoreboard(boardBody, w, playerId());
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
  const running = link?.online ? !online.returning : (!halted() && !(portraitPhone.matches && screen === 'flying'));
  if (running) {
    clock += elapsed;
    if (skipping) {
      skipAhead();
      owed = 0;
    } else {
      owed = Math.min(owed + elapsed, (link?.online ? MAX_TICKS_ONLINE : MAX_TICKS_PER_FRAME) * DT);
      while (owed >= DT) {
        tick();
        owed -= DT;
      }
    }
  }
  // Browsers slow down a page behind another window, which says nothing about the device
  if (!document.hasFocus()) autoQuality.reset();
  else if (saved.quality === 'auto' && !skipping && autoQuality.frame(elapsed)) {
    save({ autoLevel: autoQuality.level });
    applyQuality();
  }
  draw(owed / DT, running ? Math.min(elapsed, 0.1) : 0, clock);
  const followed = world().fighters[subject]!;
  const audible = running && !skipping && (screen === 'flying' || screen === 'watching') && followed.alive;
  sound.setEngine(audible ? followed.speed : null);
  if (link && !halted()) drawHud();
  if (screen !== 'watching' && skipButton.disabled) {
    skipButton.disabled = false;
    skipButton.textContent = 'Skip to results';
  }
  hud.debug(elapsed, performance.now() - started, renderer, link instanceof OnlineLink ? onlineDebug(link) : '');
}

const onlineDebug = ({ health }: OnlineLink): string =>
  `\nconfirmed after ${Math.round(health.confirmTicks * DT * 1000)} ms\n` +
  `others ${Math.round(health.viewDelay * DT * 1000)} ms ago\ncorrection ${health.correction.toFixed(1)} m`;

bindSettings(() => {
  chase.calm = isCalm();
  sound.adjust();
  applyQuality();
});
setScreen('title');
showSound();
enterWorld();
resize();
requestAnimationFrame(frame);

const invited = readCode(new URLSearchParams(location.search).get('room'));
if (invited) {
  openFriends();
  online.invite(invited);
} else if (online.comeBack()) {
  byId('notice').textContent = 'Getting you back into your match...';
}

if (import.meta.env.DEV) {
  // For browser checks in development only. Left out of the real build.
  Object.assign(window, { airStriker: { autoQuality, quality, place: () => place, goTo, chase, scene, frame, world, link: () => link, room: () => link?.room, controls, renderer, tick, draw, drawHud, sound } });
}

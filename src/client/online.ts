import { lineFrom } from '../shared/bad-line';
import {
  CODE_LENGTH,
  DEFAULT_SETTINGS,
  MAPS,
  MODES,
  readCode,
  SEATS,
  type ClientMessage,
  type Refusal,
  type RoomInfo,
  type RoomSettings,
  type RoundInfo,
} from '../shared/protocol';
import { TEAM_SIZE } from '../sim/const';
import { Connection, serverAddress, type ConnectionState } from './connection';
import { cssTeam, TEAM_NAMES } from './fleet';
import { fillPlaceCards, PlacePicker } from './place-cards';
import { save, saved } from './saved';

export interface OnlineEvents {
  /** The room screen should show: just joined, back from a match, or something in it changed. */
  onRoom(room: RoomInfo): void;
  onRound(start: RoundInfo): void;
  onBytes(bytes: Uint8Array): void;
  onSkipping(): void;
  onNotice(text: string): void;
  /** The connection dropped and is being mended, or is well again. */
  onReturning(returning: boolean): void;
  /** Out of the room for a reason the player should read. */
  onGone(why: string): void;
}

const REFUSALS: Record<Refusal, string> = {
  full: 'That room is full.',
  'no-room': 'No room has that code. Check it with your friend.',
  busy: 'All rooms are in use right now. Try again in a few minutes, or fly a practice round.',
  closing: 'The server is restarting. Try again in a minute.',
};

const SEAT = 'air-striker-seat';
/** Rounds send 20 messages a second, so this much silence means the connection is dead. */
const SILENCE_MS = 5000;

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const settingOf = (input: HTMLInputElement): keyof RoomSettings => input.name.replace('room-', '') as keyof RoomSettings;

/** A new room starts with the place and mode used last. */
const usualSettings = (): RoomSettings => ({
  ...DEFAULT_SETTINGS,
  map: MAPS.find((m) => m === saved.place) ?? DEFAULT_SETTINGS.map,
  mode: MODES.find((m) => m === saved.mode) ?? DEFAULT_SETTINGS.mode,
});

/** Kept for this tab only, so a page that the phone threw away can still return to its seat. */
const seat = {
  get(): string | null {
    try {
      return sessionStorage.getItem(SEAT);
    } catch {
      return null;
    }
  },
  set(key: string | null): void {
    try {
      if (key) sessionStorage.setItem(SEAT, key);
      else sessionStorage.removeItem(SEAT);
    } catch {
      // Returning after a reload will not work, but the rest does
    }
  },
};

/** Finding a match, playing in a room with friends, and getting back in after a dropped connection. */
export class Online {
  room: RoomInfo | null = null;
  private line: Connection | null = null;
  /** What to ask for once connected. Kept while looking for a match, to ask again after a drop. */
  private wish: ClientMessage | null = null;
  /** False in the room screen. */
  private inRound = false;
  /** This round's score goes on the high scores. */
  ranked = false;
  private skipping = false;
  private lastHeard = 0;
  /** While looking for a match: players found, and when it starts at the latest. */
  private search: { players: number; startsAt: number } | null = null;

  private readonly nameBoxes = [...document.querySelectorAll<HTMLInputElement>('.pilot-name')];
  private readonly codeBox = byId<HTMLInputElement>('room-code');
  private readonly statuses = [...document.querySelectorAll<HTMLElement>('.online-status')];
  private readonly buttons = ['create-room', 'join-room', 'start-find'].map((id) => byId<HTMLButtonElement>(id));
  private readonly findModes = [...document.querySelectorAll<HTMLInputElement>('input[name="find-mode"]')];
  private readonly findPlaces: PlacePicker;
  /** The host's settings. Each is named after the setting it changes. */
  private readonly choices: HTMLInputElement[];

  constructor(private readonly events: OnlineEvents) {
    fillPlaceCards(byId('room-places'), 'room-map', 'radio');
    this.choices = [...document.querySelectorAll<HTMLInputElement>('#lobby input[type="radio"]')];
    const keep = (): void => save({ findPlaces: this.findPlaces.chosen, findMode: this.findMode });
    this.findPlaces = new PlacePicker(byId('find-places'), byId<HTMLInputElement>('any-place'), saved.findPlaces, keep);
    for (const input of this.findModes) {
      input.checked = input.value === saved.findMode;
      input.addEventListener('change', keep);
    }
    if (!this.findModes.some((i) => i.checked)) this.findModes[0]!.checked = true;
    for (const box of this.nameBoxes) {
      box.value = saved.name;
      box.addEventListener('input', () => {
        for (const other of this.nameBoxes) if (other !== box) other.value = box.value;
      });
    }
    this.codeBox.addEventListener('input', () => (this.codeBox.value = this.codeBox.value.toUpperCase()));
    byId('create-room').addEventListener('click', () => this.enter({ t: 'create', settings: usualSettings() }));
    byId<HTMLFormElement>('find-form').addEventListener('submit', (e) => {
      e.preventDefault();
      this.find();
    });
    byId<HTMLFormElement>('join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = readCode(this.codeBox.value);
      if (code) this.enter({ t: 'join', code });
      else this.say(`Type the ${CODE_LENGTH} letters of your friend's room code.`);
    });
    byId('start-room').addEventListener('click', () => this.line?.send({ t: 'start' }));
    byId('copy-link').addEventListener('click', () => void this.share());
    for (const input of this.choices) input.addEventListener('change', () => this.change());
    setInterval(() => this.watch(), 500);
  }

  get isHost(): boolean {
    return !!this.room && !this.room.open && this.room.host === this.room.you;
  }

  get returning(): boolean {
    return this.line?.state === 'returning';
  }

  get hasName(): boolean {
    return this.nameBoxes[0]!.value.trim() !== '';
  }

  /** Fills in the code from an invitation link. */
  invite(code: string): void {
    this.codeBox.value = code;
    this.say(`You are invited to room ${code}. Type your name, then press Join.`);
  }

  focus(): void {
    const box = this.nameBoxes.find((b) => b.offsetParent);
    (this.hasName && box?.closest('#friends') ? this.codeBox : box)?.focus({ preventScroll: true });
  }

  private get findMode(): string {
    return this.findModes.find((i) => i.checked)!.value;
  }

  private get anyMatch(): ClientMessage {
    const mode = this.findMode;
    return { t: 'find', modes: MODES.filter((m) => mode === 'any' || m === mode), maps: this.findPlaces.chosen };
  }

  find(): void {
    this.enter(this.anyMatch);
  }

  /** Leaves this match and looks for another. */
  findAnother(): void {
    if (!this.line) return;
    this.line.send({ t: 'leave' });
    this.room = null;
    this.inRound = false;
    seat.set(null);
    this.wish = this.anyMatch;
    this.busy(true);
    this.say('Looking for players...');
    this.line.send(this.wish);
  }

  send(bytes: Uint8Array<ArrayBuffer>): void {
    this.line?.send(bytes);
  }

  backToRoom(): void {
    this.line?.send({ t: 'lobby' });
  }

  /** Leaves the room, or stops looking or trying to connect. */
  leave(): void {
    this.line?.leave();
    this.forget();
  }

  /** The phone was locked or shows another app. Returns false when there is nothing to hang up. */
  rest(): boolean {
    this.line?.rest();
    return this.line !== null;
  }

  wake(): void {
    this.line?.wake();
  }

  /** After a reload, returns to the seat this tab had. Returns false when it had none. */
  comeBack(): boolean {
    const key = seat.get();
    const url = serverAddress();
    if (!key || !url) return false;
    this.connect(url, key);
    return true;
  }

  private forget(): void {
    this.line = null;
    this.room = null;
    this.wish = null;
    this.search = null;
    this.inRound = false;
    seat.set(null);
    this.warn(false);
    this.say('');
    this.busy(false);
  }

  private gone(why: string): void {
    const { room } = this;
    this.leave();
    if (room && !room.open) this.codeBox.value = room.code;
    this.events.onGone(room && !room.open ? `${why} Your room was ${room.code}.` : why);
  }

  /** Stays on every screen until the player leaves or the server goes. */
  private warn(on: boolean): void {
    byId('restarting').textContent = on ? 'The server is about to restart. Matches that end early do not save scores.' : '';
  }

  private say(text: string): void {
    for (const s of this.statuses) s.textContent = text;
  }

  private busy(on: boolean): void {
    for (const b of [...this.buttons, ...this.findModes]) b.disabled = on;
    this.findPlaces.disabled = on;
  }

  private enter(wish: ClientMessage): void {
    this.leave();
    const url = serverAddress();
    if (!url) {
      this.say('Online play is not set up on this page yet.');
      return;
    }
    save({ name: this.nameBoxes[0]!.value.trim() });
    this.wish = wish;
    this.busy(true);
    this.say('Connecting...');
    this.connect(url, null);
  }

  private connect(url: string, key: string | null): void {
    this.line = new Connection(
      url,
      this.nameBoxes[0]!.value.trim() || 'Pilot',
      key,
      {
        onState: (state) => this.onState(state),
        onMessage: (message) => this.onMessage(message),
        onBytes: (bytes) => {
          this.lastHeard = performance.now();
          this.skipping = false;
          this.events.onBytes(bytes);
        },
      },
      import.meta.env.DEV ? lineFrom(new URLSearchParams(location.search)) : null,
    );
  }

  private onState(state: ConnectionState): void {
    switch (state) {
      case 'waking':
        // After a reload a sleeping server means the seat is long gone
        if (!this.wish) return this.gone('');
        this.say('Waking the server. This can take a minute. You can go back and practise, then try again.');
        break;
      case 'returning':
        this.search = null;
        if (!this.room) this.say('Connecting again...');
        this.events.onReturning(true);
        break;
      case 'open':
        this.events.onReturning(false);
        break;
      case 'failed':
        this.leave();
        this.say('The server cannot be reached. Check your connection and try again.');
        break;
      case 'moved':
        this.events.onReturning(false);
        this.gone('You are now playing in another tab.');
        break;
      case 'restarted': {
        this.events.onReturning(false);
        const why = 'The server restarted. You can play online again in about a minute.';
        if (!this.room) {
          this.leave();
          this.say(why);
          break;
        }
        // Its code no longer works
        this.room = null;
        this.gone(why);
        break;
      }
      case 'lost':
        this.events.onReturning(false);
        this.gone('The connection was lost.');
        break;
    }
  }

  private onMessage(m: Parameters<ConstructorParameters<typeof Connection>[3]['onMessage']>[0]): void {
    switch (m.t) {
      case 'welcome':
        if (m.back) break;
        if (this.wish) this.line!.send(this.wish);
        else this.gone('You were away too long, or the server restarted, so your seat is gone.');
        break;
      case 'reload':
        this.gone('This page is out of date. Reload it to play online.');
        break;
      case 'refused':
        this.leave();
        this.say(REFUSALS[m.why]);
        break;
      case 'waiting':
        this.search = { players: m.players, startsAt: performance.now() + m.seconds * 1000 };
        this.tellSearch();
        break;
      case 'room':
        this.room = m;
        this.wish = null;
        this.search = null;
        seat.set(this.line!.key);
        this.say('');
        this.busy(false);
        this.show(m);
        if (m.playing) break;
        this.inRound = false;
        this.events.onRoom(m);
        break;
      case 'round':
        this.inRound = true;
        this.ranked = m.ranked;
        this.skipping = false;
        this.lastHeard = performance.now();
        this.events.onRound(m);
        break;
      case 'skipping':
        this.skipping = true;
        this.events.onSkipping();
        break;
      case 'closing':
        this.warn(true);
        break;
    }
  }

  private watch(): void {
    this.tellSearch();
    if (!this.inRound || this.skipping || document.hidden || this.line?.state !== 'open') return;
    if (performance.now() - this.lastHeard > SILENCE_MS) this.line.redial();
  }

  private tellSearch(): void {
    if (!this.search) return;
    const { players, startsAt } = this.search;
    const left = Math.max(0, Math.ceil((startsAt - performance.now()) / 1000));
    this.say(`${players} of ${SEATS} players found. Starting in ${left} s, with bots in the empty places.`);
  }

  private show(room: RoomInfo): void {
    byId('lobby-code').textContent = room.code;
    this.showPlayers(room);
    const { isHost } = this;
    for (const input of this.choices) {
      input.checked = room.settings[settingOf(input)] === input.value;
      input.disabled = !isHost;
    }
    byId('start-room').hidden = !isHost;
    byId('lobby-status').textContent = isHost ? 'Bots fill the empty places.' : 'Waiting for the host to start.';
  }

  private showPlayers(room: RoomInfo): void {
    const list = (members: RoomInfo['members']): HTMLOListElement => {
      const ol = document.createElement('ol');
      ol.append(
        ...members.map(({ id, name, away }) => {
          const item = document.createElement('li');
          item.textContent = name;
          const notes = [id === room.you && 'you', id === room.host && 'host', away && 'away'].filter(Boolean).join(', ');
          if (notes) {
            const tag = document.createElement('small');
            tag.textContent = notes;
            item.append(' ', tag);
          }
          return item;
        }),
      );
      return ol;
    };
    if (room.settings.mode === 'solo') {
      byId('lobby-players').replaceChildren(list(room.members));
      return;
    }
    const mine = room.members.find((m) => m.id === room.you)?.team;
    byId('lobby-players').replaceChildren(
      ...TEAM_NAMES.map((name, team) => {
        const side = document.createElement('section');
        const members = room.members.filter((m) => m.team === team);
        const head = document.createElement('h3');
        head.textContent = name;
        head.style.setProperty('--plane', cssTeam(team));
        if (mine !== team) {
          const join = document.createElement('button');
          Object.assign(join, { type: 'button', className: 'plain', textContent: 'Join', disabled: members.length >= TEAM_SIZE });
          join.setAttribute('aria-label', `Join ${name}`);
          join.addEventListener('click', () => this.line?.send({ t: 'team', team }));
          head.append(join);
        }
        side.append(head, list(members));
        return side;
      }),
    );
  }

  private change(): void {
    const settings: Record<string, string> = { ...this.room!.settings };
    for (const c of this.choices) if (c.checked) settings[settingOf(c)] = c.value;
    save({ place: settings.map, mode: settings.mode });
    this.line?.send({ t: 'set', settings: settings as unknown as RoomSettings });
  }

  private async share(): Promise<void> {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('room', this.room!.code);
    const button = byId('copy-link');
    try {
      if (matchMedia('(pointer: coarse)').matches && 'share' in navigator) await navigator.share({ url: url.href });
      else {
        await navigator.clipboard.writeText(url.href);
        button.textContent = 'Link copied';
        setTimeout(() => (button.textContent = 'Copy invite link'), 2000);
      }
    } catch {
      // Closing the share sheet lands here too. The code on screen always works.
      byId('lobby-status').textContent = `Tell your friends the code ${this.room?.code ?? ''}.`;
    }
  }
}

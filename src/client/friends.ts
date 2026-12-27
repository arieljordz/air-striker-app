import { lineFrom } from '../shared/bad-line';
import {
  CODE_LENGTH,
  DEFAULT_SETTINGS,
  readCode,
  type ClientMessage,
  type Refusal,
  type RoomInfo,
  type RoomSettings,
  type RoundInfo,
} from '../shared/protocol';
import { Connection, serverAddress } from './connection';
import { save, saved } from './saved';

export interface FriendsEvents {
  /** The room screen should show: just joined, or back from a match. */
  onRoom(): void;
  onRound(start: RoundInfo): void;
  onBytes(bytes: Uint8Array): void;
  onSkipping(): void;
  onNotice(text: string): void;
  /** Out of the room for a reason the player should read. */
  onGone(why: string): void;
}

const REFUSALS: Record<Refusal, string> = {
  full: 'That room is full.',
  'no-room': 'No room has that code. Check it with your friend.',
  busy: 'All rooms are in use right now. Try again in a few minutes, or fly a practice round.',
  closing: 'The server is restarting. Try again in a minute.',
};

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Creating, joining and setting up a room with friends. */
export class Friends {
  room: RoomInfo | null = null;
  private line: Connection | null = null;
  private wish: ClientMessage | null = null;
  private readonly nameBox = byId<HTMLInputElement>('pilot-name');
  private readonly codeBox = byId<HTMLInputElement>('room-code');
  private readonly status = byId('friends-status');
  private readonly buttons = [byId<HTMLButtonElement>('create-room'), byId<HTMLButtonElement>('join-room')];
  private readonly choices = [...document.querySelectorAll<HTMLInputElement>('#lobby input[type="radio"]')];

  constructor(private readonly events: FriendsEvents) {
    this.nameBox.value = saved.name;
    this.codeBox.addEventListener('input', () => (this.codeBox.value = this.codeBox.value.toUpperCase()));
    byId('create-room').addEventListener('click', () => this.enter({ t: 'create', settings: DEFAULT_SETTINGS }));
    byId<HTMLFormElement>('join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = readCode(this.codeBox.value);
      if (code) this.enter({ t: 'join', code });
      else this.say(`Type the ${CODE_LENGTH} letters of your friend's room code.`);
    });
    byId('start-room').addEventListener('click', () => this.line?.send({ t: 'start' }));
    byId('copy-link').addEventListener('click', () => void this.share());
    for (const input of this.choices) input.addEventListener('change', () => this.change());
  }

  get isHost(): boolean {
    return !!this.room && this.room.host === this.room.you;
  }

  /** Fills in the code from an invitation link. */
  invite(code: string): void {
    this.codeBox.value = code;
    this.say(`You are invited to room ${code}. Type your name, then press Join.`);
  }

  focus(): void {
    (this.nameBox.value ? this.codeBox : this.nameBox).focus({ preventScroll: true });
  }

  send(bytes: Uint8Array<ArrayBuffer>): void {
    this.line?.send(bytes);
  }

  backToRoom(): void {
    this.line?.send({ t: 'lobby' });
  }

  /** Leaves the room, or stops trying to connect. */
  leave(): void {
    this.line?.close();
    this.line = null;
    this.room = null;
    this.wish = null;
    this.say('');
    this.busy(false);
  }

  private say(text: string): void {
    this.status.textContent = text;
  }

  private busy(on: boolean): void {
    for (const b of this.buttons) b.disabled = on;
  }

  private enter(wish: ClientMessage): void {
    const url = serverAddress();
    if (!url) {
      this.say('Online play is not set up on this page yet.');
      return;
    }
    const name = this.nameBox.value.trim() || 'Pilot';
    save({ name: this.nameBox.value.trim() });
    this.leave();
    this.wish = wish;
    this.busy(true);
    this.say('Connecting...');
    this.line = new Connection(
      url,
      name,
      {
        onState: (state) => {
          if (state === 'waking') {
            this.say('Waking the server. This can take a minute. You can go back and practise, then try again.');
          } else if (state === 'open') {
            this.line!.send(this.wish!);
          } else if (state === 'failed') {
            this.leave();
            this.say('The server cannot be reached. Check your connection and try again.');
          } else if (state === 'lost') {
            const { room } = this;
            this.leave();
            const again = room ? ` Your room was ${room.code}.` : '';
            if (room) this.codeBox.value = room.code;
            this.events.onGone(`The connection was lost.${again}`);
          }
        },
        onMessage: (m) => {
          switch (m.t) {
            case 'reload':
              this.leave();
              this.say('This page is out of date. Reload it to play online.');
              break;
            case 'refused':
              this.leave();
              this.say(REFUSALS[m.why]);
              break;
            case 'room':
              this.room = m;
              this.say('');
              this.busy(false);
              this.show(m);
              if (!m.playing || !this.inRound) this.events.onRoom();
              if (!m.playing) this.inRound = false;
              break;
            case 'round':
              this.inRound = true;
              this.events.onRound(m);
              break;
            case 'skipping':
              this.events.onSkipping();
              break;
            case 'closing':
              this.events.onNotice('The server is about to restart');
              break;
          }
        },
        onBytes: (bytes) => this.events.onBytes(bytes),
      },
      import.meta.env.DEV ? lineFrom(new URLSearchParams(location.search)) : null,
    );
    this.inRound = false;
  }

  /** False while waiting for a round to end after joining late. */
  private inRound = false;

  private show(room: RoomInfo): void {
    byId('lobby-code').textContent = room.code;
    byId('lobby-players').replaceChildren(
      ...room.members.map(({ id, name }) => {
        const item = document.createElement('li');
        item.textContent = name;
        const notes = [id === room.you ? 'you' : '', id === room.host ? 'host' : ''].filter(Boolean).join(', ');
        if (notes) {
          const tag = document.createElement('small');
          tag.textContent = notes;
          item.append(' ', tag);
        }
        return item;
      }),
    );
    const { isHost } = this;
    for (const input of this.choices) {
      input.checked = room.settings[input.name === 'room-skill' ? 'skill' : 'pace'] === input.value;
      input.disabled = !isHost;
    }
    byId('start-room').hidden = !isHost || room.playing;
    byId('lobby-status').textContent = room.playing
      ? 'A round is on. You join when the next one starts.'
      : isHost
        ? 'Bots fill the empty places.'
        : 'Waiting for the host to start.';
  }

  private change(): void {
    const pick = (name: string): string => this.choices.find((c) => c.name === name && c.checked)!.value;
    const settings = { ...this.room!.settings, skill: pick('room-skill'), pace: pick('room-pace') } as RoomSettings;
    this.line?.send({ t: 'set', settings });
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

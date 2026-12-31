import { save, saved } from './saved';

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Chrome and Android offer this. It is not in TypeScript's own list of events. */
interface InstallOffer extends Event {
  prompt(): Promise<unknown>;
}

const systemCalm = matchMedia('(prefers-reduced-motion: reduce)');

/** Less camera movement, by choice or because the device asks for it. */
export const isCalm = (): boolean => saved.calm ?? systemCalm.matches;

type Switch = 'invert' | 'autoFire' | 'leftHanded' | 'calm';

/** Connects the settings screen to what is kept on this device. */
export function bindSettings(changed: () => void): void {
  const apply = (): void => {
    document.body.classList.toggle('left-handed', saved.leftHanded);
    document.body.classList.toggle('own-fire', !saved.autoFire);
    document.body.classList.toggle('calm', isCalm());
    changed();
  };

  const bindRange = (id: string, key: 'sensitivity' | 'volume', show: (v: number) => string): void => {
    const input = byId<HTMLInputElement>(id);
    const text = byId(`${id}-value`);
    const tell = (): void => {
      text.textContent = show(Number(input.value));
      input.setAttribute('aria-valuetext', text.textContent);
    };
    input.value = String(saved[key]);
    tell();
    input.addEventListener('input', () => {
      save({ [key]: Number(input.value) });
      tell();
      apply();
    });
  };
  bindRange('sensitivity', 'sensitivity', (v) => `${Math.round(v * 100)}%`);
  bindRange('volume', 'volume', (v) => `${Math.round(v * 100)}%`);

  const calm = byId<HTMLInputElement>('calm');
  for (const key of ['invert', 'autoFire', 'leftHanded', 'calm'] satisfies Switch[]) {
    const input = byId<HTMLInputElement>(key);
    input.checked = key === 'calm' ? isCalm() : saved[key];
    input.addEventListener('change', () => {
      save({ [key]: input.checked });
      apply();
    });
  }
  systemCalm.addEventListener('change', () => {
    calm.checked = isCalm();
    apply();
  });

  for (const input of document.querySelectorAll<HTMLInputElement>('input[name="quality"]')) {
    input.checked = input.value === saved.quality;
    input.addEventListener('change', () => {
      save({ quality: input.value as typeof saved.quality });
      apply();
    });
  }
  apply();
  bindInstall();
}

/** Shows the install button where the browser can install the game. iPhones cannot ask, so there it explains how. */
function bindInstall(): void {
  const button = byId('install');
  const installed = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || 'standalone' in navigator && !!navigator.standalone;
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  button.hidden = installed || !apple;
  let offer: InstallOffer | null = null;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    offer = e as InstallOffer;
    button.hidden = false;
  });
  // Also when the player installs from the browser's own menu
  addEventListener('appinstalled', () => {
    offer = null;
    button.hidden = true;
  });
  button.addEventListener('click', () => {
    if (!offer) {
      byId('notice').textContent = 'To install the game, tap Share, then Add to Home Screen.';
      return;
    }
    // An offer works only once. The browser makes a new one if the player may be asked again.
    button.hidden = true;
    void offer.prompt().catch(() => {});
    offer = null;
  });
}

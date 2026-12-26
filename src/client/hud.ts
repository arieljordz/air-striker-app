import { Vector3, type PerspectiveCamera, type WebGLRenderer } from 'three';
import type { Plane } from '../sim/flight';
import type { PlaneView } from './camera';
import type { Aim } from './steering';

const el = (id: string): HTMLElement => document.getElementById(id)!;

/** Writes to the page only when a value changes. */
function field(id: string): (text: string) => void {
  const node = el(id);
  let last: string | null = null;
  return (text) => {
    if (text !== last) node.textContent = last = text;
  };
}

export class Hud {
  private readonly speed = field('speed');
  private readonly height = field('height');
  private readonly warning = field('warning');
  private readonly debugText = field('debug');
  private readonly boostFill = el('boost-fill');
  private readonly boostBar = el('boost');
  private readonly aimMark = el('aim');
  private readonly noseMark = el('nose');
  private readonly debugBox = el('debug');
  private readonly point = new Vector3();
  private debugOn = new URLSearchParams(location.search).has('debug');
  private frames = 0;
  private slowest = 0;
  private since = 0;

  constructor() {
    this.debugBox.hidden = !this.debugOn;
    addEventListener('keydown', (e) => {
      if (e.code !== 'Backquote') return;
      this.debugOn = !this.debugOn;
      this.debugBox.hidden = !this.debugOn;
    });
  }

  update(plane: Plane, view: PlaneView, camera: PerspectiveCamera, aim: Aim | null): void {
    this.speed(String(Math.round(view.speed * 3.6)));
    this.height(String(Math.round(view.y)));
    this.warning(!plane.alive ? 'Crashed!' : plane.outOfBounds ? 'Turn back' : '');
    this.boostFill.style.transform = `scaleX(${plane.boost.toFixed(3)})`;
    this.boostBar.classList.toggle('spent', plane.boostSpent);
    this.boostBar.classList.toggle('on', plane.boosting);
    this.mark(this.noseMark, view, view.yaw, view.pitch, camera, plane.alive);
    this.mark(this.aimMark, view, aim?.yaw ?? 0, aim?.pitch ?? 0, camera, plane.alive && aim !== null);
  }

  private mark(node: HTMLElement, p: PlaneView, yaw: number, pitch: number, camera: PerspectiveCamera, on: boolean): void {
    if (on) {
      const reach = 400;
      this.point
        .set(
          p.x + Math.sin(yaw) * Math.cos(pitch) * reach,
          p.y + Math.sin(pitch) * reach,
          p.z - Math.cos(yaw) * Math.cos(pitch) * reach,
        )
        .project(camera);
      on = this.point.z < 1;
    }
    node.style.opacity = on ? '' : '0';
    if (!on) return;
    const x = (this.point.x * 0.5 + 0.5) * innerWidth;
    const y = (0.5 - this.point.y * 0.5) * innerHeight;
    node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  debug(frameSeconds: number, workMs: number, renderer: WebGLRenderer): void {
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
          `${renderer.domElement.width} x ${renderer.domElement.height}`,
      );
    }
    this.frames = this.slowest = this.since = 0;
  }
}

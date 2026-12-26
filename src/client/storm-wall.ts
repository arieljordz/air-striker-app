import { Color, CylinderGeometry, DoubleSide, Mesh, ShaderMaterial, type Scene } from 'three';
import type { World } from '../sim/state';

const HEIGHT = 1500;

/** The wall around the safe area. */
export class StormWall {
  private readonly mesh: Mesh<CylinderGeometry, ShaderMaterial>;

  constructor(scene: Scene) {
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: {
        time: { value: 0 },
        radius: { value: 1 },
        low: { value: new Color(0x5a35c8) },
        high: { value: new Color(0xb9a4ff) },
      },
      vertexShader: `
        varying vec2 spot;
        varying float away;
        void main() {
          spot = uv;
          vec4 view = modelViewMatrix * vec4(position, 1.0);
          away = length(view.xyz);
          gl_Position = projectionMatrix * view;
        }`,
      fragmentShader: `
        uniform float time, radius;
        uniform vec3 low, high;
        varying vec2 spot;
        varying float away;
        void main() {
          float around = spot.x * 6.2832;
          float up = spot.y * ${HEIGHT.toFixed(1)};
          // Whole numbers of waves, so the pattern meets itself without a seam
          float turns = floor(radius / 55.0) + 3.0;
          float a = sin(around * turns + up * 0.012 - time * 1.3);
          float b = sin(around * (turns * 2.0 + 1.0) - up * 0.02 + time * 0.9 + a);
          float cloud = a * 0.5 + b * 0.5;
          float bands = smoothstep(-0.1, 0.9, cloud);
          float fade = pow(1.0 - spot.y, 1.4);
          // Thin out close to the camera so crossing the wall never blinds the player
          float near = smoothstep(5.0, 90.0, away);
          gl_FragColor = vec4(mix(low, high, bands), (0.36 + bands * 0.34) * fade * near);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(new CylinderGeometry(1, 1, HEIGHT, 96, 1, true).translate(0, HEIGHT / 2 - 5, 0), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
  }

  update({ storm }: World, time: number): void {
    this.mesh.visible = storm.active;
    if (!storm.active) return;
    this.mesh.position.set(storm.x, 0, storm.z);
    this.mesh.scale.set(storm.radius, 1, storm.radius);
    this.mesh.material.uniforms.time!.value = time;
    this.mesh.material.uniforms.radius!.value = storm.radius;
  }
}

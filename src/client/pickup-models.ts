import { BoxGeometry, Color, ConeGeometry, Mesh, MeshLambertMaterial, OctahedronGeometry, TorusGeometry, type BufferGeometry, type Scene } from 'three';
import type { MapData, PickupKind } from '../sim/maps/types';
import type { World } from '../sim/state';
import { pickupReady } from '../sim/storm';
import { merge, tint } from './geometry';

export const PICKUP_COLOURS: Record<PickupKind, Color> = {
  repair: new Color(0x3fe07a),
  boost: new Color(0xffd24a),
  double: new Color(0xff4f6d),
};

/** Each kind has its own shape, so colour is not the only cue. */
function shapeOf(kind: PickupKind): BufferGeometry {
  const colour = PICKUP_COLOURS[kind].getHex();
  const ring = tint(new TorusGeometry(9, 0.55, 5, 22), 0xffffff);
  if (kind === 'repair') {
    return merge([
      ring,
      tint(new BoxGeometry(9, 3, 3), colour),
      tint(new BoxGeometry(3, 3, 3).translate(0, 3, 0), colour),
      tint(new BoxGeometry(3, 3, 3).translate(0, -3, 0), colour),
    ]);
  }
  if (kind === 'boost') {
    return merge([
      ring,
      tint(new ConeGeometry(4, 4.5, 4).translate(0, 2.6, 0), colour),
      tint(new ConeGeometry(4, 4.5, 4).translate(0, -1.8, 0), colour),
    ]);
  }
  return merge([
    ring,
    tint(new OctahedronGeometry(3).scale(0.7, 1.5, 0.7).translate(-2.4, 0, 0), colour),
    tint(new OctahedronGeometry(3).scale(0.7, 1.5, 0.7).translate(2.4, 0, 0), colour),
  ]);
}

export class PickupModels {
  private readonly meshes: Mesh[];
  private readonly shapes: Record<PickupKind, BufferGeometry>;
  private readonly material = new MeshLambertMaterial({ vertexColors: true, emissive: 0x555555, flatShading: true });

  constructor(scene: Scene, map: MapData) {
    const shapes = (this.shapes = { repair: shapeOf('repair'), boost: shapeOf('boost'), double: shapeOf('double') });
    this.meshes = map.pickups.map((spot) => {
      const mesh = new Mesh(shapes[spot.kind], this.material);
      mesh.position.set(spot.x, spot.y, spot.z);
      scene.add(mesh);
      return mesh;
    });
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.removeFromParent();
    for (const shape of Object.values(this.shapes)) shape.dispose();
    this.material.dispose();
  }

  update(world: World, time: number): void {
    this.meshes.forEach((mesh, i) => {
      mesh.visible = pickupReady(world, i);
      mesh.rotation.y = time * 1.4 + i;
      mesh.position.y = world.map.pickups[i]!.y + Math.sin(time * 1.6 + i) * 1.5;
    });
  }
}

import {
  BoxGeometry,
  CircleGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  SphereGeometry,
} from 'three';
import { merge, tint } from './geometry';

const CREAM = 0xfff4dc;
const DARK = 0x2b3440;
const GLASS = 0x8fdcff;

export interface PlaneModel {
  root: Group;
  shadow: Mesh;
  spin(radians: number): void;
}

const paint = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
const bladeShape = new BoxGeometry(3.3, 0.24, 0.07);
const bladePaint = new MeshLambertMaterial({ color: DARK });
const blurShape = new CircleGeometry(1.7, 20);
const blurPaint = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.16, side: DoubleSide, depthWrite: false });

/** A small propeller plane facing -Z, about 9 m long and 11 m wide. */
export function createPlaneModel(colour: number): PlaneModel {
  const nose = -Math.PI / 2; // turns an upright cylinder so its top faces forward
  const body = merge([
    tint(new CylinderGeometry(0.98, 1.05, 2.4, 10).rotateX(nose).translate(0, 0, -2.5), colour),
    tint(new CylinderGeometry(1.05, 0.38, 5.2, 10).rotateX(nose).translate(0, 0.05, 1.3), CREAM),
    tint(new CylinderGeometry(0.86, 0.99, 0.35, 10).rotateX(nose).translate(0, 0, -3.85), DARK),
    tint(new ConeGeometry(0.42, 0.95, 8).rotateX(nose).translate(0, 0, -4.45), colour),
    tint(new SphereGeometry(0.72, 8, 6).scale(0.85, 0.95, 1.7).translate(0, 0.95, -0.35), GLASS),
    // Wings
    tint(new BoxGeometry(7.4, 0.24, 1.9).translate(0, -0.3, -0.9), CREAM),
    tint(new BoxGeometry(1.8, 0.22, 1.7).translate(-4.55, -0.26, -0.9), colour),
    tint(new BoxGeometry(1.8, 0.22, 1.7).translate(4.55, -0.26, -0.9), colour),
    // Tail
    tint(new BoxGeometry(3.8, 0.18, 1.1).translate(0, 0.25, 3.5), CREAM),
    tint(new BoxGeometry(0.2, 1.7, 1.15).rotateX(-0.3).translate(0, 1.05, 3.6), colour),
    // Gun barrels
    tint(new CylinderGeometry(0.09, 0.09, 1.2, 5).rotateX(nose).translate(-2.2, -0.3, -2.3), DARK),
    tint(new CylinderGeometry(0.09, 0.09, 1.2, 5).rotateX(nose).translate(2.2, -0.3, -2.3), DARK),
  ]);

  const root = new Group();
  root.rotation.order = 'YXZ';
  root.add(new Mesh(body, paint));

  const propeller = new Group();
  propeller.position.z = -4.25;
  propeller.add(new Mesh(bladeShape, bladePaint), new Mesh(blurShape, blurPaint));
  root.add(propeller);

  const shadow = new Mesh(
    merge([
      tint(new BoxGeometry(1.7, 0.01, 8.4), 0),
      tint(new BoxGeometry(10.6, 0.01, 1.9).translate(0, 0.02, -0.9), 0),
      tint(new BoxGeometry(3.8, 0.01, 1.1).translate(0, 0.02, 3.4), 0),
    ]),
    new MeshBasicMaterial({ color: 0x06303f, transparent: true, depthWrite: false }),
  );

  return { root, shadow, spin: (radians) => propeller.rotateZ(radians) };
}

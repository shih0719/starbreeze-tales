import * as THREE from 'three';
import { toon, toonMesh } from '../render/toon';

// 訓練場與試煉共用的背景零件。

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 風車；blades 每幀自行轉動 */
export function buildWindmill(sails = 4): { group: THREE.Group; blades: THREE.Group } {
  const group = new THREE.Group();
  const tower = toonMesh(new THREE.CylinderGeometry(1.3, 2.1, 9, 10), toon(0xfff3de));
  tower.position.y = 4.5;
  const roof = toonMesh(new THREE.ConeGeometry(1.8, 2.4, 10), toon(0xff7b6b));
  roof.position.y = 10.2;
  const blades = new THREE.Group();
  blades.position.set(0, 8.4, 1.9);
  const sailMat = toon(0xfffaf0);
  for (let i = 0; i < sails; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i / 4) * Math.PI * 2;
    const sail = toonMesh(new THREE.BoxGeometry(1.1, 5.2, 0.1), sailMat);
    sail.position.y = 3.0;
    arm.add(sail);
    blades.add(arm);
  }
  group.add(tower, roof, blades);
  return { group, blades };
}

const cloudGeo = new THREE.SphereGeometry(1, 12, 10);

export function buildCloud(rand: () => number, mat: THREE.Material): THREE.Group {
  const c = new THREE.Group();
  for (let j = 0; j < 4; j++) {
    const b = new THREE.Mesh(cloudGeo, mat);
    b.scale.setScalar(1.5 + rand() * 1.5);
    b.position.set(j * 2 - 3, rand(), rand() - 0.5);
    c.add(b);
  }
  return c;
}

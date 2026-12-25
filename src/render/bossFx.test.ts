import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ArcSwing, BossFx, CLIPS, type BossFxKind } from './bossFx';

const shown = (root: THREE.Object3D) => root.children.filter((o) => o.visible);
const uniform = (g: THREE.Object3D, name: string) => ((g.children[0] as THREE.Mesh).material as THREE.ShaderMaterial).uniforms[name].value;

/** 每種特效各播一次 */
const calls: Record<BossFxKind, (fx: BossFx) => void> = {
  dust: (fx) => fx.dust(1, 2, 3, 0x9db7c9),
  fissure: (fx) => fx.fissure(0, 0, 0, 1.3, 17, 0x7df0f2, 1),
  surge: (fx) => fx.surge(0, -14, 0, 3, 28, 0x55f9d8, 1),
  star: (fx) => fx.star(0, 0, 4, 0xc7a0ff),
  beam: (fx) => fx.beam(0, 0, 0, 1.8, 12, 0x68e8ff),
};

describe('boss attack effects', () => {
  for (const kind of Object.keys(calls) as BossFxKind[]) {
    it(`${kind}: idle until played, gone within 0.8 s, reuses its slots`, () => {
      const root = new THREE.Group();
      const fx = new BossFx(root, { [kind]: 2 });
      const before = [...root.children];
      expect(shown(root)).toHaveLength(0);
      for (let round = 0; round < 3; round++) {
        calls[kind](fx);
        expect(shown(root)).toHaveLength(1);
        for (let t = 0; t < 0.1; t += 1 / 60) fx.update(1 / 60);
        expect(shown(root)).toHaveLength(1);
        for (let t = 0; t < 0.7; t += 1 / 60) fx.update(1 / 60);
        expect(shown(root)).toHaveLength(0);
      }
      expect(root.children).toEqual(before);
      fx.dispose();
      expect(root.children).toHaveLength(0);
    });
  }

  it('freezes during hitstop', () => {
    const root = new THREE.Group();
    const fx = new BossFx(root, { dust: 1 });
    calls.dust(fx);
    for (let i = 0; i < 200; i++) fx.update(0);
    expect(uniform(shown(root)[0], 'uTime')).toBeCloseTo(CLIPS.dust.from);
  });

  it('takes the oldest slot when all are busy', () => {
    const root = new THREE.Group();
    const fx = new BossFx(root, { star: 2 });
    for (const x of [1, 2, 3]) {
      fx.star(x, 0, 2, 0xffffff);
      fx.update(0.05);
    }
    expect(shown(root).map((g) => g.position.x).sort()).toEqual([2, 3]);
  });

  it('covers a fissure lane from start to end', () => {
    const root = new THREE.Group();
    const fx = new BossFx(root, { fissure: 2 });
    fx.fissure(3, -1, Math.PI / 2, 1.3, 17, 0x7df0f2);
    root.updateMatrixWorld(true);
    // 素材主裂痕在 x = -2.25 到 2.25
    const xs = shown(root).flatMap((g) => [-2.25, 2.25].map((x) => g.localToWorld(new THREE.Vector3(x, 0, 0))));
    expect(Math.min(...xs.map((p) => p.x))).toBeCloseTo(3);
    expect(Math.max(...xs.map((p) => p.x))).toBeCloseTo(20);
    for (const p of xs) expect(p.z).toBeCloseTo(-1);
  });

  it('raises the tide along the whole lane at once and stays inside it', () => {
    const root = new THREE.Group();
    const fx = new BossFx(root, { surge: 5 });
    fx.surge(0, -14, 0, 3, 28, 0x55f9d8);
    const crests = shown(root);
    const start = crests.map((g) => g.position.z).sort((a, b) => a - b);
    expect(start).toHaveLength(5);
    expect(start[0]).toBe(-14);
    for (let i = 1; i < 5; i++) expect(start[i] - start[i - 1]).toBeCloseTo(5.6);
    while (shown(root).length) fx.update(1 / 60);
    expect(Math.max(...crests.map((g) => g.position.z))).toBeGreaterThan(13);
    expect(Math.max(...crests.map((g) => g.position.z))).toBeLessThan(14.5);
  });

  it('spans a beam between both ends, also when replayed elsewhere', () => {
    const root = new THREE.Group();
    const fx = new BossFx(root, { beam: 1 });
    calls.beam(fx);
    fx.update(0.1);
    fx.beam(2, 1, Math.PI / 2, 1.8, 10, 0xffffff);
    root.updateMatrixWorld(true);
    const g = shown(root)[0];
    const a = g.localToWorld(new THREE.Vector3(-2.4, 0, 0));
    const b = g.localToWorld(new THREE.Vector3(2.4, 0, 0));
    expect([a.x, a.z, b.x, b.z].map((v) => +v.toFixed(3))).toEqual([2, 1, 12, 1]);
  });
});

it('sweeps exactly the attacked arc at the attack range', () => {
  const root = new THREE.Group();
  const swing = new ArcSwing(root, 0x68e8ff);
  const arc = 170 * Math.PI / 180;
  swing.play(1, 1, 2, 0.4, 7, arc, -1);
  const mesh = root.children[0].children[0] as THREE.Mesh;
  const yaws: number[] = [];
  for (let i = 0; i < 12; i++) {
    swing.update(1 / 60);
    const p = mesh.geometry.getAttribute('position');
    const quads = mesh.geometry.drawRange.count / 6;
    for (let k = 0; k <= quads && quads; k++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, k * 2 + 1).sub(new THREE.Vector3(1, 1, 2));
      expect(v.length()).toBeCloseTo(7, 3);
      yaws.push(Math.atan2(v.x, v.z));
    }
  }
  expect(Math.max(...yaws)).toBeCloseTo(0.4 + arc / 2, 2);
  expect(Math.min(...yaws)).toBeCloseTo(0.4 - arc / 2, 2);
  for (let i = 0; i < 30; i++) swing.update(1 / 60);
  expect(mesh.geometry.drawRange.count).toBe(0);
});

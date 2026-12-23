import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { lightningArrow, BurstPool, ICE_BURST, WeaponTrail, WindVortex, thunderBurst, type BladePose } from './vfx';

const REACH = 2;
const pose = (yaw: number): BladePose => ({ pos: new THREE.Vector3(1, 0.8, -3), yaw, pitch: 0 });

function setup() {
  const scene = new THREE.Scene();
  const trail = new WeaponTrail(scene);
  const mesh = scene.children[0].children[0] as THREE.Mesh;
  /** 刀光外緣的頂點（內外緣交錯排列） */
  const rim = () => {
    const p = mesh.geometry.getAttribute('position');
    const quads = mesh.geometry.drawRange.count / 6;
    return quads ? Array.from({ length: quads + 1 }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i * 2 + 1)) : [];
  };
  return { trail, rim };
}

describe('weapon trail', () => {
  it('stays round when one frame covers a large angle', () => {
    const { trail, rim } = setup();
    trail.update(1 / 60, pose(-1), false, REACH, 0xffffff);
    trail.update(1 / 60, pose(1.2), true, REACH, 0xffffff);
    const pts = rim();
    expect(pts.length).toBeGreaterThan(15);
    const c = pose(0).pos;
    for (const p of pts) expect(p.distanceTo(c)).toBeCloseTo(REACH, 3);
    for (let i = 1; i < pts.length; i++) expect(pts[i].distanceTo(pts[i - 1])).toBeLessThan(0.3);
  });

  it('is empty before a swing, holds during hitstop and fades out afterwards', () => {
    const { trail, rim } = setup();
    trail.update(1 / 60, pose(0), false, REACH, 0xffffff);
    expect(rim()).toHaveLength(0);
    trail.update(1 / 60, pose(1), true, REACH, 0xffffff);
    const n = rim().length;
    for (let i = 0; i < 30; i++) trail.update(0, pose(1), true, REACH, 0xffffff);
    expect(rim()).toHaveLength(n);
    for (let i = 0; i < 30; i++) trail.update(1 / 60, pose(1), false, REACH, 0xffffff);
    expect(rim()).toHaveLength(0);
  });
});

it('keeps the visible wind vortex when trimming the legacy runtime', () => {
  const wind = new WindVortex(1);
  wind.update(1 / 60);
  expect(wind.group.children.some((o) => o.visible && o instanceof THREE.Mesh)).toBe(true);
  wind.dispose();
});

describe('burst pool', () => {
  it.each([['thunder', thunderBurst(0xffd91f)], ['ice', ICE_BURST]])('%s: reuses finished instances and restarts them from the beginning', (_name, spec) => {
    const scene = new THREE.Scene();
    const pool = new BurstPool(spec);
    const run = () => {
      const s = pool.play(scene, 1, 2, 0.7);
      const group = scene.children[0];
      let frames = 1;
      while (s.update(1 / 60)) frames++;
      s.dispose();
      return { group, frames };
    };
    const a = run();
    const b = run();
    expect(scene.children).toHaveLength(0);
    expect(b.group).toBe(a.group);
    expect(b.frames).toBe(a.frames);
    expect(b.group.scale.x).toBeCloseTo(a.group.scale.x);
    expect(a.frames).toBeLessThan(60);
  });
});

it('charges, fires and drains the golden lightning arrow', () => {
  const scene = new THREE.Scene();
  const arrow = lightningArrow(scene, 0, 1);
  arrow.update(1.2);
  expect(arrow.phase).toBe('active');
  arrow.hit(new THREE.Vector3(0, 0.85, 5));
  arrow.update(1.5);
  expect(arrow.finished).toBe(true);
  arrow.dispose();
  expect(scene.children).toHaveLength(0);
});

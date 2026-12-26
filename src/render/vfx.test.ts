import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Fx } from './fx';
import { lightningArrow, WeaponTrail, WindVortex, type BladePose } from './vfx';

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
  it('clears the previous tier immediately and restores plain weapon settings', () => {
    const scene = new THREE.Scene();
    const trail = new WeaponTrail(scene);
    const mesh = scene.children[0].children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    trail.update(0.02, pose(0), false, REACH, 0xffffff);
    trail.update(0.02, pose(1), true, REACH, 0xffcc00, 0.5, 3);
    expect(mesh.material.uniforms.uDensity.value).toBe(1);
    expect(mesh.geometry.drawRange.count).toBeGreaterThan(0);
    trail.clear();
    expect(mesh.geometry.drawRange.count).toBe(0);
    trail.update(0.02, pose(0), true, REACH, 0xffffff);
    expect(mesh.material.uniforms.uDensity.value).toBe(0.4);
    expect(mesh.material.uniforms.uDetail.value).toBe(1);
    trail.dispose();
  });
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

it('keeps a wide skill ring thin, fades without additive blending and clears on time', () => {
  const scene = new THREE.Scene();
  const fx = new Fx(scene);
  fx.shockwave({ x: 2, z: 3 }, 8, 0xffcc00, 0.3, 'skill');
  const ring = scene.children[0] as THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  expect(ring.material.blending).toBe(THREE.NormalBlending);
  expect((1 - ring.geometry.parameters.innerRadius) * 8).toBeCloseTo(0.14);
  const opacity = ring.material.opacity;
  fx.update(0.15);
  expect(ring.material.opacity).toBeCloseTo(opacity / 2);
  expect(ring.scale.x).toBeLessThanOrEqual(8);
  fx.update(0.15);
  expect(scene.children).toHaveLength(0);
});

it('keeps the visible wind vortex when trimming the legacy runtime', () => {
  const wind = new WindVortex(1);
  wind.update(1 / 60);
  expect(wind.group.children.some((o) => o.visible && o instanceof THREE.Mesh)).toBe(true);
  wind.dispose();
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

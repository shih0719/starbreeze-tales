import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { laneTelegraph, radialTelegraph, type Telegraph } from './telegraph';

/** 預警在地面上的實際範圍（敵人在原點、面向 +Z） */
function bounds(t: Telegraph): THREE.Box3 {
  t.group.updateMatrixWorld(true);
  const edge = t.group.children[0].children[1] as THREE.Mesh;
  return new THREE.Box3().setFromBufferAttribute(edge.geometry.getAttribute('position') as THREE.BufferAttribute).applyMatrix4(edge.matrixWorld);
}

describe('telegraph covers exactly the attack area', () => {
  it('circle', () => {
    const t = radialTelegraph();
    t.set(3.6, 0.5);
    const b = bounds(t);
    for (const [v, want] of [[b.min.x, -3.6], [b.max.x, 3.6], [b.min.z, -3.6], [b.max.z, 3.6]]) expect(v).toBeCloseTo(want, 3);
  });

  it('sector opens towards +Z', () => {
    const t = radialTelegraph(90);
    t.set(4, 0.5);
    const b = bounds(t);
    expect(b.min.z).toBeCloseTo(0, 3);
    expect(b.max.z).toBeCloseTo(4, 3);
    expect(b.max.x).toBeCloseTo(4 * Math.SQRT1_2, 3);
    expect(b.min.x).toBeCloseTo(-4 * Math.SQRT1_2, 3);
  });

  it('lane starts at the enemy and runs along +Z', () => {
    const t = laneTelegraph();
    t.set(3, 9, 0.5);
    const b = bounds(t);
    for (const [v, want] of [[b.min.x, -1.5], [b.max.x, 1.5], [b.min.z, 0], [b.max.z, 9]]) expect(v).toBeCloseTo(want, 3);
  });

  it('never finishes on its own; the enemy state decides when it disappears', () => {
    const t = radialTelegraph();
    for (let i = 0; i < 300; i++) {
      t.set(2, 1);
      t.update(1 / 60);
    }
    expect(t.group.children[0].visible).toBe(true);
  });
});

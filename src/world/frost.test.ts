import * as THREE from 'three';
import { expect, it } from 'vitest';
import { BELLS, FROST_SITES } from '../sim/frost';
import { buildFrost } from './frost';

it('霜鈴群島的吊鈴成對懸於各探索點上方', () => {
  const group = new THREE.Group();
  buildFrost(group);
  const bells = group.children.find((mesh): mesh is THREE.InstancedMesh =>
    mesh instanceof THREE.InstancedMesh && mesh.geometry instanceof THREE.CylinderGeometry &&
    mesh.geometry.parameters.radiusTop < mesh.geometry.parameters.radiusBottom);
  expect(bells?.count).toBe(BELLS.length * 2);
  const positions = Array.from({ length: bells!.count }, (_, i) => {
    const matrix = new THREE.Matrix4();
    bells!.getMatrixAt(i, matrix);
    return new THREE.Vector3().setFromMatrixPosition(matrix);
  });
  for (const id of BELLS) {
    const { x, z, r } = FROST_SITES[id];
    expect(positions.filter(p => Math.hypot(p.x - x, p.z - z) <= r && p.y > 2.5)).toHaveLength(2);
  }
});

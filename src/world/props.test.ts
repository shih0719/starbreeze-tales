import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PropBatch, SHAPES, lowPoints } from './props';

describe('地圖物件合批', () => {
  it('同形狀合成一個模型，發光零件分開且不描邊', () => {
    const root = new THREE.Group();
    const batch = new PropBatch();
    batch.put(SHAPES.box, 0xffffff, [0, 0, 0], [1, 1, 1]);
    batch.put(SHAPES.box, 0xff0000, [3, 0, 0], [1, 1, 1]);
    batch.put(SHAPES.box, 0xff0000, [6, 0, 0], [1, 1, 1], { glow: true });
    batch.finish(root, 0.03);
    expect(root.children.map((m) => (m as THREE.InstancedMesh).count)).toEqual([2, 2, 1]);
  });

  it('lowPoints 套用零件與父物件的位移，並略過高處', () => {
    const root = new THREE.Group();
    root.position.x = 10;
    const batch = new PropBatch();
    batch.put(SHAPES.box, 0xffffff, [2, 0.5, 0], [2, 1, 1]);
    batch.put(SHAPES.box, 0xffffff, [50, 9, 0], [1, 1, 1]);
    batch.finish(root);
    const xs = lowPoints(root).map((p) => p.x);
    expect(Math.min(...xs)).toBeCloseTo(11);
    expect(Math.max(...xs)).toBeCloseTo(13);
  });
});

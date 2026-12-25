import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SimWorld } from '../sim/world';
import { buildArena } from './arena';
import { buildArenaProps, type ArenaProps } from './arenaProps';
import { lowPoints } from './props';

const MARGIN = 0.3;
const area = new SimWorld().area;

/** 離可走範圍邊緣最近的距離；負值表示伸進範圍內 */
const clearance = (root: THREE.Object3D, maxY?: number) =>
  Math.min(...lowPoints(root, maxY).map((p) => Math.hypot(p.x - area.x, p.z - area.z) - area.r));

/** 南側（會擋在角色與鏡頭之間）物件的最高點 */
const southTop = (root: THREE.Object3D) =>
  Math.max(...lowPoints(root, Infinity).filter((p) => p.z > 4).map((p) => p.y));

const advance = (props: { update(dt: number): void }, seconds: number, check?: () => void) => {
  for (let i = 0; i < seconds * 30; i++) {
    props.update(1 / 30);
    if (i % 15 === 0) check?.();
  }
};

const build = (): ArenaProps => buildArenaProps(new THREE.Scene());

describe('訓練場裝飾', () => {
  it('不伸進可走範圍，動起來之後也一樣', () => {
    const props = build();
    expect(clearance(props.group)).toBeGreaterThanOrEqual(MARGIN);
    advance(props, 5, () => expect(clearance(props.group, 5)).toBeGreaterThanOrEqual(MARGIN));
  });

  it('南側只有矮物件', () => {
    const props = build();
    const top = southTop(props.group);
    expect(top).toBeGreaterThan(0.5);
    expect(top).toBeLessThanOrEqual(1);
  });

  it('擺錯位置時檢查會失敗', () => {
    const props = build();
    props.group.position.z = 2.5;
    expect(clearance(props.group)).toBeLessThan(MARGIN);
    props.group.position.z = 0;
    props.group.rotation.y = Math.PI;
    expect(southTop(props.group)).toBeGreaterThan(1);
  });

  it('不與石柱和樹重疊', () => {
    const scene = new THREE.Scene();
    const { group } = buildArena(scene);
    const props = group.getObjectByName('arenaProps')!;
    const points = lowPoints(props, 5);
    const obstacles = group.children.filter((o) => o.name === 'pillar' || o.name === 'tree');
    expect(obstacles).toHaveLength(80);
    const box = new THREE.Box3();
    for (const o of obstacles) {
      box.setFromObject(o);
      const r = (box.max.x - box.min.x) / 2;
      const gap = Math.min(...points.map((p) => Math.hypot(p.x - o.position.x, p.z - o.position.z)));
      expect(gap, `${o.name} (${o.position.x.toFixed(1)}, ${o.position.z.toFixed(1)})`).toBeGreaterThan(r);
    }
  });

  it('訓練場更新時旗面與火焰會動，旗桿側固定', () => {
    const scene = new THREE.Scene();
    const arena = buildArena(scene);
    const shape = (name: string) => lowPoints(scene.getObjectByName(name)!, Infinity);
    const moved = (a: THREE.Vector3[], b: THREE.Vector3[]) => Math.max(...a.map((p, i) => p.distanceTo(b[i])));
    const flags = shape('flags'), fire = shape('fire');
    advance(arena, 0.4);
    const after = shape('flags');
    expect(moved(flags, after)).toBeGreaterThan(0.1);
    expect(moved(fire, shape('fire'))).toBeGreaterThan(0.1);
    const poleX = Math.min(...flags.map((p) => p.x));
    const pinned = flags.flatMap((p, i) => (p.x - poleX < 1e-3 ? [p.distanceTo(after[i])] : []));
    expect(pinned.length).toBeGreaterThan(0);
    expect(Math.max(...pinned)).toBeLessThan(1e-6);
  });
});

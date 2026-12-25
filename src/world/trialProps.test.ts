import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_BOSS, HUB, HUB_START, ISLE_E, ISLE_W, ROOM_A, ROOM_B, ROOM_BOSS, START, confineToMap,
} from '../sim/trialMap';
import { PropBatch, SHAPES, lowPoints } from './props';
import { TrialProps } from './trialProps';

const MARGIN = 0.2;
/** 橋臂末端外角掃過的半徑；橋面比可走範圍每側寬 0.35 */
const HUB_SWEEP = Math.hypot(HUB.arm, HUB.half + 0.35);
const ISLANDS = [START, ROOM_A, ROOM_B, ROOM_BOSS, ISLE_E, ISLE_W];
/** 鏡頭位移 (0, 12, 15.5)：高 1 公尺會往北遮住多遠 */
const SHADE = 15.5 / 12;

const hubDist = (x: number, z: number) => Math.hypot(x - HUB.x, z - HUB.z) - HUB_SWEEP;

/** 離可走範圍的距離，門開、門關與 HUB 所有角度取最近 */
function walkDist(x: number, z: number): number {
  let best = hubDist(x, z);
  for (const gate of [true, false]) {
    for (const angle of [HUB_START, HUB_START + 0.8]) {
      const q = { x, z };
      confineToMap(q, angle, gate);
      best = Math.min(best, Math.hypot(q.x - x, q.z - z));
    }
  }
  return best;
}

const show = (p: THREE.Vector3) => p.toArray().map((v) => v.toFixed(2)).join(', ');

/** 伸進可走範圍的點；高處也不能懸在角色頭上 */
const blocking = (pts: THREE.Vector3[]) =>
  pts.filter((p) => p.y > -0.3 && walkDist(p.x, p.z) < MARGIN).map(show);
/** 會被旋轉的橋面撞到的點，含橋面厚度 */
const inHubSweep = (pts: THREE.Vector3[]) =>
  pts.filter((p) => p.y > -0.5 && hubDist(p.x, p.z) < MARGIN).map(show);
/** 從鏡頭看會蓋住角色上半身的點 */
const hiding = (pts: THREE.Vector3[]) =>
  pts.filter((p) => p.y > 1 && walkDist(p.x, p.z - (p.y - 1) * SHADE) <= 0).map(show);
/** 島南側過高的點 */
const tallSouth = (pts: THREE.Vector3[]) =>
  pts.filter((p) => p.y > 1 && ISLANDS.some((c) =>
    p.z > c.z + c.r * 0.5 && Math.hypot(p.x - c.x, p.z - c.z) < c.r + 4)).map(show);

function check(root: THREE.Object3D): void {
  const pts = lowPoints(root, Infinity);
  expect(pts.length).toBeGreaterThan(1000);
  expect(blocking(pts).slice(0, 5)).toEqual([]);
  expect(inHubSweep(pts).slice(0, 5)).toEqual([]);
  expect(hiding(pts).slice(0, 5)).toEqual([]);
  expect(tallSouth(pts).slice(0, 5)).toEqual([]);
}

const box = (x: number, y: number, z: number) => {
  const root = new THREE.Group();
  const batch = new PropBatch();
  batch.put(SHAPES.box, 0xffffff, [x, y, z], [0.5, 0.5, 0.5]);
  batch.finish(root);
  return lowPoints(root, Infinity);
};

describe('試煉裝飾物件', () => {
  it('不進入可走範圍與浮橋掃過的範圍，也不擋住角色；動起來也一樣', () => {
    const props = new TrialProps();
    check(props.group);
    for (let step = 0; step < 4; step++) {
      for (let i = 0; i < 40; i++) props.update(1 / 30);
      check(props.group);
    }
  }, 60_000);

  it('擺錯位置時檢查會抓到', () => {
    expect(blocking(box(START.x + START.r, 0.3, START.z))).not.toEqual([]);
    expect(blocking(box(BRIDGE_BOSS.x, 0.3, BRIDGE_BOSS.z))).not.toEqual([]);
    expect(inHubSweep(box(7.5, 0, -38 + 7.5))).not.toEqual([]);
    expect(hiding(box(0, 3, START.z + START.r + 1))).not.toEqual([]);
    expect(tallSouth(box(0, 1.5, ROOM_BOSS.z + ROOM_BOSS.r + 1))).not.toEqual([]);
    expect(blocking(box(START.x + START.r + 1, 0.3, START.z))).toEqual([]);
  });

  it('風車、風鈴與蒸汽會動', () => {
    const props = new TrialProps();
    expect(props.rotors).toHaveLength(4);
    expect(props.chimes).toHaveLength(16);
    const spin = props.rotors.map((r) => r.rotation.z);
    const swing = props.chimes.map((c) => c.rotation.z);
    const steam = [...props.steam.mesh.instanceMatrix.array];
    props.update(0.4);
    props.rotors.forEach((r, i) => expect(Math.abs(r.rotation.z - spin[i])).toBeGreaterThan(0.1));
    props.chimes.forEach((c, i) => expect(c.rotation.z).not.toBeCloseTo(swing[i], 3));
    for (let i = 0; i < props.steam.mesh.count; i++) {
      expect(props.steam.mesh.instanceMatrix.array[i * 16 + 13]).not.toBeCloseTo(steam[i * 16 + 13], 3);
    }
  });
});

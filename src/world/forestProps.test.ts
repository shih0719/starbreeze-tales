import { NodeIO } from '@gltf-transform/core';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { placeLandmarks } from './forestLandmarks';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FOREST, SITES, confineForest } from '../sim/forest';
import { paintForest } from './forest';
import { buildForestProps } from './forestProps';
import { PropBatch, SHAPES, lowPoints } from './props';

const LOW = 0.35;
const OVERHEAD = 2.6;
const PATH_CLEARANCE = 1.2;

/** 從地圖的繪製指令取得步道中線，不另抄一份座標 */
function trailPoints(): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  let at = new THREE.Vector2();
  const add = (curve: THREE.Curve<THREE.Vector2>, x: number, z: number) => {
    out.push(...curve.getPoints(60));
    at = new THREE.Vector2(x, z);
  };
  const v = (x: number, z: number) => new THREE.Vector2(x, z);
  const calls: Record<string, (...n: number[]) => void> = {
    moveTo: (x, z) => { at = v(x, z); },
    quadraticCurveTo: (a, b, x, z) => add(new THREE.QuadraticBezierCurve(at, v(a, b), v(x, z)), x, z),
    bezierCurveTo: (a, b, c, d, x, z) => add(new THREE.CubicBezierCurve(at, v(a, b), v(c, d), v(x, z)), x, z),
  };
  const ctx = new Proxy({}, { get: (_, key) => calls[String(key)] ?? (() => {}), set: () => true });
  paintForest(ctx as CanvasRenderingContext2D, false);
  return out;
}
const trail = trailPoints();

/** 角色走得到的位置：不會被 confineForest 推開 */
function walkable(p: THREE.Vector3): boolean {
  const q = { x: p.x, z: p.z };
  confineForest(q);
  return Math.hypot(q.x - p.x, q.z - p.z) < 1e-6;
}

const describePoint = (p: THREE.Vector3) => p.toArray().map((n) => n.toFixed(2)).join(', ');

function blocking(root: THREE.Object3D): string[] {
  return lowPoints(root, OVERHEAD).filter((p) => p.y > LOW && walkable(p)).map(describePoint);
}

function crowding(root: THREE.Object3D): string[] {
  return lowPoints(root, LOW + 1e-6)
    .filter((p) => walkable(p) && (
      Object.values(SITES).some((s) => Math.hypot(p.x - s.x, p.z - s.z) < s.r) ||
      trail.some((q) => (p.x - q.x) ** 2 + (p.z - q.y) ** 2 < PATH_CLEARANCE ** 2)
    ))
    .map(describePoint);
}

/** 外圍南側會擋住鏡頭的高物件 */
function tallSouth(root: THREE.Object3D): string[] {
  return lowPoints(root, Infinity).filter((p) => p.z > 12 && Math.hypot(p.x, p.z) > FOREST.r && p.y > 1).map(describePoint);
}

function sample(x: number, y: number, z: number): THREE.Group {
  const root = new THREE.Group();
  const batch = new PropBatch();
  batch.put(SHAPES.box, 0xffffff, [x, y, z], [0.2, 0.2, 0.2]);
  batch.finish(root);
  return root;
}

describe('蕨光之森的特色物件', () => {
  it('Bob 地標可載入、兩端各有封印，低處實體符合碰撞範圍', async () => {
    const io = new NodeIO();
    const bytes = await io.writeBinary(await io.read('public/models/forest/landmarks.glb'));
    const source = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '');
    const group = placeLandmarks(source.scene);
    expect(group.getObjectByName('seal')).toMatchObject({ count: 2 });
    expect(group.getObjectByName('cave')).toMatchObject({ count: 2 });
    expect(blocking(group)).toEqual([]);
    const stele = new THREE.Box3().setFromObject(group.getObjectByName('stele')!);
    expect(stele.min.y).toBeCloseTo(0);
    expect(stele.max.y).toBeCloseTo(2.86);
  });

  // 要逐點掃過整片地景，CI 機器比預設的 5 秒慢
  it('推進動畫前後都不佔用可走範圍、觸發圈與步道', { timeout: 30000 }, () => {
    const { group, update } = buildForestProps();
    for (const t of [0, 0.7, 1.9, 3.3, 5.8, 60]) {
      update(t);
      expect(blocking(group), `t=${t}`).toEqual([]);
      expect(crowding(group), `t=${t}`).toEqual([]);
    }
  });

  it('外圍南側有裝飾但都不高於 1 公尺', () => {
    const { group } = buildForestProps();
    expect(lowPoints(group, 1).some((p) => p.z > FOREST.r)).toBe(true);
    expect(tallSouth(group)).toEqual([]);
  });

  it('檢查方法能抓出擺錯的物件', () => {
    expect(trail.length).toBeGreaterThan(400);
    expect(blocking(sample(12, 1, 0))).not.toEqual([]);
    expect(blocking(sample(12, 3, 0))).toEqual([]);
    expect(crowding(sample(SITES.arch.x, 0.1, SITES.arch.z + 1))).not.toEqual([]);
    expect(crowding(sample(0, 0.1, 26))).not.toEqual([]);
    expect(tallSouth(sample(0, 1.5, FOREST.r + 2))).not.toEqual([]);
    // 整組平移也會被抓到
    const { group } = buildForestProps();
    group.position.x = 1.5;
    expect(blocking(group)).not.toEqual([]);
  });

  it('垂藤、碎晶、水流與漣漪都會動', () => {
    const { group, update } = buildForestProps();
    const snapshot = () => {
      group.updateMatrixWorld(true);
      const out = new Map<string, number[]>();
      group.traverse((o) => {
        if (o instanceof THREE.InstancedMesh) out.set(o.uuid, [...o.matrixWorld.elements, ...o.instanceMatrix.array]);
      });
      return out;
    };
    const before = snapshot();
    update(2.3);
    const after = snapshot();
    const moved = (root: THREE.Object3D) => {
      let n = 0;
      root.traverse((o) => {
        if (before.has(o.uuid) && before.get(o.uuid)!.some((v, i) => Math.abs(v - after.get(o.uuid)![i]) > 1e-3)) n++;
      });
      return n;
    };
    const groups = group.children.filter((c) => !(c instanceof THREE.Mesh));
    expect(groups).toHaveLength(3); // 兩簾垂藤與瀑布
    expect(moved(groups[0])).toBe(groups[0].children.length);
    expect(moved(groups[1])).toBe(groups[1].children.length);
    expect(moved(groups[2])).toBe(2); // 水流、漣漪
    // 靜態合批不動，只有碎晶會動
    expect(group.children.filter((c) => c instanceof THREE.Mesh && moved(c) > 0)).toHaveLength(1);
  });
});

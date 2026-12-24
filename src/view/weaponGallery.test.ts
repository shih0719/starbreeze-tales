import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { T } from '../tuning';
import { ChargeSeal } from './chargeSeal';
import { finishes } from './weaponFinish';
import { ForgedWeapon } from './forgedWeapon';
import { WeaponGallery } from './weaponGallery';
import { WeaponAccent } from './weaponAccent';

// 保留 Three.js 的幾何、動畫和投影，只替換需要瀏覽器 WebGL 環境的繪製步驟。
const render = vi.fn<(scene: THREE.Scene, camera: THREE.OrthographicCamera) => void>();
vi.mock('three', async original => ({
  ...await original<typeof import('three')>(),
  WebGLRenderer: class {
    setPixelRatio() {}
    getPixelRatio() { return 1; }
    setSize() {}
    render = render;
  },
}));

function setup() {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('devicePixelRatio', 1);
  const canvas = { clientWidth: 320, clientHeight: 162, addEventListener() {} };
  const gallery = new WeaponGallery(canvas as unknown as HTMLCanvasElement);
  return { gallery, canvas };
}

afterEach(() => {
  vi.unstubAllGlobals();
  render.mockClear();
});

function frame() {
  const [scene, camera] = render.mock.lastCall!;
  const model = scene.children.find(o => o instanceof ForgedWeapon)!;
  return { scene, camera, model };
}

it('圖鑑的十六款武器在手機與桌面都能完整展示握柄、護手和尖端', () => {
  const { gallery, canvas } = setup();
  const projection = new THREE.Matrix4();
  const v = new THREE.Vector3();
  for (const [width, height] of [[283, 154], [584, 184]]) {
    canvas.clientWidth = width;
    canvas.clientHeight = height;
    for (const { id } of T.weapons) for (const tier of finishes.keys()) {
      let extent = 0;
      for (const mode of ['idle', 'charge', 'swing'] as const) {
        gallery.show(id, tier, mode);
        const { scene, model, camera } = frame();
        expect([model.kind, model.tier]).toEqual([id, tier]);
        const seal = scene.children.find(o => o instanceof ChargeSeal)!;
        expect(seal.visible).toBe(mode === 'charge');
        if (seal.visible) {
          expect(seal.material.uniforms.tier.value).toBe(tier);
          expect(seal.scale.x * ChargeSeal.radius).toBeLessThan(Math.min(camera.right, camera.top));
        }
        for (let f = 0; f < (mode === 'swing' ? 18 : 2); f++) {
          gallery.update(0.1);
          model.updateMatrixWorld();
          camera.updateMatrixWorld();
          for (const m of model.children) {
            if (!(m instanceof THREE.Mesh) || m.material.transparent) continue;
            projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(m.matrixWorld);
            const p = m.geometry.getAttribute('position');
            for (let i = 0; i < p.count; i++) {
              v.fromBufferAttribute(p, i).applyMatrix4(projection);
              extent = Math.max(extent, Math.abs(v.x), Math.abs(v.y));
            }
          }
        }
      }
      expect(extent, id + ' / ' + tier).toBeGreaterThan(0);
      expect(extent, id + ' / ' + tier).toBeLessThan(1);
    }
  }
  gallery.hide();
});

it('圖鑑試刺沿刀尖發光，每輪只命中一次，換款或離開後清掉殘光', () => {
  const { gallery } = setup();
  gallery.show('dagger', 3, 'swing');
  const { model, scene } = frame();
  const stab = model.children.find(o => o instanceof WeaponAccent)!;
  const fragments = () => scene.children.filter(o => o instanceof THREE.InstancedMesh);
  for (let i = 0; i < 5; i++) gallery.update(0.1);
  expect(stab.visible).toBe(true);
  expect(fragments()).toHaveLength(0);
  gallery.update(0.1);
  gallery.update(0.1);
  gallery.update(0.05);
  expect(fragments()).toHaveLength(1);
  gallery.show('dagger', 3, 'idle');
  expect(frame().model).toBe(model);
  expect(stab.visible).toBe(false);
  expect(fragments()).toHaveLength(0);
  gallery.show('hammer', 2, 'charge');
  expect(model.parent).toBeNull();
  const hammer = frame().model;
  gallery.hide();
  expect(hammer.parent).toBeNull();
  render.mockClear();
  gallery.update(0.1);
  expect(render).not.toHaveBeenCalled();
});

import { defaultHands } from '../progress/build';
import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { T } from '../tuning';
import { craft, newWorkshop, rarities } from '../progress/smith';
import { Fx } from '../render/fx';
import { SimWorld } from '../sim/world';
import { ChargeSeal } from './chargeSeal';
import { forgedGeometry, forgedLengths } from './forgedGeometry';
import { ForgedWeapon } from './forgedWeapon';
import { PlayerView } from './playerView';
import { finishes } from './weaponFinish';
import { DAGGER_TIP } from './weaponMotion';

vi.mock('../render/model', () => ({
  loadToonModel: async () => ({ root: new THREE.Group(), mats: [], animations: [] }),
}));

it('四種品質各有自己的金屬、發光層及揮擊色，十六款武器的頂點都有效', () => {
  expect(finishes.length).toBe(rarities.length);
  expect(new Set(finishes.map(s => s.trail)).size).toBe(rarities.length);
  expect(forgedLengths.dagger).toBe(DAGGER_TIP);
  for (const { id } of T.weapons) {
    const shapes = new Set<string>();
    for (const tier of finishes.keys()) {
      const { steel, light } = forgedGeometry(id, tier);
      const tip = Math.max(steel.boundingBox!.max.z, light.boundingBox!.max.z);
      expect(tip).toBeCloseTo(forgedLengths[id], 4);
      expect(steel.boundingBox!.min.z).toBeLessThan(0);
      shapes.add([steel.getAttribute('position').count, light.getAttribute('position').count].join(':'));
      for (const g of [steel, light]) {
        const count = g.getAttribute('position').count;
        expect(count).toBeGreaterThan(0);
        for (const name of ['position', 'normal', 'color']) {
          const a = g.getAttribute(name);
          expect(a.count).toBe(count);
          expect(a.array.every(Number.isFinite)).toBe(true);
        }
        g.dispose();
      }
    }
    expect(shapes.size).toBe(4);
  }
});

it('頓幀期間晶片停住，蓄力增加光粒，不為每幀新增模型', () => {
  for (const tier of finishes.keys()) {
    const model = new ForgedWeapon('longsword', tier);
    const particles = model.children.find(c => c instanceof THREE.InstancedMesh) as THREE.InstancedMesh;
    const initial = particles.count;
    const resources = model.children.slice();
    model.animate(0.2, 1);
    expect(particles.count).toBeGreaterThan(initial);
    const pose = particles.instanceMatrix.array.slice();
    model.animate(0, 1);
    expect(particles.instanceMatrix.array).toEqual(pose);
    model.animate(0.1, 1);
    expect(particles.instanceMatrix.array).not.toEqual(pose);
    expect(model.children).toHaveLength(resources.length);
    expect(model.children.every((c, i) => c === resources[i])).toBe(true);
    const dispose = vi.spyOn(particles, 'dispose');
    model.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  }
});

it('同一種類換品質、回到基礎武器及移除隊友都會釋放舊模型', () => {
  const world = new SimWorld();
  const player = world.addPlayer('p2');
  const scene = new THREE.Scene();
  const view = new PlayerView(scene, player, world.bus, new Fx(scene));
  const find = () => view.group.getObjectsByProperty('type', 'Group').filter(o => o instanceof ForgedWeapon);
  view.update(1, 0.01);
  expect(find()).toHaveLength(0);
  const oldHp = player.hp;
  let previous: ForgedWeapon | undefined;
  for (const [tier, u] of [0, 0.4, 0.8, 0.99].entries()) {
    const forged = craft(newWorkshop(), [0, 1, 2], () => u)!;
    forged.base = 0;
    player.setLoadout({ ...player.loadout, hands: [{ weapon: forged.base, forged }, { weapon: forged.base === 0 ? 1 : 0 }] });
    const before = JSON.stringify(player.loadout);
    const release = previous && vi.spyOn(previous, 'dispose');
    view.update(1, 1 / 60);
    if (release) expect(release).toHaveBeenCalledOnce();
    const models = find();
    expect(models).toHaveLength(1);
    expect(models[0].tier).toBe(tier);
    previous = models[0];
    player.state = 'charge';
    player.chargeLv = 2;
    view.update(1, 1 / 60);
    expect(find()[0]).toBe(previous);
    const seal = view.group.children.find(o => o instanceof ChargeSeal) as ChargeSeal;
    expect(seal.visible).toBe(true);
    expect(seal.material.uniforms.tier.value).toBe(tier);
    expect(seal.material.depthWrite).toBe(false);
    player.state = 'idle';
    view.update(1, 1 / 60);
    expect(seal.visible).toBe(false);
    expect(JSON.stringify(player.loadout)).toBe(before);
  }
  player.setLoadout({ ...player.loadout, hands: defaultHands(0) });
  view.update(1, 1 / 60);
  expect(find()).toHaveLength(0);
  expect(player.hp).toBe(oldHp);
  const forged = craft(newWorkshop(), [0, 0, 0], () => 0)!;
  player.setLoadout({ ...player.loadout, hands: [{ weapon: forged.base, forged }, { weapon: forged.base === 0 ? 1 : 0 }] });
  view.update(1, 1 / 60);
  const release = vi.spyOn(find()[0], 'dispose');
  view.dispose();
  expect(release).toHaveBeenCalledOnce();
  expect(scene.children).toHaveLength(0);
});

it('命中碎片一次繪製，過期與換圖後無殘留', () => {
  const scene = new THREE.Scene();
  const fx = new Fx(scene);
  const p = new THREE.Vector3();
  for (const tier of finishes.keys()) fx.forgedImpact(p, tier, true, false);
  expect(scene.children.map(c => (c as THREE.InstancedMesh).count)).toEqual([6, 8, 10, 12]);
  fx.update(0.4);
  expect(scene.children).toHaveLength(0);
  fx.forgedImpact(p, 3, false, true);
  fx.clear();
  expect(scene.children).toHaveLength(0);
});

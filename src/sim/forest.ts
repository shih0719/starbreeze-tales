import type { Vec2 } from '../combat/shapes';
import { clampCircle, inCircle, type Circle } from './trialMap';
import type { SimWorld } from './world';

export const FOREST: Circle = { x: 0, z: 0, r: 27 };
export const TRAILHEAD = { x: 0, z: 22 };
export const SITES = {
  mushroom: { x: -21, z: 2, r: 2, name: '月傘菇林' },
  arch: { x: 0, z: -21, r: 2, name: '古樹石門' },
  crystal: { x: 21, z: 2, r: 2, name: '晶簇泉' },
  shrine: { x: 0, z: 0, r: 2.4, name: '蕨光祭壇' },
};
export type SiteId = keyof typeof SITES;
export const GLADES = ['mushroom', 'arch', 'crystal'] as const;
export const SITE_IDS: SiteId[] = [...GLADES, 'shrine'];
export const FOREST_DUST = 20;

// 水面與密林都不可穿越。各區互不相交，外緣留有環繞的步道。
export const POOLS: Circle[] = [
  { x: 8, z: -7, r: 4.5 },
  { x: 22, z: -6, r: 3.4 },
  { x: -8, z: 10, r: 3.8 },
];
export const GROVES: Circle[] = [
  { x: -7, z: -7, r: 4.8 },
  { x: 8.5, z: 9, r: 4.2 },
  { x: -18, z: -14, r: 3 },
  { x: 17, z: 16, r: 2.7 },
  { x: -17, z: 16, r: 2.9 },
  { x: 16, z: -17, r: 2.7 },
  { x: -9, z: 22, r: 2.8 },
  { x: 9, z: 22, r: 2.8 },
];
export const PILLARS = [-1, 1].map((sign) => ({ x: SITES.arch.x + sign * 2.5, z: SITES.arch.z - 1.6, r: 1 }));
export const CAPS = [-3, 0, 3].map((dz) => ({ x: SITES.mushroom.x - 3.6, z: SITES.mushroom.z + dz, r: 1.38 }));
export const GEMS = [-3, 0, 3].map((dz) => ({ x: SITES.crystal.x + 3.6, z: SITES.crystal.z + dz, r: 1.38 }));
const obstacles = [...GROVES, ...POOLS, ...PILLARS, ...CAPS, ...GEMS];

export function confineForest(p: Vec2): void {
  clampCircle(p, FOREST);
  for (const c of obstacles) {
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    const d = Math.hypot(dx, dz);
    if (d >= c.r) continue;
    p.x = c.x + (d ? dx / d : 1) * c.r;
    p.z = c.z + (d ? dz / d : 0) * c.r;
  }
}

export class ForestSim {
  active = false;
  readonly found = new Set<SiteId>();

  constructor(private readonly world: SimWorld) {}

  get ready(): boolean {
    return GLADES.every((id) => this.found.has(id));
  }

  start(saved: readonly SiteId[]): void {
    const w = this.world;
    if (this.active || w.role !== 'solo' || w.players.length !== 1 || w.trial.active || w.waves.active || w.boss) return;
    w.clearEnemies();
    this.found.clear();
    for (const id of saved) this.found.add(id);
    this.active = true;
    w.placePlayers(TRAILHEAD.x, TRAILHEAD.z);
  }

  update(): void {
    if (!this.active) return;
    const p = this.world.players[0];
    const id = SITE_IDS.find((k) => !this.found.has(k) && inCircle(p.pos, SITES[k]));
    if (!id || (id === 'shrine' && !this.ready)) return;
    this.found.add(id);
    this.world.bus.emit('forestDiscovery', { id });
  }
}

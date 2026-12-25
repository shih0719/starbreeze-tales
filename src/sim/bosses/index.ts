import type { SimWorld } from '../world';
import { DungeonBossSim } from './dungeonBoss';
import { HarborBossSim } from './harborBoss';
import type { MapBossKind } from './info';
import type { MapBossSim } from './mapBoss';
import { OrbitBossSim } from './orbitBoss';

const BOSSES: Record<MapBossKind, new (world: SimWorld, x: number, z: number) => MapBossSim> = {
  dungeon: DungeonBossSim,
  orbit: OrbitBossSim,
  harbor: HarborBossSim,
};

export const createMapBoss = (world: SimWorld, kind: MapBossKind, x: number, z: number): MapBossSim => new BOSSES[kind](world, x, z);

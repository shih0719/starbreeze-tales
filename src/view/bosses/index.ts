import type * as THREE from 'three';
import { DungeonBossSim } from '../../sim/bosses/dungeonBoss';
import { HarborBossSim } from '../../sim/bosses/harborBoss';
import type { MapBossSim } from '../../sim/bosses/mapBoss';
import { OrbitBossSim } from '../../sim/bosses/orbitBoss';
import type { SimWorld } from '../../sim/world';
import type { Hud } from '../../ui/hud';
import type { EnemyView } from '../enemyView';
import { DungeonBossView } from './dungeonBossView';
import { HarborBossView } from './harborBossView';
import { OrbitBossView } from './orbitBossView';

export function createMapBossView(scene: THREE.Scene, sim: MapBossSim, world: SimWorld, hud: Hud): EnemyView {
  if (sim instanceof DungeonBossSim) return new DungeonBossView(scene, sim, world, hud);
  if (sim instanceof OrbitBossSim) return new OrbitBossView(scene, sim, world, hud);
  if (sim instanceof HarborBossSim) return new HarborBossView(scene, sim, world, hud);
  throw new Error(`沒有對應的畫面：${sim.boss}`);
}

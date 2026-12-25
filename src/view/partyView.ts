import * as THREE from 'three';
import type { SimWorld } from '../sim/world';
import type { PlayerSim } from '../sim/player';
import type { Fx } from '../render/fx';
import type { Hud, NameTag } from '../ui/hud';
import { PlayerView } from './playerView';
import { LumiView } from './lumiView';

// 所有玩家的畫面：依玩家 id 各建立一組緹婭與露米；隊友另外有腳下光圈與名牌。

/** 各位置的代表色（p1–p4）。避開敵方危險色的紅 */
const SLOT_COLORS = [0x4fb3ff, 0x5fd38a, 0xffb347, 0xb48cff];
const colorOf = (id: string): number => SLOT_COLORS[(Number(id.slice(1)) - 1) % SLOT_COLORS.length] ?? SLOT_COLORS[0];

const TAG_HEIGHT = 2.35;
const ringGeo = new THREE.RingGeometry(0.52, 0.62, 40).rotateX(-Math.PI / 2);

// 試穿選項只影響本機玩家，不寫入存檔或連線協議。
const avatar = new URLSearchParams(globalThis.location?.search).get('avatar');
const tryVRoid = avatar === 'vroid' || (avatar === null && import.meta.env.DEV);

interface Entry {
  sim: PlayerSim;
  player: PlayerView;
  lumi: LumiView;
  /** 只有隊友才有 */
  mate: { tag: NameTag; ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> } | null;
}

export class PartyView {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: SimWorld,
    private readonly fx: Fx,
    private readonly hud: Hud,
    private readonly localId: () => string,
    private readonly nameOf: (id: string) => string,
  ) {
    this.sync();
  }

  /** 讓畫面與邏輯層的玩家名單一致 */
  private sync(): void {
    for (const [id, e] of this.entries) {
      // 換了 id 或變成本機玩家時也重建
      if (this.world.players.includes(e.sim) && e.sim.id === id && (e.mate === null) === (id === this.localId())) continue;
      this.remove(e);
      this.entries.delete(id);
    }
    for (const p of this.world.players) if (!this.entries.has(p.id)) this.entries.set(p.id, this.create(p));
  }

  private create(sim: PlayerSim): Entry {
    const local = sim.id === this.localId();
    const player = new PlayerView(this.scene, sim, this.world.bus, this.fx, local && tryVRoid ? 'vroid' : 'tia');
    const lumi = new LumiView(this.scene, this.world.lumiOf(sim), player, this.fx);
    if (local) return { sim, player, lumi, mate: null };
    const color = colorOf(sim.id);
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }));
    ring.position.y = 0.045;
    player.group.add(ring);
    return { sim, player, lumi, mate: { tag: this.hud.createTag(color), ring } };
  }

  private remove(e: Entry): void {
    e.player.dispose();
    e.lumi.dispose();
    e.mate?.tag.dispose();
    e.mate?.ring.material.dispose();
  }

  /** 插值後的位置；鏡頭跟隨用 */
  drawPos(id: string): THREE.Vector3 {
    return this.entries.get(id)!.player.drawPos;
  }

  get appearance() {
    return this.entries.get(this.localId())?.player.appearance;
  }

  update(alpha: number, dt: number): void {
    this.sync();
    for (const [id, { sim, player, lumi, mate }] of this.entries) {
      player.update(alpha, dt);
      lumi.update(alpha, dt);
      if (!mate) continue;
      mate.tag.anchor.set(player.drawPos.x, TAG_HEIGHT + sim.elev, player.drawPos.z);
      mate.tag.set(this.nameOf(id), sim.hp / sim.maxHp);
    }
  }
}

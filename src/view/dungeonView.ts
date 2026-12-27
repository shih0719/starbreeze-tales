import * as THREE from 'three';
import type { Vec2 } from '../combat/shapes';
import type { Dungeon } from '../sim/dungeon';
import type { TrialSim } from '../sim/trial';
import { buildDungeon } from '../world/dungeon';
import { water } from '../world/dungeonArt';

export class DungeonView {
  private readonly ctx = (document.getElementById('dungeon-map') as HTMLCanvasElement).getContext('2d')!;
  private readonly fog = new THREE.Fog(0x111b35, 32, 60);
  private readonly outside;
  private map: Dungeon | null = null;
  private scenery?: ReturnType<typeof buildDungeon>;
  private time = 0;

  constructor(private readonly scene: THREE.Scene, private readonly sim: TrialSim) {
    this.outside = { fog: scene.fog, background: scene.background };
  }

  update(player: Vec2, mate: Vec2 | undefined, dt: number) {
    const { dungeon, stage, phase } = this.sim;
    if (dungeon !== this.map) {
      this.scenery?.dispose();
      this.map = dungeon;
      this.scenery = dungeon ? buildDungeon(dungeon) : undefined;
      this.scene.background = dungeon ? this.fog.color : this.outside.background;
      this.scene.fog = dungeon ? this.fog : this.outside.fog;
      if (this.scenery) this.scene.add(this.scenery.root);
    }
    if (!dungeon || !this.scenery) return;
    this.time += dt;
    water.offset.x = this.time * 0.012;
    this.scenery.gates.forEach((gate, i) => {
      gate.position.y = i < stage ? Math.max(-2.1, gate.position.y - dt * 6) : 2;
      gate.visible = gate.position.y > -2;
    });
    this.scenery.springs.forEach(({ spring, crystal, pad }, i) => {
      spring.visible = this.sim.flowerReady(i);
      crystal.position.y = 1.35 + Math.sin(this.time * 2) * 0.2;
      crystal.rotation.y = this.time;
      pad.rotation.y = -this.time * 0.25;
    });
    if (phase === 'explore') this.paintMap(dungeon, player, mate);
  }

  /** 平時顯示整段岔路；回頭探索時也讓白點留在圖內。 */
  private paintMap(map: Dungeon, player: Vec2, mate?: Vec2) {
    const { stage } = this.sim;
    const previous = stage ? map.rooms[stage - 1] : map.start;
    const goal = map.rooms[stage];
    const size = goal.r + previous.z - goal.z + 22;
    const margin = size / 2 - 12;
    const cx = THREE.MathUtils.clamp((goal.x + previous.x) / 2, player.x - margin, player.x + margin);
    const cz = THREE.MathUtils.clamp((goal.z + previous.z) / 2, player.z - margin, player.z + margin);
    const ctx = this.ctx;
    const half = ctx.canvas.width / 2, k = half * 2 / size;
    ctx.resetTransform();
    ctx.clearRect(0, 0, half * 2, half * 2);
    ctx.fillStyle = '#0a1226';
    ctx.beginPath();
    ctx.roundRect(0, 0, half * 2, half * 2, 18);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.translate(half, half);
    ctx.scale(k, k);
    ctx.translate(-cx, -cz);
    for (const pad of [1, 0]) {
      ctx.fillStyle = pad ? '#719bb4' : '#304d68';
      for (const { x, z, hx, hz } of map.floors) {
        ctx.fillRect(x - hx - pad, z - hz - pad, (hx + pad) * 2, (hz + pad) * 2);
      }
    }
    // 高亮現在要前往的房間，已清空的守衛廳改為青色。
    map.rooms.forEach(({ x, z, r }, i) => {
      ctx.fillStyle = i < stage ? '#266166' : i === stage ? '#836241' : '#304d68';
      ctx.fillRect(x - r, z - r, r * 2, r * 2);
      if (i !== stage) return;
      ctx.save();
      ctx.translate(x, z);
      ctx.scale(1 / k, 1 / k);
      ctx.fillStyle = '#ffdf85';
      ctx.beginPath();
      if (i === map.rooms.length - 1) {
        ctx.moveTo(-17, -10); ctx.lineTo(-7, -2); ctx.lineTo(0, -15);
        ctx.lineTo(7, -2); ctx.lineTo(17, -10); ctx.lineTo(12, 10); ctx.lineTo(-12, 10);
      } else {
        ctx.moveTo(0, -16); ctx.lineTo(12, 0); ctx.lineTo(0, 16); ctx.lineTo(-12, 0);
      }
      ctx.fill();
      ctx.restore();
    });

    const dot = (p: Vec2, color: string, radius: number) => {
      ctx.beginPath();
      ctx.arc(p.x, p.z, radius / k, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#0e1931';
      ctx.lineWidth = 4 / k;
      ctx.stroke();
    };
    // 尚未清除的伏兵廣場標紅
    if (!this.sim.ambushCleared) {
      ctx.fillStyle = '#8c3f4c';
      for (const { x, z, r } of map.ambushes[stage] ?? []) {
        ctx.beginPath();
        ctx.arc(x, z, r, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    map.springs.forEach((p, i) => {
      if (!this.sim.flowerReady(i)) return;
      dot(p, '#184c49', 16);
      ctx.fillStyle = '#7dffbc';
      ctx.fillRect(p.x - 3 / k, p.z - 10 / k, 6 / k, 20 / k);
      ctx.fillRect(p.x - 10 / k, p.z - 3 / k, 20 / k, 6 / k);
    });
    if (mate) dot(mate, '#69e5ff', 10);
    dot(player, '#ffffff', 12);
    ctx.restore();
  }
}

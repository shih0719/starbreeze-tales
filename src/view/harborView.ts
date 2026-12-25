import * as THREE from 'three';
import type { Vec2 } from '../combat/shapes';
import { ISLANDS, PORT_ROOMS, TRAILS, trailOpen, WELLS, WINCH } from '../sim/harbor';
import type { TrialSim } from '../sim/trial';
import { buildHarbor } from '../world/harbor';

export class HarborView {
  private readonly art = buildHarbor();
  private readonly ctx = (document.getElementById('dungeon-map') as HTMLCanvasElement).getContext('2d')!;
  private time = 0;

  constructor(scene: THREE.Scene, private readonly sim: TrialSim) {
    this.art.root.visible = false;
    scene.add(this.art.root);
  }

  update(player: Vec2, mate: Vec2 | undefined, dt: number) {
    const { winch, stage, phase } = this.sim;
    const art = this.art;
    art.root.visible = winch !== null;
    if (winch === null) return;
    this.time += dt;
    art.water.offset.x = this.time * 0.018;
    art.water.offset.y = Math.sin(this.time * 0.82) * 0.012;
    art.lantern.material.opacity = 0.56 + Math.cos(this.time * 2.4) * 0.3;
    art.sails.forEach((s, i) => s.rotation.x = 0.035 * Math.sin(2.1 * this.time + i));
    art.roads.forEach((road, i) => {
      const open = trailOpen(i, stage, winch);
      if (!open) road.position.y = -2;
      else road.position.y = Math.min(0, road.position.y + dt * 4);
      road.visible = open;
    });
    for (const { arrows, angle, route, toYard } of art.arrows) {
      const turnBack = stage === 3 && !winch;
      const reverse = toYard && turnBack || route === 5 && winch;
      const active = route === stage || route === 4 && stage === 1 ||
        route === 5 && stage >= 2 || toYard && stage === 3;
      arrows.visible = phase === 'explore' && active && art.roads[route].visible && art.roads[route].position.y === 0;
      arrows.rotation.y = angle + (reverse ? Math.PI : 0);
    }
    art.wells.forEach(({ mark }, i) => mark.visible = this.sim.flowerReady(i));
    art.winch.mark.visible = stage >= 2;
    art.winch.mat.color.setHex(winch ? 0x43d5db : 0xffbd30);
    art.winch.jewel.visible = !winch;
    const goal = PORT_ROOMS[stage];
    art.target.mark.position.set(goal.x, 0, goal.z);
    art.target.mark.visible = phase === 'explore' && (stage !== 3 || winch);
    for (const { jewel } of [art.target, art.winch, ...art.wells]) {
      jewel.rotation.y = this.time * 1.4;
      jewel.position.y = 1.5 + 0.2 * Math.sin(this.time * 2.8);
    }
    if (phase === 'explore') this.paintMap(player, mate, stage, winch);
  }

  private paintMap(player: Vec2, mate: Vec2 | undefined, stage: number, winch: boolean) {
    const c = this.ctx;
    c.resetTransform();
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.save();
    c.fillStyle = '#103747';
    c.beginPath(); c.roundRect(0, 0, c.canvas.width, c.canvas.height, 18); c.fill();
    const scale = c.canvas.width / 128;
    c.scale(scale, scale);
    c.translate(66, 68);
    c.lineCap = c.lineJoin = 'round';
    const dot = (p: Vec2, r: number, fill: string, stroke: string) => {
      c.beginPath(); c.arc(p.x, p.z, r, 0, Math.PI * 2);
      c.lineWidth = 0.85; c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.stroke();
    };
    for (const [i, trail] of TRAILS.entries()) {
      const open = trailOpen(i, stage, winch);
      const highlight = stage === 3 && !winch ? i === 5 : i === stage;
      c.strokeStyle = !open ? '#588090' : highlight ? '#f5c281' : '#9b8668';
      c.lineWidth = open ? trail.width * 2 : 1;
      c.setLineDash(open ? [] : [1.7, 2.8]);
      c.beginPath();
      for (const p of trail.points) c.lineTo(p.x, p.z);
      c.stroke();
    }
    c.setLineDash([]);
    for (const p of ISLANDS) dot(p, p.r, '#7a8064', '#baa174');
    c.font = 'bold 6px sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    PORT_ROOMS.forEach((room, i) => {
      const active = i === stage && (i !== 3 || winch);
      dot(room, room.r, active ? '#964829' : i < stage ? '#276862' : '#435d65', active ? '#ffde86' : '#89aaa9');
      c.fillStyle = active ? '#fff0ab' : '#c4e1df';
      c.fillText(i < stage ? '✓' : room.name.replace('舊', '').replace('號', ''), room.x, room.z);
    });
    if (stage >= 2) {
      dot(WINCH, 5, winch ? '#276862' : '#b25524', '#ffde86');
      c.fillStyle = '#fff0ab';
      c.fillText(winch ? '✓' : '⚙', WINCH.x, WINCH.z);
    }
    WELLS.forEach(({ x, z }, i) => {
      if (!this.sim.flowerReady(i)) return;
      c.fillStyle = '#64ffab';
      c.fillRect(x - 4, z - 1.3, 8, 2.6); c.fillRect(x - 1.3, z - 4, 2.6, 8);
    });
    if (mate) dot(mate, 3.1, '#68deff', '#122238');
    dot(player, 3.4, 'white', '#122238');
    c.restore();
  }
}

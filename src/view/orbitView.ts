import type * as THREE from 'three';
import type { Vec2 } from '../combat/shapes';
import { arcOpen, CORE, HALF_WIDTH, LANDING, lit, RADIUS, SPOKES, SPRINGS, STATIONS } from '../sim/orbit';
import type { TrialSim } from '../sim/trial';
import { buildOrbit } from '../world/orbit';

export class OrbitView {
  private readonly art = buildOrbit();
  private readonly ctx = (document.getElementById('dungeon-map') as HTMLCanvasElement).getContext('2d')!;
  private time = 0;

  constructor(scene: THREE.Scene, private readonly sim: TrialSim) {
    this.art.root.visible = false;
    scene.add(this.art.root);
  }

  update(player: Vec2, mate: Vec2 | undefined, dt: number) {
    const mask = this.sim.orbitMask;
    this.art.root.visible = mask !== null;
    if (mask === null) return;
    this.time += dt;
    this.art.dust.position.x = Math.sin(this.time * 0.12) * 2;
    this.art.moons.forEach((moon, i) => { moon.rotation.y = this.time * (0.17 + i * 0.04); });
    this.art.stations.forEach(({ head, glow, signal, rim, guide }, i) => {
      const active = lit(mask, i);
      head.rotation.y += dt * (active ? 0.95 : 0.18);
      glow.material.opacity = active ? 0.78 + 0.14 * Math.sin(this.time * 3) : 0.12;
      rim.visible = active;
      // 金色光點指向未完成的星台，三星歸位後全部轉向中央。
      guide.visible = this.sim.phase === 'explore' && (!active || this.sim.gateOpen);
      const t = (this.time / 2.4) % 1;
      const s = STATIONS[i];
      const u = (CORE.r + (active ? 1 - t : t) * (RADIUS - CORE.r - s.r)) / RADIUS;
      guide.position.set(s.x * u, 0.36, s.z * u);
      guide.material.opacity = Math.sin(t * Math.PI);
      signal.color.setHex(this.sim.gateOpen ? 0xffcd61 : active ? STATIONS[i].color : 0xffdf93);
    });
    this.art.arcs.forEach(({ bridge, spring, stone }, i) => {
      bridge.visible = arcOpen(mask, i);
      spring.visible = this.sim.flowerReady(i);
      stone.rotation.y = this.time;
      stone.position.y = 1.3 + 0.22 * Math.sin(this.time * 2);
    });
    if (this.sim.phase === 'explore') this.paint(mask, player, mate);
  }

  private paint(mask: number, player: Vec2, mate?: Vec2) {
    const c = this.ctx;
    const k = c.canvas.width / 108;
    c.resetTransform();
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.save();
    c.fillStyle = '#11142d';
    c.beginPath(); c.roundRect(0, 0, c.canvas.width, c.canvas.height, 18); c.fill();
    c.scale(k, k);
    c.translate(54, 61);
    c.fillStyle = '#536089';
    for (const { x, z, hx, hz } of SPOKES) c.fillRect(x - hx, z - hz, hx * 2, hz * 2);
    SPRINGS.forEach(({ x, z }, i) => {
      const open = arcOpen(mask, i);
      c.lineWidth = open ? HALF_WIDTH * 2 : 0.65;
      c.strokeStyle = open ? '#696ea1' : '#585478';
      c.setLineDash(open ? [] : [1, 2]);
      c.beginPath(); c.arc(0, 0, RADIUS, (2 + i) * Math.PI / 2, (3 + i) * Math.PI / 2); c.stroke();
      c.setLineDash([]);
      if (!this.sim.flowerReady(i)) return;
      c.fillStyle = '#75ffb8';
      c.fillRect(x - 3, z - 1, 6, 2); c.fillRect(x - 1, z - 3, 2, 6);
    });
    const dot = (p: Vec2, r: number, fill: string, stroke: string) => {
      c.beginPath(); c.arc(p.x, p.z, r, 0, Math.PI * 2);
      c.fillStyle = fill; c.fill(); c.lineWidth = 0.9; c.strokeStyle = stroke; c.stroke();
    };
    dot(LANDING, LANDING.r, '#434c75', '#838db7');
    dot(CORE, CORE.r, this.sim.gateOpen ? '#936039' : '#3f4b76', this.sim.gateOpen ? '#ffd877' : '#a7a6d1');
    c.font = 'bold 7px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#ffdf9f';
    c.fillText(this.sim.gateOpen ? '♛' : '✧', 0, 0);
    STATIONS.forEach((s, i) => {
      const done = lit(mask, i);
      const color = done ? '#75f5d7' : '#ffdb86';
      dot(s, s.r, done ? '#265460' : '#735037', color);
      c.fillStyle = color;
      c.fillText(done ? '✓' : s.name.slice(2), s.x, s.z);
    });
    if (mate) dot(mate, 2.4, '#64dbff', '#12243d');
    dot(player, 2.7, 'white', '#132444');
    c.restore();
  }
}

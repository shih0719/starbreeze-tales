import * as THREE from 'three';
import type { Vec2 } from '../combat/shapes';
import { glowTexture } from '../render/toon';
import { FOREST, MAPS, type Exploration, type ForestSim, type SiteId, type Site } from '../sim/forest';
import { buildForest, paintForest } from '../world/forest';
import { buildForestProps } from '../world/forestProps';
import { buildFrost, paintFrost } from '../world/frost';
import { rng } from '../world/scenery';

function beacon(id: SiteId, site: Site) {
  const mat = new THREE.MeshBasicMaterial();
  const root = new THREE.Group();
  root.position.set(site.x, 0, site.z);
  const ring = new THREE.Mesh(new THREE.RingGeometry(site.r - 0.35, site.r - 0.28, 48), mat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  const jewel = new THREE.Mesh(new THREE.OctahedronGeometry(0.44), mat);
  jewel.scale.y = 1.6;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.scale.setScalar(3.2);
  root.add(ring, jewel, glow);
  return { id, site, root, mat, jewel, glow };
}

export class ForestView {
  private readonly group = new THREE.Group();
  private readonly markers: ReturnType<typeof beacon>[] = [];
  private readonly hud = document.getElementById('forest')!;
  private readonly goal = document.getElementById('forest-goal')!;
  private readonly map = this.hud.querySelector('canvas')!.getContext('2d')!;
  private readonly fireflies = new THREE.Group();
  private readonly props?: ReturnType<typeof buildForestProps>;
  private t = 0;

  constructor(
    scene: THREE.Scene,
    private readonly sim: ForestSim,
    private readonly kind: Exploration,
  ) {
    this.group.visible = false;
    const { sites, targets } = MAPS[kind];
    for (const id of [...targets, 'shrine' as const]) {
      const marker = beacon(id, sites[id]!);
      this.markers.push(marker);
      this.group.add(marker.root);
    }
    if (kind === 'frost') buildFrost(this.group);
    else {
      this.props = buildForestProps();
      this.group.add(this.props.group);
      this.build();
    }
    scene.add(this.group);
  }

  private build(): void {
    buildForest(this.group);
    const rand = rng(84);
    const vertices = [];
    for (let i = 0; i < 850; i++) vertices.push(rand() * 58 - 29, 0.4 + rand() * 2.6, rand() * 58 - 29);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: 0xffff97,
        size: 0.28,
        map: glowTexture(),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.fireflies.add(points);
    this.group.add(this.fireflies);
  }

  update(player: Vec2, dt: number): void {
    const active = this.sim.active && this.kind === this.sim.kind;
    if (this.group.visible !== active) {
      this.group.visible = active;
      this.hud.hidden = !this.sim.active;
      if (active) {
        document.getElementById('forest-name')!.textContent = this.sim.map.name;
        document.getElementById('forest-key')!.textContent = this.sim.map.key;
      }
    }
    if (!active) return;
    this.t += dt;
    this.props?.update(this.t);
    this.fireflies.position.set(Math.sin(this.t * 0.53), 0.32 * Math.sin(this.t), Math.cos(this.t * 0.47));
    const { ready, found } = this.sim;
    const frost = this.kind === 'frost';
    const task = frost ? '敲響風鈴' : '尋找林間光芒';
    const destination = frost ? '前往北島祭壇' : '前往中央祭壇';
    const goal = found.has('shrine') ? '祭壇甦醒・探索完成' : ready ? destination : `${task}　${found.size} / ${this.sim.map.targets.length}`;
    if (this.goal.textContent !== goal) this.goal.textContent = goal;

    const ctx = this.map;
    const half = ctx.canvas.width / 2;
    const radius = FOREST.r + 3;
    ctx.setTransform(half / radius, 0, 0, half / radius, half, half);
    ctx.clearRect(-radius, -radius, 2 * radius, 2 * radius);
    if (frost) paintFrost(ctx);
    else paintForest(ctx, false);
    for (const { id, site, mat, jewel, glow } of this.markers) {
      const done = found.has(id);
      const locked = id === 'shrine' && !ready;
      const color = locked ? '#9dadbc' : done ? '#72ffeb' : '#ffda58';
      mat.color.set(color);
      glow.material.color.copy(mat.color);
      jewel.visible = glow.visible = !locked && !done;
      jewel.position.y = glow.position.y = 1.65 + 0.21 * Math.sin(this.t * 2);
      jewel.rotation.y = this.t;
      const { x, z } = site;
      ctx.save();
      ctx.translate(x, z);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#183445';
      ctx.fillRect(-2, -2, 4, 4);
      ctx.fillStyle = color;
      ctx.fillRect(-1.5, -1.5, 3, 3);
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(player.x, player.z, 1.65, 0, 2 * Math.PI);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = '#222049';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
}

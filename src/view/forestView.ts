import { CHESTS, fogCell, CAVE } from '../sim/forest';
import * as THREE from 'three';
import type { Vec2 } from '../combat/shapes';
import { glowTexture } from '../render/toon';
import { bosses, threshold } from '../sim/wilderness/roster';
import { STONE, TREE_COURT, FOREST, MAPS, type Exploration, type ForestSim, type SiteId, type Site } from '../sim/forest';
import { buildForest, paintForest } from '../world/forest';
import { loadLandmarks } from '../world/forestLandmarks';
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

function fieldMarker() {
  const group = new THREE.Group();
  const fill = new THREE.MeshBasicMaterial({ transparent: true, opacity: .32, depthWrite: false });
  const edge = new THREE.MeshBasicMaterial({ color: 0xff5049, transparent: true, depthWrite: false });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 36), fill);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.96, 1, 36), edge);
  ground.rotation.x = ring.rotation.x = -Math.PI / 2;
  const mist = new THREE.Mesh(new THREE.SphereGeometry(.9, 12, 6), fill);
  mist.scale.y = .32;
  const vines = new THREE.Group();
  const thorn = new THREE.ConeGeometry(.085, .42, 5);
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5;
    const spike = new THREE.Mesh(thorn, fill);
    spike.position.set(.74 * Math.cos(a), .16, .74 * Math.sin(a));
    spike.rotation.z = .45 * Math.cos(a);
    vines.add(spike);
  }
  group.add(ground, ring, mist, vines);
  return { group, mist, vines, fill, edge };
}

export class ForestView {
  private readonly group = new THREE.Group();
  private readonly markers: ReturnType<typeof beacon>[] = [];
  private readonly hud = document.getElementById('forest')!;
  private readonly goal = document.getElementById('forest-goal')!;
  private readonly map = this.hud.querySelector('canvas')!.getContext('2d')!;
  private readonly fireflies = new THREE.Group();
  private seals: THREE.Object3D[] = [];
  private readonly boundary = new THREE.Mesh(new THREE.RingGeometry(.975,1,96).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({color:0xffd471,transparent:true,opacity:.86}));
  private readonly supplies = document.getElementById('forest-supplies')!;
  private readonly pickups = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.29,1),
    new THREE.MeshBasicMaterial({color:0x72ffab}),64);
  private readonly lids:THREE.Group[]=[];
  private readonly stoneRing = new THREE.Mesh(new THREE.RingGeometry(1.14,1.28,48).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({color:0x86ffe2}));
  private readonly fields: ReturnType<typeof fieldMarker>[] = [];
  private readonly props?: ReturnType<typeof buildForestProps>;
  private t = 0;

  static async create(scene: THREE.Scene, sim: ForestSim, kind: Exploration): Promise<ForestView> {
    const view = new ForestView(sim, kind);
    if (kind === 'forest') {
      const landmarks = await loadLandmarks();
      view.group.add(landmarks);
      view.seals.push(...landmarks.children.filter(c => c.name === 'seal'));
    }
    // Static scenery uses the first pass. Field warnings added during update stay on layer 0.
    view.group.traverse(node => node.layers.set(1));
    scene.add(view.group);
    return view;
  }

  private constructor(
    private readonly sim: ForestSim,
    private readonly kind: Exploration,
  ) {
    this.group.visible = false;
    const { sites, targets } = MAPS[kind];
    for (const id of [...targets, 'shrine' as const]) {
      const marker = beacon(id, sites[id]!);
      if (kind === 'forest' && id === 'shrine') marker.root.position.y = .09;
      this.markers.push(marker);
      this.group.add(marker.root);
    }
    if (kind === 'frost') buildFrost(this.group);
    else {
      this.props = buildForestProps();
      this.group.add(this.props.group);
      this.build();
    }
  }

  private build(): void {
    buildForest(this.group);
    const wood=new THREE.MeshStandardMaterial({color:0x843c20});
    const gold=new THREE.MeshStandardMaterial({color:0xffc45b,emissive:0x694000});
    for(const c of CHESTS){
      const box=new THREE.Group(), lid=new THREE.Group();
      const block=(parent:THREE.Group,w:number,h:number,d:number,x:number,y:number,z:number,mat=wood)=>{
        const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
        mesh.position.set(x,y,z);
        parent.add(mesh);
      };
      block(box,1.6,.85,1,0,.45,0);
      block(lid,1.64,.32,1.04,0,.16,.5);
      for(const x of [-.55,.55]){
        block(box,.12,.86,1.03,x,.45,0,gold);
        block(lid,.12,.34,1.06,x,.16,.5,gold);
      }
      block(lid,.3,.36,.08,0,0,1.04,gold);
      lid.position.set(0,.88,-.5);
      box.add(lid);
      box.position.set(c.x,0,c.z);
      this.group.add(box);
      this.lids.push(lid);
    }
    this.seals = this.group.children.filter(c => c.name === 'caveSeal');
    this.pickups.frustumCulled = false;
    this.stoneRing.position.set(STONE.x,.08,STONE.z);
    this.group.add(this.boundary,this.pickups,this.stoneRing);
    const rand = rng(84);
    const vertices = [];
    for (let i = 0; i < 2400; i++) vertices.push((rand() * 2 - 1) * FOREST.r, 0.4 + rand() * 2.6, (rand() * 2 - 1) * FOREST.r);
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
    for (const seal of this.seals) seal.visible = !this.sim.caveUnlocked;
    const arena = this.sim.arena;
    this.boundary.visible = !!arena;
    if (arena) {
      this.boundary.position.set(arena.x,.1,arena.z);
      this.boundary.scale.setScalar(arena.r);
    }
    this.props?.update(this.t);
    this.fireflies.position.set(Math.sin(this.t * 0.53), 0.32 * Math.sin(this.t), Math.cos(this.t * 0.47));
    const { ready, found } = this.sim;
    const frost = this.kind === 'frost';
    this.supplies.hidden = frost;
    if (!frost) {
      const label = '藥水 ' + this.sim.potions + '（1／↓）　復活 ' + this.sim.revives + '　' + (this.sim.checkpoint ? '石碑' : '入口');
      if (label !== this.supplies.textContent) this.supplies.textContent = label;
      this.lids.forEach((lid,i)=>lid.rotation.x=this.sim.opened.has(CHESTS[i].id)?-1.6:0);
      this.stoneRing.material.color.setHex(this.sim.checkpoint ? 0x64ffae : 0xffdc78);
      this.pickups.count = this.sim.orbs.length;
      const matrix = new THREE.Matrix4();
      this.sim.orbs.forEach(({x,z},i) => {
        matrix.makeRotationY(this.t*2).setPosition(x,.57+.12*Math.sin(3*this.t+i),z);
        this.pickups.setMatrixAt(i,matrix);
      });
      this.pickups.instanceMatrix.needsUpdate = true;
    }
    while (this.fields.length < this.sim.fields.length) {
      const marker = fieldMarker();
      this.group.add(marker.group);
      this.fields.push(marker);
    }
    this.fields.forEach(({ group, mist, vines, fill, edge }, i) => {
      const field = this.sim.fields[i];
      group.visible = !!field;
      if (!field) return;
      group.position.set(field.center.x, .065, field.center.z);
      group.scale.setScalar(field.radius);
      mist.visible = field.kind === 'poison';
      vines.visible = field.kind === 'vines';
      mist.scale.y = .24 + .07 * Math.sin(this.t * 5);
      fill.color.setHex(mist.visible ? 0xae54eb : vines.visible ? 0x52344b : 0xff422b);
      edge.opacity = field.kind === 'blast' ? 1 : Math.min(1, field.remaining * 4);
      fill.opacity = edge.opacity * (mist.visible ? .32 : .65);
    });
    const returnForDust = ready && this.sim.legacyRewardPending;
    let goal: string;
    if (frost) {
      goal = found.has('shrine') ? '祭壇甦醒・探索完成' : ready ? '前往北島祭壇' : `敲響風鈴　${found.size} / ${this.sim.map.targets.length}`;
    } else if (returnForDust) {
      goal = '回中央祭壇領取星塵';
    } else {
      goal = ready && found.has('shrine') ? '地標已集齊・自由探索' : `探索地標　${found.size} / ${this.markers.length}`;
    }
    if (!frost) goal += '　討伐 ' + this.sim.score + (this.sim.awakened ? (this.sim.roster.some(m => m.home.major === 'guardian' && m.alive) ? '・樹庭已甦醒' : '・守護者已擊敗') : '／' + threshold);
    if (!frost && !this.sim.battle) {
      if (!this.sim.caveUnlocked && this.sim.activeBlessings.length === 3) goal = '祝福已集齊・回中央祭壇互動解封狼王洞穴';
      if (this.sim.caveUnlocked && this.sim.roster.some(m => m.home.major === 'fenris' && m.alive)) goal += '　西北洞穴・挑戰芬里斯';
    }
    const target = this.sim.interactionTarget;
    if (target) {
      const altar = this.sim.activeBlessings.length === 3 && !this.sim.caveUnlocked ? '星光共鳴・解封洞穴' : '祭壇・查看祝福';
      goal = (target === '寶箱' ? '開啟寶箱' : target === '石碑' ? '啟動石碑・補滿生命與藥水' : target === '祭壇' ? altar : '挑戰' + bosses[target]) + '（E／RB／互動）';
    }
    const nearby = this.sim.roster.filter(m => !m.home.major && m.alive && Math.hypot(m.pos.x-player.x, m.pos.z-player.z) < 11);
    const post = nearby.find(m => m.home.post)?.home.post;
    if (post) goal += '　' + post;
    const threat = nearby.find(m => m.home.mini) ?? nearby.find(m => m.home.elite) ?? nearby.find(m => m.affixes.length);
    if (threat) goal += '　' + threat.def.name + '・' + threat.affixes.join('／');
    const boss = this.sim.battle;
    if (boss) {
      const status = boss.exposed ? '弱點外露' : boss.state === 'tele' ? boss.move : '';
      const defense = boss.shield ? '盾 ' + Math.ceil(boss.shield) : boss.armor ? '甲 ' + Math.ceil(boss.armor) : '';
      goal = [boss.def.name, Math.ceil(100*boss.hp/boss.maxHp)+'%', '階段 '+boss.phase, defense, status, ...boss.affixes].filter(Boolean).join('　');
    }
    const event=this.sim.events?.current;
    if(event){
      const countdown=event.enemies.length?event.remaining:event.remaining-45;
      goal+='　⚠ '+event.name+(event.enemies.length?' 討伐剩 ':' 出現倒數 ')+Math.ceil(countdown)+' 秒';
    }
    if (this.goal.textContent !== goal) this.goal.textContent = goal;

    const ctx = this.map;
    const half = ctx.canvas.width / 2;
    const radius = frost ? 30 : FOREST.r + 3;
    ctx.setTransform(half / radius, 0, 0, half / radius, half, half);
    ctx.clearRect(-radius, -radius, 2 * radius, 2 * radius);
    if (frost) paintFrost(ctx);
    else {
      ctx.fillStyle='#112632';
      ctx.beginPath();
      ctx.arc(0,0,FOREST.r,0,Math.PI*2);
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      for(const id of this.sim.fog) ctx.rect(id%27*4-54,Math.floor(id/27)*4-54,4.05,4.05);
      ctx.clip();
      paintForest(ctx,false,this.sim.caveUnlocked);
      ctx.restore();
      const mark=(p:Vec2,symbol:string,color:string)=>{
        ctx.fillStyle=color;
        ctx.font='bold 6px sans-serif';
        ctx.textAlign='center';
        ctx.fillText(symbol,p.x,p.z+2);
      };
      for(const c of CHESTS) if(this.sim.fog.has(fogCell(c))||this.sim.opened.has(c.id))
        mark(c,'▣',this.sim.opened.has(c.id)?'#8c969f':'#ffdc67');
      if(this.sim.fog.has(fogCell(STONE))) mark(STONE,'✚',this.sim.checkpoint?'#62ffb3':'#fafafa');
      if(this.sim.caveUnlocked) mark(CAVE,this.sim.roster.some(m=>m.home.major==='fenris'&&m.alive)?'狼':'✓','#f7aaff');
      if(this.sim.awakened&&!this.sim.roster.some(m=>m.home.major==='guardian'&&m.alive)) mark(TREE_COURT,'✓','#ffdc67');
      if(event) mark(event,'⚠','#ff9754');
    }
    for (const { id, site, mat, jewel, glow } of this.markers) {
      const done = found.has(id) && !(returnForDust && id === 'shrine');
      const locked = frost && id === 'shrine' && !ready;
      const color = locked ? '#9dadbc' : done ? '#72ffeb' : '#ffda58';
      mat.color.set(color);
      glow.material.color.copy(mat.color);
      jewel.visible = glow.visible = !locked && !done;
      jewel.position.y = glow.position.y = 1.65 + 0.21 * Math.sin(this.t * 2);
      jewel.rotation.y = this.t;
      if(!frost && !found.has(id)) continue;
      const { x, z } = site;
      ctx.save();
      ctx.translate(x, z);
      if (!frost) ctx.scale(1.6, 1.6);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#183445';
      ctx.fillRect(-2, -2, 4, 4);
      ctx.fillStyle = color;
      ctx.fillRect(-1.5, -1.5, 3, 3);
      ctx.restore();
    }
    if (this.sim.awakened && this.sim.roster.some(m => m.home.major === 'guardian' && m.alive)) {
      ctx.beginPath();
      ctx.arc(TREE_COURT.x, TREE_COURT.z, 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffe867';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    for (const enemy of event?[...this.sim.roster,...event.enemies]:this.sim.roster) {
      if (boss ? enemy !== boss : !!enemy.home.major) continue;
      if (!enemy.alive || Math.hypot(enemy.pos.x - player.x, enemy.pos.z - player.z) > 12) continue;
      if (enemy.home.elite || enemy.home.mini) {
        ctx.fillStyle = enemy.home.mini ? '#eb99ff' : '#ffb32b';
        ctx.fillRect(enemy.pos.x - 2, enemy.pos.z - 2, 4, 4);
        ctx.strokeStyle = '#612a36';
        ctx.lineWidth = .65;
        ctx.strokeRect(enemy.pos.x - 2, enemy.pos.z - 2, 4, 4);
        continue;
      }
      ctx.beginPath();
      ctx.arc(enemy.pos.x, enemy.pos.z, 1.35, 0, Math.PI * 2);
      ctx.fillStyle = '#ff5751';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(player.x, player.z, frost ? 1.65 : 2.65, 0, 2 * Math.PI);
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = '#222049';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
}

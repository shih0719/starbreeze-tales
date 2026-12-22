import * as THREE from 'three';
import { LUMI_FORMS, type LumiFormId, type LumiSim } from '../sim/lumi';
import type { PlayerView } from './playerView';
import { glowTexture } from '../render/toon';
import type { Fx } from '../render/fx';

// 露米的畫面層：依型態換顏色與配件，盾之型格擋就緒時在主人身上顯示護盾。

export class LumiView {
  private readonly group = new THREE.Group();
  private readonly coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private readonly earMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  private readonly glowMat: THREE.SpriteMaterial;
  private readonly glow: THREE.Sprite;
  private readonly accessories = new Map<LumiFormId, THREE.Group>();
  private readonly bubble: THREE.Mesh;
  private readonly bubbleMat: THREE.MeshBasicMaterial;
  private shownForm = -1;
  private time = 0;
  private trailT = 0;
  private scale = 1;
  private shieldRing!: THREE.Mesh;
  private shieldFace!: THREE.Mesh;

  constructor(
    scene: THREE.Scene,
    readonly sim: LumiSim,
    private readonly ownerView: PlayerView,
    private readonly fx: Fx,
  ) {
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), this.coreMat);
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 4), this.earMat);
      ear.position.set(s * 0.09, 0.15, 0);
      ear.rotation.z = -s * 0.4;
      core.add(ear);
    }
    this.glowMat = new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false });
    this.glow = new THREE.Sprite(this.glowMat);
    this.glow.scale.setScalar(0.7);
    this.group.add(this.glow, core);
    this.buildAccessories();

    this.bubbleMat = new THREE.MeshBasicMaterial({
      color: LUMI_FORMS[0].color,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.bubble = new THREE.Mesh(new THREE.SphereGeometry(0.95, 24, 16), this.bubbleMat);
    this.bubble.visible = false;
    scene.add(this.group, this.bubble);
  }

  private buildAccessories(): void {
    const add = (id: LumiFormId, g: THREE.Group) => {
      g.visible = false;
      this.group.add(g);
      this.accessories.set(id, g);
    };

    const shield = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 6, 24), new THREE.MeshBasicMaterial({ color: LUMI_FORMS[0].color }));
    ring.rotation.x = Math.PI / 2;
    // 盾面：只在「風壁破城」時出現
    const face = new THREE.Mesh(
      new THREE.CircleGeometry(0.3, 24),
      new THREE.MeshBasicMaterial({
        color: LUMI_FORMS[0].color,
        transparent: true,
        opacity: 0.4,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    face.visible = false;
    shield.add(ring, face);
    this.shieldRing = ring;
    this.shieldFace = face;
    add('shield', shield);

    const heal = new THREE.Group();
    const leafMat = new THREE.MeshBasicMaterial({ color: LUMI_FORMS[1].color });
    for (let i = 0; i < 3; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), leafMat);
      leaf.scale.set(1, 0.4, 1.8);
      const a = (i / 3) * Math.PI * 2;
      leaf.position.set(Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32);
      leaf.rotation.y = -a;
      heal.add(leaf);
    }
    add('heal', heal);

    const blade = new THREE.Group();
    const wingMat = new THREE.MeshBasicMaterial({ color: LUMI_FORMS[2].color });
    for (const s of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.34, 4), wingMat);
      wing.position.set(s * 0.17, 0.02, -0.08);
      wing.rotation.z = s * 1.9;
      blade.add(wing);
    }
    add('blade', blade);
  }

  update(alpha: number, dt: number): void {
    const sim = this.sim;
    this.time += dt;
    const form = sim.form;

    if (sim.formIndex !== this.shownForm) {
      this.shownForm = sim.formIndex;
      this.coreMat.color.setHex(form.core);
      this.earMat.color.setHex(form.color);
      this.glowMat.color.setHex(form.color);
      for (const [id, g] of this.accessories) g.visible = id === form.id;
    }

    this.group.position.lerpVectors(sim.prevPos, sim.pos, alpha);
    this.accessories.get(form.id)!.rotation.y += dt * (form.id === 'heal' ? 2.5 : 1.2);
    if (form.id === 'blade') this.group.rotation.y = sim.owner.facing;

    if (sim.mode === 'dash') {
      this.trailT -= dt;
      if (this.trailT <= 0) {
        this.trailT = 0.03;
        this.fx.spark(this.group.position, form.color, 1, 0.5);
      }
    }

    const showBubble = form.id === 'shield' && sim.blockReady;
    this.bubble.visible = showBubble;
    if (showBubble) {
      const p = this.ownerView.drawPos;
      this.bubble.position.set(p.x, 0.85, p.z);
      this.bubbleMat.opacity = 0.1 + Math.sin(this.time * 4) * 0.04;
    }
    this.glow.scale.setScalar(sim.switchCd > 0 ? 0.6 : 0.7 + Math.sin(this.time * 5) * 0.05);

    // 聯攜技：露米變大（巨盾 / 花瓣旋風 / 星狐）
    const want = sim.linking ? { shield: 2.8, heal: 1.7, blade: 1.8 }[form.id] : 1;
    this.scale += (want - this.scale) * (1 - Math.exp(-14 * dt));
    this.group.scale.setScalar(this.scale);
    // 風壁破城：金環立起來面向前方，變成巨盾
    const shieldUp = sim.linking && form.id === 'shield';
    this.shieldFace.visible = shieldUp;
    this.shieldRing.rotation.x += ((shieldUp ? 0 : Math.PI / 2) - this.shieldRing.rotation.x) * (1 - Math.exp(-18 * dt));
    if (shieldUp) {
      this.group.rotation.y = sim.owner.facing;
      this.accessories.get('shield')!.rotation.y = 0;
    }
    if (sim.linking) {
      this.trailT -= dt;
      if (this.trailT <= 0) {
        this.trailT = form.id === 'heal' ? 0.02 : 0.04;
        this.fx.spark(this.group.position, form.color, form.id === 'heal' ? 2 : 1, 1.2);
      }
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.bubble.removeFromParent();
    for (const root of [this.group, this.bubble]) {
      root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      });
    }
    this.glowMat.dispose();
  }
}

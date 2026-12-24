import * as THREE from 'three';
import { T, type WeaponId } from '../tuning';
import { WeaponTrail } from '../render/vfx';
import { Fx } from '../render/fx';
import { ChargeSeal } from './chargeSeal';
import { ForgedWeapon } from './forgedWeapon';
import { WeaponAccent } from './weaponAccent';
import { DAGGER_TIP, weaponMoves } from './weaponMotion';

export type PreviewMode = 'idle' | 'charge' | 'swing';

/** 工坊專用展示台。不使用角色、背包或戰鬥世界，未取得的造型也能查看。 */
export class WeaponGallery {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly trail = new WeaponTrail(this.scene);
  private readonly fx = new Fx(this.scene);
  private readonly seal = new ChargeSeal();
  private readonly stab = new WeaponAccent();
  private readonly pose = { pos: new THREE.Vector3(), yaw: 0, pitch: 0 };
  private readonly tip = new THREE.Vector3();
  private model?: ForgedWeapon;
  private roll = 0;
  private drag?: { x: number; y: number; roll: number };
  private time = 0;
  private elapsed = 0;
  private lastStroke = -1;
  private mode: PreviewMode = 'idle';
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.camera.position.set(0, 5, 0);
    this.camera.up.set(1, 0, 0);
    this.camera.lookAt(0, 0, 0);
    const sun = new THREE.DirectionalLight(0xfff3d9, 2.1);
    sun.position.set(4, 6, -2);
    this.seal.position.y = -1;
    this.scene.add(new THREE.HemisphereLight(0xfffcff, 0x9db7ff, 1.6), sun, this.seal);
    // 短匕以刀尖為基準縮短刺擊光，保留完整握柄與出刀空間。
    this.stab.scale.setScalar(0.48);
    this.stab.position.z = DAGGER_TIP * (1 - this.stab.scale.z);
    canvas.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      this.drag = { x: e.clientX, y: e.clientY, roll: this.roll };
    });
    canvas.addEventListener('pointermove', e => {
      if (!this.drag || !canvas.hasPointerCapture(e.pointerId)) return;
      this.roll = this.drag.roll + (e.clientY - this.drag.y + e.clientX - this.drag.x) * 0.018;
    });
    canvas.addEventListener('lostpointercapture', () => { this.drag = undefined; });
  }

  show(kind: WeaponId, tier: number, mode: PreviewMode) {
    if (this.model?.kind !== kind || this.model.tier !== tier) {
      this.stab.removeFromParent();
      this.model?.dispose();
      this.model = new ForgedWeapon(kind, tier);
      if (kind === 'dagger') this.model.add(this.stab);
      this.scene.add(this.model);
    }
    this.elapsed = 0;
    this.lastStroke = -1;
    this.roll = 0;
    this.mode = mode;
    this.seal.visible = false;
    this.trail.clear();
    this.fx.clear();
    this.update(0);
  }

  hide() {
    this.seal.visible = false;
    this.stab.removeFromParent();
    this.model?.dispose();
    this.model = undefined;
    this.trail.clear();
    this.fx.clear();
    this.drag = undefined;
  }

  update(dt: number) {
    const model = this.model;
    if (!model) return;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    const ratio = this.renderer.getPixelRatio();
    if (Math.floor(w * ratio) !== this.canvas.width || Math.floor(h * ratio) !== this.canvas.height)
      this.renderer.setSize(w, h, false);
    if (!this.drag && !this.reduced.matches) this.time += dt;
    this.elapsed += dt;
    const len = model.lengthZ;
    const dagger = model.kind === 'dagger';
    const hammer = model.kind === 'hammer';
    const sweep = this.mode === 'swing';
    const c = this.camera;
    const padding = hammer ? (sweep ? 0.55 : 0.46) : dagger ? 0.455 : sweep ? 0.465 : 0.305;
    c.top = len * Math.max(padding, (sweep && dagger ? 0.94 : 0.75) * h / w);
    c.right = c.top * w / h;
    c.left = -c.right;
    c.bottom = -c.top;
    c.updateProjectionMatrix();
    if (this.mode === 'charge') {
      const scale = Math.min(c.top, c.right) * 0.93 / ChargeSeal.radius;
      this.seal.show(model.style, model.tier, this.elapsed, 2, scale, 0.46);
    }

    const cycle = this.elapsed / 1.8;
    const u = cycle % 1;
    const motion = THREE.MathUtils.smoothstep(u, 0.14, 0.39) - THREE.MathUtils.smoothstep(u, 0.56, 0.93);
    const cut = sweep && u >= 0.14 && u < 0.39;
    const tilt = this.reduced.matches ? 0 : 0.24 * Math.sin(this.time * 1.35);
    const yaw = sweep && !dagger ? (hammer ? 0.34 : 0.46) * (1 - 2 * motion) : 0.17;
    const push = sweep && dagger ? 0.24 * motion - 0.14 : 0;
    const center = dagger ? 0.345 : hammer ? 0.406 : 0.44;
    model.rotation.set(0, yaw, this.roll + tilt - 0.16, 'YXZ');
    model.position.set(-Math.sin(yaw) * center * len, 0, (push - center) * len);
    model.animate(this.reduced.matches && this.mode === 'idle' ? 0 : dt, cut || this.mode === 'charge' ? 1 : 0);
    this.pose.pos.copy(model.position);
    this.pose.yaw = yaw;
    const move = weaponMoves[model.kind].hR;
    this.trail.update(dt, this.pose, cut && !dagger, len, model.style.trail, move.width, model.tier);
    if (dagger) {
      const spec = T.light[0];
      this.stab.show(move, spec, sweep ? (u - 0.22) / 0.18 * spec.active : -1, model.style.trail, false, model.style.light);
    }
    if (sweep && u >= 0.355 && this.lastStroke !== Math.floor(cycle)) {
      this.lastStroke = Math.floor(cycle);
      this.tip.set(0, 0, len * 0.91);
      model.localToWorld(this.tip);
      this.fx.forgedImpact(this.tip, model.tier, false, false, len * 0.32);
    }
    this.fx.update(dt);
    this.renderer.render(this.scene, this.camera);
  }
}

import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { AvatarColors } from '../render/appearance';

/** 預覽與實際玩家共用材質和幾何資料，骨架、待機動畫與轉向各自獨立。 */
export class AppearancePreview {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(26, 1, 0.01, 10);
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private model?: THREE.Object3D;
  private mixer?: THREE.AnimationMixer;
  private full = false;
  private start?: { x: number; yaw: number };

  constructor(container: HTMLElement) {
    const { domElement: canvas } = this.renderer;
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    container.append(canvas);
    this.scene.add(new THREE.HemisphereLight(0xfff7fc, 0xf1e6ff, 1.68));
    const key = new THREE.DirectionalLight(0xfff0dc, 1.25);
    key.position.set(2, 4, 5);
    const rim = new THREE.DirectionalLight(0xb6ecff, 1.12);
    rim.position.set(-3, 2, -4);
    this.scene.add(key, rim);
    canvas.onpointerdown = e => {
      if (!this.model) return;
      canvas.setPointerCapture(e.pointerId);
      this.start = { x: e.clientX, yaw: this.model.rotation.y };
    };
    canvas.onpointermove = e => {
      if (this.model && this.start) {
        this.model.rotation.y = this.start.yaw + (e.clientX - this.start.x) * 5 / canvas.clientWidth;
      }
    };
    canvas.onlostpointercapture = () => { this.start = undefined; };
    new ResizeObserver(() => this.resize()).observe(container);
  }

  show(avatar: AvatarColors) {
    const model = this.model = clone(avatar.root);
    model.scale.setScalar(1);
    // 戰鬥鏡頭的反向外殼在近距離會蓋住髮絲和嘴角。
    model.traverse(o => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshBasicMaterial && o.material.side === THREE.BackSide) {
        o.visible = false;
      }
    });
    this.scene.add(model);
    this.mixer = new THREE.AnimationMixer(model);
    this.mixer.clipAction(avatar.idle).play();
    this.setFull(false);
    this.draw(0);
  }

  faceFront() {
    if (this.model) this.model.rotation.y = 0;
  }

  setFull(full: boolean) {
    this.full = full;
    this.resize();
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const y = this.full ? 0.81 : 1.35;
    const d = this.full ? Math.max(4.56, 1.84 / this.camera.aspect) : Math.max(1.52, 1.02 / this.camera.aspect);
    this.camera.position.set(0, y + 0.022, d);
    this.camera.lookAt(0, y, 0);
  }

  draw(dt: number) {
    this.mixer?.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  hide() {
    if (!this.model) return;
    this.mixer?.stopAllAction();
    this.model.traverse(o => { if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose(); });
    this.model.removeFromParent();
    this.mixer = undefined;
    this.model = undefined;
    this.start = undefined;
  }
}

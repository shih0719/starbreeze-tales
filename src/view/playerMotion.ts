import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { retargetHumanoid } from '../render/humanoid';

const files = import.meta.glob<string>('../animations/{Idle,Walk,Run}.{fbx,glb}', {
  eager: true, query: '?url', import: 'default',
});

async function loadMotion(path: string) {
  if (path.endsWith('.fbx')) {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
    const scene = await new FBXLoader().loadAsync(files[path]);
    return { scene, animations: scene.animations };
  }
  return new GLTFLoader().loadAsync(files[path]);
}

/** 外部動作只取代同名的身體動畫。耳朵與尾巴仍使用原模型的動作週期。 */
export async function playerMotion(root: THREE.Group, native: THREE.AnimationClip) {
  const name = native.name;
  const path = ['fbx', 'glb'].map(ext => `../animations/${name}.${ext}`).find(file => file in files);
  if (path) {
    try {
      const { scene, animations } = await loadMotion(path);
      const input = animations.find(a => a.name === name) ?? animations[0];
      if (!input) throw new Error('檔案中沒有動畫');
      const clip = retargetHumanoid(scene, input, root);
      clip.name = name;
      for (const track of native.tracks) {
        if (/^(LeftEar|RightEar|Tail\d+)\./.test(track.name)) {
          clip.tracks.push(track.clone().scale(clip.duration / native.duration));
        }
      }
      return { clip, speed: 1 };
    } catch (err) {
      console.warn(`${path} 載入失敗，沿用內建 ${name}`, err);
    }
  }
  // 內建 Mixamo 跑姿踩地時腳掌約每秒後移 4.2 單位，配合遊戲每秒 6.5 單位的移速。
  return { clip: native, speed: name === 'Run' ? 1.55 : 1 };
}

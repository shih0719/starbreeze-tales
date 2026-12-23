import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { humanoidBones, retargetHumanoid } from './humanoid';

// 來源是以公分為單位的 T pose，目標以公尺為單位、手臂自然下垂。
function rig(mixamo: boolean) {
  const root = new THREE.Group();
  const add = (parent: THREE.Object3D, name: string, x: number, y: number) => {
    const bone = new THREE.Bone();
    bone.name = mixamo ? 'mixamorig' + name : name;
    bone.position.set(x, y, 0).multiplyScalar(mixamo ? 100 : 1);
    parent.add(bone);
    return bone;
  };
  const hips = add(root, 'Hips', 0, 1);
  const spine = add(hips, 'Spine', 0, 0.1);
  const chest = mixamo ? add(add(spine, 'Spine1', 0, 0.1), 'Spine2', 0, 0.1) : add(spine, 'Chest', 0, 0.2);
  add(chest, 'Head', 0, 0.4);
  for (const side of ['Left', 'Right']) {
    const sign = side === 'Left' ? 1 : -1;
    const thigh = add(hips, side + (mixamo ? 'UpLeg' : 'UpperLeg'), sign * 0.1, 0);
    const knee = add(thigh, side + (mixamo ? 'Leg' : 'LowerLeg'), 0, -0.5);
    add(knee, side + 'Foot', 0, -0.5);
    const arm = add(chest, side + (mixamo ? 'Arm' : 'UpperArm'), sign * 0.2, 0);
    const elbow = add(arm, side + (mixamo ? 'ForeArm' : 'LowerArm'), mixamo ? sign * 0.3 : 0, mixamo ? 0 : -0.3);
    add(elbow, side + 'Hand', mixamo ? sign * 0.3 : 0, mixamo ? 0 : -0.3);
  }
  add(hips, 'Tail1', 0, 0);
  return root;
}

function motion() {
  return new THREE.AnimationClip('Run', 1, [
    new THREE.VectorKeyframeTrack('mixamorigHips.position', [0, 1], [0, 100, 0, 45, 110, 300]),
    new THREE.QuaternionKeyframeTrack('mixamorigRightArm.quaternion', [0, 1],
      [0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]),
  ]);
}

describe('人形動畫重定向', () => {
  it('對應 Mixamo 前綴與關節別名，忽略尾巴', () => {
    const source = rig(true);
    source.getObjectByName('mixamorigRightHand')!.name = 'mixamorig:RightHand';
    const bones = humanoidBones(source);
    expect(bones.get('RightHand')?.name).toBe('mixamorig:RightHand');
    expect(bones.get('LeftLowerLeg')?.name).toBe('mixamorigLeftLeg');
    expect(bones.has('Tail1')).toBe(false);
  });

  it('校正手臂方向，保留目標骨長，骨盆只按比例上下移動', () => {
    const source = rig(true);
    const target = rig(false);
    const clip = retargetHumanoid(source, motion(), target);
    expect(clip.tracks.some(t => t.name.startsWith('Tail'))).toBe(false);
    expect(source.getObjectByName('mixamorigHips')!.position.y).toBe(100);
    const mixer = new THREE.AnimationMixer(target);
    const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play();
    action.clampWhenFinished = true;
    const hand = target.getObjectByName('RightHand')!;
    mixer.setTime(0);
    expect(hand.getWorldPosition(new THREE.Vector3()).x).toBeCloseTo(-0.8);
    mixer.setTime(1);
    const pos = hand.getWorldPosition(new THREE.Vector3());
    expect(pos.x).toBeCloseTo(-0.2);
    expect(pos.y).toBeCloseTo(0.8);
    expect(pos.z).toBeCloseTo(0);
    expect(target.getObjectByName('Hips')!.position.y).toBeCloseTo(1.1);
  });

  it('中間脊椎的旋轉只套用一次', () => {
    const input = motion();
    input.tracks.push(new THREE.QuaternionKeyframeTrack('mixamorigSpine1.quaternion', [0], [0, Math.SQRT1_2, 0, Math.SQRT1_2]));
    const target = rig(false);
    const mixer = new THREE.AnimationMixer(target);
    mixer.clipAction(retargetHumanoid(rig(true), input, target)).play();
    mixer.update(0);
    expect(target.getObjectByName('RightHand')!.getWorldPosition(new THREE.Vector3()).z).toBeCloseTo(0.8);
  });

  it('拒絕不完整骨架與沒有關節動畫的檔案', () => {
    expect(() => retargetHumanoid(new THREE.Group(), motion(), rig(false))).toThrow('Hips');
    expect(() => retargetHumanoid(rig(true), new THREE.AnimationClip('Empty', 1, []), rig(false))).toThrow('旋轉');
  });
});

import * as THREE from 'three';

// 使用緹婭的關節名稱作為共用名稱。Mixamo 的 Spine1 仍會透過 Spine2 的世界旋轉參與動作。
const aliases = new Map<string, string>();
for (const name of ['Hips', 'Spine', 'Chest', 'Neck', 'Head']) aliases.set(name, name);
aliases.set('Spine2', 'Chest');
for (const side of ['Left', 'Right']) {
  for (const [name, mixamo] of Object.entries({
    Shoulder: 'Shoulder', UpperArm: 'Arm', LowerArm: 'ForeArm', Hand: 'Hand',
    UpperLeg: 'UpLeg', LowerLeg: 'Leg', Foot: 'Foot', Toes: 'ToeBase',
  })) {
    aliases.set(side + name, side + name);
    aliases.set(side + mixamo, side + name);
  }
}

export function humanoidBones(root: THREE.Object3D): Map<string, THREE.Bone> {
  const bones = new Map<string, THREE.Bone>();
  root.traverse((node) => {
    if (!(node instanceof THREE.Bone)) return;
    // FBXLoader 會移除 mixamorig: 中的冒號。
    const name = aliases.get(node.name.replace(/^mixamorig\d*[:_]?/i, ''));
    if (name) bones.set(name, node);
  });
  return bones;
}

const position = (bone: THREE.Object3D) => bone.getWorldPosition(new THREE.Vector3());
const rotation = (bone: THREE.Object3D) => bone.getWorldQuaternion(new THREE.Quaternion());

function legLength(bones: Map<string, THREE.Bone>): number {
  const knee = position(bones.get('LeftLowerLeg')!);
  return knee.distanceTo(position(bones.get('LeftUpperLeg')!)) + knee.distanceTo(position(bones.get('LeftFoot')!));
}

// 緹婭綁定時雙臂下垂，Mixamo 通常是 T pose。先對齊肢段方向，手掌沿用前臂的修正。
function armOffset(name: string, source: Map<string, THREE.Bone>, target: Map<string, THREE.Bone>) {
  const side = name.startsWith('Left') ? 'Left' : 'Right';
  const upper = name === side + 'UpperArm';
  if (!upper && name !== side + 'LowerArm' && name !== side + 'Hand') return new THREE.Quaternion();
  const from = side + (upper ? 'UpperArm' : 'LowerArm');
  const to = side + (upper ? 'LowerArm' : 'Hand');
  const direction = (bones: Map<string, THREE.Bone>) =>
    position(bones.get(to)!).sub(position(bones.get(from)!)).normalize();
  return new THREE.Quaternion().setFromUnitVectors(direction(target), direction(source));
}

/** 在兩個模型都處於綁定姿勢時呼叫。只輸出關節旋轉和骨盆起伏，水平位移由 PlayerSim 負責。 */
export function retargetHumanoid(source: THREE.Object3D, clip: THREE.AnimationClip, target: THREE.Object3D) {
  const src = humanoidBones(source);
  const dst = humanoidBones(target);
  for (const name of ['Hips', 'Spine', 'Head', ...['Left', 'Right'].flatMap(side =>
    ['UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot'].map(part => side + part))]) {
    if (!src.has(name) || !dst.has(name)) throw new Error(`人形骨架缺少 ${name}`);
  }
  const rotations = new Set([...src.values()].map(b => b.name + '.quaternion'));
  if (!(clip.duration > 0) || !Number.isFinite(clip.duration) || !clip.tracks.some(t => rotations.has(t.name))) {
    throw new Error('缺少有效的人形旋轉動畫');
  }
  const hips = src.get('Hips')!;
  const pelvis = dst.get('Hips')!;
  const restHeight = position(hips).y;
  const scale = legLength(dst) / legLength(src);
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('骨架腿長無效');
  const up = new THREE.Vector3(0, scale, 0).applyMatrix4(
    new THREE.Matrix4().copy(pelvis.parent!.matrixWorld).setPosition(0, 0, 0).invert(),
  );
  const frames = Math.max(1, Math.round(clip.duration * 30));
  const times = Array.from({ length: frames + 1 }, (_, i) => clip.duration * i / frames);
  const translations: number[] = [];
  const deltas = new Map<THREE.Object3D, THREE.Quaternion>();
  // traverse 的順序保證父骨先於子骨。跳過未對應的中間骨時，沿用最近祖先的變化。
  const joints = [];
  for (const [name, bone] of dst) {
    const input = src.get(name);
    if (!input) continue;
    let ancestor = bone.parent;
    while (ancestor && !deltas.has(ancestor)) ancestor = ancestor.parent;
    const delta = new THREE.Quaternion();
    deltas.set(bone, delta);
    joints.push({
      bone, input, delta, parentDelta: ancestor ? deltas.get(ancestor)! : new THREE.Quaternion(),
      offset: rotation(input).invert().multiply(armOffset(name, src, dst)),
      rest: rotation(bone), parentInverse: rotation(bone.parent!).invert(), values: [] as number[],
    });
  }

  const mixer = new THREE.AnimationMixer(source);
  const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play();
  action.clampWhenFinished = true;
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  try {
    for (const time of times) {
      mixer.setTime(time);
      source.updateMatrixWorld(true);
      const rise = v.setFromMatrixPosition(hips.matrixWorld).y - restHeight;
      v.copy(pelvis.position).addScaledVector(up, rise).toArray(translations, translations.length);
      for (const joint of joints) {
        joint.input.getWorldQuaternion(joint.delta).multiply(joint.offset);
        // 將世界旋轉變化套到目標綁定姿勢，再扣掉父骨旋轉，得到局部關鍵幀。
        q.copy(joint.parentDelta).invert().multiply(joint.delta).multiply(joint.rest).premultiply(joint.parentInverse);
        q.normalize().toArray(joint.values, joint.values.length);
      }
    }
  } finally {
    mixer.stopAllAction();
    source.updateMatrixWorld(true);
  }
  return new THREE.AnimationClip(clip.name, clip.duration, [
    new THREE.VectorKeyframeTrack(pelvis.name + '.position', times, translations),
    ...joints.map(j => new THREE.QuaternionKeyframeTrack(j.bone.name + '.quaternion', times, j.values)),
  ]);
}

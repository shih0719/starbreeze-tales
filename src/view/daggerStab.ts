import * as THREE from 'three';

/** 取緹婭踏步時的重心和腿部姿勢，重排持刀手的關節。只在載入時建立一次。 */
export function daggerStab(root: THREE.Group, down: THREE.AnimationClip): THREE.AnimationClip {
  const upper = root.getObjectByName('RightUpperArm')!;
  const lower = root.getObjectByName('RightLowerArm')!;
  const hand = root.getObjectByName('RightHand')!;
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(down).play();
  action.paused = true;
  const sample = (frame: number) => {
    action.time = frame / 30;
    mixer.update(0);
    root.updateMatrixWorld(true);
  };
  // 第 18 幀的前臂已指向正前方。固定腕部方向，讓肩、肘收回腰側再向前送出。
  sample(18);
  const upperQ = upper.getWorldQuaternion(new THREE.Quaternion());
  const lowerQ = lower.getWorldQuaternion(new THREE.Quaternion());
  const wrist = hand.quaternion.clone();
  const axis = new THREE.Vector3(1, 0, 0);
  const times = [0, 0.5, 1];
  const tracks = down.tracks.map(track => {
    const [name, key] = track.name.split('.');
    return { name: track.name, node: root.getObjectByName(name)!, position: key === 'position', values: [] as number[] };
  });
  try {
    for (const u of times) {
      sample(16 + 2 * u);
      const arm = new THREE.Quaternion().setFromAxisAngle(axis, 1.55 * (1 - u)).multiply(upperQ);
      const forearm = new THREE.Quaternion().setFromAxisAngle(axis, 0.15 * (1 - u)).multiply(lowerQ);
      upper.quaternion.copy(upper.parent!.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(arm);
      lower.quaternion.copy(arm).invert().multiply(forearm);
      hand.quaternion.copy(wrist);
      for (const t of tracks) t.values.push(...(t.position ? t.node.position : t.node.quaternion).toArray());
    }
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(root);
  }
  return new THREE.AnimationClip('DaggerStab', 1, tracks.map(t => t.position
    ? new THREE.VectorKeyframeTrack(t.name, times, t.values)
    : new THREE.QuaternionKeyframeTrack(t.name, times, t.values)));
}

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import sharp from 'sharp';

// 從試穿版另外產生遊戲資產，保留原始 VRM 與試穿檔。
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read('glb/VRoidTest/BaseFemale-Starfall.glb');
const root = doc.getRoot();
const sword = root.listNodes().find(n => n.getName() === 'Starfall-Sword-RightHand');
if (sword?.getParentNode()?.getName() !== 'RightHand') throw Error('找不到右手的星落長劍');

// 保留相對手掌的握點。遊戲接管武器旋轉與顯示時機，試穿版的劍尖修正不再使用。
for (const animation of root.listAnimations()) {
  for (const channel of animation.listChannels()) {
    if (channel.getTargetNode() !== sword) continue;
    channel.getSampler().dispose();
    channel.dispose();
  }
}
const blade = doc.createNode('StarfallSword').setMesh(sword.getMesh());
sword.setName('WeaponGrip').setMesh(null).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]).addChild(blade);

// 目前遊戲不播放臉部表情，只使用基色貼圖。刪掉未使用的形變和貼圖資料。
for (const mesh of root.listMeshes()) {
  if (!mesh.listPrimitives().some(p => p.listTargets().length)) continue;
  for (const primitive of mesh.listPrimitives()) {
    for (const target of primitive.listTargets()) target.dispose();
  }
  mesh.setWeights([]);
  const extras = { ...mesh.getExtras() };
  delete extras.targetNames;
  mesh.setExtras(extras);
}
for (const material of root.listMaterials()) material.setNormalTexture(null).setEmissiveTexture(null);
for (const accessor of root.listAccessors()) {
  if (accessor.listParents().every(parent => parent === root)) accessor.dispose();
}
for (const texture of root.listTextures()) {
  if (texture.listParents().every(parent => parent === root)) {
    texture.dispose();
    continue;
  }
  const data = await sharp(texture.getImage()).webp({ quality: 92, alphaQuality: 100 }).toBuffer();
  texture.setImage(data).setMimeType('image/webp');
}
doc.createExtension(EXTTextureWebP).setRequired(true);
await io.write('public/models/vroid.glb', doc);

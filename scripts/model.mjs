import { NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import sharp from 'sharp';

// 只處理 Vite 已複製到 dist 的模型。每次從原始 PNG 編碼，避免重複有損壓縮。
const io = new NodeIO().registerExtensions([EXTTextureWebP]);
const path = 'dist/models/tia.glb';
const model = await io.read(path);
for (const texture of model.getRoot().listTextures()) {
  if (texture.getMimeType() !== 'image/png') continue;
  const png = texture.getImage();
  const webp = await sharp(png).webp({ quality: 90, effort: 6 }).toBuffer();
  if (webp.length >= png.length) continue;
  texture.setImage(webp).setMimeType('image/webp');
  model.createExtension(EXTTextureWebP).setRequired(true);
  console.log(`緹婭貼圖 ${png.length} → ${webp.length} bytes`);
}
await io.write(path, model);

// node models/forest/build.mjs   (Bob 1.3, optional BOB executable override)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';

const here = fileURLToPath(new URL('.', import.meta.url));
const bob = process.env.BOB ?? join(here, '../../tools/bob/bob.exe');
const out = join(here, '../../public/models/forest');
const io = new NodeIO();
const dir = mkdtempSync(join(tmpdir(), 'forest-'));
let source;
try {
  const file = join(dir, 'parts.glb');
  const report = execFileSync(bob, ['eval', '--scene', '--out', file, join(here, 'landmarks.pipe')], { encoding: 'utf8' });
  if (/WT=(?!ok)/.test(report)) throw new Error(report);
  source = (await io.read(file)).getRoot().listNodes();
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Bob bakes transforms into Y-up vertices. Merge each prop into one draw with vertex colours.
const doc = new Document();
const scene = doc.createScene();
const buffer = doc.createBuffer();
const material = doc.createMaterial('forest');
const attribute = (array, type = 'VEC3') => doc.createAccessor().setBuffer(buffer).setType(type).setArray(array);
const groups = new Map(['stele', 'altar', 'arch', 'cave', 'seal', 'cap', 'crystal', 'ruin'].map(key => [key, []]));
for (const part of source) {
  if (!part.getMesh()) continue;
  const name = part.getName();
  const parts = groups.get(name.split('_')[0]);
  if (!parts || !name.includes('_')) throw new Error(name);
  if (part.getWorldMatrix().some((v, i) => v !== Number(i % 5 === 0))) throw new Error('Unexpected transform ' + name);
  parts.push(...part.getMesh().listPrimitives());
  if (name === 'stele_core' && parts.at(-1).getAttribute('POSITION').getMin([])[2] <= 0) throw new Error('Stele must face +Z');
}
if (!source.some(n => n.getName() === 'stele_core')) throw new Error('Missing stele core');
for (const [key, parts] of groups) {
  const pos = [], normals = [], colors = [], indices = [];
  for (const prim of parts) {
    const base = pos.length / 3;
    const color = prim.getMaterial().getBaseColorFactor().slice(0, 3);
    const p = prim.getAttribute('POSITION');
    pos.push(...p.getArray());
    normals.push(...prim.getAttribute('NORMAL').getArray());
    for (let i = 0; i < p.getCount(); i++) colors.push(...color);
    for (const index of prim.getIndices().getArray()) indices.push(base + index);
  }
  const heights = pos.filter((_, i) => i % 3 === 1);
  if (!pos.length || pos.length / 3 > 65535 || Math.min(...heights) < -.001 || (key !== 'seal' && Math.min(...heights) > .001))
    throw new Error('Invalid mesh ' + key);
  const prim = doc.createPrimitive().setMaterial(material)
    .setAttribute('POSITION', attribute(new Float32Array(pos)))
    .setAttribute('NORMAL', attribute(new Float32Array(normals)))
    .setAttribute('COLOR_0', attribute(new Float32Array(colors)))
    .setIndices(attribute(new Uint16Array(indices), 'SCALAR'));
  scene.addChild(doc.createNode(key).setMesh(doc.createMesh(key).addPrimitive(prim)));
  console.log(key, indices.length / 3, 'triangles, height', Math.max(...heights).toFixed(2));
}
mkdirSync(out, { recursive: true });
await io.write(join(out, 'landmarks.glb'), doc);

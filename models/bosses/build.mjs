// 把 Bob 原稿轉成遊戲用的 Boss 模型：node models/bosses/build.mjs [dungeon|orbit|harbor ...]
//   <名稱>.pipe  零件命名為「關節_零件」；「關節_glow_零件」會自發光。座標一律用整隻 Boss 的座標。
//                單位公尺，Z 朝上，正面朝 -Y（轉檔後 Y 朝上、正面朝 +Z）。
//   <名稱>.json  關節表：{ "armL": { "parent": "body", "at": [x, y, z] } }，at 是轉軸在 Bob 座標的位置。
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '../..');
const bob = process.env.BOB ?? join(root, 'tools/bob/bob.exe');
const out = join(root, 'public/models/bosses');
const names = process.argv.length > 2 ? process.argv.slice(2) : ['dungeon', 'orbit', 'harbor'];
const io = new NodeIO();
mkdirSync(out, { recursive: true });

for (const name of names) {
  const joints = JSON.parse(readFileSync(join(here, `${name}.json`), 'utf8'));
  const temp = mkdtempSync(join(tmpdir(), 'boss-'));
  let parts;
  try {
    const file = join(temp, 'parts.glb');
    const report = execFileSync(bob, ['eval', '--scene', '--out', file, join(here, `${name}.pipe`)], { encoding: 'utf8' });
    if (/WT=(?!ok)/.test(report)) throw new Error(`${name} 有未封閉的零件：\n${report}`);
    parts = (await io.read(file)).getRoot().listNodes().filter((n) => n.getMesh());
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }

  // GLB 座標：Bob (x, y, z) → (x, z, -y)
  const pivot = (joint) => {
    const [x, y, z] = joints[joint].at;
    return [x, z, -y];
  };
  const groups = new Map();
  for (const part of parts) {
    const [joint, second] = part.getName().split('_');
    if (!joints[joint]) {
      // Bob 會自動附上地面等場景物件，沒有底線的名稱略過；寫錯關節名稱則報錯
      if (!part.getName().includes('_')) continue;
      throw new Error(`${name}：零件 ${part.getName()} 的關節不在 ${name}.json`);
    }
    const key = second === 'glow' ? `${joint}_glow` : joint;
    if (!groups.has(key)) groups.set(key, { joint, pos: [], nor: [], col: [], idx: [] });
    const g = groups.get(key);
    const o = pivot(joint);
    const m = part.getWorldMatrix();
    for (const prim of part.getMesh().listPrimitives()) {
      const base = g.pos.length / 3;
      const p = prim.getAttribute('POSITION'), n = prim.getAttribute('NORMAL');
      const rgb = (prim.getMaterial()?.getBaseColorFactor() ?? [1, 1, 1]).slice(0, 3);
      for (let i = 0; i < p.getCount(); i++) {
        const a = p.getElement(i, []), b = n.getElement(i, []);
        const at = (v, w) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * w);
        const q = at(a, 1), d = at(b, 0);
        const len = Math.hypot(...d) || 1;
        g.pos.push(q[0] - o[0], q[1] - o[1], q[2] - o[2]);
        g.nor.push(d[0] / len, d[1] / len, d[2] / len);
        g.col.push(...rgb);
      }
      const index = prim.getIndices();
      for (let i = 0; i < (index ? index.getCount() : p.getCount()); i++) g.idx.push(base + (index ? index.getScalar(i) : i));
    }
  }

  const doc = new Document();
  const buffer = doc.createBuffer();
  const acc = (array, type) => doc.createAccessor().setBuffer(buffer).setType(type).setArray(array);
  const material = doc.createMaterial('boss');
  const nodes = {};
  for (const joint of Object.keys(joints)) nodes[joint] = doc.createNode(joint);
  const scene = doc.createScene();
  for (const [joint, { parent }] of Object.entries(joints)) {
    const at = pivot(joint);
    const from = parent ? pivot(parent) : [0, 0, 0];
    nodes[joint].setTranslation(at.map((v, i) => v - from[i]));
    if (parent) nodes[parent].addChild(nodes[joint]);
    else scene.addChild(nodes[joint]);
  }
  let triangles = 0;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const [key, g] of groups) {
    const prim = doc.createPrimitive().setMaterial(material)
      .setAttribute('POSITION', acc(new Float32Array(g.pos), 'VEC3'))
      .setAttribute('NORMAL', acc(new Float32Array(g.nor), 'VEC3'))
      .setAttribute('COLOR_0', acc(new Float32Array(g.col), 'VEC3'))
      .setIndices(acc(new Uint32Array(g.idx), 'SCALAR'));
    const mesh = `${g.joint}_${key.endsWith('_glow') ? 'glow' : 'mesh'}`;
    nodes[g.joint].addChild(doc.createNode(mesh).setMesh(doc.createMesh(mesh).addPrimitive(prim)));
    triangles += g.idx.length / 3;
    const o = pivot(g.joint);
    g.pos.forEach((v, i) => {
      min[i % 3] = Math.min(min[i % 3], v + o[i % 3]);
      max[i % 3] = Math.max(max[i % 3], v + o[i % 3]);
    });
  }
  const bytes = await io.writeBinary(doc);
  await io.write(join(out, `${name}.glb`), doc);
  const show = (v) => v.map((n) => n.toFixed(2)).join(', ');
  console.log(`${name}：${Object.keys(joints).length} 關節、${triangles} 三角面、${(bytes.length / 1024).toFixed(0)} KB，範圍（Y 朝上）${show(min)} ～ ${show(max)}`);
}

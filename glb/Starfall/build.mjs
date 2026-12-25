import { NodeIO, Document } from '@gltf-transform/core';
import { Matrix4, Vector3, Euler } from 'three';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const temp = mkdtempSync(join(tmpdir(), 'starfall-'));
const path = join(temp, 'parts.glb');
const check = execFileSync('bob', ['eval','--scene','--out',path,'starfall.pipe'], {encoding:'utf8'});
if (/WT=(?!ok)/.test(check)) throw Error(check);
console.log(check.split('\n')[0]);
const io = new NodeIO();
const parts = (await io.read(path)).getRoot().listNodes();
unlinkSync(path);
rmdirSync(temp);

// Bake each solid's tint into vertex colours. Every accessory uses one primitive.
function make(doc, prefix, name) {
  const pos=[], normal=[], color=[], index=[];
  for (const part of parts.filter(n=>n.getName().startsWith(prefix+'_'))) {
    const p=part.getMesh().listPrimitives()[0], base=pos.length/3;
    const rgba=p.getMaterial().getBaseColorFactor();
    const xyz=p.getAttribute('POSITION'), normals=p.getAttribute('NORMAL');
    for(let i=0;i<xyz.getCount();i++){
      const v=new Vector3().fromArray(xyz.getElement(i,[])).multiplyScalar(.001);
      const n=new Vector3().fromArray(normals.getElement(i,[]));
      if (/^s_(fuller|line)$/.test(part.getName()) && v.y>.5){
        const f=1-(v.y-.5)*.49;
        n.y+=.49*v.z*n.z/f; n.z/=f; n.normalize(); v.z*=f;
      }
      if(prefix==='s'){
        // Tip +Z, handle centred on the game's GRIP, flat of blade facing -Y.
        for(const a of [v,n]) a.set(a.x,-a.z,a.y);
      }
      pos.push(...v.toArray()); normal.push(...n.toArray()); color.push(...rgba.slice(0,3));
    }
    for(const i of p.getIndices().getArray()) index.push(base+i);
  }
  const buffer=doc.getRoot().listBuffers()[0]??doc.createBuffer();
  const acc=(array,type='VEC3')=>doc.createAccessor().setBuffer(buffer).setType(type).setArray(array);
  const mat=doc.getRoot().listMaterials().find(m=>m.getName()==='Starfall')??
    doc.createMaterial('Starfall').setMetallicFactor(.21).setRoughnessFactor(.42);
  const pr=doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION',acc(new Float32Array(pos)))
    .setAttribute('NORMAL',acc(new Float32Array(normal)))
    .setAttribute('COLOR_0',acc(new Float32Array(color)))
    .setIndices(acc(new Uint16Array(index),'SCALAR'));
  return doc.createMesh(name).addPrimitive(pr);
}
const avatar=await io.read('../../public/models/tia.glb');
const names={s:'Starfall-Sword',p:'Fox-Pin',w:'Dawn-Vambrace',b:'Dawn-Greave',e:'Ear-Cuff'};
const meshes={};
for(const [key,name] of Object.entries(names)){
  const item=new Document();
  item.createScene().addChild(item.createNode(name).setMesh(make(item,key,name)));
  await io.write(name+'.glb',item);
  meshes[key]=make(avatar,key,name);
  console.log(name,meshes[key].listPrimitives()[0].getIndices().getCount()/3,'triangles');
}
function mount(key,boneName,xyz,angle,scale=1){
  const bone=avatar.getRoot().listNodes().find(n=>n.getName()===boneName);
  const rest=new Matrix4().fromArray(bone.getWorldMatrix());
  const target=angle.isMatrix4?angle.clone():new Matrix4().makeRotationFromEuler(new Euler(...angle));
  target.scale(new Vector3(scale,scale,scale)).setPosition(...xyz);
  const tag=names[key]+'-'+boneName;
  bone.addChild(avatar.createNode(tag).setMesh(meshes[key]).setMatrix(rest.invert().multiply(target).toArray()));
}
const z=new Vector3(-.62,-.42,.69).normalize();
const x=new Vector3(z.y,-z.x,0).normalize();
mount('s','RightHand',[-.25,.83,-.10],new Matrix4().makeBasis(x,z.clone().cross(x),z));
mount('p','Chest',[0,1.341,.069],[-.33,0,0],.86);
mount('e','LeftEar',[.121,1.809,-.137],[0,0,-.38],.98);
mount('e','RightEar',[-.122,1.809,-.137],[0,0,.38],.98);
mount('w','LeftLowerArm',[.212,.994,-.105],[-.12,.32,.27]);
mount('w','RightLowerArm',[-.222,.994,-.121],[-.12,-.32,-.31]);
mount('b','LeftLowerLeg',[.168,.237,-.09],[0,.1,.07]);
mount('b','RightLowerLeg',[-.187,.237,-.09],[0,-.07,-.12]);
await io.write('Tia-Starfall.glb',avatar);
import { rolldown } from 'rolldown';
import { readFileSync, writeFileSync } from 'node:fs';
const bundle=await rolldown({input:'viewer.mjs'});
const {output}=await bundle.generate({format:'es',minify:true,codeSplitting:false});
const template=readFileSync('layout.html','utf8');
writeFileSync('Preview.html',template.replace('__MODEL__',()=>readFileSync('Tia-Starfall.glb','base64'))
  .replace('__APP__',()=>output[0].code.replaceAll('</script','<\\/script')));
await bundle.close();




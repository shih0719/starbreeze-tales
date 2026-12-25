import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import * as T from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {rolldown} from 'rolldown';
import {retargetHumanoid, humanoidBones} from '../../src/render/humanoid.ts';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS);
// The rig pass only needs geometry. Original image bytes are handled by NodeIO.
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
const load=async path=>{
  const b=fs.readFileSync(path);
  return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
};
const input='../BaseFemale.vrm';
const src=await load('../../public/models/tia.glb'), target=await load(input);
const json=target.parser.json, vrm=json.extensions.VRMC_vrm;
if(vrm.specVersion!=='1.0')throw Error('Expected VRM 1.0');
const doc=await io.readBinary(fs.readFileSync(input)), root=doc.getRoot();
const nodes=root.listNodes();
const byName=new Map(nodes.map(n=>[n.getName(),n]));
const V=T.Vector3,Q=T.Quaternion,M=T.Matrix4;
const mat=n=>new M().fromArray(n.getWorldMatrix());
const lookup=name=>{const n=byName.get(name);if(!n)throw Error(name);return n};
for(const [key,{node}] of Object.entries(vrm.humanoid.humanBones)){
  const name=key[0].toUpperCase()+key.slice(1);
  const bone=await target.parser.getDependency('node',node);
  const out=nodes[node];
  if(out.getName()!==json.nodes[node].name)throw Error('Unexpected node order');
  out.setName(name);bone.name=name;byName.set(name,out);
}
// Standard GLB keeps vertex morphs and base colours, omits VRM-only shader data.
for(const texture of root.listTextures()){
  if(texture.listParents().every(p=>p===root))texture.dispose();
}
const buf=root.listBuffers()[0];
const acc=(type,arr)=>doc.createAccessor().setBuffer(buf).setType(type).setArray(arr);
const map=humanoidBones(target.scene);
console.log('Common humanoid bones',map.size);
const sourceBones=humanoidBones(src.scene);
// Sample actual shoe geometry. Root translation uses metres in a Y-up frame.
function soleSampler(scene){
  const vertices=[],p=new V();
  scene.updateMatrixWorld(true);
  scene.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    const g=mesh.geometry;
    const indices=g.index?new Set(g.index.array):Array.from({length:g.attributes.position.count},(_,i)=>i);
    for(const i of indices){
      if(mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld).y<.105)vertices.push([mesh,i]);
    }
  });
  if(!vertices.length)throw Error('No shoe samples in bind pose');
  return ()=>{
    scene.updateMatrixWorld(true);
    let y=Infinity;
    for(const [mesh,i] of vertices)y=Math.min(y,mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld).y);
    return y;
  };
}
const sourceFloor=soleSampler(src.scene), targetFloor=soleSampler(target.scene);
function ground(clip,reference){
  if(clip.name==='Roll')return;
  const hips=clip.tracks.find(t=>t.name==='Hips.position');
  const m=new T.AnimationMixer(target.scene),ref=new T.AnimationMixer(src.scene);
  const heights=[];
  m.clipAction(clip).setLoop(T.LoopOnce,1).play().clampWhenFinished=true;
  ref.clipAction(reference).setLoop(T.LoopOnce,1).play().clampWhenFinished=true;
  for(const t of hips.times){
    m.setTime(t);ref.setTime(t);
    const lift=clip.name==='Run'?Math.max(0,sourceFloor()-.002):0;
    heights.push(.001+lift-targetFloor());
  }
  m.stopAllAction();ref.stopAllAction();
  target.scene.updateMatrixWorld(true);src.scene.updateMatrixWorld(true);
  heights.forEach((h,i)=>{hips.values[3*i+1]+=h});
}
// Tia stands with legs angled out in bind pose. Transfer the direction of each
// leg segment as well as its motion, cancelling the parent's adjustment.
function alignLegs(clip){
  for(const side of ['Left','Right']){
    let inherited=new Q();
    for(const [part,next] of [['UpperLeg','LowerLeg'],['LowerLeg','Foot'],['Foot',null]]){
      const name=side+part;
      const direction=bones=>bones.get(side+next).getWorldPosition(new V())
        .sub(bones.get(name).getWorldPosition(new V())).normalize();
      const shift=next?new Q().setFromUnitVectors(direction(map),direction(sourceBones)):new Q();
      const bind=map.get(name).getWorldQuaternion(new Q());
      const change=bind.clone().invert().multiply(shift).multiply(bind);
      const values=clip.tracks.find(t=>t.name===name+'.quaternion').values;
      for(let k=0;k<values.length;k+=4){
        new Q().fromArray(values,k).premultiply(inherited).multiply(change).normalize().toArray(values,k);
      }
      inherited=change.invert();
    }
  }
}
const extras=new Map([['LeftEar','J_Opt_L_CatEar2_01'],['RightEar','J_Opt_R_CatEar2_01']]);
const motions=new Map();
for(let i=1;i<=4;i++)extras.set('Tail'+i,'J_Opt_C_CatTail'+(i+1)+'_01');
for(const clip of src.animations){
  const anim=doc.createAnimation(clip.name);
  const c=retargetHumanoid(src.scene,clip,target.scene);
  alignLegs(c);
  ground(c,clip);
  motions.set(clip.name,c);
  const inputs=new Map();
  function channel(node,path,times,values){
    if(!values.every(Number.isFinite))throw Error(node.getName());
    if(!inputs.has(times))inputs.set(times,acc('SCALAR',times));
    const sampler=doc.createAnimationSampler().setInput(inputs.get(times))
      .setOutput(acc(path==='rotation'?'VEC4':'VEC3',values));
    anim.addSampler(sampler).addChannel(doc.createAnimationChannel()
      .setSampler(sampler).setTargetNode(node).setTargetPath(path));
  }
  for(const track of c.tracks){
    const [name,prop]=track.name.split('.');
    channel(lookup(name),prop==='position'?'translation':'rotation',track.times,track.values);
  }
  // Transfer secondary motion relative to the two different bind poses.
  for(const [source,name] of extras){
    const tr=clip.tracks.find(t=>t.name===source+'.quaternion');
    if(!tr||!byName.has(name))continue;
    const dst=lookup(name), bone=src.scene.getObjectByName(source);
    const from=bone.parent.getWorldQuaternion(new Q());
    const to=new Q().setFromRotationMatrix(mat(dst.getParentNode()));
    const basis=to.invert().multiply(from);
    const rot=new Q().fromArray(dst.getRotation());
    const vals=tr.values.slice();
    for(let k=0;k<vals.length;k+=4){
      const q=new Q().fromArray(vals,k).multiply(bone.quaternion.clone().invert());
      q.premultiply(basis).multiply(basis.clone().invert()).multiply(rot).normalize().toArray(vals,k);
    }
    channel(dst,'rotation',tr.times,vals);
  }
}
await io.write('BaseFemale-Motion.glb',doc);

// The Starfall pack has one indexed, vertex-coloured primitive per item.
const gear=doc.createMaterial('Starfall').setMetallicFactor(.21).setRoughnessFactor(.42);
const parts={};
for(const name of ['Starfall-Sword','Fox-Pin','Ear-Cuff','Dawn-Vambrace','Dawn-Greave']){
  const pack=await io.read('../Starfall/'+name+'.glb');
  const p=pack.getRoot().listMeshes()[0].listPrimitives()[0];
  const pr=doc.createPrimitive().setMaterial(gear).setIndices(acc('SCALAR',p.getIndices().getArray()));
  for(const k of p.listSemantics()){
    const a=p.getAttribute(k);
    pr.setAttribute(k,acc(a.getType(),a.getArray()));
  }
  parts[name]=doc.createMesh(name).addPrimitive(pr);
}
function attach(name,bone,xyz,rotation,scale){
  const joint=lookup(bone);
  const world=(rotation.isMatrix4?rotation:new M().makeRotationFromEuler(new T.Euler(...rotation)))
    .scale(new V(...(Array.isArray(scale)?scale:[scale,scale,scale]))).setPosition(...xyz);
  const local=mat(joint).invert().multiply(world);
  joint.addChild(doc.createNode(name+'-'+bone).setMesh(parts[name]).setMatrix(local.toArray()));
}
for(const [side,s] of [['Left',1],['Right',-1]]){
  const ear=extras.get(side+'Ear');
  if(byName.has(ear))attach('Ear-Cuff',ear,[s*.053,1.534,-.015],[0,0,s*.25],[.56,.67,.63]);
  attach('Dawn-Vambrace',side+'LowerArm',[s*.431,1.193,-.024],[0,0,s*Math.PI/2],[.425,.49,.84]);
  attach('Dawn-Greave',side+'LowerLeg',[s*.074,.205,-.035],[0,s*.06,0],[.404,.365,.91]);
}
attach('Fox-Pin','UpperChest',[0,1.177,.074],[-.69,0,0],.53);
// Convert the relaxed arm direction back to the VRoid T-pose before binding.
const arm=new V(-.058,-.18,.03).normalize();
const inverse=new Q().setFromUnitVectors(arm,new V(-1,0,0));
const z=new V(-.62,-.42,.69).normalize(), x=new V(z.y,-z.x,0).normalize();
const orientation=new M().makeBasis(x,z.clone().cross(x),z).premultiply(new M().makeRotationFromQuaternion(inverse));
attach('Starfall-Sword','RightHand',[-.562,1.164,-.024],orientation,.83);
for(const finger of ['Index','Middle','Ring','Little']){
  for(const [i,part] of ['Proximal','Intermediate','Distal'].entries()){
    const n=lookup('Right'+finger+part);
    n.setRotation(new Q().fromArray(n.getRotation()).multiply(
      new Q().setFromAxisAngle(new V(0,0,1),[.92,1.36,.65][i])).toArray());
  }
}
// This preview has no game weapon controller. Limit blade pitch relative to
// the moving hand and bake the correction only into the equipped derivative.
const weapon=lookup('RightHand').listChildren().find(n=>n.getName().startsWith('Starfall-Sword'));
const offset=new M().fromArray(weapon.getMatrix());
for(const anim of root.listAnimations()){
  const name=anim.getName();
  if(!['SlashRight','SlashDown','Roll'].includes(name))continue;
  const motion=motions.get(name);
  const m=new T.AnimationMixer(target.scene);
  const action=m.clipAction(motion).setLoop(T.LoopOnce,1).play();
  action.clampWhenFinished=true;
  const hand=map.get('RightHand'), steps=Math.ceil(motion.duration*90);
  const times=[],rotations=[];
  for(let i=0;i<=steps;i++){
    const t=i*motion.duration/steps;
    m.setTime(t);target.scene.updateMatrixWorld(true);
    const handQ=hand.getWorldQuaternion(new Q());
    const hilt=new V().setFromMatrixPosition(hand.matrixWorld.clone().multiply(offset));
    const original=handQ.clone().multiply(new Q().fromArray(weapon.getRotation()));
    const dir=new V(0,0,1).applyQuaternion(original);
    const minY=T.MathUtils.clamp((.05-hilt.y)/(1.485*.83),-1,1);
    const safe=dir.clone();
    if(dir.y<minY){
      safe.y=0;
      safe.setLength(Math.sqrt(1-minY*minY));safe.y=minY;
    }
    const local=handQ.invert().multiply(new Q().setFromUnitVectors(dir,safe)).multiply(original);
    rotations.push(...local.normalize().toArray());times.push(t);
  }
  m.stopAllAction();
  const sampler=doc.createAnimationSampler().setInput(acc('SCALAR',new Float32Array(times)))
    .setOutput(acc('VEC4',new Float32Array(rotations)));
  anim.addSampler(sampler).addChannel(doc.createAnimationChannel().setSampler(sampler)
    .setTargetNode(weapon).setTargetPath('rotation'));
}
await io.write('BaseFemale-Starfall.glb',doc);
const glb=await load('BaseFemale-Starfall.glb');
const mixer=new T.AnimationMixer(glb.scene);
for(const clip of glb.animations){
  mixer.clipAction(clip).play();
  const range=new T.Box3();
  const tip=new V();
  for(let i=0;i<30;i++){
    mixer.setTime(i*clip.duration/30);glb.scene.updateMatrixWorld(true);
    glb.scene.traverse(o=>{if(!o.matrixWorld.elements.every(Number.isFinite))throw Error(o.name)});
    range.expandByPoint(tip.set(0,0,1.485).applyMatrix4(glb.scene.getObjectByName('Starfall-Sword-RightHand').matrixWorld));
  }
  console.log(clip.name,clip.tracks.length,'tip Y',range.min.y.toFixed(2),range.max.y.toFixed(2));
  mixer.stopAllAction();
}
const view=await rolldown({input:'viewer.mjs'});
const {output}=await view.generate({format:'es',codeSplitting:false,minify:true});
const html=fs.readFileSync('layout.html','utf8')
  .replace('__APP__',()=>output[0].code.replaceAll('</script','<\\/script'))
  .replace('__MODEL__',()=>fs.readFileSync('BaseFemale-Starfall.glb','base64'))
  .replace('__TIA__',()=>fs.readFileSync('../../public/models/tia.glb','base64'));
fs.writeFileSync('Preview.html',html);
await view.close();

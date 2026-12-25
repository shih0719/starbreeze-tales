import * as T from 'three';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
const $=id=>document.getElementById(id);
async function show(){
 const stage=$('stage'),scene=new T.Scene(),camera=new T.PerspectiveCamera(27,1,.02,90);
 const renderer=new T.WebGLRenderer({antialias:true,alpha:true});
 renderer.setPixelRatio(Math.min(devicePixelRatio,2));
 stage.appendChild(renderer.domElement);
 const controls=new OrbitControls(camera,renderer.domElement);
 controls.minDistance=.35;controls.maxDistance=12;
 let compare=false;
 function home(){
   const active=!["Idle","Walk","Run",""].includes($("clip").value);
   const d=Math.max(compare?4.87:4.17,(compare?6.1:4.65)/camera.aspect,active?6:0);
   const x=compare?-.49:active?0:-.29;
   controls.target.set(x,active?1.16:(compare ? .94 : .81),0);camera.position.set(x-d*.071,controls.target.y+.39,d);
   controls.update();
 }
 function resize(){
   const w=stage.clientWidth,h=stage.clientHeight;
   renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();home();
 }
 resize();addEventListener('resize',resize);$('home').onclick=home;
 scene.add(new T.HemisphereLight(0xfffaff,0xffe0db,1.85));
 for(const [color,power,x,y,z] of [[0xffedd4,2.04,3,5,4],[0x80eaff,2.5,-3,3,-4],[0xd3efff,.75,-4,0,2]]){
   const l=new T.DirectionalLight(color,power);l.position.set(x,y,z);scene.add(l);
 }
 const parse=id=>new GLTFLoader().parseAsync(Uint8Array.from(atob($(id).textContent),x=>x.charCodeAt(0)).buffer,'');
 const [{scene:root,animations},tia]=await Promise.all([parse('asset'),parse('tia')]);
 scene.add(root,tia.scene);tia.scene.visible=false;
 const base=new T.Group();scene.add(base);base.scale.setScalar(.61);base.position.set(0,-.006,-.07);
 for(const [r,w,opacity] of [[.89,.003,.48],[.94,.002,.74],[.60,.003,.24]]){
   const circle=new T.Mesh(new T.RingGeometry(r,r+w,160),new T.MeshBasicMaterial({color:0xaeeae6,transparent:true,opacity,side:T.DoubleSide}));
   circle.rotation.x=-Math.PI/2;base.add(circle);
 }
 for(let i=0;i<64;i++){
   const a=i*Math.PI/32;
   const tick=new T.Mesh(new T.PlaneGeometry(i%8?.006:.018,i%8?.023:.087),new T.MeshBasicMaterial({color:i%8?0x82b4bb:0xffcd78}));
   tick.rotation.order='YXZ';tick.rotation.set(-Math.PI/2,a,0);tick.position.set(.916*Math.sin(a),0,.916*Math.cos(a));base.add(tick);
 }
 const shade=new T.Mesh(new T.PlaneGeometry(1.6,1.2),new T.ShaderMaterial({transparent:true,depthWrite:false,vertexShader:'varying vec2 st;void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'varying vec2 st;void main(){gl_FragColor=vec4(.008,.018,.05,.62*(1.-smoothstep(.02,.5,distance(st,vec2(.5)))));}'}));
 shade.rotation.x=-Math.PI/2;base.add(shade);
 const kit=[['Starfall-Sword','星落長劍'],['Fox-Pin','狐面胸針'],['Ear-Cuff','曙光耳環'],['Dawn-Vambrace','晨星護腕'],['Dawn-Greave','流光靴甲']];
 for(const [prefix,name] of kit){
   const objects=[];root.traverse(o=>{if(o.name.startsWith(prefix))objects.push(o)});
   if(!objects.length)throw Error(prefix);
   const btn=document.createElement('button');btn.textContent=name;btn.setAttribute('aria-pressed','true');
   btn.onclick=()=>{const on=btn.getAttribute('aria-pressed')!=='true';btn.setAttribute('aria-pressed',String(on));objects.forEach(o=>o.visible=on)};
   $('items').append(btn);
 }

 const stand=base.clone();stand.visible=false;scene.add(stand);
 $('compare').onclick=()=>{
   compare=!compare;
   $('compare').setAttribute('aria-pressed',String(compare));
   $('compare').textContent=compare?'只看新角色':'並排比較緹婭';
   stand.visible=tia.scene.visible=compare;
   stand.position.x=tia.scene.position.x=.54;
   root.position.x=base.position.x=compare?-.54:0;
   home();
 };
 const buttons=[...$('items').children];
 const enabled=btn=>btn.getAttribute('aria-pressed')==='true';
 $('items').onclick=()=>{$('kit').textContent=buttons.some(enabled)?'卸下全套':'穿戴全套'};
 $('kit').onclick=()=>{
   const on=buttons.some(enabled);
   for(const button of buttons)if(enabled(button)===on)button.click();
 };
 const mix=new T.AnimationMixer(root),ref=new T.AnimationMixer(tia.scene);
 const labels={Idle:'待機',Walk:'行走',Run:'奔跑',Wave:'揮手',SlashRight:'右斬',SlashLeft:'左斬',SlashDown:'下劈',Roll:'翻滾'};
 animations.forEach(c=>$('clip').add(new Option(labels[c.name]||c.name,c.name)));
 let active;
 function play(){
   home();active=animations.find(c=>c.name===$('clip').value);
   for(const [m,list] of [[mix,animations],[ref,tia.animations]]){
     m.stopAllAction();
     m.clipAction(list.find(c=>c.name===active.name)).reset().play();m.setTime(0);
   }
   $('scrub').value=0;
 }
 $('clip').onchange=play;play();
 let paused=false;
 function pause(on){paused=on;$('pause').textContent=paused?'播放':'暫停'}
 $('pause').onclick=()=>pause(!paused);
 $('scrub').oninput=()=>{
   pause(true);
   for(const m of [mix,ref])m.setTime(active.duration*Math.min(.99999,$('scrub').value/1000));
 };
 $('loading').remove();
 let prev=performance.now();
 function draw(now){
   if(!paused){
     const dt=Math.min(.07,(now-prev)/1000);
     mix.update(dt);ref.update(dt);
     $('scrub').value=1000*mix.clipAction(active).time/active.duration;
   }
   prev=now;controls.update();renderer.render(scene,camera);requestAnimationFrame(draw);
 }
 draw(prev);
}
show().catch(err=>{$('loading').textContent='預覽失敗 · '+err.message;console.error(err)});


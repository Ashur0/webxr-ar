// app.js — NEON STRIKE: AR/3D survival shooter.
// Neon orbs drift toward you; aim (phone in AR, drag in no-AR) and tap to fire.
// Pop them for points. If one reaches you it costs a life. Waves escalate.
// High score saved locally. Shared by AR and magic-window modes.
import * as THREE from 'three';

let renderer, scene, camera;
let orbs = [], bursts = [];
let raycaster = new THREE.Raycaster();
let running = false;
let score = 0, lives = 3, wave = 1, waveClock = 0, lastT = 0;
let H = {};
const CYAN = 0x14f0ff, MAG = 0xff2bd6;
const HS_KEY = 'neonstrike_hi';

// ---- sound (WebAudio, no assets) -------------------------------------------
let actx = null;
function beep(freq, dur, type, vol){
  try{
    if (!actx) actx = new (window.AudioContext||window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type||'sine'; o.frequency.value = freq;
    g.gain.value = vol||0.15;
    o.connect(g); g.connect(actx.destination);
    const t = actx.currentTime;
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t+(dur||0.1));
    o.start(t); o.stop(t+(dur||0.1));
  }catch(e){}
}
const sFire = ()=> beep(660,0.07,'square',0.08);
const sPop  = ()=>{ beep(880,0.09,'triangle',0.16); beep(1320,0.09,'sine',0.1); };
const sHurt = ()=> beep(120,0.25,'sawtooth',0.22);

function hiScore(){ return parseInt(localStorage.getItem(HS_KEY)||'0',10)||0; }
function saveHi(s){ if (s>hiScore()) localStorage.setItem(HS_KEY,String(s)); }

function buildScene(){
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(70, innerWidth/innerHeight, 0.01, 60);
  scene.add(new THREE.HemisphereLight(0x88ccff, 0x120024, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 0.7); key.position.set(1,3,2);
  scene.add(key);
  renderer = new THREE.WebGLRenderer({ antialias:true, alpha:true });
  renderer.setPixelRatio(devicePixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.xr.enabled = true;
  document.body.appendChild(renderer.domElement);
  addEventListener('resize', ()=>{
    camera.aspect = innerWidth/innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });
}
function activeCam(){ return renderer.xr.isPresenting ? renderer.xr.getCamera() : camera; }

function makeOrb(){
  const hue = Math.random() < .5 ? CYAN : MAG;
  const m = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.16, 1),
    new THREE.MeshStandardMaterial({ color:hue, emissive:hue,
      emissiveIntensity:1.8, metalness:.2, roughness:.3 }));
  m.add(new THREE.PointLight(hue, 1.2, 2.0));
  const cam = activeCam();
  const camPos = new THREE.Vector3(); cam.getWorldPosition(camPos);
  const camQ   = cam.getWorldQuaternion(new THREE.Quaternion());
  const yaw   = (Math.random()*2-1) * 1.0;
  const pitch = (Math.random()*2-1) * 0.4;
  const r     = 3.2 + Math.random()*1.5;             // spawn far, then close in
  const dir = new THREE.Vector3(
      Math.sin(yaw)*Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw)*Math.cos(pitch))
    .applyQuaternion(camQ);
  m.position.copy(camPos).addScaledVector(dir, r);
  m.userData.hue = hue;
  scene.add(m);
  // gentler start, smooth ramp, capped so late waves stay fair
  const speed = Math.min(0.9, 0.20 + (wave-1)*0.05 + Math.random()*0.08);
  orbs.push({ mesh:m, speed });
}

function popOrb(o, scored){
  scene.remove(o.mesh);
  orbs = orbs.filter(x=>x!==o);
  if (scored){ score += 10; H.score && H.score(score); sPop(); if (navigator.vibrate) navigator.vibrate(30); }
  const hue = o.mesh.userData.hue;
  const g = new THREE.Group(); g.position.copy(o.mesh.position); scene.add(g);
  const bits = [];
  for (let i=0;i<10;i++){
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.02,6,6),
      new THREE.MeshBasicMaterial({ color:hue, transparent:true }));
    const v = new THREE.Vector3((Math.random()-.5),(Math.random()-.5),(Math.random()-.5)).multiplyScalar(1.4);
    g.add(b); bits.push({b,v});
  }
  bursts.push({ g, bits, age:0 });
}

function fire(){ try{ fireImpl(); }catch(e){ H.debug && H.debug('FIRE '+(e.message||e)); } }
function fireImpl(){
  if (!running) return;
  sFire();
  const cam = activeCam();
  const origin = new THREE.Vector3(); cam.getWorldPosition(origin);
  const dir = new THREE.Vector3(0,0,-1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
  raycaster.set(origin, dir);
  const hit = raycaster.intersectObjects(orbs.map(o=>o.mesh), false)[0];
  if (hit){ const o = orbs.find(x=>x.mesh===hit.object); if (o) return popOrb(o, true); }
  // aim assist: nearest orb within a cone still counts (~11°, forgiving)
  let best=null, bestAng=0.20;
  for (const o of orbs){
    const ang = o.mesh.position.clone().sub(origin).normalize().angleTo(dir);
    if (ang < bestAng){ bestAng=ang; best=o; }
  }
  if (best) popOrb(best, true);
}

function tick(now){
  if (!lastT) lastT = now;
  const dt = Math.min(0.05, (now-lastT)/1000); lastT = now;
  if (running){
    waveClock += dt;
    if (waveClock > 20){ wave++; waveClock = 0; H.wave && H.wave(wave); }
    const target = Math.min(3 + wave, 10);           // ramps, capped at 10
    while (orbs.length < target) makeOrb();

    const t = now*0.001;
    const camPos = new THREE.Vector3(); activeCam().getWorldPosition(camPos);
    for (const o of orbs){
      // drift toward you
      const toYou = camPos.clone().sub(o.mesh.position);
      const d = toYou.length();
      o.mesh.position.addScaledVector(toYou.normalize(), o.speed*dt);
      o.mesh.rotation.y += dt*2; o.mesh.rotation.x += dt;
      o.mesh.material.emissiveIntensity = 1.5 + Math.sin(t*5 + o.mesh.id)*0.6;
      if (d < 0.6){                                  // reached you → lose a life
        popOrb(o, false); sHurt(); if (navigator.vibrate) navigator.vibrate([60,40,60]);
        lives--; H.life && H.life(lives); H.flash && H.flash();
        if (lives <= 0) endRound();
      }
    }
  }
  for (const bu of bursts){
    bu.age += dt; const k = bu.age/0.35;
    for (const {b,v} of bu.bits){ b.position.addScaledVector(v, dt); b.material.opacity = Math.max(0,1-k); }
  }
  bursts = bursts.filter(bu => { if (bu.age>=0.35){ scene.remove(bu.g); return false; } return true; });
  if (H.debug) H.debug('orbs:'+orbs.length+' run:'+running+' w:'+wave+' sc:'+score);
}

function startRound(){
  score=0; lives=3; wave=1; waveClock=0; running=true;
  for (const o of orbs) scene.remove(o.mesh); orbs=[];
  for (const b of bursts) scene.remove(b.g); bursts=[];
  H.score&&H.score(0); H.life&&H.life(3); H.wave&&H.wave(1); H.gameover&&H.gameover(null);
}
function endRound(){
  running=false; saveHi(score);
  for (const o of orbs) scene.remove(o.mesh); orbs=[];
  H.gameover && H.gameover({ score, best: hiScore() });
}

// ---- public API -------------------------------------------------------------
export async function startAR(hooks){
  H = hooks||{};
  if (!navigator.xr) throw new Error('No WebXR here. Use Chrome, or the no-AR button.');
  const ok = await navigator.xr.isSessionSupported('immersive-ar').catch(()=>false);
  if (!ok) throw new Error('immersive-ar not available on this device. Try the no-AR button.');
  buildScene();
  const controller = renderer.xr.getController(0);
  controller.addEventListener('select', fire);
  scene.add(controller);
  const session = await navigator.xr.requestSession('immersive-ar', {
    requiredFeatures:[], optionalFeatures:['local-floor','dom-overlay'],
    domOverlay:{ root: document.body }
  });
  async function pick(types){ for (const t of types){ try{ return [t, await session.requestReferenceSpace(t)]; }catch(e){} } throw new Error('No reference space.'); }
  const [type] = await pick(['local','local-floor','viewer']);
  renderer.xr.setReferenceSpaceType(type);
  await renderer.xr.setSession(session);
  H.onStart && H.onStart(true);
  session.addEventListener('end', ()=>{ running=false; H.onEnd && H.onEnd(); });
  startRound();
  renderer.setAnimationLoop((t)=>{ try{ tick(t); }catch(e){ H.debug&&H.debug('ERR '+(e.message||e)); } renderer.render(scene,camera); });
  return true;
}

export function startMagicWindow(hooks){
  H = hooks||{};
  buildScene();
  camera.position.set(0,1.3,0);
  scene.background = new THREE.Color(0x05060a);
  const grid = new THREE.GridHelper(30,60,CYAN,0x182033);
  grid.material.opacity=.3; grid.material.transparent=true; scene.add(grid);
  H.onStart && H.onStart(false);
  let yaw=0,pitch=0,down=false,moved=false,px=0,py=0;
  const el=renderer.domElement;
  el.addEventListener('pointerdown',e=>{down=true;moved=false;px=e.clientX;py=e.clientY;});
  addEventListener('pointerup', ()=>{ if(down && !moved) fire(); down=false; });
  el.addEventListener('pointermove',e=>{
    if(!down) return;
    if(Math.abs(e.clientX-px)+Math.abs(e.clientY-py) > 6) moved=true;
    yaw-=(e.clientX-px)*0.005; pitch-=(e.clientY-py)*0.005;
    pitch=Math.max(-1.2,Math.min(1.2,pitch)); px=e.clientX;py=e.clientY;
  });
  startRound();
  renderer.setAnimationLoop((t)=>{
    camera.rotation.set(pitch,yaw,0,'YXZ');
    try{ tick(t); }catch(e){ H.debug&&H.debug('ERR '+(e.message||e)); }
    renderer.render(scene,camera);
  });
}

export function restart(){ startRound(); }
export function getHi(){ return hiScore(); }

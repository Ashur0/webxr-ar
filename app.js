// app.js — NEON STRIKE: a small AR/3D shooter. Neon orbs float around you;
// aim with the phone (AR) or drag-look (magic window), tap to fire a ray from
// center screen, pop orbs for points. 60-second round. Shared by both modes.
import * as THREE from 'three';

let renderer, scene, camera;
let orbs = [];                 // {mesh, vel, born}
let bursts = [];               // active particle effects, driven by the main loop
let raycaster = new THREE.Raycaster();
let magicWindow = false;
let running = false;
let score = 0, timeLeft = 60, lastT = 0, spawnAcc = 0;
let H = {};                    // HUD hooks from index.html

const CYAN = 0x14f0ff, MAG = 0xff2bd6;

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
  const glow = new THREE.PointLight(hue, 1.2, 2.0); m.add(glow);

  // spawn in a cone IN FRONT OF the camera's current aim, so it is always visible
  const cam = activeCam();
  const camPos = new THREE.Vector3(); cam.getWorldPosition(camPos);
  const camQ   = cam.getWorldQuaternion(new THREE.Quaternion());
  const yaw   = (Math.random()*2-1) * 0.8;   // ±46° left/right of where you look
  const pitch = (Math.random()*2-1) * 0.4;   // ±23° up/down
  const r     = 1.3 + Math.random()*1.6;
  const dir = new THREE.Vector3(
      Math.sin(yaw)*Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw)*Math.cos(pitch))
    .applyQuaternion(camQ);
  m.position.copy(camPos).addScaledVector(dir, r);
  m.userData.hue = hue;
  scene.add(m);
  const vel = new THREE.Vector3((Math.random()-.5), (Math.random()-.5)*.4, (Math.random()-.5)).multiplyScalar(0.12);
  orbs.push({ mesh:m, vel, born: performance.now(), home: camPos.clone() });
}

function popOrb(o){
  scene.remove(o.mesh);
  orbs = orbs.filter(x=>x!==o);
  score += 10; H.score && H.score(score);
  if (navigator.vibrate) navigator.vibrate(30);
  // quick particle burst — updated by the main loop (global rAF is paused in XR)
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

// fire a ray straight out of the camera center; pop the nearest orb hit
function fire(){
  try { fireImpl(); } catch(e){ H.debug && H.debug('FIRE ERR '+(e.message||e)); }
}
function fireImpl(){
  if (!running) return;
  const cam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
  const origin = new THREE.Vector3(); cam.getWorldPosition(origin);
  const dir = new THREE.Vector3(0,0,-1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()));
  raycaster.set(origin, dir);
  raycaster.params.Points = { threshold:0.2 };
  const meshes = orbs.map(o=>o.mesh);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  if (hit){
    const o = orbs.find(x=>x.mesh===hit.object); if (o) popOrb(o);
  } else {
    // aim assist: nearest orb within a small angular cone still counts
    let best=null, bestAng=0.13;
    for (const o of orbs){
      const to = o.mesh.position.clone().sub(origin).normalize();
      const ang = to.angleTo(dir);
      if (ang < bestAng){ bestAng=ang; best=o; }
    }
    if (best) popOrb(best);
  }
}

function tick(now){
  if (!lastT) lastT = now;
  const dt = Math.min(0.05, (now-lastT)/1000); lastT = now;
  if (running){
    timeLeft -= dt;
    if (timeLeft <= 0){ timeLeft = 0; endRound(); }
    H.time && H.time(Math.ceil(timeLeft));
    spawnAcc += dt;
    const target = 6;
    while (orbs.length < target){ makeOrb(); }   // always keep the arena full
    const t = now*0.001;
    const camPos = new THREE.Vector3(); activeCam().getWorldPosition(camPos);
    for (const o of orbs){
      o.mesh.position.addScaledVector(o.vel, dt);
      o.mesh.rotation.y += dt; o.mesh.rotation.x += dt*0.5;
      o.mesh.material.emissiveIntensity = 1.5 + Math.sin(t*4 + o.mesh.id)*0.5;
      // bounce so they stay a reachable distance from YOU, not world origin
      const d = o.mesh.position.distanceTo(camPos);
      if (d > 4.5 || d < 0.8) o.vel.multiplyScalar(-1);
    }
  }
  // advance particle bursts
  for (const bu of bursts){
    bu.age += dt; const k = bu.age/0.35;
    for (const {b,v} of bu.bits){ b.position.addScaledVector(v, dt); b.material.opacity = Math.max(0,1-k); }
  }
  bursts = bursts.filter(bu => { if (bu.age>=0.35){ scene.remove(bu.g); return false; } return true; });
  if (H.debug) H.debug('orbs:'+orbs.length+' run:'+running+' t:'+Math.ceil(timeLeft)+' sc:'+score);
}

function startRound(){
  score = 0; timeLeft = 60; spawnAcc = 0; running = true;
  for (const o of orbs) scene.remove(o.mesh); orbs = [];
  for (let i=0;i<5;i++) makeOrb();
  H.score && H.score(0); H.time && H.time(60); H.gameover && H.gameover(null);
}
function endRound(){
  running = false;
  for (const o of orbs) scene.remove(o.mesh); orbs = [];
  H.gameover && H.gameover(score);
}

// ---- public API -------------------------------------------------------------
export async function startAR(hooks){
  H = hooks || {};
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
  renderer.setAnimationLoop((t)=>{
    try { tick(t); } catch(e){ H.debug && H.debug('ERR '+(e.message||e)); }
    renderer.render(scene, camera);
  });
  return true;
}

export function startMagicWindow(hooks){
  H = hooks || {};
  magicWindow = true;
  buildScene();
  camera.position.set(0,1.3,0);
  scene.background = new THREE.Color(0x05060a);
  const grid = new THREE.GridHelper(30,60,CYAN,0x182033);
  grid.material.opacity=.3; grid.material.transparent=true; scene.add(grid);
  H.onStart && H.onStart(false);

  // drag-look; a tap WITHOUT dragging = fire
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
    try { tick(t); } catch(e){ H.debug && H.debug('ERR '+(e.message||e)); }
    renderer.render(scene,camera);
  });
}

export function restart(){ startRound(); }

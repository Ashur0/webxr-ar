// app.js — three.js scene + WebXR logic. Loaded lazily by index.html so that a
// blocked CDN (e.g. Brave Shields) surfaces as a visible error, not a dead button.
import * as THREE from 'three';

let renderer, scene, camera;
let reticle, controller, hitTestSource = null, localSpace = null;
let placed = [];
let magicWindow = false;

function buildScene(){
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(70, innerWidth/innerHeight, 0.01, 50);

  scene.add(new THREE.HemisphereLight(0x88ccff, 0x120024, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 0.8); key.position.set(1,3,2);
  scene.add(key);

  const ring = new THREE.RingGeometry(0.07, 0.09, 40).rotateX(-Math.PI/2);
  reticle = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color:0x14f0ff }));
  reticle.matrixAutoUpdate = false; reticle.visible = false;
  scene.add(reticle);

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

function makePylon(){
  const g = new THREE.Group();
  const h = 0.4 + Math.random()*0.5;
  const hue = Math.random() < .5 ? 0x14f0ff : 0xff2bd6;
  const core = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02,0.04,h,6),
    new THREE.MeshStandardMaterial({ color:hue, emissive:hue,
      emissiveIntensity:1.6, metalness:.3, roughness:.2 }));
  core.position.y = h/2;
  const cap = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.06,0),
    new THREE.MeshStandardMaterial({ color:0xffffff, emissive:hue,
      emissiveIntensity:2.2 }));
  cap.position.y = h + 0.05;
  const halo = new THREE.PointLight(hue, 1.4, 1.2); halo.position.y = h;
  g.add(core, cap, halo);
  g.userData.spin = (Math.random()*2-1)*1.5;
  return g;
}

function onSelect(){
  if (magicWindow){
    const p = makePylon();
    const dir = new THREE.Vector3(0,0,-1).applyQuaternion(camera.quaternion);
    p.position.copy(camera.position).add(dir.multiplyScalar(1.2));
    p.position.y = Math.min(p.position.y, 0); scene.add(p); placed.push(p);
    return;
  }
  if (!reticle.visible) return;
  const tapPos = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
  const near = placed.find(p => p.position.distanceTo(tapPos) < 0.15);
  if (near){ scene.remove(near); placed = placed.filter(p=>p!==near); return; }
  const p = makePylon();
  p.position.copy(tapPos);
  p.quaternion.setFromRotationMatrix(reticle.matrix);
  scene.add(p); placed.push(p);
}

function animate(){
  const dt = 0.016;
  for (const p of placed){ p.rotation.y += p.userData.spin*dt; }
}

// returns true on success; throws a human-readable Error otherwise
export async function startAR(hooks){
  if (!navigator.xr) throw new Error(
    'This browser has no WebXR. In Brave: Settings → Shields (lower for this site) '
    + 'AND Settings → Privacy → enable WebXR; or just use Google Chrome.');
  const ok = await navigator.xr.isSessionSupported('immersive-ar').catch(()=>false);
  if (!ok) throw new Error(
    'immersive-ar not available. Install "Google Play Services for AR" from the '
    + 'Play Store, or use Chrome. Meanwhile try the magic-window preview.');

  buildScene();
  controller = renderer.xr.getController(0);
  controller.addEventListener('select', onSelect);
  scene.add(controller);

  const session = await navigator.xr.requestSession('immersive-ar', {
    requiredFeatures:['hit-test'],
    optionalFeatures:['local-floor','dom-overlay'],
    domOverlay:{ root: document.body }
  });
  // three.js defaults to 'local-floor'; not all AR devices support it, which
  // throws "does not support reference space type" inside setSession. Pin to
  // the most widely supported type the device actually offers.
  async function pick(session, types){
    for (const t of types){
      try { const s = await session.requestReferenceSpace(t); return [t, s]; }
      catch(e){}
    }
    throw new Error('This AR device supports no usable reference space.');
  }
  const [localType, lspace] = await pick(session, ['local','local-floor','viewer']);
  renderer.xr.setReferenceSpaceType(localType);
  await renderer.xr.setSession(session);
  hooks?.onStart?.();

  const [, viewer] = await pick(session, ['viewer']);
  localSpace = lspace;
  hitTestSource = await session.requestHitTestSource({ space: viewer });
  session.addEventListener('end', ()=> hooks?.onEnd?.());

  renderer.setAnimationLoop((t, frame)=>{
    if (frame && hitTestSource){
      const hits = frame.getHitTestResults(hitTestSource);
      if (hits.length){
        const pose = hits[0].getPose(localSpace);
        reticle.visible = true; reticle.matrix.fromArray(pose.transform.matrix);
      } else reticle.visible = false;
    }
    animate();
    renderer.render(scene, camera);
  });
  return true;
}

export function startMagicWindow(hooks){
  magicWindow = true;
  buildScene();
  hooks?.onStart?.();
  reticle.visible = false;
  camera.position.set(0,1.6,0);
  const grid = new THREE.GridHelper(20,40,0x14f0ff,0x182033);
  grid.material.opacity=.35; grid.material.transparent=true; scene.add(grid);
  scene.background = new THREE.Color(0x05060a);

  let yaw=0,pitch=0,down=false,px=0,py=0;
  const el=renderer.domElement;
  const move=(x,y)=>{ if(!down)return; yaw-=(x-px)*0.005; pitch-=(y-py)*0.005;
    pitch=Math.max(-1.2,Math.min(1.2,pitch)); px=x;py=y; };
  el.addEventListener('pointerdown',e=>{down=true;px=e.clientX;py=e.clientY;});
  addEventListener('pointerup',  ()=>down=false);
  el.addEventListener('pointermove',e=>move(e.clientX,e.clientY));
  el.addEventListener('click', onSelect);

  renderer.setAnimationLoop(()=>{
    camera.rotation.set(pitch,yaw,0,'YXZ');
    animate(); renderer.render(scene,camera);
  });
}

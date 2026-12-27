import * as THREE from "three";
import { rng, rr } from "./textures.js";
import { GROUND, groundLocalToWorld, warZoneFactor } from "./textures-world.js";
import { UNIT_BOX, UNIT_SPHERE_LO, Batcher, mat, smoothstep } from "./meshkit.js";

const SUN_DIR = new THREE.Vector3(0.62, 0.2, -0.76).normalize();

function terrainHeight(x, z) {
  const d = Math.hypot(x, z + 30);
  const k = smoothstep(48, 150, d);
  return k * (2.6 * Math.sin(x * 0.028 + 1.3) * Math.cos(z * 0.026 - 0.4) + 1.1 * Math.sin(x * 0.061 + z * 0.043) + 0.9);
}

function createSky() {
  const geo = new THREE.SphereGeometry(820, 48, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(0x6492b4) },
      uHorizon: { value: new THREE.Color(0xf2d5ac) },
      uHaze: { value: new THREE.Color(0xddc4a2) },
      uSun: { value: new THREE.Color(0xffcb8d) },
      uSunDir: { value: SUN_DIR.clone() },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uHaze;
      uniform vec3 uSun;
      uniform vec3 uSunDir;
      uniform float uTime;
      varying vec3 vDir;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 5; i++) {
          v += a * noise(p);
          p = rot * p * 2.03;
          a *= 0.5;
        }
        return v;
      }
      void main() {
        vec3 dir = normalize(vDir);
        float h = dir.y;
        vec3 sunDir = normalize(uSunDir);
        float sd = max(dot(dir, sunDir), 0.0);
        float t = smoothstep(-0.02, 0.56, h);
        vec3 col = mix(uHorizon, uTop, pow(t, 0.78));
        // warm wash near horizon, cooler high up on the shaded side
        col = mix(col, uHaze, smoothstep(0.09, -0.03, h) * 0.8);
        col = mix(col, uTop * 0.86, smoothstep(0.0, -0.3, dir.x) * smoothstep(0.1, 0.6, h) * 0.28);
        // crisp golden-hour clouds
        if (h > 0.0) {
          vec2 uv = dir.xz / (h + 0.24);
          uv = uv * vec2(1.0, 1.55) * 0.9 + vec2(uTime * 0.0035, 0.0);
          float n = fbm(uv * 1.15 + 3.1);
          float n2 = fbm(uv * 2.7 - 1.7);
          float cover = smoothstep(0.51, 0.79, n * 0.72 + n2 * 0.28);
          cover *= smoothstep(0.0, 0.2, h) * smoothstep(0.95, 0.45, h) * 0.82;
          // clouds gather on the sunlit side; the windward sky stays blue
          cover *= 0.5 + 0.68 * smoothstep(-0.5, 0.4, dir.x);
          float lit = smoothstep(0.42, 0.85, n2 * 0.7 + n * 0.3 + sd * 0.4);
          vec3 ccol = mix(vec3(0.62, 0.65, 0.68), vec3(1.0, 0.89, 0.75), lit);
          ccol = mix(ccol, vec3(1.06, 0.82, 0.58), pow(sd, 4.0) * 0.6);
          col = mix(col, ccol, cover * 0.74);
        }
        // sun bloom and disc
        col += uSun * (pow(sd, 5.0) * 0.2 + pow(sd, 22.0) * 0.34 + pow(sd, 110.0) * 0.5);
        float disc = smoothstep(0.9995, 0.99978, sd);
        col += vec3(1.0, 0.86, 0.64) * disc * 3.2;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -20;
  mesh.frustumCulled = false;
  return { mesh, mat };
}

function buildTerrain(scene, assets) {
  const geo = new THREE.PlaneGeometry(GROUND.size, GROUND.size, 90, 90);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, terrainHeight(x, z + GROUND.centerZ));
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ map: assets.ground, roughness: 1, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0, GROUND.centerZ);
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

function buildGroundHouses(scene) {
  const random = rng(5591);
  const bodyM = [];
  const roofM = [];
  const bodyC = [];
  const roofC = [];
  const wallCols = ["#a99f8d", "#958c7c", "#b5aa95", "#8c8273", "#a4937c", "#7d7c72", "#bab09d", "#77735f", "#624f43", "#524741"];
  const roofCols = ["#5a4640", "#4d4541", "#6b4c3b", "#47433f", "#6e5541", "#3f3b3a", "#7a5a44"];
  const N = 4;
  const dummy = new THREE.Object3D();
  const pushHouse = (x, z, y, rot, s, tilt, charred) => {
    if (charred) return;
    dummy.position.set(x, y, z);
    dummy.rotation.set(tilt * 0.4, rot, tilt);
    dummy.scale.set(s * (0.86 + random() * 0.28), s * (0.82 + random() * 0.34), s * (0.86 + random() * 0.28));
    dummy.updateMatrix();
    bodyM.push(dummy.matrix.clone());
    roofM.push(dummy.matrix.clone());
    bodyC.push(new THREE.Color(wallCols[Math.floor(random() * wallCols.length)]));
    roofC.push(new THREE.Color(roofCols[Math.floor(random() * roofCols.length)]));
  };
  for (let bx = -N; bx <= N; bx++) {
    for (let bz = -N - 1; bz <= N; bz++) {
      for (let lx = 0; lx < 3; lx++) {
        for (let lz = 0; lz < 3; lz++) {
          const localX = bx * GROUND.blockX + 1.15 + (lx + 0.5) * GROUND.cellX;
          const localZ = bz * GROUND.blockZ + 1.15 + (lz + 0.5) * GROUND.cellZ;
          const w = groundLocalToWorld(localX, localZ);
          if (Math.abs(w.x) > 96 || Math.abs(w.z + 22) > 92) continue;
          const wf = warZoneFactor(w.x, w.z);
          if (wf > 0.32) continue;
          if (random() < 0.16) continue;
          const charred = wf > 0.08 && random() < 0.5;
          if (charred) continue;
          const s = 0.92 + random() * 0.42;
          const rot = -GROUND.angle + rr(random, -0.16, 0.16);
          const jitterX = rr(random, -0.75, 0.75);
          const jitterZ = rr(random, -0.85, 0.85);
          pushHouse(w.x + jitterX, w.z + jitterZ, 0, rot, s, rr(random, -0.04, 0.04), false);
        }
      }
    }
  }
  // a handful of blast-damaged houses near war zones
  const ruins = [
    [20, -15, 0.8, 0.5],
    [27, -34, 0.9, -0.6],
    [-22, 8, 0.75, 0.4],
    [-33, 16, 0.85, -0.3],
    [10, 20, 0.7, 0.7],
    [-42, -47, 0.9, 0.2],
  ];
  ruins.forEach(([x, z, s, tilt]) => {
    if (!bodyM.length) return;
    const idx = Math.floor(random() * bodyM.length);
    const m = bodyM[idx].clone();
    const pos = new THREE.Vector3().setFromMatrixPosition(m);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.12)).setFromRotationMatrix(m);
    dummy.position.set((pos.x + x) / 2, 0.1, (pos.z + z) / 2);
    dummy.rotation.set(tilt * 0.35, GROUND.angle + tilt, tilt * 0.65);
    dummy.scale.set(s * 1.03, s * 0.42, s * 0.96);
    dummy.updateMatrix();
    bodyM.push(dummy.matrix.clone());
    roofM.push(dummy.matrix.clone());
    bodyC.push(new THREE.Color("#4e463f"));
    roofC.push(new THREE.Color("#332e2b"));
  });

  const bodyGeo = new THREE.BoxGeometry(2.4, 1.5, 1.9);
  bodyGeo.translate(0, 0.75, 0);
  const bodyMesh = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ roughness: 0.94, metalness: 0 }), bodyM.length);
  const roofGeo = new THREE.ConeGeometry(1.48, 0.9, 4, 1);
  roofGeo.rotateY(Math.PI / 4);
  roofGeo.scale(1.0, 1.0, 0.82);
  roofGeo.translate(0, 1.95, 0);
  const roofMesh = new THREE.InstancedMesh(roofGeo, new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, flatShading: true }), roofM.length);
  for (let i = 0; i < bodyM.length; i++) {
    bodyMesh.setMatrixAt(i, bodyM[i]);
    roofMesh.setMatrixAt(i, roofM[i]);
    bodyMesh.setColorAt(i, bodyC[i]);
    roofMesh.setColorAt(i, roofC[i]);
  }
  bodyMesh.instanceMatrix.needsUpdate = true;
  roofMesh.instanceMatrix.needsUpdate = true;
  if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
  if (roofMesh.instanceColor) roofMesh.instanceColor.needsUpdate = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.castShadow = true;
  roofMesh.castShadow = true;
  bodyMesh.frustumCulled = false;
  roofMesh.frustumCulled = false;
  scene.add(bodyMesh, roofMesh);
  return bodyM.length;
}

function buildGroundTrees(scene) {
  const random = rng(3917);
  const count = 190;
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 1.5, 5);
  trunkGeo.translate(0, 0.75, 0);
  const canopyGeo = new THREE.IcosahedronGeometry(1.2, 1);
  const trunkMesh = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x53402f, roughness: 1 }), count);
  const canopyMesh = new THREE.InstancedMesh(canopyGeo, new THREE.MeshStandardMaterial({ roughness: 0.96, flatShading: true }), count);
  const dummy = new THREE.Object3D();
  const greens = ["#4f6242", "#5d7048", "#44583e", "#6b7850", "#566146", "#7a7a52"];
  const browns = ["#6e5f45", "#5b503c"];
  let placed = 0;
  let tries = 0;
  while (placed < count && tries < 1400) {
    tries++;
    const x = rr(random, -105, 105);
    const z = rr(random, -125, 62);
    if (Math.hypot(x, z) > 130) continue;
    const wf = warZoneFactor(x, z);
    if (wf > 0.46) continue;
    if (random() < wf * 0.9) continue;
    const y = terrainHeight(x, z);
    const s = rr(random, 0.75, 1.5);
    const dead = random() < 0.13 + wf * 0.6;
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, random() * 6.28, dead ? rr(random, -0.25, 0.25) : 0);
    dummy.scale.set(s, s * (dead ? 0.8 : rr(random, 0.9, 1.35)), s);
    dummy.updateMatrix();
    trunkMesh.setMatrixAt(placed, dummy.matrix);
    dummy.position.y = y + (dead ? 1.25 * s : 1.9 * s);
    dummy.scale.set(s * (dead ? 0.5 : rr(random, 1.0, 1.55)), s * (dead ? 0.4 : rr(random, 0.8, 1.25)), s * (dead ? 0.5 : rr(random, 1.0, 1.5)));
    dummy.updateMatrix();
    canopyMesh.setMatrixAt(placed, dummy.matrix);
    trunkMesh.setColorAt(placed, new THREE.Color(dead ? "#3e352d" : browns[Math.floor(random() * browns.length)]));
    canopyMesh.setColorAt(placed, new THREE.Color(dead || random() < wf ? "#4a4034" : greens[Math.floor(random() * greens.length)]));
    placed++;
  }
  trunkMesh.count = placed;
  canopyMesh.count = placed;
  trunkMesh.instanceMatrix.needsUpdate = true;
  canopyMesh.instanceMatrix.needsUpdate = true;
  if (trunkMesh.instanceColor) trunkMesh.instanceColor.needsUpdate = true;
  if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
  trunkMesh.frustumCulled = false;
  canopyMesh.frustumCulled = false;
  trunkMesh.castShadow = true;
  canopyMesh.castShadow = true;
  canopyMesh.receiveShadow = true;
  scene.add(trunkMesh, canopyMesh);
}

function buildFlakSite(x, z, index) {
  const g = new THREE.Group();
  g.position.set(x, terrainHeight(x, z) + 0.02, z);
  const iron = new THREE.MeshStandardMaterial({ color: 0x2e2a27, roughness: 0.65, metalness: 0.55 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x584430, roughness: 0.95 });
  const sand = new THREE.MeshStandardMaterial({ color: 0xa69272, roughness: 1 });
  const tarp = new THREE.MeshStandardMaterial({ color: 0x6f5a45, roughness: 0.95 });
  const tarpRed = new THREE.MeshStandardMaterial({ color: 0x8d4734, roughness: 0.95, side: THREE.DoubleSide });
  const cloth = new THREE.MeshStandardMaterial({ color: 0xa23f2f, roughness: 0.9, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: 0x3b3832, roughness: 0.95 });

  const batch = new Batcher();
  // sandbag wall arcs
  for (let ring = 0; ring < 2; ring++) {
    const rad = 2.5 + ring * 0.12;
    const n = ring === 0 ? 14 : 10;
    for (let i = 0; i < n; i++) {
      const a = -1.15 + (i / (n - 1)) * 2.3;
      const bx = Math.sin(a) * rad;
      const bz = Math.cos(a) * rad;
      batch.add(UNIT_SPHERE_LO, sand, mat(bx, 0.18 + ring * 0.26, bz, 0, -a, 0, 0.62, 0.26, 0.36));
      if (i % 2 === 0) batch.add(UNIT_SPHERE_LO, sand, mat(bx, 0.34 + ring * 0.26, bz, 0, -a, 0, 0.55, 0.22, 0.32));
    }
  }
  // timber platform
  for (let i = 0; i < 5; i++) {
    batch.add(UNIT_BOX, wood, mat(-0.64 + i * 0.32, 0.12, 0, 0, 0, 0, 0.28, 0.1, 2.3));
  }
  // crates, drums, tent frames
  batch.add(UNIT_BOX, wood, mat(1.5, 0.32, 0.9, 0, 0.4, 0, 0.75, 0.56, 0.6));
  batch.add(UNIT_BOX, wood, mat(1.44, 0.7, 0.93, 0, 0.2, 0, 0.52, 0.24, 0.46));
  batch.add(UNIT_SPHERE_LO, iron, mat(-1.65, 0.34, 1.2, 0, 0, 0, 0.34, 0.5, 0.34));
  // tent body (canvas prism)
  batch.add(UNIT_BOX, tarp, mat(-2.3, 0.55, -1.25, 0, 0.55, 0, 2.0, 1.0, 1.6));
  batch.add(UNIT_BOX, tarpRed, mat(-2.3, 1.12, -1.25, 0, 0.55, 0, 2.15, 0.14, 1.75));
  batch.add(UNIT_BOX, dark, mat(-2.15, 0.45, -0.92, 0, 0.55, 0, 0.55, 0.85, 0.05));
  // second small lean-to
  batch.add(UNIT_BOX, tarp, mat(2.6, 0.5, -1.35, 0, -0.3, 0.25, 1.5, 0.75, 1.2));
  // big painted tarp marker: red X on roof
  batch.add(UNIT_BOX, tarpRed, mat(-2.3, 1.2, -1.25, 0, 0.55 + 0.7, 0, 2.05, 0.06, 0.24));
  batch.add(UNIT_BOX, tarpRed, mat(-2.3, 1.2, -1.25, 0, 0.55 - 0.7, 0, 2.05, 0.06, 0.24));
  batch.build(g, { castShadow: true, receiveShadow: true });

  // gun mount that can yaw and pitch
  const yawGroup = new THREE.Group();
  yawGroup.position.set(0, 0.2, 0);
  g.add(yawGroup);
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.48, 0.45, 12), iron);
  pedestal.position.y = 0.2;
  pedestal.castShadow = true;
  yawGroup.add(pedestal);
  const elev = new THREE.Group();
  elev.position.set(0, 0.55, 0);
  elev.rotation.x = -1.02;
  yawGroup.add(elev);
  const barrelGeo = new THREE.CylinderGeometry(0.11, 0.16, 2.1, 12);
  barrelGeo.rotateX(Math.PI / 2);
  const barrel = new THREE.Mesh(barrelGeo, iron);
  barrel.position.z = 0.7;
  barrel.castShadow = true;
  elev.add(barrel);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.25, 12), dark);
  collar.rotation.x = Math.PI / 2;
  collar.position.z = 0.05;
  elev.add(collar);
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0, 1.82);
  elev.add(muzzle);
  const shield = new THREE.Mesh(UNIT_BOX, iron);
  shield.scale.set(1.0, 0.72, 0.08);
  shield.position.set(0, 0.62, -0.1);
  yawGroup.add(shield);

  // campfire ember pile
  const ember = new THREE.Mesh(UNIT_SPHERE_LO, new THREE.MeshBasicMaterial({ color: 0xff8a3c }));
  ember.scale.set(0.42, 0.24, 0.42);
  ember.position.set(0.9, 0.16, -1.1);
  g.add(ember);
  // tattered flagpole
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 3.4, 6), wood);
  pole.position.set(-0.9, 1.7, -2.5);
  g.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.62, 4, 2), cloth);
  flag.position.set(-0.34, 3.02, -2.48);
  flag.rotation.y = 0.2;
  g.add(flag);

  // two tiny ground figures
  const figBatch = new Batcher();
  for (const [fx, fz, fr] of [[-0.78, 0.72, 0.3], [0.66, 0.9, -0.4], [1.25, -0.9, 1.2]]) {
    const M = mat(fx, 0.02, fz, 0, fr, 0, 1.35);
    figBatch.add(UNIT_BOX, dark, mul(M, mat(-0.065, 0.18, 0, 0, 0, 0, 0.085, 0.34, 0.11)));
    figBatch.add(UNIT_BOX, dark, mul(M, mat(0.065, 0.18, 0, 0, 0, 0, 0.085, 0.34, 0.11)));
    figBatch.add(UNIT_BOX, tarp, mul(M, mat(0, 0.53, 0, 0, 0, 0, 0.27, 0.37, 0.17)));
    figBatch.add(UNIT_SPHERE_LO, sand, mul(M, mat(0, 0.81, 0, 0, 0, 0, 0.105, 0.115, 0.105)));
    figBatch.add(UNIT_BOX, iron, mul(M, mat(0, 1.0, 0, 0, 0, 0, 0.2, 0.06, 0.2)));
  }
  figBatch.build(g, { castShadow: true, receiveShadow: false });

  return { group: g, yawGroup, elev, muzzle, recoil: 0, index, x, z, position: g.position };
}

function mul(a, b) {
  return new THREE.Matrix4().multiplyMatrices(a, b);
}

function createSmokePlume(assets, baseX, baseZ, phase, size = 1) {
  const group = new THREE.Group();
  group.position.set(baseX, terrainHeight(baseX, baseZ), baseZ);
  const puffs = [];
  const count = 8;
  for (let i = 0; i < count; i++) {
    const m = new THREE.SpriteMaterial({
      map: assets.smoke,
      color: i < 2 ? 0x5c5148 : 0x514b47,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: true,
    });
    const s = new THREE.Sprite(m);
    group.add(s);
    puffs.push({ sprite: s, mat: m, offset: i / count, rot: Math.random() * 6.28, rotSpeed: (Math.random() - 0.5) * 0.4 });
  }
  const glowMat = new THREE.SpriteMaterial({ map: assets.glow, color: 0xff8c3f, transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const glow = new THREE.Sprite(glowMat);
  glow.position.set(0, 1.2 * size, 0);
  glow.scale.setScalar(7 * size);
  group.add(glow);
  return { group, puffs, glow, glowMat, phase, size };
}

function createSkyZeppelin(scale, envMap, accent = "#d9a05b") {
  const g = new THREE.Group();
  g.scale.setScalar(scale);
  const geo = new THREE.SphereGeometry(1, 32, 18);
  geo.rotateZ(Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ map: envMap, color: 0xe5dfd2, roughness: 0.95 });
  const env = new THREE.Mesh(geo, mat);
  env.scale.set(5.6, 2.0, 2.15);
  g.add(env);
  const finMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(accent).multiplyScalar(0.72), roughness: 0.9, side: THREE.DoubleSide });
  const finShape = new THREE.Shape();
  finShape.moveTo(3.7, 1.1);
  finShape.lineTo(4.9, 2.45);
  finShape.lineTo(6.4, 2.1);
  finShape.lineTo(5.6, 0.8);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, { depth: 0.07, bevelEnabled: false, steps: 1 });
  finGeo.translate(0, 0, -0.035);
  for (let k = 0; k < 4; k++) {
    const f = new THREE.Mesh(finGeo, finMat);
    f.rotation.x = (k * Math.PI) / 2;
    g.add(f);
  }
  const dk = new THREE.MeshStandardMaterial({ color: 0x3b3431, roughness: 0.7, metalness: 0.4 });
  const gondola = new THREE.Mesh(UNIT_BOX, dk);
  gondola.scale.set(2.4, 0.62, 0.9);
  gondola.position.set(-0.4, -2.55, 0);
  g.add(gondola);
  const keel = new THREE.Mesh(UNIT_BOX, dk);
  keel.scale.set(4.4, 0.16, 0.22);
  keel.position.set(0, -2.16, 0);
  g.add(keel);
  for (const x of [-2.2, 1.4]) {
    for (const z of [-0.34, 0.34]) {
      const strut = new THREE.Mesh(UNIT_BOX, dk);
      strut.scale.set(0.06, 0.76, 0.06);
      strut.position.set(x, -2.3 - 0.05, z);
      g.add(strut);
    }
  }
  const light = new THREE.Mesh(UNIT_SPHERE_LO, new THREE.MeshBasicMaterial({ color: 0xff7d55 }));
  light.scale.setScalar(0.22);
  light.position.set(-0.4, -2.95, 0.1);
  g.add(light);
  return g;
}

export function createWorld(scene, renderer, assets, opts = {}) {
  scene.fog = new THREE.Fog(0xe2cbac, 78, 320);

  const sky = createSky();
  scene.add(sky.mesh);

  // lights
  const hemi = new THREE.HemisphereLight(0xbdd4e2, 0x7a6350, 1.24);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd6a2, 2.95);
  sun.position.set(50, 48, 20);
  sun.target.position.set(0, 21.5, -3);
  scene.add(sun, sun.target);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 4;
  sun.shadow.camera.far = 150;
  sun.shadow.camera.left = -46;
  sun.shadow.camera.right = 46;
  sun.shadow.camera.top = 40;
  sun.shadow.camera.bottom = -40;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.035;
  const fill = new THREE.DirectionalLight(0x9bbcd4, 0.74);
  fill.position.set(-32, 26, 34);
  scene.add(fill);
  const warmBounce = new THREE.DirectionalLight(0xffb877, 0.26);
  warmBounce.position.set(24, 8, -30);
  scene.add(warmBounce);

  buildTerrain(scene, assets);
  const houseCount = buildGroundHouses(scene);
  buildGroundTrees(scene);

  // smoke and fire over the war scars
  const plumes = [];
  const plumeSpecs = [
    [23, -28, 0.1, 1.5],
    [-28, 12, 0.45, 1.15],
    [5, 25, 0.75, 0.9],
    [-45, -55, 0.3, 1.6],
    [56, 16, 0.6, 1.35],
    [-8, -82, 0.85, 1.8],
    [42, -78, 0.2, 1.4],
  ];
  plumeSpecs.forEach(([x, z, phase, size], i) => {
    const p = createSmokePlume(assets, x, z, phase, size);
    scene.add(p.group);
    plumes.push(p);
  });

  // flak sites around the arena
  const flakSpecs = [
    [-13.5, 5.5],
    [13.5, -7.5],
    [4.5, 14.5],
    [-7.5, -16.5],
  ];
  const flakSites = flakSpecs.map(([x, z], i) => {
    const site = buildFlakSite(x, z, i);
    scene.add(site.group);
    site.baseYaw = 0;
    return site;
  });

  // clouds
  const clouds = [];
  const cloudRandom = rng(8842);
  const cloudLayer = new THREE.Group();
  scene.add(cloudLayer);
  const addCloud = (x, y, z, scaleX, scaleY, color, opacity, speed, texIdx, flip = false) => {
    const m = new THREE.SpriteMaterial({ map: assets.clouds[texIdx % assets.clouds.length], color, transparent: true, opacity, depthWrite: false, fog: false });
    const s = new THREE.Sprite(m);
    s.position.set(x, y, z);
    s.scale.set(scaleX, scaleY, 1);
    s.material.rotation = (cloudRandom() - 0.5) * 0.15;
    if (flip) s.scale.x *= -1;
    cloudLayer.add(s);
    clouds.push({ sprite: s, speed, startX: x, wrap: 360, bob: cloudRandom() * 6.28, baseY: y, baseOpacity: opacity });
  };
  // high, sunlit clouds
  for (let i = 0; i < 9; i++) {
    const x = -300 + i * 74 + cloudRandom() * 30;
    const y = 46 + cloudRandom() * 38;
    const z = -230 - cloudRandom() * 120;
    const warm = x > 10;
    addCloud(x, y, z, 95 + cloudRandom() * 65, 42 + cloudRandom() * 26, warm ? 0xffe6c8 : 0xd6d3ce, 0.62 + cloudRandom() * 0.2, 0.55 + cloudRandom() * 0.5, i);
  }
  // mid clouds, kept to the sides and back so the blocks stay readable
  const mids = [
    [-105, 33, -120, 72, 34, 0xffe2c2, 0.62],
    [-52, 42, -160, 58, 28, 0xe8d6c0, 0.55],
    [82, 36, -135, 70, 32, 0xffe4c2, 0.66],
    [138, 46, -175, 82, 36, 0xf3ddc3, 0.6],
    [-150, 48, -190, 90, 38, 0xdcd5cc, 0.62],
    [36, 26, -170, 54, 26, 0xffe8ce, 0.46],
  ];
  mids.forEach(([x, y, z, sx, sy, col, op], i) => addCloud(x, y, z, sx, sy, col, op, 0.8 + i * 0.12, i + 1));
  // low drifting mist banks around the war zone
  const mists = [
    [-42, 9, -35, 52, 19, 0xead7bd, 0.42],
    [46, 10, -52, 62, 21, 0xf2dcc0, 0.45],
    [-78, 14, -85, 74, 26, 0xdfd0bd, 0.44],
    [80, 15, -96, 76, 25, 0xf0d8ba, 0.4],
    [10, 8, -108, 86, 22, 0xe6d2b8, 0.36],
  ];
  mists.forEach(([x, y, z, sx, sy, col, op], i) => addCloud(x, y, z, sx, sy, col, op, 1.1 + i * 0.15, i + 2));
  // tiny distant clouds right on the horizon
  const horizonClouds = [
    [-210, 25, -330, 130, 28, 0xffe2c2, 0.6],
    [-80, 23, -360, 110, 24, 0xf3d7b6, 0.55],
    [70, 25, -350, 120, 27, 0xffdbb5, 0.62],
    [200, 27, -330, 140, 30, 0xffdcb8, 0.6],
  ];
  horizonClouds.forEach(([x, y, z, sx, sy, col, op], i) => addCloud(x, y, z, sx, sy, col, op, 0.35 + i * 0.1, i + 3));

  // far sky zeppelins, like the reference's drifting traffic
  const skyZepps = [];
  const skyZeppSpecs = [
    [-36, 34, -54, 0.78, "#bfae9c", 0.6],
    [44, 41, -92, 1.0, "#b5ad9d", 0.45],
    [-76, 47, -142, 1.2, "#c4b59f", 0.34],
    [92, 43, -150, 0.95, "#a99e90", 0.3],
    [-14, 49, -120, 0.62, "#cbbca4", 0.2],
  ];
  skyZeppSpecs.forEach(([x, y, z, s, accent, speed], i) => {
    const z0 = createSkyZeppelin(s, assets.envPlayerMap, accent);
    z0.position.set(x, y, z);
    z0.rotation.y = 0.15 + (i % 3) * 0.12;
    scene.add(z0);
    skyZepps.push({ group: z0, baseX: x, baseY: y, baseZ: z, speed, phase: i * 1.8 });
  });

  // birds
  const birds = [];
  const birdGroup = new THREE.Group();
  scene.add(birdGroup);
  const birdMat = new THREE.LineBasicMaterial({ color: 0x2e2a26, transparent: true, opacity: 0.6 });
  for (let i = 0; i < 7; i++) {
    const pts = [new THREE.Vector3(-0.6, 0.15, 0), new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.6, 0.15, 0)];
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const bird = new THREE.Line(geo, birdMat);
    const holder = new THREE.Group();
    holder.add(bird);
    birdGroup.add(holder);
    birds.push({ holder, bird, phase: i * 0.8, radius: 7 + (i % 4) * 1.6, speed: 0.16 + (i % 3) * 0.02, height: 39 + (i % 4) * 1.2 });
  }

  let worldTime = 0;
  return {
    sky,
    sun,
    hemi,
    fill,
    flakSites,
    plumes,
    clouds,
    houseCount,
    update(dt, t, camera) {
      worldTime = t;
      sky.mat.uniforms.uTime.value = t;
      // follow camera so the sky never clips
      if (camera) {
        sky.mesh.position.set(camera.position.x, 0, camera.position.z);
      }
      // smoke plumes
      for (const p of plumes) {
        const speed = 0.048;
        for (const puff of p.puffs) {
          const k = (t * speed + p.phase + puff.offset) % 1;
          const s = puff.sprite;
          const spread = p.size;
          s.position.set(
            Math.pow(k, 1.35) * 20 * spread + Math.sin(k * 5 + puff.offset * 8) * 2.2,
            1.2 + k * 27 * spread,
            Math.pow(k, 1.2) * -9 * spread + Math.cos(k * 4 + puff.offset * 6) * 2.0
          );
          const scale = (3.2 + k * 10.5) * spread * (0.7 + 0.4 * Math.sin(puff.offset * 9 + 1.3));
          s.scale.set(scale, scale * 0.85, 1);
          puff.mat.opacity = Math.sin(Math.PI * Math.min(1, Math.max(0, k))) * 0.5;
          puff.mat.rotation = puff.rot + t * puff.rotSpeed;
        }
        const flick = 0.55 + 0.35 * Math.sin(t * 6.5 + p.phase * 9) + 0.15 * Math.sin(t * 17 + p.phase * 4);
        p.glowMat.opacity = 0.32 + flick * 0.24;
        p.glow.scale.setScalar((5.5 + flick * 2.5) * p.size);
      }
      // clouds drift
      for (const c of clouds) {
        c.sprite.position.x += c.speed * dt;
        if (c.sprite.position.x > c.startX + 380) c.sprite.position.x = c.startX - 380;
        c.sprite.position.y = c.baseY + Math.sin(t * 0.03 + c.bob) * 1.6;
      }
      // distant zeppelins
      for (const z of skyZepps) {
        z.group.position.x = z.baseX + Math.sin(t * 0.022 * z.speed + z.phase) * 38;
        z.group.position.y = z.baseY + Math.sin(t * 0.34 + z.phase) * 0.6;
        z.group.position.z = z.baseZ + Math.cos(t * 0.017 + z.phase) * 12;
        z.group.rotation.z = Math.sin(t * 0.34 + z.phase) * 0.025;
        z.group.rotation.y = 0.16 + Math.sin(t * 0.03 + z.phase) * 0.12;
      }
      // flak recoil
      for (const s of flakSites) {
        s.recoil = THREE.MathUtils.damp(s.recoil, 0, 8, dt);
        s.elev.position.z = -0.28 * s.recoil;
      }
      // birds
      for (const b of birds) {
        const a = t * b.speed + b.phase;
        const cx = -8 + Math.cos(a) * (26 + b.radius);
        const cz = -26 + Math.sin(a) * (18 + b.radius);
        b.holder.position.set(cx, b.height + Math.sin(t * 0.5 + b.phase) * 1.2, cz);
        b.holder.rotation.y = -a;
        b.bird.scale.y = 0.5 + 0.5 * Math.sin(t * 7 + b.phase * 3);
      }
    },
  };
}

export { SUN_DIR, terrainHeight };

import * as THREE from "three";
import {
  Batcher,
  UNIT_BOX,
  UNIT_SPHERE,
  UNIT_SPHERE_LO,
  UNIT_ICO,
  UNIT_DODECA,
  cylinderGeo,
  capsuleGeo,
  mat,
  mul,
  addBeam,
  addRope,
  dampAngle,
  wrapAngle,
  smoothstep,
} from "./meshkit.js";
import {
  rng,
  rr,
  createGrassTexture,
  createRockTexture,
  createAsphaltTexture,
  createSidingTexture,
  createShingleTexture,
  createConcreteTexture,
  createWoodTexture,
  createBrickTexture,
  createEnvelopeTexture,
  createFlagTexture,
} from "./textures.js";

export const ISLAND = { RX: 6.05, RZ: 4.55, P: 3.2, DEPTH: 6.65, ENV_Y: 8.35, ENV_Z: -0.35, ENV_RX: 6.25, ENV_RY: 2.35, ENV_RZ: 2.5 };

// Suspension-rig anchor feet on the plateau (shared by the rig cables and the rope API).
const RIG_ANCHORS = [
  [-4.72, -1.0],
  [-4.55, 2.95],
  [-2.9, 3.38],
  [3.15, 3.4],
  [5.42, 0.35],
  [4.8, -1.02],
  [3.15, -3.32],
  [-2.45, -3.4],
  [0, 3.9],
  [0, -3.68],
];

function finTexture(look) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext("2d");
  const random = rng(look.seed * 13 + 1);
  ctx.fillStyle = look.envelope.panel;
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = look.envelope.stripe;
  ctx.fillRect(0, 46, 256, 34);
  ctx.fillStyle = look.envelope.trim;
  ctx.fillRect(0, 40, 256, 4);
  ctx.fillRect(0, 82, 256, 4);
  ctx.strokeStyle = "rgba(50,38,30,0.55)";
  ctx.lineWidth = 3;
  for (let x = 20; x < 256; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 128);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(50,38,30,0.4)";
  ctx.beginPath();
  ctx.moveTo(0, 19);
  ctx.lineTo(256, 19);
  ctx.moveTo(0, 108);
  ctx.lineTo(256, 108);
  ctx.stroke();
  for (let i = 0; i < 24; i++) {
    const g = ctx.createRadialGradient(random() * 256, random() * 128, 0, random() * 256, random() * 128, rr(random, 14, 50));
    g.addColorStop(0, "rgba(45,34,26,0.2)");
    g.addColorStop(1, "rgba(45,34,26,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function planeUV(geo, halfW, halfD) {
  geo.computeBoundingBox();
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) + halfW) / (halfW * 2), 1 - (pos.getY(i) + halfD) / (halfD * 2));
  }
  uv.needsUpdate = true;
}

function makeOutline(seed) {
  const N = 72;
  const P = ISLAND.P;
  const pts = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const n = 1 + 0.032 * Math.sin(3 * a + seed * 1.7) + 0.02 * Math.sin(6 * a + seed * 2.3) + 0.012 * Math.sin(11 * a + seed * 0.9);
    // rounded rectangle (superellipse) so the rim keeps room for corner buildings
    const r = Math.pow(Math.pow(Math.abs(Math.cos(a)), P) + Math.pow(Math.abs(Math.sin(a)), P), -1 / P) * n;
    pts.push({ x: ISLAND.RX * r * Math.cos(a), z: ISLAND.RZ * r * Math.sin(a) });
  }
  return pts;
}

// Invisible picking volume for the island: the plateau footprint at deck level (same outline as the top surface, with a small margin), an ellipsoidal cap above for the houses and envelope, and a tapered underside.
export function createPlateauHitGeometry(seed) {
  const outline = makeOutline(seed).map((p) => ({ x: p.x * 1.02, z: p.z * 1.02 }));
  const N = outline.length;
  const rings = [
    [-2.6, 0.62],
    [-1.5, 0.9],
    [-0.5, 1.0],
    [0.0, 1.0],
    [0.35, 1.0],
    [1.6, 1.0],
  ];
  // upper cap: same reach as the old sphere proxy (centre y 1.6, half-height 5.22)
  for (let i = 1; i <= 5; i++) {
    const t = i / 6;
    rings.push([1.6 + 5.22 * t, Math.sqrt(1 - t * t)]);
  }
  const pos = [];
  for (const [y, k] of rings) {
    for (let i = 0; i < N; i++) pos.push(outline[i].x * k, y, outline[i].z * k);
  }
  const bottom = N * rings.length;
  pos.push(0, -3.6, 0);
  const top = bottom + 1;
  pos.push(0, 1.6 + 5.22, 0);
  const idx = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < N; i++) {
      const a = r * N + i;
      const b = r * N + ((i + 1) % N);
      const c = a + N;
      const d = b + N;
      idx.push(a, b, d, a, d, c);
    }
  }
  const last = (rings.length - 1) * N;
  for (let i = 0; i < N; i++) {
    idx.push(bottom, (i + 1) % N, i);
    idx.push(top, last + i, last + ((i + 1) % N));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

function roadZ(x, seed) {
  return 0.1 + 0.34 * Math.sin(x * 0.55 + seed * 0.7) + 0.06 * Math.sin(x * 1.3 + seed);
}

function addRibbonGeometry(x0, x1, halfW, zFunc, y, uMax = 1) {
  const segs = 56;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = x0 + (x1 - x0) * t;
    const z = zFunc(x);
    pos.push(x, y, z + halfW);
    pos.push(x, y, z - halfW);
    uv.push(0, t * 4.4);
    uv.push(uMax, t * 4.4);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function addWindow(ctx, faceM, x, y, scale, lit, shutters = true) {
  const { batch, trimMat, glassDarkMat, windowLitMat, shutterMat } = ctx;
  const P = (lx, ly, lz, sx, sy, sz) => mul(faceM, mat(x + lx, y + ly, lz, 0, 0, 0, sx, sy, sz));
  batch.add(UNIT_BOX, trimMat, P(0, 0, 0.005, 0.5 * scale, 0.58 * scale, 0.05));
  batch.add(UNIT_BOX, lit ? windowLitMat : glassDarkMat, P(0, 0, 0.025, 0.35 * scale, 0.43 * scale, 0.06));
  batch.add(UNIT_BOX, trimMat, P(0, 0, 0.045, 0.045 * scale, 0.43 * scale, 0.055));
  batch.add(UNIT_BOX, trimMat, P(0, 0.02, 0.045, 0.35 * scale, 0.04 * scale, 0.055));
  batch.add(UNIT_BOX, trimMat, P(0, -0.32 * scale, 0.06, 0.58 * scale, 0.055, 0.11));
  if (shutters) {
    batch.add(UNIT_BOX, shutterMat, P(-0.32 * scale, 0, 0.02, 0.11 * scale, 0.52 * scale, 0.045));
    batch.add(UNIT_BOX, shutterMat, P(0.32 * scale, 0, 0.02, 0.11 * scale, 0.52 * scale, 0.045));
  }
}

function addHouse(ctx, baseM, cfg) {
  const { batch, mats, random } = ctx;
  const { w, d, h, roofH, ridge, wallMat, roofMat, doorMat, lit } = cfg;
  const B = (material, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) =>
    batch.add(UNIT_BOX, material, mul(baseM, mat(x, y, z, rx, ry, rz, sx, sy, sz)));
  const base = 0.18;
  const Htop = base + h;

  // foundation + clapboard walls
  B(mats.concrete, 0, 0.085, 0, w + 0.14, 0.17, d + 0.14);
  B(wallMat, 0, base + h / 2, 0, w, h, d);

  // corner trim boards
  B(mats.trim, -w / 2 + 0.035, base + h / 2, d / 2 + 0.012, 0.085, h, 0.045);
  B(mats.trim, w / 2 - 0.035, base + h / 2, d / 2 + 0.012, 0.085, h, 0.045);

  // gable attic + roof slabs, canonical ridge runs along Z
  const RM = ridge === "x" ? mul(baseM, mat(0, 0, 0, 0, Math.PI / 2, 0)) : baseM;
  const span = ridge === "x" ? d : w;
  const len = ridge === "x" ? w : d;
  const shape = new THREE.Shape();
  shape.moveTo(-span / 2, 0);
  shape.lineTo(span / 2, 0);
  shape.lineTo(0, roofH);
  shape.closePath();
  const attic = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false, steps: 1, curveSegments: 1 });
  attic.translate(0, 0, -len / 2);
  batch.add(attic, wallMat, mul(RM, mat(0, Htop, 0)));
  // gable trim lines
  const slope = Math.atan2(roofH, span / 2);
  const over = 0.17;
  const dx = Math.cos(slope);
  const dy = Math.sin(slope);
  const slopeLen = Math.hypot(span / 2, roofH) + over;
  const cx = (span / 2 + over * dx) / 2;
  const cy = Htop + roofH - (roofH + over * dy) / 2 + 0.035;
  batch.add(UNIT_BOX, roofMat, mul(RM, mat(cx, cy, 0, 0, 0, -slope, slopeLen + 0.04, 0.085, len + 0.3)));
  batch.add(UNIT_BOX, roofMat, mul(RM, mat(-cx, cy, 0, 0, 0, slope, slopeLen + 0.04, 0.085, len + 0.3)));
  // barge boards / fascia
  batch.add(UNIT_BOX, mats.trim, mul(RM, mat(cx, cy - 0.065, 0, 0, 0, -slope, slopeLen, 0.045, len + 0.31)));
  batch.add(UNIT_BOX, mats.trim, mul(RM, mat(-cx, cy - 0.065, 0, 0, 0, slope, slopeLen, 0.045, len + 0.31)));
  batch.add(UNIT_BOX, roofMat, mul(RM, mat(0, Htop + roofH + 0.06, 0, 0, 0, 0, 0.15, 0.085, len + 0.34)));

  // chimney
  const chX = w * rr(random, 0.2, 0.32);
  const chZ = -d * rr(random, 0.1, 0.25);
  const chTop = Htop + roofH * 0.72 + 0.32;
  B(mats.brick, chX, chTop / 2, chZ, 0.3, chTop, 0.3);
  B(mats.concrete, chX, chTop + 0.035, chZ, 0.4, 0.075, 0.4);
  B(mats.iron, chX, chTop + 0.23, chZ, 0.15, 0.32, 0.15);

  // front facade
  const fz = d / 2 + 0.018;
  const front = mul(baseM, mat(0, 0, fz));
  const winY = base + h * 0.56;
  const winXs = w >= 2.05 ? [-w * 0.31, w * 0.31] : [-w * 0.28];
  winXs.forEach((wx, i) => addWindow(ctx, front, wx, winY, 0.9, lit > i, true));

  // front door + porch
  const doorX = 0;
  B(mats.trim, doorX, base + 0.42, fz + 0.015, 0.52, 0.86, 0.06);
  batch.add(UNIT_BOX, doorMat, mul(baseM, mat(doorX, base + 0.41, fz + 0.04, 0, 0, 0, 0.4, 0.76, 0.065)));
  batch.add(UNIT_SPHERE_LO, mats.brass, mul(baseM, mat(doorX + 0.13, base + 0.4, fz + 0.085, 0, 0, 0, 0.03, 0.03, 0.03)));
  B(mats.trim, doorX, 1.0, fz + 0.02, 0.62, 0.075, 0.08);
  // porch slab + posts + little roof
  B(mats.concrete, doorX, 0.14, d / 2 + 0.3, 1.35, 0.12, 0.62);
  B(mats.concrete, doorX, 0.07, d / 2 + 0.7, 1.0, 0.1, 0.28);
  B(mats.trim, doorX - 0.52, 0.66, d / 2 + 0.52, 0.07, 1.05, 0.07);
  B(mats.trim, doorX + 0.52, 0.66, d / 2 + 0.52, 0.07, 1.05, 0.07);
  B(roofMat, doorX, 1.22, d / 2 + 0.32, 1.5, 0.075, 0.72, -0.08, 0, 0);
  // porch rail
  B(mats.trim, doorX - 0.52, 0.5, d / 2 + 0.32, 0.05, 0.05, 0.46);
  B(mats.trim, doorX + 0.52, 0.5, d / 2 + 0.32, 0.05, 0.05, 0.46);

  // gable attic window if the gable faces the road
  if (ridge === "z") {
    const ay = Htop + roofH * 0.4;
    B(mats.trim, 0, ay, fz + 0.02, 0.34, 0.4, 0.05);
    B(lit >= 0 ? ctx.windowLitMat : ctx.glassDarkMat, 0, ay, fz + 0.04, 0.22, 0.28, 0.06);
  }

  // side windows
  const sideYs = [winY];
  if (h > 1.35) sideYs.push(winY - 0.0);
  const sideRight = mul(baseM, mat(w / 2 + 0.018, 0, 0, 0, Math.PI / 2, 0));
  const sideLeft = mul(baseM, mat(-w / 2 - 0.018, 0, 0, 0, -Math.PI / 2, 0));
  addWindow(ctx, sideRight, -d * 0.2, winY, 0.82, lit > 0, false);
  addWindow(ctx, sideRight, d * 0.2, winY, 0.82, false, false);
  addWindow(ctx, sideLeft, -d * 0.2, winY, 0.82, false, false);
  addWindow(ctx, sideLeft, d * 0.2, winY, 0.82, lit > 1, false);

  // back-wall air conditioner resting on the ground
  B(mats.concrete, -0.28 * w, 0.16, -d / 2 - 0.2, 0.34, 0.32, 0.32);
  batch.add(cylinderGeo(1, 1, 10), mats.iron, mul(baseM, mat(-0.28 * w, 0.18, -d / 2 - 0.38, Math.PI / 2, 0, 0, 0.11, 0.035, 0.11)));

  // flower box under left front window
  const fbX = winXs[0];
  B(mats.wood, fbX, winY - 0.42, fz + 0.14, 0.62, 0.14, 0.2);
  const flowerCols = [mats.flowerA, mats.flowerB, mats.leafA];
  for (let i = 0; i < 5; i++) {
    batch.add(UNIT_SPHERE_LO, flowerCols[i % 3], mul(baseM, mat(fbX - 0.23 + i * 0.115, winY - 0.32 + (i % 2) * 0.04, fz + 0.15, 0, 0, 0, 0.075, 0.065, 0.075)));
  }
}

function addPerson(ctx, x, z, rot, shirtMat, hat = true, y = 0.02, pose = 0) {
  const { batch, mats } = ctx;
  const M = mat(x, y, z, 0, rot, 0);
  const P = (material, lx, ly, lz, sx, sy, sz, rx = 0, ry = 0, rz = 0) =>
    batch.add(UNIT_BOX, material, mul(M, mat(lx, ly, lz, rx, ry, rz, sx, sy, sz)));
  const skin = randSkin[ctx.random() > 0.5 ? 0 : 1];
  P(mats.pants, -0.065, 0.18, 0, 0.085, 0.34, 0.11, pose === 1 ? 0.16 : 0, 0, 0);
  P(mats.pants, 0.065, 0.18, 0, 0.085, 0.34, 0.11, pose === 1 ? -0.16 : 0, 0, 0);
  P(shirtMat, 0, 0.53, 0, 0.27, 0.37, 0.17);
  P(mats.belt, 0, 0.36, 0, 0.285, 0.055, 0.185);
  P(shirtMat, -0.17, 0.54, 0.02, 0.075, 0.31, 0.085, 0, 0, -0.14);
  P(shirtMat, 0.17, 0.54, 0.02, 0.075, 0.31, 0.085, 0, 0, 0.14);
  batch.add(UNIT_SPHERE_LO, skin.material, mul(M, mat(0, 0.81, 0, 0, 0, 0, 0.105, 0.115, 0.105)));
  if (hat) {
    batch.add(UNIT_SPHERE_LO, mats.hat, mul(M, mat(0, 0.895, 0, 0, 0, 0, 0.13, 0.075, 0.14)));
    batch.add(cylinderGeo(1, 1, 10), mats.hat, mul(M, mat(0, 0.865, 0.02, 0, 0, 0, 0.155, 0.022, 0.17)));
  } else {
    batch.add(UNIT_SPHERE_LO, mats.hat, mul(M, mat(0, 0.85, -0.01, 0, 0, 0, 0.108, 0.075, 0.108)));
  }
  if (pose === 2) {
    // rifle held across the chest
    P(mats.gunMetal, 0.2, 0.56, 0.14, 0.045, 0.7, 0.05, 0.35, 0, -0.28);
    P(mats.wood, 0.115, 0.4, 0.235, 0.06, 0.24, 0.06, 0.35, 0, -0.28);
  }
}

const randSkin = [
  { material: new THREE.MeshStandardMaterial({ color: 0xd8a786, roughness: 0.85 }) },
  { material: new THREE.MeshStandardMaterial({ color: 0x9a6a4b, roughness: 0.85 }) },
];

function addTree(ctx, x, z, size = 1) {
  const { batch, mats, random, seed } = ctx;
  const h = rr(random, 0.9, 1.25) * size;
  const lean = rr(random, -0.09, 0.09);
  batch.add(cylinderGeo(0.65, 1, 8), mats.bark, mat(x, h / 2, z, lean, 0, lean * 0.5, 0.17 * size, h, 0.17 * size));
  const blobs = 5;
  for (let i = 0; i < blobs; i++) {
    const a = (i / blobs) * Math.PI * 2 + random() * 1.2;
    const d = i === 0 ? 0 : rr(random, 0.25, 0.52) * size;
    const r = (i === 0 ? rr(random, 0.62, 0.78) : rr(random, 0.42, 0.62)) * size;
    const leafMat = i % 3 === 0 ? mats.leafA : i % 3 === 1 ? mats.leafB : mats.leafC;
    const cy = h + (i === 0 ? 0.55 : rr(random, 0.25, 0.68)) * size;
    batch.add(UNIT_ICO, leafMat, mat(x + Math.cos(a) * d, cy, z + Math.sin(a) * d, random() * 2, random() * 3, 0, r, r * rr(random, 0.8, 1.0), r));
  }
}

function addCannon(ctx, cfg) {
  const { islandRoot, mats, rigMats, seed } = ctx;
  const { x, z, yaw, scale = 1, index = 0, accentMat, mirror = 1 } = cfg;
  const g = new THREE.Group();
  g.position.set(x, 0.02, z);
  g.rotation.y = yaw;
  g.scale.setScalar(scale);
  islandRoot.add(g);

  const pivot = new THREE.Group();
  g.add(pivot);

  // carriage batch: wood cheeks + trail + wheels
  const cb = new Batcher();
  const wheelZ = 0.0;
  const woodCheek = (sx, sy, sz, px, py, pz, rx = 0) => cb.add(UNIT_BOX, mats.gunWood, mat(px, py, pz, rx, 0, 0, sx, sy, sz));
  woodCheek(0.36, 0.26, 0.72, 0, 0.42, -0.06);
  woodCheek(0.22, 0.16, 1.25, 0, 0.25, -0.62, -0.16);
  woodCheek(0.14, 0.1, 0.45, 0.27, 0.36, 0.22);
  woodCheek(0.14, 0.1, 0.45, -0.27, 0.36, 0.22);
  // wheel spokes + hubs
  for (const side of [-1, 1]) {
    const wx = side * 0.34;
    for (let i = 0; i < 4; i++) {
      cb.add(UNIT_BOX, mats.gunWood, mat(wx, 0.3, 0.0, (i * Math.PI) / 4, 0, 0, 0.065, 0.56, 0.065));
    }
    cb.add(cylinderGeo(1, 1, 12), mats.iron, mat(wx + side * 0.025, 0.3, 0.0, 0, 0, Math.PI / 2, 0.095, 0.08, 0.095));
    // iron tyre
    const tyre = new THREE.TorusGeometry(0.296, 0.03, 6, 20);
    cb.add(tyre, mats.ironDark, mat(wx, 0.3, 0.0, 0, Math.PI / 2, 0));
  }
  // iron axle + braces
  cb.add(cylinderGeo(1, 1, 10), mats.ironDark, mat(0, 0.3, 0, 0, 0, Math.PI / 2, 0.045, 0.82, 0.045));
  cb.add(UNIT_BOX, mats.ironDark, mat(0, 0.54, -0.05, 0, 0, 0, 0.62, 0.055, 0.1));
  cb.build(pivot, { castShadow: true });

  const elev = new THREE.Group();
  elev.position.set(0, 0.44, 0.02);
  elev.rotation.x = -0.08;
  pivot.add(elev);

  const barrelGroup = new THREE.Group();
  elev.add(barrelGroup);
  const bb = new Batcher();
  const barrelGeo = cylinderGeo(0.07, 0.12, 14);
  bb.add(barrelGeo, mats.barrel, mat(0, 0, 0.26, Math.PI / 2, 0, 0, 1, 1.18, 1));
  bb.add(cylinderGeo(1, 1, 14), mats.barrelBand, mat(0, 0, 0.76, Math.PI / 2, 0, 0, 0.102, 0.07, 0.102));
  bb.add(cylinderGeo(1, 1, 14), mats.barrelBand, mat(0, 0, 0.5, Math.PI / 2, 0, 0, 0.112, 0.06, 0.112));
  bb.add(cylinderGeo(1, 1, 14), mats.barrelBand, mat(0, 0, -0.22, Math.PI / 2, 0, 0, 0.135, 0.08, 0.135));
  bb.add(cylinderGeo(1, 1, 14), mats.ironDark, mat(0, 0, 0.86, Math.PI / 2, 0, 0, 0.118, 0.08, 0.118));
  // trunnion
  bb.add(cylinderGeo(1, 1, 10), mats.ironDark, mat(0, 0, 0.0, 0, 0, Math.PI / 2, 0.075, 0.43, 0.075));
  // cascabel knob
  bb.add(UNIT_SPHERE_LO, mats.barrelBand, mat(0, 0, -0.36, 0, 0, 0, 0.12, 0.12, 0.12));
  const barrel = new THREE.Mesh();
  bb.build(barrelGroup, { castShadow: true });
  // add small accent collar for identity
  if (accentMat) {
    barrelGroup.add(new THREE.Mesh(cylinderGeo(1, 1, 14), accentMat));
    const collar = barrelGroup.children[barrelGroup.children.length - 1];
    collar.rotation.x = Math.PI / 2;
    collar.scale.set(0.122, 0.08, 0.122);
    collar.position.set(0, 0, 0.66);
  }
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0, 0.92);
  barrelGroup.add(muzzle);

  // sandbags and ammo around the emplacement (static, in islandRoot)
  const base = mat(x, 0.02, z, 0, yaw, 0);
  const sandMat = new Batcher();
  for (let layer = 0; layer < 2; layer++) {
    const count = layer === 0 ? 5 : 4;
    const rad = 0.72 + layer * 0.06;
    const half = layer === 0 ? 0.56 : 0.42;
    const ex = layer === 0 ? 0.34 : 0.31;
    const ez = layer === 0 ? 0.21 : 0.18;
    for (let i = 0; i < count; i++) {
      const a = (i - (count - 1) / 2) * ((2 * half) / (count - 1));
      const bx = Math.sin(a) * rad * mirror;
      const bz = 0.12 + Math.cos(a) * rad;
      const by = 0.14 + layer * 0.22;
      sandMat.add(UNIT_SPHERE_LO, mats.sandbag, mul(base, mat(bx, by, bz, 0, -a * mirror, 0, ex, 0.15, ez)));
      sandMat.add(UNIT_SPHERE_LO, mats.sandbag, mul(base, mat(bx, by + 0.055, bz, 0, -a * mirror, 0, ex * 0.92, 0.125, ez * 0.88)));
    }
  }
  // ammo crate + cannonball pile
  sandMat.add(UNIT_BOX, mats.crate, mul(base, mat(-0.74 * mirror, 0.19, 0.42, 0, 0.3 * mirror, 0, 0.4, 0.34, 0.34)));
  for (let i = 0; i < 5; i++) {
    const row = i < 3 ? 0 : 1;
    const px = 0.72 + (i - row * 2.5 - 1) * 0.11;
    sandMat.add(UNIT_SPHERE_LO, mats.ironDark, mul(base, mat(px * mirror, 0.115 + row * 0.16, 0.46, 0, 0, 0, 0.095, 0.095, 0.095)));
  }
  sandMat.build(islandRoot, { castShadow: true, receiveShadow: true });

  return { group: g, pivot, elev, barrelGroup, muzzle, baseYaw: yaw, recoil: 0, cooldown: 0, index };
}

function buildTopPlateau(ctx) {
  const { islandRoot, seed, batch, assets } = ctx;
  const N = 72;
  const outline = makeOutline(seed);

  // top surface
  const shape = new THREE.Shape();
  outline.forEach((p, i) => {
    if (i === 0) shape.moveTo(p.x, -p.z);
    else shape.lineTo(p.x, -p.z);
  });
  shape.closePath();
  const topGeo = new THREE.ShapeGeometry(shape, 24);
  topGeo.rotateX(-Math.PI / 2);
  planeUV(topGeo, ISLAND.RX * 1.1, ISLAND.RZ * 1.1);
  // planeUV was written for pre-rotation; recompute from XZ
  {
    const pos = topGeo.attributes.position;
    const uv = topGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + ISLAND.RX * 1.1) / (ISLAND.RX * 2.2), (pos.getZ(i) + ISLAND.RZ * 1.1) / (ISLAND.RZ * 2.2));
    }
    uv.needsUpdate = true;
  }
  const grassTex = createGrassTexture(seed, 8);
  const topMat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.98, metalness: 0 });
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.receiveShadow = true;
  topMesh.castShadow = false;
  islandRoot.add(topMesh);

  // road, curbs and sidewalks
  const zFunc = (x) => roadZ(x, seed);
  const asphaltMat = new THREE.MeshStandardMaterial({ map: assets.asphalt, roughness: 0.94, metalness: 0.02 });
  const road = new THREE.Mesh(addRibbonGeometry(-5.35, 5.35, 0.6, zFunc, 0.024, 1), asphaltMat);
  road.receiveShadow = true;
  islandRoot.add(road);

  const walkMat = new THREE.MeshStandardMaterial({ map: assets.concrete, color: 0xc6bfb0, roughness: 0.95 });
  const walkA = new THREE.Mesh(addRibbonGeometry(-5.2, 5.2, 0.11, (x) => zFunc(x) + 0.74, 0.028, 1), walkMat);
  const walkB = new THREE.Mesh(addRibbonGeometry(-5.2, 5.2, 0.11, (x) => zFunc(x) - 0.74, 0.028, 1), walkMat);
  walkA.receiveShadow = true;
  walkB.receiveShadow = true;
  islandRoot.add(walkA, walkB);
  // curb strips
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x8d877b, roughness: 0.95 });
  for (const side of [-1, 1]) {
    const curb = new THREE.Mesh(addRibbonGeometry(-5.23, 5.23, 0.04, (x) => zFunc(x) + side * 0.63, 0.042, 1), curbMat);
    curb.receiveShadow = true;
    islandRoot.add(curb);
  }

  // driveways to a couple of houses
  const driveMat = new THREE.MeshStandardMaterial({ map: assets.concrete, color: 0xb1aa9b, roughness: 0.96 });
  const drive = (x, z, w, d) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), driveMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.031, z);
    m.receiveShadow = true;
    islandRoot.add(m);
  };
  drive(-3.3, -1.25, 0.72, 0.85);
  drive(2.25, 1.28, 0.7, 0.82);

  // rock underside
  const rockGeo = buildRockGeometry(outline, seed);
  const rockMat = new THREE.MeshStandardMaterial({ map: assets.rock, vertexColors: true, roughness: 1, metalness: 0, flatShading: true });
  const rock = new THREE.Mesh(rockGeo, rockMat);
  rock.castShadow = true;
  rock.receiveShadow = true;
  islandRoot.add(rock);

  // rock outcrops and chunks (batched separately, no vertex colors)
  const rockChunkMat = new THREE.MeshStandardMaterial({ map: assets.rock, color: 0xc8b2a0, roughness: 1, flatShading: true });
  const rb = new Batcher();
  const random = rng(seed * 19 + 3);
  for (let i = 0; i < 20; i++) {
    const a = random() * Math.PI * 2;
    const t = rr(random, 0.08, 0.72);
    const prof = Math.pow(1 - t, 0.58) * (1.025 - 0.12 * t);
    const r = ISLAND.RX * prof * rr(random, 1.0, 1.08);
    const x = r * Math.cos(a);
    const z = ISLAND.RZ * prof * rr(random, 1.0, 1.08) * Math.sin(a);
    const y = -ISLAND.DEPTH * t + rr(random, -0.2, 0.25);
    const s = rr(random, 0.38, 0.82) * (1 - t * 0.25);
    rb.add(UNIT_DODECA, rockChunkMat, mat(x, y, z, random() * 3, random() * 3, random() * 3, s, s * rr(random, 0.7, 1.1), s * rr(random, 0.8, 1.25)));
  }
  // hanging boulders
  for (let i = 0; i < 6; i++) {
    const a = random() * Math.PI * 2;
    const d = rr(random, 0.35, 2.3);
    rb.add(UNIT_DODECA, rockChunkMat, mat(Math.cos(a) * d, -ISLAND.DEPTH * rr(random, 0.72, 0.98), Math.sin(a) * d * 0.8, random() * 3, random() * 3, random() * 3, rr(random, 0.24, 0.5)));
  }
  rb.build(islandRoot, { castShadow: true, receiveShadow: true });

  // roots and hanging cables under the island
  const rootBatch = new Batcher();
  const rootMat = new THREE.MeshStandardMaterial({ color: 0x3b2c21, roughness: 1 });
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x241f1c, roughness: 0.82 });
  for (let i = 0; i < 26; i++) {
    const a = random() * Math.PI * 2;
    const t = rr(random, 0.3, 0.8);
    const prof = Math.pow(1 - t, 0.58) * (1.025 - 0.12 * t);
    const sx = ISLAND.RX * prof * 0.9 * Math.cos(a);
    const sz = ISLAND.RZ * prof * 0.9 * Math.sin(a);
    const sy = -ISLAND.DEPTH * t + 0.1;
    const len = rr(random, 1.0, 2.8) * (1 - t * 0.35);
    const drift = rr(random, -0.4, 0.4);
    const pts = [
      new THREE.Vector3(sx, sy, sz),
      new THREE.Vector3(sx + drift, sy - len * 0.35, sz + rr(random, -0.35, 0.35)),
      new THREE.Vector3(sx + drift * 1.8 + rr(random, -0.2, 0.2), sy - len * 0.7, sz + rr(random, -0.3, 0.3)),
      new THREE.Vector3(sx + drift * 2.2 + rr(random, -0.4, 0.4), sy - len, sz + rr(random, -0.45, 0.45)),
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const rad = rr(random, 0.024, 0.052);
    const tube = new THREE.TubeGeometry(curve, 9, rad, 4, false);
    tube.userData.gfxCableRadius = rad;
    rootBatch.addRaw(tube, random() > 0.25 ? rootMat : cableMat);
  }
  // thick anchor chains / cables dangling from the plate
  for (let i = 0; i < 5; i++) {
    const a = rr(random, 0, Math.PI * 2);
    const t = rr(random, 0.15, 0.4);
    const prof = Math.pow(1 - t, 0.58);
    const sx = ISLAND.RX * prof * 1.01 * Math.cos(a);
    const sz = ISLAND.RZ * prof * 1.01 * Math.sin(a);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx, -ISLAND.DEPTH * t, sz),
      new THREE.Vector3(sx * 0.9, -ISLAND.DEPTH * t - 0.8, sz * 0.9),
      new THREE.Vector3(sx * 0.6 + 0.2, -ISLAND.DEPTH * (t + 0.35), sz * 0.7),
      new THREE.Vector3(sx * 0.45, -ISLAND.DEPTH * (t + 0.5), sz * 0.55),
    ]);
    const tube = new THREE.TubeGeometry(curve, 12, 0.038, 5, false);
    tube.userData.gfxCableRadius = 0.038;
    rootBatch.addRaw(tube, cableMat);
  }
  rootBatch.build(islandRoot, { castShadow: true, receiveShadow: false });

  // exposed pipes poking out of the rock
  for (let i = 0; i < 7; i++) {
    const a = random() * Math.PI * 2;
    const t = rr(random, 0.16, 0.46);
    const prof = Math.pow(1 - t, 0.58) * (1.025 - 0.12 * t);
    const px = ISLAND.RX * prof * 0.98 * Math.cos(a);
    const pz = ISLAND.RZ * prof * 0.98 * Math.sin(a);
    const py = -ISLAND.DEPTH * t;
    const dir = new THREE.Vector3(Math.cos(a), -rr(random, 0.2, 0.8), Math.sin(a)).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const pMat = random() > 0.4 ? ctx.mats.pipe : ctx.mats.ironDark;
    const len = rr(random, 0.5, 1.0);
    rootBatch.add(cylinderGeo(0.72, 1, 9), pMat, new THREE.Matrix4().compose(new THREE.Vector3(px + dir.x * len * 0.25, py + dir.y * len * 0.25, pz + dir.z * len * 0.25), q, new THREE.Vector3(0.13, len, 0.13)));
    // elbow flange at rock mouth
    rootBatch.add(cylinderGeo(1, 1, 10), ctx.mats.ironDark, mat(px, py, pz, 0, 0, 0, 0.2, 0.09, 0.2));
  }
  rootBatch.build(islandRoot, { castShadow: true, receiveShadow: false });
}

function buildRockGeometry(outline, seed) {
  const segs = outline.length;
  const rings = 22;
  const D = ISLAND.DEPTH;
  const random = rng(seed * 97 + 5);
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const tipX = 0.35 + Math.sin(seed) * 0.25;
  const tipZ = 0.15;
  const cSoil = new THREE.Color("#9d8c72");
  const cLight = new THREE.Color("#d7c7b6");
  const cBase = new THREE.Color("#b9a28f");
  const cDeep = new THREE.Color("#7e6b60");
  const cMoss = new THREE.Color("#7d8f68");
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    let prof = Math.pow(1 - t, 0.58) * (1.025 - 0.12 * t);
    if (j === 0) prof = 1.03;
    if (j === 1) prof = Math.pow(1 - 1 / rings, 0.58) * (1.025 - 0.12 / rings) * 0.995;
    for (let i = 0; i < segs; i++) {
      const o = outline[i];
      const a = (i / segs) * Math.PI * 2;
      const env = Math.sin(Math.PI * Math.min(1, t * 1.02));
      const radialNoise =
        1 +
        0.065 * Math.sin(a * 5 + t * 7 + seed) * env +
        0.036 * Math.sin(a * 11 - t * 12 + seed * 2.1) * env +
        0.022 * Math.sin(a * 3 + seed * 1.4) +
        0.048 * Math.sin(t * 34 + Math.sin(a * 4 + seed) * 1.1) * Math.sin(Math.PI * t);
      const r = prof * radialNoise;
      let x = o.x * 1.0 * r + tipX * t * t;
      let z = o.z * 1.0 * r + tipZ * t * t;
      let y = -D * (t + 0.028 * Math.sin(a * 3 + seed + t * 22) * env);
      if (j === 0) y = 0.055;
      if (j === rings) {
        x = tipX;
        z = tipZ;
        y = -D * 1.06;
      }
      positions.push(x, y, z);
      uvs.push((i / segs) * 4, t * 2.4);

      // vertex colour: light multiplier with strata + moss near the top lip
      const band = 0.5 + 0.5 * Math.sin(t * 42 + Math.sin(a * 3 + seed) * 1.7);
      const ridge = 0.5 + 0.5 * Math.sin(a * 9 + t * 5 + seed * 2);
      const col = cBase.clone();
      col.lerp(cLight, smoothstep(0.08, 0.4, t) * 0.55 * band);
      col.lerp(cDeep, smoothstep(0.45, 1, t) * 0.6);
      col.multiplyScalar(0.82 + 0.2 * band + 0.08 * ridge + rr(random, -0.04, 0.04));
      if (t < 0.13) {
        col.lerp(cSoil, (1 - t / 0.13) * 0.65);
        if (random() < 0.42) col.lerp(cMoss, rr(random, 0.25, 0.65));
      }
      colors.push(col.r, col.g, col.b);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const i2 = (i + 1) % segs;
      const a = j * segs + i;
      const b = j * segs + i2;
      const c = (j + 1) * segs + i;
      const d = (j + 1) * segs + i2;
      indices.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function createIslandMaterials(assets, look) {
  const seed = look.seed || 1;
  const siding = assets.siding;
  const shingle = assets.shingle;
  const wallCache = new Map();
  const roofCache = new Map();
  const getWall = (hex) => {
    if (!wallCache.has(hex)) wallCache.set(hex, new THREE.MeshStandardMaterial({ map: siding, color: hex, roughness: 0.93 }));
    return wallCache.get(hex);
  };
  const getRoof = (hex) => {
    if (!roofCache.has(hex)) roofCache.set(hex, new THREE.MeshStandardMaterial({ map: shingle, color: hex, roughness: 0.95 }));
    return roofCache.get(hex);
  };
  const roofColors = look.roofs || ["#4d3c35", "#5d4739", "#3e4642"];
  const walls = look.walls || ["#c8bda5", "#aab3a0", "#cabd9f"];
  const doorCols = ["#5f4935", "#37585a", "#7a4034", "#4c5840", "#8c7144"];
  const shirtCols = ["#b8a585", "#6b7f64", "#8f5f47", "#59646b", "#c7b07e", "#7b6955"];
  return {
    getWall,
    getRoof,
    wallList: walls.map((h) => getWall(h)),
    roofList: roofColors.map((h) => getRoof(h)),
    doorList: doorCols.map((c, i) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, map: null })),
    shirtList: shirtCols.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.92 })),
    concrete: new THREE.MeshStandardMaterial({ map: assets.concrete, color: 0xcfc7b8, roughness: 0.95 }),
    trim: new THREE.MeshStandardMaterial({ color: 0xe8e1d3, roughness: 0.86 }),
    glassDark: new THREE.MeshStandardMaterial({ color: 0x34434a, roughness: 0.22, metalness: 0.35 }),
    windowLit: new THREE.MeshStandardMaterial({ color: 0xffdca0, emissive: 0xffa94d, emissiveIntensity: 1.9, roughness: 0.4 }),
    shutter: new THREE.MeshStandardMaterial({ color: 0x4f5d51, roughness: 0.9 }),
    brick: new THREE.MeshStandardMaterial({ map: assets.brick, color: 0xbd9a8a, roughness: 0.96 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x39322f, roughness: 0.58, metalness: 0.62 }),
    ironDark: new THREE.MeshStandardMaterial({ color: 0x272321, roughness: 0.7, metalness: 0.5 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc89d58, roughness: 0.38, metalness: 0.8 }),
    wood: new THREE.MeshStandardMaterial({ map: assets.wood, color: 0xc4a37d, roughness: 0.9 }),
    gunWood: new THREE.MeshStandardMaterial({ map: assets.wood, color: 0xa17f5c, roughness: 0.86 }),
    barrel: new THREE.MeshStandardMaterial({ color: 0x394143, roughness: 0.4, metalness: 0.72 }),
    barrelBand: new THREE.MeshStandardMaterial({ color: 0x5c5348, roughness: 0.42, metalness: 0.7 }),
    pipe: new THREE.MeshStandardMaterial({ color: 0x6f5a49, roughness: 0.6, metalness: 0.45 }),
    sandbag: new THREE.MeshStandardMaterial({ color: 0xb6a27f, roughness: 1 }),
    crate: new THREE.MeshStandardMaterial({ map: assets.wood, color: 0xbaa17c, roughness: 0.95 }),
    bark: new THREE.MeshStandardMaterial({ color: 0x584333, roughness: 1 }),
    leafA: new THREE.MeshStandardMaterial({ color: 0x5d7747, roughness: 0.96, flatShading: true }),
    leafB: new THREE.MeshStandardMaterial({ color: 0x708653, roughness: 0.96, flatShading: true }),
    leafC: new THREE.MeshStandardMaterial({ color: 0x48623f, roughness: 0.96, flatShading: true }),
    flowerA: new THREE.MeshStandardMaterial({ color: 0xe0a05d, roughness: 0.8 }),
    flowerB: new THREE.MeshStandardMaterial({ color: 0xd9cfa8, roughness: 0.8 }),
    pants: new THREE.MeshStandardMaterial({ color: 0x413d35, roughness: 0.95 }),
    belt: new THREE.MeshStandardMaterial({ color: 0x2e2823, roughness: 0.9 }),
    hat: new THREE.MeshStandardMaterial({ color: 0x6d5a45, roughness: 0.95 }),
    gunMetal: new THREE.MeshStandardMaterial({ color: 0x303536, roughness: 0.45, metalness: 0.65 }),
    rope: new THREE.MeshStandardMaterial({ color: 0x2c2621, roughness: 0.85 }),
    cable: new THREE.MeshStandardMaterial({ color: 0x231e1b, roughness: 0.8, metalness: 0.2 }),
    truss: new THREE.MeshStandardMaterial({ color: 0x3b3431, roughness: 0.55, metalness: 0.62 }),
    trussLight: new THREE.MeshStandardMaterial({ color: 0x554b43, roughness: 0.58, metalness: 0.55 }),
    rigWood: new THREE.MeshStandardMaterial({ map: assets.wood, color: 0x86705a, roughness: 0.92 }),
    accent: new THREE.MeshStandardMaterial({ color: look.accent || "#d9a05b", roughness: 0.62, metalness: 0.35 }),
    envelopeStandard: null,
    flagMat: null,
  };
}

function addPicketFence(batch, mats, x0, z0, x1, z1, y = 0.02) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  const yaw = Math.atan2(-dz, dx);
  const step = 0.2;
  const n = Math.max(1, Math.round(len / step));
  const px = x0 + dx / 2;
  const pz = z0 + dz / 2;
  const base = mat(px, y, pz, 0, yaw, 0);
  batch.add(UNIT_BOX, mats.trim, mul(base, mat(0, 0.25, 0, 0, 0, 0, len, 0.075, 0.045)));
  batch.add(UNIT_BOX, mats.trim, mul(base, mat(0, 0.52, 0, 0, 0, 0, len, 0.075, 0.045)));
  for (let i = 0; i <= n; i++) {
    const lx = -len / 2 + (i / n) * len;
    batch.add(UNIT_BOX, mats.trim, mul(base, mat(lx, 0.38, 0, 0, 0, 0, 0.075, 0.68, 0.04)));
    batch.add(UNIT_BOX, mats.trim, mul(base, mat(lx, 0.745, 0, 0, 0, Math.PI / 4, 0.06, 0.06, 0.04)));
  }
}

function addCar(batch, mats, x, z, yaw, color) {
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.25 });
  const M = mat(x, 0.03, z, 0, yaw, 0, 0.92);
  const P = (m, lx, ly, lz, sx, sy, sz, rx = 0, ry = 0, rz = 0) => batch.add(UNIT_BOX, m, mul(M, mat(lx, ly, lz, rx, ry, rz, sx, sy, sz)));
  P(bodyMat, 0, 0.34, 0, 1.32, 0.3, 0.58);
  P(bodyMat, -0.08, 0.61, 0, 0.68, 0.26, 0.5);
  P(bodyMat, 0.48, 0.5, 0, 0.32, 0.14, 0.56);
  P(mats.glassDark, -0.08, 0.61, 0.255, 0.56, 0.18, 0.02);
  P(mats.glassDark, -0.08, 0.61, -0.255, 0.56, 0.18, 0.02);
  P(mats.glassDark, 0.265, 0.61, 0, 0.02, 0.18, 0.44);
  P(mats.trim, 0.52, 0.3, 0.3, 0.06, 0.07, 0.05);
  P(mats.trim, 0.52, 0.3, -0.3, 0.06, 0.07, 0.05);
  P(mats.ironDark, 0, 0.2, 0.37, 0.34, 0.08, 0.05);
  P(mats.ironDark, 0, 0.2, -0.37, 0.34, 0.08, 0.05);
  for (const wx of [-0.4, 0.4]) {
    for (const wz of [-0.3, 0.3]) {
      batch.add(cylinderGeo(1, 1, 12), mats.ironDark, mul(M, mat(wx, 0.2, wz, Math.PI / 2, 0, 0, 0.2, 0.09, 0.2)));
      batch.add(cylinderGeo(1, 1, 10), mats.trim, mul(M, mat(wx, 0.2, wz + Math.sign(wz) * 0.05, Math.PI / 2, 0, 0, 0.11, 0.02, 0.11)));
    }
  }
  // rusty tailgate and roof rack
  P(mats.iron, -0.355, 0.46, 0, 0.28, 0.05, 0.54);
  P(mats.gunWood, -0.5, 0.42, 0, 0.28, 0.07, 0.55);
}

function addSwingSet(ctx) {
  const { batch, islandRoot, mats, random } = ctx;
  const cx = -0.03;
  const cz = 2.86;
  const topY = 1.58;
  const half = 0.7;
  const legMat = mats.iron;
  const leg = (x0, z0, x1, z1) => {
    addBeam(batch, new THREE.Vector3(x0, 0.04, z0), new THREE.Vector3(x1, topY, z1), 0.065, mats.trim);
  };
  // A-frame ends
  leg(cx - half, cz - 0.3, cx - half, cz);
  leg(cx - half, cz + 0.3, cx - half, cz);
  leg(cx + half, cz - 0.3, cx + half, cz);
  leg(cx + half, cz + 0.3, cx + half, cz);
  batch.add(cylinderGeo(1, 1, 9), legMat, mat(cx, topY, cz, 0, 0, Math.PI / 2, 0.055, half * 2 + 0.2, 0.055));
  const swings = [];
  for (const sx of [-0.3, 0.3]) {
    const pivot = new THREE.Group();
    pivot.position.set(cx + sx, topY - 0.03, cz);
    islandRoot.add(pivot);
    const ropeMat = mats.rope;
    const r1 = new THREE.Mesh(UNIT_BOX, ropeMat);
    r1.scale.set(0.022, 1.08, 0.022);
    r1.position.set(-0.21, -0.54, 0);
    const r2 = r1.clone();
    r2.position.x = 0.21;
    const seat = new THREE.Mesh(UNIT_BOX, mats.rigWood);
    seat.scale.set(0.52, 0.06, 0.22);
    seat.position.set(0, -1.09, 0);
    const seatFront = new THREE.Mesh(UNIT_BOX, mats.accent);
    seatFront.scale.set(0.5, 0.075, 0.03);
    seatFront.position.set(0, -1.08, 0.105);
    pivot.add(r1, r2, seat, seatFront);
    [r1, r2, seat, seatFront].forEach((m) => {
      m.castShadow = true;
    });
    swings.push({ pivot, phase: sx * 4.2 + random() * 0.8 });
  }
  return swings;
}

function addFlag(ctx, { x, z, poleH, w, h, yaw, texture, phase }) {
  const { batch, mats, islandRoot, root } = ctx;
  batch.add(cylinderGeo(0.75, 1, 8), mats.ironDark, mat(x, 0.02 + poleH / 2, z, 0, 0, 0, 0.062, poleH, 0.062));
  batch.add(UNIT_SPHERE, mats.brass, mat(x, poleH + 0.07, z, 0, 0, 0, 0.085, 0.085, 0.085));
  const geo = new THREE.PlaneGeometry(w, h, 10, 4);
  geo.translate(w / 2, 0, 0);
  const material = new THREE.MeshStandardMaterial({ map: texture, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.position.y = -h / 2 - 0.06;
  const group = new THREE.Group();
  group.position.set(x, poleH, z);
  group.rotation.y = yaw;
  group.add(mesh);
  islandRoot.add(group);
  const pos = geo.attributes.position;
  const rest = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    rest[i * 3] = pos.getX(i);
    rest[i * 3 + 1] = pos.getY(i);
    rest[i * 3 + 2] = pos.getZ(i);
  }
  return { group, mesh, material, rest, w, h, phase, wind: 1 };
}

export function createFloatingNeighborhood(opts) {
  const { look, scale = 1, detail = "full" } = opts;
  const seed = opts.seed ?? look.seed ?? 1;
  const full = detail === "full";
  const assets = opts.assets;
  const root = new THREE.Group();
  root.name = `neighborhood-${look.id || "home"}`;
  root.scale.setScalar(scale);
  const body = new THREE.Group();
  root.add(body);
  const islandHolder = new THREE.Group();
  body.add(islandHolder);
  const islandRoot = new THREE.Group();
  islandHolder.add(islandRoot);
  const rigGroup = new THREE.Group();
  body.add(rigGroup);

  const mats = createIslandMaterials(assets, { ...look, seed });
  const random = rng(seed * 131 + 17);
  const batch = new Batcher();
  const flagTex = opts.flagTexture || createFlagTexture(look.flagAccent || look.accent, look.flagField || "#3a4644", true, seed, 8);
  const ctx = {
    root,
    body,
    islandRoot,
    islandHolder,
    rigGroup,
    assets,
    mats,
    batch,
    seed,
    random,
    look,
    trimMat: mats.trim,
    glassDarkMat: mats.glassDark,
    windowLitMat: mats.windowLit,
    shutterMat: mats.shutter,
  };

  // plateau, road and rock
  buildTopPlateau(ctx);

  // houses
  const houses = [
    { x: -3.0, z: -2.2, w: 2.06, d: 1.6, h: 1.3, roofH: 0.62, ridge: "z", rot: 0.02, wall: 0, roof: 1, door: 0, lit: 2 },
    { x: 0.1, z: -2.42, w: 2.36, d: 1.7, h: 1.42, roofH: 0.7, ridge: "x", rot: -0.03, wall: 1, roof: 0, door: 1, lit: 2 },
    { x: 3.06, z: -2.1, w: 2.06, d: 1.6, h: 1.28, roofH: 0.58, ridge: "x", rot: 0.05, wall: 2, roof: 2, door: 2, lit: 1 },
    { x: -2.28, z: 2.1, w: 2.3, d: 1.66, h: 1.42, roofH: 0.67, ridge: "z", rot: Math.PI + 0.03, wall: 4, roof: 1, door: 3, lit: 2 },
    { x: 2.1, z: 2.08, w: 2.12, d: 1.58, h: 1.25, roofH: 0.56, ridge: "x", rot: Math.PI - 0.04, wall: 0, roof: 3, door: 4, lit: 1 },
  ];
  houses.forEach((h, i) => {
    addHouse(ctx, mat(h.x, 0.025, h.z, 0, h.rot, 0, 0.98), {
      w: h.w,
      d: h.d,
      h: h.h,
      roofH: h.roofH,
      ridge: h.ridge,
      wallMat: mats.wallList[h.wall % mats.wallList.length],
      roofMat: mats.roofList[h.roof % mats.roofList.length],
      doorMat: mats.doorList[(h.door + i) % mats.doorList.length],
      lit: h.lit,
    });
  });

  // trees and hedges
  addTree(ctx, -4.45, -2.55, 0.84);
  addTree(ctx, 4.65, -2.75, 0.76);
  addTree(ctx, 3.98, 2.85, 0.74);
  addTree(ctx, -1.2, 3.55, 0.78);
  addTree(ctx, 1.1, 3.75, 0.68);
  addTree(ctx, -3.05, -3.53, 0.6);
  const bushSpots = [
    [-4.8, -2.0, 0.26],
    [-1.55, -1.2, 0.22],
    [1.62, -1.3, 0.24],
    [4.5, -1.75, 0.24],
    [-0.55, 2.2, 0.2],
    [0.45, 2.25, 0.2],
    [-0.7, 3.62, 0.2],
  ];
  bushSpots.forEach(([x, z, s], i) => {
    batch.add(UNIT_ICO, i % 2 ? mats.leafB : mats.leafC, mat(x, 0.02 + s * 0.8, z, random(), random() * 2, 0, s, s * 0.8, s * 1.1));
  });

  // utility poles and sagging wires
  const zFunc = (x) => roadZ(x, seed);
  const poleSpots = [
    { x: -4.35, z: -1.6 },
    { x: -1.45, z: zFunc(-1.45) - 1.05 },
    { x: 1.15, z: zFunc(1.15) - 1.05 },
  ];
  const poleTops = [];
  poleSpots.forEach(({ x: px, z: pz }, i) => {
    batch.add(cylinderGeo(0.72, 1, 8), mats.wood, mat(px, 1.38, pz, 0, 0, 0.012 * (i - 1), 0.11, 2.7, 0.11));
    batch.add(UNIT_BOX, mats.wood, mat(px, 2.42, pz, 0, 0, 0, 1.0, 0.085, 0.095));
    batch.add(UNIT_BOX, mats.wood, mat(px, 2.16, pz, 0, 0, 0, 0.66, 0.07, 0.08));
    for (const off of [-0.4, 0, 0.4]) {
      batch.add(cylinderGeo(1, 1, 8), mats.glassDark, mat(px + off, 2.5, pz, 0, 0, 0, 0.035, 0.09, 0.035));
    }
    batch.add(cylinderGeo(0.9, 0.9, 10), mats.iron, mat(px + 0.18, 2.02, pz + 0.08, 0, 0, 0, 0.12, 0.34, 0.12));
    poleTops.push(new THREE.Vector3(px, 2.47, pz));
  });
  for (let i = 0; i < poleTops.length - 1; i++) {
    for (const off of [-0.4, 0, 0.4]) {
      const a = poleTops[i].clone();
      a.x += off;
      const b = poleTops[i + 1].clone();
      b.x += off;
      addRope(batch, a, b, 0.017, mats.rope, 0.34, 14);
    }
  }
  // service drop to the center house
  addRope(batch, poleTops[1].clone().add(new THREE.Vector3(0, 0, 0.03)), new THREE.Vector3(0.42, 1.74, -1.6), 0.016, mats.rope, 0.14, 10);

  // parked cars along the road
  const slopeAt = (x) => (roadZ(x + 0.1, seed) - roadZ(x - 0.1, seed)) / 0.2;
  addCar(batch, mats, -0.1, zFunc(-0.1) + 0.86, -Math.atan(slopeAt(-0.1)), 0x9a6a48);

  // white picket fences framing the center yard
  addPicketFence(batch, mats, -0.875, 1.52, -0.875, 2.8);
  addPicketFence(batch, mats, 0.8, 1.52, 0.8, 2.8);
  // little side fence by the back-left house
  addPicketFence(batch, mats, -1.525, -2.95, -1.525, -1.55);

  // mailboxes, bins, garden bits
  const propMat = mats.wood;
  for (const [mx, mz] of [[-0.59, 1.77], [0.51, 1.72]]) {
    batch.add(UNIT_BOX, propMat, mat(mx, 0.42, mz, 0, 0, 0, 0.07, 0.8, 0.07));
    batch.add(UNIT_BOX, mats.iron, mat(mx, 0.84, mz, 0, 0.2, 0, 0.3, 0.19, 0.2));
    batch.add(UNIT_BOX, mats.accent, mat(mx + 0.15, 0.88, mz, 0, 0.2, 0, 0.02, 0.12, 0.04));
  }
  for (const [bx, bz] of [[-4.45, -1.55], [5.27, -0.84], [-3.92, 3.05], [3.62, 3.05]]) {
    batch.add(cylinderGeo(1, 0.88, 12), mats.iron, mat(bx, 0.26, bz, 0, 0, 0, 0.19, 0.44, 0.19));
    batch.add(cylinderGeo(1, 1, 12), mats.ironDark, mat(bx, 0.49, bz, 0, 0, 0, 0.21, 0.045, 0.21));
  }
  // fire hydrant
  batch.add(cylinderGeo(0.86, 1, 10), mats.accent, mat(-3.45, 0.18, 3.5, 0, 0, 0, 0.095, 0.36, 0.095));
  batch.add(UNIT_SPHERE, mats.accent, mat(-3.45, 0.39, 3.5, 0, 0, 0, 0.11, 0.09, 0.11));
  batch.add(cylinderGeo(1, 1, 8), mats.accent, mat(-3.45, 0.26, 3.5, 0, 0, Math.PI / 2, 0.055, 0.34, 0.055));

  // the swing set (legs + top bar batched, seats dynamic)
  const swings = addSwingSet(ctx);

  // small radio mast on the center roof
  batch.add(cylinderGeo(0.55, 1, 6), mats.ironDark, mat(0.1, 3.08, -2.42, 0, 0, 0, 0.045, 1.7, 0.045));
  batch.add(UNIT_BOX, mats.ironDark, mat(0.1, 3.55, -2.42, 0, 0.3, 0, 0.5, 0.035, 0.035));

  // flags (poles batched; cloth dynamic)
  const flags = [];
  flags.push(addFlag(ctx, { x: -4.95, z: -2.5, poleH: 3.05, w: 1.08, h: 0.66, yaw: 0.22, texture: flagTex, phase: 0.4 }));
  flags.push(addFlag(ctx, { x: 4.43, z: -1.28, poleH: 2.15, w: 0.68, h: 0.4, yaw: 0.08, texture: flagTex, phase: 2.1 }));

  // crew scattered around yards, porches and guns
  const peopleSpots = [
    [-2.4, 0.15, 0.7, 2],
    [3.5, 1.8, -0.8, 2],
    [-1.32, 0.47, 0.15, 0],
    [1.15, 0.5, 3.1, 1],
    [-0.15, 1.95, 0.5, 2],
    [1.05, 3.2, -0.4, 0],
    [0.4, 3.5, 0.1, 2],
    [0.5, 3.95, 2.8, 1],
    [-1.7, 3.75, 1.3, 0],
    [1.6, 3.7, -1.4, 2],
    [-2.3, -0.3, 0.2, 0],
    [4.95, -1.42, 2.9, 1],
    [-1.95, 0.0, 2.4, 0],
    [-1.7, -0.4, -0.3, 2],
    [-2.4, 3.3, 0.9, 0],
    [2.75, 3.65, 2.1, 0],
  ];
  if (full) {
    peopleSpots.forEach(([x, z, rot, pose], i) => {
      addPerson(ctx, x, z, rot, mats.shirtList[i % mats.shirtList.length], i % 3 !== 1, 0.03, pose);
    });
  } else if (!full && detail === "scenic") {
    peopleSpots.slice(0, 6).forEach(([x, z, rot, pose], i) => {
      addPerson(ctx, x, z, rot, mats.shirtList[i % mats.shirtList.length], true, 0.03, pose);
    });
  }

  // extra crates, barrels and sandbag stacks near the rim
  batch.add(UNIT_BOX, mats.crate, mat(-5.15, 0.22, -1.4, 0, 0.2, 0, 0.5, 0.4, 0.45));
  batch.add(UNIT_BOX, mats.crate, mat(-5.11, 0.52, -1.43, 0, 0.5, 0, 0.36, 0.22, 0.34));
  batch.add(UNIT_BOX, mats.crate, mat(2.45, 0.2, 0.1, 0, 0.1, 0, 0.44, 0.36, 0.42));
  batch.add(cylinderGeo(1, 0.92, 10), mats.pipe, mat(1.85, 0.22, 0.15, 0, 0, 0, 0.16, 0.44, 0.16));

  batch.build(islandRoot, { castShadow: true, receiveShadow: true });

  // cannons
  const cannons = [];
  const cannonSpecs = full
    ? [
        { x: -4.2, z: 1.45, yaw: -0.85, mirror: 1 },
        { x: 4.05, z: 1.35, yaw: 0.8, mirror: -1 },
        { x: -3.8, z: -0.1, yaw: -1.6, mirror: 1 },
        { x: 4.0, z: 0.1, yaw: 1.7, mirror: -1 },
      ]
    : [
        { x: -4.2, z: 1.45, yaw: -0.85, mirror: 1 },
        { x: 4.05, z: 1.35, yaw: 0.8, mirror: -1 },
      ];
  cannonSpecs.forEach((spec, i) => {
    cannons.push(addCannon(ctx, { ...spec, index: i, scale: specScaleForCannon(i), accentMat: mats.accent }));
  });

  // flag material shared across all flags of this island so re-flagging is a one-liner
  const flagMaterial = flags[0].material;
  flags.forEach((f) => {
    f.mesh.material = flagMaterial;
    f.material = flagMaterial;
  });

  // rigging, envelope, truss and cables
  const rig = buildRig(ctx, opts);
  const beacons = rig.beacons;
  const propellers = rig.propellers;

  const api = {
    root,
    body,
    islandHolder,
    islandRoot,
    rigGroup,
    rig,
    mats,
    cannons,
    flags,
    swings,
    propellers,
    beacons,
    anchorPoints: RIG_ANCHORS.slice(0, 9).map(([x, z]) => new THREE.Vector3(x, 0.18, z)),
    anchors: [
      new THREE.Object3D(),
      new THREE.Object3D(),
      new THREE.Object3D(),
    ],
    flagTexture: flagTex,
    look,
    seed,
    scale,
    detail,
    time: 0,
    _worldPos: new THREE.Vector3(),
    update(dt, t, opts2 = {}) {
      api.time = t;
      const boost = opts2.propeller ?? 1;
      for (const f of flags) {
        const pos = f.mesh.geometry.attributes.position;
        const rest = f.rest;
        for (let i = 0; i < pos.count; i++) {
          const bx = rest[i * 3];
          const by = rest[i * 3 + 1];
          const k = bx / f.w;
          const wave = Math.sin(bx * 4.6 - t * 5.6 + f.phase) * 0.115 * k + Math.sin(bx * 2.1 - t * 3.1 + f.phase * 2) * 0.035;
          pos.setZ(i, wave + Math.sin(by * 3.4 - t * 2.2) * 0.02 * k);
          pos.setY(i, by + Math.sin(bx * 3.3 - t * 3.7 + f.phase) * 0.035 * k);
        }
        pos.needsUpdate = true;
        f.mesh.geometry.computeVertexNormals();
      }
      for (const s of swings) {
        s.pivot.rotation.x = Math.sin(t * 1.75 + s.phase) * 0.34 + Math.sin(t * 0.61 + s.phase * 2) * 0.08;
      }
      for (const p of propellers) {
        p.group.rotation.z += dt * p.speed * boost * p.dir;
      }
      for (const b of beacons) {
        const k = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.8 + b.phase), 3);
        b.material.color.setRGB(k, k * 0.28, k * 0.18);
      }
    },
    /** Aim all cannons at a world-space point, or relax them if target is null. */
    aim(worldTarget, dt, active = true) {
      for (const c of cannons) {
        c.recoil = THREE.MathUtils.damp(c.recoil, 0, 9, dt);
        c.barrelGroup.position.z = -c.recoil * 0.2;
        let desiredPivot = 0;
        let desiredElev = 0.06;
        if (worldTarget && active) {
          const localTarget = islandRoot.worldToLocal(worldTarget.clone());
          const dx = localTarget.x - c.group.position.x;
          const dz = localTarget.z - c.group.position.z;
          const dy = localTarget.y - (c.group.position.y + 0.44 * c.group.scale.y);
          desiredPivot = wrapAngle(Math.atan2(dx, dz) - c.baseYaw);
          desiredElev = Math.min(0.85, Math.max(-0.14, Math.atan2(dy, Math.hypot(dx, dz) || 1)));
        }
        c.pivot.rotation.y = dampAngle(c.pivot.rotation.y, desiredPivot, 6, dt);
        c.elev.rotation.x = THREE.MathUtils.damp(c.elev.rotation.x, -desiredElev, 5, dt);
      }
    },
    muzzleWorld(index, target) {
      const c = cannons[index % cannons.length];
      return c.muzzle.getWorldPosition(target || new THREE.Vector3());
    },
    recoil(index) {
      const c = cannons[index % cannons.length];
      if (c) c.recoil = 1;
    },
    setFlagTexture(tex) {
      flagMaterial.map = tex;
      flagMaterial.needsUpdate = true;
    },
    /** Largest cannon recoil index for staggered fire; returns count. */
    cannonCount() {
      return cannons.length;
    },
    setVisible(v) {
      root.visible = v;
    },
  };
  return api;
}

function specScaleForCannon(i) {
  return i < 2 ? 0.84 : 0.86;
}

function buildRig(ctx, opts) {
  const { rigGroup, mats, look, seed, random } = ctx;
  const EY = ISLAND.ENV_Y;
  const EZ = ISLAND.ENV_Z;
  const RX = ISLAND.ENV_RX;
  const RY = ISLAND.ENV_RY;
  const RZ = ISLAND.ENV_RZ;
  const TZ = -0.15;
  const yTop = 5.86;
  const yBot = 5.26;
  const halfX = 3.3;
  const halfZ = 1.05;
  const envTex = createEnvelopeTexture({ ...look, seed }, seed, 8);
  const envMat = new THREE.MeshStandardMaterial({
    map: envTex.map,
    bumpMap: envTex.bump,
    bumpScale: 0.22,
    roughness: 0.93,
    metalness: 0,
  });
  const envGroup = new THREE.Group();
  envGroup.position.set(0, EY, EZ);
  rigGroup.add(envGroup);
  const envGeo = new THREE.SphereGeometry(1, 60, 34);
  envGeo.rotateZ(Math.PI / 2);
  const envMesh = new THREE.Mesh(envGeo, envMat);
  envMesh.scale.set(RX, RY, RZ);
  envMesh.castShadow = true;
  envMesh.receiveShadow = true;
  envGroup.add(envMesh);

  const envHalf = (x) => Math.sqrt(Math.max(0.0001, 1 - (x / RX) * (x / RX)));

  // netting ribs and longitudinal rigging on the envelope
  const netBatch = new Batcher();
  for (const x of [-4.0, -2.1, -0.2, 1.7, 3.6]) {
    const f = envHalf(x) * 1.012;
    const pts = [];
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2;
      pts.push(new THREE.Vector3(x, EY + RY * f * Math.cos(a), EZ + RZ * f * Math.sin(a)));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true, "centripetal");
    const rib = new THREE.TubeGeometry(curve, 48, 0.025, 5, true);
    rib.userData.gfxCableRadius = 0.025;
    netBatch.addRaw(rib, mats.rope);
  }
  for (const ang of [-0.72, 0.52, 2.26, 3.72]) {
    const pts = [];
    for (let i = 0; i <= 28; i++) {
      const x = -RX * 0.985 + (i / 28) * RX * 1.97;
      const f = envHalf(x) * 1.009;
      pts.push(new THREE.Vector3(x, EY + RY * f * Math.cos(ang), EZ + RZ * f * Math.sin(ang)));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
    const rib = new THREE.TubeGeometry(curve, 40, 0.018, 4, false);
    rib.userData.gfxCableRadius = 0.018;
    netBatch.addRaw(rib, mats.rope);
  }
  // nose cone and mooring ring
  netBatch.add(cylinderGeo(0.72, 1, 16), mats.truss, mat(-RX + 0.06, EY, EZ, 0, 0, Math.PI / 2, 0.34, 0.44, 0.34));
  netBatch.add(cylinderGeo(1, 1, 16), mats.ironDark, mat(-RX - 0.12, EY, EZ, 0, 0, Math.PI / 2, 0.2, 0.14, 0.2));
  netBatch.add(cylinderGeo(1, 1, 16), mats.brass, mat(-RX + 0.3, EY, EZ, 0, 0, Math.PI / 2, 0.365, 0.08, 0.365));
  netBatch.build(rigGroup, { castShadow: true, receiveShadow: false });

  // tail fins: four canvas planes
  const finGeoShape = new THREE.Shape();
  finGeoShape.moveTo(4.15, 1.28);
  finGeoShape.lineTo(5.55, 2.92);
  finGeoShape.lineTo(7.58, 2.68);
  finGeoShape.lineTo(7.2, 1.02);
  finGeoShape.lineTo(5.32, 0.92);
  finGeoShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finGeoShape, { depth: 0.085, bevelEnabled: false, steps: 1 });
  finGeo.translate(0, 0, -0.0425);
  const finMat = new THREE.MeshStandardMaterial({ map: opts.finTexture || finTexture(look), side: THREE.DoubleSide, roughness: 0.92 });
  for (let k = 0; k < 4; k++) {
    const fin = new THREE.Mesh(finGeo, finMat);
    fin.position.set(0, EY, EZ);
    fin.rotation.x = (k * Math.PI) / 2;
    fin.castShadow = true;
    rigGroup.add(fin);
  }
  // fin root struts
  const strutBatch = new Batcher();
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    for (const [fx, fy, fxp, fyp] of [[5.3, 1.35, 5.75, 2.42], [6.6, 1.2, 7.15, 2.38], [7.0, 1.12, 7.45, 2.1]]) {
      const y1 = EY + fy * Math.cos(a);
      const z1 = EZ + fy * Math.sin(a);
      const y2 = EY + fyp * Math.cos(a);
      const z2 = EZ + fyp * Math.sin(a);
      addBeam(strutBatch, new THREE.Vector3(fx, y1, z1), new THREE.Vector3(fxp, y2, z2), 0.038, mats.truss);
    }
  }
  strutBatch.build(rigGroup, { castShadow: true, receiveShadow: false });

  /* ---------- iron truss and gondola works ---------- */
  const tb = new Batcher();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const nodes = [-halfX, -2.2, -1.1, 0, 1.1, 2.2, halfX];
  for (const side of [-1, 1]) {
    const z = TZ + side * halfZ;
    addBeam(tb, V(-halfX, yTop, z), V(halfX, yTop, z), 0.115, mats.truss);
    addBeam(tb, V(-halfX, yBot, z), V(halfX, yBot, z), 0.105, mats.truss);
    for (let i = 0; i < nodes.length; i++) {
      addBeam(tb, V(nodes[i], yBot, z), V(nodes[i], yTop, z), 0.068, mats.truss);
      if (i < nodes.length - 1) {
        if (i % 2 === 0) addBeam(tb, V(nodes[i], yBot, z), V(nodes[i + 1], yTop, z), 0.05, mats.trussLight);
        else addBeam(tb, V(nodes[i], yTop, z), V(nodes[i + 1], yBot, z), 0.05, mats.trussLight);
        // secondary shorter braces for a busy lattice
        addBeam(tb, V(nodes[i], i % 2 ? yBot : yTop, z), V((nodes[i] + nodes[i + 1]) / 2, (yBot + yTop) / 2, z), 0.036, mats.trussLight);
        addBeam(tb, V((nodes[i] + nodes[i + 1]) / 2, (yBot + yTop) / 2, z), V(nodes[i + 1], i % 2 ? yTop : yBot, z), 0.036, mats.trussLight);
      }
    }
  }
  for (const x of nodes) {
    addBeam(tb, V(x, yTop, TZ - halfZ), V(x, yTop, TZ + halfZ), 0.075, mats.truss);
    addBeam(tb, V(x, yBot, TZ - halfZ), V(x, yBot, TZ + halfZ), 0.065, mats.truss);
  }
  // end X-braces
  for (const x of [-halfX, halfX]) {
    addBeam(tb, V(x, yBot, TZ - halfZ), V(x, yTop, TZ + halfZ), 0.055, mats.trussLight);
    addBeam(tb, V(x, yTop, TZ - halfZ), V(x, yBot, TZ + halfZ), 0.055, mats.trussLight);
  }
  // catwalk decks
  tb.add(UNIT_BOX, mats.rigWood, mat(0, yBot - 0.085, TZ, 0, 0, 0, 5.8, 0.065, 1.62));
  tb.add(UNIT_BOX, mats.trussLight, mat(0, yTop + 0.03, TZ, 0, 0, 0, 5.5, 0.04, 1.38));
  // deck slats
  for (let i = 0; i < 8; i++) {
    tb.add(UNIT_BOX, mats.ironDark, mat(-2.45 + i * 0.7, yBot - 0.12, TZ, 0, 0, 0, 0.055, 0.04, 1.66));
  }
  // railings along the camera-facing side
  for (let i = 0; i < 8; i++) {
    const x = -3.15 + i * 0.9;
    addBeam(tb, V(x, yTop + 0.04, TZ + halfZ), V(x, yTop + 0.62, TZ + halfZ), 0.038, mats.truss);
  }
  addBeam(tb, V(-3.15, yTop + 0.62, TZ + halfZ), V(3.15, yTop + 0.62, TZ + halfZ), 0.045, mats.trussLight);
  addBeam(tb, V(-3.15, yTop + 0.34, TZ + halfZ), V(3.15, yTop + 0.34, TZ + halfZ), 0.032, mats.truss);

  // boiler house and machinery
  const boilerX = 1.05;
  const boilerY = yBot + 0.38;
  tb.add(cylinderGeo(1, 1, 16), mats.pipe, mat(boilerX, boilerY, TZ, 0, 0, Math.PI / 2, 0.34, 1.4, 0.34));
  tb.add(UNIT_SPHERE, mats.pipe, mat(boilerX - 0.7, boilerY, TZ, 0, 0, 0, 0.34, 0.34, 0.34));
  tb.add(UNIT_SPHERE, mats.pipe, mat(boilerX + 0.7, boilerY, TZ, 0, 0, 0, 0.34, 0.34, 0.34));
  for (const bx of [-0.42, 0, 0.42]) {
    tb.add(cylinderGeo(1, 1, 16), mats.brass, mat(boilerX + bx, boilerY, TZ, 0, 0, Math.PI / 2, 0.365, 0.07, 0.365));
  }
  tb.add(cylinderGeo(0.8, 1, 12), mats.ironDark, mat(boilerX + 0.34, boilerY + 0.42, TZ, 0, 0, 0, 0.11, 0.85, 0.11));
  tb.add(cylinderGeo(1, 0.8, 12), mats.ironDark, mat(boilerX + 0.34, boilerY + 0.86, TZ, 0, 0, 0, 0.17, 0.12, 0.17));
  tb.add(UNIT_BOX, mats.iron, mat(boilerX, yBot + 0.02, TZ, 0, 0, 0, 1.2, 0.12, 0.8));
  // wheel valve
  const valve = new THREE.TorusGeometry(0.15, 0.028, 6, 14);
  tb.add(valve, mats.brass, mat(boilerX - 0.85, boilerY + 0.08, TZ + 0.36));
  tb.add(UNIT_BOX, mats.brass, mat(boilerX - 0.85, boilerY + 0.08, TZ + 0.36, 0, 0, 0.6, 0.26, 0.025, 0.025));
  // small winch drum at the front
  tb.add(cylinderGeo(1, 1, 12), mats.rigWood, mat(-2.35, yBot - 0.02, TZ + 0.62, 0, 0, Math.PI / 2, 0.19, 0.72, 0.19));
  tb.add(cylinderGeo(1, 1, 12), mats.ironDark, mat(-2.35, yBot - 0.02, TZ + 0.62, 0, 0, Math.PI / 2, 0.21, 0.06, 0.21));

  // wheelhouse cabin
  const cabX = -1.05;
  const cabY = yBot + 0.42;
  tb.add(UNIT_BOX, mats.truss, mat(cabX, cabY, TZ, 0, 0, 0, 1.45, 0.66, 1.18));
  tb.add(UNIT_BOX, mats.rigWood, mat(cabX, cabY + 0.37, TZ, 0, 0, 0, 1.66, 0.085, 1.36));
  tb.add(UNIT_BOX, mats.accent, mat(cabX, cabY + 0.43, TZ, 0, 0, 0, 1.3, 0.05, 1.02));
  for (const wx of [-1.42, -0.72]) {
    tb.add(UNIT_BOX, mats.trim, mat(wx, cabY + 0.08, TZ + 0.605, 0, 0, 0, 0.42, 0.3, 0.05));
    tb.add(UNIT_BOX, mats.windowLit, mat(wx, cabY + 0.08, TZ + 0.635, 0, 0, 0, 0.3, 0.2, 0.06));
  }
  tb.add(UNIT_BOX, mats.trim, mat(cabX - 0.72, cabY - 0.04, TZ, 0, 0, 0, 0.05, 0.68, 0.56));
  tb.add(UNIT_BOX, mats.ironDark, mat(cabX - 0.75, cabY - 0.04, TZ, 0, 0, 0, 0.06, 0.6, 0.48));
  // balustrade around cabin roof
  for (const sx of [-0.78, 0, 0.78]) {
    tb.add(UNIT_BOX, mats.truss, mat(cabX + sx, cabY + 0.56, TZ + 0.62, 0, 0, 0, 0.04, 0.34, 0.04));
  }
  addBeam(tb, V(cabX - 0.78, cabY + 0.72, TZ + 0.62), V(cabX + 0.78, cabY + 0.72, TZ + 0.62), 0.04, mats.trussLight);

  // sandbag ballast + coal boxes
  for (let i = 0; i < 4; i++) {
    tb.add(UNIT_SPHERE_LO, mats.sandbag, mat(-0.28 + (i % 2) * 0.3, yBot - 0.02 + Math.floor(i / 2) * 0.18, TZ - 0.62 + (i % 2) * 0.08, 0, 0.3, 0, 0.34, 0.16, 0.22));
  }
  tb.add(UNIT_BOX, mats.crate, mat(2.6, yBot + 0.05, TZ - 0.3, 0, 0.25, 0, 0.5, 0.36, 0.42));
  tb.add(UNIT_BOX, mats.crate, mat(-2.65, yBot + 0.03, TZ - 0.34, 0, -0.2, 0, 0.42, 0.3, 0.36));

  // ladder hanging down toward the block
  const ladderTopX = 1.95;
  const ladderTopZ = TZ + halfZ + 0.06;
  const ladderLen = 2.55;
  for (const off of [-0.24, 0.24]) {
    addRope(tb, V(ladderTopX + off, yBot, ladderTopZ), V(ladderTopX + off + 0.05, yBot - ladderLen, ladderTopZ + 0.16), 0.022, mats.rope, 0.05, 10);
  }
  for (let i = 0; i < 9; i++) {
    const k = (i + 0.6) / 9.6;
    tb.add(UNIT_BOX, mats.rigWood, mat(ladderTopX + k * 0.05, yBot - k * ladderLen, ladderTopZ + k * 0.16, 0, 0, 0, 0.53, 0.045, 0.075));
  }

  // cables: truss up to the envelope
  for (const x of [-2.75, -1.25, 1.25, 2.75]) {
    for (const side of [-1, 1]) {
      const xs = x * 0.9;
      const zs = EZ + side * 0.86;
      const t = 1 - (xs / RX) * (xs / RX) - ((zs - EZ) / RZ) * ((zs - EZ) / RZ);
      const ye = EY - RY * Math.sqrt(Math.max(0.05, t)) + 0.04;
      addRope(tb, V(x, yTop, TZ + side * halfZ), V(xs, ye, zs), 0.034, mats.cable, 0.03, 8);
    }
  }
  for (const side of [-1, 1]) {
    const xs = side * 3.65;
    const ye = EY - RY * envHalf(xs) * 0.95;
    addRope(tb, V(side * halfX, yTop, TZ + side * halfZ), V(xs, ye, EZ + 0.1), 0.038, mats.cable, 0.04, 10);
  }

  // main suspension cables to the rim of the block
  RIG_ANCHORS.forEach(([ax, az], i) => {
    const ay = 0.16;
    const tx = Math.max(-halfX, Math.min(halfX, ax * 0.66));
    const tz = TZ + (az >= 0 ? halfZ : -halfZ) * 0.94;
    const start = V(tx, yBot, tz);
    const end = V(ax, ay, az);
    const thick = i % 2 === 0 ? 0.042 : 0.032;
    const sag = 0.42 + (i % 3) * 0.12;
    addRope(tb, start, end, thick, mats.cable, sag, 18);
    // turnbuckle near the island end
    const p = start.clone().lerp(end, 0.8);
    p.y -= sag * 0.42;
    tb.add(cylinderGeo(1, 1, 8), mats.trussLight, mat(p.x, p.y, p.z, 0.25, 0, 0.2, 0.07, 0.28, 0.07));
    // iron anchor plate
    tb.add(UNIT_BOX, mats.ironDark, mat(ax, 0.18, az, 0, 0, 0, 0.3, 0.12, 0.3));
    tb.add(cylinderGeo(1, 1, 8), mats.brass, mat(ax, 0.3, az, 0, 0, 0, 0.075, 0.16, 0.075));
  });

  // engine pods
  const propellers = [];
  const engineSpecs = [
    { x: -2.42, y: yBot + 0.02, z: TZ + 1.42, dir: 1 },
    { x: 2.48, y: yBot - 0.03, z: TZ + 1.36, dir: -1 },
  ];
  for (const e of engineSpecs) {
    addBeam(tb, V(e.x, yBot + 0.02, TZ + halfZ), V(e.x, e.y, e.z - 0.25), 0.085, mats.truss);
    tb.add(cylinderGeo(0.72, 1, 14), mats.trussLight, mat(e.x, e.y, e.z, Math.PI / 2, 0, 0, 0.25, 0.95, 0.25));
    tb.add(cylinderGeo(1, 0.72, 14), mats.truss, mat(e.x, e.y, e.z + 0.52, Math.PI / 2, 0, 0, 0.25, 0.14, 0.25));
    tb.add(cylinderGeo(1, 1, 14), mats.brass, mat(e.x, e.y, e.z + 0.42, Math.PI / 2, 0, 0, 0.272, 0.08, 0.272));
    tb.add(cylinderGeo(1, 1, 14), mats.ironDark, mat(e.x, e.y, e.z - 0.35, Math.PI / 2, 0, 0, 0.2, 0.14, 0.2));
    tb.add(cylinderGeo(0.8, 1, 10), mats.ironDark, mat(e.x + 0.15, e.y + 0.22, e.z - 0.3, 0.3, 0, 0.2, 0.07, 0.46, 0.07));
    const prop = new THREE.Group();
    prop.position.set(e.x, e.y, e.z + 0.62);
    const hub = new THREE.Mesh(UNIT_SPHERE_LO, mats.brass);
    hub.scale.set(0.09, 0.09, 0.12);
    prop.add(hub);
    for (let k = 0; k < 3; k++) {
      const blade = new THREE.Mesh(UNIT_BOX, mats.gunWood);
      blade.scale.set(0.16, 0.62, 0.035);
      blade.position.y = 0.3;
      const arm = new THREE.Group();
      arm.rotation.z = (k * Math.PI * 2) / 3;
      blade.rotation.y = 0.45;
      blade.castShadow = true;
      arm.add(blade);
      prop.add(arm);
    }
    rigGroup.add(prop);
    propellers.push({ group: prop, speed: 5.8, dir: e.dir });
  }

  // antenna mast on the truss + beacons
  tb.add(cylinderGeo(0.5, 1, 7), mats.ironDark, mat(2.95, yBot + 1.72, TZ - 0.92, 0, 0, 0, 0.045, 3.45, 0.045));
  tb.add(UNIT_BOX, mats.ironDark, mat(2.95, yBot + 2.65, TZ - 0.92, 0, 0.4, 0, 0.7, 0.035, 0.035));
  tb.add(UNIT_BOX, mats.ironDark, mat(2.95, yBot + 2.95, TZ - 0.92, 0, -0.4, 0, 0.5, 0.03, 0.03));

  tb.build(rigGroup, { castShadow: true, receiveShadow: true });

  // exhaust points for smoke puffs
  const exhaust = [];
  for (const e of engineSpecs) {
    const o = new THREE.Object3D();
    o.position.set(e.x + 0.24, e.y + 0.44, e.z - 0.4);
    rigGroup.add(o);
    exhaust.push(o);
  }
  const boilerExhaust = new THREE.Object3D();
  boilerExhaust.position.set(boilerX + 0.34, boilerY + 0.96, TZ);
  rigGroup.add(boilerExhaust);
  exhaust.push(boilerExhaust);

  const beacons = [];
  const beaconPositions = [
    [2.95, yBot + 3.48, TZ - 0.92],
    [-RX - 0.2, EY + 0.02, EZ],
    [7.55, EY + 2.72, EZ],
  ];
  beaconPositions.forEach(([x, y, z], i) => {
    const m = new THREE.MeshBasicMaterial({ color: 0xff6a4a });
    const mesh = new THREE.Mesh(UNIT_SPHERE_LO, m);
    mesh.scale.setScalar(i === 0 ? 0.095 : 0.085);
    mesh.position.set(x, y, z);
    rigGroup.add(mesh);
    beacons.push({ mesh, material: m, phase: i * 2.1 });
  });

  return { envGroup, envMesh, envMat, exhaust, beacons, propellers, fins: [], trussCenter: new THREE.Vector3(0, yTop + 1.0, TZ) };
}



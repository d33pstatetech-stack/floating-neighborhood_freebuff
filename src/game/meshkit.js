import * as THREE from "three";
import * as BufferGeometryUtils from "three/addons/utils/BufferGeometryUtils.js";

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();

export function mat(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.clone(), new THREE.Vector3(sx, sy, sz));
}

export function mul(a, b) {
  return new THREE.Matrix4().multiplyMatrices(a, b);
}

export function trs(pos, quat, scale) {
  return new THREE.Matrix4().compose(pos, quat, scale);
}

export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
export const UNIT_SPHERE = new THREE.SphereGeometry(1, 18, 12);
export const UNIT_SPHERE_LO = new THREE.SphereGeometry(1, 12, 8);
export const UNIT_ICO = new THREE.IcosahedronGeometry(1, 1);
export const UNIT_DODECA = new THREE.DodecahedronGeometry(1, 0);
export const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);

const cylCache = new Map();
export function cylinderGeo(rTop = 1, rBottom = 1, radial = 10) {
  const key = `${rTop.toFixed(3)}_${rBottom.toFixed(3)}_${radial}`;
  let g = cylCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(rTop, rBottom, 1, radial, 1);
    cylCache.set(key, g);
  }
  return g;
}

const capsuleCache = new Map();
export function capsuleGeo(radius = 1, length = 1, radial = 8) {
  const key = `${radius}_${length}_${radial}`;
  let g = capsuleCache.get(key);
  if (!g) {
    g = new THREE.CapsuleGeometry(radius, length, 3, radial);
    capsuleCache.set(key, g);
  }
  return g;
}

export class Batcher {
  constructor() {
    this.buckets = new Map();
  }

  add(geometry, material, matrix) {
    let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) g.applyMatrix4(matrix);
    if (!g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    const key = material.uuid;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { material, geos: [] };
      this.buckets.set(key, bucket);
    }
    bucket.geos.push(g);
    return this;
  }

  /** Add a raw prebuilt geometry that will already be merged / unique. */
  addRaw(geometry, material) {
    const key = material.uuid;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { material, geos: [] };
      this.buckets.set(key, bucket);
    }
    bucket.geos.push(geometry);
    return this;
  }

  build(parent, { castShadow = true, receiveShadow = true } = {}) {
    const meshes = [];
    for (const bucket of this.buckets.values()) {
      // Cables carry their base tube radius per vertex (gfx cableClamp flag).
      let hasCable = false;
      for (const g of bucket.geos) if (g.userData && g.userData.gfxCableRadius > 0) hasCable = true;
      if (hasCable) {
        for (const g of bucket.geos) {
          const count = g.attributes.position.count;
          const rad = (g.userData && g.userData.gfxCableRadius) || 0;
          const arr = new Float32Array(count);
          if (rad > 0) arr.fill(rad);
          g.setAttribute("aCable", new THREE.BufferAttribute(arr, 1));
        }
      }
      const merged = bucket.geos.length === 1 ? bucket.geos[0] : BufferGeometryUtils.mergeGeometries(bucket.geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, bucket.material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      parent.add(mesh);
      meshes.push(mesh);
      if (bucket.geos.length > 1) {
        for (const g of bucket.geos) g.dispose();
      }
    }
    this.buckets.clear();
    return meshes;
  }
}

/** Square beam between two points. */
export function addBeam(batch, a, b, thick, material, twist = 0) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  if (len < 1e-5) return;
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir.normalize());
  if (twist) quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), twist));
  batch.add(UNIT_BOX, material, trs(mid, quat, new THREE.Vector3(len, thick, thick)));
}

/** Sagging rope between two points, merged into a batch. */
export function addRope(batch, a, b, radius, material, sag = 0.6, segments = 16) {
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  mid.y -= sag;
  const curve = new THREE.CatmullRomCurve3([a.clone(), mid, b.clone()], false, "catmullrom", 0.35);
  const tube = new THREE.TubeGeometry(curve, segments, radius, 5, false);
  tube.userData.gfxCableRadius = radius;
  batch.addRaw(tube, material);
}

export function setShadow(object, cast = true, receive = true) {
  object.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
  return object;
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function dampAngle(current, target, lambda, dt) {
  const d = wrapAngle(target - current);
  return current + d * (1 - Math.exp(-lambda * dt));
}

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function disposeObject(root) {
  if (!root) return;
  root.traverse((o) => {
    if (o.isMesh) {
      if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose();
    }
  });
}

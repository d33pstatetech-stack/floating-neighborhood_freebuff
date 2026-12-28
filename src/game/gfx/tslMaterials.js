import * as THREE from "three";

// TSL node materials for the WebGPU pipeline flag. They replace the two GLSL
// ShaderMaterials (sky dome in world.js, particle pools in effects.js), the
// grade pass and the cable vertex clamp while the pipeline renderer is active.
// Scene objects stay the same; only the materials and render path change.

const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

function vec3Uniform(value) {
  return new THREE.Vector3(value.r, value.g, value.b);
}

/* ---------- sky dome ---------- */

export function createSkyMaterial(W, T, srcUniforms) {
  const { vec2, vec3, vec4, float, uniform, normalize, dot, mix, smoothstep, pow, max, fract, sin, floor } = T;

  const uTop = uniform(vec3Uniform(srcUniforms.uTop.value));
  const uHorizon = uniform(vec3Uniform(srcUniforms.uHorizon.value));
  const uHaze = uniform(vec3Uniform(srcUniforms.uHaze.value));
  const uSun = uniform(vec3Uniform(srcUniforms.uSun.value));
  const uSunDir = uniform(srcUniforms.uSunDir.value.clone());
  const uTime = uniform(0);

  const hash = (p) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
  const noise = (p) => {
    const i = floor(p);
    const f0 = fract(p);
    const f = f0.mul(f0.mul(f0.mul(-2.0).add(3.0)));
    const a = hash(i);
    const b = hash(i.add(vec2(1.0, 0.0)));
    const c = hash(i.add(vec2(0.0, 1.0)));
    const d = hash(i.add(vec2(1.0, 1.0)));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  };
  const fbm = (p0) => {
    let p = p0;
    let amp = 0.5;
    let sum = null;
    for (let i = 0; i < 5; i++) {
      const term = noise(p).mul(amp);
      sum = sum ? sum.add(term) : term;
      // same rotation as mat2(0.8, 0.6, -0.6, 0.8) * p in the GLSL shader
      const nx = p.x.mul(0.8).sub(p.y.mul(0.6));
      const ny = p.x.mul(0.6).add(p.y.mul(0.8));
      p = vec2(nx, ny).mul(2.03);
      amp *= 0.5;
    }
    return sum;
  };

  const mat = new W.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  mat.name = "gfx-tsl-sky";
  mat.colorNode = (() => {
    const dir = normalize(T.positionLocal).toVar();
    const h = dir.y.toVar();
    const sunDir = normalize(uSunDir);
    const sd = max(dot(dir, sunDir), 0.0).toVar();

    const t = smoothstep(-0.02, 0.56, h);
    let col = mix(uHorizon, uTop, pow(t, 0.78));
    const below = float(1.0).sub(smoothstep(-0.03, 0.09, h));
    col = mix(col, uHaze, below.mul(0.8));
    const shaded = float(1.0).sub(smoothstep(-0.3, 0.0, dir.x));
    col = mix(col, uTop.mul(0.86), shaded.mul(smoothstep(0.1, 0.6, h)).mul(0.28));

    // clouds (guarded for h <= 0 so the projection never divides by zero)
    const uv = dir.xz.div(h.max(0.0).add(0.24)).mul(vec2(1.0, 1.55)).mul(0.9).add(vec2(uTime.mul(0.0035), 0.0)).toVar();
    const n = fbm(uv.mul(1.15).add(3.1)).toVar();
    const n2 = fbm(uv.mul(2.7).sub(1.7)).toVar();
    let cover = smoothstep(0.51, 0.79, n.mul(0.72).add(n2.mul(0.28)));
    cover = cover.mul(smoothstep(0.0, 0.2, h)).mul(float(1.0).sub(smoothstep(0.45, 0.95, h))).mul(0.82);
    cover = cover.mul(float(0.5).add(smoothstep(-0.5, 0.4, dir.x).mul(0.68)));
    const lit = smoothstep(0.42, 0.85, n2.mul(0.7).add(n.mul(0.3)).add(sd.mul(0.4)));
    let ccol = mix(vec3(0.62, 0.65, 0.68), vec3(1.0, 0.89, 0.75), lit);
    ccol = mix(ccol, vec3(1.06, 0.82, 0.58), pow(sd, 4.0).mul(0.6));
    col = mix(col, ccol, cover.mul(0.74));

    const glow = pow(sd, 5.0).mul(0.2).add(pow(sd, 22.0).mul(0.34)).add(pow(sd, 110.0).mul(0.5));
    col = col.add(uSun.mul(glow));
    const disc = smoothstep(0.9995, 0.99978, sd);
    col = col.add(vec3(1.0, 0.86, 0.64).mul(disc).mul(3.2));
    return vec4(col, 1.0);
  })();

  return { material: mat, uTime };
}

/* ---------- particle pools as instanced billboards ---------- */

export function createParticleLayer(W, T, pool, blending) {
  const { vec3, vec4, attribute, uniform, texture, uv, clamp, cameraViewMatrix, positionGeometry } = T;

  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new W.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute("position", base.attributes.position);
  geo.setAttribute("uv", base.attributes.uv);

  // Instanced attributes share the pool's typed arrays, so ParticlePool.update
  // keeps driving the simulation exactly like before.
  const attrPos = new W.InstancedBufferAttribute(pool.pos, 3).setUsage(W.DynamicDrawUsage);
  const attrCol = new W.InstancedBufferAttribute(pool.col, 3).setUsage(W.DynamicDrawUsage);
  const attrSize = new W.InstancedBufferAttribute(pool.size, 1).setUsage(W.DynamicDrawUsage);
  const attrAlpha = new W.InstancedBufferAttribute(pool.alpha, 1).setUsage(W.DynamicDrawUsage);
  geo.setAttribute("iPos", attrPos);
  geo.setAttribute("iColor", attrCol);
  geo.setAttribute("iSize", attrSize);
  geo.setAttribute("iAlpha", attrAlpha);
  geo.instanceCount = pool.max;

  const iPos = attribute("iPos", "vec3");
  const iColor = attribute("iColor", "vec3");
  const iSize = attribute("iSize", "float");
  const iAlpha = attribute("iAlpha", "float");
  const mapTex = pool.material.uniforms.uMap.value;
  const uProjH = uniform(760);
  const uCamRight = uniform(new THREE.Vector3(1, 0, 0));
  const uCamUp = uniform(new THREE.Vector3(0, 1, 0));

  // Same size rule as the old point shader: pixel size = size * proj[1][1] * height * 0.5 / depth, clamped to 1..640 px.
  const depth = cameraViewMatrix.mul(vec4(iPos, 1.0)).z.negate().max(0.15);
  const px = iSize.mul(uProjH).div(depth);
  const clampedPx = clamp(px, 1.0, 640.0);
  const worldSize = clampedPx.mul(depth).div(uProjH.max(1e-4));
  const corner = positionGeometry.xy;
  const offset = uCamRight.mul(corner.x).add(uCamUp.mul(corner.y)).mul(worldSize);

  const mat = new W.MeshBasicNodeMaterial();
  mat.name = "gfx-tsl-particles";
  mat.positionNode = iPos.add(offset);
  mat.colorNode = vec4(iColor, 1.0);
  mat.opacityNode = texture(mapTex, uv()).a.mul(iAlpha);
  mat.transparent = true;
  mat.depthWrite = false;
  mat.depthTest = true;
  mat.blending = blending;
  mat.fog = false;
  mat.side = THREE.DoubleSide;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "gfx-tsl-particles";
  mesh.frustumCulled = false;
  mesh.renderOrder = pool.points.renderOrder;

  const attrs = [attrPos, attrCol, attrSize, attrAlpha];
  return {
    mesh,
    material: mat,
    setFrame(projH, right, up) {
      uProjH.value = projH;
      uCamRight.value.copy(right);
      uCamUp.value.copy(up);
      for (const a of attrs) a.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
      base.dispose();
    },
  };
}

/* ---------- split-tone grade (replaces GradeShader) ---------- */

export function createGrade(T, { grain = 0.026, vignette = 0.62, time = 0 } = {}) {
  const { vec2, vec3, vec4, float, uniform, dot, mix, smoothstep, clamp, length, fract, sin, max, screenUV } = T;
  const uniforms = {
    uTime: uniform(time),
    uGrain: uniform(grain),
    uVignette: uniform(vignette),
  };
  const luma = vec3(LUMA_R, LUMA_G, LUMA_B);

  function node(input) {
    const c = vec4(input);
    const rgb = c.rgb.toVar();
    const l = dot(rgb, luma).toVar();
    const warm = rgb.mul(vec3(1.07, 1.0, 0.9));
    const cool = rgb.mul(vec3(0.94, 0.985, 1.06));
    let g = mix(cool, warm, smoothstep(0.02, 0.55, l));
    g = mix(vec3(dot(g, luma)), g, 1.1);
    const cc = clamp(g, 0.0, 1.0);
    g = mix(g, cc.mul(cc).mul(float(3.0).sub(cc.mul(2.0))), 0.1);
    const q = screenUV.sub(vec2(0.5));
    const vig = float(1.0).sub(smoothstep(0.28, 0.82, length(q.mul(vec2(1.05, 1.0)))));
    g = g.mul(mix(float(1.0).sub(uniforms.uVignette.mul(0.24)), float(1.0), vig));
    const arg = screenUV.mul(vec2(1733.0, 977.0)).add(fract(uniforms.uTime).mul(17.0));
    const h = fract(sin(dot(arg, vec2(127.1, 311.7))).mul(43758.5453));
    g = g.add(h.sub(0.5).mul(uniforms.uGrain).mul(float(0.35).add(float(1.0).sub(clamp(l, 0.0, 1.0)).mul(0.65))));
    return vec4(max(g, vec3(0.0)), 1.0);
  }

  return { node, uniforms };
}

/* ---------- distance-clamped cable material (TSL side of cableClamp) ---------- */

export function createCableNodeMaterial(W, T, base, uniforms) {
  const { attribute, vec4, clamp, cameraViewMatrix, positionLocal, normalLocal } = T;
  const aCable = attribute("aCable", "float");
  const mat = new W.MeshStandardNodeMaterial();
  mat.name = "gfx-tsl-cable";
  mat.color.copy(base.color);
  mat.roughness = base.roughness;
  mat.metalness = base.metalness;
  mat.flatShading = base.flatShading;
  mat.side = base.side;
  if (base.map) mat.map = base.map;
  if (base.emissive) {
    mat.emissive.copy(base.emissive);
    mat.emissiveIntensity = base.emissiveIntensity;
  }
  const depth = cameraViewMatrix.mul(vec4(positionLocal, 1.0)).z.negate().max(0.15);
  const px = aCable.mul(uniforms.uProjH).div(depth);
  const grow = clamp(uniforms.uPx.div(px.max(1e-4)), 1.0, 4.0);
  mat.positionNode = positionLocal.add(normalLocal.mul(aCable.mul(grow.sub(1.0))));
  return mat;
}

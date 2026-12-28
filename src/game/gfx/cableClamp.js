import { patchShader, unpatchShader } from "./shaderPatch.js";
import { createCableNodeMaterial } from "./tslMaterials.js";

// Phase C flag "cableClamp": keeps thin ropes, rigging and net cables readable
// at a distance. Every cable vertex carries its base tube radius in the
// "aCable" geometry attribute (filled in meshkit Batcher.build). The vertex
// shader grows the tube along its normal when camera distance would make its
// radius smaller than CLAMP_PX pixels, up to MAX_GROW times.
// Works on the default WebGL renderer (shader patch) and on the WebGPU
// pipeline (matching node material swapped onto the cable meshes).

const CLAMP_PX = 1.25;
const MAX_GROW = 4.0;
const SCAN_INTERVAL = 0.5;

// Shared with every patched WebGL shader.
const heightUniform = { value: 760 };
const pxUniform = { value: CLAMP_PX };

function cableFn(shader) {
  shader.uniforms.uGfxCableHeight = heightUniform;
  shader.uniforms.uGfxCablePx = pxUniform;
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      `#include <common>
attribute float aCable;
uniform float uGfxCableHeight;
uniform float uGfxCablePx;`
    )
    .replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
{
  vec4 gfxCableMv = modelViewMatrix * vec4(transformed, 1.0);
  float gfxCablePx = aCable * projectionMatrix[1][1] * uGfxCableHeight * 0.5 / max(1e-3, -gfxCableMv.z);
  float gfxCableGrow = clamp(uGfxCablePx / max(gfxCablePx, 1e-4), 1.0, ${MAX_GROW.toFixed(1)});
  transformed += normalize(objectNormal) * aCable * (gfxCableGrow - 1.0);
}`
    );
}

export function createCableClamp(game) {
  let enabled = false;
  let scanTimer = 0;

  // WebGL path: patched materials.
  const glMats = new Set();
  // WebGPU pipeline path: cable mesh -> original material, and base -> node material.
  const nodeMeshes = new Map();
  const nodeMats = new Map();
  let pipe = null; // { W, T, uProjH, uPx }

  function isCableMesh(o) {
    return !!(o && o.isMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.aCable);
  }

  function liveCableMeshes() {
    const list = [];
    game.scene.traverse((o) => {
      if (isCableMesh(o)) list.push(o);
    });
    return list;
  }

  function restoreNodes(list) {
    const keep = list ? new Set(list) : null;
    for (const [mesh, base] of [...nodeMeshes]) {
      if (keep && keep.has(mesh)) continue;
      if (mesh.material !== base) mesh.material = base;
      nodeMeshes.delete(mesh);
    }
    if (nodeMeshes.size === 0) {
      for (const nm of nodeMats.values()) nm.dispose?.();
      nodeMats.clear();
    }
  }

  function scan() {
    if (!enabled) return;
    const list = liveCableMeshes();
    if (pipe) {
      restoreNodes(list);
      const { W, T, uProjH, uPx } = pipe;
      for (const o of list) {
        if (nodeMeshes.has(o)) continue;
        const base = o.material;
        if (!base || !base.isMeshStandardMaterial) continue;
        let nm = nodeMats.get(base);
        if (!nm) {
          nm = createCableNodeMaterial(W, T, base, { uProjH, uPx });
          nodeMats.set(base, nm);
        }
        nodeMeshes.set(o, base);
        o.material = nm;
      }
      return;
    }

    const liveMats = new Set();
    for (const o of list) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || !m.isMeshStandardMaterial) continue;
        liveMats.add(m);
        if (patchShader(m, "cableClamp", cableFn)) glMats.add(m);
      }
    }
    for (const m of [...glMats]) {
      if (liveMats.has(m)) continue;
      unpatchShader(m, "cableClamp");
      glMats.delete(m);
    }
  }

  function setEnabled(value) {
    if (value === enabled) {
      if (value) scan();
      return true;
    }
    enabled = value;
    if (enabled) {
      scanTimer = 0;
      scan();
    } else {
      restoreNodes(null);
      for (const m of glMats) unpatchShader(m, "cableClamp");
      glMats.clear();
    }
    return true;
  }

  // Called by the pipeline when its renderer becomes active / inactive.
  function setPipeline(ctx) {
    if (ctx) {
      const T = ctx.T;
      pipe = { W: ctx.W, T, uProjH: T.uniform(0), uPx: T.uniform(CLAMP_PX) };
      if (enabled) scan();
      return;
    }
    if (!pipe) return;
    restoreNodes(null);
    pipe = null;
    if (enabled) scan();
  }

  function update(dt, info) {
    if (!enabled || !info) return;
    heightUniform.value = info.heightPx;
    if (pipe) {
      pipe.uProjH.value = info.proj11 * info.heightPx * 0.5;
      pipe.uPx.value = CLAMP_PX;
    }
    scanTimer -= dt;
    if (scanTimer > 0) return;
    scanTimer = SCAN_INTERVAL;
    scan();
  }

  function dispose() {
    setEnabled(false);
    restoreNodes(null);
    pipe = null;
  }

  return { setEnabled, setPipeline, update, dispose };
}

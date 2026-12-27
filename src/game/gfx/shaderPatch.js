// Small helper to add and remove shader patches on a material without losing
// hooks that were already there. Each patch has a string key. All patches on
// one material share a single onBeforeCompile hook.

// Three reuses a cached program when two materials have the same cache key and
// skips onBeforeCompile, which drops custom uniforms. Give each patch function
// an id and bump a revision when a material loses its last patch, so every new
// patch setup compiles with fresh uniforms.
const fnIds = new WeakMap();
let nextFnId = 1;
let revision = 0;

function fnId(fn) {
  let id = fnIds.get(fn);
  if (!id) {
    id = nextFnId++;
    fnIds.set(fn, id);
  }
  return id;
}

export function patchShader(material, key, fn) {
  const ud = material.userData;
  const patches = ud.gfxPatches || (ud.gfxPatches = new Map());
  if (patches.has(key)) return false;
  if (patches.size === 0) {
    const prev = {
      hadCompile: Object.prototype.hasOwnProperty.call(material, "onBeforeCompile"),
      compile: material.onBeforeCompile,
      hadKey: Object.prototype.hasOwnProperty.call(material, "customProgramCacheKey"),
      key: material.customProgramCacheKey,
      rev: revision,
    };
    ud.gfxPrev = prev;
    material.onBeforeCompile = function (shader, renderer) {
      prev.compile.call(this, shader, renderer);
      for (const f of patches.values()) f(shader);
    };
    material.customProgramCacheKey = function () {
      const parts = [...patches].map(([k, f]) => `${k}:${fnId(f)}`);
      return `${prev.key.call(this)}|gfx${prev.rev}|${parts.join("+")}`;
    };
  }
  patches.set(key, fn);
  material.needsUpdate = true;
  return true;
}

export function unpatchShader(material, key) {
  const ud = material.userData;
  const patches = ud && ud.gfxPatches;
  if (!patches || !patches.delete(key)) return false;
  if (patches.size === 0) {
    const prev = ud.gfxPrev;
    if (prev) {
      if (prev.hadCompile) material.onBeforeCompile = prev.compile;
      else delete material.onBeforeCompile;
      if (prev.hadKey) material.customProgramCacheKey = prev.key;
      else delete material.customProgramCacheKey;
    }
    delete ud.gfxPrev;
    delete ud.gfxPatches;
    revision++;
  }
  material.needsUpdate = true;
  return true;
}

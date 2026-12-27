// Small helper to add and remove onBeforeCompile hooks on a material without
// losing hooks that were already there. Each hook has a string key.

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function patchShader(material, key, fn) {
  const ud = material.userData;
  const patches = ud.gfxPatches || (ud.gfxPatches = new Map());
  if (patches.has(key)) return false;
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  const rec = {
    hadCompile: hasOwn(material, "onBeforeCompile"),
    prevCompile,
    hadKey: hasOwn(material, "customProgramCacheKey"),
    prevKey,
  };
  material.onBeforeCompile = function (shader, renderer) {
    prevCompile.call(this, shader, renderer);
    fn(shader, renderer, material);
  };
  material.customProgramCacheKey = function () {
    return `${prevKey.call(this)}|${key}`;
  };
  patches.set(key, rec);
  material.needsUpdate = true;
  return true;
}

export function unpatchShader(material, key) {
  const patches = material.userData && material.userData.gfxPatches;
  const rec = patches && patches.get(key);
  if (!rec) return false;
  if (rec.hadCompile) material.onBeforeCompile = rec.prevCompile;
  else delete material.onBeforeCompile;
  if (rec.hadKey) material.customProgramCacheKey = rec.prevKey;
  else delete material.customProgramCacheKey;
  patches.delete(key);
  material.needsUpdate = true;
  return true;
}

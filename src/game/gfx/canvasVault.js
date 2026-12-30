// Pixel backup for the procedural CanvasTextures, used while the Phase C
// pipeline runs on WebGPU.
//
// On some drivers a lost WebGPU device comes with a GPU reset. A GPU reset can
// wipe the pixels of the 2D canvases behind the game's procedural textures:
// the canvases keep their size but every pixel turns transparent black, so
// every textured material renders black in the WebGL 2 fallback and in the
// default renderer until the page is reloaded.
//
// The vault keeps a CPU copy (ImageData) of each canvas while WebGPU is
// active. After a device loss it writes the copy back into any canvas that
// came back blank and bumps the matching textures so both renderers upload
// the pixels again.

function hasInk(data) {
  for (let i = 0; i < data.length; i++) {
    if (data[i] !== 0) return true;
  }
  return false;
}

export function createCanvasVault(game) {
  const entries = [];
  const byCanvas = new Map();

  function visitTextures(visit) {
    const seenMat = new Set();
    const visitMaterial = (m) => {
      if (!m || typeof m !== "object" || seenMat.has(m)) return;
      seenMat.add(m);
      for (const key in m) {
        if (key === "uniforms" || key === "userData") continue;
        const value = m[key];
        if (value && value.isTexture) visit(value);
      }
      const uniforms = m.uniforms;
      if (uniforms) {
        for (const key in uniforms) {
          const value = uniforms[key] && uniforms[key].value;
          if (value && value.isTexture) visit(value);
        }
      }
    };
    game.scene.traverse((o) => {
      const m = o.material;
      if (!m) return;
      if (Array.isArray(m)) m.forEach(visitMaterial);
      else visitMaterial(m);
    });

    const seenObj = new Set();
    const walk = (v, depth) => {
      if (!v || depth > 4) return;
      if (v.isTexture) {
        visit(v);
        return;
      }
      if (Array.isArray(v)) {
        for (const item of v) walk(item, depth + 1);
        return;
      }
      if (typeof v !== "object" || v.isObject3D || seenObj.has(v)) return;
      seenObj.add(v);
      for (const key in v) {
        if (key === "scene" || key === "renderer" || key === "camera" || key === "root") continue;
        walk(v[key], depth + 1);
      }
    };
    // Textures held outside the scene graph (asset pool, flags, rig env maps).
    walk(game.assets, 0);
    if (game.player) walk(game.player.flagTexture, 0);
  }

  // Remember the pixels of every CanvasTexture seen so far. Canvases that are
  // already blank are skipped, so a late scan never stores a wiped canvas.
  function scan() {
    let added = 0;
    visitTextures((texture) => {
      if (!texture.isCanvasTexture) return;
      const canvas = texture.image;
      if (!canvas || typeof canvas.getContext !== "function" || !canvas.width || !canvas.height) return;
      let entry = byCanvas.get(canvas);
      if (!entry) {
        let pixels;
        try {
          pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
        } catch (_) {
          return;
        }
        if (!hasInk(pixels.data)) return;
        entry = { canvas, pixels, width: canvas.width, height: canvas.height, textures: new Set() };
        byCanvas.set(canvas, entry);
        entries.push(entry);
        added++;
      }
      entry.textures.add(texture);
    });
    return added;
  }

  // Write snapshots back into canvases that lost their pixels. Returns the
  // number of canvases that needed a restore.
  function restore() {
    let canvases = 0;
    let textures = 0;
    for (const entry of entries) {
      const canvas = entry.canvas;
      // A resized canvas was redrawn by its owner: leave it alone.
      if (canvas.width !== entry.width || canvas.height !== entry.height) continue;
      let blank = false;
      try {
        const ctx = canvas.getContext("2d");
        const current = ctx.getImageData(0, 0, entry.width, entry.height).data;
        blank = !hasInk(current);
        if (blank) ctx.putImageData(entry.pixels, 0, 0);
      } catch (_) {
        continue;
      }
      if (!blank) continue;
      canvases++;
      for (const texture of entry.textures) {
        try {
          texture.needsUpdate = true;
          textures++;
        } catch (_) {}
      }
    }
    return { canvases, textures };
  }

  return { scan, restore, size: () => entries.length };
}

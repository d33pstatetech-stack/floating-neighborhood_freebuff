import * as THREE from "three";

// PBR texture slot loader. For each slot it looks for optional files in /pbr/:
//   <slot>_albedo.jpg   (or .png)
//   <slot>_normal.jpg
//   <slot>_roughness.jpg
// When a file is missing the material keeps its procedural map.
// Slots with an albedo file replace the map of every material that uses the
// matching procedural asset map (for example assets.rock -> rock).

const BASE = "/pbr/";
const SLOT_NAMES = ["rock", "siding", "shingle", "concrete", "wood", "brick", "asphalt", "ground"];
const EXTS = ["jpg", "png"];

// A missing file can still answer 200 with an HTML fallback page, so check the
// content type before we try to decode it as an image.
function headOk(url) {
  return fetch(url, { method: "HEAD", cache: "no-store" })
    .then((res) => {
      if (!res.ok) return null;
      const ct = (res.headers.get("content-type") || "").toLowerCase();
      return ct.startsWith("image/") ? url : null;
    })
    .catch(() => null);
}

async function findFile(slot, kind) {
  for (const ext of EXTS) {
    const url = `${BASE}${slot}_${kind}.${ext}`;
    if (await headOk(url)) return url;
  }
  return null;
}

function loadTexture(loader, url, srgb, aniso) {
  return new Promise((resolve) => {
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = aniso || 1;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      () => resolve(null)
    );
  });
}

function disposeData(data) {
  if (!data) return;
  for (const t of [data.albedo, data.normal, data.roughness]) t?.dispose();
}

export function createPbrSlots(game, caps) {
  const scene = game.scene;
  const assets = game.assets || {};
  const loader = new THREE.TextureLoader();
  const aniso = game.aniso || 1;

  const loaded = new Map(); // slot -> { albedo, normal, roughness }
  const applied = new Map(); // material -> saved original maps
  const loading = new Set();
  let enabled = false;
  let token = 0;
  let missingLogged = false;

  function slotForMap(map) {
    if (!map) return null;
    for (const s of SLOT_NAMES) if (assets[s] && assets[s] === map) return s;
    return null;
  }

  function walkStandardMaterials(cb) {
    scene.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list) if (m && m.isMeshStandardMaterial) cb(m);
    });
  }

  function applyMaterial(m, data) {
    if (applied.has(m)) return;
    applied.set(m, {
      map: m.map,
      normalMap: m.normalMap,
      roughnessMap: m.roughnessMap,
      roughness: m.roughness,
      normalScale: m.normalScale ? m.normalScale.clone() : null,
    });
    m.map = data.albedo;
    if (data.normal) {
      m.normalMap = data.normal;
      m.normalScale?.set(1, 1);
    }
    if (data.roughness) {
      m.roughnessMap = data.roughness;
      m.roughness = 1;
    }
    m.needsUpdate = true;
  }

  function restoreMaterial(m) {
    const orig = applied.get(m);
    if (!orig) return;
    m.map = orig.map;
    m.normalMap = orig.normalMap;
    m.roughnessMap = orig.roughnessMap;
    m.roughness = orig.roughness;
    if (orig.normalScale && m.normalScale) m.normalScale.copy(orig.normalScale);
    m.needsUpdate = true;
    applied.delete(m);
  }

  // Tag materials with their slot and apply loaded slots to them.
  function scan() {
    walkStandardMaterials((m) => {
      let slot = m.userData.gfxPbrSlot;
      if (!slot) {
        slot = slotForMap(m.map);
        if (slot) m.userData.gfxPbrSlot = slot;
      }
      if (!slot || !enabled) return;
      const data = loaded.get(slot);
      if (data && m.map !== data.albedo) applyMaterial(m, data);
    });
  }

  async function loadSlot(slot, myToken) {
    if (loaded.has(slot) || loading.has(slot)) return false;
    loading.add(slot);
    try {
      const albedoUrl = await findFile(slot, "albedo");
      if (!albedoUrl) return false;
      const albedo = await loadTexture(loader, albedoUrl, true, aniso);
      if (!albedo) return false;
      if (myToken !== token) {
        albedo.dispose();
        return false;
      }
      const data = { albedo, normal: null, roughness: null };
      const [nUrl, rUrl] = await Promise.all([findFile(slot, "normal"), findFile(slot, "roughness")]);
      if (nUrl) data.normal = await loadTexture(loader, nUrl, false, aniso);
      if (rUrl) data.roughness = await loadTexture(loader, rUrl, false, aniso);
      if (myToken !== token) {
        disposeData(data);
        return false;
      }
      loaded.set(slot, data);
      console.info(`[gfx] pbrSlots: loaded "${slot}" maps from ${BASE}`);
      if (enabled) scan();
      return true;
    } finally {
      loading.delete(slot);
    }
  }

  function startLoads() {
    const myToken = token;
    const slots = SLOT_NAMES.filter((s) => !loaded.has(s));
    if (!slots.length) return;
    Promise.all(slots.map((s) => loadSlot(s, myToken))).then((results) => {
      if (myToken !== token || !enabled || missingLogged) return;
      if (results.some(Boolean) || loaded.size > 0) return;
      missingLogged = true;
      console.info(`[gfx] pbrSlots: no ${BASE}<slot>_albedo.jpg files found. Procedural maps stay on.`);
    });
  }

  function setEnabled(value) {
    if (value === enabled) {
      if (value) scan();
      return true;
    }
    enabled = value;
    if (enabled) {
      scan();
      token++;
      startLoads();
    } else {
      token++;
      for (const m of [...applied.keys()]) restoreMaterial(m);
    }
    return true;
  }

  return {
    setEnabled,
    scan,
    dispose() {
      setEnabled(false);
      token++;
      for (const data of loaded.values()) disposeData(data);
      loaded.clear();
    },
  };
}

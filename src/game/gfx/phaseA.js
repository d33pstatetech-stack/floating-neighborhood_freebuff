import * as THREE from "three";
import { SUN_DIR } from "../world.js";

// Phase A graphics flags: sun alignment, PMREM sky environment, cloud deck, blue aerial fog.
// Every function is lazy: nothing is built or changed until its flag is turned on.

const FOG_BLUE = 0xbcd0dd;
const FOG_NEAR = 92;
const FOG_FAR = 440;
export const ENV_INTENSITY = 0.5;

// Build a PMREM environment from a sky material. Works with the WebGL
// renderer's PMREMGenerator and the WebGPU one, so Phase C can reuse it.
export function buildEnvRT(PMREMClass, renderer, skyGeometry, skyMaterial) {
  const pmrem = new PMREMClass(renderer);
  const envScene = new THREE.Scene();
  // same sky material as the scene, so the sun and cloud light match
  const skyMesh = new THREE.Mesh(skyGeometry, skyMaterial);
  skyMesh.frustumCulled = false;
  envScene.add(skyMesh);
  // warm ground bounce below the horizon
  const bounceGeo = new THREE.SphereGeometry(400, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const bounceMat = new THREE.MeshBasicMaterial({ color: 0xb08a5e, side: THREE.BackSide });
  const bounce = new THREE.Mesh(bounceGeo, bounceMat);
  envScene.add(bounce);
  let rt;
  try {
    rt = pmrem.fromScene(envScene, 0.04, 0.1, 1200);
  } finally {
    pmrem.dispose();
    bounceGeo.dispose();
    bounceMat.dispose();
  }
  return rt;
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Tileable fbm value noise for the cloud deck (no seams when the texture repeats).
function tileNoise(u, v, freq, seed) {
  const x = u * freq;
  const y = v * freq;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf);
  const sy = yf * yf * (3 - 2 * yf);
  const w = (i, j) => {
    const a = ((i % freq) + freq) % freq;
    const b = ((j % freq) + freq) % freq;
    const s = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const n00 = w(xi, yi);
  const n10 = w(xi + 1, yi);
  const n01 = w(xi, yi + 1);
  const n11 = w(xi + 1, yi + 1);
  return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
}

function deckFbm(u, v) {
  let n = 0;
  let amp = 1;
  let norm = 0;
  for (const f of [4, 9, 19, 41]) {
    n += tileNoise(u, v, f, f) * amp;
    norm += amp;
    amp *= 0.5;
  }
  return n / norm;
}

function makeDeckTexture(aniso) {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = deckFbm(x / size, y / size);
      const lit = smooth(0.44, 0.74, n);
      const a = smooth(0.4, 0.62, n);
      const i = (y * size + x) * 4;
      data[i] = 196 + lit * 58;
      data[i + 1] = 178 + lit * 60;
      data[i + 2] = 158 + lit * 60;
      data[i + 3] = Math.round(a * 235);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso || 1;
  return tex;
}

export function createPhaseA(game, caps) {
  const scene = game.scene;
  const sun = game.world.sun;
  const origSunPos = sun.position.clone();
  const sunTarget = sun.target.position;
  const sunDist = sun.position.distanceTo(sunTarget);

  const fog = scene.fog;
  const origFog = fog ? { color: fog.color.getHex(), near: fog.near, far: fog.far } : null;

  let envRT = null;
  let envOn = false;
  let deck = null;
  let deckTexture = null;

  function setSunAlign(on) {
    if (on) sun.position.copy(sunTarget).addScaledVector(SUN_DIR, sunDist);
    else sun.position.copy(origSunPos);
    sun.target.updateMatrixWorld();
  }

  function applyEnvGL(on) {
    if (on) {
      if (!caps.webgl2) return false;
      if (!envRT) envRT = buildEnvRT(THREE.PMREMGenerator, game.renderer, game.world.sky.mesh.geometry, game.world.sky.mat);
      scene.environment = envRT.texture;
      scene.environmentIntensity = ENV_INTENSITY;
    } else {
      if (envRT) {
        if (scene.environment === envRT.texture) scene.environment = null;
        envRT.dispose();
        envRT = null;
      }
      scene.environmentIntensity = 1;
    }
    return true;
  }

  function setPmrem(on) {
    envOn = on;
    // While the Phase C pipeline owns the scene, it builds the environment
    // with its own renderer; the default path is restored when it turns off.
    const phaseC = game.gfx && game.gfx.phaseC;
    if (phaseC && phaseC.active) return phaseC.syncEnv(on);
    return applyEnvGL(on);
  }

  function buildDeck() {
    deckTexture = makeDeckTexture(game.aniso);
    const group = new THREE.Group();
    group.name = "gfx-cloud-deck";
    const layers = [
      { y: -9, size: 1800, repeat: 3.2, opacity: 0.92, speed: 0.0042, drift: 0.0011, tint: 0xfff2df },
      { y: -18, size: 2000, repeat: 2.1, opacity: 0.7, speed: 0.0026, drift: 0.0007, tint: 0xd9e2ea },
    ];
    const geo = new THREE.PlaneGeometry(1, 1, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const entries = [];
    for (const L of layers) {
      const tex = deckTexture.clone();
      tex.needsUpdate = true;
      tex.repeat.set(L.repeat, L.repeat);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        color: L.tint,
        transparent: true,
        opacity: L.opacity,
        depthWrite: false,
        fog: true,
        toneMapped: true,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, L.y, -40);
      mesh.scale.set(L.size, 1, L.size);
      mesh.renderOrder = -2;
      mesh.frustumCulled = false;
      group.add(mesh);
      entries.push({ tex, speed: L.speed, drift: L.drift });
    }
    group.userData.entries = entries;
    return group;
  }

  function setCloudDeck(on) {
    if (on) {
      if (!deck) {
        deck = buildDeck();
        scene.add(deck);
      }
      deck.visible = true;
    } else if (deck) {
      deck.visible = false;
    }
    return true;
  }

  function setAerialFog(on) {
    if (!fog || !origFog) return false;
    if (on) {
      fog.color.setHex(FOG_BLUE);
      fog.near = FOG_NEAR;
      fog.far = FOG_FAR;
    } else {
      fog.color.setHex(origFog.color);
      fog.near = origFog.near;
      fog.far = origFog.far;
    }
    return true;
  }

  function apply(id, on) {
    switch (id) {
      case "sunAlign":
        setSunAlign(on);
        return true;
      case "pmremEnv":
        return setPmrem(on);
      case "cloudDeck":
        return setCloudDeck(on);
      case "aerialFog":
        return setAerialFog(on);
      default:
        return false;
    }
  }

  function update(dt, t) {
    if (!deck || !deck.visible) return;
    for (const e of deck.userData.entries) {
      e.tex.offset.x = (e.tex.offset.x + e.speed * dt) % 1;
      e.tex.offset.y = (e.tex.offset.y + e.drift * dt + Math.sin(t * 0.05) * 0.00002) % 1;
    }
  }

  function dispose() {
    setPmrem(false);
    if (deck) {
      scene.remove(deck);
      for (const e of deck.userData.entries) e.tex.dispose();
      deckTexture?.dispose();
      deck = null;
    }
  }

  return {
    apply,
    update,
    dispose,
    isEnvOn: () => envOn,
    restoreEnv: () => applyEnvGL(envOn),
  };
}

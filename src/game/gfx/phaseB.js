import * as THREE from "three";
import { patchShader, unpatchShader } from "./shaderPatch.js";
import { createPbrSlots } from "./pbrSlots.js";

// Phase B graphics flags: triplanar rock, PBR texture slot loader,
// parallax interior windows and wind-swayed translucent trees.
// Everything is lazy: nothing is built or changed until its flag is on.

const ISLAND_PREFIX = "neighborhood-";
const LEAF_COLORS = new Set([0x5d7747, 0x708653, 0x48623f]);
const BARK_COLOR = 0x584333;
const GLASS_COLOR = 0x34434a;
const LIT_EMISSIVE = 0xffa94d;
const GLASS_MIN_Y = 0.72;
const ROCK_TRI_SCALE = 0.17;
const SWAY_TIME = 1.55;
const SCAN_INTERVAL = 0.4;

/* ---------- shader snippets ---------- */

function triplanarFn(shader) {
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      `#include <common>
varying vec3 vTriPos;
varying vec3 vTriNormal;`
    )
    .replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
vTriPos = (modelMatrix * vec4(position, 1.0)).xyz;
vTriNormal = normalize(mat3(modelMatrix) * objectNormal);`
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
varying vec3 vTriPos;
varying vec3 vTriNormal;`
    )
    .replace(
      "#include <map_fragment>",
      `
#ifdef USE_MAP
  vec3 triN = normalize(vTriNormal);
  vec3 triW = pow(abs(triN), vec3(4.0));
  triW /= max(triW.x + triW.y + triW.z, 1e-4);
  vec2 triUVx = vTriPos.zy * ${ROCK_TRI_SCALE};
  vec2 triUVy = vTriPos.xz * ${ROCK_TRI_SCALE};
  vec2 triUVz = vTriPos.xy * ${ROCK_TRI_SCALE};
  vec3 triCol = texture2D(map, triUVx).rgb * triW.x + texture2D(map, triUVy).rgb * triW.y + texture2D(map, triUVz).rgb * triW.z;
  diffuseColor.rgb *= triCol;
#endif
`
    );
}

function windowFn(getInterior, kind) {
  const lit = kind === "lit";
  const minY = lit ? 0.0 : GLASS_MIN_Y;
  const depth = lit ? 0.12 : 0.1;
  const tint = lit ? "vec3(1.0, 0.88, 0.68)" : "vec3(0.55, 0.68, 0.82)";
  const strength = lit ? 1.5 : 0.34;
  return (shader) => {
    shader.uniforms.uInterior = { value: getInterior() };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec2 vWinUv;
varying float vWinY;
varying vec3 vWinN;
varying vec3 vWinT;
varying vec3 vWinB;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vWinUv = uv;
vWinY = position.y;
{
  vec3 winN = normalize(objectNormal);
  vec3 winT = abs(winN.x) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 winB = abs(winN.y) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vWinT = normalize(normalMatrix * winT);
  vWinB = normalize(normalMatrix * winB);
  vWinN = normalize(normalMatrix * winN);
}`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec2 vWinUv;
varying float vWinY;
varying vec3 vWinN;
varying vec3 vWinT;
varying vec3 vWinB;
uniform sampler2D uInterior;`
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
if (vWinY > ${minY.toFixed(2)}) {
  vec3 wpV = normalize(vViewPosition);
  vec3 wpT = normalize(vWinT);
  vec3 wpB = normalize(vWinB);
  vec3 wpN = normalize(vWinN);
  vec3 wpVT = vec3(dot(wpV, wpT), dot(wpV, wpB), dot(wpV, wpN));
  vec2 wpUv = vWinUv - (wpVT.xy / max(abs(wpVT.z), 0.3)) * ${depth.toFixed(3)};
  wpUv = clamp(wpUv, vec2(0.05), vec2(0.95));
  vec3 wpRoom = texture2D(uInterior, wpUv).rgb;
  vec2 wpEdge = min(vWinUv, 1.0 - vWinUv);
  float wpFrame = smoothstep(0.0, 0.06, min(wpEdge.x, wpEdge.y));
  vec3 wpGlow = wpRoom * ${tint} * ${strength.toFixed(2)} * wpFrame;
  totalEmissiveRadiance = ${lit ? "wpGlow" : "totalEmissiveRadiance + wpGlow"};
}`
      );
  };
}

function swayVertex(low, high, amp) {
  return `#include <begin_vertex>
{
  float gfxSw = smoothstep(${low.toFixed(2)}, ${high.toFixed(2)}, position.y) * ${amp.toFixed(2)};
  float gfxPh = position.x * 0.9 + position.z * 0.7;
  float gfxS = sin(uSwayTime * ${SWAY_TIME} + gfxPh) * 0.058 + sin(uSwayTime * 2.85 + gfxPh * 1.6 + 1.2) * 0.024;
  transformed += vec3(1.0, 0.12, 0.35) * gfxS * gfxSw;
}`;
}

function swayLeafFn(shader) {
  shader.uniforms.uSwayTime = swayTimeUniform;
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nuniform float uSwayTime;")
    .replace("#include <begin_vertex>", swayVertex(0.5, 1.5, 1.0));
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <emissivemap_fragment>",
    `#include <emissivemap_fragment>
{
  vec3 gfxVd = normalize(vViewPosition);
  float gfxRim = pow(1.0 - clamp(dot(normalize(normal), gfxVd), 0.0, 1.0), 2.0);
  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.86, 0.58) * gfxRim * 0.5;
}`
  );
}

function swayBarkFn(shader) {
  shader.uniforms.uSwayTime = swayTimeUniform;
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nuniform float uSwayTime;")
    .replace("#include <begin_vertex>", swayVertex(0.2, 1.0, 0.35));
}

// Shared time uniform for the tree sway shaders.
const swayTimeUniform = { value: 0 };

/* ---------- generated interior texture for parallax windows ---------- */

function makeInteriorTexture(aniso) {
  const S = 256;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d");

  // warm wall with floor
  const wall = ctx.createLinearGradient(0, 0, 0, S);
  wall.addColorStop(0, "#f6e2bd");
  wall.addColorStop(0.56, "#d8ac74");
  wall.addColorStop(0.82, "#9a6a3f");
  wall.addColorStop(1, "#6f4a2c");
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, S, S);

  // wall panel seams
  ctx.strokeStyle = "rgba(90,60,35,0.22)";
  ctx.lineWidth = 2;
  for (let x = 32; x < S; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, S * 0.8);
    ctx.stroke();
  }
  // wainscot + floor line
  ctx.fillStyle = "rgba(70,45,28,0.32)";
  ctx.fillRect(0, S * 0.62, S, S * 0.18);
  ctx.fillStyle = "#5d3d25";
  ctx.fillRect(0, S * 0.8, S, S * 0.2);
  ctx.fillStyle = "rgba(255,220,170,0.2)";
  ctx.fillRect(0, S * 0.8, S, 3);

  // lamp glow
  const lg = ctx.createRadialGradient(S * 0.7, S * 0.3, 2, S * 0.7, S * 0.3, S * 0.36);
  lg.addColorStop(0, "rgba(255,246,220,0.98)");
  lg.addColorStop(0.25, "rgba(255,224,160,0.72)");
  lg.addColorStop(1, "rgba(255,200,120,0)");
  ctx.fillStyle = lg;
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = "#fff3d2";
  ctx.beginPath();
  ctx.moveTo(S * 0.64, S * 0.2);
  ctx.lineTo(S * 0.76, S * 0.2);
  ctx.lineTo(S * 0.8, S * 0.36);
  ctx.lineTo(S * 0.6, S * 0.36);
  ctx.closePath();
  ctx.fill();

  // shelf with books
  ctx.fillStyle = "#5d3d24";
  ctx.fillRect(S * 0.1, S * 0.4, S * 0.32, 6);
  const bookCols = ["#8d4b3a", "#4f6b5a", "#b08a4c", "#5e5d7a", "#7a4a33"];
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = bookCols[i % 5];
    const w = 7 + (i % 3) * 2;
    ctx.fillRect(S * 0.11 + i * 11, S * 0.4 - 18 - (i % 2) * 5, w, 18 + (i % 2) * 5);
  }

  // picture frame
  ctx.strokeStyle = "#4e321c";
  ctx.lineWidth = 5;
  ctx.strokeRect(S * 0.52, S * 0.46, S * 0.2, S * 0.15);
  ctx.fillStyle = "rgba(120,140,150,0.55)";
  ctx.fillRect(S * 0.545, S * 0.485, S * 0.15, S * 0.105);

  // table silhouette
  ctx.fillStyle = "rgba(45,32,22,0.85)";
  ctx.fillRect(S * 0.08, S * 0.78, S * 0.34, S * 0.05);
  ctx.fillRect(S * 0.1, S * 0.83, S * 0.04, S * 0.17);
  ctx.fillRect(S * 0.36, S * 0.83, S * 0.04, S * 0.17);

  // potted plant silhouette
  ctx.fillStyle = "#3c4a2c";
  for (const [px, py, rx, ry] of [
    [0.86, 0.62, 0.07, 0.12],
    [0.8, 0.7, 0.06, 0.1],
    [0.93, 0.7, 0.06, 0.1],
  ]) {
    ctx.beginPath();
    ctx.ellipse(S * px, S * py, S * rx, S * ry, 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = "#7a5232";
  ctx.fillRect(S * 0.825, S * 0.76, S * 0.08, S * 0.1);

  // curtains at both sides
  ctx.fillStyle = "rgba(86,40,24,0.5)";
  ctx.fillRect(0, 0, S * 0.09, S);
  ctx.fillRect(S * 0.91, 0, S * 0.09, S);
  ctx.strokeStyle = "rgba(40,20,12,0.35)";
  ctx.lineWidth = 2;
  for (const x of [0.03, 0.06, 0.94, 0.97]) {
    ctx.beginPath();
    ctx.moveTo(S * x, 0);
    ctx.lineTo(S * x, S);
    ctx.stroke();
  }

  // vignette
  const vg = ctx.createRadialGradient(S / 2, S / 2, S * 0.3, S / 2, S / 2, S * 0.75);
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, "rgba(20,10,5,0.55)");
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, S, S);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = aniso || 1;
  tex.needsUpdate = true;
  return tex;
}

/* ---------- Phase B ---------- */

export function createPhaseB(game, caps) {
  const scene = game.scene;
  const assets = game.assets || {};
  const aniso = game.aniso || 1;
  const pbr = createPbrSlots(game, caps);

  const on = { triplanarRock: false, pbrSlots: false, parallaxWindows: false, swayTrees: false };
  const rockMats = new Set();
  const litMats = new Set();
  const glassMats = new Set();
  const leafMats = new Set();
  const barkMats = new Set();
  const leafProps = new Map();
  let interiorTex = null;
  let scanTimer = 0;

  function getInterior() {
    if (!interiorTex) interiorTex = makeInteriorTexture(aniso);
    return interiorTex;
  }

  function classify(root) {
    const sets = { rock: new Set(), leaf: new Set(), bark: new Set(), lit: new Set(), glass: new Set() };
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list) {
        if (!m || !m.isMeshStandardMaterial) continue;
        const hex = m.color ? m.color.getHex() : -1;
        if (m.map === assets.rock || (m.userData.gfxPbrSlot === "rock" && (m.vertexColors || m.flatShading))) {
          sets.rock.add(m);
          continue;
        }
        if (LEAF_COLORS.has(hex) && m.flatShading) {
          sets.leaf.add(m);
          continue;
        }
        if (hex === BARK_COLOR) {
          sets.bark.add(m);
          continue;
        }
        if (m.emissive && m.emissive.getHex() === LIT_EMISSIVE) {
          sets.lit.add(m);
          continue;
        }
        if (hex === GLASS_COLOR && m.roughness <= 0.3) sets.glass.add(m);
      }
    });
    return sets;
  }

  function patchRock(m) {
    if (rockMats.has(m)) return;
    if (patchShader(m, "triplanarRock", triplanarFn)) rockMats.add(m);
  }

  function patchLit(m) {
    if (litMats.has(m)) return;
    if (patchShader(m, "parallaxWindows", windowFn(getInterior, "lit"))) litMats.add(m);
  }

  function patchGlass(m) {
    if (glassMats.has(m)) return;
    if (patchShader(m, "parallaxWindows", windowFn(getInterior, "dark"))) glassMats.add(m);
  }

  function patchLeaf(m) {
    if (leafMats.has(m)) return;
    if (!patchShader(m, "swayTreesLeaf", swayLeafFn)) return;
    leafMats.add(m);
    leafProps.set(m, { transparent: m.transparent, opacity: m.opacity, side: m.side, depthWrite: m.depthWrite });
    m.transparent = true;
    m.opacity = 0.86;
    m.side = THREE.DoubleSide;
    m.depthWrite = false;
    m.needsUpdate = true;
  }

  function patchBark(m) {
    if (barkMats.has(m)) return;
    if (patchShader(m, "swayTreesBark", swayBarkFn)) barkMats.add(m);
  }

  const islands = new Map();

  function scanScene() {
    const live = new Set();
    for (const c of scene.children) {
      if (!c || !c.name || !c.name.startsWith(ISLAND_PREFIX)) continue;
      live.add(c);
      if (islands.has(c)) continue;
      const sets = classify(c);
      islands.set(c, sets);
      if (on.triplanarRock) for (const m of sets.rock) patchRock(m);
      if (on.parallaxWindows) {
        for (const m of sets.lit) patchLit(m);
        for (const m of sets.glass) patchGlass(m);
      }
      if (on.swayTrees) {
        for (const m of sets.leaf) patchLeaf(m);
        for (const m of sets.bark) patchBark(m);
      }
    }
    for (const root of [...islands.keys()]) if (!live.has(root)) islands.delete(root);
    pbr.scan();
  }

  function eachIslandMat(cat, cb) {
    for (const sets of islands.values()) for (const m of sets[cat]) cb(m);
  }

  function setTriplanar(value) {
    on.triplanarRock = value;
    if (value) {
      scanScene();
      eachIslandMat("rock", patchRock);
    } else {
      for (const m of rockMats) unpatchShader(m, "triplanarRock");
      rockMats.clear();
    }
  }

  function setWindows(value) {
    on.parallaxWindows = value;
    if (value) {
      getInterior();
      scanScene();
      eachIslandMat("lit", patchLit);
      eachIslandMat("glass", patchGlass);
    } else {
      for (const m of litMats) unpatchShader(m, "parallaxWindows");
      for (const m of glassMats) unpatchShader(m, "parallaxWindows");
      litMats.clear();
      glassMats.clear();
    }
  }

  function setSway(value) {
    on.swayTrees = value;
    if (value) {
      scanScene();
      eachIslandMat("leaf", patchLeaf);
      eachIslandMat("bark", patchBark);
    } else {
      for (const m of leafMats) {
        unpatchShader(m, "swayTreesLeaf");
        const p = leafProps.get(m);
        if (p) {
          m.transparent = p.transparent;
          m.opacity = p.opacity;
          m.side = p.side;
          m.depthWrite = p.depthWrite;
          m.needsUpdate = true;
        }
      }
      leafProps.clear();
      leafMats.clear();
      for (const m of barkMats) unpatchShader(m, "swayTreesBark");
      barkMats.clear();
    }
  }

  function apply(id, value) {
    switch (id) {
      case "triplanarRock":
        setTriplanar(value);
        return true;
      case "pbrSlots":
        on.pbrSlots = value;
        return pbr.setEnabled(value);
      case "parallaxWindows":
        setWindows(value);
        return true;
      case "swayTrees":
        setSway(value);
        return true;
      default:
        return false;
    }
  }

  function update(dt, t) {
    swayTimeUniform.value = t;
    if (!on.triplanarRock && !on.parallaxWindows && !on.swayTrees && !on.pbrSlots) return;
    scanTimer -= dt;
    if (scanTimer > 0) return;
    scanTimer = SCAN_INTERVAL;
    scanScene();
  }

  function dispose() {
    for (const id of Object.keys(on)) if (on[id]) apply(id, false);
    pbr.dispose();
    interiorTex?.dispose();
    interiorTex = null;
  }

  return { apply, update, dispose };
}

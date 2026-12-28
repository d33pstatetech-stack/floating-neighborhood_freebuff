import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { GAME, RIVALS, PLAYER_LOOK, BOARDING, FITTINGS, DEFENSE, WEATHER } from "./constants.js";
import {
  createFlagTexture,
  createAsphaltTexture,
  createSidingTexture,
  createShingleTexture,
  createConcreteTexture,
  createWoodTexture,
  createBrickTexture,
  createRockTexture,
  rng,
  rr,
} from "./textures.js";
import { createGroundTexture, createCloudTexture, createSmokeTexture, createGlowTexture } from "./textures-world.js";
import { createFloatingNeighborhood, createPlateauHitGeometry, ISLAND } from "./island.js";
import { createWorld } from "./world.js";
import { Effects } from "./effects.js";
import { AudioEngine } from "./audio.js";
import { UI } from "./ui.js";
import { dampAngle, wrapAngle, smoothstep, UNIT_BOX, UNIT_SPHERE_LO, Batcher, mat, mul, addRope } from "./meshkit.js";
import { initGfx } from "./gfx/index.js";

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.62 },
    uGrain: { value: 0.026 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;
    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      // warm late-afternoon grade: gold in the highlights, cool in the shadows
      vec3 warm = c.rgb * vec3(1.07, 1.0, 0.9);
      vec3 cool = c.rgb * vec3(0.94, 0.985, 1.06);
      c.rgb = mix(cool, warm, smoothstep(0.02, 0.55, l));
      // gentle golden-hour saturation
      c.rgb = mix(vec3(dot(c.rgb, vec3(0.2126, 0.7152, 0.0722))), c.rgb, 1.1);
      // gentle filmic contrast, with the curve clamped so overbright flashes stay warm instead of flipping blue
      vec3 cc = clamp(c.rgb, 0.0, 1.0);
      c.rgb = mix(c.rgb, cc * cc * (3.0 - 2.0 * cc), 0.1);
      // soft vignette
      vec2 q = vUv - vec2(0.5);
      float vig = smoothstep(0.82, 0.28, length(q * vec2(1.05, 1.0)));
      c.rgb *= mix(1.0 - uVignette * 0.24, 1.0, vig);
      // fine grain
      float g = hash(vUv * vec2(1733.0, 977.0) + fract(uTime) * 17.0) - 0.5;
      c.rgb += g * uGrain * (0.35 + 0.65 * (1.0 - clamp(l, 0.0, 1.0)));
      gl_FragColor = vec4(max(c.rgb, vec3(0.0)), 1.0);
    }
  `,
};

// scratch objects for the deck-fight instanced figures
const _bV = new THREE.Vector3();
const _bV2 = new THREE.Vector3();
const _bV3 = new THREE.Vector3();
const _bS = new THREE.Vector3();
const _bQ = new THREE.Quaternion();
const _bQ2 = new THREE.Quaternion();
const _bE = new THREE.Euler();
const _bE2 = new THREE.Euler();
const _bM = new THREE.Matrix4();
const _bM2 = new THREE.Matrix4();
const _bM3 = new THREE.Matrix4();
const _camZone = new THREE.Vector3();
const _camFront = new THREE.Vector3();

const RUN_SAVE_KEY = "rootborne-save-v1";
const OPTIONS_KEY = "rootborne-options-v1";

function freshStats() {
  return { militia: 0, raiders: 0, grapeshotKills: 0, grapeshotVolleys: 0, crewLost: 0 };
}

function makeBalloonTexture(accent) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#e3d5bd";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = accent;
  for (let i = 0; i < 8; i += 2) ctx.fillRect(i * 16, 0, 16, 128);
  ctx.strokeStyle = "rgba(50,38,30,0.45)";
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 16, 0);
    ctx.lineTo(i * 16, 128);
    ctx.stroke();
  }
  ctx.fillStyle = "rgba(50,38,30,0.3)";
  ctx.fillRect(0, 58, 128, 4);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(60,45,34,${Math.random() * 0.12})`;
    ctx.fillRect(Math.random() * 128, Math.random() * 128, Math.random() * 14 + 3, Math.random() * 8 + 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const unitCache = {
  balloonGeo: null,
  basket: null,
  rope: null,
  zeppEnvGeo: null,
  zeppFinGeo: null,
};

function buildBalloonModel(accent) {
  if (!unitCache.balloonGeo) {
    unitCache.balloonGeo = new THREE.SphereGeometry(1, 22, 16);
    unitCache.rope = new THREE.CylinderGeometry(0.012, 0.012, 1, 5);
  }
  const g = new THREE.Group();
  const cover = new THREE.MeshStandardMaterial({ map: makeBalloonTexture(accent), roughness: 0.9 });
  const env = new THREE.Mesh(unitCache.balloonGeo, cover);
  env.scale.set(0.58, 0.68, 0.58);
  env.position.y = 0.18;
  env.castShadow = true;
  g.add(env);
  // crown ring and burner glow
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.035, 5, 16), new THREE.MeshStandardMaterial({ color: 0x3a322d, roughness: 0.6, metalness: 0.5 }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -0.32;
  g.add(ring);
  const glow = new THREE.Mesh(unitCache.balloonGeo, new THREE.MeshBasicMaterial({ color: 0xffb24d }));
  glow.scale.setScalar(0.11);
  glow.position.y = -0.43;
  g.add(glow);
  const wood = new THREE.MeshStandardMaterial({ color: 0x6f533a, roughness: 0.95 });
  const basket = new THREE.Mesh(UNIT_BOX, wood);
  basket.scale.set(0.38, 0.3, 0.38);
  basket.position.y = -0.86;
  basket.castShadow = true;
  g.add(basket);
  const rim = new THREE.Mesh(UNIT_BOX, new THREE.MeshStandardMaterial({ color: 0x3e352e, roughness: 0.8 }));
  rim.scale.set(0.42, 0.045, 0.42);
  rim.position.y = -0.7;
  g.add(rim);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const r = new THREE.Mesh(unitCache.rope, new THREE.MeshStandardMaterial({ color: 0x2c2621, roughness: 0.8 }));
    r.scale.set(1, 0.46, 1);
    r.position.set(sx * 0.15, -0.52, sz * 0.15);
    r.rotation.z = sx * 0.18;
    r.rotation.x = -sz * 0.18;
    g.add(r);
  }
  // little forward swivel gun
  const gun = new THREE.Mesh(UNIT_BOX, new THREE.MeshStandardMaterial({ color: 0x2f3436, roughness: 0.45, metalness: 0.6 }));
  gun.scale.set(0.07, 0.07, 0.5);
  gun.position.set(0.2, -0.64, 0.08);
  g.add(gun);
  return g;
}

function buildEscortZeppelinModel(envMap, accent) {
  if (!unitCache.zeppEnvGeo) {
    unitCache.zeppEnvGeo = new THREE.SphereGeometry(1, 30, 18);
    unitCache.zeppEnvGeo.rotateZ(Math.PI / 2);
    const shape = new THREE.Shape();
    shape.moveTo(1.6, 0.5);
    shape.lineTo(2.2, 1.28);
    shape.lineTo(3.0, 1.05);
    shape.lineTo(2.65, 0.34);
    shape.closePath();
    unitCache.zeppFinGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: false, steps: 1 });
    unitCache.zeppFinGeo.translate(0, 0, -0.03);
  }
  const g = new THREE.Group();
  const envMat = new THREE.MeshStandardMaterial({ map: envMap, color: 0xf2e8d7, roughness: 0.93 });
  const env = new THREE.Mesh(unitCache.zeppEnvGeo, envMat);
  env.scale.set(2.55, 0.95, 0.92);
  env.castShadow = true;
  g.add(env);
  const accentMat = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.8, metalness: 0.2 });
  const accentDark = new THREE.MeshStandardMaterial({ color: new THREE.Color(accent).multiplyScalar(0.62), roughness: 0.82, side: THREE.DoubleSide });
  // painted livery bands wrapped around the hull
  for (const bx of [-0.5, 0.72]) {
    const band = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.055, 6, 30), accentMat);
    band.rotation.y = Math.PI / 2;
    band.position.x = bx;
    band.scale.set(1, 0.98, 0.94);
    g.add(band);
  }
  for (let k = 0; k < 4; k++) {
    const fin = new THREE.Mesh(unitCache.zeppFinGeo, accentDark);
    fin.rotation.x = (k * Math.PI) / 2;
    g.add(fin);
  }
  const iron = new THREE.MeshStandardMaterial({ color: 0x39322f, roughness: 0.58, metalness: 0.55 });
  for (const sx of [-0.85, 0.35]) {
    const strut = new THREE.Mesh(UNIT_BOX, iron);
    strut.scale.set(0.055, 0.8, 0.055);
    strut.position.set(sx, -0.95, 0);
    g.add(strut);
  }
  const keel = new THREE.Mesh(UNIT_BOX, iron);
  keel.scale.set(2.2, 0.12, 0.26);
  keel.position.set(-0.2, -0.98, 0);
  g.add(keel);
  const gondola = new THREE.Mesh(UNIT_BOX, iron);
  gondola.scale.set(1.3, 0.34, 0.5);
  gondola.position.set(-0.25, -1.32, 0);
  gondola.castShadow = true;
  g.add(gondola);
  const cabin = new THREE.Mesh(UNIT_BOX, new THREE.MeshStandardMaterial({ color: 0x6b5a46, roughness: 0.9 }));
  cabin.scale.set(0.8, 0.28, 0.57);
  cabin.position.set(-0.55, -1.56, 0);
  g.add(cabin);
  const window = new THREE.Mesh(UNIT_BOX, new THREE.MeshBasicMaterial({ color: 0xffcf7d }));
  window.scale.set(0.42, 0.1, 0.04);
  window.position.set(-0.55, -1.55, 0.3);
  g.add(window);
  const props = [];
  for (const sx of [0.42, 1.55]) {
    const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.55, 10), iron);
    nac.rotation.x = Math.PI / 2;
    nac.position.set(sx, -0.74, 0.18);
    g.add(nac);
    const prop = new THREE.Group();
    prop.position.set(sx, -0.74, 0.48);
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Mesh(UNIT_BOX, new THREE.MeshStandardMaterial({ color: 0x9a8162, roughness: 0.9 }));
      blade.scale.set(0.07, 0.46, 0.03);
      blade.position.y = 0.22;
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI * 2) / 3;
      arm.add(blade);
      prop.add(arm);
    }
    g.add(prop);
    props.push(prop);
  }
  const beacon = new THREE.Mesh(UNIT_SPHERE_LO, new THREE.MeshBasicMaterial({ color: 0xff7d55 }));
  beacon.scale.setScalar(0.055);
  beacon.position.set(-2.52, 0.06, 0);
  g.add(beacon);
  g.userData.props = props;
  return g;
}

export class Game {
  constructor() {
    this.canvas = document.getElementById("scene");
    this.options = this.readOptions();
    this.hardVoyage = false;
    try {
      if (sessionStorage.getItem("rootborne-hard") === "1") {
        this.hardVoyage = true;
        sessionStorage.removeItem("rootborne-hard");
      }
    } catch (_) {}
    this.touchMode = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    this.wind = { x: 1, z: 0, strength: 0.45, angle: 0.5, t: 0, streakT: 0 };
    this.cloudBanks = [];
    this._pauseOpen = false;
    this.ui = new UI();
    this.audio = new AudioEngine();
    this.audio.muted = !!this.options.mute;
    this.keys = new Set();
    this.timer = new THREE.Timer();
    this.timer.connect(document);
    this.aniso = 8;
    this.scenic = [];
    this.ropes = [];
    this.boarderFx = null;
    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this._tmp = new THREE.Vector3();
    this._tmp2 = new THREE.Vector3();
    this._tmpQ = new THREE.Quaternion();
    this.pointerState = { active: false, moved: false, x: 0, y: 0, lastX: 0, lastY: 0, pointers: new Map(), pinchDist: 0 };
    this.isPortrait = window.innerWidth / window.innerHeight < 0.82;

    this.initRenderer();
    this.initAssets();
    this.gfx = initGfx(this);
    this.initWorldObjects();
    this.initCloudBanks();
    this.initState();
    this.bindUI();
    this.bindInput();
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.applyOptions();
    this.refreshSaveUI();
    this.ui.setMode("title");
    this.renderer.setAnimationLoop(() => this.frame());
    requestAnimationFrame(() => requestAnimationFrame(() => this.ui.hideLoader()));
  }

  initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: "high-performance",
      stencil: false,
      alpha: false,
    });
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.6);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.15, 1600);
    this.camera.position.set(8, 32, 22);

    const w = window.innerWidth;
    const h = window.innerHeight;
    const rt = new THREE.WebGLRenderTarget(Math.round(w * this.dpr), Math.round(h * this.dpr), {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(w, h);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.3, 0.52, 0.88);
    this.composer.addPass(this.bloomPass);
    this.gradePass = new ShaderPass(GradeShader);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(new OutputPass());
  }

  initAssets() {
    this.aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const aniso = this.aniso;
    const assets = {
      asphalt: createAsphaltTexture(aniso),
      siding: createSidingTexture(aniso),
      shingle: createShingleTexture(aniso),
      concrete: createConcreteTexture(aniso),
      wood: createWoodTexture(aniso),
      brick: createBrickTexture(aniso),
      rock: createRockTexture(5, aniso),
      ground: createGroundTexture(aniso),
      clouds: [createCloudTexture(11), createCloudTexture(23), createCloudTexture(37), createCloudTexture(53)],
      smoke: createSmokeTexture(),
      glow: createGlowTexture(),
    };
    this.assets = assets;
    const flagTexture = createFlagTexture(PLAYER_LOOK.flagAccent, PLAYER_LOOK.flagField, true, 5, aniso);
    this.player = createFloatingNeighborhood({
      look: { ...PLAYER_LOOK, id: "harrow" },
      seed: 5,
      scale: 1,
      detail: "full",
      assets,
      flagTexture,
    });
    this.player.flagTexture = flagTexture;
    this.player.root.position.set(0, 22, 0);
    this.scene.add(this.player.root);
    assets.envPlayerMap = this.player.rig.envMat.map;
    this.world = createWorld(this.scene, this.renderer, assets);
    this.fx = new Effects(this.scene, { smokeTex: assets.smoke, glowTex: assets.glow });
  }

  makeScenic(lookIndex, seed, scale, position, phase, tintLook = null) {
    const base = tintLook || RIVALS[lookIndex];
    const look = { ...base, id: `scenic-${seed}`, seed };
    const flagTexture = createFlagTexture(look.flagAccent, look.flagField, true, seed, this.aniso);
    const island = createFloatingNeighborhood({ look, seed, scale, detail: "scenic", assets: this.assets, flagTexture });
    island.root.position.copy(position);
    island.root.rotation.y = phase * 0.7;
    this.scene.add(island.root);
    this.scenic.push({ island, root: island.root, baseY: position.y, baseX: position.x, baseZ: position.z, phase, yaw: phase * 0.7 });
  }

  initWorldObjects() {
    // far, peaceable-looking blocks to fill the horizon
    this.makeScenic(2, 43, 1.0, new THREE.Vector3(-66, 36, -128), 1.2);
    this.makeScenic(1, 61, 1.12, new THREE.Vector3(86, 41, -168), 2.7, {
      ...RIVALS[1],
      envelope: { ...RIVALS[2].envelope, base: "#b4a68f", panel: "#c6b79f", stripe: "#8a6f4f" },
      accent: "#c09a62",
      flagAccent: "#c09a62",
      flagField: "#3d4750",
    });
    this.makeScenic(0, 79, 0.82, new THREE.Vector3(-118, 43, -196), 4.1);

    this.titleRival = this.makeRivalEntity(0, { x: 13.0, y: 26.2, z: -57 });
    this.titleRival.orbitDir = 1;
    this.titleRival.orbitAngle = Math.atan2(-57, 13.0);
  }

  // Drifting cloud banks that hide a block from the other side's guns.
  initCloudBanks() {
    const specs = [
      { x: -14, y: WEATHER.CLOUD_Y + 0.4, z: -6, r: WEATHER.CLOUD_RADIUS },
      { x: 13, y: WEATHER.CLOUD_Y + 1.4, z: -17, r: WEATHER.CLOUD_RADIUS - 0.2 },
      { x: -3, y: WEATHER.CLOUD_Y - 0.5, z: 11, r: WEATHER.CLOUD_RADIUS - 0.6 },
    ];
    specs.forEach((sp, bi) => {
      const group = new THREE.Group();
      const puffs = [];
      const n = 5;
      for (let i = 0; i < n; i++) {
        const m = new THREE.SpriteMaterial({
          map: this.assets.clouds[(bi + i) % this.assets.clouds.length],
          color: i % 2 ? 0xf4e6d0 : 0xe9dcc8,
          transparent: true,
          opacity: 0.74,
          depthWrite: false,
        });
        const s = new THREE.Sprite(m);
        const a = (i / n) * Math.PI * 2;
        s.position.set(Math.cos(a) * sp.r * 0.55, (i % 2 ? 1.1 : -0.9) * 0.4, Math.sin(a) * sp.r * 0.45);
        s.scale.set(sp.r * 3.0, sp.r * 0.95, 1);
        s.material.rotation = (i - 2) * 0.12;
        group.add(s);
        puffs.push(s);
      }
      group.position.set(sp.x, sp.y, sp.z);
      this.scene.add(group);
      this.cloudBanks.push({ group, puffs, x: sp.x, y: sp.y, z: sp.z, r: sp.r, phase: bi * 2.1 });
    });
  }

  // Wind pushes both blocks, and cloud banks block line of sight in a fight.
  updateWeather(dt, t) {
    const st = this.state;
    const w = this.wind;
    w.t += dt;
    w.angle += dt * (0.05 + 0.03 * Math.sin(t * 0.07));
    w.strength = THREE.MathUtils.clamp(0.5 + 0.32 * Math.sin(t * 0.21 + 1.3) + 0.18 * Math.sin(t * 0.53), 0.12, 1);
    w.x = Math.cos(w.angle);
    w.z = Math.sin(w.angle);
    for (const cb of this.cloudBanks) {
      cb.x += w.x * 0.55 * (0.5 + w.strength) * dt;
      cb.z += w.z * 0.55 * (0.5 + w.strength) * dt;
      if (cb.x > 38) cb.x = -38;
      else if (cb.x < -38) cb.x = 38;
      if (cb.z > 32) cb.z = -32;
      else if (cb.z < -32) cb.z = 32;
      cb.group.position.set(cb.x, cb.y + Math.sin(t * 0.22 + cb.phase) * 0.5, cb.z);
      for (let i = 0; i < cb.puffs.length; i++) cb.puffs[i].material.rotation += dt * 0.01 * (i % 2 ? 1 : -1);
    }
    // wind streaks so the drift reads in play
    w.streakT -= dt;
    if (w.streakT <= 0) {
      w.streakT = 0.24;
      const p = this.player.root.position;
      const bx = p.x - w.x * rr(Math.random, 8, 16) + rr(Math.random, -9, 9);
      const bz = p.z - w.z * rr(Math.random, 8, 16) + rr(Math.random, -9, 9);
      const by = p.y + rr(Math.random, -1.5, 3.5);
      this.fx.smoke(bx, by, bz, {
        color: 0xd9cdbb,
        size: 0.34,
        up: 0.04,
        speed: 0.2,
        spread: 0.5,
        life: 1.5,
        alpha: 0.16,
        growth: 0.9,
        vx: w.x * (4 + w.strength * 5),
        vz: w.z * (4 + w.strength * 5),
        gravity: 0,
        drag: 0.1,
      });
    }
    // line of sight: only matters while free to shoot (combat mode)
    st.cloudCover = null;
    const r = st.rival;
    if (r && r.root && !r.removed && st.mode === "combat" && !r.entering) {
      const p = this.player.root.position;
      const rp = r.root.position;
      for (const cb of this.cloudBanks) {
        if (Math.abs(cb.y - (rp.y + 1.4)) > WEATHER.CLOUD_REACH) continue;
        if (Math.hypot(rp.x - cb.x, rp.z - cb.z) < cb.r * WEATHER.CLOUD_VIS) {
          st.cloudCover = "rival";
          break;
        }
        if (Math.hypot(p.x - cb.x, p.z - cb.z) < cb.r * WEATHER.CLOUD_VIS) {
          st.cloudCover = "player";
          break;
        }
        const sx = rp.x - p.x;
        const sz = rp.z - p.z;
        const len2 = sx * sx + sz * sz || 1;
        const u = ((cb.x - p.x) * sx + (cb.z - p.z) * sz) / len2;
        if (u > 0.08 && u < 0.92) {
          const cx = p.x + sx * u;
          const cz = p.z + sz * u;
          if (Math.hypot(cx - cb.x, cz - cb.z) < cb.r * 0.7) {
            st.cloudCover = "between";
            break;
          }
        }
      }
    }
  }

  hostileLine(r) {
    const parts = ["Hostile block inbound"];
    if (this.state.hard) parts.push("hard voyage");
    if (r && r.data && r.data.tactic) parts.push(r.data.tactic.short);
    return parts.join(" · ");
  }

  makeRivalEntity(index, placement = null) {
    const data = this.rivalData(index);
    const look = { ...data, id: data.id, seed: data.seed };
    const flagTexture = createFlagTexture(data.flagAccent, data.flagField, true, data.seed, this.aniso);
    const island = createFloatingNeighborhood({
      look,
      seed: data.seed,
      scale: data.scale,
      detail: "full",
      assets: this.assets,
      flagTexture,
    });
    island.flagTexture = flagTexture;
    this.scene.add(island.root);
    const hitProxy = new THREE.Mesh(
      createPlateauHitGeometry(data.seed),
      new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })
    );
    island.islandRoot.add(hitProxy);
    const ent = {
      index,
      data,
      island,
      root: island.root,
      flagTexture,
      hitProxy,
      active: false,
      removed: false,
      hull: data.hull,
      maxHull: data.hull,
      militiaMax: data.militia,
      militia: data.militia,
      crippled: false,
      entering: 0,
      enterDur: 0,
      enterFrom: new THREE.Vector3(),
      enterAngleFrom: 0,
      orbitAngle: -0.61,
      orbitDir: 1,
      orbitRadius: data.orbitRadius,
      vel: new THREE.Vector3(),
      prevPos: new THREE.Vector3(),
      fireTimer: 2.8,
      hitShake: 0,
      tetherDir: new THREE.Vector3(1, 0, 0),
      age: 0,
      smokeT: 0,
      enterSmokeT: 0,
      warn: null,
      volleyCount: 0,
      cutT: null,
      cutWarned: false,
      raidT: DEFENSE.FIRST_RAID + index * 2,
      raidWarn: 0,
    };
    if (placement) {
      ent.root.position.set(placement.x, placement.y, placement.z);
      ent.prevPos.copy(ent.root.position);
    }
    return ent;
  }

  initState() {
    const st = {
      mode: "title",
      paused: false,
      hard: !!this.hardVoyage,
      rivalIndex: 0,
      rival: this.titleRival,
      captured: 0,
      districts: 1,
      maxHull: 100,
      hull: 100,
      foundation: 100,
      fittings: [],
      stats: freshStats(),
      playTime: 0,
      saveT: 0,
      defend: null,
      cloudCover: null,
      burn: null,
      resources: { ...GAME.START_RESOURCES },
      crewCap: 28,
      altitude: 22,
      vel: new THREE.Vector3(),
      verticalHold: 0,
      lift: 94,
      weight: 74,
      inFlak: false,
      boosting: false,
      flakTimer: 1.2,
      flakWarned: false,
      cooldowns: { cannons: 0, balloon: 0, zeppelin: 0, grapple: 0 },
      activeBalloons: [],
      activeZeppelins: [],
      grapple: null,
      boarding: null,
      dock: null,
      lastDock: null,
      shake: 0,
      warned40: false,
      exhaustT: 0,
      victoryShown: false,
      modalTimer: 0,
      startTime: 0,
      defeatReason: null,
      flakLogT: 0,
    };
    this.state = st;
    this.cam = {
      az: 0.36,
      el: 0.17,
      r: 25,
      target: new THREE.Vector3(-2.2, 27.2, -3.6),
      zoom: 0,
      userAz: 0.36,
      userEl: 0.17,
      userInteracted: false,
      fov: 42,
    };
    this.updateDerived();
  }

  updateDerived() {
    const st = this.state;
    st.lift = 94 + 10 * st.captured;
    st.weight = 38 + 36 * (st.foundation / 100) + 14 * st.captured;
  }

  equilibriumAltitude(hold = 0) {
    const st = this.state;
    const eq = GAME.ALT_BASE + (st.lift - st.weight) * GAME.ALT_PER_DIFF + hold * 5.2;
    return THREE.MathUtils.clamp(eq, GAME.ALT_MIN, GAME.ALT_MAX);
  }

  /* ---------- UI and input wiring ---------- */

  bindUI() {
    this.ui.touch = this.touchMode;
    this.ui.bind({
      start: () => this.beginVoyage(),
      continue: () => this.resumeVoyage(),
      pause: () => this.openPause(),
      coachSkip: () => this.finishCoach(),
      action: (key) => this.handleAction(key),
      zone: (idx) => this.chooseLandingZone(idx),
      workshop: (key) => this.tryWorkshop(key),
      sound: () => this.toggleSound(),
      modalOpen: () => {
        if ((this.isActiveMode() || this.state.mode === "skyline") && this.ui.modalCloseable) this.state.paused = true;
      },
      modalClose: () => {
        this._pauseOpen = false;
        if (!this.ui.modalOpen) this.state.paused = false;
      },
      modalAction: (action) => {
        if (action === "help") this.ui.openHelp();
      },
      hold: (code, active) => {
        if (active) this.keys.add(code);
        else this.keys.delete(code);
      },
    });
  }

  toggleSound() {
    this.toggleOption("mute");
  }

  /* ---------- options, fittings, save and pause ---------- */

  readOptions() {
    const def = { mute: false, camSpeed: 1, reducedMotion: false, tutorialDone: false };
    let stored = null;
    try {
      const raw = localStorage.getItem(OPTIONS_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch (_) {
      stored = null;
    }
    if (stored && typeof stored === "object") {
      def.mute = !!stored.mute;
      def.camSpeed = [0.6, 1, 1.5].includes(stored.camSpeed) ? stored.camSpeed : 1;
      def.reducedMotion = !!stored.reducedMotion;
      def.tutorialDone = !!stored.tutorialDone;
    } else if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      def.reducedMotion = true;
    }
    return def;
  }

  writeOptions() {
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify(this.options));
    } catch (_) {}
  }

  applyOptions() {
    const o = this.options;
    if (typeof this.audio.setMuted === "function") this.audio.setMuted(!!o.mute);
    else this.audio.muted = !!o.mute;
    const btn = document.getElementById("btn-sound");
    if (btn) {
      btn.classList.toggle("is-muted", !!o.mute);
      btn.setAttribute("aria-label", o.mute ? "Unmute sound" : "Mute sound");
    }
    if (this.gradePass) {
      this.gradePass.uniforms.uGrain.value = o.reducedMotion ? 0.006 : 0.026;
      this.gradePass.uniforms.uVignette.value = o.reducedMotion ? 0.5 : 0.62;
    }
    if (this.bloomPass) this.bloomPass.strength = o.reducedMotion ? 0.2 : 0.3;
    document.body.classList.toggle("reduced-motion", !!o.reducedMotion);
  }

  camLabel() {
    const s = this.options.camSpeed;
    return s < 0.8 ? "Slow" : s > 1.2 ? "Fast" : "Normal";
  }

  toggleOption(which) {
    const o = this.options;
    if (which === "mute") {
      o.mute = !o.mute;
    } else if (which === "cam") {
      const seq = [1, 0.6, 1.5];
      const i = seq.indexOf(o.camSpeed);
      o.camSpeed = seq[(i + 1) % seq.length];
    } else if (which === "motion") {
      o.reducedMotion = !o.reducedMotion;
    } else {
      return null;
    }
    this.applyOptions();
    this.writeOptions();
    if (which === "mute" && !o.mute) {
      this.audio.init();
      this.audio.ui();
    }
    return { mute: o.mute, reducedMotion: o.reducedMotion, camLabel: this.camLabel() };
  }

  openPause() {
    const st = this.state;
    if (this.ui.modalOpen || st.mode === "title" || !(this.isActiveMode() || st.mode === "skyline")) return;
    this._pauseOpen = true;
    this.ui.openPause(
      { options: { ...this.options }, camLabel: this.camLabel(), inSkyline: st.mode === "skyline", hard: !!st.hard, touch: this.touchMode },
      {
        toggle: (which) => this.toggleOption(which),
        restart: () => this.restartAfter(false),
        newVoyage: (hard) => this.restartAfter(!!hard),
      }
    );
  }

  hasFitting(id) {
    return this.state.fittings.includes(id);
  }

  balloonCap() {
    return 4 + (this.hasFitting("balloon") ? 1 : 0);
  }

  boardCost() {
    return Math.max(1, GAME.COSTS.board.supplies - (this.hasFitting("board") ? 2 : 0));
  }

  grapeCooldown() {
    return BOARDING.GRAPESHOT_COOLDOWN * (this.hasFitting("powder") ? 0.72 : 1);
  }

  grapeBonus() {
    return this.hasFitting("grapeshot") ? 1 : 0;
  }

  rivalData(index) {
    const base = RIVALS[index];
    if (!this.hardVoyage) return base;
    const H = GAME.HARD;
    return {
      ...base,
      hull: Math.round(base.hull * H.hull),
      militia: Math.ceil(base.militia * H.militia),
      shellDamage: Math.round(base.shellDamage * H.damage * 100) / 100,
      fireCooldown: Math.round(base.fireCooldown * H.cooldown * 100) / 100,
      loot: {
        scrap: Math.round(base.loot.scrap * H.loot),
        supplies: Math.round(base.loot.supplies * H.loot),
        fuel: Math.round(base.loot.fuel * H.loot),
      },
    };
  }

  offerFittings() {
    const owned = new Set(this.state.fittings);
    const pool = FITTINGS.filter((f) => !owned.has(f.id));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, 2);
  }

  applyFitting(id, { silent = false } = {}) {
    const st = this.state;
    const f = FITTINGS.find((x) => x.id === id);
    if (!f || st.fittings.includes(id)) return false;
    st.fittings.push(id);
    if (id === "braces") {
      st.maxHull += 20;
      st.hull = Math.min(st.maxHull, st.hull + 20);
    }
    if (!silent) this.ui.log(`Fitting taken: ${f.name}. ${f.desc}`, "good");
    return true;
  }

  readSave() {
    try {
      const raw = localStorage.getItem(RUN_SAVE_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || s.v !== 2 || typeof s.rivalIndex !== "number" || s.rivalIndex < 0 || s.rivalIndex >= RIVALS.length) return null;
      if ((s.captured || 0) >= RIVALS.length) return null;
      return s;
    } catch (_) {
      return null;
    }
  }

  refreshSaveUI() {
    const s = this.readSave();
    const label = s ? `Continue voyage · ${RIVALS[s.rivalIndex]?.name || "Rival block"}` : "";
    this.ui.setContinue(label);
    this.ui.setStartLabel(s ? "New voyage" : "Set sail");
  }

  clearSave() {
    try {
      localStorage.removeItem(RUN_SAVE_KEY);
    } catch (_) {}
    this.refreshSaveUI();
  }

  writeSave() {
    const st = this.state;
    const r = st.rival;
    if (st.mode === "title" || !r || !r.root || r.removed) return;
    if (!(st.mode === "combat" || st.mode === "pulling" || st.mode === "latched")) return;
    if (st.boarding || st.defend) return;
    const snap = {
      v: 2,
      rivalIndex: st.rivalIndex,
      captured: st.captured,
      districts: st.districts,
      maxHull: st.maxHull,
      hull: st.hull,
      foundation: st.foundation,
      resources: { ...st.resources },
      crewCap: st.crewCap,
      altitude: st.altitude,
      fittings: [...st.fittings],
      hard: !!st.hard,
      playTime: st.playTime || 0,
      stats: { ...st.stats },
      rival: {
        hull: r.hull,
        militia: r.militia,
        crippled: !!r.crippled,
        orbitAngle: r.orbitAngle,
        orbitDir: r.orbitDir,
        x: r.root.position.x,
        y: r.root.position.y,
        z: r.root.position.z,
        raidT: r.raidT ?? DEFENSE.FIRST_RAID,
      },
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(RUN_SAVE_KEY, JSON.stringify(snap));
    } catch (_) {}
    this.refreshSaveUI();
  }

  // after a win: store the start of the next encounter (or clear the save when the voyage is done)
  writeNextSave() {
    const st = this.state;
    if (st.captured >= RIVALS.length) {
      this.clearSave();
      return;
    }
    const snap = {
      v: 2,
      rivalIndex: st.captured,
      captured: st.captured,
      districts: st.districts,
      maxHull: st.maxHull,
      hull: st.hull,
      foundation: st.foundation,
      resources: { ...st.resources },
      crewCap: st.crewCap,
      altitude: st.altitude,
      fittings: [...st.fittings],
      hard: !!st.hard,
      playTime: st.playTime || 0,
      stats: { ...st.stats },
      rival: null,
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(RUN_SAVE_KEY, JSON.stringify(snap));
    } catch (_) {}
    this.refreshSaveUI();
  }

  bindInput() {
    const canvas = this.canvas;
    const ps = this.pointerState;
    const wakeAudio = () => this.audio.init();
    window.addEventListener("pointerdown", wakeAudio, { once: true, capture: true });
    window.addEventListener("keydown", wakeAudio, { once: true, capture: true });
    // pause and Esc are handled in the capture phase so the UI's own Esc close cannot reopen the menu
    window.addEventListener(
      "keydown",
      (e) => {
        if (e.code === "KeyP" && !e.repeat) {
          if (this.ui.modalOpen) {
            if (this._pauseOpen && this.ui.modalCloseable) this.ui.closeModal();
          } else if (this.state.mode !== "title") {
            this.openPause();
          }
          e.preventDefault();
          e.stopImmediatePropagation();
        } else if (e.code === "Escape" && !e.repeat) {
          if (this.ui.modalOpen) {
            if (this.ui.modalCloseable) this.ui.closeModal();
          } else if (this.state.mode !== "title") {
            this.openPause();
          } else {
            return;
          }
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true
    );
    canvas.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") this.touchMode = true;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
      ps.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ps.pointers.size === 1) {
        ps.active = true;
        ps.moved = false;
        ps.x = e.clientX;
        ps.y = e.clientY;
        ps.lastX = e.clientX;
        ps.lastY = e.clientY;
      } else if (ps.pointers.size === 2) {
        const [a, b] = [...ps.pointers.values()];
        ps.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        ps.active = false;
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!ps.pointers.has(e.pointerId)) return;
      ps.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ps.pointers.size === 2) {
        const [a, b] = [...ps.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (ps.pinchDist > 0) {
          this.cam.zoom = THREE.MathUtils.clamp(this.cam.zoom - (d - ps.pinchDist) * 0.05 * (this.options.camSpeed || 1), -7.5, 13);
        }
        ps.pinchDist = d;
        return;
      }
      if (!ps.active) return;
      const dx = e.clientX - ps.lastX;
      const dy = e.clientY - ps.lastY;
      ps.lastX = e.clientX;
      ps.lastY = e.clientY;
      if (!ps.moved && Math.hypot(e.clientX - ps.x, e.clientY - ps.y) > 5) ps.moved = true;
      if (ps.moved) {
        const cs = this.options.camSpeed || 1;
        this.cam.userAz -= dx * 0.0052 * cs;
        this.cam.userEl = THREE.MathUtils.clamp(this.cam.userEl + dy * 0.0038 * cs, -0.03, 0.78);
        this.cam.userInteracted = true;
      }
    });
    const endPointer = (e) => {
      if (!ps.pointers.has(e.pointerId)) return;
      ps.pointers.delete(e.pointerId);
      if (ps.pointers.size < 2) ps.pinchDist = 0;
      if (ps.pointers.size === 0) {
        const wasClick = ps.active && !ps.moved && e.type === "pointerup";
        ps.active = false;
        if (wasClick) this.handleCanvasClick(e);
      }
    };
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const d = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 90);
        this.cam.zoom = THREE.MathUtils.clamp(this.cam.zoom + d * 0.03 * (this.options.camSpeed || 1), -7.5, 13);
      },
      { passive: false }
    );

    const keyCodes = new Set([
      "KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
      "Space", "ShiftLeft", "ShiftRight",
    ]);
    window.addEventListener("keydown", (e) => {
      if (e.code === "KeyM" && !e.repeat) {
        this.toggleSound();
        return;
      }
      if (this.ui.modalOpen) return;
      if (keyCodes.has(e.code)) {
        if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
        this.keys.add(e.code);
      }
      if (e.repeat) return;
      if (this.state.mode === "title") {
        if (e.code === "Enter") this.beginVoyage();
        return;
      }
      if (!this.isActiveMode() || this.state.paused) return;
      const bd = this.state.boarding;
      if (this.state.mode === "boarding" && bd && bd.phase === "deploy") {
        if (e.code === "Digit1" || e.code === "Numpad1") { this.chooseLandingZone(0); return; }
        if (e.code === "Digit2" || e.code === "Numpad2") { this.chooseLandingZone(1); return; }
        if (e.code === "Digit3" || e.code === "Numpad3") { this.chooseLandingZone(2); return; }
      }
      switch (e.code) {
        case "KeyF":
          this.tryFireCannons();
          break;
        case "KeyR":
          this.tryGrapple();
          break;
        case "KeyB":
          this.tryBoard();
          break;
        case "Digit1":
        case "Numpad1":
          this.launchBalloon();
          break;
        case "Digit2":
        case "Numpad2":
          this.launchZeppelin();
          break;
        case "KeyC":
          this.tryWorkshop("repair");
          break;
        case "KeyV":
          this.tryWorkshop("ground");
          break;
        case "KeyX":
          this.tryWorkshop("crew");
          break;
      }
    });
    window.addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener("blur", () => this.keys.clear());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this.keys.clear();
        if (this.isActiveMode() && !this.state.boarding && !this.state.defend) this.writeSave();
      }
    });
    window.addEventListener("pagehide", () => {
      if (this.isActiveMode() && !this.state.boarding && !this.state.defend) this.writeSave();
    });
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.isPortrait = w / h < 0.82;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  handleCanvasClick(e) {
    if (this.state.mode === "title" || this.state.paused || this.ui.modalOpen) return;
    if (!this.isActiveMode()) return;
    const zoneRect = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - zoneRect.left) / zoneRect.width) * 2 - 1, -((e.clientY - zoneRect.top) / zoneRect.height) * 2 + 1);
    const bNow = this.state.boarding;
    if (this.state.mode === "boarding" && bNow && bNow.phase === "deploy" && this.boarderFx && this.boarderFx.markerHits.length) {
      this.raycaster.setFromCamera(this.ndc, this.camera);
      const zoneHits = this.raycaster.intersectObjects(this.boarderFx.markerHits, false);
      if (zoneHits.length) {
        this.chooseLandingZone(zoneHits[0].object.userData.zone);
        return;
      }
    }
    const r = this.state.rival;
    if (!r || !r.root || r.removed) return;
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObject(r.hitProxy, false);
    if (hits.length > 0) this.tryFireCannons();
  }

  handleAction(key) {
    if (this.state.mode === "title" || this.state.paused || this.ui.modalOpen) return;
    if (!this.isActiveMode()) return;
    switch (key) {
      case "cannons":
        this.tryFireCannons();
        break;
      case "balloon":
        this.launchBalloon();
        break;
      case "zeppelin":
        this.launchZeppelin();
        break;
      case "grapple":
        this.tryGrapple();
        break;
      case "board":
        this.tryBoard();
        break;
    }
  }

  isActiveMode(mode = this.state.mode) {
    return mode === "combat" || mode === "pulling" || mode === "latched" || mode === "boarding" || mode === "defend";
  }

  keyDown(...codes) {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  setPlayMode(mode) {
    this.state.mode = mode;
    const visual = mode === "title" ? "title" : mode === "victory" ? "victory" : mode === "defeat" ? "defeat" : "playing";
    this.ui.setMode(visual);
    if (visual !== "playing") this.keys.clear();
  }

  /* ---------- main loop and ambience ---------- */

  musicTarget() {
    const st = this.state;
    if (st.paused) return null;
    const m = st.mode;
    if (m === "title" || m === "defeat") return "quiet";
    if (m === "boarding" || m === "defend") return "clash";
    if (m === "victory" || m === "skyline") return "cruise";
    if (this.isActiveMode()) {
      const r = st.rival;
      const d = r && r.root ? this.rivalDistance() : 99;
      return d > GAME.CANNON_RANGE || (r && r.entering > 0) ? "cruise" : "combat";
    }
    return "quiet";
  }

  frame() {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const t = this.timer.getElapsed();
    this.ambientTime = t;
    this.updateAmbient(dt, t);
    const mt = this.musicTarget();
    if (mt) this.audio.setMusicMode?.(mt);
    if (!this.state.paused) {
      this.updateGame(dt, t);
      // freeze shells, particles and their arrival callbacks while a menu pauses the fight
      this.fx.update(dt, t, this.renderer.domElement.height);
    }
    this.updateCamera(dt, t);
    this.updateHud(t);
    this.gradePass.uniforms.uTime.value = t;
    this.gfx.update(dt, t);
    if (!this.gfx.render()) this.composer.render();
  }

  updateAmbient(dt, t) {
    const st = this.state;
    const p = this.player;
    this.world.update(dt, t, this.camera);

    const speed = Math.hypot(st.vel.x, st.vel.z);
    p.update(dt, t, { propeller: 1 + Math.min(1.4, speed * 0.24) });
    const instab = 1 + (1 - st.foundation / 100) * 1.5 + (st.foundation < 20 ? 0.4 : 0);
    p.body.position.y = Math.sin(t * 0.62) * 0.07 + (st.foundation < 35 ? Math.sin(t * 2.2) * 0.025 : 0);
    p.body.rotation.z = Math.sin(t * 0.47 + 0.5) * 0.012 * instab + THREE.MathUtils.clamp(-st.vel.x * 0.018, -0.085, 0.085);
    p.body.rotation.x = Math.sin(t * 0.36) * 0.009 * instab + THREE.MathUtils.clamp(st.vel.z * 0.014, -0.065, 0.065);

    for (const s of this.scenic) {
      s.root.position.y = s.baseY + Math.sin(t * 0.42 + s.phase) * 0.28;
      s.root.position.x = s.baseX + Math.sin(t * 0.05 + s.phase) * 1.5;
      s.root.rotation.y = s.yaw + Math.sin(t * 0.08 + s.phase) * 0.07;
      s.island.update(dt, t, { propeller: 0.9 });
    }

    const r = st.rival;
    if (r && !r.removed) {
      const spd = Math.hypot(r.vel.x, r.vel.z);
      r.island.update(dt, t, { propeller: (r.crippled ? 0.5 : 1) + Math.min(0.9, spd * 0.2) });
      r.hitShake = THREE.MathUtils.damp(r.hitShake, 0, 5.5, dt);
      const sh = r.hitShake;
      r.island.body.position.y = Math.sin(t * 0.58 + r.data.seed) * 0.08 + sh * Math.sin(t * 46) * 0.08;
      r.island.body.rotation.z = Math.sin(t * 0.44 + r.data.seed) * 0.013 * (r.crippled ? 1.9 : 1) + sh * Math.sin(t * 39 + 1.3) * 0.03;
      r.island.body.rotation.x = Math.sin(t * 0.36 + r.data.seed * 2) * 0.01 + sh * Math.sin(t * 44 + 0.4) * 0.024;
      if (st.mode === "title") r.island.aim(null, dt, false);
      // fires and damage smoke
      if (r.active && !r.removed) {
        r.smokeT -= dt;
        if (r.smokeT <= 0) {
          const frac = r.hull / r.maxHull;
          if (r.crippled) r.smokeT = 0.2;
          else if (frac < 0.5) r.smokeT = 0.24 + frac * 0.3;
          else r.smokeT = 0.55;
          if (r.crippled || frac < 0.55) {
            const wp = r.root.position;
            const off = new THREE.Vector3(rr(Math.random, -3.6, 3.6), rr(Math.random, 0.4, 2.4), rr(Math.random, -2.6, 2.6)).multiplyScalar(r.data.scale);
            this.fx.smoke(wp.x + off.x, wp.y + off.y, wp.z + off.z, {
              count: r.crippled ? 3 : 1 + (frac < 0.3 ? 1 : 0),
              color: frac < 0.3 ? 0x433b35 : 0x635b53,
              size: 1.5,
              up: 1.5,
              speed: 0.8,
              spread: 0.5,
              life: 2.1,
              alpha: 0.4,
              growth: 2.6,
            });
            if (r.crippled && Math.random() < 0.6) {
              this.fx.glow(wp.x + off.x, wp.y + off.y - 0.4, wp.z + off.z, { count: 2, colors: [0xffb057, 0xff7b3c, 0xffd98a], size: 0.45, speed: 1.4, life: 0.5, gravity: -0.2 });
            }
          }
        }
      }
    }

    // player damage smoke when hull is low
    if (this.isActiveMode() || st.mode === "victory") {
      st.smokeT = (st.smokeT ?? 0) - dt;
      if (st.smokeT <= 0) {
        st.smokeT = 0.3;
        const frac = st.hull / st.maxHull;
        if (frac < 0.5) {
          const wp = p.root.position;
          this.fx.smoke(wp.x + rr(Math.random, -3.4, 3.4), wp.y + rr(Math.random, 0.6, 2.2), wp.z + rr(Math.random, -2.4, 2.4), {
            count: 2,
            color: frac < 0.28 ? 0x3f3832 : 0x625950,
            size: 1.35,
            up: 1.4,
            speed: 0.7,
            spread: 0.45,
            life: 1.9,
            alpha: 0.38,
            growth: 2.4,
          });
        }
      }
    }

    this.updateWeather(dt, t);

    // engine exhaust puffs
    st.exhaustT -= dt;
    if (st.exhaustT <= 0) {
      st.exhaustT = 0.17;
      for (const ex of p.rig.exhaust) {
        ex.getWorldPosition(this._tmp);
        this.fx.smoke(this._tmp.x, this._tmp.y, this._tmp.z, {
          color: 0x9c9286,
          size: 0.42,
          up: 0.9,
          speed: 0.3,
          spread: 0.08,
          life: 1.2,
          alpha: 0.2,
          growth: 1.4,
        });
      }
      if (r && !r.removed && r.island.rigGroup.visible) {
        const ex = r.island.rig.exhaust[1];
        ex.getWorldPosition(this._tmp);
        this.fx.smoke(this._tmp.x, this._tmp.y, this._tmp.z, {
          color: 0x6f665d,
          size: 0.42,
          up: 0.85,
          speed: 0.3,
          spread: 0.08,
          life: 1.25,
          alpha: 0.24,
          growth: 1.5,
        });
      }
    }
  }

  updatePlayer(dt, t) {
    const st = this.state;
    const p = this.player;
    const active = this.isActiveMode();
    let mx = 0;
    let mz = 0;
    if (st.mode === "combat" || st.mode === "skyline") {
      const f = this._tmp.copy(this.cam.target).sub(this.camera.position);
      f.y = 0;
      if (f.lengthSq() < 0.0001) f.set(0, 0, -1);
      f.normalize();
      const rx = -f.z;
      const rz = f.x;
      const fwd = (this.keyDown("KeyW", "ArrowUp") ? 1 : 0) - (this.keyDown("KeyS", "ArrowDown") ? 1 : 0);
      const strafe = (this.keyDown("KeyD", "ArrowRight") ? 1 : 0) - (this.keyDown("KeyA", "ArrowLeft") ? 1 : 0);
      mx = f.x * fwd + rx * strafe;
      mz = f.z * fwd + rz * strafe;
      const len = Math.hypot(mx, mz);
      if (len > 1) {
        mx /= len;
        mz /= len;
      }
    }
    const speed = 4.2;
    const canDrift = st.mode === "combat" || st.mode === "skyline";
    const driftX = canDrift ? this.wind.x * WEATHER.WIND_DRIFT * this.wind.strength : 0;
    const driftZ = canDrift ? this.wind.z * WEATHER.WIND_DRIFT * this.wind.strength : 0;
    st.vel.x = THREE.MathUtils.damp(st.vel.x, mx * speed + driftX, 3.4, dt);
    st.vel.z = THREE.MathUtils.damp(st.vel.z, mz * speed + driftZ, 3.4, dt);
    let nx = p.root.position.x + st.vel.x * dt;
    let nz = p.root.position.z + st.vel.z * dt;
    if (nx > GAME.ARENA_X) {
      nx = GAME.ARENA_X;
      st.vel.x = Math.min(0, st.vel.x);
    } else if (nx < -GAME.ARENA_X) {
      nx = -GAME.ARENA_X;
      st.vel.x = Math.max(0, st.vel.x);
    }
    if (nz > GAME.ARENA_Z) {
      nz = GAME.ARENA_Z;
      st.vel.z = Math.min(0, st.vel.z);
    } else if (nz < -GAME.ARENA_Z) {
      nz = -GAME.ARENA_Z;
      st.vel.z = Math.max(0, st.vel.z);
    }
    const hold = st.mode === "combat" || st.mode === "skyline" ? (this.keyDown("Space") ? 1 : 0) - (this.keyDown("ShiftLeft", "ShiftRight") ? 1 : 0) : 0;
    st.verticalHold = hold;
    st.boosting = hold > 0;
    this.updateDerived();
    const eq = this.equilibriumAltitude(hold);
    st.altitude = THREE.MathUtils.damp(st.altitude, eq, 2.15, dt);
    st.altitude = THREE.MathUtils.clamp(st.altitude, GAME.ALT_MIN, GAME.ALT_MAX);
    p.root.position.set(nx, st.altitude, nz);
  }

  rivalDistance() {
    const r = this.state.rival;
    if (!r || !r.root) return Infinity;
    return this.player.root.position.distanceTo(r.root.position);
  }

  rivalCenter(target = new THREE.Vector3()) {
    const r = this.state.rival;
    if (!r || !r.root) return target.copy(this.player.root.position);
    return target.copy(r.root.position).add(this._tmp2.set(0, 1.6 * r.data.scale, 0));
  }

  /* ---------- game flow ---------- */

  beginVoyage() {
    if (this.state.mode !== "title") return;
    this.audio.init();
    this.audio.ui();
    this.clearSave();
    const st = this.state;
    st.captured = 0;
    st.districts = 1;
    st.maxHull = 100;
    st.hull = 100;
    st.foundation = 100;
    st.resources = { ...GAME.START_RESOURCES };
    st.crewCap = 28;
    st.fittings = [];
    st.stats = freshStats();
    st.defend = null;
    st.burn = null;
    st.cloudCover = null;
    st.boarding = null;
    st.grapple = null;
    st.dock = null;
    st.flakWarned = false;
    this.updateDerived();
    const r = st.rival;
    r.active = true;
    r.fireTimer = 2.9;
    r.enter = 0;
    r.entering = 0;
    r.crippled = false;
    r.warn = null;
    r.raidWarn = 0;
    r.raidT = DEFENSE.FIRST_RAID;
    r.volleyCount = 0;
    r.cutT = null;
    r.cutWarned = false;
    const pp = this.player.root.position;
    r.orbitAngle = Math.atan2(r.root.position.z - pp.z, r.root.position.x - pp.x);
    r.orbitDir = 1;
    r.prevPos.copy(r.root.position);
    st.paused = false;
    st.playTime = 0;
    st.saveT = 1.0;
    st.startTime = performance.now();
    this.cam.userAz = 0.36;
    this.cam.userEl = 0.17;
    this.cam.zoom = 0;
    this.cam.userInteracted = false;
    this.setPlayMode("combat");
    this.ui.hideBanner();
    this.ui.showBanner({ numeral: r.data.numeral, name: r.data.name, flavor: r.data.flavor, hostile: this.hostileLine(r) });
    this.ui.log("Harrow Lane casts off. Rival block ahead: " + r.data.name + ".", "info");
    this.ui.log(`${r.data.name}: ${r.data.tactic.name.toLowerCase()} — ${r.data.tactic.short.split("—")[1]?.trim() || "watch for it"}.`, "warn");
    this.ui.log("Close to 34 m, grapple, and send the boarding party.", "good");
    this.audio.alarm();
    this.writeSave();
  }

  // Continue a saved voyage from the title screen.
  resumeVoyage() {
    const st = this.state;
    if (st.mode !== "title") return;
    const s = this.readSave();
    if (!s) {
      this.refreshSaveUI();
      return;
    }
    this.audio.init();
    this.audio.ui();
    if (this.titleRival && !this.titleRival.removed) {
      this.scene.remove(this.titleRival.root);
      this.titleRival = null;
    }
    st.hard = !!s.hard;
    this.hardVoyage = !!s.hard;
    const r = this.makeRivalEntity(s.rivalIndex);
    st.rivalIndex = s.rivalIndex;
    st.rival = r;
    st.captured = Math.max(0, Math.min(RIVALS.length - 1, s.captured || 0));
    st.districts = s.districts || 1 + st.captured;
    st.maxHull = s.maxHull || 100;
    st.hull = typeof s.hull === "number" ? s.hull : st.maxHull;
    st.foundation = typeof s.foundation === "number" ? s.foundation : 100;
    st.resources = { ...GAME.START_RESOURCES, ...(s.resources || {}) };
    st.crewCap = s.crewCap || 28;
    st.altitude = typeof s.altitude === "number" ? s.altitude : 22;
    st.fittings = Array.isArray(s.fittings) ? [...s.fittings] : [];
    st.stats = { ...freshStats(), ...(s.stats || {}) };
    st.playTime = s.playTime || 0;
    st.defend = null;
    st.burn = null;
    st.cloudCover = null;
    st.boarding = null;
    st.grapple = null;
    st.dock = null;
    st.inFlak = false;
    st.flakWarned = false;
    st.flakTimer = 1.2;
    st.cooldowns = { cannons: 0, balloon: 0, zeppelin: 0, grapple: 0 };
    st.activeBalloons = [];
    st.activeZeppelins = [];
    st.lastDock = null;
    st.victoryShown = false;
    st.defeatShown = false;
    const p = this.player.root.position;
    p.y = st.altitude;
    r.active = true;
    r.raidT = s.rival?.raidT ?? DEFENSE.FIRST_RAID + st.rivalIndex * 2;
    if (s.rival) {
      r.root.position.set(s.rival.x, s.rival.y, s.rival.z);
      r.prevPos.copy(r.root.position);
      r.orbitAngle = typeof s.rival.orbitAngle === "number" ? s.rival.orbitAngle : Math.atan2(s.rival.z - p.z, s.rival.x - p.x);
      r.orbitDir = s.rival.orbitDir || 1;
      r.hull = Math.max(1, s.rival.hull);
      r.militia = Math.max(1, s.rival.militia);
      if (s.rival.crippled) {
        r.hull = 1;
        r.crippled = true;
        r.fireTimer = 999;
        r.island.aim(null, 0, false);
      } else {
        r.fireTimer = 2.4;
      }
      r.entering = 0;
    } else {
      r.root.position.set(p.x + 50, Math.min(GAME.ALT_MAX - 2, p.y + 6.5), p.z - 64);
      r.enterFrom.copy(r.root.position);
      r.prevPos.copy(r.root.position);
      r.orbitAngle = Math.atan2(r.root.position.z - p.z, r.root.position.x - p.x);
      r.orbitDir = st.rivalIndex === 1 ? -1 : 1;
      r.enterDur = 3.2;
      r.entering = 3.2;
      r.fireTimer = 3.6;
    }
    this.updateDerived();
    st.paused = false;
    st.saveT = 1.0;
    st.startTime = performance.now();
    this.cam.userAz = 0.36;
    this.cam.userEl = 0.17;
    this.cam.zoom = 0;
    this.cam.userInteracted = false;
    this.setPlayMode("combat");
    this.ui.hideBanner();
    this.ui.showBanner({ numeral: r.data.numeral, name: r.data.name, flavor: r.data.flavor, hostile: this.hostileLine(r) });
    this.ui.log(`Voyage resumed: ${r.data.name}. ${r.data.tactic.name} — ${r.data.tactic.short.split("—")[1]?.trim() || "watch for it"}.`, "info");
    this.audio.alarm();
  }

  nextEncounter() {
    const st = this.state;
    const next = st.rivalIndex + 1;
    if (next >= RIVALS.length) return;
    this.hardVoyage = !!st.hard;
    this.cleanupGrapple();
    this.hideBoarderFx();
    this.fx.clearShells();
    st.rivalIndex = next;
    st.boarding = null;
    st.defend = null;
    st.burn = null;
    st.cloudCover = null;
    st.flakWarned = false;
    const r = this.makeRivalEntity(next);
    const p = this.player.root.position;
    r.root.position.set(p.x + 50, Math.min(GAME.ALT_MAX - 2, p.y + 6.5), p.z - 64);
    r.enterFrom.copy(r.root.position);
    r.prevPos.copy(r.root.position);
    r.orbitAngle = Math.atan2(r.root.position.z - p.z, r.root.position.x - p.x);
    r.orbitDir = next === 1 ? -1 : 1;
    r.enterDur = 3.2;
    r.entering = 3.2;
    r.fireTimer = 3.6;
    r.active = true;
    r.hitShake = 0;
    st.rival = r;
    st.flakTimer = Math.max(st.flakTimer, 1.0);
    this.setPlayMode("combat");
    st.paused = false;
    this.ui.hideBanner();
    this.ui.showBanner({ numeral: r.data.numeral, name: r.data.name, flavor: r.data.flavor, hostile: this.hostileLine(r) });
    this.ui.log(`${r.data.name} emerges out of the haze.`, "warn");
    this.ui.log(`${r.data.name}: ${r.data.tactic.name.toLowerCase()} — ${r.data.tactic.short.split("—")[1]?.trim() || "watch for it"}.`, "warn");
    this.writeSave();
  }

  restartAfter(hard = false) {
    this.clearSave();
    try {
      sessionStorage.setItem("rootborne-autostart", "1");
      if (hard) sessionStorage.setItem("rootborne-hard", "1");
      else sessionStorage.removeItem("rootborne-hard");
    } catch (_) {}
    window.location.reload();
  }

  updateGame(dt, t) {
    const st = this.state;
    if (st.mode === "title") return;
    if (this.isActiveMode() || st.mode === "skyline") {
      this.updatePlayer(dt, t);
    } else {
      st.vel.x = THREE.MathUtils.damp(st.vel.x, 0, 3.4, dt);
      st.vel.z = THREE.MathUtils.damp(st.vel.z, 0, 3.4, dt);
      st.verticalHold = 0;
      st.boosting = false;
    }
    for (const k of Object.keys(st.cooldowns)) {
      if (st.cooldowns[k] > 0) st.cooldowns[k] = Math.max(0, st.cooldowns[k] - dt);
    }
    st.holdFireCD = Math.max(0, (st.holdFireCD || 0) - dt);

    if (this.isActiveMode()) {
      st.playTime += dt;
      this.updateRival(dt, t);
      this.updateGroundFire(dt, t);
      this.updateBurn(dt);
      this.updateCannonsAim(dt);
      if (this.keyDown("KeyF") && st.holdFireCD <= 0) {
        st.holdFireCD = 0.34;
        this.tryFireCannons();
      }
      this.updateGrappleRopes(dt, t);
      if (st.mode === "boarding") this.updateBoarding(dt, t);
      if (st.mode === "defend") this.updateDefend(dt, t);
      this.updateFriendlyUnits(dt, t);
      st.saveT = (st.saveT || 0) - dt;
      if (st.saveT <= 0) {
        st.saveT = 1.0;
        this.writeSave();
      }
    } else if (st.mode === "skyline") {
      st.playTime += dt;
      this.updateFriendlyUnits(dt, t);
    } else if (st.mode === "victory") {
      st.playTime += dt;
      this.updateDocking(dt, t);
      this.updateFriendlyUnits(dt, t);
      this.updateVictoryModal(dt);
      if (st.rival && !st.rival.removed) st.rival.island.aim(null, dt, false);
    } else if (st.mode === "defeat") {
      st.altitude = Math.max(6, st.altitude - dt * 1.15);
      this.player.root.position.y = st.altitude;
      this.player.root.rotation.z = THREE.MathUtils.damp(this.player.root.rotation.z, 0.17, 0.9, dt);
      this.player.root.rotation.x = THREE.MathUtils.damp(this.player.root.rotation.x, -0.1, 0.8, dt);
      this.updateFriendlyUnits(dt, t);
      if (st.defeatTimer > 0) {
        st.defeatTimer -= dt;
        if (st.defeatTimer <= 0 && !st.defeatShown) this.showDefeatModal();
      }
      if (st.rival && !st.rival.removed) st.rival.island.aim(null, dt, false);
    }
  }

  orbitDesired(r, target = new THREE.Vector3()) {
    const p = this.player.root.position;
    const a = r.orbitAngle;
    return target.set(
      p.x + Math.cos(a) * r.data.orbitRadius,
      THREE.MathUtils.clamp(this.state.altitude + r.data.altOffset, GAME.ALT_MIN, GAME.ALT_MAX - 0.5),
      p.z + Math.sin(a) * r.data.orbitRadius
    );
  }

  updateRival(dt, t) {
    const st = this.state;
    const r = st.rival;
    if (!r || !r.root || r.removed) return;
    r.age += dt;
    const p = this.player.root.position;
    const rp = r.root.position;
    r.prevPos.copy(rp);

    if (r.entering > 0) {
      r.entering -= dt;
      r.orbitAngle += r.orbitDir * r.data.speed * 0.3 * dt;
      const raw = 1 - THREE.MathUtils.clamp(r.entering / r.enterDur, 0, 1);
      const ease = 1 - Math.pow(1 - raw, 3);
      const desired = this.orbitDesired(r, this._tmp);
      rp.lerpVectors(r.enterFrom, desired, ease);
      r.vel.set(0, 0, 0);
      r.root.rotation.y = THREE.MathUtils.damp(r.root.rotation.y, 0, 1, dt);
      if (r.entering <= 0) {
        r.entering = 0;
        r.fireTimer = 1.5;
        this.ui.log(`${r.data.name} takes up position. Guns are ranging you.`, "warn");
      }
      return;
    }

    const attached = !!(st.grapple && st.grapple.attached);
    if (attached) {
      const dx = rp.x - p.x;
      const dz = rp.z - p.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = dx / len;
      const nz = dz / len;
      const kDir = 1 - Math.exp(-2.2 * dt);
      r.tetherDir.x = THREE.MathUtils.lerp(r.tetherDir.x, nx, kDir);
      r.tetherDir.z = THREE.MathUtils.lerp(r.tetherDir.z, nz, kDir);
      r.tetherDir.y = 0;
      if (r.tetherDir.lengthSq() < 0.001) r.tetherDir.set(1, 0, 0);
      r.tetherDir.normalize();
      const tx = p.x + r.tetherDir.x * GAME.PULL_TETHER;
      const tz = p.z + r.tetherDir.z * GAME.PULL_TETHER;
      const ty = st.altitude + 0.15;
      const kp = 1 - Math.exp(-(this.hasFitting("winch") ? 4.5 : 3.1) * dt);
      rp.x = THREE.MathUtils.lerp(rp.x, tx, kp);
      rp.z = THREE.MathUtils.lerp(rp.z, tz, kp);
      rp.y = THREE.MathUtils.lerp(rp.y, ty, 1 - Math.exp(-2.4 * dt));
      const targetYaw = Math.atan2(p.x - rp.x, p.z - rp.z);
      r.root.rotation.y = dampAngle(r.root.rotation.y, targetYaw, 1.7, dt);
      if (st.mode === "pulling") {
        const d = rp.distanceTo(p);
        this.audio.ratchet();
        if (d <= GAME.BOARD_DIST + 0.1 && st.grapple.fly >= 1) {
          this.setPlayMode("latched");
          this.ui.toast(this.touchMode ? "Roped in — tap Board to send the boarding party" : "Roped in — press [B] to send the boarding party", "good");
          this.ui.log(`${r.data.name} is hauled alongside. Boarding ropes are fast.`, "good");
          this.audio.clang();
        }
      }
    } else if (st.mode === "combat") {
      r.orbitAngle += r.orbitDir * r.data.speed * (r.crippled ? 0.4 : 1) * dt;
      const desired = this.orbitDesired(r, this._tmp);
      if (!attached) {
        desired.x += this.wind.x * WEATHER.RIVAL_DRIFT * this.wind.strength;
        desired.z += this.wind.z * WEATHER.RIVAL_DRIFT * this.wind.strength;
      }
      const k = 1 - Math.exp(-1.15 * dt);
      rp.x = THREE.MathUtils.lerp(rp.x, desired.x, k);
      rp.z = THREE.MathUtils.lerp(rp.z, desired.z, k);
      rp.y = THREE.MathUtils.lerp(rp.y, desired.y, 1 - Math.exp(-1.4 * dt));
      r.root.rotation.y = dampAngle(r.root.rotation.y, 0, 0.7, dt);
    }

    const invDt = dt > 0.0001 ? 1 / dt : 0;
    r.vel.set((rp.x - r.prevPos.x) * invDt, 0, (rp.z - r.prevPos.z) * invDt);
    const maxV = 9;
    if (r.vel.length() > maxV) r.vel.setLength(maxV);

    // enemy gunnery — boarders on the rigging can silence the guns
    const cutGuns = st.mode === "boarding" && st.boarding && st.boarding.phase === "clash" && st.boarding.zoneIdx === 0;
    if (cutGuns) {
      r.fireTimer = Math.max(r.fireTimer, 0.9);
      r.warn = null;
    }
    if (r.warn && st.mode !== "combat") r.warn = null;
    if (!r.crippled && !cutGuns && st.mode !== "victory" && st.mode !== "defeat" && st.mode !== "defend") {
      const dist = this.rivalDistance();
      const inRange = dist <= 52 && !(st.mode === "combat" && st.cloudCover);
      if (inRange) {
        if (r.warn) {
          r.warn.t -= dt;
          if (r.warn.t <= 0) {
            const w = r.warn;
            r.warn = null;
            this.fireRivalSignature(r, w);
            r.fireTimer = Math.max(r.fireTimer, 1.0);
          }
        } else {
          r.fireTimer -= dt * (st.mode === "boarding" ? 0.62 : 1);
          if (r.fireTimer <= 0) {
            const sig = r.data.tactic;
            r.volleyCount = (r.volleyCount || 0) + 1;
            const canSig = st.mode === "combat" && !st.grapple && sig && sig.kind !== "cut" && sig.every > 0 && r.volleyCount % sig.every === 0;
            if (canSig) {
              r.warn = { t: sig.telegraph, kind: sig.kind, targets: this.signatureTargets(r, sig) };
              this.telegraphRivalSignature(r, sig);
              r.fireTimer = r.data.fireCooldown * 0.7 + Math.random() * 0.5;
            } else {
              r.fireTimer = r.data.fireCooldown + Math.random() * 0.8;
              this.fireEnemyVolley(r, dist);
            }
          }
        }
      } else {
        r.fireTimer = Math.max(r.fireTimer, 0.7);
      }
    }

    // Gilded marines hack at the hooks while their block is grappled (board fast, or fire to drive them off)
    if (r.data.tactic && r.data.tactic.kind === "cut" && st.grapple && st.grapple.attached && (st.mode === "pulling" || st.mode === "latched")) {
      if (r.cutT == null) r.cutT = 4.8;
      r.cutT -= dt;
      if (!r.cutWarned && r.cutT <= r.data.tactic.telegraph) {
        r.cutWarned = true;
        this.telegraphCut(r);
      }
      if (r.cutT <= 0) this.cutHooks(r);
    } else if (r.cutT != null && st.mode !== "boarding") {
      r.cutT = null;
      r.cutWarned = false;
    }

    // rival boarding raids: marines swing over when you are close and not hooked
    if (st.mode === "combat" && !r.crippled && !st.grapple && r.entering <= 0) {
      const dist = this.rivalDistance();
      if (r.raidWarn > 0) {
        r.raidWarn -= dt;
        if (r.raidWarn <= 0) {
          r.raidWarn = 0;
          if (st.mode === "combat" && !st.grapple && !r.crippled && this.rivalDistance() <= 37) this.startRaid(r);
          else this.ui.log("The raiders lose their nerve and turn back.", "info");
        }
      } else {
        r.raidT -= dt;
        if (r.raidT <= 0) {
          if (dist <= 30 && st.resources.crew >= 4) this.warnRaid(r);
          else r.raidT = 2.5;
        }
      }
    } else if (r.raidWarn > 0) {
      r.raidWarn = 0;
      this.ui.log("With you out of reach, the raiders turn back.", "info");
    }
  }

  /* ---------- rival signature moves ---------- */

  signatureTargets(r, sig) {
    const st = this.state;
    const p = this.player.root.position;
    const list = [];
    if (sig.kind === "barrage") {
      const vx = st.vel.x;
      const vz = st.vel.z;
      const speed = Math.hypot(vx, vz);
      const dirx = speed > 0.6 ? vx / speed : 1;
      const dirz = speed > 0.6 ? vz / speed : 0;
      for (let i = 0; i < 5; i++) {
        const delay = i * 0.2;
        const tArr = 0.95 + delay;
        const lead = (i - 1.6) * 2.5;
        list.push({
          x: THREE.MathUtils.clamp(p.x + vx * tArr * 0.55 + dirx * lead, -GAME.ARENA_X + 4, GAME.ARENA_X - 4),
          z: THREE.MathUtils.clamp(p.z + vz * tArr * 0.55 + dirz * lead, -GAME.ARENA_Z + 4, GAME.ARENA_Z - 4),
          delay,
        });
      }
    } else {
      list.push({ x: p.x, z: p.z, delay: 0 });
    }
    return list;
  }

  telegraphRivalSignature(r, sig) {
    const p = this.player.root.position;
    this.audio.telegraph(sig.kind);
    const targets = r.warn?.targets || [];
    if (sig.kind === "barrage") {
      for (const tg of targets) {
        this.fx.ring(tg.x, p.y + 0.4, tg.z, { from: 5.6, to: 4.8, life: sig.telegraph + tg.delay, color: 0xff7a4d, opacity: 0.4, horizontal: true });
      }
      this.floatAtWorld(new THREE.Vector3(p.x, p.y + 2.7, p.z), "Kettle barrage!", "float-warn");
      this.ui.log(`${r.data.name} starts a kettle barrage — keep moving across the deck!`, "warn");
    } else {
      const tg = targets[0] || { x: p.x, z: p.z };
      this.fx.ring(tg.x, p.y + 0.4, tg.z, { from: 6.0, to: 5.2, life: sig.telegraph, color: 0xff5a3a, opacity: 0.5, horizontal: true });
      this.floatAtWorld(new THREE.Vector3(tg.x, p.y + 2.7, tg.z), "Fire pots!", "float-warn");
      this.ui.log(`${r.data.name} lights fire pots — move clear of the drop!`, "warn");
    }
  }

  fireRivalSignature(r, w) {
    const st = this.state;
    const nCannons = r.island.cannonCount();
    const dist = this.rivalDistance();
    const targets = w.targets || [];
    if (w.kind === "barrage") {
      targets.forEach((tg, i) => {
        const start = r.island.muzzleWorld(i % nCannons, new THREE.Vector3());
        const end = new THREE.Vector3(tg.x, st.altitude + 1.5 + (Math.random() - 0.5) * 0.8, tg.z);
        const dmg = r.data.shellDamage * 0.74 * (0.92 + Math.random() * 0.16);
        this.fx.spawnShell({ start, end, arc: 2.8 + dist * 0.04, duration: 0.95, delay: tg.delay, kind: "enemy", scale: 1.1, onArrive: (e) => this.resolveEnemyShell(e, dmg, r) });
        r.island.recoil(i % nCannons);
        if (i < 2) {
          this.fx.muzzle(start, end.clone().sub(start).normalize(), "enemy", 1.0);
          this.audio.enemyCannon();
        }
      });
      st.shake = Math.max(st.shake, 0.06);
    } else if (w.kind === "incendiary") {
      const tg = targets[0] || { x: this.player.root.position.x, z: this.player.root.position.z };
      for (let i = 0; i < 2; i++) {
        const start = r.island.muzzleWorld((i + 1) % nCannons, new THREE.Vector3());
        const end = new THREE.Vector3(
          tg.x + (i === 0 ? 0 : (Math.random() - 0.5) * 2.6),
          st.altitude + 1.8,
          tg.z + (i === 0 ? 0 : (Math.random() - 0.5) * 2.6)
        );
        this.fx.spawnShell({ start, end, arc: 3.4, duration: 1.05, delay: i * 0.16, kind: "fire", scale: 1.15, onArrive: (e) => this.resolveIncendiary(e, r) });
        r.island.recoil((i + 1) % nCannons);
        this.fx.muzzle(start, end.clone().sub(start).normalize(), "enemy", 1.05);
        this.audio.enemyCannon();
      }
      st.shake = Math.max(st.shake, 0.07);
    }
  }

  // Cinder's fire pots: a hit sets the underside of Harrow Lane alight.
  resolveIncendiary(end, r) {
    const st = this.state;
    if (!this.isActiveMode()) {
      this.fx.explosion(end, { scale: 0.55, debris: false });
      return;
    }
    const center = this._tmp.copy(this.player.root.position).add(this._tmp2.set(0, 1.4, 0));
    const d = end.distanceTo(center);
    const p = this.player.root.position;
    if (d < 6.0) {
      this.fx.explosion(end, { scale: 0.8, debris: true, colors: [0xffd485, 0xff7a3c, 0xffedc4, 0xe8502c] });
      st.burn = { t: Math.min(5.0, (st.burn?.t || 0) + 3.6), tick: 0.15, emit: 0, floatT: 0 };
      this.floatAtWorld(new THREE.Vector3(p.x, p.y + 2.4, p.z), "Ground alight!", "float-ground");
      this.ui.toast(this.touchMode ? "Fire pots burst on the lawn — ground is burning! Rebuild ground to stop the loss." : "Fire pots burst on the lawn — ground is burning! Rebuild [V] to stop the loss.", "warn");
      this.ui.log("Fire pots burst across the underside. Ground is burning.", "danger");
      this.audio.hit(0.8);
      st.shake = Math.max(st.shake, 0.4);
    } else {
      this.fx.explosion(end, { scale: 0.55, debris: false, smoke: Math.random() < 0.5, colors: [0xffc166, 0xff8f47, 0xffe6b8] });
      this.floatAtWorld(new THREE.Vector3(p.x, p.y + 2.2, p.z + 1.6), "Fire pots missed", "float-miss");
      this.audio.hit(0.3);
    }
  }

  updateBurn(dt) {
    const st = this.state;
    const b = st.burn;
    if (!b) return;
    if (!this.isActiveMode()) return;
    b.t -= dt;
    b.tick -= dt;
    b.emit -= dt;
    b.floatT -= dt;
    const p = this.player.root.position;
    if (b.emit <= 0) {
      b.emit = 0.085;
      const a = Math.random() * Math.PI * 2;
      const rad = 1.5 + Math.random() * 3.0;
      const x = p.x + Math.cos(a) * rad;
      const z = p.z + Math.sin(a) * rad;
      const y = p.y - 3.3 - Math.random() * 0.8;
      this.fx.glow(x, y, z, { count: 2, colors: [0xff9a3c, 0xffce6a, 0xff6a2e], size: 0.5, speed: 1.4, life: 0.5, spread: 0.4, gravity: -1.6 });
      this.fx.smoke(x, y, z, { count: 1, color: 0x53483f, size: 0.9, up: 1.3, speed: 0.8, spread: 0.4, life: 1.5, alpha: 0.34, growth: 2.2 });
    }
    if (b.tick <= 0) {
      b.tick = 0.42;
      const loss = 0.7;
      this.applyFoundationDamage(loss);
      if (!this.isActiveMode()) {
        st.burn = null;
        return;
      }
      if (b.floatT <= 0) {
        b.floatT = 1.25;
        const shown = loss * (this.hasFitting("flak") ? 0.72 : 1);
        this.floatAtWorld(new THREE.Vector3(p.x + rr(Math.random, -2, 2), p.y - 2.2, p.z + rr(Math.random, -1.5, 1.5)), `−${shown.toFixed(1)}% ground`, "float-ground");
      }
    }
    if (b.t <= 0) {
      st.burn = null;
      this.ui.log("The fire on the underside burns out.", "info");
    }
  }

  telegraphCut(r) {
    const st = this.state;
    if (!st.grapple) return;
    r.island.islandRoot.updateWorldMatrix(true, true);
    let mid = null;
    for (const rope of st.grapple.ropes) {
      const w = r.island.islandRoot.localToWorld(rope.rLocal.clone());
      if (!mid) mid = w.clone();
      this.fx.ring(w.x, w.y, w.z, { from: 1.4, to: 0.6, life: r.data.tactic.telegraph, color: 0xff5a3a, opacity: 0.85, horizontal: true });
      this.fx.glow(w.x, w.y, w.z, { count: 4, colors: [0xff8a5a, 0xffd18a, 0xbfd0d8], size: 0.28, speed: 1.8, life: 0.45, alpha: 0.85 });
    }
    this.audio.telegraph("cut");
    if (mid) this.floatAtWorld(mid.clone().add(new THREE.Vector3(0, 1.1, 0)), "Marines at the ropes!", "float-warn");
    this.ui.toast(this.touchMode ? "Gilded marines are cutting the hooks — board now, or fire to drive them off!" : "Gilded marines are cutting the hooks — fire [F] to drive them off, or board [B] now!", "warn");
    this.ui.log("Gilded marines swarm the hooks with hatchets.", "warn");
  }

  cutHooks(r) {
    const st = this.state;
    if (!st.grapple) return;
    r.island.islandRoot.updateWorldMatrix(true, true);
    for (const rope of st.grapple.ropes) {
      const w = r.island.islandRoot.localToWorld(rope.rLocal.clone());
      this.fx.glow(w.x, w.y, w.z, { count: 10, colors: [0xff8a5a, 0xffd18a, 0xbfd0d8], size: 0.34, speed: 3.2, life: 0.5, gravity: 1.2 });
    }
    this.cleanupGrapple();
    this.setPlayMode("combat");
    st.cooldowns.grapple = Math.max(st.cooldowns.grapple || 0, 0.6);
    r.cutT = null;
    r.cutWarned = false;
    r.warn = null;
    const p = this.player.root.position;
    r.orbitAngle = Math.atan2(r.root.position.z - p.z, r.root.position.x - p.x);
    r.fireTimer = r.crippled ? 999 : Math.max(r.fireTimer, 1.0);
    r.raidT = Math.max(r.raidT, 6);
    st.shake = Math.max(st.shake, 0.25);
    this.audio.loot();
    this.ui.toast(this.touchMode ? "Gilded marines cut the hooks loose! Grapple again and board fast." : "Gilded marines cut the hooks loose! Grapple [R] and board [B] fast.", "warn");
    this.ui.log("Hatchet men hack through the grappling ropes. The hooks fall slack.", "danger");
    this.writeSave();
  }

  updateCannonsAim(dt) {
    const st = this.state;
    const r = st.rival;
    const p = this.player.root.position;
    const playerCenter = this._tmp.copy(p).add(this._tmp2.set(0, 1.4, 0));
    if (r && r.root && !r.removed) {
      const cutGuns = st.mode === "boarding" && st.boarding && st.boarding.phase === "clash" && st.boarding.zoneIdx === 0;
      const canAim = r.active && !r.crippled && !cutGuns && r.entering <= 0;
      r.island.aim(canAim ? playerCenter : null, dt, canAim);
      this.player.aim(this.rivalCenter(new THREE.Vector3()), dt, true);
    } else {
      this.player.aim(null, dt, false);
    }
  }

  fireEnemyVolley(r, dist) {
    const st = this.state;
    const p = this.player.root.position;
    const volley = r.data.volley;
    const nCannons = r.island.cannonCount();
    for (let j = 0; j < volley; j++) {
      const delay = j * 0.16;
      const flight = THREE.MathUtils.clamp(dist / 40, 0.72, 1.15) + delay * 0.5;
      const start = r.island.muzzleWorld(j % nCannons, new THREE.Vector3());
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(Math.random()) * 2.5;
      const target = new THREE.Vector3(
        p.x + st.vel.x * flight * 0.6 + Math.cos(ang) * rad,
        st.altitude + 1.5 + (Math.random() - 0.5) * 1.2,
        p.z + st.vel.z * flight * 0.6 + Math.sin(ang) * rad
      );
      const dmg = r.data.shellDamage * (0.9 + Math.random() * 0.25);
      this.fx.spawnShell({
        start,
        end: target,
        arc: 3.0 + dist * 0.045,
        duration: flight,
        delay,
        kind: "enemy",
        scale: 1.15,
        onArrive: (end) => this.resolveEnemyShell(end, dmg, r),
      });
      r.island.recoil(j);
      const dir = target.clone().sub(start).normalize();
      this.fx.muzzle(start, dir, "enemy", 1.05);
      this.audio.enemyCannon();
    }
    st.shake = Math.max(st.shake, 0.07);
    if ((st.activeBalloons.length || st.activeZeppelins.length) && Math.random() < 0.55) {
      this.interceptFriendlyUnit(r);
    }
  }

  resolveEnemyShell(end, dmg, r) {
    const st = this.state;
    if (!this.isActiveMode()) {
      this.fx.explosion(end, { scale: 0.5, debris: false });
      return;
    }
    const center = this._tmp.copy(this.player.root.position).add(this._tmp2.set(0, 1.4, 0));
    const d = end.distanceTo(center);
    if (d < 5.6) {
      const real = dmg * (st.foundation < 35 ? 1.15 : 1);
      this.fx.explosion(end, { scale: 0.82, debris: true, colors: [0xffd08a, 0xff8f47, 0xfff0cc, 0xb85f3d] });
      this.applyPlayerDamage(real, "shell");
      this.floatAtWorld(this.player.root.position.clone().add(new THREE.Vector3(0, 2.4, 0)), `-${Math.round(real)} hull`, "float-player");
      this.audio.hit(0.85);
      st.shake = Math.max(st.shake, 0.55);
    } else {
      this.fx.explosion(end, { scale: 0.48, debris: false, smoke: true });
      this.audio.hit(0.3);
      if (Math.random() < 0.24) this.ui.log("A shell screams past and bursts in the air.", "info");
    }
  }

  applyPlayerDamage(dmg, source) {
    const st = this.state;
    if (!this.isActiveMode()) return;
    st.hull = Math.max(0, st.hull - dmg);
    if (st.hull <= 0) this.triggerDefeat("hull");
  }

  interceptFriendlyUnit(r) {
    const st = this.state;
    const balloons = st.activeBalloons.filter((b) => !b.leaving);
    const zepps = st.activeZeppelins.filter((z) => !z.leaving);
    const pool = balloons.length ? balloons : zepps;
    if (!pool.length) return;
    let unit;
    if (balloons.length && zepps.length) {
      unit = Math.random() < 0.66 ? balloons[Math.floor(Math.random() * balloons.length)] : zepps[Math.floor(Math.random() * zepps.length)];
    } else {
      unit = pool[Math.floor(Math.random() * pool.length)];
    }
    const start = r.island.muzzleWorld(2, new THREE.Vector3());
    this.fx.tracer(start, unit.pos.clone(), 0xff6b47, 0.34);
    unit.hitDelay = 0.46 - Math.random() * 0.12;
  }

  /* ---------- ground flak ---------- */

  updateGroundFire(dt, t) {
    const st = this.state;
    if (!this.isActiveMode()) {
      st.inFlak = false;
      return;
    }
    const inFlak = st.altitude < GAME.GROUND_FIRE_ALT;
    st.inFlak = inFlak;
    if (inFlak) {
      if (!st.flakWarned) {
        st.flakWarned = true;
        st.flakTimer = Math.max(st.flakTimer, 0.8);
        this.ui.toast(this.touchMode ? "Flak range! Holdouts below are firing — hold Climb to get clear" : "Flak range! Holdouts below are firing — hold SPACE to climb", "warn");
        this.ui.log("Angry holdouts on the ground open up with flak.", "danger");
        this.audio.alarm();
      }
      st.flakTimer -= dt;
      if (st.flakTimer <= 0) {
        st.flakTimer = Math.max(1.12, 1.62 - st.captured * 0.08) + Math.random() * 0.22;
        this.fireGroundFlak();
      }
    } else if (st.altitude > GAME.GROUND_FIRE_ALT + 1.1) {
      if (st.flakWarned) {
        st.flakWarned = false;
        this.ui.log("Clear of the flak line.", "good");
      }
      st.flakTimer = Math.max(st.flakTimer, 1.0);
    }
  }

  fireGroundFlak() {
    const st = this.state;
    const p = this.player.root.position;
    let site = this.world.flakSites[0];
    let best = Infinity;
    for (const s of this.world.flakSites) {
      const d = Math.hypot(s.x - p.x, s.z - p.z) + Math.random() * 4;
      if (d < best) {
        best = d;
        site = s;
      }
    }
    const dx = p.x - site.group.position.x;
    const dz = p.z - site.group.position.z;
    site.yawGroup.rotation.y = Math.atan2(dx, dz) + (Math.random() - 0.5) * 0.08;
    site.group.updateMatrixWorld(true);
    const start = site.muzzle.getWorldPosition(new THREE.Vector3());
    const target = new THREE.Vector3(
      p.x + st.vel.x * 0.35 + (Math.random() - 0.5) * 5.6,
      p.y - 3.1 + (Math.random() - 0.5) * 1.2,
      p.z + st.vel.z * 0.35 + (Math.random() - 0.5) * 4.6
    );
    this.fx.spawnShell({
      start,
      end: target,
      arc: 2.1,
      duration: 0.62,
      delay: 0,
      kind: "ground",
      scale: 0.95,
      onArrive: (end) => this.resolveGroundShell(end),
    });
    site.recoil = 1;
    const dir = target.clone().sub(start).normalize();
    this.fx.muzzle(start, dir, "ground", 0.95);
    this.audio.groundFlak();
  }

  resolveGroundShell(end) {
    const st = this.state;
    if (!this.isActiveMode()) {
      this.fx.explosion(end, { scale: 0.5, debris: false });
      return;
    }
    const p = this.player.root.position;
    const hit = st.altitude < GAME.GROUND_FIRE_ALT + 0.85;
    if (hit) {
      this.fx.explosion(end, { scale: 0.72, debris: false, smoke: true, colors: [0xffc166, 0xff8f47, 0xffe6b8] });
      const chip = new THREE.Vector3(p.x + (Math.random() - 0.5) * 4.6, p.y - 4.1, p.z + (Math.random() - 0.5) * 3.8);
      this.fx.groundChips(chip, 10);
      const loss = (2.4 + Math.random() * 1.2) * (1 + st.captured * 0.05);
      this.applyFoundationDamage(loss);
      this.floatAtWorld(new THREE.Vector3(p.x + (Math.random() - 0.5) * 3, p.y - 2.1, p.z + 2.0), `-${loss.toFixed(1)}% ground`, "float-ground");
      st.shake = Math.max(st.shake, 0.42);
      this.audio.hit(0.5);
      if (performance.now() - (st.flakLogT || 0) > 2800) {
        st.flakLogT = performance.now();
        this.ui.log(`Flak chews the underside. Ground −${loss.toFixed(1)}% — she's getting lighter.`, "danger");
      }
    } else {
      this.fx.explosion(end, { scale: 0.48, debris: false, smoke: true });
      if (Math.random() < 0.35) {
        this.floatAtWorld(this.player.root.position.clone().add(new THREE.Vector3(0, -2.0, 1.6)), "Flak missed", "float-miss");
      }
    }
  }

  applyFoundationDamage(amount) {
    const st = this.state;
    if (this.hasFitting("flak")) amount *= 0.72;
    st.foundation = Math.max(0, st.foundation - amount);
    this.updateDerived();
    if (st.foundation < 40 && !st.warned40) {
      st.warned40 = true;
      this.ui.toast(this.touchMode ? "Ground is cracking — stability failing. Rebuild ground or climb clear." : "Ground is cracking — stability failing. Rebuild with [V] or climb clear.", "warn");
      this.ui.log("The supporting ground is failing. The block shudders with every hit.", "danger");
      this.audio.alarm();
    }
    if (st.foundation <= 0) this.triggerDefeat("ground");
  }

  /* ---------- player gunnery ---------- */

  tryFireCannons() {
    const st = this.state;
    if (!this.isActiveMode() || st.paused) return;
    if (st.cooldowns.cannons > 0) return;
    const r = st.rival;
    if (!r || !r.root || r.removed) return;
    if (st.mode === "defend") {
      this.defendShot();
      return;
    }
    if (st.mode === "boarding") {
      this.fireGrapeshot();
      return;
    }
    const dist = this.rivalDistance();
    if (r.crippled) {
      this.ui.toast(this.touchMode ? "They're crippled. Tap Grapple, then Board." : "They're crippled. Grapple [R], then board [B].", "info");
      this.audio.deny();
      st.holdFireCD = 0.8;
      return;
    }
    if (st.cloudCover) {
      this.ui.toast("Cloud bank blocks the shot — move into clear air.", "info");
      this.audio.deny();
      st.holdFireCD = 0.5;
      return;
    }
    if (dist > GAME.CANNON_RANGE) {
      this.ui.toast(`Too far to fire — ${Math.ceil(dist - GAME.CANNON_RANGE)} m past gun range`, "warn");
      this.audio.deny();
      st.holdFireCD = 0.7;
      return;
    }
    this.firePlayerVolley(r, dist);
  }

  firePlayerVolley(r, dist) {
    const st = this.state;
    const p = this.player;
    st.cooldowns.cannons = 1.35;
    st.holdFireCD = 0.4;
    const n = p.cannonCount();
    const flight = 0.72 + dist * 0.012;
    const center = this.rivalCenter(new THREE.Vector3());
    for (let i = 0; i < n; i++) {
      const delay = i * 0.085;
      const start = p.muzzleWorld(i, new THREE.Vector3());
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(Math.random()) * 1.5;
      const target = center.clone().add(
        new THREE.Vector3(
          Math.cos(ang) * rad + r.vel.x * (flight + delay) * 0.82,
          (Math.random() - 0.5) * 1.4,
          Math.sin(ang) * rad + r.vel.z * (flight + delay) * 0.82
        )
      );
      const dmg = (5.2 + Math.random() * 1.8) * (st.foundation < 35 ? 0.92 : 1);
      this.fx.spawnShell({
        start,
        end: target,
        arc: 2.7 + dist * 0.035,
        duration: flight,
        delay,
        kind: "player",
        scale: 1.05,
        onArrive: (end) => this.resolvePlayerShell(end, dmg, r),
      });
      p.recoil(i);
      this.fx.muzzle(start, target.clone().sub(start).normalize(), "player", 0.92);
    }
    this.audio.cannon(0.95);
    window.setTimeout(() => this.audio.cannon(0.7), 150);
    st.shake = Math.max(st.shake, 0.17);
  }

  resolvePlayerShell(end, dmg, r) {
    if (!r || r.removed) {
      this.fx.explosion(end, { scale: 0.5, debris: false });
      return;
    }
    const center = this.rivalCenter(new THREE.Vector3());
    const d = end.distanceTo(center);
    if (d < 6.4 * r.data.scale) {
      if (this.state.mode === "victory") {
        this.fx.explosion(end, { scale: 0.5, debris: false, smoke: false });
        return;
      }
      this.fx.explosion(end, { scale: 0.8, debris: true });
      r.hitShake = 1;
      if (!this.isActiveMode() || r.crippled) return;
      this.applyDamageToRival(r, dmg, "shell");
    } else {
      this.fx.explosion(end, { scale: 0.5, debris: false, smoke: false });
      this.audio.hit(0.28);
    }
  }

  applyDamageToRival(r, dmg, source) {
    const st = this.state;
    if (!r || r.removed || r.crippled || !this.isActiveMode()) return;
    let dealt = dmg;
    if (r.hull - dmg <= 1) {
      dealt = Math.max(0.5, r.hull - 1);
      r.hull = 1;
      r.crippled = true;
    } else {
      r.hull -= dmg;
    }
    this.refreshMilitia(r);
    r.hitShake = Math.max(r.hitShake, 0.85);
    // a broadside drives Gilded's rope-cutters back to cover
    if (r.cutT != null && source === "shell") {
      const wasWarned = r.cutWarned;
      r.cutT = 4.8;
      r.cutWarned = false;
      if (wasWarned) {
        const pos = this.rivalCenter(new THREE.Vector3()).add(new THREE.Vector3(0, 2.4, 0));
        this.floatAtWorld(pos, "Marines driven back!", "float-heal");
        this.ui.log("A broadside scatters the hatchet men from the hooks.", "good");
      }
    }
    this.audio.hit(source === "shell" ? 0.72 : 0.5);
    if (dealt > 0.25) {
      const pos = this.rivalCenter(new THREE.Vector3()).add(new THREE.Vector3(rr(Math.random, -2.2, 2.2), rr(Math.random, 1.2, 3.0), rr(Math.random, -1.5, 2.0)));
      this.floatAtWorld(pos, `-${Math.round(dealt)}`, "float-dmg");
    }
    if (r.crippled) this.onRivalCrippled(r);
  }

  refreshMilitia(r) {
    if (this.state.boarding) return;
    const frac = THREE.MathUtils.clamp((r.hull - 1) / Math.max(1, r.maxHull - 1), 0, 1);
    // a crippled block still turns out its full deck garrison at 55%; the rest must be beaten in boarding
    const share = r.crippled ? Math.max(0.55, 0.38 + 0.62 * frac) : 0.38 + 0.62 * frac;
    r.militia = Math.max(2, Math.min(r.militiaMax, Math.ceil(r.militiaMax * share)));
  }

  onRivalCrippled(r) {
    r.fireTimer = 999;
    r.island.aim(null, 0, false);
    this.ui.toast(this.touchMode ? `${r.data.name} is crippled! Close in, then Grapple and Board.` : `${r.data.name} is crippled! Close in, grapple [R], and board [B].`, "good");
    this.ui.log(`${r.data.name} is dead in the air. Close to 34 m and grapple.`, "good");
    this.audio.clang();
    const burst = r.root.position.clone().add(new THREE.Vector3(rr(Math.random, -2, 2), 1.2, rr(Math.random, -2, 2)));
    this.fx.explosion(burst, { scale: 1.15, debris: true });
    r.hitShake = 1.2;
  }

  /* ---------- workshop ---------- */

  tryWorkshop(key) {
    const st = this.state;
    if (!this.isActiveMode() || st.paused) return;
    const res = st.resources;
    const p = this.player.root.position;
    if (key === "repair") {
      if (st.hull >= st.maxHull - 0.5) {
        this.ui.toast("The hull is already sound.", "info");
        return;
      }
      if (res.scrap < GAME.COSTS.repairHull.scrap) {
        this.ui.toast("Not enough scrap to patch the hull (16 needed).", "warn");
        this.audio.deny();
        return;
      }
      res.scrap -= GAME.COSTS.repairHull.scrap;
      const healed = Math.min(26, st.maxHull - st.hull);
      st.hull += healed;
      this.audio.repair();
      this.fx.glow(p.x, p.y + 1.2, p.z + 2.6, { count: 10, colors: [0xffcf7d, 0xffe6b8, 0xffa451], size: 0.35, speed: 2.2, life: 0.6, gravity: -0.6 });
      this.floatAtWorld(new THREE.Vector3(p.x, p.y + 2.2, p.z + 2.8), `+${Math.round(healed)} hull`, "float-heal");
      this.ui.log("Crews patch the hull with fresh plate and tar.", "good");
    } else if (key === "ground") {
      if (st.foundation >= 99.5) {
        this.ui.toast("The supporting ground is already whole.", "info");
        return;
      }
      if (res.scrap < GAME.COSTS.rebuildGround.scrap || res.supplies < GAME.COSTS.rebuildGround.supplies) {
        this.ui.toast("Rebuilding ground needs 20 scrap and 8 supplies.", "warn");
        this.audio.deny();
        return;
      }
      res.scrap -= GAME.COSTS.rebuildGround.scrap;
      res.supplies -= GAME.COSTS.rebuildGround.supplies;
      const gained = Math.min(14, 100 - st.foundation);
      st.foundation += gained;
      if (st.foundation >= 45) st.warned40 = false;
      this.updateDerived();
      this.audio.repair();
      for (let i = 0; i < 7; i++) {
        const a = Math.random() * Math.PI * 2;
        this.fx.smoke(p.x + Math.cos(a) * 4.2, p.y - 3.2 - Math.random() * 1.6, p.z + Math.sin(a) * 3.4, {
          count: 2,
          color: 0x94826a,
          size: 1.3,
          up: 0.25,
          speed: 1.4,
          spread: 0.5,
          life: 1.5,
          alpha: 0.34,
          growth: 2.2,
          gravity: 0.15,
        });
      }
      this.fx.groundChips(new THREE.Vector3(p.x, p.y - 4.2, p.z), 6);
      this.floatAtWorld(new THREE.Vector3(p.x, p.y + 1.2, p.z + 2.6), `+${Math.round(gained)}% ground`, "float-heal");
      this.ui.log("Fresh sod and riprap bolted to the underside. She flies heavier.", "good");
    } else if (key === "crew") {
      if (st.boarding) {
        this.ui.toast("The boarding party is already fighting.", "info");
        return;
      }
      if (st.defend) {
        this.ui.toast("The deck is under attack — hold the line first.", "info");
        return;
      }
      if (res.crew >= st.crewCap) {
        this.ui.toast("The crew is at full muster.", "info");
        return;
      }
      if (res.supplies < GAME.COSTS.recruitCrew.supplies) {
        this.ui.toast("Recruiting needs 6 supplies.", "warn");
        this.audio.deny();
        return;
      }
      res.supplies -= GAME.COSTS.recruitCrew.supplies;
      const add = Math.min(3, st.crewCap - res.crew);
      res.crew += add;
      this.audio.ui();
      this.floatAtWorld(new THREE.Vector3(p.x, p.y + 2.0, p.z + 2.4), `+${add} crew`, "float-heal");
      this.ui.log(`Recruited ${add} new hands from the porch steps.`, "good");
    }
    this.writeSave();
  }

  /* ---------- grappling hooks ---------- */

  tryGrapple() {
    const st = this.state;
    if (!this.isActiveMode() || st.paused) return;
    if (st.mode === "defend") {
      this.ui.toast("Deck fight! Clear the raiders first.", "warn");
      this.audio.deny();
      return;
    }
    if (st.mode === "boarding") {
      this.ui.toast("Clear their deck first — the hooks are fast.", "info");
      return;
    }
    if (st.mode !== "combat") {
      this.ui.toast("The hooks are already fast.", "info");
      return;
    }
    const r = st.rival;
    if (!r || !r.root || r.removed) return;
    if (st.cloudCover) {
      this.ui.toast("Cloud bank hides their rim — no line of sight for the hooks.", "info");
      this.audio.deny();
      return;
    }
    const dist = this.rivalDistance();
    if (dist > GAME.GRAPPLE_RANGE + 0.5) {
      this.ui.toast(`Out of grapple range — ${Math.ceil(dist - GAME.GRAPPLE_RANGE)} m to go`, "warn");
      this.audio.deny();
      return;
    }
    this.startGrapple(r);
  }

  startGrapple(r) {
    const st = this.state;
    this.player.root.updateMatrixWorld(true);
    r.root.updateMatrixWorld(true);
    const pWorld = this.player.islandRoot;
    const rWorld = r.island.islandRoot;
    const combos = [];
    this.player.anchorPoints.forEach((pa, pi) => {
      const wa = pWorld.localToWorld(pa.clone());
      r.island.anchorPoints.forEach((ra, ri) => {
        const wb = rWorld.localToWorld(ra.clone());
        combos.push({ pi, ri, d: wa.distanceTo(wb) });
      });
    });
    combos.sort((a, b) => a.d - b.d);
    const chosen = [];
    const usedP = new Set();
    const usedR = new Set();
    for (const c of combos) {
      if (usedP.has(c.pi) || usedR.has(c.ri)) continue;
      chosen.push(c);
      usedP.add(c.pi);
      usedR.add(c.ri);
      if (chosen.length === 3) break;
    }
    if (!this.ropeMat) {
      this.ropeMat = new THREE.MeshStandardMaterial({ color: 0x46382d, roughness: 0.7, metalness: 0.28, emissive: 0x3a2510, emissiveIntensity: 0.32 });
    }
    const hookGeo = new THREE.ConeGeometry(0.17, 0.55, 6);
    hookGeo.rotateX(Math.PI / 2);
    const ropes = chosen.map((c, i) => {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.ropeMat);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      this.scene.add(mesh);
      const hook = new THREE.Mesh(hookGeo, this.player.mats.brass);
      this.scene.add(hook);
      return {
        pLocal: this.player.anchorPoints[c.pi].clone(),
        rLocal: r.island.anchorPoints[c.ri].clone(),
        mesh,
        hook,
        phase: i * 2.1,
      };
    });
    st.grapple = { fly: 0, flyDur: 0.46, attached: false, r, ropes };
    r.tetherDir.set(r.root.position.x - this.player.root.position.x, 0, r.root.position.z - this.player.root.position.z);
    if (r.tetherDir.lengthSq() < 0.001) r.tetherDir.set(1, 0, 0);
    r.tetherDir.normalize();
    r.vel.set(0, 0, 0);
    this.setPlayMode("pulling");
    st.cooldowns.grapple = 1.0;
    this.audio.grapple();
    st.shake = Math.max(st.shake, 0.15);
  }

  cleanupGrapple() {
    const g = this.state?.grapple;
    if (!g) return;
    for (const rope of g.ropes) {
      this.scene.remove(rope.mesh);
      rope.mesh.geometry.dispose();
      this.scene.remove(rope.hook);
    }
    if (g.r) {
      g.r.cutT = null;
      g.r.cutWarned = false;
    }
    this.state.grapple = null;
  }

  updateGrappleRopes(dt, t) {
    const st = this.state;
    const g = st.grapple;
    if (!g) return;
    const r = g.r;
    if (!r || !r.root || r.removed) return;
    if (g.fly < 1) {
      g.fly = Math.min(1, g.fly + dt / g.flyDur);
      if (g.fly >= 1 && !g.attached) {
        g.attached = true;
        this.audio.clang();
        st.shake = Math.max(st.shake, 0.3);
        this.ui.toast("Hooks bite! Pulling them in.", "good");
        this.ui.log("Grappling hooks bite into the rim. Reeling them alongside.", "good");
        for (const rope of g.ropes) {
          const w = r.island.islandRoot.localToWorld(rope.rLocal.clone());
          this.fx.glow(w.x, w.y, w.z, { count: 8, colors: [0xffd485, 0xffe6b8, 0xff9a47], size: 0.32, speed: 2.4, life: 0.45, gravity: 1.2 });
        }
      }
    }
    const ease = 1 - Math.pow(1 - g.fly, 3);
    const dist = this.rivalDistance();
    const tension = g.attached ? THREE.MathUtils.clamp(1 - (dist - GAME.PULL_TETHER) / 18, 0, 1) : 0;
    const pRoot = this.player.islandRoot;
    const rRoot = r.island.islandRoot;
    for (const rope of g.ropes) {
      const p0 = pRoot.localToWorld(rope.pLocal.clone());
      const p1 = rRoot.localToWorld(rope.rLocal.clone());
      let end;
      let sag;
      if (g.fly < 1) {
        end = p0.clone().lerp(p1, ease);
        end.y += Math.sin(Math.PI * ease) * 0.95;
        sag = 0.08 + 0.24 * (1 - ease);
      } else {
        end = p1.clone();
        sag = 0.14 + (1 - tension) * 0.5 + Math.sin(t * 3.1 + rope.phase) * 0.03;
      }
      const mid1 = p0.clone().lerp(end, 0.34);
      mid1.y -= sag * 0.85;
      const mid2 = p0.clone().lerp(end, 0.68);
      mid2.y -= sag * 0.62;
      const curve = new THREE.CatmullRomCurve3([p0, mid1, mid2, end]);
      const geo = new THREE.TubeGeometry(curve, 17, 0.052, 6, false);
      rope.mesh.geometry.dispose();
      rope.mesh.geometry = geo;
      rope.hook.position.copy(end);
      const tangent = curve.getTangent(1);
      rope.hook.lookAt(end.x + tangent.x, end.y + tangent.y, end.z + tangent.z);
      rope.hook.visible = g.fly > 0.2;
    }
  }

  /* ---------- boarding ---------- */

  computeSupportBonus() {
    const st = this.state;
    let bonus = 0;
    for (const b of st.activeBalloons) if (!b.leaving) bonus += 0.045;
    for (const z of st.activeZeppelins) if (!z.leaving) bonus += 0.09;
    return Math.min(0.45, bonus);
  }

  tryBoard() {
    const st = this.state;
    if (!this.isActiveMode() || st.paused) return;
    const r = st.rival;
    if (!r) return;
    if (st.mode === "defend") {
      this.ui.toast("Deck fight! Clear the raiders first.", "warn");
      this.audio.deny();
      return;
    }
    if (st.boarding) {
      this.ui.toast(
        st.boarding.phase === "deploy"
          ? "Pick where your party lands first — press 1, 2 or 3, or click a marker."
          : "Boarding is already underway — press [F] for grapeshot.",
        "info"
      );
      return;
    }
    if (!st.grapple || !st.grapple.attached) {
      this.ui.toast(this.touchMode ? "Fire the grapple first when within 34 m." : "Fire a grapple first [R] when within 34 m.", "warn");
      this.audio.deny();
      return;
    }
    const dist = this.rivalDistance();
    if (st.mode === "pulling" || dist > GAME.BOARD_DIST + 0.8) {
      this.ui.toast(`Pull them closer — ${Math.max(0, Math.ceil(dist - GAME.PULL_TETHER))} m to go`, "warn");
      this.audio.deny();
      return;
    }
    const res = st.resources;
    if (res.crew <= 0) {
      this.ui.toast(this.touchMode ? "No crew left to send. Recruit more from the workshop." : "No crew left to send. Recruit more [X].", "warn");
      this.audio.deny();
      return;
    }
    if (res.supplies < this.boardCost()) {
      this.ui.toast(`Need ${this.boardCost()} supplies to arm the boarding party.`, "warn");
      this.audio.deny();
      return;
    }
    this.startBoarding(r);
  }

  startBoarding(r) {
    const st = this.state;
    const res = st.resources;
    res.supplies -= this.boardCost();
    const party = res.crew;
    res.crew = 0;
    const militiaLeft = Math.max(1, r.militia);
    r.militia = militiaLeft;
    st.boarding = {
      party,
      partyStart: party,
      militia: militiaLeft,
      militiaStart: militiaLeft,
      timer: 0,
      round: 0,
      supportBonus: 0,
      target: r.data.name,
      fxT: 0.2,
      phase: "deploy",
      zoneIdx: -1,
      figOurs: 0,
      figFoe: 0,
      partyAcc: 0,
      milAcc: 0,
      volley: null,
      event: null,
      wobbled: false,
    };
    this.setPlayMode("boarding");
    this.initBoarderFx();
    this.paintBoarderColors(r);
    this.boarderFx.group.visible = true;
    this.buildZoneMarkers(r);
    this.setupBoarderFigures(st.boarding, r);
    this.audio.boardHorn();
    this.ui.toast("Boarders ready — pick where they land!", "good");
    this.ui.log(`${party} boarders take the ropes to ${r.data.name}. Pick a landing zone on their deck — 1, 2 or 3.`, "good");
  }

  /* Local deck helpers: x runs along the rival's front, +z faces the player. */
  deckEdgeZ(x) {
    const t = Math.max(0, 1 - (x / 5.35) * (x / 5.35));
    return 3.95 * Math.sqrt(t);
  }

  zoneLocalWorld(x, z, y, out = new THREE.Vector3()) {
    const r = this.state.rival;
    r.island.islandRoot.updateWorldMatrix(true, true);
    return r.island.islandRoot.localToWorld(out.set(x, y, z));
  }

  zonePointWorld(zoneIdx, dx, y, dz, out = new THREE.Vector3()) {
    const zone = BOARDING.ZONES[zoneIdx] || BOARDING.ZONES[1];
    const x = THREE.MathUtils.clamp(zone.cx + dx, -3.1, 3.1);
    return this.zoneLocalWorld(x, this.deckEdgeZ(x) - 0.36 + dz, y, out);
  }

  figureSlot(zoneIdx, team, aliveIndex, aliveCount) {
    const zone = BOARDING.ZONES[zoneIdx] || BOARDING.ZONES[1];
    const lane = aliveIndex % 5;
    const rank = Math.floor(aliveIndex / 5);
    const lanesHere = rank === 0 ? Math.min(5, Math.max(1, aliveCount)) : Math.max(1, aliveCount - 5);
    // militia stand half a lane off the boarders' line so both ranks read from the camera
    const dx = (lane - (lanesHere - 1) / 2) * 0.31 + (aliveCount > 5 ? (rank === 1 ? 0.15 : -0.15) : 0) + (team === 1 ? 0.155 : -0.04);
    const x = THREE.MathUtils.clamp(zone.cx + dx, -2.92, 2.92);
    const edge = this.deckEdgeZ(x);
    const zMin = zone.key === "street" ? 3.2 : 3.02;
    let z = team === 0 ? edge - 0.24 - rank * 0.19 : edge - 0.68 - rank * 0.19;
    z = Math.max(zMin, Math.min(edge - 0.06, z));
    return { x, z };
  }

  chooseLandingZone(idx) {
    const st = this.state;
    const b = st.boarding;
    const r = st.rival;
    if (!b || !r || st.mode !== "boarding" || b.phase !== "deploy") return;
    const zi = Number(idx);
    const zone = BOARDING.ZONES[zi];
    if (!zone) return;
    b.zoneIdx = zi;
    b.phase = "clash";
    b.timer = 1.0;
    this.clearZoneMarkers();
    this.setupBoarderFigures(b, r);
    const center = this.zonePointWorld(zi, 0, 1.15, 0.12, new THREE.Vector3());
    this.fx.ring(center.x, center.y - 0.65, center.z, { from: 0.7, to: 3.6, life: 0.55, color: 0xffd18a, opacity: 0.55, horizontal: true });
    this.audio.clang();
    this.ui.log(`${b.party} boarders storm the ${zone.label.toLowerCase()}. ${zone.effect}.`, "good");
    this.floatAtWorld(center.clone().add(new THREE.Vector3(0, 0.9, 0)), zone.key === "street" ? "Head-on push!" : zone.key === "rig" ? "Rigging cut!" : "Guns spiked!", "float-heal");
    if (zone.firstStrike > 0) {
      const lost = Math.min(b.militia, zone.firstStrike);
      b.militia -= lost;
      r.militia = b.militia;
      st.stats.militia = (st.stats.militia || 0) + lost;
      const from = [];
      if (st.grapple && st.grapple.ropes.length) {
        for (const rope of st.grapple.ropes) from.push(this.player.islandRoot.localToWorld(rope.pLocal.clone()).add(new THREE.Vector3(0, 0.7, 0)));
      } else {
        from.push(this.player.root.position.clone().add(new THREE.Vector3(0, 2, 0)));
      }
      const hits = [];
      for (let i = 0; i < 3; i++) hits.push(this.zonePointWorld(zi, rr(Math.random, -0.6, 0.6), rr(Math.random, 0.45, 1.0), rr(Math.random, -0.5, 0.0), new THREE.Vector3()));
      for (let i = 0; i < 3; i++) {
        const a = from[i % from.length];
        this.fx.tracer(a, hits[i], 0xffc46b, 0.28);
        this.fx.glow(hits[i].x, hits[i].y, hits[i].z, { count: 8, colors: [0xffcf7d, 0xffe6b8, 0xff9a52], size: 0.3, speed: 2.6, life: 0.4, alpha: 0.9 });
      }
      this.syncBoarderFigures(b, r);
      this.floatAtWorld(hits[1].clone().add(new THREE.Vector3(0, 0.7, 0)), `−${lost} militia`, "float-dmg");
      r.hitShake = Math.max(r.hitShake, 0.5);
      this.audio.hit(0.55);
      st.shake = Math.max(st.shake, 0.14);
      if (b.militia <= 0) {
        this.winBattle();
        return;
      }
    }
    this.ui.toast(`Landing at ${zone.label}! ${zone.short.charAt(0).toUpperCase() + zone.short.slice(1)}.`, "good");
  }

  initBoarderFx() {
    if (this.boarderFx) return;
    const OURS = BOARDING.MAX_OURS_FIGURES;
    const FOES = BOARDING.MAX_FOE_FIGURES;
    const MAX = OURS + FOES;
    const group = new THREE.Group();
    group.name = "boarder-fx";
    group.visible = false;
    this.scene.add(group);
    const whiteMat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
    const parts = {
      torso: new THREE.InstancedMesh(UNIT_BOX, whiteMat(), MAX),
      legs: new THREE.InstancedMesh(UNIT_BOX, whiteMat(), MAX),
      head: new THREE.InstancedMesh(UNIT_SPHERE_LO, whiteMat(), MAX),
      hat: new THREE.InstancedMesh(UNIT_BOX, whiteMat(), MAX),
      rifle: new THREE.InstancedMesh(UNIT_BOX, new THREE.MeshStandardMaterial({ color: 0x5c4530, roughness: 0.85 }), MAX),
    };
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const cTorso = new THREE.Color();
    const cHat = new THREE.Color();
    const cHead = new THREE.Color();
    const cLegs = new THREE.Color();
    for (const key of Object.keys(parts)) {
      const m = parts[key];
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = false;
      group.add(m);
    }
    for (let i = 0; i < MAX; i++) {
      const ours = i < OURS;
      if (ours) {
        // bright amber coats and pale canvas hats: light against the deck
        cTorso.set(0xf2b25a);
        cHat.set(0xf3e8ce);
        cHead.set(0xdfb08a);
        cLegs.set(0x4c3c30);
      } else {
        // dark iron coats and terracotta caps: dark against the deck
        cTorso.set(0x423936);
        cHat.set(0x9a4130);
        cHead.set(i % 2 ? 0x8a5f42 : 0xb08060);
        cLegs.set(0x272220);
      }
      parts.torso.setColorAt(i, cTorso);
      parts.hat.setColorAt(i, cHat);
      parts.head.setColorAt(i, cHead);
      parts.legs.setColorAt(i, cLegs);
      for (const key of Object.keys(parts)) parts[key].setMatrixAt(i, zero);
    }
    for (const key of ["torso", "hat", "head", "legs"]) parts[key].instanceColor.needsUpdate = true;
    for (const key of Object.keys(parts)) parts[key].instanceMatrix.needsUpdate = true;
    const figs = [];
    for (let i = 0; i < MAX; i++) {
      const ours = i < OURS;
      figs.push({
        team: ours ? 0 : 1,
        idx: ours ? i : i - OURS,
        x: 0,
        z: 0,
        tx: 0,
        tz: 0,
        wob: i * 1.7,
        dead: false,
        fall: 0,
        fallDelay: 0,
        hidden: true,
      });
    }
    this.boarderFx = { group, parts, figs, zero, OURS, FOES, markers: null, markerHits: [], markerParts: [], markerRival: null };
    this.boarderFx.writeFigure = (i, base) => this.writeFigureMatrices(this.boarderFx, i, base);
  }

  paintBoarderColors(r) {
    const fx = this.boarderFx;
    if (!fx || !r) return;
    // rivals keep a hint of their own accent, but stay dark so militia never read like boarders
    const accent = new THREE.Color(r.data.accent || "#b85f3d");
    const torso = new THREE.Color(0x342c2a).lerp(accent, 0.16);
    const hat = new THREE.Color(0x7a3226).lerp(accent, 0.14);
    for (let i = 0; i < fx.figs.length; i++) {
      if (fx.figs[i].team !== 1) continue;
      fx.parts.torso.setColorAt(i, torso);
      fx.parts.hat.setColorAt(i, hat);
    }
    fx.parts.torso.instanceColor.needsUpdate = true;
    fx.parts.hat.instanceColor.needsUpdate = true;
  }

  hideBoarderFx() {
    this.clearZoneMarkers();
    if (this.boarderFx) this.boarderFx.group.visible = false;
  }

  setupBoarderFigures(b, r) {
    const fx = this.boarderFx;
    if (!fx || !b) return;
    const cntO = b.party > 0 ? Math.min(fx.OURS, Math.max(1, Math.ceil(b.party / BOARDING.CREW_PER_FIGURE))) : 0;
    const cntF = b.militia > 0 ? Math.min(fx.FOES, Math.max(1, Math.ceil(b.militia / BOARDING.MILITIA_PER_FIGURE))) : 0;
    b.figOurs = cntO;
    b.figFoe = cntF;
    const zoneIdx = b.zoneIdx >= 0 ? b.zoneIdx : 1;
    for (const f of fx.figs) {
      f.dead = false;
      f.fall = 0;
      f.fallDelay = 0;
      f.wob = Math.random() * 6.28;
      f.hidden = f.idx >= (f.team === 0 ? cntO : cntF);
      if (f.hidden) continue;
      if (f.team === 0 && b.phase !== "clash") {
        // waiting on the ropes above the rival's front rim
        f.x = -0.95 + f.idx * 0.215;
        f.z = this.deckEdgeZ(f.x) + 0.05 + (f.idx % 2) * 0.1;
        f.tx = f.x;
        f.tz = f.z;
      } else {
        const s = this.figureSlot(f.team === 0 ? zoneIdx : b.phase === "clash" ? zoneIdx : 1, f.team, f.idx, f.team === 0 ? cntO : cntF);
        f.x = s.x;
        f.z = s.z;
        f.tx = s.x;
        f.tz = s.z;
      }
    }
    for (const key of ["torso", "legs", "head", "hat", "rifle"]) {
      const mesh = fx.parts[key];
      for (let i = 0; i < fx.figs.length; i++) if (fx.figs[i].hidden) mesh.setMatrixAt(i, fx.zero);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  syncBoarderFigures(b, r) {
    const fx = this.boarderFx;
    if (!fx || !b) return { 0: null, 1: null };
    const want = [
      b.party > 0 ? Math.min(fx.OURS, Math.max(1, Math.ceil(b.party / BOARDING.CREW_PER_FIGURE))) : 0,
      b.militia > 0 ? Math.min(fx.FOES, Math.max(1, Math.ceil(b.militia / BOARDING.MILITIA_PER_FIGURE))) : 0,
    ];
    const fallPos = { 0: null, 1: null };
    for (const team of [0, 1]) {
      const alive = fx.figs.filter((f) => f.team === team && !f.dead && !f.hidden);
      let drop = alive.length - want[team];
      for (let k = alive.length - 1; k >= 0 && drop > 0; k--, drop--) {
        const f = alive[k];
        f.dead = true;
        f.fall = 0;
        f.fallDelay = 0.03 + (alive.length - 1 - k) * 0.07;
        if (!fallPos[team]) fallPos[team] = { x: f.x, z: f.z };
      }
    }
    return fallPos;
  }

  writeFigureMatrices(fx, i, base) {
    const p = fx.parts;
    const put = (mesh, px, py, pz, sx, sy, sz, rx = 0, ry = 0, rz = 0) => {
      _bV2.set(px, py, pz);
      _bE2.set(rx, ry, rz);
      _bQ2.setFromEuler(_bE2);
      _bV3.set(sx, sy, sz);
      _bM2.compose(_bV2, _bQ2, _bV3);
      _bM3.multiplyMatrices(base, _bM2);
      mesh.setMatrixAt(i, _bM3);
    };
    const team = fx.figs[i] ? fx.figs[i].team : 0;
    put(p.torso, 0, 0.55, 0, 0.27, 0.36, 0.17);
    put(p.legs, 0, 0.19, 0, 0.2, 0.36, 0.12);
    put(p.head, 0, 0.82, 0.015, 0.105, 0.115, 0.105);
    if (team === 0) {
      // boarders: wide pale brim
      put(p.hat, 0, 0.92, 0.0, 0.36, 0.07, 0.36);
    } else {
      // militia: tall dark shako
      put(p.hat, 0, 0.955, 0.0, 0.18, 0.19, 0.18);
    }
    put(p.rifle, 0.2, 0.54, 0.16, 0.05, 0.6, 0.055, 0.95, -0.12, -0.16);
  }

  clearZoneMarkers() {
    const fx = this.boarderFx;
    if (!fx) return;
    if (fx.markers) {
      if (fx.markerRival && fx.markerRival.island) fx.markerRival.island.islandRoot.remove(fx.markers);
      fx.markers.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (o.material.map) o.material.map.dispose();
          o.material.dispose();
        }
      });
    }
    fx.markers = null;
    fx.markerHits = [];
    fx.markerParts = [];
    fx.markerRival = null;
  }

  makeZoneLabel(text) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 96;
    const ctx = c.getContext("2d");
    const round = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };
    ctx.fillStyle = "rgba(16, 27, 30, 0.88)";
    round(8, 10, 496, 76, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(242, 193, 125, 0.95)";
    ctx.lineWidth = 4;
    round(8, 10, 496, 76, 10);
    ctx.stroke();
    ctx.fillStyle = "#fdf3e3";
    ctx.font = '800 50px "Big Shoulders Display", "Arial Narrow", Impact, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 256, 49);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.3, 0.43, 1);
    return sprite;
  }

  buildZoneMarkers(r) {
    const fx = this.boarderFx;
    if (!fx || !r) return;
    this.clearZoneMarkers();
    const group = new THREE.Group();
    group.name = "boarding-zones";
    const hits = [];
    const parts = [];
    BOARDING.ZONES.forEach((zone, i) => {
      // inset so the whole ring stays on the deck even on seeds with a tighter front rim
      const z = this.deckEdgeZ(zone.cx) - 0.36;
      const g = new THREE.Group();
      g.position.set(zone.cx, 0.06, z);
      const ringGeo = new THREE.TorusGeometry(0.58, 0.055, 8, 30);
      ringGeo.rotateX(Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd18a, transparent: true, opacity: 0.95, depthWrite: false });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      const discGeo = new THREE.CircleGeometry(0.52, 28);
      discGeo.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({ color: 0xffb24d, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.position.y = 0.01;
      const sprite = this.makeZoneLabel(zone.label.toUpperCase());
      const baseY = i === 1 ? 1.56 : 1.18;
      sprite.position.set(0, baseY, 0);
      for (const o of [ring, disc, sprite]) {
        o.userData.zone = i;
        hits.push(o);
      }
      g.add(disc, ring, sprite);
      group.add(g);
      parts.push({ ring, ringMat, disc, discMat, sprite, baseY, phase: i * 2.0 });
    });
    r.island.islandRoot.add(group);
    fx.markers = group;
    fx.markerHits = hits;
    fx.markerParts = parts;
    fx.markerRival = r;
  }

  updateBoardingVisuals(dt, t) {
    const fx = this.boarderFx;
    const st = this.state;
    const b = st.boarding;
    const r = st.rival;
    if (!fx || !b || !r || !r.root || r.removed) return;
    const islandRoot = r.island.islandRoot;
    islandRoot.updateWorldMatrix(true, true);
    const deploy = b.phase === "deploy";
    const clash = b.phase === "clash";
    const zoneIdx = b.zoneIdx >= 0 ? b.zoneIdx : 1;
    const zone = BOARDING.ZONES[zoneIdx];

    if (fx.markers) {
      fx.markers.visible = deploy;
      if (deploy) {
        for (const m of fx.markerParts) {
          const pulse = 0.5 + 0.5 * Math.sin(t * 3.4 + m.phase);
          const s = 1 + pulse * 0.09;
          m.ring.scale.set(s, 1, s);
          m.ringMat.opacity = 0.68 + pulse * 0.32;
          m.discMat.opacity = 0.12 + pulse * 0.14;
          m.sprite.position.y = m.baseY + Math.sin(t * 2.6 + m.phase) * 0.05;
        }
      }
    }

    const aliveByTeam = [[], []];
    for (const f of fx.figs) if (!f.dead && !f.hidden) aliveByTeam[f.team].push(f);
    const push = THREE.MathUtils.clamp((b.party / Math.max(1, b.partyStart) - b.militia / Math.max(1, b.militiaStart)) * 0.9, -1, 1);
    const mix = 1 - Math.exp(-6.5 * dt);
    for (const f of fx.figs) {
      if (f.hidden) continue;
      if (f.dead) {
        if (f.fallDelay > 0) f.fallDelay -= dt;
        else if (f.fall < 1) f.fall = Math.min(1, f.fall + dt / 0.42);
        continue;
      }
      if (clash) {
        const list = aliveByTeam[f.team];
        const s = this.figureSlot(zoneIdx, f.team, list.indexOf(f), list.length);
        f.tx = s.x;
        f.tz = s.z - push * 0.08;
      } else if (deploy) {
        if (f.team === 0) {
          f.tx = -0.95 + f.idx * 0.215;
          f.tz = this.deckEdgeZ(f.tx) + 0.05 + (f.idx % 2) * 0.1;
        } else {
          const s = this.figureSlot(1, 1, f.idx, b.figFoe || aliveByTeam[1].length);
          f.tx = s.x;
          f.tz = s.z;
        }
      }
      f.x += (f.tx - f.x) * mix;
      f.z += (f.tz - f.z) * mix;
    }

    const parts = fx.parts;
    for (let i = 0; i < fx.figs.length; i++) {
      const f = fx.figs[i];
      if (f.hidden) continue;
      let yBob = 0;
      let rotX = 0;
      let roll = 0;
      let yaw = f.team === 0 ? Math.PI : 0;
      const scale = f.team === 0 ? 1.22 : 1.2;
      if (f.dead) {
        // fall sideways along the rim, so bodies stay on the visible deck and never slide into the houses
        roll = (f.idx % 2 ? 1 : -1) * f.fall * 1.42;
        rotX = f.fall * 0.08;
        yBob = 0.03;
      } else if (clash) {
        const speed = f.team === 0 ? 7.6 : 6.3;
        const ph = t * speed + f.wob * 3.0;
        const thrust = Math.pow(Math.abs(Math.sin(ph)), 1.6);
        rotX = 0.13 + thrust * 0.27;
        yBob = 0.015 + Math.abs(Math.sin(ph)) * 0.03;
        yaw += Math.sin(t * 2.1 + f.wob) * 0.17;
        roll = Math.sin(ph * 0.5 + f.wob) * 0.05;
      } else {
        const ph = t * 2.0 + f.wob;
        yaw += Math.sin(ph) * 0.2;
        if (f.team === 0) {
          yBob = 0.16 + Math.sin(ph * 1.6) * 0.05;
          rotX = 0.08 + Math.sin(ph) * 0.08;
        } else {
          rotX = Math.sin(ph) * 0.04;
        }
      }
      _bV.set(f.x, 0.05 + yBob, f.z);
      islandRoot.localToWorld(_bV);
      _bE.set(rotX, yaw, roll, "YXZ");
      _bQ.setFromEuler(_bE);
      _bS.setScalar(scale);
      _bM.compose(_bV, _bQ, _bS);
      fx.writeFigure(i, _bM);
    }
    parts.torso.instanceMatrix.needsUpdate = true;
    parts.legs.instanceMatrix.needsUpdate = true;
    parts.head.instanceMatrix.needsUpdate = true;
    parts.hat.instanceMatrix.needsUpdate = true;
    parts.rifle.instanceMatrix.needsUpdate = true;
  }

  updateBoarding(dt, t) {
    const st = this.state;
    const b = st.boarding;
    const r = st.rival;
    if (!b || !r) return;
    b.supportBonus = this.computeSupportBonus();
    this.updateBoardingVisuals(dt, t);
    if (b.phase !== "clash") return;
    const zone = BOARDING.ZONES[b.zoneIdx];
    if (!zone) return;

    // constant small-arms fire across the scrum
    b.fxT -= dt;
    if (b.fxT <= 0) {
      b.fxT = 0.17 + Math.random() * 0.1;
      const ours = this.zonePointWorld(b.zoneIdx, rr(Math.random, -0.62, 0.62), rr(Math.random, 0.55, 0.95), 0.08, new THREE.Vector3());
      const foe = this.zonePointWorld(b.zoneIdx, rr(Math.random, -0.62, 0.62), rr(Math.random, 0.5, 0.92), -0.42, new THREE.Vector3());
      const flip = Math.random() < 0.5;
      this.fx.tracer(flip ? ours : foe, flip ? foe : ours, Math.random() < 0.55 ? 0xffd18a : 0xff9a52, 0.2);
      if (Math.random() < 0.5) this.fx.glow(foe.x, ours.y, foe.z, { count: 3, colors: [0xffd485, 0xfff0cc, 0xff9a47], size: 0.24, speed: 1.8, life: 0.25, alpha: 0.85 });
    }

    // grapeshot lands after its flight, so the casualties follow the visible impact
    if (b.volley) {
      b.volley.t -= dt;
      if (b.volley.t <= 0) {
        this.landGrapeshot(b, r, zone);
        if (st.boarding !== b) return;
      }
    }

    // swivel gun crew: a countdown the player can stop with grapeshot
    if (b.event) {
      b.event.t -= dt;
      if (b.event.t <= 0) {
        this.fireSwivel(b, r, zone);
        if (st.boarding !== b) return;
      }
    }

    b.timer -= dt;
    if (b.timer > 0) return;
    b.round++;
    const waver = b.wobbled ? BOARDING.WAVER_MUL : 1;
    const support = 1 + b.supportBonus;
    // fractional casualties carry over between rounds, so small crews still lose people
    b.partyAcc = (b.partyAcc || 0) + ((b.militia * BOARDING.MILITIA_KILL_RATE * zone.militiaMul * waver) / (1 + b.supportBonus * 0.8)) * (0.85 + Math.random() * 0.3);
    b.milAcc = (b.milAcc || 0) + b.party * BOARDING.PARTY_KILL_RATE * zone.partyMul * support * (0.85 + Math.random() * 0.3);
    let pKill = Math.floor(b.partyAcc + 1e-6);
    let eKill = Math.floor(b.milAcc + 1e-6);
    b.partyAcc = Math.max(0, b.partyAcc - pKill);
    b.milAcc = Math.max(0, b.milAcc - eKill);
    // if a round passes with no one down, the stronger side presses the weaker one
    if (pKill === 0 && eKill === 0 && b.round % 2 === 0) {
      if (b.party <= b.militia) {
        pKill = 1;
        b.partyAcc = 0;
      } else {
        eKill = 1;
        b.milAcc = 0;
      }
    }
    pKill = Math.min(b.party, pKill);
    eKill = Math.min(b.militia, eKill);
    b.party = Math.max(0, b.party - pKill);
    b.militia = Math.max(0, b.militia - eKill);
    r.militia = b.militia;
    if (eKill > 0) st.stats.militia = (st.stats.militia || 0) + eKill;
    if (pKill > 0) st.stats.crewLost = (st.stats.crewLost || 0) + pKill;
    b.timer = BOARDING.ROUND_TIME;
    const falls = this.syncBoarderFigures(b, r);
    const c = this.zonePointWorld(b.zoneIdx, 0, 0.8, -0.16, new THREE.Vector3());
    this.fx.glow(c.x, c.y, c.z, { count: 9, colors: [0xffcf7d, 0xffe6b8, 0xff9a52], size: 0.3, speed: 2.6, life: 0.38, alpha: 0.9 });
    r.hitShake = Math.max(r.hitShake, 0.42);
    this.audio.hit(0.42);
    if (b.round % 2 === 0) this.audio.clang();
    st.shake = Math.max(st.shake, 0.06);

    // floating casualty counts over the deck fight
    const foeAnchor = falls[1]
      ? this.zoneLocalWorld(falls[1].x, falls[1].z, 1.3, new THREE.Vector3())
      : this.zonePointWorld(b.zoneIdx, rr(Math.random, -0.4, 0.4), 1.35, 0.0, new THREE.Vector3());
    if (eKill > 0) this.floatAtWorld(foeAnchor, `−${eKill} militia`, "float-dmg");
    if (pKill > 0) {
      const ourAnchor = falls[0]
        ? this.zoneLocalWorld(falls[0].x, falls[0].z, 1.35, new THREE.Vector3())
        : this.zonePointWorld(b.zoneIdx, rr(Math.random, -0.4, 0.4), 1.5, 0.12, new THREE.Vector3());
      this.floatAtWorld(ourAnchor, `−${pKill} crew`, "float-player");
    }
    // every third clash, a gun crew runs to a swivel gun; grapeshot stops it before it fires
    if (b.round % 3 === 0 && !b.event && b.militia > 4 && b.phase === "clash") this.startSwivelEvent(b, r, zone);
    // militia waver once their line falls below a third
    if (!b.wobbled && b.militia > 0 && b.militia <= Math.max(1, Math.floor(b.militiaStart * BOARDING.WAVER_SHARE))) {
      b.wobbled = true;
      const wc = this.zonePointWorld(b.zoneIdx, 0, 1.7, -0.1, new THREE.Vector3());
      this.floatAtWorld(wc, "Militia wavering!", "float-heal");
      this.ui.log("Their line is breaking — the militia waver and hit softer.", "good");
      this.audio.clang();
    }
    if (b.militia <= 0) {
      this.winBattle();
      return;
    }
    if (b.party <= 0) this.repelBoarding();
  }

  // a swivel gun crew on the rival deck: fires in SWIVEL_WINDOW seconds unless grapeshot stops it
  startSwivelEvent(b, r, zone) {
    b.event = { type: "swivel", t: BOARDING.SWIVEL_WINDOW };
    const lx = THREE.MathUtils.clamp(zone.cx + 1.0, -2.8, 2.8);
    const lz = this.deckEdgeZ(lx) - 0.82;
    const pt = this.zoneLocalWorld(lx, lz, 0.24, new THREE.Vector3());
    const c = this.zoneLocalWorld(lx, lz, 0.95, new THREE.Vector3());
    this.fx.ring(pt.x, pt.y, pt.z, { from: 0.9, to: 0.55, life: BOARDING.SWIVEL_WINDOW, color: 0xff5a3a, opacity: 0.85, horizontal: true });
    this.fx.glow(c.x, c.y, c.z, { count: 6, colors: [0xff6a3a, 0xffb057, 0xffe0a0], size: 0.3, speed: 1.8, life: 0.5, alpha: 0.85 });
    this.floatAtWorld(c.clone().add(new THREE.Vector3(0, 0.5, 0)), "Swivel gun!", "float-warn");
    this.audio.telegraph("swivel");
  }

  fireSwivel(b, r, zone) {
    const st = this.state;
    b.event = null;
    const kill = Math.min(b.party, BOARDING.SWIVEL_CREW_KILL);
    if (kill <= 0) return;
    b.party = Math.max(0, b.party - kill);
    st.stats.crewLost = (st.stats.crewLost || 0) + kill;
    b.timer = Math.max(b.timer, 0.2);
    const lx = THREE.MathUtils.clamp(zone.cx + 1.0, -2.8, 2.8);
    const gun = this.zoneLocalWorld(lx, this.deckEdgeZ(lx) - 0.82, 0.9, new THREE.Vector3());
    const aim = this.zonePointWorld(b.zoneIdx, 0, 0.85, 0.05, new THREE.Vector3());
    for (let i = 0; i < 3; i++) {
      const pt = this.zonePointWorld(b.zoneIdx, rr(Math.random, -0.6, 0.6), 0.85, 0.05, new THREE.Vector3());
      this.fx.tracer(gun, pt, 0xff6b47, 0.22);
      this.fx.glow(pt.x, pt.y, pt.z, { count: 7, colors: [0xffcf7d, 0xff9a52, 0xff5a3a], size: 0.32, speed: 2.8, life: 0.35, alpha: 0.9, gravity: 1.2 });
    }
    this.fx.muzzle(gun, aim.sub(gun).normalize(), "enemy", 0.9);
    this.audio.swivel();
    this.audio.hit(0.55);
    st.shake = Math.max(st.shake, 0.2);
    r.hitShake = Math.max(r.hitShake, 0.3);
    this.syncBoarderFigures(b, r);
    const anchor = this.zonePointWorld(b.zoneIdx, 0, 1.45, 0.12, new THREE.Vector3());
    this.floatAtWorld(anchor, `−${kill} crew`, "float-player");
    this.floatAtWorld(gun.clone().add(new THREE.Vector3(0, 0.6, 0)), "Swivel fired!", "float-warn");
    this.ui.log("Their swivel gun barks across the deck. Boarders fall.", "danger");
    if (b.party <= 0) this.repelBoarding();
  }

  fireGrapeshot() {
    const st = this.state;
    const b = st.boarding;
    const r = st.rival;
    if (!b || !r) return;
    if (b.phase !== "clash") {
      this.ui.toast(this.touchMode ? "Pick where your party lands first — tap a zone or a marker." : "Pick where your party lands first — press 1, 2 or 3, or click a marker.", "info");
      return;
    }
    if (st.cooldowns.cannons > 0 || b.volley || b.militia <= 0) return;
    const zone = BOARDING.ZONES[b.zoneIdx] || BOARDING.ZONES[1];
    const roll = BOARDING.GRAPESHOT_BASE + (Math.random() < 0.5 ? 1 : 0) + zone.grapBonus + this.grapeBonus();
    st.cooldowns.cannons = this.grapeCooldown();
    st.stats.grapeshotVolleys = (st.stats.grapeshotVolleys || 0) + 1;

    // the guns fire now; the shot lands a moment later so the whole volley reads on deck
    r.island.islandRoot.updateWorldMatrix(true, true);
    const front = r.island.islandRoot.getWorldDirection(new THREE.Vector3());
    const side = new THREE.Vector3(-front.z, 0, front.x);
    const up = new THREE.Vector3(0, 1, 0);
    const muzzle = this.player.muzzleWorld(0, new THREE.Vector3());
    const toDeck = this.zonePointWorld(b.zoneIdx, 0, 0.9, -0.25, new THREE.Vector3()).sub(muzzle).normalize();
    this.fx.muzzle(muzzle, toDeck, "player", 1.15);
    this.audio.cannon(0.62);

    // a fan of five big glowing balls drops from the player's side onto the militia line
    const n = 5;
    for (let i = 0; i < n; i++) {
      const lx = THREE.MathUtils.clamp(zone.cx + (i - (n - 1) / 2) * 0.34 + rr(Math.random, -0.07, 0.07), -2.9, 2.9);
      const lz = this.deckEdgeZ(lx) - 0.62 + rr(Math.random, -0.14, 0.08);
      const hit = this.zoneLocalWorld(lx, lz, rr(Math.random, 0.7, 1.05), new THREE.Vector3());
      // start low and close to the deck, fanned out, so the whole arc stays in view between the HUD panels
      const start = hit
        .clone()
        .addScaledVector(front, rr(Math.random, 1.4, 2.3))
        .addScaledVector(up, rr(Math.random, 1.8, 2.6))
        .addScaledVector(side, (i - (n - 1) / 2) * 0.62 + rr(Math.random, -0.25, 0.25));
      this.fx.pellet(start, hit, {
        arc: rr(Math.random, 0.25, 0.5),
        duration: 0.29 - i * 0.004,
        delay: i * 0.011,
        size: rr(Math.random, 1.45, 1.7),
        onArrive: (pt) => this.grapeshotHit(pt),
      });
    }
    b.volley = { t: BOARDING.GRAPESHOT_FLIGHT, roll };
  }

  // small spark burst where one grapeshot ball meets the deck
  grapeshotHit(pt) {
    this.fx.glow(pt.x, pt.y, pt.z, { count: 9, colors: [0xffe2a6, 0xffb24d, 0xfff6dd, 0xff8a3d], size: 0.36, speed: 3.4, life: 0.32, spread: 0.3, alpha: 0.8, gravity: 1.4 });
    this.fx.glow(pt.x, pt.y, pt.z, { count: 1, color: 0xffe9bf, size: 1.1, speed: 0.2, life: 0.15, alpha: 0.55, gravity: 0 });
    this.fx.smoke(pt.x, pt.y, pt.z, { count: 2, color: 0x776c60, size: 0.62, speed: 1.1, up: 0.65, life: 0.85, spread: 0.28, alpha: 0.34, growth: 2.1 });
  }

  // the volley lands: drop the militia, flash the deck and show the count
  landGrapeshot(b, r, zone) {
    const v = b.volley;
    b.volley = null;
    if (!v || b.phase !== "clash") return;
    const kill = Math.min(b.militia, v.roll);
    if (kill <= 0) return;
    const st = this.state;
    b.militia = Math.max(0, b.militia - kill);
    r.militia = b.militia;
    st.stats.militia = (st.stats.militia || 0) + kill;
    st.stats.grapeshotKills = (st.stats.grapeshotKills || 0) + kill;
    r.hitShake = Math.max(r.hitShake, 0.85);
    st.shake = Math.max(st.shake, 0.24);
    this.audio.grape();
    this.audio.hit(0.62);
    this.syncBoarderFigures(b, r);

    // deck-wide flash, rolling smoke and a shock ring that shows where the shot landed
    const edge = this.deckEdgeZ(zone.cx) - 0.62;
    const c = this.zoneLocalWorld(zone.cx, edge, 0.85, new THREE.Vector3());
    const ringAt = this.zoneLocalWorld(zone.cx, edge, 0.11, new THREE.Vector3());
    this.fx.glow(c.x, c.y, c.z, { count: 20, colors: [0xffe2a6, 0xffb24d, 0xfff6dd, 0xff8a3d], size: 0.44, speed: 5.4, life: 0.5, spread: 0.85, alpha: 0.82, gravity: 1.2 });
    this.fx.glow(c.x, c.y + 0.15, c.z, { count: 1, color: 0xffe4b0, size: 1.5, speed: 0.3, life: 0.2, spread: 0.3, alpha: 0.3, gravity: 0 });
    this.fx.smoke(c.x, c.y - 0.25, c.z, { count: 10, color: 0x6f665c, size: 0.95, speed: 1.8, up: 0.75, life: 1.25, spread: 0.85, alpha: 0.38, growth: 2.6 });
    this.fx.ring(ringAt.x, ringAt.y, ringAt.z, { from: 0.7, to: 4.2, life: 0.55, color: 0xffd18a, opacity: 0.9, horizontal: true });
    this.fx.ring(ringAt.x, ringAt.y + 0.03, ringAt.z, { from: 0.3, to: 2.2, life: 0.34, color: 0xfff2d2, opacity: 0.85, horizontal: true });
    this.grapeshotCallout(zone, kill);

    if (b.event && b.event.type === "swivel") {
      b.event = null;
      this.ui.log("Grapeshot cuts down the swivel gun crew. The gun stays silent.", "good");
      this.floatAtWorld(c.clone().add(new THREE.Vector3(0.7, 0.75, 0)), "Swivel silenced!", "float-heal");
    }

    if (b.militia <= 0) {
      this.winBattle();
      return;
    }
    if (b.party <= 0) this.repelBoarding();
  }

  grapeshotCallout(zone, kill) {
    // float the count above the militia line, kept inside the screen
    const anchor = this.zoneLocalWorld(zone.cx, Math.max(2.9, this.deckEdgeZ(zone.cx) - 0.72), 2.15, new THREE.Vector3());
    this.camera.updateMatrixWorld();
    const v = this._tmp.copy(anchor).project(this.camera);
    if (v.z < -1 || v.z > 1) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pad = Math.min(96, w * 0.27);
    const x = THREE.MathUtils.clamp((v.x * 0.5 + 0.5) * w, pad, w - pad);
    const y = THREE.MathUtils.clamp((-v.y * 0.5 + 0.5) * h, 64, h - 96);
    this.ui.spawnVolley(x, y, kill);
  }

  repelBoarding() {
    const st = this.state;
    const b = st.boarding;
    const r = st.rival;
    if (!b) return;
    st.resources.crew += b.party;
    r.militia = Math.max(1, b.militia);
    st.boarding = null;
    this.hideBoarderFx();
    this.fx.clearPellets();
    this.setPlayMode("latched");
    st.cooldowns.cannons = Math.max(st.cooldowns.cannons, 0.4);
    r.hitShake = Math.max(r.hitShake, 0.35);
    this.ui.toast(this.touchMode ? "Boarding repelled — rally, recruit more crew, and try again." : "Boarding repelled — rally, recruit [X], and try again.", "warn");
    this.ui.log("The boarding party is thrown back across the ropes.", "danger");
    this.audio.deny();
  }

  /* ---------- deck defense: rival boarding raids on Harrow Lane ---------- */

  warnRaid(r) {
    const p = this.player.root.position;
    r.raidWarn = DEFENSE.WARN;
    r.raidT = DEFENSE.RAID_COOLDOWN + Math.random() * 5;
    this.audio.alarm();
    this.audio.telegraph("raid");
    this.fx.ring(p.x, p.y + 0.4, p.z + 1.8, { from: 7.6, to: 6.6, life: DEFENSE.WARN, color: 0xff7a4d, opacity: 0.5, horizontal: true });
    this.floatAtWorld(new THREE.Vector3(p.x, p.y + 2.8, p.z + 1.6), "Boarders incoming!", "float-warn");
    this.ui.toast(`${r.data.name} marines are swinging across! Hold them off on your deck.`, "warn");
    this.ui.log(`${r.data.name} throws a boarding party across the gap — they are heading for Harrow Lane!`, "warn");
  }

  defendLocalWorld(x, z, y, out = new THREE.Vector3()) {
    this.player.islandRoot.updateWorldMatrix(true, true);
    return this.player.islandRoot.localToWorld(out.set(x, y, z));
  }

  startRaid(r) {
    const st = this.state;
    const res = st.resources;
    const crew = Math.max(0, Math.floor(res.crew));
    const guard = Math.min(crew, THREE.MathUtils.clamp(Math.ceil(crew * DEFENSE.GUARD_SHARE), DEFENSE.GUARD_MIN, DEFENSE.GUARD_MAX));
    if (guard <= 0) {
      r.raidT = 6;
      return;
    }
    res.crew = crew - guard;
    const raiders = THREE.MathUtils.clamp(Math.ceil(r.militia * DEFENSE.RAIDER_SHARE) + (st.hard ? 1 : 0), DEFENSE.RAIDER_MIN, DEFENSE.RAIDER_MAX);
    st.defend = {
      guard,
      guardStart: guard,
      raiders,
      raidersStart: raiders,
      timer: 1.0,
      round: 0,
      guardAcc: 0,
      raiderAcc: 0,
      volley: null,
      fxT: 0.2,
    };
    r.raidWarn = 0;
    r.raidT = DEFENSE.RAID_COOLDOWN + Math.random() * 5;
    r.warn = null;
    this.setPlayMode("defend");
    this.initBoarderFx();
    this.paintBoarderColors(r);
    if (this.boarderFx) this.boarderFx.group.visible = true;
    this.setupDefendFigures(st.defend);
    const tgt = this.defendLocalWorld(0, 3.4, 1.1, new THREE.Vector3());
    this.fx.ring(tgt.x, tgt.y - 0.6, tgt.z, { from: 0.8, to: 4.2, life: 0.6, color: 0xff8a5a, opacity: 0.8, horizontal: true });
    this.fx.smoke(tgt.x, tgt.y, tgt.z, { count: 8, color: 0x9d8c76, size: 0.9, speed: 1.6, up: 0.5, spread: 0.8, life: 1.2, alpha: 0.3, growth: 2.2 });
    this.audio.boardHorn();
    this.audio.alarm();
    st.shake = Math.max(st.shake, 0.3);
    this.ui.toast(this.touchMode ? "They're on your deck! Tap Grapeshot to rake them." : "They're on your deck! Press F to rake them with grapeshot.", "warn");
    this.ui.log(`${raiders} marines drop onto Harrow Lane. ${guard} of your crew stand to meet them.`, "danger");
  }

  setupDefendFigures(d) {
    const fx = this.boarderFx;
    if (!fx) return;
    const cntG = d.guard > 0 ? Math.min(fx.OURS, Math.max(1, Math.ceil(d.guard / BOARDING.CREW_PER_FIGURE))) : 0;
    const cntR = d.raiders > 0 ? Math.min(fx.FOES, Math.max(1, Math.ceil(d.raiders / BOARDING.MILITIA_PER_FIGURE))) : 0;
    d.figG = cntG;
    d.figR = cntR;
    for (const f of fx.figs) {
      f.dead = false;
      f.fall = 0;
      f.fallDelay = 0;
      f.wob = Math.random() * 6.28;
      f.hidden = f.idx >= (f.team === 0 ? cntG : cntR);
      if (f.hidden) continue;
      const s = this.figureSlot(1, f.team === 1 ? 0 : 1, f.idx, f.team === 0 ? cntG : cntR);
      f.x = s.x;
      f.z = s.z;
      f.tx = s.x;
      f.tz = s.z;
    }
    for (const key of ["torso", "legs", "head", "hat", "rifle"]) {
      const mesh = fx.parts[key];
      for (let i = 0; i < fx.figs.length; i++) if (fx.figs[i].hidden) mesh.setMatrixAt(i, fx.zero);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  syncDefendFigures(d) {
    return this.syncBoarderFigures({ party: d.guard, militia: d.raiders }, this.state.rival);
  }

  updateDefendVisuals(dt, t) {
    const fx = this.boarderFx;
    const d = this.state.defend;
    if (!fx || !d) return;
    const islandRoot = this.player.islandRoot;
    islandRoot.updateWorldMatrix(true, true);
    const aliveByTeam = [[], []];
    for (const f of fx.figs) if (!f.dead && !f.hidden) aliveByTeam[f.team].push(f);
    const push = THREE.MathUtils.clamp((d.guard / Math.max(1, d.guardStart) - d.raiders / Math.max(1, d.raidersStart)) * 0.9, -1, 1);
    const mix = 1 - Math.exp(-6.5 * dt);
    for (const f of fx.figs) {
      if (f.hidden) continue;
      if (f.dead) {
        if (f.fallDelay > 0) f.fallDelay -= dt;
        else if (f.fall < 1) f.fall = Math.min(1, f.fall + dt / 0.42);
        continue;
      }
      const list = aliveByTeam[f.team];
      // raiders stand at the rim (slot team 0), the home guard meets them a step deeper (slot team 1)
      const s = this.figureSlot(1, f.team === 1 ? 0 : 1, list.indexOf(f), Math.max(1, list.length));
      f.tx = s.x;
      f.tz = s.z - push * 0.08;
      f.x += (f.tx - f.x) * mix;
      f.z += (f.tz - f.z) * mix;
    }
    const parts = fx.parts;
    for (let i = 0; i < fx.figs.length; i++) {
      const f = fx.figs[i];
      if (f.hidden) continue;
      let yBob = 0;
      let rotX = 0;
      let roll = 0;
      let yaw = f.team === 0 ? 0 : Math.PI;
      const scale = f.team === 0 ? 1.22 : 1.2;
      if (f.dead) {
        roll = (f.idx % 2 ? 1 : -1) * f.fall * 1.42;
        rotX = f.fall * 0.08;
        yBob = 0.03;
      } else {
        const speed = f.team === 0 ? 7.6 : 6.3;
        const ph = t * speed + f.wob * 3.0;
        const thrust = Math.pow(Math.abs(Math.sin(ph)), 1.6);
        rotX = 0.13 + thrust * 0.27;
        yBob = 0.015 + Math.abs(Math.sin(ph)) * 0.03;
        yaw += Math.sin(t * 2.1 + f.wob) * 0.17;
        roll = Math.sin(ph * 0.5 + f.wob) * 0.05;
      }
      _bV.set(f.x, 0.05 + yBob, f.z);
      islandRoot.localToWorld(_bV);
      _bE.set(rotX, yaw, roll, "YXZ");
      _bQ.setFromEuler(_bE);
      _bS.setScalar(scale);
      _bM.compose(_bV, _bQ, _bS);
      fx.writeFigure(i, _bM);
    }
    parts.torso.instanceMatrix.needsUpdate = true;
    parts.legs.instanceMatrix.needsUpdate = true;
    parts.head.instanceMatrix.needsUpdate = true;
    parts.hat.instanceMatrix.needsUpdate = true;
    parts.rifle.instanceMatrix.needsUpdate = true;
  }

  updateDefend(dt, t) {
    const st = this.state;
    const d = st.defend;
    const r = st.rival;
    if (!d || !r) return;
    this.updateDefendVisuals(dt, t);
    // small-arms fire across the deck
    d.fxT -= dt;
    if (d.fxT <= 0) {
      d.fxT = 0.17 + Math.random() * 0.1;
      const g = this.defendLocalWorld(rr(Math.random, -0.6, 0.6), 3.42, rr(Math.random, 0.55, 0.95), new THREE.Vector3());
      const ra = this.defendLocalWorld(rr(Math.random, -0.6, 0.6), 3.74, rr(Math.random, 0.5, 0.92), new THREE.Vector3());
      const flip = Math.random() < 0.5;
      this.fx.tracer(flip ? g : ra, flip ? ra : g, Math.random() < 0.55 ? 0xffd18a : 0xff9a52, 0.2);
      if (Math.random() < 0.5) this.fx.glow(ra.x, g.y, ra.z, { count: 3, colors: [0xffd485, 0xfff0cc, 0xff9a47], size: 0.24, speed: 1.8, life: 0.25, alpha: 0.85 });
    }
    if (d.volley) {
      d.volley.t -= dt;
      if (d.volley.t <= 0) this.landDefendShot(d, r);
      if (st.defend !== d) return;
    }
    d.timer -= dt;
    if (d.timer > 0) return;
    d.round++;
    d.guardAcc += d.raiders * DEFENSE.RAIDER_KILL_RATE * (0.85 + Math.random() * 0.3);
    d.raiderAcc += d.guard * DEFENSE.GUARD_KILL_RATE * (0.85 + Math.random() * 0.3);
    let gKill = Math.floor(d.guardAcc + 1e-6);
    let rKill = Math.floor(d.raiderAcc + 1e-6);
    d.guardAcc = Math.max(0, d.guardAcc - gKill);
    d.raiderAcc = Math.max(0, d.raiderAcc - rKill);
    if (gKill === 0 && rKill === 0 && d.round % 2 === 0) {
      if (d.guard <= d.raiders) gKill = 1;
      else rKill = 1;
    }
    gKill = Math.min(d.guard, gKill);
    rKill = Math.min(d.raiders, rKill);
    d.guard -= gKill;
    d.raiders -= rKill;
    d.timer = DEFENSE.ROUND_TIME;
    const falls = this.syncDefendFigures(d);
    const c = this.defendLocalWorld(0.1, 3.5, 0.8, new THREE.Vector3());
    this.fx.glow(c.x, c.y, c.z, { count: 8, colors: [0xffcf7d, 0xffe6b8, 0xff9a52], size: 0.3, speed: 2.6, life: 0.36, alpha: 0.88 });
    this.audio.hit(0.4);
    if (gKill > 0) {
      st.stats.crewLost = (st.stats.crewLost || 0) + gKill;
      const fa = falls[0] ? this.defendLocalWorld(falls[0].x, falls[0].z, 1.35, new THREE.Vector3()) : c.clone().add(new THREE.Vector3(0, 0.5, 0));
      this.floatAtWorld(fa, `−${gKill} crew`, "float-player");
    }
    if (rKill > 0) {
      st.stats.raiders = (st.stats.raiders || 0) + rKill;
      const fa = falls[1] ? this.defendLocalWorld(falls[1].x, falls[1].z, 1.35, new THREE.Vector3()) : c.clone().add(new THREE.Vector3(0, 0.5, 0));
      this.floatAtWorld(fa, `−${rKill} raiders`, "float-dmg");
    }
    st.shake = Math.max(st.shake, 0.06);
    if (d.raiders <= 0) {
      this.winDefense();
      return;
    }
    if (d.guard <= 0) this.loseDefense();
  }

  // called from tryFireCannons while the deck is being defended
  defendShot() {
    const st = this.state;
    const d = st.defend;
    const r = st.rival;
    if (!d || !r) return;
    if (st.cooldowns.cannons > 0 || d.volley || d.raiders <= 0) return;
    const roll = DEFENSE.GRAPESHOT_BASE + (Math.random() < 0.5 ? 1 : 0) + this.grapeBonus();
    st.cooldowns.cannons = this.grapeCooldown();
    const frontDir = this.player.islandRoot.getWorldDirection(new THREE.Vector3());
    const side = new THREE.Vector3(-frontDir.z, 0, frontDir.x);
    const up = new THREE.Vector3(0, 1, 0);
    const muzzle = this.player.muzzleWorld(0, new THREE.Vector3());
    const target0 = this.defendLocalWorld(0, 3.66, 0.9, new THREE.Vector3());
    this.fx.muzzle(muzzle, target0.clone().sub(muzzle).normalize(), "player", 1.05);
    this.audio.cannon(0.62);
    const n = 5;
    for (let i = 0; i < n; i++) {
      const lx = THREE.MathUtils.clamp((i - (n - 1) / 2) * 0.34 + rr(Math.random, -0.07, 0.07), -2.9, 2.9);
      const hit = this.defendLocalWorld(lx, 3.72 + rr(Math.random, -0.1, 0.06), rr(Math.random, 0.7, 1.05), new THREE.Vector3());
      const start = hit
        .clone()
        .addScaledVector(frontDir, rr(Math.random, 0.9, 1.4))
        .addScaledVector(up, rr(Math.random, 1.5, 2.1))
        .addScaledVector(side, (i - (n - 1) / 2) * 0.36 + rr(Math.random, -0.14, 0.14));
      this.fx.pellet(start, hit, {
        arc: rr(Math.random, 0.25, 0.5),
        duration: 0.29 - i * 0.004,
        delay: i * 0.011,
        size: rr(Math.random, 1.45, 1.7),
        onArrive: (pt) => this.grapeshotHit(pt),
      });
    }
    d.volley = { t: DEFENSE.GRAPESHOT_FLIGHT, roll };
  }

  landDefendShot(d, r) {
    const v = d.volley;
    d.volley = null;
    const st = this.state;
    if (!v || st.defend !== d) return;
    const kill = Math.min(d.raiders, v.roll);
    if (kill <= 0) return;
    d.raiders -= kill;
    st.stats.raiders = (st.stats.raiders || 0) + kill;
    st.stats.grapeshotKills = (st.stats.grapeshotKills || 0) + kill;
    this.audio.grape();
    this.audio.hit(0.62);
    st.shake = Math.max(st.shake, 0.24);
    this.syncDefendFigures(d);
    const c = this.defendLocalWorld(0, 3.68, 0.85, new THREE.Vector3());
    const ringAt = this.defendLocalWorld(0, 3.68, 0.11, new THREE.Vector3());
    this.fx.glow(c.x, c.y, c.z, { count: 20, colors: [0xffe2a6, 0xffb24d, 0xfff6dd, 0xff8a3d], size: 0.44, speed: 5.4, life: 0.5, spread: 0.85, alpha: 0.82, gravity: 1.2 });
    this.fx.glow(c.x, c.y + 0.15, c.z, { count: 1, color: 0xffe4b0, size: 1.5, speed: 0.3, life: 0.2, spread: 0.3, alpha: 0.3, gravity: 0 });
    this.fx.smoke(c.x, c.y - 0.25, c.z, { count: 10, color: 0x6f665c, size: 0.95, speed: 1.8, up: 0.75, life: 1.25, spread: 0.85, alpha: 0.38, growth: 2.6 });
    this.fx.ring(ringAt.x, ringAt.y, ringAt.z, { from: 0.7, to: 4.2, life: 0.55, color: 0xffd18a, opacity: 0.9, horizontal: true });
    this.fx.ring(ringAt.x, ringAt.y + 0.03, ringAt.z, { from: 0.3, to: 2.2, life: 0.34, color: 0xfff2d2, opacity: 0.85, horizontal: true });
    this.defendCallout(kill);
    if (d.raiders <= 0) {
      this.winDefense();
      return;
    }
    if (d.guard <= 0) this.loseDefense();
  }

  defendCallout(kill) {
    const anchor = this.defendLocalWorld(0, 3.55, 2.15, new THREE.Vector3());
    this.camera.updateMatrixWorld();
    const v = this._tmp.copy(anchor).project(this.camera);
    if (v.z < -1 || v.z > 1) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pad = Math.min(96, w * 0.27);
    const x = THREE.MathUtils.clamp((v.x * 0.5 + 0.5) * w, pad, w - pad);
    const y = THREE.MathUtils.clamp((-v.y * 0.5 + 0.5) * h, 64, h - 96);
    this.ui.spawnVolley(x, y, kill, "raiders");
  }

  winDefense() {
    const st = this.state;
    const d = st.defend;
    const r = st.rival;
    if (!d) return;
    st.resources.crew += d.guard;
    st.resources.supplies += 2;
    st.defend = null;
    this.hideBoarderFx();
    this.fx.clearPellets();
    this.setPlayMode("combat");
    if (r) {
      r.raidT = DEFENSE.RAID_COOLDOWN + Math.random() * 4;
      r.fireTimer = Math.max(r.fireTimer, 1.6);
    }
    this.audio.clang();
    this.audio.cheer?.();
    st.shake = Math.max(st.shake, 0.12);
    this.ui.toast("Deck cleared! The marines are thrown back.", "good");
    this.ui.log(`Raiders beaten off Harrow Lane. ${d.guard} crew still standing; spare kit +2 supplies.`, "good");
  }

  loseDefense() {
    const st = this.state;
    const d = st.defend;
    const r = st.rival;
    if (!d) return;
    st.resources.crew += d.guard;
    const res = st.resources;
    const scrapLoss = Math.min(Math.floor(res.scrap), 10 + (r ? r.index : 0) * 3);
    const supLoss = Math.min(Math.floor(res.supplies), 3);
    res.scrap -= scrapLoss;
    res.supplies -= supLoss;
    st.defend = null;
    this.hideBoarderFx();
    this.fx.clearPellets();
    this.setPlayMode("combat");
    if (r) {
      r.raidT = DEFENSE.RAID_COOLDOWN + Math.random() * 4;
      r.fireTimer = Math.max(r.fireTimer, 1.8);
    }
    st.shake = Math.max(st.shake, 0.4);
    this.audio.loot();
    const burn = 6 + (r ? r.index : 0) * 2;
    this.ui.toast("They loot the workshop and fire the lawn!", "warn");
    this.ui.log(`${r ? r.data.name : "The rival"} marines loot Harrow Lane: −${scrapLoss} scrap, −${supLoss} supplies, and fire takes ${burn}% ground.`, "danger");
    const p = this.player.root.position;
    if (scrapLoss > 0) this.floatAtWorld(new THREE.Vector3(p.x - 1.6, p.y + 2.2, p.z + 2.2), `−${scrapLoss} scrap`, "float-ground");
    this.applyFoundationDamage(burn);
  }

  /* ---------- victory, docking and defeat ---------- */

  winBattle() {
    const st = this.state;
    const b = st.boarding;
    const r = st.rival;
    if (!b || !r) return;
    const survivors = b.party;
    st.resources.crew += survivors;
    st.lastSurvivors = survivors;
    r.militia = 0;
    r.crippled = true;
    r.hull = 1;
    const spoils = { ...r.data.loot };
    st.resources.scrap += spoils.scrap;
    st.resources.supplies += spoils.supplies;
    st.resources.fuel += spoils.fuel;
    st.lastSpoils = spoils;
    st.captured += 1;
    st.districts = 1 + st.captured;
    st.maxHull += 30;
    st.hull = Math.min(st.maxHull, st.hull + 45);
    st.crewCap += 3;
    this.updateDerived();
    st.boarding = null;
    this.hideBoarderFx();
    this.cleanupGrapple();
    this.fx.clearShells();
    this.setPlayMode("victory");
    st.victoryShown = false;
    st.modalTimer = 0;
    r.active = false;
    for (const u of [...st.activeBalloons, ...st.activeZeppelins]) u.leaving = true;

    const I = r.island;
    I.setFlagTexture(this.player.flagTexture);
    const envWorld = I.rig.envMesh.getWorldPosition(new THREE.Vector3());
    this.fx.explosion(envWorld, { scale: 1.5, debris: true, colors: [0xffd08a, 0xffa34e, 0xfff0cc, 0xb85f3d] });
    this.fx.ring(envWorld.x, envWorld.y, envWorld.z, { from: 5, to: 16, life: 0.7, color: 0xffd18a, opacity: 0.5, horizontal: false });
    this.audio.explosion(1.15);
    I.rigGroup.visible = false;

    // dock the conquered island: first to starboard, second to port, third astern
    const island = I.islandRoot;
    this.player.islandHolder.updateWorldMatrix(true, true);
    r.root.updateWorldMatrix(true, true);
    let side;
    let slot;
    if (st.captured === 1) {
      side = 1;
      const offset = 9.25 + (r.data.scale - 0.9) * 2.2;
      slot = { x: offset, y: -1.6, z: 0.35, ry: -0.13 };
    } else if (st.captured === 2) {
      side = -1;
      const offset = 9.25 + (r.data.scale - 0.9) * 2.2;
      slot = { x: -offset, y: -1.68, z: 0.3, ry: 0.13 };
    } else {
      // third block hangs off the port quarter, where the victory camera can show it
      side = 0;
      slot = { x: -11.35, y: -2.05, z: -9.25, ry: -0.16 };
    }
    this.player.islandHolder.attach(island);
    const qTo = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.01, slot.ry, side === 0 ? 0 : side * -0.025));
    st.dock = {
      group: island,
      fromPos: island.position.clone(),
      fromQuat: island.quaternion.clone(),
      fromScale: island.scale.clone(),
      toPos: new THREE.Vector3(slot.x, slot.y, slot.z),
      toQuat: qTo,
      toScale: island.scale.clone(),
      t: 0,
      dur: 2.55,
      slot,
      side,
      r,
    };
    st.lastDock = { side, slot, name: r.data.name, scale: r.data.scale };
    this.scene.remove(r.root);
    r.removed = true;
    st.shake = Math.max(st.shake, 0.45);
    this.audio.victory();
    this.ui.toast(`${r.data.name} is taken! Bringing her alongside.`, "good");
    this.ui.log(`${r.data.name} is yours. Their zeppelin is cut loose, and the island swings in to dock.`, "good");
    st.defend = null;
    st.burn = null;
    this.finishCoach();
    this.writeNextSave();
  }

  updateDocking(dt, t) {
    const st = this.state;
    const d = st.dock;
    if (!d) return;
    d.t = Math.min(1, d.t + dt / d.dur);
    const k = d.t < 0.5 ? 4 * d.t * d.t * d.t : 1 - Math.pow(-2 * d.t + 2, 3) / 2;
    d.group.position.lerpVectors(d.fromPos, d.toPos, k);
    d.group.position.y += Math.sin(Math.PI * k) * 0.75;
    d.group.quaternion.slerpQuaternions(d.fromQuat, d.toQuat, k);
    d.group.scale.lerpVectors(d.fromScale, d.toScale, k);
    d.group.updateMatrixWorld(true);
    if (Math.random() < dt * 14) {
      const p = this.player.islandHolder.localToWorld(new THREE.Vector3(d.toPos.x * 0.7, d.toPos.y + 0.3, rr(Math.random, -2.4, 2.4)));
      this.fx.smoke(p.x, p.y, p.z, { color: 0x9a8a76, size: 1.2, up: 0.35, speed: 0.9, spread: 0.4, life: 1.4, alpha: 0.28, growth: 2.2 });
    }
    if (d.t >= 1) {
      st.dock = null;
      this.onDockComplete(d);
    }
  }

  onDockComplete(d) {
    const st = this.state;
    const side = d.side;
    const batch = new Batcher();
    let picked;
    let starts;
    if (side === 0) {
      // stern slot: cables from the back of the truss to the island's leading rim
      const ap = d.r.island.anchorPoints;
      picked = [ap[4], ap[3], ap[8]];
      starts = [
        new THREE.Vector3(-2.4, 5.16, -0.75),
        new THREE.Vector3(-3.0, 5.2, -0.45),
        new THREE.Vector3(-3.2, 5.86, 0.22),
      ];
    } else {
      const anchors = d.r.island.anchorPoints.filter((a) => (side === 1 ? a.x < 0 : a.x > 0));
      picked = [anchors[0], anchors[2] || anchors[1], anchors[5] || anchors[3]].filter(Boolean);
      starts = [
        new THREE.Vector3(side * 3.15, 5.18, -0.15 + 0.95),
        new THREE.Vector3(side * 2.05, 5.22, -0.15 + 1.0),
        new THREE.Vector3(side * 3.15, 5.8, -0.15 - 0.95),
      ];
    }
    picked.forEach((a, i) => {
      const local = a.clone().applyQuaternion(d.toQuat).multiplyScalar(d.toScale.x).add(d.toPos);
      addRope(batch, starts[i], local, i === 0 ? 0.05 : 0.036, i === 0 ? this.player.mats.cable : this.player.mats.rope, 0.62, 18);
    });
    batch.build(this.player.rigGroup, { castShadow: true, receiveShadow: false });

    const seam = this.player.islandHolder.localToWorld(new THREE.Vector3(side === 0 ? -5.2 : side * 4.9, 0.1, side === 0 ? -2.7 : 0.25));
    this.fx.ring(seam.x, seam.y, seam.z, { from: 1.6, to: 7.2, life: 0.75, color: 0xffd18a, opacity: 0.45, horizontal: true });
    this.fx.smoke(seam.x, seam.y + 0.2, seam.z, { count: 12, color: 0x9d8c76, size: 1.5, up: 0.55, speed: 1.5, spread: 0.9, life: 1.8, alpha: 0.34, growth: 2.4 });
    this.audio.clang();
    st.shake = Math.max(st.shake, 0.32);
    this.ui.log(`${d.r.data.name} is bolted into the skyline. District ${st.districts} joined to Harrow Lane.`, "good");
    st.modalTimer = 0.85;
  }

  updateVictoryModal(dt) {
    const st = this.state;
    if (!st.dock && !st.victoryShown && st.modalTimer > 0) {
      st.modalTimer -= dt;
      if (st.modalTimer <= 0) this.showVictoryModal();
    }
  }

  showVictoryModal() {
    const st = this.state;
    if (st.victoryShown) return;
    st.victoryShown = true;
    const r = st.rival;
    const isFinal = st.captured >= RIVALS.length;
    const eq = this.equilibriumAltitude(0);
    let note;
    if (isFinal) {
      note = "Sail your skyline in free flight, or pick Harder voyage for a tougher run with fresh Harrow Lane.";
    } else {
      const climb = this.touchMode ? "Hold Climb to rise, or let lost soil lighten you." : "Hold SPACE to climb, or let lost soil lighten you.";
      note = `With the new district aboard you weigh ${Math.round(st.weight)} t against ${Math.round(st.lift)} t of lift, so she settles near ${Math.round(eq)} m. Ground flak opens below ${GAME.GROUND_FIRE_ALT} m and chips the ground that holds you up. ${climb}`;
    }
    const offer = isFinal ? [] : this.offerFittings();
    const summary = isFinal
      ? {
          time: formatTime(st.playTime),
          militia: st.stats.militia || 0,
          grapeshot: st.stats.grapeshotKills || 0,
          crewLost: st.stats.crewLost || 0,
          raiders: st.stats.raiders || 0,
          hull: `${Math.ceil(st.hull)} / ${st.maxHull}`,
        }
      : null;
    this.ui.showVictory(
      {
        rival: r.data,
        isFinal,
        spoils: st.lastSpoils,
        survivors: st.lastSurvivors,
        districts: st.districts,
        maxHull: st.maxHull,
        lift: st.lift,
        weight: st.weight,
        note,
        fittingOffer: offer,
        summary,
      },
      {
        onPick: (id) => {
          const ok = this.applyFitting(id, { silent: true });
          if (ok) this.writeNextSave();
          return ok;
        },
        onNext: () => {
          if (isFinal) this.enterSkyline();
          else this.nextEncounter();
        },
        onHard: () => this.restartAfter(true),
      }
    );
  }

  // free flight over the finished skyline after the third block is annexed
  enterSkyline() {
    const st = this.state;
    if (st.captured < RIVALS.length) return;
    st.dock = null;
    st.boarding = null;
    st.defend = null;
    st.burn = null;
    st.grapple = null;
    st.paused = false;
    const r = st.rival;
    if (r) {
      this.cleanupGrapple();
      this.hideBoarderFx();
      this.fx.clearShells();
      r.removed = true;
    }
    for (const u of [...st.activeBalloons, ...st.activeZeppelins]) u.leaving = true;
    this.setPlayMode("skyline");
    this.ui.hideBanner();
    this.ui.toast(this.touchMode ? "Your skyline is whole. Sail where you like — tap Pause for a new voyage." : "Your skyline is whole. Sail where you like — P opens the menu for a new voyage.", "good");
    this.ui.log("Three districts drift as one. Harrow Lane rules the clouds.", "good");
    this.audio.victory();
  }

  triggerDefeat(cause) {
    const st = this.state;
    if (st.mode === "defeat") return;
    st.defeatCause = cause;
    st.defeatTimer = 1.25;
    st.defeatShown = false;
    st.defend = null;
    st.burn = null;
    this.clearSave();
    this.setPlayMode("defeat");
    if (st.boarding || this.boarderFx) {
      st.boarding = null;
      this.hideBoarderFx();
    }
    this.fx.clearPellets();
    this.cleanupGrapple();
    for (const u of [...st.activeBalloons, ...st.activeZeppelins]) u.leaving = true;
    this.fx.clearShells();
    const p = this.player.root.position;
    const center = new THREE.Vector3(p.x, p.y + 1.0, p.z);
    this.fx.explosion(center, { scale: 2.0, debris: true, colors: [0xffd08a, 0xff9a47, 0xfff0cc, 0x6e5140] });
    this.fx.explosion(center.clone().add(new THREE.Vector3(3, -1, 1)), { scale: 1.3, debris: true });
    this.fx.explosion(center.clone().add(new THREE.Vector3(-3, 0.5, -1)), { scale: 1.3, debris: true });
    this.fx.groundChips(new THREE.Vector3(p.x, p.y - 4, p.z), 22);
    this.fx.ring(p.x, p.y - 2.2, p.z, { from: 2, to: 12, life: 0.8, color: 0xffb36b, opacity: 0.5, horizontal: true });
    this.audio.defeat();
    this.audio.explosion(1.4);
    st.shake = 1.15;
    this.ui.log(
      cause === "ground" ? "The supporting ground is gone. Harrow Lane breaks apart in the air." : "Enemy shells tear through the last of the hull. Harrow Lane is going down.",
      "danger"
    );
  }

  showDefeatModal() {
    const st = this.state;
    st.defeatShown = true;
    const reason =
      st.defeatCause === "ground"
        ? "With the last of its supporting ground gone, Harrow Lane lost stability and broke apart in the air."
        : "Enemy shells tore through the last of Harrow Lane's hull. The block is going down.";
    const fmt = formatTime(st.playTime);
    this.ui.showDefeat(
      {
        reason,
        mode: st.defeatCause,
        rival: st.rival?.data?.name || "—",
        districts: st.districts,
        timeText: fmt,
        hull: st.hull,
        foundation: st.foundation,
      },
      () => this.restartAfter()
    );
  }

  /* ---------- escorts: fire balloons and war zeppelins ---------- */

  launchBalloon() {
    const st = this.state;
    if (!this.isActiveMode() || st.paused) return;
    const r = st.rival;
    if (!r || r.removed || r.entering > 0) return;
    if (r.crippled) {
      this.ui.toast(this.touchMode ? "They're already crippled — grapple and board." : "They're already crippled — grapple [R] and board [B].", "info");
      return;
    }
    const balloonCap = this.balloonCap();
    if (st.activeBalloons.length >= balloonCap) {
      this.ui.toast(`All ${balloonCap} balloon flights are already aloft.`, "info");
      this.audio.deny();
      return;
    }
    if (st.resources.fuel < GAME.COSTS.balloon.fuel) {
      this.ui.toast("Not enough fuel for a fire balloon.", "warn");
      this.audio.deny();
      return;
    }
    st.resources.fuel -= GAME.COSTS.balloon.fuel;
    const pRoot = this.player.root.position;
    const group = buildBalloonModel(PLAYER_LOOK.accent);
    group.scale.setScalar(0.95);
    this.scene.add(group);
    const angle = Math.atan2(r.root.position.z - pRoot.z, r.root.position.x - pRoot.x);
    const pos = new THREE.Vector3(pRoot.x + rr(Math.random, -3, 3), pRoot.y + rr(Math.random, 2.4, 3.4), pRoot.z + rr(Math.random, -2.5, 2.5));
    group.position.copy(pos);
    const unit = {
      type: "balloon",
      group,
      pos,
      orbitAngle: angle + (Math.random() < 0.5 ? 1 : -1) * (1.0 + Math.random() * 0.9),
      orbitDir: Math.random() < 0.5 ? 1 : -1,
      orbitRadius: 10.5 + Math.random() * 3.5,
      orbitHeight: rr(Math.random, 1.6, 4.6),
      fireTimer: 1.15 + Math.random() * 0.8,
      shotsLeft: 4,
      life: 0,
      launchT: 0,
      leaving: false,
      leavingT: 0,
      leaveDir: Math.random() < 0.5 ? 1 : -1,
      hitDelay: 0,
      hitT: 0,
      bob: Math.random() * 6.28,
      puffT: 0.1,
    };
    st.activeBalloons.push(unit);
    st.cooldowns.balloon = 0.35;
    this.audio.launchBalloon();
    this.fx.ring(pos.x, pos.y + 1.0, pos.z, { from: 0.4, to: 2.4, life: 0.45, color: 0xffd18a, opacity: 0.35, horizontal: true });
    this.fx.smoke(pos.x, pos.y - 0.7, pos.z, { count: 4, color: 0xb8a88f, size: 0.5, up: 0.8, speed: 1.2, spread: 0.4, life: 0.8, alpha: 0.32, growth: 1.8 });
    this.ui.log("Fire balloon aloft — four incendiaries aboard.", "info");
    this.floatAtWorld(pos.clone().add(new THREE.Vector3(0, 1.4, 0)), "Balloon aloft", "float-info");
  }

  launchZeppelin() {
    const st = this.state;
    if (!this.isActiveMode() || st.paused) return;
    const r = st.rival;
    if (!r || r.removed || r.entering > 0) return;
    if (r.crippled) {
      this.ui.toast(this.touchMode ? "They're already crippled — grapple and board." : "They're already crippled — grapple [R] and board [B].", "info");
      return;
    }
    if (st.activeZeppelins.length >= 2) {
      this.ui.toast("Both war zeppelins are already in the air.", "info");
      this.audio.deny();
      return;
    }
    const cost = GAME.COSTS.zeppelin;
    if (st.resources.fuel < cost.fuel || st.resources.scrap < cost.scrap) {
      this.ui.toast("A war zeppelin needs 2 fuel and 6 scrap.", "warn");
      this.audio.deny();
      return;
    }
    st.resources.fuel -= cost.fuel;
    st.resources.scrap -= cost.scrap;
    const pRoot = this.player.root.position;
    const group = buildEscortZeppelinModel(this.assets.envPlayerMap, PLAYER_LOOK.flagAccent || PLAYER_LOOK.accent);
    group.scale.setScalar(0.92);
    this.scene.add(group);
    const angle = Math.atan2(r.root.position.z - pRoot.z, r.root.position.x - pRoot.x);
    const pos = new THREE.Vector3(pRoot.x + rr(Math.random, -2.5, 2.5), pRoot.y + rr(Math.random, 3.4, 4.4), pRoot.z + rr(Math.random, -2.0, 2.0));
    group.position.copy(pos);
    const unit = {
      type: "zeppelin",
      group,
      pos,
      orbitAngle: angle + (Math.random() < 0.5 ? 1 : -1) * (1.4 + Math.random() * 0.8),
      orbitDir: Math.random() < 0.5 ? 1 : -1,
      orbitRadius: 12.5 + Math.random() * 2.5,
      orbitHeight: rr(Math.random, 3.2, 5.6),
      fireTimer: 1.5 + Math.random() * 0.6,
      shotsLeft: this.hasFitting("zeppelin") ? 5 : 4,
      life: 0,
      launchT: 0,
      leaving: false,
      leavingT: 0,
      leaveDir: Math.random() < 0.5 ? 1 : -1,
      hitDelay: 0,
      hitT: 0,
      bob: Math.random() * 6.28,
      puffT: 0.1,
    };
    st.activeZeppelins.push(unit);
    st.cooldowns.zeppelin = 0.5;
    this.audio.launchZeppelin();
    this.fx.smoke(pos.x, pos.y - 1.0, pos.z, { count: 6, color: 0xb8a88f, size: 0.6, up: 0.8, speed: 1.4, spread: 0.5, life: 1.0, alpha: 0.34, growth: 2.0 });
    this.ui.log(`War zeppelin away — ${this.hasFitting("zeppelin") ? "five" : "four"} heavy bombs in the rack.`, "info");
    this.floatAtWorld(pos.clone().add(new THREE.Vector3(0, 1.6, 0)), "Zeppelin away", "float-info");
  }

  resolveUnitHit(end, r, dmg, kind) {
    const st = this.state;
    if (!r || r.removed || !r.root || st.mode === "victory" || st.mode === "defeat") {
      this.fx.explosion(end, { scale: 0.45, debris: false, smoke: Math.random() < 0.4 });
      return;
    }
    const center = this.rivalCenter(new THREE.Vector3());
    if (end.distanceTo(center) < 6.6 * r.data.scale) {
      this.fx.explosion(end, { scale: kind === "zeppelin" ? 1.0 : 0.62, debris: kind === "zeppelin" });
      this.applyDamageToRival(r, dmg, kind);
    } else {
      this.fx.explosion(end, { scale: 0.45, debris: false, smoke: Math.random() < 0.5 });
    }
  }

  destroyUnit(list, index, unit) {
    const big = unit.type === "zeppelin";
    this.fx.explosion(unit.pos.clone(), { scale: big ? 1.15 : 0.68, debris: true, colors: [0xffd08a, 0xff9a47, 0xfff0cc, 0x8d6a4d] });
    this.audio.explosion(big ? 0.85 : 0.45);
    this.scene.remove(unit.group);
    list.splice(index, 1);
    this.ui.log(big ? "A war zeppelin is riddled and falls away." : "A fire balloon is shot down in flames.", "warn");
    this.ui.toast(big ? "War zeppelin lost!" : "Fire balloon lost!", "warn");
  }

  updateFriendlyUnits(dt, t) {
    const st = this.state;
    const r = st.rival;
    const hasTarget = !!(r && r.root && !r.removed);
    const center = hasTarget ? this.rivalCenter(new THREE.Vector3()) : null;
    const lists = [
      [st.activeBalloons, "balloon"],
      [st.activeZeppelins, "zeppelin"],
    ];
    for (const [list] of lists) {
      for (let i = list.length - 1; i >= 0; i--) {
        const u = list[i];
        u.life += dt;
        const model = u.group;

        if (u.leaving) {
          u.leavingT += dt;
          u.pos.y += dt * 5.6;
          u.pos.x += dt * 2.0 * (u.leaveDir || 1);
          u.pos.z -= dt * 1.4;
          model.position.copy(u.pos);
          model.rotation.z = Math.sin(t * 1.8 + u.bob) * 0.14;
          model.rotation.y += dt * 0.4;
          if (u.type === "balloon" && model.children[3]) model.children[3].visible = Math.sin(t * 14 + u.bob) > 0;
          if (Math.random() < dt * 8) {
            this.fx.smoke(u.pos.x, u.pos.y - 0.6, u.pos.z, { color: 0xbfb2a0, size: 0.7, up: 0.8, speed: 0.9, spread: 0.3, life: 1.3, alpha: 0.24, growth: 1.7 });
          }
          if (u.leavingT > 6.2) {
            this.scene.remove(model);
            list.splice(i, 1);
          }
          continue;
        }

        if (!hasTarget) {
          u.leaving = true;
          u.leavingT = 0;
          continue;
        }

        if (u.hitDelay > 0) {
          u.hitDelay -= dt;
          if (u.hitDelay <= 0 && u.hitDelay > -1) {
            // enemy fire connects: a small puff and the unit is gone
            this.destroyUnit(list, i, u);
            continue;
          }
        }

        // orbit slot around the rival
        const omega = u.type === "balloon" ? 0.17 : 0.115;
        u.orbitAngle += u.orbitDir * omega * dt;
        const bobAmp = u.type === "balloon" ? 0.36 : 0.26;
        const bobFreq = u.type === "balloon" ? 1.6 : 0.9;
        const gx = r.root.position.x + Math.cos(u.orbitAngle) * u.orbitRadius;
        const gz = r.root.position.z + Math.sin(u.orbitAngle) * u.orbitRadius;
        const gy = r.root.position.y + u.orbitHeight + Math.sin(t * bobFreq + u.bob) * bobAmp;
        const dx = gx - u.pos.x;
        const dy = gy - u.pos.y;
        const dz = gz - u.pos.z;
        const distGoal = Math.hypot(dx, dy, dz) || 1;
        const speed = (u.type === "balloon" ? 6.4 : 4.8) + u.launchT * 4.5;
        const step = Math.min(distGoal, speed * dt);
        u.pos.x += (dx / distGoal) * step;
        u.pos.y += (dy / distGoal) * step;
        u.pos.z += (dz / distGoal) * step;
        u.launchT = Math.min(1, u.launchT + dt * (u.type === "balloon" ? 0.85 : 0.62));
        model.position.copy(u.pos);
        const yaw = Math.atan2(center.x - u.pos.x, center.z - u.pos.z);
        model.rotation.y = yaw - Math.PI / 2;
        model.rotation.z = Math.sin(t * 1.9 + u.bob) * (u.type === "balloon" ? 0.07 : 0.045);
        model.rotation.x = Math.sin(t * 1.4 + u.bob * 0.7) * 0.04;
        if (u.type === "zeppelin" && model.userData.props) {
          for (const pr of model.userData.props) pr.rotation.z += dt * 16;
        }
        u.puffT -= dt;
        if (u.puffT <= 0) {
          u.puffT = u.type === "balloon" ? 0.24 : 0.3;
          this.fx.smoke(u.pos.x, u.pos.y - (u.type === "balloon" ? 0.95 : 0.5), u.pos.z, { color: u.type === "balloon" ? 0x9c9286 : 0x837a70, size: u.type === "balloon" ? 0.3 : 0.38, up: 0.62, speed: 0.28, spread: 0.08, life: 0.9, alpha: 0.2, growth: 1.4 });
        }

        // attack run (cloud cover blinds the escorts too)
        if (r.crippled || r.entering > 0 || st.cloudCover) continue;
        u.fireTimer -= dt;
        if (u.fireTimer > 0) continue;
        if (u.shotsLeft <= 0) {
          u.fireTimer = 0.4;
          continue;
        }
        const back = u.pos.distanceTo(center);
        if (u.type === "balloon") {
          u.shotsLeft -= 1;
          u.fireTimer = 1.75 + Math.random() * 0.35;
          const start = u.pos.clone().add(new THREE.Vector3(0, -0.5, 0));
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.sqrt(Math.random()) * 4.0;
          const end = center.clone().add(new THREE.Vector3(Math.cos(ang) * rad + r.vel.x * 0.5, rr(Math.random, -1.2, 2.4), Math.sin(ang) * rad + r.vel.z * 0.5));
          const dmg = 2.7 + Math.random() * 0.8;
          this.fx.spawnShell({ start, end, arc: 0.8 + back * 0.07, duration: 0.85 + back * 0.012, kind: "player", scale: 0.6, onArrive: (e) => this.resolveUnitHit(e, r, dmg, "balloon") });
          this.audio.cannon(0.3);
          this.fx.muzzle(start, end.clone().sub(start).normalize(), "player", 0.45);
        } else {
          u.shotsLeft -= 1;
          u.fireTimer = 1.25 + Math.random() * 0.2;
          const start = new THREE.Vector3(u.pos.x, u.pos.y - 1.1, u.pos.z);
          const ang = Math.random() * Math.PI * 2;
          const rad = Math.sqrt(Math.random()) * 3.2;
          const end = center.clone().add(new THREE.Vector3(Math.cos(ang) * rad + r.vel.x * 0.7, rr(Math.random, -1.0, 2.2), Math.sin(ang) * rad + r.vel.z * 0.7));
          const dmg = 7.8 + Math.random() * 1.8;
          this.fx.spawnShell({ start, end, arc: 1.2 + back * 0.05, duration: 0.55 + back * 0.01, kind: "bomb", scale: 0.9, onArrive: (e) => this.resolveUnitHit(e, r, dmg, "zeppelin") });
          this.audio.cannon(0.32);
        }
      }
    }
  }

  /* ---------- floating combat text ---------- */

  floatAtWorld(worldPos, text, cls = "float-dmg", opts = {}) {
    const v = this._tmp.copy(worldPos).project(this.camera);
    if (v.z < -1 || v.z > 1) return;
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    if (x < -50 || x > window.innerWidth + 50 || y < -30 || y > window.innerHeight + 30) return;
    this.ui.spawnFloat(x + (Math.random() - 0.5) * 26, y, text, cls, { dx: (Math.random() - 0.5) * 32, dy: -36 - Math.random() * 18, ...opts });
  }

  /* ---------- camera ---------- */

  updateCamera(dt, t) {
    const st = this.state;
    const cam = this.cam;
    const p = this.player.root.position;
    let baseAz = 0.36;
    if (st.mode === "title") {
      const portrait = this.isPortrait;
      const tx = p.x - (portrait ? 1.3 : 7.0);
      const ty = p.y + (portrait ? -1.4 : 3.0);
      const tz = p.z - (portrait ? 1.0 : 1.2);
      cam.target.x = THREE.MathUtils.damp(cam.target.x, tx, 1.5, dt);
      cam.target.y = THREE.MathUtils.damp(cam.target.y, ty, 1.5, dt);
      cam.target.z = THREE.MathUtils.damp(cam.target.z, tz, 1.5, dt);
      baseAz += Math.sin(t * 0.075) * 0.075 + Math.sin(t * 0.19 + 1.2) * 0.016 + (cam.userAz - 0.36);
      const titleR = THREE.MathUtils.clamp((portrait ? 46 : 38.5) + Math.sin(t * 0.11) * 0.55 - cam.zoom * 0.6, 24, 62);
      cam.r = THREE.MathUtils.damp(cam.r, titleR, 1.2, dt);
      const titleEl = THREE.MathUtils.clamp((portrait ? 0.22 : 0.25) + (cam.userEl - 0.17) + Math.sin(t * 0.09) * 0.012, -0.02, 0.7);
      cam.el = THREE.MathUtils.damp(cam.el, titleEl, 1.2, dt);
      cam.az = THREE.MathUtils.damp(cam.az, baseAz, 1.6, dt);
      cam.fov = THREE.MathUtils.damp(cam.fov, portrait ? 50 : 42, 1.2, dt);
    } else {
      const r = st.rival;
      const hasRival = !!(r && r.root && !r.removed);
      let rDist = 0;
      if (hasRival) rDist = p.distanceTo(r.root.position);
      let tx;
      let ty;
      let tz;
      let baseR;
      let azTarget = cam.userAz;
      let boardingClash = false;
      const aspect = window.innerWidth / window.innerHeight;
      if (st.mode === "victory" && st.lastDock) {
        const side = st.lastDock.side;
        tx = p.x + (side === 0 ? -1.8 : side * 2.2);
        ty = p.y + (side === 0 ? 4.0 : 3.5);
        tz = p.z + (side === 0 ? -2.4 : 0.4);
        baseR = (side === 0 ? 41.5 : 33.4) + (st.lastDock.scale - 0.9) * 3.2;
        if (this.isPortrait) baseR = side === 0 ? 80 : 46;
      } else if (hasRival) {
        const rp = r.root.position;
        const boardingNow = st.mode === "boarding";
        const defending = st.mode === "defend";
        const bo = boardingNow ? st.boarding : null;
        const clashZoneIdx = bo && bo.phase === "clash" && bo.zoneIdx >= 0 ? bo.zoneIdx : -1;
        const closeWork = boardingNow || defending || st.mode === "latched" || st.mode === "pulling";
        const w = boardingNow ? 0.62 : closeWork ? 0.5 : 0.36;
        tx = p.x + (rp.x - p.x) * w;
        ty = p.y + 1.0 + (rp.y - p.y) * w * 0.62;
        tz = p.z + (rp.z - p.z) * w;
        if (clashZoneIdx >= 0 || defending) {
          // clash: frame the chosen landing zone from the rival's front (the player's side)
          // and move in close, so houses and trees stay behind the deck fight.
          // Deck defense frames Harrow Lane's own front rim the same way.
          const bc = BOARDING.CAMERA;
          boardingClash = true;
          if (defending) {
            tx = p.x;
            ty = p.y + 1.0;
            tz = p.z;
            this.defendLocalWorld(0, bc.lookZ, bc.lookY, _camZone);
            this.player.islandRoot.getWorldDirection(_camFront);
          } else {
            this.zonePointWorld(clashZoneIdx, 0, bc.lookY, bc.lookZ, _camZone);
            r.island.islandRoot.getWorldDirection(_camFront);
          }
          tx += (_camZone.x - tx) * bc.weight;
          ty += (_camZone.y - ty) * bc.weight;
          tz += (_camZone.z - tz) * bc.weight;
          // keep the player's look offset so dragging still turns the view during the clash
          azTarget = Math.atan2(_camFront.x, _camFront.z) + bc.side + (cam.userAz - 0.36);
        }
        if (this.isPortrait) {
          // tall screens: hold both neighborhoods, or close in on the deck fight
          baseR = boardingClash
            ? BOARDING.CAMERA.portraitBase + Math.min(rDist, 80) * BOARDING.CAMERA.portraitSlope
            : 45 + Math.min(rDist, 80) * 1.12 + (boardingNow ? -8.0 : closeWork ? -4.0 : 0);
        } else {
          baseR = 27.8 + Math.min(rDist, 44) * 0.44 + (rDist > 40 ? 2.0 : 0);
          if (boardingClash) baseR = BOARDING.CAMERA.desktopBase + Math.min(rDist, 44) * BOARDING.CAMERA.desktopSlope;
          else if (boardingNow) baseR = 21.5 + Math.min(rDist, 44) * 0.2;
          else if (closeWork) baseR -= 1.4;
          if (r.entering > 0) baseR += 2.0;
          if (aspect < 1.35) baseR *= boardingClash ? BOARDING.CAMERA.narrowAspect : boardingNow ? 1.16 : 1.1;
        }
      } else {
        tx = p.x;
        ty = p.y + 1.0;
        tz = p.z;
        baseR = this.isPortrait ? 56 : 27.5;
      }
      if (st.mode === "defeat") {
        baseR = this.isPortrait ? 58 : 29.5;
        ty = p.y + 2.0;
      }
      cam.target.x = THREE.MathUtils.damp(cam.target.x, tx, 2.3, dt);
      cam.target.y = THREE.MathUtils.damp(cam.target.y, ty, 2.3, dt);
      cam.target.z = THREE.MathUtils.damp(cam.target.z, tz, 2.3, dt);
      const wantR = THREE.MathUtils.clamp(baseR - cam.zoom, boardingClash ? BOARDING.CAMERA.minR : 12, this.isPortrait ? 96 : 48);
      cam.r = THREE.MathUtils.damp(cam.r, wantR, 2.0, dt);
      const wantFov = this.isPortrait ? 60 : 42 + (aspect < 1.3 ? 4 : 0) - (st.mode === "boarding" || st.mode === "defend" ? 1.2 : 0);
      cam.fov = THREE.MathUtils.damp(cam.fov, wantFov, 2.0, dt);
      cam.az = THREE.MathUtils.damp(cam.az, azTarget, 2.0, dt);
      cam.el = THREE.MathUtils.damp(cam.el, cam.userEl + (this.isPortrait ? 0.07 : 0) + (st.mode === "boarding" || st.mode === "defend" ? (boardingClash ? BOARDING.CAMERA.el : 0.05) : 0), 2.0, dt);
    }

    let sh = st.shake;
    st.shake = THREE.MathUtils.damp(st.shake, 0, 4.6, dt);
    sh = Math.min(sh, 1.25);
    if (this.options.reducedMotion) sh *= 0.3;
    const sx = Math.sin(t * 73.0) * sh * 0.34;
    const sy = Math.cos(t * 59.0) * sh * 0.26;
    const ce = Math.cos(cam.el);
    const se = Math.sin(cam.el);
    const sa = Math.sin(cam.az);
    const ca = Math.cos(cam.az);
    this.camera.position.set(cam.target.x + sa * ce * cam.r + sx, cam.target.y + se * cam.r + sy, cam.target.z + ca * ce * cam.r);
    this.camera.lookAt(cam.target.x + sx * 0.3, cam.target.y + sy * 0.25, cam.target.z);
    if (Math.abs(this.camera.fov - cam.fov) > 0.01) {
      this.camera.fov = cam.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /* ---------- HUD ---------- */

  boardingOutlook(b) {
    const zone = b.zoneIdx >= 0 ? BOARDING.ZONES[b.zoneIdx] : BOARDING.ZONES[1];
    const support = 1 + (b.supportBonus || 0);
    return {
      eRate: b.party * BOARDING.PARTY_KILL_RATE * zone.partyMul * support,
      pRate: (b.militia * BOARDING.MILITIA_KILL_RATE * zone.militiaMul * (b.wobbled ? BOARDING.WAVER_MUL : 1)) / (1 + (b.supportBonus || 0) * 0.8),
    };
  }

  boardRate(v) {
    if (v <= 0.001) return "0";
    if (v < 0.5) return "<1";
    return String(Math.round(v));
  }

  // first-run coach: one short prompt for each new step of the first battle
  coachView() {
    const st = this.state;
    if (this.options.tutorialDone || st.captured > 0 || st.rivalIndex > 0) return null;
    if (!this.isActiveMode() || st.mode === "defend") return null;
    const r = st.rival;
    if (!r || r.removed) return null;
    const b = st.boarding;
    const T = this.touchMode;
    const kk = (k, label) => (T ? label : `<kbd>${k}</kbd>`);
    const dist = this.rivalDistance();
    let step = 1;
    let text;
    if (b && b.phase === "clash") {
      if ((st.stats.grapeshotVolleys || 0) > 0) {
        this.finishCoach();
        return null;
      }
      step = 5;
      text = `${kk("F", "Tap Grapeshot")} to rake their line. Watch the gold shot land on deck.`;
    } else if (b && b.phase === "deploy") {
      step = 4;
      text = T
        ? "Tap a glowing zone on the deck, or a zone button below, to land your party."
        : "Pick where your party lands — click a glowing zone or press <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd>.";
    } else if (st.mode === "latched" || st.mode === "pulling") {
      step = 4;
      text = st.mode === "pulling" ? "Hooks are hauling them alongside. Hold steady." : `${kk("B", "Tap Board")} to send your boarding party across the hooks.`;
    } else if (r.crippled) {
      step = 3;
      text = st.cloudCover
        ? `A cloud bank blocks your hooks — slide into clear air, then ${kk("R", "Grapple")} and ${kk("B", "Board")}.`
        : `${kk("R", "Tap Grapple")} to hook the crippled block, then ${kk("B", "Board")} to board.`;
    } else if (dist <= GAME.CANNON_RANGE && st.cloudCover) {
      step = 2;
      text = T ? "A cloud bank blocks your guns — slide out of the cloud, then fire." : "A cloud bank blocks your guns — move out of the cloud, then fire.";
    } else if (dist <= GAME.GRAPPLE_RANGE && r.hull < r.maxHull * 0.72) {
      step = 3;
      text = `${kk("R", "Tap Grapple")} when within 34 m to hook them.`;
    } else if (dist <= GAME.CANNON_RANGE && r.hull < r.maxHull * 0.72) {
      step = 2;
      text = `Keep firing ${kk("F", "Broadside")} until their hull is crippled.`;
    } else if (dist <= GAME.CANNON_RANGE) {
      step = 2;
      text = `${kk("F", "Tap Broadside")} to fire at ${r.data.name}. ${T ? "Fire balloon and War zeppelin" : "<kbd>1</kbd> <kbd>2</kbd> escorts"} add support.`;
    } else {
      step = 1;
      text = T ? "Use the pad to close on the rival block. Guns reach 48 m." : "Close on the rival block with <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd>. Guns reach 48 m.";
    }
    return { step, total: 5, text };
  }

  finishCoach() {
    if (this.options.tutorialDone) return;
    this.options.tutorialDone = true;
    this.writeOptions();
  }

  updateHud(t) {
    const st = this.state;
    if (st.mode === "title") return;
    const res = st.resources;
    const r = st.rival;
    const active = this.isActiveMode();
    const skyline = st.mode === "skyline";
    // workshop readiness tracks tryWorkshop, which only runs during an active fight
    const canWork = active;
    const hasRival = !!(r && r.root && !r.removed);
    const claimed = (st.mode === "victory" || skyline) && !!r && !!r.root && r.removed;
    const dist = hasRival ? this.rivalDistance() : 0;
    const boarding = st.mode === "boarding";
    const defending = st.mode === "defend";
    const wind = this.wind;
    const T = this.touchMode;

    let rivalView = null;
    if (hasRival || claimed) {
      let stateLabel;
      let stateTone;
      let objective;
      if (claimed) {
        stateLabel = skyline ? "Secured" : "Claimed";
        stateTone = "good";
        objective = skyline ? "Your skyline is whole — sail where you like. Open the menu for a new voyage." : `Rig cut loose and towed alongside — District ${st.districts} of Harrow Lane.`;
      } else if (defending) {
        stateLabel = "Raiding";
        stateTone = "hot";
        objective = "Marines are on your deck — rake them before your home guard breaks.";
      } else if (boarding) {
        stateLabel = "Boarding";
        stateTone = "hot";
        objective =
          st.boarding?.phase === "deploy"
            ? T
              ? "Pick where your party lands — tap a zone or a marker on their deck."
              : "Pick where your party lands — 1, 2 or 3 on their deck."
            : "Break their militia before your boarders are spent.";
      } else if (st.mode === "latched") {
        stateLabel = "Latched";
        stateTone = "hot";
        objective = T ? "Send the boarding party across the hooks." : "Send the boarding party across the hooks [B].";
      } else if (st.mode === "pulling") {
        stateLabel = "Reeling in";
        stateTone = "warm";
        objective = "Hooks are hauling them alongside — hold steady.";
      } else if (r.crippled) {
        stateLabel = "Crippled";
        stateTone = "good";
        objective = T ? "Close to 34 m, grapple, then board." : "Close to 34 m, grapple with R, then board with B.";
      } else if (r.entering > 0) {
        stateLabel = "Emerging";
        stateTone = "warm";
        objective = "A rival block slides out of the haze.";
      } else if (dist > GAME.CANNON_RANGE) {
        stateLabel = "Closing";
        stateTone = "neutral";
        objective = "Close to 48 m for cannons, 34 m for hooks.";
      } else if (st.cloudCover) {
        stateLabel = "Clouded";
        stateTone = "neutral";
        objective = st.cloudCover === "player" ? "You are inside a cloud bank — move into clear air to fire." : "A cloud bank hides them — shift position for a clear shot.";
      } else if (dist > GAME.GRAPPLE_RANGE + 0.5) {
        stateLabel = "In guns";
        stateTone = "warm";
        objective = T ? "Tap Broadside or the rival. Grapple at 34 m to lock on." : "Fire with F or click. Grapple at 34 m to lock on.";
      } else {
        stateLabel = "In hook range";
        stateTone = "hot";
        objective = T ? "Cripple them, then grapple and board." : "Cripple them, then grapple [R] and board [B].";
      }
      rivalView = {
        index: r.index,
        name: r.data.name,
        stateLabel,
        stateTone,
        hull: claimed ? 0 : r.hull,
        maxHull: r.maxHull,
        militia: claimed ? 0 : r.militia,
        militiaMax: r.militiaMax,
        distance: dist,
        objective,
        crippled: claimed ? true : r.crippled,
      };
    }

    const f = st.foundation;
    let stability = "Steady";
    let stabilityLevel = "ok";
    if (f < 20) {
      stability = "Breaking up";
      stabilityLevel = "critical";
    } else if (f < 40) {
      stability = "Failing";
      stabilityLevel = "danger";
    } else if (f < 65) {
      stability = "Strained";
      stabilityLevel = "warn";
    }

    let altitudeNote;
    if (st.inFlak) {
      altitudeNote = T ? `In flak — ground ${Math.round(f)}% · hold Climb` : `In flak — ground ${Math.round(f)}% · hold SPACE to climb`;
    } else if (f < 40) {
      altitudeNote = `Ground failing — lighter, climbing clear of flak`;
    } else if (this.equilibriumAltitude(0) < GAME.GROUND_FIRE_ALT + 0.4) {
      altitudeNote = T ? `Settling toward flak — hold Climb to stay above ${GAME.GROUND_FIRE_ALT} m` : `Settling toward flak — hold SPACE to stay above ${GAME.GROUND_FIRE_ALT} m`;
    } else {
      altitudeNote = `Clear of flak by ${Math.max(0, st.altitude - GAME.GROUND_FIRE_ALT).toFixed(1)} m`;
    }

    const crippled = hasRival && r.crippled;
    const hookReady = active && st.mode === "combat" && hasRival && dist <= GAME.GRAPPLE_RANGE + 0.5 && !st.grapple && !st.cloudCover;
    const balloonCap = this.balloonCap();
    const balloonReady = active && hasRival && !crippled && r.entering <= 0 && st.activeBalloons.length < balloonCap && res.fuel >= GAME.COSTS.balloon.fuel;
    const zeppelinReady = active && hasRival && !crippled && r.entering <= 0 && st.activeZeppelins.length < 2 && res.fuel >= GAME.COSTS.zeppelin.fuel && res.scrap >= GAME.COSTS.zeppelin.scrap;
    const cannonMax = boarding || defending ? this.grapeCooldown() : 1.35;
    let cannonLabel;
    let cannonSub;
    let cannonReady;
    if (boarding) {
      const deploy = st.boarding?.phase === "deploy";
      cannonLabel = "Grapeshot";
      cannonSub = deploy ? "Pick landing first" : st.cooldowns.cannons > 0 ? "Raking their line…" : "F · rake their line";
      cannonReady = !deploy && st.cooldowns.cannons <= 0;
    } else if (defending) {
      cannonLabel = "Grapeshot";
      cannonSub = st.cooldowns.cannons > 0 ? "Raking the deck…" : "F · rake the raiders";
      cannonReady = st.cooldowns.cannons <= 0 && !st.defend?.volley;
    } else {
      cannonLabel = "Broadside";
      cannonSub = !hasRival
        ? "No target"
        : crippled
          ? "They're crippled"
          : dist > GAME.CANNON_RANGE
            ? `Close ${Math.ceil(dist - GAME.CANNON_RANGE)} m`
            : st.cloudCover
              ? "Cloud bank blocks"
              : "F · fire all guns";
      cannonReady = active && hasRival && !crippled && r.entering <= 0 && dist <= GAME.CANNON_RANGE && st.cooldowns.cannons <= 0 && !st.cloudCover;
    }
    let grappleLabel = "Grapple";
    let grappleSub;
    if (defending) {
      grappleSub = "Deck fight";
    } else if (st.mode === "pulling" || st.mode === "latched" || boarding) {
      grappleSub = "Hooks are fast";
    } else if (!hasRival) {
      grappleSub = "No target";
    } else if (dist <= GAME.GRAPPLE_RANGE + 0.5) {
      grappleSub = st.cloudCover ? "Cloud blocks" : "R · fire hooks";
    } else {
      grappleSub = `Close ${Math.ceil(dist - GAME.GRAPPLE_RANGE)} m`;
    }
    let boardLabel = "Board";
    let boardSub;
    const boardReady = active && st.mode === "latched" && res.crew > 0 && res.supplies >= this.boardCost();
    if (defending) boardSub = "Clear the raiders";
    else if (boarding) boardSub = st.boarding?.phase === "deploy" ? "Pick a landing zone" : "F · grapeshot";
    else if (st.mode === "pulling") boardSub = "Reeling in";
    else if (!st.grapple) boardSub = "Needs hooks";
    else if (res.crew <= 0) boardSub = this.touchMode ? "Recruit crew" : "Recruit crew [X]";
    else if (res.supplies < this.boardCost()) boardSub = `Need ${this.boardCost()} supplies`;
    else boardSub = "B · send party";

    let balloonSub;
    if (st.mode === "victory") balloonSub = "Sky is won";
    else if (!hasRival) balloonSub = "No target";
    else if (crippled) balloonSub = "Target crippled";
    else if (r.entering > 0) balloonSub = "Target inbound";
    else if (st.activeBalloons.length >= balloonCap) balloonSub = `${balloonCap}/${balloonCap} aloft`;
    else if (res.fuel < GAME.COSTS.balloon.fuel) balloonSub = "Need 1 fuel";
    else balloonSub = `1 · ${st.activeBalloons.length}/${balloonCap} aloft`;

    let zeppelinSub;
    if (st.mode === "victory") zeppelinSub = "Sky is won";
    else if (!hasRival) zeppelinSub = "No target";
    else if (crippled) zeppelinSub = "Target crippled";
    else if (r.entering > 0) zeppelinSub = "Target inbound";
    else if (st.activeZeppelins.length >= 2) zeppelinSub = "2/2 aloft";
    else if (res.fuel < GAME.COSTS.zeppelin.fuel || res.scrap < GAME.COSTS.zeppelin.scrap) zeppelinSub = "Needs 2 fuel · 6 scrap";
    else zeppelinSub = `2 · ${st.activeZeppelins.length}/2 aloft`;

    let boardingView = null;
    if (st.boarding) {
      const b = st.boarding;
      const zone = b.zoneIdx >= 0 ? BOARDING.ZONES[b.zoneIdx] : null;
      const ol = this.boardingOutlook(b);
      const figures = Math.min(BOARDING.MAX_OURS_FIGURES, Math.max(1, Math.ceil(b.party / BOARDING.CREW_PER_FIGURE)));
      const grapLow = BOARDING.GRAPESHOT_BASE + (zone?.grapBonus || 0) + this.grapeBonus();
      boardingView = {
        target: b.target,
        supportText: b.supportBonus > 0.01 ? `Escorts +${Math.round(b.supportBonus * 100)}%` : "No escort support",
        party: b.party,
        partyMax: Math.max(1, b.partyStart),
        militia: b.militia,
        militiaMax: Math.max(1, b.militiaStart),
        deploy: b.phase === "deploy",
        zone: b.zoneIdx,
        figures,
        figuresMax: BOARDING.MAX_OURS_FIGURES,
        forecast: `≈${this.boardRate(ol.eRate)} militia · ≈${this.boardRate(ol.pRate)} crew per clash`,
        note:
          b.phase === "deploy"
            ? this.touchMode
              ? `Tap a zone below or a marker on deck. ${b.party} crew will land as ${figures} boarders.`
              : `Pick a zone above, click a marker on deck, or press <kbd>1</kbd>–<kbd>3</kbd>. ${b.party} crew will land as ${figures} boarders.`
            : b.event && b.event.type === "swivel"
              ? `Swivel gun crew! Land grapeshot before it fires, or lose ${BOARDING.SWIVEL_CREW_KILL} crew.`
              : this.touchMode
                ? `Tap Grapeshot (${grapLow}–${grapLow + 1} kills). About ${this.boardRate(ol.eRate)} militia and ${this.boardRate(ol.pRate)} crew fall each clash.`
                : `Press <kbd>F</kbd> for grapeshot (${grapLow}–${grapLow + 1} kills). About ${this.boardRate(ol.eRate)} militia and ${this.boardRate(ol.pRate)} crew fall each clash.`,
      };
    }

    let defendView = null;
    if (st.defend) {
      const d = st.defend;
      const low = DEFENSE.GRAPESHOT_BASE + this.grapeBonus();
      defendView = {
        tag: "Deck defense",
        target: "Harrow Lane",
        supportText: `${d.raiders} raiders on deck`,
        guard: d.guard,
        raiders: d.raiders,
        guardMax: Math.max(1, d.guardStart),
        raidersMax: Math.max(1, d.raidersStart),
        note: d.volley
          ? "Grapeshot inbound — hold fast!"
          : this.touchMode
            ? `Tap Grapeshot to rake the raiders (${low}–${low + 1}). Your home guard holds the deck.`
            : `Press <kbd>F</kbd> for grapeshot (${low}–${low + 1} raiders). Your home guard holds the deck.`,
      };
    }

    let hint = "";
    const kk = (key, label) => (T ? label : `<kbd>${key}</kbd>`);
    const sep = `<span class="hint-sep">·</span>`;
    if (defending) {
      hint = `${kk("F", "Grapeshot")} the raiders on your deck ${sep} hold Harrow Lane`;
    } else if (boarding) {
      const deploy = st.boarding?.phase === "deploy";
      hint = deploy
        ? T
          ? `Pick where your party lands ${sep} tap a zone or a marker on deck`
          : `Pick where your party lands ${sep} click a marker or press <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd>`
        : st.boarding.event && st.boarding.event.type === "swivel"
          ? `${kk("F", "Grapeshot")} the swivel gun crew before it fires`
          : `${kk("F", "Grapeshot")} their line ${sep} ${st.boarding.party} boarders vs ${st.boarding.militia} militia · escorts add support`;
    } else if (st.mode === "latched") {
      hint = T
        ? `Board to send your party ${sep} Fire balloon and War zeppelin add support`
        : `<kbd>B</kbd> send the boarding party ${sep} <kbd>1</kbd> <kbd>2</kbd> call escorts for support`;
    } else if (st.mode === "pulling") {
      hint = `Hooks are hauling them alongside — hold steady`;
    } else if (skyline) {
      hint = T ? "Your skyline is whole · tap Pause for a new voyage" : `Your skyline is whole ${sep} <kbd>P</kbd> opens the menu`;
    } else if (active && hasRival) {
      if (r.entering > 0) {
        hint = `Rival block sliding into position…`;
      } else if (crippled) {
        hint = T ? "Grapple, then Board once they are alongside" : `<kbd>R</kbd> grapple ${sep} <kbd>B</kbd> board once they are alongside`;
      } else if (dist > GAME.CANNON_RANGE) {
        hint = T ? "Use the pad to close to gun range · Climb to clear flak" : `<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> close to gun range ${sep} <kbd>Space</kbd> climb clear of flak`;
      } else if (st.cloudCover) {
        hint = "Cloud bank blocks the shot — move into clear air";
      } else if (dist > GAME.GRAPPLE_RANGE + 0.5) {
        hint = T ? "Broadside to fire · Grapple at 34 m · send escorts" : `<kbd>F</kbd> fire a broadside ${sep} <kbd>R</kbd> grapple at 34 m ${sep} <kbd>1</kbd>/<kbd>2</kbd> send escorts`;
      } else {
        hint = T ? "Broadside until crippled · Grapple · Board" : `<kbd>F</kbd> broadside until crippled ${sep} <kbd>R</kbd> grapple ${sep} <kbd>B</kbd> board`;
      }
    }

    this.ui.update({
      resources: res,
      districts: st.districts,
      hull: st.hull,
      maxHull: st.maxHull,
      foundation: f,
      lift: st.lift,
      weight: st.weight,
      altitude: st.altitude,
      stability,
      stabilityLevel,
      altitudeNote,
      inFlak: st.inFlak,
      boosting: st.boosting,
      skyline,
      touch: T,
      rival: rivalView,
      actions: {
        cannons: { label: cannonLabel, sub: cannonSub, ready: cannonReady, cd: THREE.MathUtils.clamp(st.cooldowns.cannons / cannonMax, 0, 1) },
        balloon: { label: "Fire balloon", sub: balloonSub, ready: balloonReady, cd: THREE.MathUtils.clamp(st.cooldowns.balloon / 0.35, 0, 1) },
        zeppelin: { label: "War zeppelin", sub: zeppelinSub, ready: zeppelinReady, cd: THREE.MathUtils.clamp(st.cooldowns.zeppelin / 0.5, 0, 1) },
        grapple: { label: grappleLabel, sub: grappleSub, ready: hookReady, cd: THREE.MathUtils.clamp(st.cooldowns.grapple / 1.0, 0, 1) },
        board: { label: boardLabel, sub: boardSub, ready: boardReady, cd: 0 },
      },
      workshop: {
        repair: { ready: canWork && st.hull < st.maxHull - 0.5 && res.scrap >= GAME.COSTS.repairHull.scrap, title: "Patch hull +26 · 16 scrap [C]" },
        ground: { ready: canWork && f < 99.5 && res.scrap >= GAME.COSTS.rebuildGround.scrap && res.supplies >= GAME.COSTS.rebuildGround.supplies, title: "Rebuild ground +14% · 20 scrap · 8 supplies [V]" },
        crew: { ready: canWork && !boarding && !defending && res.crew < st.crewCap && res.supplies >= GAME.COSTS.recruitCrew.supplies, title: "Recruit +3 crew · 6 supplies [X]" },
      },
      boarding: boardingView,
      defend: defendView,
      wind: {
        label: `${wind.strength > 0.66 ? "Gale" : wind.strength > 0.3 ? "Breeze" : "Light"} ${(0.8 + wind.strength * 3.2).toFixed(1)} m/s`,
        deg: THREE.MathUtils.radToDeg(Math.atan2(wind.x, -wind.z)),
      },
      coach: this.coachView(),
      hint,
    });
  }
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}



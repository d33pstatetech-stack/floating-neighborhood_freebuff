import * as THREE from "three";
import { ENV_INTENSITY, buildEnvRT } from "./phaseA.js";
import { createSkyMaterial, createParticleLayer, createGrade } from "./tslMaterials.js";
import { createCanvasVault } from "./canvasVault.js";

// Phase C flag "webgpuPipeline": experimental TSL render pipeline on a
// WebGPURenderer (WebGPU backend, or its built-in WebGL 2 backend when WebGPU
// is not available or the device is lost). The default WebGLRenderer and
// EffectComposer are left untouched underneath; the flag adds an overlay
// canvas and renders through:
//   - MRT pre-pass (view-space normals + depth) for half-resolution GTAO
//   - scene pass with HDR selective bloom (threshold > 1)
//   - gentle depth of field focused on the camera orbit target
//   - split-tone grade (same curve as GradeShader) + ACES output transform
// The two GLSL ShaderMaterials (sky dome, particle pools) are swapped for TSL
// node materials while the pipeline is active.

const AO_RADIUS = 0.5;
const AO_THICKNESS = 1.0;
const AO_SAMPLES = 12;
const BLOOM_STRENGTH = 0.55;
const BLOOM_RADIUS = 0.45;
const BLOOM_THRESHOLD = 1.0;
const BLOOM_SMOOTH = 0.12;
const DOF_FOCAL_LENGTH = 24;
const DOF_BOKEH_SCALE = 0.3;
const VAULT_SCAN_MS = 1500;
const VAULT_REPAIR_MS = 500;
const VAULT_REPAIR_WINDOW_MS = 1600;

const _right = new THREE.Vector3();
const _up = new THREE.Vector3();

export function createPipeline(game, caps, cables, hooks = {}) {
  let enabled = false;
  let active = false;
  let gen = 0;
  let ctx = null;
  let frames = 0;
  let lastError = null;
  let mods = null;
  // Snapshot of the procedural canvas textures for the WebGPU session; see canvasVault.js.
  let vault = null;
  let vaultScanAt = 0;
  let vaultRepairAt = 0;
  let vaultRepairUntil = 0;

  async function loadModules() {
    if (mods) return mods;
    const [W, T, bloomMod, gtaoMod, dofMod] = await Promise.all([
      import("three/webgpu"),
      import("three/tsl"),
      import("three/addons/tsl/display/BloomNode.js"),
      import("three/addons/tsl/display/GTAONode.js"),
      import("three/addons/tsl/display/DepthOfFieldNode.js"),
    ]);
    mods = { W, T, bloom: bloomMod.bloom, ao: gtaoMod.ao, dof: dofMod.dof };
    return mods;
  }

  function makeCanvas() {
    const canvas = document.createElement("canvas");
    canvas.className = "gfx-webgpu-canvas";
    canvas.setAttribute("aria-hidden", "true");
    // Sits above the original canvas (which keeps all pointer events) and below the HUD layers.
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none;opacity:0;z-index:1;";
    const host = game.canvas.parentNode || document.getElementById("app");
    host.insertBefore(canvas, game.canvas.nextSibling);
    return canvas;
  }

  function disposeBuilt(b) {
    if (!b || b.disposed) return;
    b.disposed = true;
    try { b.renderPipeline?.dispose?.(); } catch (_) {}
    try { b.aoPass?.dispose?.(); } catch (_) {}
    try { b.envRT?.dispose?.(); } catch (_) {}
    try { b.smokeLayer?.dispose?.(); } catch (_) {}
    try { b.glowLayer?.dispose?.(); } catch (_) {}
    try { b.skyInfo?.material?.dispose?.(); } catch (_) {}
    try { b.renderer?.dispose?.(); } catch (_) {}
    try { b.canvas?.remove?.(); } catch (_) {}
  }

  async function setup(myGen, forceWebGL) {
    const { W, T, bloom, ao, dof } = await loadModules();
    if (myGen !== gen || !enabled) return null;

    const canvas = makeCanvas();
    let renderer = null;
    try {
      renderer = new W.WebGPURenderer({ canvas, antialias: true, alpha: false, forceWebGL, powerPreference: "high-performance" });
      await renderer.init();
      if (myGen !== gen || !enabled) {
        try { renderer.dispose(); } catch (_) {}
        canvas.remove();
        return null;
      }

      const w = window.innerWidth;
      const h = window.innerHeight;
      renderer.setPixelRatio(game.dpr);
      renderer.setSize(w, h, false);
      renderer.toneMapping = W.ACESFilmicToneMapping;
      renderer.toneMappingExposure = game.renderer.toneMappingExposure;
      renderer.outputColorSpace = W.SRGBColorSpace;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = W.PCFShadowMap;

      const scene = game.scene;
      const camera = game.camera;
      const skyMesh = game.world.sky.mesh;

      // TSL replacements for the two GLSL ShaderMaterials.
      const skyInfo = createSkyMaterial(W, T, game.world.sky.mat.uniforms);
      const smokeLayer = createParticleLayer(W, T, game.fx.smokePool, W.NormalBlending);
      const glowLayer = createParticleLayer(W, T, game.fx.glowPool, W.AdditiveBlending);
      const grade = createGrade(T, {
        grain: game.gradePass.uniforms.uGrain.value,
        vignette: game.gradePass.uniforms.uVignette.value,
        time: game.gradePass.uniforms.uTime.value,
      });

      // MRT pre-pass: view-space normals + depth for half-resolution GTAO.
      const prePass = T.pass(scene, camera, { samples: 0 });
      prePass.setMRT(T.mrt({ output: T.normalView }));
      const aoPass = ao(prePass.getTextureNode("depth"), prePass.getTextureNode("output"), camera);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = AO_RADIUS;
      aoPass.thickness.value = AO_THICKNESS;
      aoPass.samples.value = AO_SAMPLES;
      const aoTex = aoPass.getTextureNode().sample(T.screenUV).r;

      // Main scene pass, AO multiply, HDR bloom (threshold > 1), gentle DOF, grade.
      const scenePass = T.pass(scene, camera);
      const sceneColor = scenePass.getTextureNode("output");
      const aoColor = T.vec4(sceneColor.rgb.mul(aoTex), sceneColor.a);
      const bloomPass = bloom(aoColor, BLOOM_STRENGTH, BLOOM_RADIUS, BLOOM_THRESHOLD);
      bloomPass.smoothWidth.value = BLOOM_SMOOTH;
      const lit = aoColor.add(bloomPass);
      const uFocus = T.uniform(25);
      const uFocal = T.uniform(DOF_FOCAL_LENGTH);
      const uBokeh = T.uniform(DOF_BOKEH_SCALE);
      const dofPass = dof(lit, scenePass.getViewZNode(), uFocus, uFocal, uBokeh);
      const graded = grade.node(dofPass);

      const renderPipeline = new W.RenderPipeline(renderer);
      renderPipeline.outputNode = graded;

      const backend = renderer.backend && renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL 2";
      console.info(`[gfx] webgpuPipeline: ready on ${backend} backend`);

      const built = {
        W,
        T,
        backend,
        forceWebGL,
        canvas,
        renderer,
        renderPipeline,
        prePass,
        scenePass,
        aoPass,
        bloomPass,
        dofPass,
        skyInfo,
        skyMesh,
        prevSkyMat: skyMesh.material,
        smokePool: game.fx.smokePool,
        glowPool: game.fx.glowPool,
        smokeLayer,
        glowLayer,
        grade,
        uFocus,
        uFocal,
        uBokeh,
        envRT: null,
        shown: false,
        width: w,
        height: h,
        disposed: false,
        deviceLost: false,
      };

      const device = renderer.backend && renderer.backend.device;
      if (device && device.lost && typeof device.lost.then === "function") {
        device.lost.then((info) => {
          built.deviceLost = true;
          if (built.disposed) return;
          const reason = info && info.reason ? info.reason : "unknown";
          console.warn(`[gfx] webgpuPipeline: WebGPU device lost (${reason})`);
          recover(built);
        });
      }
      return built;
    } catch (err) {
      try { renderer?.dispose?.(); } catch (_) {}
      try { canvas.remove(); } catch (_) {}
      throw err;
    }
  }

  function syncEnv(on) {
    const c = ctx;
    if (!c) return false;
    if (on) {
      if (!c.envRT) {
        c.envRT = buildEnvRT(c.W.PMREMGenerator, c.renderer, c.skyMesh.geometry, c.skyInfo.material);
      }
      game.scene.environment = c.envRT.texture;
      game.scene.environmentIntensity = ENV_INTENSITY;
    } else {
      if (c.envRT) {
        if (game.scene.environment === c.envRT.texture) game.scene.environment = null;
        c.envRT.dispose();
        c.envRT = null;
      }
      game.scene.environment = null;
      game.scene.environmentIntensity = 1;
    }
    return true;
  }

  function activate(b) {
    ctx = b;
    active = true;
    if (b.backend === "WebGPU") {
      if (!vault) vault = createCanvasVault(game);
      vault.scan();
      vaultScanAt = performance.now();
    }
    b.skyMesh.material = b.skyInfo.material;
    b.smokePool.points.visible = false;
    b.glowPool.points.visible = false;
    game.scene.add(b.smokeLayer.mesh, b.glowLayer.mesh);
    cables.setPipeline({ W: b.W, T: b.T });
    // If the sky environment flag is on, rebuild it for this renderer.
    if (game.scene.environment) syncEnv(true);
  }

  function deactivate() {
    const c = ctx;
    ctx = null;
    active = false;
    if (!c) return;
    try { cables.setPipeline(null); } catch (_) {}
    if (c.skyMesh.material === c.skyInfo.material) c.skyMesh.material = c.prevSkyMat;
    c.smokePool.points.visible = true;
    c.glowPool.points.visible = true;
    if (c.envRT) {
      if (game.scene.environment === c.envRT.texture) game.scene.environment = null;
      game.scene.environmentIntensity = 1;
    }
    disposeBuilt(c);
    // Re-apply Phase A's environment flag with the default WebGL renderer.
    try { game.gfx?.phaseA?.restoreEnv?.(); } catch (_) {}
  }

  // The WebGL 2 backend can fail right after a GPU reset; retry a few times.
  async function setupWebGL2(myGen, tries) {
    let lastErr = null;
    for (let i = 0; i < tries; i++) {
      if (myGen !== gen || !enabled) return null;
      try {
        return await setup(myGen, true);
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 900));
      }
    }
    throw lastErr || new Error("WebGL 2 backend unavailable");
  }

  // Write snapshot pixels back into canvas textures wiped by a GPU reset.
  function repairTextures() {
    if (!vault) return;
    let res = null;
    try {
      res = vault.restore();
    } catch (err) {
      console.warn("[gfx] webgpuPipeline: texture restore failed", err);
      return;
    }
    if (res && res.canvases > 0) {
      console.info(`[gfx] webgpuPipeline: restored ${res.canvases} canvas textures after the device loss`);
    }
  }

  // Rebuild on the built-in WebGL 2 backend when a WebGPU device is lost.
  function recover(lost) {
    if (lost.disposed) return;
    const wasActive = lost === ctx;
    repairTextures();
    if (wasActive) {
      deactivate();
    } else {
      disposeBuilt(lost);
      return;
    }
    if (!enabled || lost.forceWebGL) {
      enabled = false;
      gen++;
      if (hooks.onFail) setTimeout(hooks.onFail, 0);
      return;
    }
    const myGen = gen;
    setupWebGL2(myGen, 3)
      .then((built) => {
        if (!built) return;
        if (myGen !== gen || !enabled || built.deviceLost) {
          disposeBuilt(built);
          return;
        }
        // The GPU reset can finish after the device-lost event: check again
        // right before the fallback draws, and keep checking for a short while.
        repairTextures();
        activate(built);
        vaultRepairAt = performance.now();
        vaultRepairUntil = vaultRepairAt + VAULT_REPAIR_WINDOW_MS;
      })
      .catch((err) => {
        console.warn("[gfx] webgpuPipeline: WebGL 2 fallback failed", err);
        enabled = false;
        gen++;
        if (hooks.onFail) setTimeout(hooks.onFail, 0);
      });
  }

  function setEnabled(on) {
    if (!on) {
      enabled = false;
      gen++;
      vault = null;
      vaultRepairUntil = 0;
      deactivate();
      return true;
    }
    if (enabled) return true;
    if (!caps.webgl2) return false;
    enabled = true;
    const myGen = ++gen;
    const fallback = () =>
      setupWebGL2(myGen, 3).catch((err) => {
        console.warn("[gfx] webgpuPipeline: setup failed", err);
        return null;
      });
    return setup(myGen, false)
      .catch((err) => {
        console.warn("[gfx] webgpuPipeline: WebGPU backend unavailable, using WebGL 2 backend", err);
        return null;
      })
      .then((built) => {
        if (myGen !== gen || !enabled) {
          disposeBuilt(built);
          return false;
        }
        if (built && !built.deviceLost) {
          activate(built);
          return true;
        }
        disposeBuilt(built);
        return fallback().then((b2) => {
          if (myGen !== gen || !enabled) {
            disposeBuilt(b2);
            return false;
          }
          if (!b2 || b2.deviceLost) {
            disposeBuilt(b2);
            console.warn("[gfx] webgpuPipeline: no usable renderer backend");
            return false;
          }
          activate(b2);
          return true;
        });
      });
  }

  function update(dt, t) {
    if (!active || !ctx) return;
    const c = ctx;
    const now = performance.now();
    if (vault) {
      if (c.backend === "WebGPU") {
        // Pick up canvas textures created after the pipeline started.
        if (now - vaultScanAt >= VAULT_SCAN_MS) {
          vaultScanAt = now;
          try { vault.scan(); } catch (_) {}
        }
      } else if (vaultRepairUntil > 0) {
        // The device-lost event can arrive before the GPU reset clears the
        // canvases: check again for a few seconds after the fallback starts.
        if (now - vaultRepairAt >= VAULT_REPAIR_MS) {
          vaultRepairAt = now;
          repairTextures();
        }
        if (now >= vaultRepairUntil) {
          vault = null;
          vaultRepairUntil = 0;
        }
      }
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w !== c.width || h !== c.height) {
      c.width = w;
      c.height = h;
      c.renderer.setPixelRatio(game.dpr);
      c.renderer.setSize(w, h, false);
    }
    c.skyInfo.uTime.value = game.world.sky.mat.uniforms.uTime.value;
    c.grade.uniforms.uTime.value = t;
    c.grade.uniforms.uGrain.value = game.gradePass.uniforms.uGrain.value;
    c.grade.uniforms.uVignette.value = game.gradePass.uniforms.uVignette.value;
    const cam = game.camera;
    const target = game.cam && game.cam.target;
    c.uFocus.value = target ? cam.position.distanceTo(target) : 25;
    c.uFocal.value = DOF_FOCAL_LENGTH;
    c.uBokeh.value = DOF_BOKEH_SCALE;
    const projH = cam.projectionMatrix.elements[5] * c.canvas.height * 0.5;
    _right.set(1, 0, 0).applyQuaternion(cam.quaternion);
    _up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    c.smokeLayer.setFrame(projH, _right, _up);
    c.glowLayer.setFrame(projH, _right, _up);
  }

  function render() {
    if (!active || !ctx) return false;
    const c = ctx;
    try {
      c.renderPipeline.render();
      frames++;
    } catch (err) {
      lastError = String(err && err.message ? err.message : err);
      console.warn("[gfx] webgpuPipeline: render failed; turning the flag off", err);
      enabled = false;
      gen++;
      deactivate();
      if (hooks.onFail) setTimeout(hooks.onFail, 0);
      return false;
    }
    if (c.renderer._isDeviceLost === true) {
      c.deviceLost = true;
      recover(c);
      return false;
    }
    if (!c.shown) {
      c.shown = true;
      c.canvas.style.opacity = "1";
    }
    return true;
  }

  function dispose() {
    enabled = false;
    gen++;
    vault = null;
    vaultRepairUntil = 0;
    deactivate();
    mods = null;
  }

  return {
    setEnabled,
    update,
    render,
    dispose,
    syncEnv,
    isActive: () => active,
    bufferHeight: () => (ctx ? ctx.canvas.height : game.renderer.domElement.height),
    info: () => ({
      enabled,
      active,
      frames,
      lastError,
      backend: ctx ? ctx.backend : null,
      forceWebGL: ctx ? ctx.forceWebGL : null,
      size: ctx ? [ctx.canvas.width, ctx.canvas.height] : null,
    }),
  };
}

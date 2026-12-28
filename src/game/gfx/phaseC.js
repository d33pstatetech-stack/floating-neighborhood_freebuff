import { createPipeline } from "./pipeline.js";
import { createCableClamp } from "./cableClamp.js";

// Phase C graphics flags: experimental WebGPU/TSL render pipeline and the
// distance-clamped rigging cable thickness. Everything is lazy and off by default.
export function createPhaseC(game, caps) {
  let disableFlag = null;
  const cables = createCableClamp(game);
  const pipeline = createPipeline(game, caps, cables, {
    onFail: () => {
      if (disableFlag) disableFlag("webgpuPipeline");
    },
  });

  return {
    get active() {
      return pipeline.isActive();
    },
    get info() {
      return pipeline.info();
    },
    setFlagController(ctrl) {
      disableFlag = ctrl && ctrl.disable ? ctrl.disable : null;
    },
    apply(id, on) {
      switch (id) {
        case "webgpuPipeline":
          return pipeline.setEnabled(on);
        case "cableClamp":
          return cables.setEnabled(on);
        default:
          return false;
      }
    },
    // Phase A's pmremEnv delegates here while the pipeline owns the scene.
    syncEnv(on) {
      if (!pipeline.isActive()) return false;
      return pipeline.syncEnv(on);
    },
    update(dt, t) {
      pipeline.update(dt, t);
      const heightPx = pipeline.isActive() ? pipeline.bufferHeight() : game.renderer.domElement.height;
      cables.update(dt, { heightPx, proj11: game.camera.projectionMatrix.elements[5] });
    },
    render() {
      return pipeline.render();
    },
    dispose() {
      pipeline.dispose();
      cables.dispose();
    },
  };
}

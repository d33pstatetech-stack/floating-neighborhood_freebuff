import { detectCaps } from "./caps.js";
import { createFlags } from "./flags.js";
import { createPhaseA } from "./phaseA.js";
import { createPhaseB } from "./phaseB.js";

// Graphics debug flags entry point. Flags default to off: with every flag off the
// game uses the original look. Open the panel with ` or ?gfx=1.
export function initGfx(game) {
  const caps = detectCaps(game.renderer);
  let phaseA = null;
  let phaseB = null;
  if (caps.webgl2) {
    try {
      phaseA = createPhaseA(game, caps);
    } catch (err) {
      console.warn("[gfx] Phase A setup unavailable; flags stay off", err);
    }
    try {
      phaseB = createPhaseB(game, caps);
    } catch (err) {
      console.warn("[gfx] Phase B setup unavailable; flags stay off", err);
    }
  }
  const flags = createFlags({
    caps,
    onApply(id, on) {
      let handled = false;
      if (phaseA) handled = phaseA.apply(id, on) !== false;
      if (!handled && phaseB) handled = phaseB.apply(id, on) !== false;
      return handled;
    },
  });
  try {
    if (new URLSearchParams(window.location.search).get("gfx") === "1") flags.open();
  } catch (_) {}

  return {
    caps,
    flags,
    phaseA,
    phaseB,
    update(dt, t) {
      phaseA?.update(dt, t);
      phaseB?.update(dt, t);
    },
    dispose() {
      flags.dispose();
      phaseA?.dispose();
      phaseB?.dispose();
    },
  };
}

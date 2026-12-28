import { detectCaps } from "./caps.js";
import { createFlags } from "./flags.js";
import { createPhaseA } from "./phaseA.js";
import { createPhaseB } from "./phaseB.js";
import { createPhaseC } from "./phaseC.js";

// Graphics debug flags entry point. Flags default to off: with every flag off the
// game uses the original look. Open the panel with ` or ?gfx=1.
export function initGfx(game) {
  const caps = detectCaps(game.renderer);
  let phaseA = null;
  let phaseB = null;
  let phaseC = null;
  if (caps.webgl2) {
    try {
      phaseA = createPhaseA(game, caps);
    } catch (err) {
      console.warn("[gfx] Phase A setup unavailable; flags stay off", err);
    }
    try {
      phaseB = createPhaseB(game);
    } catch (err) {
      console.warn("[gfx] Phase B setup unavailable; flags stay off", err);
    }
    try {
      phaseC = createPhaseC(game, caps);
    } catch (err) {
      console.warn("[gfx] Phase C setup unavailable; flags stay off", err);
    }
  }
  const flags = createFlags({
    caps,
    onApply(id, on) {
      let result = false;
      if (phaseA) result = phaseA.apply(id, on);
      if (result === false && phaseB) result = phaseB.apply(id, on);
      if (result === false && phaseC) result = phaseC.apply(id, on);
      return result === false ? false : result;
    },
  });
  phaseC?.setFlagController({ disable: (id) => flags.apply(id, false) });
  try {
    if (new URLSearchParams(window.location.search).get("gfx") === "1") flags.open();
  } catch (_) {}

  return {
    caps,
    flags,
    phaseA,
    phaseB,
    phaseC,
    update(dt, t) {
      phaseA?.update(dt, t);
      phaseB?.update(dt, t);
      phaseC?.update(dt, t);
    },
    // Returns true when the Phase C pipeline drew this frame; the game then
    // skips its default EffectComposer render.
    render() {
      return phaseC ? phaseC.render() : false;
    },
    dispose() {
      flags.dispose();
      phaseC?.dispose();
      phaseB?.dispose();
      phaseA?.dispose();
    },
  };
}

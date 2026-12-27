import { detectCaps } from "./caps.js";
import { createFlags } from "./flags.js";
import { createPhaseA } from "./phaseA.js";

// Graphics debug flags entry point. Flags default to off: with every flag off the
// game uses the original look. Open the panel with ` or ?gfx=1.
export function initGfx(game) {
  const caps = detectCaps(game.renderer);
  let phaseA = null;
  if (caps.webgl2) {
    try {
      phaseA = createPhaseA(game, caps);
    } catch (err) {
      console.warn("[gfx] Phase A setup unavailable; flags stay off", err);
    }
  }
  const flags = createFlags({
    caps,
    onApply(id, on) {
      if (!phaseA) return false;
      return phaseA.apply(id, on);
    },
  });
  try {
    if (new URLSearchParams(window.location.search).get("gfx") === "1") flags.open();
  } catch (_) {}

  return {
    caps,
    flags,
    phaseA,
    update(dt, t) {
      phaseA?.update(dt, t);
    },
    dispose() {
      flags.dispose();
      phaseA?.dispose();
    },
  };
}

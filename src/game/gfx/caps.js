// Capability checks for the graphics flags. Every gfx flag is gated by WebGL 2.
export function detectCaps(renderer) {
  let webgl2 = typeof window !== "undefined" && !!window.WebGL2RenderingContext;
  let viaRenderer = null;
  try {
    viaRenderer = !!renderer?.capabilities?.isWebGL2;
  } catch (_) {
    viaRenderer = null;
  }
  let isContext2 = null;
  try {
    const ctx = renderer && typeof renderer.getContext === "function" ? renderer.getContext() : null;
    if (ctx && typeof WebGL2RenderingContext !== "undefined") isContext2 = ctx instanceof WebGL2RenderingContext;
  } catch (_) {
    isContext2 = null;
  }
  if (viaRenderer === false || isContext2 === false) webgl2 = false;
  const maxTextureSize = renderer?.capabilities?.maxTextureSize || 0;
  return { webgl2, viaRenderer, isContext2, maxTextureSize };
}

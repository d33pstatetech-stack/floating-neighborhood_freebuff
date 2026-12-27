import * as THREE from "three";

/* ---------- deterministic helpers ---------- */

export function rng(seed = 1) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rr(random, min, max) {
  return min + (max - min) * random();
}

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function asTexture(canvas, { srgb = true, wrap = false, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (wrap) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  }
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

function blotch(ctx, x, y, r, color, alpha = 1) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(0.65, color);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

function speckle(ctx, w, h, n, colors, random, minR = 0.5, maxR = 1.8) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = colors[Math.floor(random() * colors.length)];
    const r = rr(random, minR, maxR);
    ctx.fillRect(random() * w, random() * h, r, r);
  }
}

/* ---------- surface textures ---------- */

export function createGrassTexture(seed = 5, aniso = 8) {
  const S = 1024;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  const random = rng(seed * 31 + 7);
  ctx.fillStyle = "#6c8055";
  ctx.fillRect(0, 0, S, S);

  // broad tonal patches
  const patchCols = ["#798c5e", "#62764d", "#728759", "#5c6f48", "#859366", "#6f7d4f", "#7f895d"];
  for (let i = 0; i < 90; i++) {
    blotch(ctx, random() * S, random() * S, rr(random, 60, 220), patchCols[Math.floor(random() * patchCols.length)], rr(random, 0.22, 0.5));
  }

  // mowing bands (subtle, wide, slightly off-axis)
  ctx.save();
  ctx.translate(S / 2, S / 2);
  ctx.rotate(-0.5);
  for (let i = -10; i < 10; i++) {
    ctx.fillStyle = i % 2 ? "rgba(210,220,170,0.055)" : "rgba(20,35,15,0.065)";
    ctx.fillRect(-S, i * 52, S * 2, 52);
  }
  ctx.restore();

  // dry, worn lawn patches
  const dryCols = ["#8b875f", "#7d7c57", "#948b62"];
  for (let i = 0; i < 26; i++) {
    blotch(ctx, random() * S, random() * S, rr(random, 16, 72), dryCols[Math.floor(random() * dryCols.length)], rr(random, 0.25, 0.5));
  }

  // grass blades
  for (let i = 0; i < 4200; i++) {
    const x = random() * S;
    const y = random() * S;
    const len = rr(random, 2, 7);
    ctx.strokeStyle = random() > 0.48 ? "rgba(168,184,122,0.35)" : "rgba(42,64,34,0.34)";
    ctx.lineWidth = rr(random, 0.6, 1.4);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + rr(random, -2.5, 2.5), y - len);
    ctx.stroke();
  }

  // tiny clover flowers and dandelions
  for (let i = 0; i < 46; i++) {
    ctx.fillStyle = random() > 0.35 ? "rgba(232,224,178,0.8)" : "rgba(220,204,128,0.75)";
    ctx.beginPath();
    ctx.arc(random() * S, random() * S, rr(random, 1.2, 2.6), 0, Math.PI * 2);
    ctx.fill();
  }
  speckle(ctx, S, S, 900, ["rgba(30,42,24,0.15)", "rgba(200,210,160,0.13)"], random, 0.8, 2);
  return asTexture(c, { aniso });
}

export function createRockTexture(seed = 5, aniso = 8) {
  const W = 512;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext("2d");
  const random = rng(seed * 53 + 11);
  const base = ctx.createLinearGradient(0, 0, 0, H);
  base.addColorStop(0, "#9a7458");
  base.addColorStop(0.45, "#856049");
  base.addColorStop(1, "#654838");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  // horizontal strata bands with wavy edges
  const bands = 22;
  for (let b = 0; b < bands; b++) {
    const y0 = (b / bands) * H + rr(random, -8, 8);
    const thick = rr(random, 5, 20);
    const light = random() > 0.48;
    ctx.fillStyle = light ? `rgba(214,170,128,${rr(random, 0.12, 0.3)})` : `rgba(52,34,26,${rr(random, 0.16, 0.36)})`;
    ctx.beginPath();
    ctx.moveTo(0, y0);
    for (let x = 0; x <= W; x += 32) {
      ctx.lineTo(x, y0 + Math.sin(x * 0.022 + b * 1.7) * 5 + rr(random, -3, 3));
    }
    for (let x = W; x >= 0; x -= 32) {
      ctx.lineTo(x, y0 + thick + Math.sin(x * 0.018 + b + 2) * 4 + rr(random, -3, 3));
    }
    ctx.closePath();
    ctx.fill();
  }

  // big mineral stains
  for (let i = 0; i < 34; i++) {
    blotch(ctx, random() * W, random() * H, rr(random, 20, 90), random() > 0.5 ? "#c79a72" : "#3d2b24", rr(random, 0.1, 0.26));
  }

  // cracks and fissures
  for (let i = 0; i < 34; i++) {
    let x = random() * W;
    let y = random() * H;
    ctx.strokeStyle = `rgba(35,23,18,${rr(random, 0.45, 0.8)})`;
    ctx.lineWidth = rr(random, 0.8, 2.4);
    ctx.beginPath();
    ctx.moveTo(x, y);
    const seg = Math.floor(rr(random, 3, 8));
    for (let s = 0; s < seg; s++) {
      x += rr(random, -22, 22);
      y += rr(random, 4, 24);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // bright edges and grit
  for (let i = 0; i < 26; i++) {
    const y = random() * H;
    const x = random() * W;
    ctx.strokeStyle = "rgba(231,192,148,0.22)";
    ctx.lineWidth = rr(random, 0.8, 1.8);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + rr(random, 30, 130), y + rr(random, -5, 5));
    ctx.stroke();
  }
  speckle(ctx, W, H, 2600, ["rgba(35,23,18,0.28)", "rgba(230,196,154,0.22)", "rgba(110,80,60,0.3)"], random, 0.7, 2.4);
  return asTexture(c, { wrap: true, aniso });
}

export function createAsphaltTexture(aniso = 8) {
  const W = 256;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext("2d");
  const random = rng(904);
  ctx.fillStyle = "#4b4a46";
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 26; i++) {
    blotch(ctx, random() * W, random() * H, rr(random, 20, 80), random() > 0.5 ? "#5a5852" : "#3d3c39", 0.35);
  }
  speckle(ctx, W, H, 3600, ["#62605a", "#383734", "#6e6a61", "#2f2e2c"], random, 0.6, 2.2);

  // faded double center line
  ctx.fillStyle = "rgba(214,168,86,0.62)";
  ctx.fillRect(W * 0.455, 0, 6, H);
  ctx.fillRect(W * 0.52, 0, 6, H);
  // wear the paint
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = "rgba(75,74,70,0.55)";
    ctx.fillRect(W * 0.44 + random() * W * 0.15, random() * H, rr(random, 2, 9), rr(random, 2, 14));
  }
  // patched cracks
  ctx.strokeStyle = "rgba(24,23,22,0.65)";
  for (let i = 0; i < 8; i++) {
    ctx.lineWidth = rr(random, 1, 2.4);
    let x = random() * W;
    let y = random() * H;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += rr(random, -24, 24);
      y += rr(random, 8, 34);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // edge grime
  const eg = ctx.createLinearGradient(0, 0, W, 0);
  eg.addColorStop(0, "rgba(40,35,28,0.55)");
  eg.addColorStop(0.12, "rgba(40,35,28,0)");
  eg.addColorStop(0.88, "rgba(40,35,28,0)");
  eg.addColorStop(1, "rgba(40,35,28,0.55)");
  ctx.fillStyle = eg;
  ctx.fillRect(0, 0, W, H);

  const t = asTexture(c, { wrap: true, aniso });
  t.repeat.set(1, 1);
  return t;
}

export function createSidingTexture(aniso = 8) {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  const random = rng(411);
  ctx.fillStyle = "#e3ded3";
  ctx.fillRect(0, 0, S, S);
  const rows = 12;
  for (let r = 0; r < rows; r++) {
    const y = (r / rows) * S;
    const g = ctx.createLinearGradient(0, y, 0, y + S / rows);
    g.addColorStop(0, "rgba(255,255,255,0.22)");
    g.addColorStop(0.75, "rgba(180,170,155,0.08)");
    g.addColorStop(1, "rgba(65,55,45,0.26)");
    ctx.fillStyle = g;
    ctx.fillRect(0, y, S, S / rows);
    ctx.fillStyle = "rgba(50,42,34,0.25)";
    ctx.fillRect(0, y + S / rows - 1.5, S, 1.5);
  }
  // weather streaks
  for (let i = 0; i < 26; i++) {
    const x = random() * S;
    const g = ctx.createLinearGradient(0, random() * S * 0.4, 0, S);
    g.addColorStop(0, "rgba(96,82,66,0.16)");
    g.addColorStop(1, "rgba(96,82,66,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, rr(random, 2, 12), S);
  }
  speckle(ctx, S, S, 500, ["rgba(60,50,40,0.12)", "rgba(255,250,240,0.14)"], random, 0.7, 2);
  return asTexture(c, { wrap: true, aniso });
}

export function createShingleTexture(aniso = 8) {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  const random = rng(928);
  ctx.fillStyle = "#cfc7b9";
  ctx.fillRect(0, 0, S, S);
  const rows = 10;
  const cols = 8;
  const rh = S / rows;
  const cw = S / cols;
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? cw / 2 : 0;
    for (let k = -1; k <= cols; k++) {
      const shade = Math.floor(rr(random, 186, 236));
      ctx.fillStyle = `rgb(${shade},${shade - 6},${shade - 16})`;
      ctx.fillRect(k * cw + off + 1, r * rh + 1, cw - 2, rh - 2);
      ctx.fillStyle = "rgba(40,30,24,0.32)";
      ctx.fillRect(k * cw + off, r * rh + rh - 2.2, cw, 2.2);
    }
  }
  for (let i = 0; i < 28; i++) {
    blotch(ctx, random() * S, random() * S, rr(random, 16, 46), random() > 0.4 ? "#6c6454" : "#42503e", rr(random, 0.12, 0.26));
  }
  speckle(ctx, S, S, 700, ["rgba(45,38,32,0.2)", "rgba(240,234,220,0.18)"], random, 0.6, 2);
  return asTexture(c, { wrap: true, aniso });
}

export function createConcreteTexture(aniso = 8) {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  const random = rng(732);
  ctx.fillStyle = "#c1baad";
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 24; i++) {
    blotch(ctx, random() * S, random() * S, rr(random, 14, 64), random() > 0.5 ? "#d4cec2" : "#928b7f", 0.28);
  }
  ctx.strokeStyle = "rgba(75,68,58,0.35)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, S / 2);
  ctx.lineTo(S, S / 2);
  ctx.moveTo(S / 2, 0);
  ctx.lineTo(S / 2, S);
  ctx.stroke();
  speckle(ctx, S, S, 900, ["rgba(80,72,62,0.22)", "rgba(245,240,228,0.2)"], random, 0.6, 1.8);
  return asTexture(c, { wrap: true, aniso });
}

export function createWoodTexture(aniso = 8) {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext("2d");
  const random = rng(155);
  ctx.fillStyle = "#8a6848";
  ctx.fillRect(0, 0, W, H);
  const planks = 6;
  for (let p = 0; p < planks; p++) {
    const x = (p / planks) * W;
    const shade = Math.floor(rr(random, 112, 154));
    ctx.fillStyle = `rgb(${shade + 24},${shade - 4},${shade - 34})`;
    ctx.fillRect(x, 0, W / planks, H);
    ctx.fillStyle = "rgba(25,17,11,0.45)";
    ctx.fillRect(x, 0, 2, H);
    for (let g = 0; g < 16; g++) {
      ctx.strokeStyle = `rgba(50,32,18,${rr(random, 0.1, 0.32)})`;
      ctx.lineWidth = rr(random, 0.6, 1.6);
      const gx = x + rr(random, 4, W / planks - 4);
      ctx.beginPath();
      ctx.moveTo(gx, random() * H);
      ctx.bezierCurveTo(gx + rr(random, -6, 6), H * 0.35, gx + rr(random, -6, 6), H * 0.7, gx + rr(random, -5, 5), H);
      ctx.stroke();
    }
  }
  blotch(ctx, random() * W, random() * H, 60, "#4a3625", 0.25);
  return asTexture(c, { wrap: true, aniso });
}

export function createBrickTexture(aniso = 8) {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  const random = rng(386);
  ctx.fillStyle = "#8f7b6b";
  ctx.fillRect(0, 0, S, S);
  const rows = 14;
  const cols = 6;
  const bh = S / rows;
  const bw = S / cols;
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? bw / 2 : 0;
    for (let k = -1; k <= cols; k++) {
      const shade = rr(random, 120, 162);
      ctx.fillStyle = `rgb(${shade + 26},${shade - 14},${shade - 34})`;
      ctx.fillRect(k * bw + off + 2, r * bh + 2, bw - 4, bh - 4);
    }
  }
  speckle(ctx, S, S, 600, ["rgba(50,35,28,0.2)", "rgba(220,190,160,0.15)"], random, 0.7, 2);
  return asTexture(c, { wrap: true, aniso });
}

/* ---------- canvas, flags, emblems ---------- */

function drawEmblem(ctx, cx, cy, r, accent, field, trim = "#e8dcc2") {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = field;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = trim;
  ctx.lineWidth = r * 0.1;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = accent;
  ctx.lineWidth = r * 0.07;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.7, 0, Math.PI * 2);
  ctx.stroke();
  // little house + roof + wings
  ctx.fillStyle = trim;
  ctx.beginPath();
  ctx.moveTo(-r * 0.34, r * 0.02);
  ctx.lineTo(0, -r * 0.3);
  ctx.lineTo(r * 0.34, r * 0.02);
  ctx.lineTo(r * 0.25, r * 0.02);
  ctx.lineTo(r * 0.25, r * 0.32);
  ctx.lineTo(-r * 0.25, r * 0.32);
  ctx.lineTo(-r * 0.25, r * 0.02);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = field;
  ctx.fillRect(-r * 0.07, r * 0.12, r * 0.14, r * 0.2);
  ctx.strokeStyle = accent;
  ctx.lineWidth = r * 0.06;
  ctx.beginPath();
  ctx.moveTo(-r * 0.42, -r * 0.02);
  ctx.quadraticCurveTo(-r * 0.66, -r * 0.16, -r * 0.72, -r * 0.36);
  ctx.moveTo(r * 0.42, -r * 0.02);
  ctx.quadraticCurveTo(r * 0.66, -r * 0.16, r * 0.72, -r * 0.36);
  ctx.stroke();
  ctx.restore();
}

/**
 * Envelope skin. U wraps around the hull (vertical seams), V runs nose to tail
 * (rings and a livery stripe show up as bands around the hull).
 */
export function createEnvelopeTexture(look, seed = 5, aniso = 8) {
  const W = 1024;
  const H = 512;
  const c = makeCanvas(W, H);
  const b = makeCanvas(W, H);
  const ctx = c.getContext("2d");
  const bctx = b.getContext("2d");
  const random = rng(seed * 71 + 3);
  const { base, panel, stripe, trim, seam } = look.envelope;

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);
  bctx.fillStyle = "#b8b8b8";
  bctx.fillRect(0, 0, W, H);

  // panel columns: 16 around the hull, 9 along the length
  const cols = 16;
  const rows = 9;
  const cw = W / cols;
  const rh = H / rows;
  for (let ax = 0; ax < cols; ax++) {
    for (let ay = 0; ay < rows; ay++) {
      const n = random();
      const col = new THREE.Color(panel).lerp(new THREE.Color(base), n * 0.8);
      const v = rr(random, -0.045, 0.045);
      col.offsetHSL(rr(random, -0.01, 0.01), rr(random, -0.04, 0.03), v);
      ctx.fillStyle = `#${col.getHexString()}`;
      ctx.fillRect(ax * cw, ay * rh, cw + 1, rh + 1);
      const bv = Math.floor(rr(random, 165, 205));
      bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
      bctx.fillRect(ax * cw, ay * rh, cw + 1, rh + 1);
    }
  }

  // livery stripe running around the hull
  const stripeY = H * 0.56;
  const stripeH = H * 0.085;
  const sg = ctx.createLinearGradient(0, stripeY, 0, stripeY + stripeH);
  sg.addColorStop(0, shadeHex(stripe, -22));
  sg.addColorStop(0.35, stripe);
  sg.addColorStop(1, shadeHex(stripe, -34));
  ctx.fillStyle = sg;
  ctx.fillRect(0, stripeY, W, stripeH);
  ctx.fillStyle = "rgba(236,224,202,0.55)";
  ctx.fillRect(0, stripeY - 7, W, 4);
  ctx.fillRect(0, stripeY + stripeH + 3, W, 4);
  bctx.fillStyle = "#d4d4d4";
  bctx.fillRect(0, stripeY, W, stripeH);

  // nose and tail bands
  ctx.fillStyle = shadeHex(trim, -18);
  ctx.fillRect(0, 0, W, H * 0.04);
  ctx.fillRect(0, H * 0.96, W, H * 0.04);
  ctx.fillStyle = "rgba(60,45,34,0.28)";
  ctx.fillRect(0, H * 0.04, W, 3);

  // seams: vertical (longitudinal) and horizontal ring ribs
  for (let ax = 0; ax <= cols; ax++) {
    const x = Math.round(ax * cw) + 0.5;
    ctx.strokeStyle = "rgba(48,36,28,0.58)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
    ctx.strokeStyle = "rgba(242,230,208,0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 2.2, 0);
    ctx.lineTo(x + 2.2, H);
    ctx.stroke();
    bctx.strokeStyle = "#3e3e3e";
    bctx.lineWidth = 3;
    bctx.beginPath();
    bctx.moveTo(x, 0);
    bctx.lineTo(x, H);
    bctx.stroke();
    // stitching ticks
    ctx.fillStyle = "rgba(42,31,24,0.42)";
    for (let y = 6; y < H; y += 11) {
      ctx.fillRect(x + 4, y, 5, 1.5);
    }
  }
  for (let ay = 0; ay <= rows; ay++) {
    const y = Math.round(ay * rh) + 0.5;
    ctx.strokeStyle = "rgba(48,36,28,0.45)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
    bctx.strokeStyle = "#4a4a4a";
    bctx.lineWidth = 2.5;
    bctx.beginPath();
    bctx.moveTo(0, y);
    bctx.lineTo(W, y);
    bctx.stroke();
  }

  // scars, soot, weather streaks
  for (let i = 0; i < 120; i++) {
    const x = random() * W;
    const y = random() * H;
    blotch(ctx, x, y, rr(random, 14, 70), random() > 0.42 ? "#3c3029" : shadeHex(seam, 35), rr(random, 0.08, 0.22));
  }
  for (let i = 0; i < 46; i++) {
    const x = random() * W;
    const w = rr(random, 2, 14);
    const g = ctx.createLinearGradient(0, random() * H * 0.5, 0, H);
    g.addColorStop(0, "rgba(56,42,32,0.2)");
    g.addColorStop(1, "rgba(56,42,32,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, w, H);
  }

  // stitched canvas patches
  for (let i = 0; i < 7; i++) {
    const px = rr(random, 40, W - 140);
    const py = rr(random, 30, H - 100);
    const pw = rr(random, 48, 96);
    const ph = rr(random, 30, 60);
    ctx.save();
    ctx.translate(px + pw / 2, py + ph / 2);
    ctx.rotate(rr(random, -0.06, 0.06));
    ctx.fillStyle = shadeHex(panel, rr(random, -22, 14));
    ctx.globalAlpha = 0.86;
    ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
    ctx.globalAlpha = 0.8;
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = "rgba(45,33,25,0.7)";
    ctx.lineWidth = 1.6;
    ctx.strokeRect(-pw / 2 + 3, -ph / 2 + 3, pw - 6, ph - 6);
    ctx.restore();
    bctx.fillStyle = "#a2a2a2";
    bctx.fillRect(px, py, pw, ph);
  }

  // emblems on both flanks
  drawEmblem(ctx, W * 0.25, H * 0.27, 58, look.accent, look.flagField, "#e8dcc2");
  drawEmblem(ctx, W * 0.75, H * 0.27, 58, look.accent, look.flagField, "#e8dcc2");

  // fleet number
  ctx.save();
  ctx.fillStyle = "rgba(42,31,25,0.66)";
  ctx.font = "900 74px Georgia, serif";
  ctx.textAlign = "center";
  ctx.fillText(seed === 5 ? "HL-7" : String(seed), W * 0.52, H * 0.26);
  ctx.restore();

  // fine weave and grit
  speckle(ctx, W, H, 5000, ["rgba(40,30,24,0.12)", "rgba(245,232,210,0.12)", "rgba(80,60,46,0.1)"], random, 0.6, 2.2);
  speckle(bctx, W, H, 2400, ["rgba(60,60,60,0.25)", "rgba(220,220,220,0.2)"], random, 0.7, 2.4);

  const map = asTexture(c, { aniso });
  const bump = asTexture(b, { srgb: false, aniso });
  return { map, bump };
}

export function createFlagTexture(accent = "#d9a05b", field = "#3a4644", emblem = true, seed = 1, aniso = 8) {
  const W = 256;
  const H = 160;
  const c = makeCanvas(W, H);
  const ctx = c.getContext("2d");
  const random = rng(seed * 17 + 5);
  ctx.fillStyle = field;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = accent;
  ctx.fillRect(0, H * 0.36, W, H * 0.28);
  ctx.fillStyle = "rgba(239,230,212,0.82)";
  ctx.fillRect(0, H * 0.66, W, 4);
  // cloth folds
  for (let i = 0; i < 12; i++) {
    const x = (i / 12) * W + rr(random, -8, 8);
    const g = ctx.createLinearGradient(x, 0, x + 18, 0);
    g.addColorStop(0, "rgba(20,18,16,0.16)");
    g.addColorStop(0.5, "rgba(255,245,225,0.08)");
    g.addColorStop(1, "rgba(20,18,16,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 20, H);
  }
  if (emblem) drawEmblem(ctx, W * 0.5, H * 0.5, 44, accent, field, "#e8e0cc");
  // weathered edge
  for (let i = 0; i < 18; i++) {
    blotch(ctx, random() * W, random() * H, rr(random, 10, 34), "#2c2520", rr(random, 0.08, 0.2));
  }
  return asTexture(c, { aniso });
}

export function shadeHex(hex, amt) {
  const col = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  col.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l + amt / 255)));
  return `#${col.getHexString()}`;
}

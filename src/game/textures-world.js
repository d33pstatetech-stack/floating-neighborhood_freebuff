import * as THREE from "three";
import { rng, rr } from "./textures.js";

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function asTexture(canvas, { srgb = true, aniso = 8, wrap = false } = {}) {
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

function softBlob(ctx, x, y, r, color, stop = 0.55, alpha = 1) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(stop, color);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

/* Layout constants shared with the 3D house scatter in world.js */
export const GROUND = {
  size: 520,
  centerZ: -90,
  gridCenter: { x: 0, z: -25 },
  angle: 0.235,
  cellX: 7.4,
  cellZ: 8.6,
  blockX: 22.2,
  blockZ: 25.8,
  blocks: 12,
  warZones: [
    { x: 23, z: -28, r: 16 },
    { x: -28, z: 12, r: 13.5 },
    { x: 5, z: 25, r: 10.5 },
    { x: -45, z: -55, r: 17 },
    { x: 56, z: 16, r: 18 },
    { x: -8, z: -82, r: 21 },
    { x: 42, z: -78, r: 15 },
  ],
};

export function groundLocalToWorld(lx, lz) {
  const { x: cx, z: cz } = GROUND.gridCenter;
  const c = Math.cos(GROUND.angle);
  const s = Math.sin(GROUND.angle);
  return { x: cx + lx * c - lz * s, z: cz + lx * s + lz * c };
}

export function groundWorldToLocal(wx, wz) {
  const { x: cx, z: cz } = GROUND.gridCenter;
  const c = Math.cos(GROUND.angle);
  const s = Math.sin(GROUND.angle);
  const dx = wx - cx;
  const dz = wz - cz;
  return { x: dx * c + dz * s, z: -dx * s + dz * c };
}

export function warZoneFactor(x, z) {
  let f = 0;
  for (const w of GROUND.warZones) {
    const dx = x - w.x;
    const dz = z - w.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    f = Math.max(f, 1 - d / w.r);
  }
  return f;
}

export function createGroundTexture(aniso = 8) {
  const S = 2048;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  const random = rng(8128);
  const sc = S / GROUND.size;
  const toPx = (wx, wz) => [(wx + GROUND.size / 2) * sc, (wz + GROUND.size / 2 - GROUND.centerZ) * sc];

  // base earth
  ctx.fillStyle = "#66634f";
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 70; i++) {
    softBlob(ctx, random() * S, random() * S, rr(random, 60, 240), random() > 0.5 ? "#757258" : "#5a5847", 0.6, rr(random, 0.25, 0.5));
  }

  // rotated residential grid, drawn in local world units
  const c0 = Math.cos(GROUND.angle) * sc;
  const s0 = Math.sin(GROUND.angle) * sc;
  const [gx, gy] = toPx(GROUND.gridCenter.x, GROUND.gridCenter.z);
  ctx.save();
  ctx.setTransform(c0, s0, -s0, c0, gx, gy);

  const N = GROUND.blocks;
  const ext = (N + 1) * GROUND.blockX;
  const extZ = (N + 1) * GROUND.blockZ;
  ctx.fillStyle = "#565550";
  ctx.fillRect(-ext, -extZ, ext * 2, ext * 2);

  const lotCols = ["#6e7658", "#7b7b5e", "#646d54", "#847a5f", "#5f6b58", "#8a8168", "#72705a", "#6b6b52"];
  const roofCols = ["#6a5850", "#584c47", "#7a5a45", "#4a4a46", "#75604e", "#5b5047", "#8a6d55"];
  const fieldCols = ["#837c5e", "#766e54", "#8b8264", "#6d7358"];

  for (let bx = -N; bx <= N; bx++) {
    for (let bz = -N; bz <= N; bz++) {
      const ox = bx * GROUND.blockX + 1.15;
      const oz = bz * GROUND.blockZ + 1.15;
      const bw = GROUND.blockX - 2.3;
      const bd = GROUND.blockZ - 2.3;
      const cwx = groundLocalToWorld(ox + bw / 2, oz + bd / 2);
      if (Math.abs(cwx.x) > 290 || Math.abs(cwx.z + 80) > 300) continue;
      const wf = warZoneFactor(cwx.x, cwx.z);
      const distC = Math.hypot(cwx.x, cwx.z);
      const isField = distC > 118 && random() < 0.3;

      if (isField) {
        const fc = fieldCols[Math.floor(random() * fieldCols.length)];
        ctx.fillStyle = fc;
        ctx.fillRect(ox, oz, bw, bd);
        ctx.strokeStyle = "rgba(46,48,36,0.28)";
        ctx.lineWidth = 0.36;
        const horiz = random() > 0.5;
        const step = rr(random, 1.4, 2.2);
        ctx.beginPath();
        if (horiz) {
          for (let y = oz + 1; y < oz + bd; y += step) {
            ctx.moveTo(ox + 0.4, y);
            ctx.lineTo(ox + bw - 0.4, y);
          }
        } else {
          for (let x = ox + 1; x < ox + bw; x += step) {
            ctx.moveTo(x, oz + 0.4);
            ctx.lineTo(x, oz + bd - 0.4);
          }
        }
        ctx.stroke();
        // hedge borders
        ctx.fillStyle = "rgba(54,67,46,0.65)";
        ctx.fillRect(ox, oz, bw, 0.22);
        ctx.fillRect(ox, oz + bd - 0.22, bw, 0.22);
        continue;
      }

      // 3 x 3 lots
      for (let lx = 0; lx < 3; lx++) {
        for (let lz = 0; lz < 3; lz++) {
          const px = ox + lx * GROUND.cellX;
          const pz = oz + lz * GROUND.cellZ;
          const lc = lotCols[Math.floor(random() * lotCols.length)];
          ctx.fillStyle = lc;
          ctx.fillRect(px + 0.12, pz + 0.12, GROUND.cellX - 0.24, GROUND.cellZ - 0.24);

          // lawn border / driveway slip
          ctx.fillStyle = "rgba(50,46,36,0.22)";
          ctx.fillRect(px + 0.12, pz + GROUND.cellZ - 0.56, GROUND.cellX * rr(random, 0.2, 0.36), 0.44);

          // houses as small roof footprints (mostly worn, some blown out)
          const lcx = px + GROUND.cellX * rr(random, 0.42, 0.62);
          const lcz = pz + GROUND.cellZ * rr(random, 0.44, 0.62);
          const lw = groundLocalToWorld(lcx, lcz);
          const lwf = warZoneFactor(lw.x, lw.z);
          const roofChance = 0.8 - lwf * 0.62;
          if (random() < roofChance) {
            const rcol = roofCols[Math.floor(random() * roofCols.length)];
            const hw = rr(random, 1.3, 1.9);
            const hd = rr(random, 1.05, 1.5);
            ctx.save();
            ctx.translate(lcx, lcz);
            ctx.rotate(rr(random, -0.1, 0.1));
            ctx.fillStyle = "rgba(20,18,14,0.35)";
            ctx.fillRect(-hw / 2 + 0.28, -hd / 2 + 0.3, hw, hd);
            ctx.fillStyle = rcol;
            ctx.fillRect(-hw / 2, -hd / 2, hw, hd);
            ctx.fillStyle = "rgba(245,232,210,0.18)";
            ctx.fillRect(-hw / 2, -hd / 2, hw, hd * 0.42);
            ctx.fillStyle = "rgba(20,16,12,0.35)";
            ctx.fillRect(-0.12, -hd / 2, 0.24, hd);
            ctx.restore();
          } else if (random() < 0.55) {
            // rubble patch
            softBlob(ctx, lcx, lcz, rr(random, 1.5, 2.6), "#3a352f", 0.5, 0.55);
          }
          // trees / hedges
          if (random() < 0.42) {
            ctx.fillStyle = random() > 0.5 ? "rgba(63,80,50,0.82)" : "rgba(86,97,62,0.8)";
            const tr = rr(random, 0.7, 1.25);
            ctx.beginPath();
            ctx.arc(px + rr(random, 0.6, GROUND.cellX - 0.6), pz + rr(random, 0.6, GROUND.cellZ - 0.6), tr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      if (wf > 0.15) {
        ctx.fillStyle = `rgba(35,30,26,${Math.min(0.55, wf * 0.5)})`;
        ctx.fillRect(ox, oz, bw, bd);
      }
    }
  }

  // lane markings on the local streets
  ctx.strokeStyle = "rgba(196,176,130,0.4)";
  ctx.lineWidth = 0.16;
  ctx.setLineDash([1.5, 1.8]);
  for (let i = -N; i <= N; i++) {
    const p = i * GROUND.blockX;
    ctx.beginPath();
    ctx.moveTo(p + GROUND.blockX / 2, -extZ);
    ctx.lineTo(p + GROUND.blockX / 2, extZ);
    ctx.stroke();
    const q = i * GROUND.blockZ;
    ctx.beginPath();
    ctx.moveTo(-ext, q + GROUND.blockZ / 2);
    ctx.lineTo(ext, q + GROUND.blockZ / 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();

  // war scars: scorched earth, craters, standing embers
  for (const w of GROUND.warZones) {
    const [wx, wy] = toPx(w.x, w.z);
    const wr = w.r * sc;
    const g = ctx.createRadialGradient(wx, wy, 0, wx, wy, wr);
    g.addColorStop(0, "rgba(28,24,21,0.92)");
    g.addColorStop(0.45, "rgba(48,39,32,0.7)");
    g.addColorStop(0.8, "rgba(72,56,43,0.34)");
    g.addColorStop(1, "rgba(72,56,43,0)");
    ctx.fillStyle = g;
    ctx.fillRect(wx - wr, wy - wr, wr * 2, wr * 2);
    for (let i = 0; i < 9; i++) {
      const a = random() * Math.PI * 2;
      const d = random() * w.r * 0.72;
      softBlob(ctx, wx + Math.cos(a) * d * sc, wy + Math.sin(a) * d * sc, rr(random, 6, 20) * sc * 0.3, "#1c1916", 0.5, rr(random, 0.4, 0.75));
    }
    for (let i = 0; i < 26; i++) {
      const a = random() * Math.PI * 2;
      const d = random() * w.r * 0.55;
      softBlob(ctx, wx + Math.cos(a) * d * sc, wy + Math.sin(a) * d * sc, rr(random, 1.5, 4) * sc, "#ff9a4b", 0.25, rr(random, 0.35, 0.75));
    }
  }
  // random craters across the outskirts
  for (let i = 0; i < 46; i++) {
    const [px, py] = toPx(rr(random, -250, 250), rr(random, -340, 155));
    const r = rr(random, 3, 10) * sc * 0.5;
    ctx.fillStyle = "rgba(30,26,22,0.6)";
    ctx.beginPath();
    ctx.ellipse(px, py, r, r * 0.72, random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(122,100,76,0.38)";
    ctx.lineWidth = Math.max(1, r * 0.16);
    ctx.stroke();
  }

  // the old highway, cutting across the suburb
  const hwy = [
    [-280, 62],
    [-170, 30],
    [-60, 2],
    [40, -18],
    [150, -4],
    [280, -64],
  ];
  const drawPath = (pts, width, style) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = width * sc;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    pts.forEach(([x, z], i) => {
      const [px, py] = toPx(x, z);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  };
  drawPath(hwy, 9.6, "rgba(40,35,28,0.55)");
  drawPath(hwy, 7.6, "#56534d");
  drawPath(hwy, 0.5, "rgba(205,184,136,0.5)");
  drawPath(hwy.map(([x, z]) => [x, z - 0.75]), 0.22, "rgba(205,184,136,0.34)");
  drawPath(hwy.map(([x, z]) => [x, z + 0.75]), 0.22, "rgba(205,184,136,0.34)");
  // broken overpass sections
  for (let i = 0; i < 4; i++) {
    const [px, py] = toPx(rr(random, -90, 120), rr(random, -40, 30));
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rr(random, -0.5, 0.5));
    ctx.fillStyle = "rgba(34,30,26,0.72)";
    ctx.fillRect(-38, -11, 76, 22);
    ctx.restore();
  }

  // haze of fine grit to tie the map together
  for (let i = 0; i < 3200; i++) {
    ctx.fillStyle = random() > 0.5 ? "rgba(228,214,186,0.1)" : "rgba(24,21,18,0.14)";
    ctx.fillRect(random() * S, random() * S, rr(random, 1, 3.4), rr(random, 1, 3.4));
  }
  // gentle smoke-dirty edges
  const eg = ctx.createRadialGradient(S / 2, S / 2, S * 0.3, S / 2, S / 2, S * 0.72);
  eg.addColorStop(0, "rgba(30,25,22,0)");
  eg.addColorStop(1, "rgba(30,25,22,0.42)");
  ctx.fillStyle = eg;
  ctx.fillRect(0, 0, S, S);

  return asTexture(c, { aniso });
}

/* ---------- sprite / particle textures ---------- */

export function createCloudTexture(seed = 1) {
  const W = 512;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext("2d");
  const random = rng(seed * 107 + 9);
  // big cumulus puffs
  const puffs = 38;
  for (let i = 0; i < puffs; i++) {
    const t = random();
    const x = W * (0.1 + 0.8 * t);
    const env = Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.02) / 0.96)));
    const y = H * (0.62 - env * rr(random, 0.12, 0.38));
    const r = rr(random, 26, 66) * (0.55 + env * 0.6);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(255,252,244,0.7)");
    g.addColorStop(0.42, "rgba(250,244,232,0.42)");
    g.addColorStop(0.78, "rgba(224,220,214,0.12)");
    g.addColorStop(1, "rgba(210,210,210,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // flatter base band
  for (let i = 0; i < 18; i++) {
    const x = W * (0.12 + 0.76 * random());
    const y = H * rr(random, 0.64, 0.78);
    const r = rr(random, 40, 90);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(210,208,204,0.26)");
    g.addColorStop(1, "rgba(200,200,200,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r * 0.6, r * 2, r * 1.2);
  }
  const t = asTexture(c);
  t.needsUpdate = true;
  return t;
}

export function createSmokeTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  const random = rng(771);
  for (let i = 0; i < 16; i++) {
    const x = S * (0.5 + (random() - 0.5) * 0.34);
    const y = S * (0.5 + (random() - 0.5) * 0.34);
    const r = rr(random, 22, 40);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, "rgba(255,255,255,0.34)");
    g.addColorStop(0.55, "rgba(255,255,255,0.16)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return asTexture(c, { aniso: 1 });
}

export function createGlowTexture() {
  const S = 64;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.8)");
  g.addColorStop(0.55, "rgba(255,255,255,0.25)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return asTexture(c, { aniso: 1 });
}

export function createFlakTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "rgba(0,0,0,0)";
  ctx.fillRect(0, 0, S, S);
  // puffy dark flak burst with a hot core
  softBlob(ctx, S / 2, S / 2, S * 0.48, "rgba(56,48,42,0.55)", 0.4, 1);
  softBlob(ctx, S / 2, S / 2, S * 0.24, "rgba(255,170,86,0.8)", 0.3, 1);
  return asTexture(c, { aniso: 1 });
}

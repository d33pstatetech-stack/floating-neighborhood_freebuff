import * as THREE from "three";

const _c = new THREE.Color();
const _v = new THREE.Vector3();

class ParticlePool {
  constructor(scene, max, texture, blending, renderOrder) {
    this.max = max;
    this.cursor = 0;
    this.scene = scene;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.gravity = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.growth = new Float32Array(max);
    this.alpha0 = new Float32Array(max);
    this.fadeIn = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("pcolor", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("size", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("alpha", new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: texture },
        uHeight: { value: 800 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 pcolor;
        attribute float size;
        attribute float alpha;
        uniform float uHeight;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = pcolor;
          vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(size * projectionMatrix[1][1] * uHeight * 0.5 / max(0.15, -mv.z), 1.0, 640.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = renderOrder;
    scene.add(this.points);
  }

  emit(o) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = o.x;
    this.pos[i3 + 1] = o.y;
    this.pos[i3 + 2] = o.z;
    _c.set(o.color);
    this.col[i3] = _c.r;
    this.col[i3 + 1] = _c.g;
    this.col[i3 + 2] = _c.b;
    this.vel[i3] = o.vx || 0;
    this.vel[i3 + 1] = o.vy || 0;
    this.vel[i3 + 2] = o.vz || 0;
    this.life[i] = o.life || 0.6;
    this.maxLife[i] = this.life[i];
    this.gravity[i] = o.gravity || 0;
    this.drag[i] = o.drag || 0;
    this.size0[i] = o.size || 0.4;
    this.growth[i] = o.growth || 0;
    this.alpha0[i] = o.alpha ?? 0.6;
    this.fadeIn[i] = o.fadeIn ?? 0.12;
    this.alpha[i] = 0;
    this.size[i] = o.size || 0.4;
  }

  update(dt, heightPx) {
    this.material.uniforms.uHeight.value = heightPx;
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      any = true;
      this.life[i] -= dt;
      const i3 = i * 3;
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const k = this.life[i] / this.maxLife[i];
      const d = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= d;
      this.vel[i3 + 1] = this.vel[i3 + 1] * d + this.gravity[i] * dt;
      this.vel[i3 + 2] *= d;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const t = 1 - k;
      const fadeIn = this.fadeIn[i] > 0 ? Math.min(1, t / this.fadeIn[i]) : 1;
      const fadeOut = Math.min(1, k / 0.32);
      this.alpha[i] = this.alpha0[i] * fadeIn * fadeOut;
      this.size[i] = this.size0[i] + this.growth[i] * t;
    }
    if (any || this._wasActive) {
      const geo = this.points.geometry;
      geo.attributes.position.needsUpdate = true;
      geo.attributes.pcolor.needsUpdate = true;
      geo.attributes.size.needsUpdate = true;
      geo.attributes.alpha.needsUpdate = true;
    }
    this._wasActive = any;
  }
}

const SHELL_COLORS = {
  player: 0xffd18a,
  enemy: 0xff6b47,
  ground: 0xff934b,
  bomb: 0xffbf72,
  fire: 0xff7a3c,
};

export class Effects {
  constructor(scene, { smokeTex, glowTex }) {
    this.scene = scene;
    this.smokePool = new ParticlePool(scene, 520, smokeTex, THREE.NormalBlending, 16);
    this.glowPool = new ParticlePool(scene, 620, glowTex, THREE.AdditiveBlending, 17);
    this.shells = [];
    this.pellets = [];
    this.tracers = [];
    this.rings = [];
    this.shellGeo = new THREE.SphereGeometry(0.15, 8, 6);
    this.pelletMat = new THREE.MeshBasicMaterial({ color: 0xffcf78 });
    this.shellMats = {};
    for (const [k, col] of Object.entries(SHELL_COLORS)) {
      this.shellMats[k] = new THREE.MeshBasicMaterial({ color: col });
    }
    this.ringGeo = new THREE.RingGeometry(0.72, 0.8, 40);
    this.sphereGeo = new THREE.SphereGeometry(1, 6, 4);
    this.debrisMats = {
      rock: new THREE.MeshStandardMaterial({ color: 0x6e5140, roughness: 1, flatShading: true }),
      wood: new THREE.MeshStandardMaterial({ color: 0x5a4332, roughness: 0.95 }),
      iron: new THREE.MeshStandardMaterial({ color: 0x2e2a28, roughness: 0.6, metalness: 0.5 }),
    };
    this.debris = [];
    this.fireCb = null;
  }

  randomDir() {
    const a = Math.random() * Math.PI * 2;
    const z = Math.random() * 2 - 1;
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    return [r * Math.cos(a), z, r * Math.sin(a)];
  }

  smoke(x, y, z, o = {}) {
    const count = o.count ?? 1;
    for (let i = 0; i < count; i++) {
      const d = this.randomDir();
      const spread = o.spread ?? 0.15;
      const speed = o.speed ?? 0.6;
      const up = o.up ?? 0.65;
      const size = (o.size ?? 1.0) * (0.7 + Math.random() * 0.6);
      this.smokePool.emit({
        x: x + d[0] * spread * Math.random(),
        y: y + d[1] * spread * 0.6 * Math.random(),
        z: z + d[2] * spread * Math.random(),
        vx: d[0] * speed + (o.vx ?? 0),
        vy: Math.abs(d[1]) * speed * 0.4 + up * (0.6 + Math.random() * 0.6) + (o.vy ?? 0),
        vz: d[2] * speed + (o.vz ?? 0),
        color: o.color ?? 0x5c5751,
        size,
        growth: (o.growth ?? 1.8) * (0.7 + Math.random() * 0.6),
        life: (o.life ?? 1.5) * (0.7 + Math.random() * 0.6),
        alpha: (o.alpha ?? 0.32) * (0.75 + Math.random() * 0.4),
        gravity: o.gravity ?? -0.12,
        drag: o.drag ?? 0.7,
        fadeIn: 0.18,
      });
    }
  }

  glow(x, y, z, o = {}) {
    const count = o.count ?? 1;
    for (let i = 0; i < count; i++) {
      const d = this.randomDir();
      const speed = o.speed ?? 2;
      const spread = o.spread ?? 0.12;
      const life = (o.life ?? 0.5) * (0.65 + Math.random() * 0.65);
      this.glowPool.emit({
        x: x + d[0] * spread * Math.random(),
        y: y + d[1] * spread * Math.random(),
        z: z + d[2] * spread * Math.random(),
        vx: d[0] * speed * (0.4 + Math.random() * 0.8) + (o.vx ?? 0),
        vy: d[1] * speed * (0.4 + Math.random() * 0.8) + (o.vy ?? 0),
        vz: d[2] * speed * (0.4 + Math.random() * 0.8) + (o.vz ?? 0),
        color: Array.isArray(o.colors) ? o.colors[Math.floor(Math.random() * o.colors.length)] : (o.color ?? 0xffc36b),
        size: (o.size ?? 0.3) * (0.6 + Math.random() * 0.8),
        growth: o.growth ?? -0.15,
        life,
        alpha: o.alpha ?? 0.92,
        gravity: o.gravity ?? 0.6,
        drag: o.drag ?? 0.9,
        fadeIn: 0.02,
      });
    }
  }

  muzzle(pos, dir = null, kind = "player", scale = 1) {
    const color = kind === "enemy" ? 0xff744d : kind === "ground" ? 0xff9a52 : 0xffd58a;
    const colors = [color, 0xfff0c8, 0xffa24f];
    const dx = dir ? dir.x : 0;
    const dy = dir ? dir.y : 0;
    const dz = dir ? dir.z : 1;
    this.glow(pos.x, pos.y, pos.z, { count: 11, colors, size: 0.42 * scale, speed: 4.8 * scale, life: 0.34, spread: 0.3, vx: dx * 5, vy: dy * 5, vz: dz * 5, gravity: 0.3 });
    this.glow(pos.x, pos.y, pos.z, { count: 1, color: 0xffe6b8, size: 1.5 * scale, speed: 0.1, life: 0.18, alpha: 0.8, gravity: 0 });
    this.smoke(pos.x + dx * 0.4, pos.y + dy * 0.4, pos.z + dz * 0.4, { count: 5, color: 0x817a70, size: 0.85 * scale, speed: 1.4, life: 1.6, alpha: 0.3, spread: 0.3, vx: dx * 2.2, vy: dy * 2.2 + 0.35, vz: dz * 2.2, growth: 2.1 });
  }

  explosion(pos, { scale = 1, smoke = true, debris = true, colors = [0xffd485, 0xff9a47, 0xffedc4, 0xe86a3c] } = {}) {
    const p = pos;
    this.glow(p.x, p.y, p.z, { count: Math.round(22 * scale), colors, size: 0.6 * scale, speed: 7.5 * scale, life: 0.62, spread: 0.5 * scale, alpha: 0.95, gravity: 1.6, drag: 1.4 });
    this.glow(p.x, p.y, p.z, { count: 3, color: 0xfff2d4, size: 3.2 * scale, speed: 0.4, life: 0.24, spread: 0.2, alpha: 0.85, gravity: 0 });
    if (smoke) {
      this.smoke(p.x, p.y, p.z, { count: Math.round(12 * scale), color: 0x4d4742, size: 1.5 * scale, speed: 2.2 * scale, up: 1.1, life: 2.2, spread: 0.9 * scale, alpha: 0.42, growth: 2.9, gravity: -0.22 });
      this.smoke(p.x, p.y, p.z, { count: 5, color: 0x8a7e70, size: 1.1 * scale, speed: 1.2, up: 0.8, life: 1.6, spread: 0.5, alpha: 0.32, growth: 2.5 });
    }
    if (debris) this.spawnDebris(p, Math.round(9 * scale), 5.5 * scale, "rock");
    this.ring(p.x, p.y - 0.3, p.z, { from: 0.6 * scale, to: 3.8 * scale, life: 0.5, color: 0xffd18a, opacity: 0.55, horizontal: true });
  }

  spawnDebris(pos, count, speed, matKey = "rock", dirY = 0.7) {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.sphereGeo, this.debrisMats[matKey] || this.debrisMats.rock);
      const s = 0.1 + Math.random() * 0.24;
      m.scale.set(s * (0.7 + Math.random() * 0.8), s * (0.6 + Math.random() * 0.6), s * (0.7 + Math.random() * 0.8));
      m.position.copy(pos);
      m.castShadow = true;
      this.scene.add(m);
      const ang = Math.random() * Math.PI * 2;
      const sp = speed * (0.35 + Math.random() * 0.75);
      this.debris.push({
        mesh: m,
        vx: Math.cos(ang) * sp,
        vy: Math.random() * sp * dirY + 0.6,
        vz: Math.sin(ang) * sp,
        rx: (Math.random() - 0.5) * 9,
        ry: (Math.random() - 0.5) * 9,
        life: 2.4 + Math.random() * 1.8,
        baseY: pos.y,
      });
    }
  }

  groundChips(pos, count = 14) {
    this.spawnDebris(pos, count, 3.4, "rock", 0.35);
    this.spawnDebris(pos, Math.ceil(count * 0.35), 2.8, "wood", 0.4);
    this.smoke(pos.x, pos.y, pos.z, { count: 8, color: 0x8a7764, size: 1.3, speed: 1.8, up: 0.1, life: 1.8, alpha: 0.4, spread: 0.8, gravity: 0.8, growth: 2.4 });
  }

  ring(x, y, z, { from = 0.6, to = 3.5, life = 0.45, color = 0xffd18a, opacity = 0.6, horizontal = true } = {}) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.x = horizontal ? -Math.PI / 2 : 0;
    mesh.scale.setScalar(from);
    mesh.renderOrder = 18;
    this.scene.add(mesh);
    this.rings.push({ mesh, mat, life, maxLife: life, from, to, opacity });
  }

  spawnShell({ start, end, arc = 4, duration = 1.0, delay = 0, kind = "player", onArrive, trail = true, scale = 1 }) {
    const mesh = new THREE.Mesh(this.shellGeo, this.shellMats[kind] || this.shellMats.player);
    mesh.visible = false;
    mesh.scale.setScalar(scale);
    this.scene.add(mesh);
    this.shells.push({
      start: start.clone(),
      end: end.clone(),
      arc,
      dur: duration,
      delay,
      kind,
      t: 0,
      trail,
      onArrive,
      mesh,
      trailT: 0,
      smokeT: 0,
    });
  }

  tracer(start, end, color = 0xffd18a, duration = 0.26) {
    this.tracers.push({ start: start.clone(), end: end.clone(), color, dur: duration, t: 0, emitT: 0 });
    this.glow(end.x, end.y, end.z, { count: 4, colors: [color, 0xfff0cc, 0xff9c50], size: 0.32, speed: 2.4, life: 0.36, alpha: 0.9, gravity: 0.8 });
  }

  // Grapeshot ball: a glowing gold head with a bright wake and smoke, so the shot reads in the close deck camera.
  pellet(start, end, { arc = 0.5, duration = 0.28, delay = 0, size = 1.35, onArrive = null } = {}) {
    const mesh = new THREE.Mesh(this.shellGeo, this.pelletMat);
    mesh.visible = false;
    mesh.scale.setScalar(size);
    this.scene.add(mesh);
    this.pellets.push({ start: start.clone(), end: end.clone(), arc, dur: duration, delay, t: 0, mesh, size, onArrive, glowT: 0, smokeT: 0 });
  }

  clearPellets() {
    for (const p of this.pellets) this.scene.remove(p.mesh);
    this.pellets.length = 0;
  }

  clearShells() {
    for (const s of this.shells) {
      this.scene.remove(s.mesh);
    }
    this.shells.length = 0;
    this.clearPellets();
    for (const t of this.tracers) t.t = 1;
    this.tracers.length = 0;
  }

  cleanupDebris() {
    for (const d of this.debris) this.scene.remove(d.mesh);
    this.debris.length = 0;
  }

  update(dt, elapsed, heightPx) {
    this.smokePool.update(dt, heightPx);
    this.glowPool.update(dt, heightPx);

    // shells — queue arrival callbacks so a callback can safely clear or spawn shells
    const arrived = [];
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      if (s.delay > 0) {
        s.delay -= dt;
        continue;
      }
      s.mesh.visible = true;
      s.t += dt / s.dur;
      const k = Math.min(1, s.t);
      _v.copy(s.start).lerp(s.end, k);
      _v.y += Math.sin(Math.PI * k) * s.arc;
      s.mesh.position.copy(_v);
      if (s.trail) {
        s.trailT -= dt;
        if (s.trailT <= 0) {
          s.trailT = 0.028;
          const col = SHELL_COLORS[s.kind] || SHELL_COLORS.player;
          this.glowPool.emit({ x: _v.x, y: _v.y, z: _v.z, vx: (Math.random() - 0.5) * 0.4, vy: (Math.random() - 0.5) * 0.4, vz: (Math.random() - 0.5) * 0.4, color: col, size: 0.36, growth: -0.18, life: 0.26, alpha: 0.9, fadeIn: 0.02, drag: 1 });
        }
        s.smokeT -= dt;
        if (s.smokeT <= 0) {
          s.smokeT = 0.075;
          this.smokePool.emit({ x: _v.x, y: _v.y, z: _v.z, vx: (Math.random() - 0.5) * 0.3, vy: 0.25, vz: (Math.random() - 0.5) * 0.3, color: 0x8a8378, size: 0.55, growth: 1.7, life: 1.15, alpha: 0.22, fadeIn: 0.15, drag: 0.5, gravity: -0.05 });
        }
      }
      if (s.t >= 1) {
        this.scene.remove(s.mesh);
        this.shells.splice(i, 1);
        if (s.onArrive) arrived.push([s.onArrive, s.end]);
      }
    }
    for (const [onArrive, end] of arrived) onArrive(end);

    // grapeshot pellets
    const pelletHits = [];
    for (let i = this.pellets.length - 1; i >= 0; i--) {
      const p = this.pellets[i];
      if (p.delay > 0) {
        p.delay -= dt;
        continue;
      }
      p.mesh.visible = true;
      p.t += dt / p.dur;
      const k = Math.min(1, p.t);
      _v.copy(p.start).lerp(p.end, k);
      _v.y += Math.sin(Math.PI * k) * p.arc;
      p.mesh.position.copy(_v);
      // a warm halo on the head itself, so each ball reads as a hot streak and not a dot
      this.glowPool.emit({
        x: _v.x,
        y: _v.y,
        z: _v.z,
        vx: 0,
        vy: 0,
        vz: 0,
        color: 0xffd39a,
        size: 0.56 * p.size,
        growth: -0.16,
        life: 0.07,
        alpha: 0.42,
        fadeIn: 0.02,
        drag: 0,
      });
      p.glowT -= dt;
      while (p.glowT <= 0) {
        p.glowT += 0.014;
        this.glowPool.emit({
          x: _v.x + (Math.random() - 0.5) * 0.05,
          y: _v.y + (Math.random() - 0.5) * 0.05,
          z: _v.z + (Math.random() - 0.5) * 0.05,
          vx: 0,
          vy: 0,
          vz: 0,
          color: Math.random() < 0.7 ? 0xffb24d : 0xfff0c8,
          size: 0.44 * p.size,
          growth: -0.14,
          life: 0.19,
          alpha: 0.62,
          fadeIn: 0.02,
          drag: 0,
        });
      }
      p.smokeT -= dt;
      if (p.smokeT <= 0) {
        p.smokeT = 0.045;
        this.smokePool.emit({
          x: _v.x,
          y: _v.y,
          z: _v.z,
          vx: (Math.random() - 0.5) * 0.3,
          vy: 0.15 + Math.random() * 0.2,
          vz: (Math.random() - 0.5) * 0.3,
          color: 0xa89d8d,
          size: 0.62 * p.size,
          growth: 2.0,
          life: 0.9,
          alpha: 0.36,
          fadeIn: 0.12,
          drag: 0.5,
          gravity: -0.05,
        });
      }
      if (p.t >= 1) {
        this.scene.remove(p.mesh);
        this.pellets.splice(i, 1);
        if (p.onArrive) pelletHits.push([p.onArrive, p.end]);
      }
    }
    for (const [cb, end] of pelletHits) cb(end);

    // tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.t += dt / tr.dur;
      tr.emitT -= dt;
      while (tr.emitT <= 0 && tr.t < 1.05) {
        tr.emitT += 0.026;
        const k = Math.min(1, Math.max(0, tr.t - 0.22 + tr.emitT));
        _v.copy(tr.start).lerp(tr.end, Math.min(1, k));
        _v.x += (Math.random() - 0.5) * 0.12;
        _v.y += (Math.random() - 0.5) * 0.12;
        _v.z += (Math.random() - 0.5) * 0.12;
        this.glowPool.emit({ x: _v.x, y: _v.y, z: _v.z, vx: 0, vy: 0, vz: 0, color: tr.color, size: 0.28, growth: -0.12, life: 0.28, alpha: 0.85, fadeIn: 0.02, drag: 0 });
      }
      if (tr.t >= 1.15) this.tracers.splice(i, 1);
    }

    // shock rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      const k = 1 - Math.max(0, r.life) / r.maxLife;
      const ease = 1 - Math.pow(1 - k, 2.2);
      r.mesh.scale.setScalar(r.from + (r.to - r.from) * ease);
      r.mat.opacity = r.opacity * (1 - k);
      if (r.life <= 0) {
        this.scene.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
      }
    }

    // debris chunks
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      d.vy -= 9.2 * dt;
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      d.mesh.rotation.x += d.rx * dt;
      d.mesh.rotation.y += d.ry * dt;
      if (d.mesh.position.y < 0.4) {
        d.vy = Math.abs(d.vy) * 0.3;
        d.vx *= 0.55;
        d.vz *= 0.55;
        d.mesh.position.y = 0.4;
      }
      if (d.life <= 0) {
        this.scene.remove(d.mesh);
        this.debris.splice(i, 1);
      }
    }
  }
}

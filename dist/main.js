// src/types.ts
function sign(x) {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}
function clamp(v, mn, mx) {
  return Math.max(mn, Math.min(mx, v));
}
function mul(v, c) {
  return { x: v.x * c, y: v.y * c };
}
function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y };
}
function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}
function vec2Normalized(v) {
  const len = Math.sqrt(v.x * v.x + v.y * v.y);
  return len === 0 ? { x: 0, y: 0 } : { x: v.x / len, y: v.y / len };
}
function vec2Dist(a, b) {
  return Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
}
function rect(p, w, h) {
  return { x: p.x, y: p.y, w, h };
}
function rectContains(r, p) {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}
function rectIntersects(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
function rectTranslated(r, dx, dy) {
  return { x: r.x + dx, y: r.y + dy, w: r.w, h: r.h };
}

// src/liquid.ts
class Liquid {
  cols;
  mass;
  flowX;
  flowY;
  wet;
  right;
  down;
  pressure;
  budget;
  downhill;
  count = 0;
  flip = false;
  constructor(size, cols) {
    this.cols = cols;
    this.mass = new Float32Array(size);
    this.flowX = new Float32Array(size);
    this.flowY = new Float32Array(size);
    this.wet = new Int32Array(size);
    this.right = new Float32Array(size);
    this.down = new Float32Array(size);
    this.pressure = new Float32Array(size);
    this.budget = new Float32Array(size);
    this.downhill = new Int16Array(size);
  }
  begin() {
    this.count = 0;
  }
  predict(i, gx, gy, windX, windY, scale) {
    this.wet[this.count++] = i;
    const c = this.cols, x = this.right, y = this.down;
    const m = this.mass[i];
    const incoming = Math.max(0, x[i - 1]) - Math.min(0, x[i]) + Math.max(0, y[i - c]) - Math.min(0, y[i]);
    const outgoing = Math.max(0, x[i]) - Math.min(0, x[i - 1]) + Math.max(0, y[i]) - Math.min(0, y[i - c]);
    const inertia = 0.91 / Math.max(0.02, m * 2 + outgoing - incoming);
    const limit = Math.min(1, scale);
    this.flowX[i] = clamp((x[i - 1] + x[i]) * inertia + (0.19 * gx + 0.12 * windX) * scale, -limit, limit);
    this.flowY[i] = clamp((y[i - c] + y[i]) * inertia + (0.19 * gy + 0.12 * windY) * scale, -limit, limit);
    this.downhill[i] = Math.abs(gx) > Math.abs(gy) ? Math.sign(gx) : Math.sign(gy) * c;
    if (m < 0.1)
      this.pressure[i] = 0;
    this.budget[i] = m;
  }
  face(i, j, velocity, support) {
    const m = this.mass;
    let v = this.budget[j] ? (velocity[i] + velocity[j]) * 0.5 : velocity[i];
    if (j < i)
      v = -v;
    if (support && m[i] > m[j])
      v += 0.18 * (m[i] - m[j]);
    return Math.max(0, v) * m[i];
  }
  step(solid, threshold, heat) {
    const { cols: c, mass: m, wet, count, right: x, down: y, pressure: p, budget } = this;
    x.fill(0);
    y.fill(0);
    for (let k = 0;k < count; k++) {
      const i = wet[k];
      const step = this.downhill[i];
      const supported = solid[i + step] >= threshold || m[i + step] > 0.99;
      const supportY = supported && Math.abs(step) === c;
      const supportX = supported && Math.abs(step) === 1;
      if (solid[i + 1] < threshold)
        x[i] += this.face(i, i + 1, this.flowX, supportY);
      if (solid[i - 1] < threshold)
        x[i - 1] -= this.face(i, i - 1, this.flowX, supportY);
      if (solid[i + c] < threshold)
        y[i] += this.face(i, i + c, this.flowY, supportX);
      if (solid[i - c] < threshold)
        y[i - c] -= this.face(i, i - c, this.flowY, supportX);
    }
    for (let k = 0;k < count; k++) {
      const i = wet[k];
      if (!p[i])
        continue;
      if (solid[i - 1] < threshold)
        x[i - 1] -= p[i];
      if (solid[i + 1] < threshold)
        x[i] += p[i];
      if (solid[i - c] < threshold)
        y[i - c] -= p[i];
      if (solid[i + c] < threshold)
        y[i] += p[i];
    }
    for (let pass = 0;pass < 8; pass++) {
      for (let k = 0;k < count; k++) {
        const i = wet[pass & 1 ? k : count - 1 - k];
        const excess = m[i] - 1 + x[i - 1] - x[i] + y[i - c] - y[i];
        if (excess <= 0 && !p[i])
          continue;
        const l = solid[i - 1] < threshold, r = solid[i + 1] < threshold;
        const u = solid[i - c] < threshold, d = solid[i + c] < threshold;
        const faces = Number(l) + Number(r) + Number(u) + Number(d);
        if (!faces)
          continue;
        const correction = Math.max(-p[i], 1.45 * excess / faces);
        p[i] += correction;
        if (l)
          x[i - 1] -= correction;
        if (r)
          x[i] += correction;
        if (u)
          y[i - c] -= correction;
        if (d)
          y[i] += correction;
      }
    }
    this.flowX.fill(0);
    this.flowY.fill(0);
    this.flip = !this.flip;
    for (let pass = 0;pass < 4; pass++) {
      const dir = this.flip ? pass : 3 - pass;
      const positive = dir % 2 === 0;
      const stride = dir < 2 ? c : 1;
      const flux = dir < 2 ? y : x;
      const flow = dir < 2 ? this.flowY : this.flowX;
      for (let k = 0;k < count; k++) {
        const i = wet[positive ? count - 1 - k : k];
        const j = positive ? i + stride : i - stride;
        const face = positive ? i : j;
        const requested = positive ? flux[face] : -flux[face];
        if (requested <= 0)
          continue;
        const amount = Math.min(requested, budget[i], m[i], 1 - m[j]);
        flux[face] = positive ? amount : -amount;
        heat[j] += (heat[i] - heat[j]) * amount / (1 + m[j] + amount);
        m[i] -= amount;
        m[j] += amount;
        budget[i] -= amount;
        flow[i] += flux[face];
      }
    }
    for (let k = 0;k < count; k++)
      budget[wet[k]] = 0;
  }
}

// src/field.ts
var ARENA_W = 1920;
var ARENA_H = 1080;
var TERRAIN = [
  rect({ x: -24, y: -24 }, ARENA_W + 48, 24),
  rect({ x: -24, y: 0 }, 24, ARENA_H + 24),
  rect({ x: ARENA_W, y: 0 }, 24, ARENA_H + 24),
  rect({ x: -24, y: ARENA_H - 24 }, ARENA_W + 48, 24),
  rect({ x: 0, y: 516 }, 584, 24),
  rect({ x: 692, y: 516 }, 384, 24),
  rect({ x: 1240, y: 516 }, 340, 24),
  rect({ x: 1700, y: 516 }, 220, 24),
  rect({ x: 60, y: 396 }, 280, 16),
  rect({ x: 620, y: 396 }, 280, 16),
  rect({ x: 390, y: 210 }, 180, 20),
  rect({ x: 1420, y: 350 }, 380, 20),
  rect({ x: 1050, y: 260 }, 230, 20),
  rect({ x: 1620, y: 180 }, 180, 20),
  rect({ x: 1180, y: 410 }, 24, 106),
  rect({ x: 468, y: 380 }, 24, 136)
];
var WATER_POOLS = [
  rect({ x: 150, y: 500 }, 90, 16),
  rect({ x: 720, y: 500 }, 90, 16),
  rect({ x: 1350, y: 500 }, 140, 16)
];
var FIELD_ORIGIN = { x: -24, y: -24 };
var FIELD_CELL = 4;
var FIELD_COLS = (ARENA_W + 48) / FIELD_CELL;
var FIELD_ROWS = (ARENA_H + 48) / FIELD_CELL;
var FIELD_SOLID_THRESHOLD = 0.55;
var MAT_AIR = 0;
var MAT_WATER = 1;
var MAT_ICE = 2;
var MAT_STEAM = 3;
var MAT_STONE = 4;
var DENSITY = [0.06, 0.4, 0.85, 0.025, 1];
var ACOUSTIC = [0.45, 0.24, 0.38, 0.34, 0.12];
var DIFFUSION = [0.16, 0.08, 0.105, 0.14, 0.035];
var WAVE_DAMPING = 0.985;
var WAVE_EDGE_DAMPING = 0.5;
var WIND_DAMPING = 0.94;
var PRESSURE_FORCE = 0.45;
var WAVE_MOMENTUM = 3;
var WIND_MAX = 3;

class Field {
  biome;
  baseDensity;
  waveCurr;
  wavePrev;
  totalDensity;
  velX;
  velY;
  nextVelX;
  nextVelY;
  temp;
  tempScratch;
  material;
  liquid;
  water;
  vapor;
  flux;
  sources = [
    { pos: { x: 372, y: 516 }, kind: "draft", power: -1, active: true },
    { pos: { x: 764, y: 516 }, kind: "thermal", power: 1, active: true },
    { pos: { x: 984, y: 516 }, kind: "draft", power: -1, active: true },
    { pos: { x: 1112, y: 260 }, kind: "thermal", power: -1, active: true },
    { pos: { x: 1404, y: 516 }, kind: "thermal", power: -1, active: true },
    { pos: { x: 1540, y: 348 }, kind: "draft", power: -1, active: true },
    { pos: { x: 1732, y: 180 }, kind: "thermal", power: 1, active: true }
  ];
  cohesion;
  gx;
  gy;
  metric;
  portals = [];
  gravity;
  warped = false;
  constructor(biome = 0) {
    this.biome = biome;
    const size = FIELD_COLS * FIELD_ROWS;
    this.baseDensity = new Float32Array(size);
    this.waveCurr = new Float32Array(size);
    this.wavePrev = new Float32Array(size);
    this.totalDensity = new Float32Array(size);
    this.velX = new Float32Array(size);
    this.velY = new Float32Array(size);
    this.nextVelX = new Float32Array(size);
    this.nextVelY = new Float32Array(size);
    this.temp = new Float32Array(size);
    this.tempScratch = new Float32Array(size);
    this.material = new Uint8Array(size);
    this.liquid = new Liquid(size, FIELD_COLS);
    this.water = this.liquid.mass;
    this.vapor = new Float32Array(size);
    this.flux = new Float32Array(size);
    this.gravity = [1, 1.1, 0.8][biome];
    this.gx = new Float32Array(size);
    this.gy = new Float32Array(size).fill(this.gravity);
    this.metric = new Float32Array(size).fill(1);
    this.cohesion = new Float32Array(size);
    for (const r of TERRAIN) {
      const x0 = Math.max(0, Math.floor((r.x - FIELD_ORIGIN.x) / FIELD_CELL));
      const x1 = Math.min(FIELD_COLS - 1, Math.ceil((r.x + r.w - FIELD_ORIGIN.x) / FIELD_CELL) - 1);
      const y0 = Math.max(0, Math.floor((r.y - FIELD_ORIGIN.y) / FIELD_CELL));
      const y1 = Math.min(FIELD_ROWS - 1, Math.ceil((r.y + r.h - FIELD_ORIGIN.y) / FIELD_CELL) - 1);
      for (let y = y0;y <= y1; y++)
        for (let x = x0;x <= x1; x++)
          this.baseDensity[y * FIELD_COLS + x] = 1;
    }
    for (let i = 0;i < size; i++) {
      const x = i % FIELD_COLS * 4 - 24, y = Math.floor(i / FIELD_COLS) * 4 - 24;
      const grain = Math.sin(x * 0.031 + y * 0.047) * Math.sin(x * 0.017 - y * 0.021);
      let bond = this.baseDensity[i] * (0.91 + 0.08 * grain);
      if (y >= 575 && y < 1056) {
        const layer = (y - 588) / 150;
        const phase = Math.round(layer);
        const ridge = Math.sin(x * 0.014 + phase * 3);
        if (biome === 0 && Math.abs(layer - phase) < 0.07 && ridge > -0.15)
          bond = 0.85;
        if (biome === 1 && (Math.abs(layer - phase) < 0.09 && (x + phase * 191) % 416 < 280 || (x + phase * 191) % 416 < 32 && layer - phase > -0.45 && layer - phase < 0))
          bond = 0.95;
        if (biome === 2)
          bond = Math.max(bond, 0.25 + 0.32 * Math.cos(layer * Math.PI * 2 + ridge) + grain * 0.35);
      }
      if (biome === 1 && y < 516 && y >= 100 && y < 290 && x > 920 && x % 320 < 36)
        bond = 0.94;
      if (biome === 2 && y < 112 && y >= 0)
        bond = Math.max(bond, 0.8 - y * 0.005 + grain * 0.32);
      this.setBond(i, clamp(bond, 0, 1));
      this.totalDensity[i] = this.baseDensity[i] || DENSITY[this.material[i]];
    }
    this.fillWater(rect({ x: 280, y: 1024 }, 420, 32));
    this.fillWater(rect({ x: 1216, y: 1024 }, 280, 32));
    this.sources.push({ pos: { x: 416, y: 1056 }, kind: "thermal", power: 1, active: true }, { pos: { x: 850, y: 1056 }, kind: "draft", power: -1, active: true });
    for (const pool of WATER_POOLS)
      this.fillWater(pool);
    for (const source of this.sources)
      if (source.kind === "thermal")
        this.heat(source.pos, 48, source.power * 35);
  }
  get waterField() {
    return this.water;
  }
  get flowXField() {
    return this.liquid.flowX;
  }
  get flowYField() {
    return this.liquid.flowY;
  }
  get metricField() {
    return this.metric;
  }
  get waveField() {
    return this.waveCurr;
  }
  get baseField() {
    return this.baseDensity;
  }
  get velXField() {
    return this.velX;
  }
  get velYField() {
    return this.velY;
  }
  get tempField() {
    return this.temp;
  }
  get materialField() {
    return this.material;
  }
  fillWater(r) {
    const x0 = Math.max(1, Math.floor((r.x - FIELD_ORIGIN.x) / FIELD_CELL));
    const x1 = Math.min(FIELD_COLS - 2, Math.ceil((r.x + r.w - FIELD_ORIGIN.x) / FIELD_CELL) - 1);
    const y0 = Math.max(1, Math.floor((r.y - FIELD_ORIGIN.y) / FIELD_CELL));
    const y1 = Math.min(FIELD_ROWS - 2, Math.ceil((r.y + r.h - FIELD_ORIGIN.y) / FIELD_CELL) - 1);
    for (let y = y0;y <= y1; y++)
      for (let x = x0;x <= x1; x++) {
        const i = y * FIELD_COLS + x;
        if (this.baseDensity[i])
          continue;
        this.water[i] = 1;
        this.material[i] = MAT_WATER;
        this.totalDensity[i] = DENSITY[MAT_WATER];
      }
  }
  cell(p) {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    if (gx < 1 || gx >= FIELD_COLS - 1 || gy < 1 || gy >= FIELD_ROWS - 1)
      return -1;
    return gy * FIELD_COLS + gx;
  }
  setBond(i, value) {
    this.cohesion[i] = value;
    if (value >= FIELD_SOLID_THRESHOLD) {
      this.material[i] = MAT_STONE;
      this.totalDensity[i] = this.baseDensity[i] = value;
    } else {
      this.baseDensity[i] = 0;
      if (this.material[i] === MAT_STONE) {
        this.material[i] = MAT_AIR;
        this.totalDensity[i] = DENSITY[MAT_AIR];
      }
    }
  }
  cohesionAt(p) {
    return this.cohesion[this.cell(p)] ?? 1;
  }
  metricAt(p) {
    const i = this.cell(p);
    return i < 0 ? 1 : this.scaleAt(i);
  }
  scaleAt(i) {
    return clamp(this.metric[i] - 0.15 * this.waveCurr[i], 0.25, 2.5);
  }
  gravityAt(p) {
    const i = this.cell(p);
    if (i < 0)
      return { x: 0, y: this.gravity };
    return { x: this.force(i, 1, this.gx), y: this.force(i, FIELD_COLS, this.gy) };
  }
  force(i, stride, gravity) {
    const k = stride * 6;
    const c = this.cohesion;
    const rho = this.totalDensity;
    return gravity[i] + ((c[i + k] ?? 0) - (c[i - k] ?? 0)) * 0.07 + ((rho[i + k] ?? 0) - (rho[i - k] ?? 0)) * 0.04;
  }
  conductPortals() {
    const layers = [this.temp, this.velX, this.velY, this.water, this.vapor, this.waveCurr, this.wavePrev];
    for (let k = 0;k < this.portals.length; k += 2) {
      const a = this.portals[k], b = this.portals[k + 1];
      for (let dy = -20;dy <= 20; dy += 4)
        for (let dx = -20;dx <= 20; dx += 4) {
          if (dx * dx + dy * dy > 400)
            continue;
          const i = this.cell({ x: a.x + dx, y: a.y + dy }), j = this.cell({ x: b.x + dx, y: b.y + dy });
          if (i < 0 || j < 0 || this.baseDensity[i] || this.baseDensity[j] || this.material[i] === MAT_ICE || this.material[j] === MAT_ICE)
            continue;
          for (const layer of layers) {
            const flow = (layer[i] - layer[j]) * 0.18;
            layer[i] -= flow;
            layer[j] += flow;
          }
        }
    }
  }
  link(a, b) {
    if (this.portals.length >= 6)
      this.portals.splice(0, 2);
    this.portals.push({ ...a }, { ...b });
  }
  transit(p) {
    for (let i = 0;i < this.portals.length; i++) {
      const a = this.portals[i], b = this.portals[i ^ 1];
      if (Math.hypot(p.x - a.x, p.y - a.y) < 24)
        return { x: b.x + p.x - a.x, y: b.y + p.y - a.y };
    }
    return null;
  }
  sculpt(p, radius, field, amount, mode = "add") {
    const layers = {
      gravityX: this.gx,
      gravityY: this.gy,
      metric: this.metric,
      cohesion: this.cohesion,
      water: this.water,
      heat: this.temp,
      pressure: this.waveCurr,
      windX: this.velX,
      windY: this.velY
    };
    const values = layers[field];
    if (field.startsWith("gravity") || field === "metric")
      this.warped = true;
    const r = Math.max(1, radius / FIELD_CELL);
    const cx = Math.floor(p.x / FIELD_CELL) + 6, cy = Math.floor(p.y / FIELD_CELL) + 6;
    for (let y = Math.max(6, Math.ceil(cy - r));y <= Math.min(FIELD_ROWS - 13, cy + r); y++)
      for (let x = Math.max(6, Math.ceil(cx - r));x <= Math.min(FIELD_COLS - 7, cx + r); x++) {
        const u = Math.min(1, 2 * (1 - Math.hypot(x - cx, y - cy) / r));
        if (u <= 0)
          continue;
        const i = y * FIELD_COLS + x;
        if (field === "water" && this.baseDensity[i])
          continue;
        const v = values[i], target = mode === "set" ? amount : mode === "scale" ? v * amount : v + amount;
        const next = v + u * u * (3 - 2 * u) * (target - v);
        if (field === "cohesion")
          this.setBond(i, clamp(next, 0, 1));
        else if (field === "water")
          values[i] = clamp(next, 0, 1);
        else if (field === "metric")
          values[i] = clamp(next, 0.25, 2.5);
        else if (field === "pressure") {
          values[i] = clamp(next, -2, 2);
          this.wavePrev[i] += values[i] - v;
        } else
          values[i] = field === "heat" ? clamp(next, -300, 300) : clamp(next, -3, 3);
      }
  }
  materialAt(p) {
    return this.material[this.cell(p)] ?? MAT_STONE;
  }
  densityAt(p) {
    return this.totalDensity[this.cell(p)] ?? 1;
  }
  pressureAt(p) {
    return this.waveCurr[this.cell(p)] ?? 0;
  }
  waterAt(p) {
    return this.water[this.cell(p)] ?? 0;
  }
  moistureAt(p) {
    const i = this.cell(p);
    return i < 0 ? 0 : Math.min(1, this.water[i] + this.vapor[i]);
  }
  velocityAt(p) {
    const idx = this.cell(p);
    if (idx < 0)
      return { x: 0, y: 0 };
    return { x: this.velX[idx], y: this.velY[idx] };
  }
  velocityInRect(r) {
    let vx = 0, vy = 0, n = 0;
    for (let y = r.y;y <= r.y + r.h; y += 8) {
      for (let x = r.x;x <= r.x + r.w; x += 8) {
        const i = this.cell({ x, y });
        if (i < 0)
          continue;
        vx += this.velX[i] + 2 * this.liquid.flowX[i];
        vy += this.velY[i] + 2 * this.liquid.flowY[i];
        n++;
      }
    }
    n = n || 1;
    return { x: vx / n, y: vy / n };
  }
  disturb(p, radiusPx, strength) {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.round(radiusPx / FIELD_CELL);
    for (let y = -radius;y <= radius; y++) {
      for (let x = -radius;x <= radius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx <= 1 || nx >= FIELD_COLS - 2 || ny <= 1 || ny >= FIELD_ROWS - 2)
          continue;
        const dist = Math.hypot(x, y);
        if (dist <= radius)
          this.waveCurr[ny * FIELD_COLS + nx] += strength * Math.cos(dist / radius * Math.PI / 2);
      }
    }
  }
  wake(p, v, strength) {
    const idx = this.cell(p);
    if (idx < 0)
      return;
    this.velX[idx] += v.x * strength;
    this.velY[idx] += v.y * strength;
  }
  blast(p, radiusPx, wind, wave, windRadiusPx = radiusPx) {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    const windRadius = Math.max(radius, Math.round(windRadiusPx / FIELD_CELL));
    for (let y = -windRadius;y <= windRadius; y++) {
      for (let x = -windRadius;x <= windRadius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx <= 1 || nx >= FIELD_COLS - 2 || ny <= 1 || ny >= FIELD_ROWS - 2)
          continue;
        const dist = Math.hypot(x, y);
        if (dist > windRadius)
          continue;
        const idx = ny * FIELD_COLS + nx;
        if (dist <= radius) {
          const falloff = Math.cos(dist / radius * Math.PI / 2);
          this.waveCurr[idx] += wave * falloff;
          this.wavePrev[idx] += wave * falloff;
        }
        if (dist > 0) {
          const falloff = Math.cos(dist / windRadius * Math.PI / 2);
          this.velX[idx] += x / dist * wind * falloff;
          this.velY[idx] += y / dist * wind * falloff;
        }
      }
    }
  }
  vortex(p, radiusPx, strength) {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    for (let y = -radius;y <= radius; y++) {
      for (let x = -radius;x <= radius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx <= 1 || nx >= FIELD_COLS - 2 || ny <= 1 || ny >= FIELD_ROWS - 2)
          continue;
        const dist = Math.hypot(x, y);
        if (dist > 0.1 && dist <= radius) {
          const falloff = 1 - dist / radius;
          const idx = ny * FIELD_COLS + nx;
          this.velX[idx] += -y / dist * strength * falloff;
          this.velY[idx] += x / dist * strength * falloff - 0.15 * falloff;
        }
      }
    }
  }
  isSolidRect(r) {
    const x0 = Math.max(0, Math.floor((r.x - FIELD_ORIGIN.x) / FIELD_CELL));
    const x1 = Math.min(FIELD_COLS - 1, Math.floor((r.x + r.w - FIELD_ORIGIN.x) / FIELD_CELL));
    const y0 = Math.max(0, Math.floor((r.y - FIELD_ORIGIN.y) / FIELD_CELL));
    const y1 = Math.min(FIELD_ROWS - 1, Math.floor((r.y + r.h - FIELD_ORIGIN.y) / FIELD_CELL));
    for (let y = y0;y <= y1; y++)
      for (let x = x0;x <= x1; x++) {
        const idx = y * FIELD_COLS + x;
        if (this.material[idx] === MAT_ICE)
          return true;
        if (this.totalDensity[idx] >= FIELD_SOLID_THRESHOLD)
          return true;
      }
    return false;
  }
  isSolid(p) {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    if (gx < 0 || gx >= FIELD_COLS || gy < 0 || gy >= FIELD_ROWS)
      return false;
    const idx = gy * FIELD_COLS + gx;
    if (this.material[idx] === MAT_ICE)
      return true;
    return this.totalDensity[idx] >= FIELD_SOLID_THRESHOLD;
  }
  heat(p, radiusPx, amount) {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    for (let y = -radius;y <= radius; y++) {
      for (let x = -radius;x <= radius; x++) {
        const dist = Math.hypot(x, y);
        if (dist > radius)
          continue;
        const idx = (gy + y) * FIELD_COLS + gx + x;
        if (gy + y <= 0 || gy + y >= FIELD_ROWS - 1 || gx + x <= 0 || gx + x >= FIELD_COLS - 1)
          continue;
        this.temp[idx] += amount * Math.cos(dist / radius * Math.PI / 2);
      }
    }
  }
  temperatureAt(p) {
    const idx = this.cell(p);
    return idx < 0 ? 0 : this.temp[idx];
  }
  temperatureInRect(r) {
    let t = 0, n = 0;
    for (let y = r.y;y <= r.y + r.h; y += FIELD_CELL) {
      for (let x = r.x;x <= r.x + r.w; x += FIELD_CELL) {
        t += this.temperatureAt({ x, y });
        n++;
      }
    }
    return n === 0 ? 0 : t / n;
  }
  hasWaterNear(p, radiusPx) {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    for (let y = -radius;y <= radius; y++) {
      for (let x = -radius;x <= radius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx < 0 || nx >= FIELD_COLS || ny < 0 || ny >= FIELD_ROWS)
          continue;
        const mat = this.material[ny * FIELD_COLS + nx];
        if (mat === MAT_WATER || mat === MAT_ICE)
          return true;
      }
    }
    return false;
  }
  carve(p, radiusPx) {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    for (let y = -radius;y <= radius; y++) {
      for (let x = -radius;x <= radius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx < 6 || nx >= FIELD_COLS - 6 || ny < 6 || ny >= FIELD_ROWS - 12)
          continue;
        const idx = ny * FIELD_COLS + nx;
        this.setBond(idx, 0);
      }
    }
  }
  tick() {
    this.driveSources();
    if (this.portals.length)
      this.conductPortals();
    if (this.warped) {
      for (let i = 0;i < this.metric.length; i++) {
        this.metric[i] += (1 - this.metric[i]) * 0.004;
        this.gx[i] *= 0.996;
        this.gy[i] += (this.gravity - this.gy[i]) * 0.004;
      }
    }
    for (let y = 1;y < FIELD_ROWS - 1; y++) {
      for (let x = 1;x < FIELD_COLS - 1; x++) {
        const idx = y * FIELD_COLS + x;
        if (this.cohesion[idx] && x >= 6 && x < FIELD_COLS - 6 && y >= 6 && y < FIELD_ROWS - 12) {
          const stress = Math.max(0, this.temp[idx] - 95) * 0.00022 + Math.max(0, Math.abs(this.waveCurr[idx]) - 0.7) * 0.36;
          if (stress > 0)
            this.setBond(idx, Math.max(0, this.cohesion[idx] - stress));
        }
        const mat = this.material[idx];
        if (mat === MAT_STONE || mat === MAT_ICE) {
          this.wavePrev[idx] = this.waveCurr[idx] = 0;
          continue;
        }
        const u = this.waveCurr[idx];
        const laplace = this.waveCurr[idx - 1] + this.waveCurr[idx + 1] + this.waveCurr[idx - FIELD_COLS] + this.waveCurr[idx + FIELD_COLS] - 4 * u;
        let nextVal = (2 * u - this.wavePrev[idx] + ACOUSTIC[mat] * laplace) * WAVE_DAMPING;
        if (x <= 2 || x >= FIELD_COLS - 3 || y <= 2 || y >= FIELD_ROWS - 3)
          nextVal *= WAVE_EDGE_DAMPING;
        this.wavePrev[idx] = nextVal;
        this.totalDensity[idx] = this.fluidDensity(idx, nextVal);
      }
    }
    [this.waveCurr, this.wavePrev] = [this.wavePrev, this.waveCurr];
    for (let y = 1;y < FIELD_ROWS - 1; y++) {
      for (let x = 1;x < FIELD_COLS - 1; x++) {
        const idx = y * FIELD_COLS + x;
        if (this.totalDensity[idx] >= FIELD_SOLID_THRESHOLD) {
          this.nextVelX[idx] = 0;
          this.nextVelY[idx] = 0;
          continue;
        }
        const gradX = (this.waveCurr[idx + 1] - this.waveCurr[idx - 1]) * 0.5;
        const gradY = (this.waveCurr[idx + FIELD_COLS] - this.waveCurr[idx - FIELD_COLS]) * 0.5;
        const flow = (this.waveCurr[idx] - this.wavePrev[idx]) * WAVE_MOMENTUM;
        const avgVx = (this.velX[idx] * 2 + this.velX[idx - 1] + this.velX[idx + 1] + this.velX[idx - FIELD_COLS] + this.velX[idx + FIELD_COLS]) / 6;
        const avgVy = (this.velY[idx] * 2 + this.velY[idx - 1] + this.velY[idx + 1] + this.velY[idx - FIELD_COLS] + this.velY[idx + FIELD_COLS]) / 6;
        const drag = WIND_DAMPING - Math.min(1, this.water[idx]) * 0.22;
        const buoyancy = clamp(this.temp[idx] * 0.002 + this.vapor[idx] * 0.5, -0.16, 0.55);
        let vx = (avgVx - gradX * (PRESSURE_FORCE + flow) - buoyancy * this.gx[idx]) * drag;
        let vy = (avgVy - gradY * (PRESSURE_FORCE + flow) - buoyancy * this.gy[idx]) * drag;
        const speed2 = vx * vx + vy * vy;
        if (speed2 > WIND_MAX * WIND_MAX) {
          const speed = Math.sqrt(speed2);
          vx = vx / speed * WIND_MAX;
          vy = vy / speed * WIND_MAX;
        }
        this.nextVelX[idx] = vx;
        this.nextVelY[idx] = vy;
      }
    }
    [this.velX, this.nextVelX] = [this.nextVelX, this.velX];
    [this.velY, this.nextVelY] = [this.nextVelY, this.velY];
    this.tickTemperature();
  }
  driveSources() {
    for (const s of this.sources) {
      const i = this.cell(s.pos);
      const above = i - FIELD_COLS;
      s.active = !!this.baseDensity[i] && this.material[above] !== MAT_ICE;
      if (!s.active)
        continue;
      const t = this.temp[i];
      if (s.kind === "thermal") {
        if (s.power * t < -8)
          s.power *= -1;
        this.heat(s.pos, 48, (s.power * 125 - t) * 0.055);
      } else {
        s.power = clamp(-1 - t / 24, -1, 1);
        for (let x = -12;x <= 12; x++) {
          const gain = (1 - (x / 13) ** 2) * 0.39 * s.power;
          for (let h = 1;h <= 50; h++) {
            const j = i + x - h * FIELD_COLS;
            if (this.baseDensity[j] || this.material[j] === MAT_ICE)
              break;
            this.velY[j] += gain * (1 - h / 54);
          }
        }
      }
    }
  }
  fluidDensity(i, wave) {
    const ambient = 0.06 + this.water[i] * 0.34 - Math.min(1, this.vapor[i]) * 0.035 - clamp(this.temp[i] * 0.0003, -0.035, 0.02);
    return Math.max(0.005, ambient + wave);
  }
  tickTemperature() {
    const cols = FIELD_COLS, rows = FIELD_ROWS;
    const mat = this.material;
    for (let i = cols;i < (rows - 1) * cols; i++) {
      const dx = this.velX[i], dy = this.velY[i];
      if (mat[i] === MAT_STONE || mat[i] === MAT_ICE || dx === 0 && dy === 0) {
        this.tempScratch[i] = this.temp[i];
        continue;
      }
      const x = i % cols, y = Math.floor(i / cols);
      const sx = x - dx, sy = y - dy;
      const upstream = Math.round(sy) * cols + Math.round(sx);
      this.tempScratch[i] = this.baseDensity[upstream] || mat[upstream] === MAT_ICE ? this.temp[i] : this.sampleBilinear(this.temp, sx, sy);
    }
    const a = this.tempScratch;
    for (let i = cols;i < (rows - 1) * cols; i++) {
      const diffusion = DIFFUSION[mat[i]];
      const laplace = a[i - 1] + a[i + 1] + a[i - cols] + a[i + cols] - 4 * a[i];
      this.temp[i] = (a[i] + diffusion * laplace) * 0.997;
    }
    this.liquid.begin();
    for (let i = cols;i < (rows - 1) * cols; i++) {
      if (this.water[i] < 0.0001 || this.totalDensity[i] >= FIELD_SOLID_THRESHOLD)
        continue;
      this.liquid.predict(i, this.force(i, 1, this.gx), this.force(i, cols, this.gy), this.velX[i], this.velY[i], this.scaleAt(i));
    }
    this.liquid.step(this.totalDensity, FIELD_SOLID_THRESHOLD, this.temp);
    this.transportVapor();
    for (let i = cols;i < (rows - 1) * cols; i++) {
      if (mat[i] === MAT_STONE || !this.water[i] && !this.vapor[i] && mat[i] === MAT_AIR)
        continue;
      const t = this.temp[i];
      if (t > 100 && this.water[i] > 0) {
        const boiled = Math.min(this.water[i], (t - 100) / 60);
        this.water[i] -= boiled;
        this.vapor[i] += boiled;
        this.temp[i] -= 60 * boiled;
        this.waveCurr[i] += 0.18 * boiled;
        this.velY[i] -= 1.2 * boiled;
      } else if (t < 35 && this.vapor[i] > 0) {
        const condensed = Math.min(this.vapor[i], 1 - this.water[i], (35 - t) / 60);
        this.vapor[i] -= condensed;
        this.water[i] += condensed;
        this.temp[i] += 60 * condensed;
      }
      const frozen = this.water[i] > 0.32 && (this.temp[i] < -0.01 || mat[i] === MAT_ICE && this.temp[i] < 10);
      mat[i] = frozen ? MAT_ICE : this.vapor[i] > 0.06 && this.vapor[i] > this.water[i] ? MAT_STEAM : this.water[i] > 0.15 ? MAT_WATER : MAT_AIR;
      if (frozen)
        this.totalDensity[i] = DENSITY[MAT_ICE];
      else
        this.totalDensity[i] = this.fluidDensity(i, this.waveCurr[i]);
    }
  }
  transportVapor() {
    const mass = this.vapor;
    const flux = this.flux;
    const cols = FIELD_COLS;
    flux.fill(0);
    for (let i = cols;i < mass.length - cols; i++) {
      const m = mass[i];
      if (m < 0.0001 || this.baseDensity[i] || this.material[i] === MAT_ICE)
        continue;
      const vx = (this.velX[i] * 0.65 - this.force(i, 1, this.gx) * 0.3) * this.scaleAt(i);
      const vy = (this.velY[i] * 0.65 - this.force(i, cols, this.gy) * 0.3) * this.scaleAt(i);
      const scale = m / Math.max(1, Math.abs(vx) + Math.abs(vy));
      const side = i + (vx < 0 ? -1 : 1);
      const vertical = i + (vy < 0 ? -cols : cols);
      for (let axis = 0;axis < 2; axis++) {
        const j = axis ? vertical : side;
        if (this.baseDensity[j] || this.material[j] === MAT_ICE)
          continue;
        const flow = Math.abs(axis ? vy : vx) * scale;
        flux[i] -= flow;
        flux[j] += flow;
      }
    }
    for (let i = cols;i < mass.length - cols; i++)
      if (flux[i])
        mass[i] = Math.max(0, mass[i] + flux[i]);
  }
  sampleBilinear(arr, cx, cy) {
    const x0 = Math.max(1, Math.min(FIELD_COLS - 2, Math.floor(cx)));
    const y0 = Math.max(1, Math.min(FIELD_ROWS - 2, Math.floor(cy)));
    const x1 = x0 + 1, y1 = y0 + 1;
    const fx = Math.min(1, Math.max(0, cx - x0));
    const fy = Math.min(1, Math.max(0, cy - y0));
    const a = arr[y0 * FIELD_COLS + x0] * (1 - fx) + arr[y0 * FIELD_COLS + x1] * fx;
    const b = arr[y1 * FIELD_COLS + x0] * (1 - fx) + arr[y1 * FIELD_COLS + x1] * fx;
    return a * (1 - fy) + b * fy;
  }
}

// src/body.ts
var WIND_DRIFT = 0.8;
var UNBURY_STEP = 1;

class Body {
  coord;
  vspeed = 0;
  insideGate = false;
  walkSpeed = 7;
  health;
  maxHealth;
  boundingBox;
  jumpHeld = false;
  goingLeft = false;
  goingRight = false;
  flying = false;
  flyVelocity = { x: 0, y: 0 };
  knockback = { x: 0, y: 0 };
  mirrored = false;
  onGround = false;
  chill = 0;
  flyEnergy = 100;
  constructor(position, size, health, flying = false) {
    this.coord = { ...position };
    this.health = health;
    this.maxHealth = health;
    this.boundingBox = rect(position, size.x, size.y);
    this.flying = flying;
  }
  goLeft() {
    this.goingLeft = true;
  }
  stopLeft() {
    this.goingLeft = false;
  }
  goRight() {
    this.goingRight = true;
  }
  stopRight() {
    this.goingRight = false;
  }
  hit(value) {
    this.health = Math.max(0, this.health - value);
  }
  applyKnockback(v) {
    this.knockback = { x: this.knockback.x + v.x, y: this.knockback.y + v.y };
  }
  get dead() {
    return this.health <= 0;
  }
  teleport(field, target) {
    const { w, h } = this.boundingBox;
    const dest = { x: target.x - w / 2, y: target.y - h / 2, w, h };
    if (dest.x < 0 || dest.y < 0 || dest.x + w > ARENA_W || dest.y + h > ARENA_H || !this.flying && field.isSolidRect(dest))
      return false;
    this.coord = { x: dest.x, y: dest.y };
    this.boundingBox = dest;
    this.vspeed = 0;
    this.knockback = { x: 0, y: 0 };
    this.onGround = false;
    return true;
  }
  update(field) {
    const exit = field.transit(this.center());
    if (!exit)
      this.insideGate = false;
    else if (!this.insideGate)
      this.insideGate = this.teleport(field, exit);
    const gravity = field.gravityAt(this.center());
    const metric = field.metricAt(this.center());
    if (this.flying) {
      this.updateFlying(field, gravity, metric);
      return;
    }
    this.chill = Math.max(0, this.chill - 0.004);
    const speed = this.walkSpeed * (1 - this.chill * 0.6);
    if (this.jumpHeld && this.flyEnergy > 1.5) {
      this.vspeed = -8;
      this.flyEnergy -= 1.5;
    } else if (!this.jumpHeld) {
      this.flyEnergy = Math.min(100, this.flyEnergy + (this.onGround ? 20 : this.vspeed >= 0 ? 0.5 : 0));
    }
    this.vspeed = clamp(this.vspeed + gravity.y, -10, 10);
    const wind = field.velocityInRect(this.boundingBox);
    const walk = Number(this.goingRight) - Number(this.goingLeft);
    const dx = (walk * speed + gravity.x * 2 + wind.x * WIND_DRIFT + this.knockback.x) * metric;
    const dy = (this.vspeed + wind.y * WIND_DRIFT + this.knockback.y) * metric;
    const steps = Math.ceil(Math.max(1, Math.abs(dx) / 8, Math.abs(dy) / 8));
    for (let i = 0;i < steps; i++) {
      this.moveHorizontal(field, dx / steps);
      this.moveVertical(field, dy / steps);
    }
    this.onGround = field.isSolidRect(rectTranslated(this.boundingBox, 0, 1));
    this.knockback = { x: this.knockback.x * 0.8, y: this.knockback.y * 0.8 };
    let unbury = 12;
    while (unbury-- > 0 && field.isSolidRect(this.boundingBox)) {
      this.coord.y -= UNBURY_STEP;
      this.boundingBox.y -= UNBURY_STEP;
    }
    this.clampToArena();
  }
  updateFlying(field, gravity, metric) {
    this.chill = Math.max(0, this.chill - 0.004);
    const wind = field.velocityInRect(this.boundingBox);
    const scale = 1 - this.chill * 0.6;
    const dx = this.flyVelocity.x * scale + wind.x * WIND_DRIFT + this.knockback.x;
    const dy = this.flyVelocity.y * scale + wind.y * WIND_DRIFT + this.knockback.y;
    this.coord.x = clamp(this.coord.x + (dx + gravity.x) * metric, 0, ARENA_W - this.boundingBox.w);
    this.coord.y = clamp(this.coord.y + (dy + gravity.y - 1) * metric, 0, ARENA_H - 24 - this.boundingBox.h);
    this.boundingBox.x = this.coord.x;
    this.boundingBox.y = this.coord.y;
    this.knockback = { x: this.knockback.x * 0.8, y: this.knockback.y * 0.8 };
  }
  clampToArena() {
    this.coord.x = clamp(this.coord.x, 0, ARENA_W - this.boundingBox.w);
    this.coord.y = clamp(this.coord.y, 0, ARENA_H - this.boundingBox.h);
    this.boundingBox.x = this.coord.x;
    this.boundingBox.y = this.coord.y;
  }
  separateHorizontally(field, dx) {
    if (!this.flying)
      this.moveHorizontal(field, dx);
  }
  moveHorizontal(field, speed) {
    let dx = speed;
    const delta = sign(speed);
    let newRect = rectTranslated(this.boundingBox, dx, 0);
    while (field.isSolidRect(newRect) && dx !== 0) {
      dx = delta > 0 ? Math.max(0, dx - 1) : Math.min(0, dx + 1);
      newRect = rectTranslated(this.boundingBox, dx, 0);
    }
    if (dx === 0)
      return;
    this.coord.x += dx;
    this.boundingBox.x += dx;
  }
  moveVertical(field, speed) {
    let dy = speed;
    const delta = sign(speed);
    let newRect = rectTranslated(this.boundingBox, 0, dy);
    while (field.isSolidRect(newRect) && dy !== 0) {
      dy = delta > 0 ? Math.max(0, dy - 1) : Math.min(0, dy + 1);
      newRect = rectTranslated(this.boundingBox, 0, dy);
      this.vspeed = 0;
    }
    if (dy === 0)
      return;
    this.coord.y += dy;
    this.boundingBox.y += dy;
  }
  center() {
    return { x: this.boundingBox.x + this.boundingBox.w / 2, y: this.boundingBox.y + this.boundingBox.h / 2 };
  }
}

// src/spells.ts
var RARITY_PRICE = {
  common: [15, 25],
  uncommon: [40, 60],
  rare: [90, 120],
  epic: [180, 250]
};
var GRENADE_GRAVITY = 0.4;
function castLaser(w, caster, target) {
  const field = w.field;
  const victims = caster.isPlayer ? [...w.enemyViews()] : [];
  const from = caster.center();
  const aim = sub(target, from);
  const index = (p) => {
    if (field.materialAt(p) === MAT_STONE)
      return 1;
    return (1 + 0.82 * field.densityAt(p) - clamp(field.temperatureAt(p) * 0.0007, -0.15, 0.15)) / field.metricAt(p);
  };
  let dir = Math.hypot(aim.x, aim.y) ? vec2Normalized(aim) : { x: 1, y: 0 };
  let p = from, segment = from, heading = dir;
  let insideGate = false;
  const step = FIELD_CELL / 2;
  for (let d = 0;d < ARENA_W + ARENA_H; d += step) {
    if (p.x < 0 || p.x >= ARENA_W || p.y < 0 || p.y >= ARENA_H || field.materialAt(p) === MAT_STONE)
      break;
    const exit = field.transit(p);
    if (!exit)
      insideGate = false;
    else if (!insideGate) {
      if (p !== segment)
        w.addEffect("laserfx", p, 10, 0, 0, segment);
      p = segment = exit;
      heading = dir;
      insideGate = true;
      continue;
    }
    for (let i = victims.length - 1;i >= 0; i--) {
      if (rectContains(victims[i].boundingBox, p)) {
        victims[i].hit(40);
        victims.splice(i, 1);
      }
    }
    const normal = { x: -dir.y, y: dir.x };
    const offset = mul(normal, FIELD_CELL);
    const left = index(add(p, offset)), right = index(sub(p, offset));
    const bend = clamp(step * (left - right) / (FIELD_CELL * (left + right)), -0.06, 0.06);
    dir = vec2Normalized(add(dir, mul(normal, bend)));
    if (d % 8 === 0) {
      field.wake(p, dir, -1.5);
      field.heat(p, 8, 12);
    }
    if (Math.abs(dir.x * heading.y - dir.y * heading.x) > 0.035 && vec2Dist(segment, p) >= 8) {
      w.addEffect("laserfx", p, 10, 0, 0, segment);
      segment = p;
      heading = dir;
    }
    p = add(p, mul(dir, step));
  }
  field.heat(p, 32, 125);
  w.addEffect("laserfx", p, 10, 0, 1, segment);
}
function steamYield(field, target) {
  let mass = 0, weight = 0;
  for (let y = -40;y <= 40; y += FIELD_CELL)
    for (let x = -40;x <= 40; x += FIELD_CELL) {
      const k = 1 - (x * x + y * y) / 1600;
      if (k <= 0)
        continue;
      const p = { x: target.x + x, y: target.y + y };
      const available = clamp(1 + field.temperatureAt(p) * 0.004, 0.4, 1.4);
      mass += k * field.moistureAt(p) * available;
      weight += k;
    }
  return clamp(2.6 * mass / weight, 0, 1);
}
function arcResistance(field, from, to) {
  const distance = vec2Dist(from, to);
  if (distance > 360)
    return Infinity;
  const count = Math.max(1, Math.ceil(distance / 16));
  const step = mul(sub(to, from), 1 / count);
  let charge = 0;
  for (let i = 0;i <= count; i++) {
    const p = add(from, mul(step, i));
    for (const dy of [0, 16, 32, 40])
      charge += field.moistureAt({ x: p.x, y: p.y });
  }
  const conductivity = clamp(charge / (count + 1), 0, 1);
  return distance / (1 + conductivity);
}
function action(id, school, rarity, mana, en, ru, hint, tip, cast, friendlyFire = false) {
  return { id, school, rarity, mana, name: { en, ru }, desc: { en: hint, ru: tip }, cast, friendlyFire };
}
function operator(id, rarity, mana, en, ru, hint, tip) {
  return action(id, "meta", rarity, mana, en, ru, hint, tip, () => {});
}
function bolt(kind) {
  return (w, caster, target) => {
    const from = caster.center();
    const distance = vec2Dist(from, target);
    const steps = Math.max(1, Math.ceil(distance / 13));
    const drilling = kind === "drill";
    w.spawnProjectile({
      kind,
      pos: from,
      vel: mul(sub(target, from), 1 / steps),
      damage: drilling ? 24 : 0,
      ttl: drilling ? 32 : Math.min(steps, 52),
      radius: drilling ? 25 : 0,
      ownerIsPlayer: caster.isPlayer,
      heat: 0
    });
  };
}
var FIELD_SPELLS = [
  action("laplace", "heat", "uncommon", 16, "Laplacian", "Лапласиан", "Smooth sharp temperature peaks and troughs. Their curvature deals up to 48 damage.", "Сглаживает пики и впадины температуры. Чем выше кривизна, тем сильнее урон, до 48.", (w, _, p) => {
    const t = (x, y) => w.field.temperatureAt(add(p, { x, y }));
    const mean = (t(48, 0) + t(-48, 0) + t(0, 48) + t(0, -48)) / 4;
    const delta = mean - t(0, 0);
    w.field.sculpt(p, 64, "heat", mean, "set");
    w.damageInRadius(p, 64, 6 + Math.min(42, Math.round(Math.abs(delta) / 2)), false, 0);
    w.rune("laplace", p, 64);
  }),
  action("curl", "kinetic", "rare", 18, "Rotor", "Ротор", "Harvest a vortex. Clockwise wind becomes heat, counterclockwise becomes frost. Deals up to 50 damage.", "Превращает вихрь по часовой стрелке в жар, а против — в мороз. Наносит до 50 урона.", (w, _, p) => {
    const wind = (x, y) => w.field.velocityAt(add(p, { x, y }));
    const spin = wind(24, 0).y - wind(-24, 0).y - wind(0, 24).x + wind(0, -24).x;
    w.field.sculpt(p, 76, "windX", 0, "set");
    w.field.sculpt(p, 76, "windY", 0, "set");
    w.field.heat(p, 72, spin * 32);
    w.damageInRadius(p, 72, 6 + Math.min(44, Math.round(Math.abs(spin) * 9)), false, 2);
    w.rune("curl", p, 72);
  }),
  action("rotate", "kinetic", "uncommon", 12, "Quarter turn", "Четверть оборота", "Read wind and gravity at the cursor. Turn both clockwise by 90° in the zone.", "Считывает ветер и притяжение у курсора. Поворачивает оба вектора в зоне на 90° по часовой стрелке.", (w, _, p) => {
    const g = w.field.gravityAt(p), v = w.field.velocityAt(p);
    w.field.sculpt(p, 120, "gravityX", -g.y, "set");
    w.field.sculpt(p, 120, "gravityY", g.x, "set");
    w.field.sculpt(p, 120, "windX", -v.y, "set");
    w.field.sculpt(p, 120, "windY", v.x, "set");
    w.rune("rotate", p, 120);
  }),
  action("imprint", "kinetic", "epic", 26, "Terrain stencil", "Оттиск", "Copy the rock and empty space around your origin onto the cursor. Reverse to copy a distant formation home.", "Копирует камень и пустоты вокруг мага под курсор. С Взаимностью переносит далёкий рельеф к вам.", (w, caster, p) => {
    const origin = caster.center();
    const cells = [];
    for (let y = -52;y <= 52; y += FIELD_CELL)
      for (let x = -52;x <= 52; x += FIELD_CELL) {
        if (x * x + y * y > 52 * 52)
          continue;
        const source = add(origin, { x, y });
        if (source.x < 0 || source.y < 0 || source.x >= ARENA_W || source.y >= ARENA_H)
          continue;
        cells.push({ pos: add(p, { x, y }), bond: w.field.cohesionAt(source) });
      }
    for (const cell of cells)
      w.field.sculpt(cell.pos, FIELD_CELL, "cohesion", cell.bond, "set");
    w.rune("imprint", p, 52);
  }),
  action("distill", "heat", "rare", 5, "Distillation", "Дистилляция", "Drain liquid water to recover up to 30 mana. Vapor yields nothing.", "Поглощает воду и восстанавливает до 30 маны. Пар не даёт маны.", (w, _, p) => {
    let water = 0;
    for (let y = -36;y <= 36; y += FIELD_CELL)
      for (let x = -36;x <= 36; x += FIELD_CELL)
        if (x * x + y * y <= 36 * 36)
          water += w.field.waterAt(add(p, { x, y }));
    w.field.sculpt(p, 72, "water", 0, "set");
    w.restoreMana(Math.min(30, Math.floor(water / 4)));
    w.rune("distill", p, 72);
  }),
  action("blink", "emitter", "common", 14, "Blink bolt", "Шаг сквозь свет", "Ride the bolt to its last safe point. Aim close to stop early.", "Переносит в последнюю свободную точку полёта. Дальность задаёт прицел.", bolt("blink")),
  action("drill", "emitter", "uncommon", 22, "Tunnel lance", "Бур", "Drill a passage through stone. The lance shatters on a foe for 24 damage.", "Сверлит ход в камне. При встрече с врагом раскалывается на 24 урона.", bolt("drill")),
  action("mend", "heat", "uncommon", 36, "Mending pool", "Живая вода", "Stand near the cast to heal 8 HP. Water adds up to 16 HP.", "Встаньте рядом с целью, чтобы вернуть 8 ОЗ. Вода даёт ещё до 16 ОЗ.", (w, _, p) => {
    const wet = steamYield(w.field, p);
    w.heal(p, 72, 8 + Math.round(16 * wet));
    w.field.sculpt(p, 72, "heat", 0, "set");
    w.rune("mend", p, 72);
  }),
  action("bridge", "kinetic", "common", 12, "Stone span", "Каменный мост", "Bind the air into a horizontal ledge under the cursor.", "Уплотняет воздух в горизонтальную опору под курсором.", (w, _, p) => {
    for (let x = -76;x <= 76; x += 8)
      w.field.sculpt(add(p, { x, y: 8 }), 18, "cohesion", 1, "set");
    w.rune("bridge", p, 75);
  }),
  action("bulwark", "kinetic", "uncommon", 18, "Palisade", "Частокол", "Raise a stone wall to intercept shots and shelter from currents.", "Создаёт стену, за которой можно укрыться от снарядов и ветра.", (w, _, p) => {
    for (let y = -68;y <= 68; y += 8)
      w.field.sculpt(add(p, { x: 0, y }), 21, "cohesion", 1, "set");
    w.rune("bulwark", p, 68);
  }),
  action("wormhole", "kinetic", "rare", 32, "Wormhole", "Кротовая нора", "Link your origin and the cursor. Bodies, shots, heat, pressure, wind and fluids cross both ways.", "Соединяет точку каста с курсором. В обе стороны проходят тела, снаряды, тепло, давление, ветер, вода и пар.", (w, caster, p) => w.field.link(caster.center(), p)),
  action("antigravity", "kinetic", "uncommon", 20, "Upside down", "Антигравитация", "Reverse both axes of gravity. Cast again at the center to turn them back.", "Меняет знак обеих компонент гравитации. Повторный каст в центре вернёт их обратно.", (w, _, p) => {
    w.field.sculpt(p, 162, "gravityY", -1, "scale");
    w.field.sculpt(p, 162, "gravityX", -1, "scale");
    w.rune("antigravity", p, 162);
  }),
  action("weight", "kinetic", "common", 16, "Crushing weight", "Гравитационный пресс", "Drive foes down and strengthen gravity. Deals up to 32 damage in high gravity.", "Давит врагов вниз и усиливает притяжение. В сильном поле наносит до 32 урона.", (w, _, p) => {
    const g = w.field.gravityAt(p);
    w.damageInRadius(p, 88, 8 + Math.min(24, Math.round(7 * Math.hypot(g.x, g.y))), false, 0);
    w.field.sculpt(p, 122, "gravityY", 1.7);
    w.rune("weight", p, 122);
  }),
  action("zero_g", "kinetic", "rare", 20, "Free fall", "Невесомость", "Cancel gravity around the caster and send out a repelling pressure front.", "Обнуляет гравитацию вокруг мага и отталкивает врагов фронтом давления.", (w, caster) => {
    const p = caster.center();
    w.field.sculpt(p, 182, "gravityX", 0, "set");
    w.field.sculpt(p, 182, "gravityY", 0, "set");
    w.field.blast(p, 100, 2, 0.3);
    w.damageInRadius(p, 110, 10, false, 7);
    w.rune("zero_g", p, 182);
  }),
  action("sideways", "kinetic", "common", 12, "Tilt axis", "Наклон оси", "Turn gravity sideways toward your aim. Bends falling shots.", "Направляет гравитацию вбок по прицелу. Искривляет траектории снарядов.", (w, caster, p) => {
    w.field.sculpt(p, 140, "gravityX", caster.mirrored ? -1.6 : 1.6, "set");
    w.field.sculpt(p, 140, "gravityY", 0, "set");
    w.rune("sideways", p, 140);
  }),
  action("stretch", "kinetic", "uncommon", 20, "Long mile", "Длинная миля", "Slow movement and shots to 30% at the center. Shots curve inward at the rim.", "В центре линзы тела и снаряды движутся с 30% скорости. На краю снаряды загибаются внутрь.", (w, _, p) => {
    w.field.sculpt(p, 172, "metric", 0.3, "set");
    w.rune("stretch", p, 172);
  }),
  action("fold", "kinetic", "uncommon", 16, "Fold space", "Складка", "Double movement and shot speed along your aim. The edges bend shots outward.", "Удваивает скорость тел и снарядов вдоль прицела. Края полосы отклоняют снаряды наружу.", (w, caster, p) => {
    const origin = caster.center(), axis = vec2Normalized(sub(p, origin));
    for (let d = 0;d <= 300; d += 40)
      w.field.sculpt(add(origin, mul(axis, d)), 56, "metric", 2, "set");
    w.rune("fold", origin, 56);
  }),
  action("reciprocal", "kinetic", "rare", 18, "Reciprocal", "Обратная метрика", "Halve speed in normal space, or invert an existing warp. Stronger warps deal more damage.", "В обычном пространстве вдвое замедляет движение, в искажённом обращает масштаб скорости. Чем сильнее искажение, тем выше урон.", (w, _, p) => {
    const scale = w.field.metricAt(p);
    w.damageInRadius(p, 90, 8 + Math.min(32, Math.round(30 * Math.abs(Math.log(scale)))), false, 3);
    const target = Math.abs(scale - 1) <= 0.1 ? 0.5 : 1 / scale;
    w.field.sculpt(p, 126, "metric", target, "set");
    w.rune("reciprocal", p, 126);
  }),
  action("flood", "heat", "common", 12, "Rain seed", "Ливень", "Condense water at the cursor. Freeze it, boil it or cast an arc through it.", "Собирает воду у курсора. Заморозьте её, вскипятите или пустите через неё дугу.", (w, _, p) => {
    w.field.sculpt(p, 60, "water", 1);
    w.rune("flood", p, 60);
  }),
  action("furnace", "heat", "uncommon", 16, "Heliostat", "Гелиостат", "Channel heat in a burning stripe. Boils water and melts ice. Avoid the stripe!", "Прожигает полосу, плавит лёд и кипятит воду. Не стойте в огне!", (w, _, p) => {
    for (let x = -88;x <= 88; x += 16)
      w.field.heat(add(p, { x, y: 0 }), 26, 75);
    w.rune("furnace", p, 90);
  }, true),
  action("siphon", "heat", "rare", 24, "Heat sink", "Теплоотвод", "Drain the temperature gradient. Convert extreme heat or cold into up to 18 HP.", "Выравнивает температуру. Жар или мороз превращаются в здоровье, до 18 ОЗ.", (w, caster, p) => {
    const amount = Math.min(18, Math.floor(Math.abs(w.field.temperatureAt(p)) / 6));
    w.field.sculpt(p, 116, "heat", 0, "set");
    w.heal(caster.center(), 64, amount);
    w.rune("siphon", p, 116);
  }),
  action("gust", "kinetic", "common", 8, "Slipstream", "Попутный ветер", "Blow a gust along your aim. Carry heat, droplets and shots with it.", "Порыв ветра вдоль прицела увлекает тепло, капли и снаряды.", (w, caster, p) => {
    const v = vec2Normalized(sub(p, caster.center()));
    w.field.sculpt(p, 130, "windX", 3 * v.x);
    w.field.sculpt(p, 130, "windY", 3 * v.y);
    w.damageInRadius(p, 66, 7, false, 0);
    w.rune("gust", p, 130);
  }),
  action("shear", "kinetic", "uncommon", 12, "Wind shear", "Сдвиг ветра", "Spend the local wind for up to 44 damage. Aim at a vent or the edge of a vortex.", "Поглощает ветер и наносит до 44 урона. Цельтесь в поток или край вихря.", (w, _, p) => {
    const v = w.field.velocityAt(p);
    const power = Math.min(36, Math.round(12 * Math.hypot(v.x, v.y)));
    w.damageInRadius(p, 68, 8 + power, false, 0.2 * power);
    w.field.sculpt(p, 96, "windX", 0, "set");
    w.field.sculpt(p, 96, "windY", 0, "set");
    w.rune("shear", p, 68);
  }),
  action("equilibrium", "kinetic", "uncommon", 26, "Equilibrium", "Равновесие", "Restore normal gravity, metric, wind, pressure and temperature around the caster.", "Восстанавливает гравитацию и метрику. Гасит ветер, давление и температуру вокруг мага.", (w, caster) => {
    const p = caster.center();
    for (const key of ["gravityX", "gravityY", "metric", "heat", "pressure", "windX", "windY"])
      w.field.sculpt(p, 140, key, key === "gravityY" || key === "metric" ? 1 : 0, "set");
    w.rune("equilibrium", p, 140);
  }),
  action("overpressure", "kinetic", "common", 15, "Pressure dome", "Купол давления", "Compress air until it blocks paths. The outgoing front deals 15 damage.", "Сжимает воздух до затвердевания. Фронт волны наносит 15 урона.", (w, _, p) => {
    w.field.sculpt(p, 84, "pressure", 1.15);
    w.damageInRadius(p, 84, 15, false, 5);
    w.rune("overpressure", p, 84);
  }),
  action("vacuum", "kinetic", "uncommon", 16, "Vacuum", "Вакуум", "Drop pressure to clear dense waves and pull foes in for 15 damage.", "Снижает давление, рассеивает плотные волны и стягивает врагов на 15 урона.", (w, _, p) => {
    w.field.sculpt(p, 118, "pressure", -0.8);
    w.field.blast(p, 118, -2.6, 0);
    w.damageInRadius(p, 118, 15, false, -7);
    w.rune("vacuum", p, 118);
  }),
  action("transduce", "heat", "rare", 20, "Transducer", "Преобразователь", "Swap pressure and heat. A hot spot becomes a shock, a vacuum becomes frost.", "Меняет местами давление и тепло. Жар превращается в удар, вакуум в мороз.", (w, _, p) => {
    const t = w.field.temperatureAt(p);
    const pressure = w.field.pressureAt(p);
    w.field.sculpt(p, 98, "pressure", t / 90, "set");
    w.field.sculpt(p, 98, "heat", pressure * 90, "set");
    w.damageInRadius(p, 80, Math.min(46, 8 + Math.abs(t / 4) + Math.abs(pressure * 16)), true, clamp(t / 12, -9, 9));
    w.rune("transduce", p, 98);
  }, true)
];
var SPELLS = [
  {
    id: "compression_sphere",
    school: "kinetic",
    rarity: "common",
    mana: 10,
    friendlyFire: false,
    name: { ru: "Сфера сжатия", en: "Compression sphere" },
    desc: {
      ru: "Стягивает врагов к курсору и наносит 12 урона.",
      en: "Pull foes toward the cursor for 12 damage."
    },
    cast: (w, _caster, target) => {
      w.field.blast(target, 60, -1.5, 0, 78);
      w.damageInRadius(target, 42, 12, false, -1.2);
      w.addEffect("implosion", target, 10, 60, 0);
    }
  },
  {
    id: "phase_discharge",
    school: "kinetic",
    rarity: "uncommon",
    mana: 14,
    friendlyFire: false,
    name: { ru: "Фазовый разряд", en: "Phase discharge" },
    desc: {
      ru: "Три импульса по 8 урона. Притягивает, отталкивает и снова притягивает.",
      en: "Three pulses for 8 each. Pull, push, then pull again."
    },
    cast: (w, _caster, target) => {
      w.addEffect("pulse", { ...target }, 36, 54, 3);
    }
  },
  {
    id: "vortex",
    school: "kinetic",
    rarity: "uncommon",
    mana: 16,
    friendlyFire: false,
    name: { ru: "Вихрь", en: "Vortex" },
    desc: {
      ru: "Вихрь на 1,5 с. Отклоняет снаряды и ранит врагов внутри.",
      en: "Spin the wind for 1.5s, deflecting shots and hurting foes inside."
    },
    cast: (w, _caster, target) => {
      w.addEffect("vortex", { ...target }, 75, 42, 1.8);
    }
  },
  {
    id: "shockwave",
    school: "kinetic",
    rarity: "rare",
    mana: 20,
    friendlyFire: false,
    name: { ru: "Ударная волна", en: "Shockwave" },
    desc: {
      ru: "Кольцо давления вокруг мага: 24 урона и сильный отброс.",
      en: "Pressure ring around the mage: 24 damage and heavy knockback."
    },
    cast: (w, caster, _target) => {
      const p = caster.center();
      w.field.blast(p, 90, 2.5, 0.45, 120);
      w.damageInRadius(p, 102, 24, false, 10);
      w.addEffect("impact", p, 10, 102, 0);
    }
  },
  {
    id: "spark",
    school: "heat",
    rarity: "common",
    mana: 8,
    friendlyFire: true,
    name: { ru: "Искра", en: "Spark" },
    desc: {
      ru: "Переносит тепло. Мороз может превратить искру в ледяную иглу.",
      en: "Carry heat through the air. Extreme cold can turn a spark into an ice needle."
    },
    cast: (w, caster, target) => {
      const from = caster.center();
      const dir = sub(target, from);
      const len = Math.hypot(dir.x, dir.y) || 1;
      w.spawnProjectile({
        kind: "heatbolt",
        pos: from,
        vel: mul(dir, 10 / len),
        ownerIsPlayer: caster.isPlayer,
        damage: 8,
        ttl: 70,
        radius: 18,
        heat: 45
      });
    }
  },
  {
    id: "ice_needle",
    school: "heat",
    rarity: "uncommon",
    mana: 12,
    friendlyFire: true,
    name: { ru: "Ледяная игла", en: "Ice needle" },
    desc: {
      ru: "Замораживает воду и замедляет врагов. Жар может превратить иглу в искру.",
      en: "Freeze water and chill foes. Extreme heat can turn an ice needle into a spark."
    },
    cast: (w, caster, target) => {
      const from = caster.center();
      const dir = sub(target, from);
      const len = Math.hypot(dir.x, dir.y) || 1;
      w.spawnProjectile({
        kind: "iceshard",
        pos: from,
        vel: mul(dir, 9 / len),
        ownerIsPlayer: caster.isPlayer,
        damage: 10,
        ttl: 80,
        radius: 24,
        heat: -60
      });
    }
  },
  {
    id: "heat_pump",
    school: "heat",
    rarity: "rare",
    mana: 18,
    friendlyFire: true,
    name: { ru: "Тепловой насос", en: "Heat pump" },
    desc: {
      ru: "2с качает тепло из зоны у курсора к магу: заморозка местности, жар вокруг вас.",
      en: "For 2s pumps heat from the cursor zone to you: freezes terrain, roasts around you."
    },
    cast: (w, _caster, target) => {
      w.addEffect("pump", { ...target }, 100, 60, 3);
    }
  },
  {
    id: "steam_blast",
    school: "heat",
    rarity: "epic",
    mana: 24,
    friendlyFire: true,
    name: { ru: "Паровой взрыв", en: "Steam blast" },
    desc: {
      ru: "Обжигает всех на 12–30 урона. Чем теплее и влажнее, тем мощнее взрыв.",
      en: "Scald everyone for 12–30 damage. Warm, wet ground yields a larger blast."
    },
    cast: (w, _caster, target) => {
      const yieldFraction = steamYield(w.field, target);
      const radius = 40 + 50 * yieldFraction;
      const dmg = 12 + 18 * yieldFraction;
      w.field.heat(target, radius, 60 + 60 * yieldFraction);
      w.field.blast(target, radius, 1 + yieldFraction, 0.6 + 0.6 * yieldFraction);
      w.damageInRadius(target, radius, dmg, true, 1.5);
      w.addEffect("impact", target, 10, radius, 1);
    }
  },
  {
    id: "bullet",
    school: "emitter",
    rarity: "common",
    mana: 10,
    friendlyFire: false,
    name: { ru: "Пуля", en: "Bullet" },
    desc: {
      ru: "Быстрый выстрел на 18 урона. Оставляет воздушный след.",
      en: "A fast shot for 18 damage. Leaves a wind trail."
    },
    cast: (w, caster, target) => {
      const from = caster.center();
      const dir = sub(target, from);
      const len = Math.hypot(dir.x, dir.y) || 1;
      w.spawnProjectile({
        kind: "bullet",
        pos: from,
        vel: mul(dir, 14 / len),
        ownerIsPlayer: caster.isPlayer,
        damage: 18,
        ttl: 90,
        radius: 0,
        heat: 0
      });
    }
  },
  {
    id: "laser",
    school: "emitter",
    rarity: "uncommon",
    mana: 30,
    friendlyFire: false,
    name: { ru: "Лазер", en: "Laser" },
    desc: {
      ru: "Луч на 40 урона гнётся в плотной среде и во льду. Нагревает воздух и камень.",
      en: "A 40-damage ray bends through dense air and ice. Heats the air and stone."
    },
    cast: castLaser
  },
  {
    id: "grenade",
    school: "emitter",
    rarity: "rare",
    mana: 20,
    friendlyFire: false,
    name: { ru: "Граната", en: "Grenade" },
    desc: {
      ru: "Летит по дуге, оставляя вихрь. Взрыв наносит 32 урона.",
      en: "Lob a grenade with a swirling wake. Explodes for 32 damage."
    },
    cast: (w, caster, target) => {
      const from = caster.center();
      const dir = sub(target, from);
      const distance = Math.hypot(dir.x, dir.y);
      const steps = clamp(Math.ceil(distance / 11), 8, 42);
      const speed = Math.min(1 / steps, 11 / (distance || 1));
      w.spawnProjectile({
        kind: "grenade",
        pos: from,
        vel: { x: dir.x * speed, y: dir.y * speed - GRENADE_GRAVITY * (steps + 1) / 2 },
        ownerIsPlayer: caster.isPlayer,
        damage: 32,
        ttl: 75,
        radius: 48,
        heat: 0
      });
    }
  },
  {
    id: "gravity_well",
    school: "kinetic",
    rarity: "rare",
    mana: 28,
    friendlyFire: true,
    name: { ru: "Сингулярность", en: "Gravity well" },
    desc: {
      ru: "Стягивает тела и снаряды на 1,6 с. Схлопывается на 32 урона. Заденет и вас!",
      en: "Draws in bodies and shots for 1.6s. Collapses for 32 damage, including you!"
    },
    cast: (w, _caster, target) => w.addEffect("well", target, 80, 146, 32)
  },
  {
    id: "chain_arc",
    school: "emitter",
    rarity: "rare",
    mana: 24,
    friendlyFire: false,
    name: { ru: "Цепная дуга", en: "Chain arc" },
    desc: {
      ru: "Бьёт до 4 целей на 18 урона. Дуга тянется по влажным путям.",
      en: "Strike up to 4 foes for 18 each. Arcs travel farther along damp paths."
    },
    cast: (w, caster, target) => {
      const remaining = [...w.enemyViews()];
      let from = caster.center(), tip = target;
      for (let jump = 0;jump < 4; jump++) {
        let best = -1;
        let cost = jump === 0 ? 96 : 180;
        for (let i = 0;i < remaining.length; i++) {
          const p = remaining[i].center();
          const resistance = jump === 0 ? vec2Dist(tip, p) : arcResistance(w.field, tip, p);
          if (resistance <= cost) {
            best = i;
            cost = resistance;
          }
        }
        if (best < 0) {
          if (jump === 0)
            w.addEffect("arc", target, 10, 0, 0, from);
          break;
        }
        const [hit] = remaining.splice(best, 1);
        tip = hit.center();
        hit.hit(18);
        w.field.blast(tip, 22, 1, 0.3);
        w.field.heat(tip, 24, 24);
        w.addEffect("arc", tip, 12 + jump * 3, 0, 0, from);
        from = tip;
      }
    }
  },
  {
    id: "ward",
    school: "kinetic",
    rarity: "uncommon",
    mana: 16,
    friendlyFire: false,
    name: { ru: "Отражатель", en: "Deflector" },
    desc: {
      ru: "Сфера у курсора на 2,4 с. Отражает вражеские снаряды и отталкивает врагов.",
      en: "Place a 2.4s barrier at the cursor. Return enemy shots and push foes away."
    },
    cast: (w, _caster, target) => w.addEffect("ward", target, 120, 88, 2)
  },
  {
    id: "excavate",
    school: "kinetic",
    rarity: "common",
    mana: 12,
    friendlyFire: false,
    name: { ru: "Разлом", en: "Fault line" },
    desc: {
      ru: "Пробивает платформы в точке курсора. Осколки наносят 16 урона.",
      en: "Break a hole through platforms at the cursor. Shrapnel deals 16 damage."
    },
    cast: (w, _caster, target) => {
      const p = {
        x: clamp(target.x, 52, ARENA_W - 56),
        y: clamp(target.y, 52, ARENA_H - 80)
      };
      w.field.carve(p, 48);
      w.field.blast(p, 60, 2, 0.35);
      w.damageInRadius(p, 60, 16, false, 5);
      w.addEffect("impact", p, 10, 60, 0);
    }
  },
  {
    id: "frost",
    school: "heat",
    rarity: "common",
    mana: 14,
    friendlyFire: true,
    name: { ru: "Абсолютный ноль", en: "Cold snap" },
    desc: {
      ru: "Замораживает область у курсора. 10 урона и сильное замедление внутри.",
      en: "Freeze the area at the cursor. Deal 10 damage and slow everyone inside."
    },
    cast: (w, _caster, target) => {
      w.field.heat(target, 92, -85);
      w.damageInRadius(target, 76, 10, true, 0);
      w.addEffect("impact", target, 10, 92, -1);
    }
  },
  {
    id: "inversion",
    school: "heat",
    rarity: "uncommon",
    mana: 16,
    friendlyFire: true,
    name: { ru: "Инверсия", en: "Inversion" },
    desc: {
      ru: "Меняет знак температуры и ветра. Чем жарче или холоднее в центре, тем сильнее взрыв.",
      en: "Reverse wind and temperature. Extreme heat or cold at the cursor fuels the blast."
    },
    cast: (w, _caster, target) => {
      const temp = w.field.temperatureAt(target);
      const x0 = Math.floor(target.x / FIELD_CELL) * FIELD_CELL;
      const y0 = Math.floor(target.y / FIELD_CELL) * FIELD_CELL;
      for (let y = -80;y <= 80; y += FIELD_CELL)
        for (let x = -80;x <= 80; x += FIELD_CELL) {
          if (x * x + y * y > 6400)
            continue;
          const p = { x: x0 + x, y: y0 + y };
          w.field.wake(p, w.field.velocityAt(p), -2);
          w.field.heat(p, FIELD_CELL, -2 * w.field.temperatureAt(p));
        }
      w.damageInRadius(target, 80, 10 + Math.min(42, Math.round(Math.abs(temp) * 0.6)), true, 0);
      w.addEffect("impact", target, 10, 80, -temp);
    }
  },
  {
    id: "corona",
    school: "emitter",
    rarity: "epic",
    mana: 30,
    friendlyFire: false,
    name: { ru: "Корона", en: "Corona" },
    desc: {
      ru: "Кольцо из 12 игл по 14 урона разлетается от мага. Прицел задаёт первую иглу.",
      en: "Fire a ring of 12 darts for 14 each. The first flies toward the cursor."
    },
    cast: (w, caster, target) => {
      const from = caster.center();
      const direction = Math.atan2(target.y - from.y, target.x - from.x);
      for (let i = 0;i < 12; i++) {
        const a = direction + Math.PI * i / 6;
        w.spawnProjectile({
          kind: "bullet",
          pos: from,
          vel: { x: Math.cos(a) * 11, y: Math.sin(a) * 11 },
          ownerIsPlayer: caster.isPlayer,
          damage: 14,
          ttl: 55,
          radius: 0,
          heat: 0
        });
      }
    }
  },
  {
    id: "mine",
    school: "emitter",
    rarity: "uncommon",
    mana: 18,
    friendlyFire: false,
    name: { ru: "Мина давления", en: "Pressure mine" },
    desc: {
      ru: "Ловушка у курсора. Взрыв на 34 урона при сближении врага или через 4 с.",
      en: "Lay a trap at the cursor. Detonates for 34 damage near a foe or after 4s."
    },
    cast: (w, _caster, target) => w.addEffect("mine", target, 200, 42, 34)
  },
  ...FIELD_SPELLS,
  {
    id: "echo",
    school: "meta",
    rarity: "uncommon",
    mana: 12,
    friendlyFire: false,
    name: { ru: "Эхо", en: "Echo" },
    desc: { ru: "Повторяет следующее заклинание через 0,32 с.", en: "Repeat the next spell after 0.32s." },
    cast: () => {}
  },
  {
    id: "fork",
    school: "meta",
    rarity: "rare",
    mana: 22,
    friendlyFire: false,
    name: { ru: "Расщепление", en: "Trisect" },
    desc: { ru: "Копирует следующее заклинание под углами ±12°.", en: "Copy the next spell to both sides at ±12°." },
    cast: () => {}
  },
  {
    id: "focus",
    school: "meta",
    rarity: "common",
    mana: 4,
    friendlyFire: false,
    name: { ru: "Фокус", en: "Focus" },
    desc: { ru: "Смещает следующую цель к ближайшему к курсору врагу в радиусе 220.", en: "Snap the next target to the nearest foe within 220 px of the cursor." },
    cast: () => {}
  },
  {
    id: "relay",
    school: "meta",
    rarity: "uncommon",
    mana: 8,
    friendlyFire: false,
    name: { ru: "Ретранслятор", en: "Relay" },
    desc: { ru: "Следующий каст исходит из точки на 80 пикселей выше курсора.", en: "Cast the next spell from 80 px above the cursor." },
    cast: () => {}
  },
  {
    id: "mirror",
    school: "meta",
    rarity: "common",
    mana: 10,
    friendlyFire: false,
    name: { ru: "Симметрия", en: "Mirror" },
    desc: { ru: "Дублирует следующее заклинание по другую сторону мага.", en: "Duplicate the next spell on the opposite side of the caster." },
    cast: () => {}
  },
  operator("duet", "common", 8, "Superposition", "Суперпозиция", "Cast the next two actions together. Both spend mana.", "Выпускает сразу два следующих заклинания. Мана тратится на оба."),
  operator("trigger", "uncommon", 6, "Impact trigger", "Спуск", "Load action two into action one. Fires once on impact or expiry. Instant casts trigger at the cursor.", "Вкладывает второй каст в первый. Выпускает при ударе или затухании снаряда, для мгновенных — у курсора."),
  operator("repeat", "rare", 22, "Pulse train", "Очередь", "Cast three times, 0.18 s apart. Echo can double the volley.", "Три каста с интервалом 0,18 с. Эхо удваивает очередь."),
  operator("extend", "common", 8, "Long life", "Долголетие", "Double the lifetime of shots and timed zones.", "Удваивает время жизни снарядов и длительность зон."),
  operator("fuse", "common", 3, "Short fuse", "Короткий фитиль", "Reduce shot and zone lifetime to one third. Useful for mines and gravity wells.", "Сокращает время жизни снарядов и зон втрое. Полезно для мин и сингулярностей."),
  operator("seek", "uncommon", 9, "Pursuit", "Наведение", "Shots steer toward the nearest foe within 220 px.", "Снаряды доворачивают к ближайшему врагу в радиусе 220 пикселей."),
  operator("bounce", "uncommon", 6, "Reflection", "Рикошет", "Shots reflect off two solid surfaces before breaking.", "Снаряды дважды отскакивают от твёрдых поверхностей."),
  operator("detonate", "rare", 14, "Aftershock", "Афтершок", "Each shot releases a pressure burst on impact for 12 extra damage.", "При ударе каждый снаряд создаёт волну давления на 12 урона."),
  operator("quicken", "common", 4, "Impulse", "Ускорение", "Launch projectiles at 1.6 times normal speed.", "Повышает начальную скорость снарядов в 1,6 раза."),
  operator("wide", "uncommon", 10, "Dilation", "Расширение", "Widen timed zones and projectile blasts by 50%.", "Увеличивает радиус длительных зон и взрывов снарядов на 50%."),
  operator("self", "common", 2, "Identity", "Тождество", "Target the caster’s origin. Order with Relay changes the result.", "Переносит цель к точке каста. Порядок с ретранслятором важен."),
  operator("orbit", "rare", 18, "Quadrature", "Квадратура", "Cast in four directions around the origin at 90° intervals.", "Кастует в четырёх направлениях от источника с шагом в 90°."),
  operator("reverse", "common", 5, "Reciprocity", "Взаимность", "Exchange origin and destination. Shots fly back toward you.", "Меняет местами цель и источник. Снаряды летят обратно к вам.")
];
function spellById(id) {
  return SPELLS.find((s) => s.id === id);
}
var RARITY_WEIGHT = {
  common: 0.5,
  uncommon: 0.3,
  rare: 0.15,
  epic: 0.05
};

// src/wand.ts
var MANA_MAX = 100;
var MANA_REGEN_PER_TICK = 0.8;
function previewWand({ slots }) {
  const actions = [];
  let pending = [];
  for (let slot = 0;slot < slots.length; slot++) {
    const spell = spellById(slots[slot] ?? "");
    if (!spell)
      continue;
    if (spell.school === "meta") {
      pending.push(spell.id);
      continue;
    }
    actions.push({ spellId: spell.id, slot, modifiers: pending, mana: spell.mana });
    pending = [];
  }
  if (!actions.length)
    return [];
  actions[0].modifiers.unshift(...pending);
  const binding = (id) => id === "trigger" || id === "duet";
  const paired = (a) => a.modifiers.some(binding);
  const start = actions.findIndex((a) => !paired(a)) + 1;
  const order = [...actions.slice(start), ...actions.slice(0, start)];
  const groups = [];
  for (let i = 0;i < order.length; i++) {
    const a = order[i];
    const binder = a.modifiers.findLast(binding);
    const payload = binder && order[i + 1];
    a.modifiers = [...new Set(a.modifiers.filter((id) => !binding(id) || payload && id === binder))];
    for (const id of a.modifiers)
      a.mana += spellById(id).mana;
    if (payload) {
      i++;
      const mods = [...new Set(payload.modifiers.filter((id) => !binding(id)))];
      a.extra = { spellId: payload.spellId, slot: payload.slot };
      if (mods.length)
        a.extra.modifiers = mods;
      a.mana += payload.mana;
      for (const id of mods)
        a.mana += spellById(id).mana;
    }
    groups.push(a);
  }
  return groups.sort((a, b) => a.slot - b.slot);
}
function previewCast(wand, maxMana = Infinity) {
  const groups = previewWand(wand).filter((a) => a.mana <= maxMana);
  return groups.find((a) => a.slot >= wand.cursor) ?? groups[0] ?? null;
}
var WAND_PRICE = { 4: 60, 6: 140, 8: 260 };
function wandPrice(size) {
  size = Math.max(4, Math.ceil(size / 2) * 2);
  return WAND_PRICE[size] ?? WAND_PRICE[8] + 120 * ((size - 8) / 2);
}

class RunState {
  gold = 150;
  attempts = 3;
  round = 1;
  hp = 100;
  regen = 0;
  speed = 7;
  maxMana = MANA_MAX;
  manaRegen = MANA_REGEN_PER_TICK;
  imported = false;
  debug = false;
  debugField = 0;
  biome = 0;
  perks = [];
  mana = MANA_MAX;
  activeWand = 0;
  wands = [{ slots: ["bullet", "compression_sphere", null, null], cursor: 0 }];
  inventory = ["echo", "trigger", "blink", "antigravity", "bridge"];
  wandSlots = 4;
  stars = [];
  hpLostThisRound = false;
  diedThisRound = false;
  addWand() {
    this.wands.push({ slots: Array(this.wandSlots).fill(null), cursor: 0 });
  }
  get activeWandObj() {
    return this.wands[this.activeWand];
  }
  tickMana() {
    this.mana = Math.min(this.maxMana, this.mana + this.manaRegen);
  }
  resetCombatState() {
    this.mana = this.maxMana;
    this.hpLostThisRound = false;
    this.diedThisRound = false;
  }
  castNext(wandIdx) {
    const wand = this.wands[wandIdx];
    const plan = previewCast(wand, this.maxMana);
    if (!plan || this.mana < plan.mana)
      return null;
    this.mana -= plan.mana;
    wand.cursor = ((plan.extra?.slot ?? plan.slot) + 1) % wand.slots.length;
    return plan;
  }
  totalStars() {
    return this.stars.reduce((a, b) => a + b, 0);
  }
  roundsCleared() {
    return this.stars.filter((s) => s > 0).length;
  }
}

// src/enemies.ts
var ARCHETYPES = {
  spearman: {
    id: "spearman",
    name: { ru: "Копейщик", en: "Spearman" },
    color: "#d08050",
    hp: 30,
    speed: 3.2,
    body: { x: 24, y: 42 },
    flying: false,
    gold: 8,
    heatDamageMult: 1,
    damage: 10,
    windup: 24,
    recovery: 46,
    attackRange: 158,
    radius: 0
  },
  swarmer: {
    id: "swarmer",
    name: { ru: "Роевик", en: "Swarmer" },
    color: "#e0d060",
    hp: 10,
    speed: 5,
    body: { x: 15, y: 27 },
    flying: false,
    gold: 3,
    heatDamageMult: 1,
    damage: 4,
    windup: 15,
    recovery: 38,
    attackRange: 116,
    radius: 0
  },
  crossbowman: {
    id: "crossbowman",
    name: { ru: "Арбалетчик", en: "Crossbowman" },
    color: "#70a0e0",
    hp: 25,
    speed: 3,
    body: { x: 24, y: 42 },
    flying: false,
    gold: 10,
    heatDamageMult: 1,
    damage: 8,
    windup: 25,
    recovery: 65,
    attackRange: 510,
    radius: 0
  },
  flyer: {
    id: "flyer",
    name: { ru: "Летун", en: "Flyer" },
    color: "#80e0d0",
    hp: 15,
    speed: 4.5,
    body: { x: 21, y: 21 },
    flying: true,
    gold: 6,
    heatDamageMult: 1,
    damage: 8,
    windup: 22,
    recovery: 52,
    attackRange: 260,
    radius: 0
  },
  golem: {
    id: "golem",
    name: { ru: "Голем", en: "Golem" },
    color: "#909098",
    hp: 90,
    speed: 1.6,
    body: { x: 36, y: 54 },
    flying: false,
    gold: 25,
    heatDamageMult: 2,
    damage: 20,
    windup: 42,
    recovery: 62,
    attackRange: 272,
    radius: 106
  },
  mage_operator: {
    id: "mage_operator",
    name: { ru: "Маг-оператор", en: "Mage operator" },
    color: "#c070e0",
    hp: 22,
    speed: 2.8,
    body: { x: 24, y: 42 },
    flying: false,
    gold: 12,
    heatDamageMult: 1,
    damage: 6,
    windup: 36,
    recovery: 80,
    attackRange: 452,
    radius: 76
  }
};
function hpScale(round) {
  return 1 + 0.15 * (round - 1);
}
function dmgScale(round) {
  return 1 + 0.1 * (round - 1);
}
function makeEnemy(archetype, round, pos) {
  const def = ARCHETYPES[archetype];
  const hp = Math.round(def.hp * hpScale(round));
  const body = new Body(pos, def.body, hp, def.flying);
  body.walkSpeed = def.speed;
  const phase = Math.floor(Math.abs(pos.x * 13 + pos.y * 7)) % 180;
  return {
    archetype,
    hp,
    body,
    age: 0,
    phase,
    flank: phase % 2 ? 1 : -1,
    state: "idle",
    stateTicks: 0,
    target: body.center(),
    dash: { x: 0, y: 0 },
    route: [],
    replanAt: 0,
    lastAttackAt: 0,
    dodgeAt: -125
  };
}
function walk(b, dx) {
  b.goingLeft = dx < -1;
  b.goingRight = dx > 1;
}
var STEP = 16;
var COLS = Math.ceil(ARENA_W / STEP);
var ROWS = Math.ceil(ARENA_H / STEP);
var queue = new Int32Array(COLS * ROWS);
var parent = new Int32Array(queue.length);
var steps = new Int32Array(queue.length);
var directions = [1, -1, -COLS, COLS];
function plan(ctx, e, def) {
  const b = e.body.boundingBox;
  const p = ctx.player.center();
  const pos = e.body.center();
  const archer = e.archetype === "crossbowman";
  const mage = e.archetype === "mage_operator";
  const melee = !archer && !mage;
  const preferred = mage ? 342 : archer ? 362 : def.attackRange - 30;
  const allies = ctx.enemies.filter((a) => a !== e && a.archetype === e.archetype && !a.body.dead);
  const stations = allies.map((a) => a.route[0] ?? a.body.center());
  const flank = e.archetype === "swarmer" && allies.length && ctx.enemies.indexOf(e) % 2;
  const start = Math.max(0, Math.floor(b.y / STEP)) * COLS + Math.floor(b.x / STEP);
  const x0 = b.x % STEP, y0 = b.y % STEP;
  const center = (i) => ({
    x: x0 + i % COLS * STEP + b.w / 2,
    y: y0 + Math.floor(i / COLS) * STEP + b.h / 2
  });
  let score = Infinity, best = start;
  parent.fill(-1);
  queue[0] = start;
  parent[start] = start;
  steps[start] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const i = queue[head++];
    const here = center(i);
    const x = here.x - b.w / 2, y = here.y - b.h / 2;
    const cost = steps[i] * STEP * (melee ? 0.2 : 0.32);
    if (cost > score + 50)
      break;
    for (const dir of directions) {
      const j = i + dir;
      if (j < 0 || j >= parent.length || parent[j] !== -1)
        continue;
      if (dir === -1 && i % COLS === 0 || dir === 1 && j % COLS === 0)
        continue;
      const next = center(j);
      const nx = next.x - b.w / 2, ny = next.y - b.h / 2;
      if (nx < 0 || ny < 0 || nx + b.w >= ARENA_W || ny + b.h >= ARENA_H || ctx.field.isSolidRect(rect({ x: nx, y: ny }, b.w, b.h))) {
        parent[j] = -2;
        continue;
      }
      parent[j] = i;
      steps[j] = steps[i] + 1;
      queue[tail++] = j;
    }
    const feet = y + b.h;
    if (!ctx.field.isSolidRect(rect({ x: here.x - 3, y: feet + 1 }, 6, STEP - 1)))
      continue;
    while (here.y - y < b.h / 2 + STEP && !ctx.field.isSolidRect(rect({ x, y: here.y + b.h / 2 + 1 }, b.w, 0)))
      here.y++;
    const dx = here.x - p.x, dy = here.y - p.y;
    const range = Math.hypot(dx, dy);
    let value = cost + Math.abs(range - preferred);
    if (melee) {
      value += 3 * Math.abs(dy);
      if (flank && dx * (pos.x - p.x) > 0)
        value += 130;
    } else {
      if (range < 195)
        value += 300;
      value += Math.min(120, Math.abs(dy + 90) * 0.52);
      if (e.lastAttack && vec2Dist(here, e.lastAttack) < 96)
        value += 165;
    }
    if (range > def.attackRange)
      value += 150;
    if (value >= score)
      continue;
    const t = ctx.field.temperatureAt(here);
    value += Math.max(0, Math.abs(t) - 9) * 5;
    for (const a of stations) {
      value += Math.max(0, (melee ? 68 : 170) - vec2Dist(here, a)) * 1.7;
      if (!melee && (a.x - p.x) * dx > 0)
        value += 120;
    }
    if (value >= score)
      continue;
    const exposed = canSee(ctx.field, here, p);
    if (exposed === mage)
      value += mage ? 110 : 660;
    if (value < score) {
      score = value;
      best = i;
    }
  }
  e.route = [];
  for (let i = best;i !== start; i = parent[i])
    e.route.push(center(i));
  e.replanAt = e.age + 28 + e.phase % 11;
}
function advance(ctx, e, def, to) {
  const b = e.body;
  if (b.onGround && b.flyEnergy < 28)
    return;
  if (e.age >= e.replanAt)
    plan(ctx, e, def);
  const p = b.center();
  const box = b.boundingBox;
  const limit = Math.max(0, e.route.length - 9);
  for (let i = limit;i < e.route.length; i++) {
    const d = sub(e.route[i], p);
    if (i < e.route.length - 1 && ctx.field.isSolidRect({
      x: box.x + Math.min(0, d.x),
      y: box.y + Math.min(0, d.y),
      w: box.w + Math.abs(d.x),
      h: box.h + Math.abs(d.y)
    }))
      continue;
    e.route.length = i + 1;
    if (Math.abs(d.x) < b.walkSpeed && Math.abs(d.y) < STEP) {
      e.route.pop();
      i = Math.max(-1, e.route.length - 3);
      continue;
    }
    if (Math.abs(d.x) > b.walkSpeed * 0.55)
      walk(b, d.x);
    b.jumpHeld = d.y < -9;
    return;
  }
  const range = Math.hypot(to.x, to.y);
  if (b.onGround && range < Math.min(140, def.attackRange * 0.52))
    walk(b, -(Math.sign(to.x) || e.flank) * 10);
  else if (b.onGround && (range > def.attackRange || !def.radius && !canSee(ctx.field, p, ctx.player.center())))
    walk(b, to.x);
}
function canSee(field, from, to) {
  const dir = vec2Normalized(sub(to, from));
  const distance = vec2Dist(to, from);
  for (let i = 4;i < distance; i += 4)
    if (field.isSolid(add(from, mul(dir, i))))
      return false;
  return true;
}
function dodge(ctx, e) {
  if (ctx.round < 2 || e.archetype !== "swarmer" && e.archetype !== "crossbowman")
    return false;
  const elapsed = e.age - e.dodgeAt;
  if (elapsed < 8)
    return true;
  if (elapsed < 125 || !e.body.onGround)
    return false;
  const b = e.body.boundingBox;
  for (const shot of ctx.projectiles) {
    if (!shot.ownerIsPlayer || Math.abs(shot.vel.x) < 3)
      continue;
    const d = sub(e.body.center(), shot.pos);
    const t = d.x / shot.vel.x;
    if (t < 9 || t > 16 || Math.abs(shot.vel.y * t - d.y) > b.h / 2)
      continue;
    if (!ctx.field.isSolidRect({ ...b, y: b.y - 72, h: 72 })) {
      e.dodgeAt = e.age;
      return true;
    }
  }
  return false;
}
function prepare(ctx, e, def, to) {
  const b = e.body;
  const face = Math.sign(to.x) || (b.center().x < ARENA_W / 2 ? -1 : 1);
  b.mirrored = face < 0;
  if (dodge(ctx, e)) {
    b.jumpHeld = true;
    return;
  }
  const range = Math.hypot(to.x, to.y);
  const runner = e.archetype === "spearman" || e.archetype === "swarmer";
  const ranged = e.archetype === "crossbowman" || e.archetype === "mage_operator";
  const ready = e.age >= 24 + e.phase % 34 && !ctx.enemies.some((other) => other.state === "windup" && ARCHETYPES[other.archetype].windup - other.stateTicks < 10);
  const visible = def.radius > 0 || def.flying || b.onGround && canSee(ctx.field, b.center(), ctx.player.center());
  const aligned = !runner || Math.abs(to.y) < (b.boundingBox.h + ctx.player.boundingBox.h) * 0.45;
  const inReach = range <= def.attackRange;
  const sameSide = runner && ctx.enemies.some((a) => a !== e && (a.state === "windup" || a.state === "lunge") && (a.archetype === "spearman" || a.archetype === "swarmer") && (ctx.player.center().x - a.body.center().x) * to.x > 0);
  const minRange = ranged ? 165 : def.flying ? 110 : runner ? 46 : 0;
  const enoughSpace = range >= minRange || e.age - e.lastAttackAt > 180;
  if (e.state === "idle" && ready && inReach && visible && aligned && enoughSpace && !sameSide) {
    b.flyVelocity = { x: 0, y: 0 };
    e.state = "windup";
    e.stateTicks = def.windup;
    e.route = [];
    e.lastAttack = b.center();
    e.lastAttackAt = e.age;
    e.target = ctx.player.center();
    if (runner) {
      const speed = e.archetype === "spearman" ? 12 : 10;
      e.dash = { x: face * speed, y: 0 };
      e.target = add(b.center(), mul(e.dash, 14));
    } else if (def.flying) {
      const dir = range > 0 ? vec2Normalized(to) : { x: face, y: 0 };
      e.dash = mul(dir, 13);
      e.target = add(b.center(), mul(e.dash, 21));
    } else if (e.archetype === "crossbowman") {
      e.target.x += (Number(ctx.player.goingRight) - Number(ctx.player.goingLeft)) * 56;
    }
    return;
  }
  if (e.archetype === "swarmer" && e.state === "recover" && e.stateTicks > 22) {
    b.walkSpeed = 8;
    walk(b, e.dash.x);
    b.mirrored = e.dash.x < 0;
    return;
  }
  if (def.flying) {
    const angle = (e.age + e.phase) * 0.035;
    const target = ctx.player.center();
    target.x = clamp(target.x + e.flank * (160 + 54 * Math.sin(angle)), 50, ARENA_W - 50);
    target.y = clamp(target.y - 145 + 48 * Math.cos(angle), 60, ARENA_H - 80);
    b.flyVelocity = add(b.flyVelocity, mul(vec2Normalized(sub(target, b.center())), def.speed));
  } else if (e.archetype === "golem") {
    const box = b.boundingBox;
    if (Math.abs(to.x) > 235 || range > def.attackRange && Math.abs(to.x) > 160) {
      walk(b, to.x);
      const x = b.center().x + face * (box.w / 2 + 5);
      if (ctx.field.isSolidRect(rect({ x, y: box.y }, 4, box.h)))
        for (let y = box.y;y <= box.y + box.h; y += 16)
          ctx.field.carve({ x, y }, 16);
    } else if (Math.abs(to.x) < 150)
      walk(b, -face * 10);
    if (range > def.attackRange && Math.abs(to.y) > 128) {
      b.jumpHeld = to.y < 0;
      const y = b.jumpHeld ? box.y - 6 : box.y + box.h + 6;
      if (ctx.field.isSolidRect(rect({ x: box.x, y }, box.w, 4)))
        for (let x = box.x;x <= box.x + box.w; x += 12)
          ctx.field.carve({ x, y }, 16);
    }
  } else if (runner && aligned && visible && range <= def.attackRange && (e.state === "recover" || sameSide || range < 74)) {
    if (range < def.attackRange - 18)
      walk(b, -face * 10);
  } else {
    advance(ctx, e, def, to);
  }
}
function recover(e, def) {
  e.state = "recover";
  e.stateTicks = def.recovery;
  e.flank *= -1;
  e.replanAt = e.age;
}
function release(ctx, e, def, damage) {
  const from = e.body.center();
  if (e.archetype === "crossbowman") {
    const dir = vec2Normalized(sub(e.target, from));
    ctx.shoot({
      kind: "bolt",
      pos: from,
      vel: mul(dir, 10),
      ownerIsPlayer: false,
      damage,
      ttl: 75,
      radius: 0,
      heat: 0
    });
  } else if (def.radius > 0) {
    const slam = e.archetype === "golem";
    ctx.field.blast(e.target, def.radius, slam ? 2.5 : 1.3, 0.45);
    if (slam) {
      const x = clamp(e.target.x, 64, ARENA_W - 65);
      const y = clamp(e.target.y, 64, ARENA_H - 89);
      ctx.field.carve({ x, y }, 60);
    } else {
      ctx.field.heat(e.target, def.radius, 100);
    }
    if (vec2Dist(ctx.player.center(), e.target) <= def.radius) {
      ctx.hit(damage);
      ctx.player.applyKnockback({ x: Math.sign(e.target.x - from.x) * (slam ? 10 : 4), y: slam ? -13 : -4 });
    }
  } else {
    e.state = "lunge";
    e.stateTicks = def.flying ? 21 : 14;
    return;
  }
  recover(e, def);
}
function separate(ctx, e) {
  const b = e.body;
  const p = b.center();
  let push = 0;
  for (const other of ctx.enemies) {
    if (other === e || other.body.dead || other.body.flying !== b.flying)
      continue;
    const delta = sub(p, other.body.center());
    const reach = 16 + (b.boundingBox.w + other.body.boundingBox.w) / 2;
    if (Math.abs(delta.y) >= reach || Math.abs(delta.x) >= reach)
      continue;
    const side = Math.sign(delta.x) || (ctx.enemies.indexOf(e) < ctx.enemies.indexOf(other) ? -1 : 1);
    push += side * (reach - Math.abs(delta.x)) * 0.4;
  }
  if (b.flying)
    b.flyVelocity.x += clamp(push, -4, 4);
  else if (push)
    b.separateHorizontally(ctx.field, clamp(push, -5, 5));
}
function updateEnemy(ctx, e) {
  if (e.body.dead)
    return;
  const def = ARCHETYPES[e.archetype];
  const b = e.body;
  const damage = Math.round(def.damage * dmgScale(ctx.round));
  const to = sub(ctx.player.center(), b.center());
  b.walkSpeed = def.speed;
  b.goingLeft = b.goingRight = b.jumpHeld = false;
  b.flyVelocity = { x: 0, y: 0 };
  e.age++;
  if (e.state === "windup" && --e.stateTicks <= 0)
    release(ctx, e, def, damage);
  if (e.state === "lunge") {
    if (def.flying) {
      b.flyVelocity = { ...e.dash };
    } else {
      b.walkSpeed = Math.abs(e.dash.x);
      walk(b, e.dash.x);
    }
  } else if (e.state !== "windup") {
    if (e.state === "recover" && --e.stateTicks <= 0)
      e.state = "idle";
    separate(ctx, e);
    prepare(ctx, e, def, to);
  }
  b.update(ctx.field);
  if (e.state === "lunge") {
    const hit = rectIntersects(b.boundingBox, ctx.player.boundingBox);
    if (hit) {
      ctx.hit(damage);
      ctx.player.applyKnockback({ x: e.dash.x * 0.65, y: -5 });
    }
    if (hit || --e.stateTicks <= 0)
      recover(e, def);
  }
}
function spawnPosition(field, player, enemies, archetype, point, index, random) {
  const { body: size, flying } = ARCHETYPES[archetype];
  const p = player.center();
  const ranged = archetype === "crossbowman" || archetype === "mage_operator";
  const preferred = point === 0 || index % 2 ? -1 : 1;
  const targetX = (ranged ? 382 : 330) + 52 * random;
  const targetY = flying ? -155 : ranged ? -94 : 0;
  let best = Infinity;
  let result = {
    x: clamp(p.x + preferred * targetX, 4, ARENA_W - size.x - 4),
    y: clamp(p.y + targetY, 4, ARENA_H - size.y - 28)
  };
  for (const side of [preferred, -preferred]) {
    for (let d = 176;d <= 560; d += 32) {
      const x = Math.round(p.x + side * d - size.x / 2);
      if (x < 4 || x + size.x >= ARENA_W - 4)
        continue;
      const ymin = Math.max(4, Math.floor(p.y) - 320);
      const ymax = Math.min(ARENA_H - size.y - 25, p.y + 250);
      for (let y = ymin;y <= ymax; y += 16) {
        const pos = { x, y };
        const box = rect(pos, size.x, size.y);
        if (field.isSolidRect(box))
          continue;
        const dy = y + size.y / 2 - p.y;
        const distance = Math.hypot(d, dy);
        let score = Math.abs(d - targetX) + Math.abs(dy - targetY) + (side === preferred ? 0 : 125);
        if (distance < 250)
          score += 380;
        if (!flying && !field.isSolidRect({ x, y: y + size.y + 1, w: size.x, h: 15 }))
          score += 260;
        if (score >= best)
          continue;
        const center = add(pos, mul(size, 0.5));
        score += Math.abs(field.temperatureAt(center)) * 4;
        for (const e of enemies)
          score += Math.max(0, 94 - vec2Dist(center, e.body.center())) * 4;
        if (score < best) {
          best = score;
          result = pos;
        }
      }
    }
  }
  return result;
}
var WAVES = [
  [
    { delayTicks: 0, spawn: [
      { archetype: "spearman", count: 1, point: 1 },
      { archetype: "crossbowman", count: 1, point: 2 }
    ] },
    { delayTicks: 180, spawn: [
      { archetype: "spearman", count: 1, point: 0 },
      { archetype: "swarmer", count: 2, point: 1 }
    ] }
  ],
  [
    { delayTicks: 0, spawn: [
      { archetype: "swarmer", count: 4, point: 1 },
      { archetype: "flyer", count: 1, point: 3 }
    ] },
    { delayTicks: 200, spawn: [
      { archetype: "spearman", count: 2, point: 0 },
      { archetype: "crossbowman", count: 1, point: 2 }
    ] }
  ],
  [
    { delayTicks: 0, spawn: [
      { archetype: "crossbowman", count: 2, point: 2 },
      { archetype: "spearman", count: 2, point: 1 }
    ] },
    { delayTicks: 165, spawn: [{ archetype: "swarmer", count: 4, point: 0 }] },
    { delayTicks: 330, spawn: [{ archetype: "mage_operator", count: 1, point: 2 }] }
  ],
  [
    { delayTicks: 0, spawn: [
      { archetype: "flyer", count: 3, point: 3 },
      { archetype: "mage_operator", count: 1, point: 2 }
    ] },
    { delayTicks: 180, spawn: [
      { archetype: "crossbowman", count: 2, point: 2 },
      { archetype: "spearman", count: 2, point: 0 }
    ] },
    { delayTicks: 360, spawn: [{ archetype: "flyer", count: 2, point: 3 }] }
  ],
  [
    { delayTicks: 0, spawn: [
      { archetype: "golem", count: 1, point: 1 },
      { archetype: "crossbowman", count: 2, point: 2 }
    ] },
    { delayTicks: 180, spawn: [
      { archetype: "mage_operator", count: 2, point: 2 },
      { archetype: "swarmer", count: 3, point: 0 }
    ] },
    { delayTicks: 390, spawn: [
      { archetype: "golem", count: 1, point: 0 },
      { archetype: "flyer", count: 2, point: 3 },
      { archetype: "spearman", count: 1, point: 1 }
    ] }
  ]
];

// src/world.ts
var HEAT_DMG_THRESHOLD = 20;
var COLD_DMG_THRESHOLD = -10;
var HEAT_DPS = 0.02;
var COLD_DPS = 0.015;
var PLAYER_SPAWN = { x: 100, y: 353 };

class World {
  field;
  run;
  round;
  player;
  enemies = [];
  projectiles = [];
  effects = [];
  outcome = null;
  mouse = { x: 480, y: 270 };
  showVectors = false;
  goldEarned = 0;
  ticks = 0;
  rng;
  packs = [];
  playerCaster;
  constructor(field, run, round, rng = Math.random) {
    this.field = field;
    this.run = run;
    this.round = round;
    this.rng = rng;
    this.player = new Body(PLAYER_SPAWN, { x: 24, y: 42 }, run.hp);
    if (round > 1) {
      const [x, y] = [[1210, 230], [790, 810], [1420, 666], [988, 912]][(round - 2) % 4];
      search:
        for (let d = 0;d <= 240; d += 16) {
          for (const dx of [d, -d])
            for (let yy = y - 32;yy < y + 140; yy += 4) {
              const box = { x: x + dx - 12, y: yy - 21, w: 24, h: 42 };
              if (field.isSolidRect({ ...box, y: box.y + 4 }) && this.player.teleport(field, { x: x + dx, y: yy }))
                break search;
            }
        }
    }
    this.playerCaster = {
      isPlayer: true,
      center: () => this.player.center(),
      mirrored: false
    };
    for (const pack of WAVES[Math.min(round, WAVES.length) - 1])
      this.packs.push({ ...pack });
  }
  frozen = false;
  practice = false;
  practiceDamage = 0;
  practiceDps = 0;
  dummyHits = new Map;
  damageWindow = new Float64Array(50);
  static training(source) {
    const run = Object.assign(new RunState, source);
    run.wands = source.wands.map((w) => ({ slots: [...w.slots], cursor: 0 }));
    run.activeWand = source.activeWand;
    run.round = source.round;
    const world = new World(new Field(source.biome), run, run.round);
    world.player.teleport(world.field, { x: PLAYER_SPAWN.x + 12, y: PLAYER_SPAWN.y + 21 });
    world.packs = [];
    world.practice = true;
    for (const pos of [
      { x: 468, y: 337 },
      { x: 645, y: 353 },
      { x: 725, y: 353 },
      { x: 805, y: 353 },
      { x: 560, y: 473 },
      { x: 1260, y: 473 }
    ]) {
      const dummy = makeEnemy("spearman", 1, pos);
      dummy.body.health = dummy.body.maxHealth = 1e4;
      world.enemies.push(dummy);
    }
    return world;
  }
  measurePractice() {
    let damage = 0;
    for (const e of this.enemies) {
      const hit = e.body.maxHealth - e.body.health;
      if (hit > 0)
        this.dummyHits.set(e, (this.dummyHits.get(e) ?? 0) + hit);
      damage += hit;
      e.body.health = e.body.maxHealth;
      e.body.update(this.field);
    }
    const index = this.ticks % this.damageWindow.length;
    this.practiceDamage += damage;
    this.practiceDps += damage - this.damageWindow[index];
    this.damageWindow[index] = damage;
    if (this.player.dead)
      this.player.health = this.player.maxHealth;
  }
  casterOfPlayer() {
    return this.playerCaster;
  }
  enemyViews() {
    return this.enemies.filter((e) => !e.body.dead).map((e) => ({
      center: () => e.body.center(),
      boundingBox: e.body.boundingBox,
      hit: (damage) => this.hitEnemy(e, damage)
    }));
  }
  playerBox() {
    return this.player.boundingBox;
  }
  random() {
    return this.rng();
  }
  castNext(target) {
    const next = this.run.castNext(this.run.activeWand);
    if (!next)
      return false;
    this.aimCast(next.spellId, next.modifiers, this.player.center(), { ...target }, next.extra);
    return true;
  }
  aimCast(action, mods, origin, aim, extra, inherited = []) {
    let casts = [{ from: origin, target: aim, delay: 0 }];
    for (const id of mods) {
      casts = casts.flatMap((cast) => {
        const { from, target, delay } = cast;
        switch (id) {
          case "echo":
            return [cast, { ...cast, delay: delay + 16 }];
          case "repeat":
            return [cast, { ...cast, delay: delay + 9 }, { ...cast, delay: delay + 18 }];
          case "mirror":
            return [cast, { ...cast, target: { x: 2 * from.x - target.x, y: target.y } }];
          case "reverse":
            return [{ ...cast, target: from, from: target }];
          case "self":
            return [{ ...cast, target: from }];
          case "orbit":
          case "fork": {
            const v = sub(target, from);
            const angles = id === "orbit" ? [0, Math.PI / 2, Math.PI, -Math.PI / 2] : [0, -Math.PI / 15, Math.PI / 15];
            return angles.map((angle) => ({
              ...cast,
              target: add(from, {
                x: v.x * Math.cos(angle) - v.y * Math.sin(angle),
                y: v.y * Math.cos(angle) + v.x * Math.sin(angle)
              })
            }));
          }
          case "focus": {
            let nearest = target, distance = 220;
            for (const e of this.enemies) {
              const center = e.body.center();
              const d = vec2Dist(center, target);
              if (!e.body.dead && d <= distance) {
                nearest = center;
                distance = d;
              }
            }
            return [{ ...cast, target: nearest }];
          }
          case "relay":
            return [{ ...cast, from: { x: clamp(target.x, 1, ARENA_W - 1), y: Math.max(1, target.y - 80) } }];
          default:
            return [cast];
        }
      });
    }
    const bounded = (p) => ({ x: clamp(p.x, 1, ARENA_W - 1), y: clamp(p.y, 1, ARENA_H - 25) });
    for (const cast of casts) {
      const from = bounded(cast.from);
      const target = bounded(cast.target);
      const fire = () => this.releaseCast(action, [...inherited, ...mods], from, target, extra);
      if (cast.delay)
        this.effects.push({ kind: "echo", pos: target, ttl: cast.delay, radius: 22, power: 0, fire });
      else
        fire();
    }
  }
  releaseCast(id, mods, from, target, extra) {
    const firstShot = this.projectiles.length;
    const firstEffect = this.effects.length;
    spellById(id).cast(this, { isPlayer: true, center: () => from, mirrored: target.x < from.x }, target);
    const lifetime = (mods.includes("extend") ? 2 : 1) / (mods.includes("fuse") ? 3 : 1);
    const size = mods.includes("wide") ? 1.5 : 1;
    const trigger = extra && mods.includes("trigger");
    let fired = false;
    const onImpact = (p, v) => {
      if (fired || !extra)
        return;
      fired = true;
      const source = sub(p, mul(vec2Normalized(v), 6));
      this.aimCast(extra.spellId, extra.modifiers ?? [], source, p, undefined, mods);
    };
    for (let i = firstShot;i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      pr.ttlLeft = pr.ttl = Math.max(1, Math.round(pr.ttl * lifetime));
      pr.radius *= size;
      pr.size = size;
      if (mods.includes("quicken"))
        pr.vel = mul(pr.vel, 1.6);
      if (mods.includes("bounce"))
        pr.bounces = 2;
      if (mods.includes("seek"))
        pr.seeking = true;
      if (mods.includes("detonate"))
        pr.explosive = true;
      if (trigger)
        pr.onImpact = onImpact;
    }
    for (let i = firstEffect;i < this.effects.length; i++) {
      const effect = this.effects[i];
      if (["well", "ward", "vortex", "pump", "mine", "pulse"].includes(effect.kind)) {
        effect.ttl = Math.max(1, Math.round(effect.ttl * lifetime));
        effect.radius *= size;
      }
    }
    if (extra && (!trigger || firstShot === this.projectiles.length))
      this.aimCast(extra.spellId, extra.modifiers ?? [], from, target, undefined, mods);
  }
  rune(id, p, radius) {
    this.effects.push({ kind: "rune", rune: id, pos: p, radius, ttl: 26, power: 0 });
  }
  restoreMana(amount) {
    this.run.mana = Math.min(this.run.maxMana, this.run.mana + amount);
  }
  heal(p, radius, amount) {
    if (!this.player.dead && vec2Dist(this.player.center(), p) <= radius)
      this.player.health = Math.min(this.player.maxHealth, this.player.health + amount);
  }
  update() {
    if (this.outcome)
      return;
    this.ticks++;
    this.run.tickMana();
    this.spawnPacks();
    this.updatePlayer();
    if (!this.practice) {
      for (const e of this.enemies)
        if (!e.body.dead)
          this.updateEnemy(e);
    }
    this.updateProjectiles();
    this.updateEffects();
    this.field.tick();
    this.heatFieldDamage();
    if (this.practice) {
      this.measurePractice();
      return;
    }
    this.enemies = this.enemies.filter((e) => !e.body.dead);
    if (this.player.health < this.player.maxHealth)
      this.run.hpLostThisRound = true;
    if (this.player.dead) {
      this.run.diedThisRound = true;
      this.outcome = { won: false };
      return;
    }
    if (this.packs.length === 0 && this.enemies.length === 0) {
      const stars = !this.run.diedThisRound ? !this.run.hpLostThisRound ? 3 : 2 : 1;
      this.outcome = { won: true, stars, goldEarned: this.goldEarned, hpLost: this.run.hpLostThisRound, died: this.run.diedThisRound };
    }
  }
  spawnPacks() {
    for (const pack of this.packs)
      pack.delayTicks--;
    this.packs = this.packs.filter((pack) => {
      if (pack.delayTicks > 0)
        return true;
      for (const s of pack.spawn) {
        for (let i = 0;i < s.count; i++) {
          const pos = spawnPosition(this.field, this.player, this.enemies, s.archetype, s.point, i, this.rng());
          this.enemies.push(makeEnemy(s.archetype, this.round, pos));
        }
      }
      return false;
    });
  }
  updatePlayer() {
    this.player.walkSpeed = this.run.speed;
    if (this.player.health > 0)
      this.player.health = Math.min(this.player.maxHealth, this.player.health + this.run.regen / 50);
    this.player.update(this.field);
  }
  updateEnemy(e) {
    updateEnemy({
      player: this.player,
      field: this.field,
      enemies: this.enemies,
      round: this.round,
      projectiles: this.projectiles,
      shoot: (spec) => this.spawnProjectile(spec),
      hit: (damage) => this.damagePlayer(damage)
    }, e);
  }
  hitEnemy(e, damage) {
    if (e.body.dead)
      return;
    e.body.hit(damage);
    if (!this.practice && e.body.dead) {
      const gold = ARCHETYPES[e.archetype].gold;
      this.run.gold += gold;
      this.goldEarned += gold;
    }
  }
  damageInRadius(p, radius, dmg, hitPlayer, knock) {
    const apply = (body, enemy) => {
      const b = body.boundingBox;
      const x = clamp(p.x, b.x, b.x + b.w);
      const y = clamp(p.y, b.y, b.y + b.h);
      if (body.dead || Math.hypot(x - p.x, y - p.y) > radius)
        return;
      if (dmg > 0) {
        if (enemy)
          this.hitEnemy(enemy, dmg);
        else
          this.damagePlayer(dmg);
      }
      if (knock !== 0)
        body.applyKnockback(mul(vec2Normalized(sub(body.center(), p)), knock));
    };
    for (const e of this.enemies)
      apply(e.body, e);
    if (hitPlayer)
      apply(this.player);
  }
  damagePlayer(dmg) {
    if (!this.practice)
      this.run.hpLostThisRound = true;
    this.player.hit(dmg);
  }
  spawnProjectile(spec) {
    this.projectiles.push({ ...spec, ttlLeft: spec.ttl });
  }
  addEffect(kind, pos, ttl, radius, power, from) {
    this.effects.push({ kind, pos, ttl, radius, power, from });
  }
  transportShot(pr) {
    const field = this.field;
    const { x, y } = pr.pos;
    const p = pr.pos;
    const wind = field.velocityAt(p);
    const density = clamp(field.densityAt(p), 0, 1);
    const pressureX = field.pressureAt({ x: x - 6, y }) - field.pressureAt({ x: x + 6, y });
    const pressureY = field.pressureAt({ x, y: y - 6 }) - field.pressureAt({ x, y: y + 6 });
    const temperature = field.temperatureAt(p);
    const moisture = field.moistureAt(p);
    const drag = clamp((density - 0.06) * (0.08 + 0.6 * moisture), 0, 0.4);
    field.wake(p, pr.vel, drag * 0.35);
    const g = field.gravityAt(p);
    const velocity = {
      x: (1 - drag) * pr.vel.x + GRENADE_GRAVITY * g.x + clamp(pressureX * 5, -2, 2),
      y: (1 - drag) * pr.vel.y + GRENADE_GRAVITY * (g.y - (pr.kind === "grenade" ? 0 : 1)) + clamp(pressureY * 5, -2, 2) - clamp(temperature * 0.003, -0.5, 0.5)
    };
    if (pr.seeking) {
      let nearest = 220;
      let direction;
      for (const e of this.enemies) {
        const delta = sub(e.body.center(), p);
        const d = Math.hypot(delta.x, delta.y);
        if (!e.body.dead && d < nearest) {
          nearest = d;
          direction = vec2Normalized(delta);
        }
      }
      if (direction) {
        const speed = Math.hypot(velocity.x, velocity.y);
        velocity.x += (direction.x * speed - velocity.x) * 0.18;
        velocity.y += (direction.y * speed - velocity.y) * 0.18;
      }
    }
    pr.vel = mul(velocity, Math.min(1, 22 / (Math.hypot(velocity.x, velocity.y) || 1)));
    if (pr.kind === "heatbolt" || pr.kind === "iceshard") {
      const exchange = clamp(temperature * 0.1 - pr.heat * (0.003 + moisture * 0.09), -14, 14);
      const charge = clamp(pr.heat + exchange, -120, 120);
      field.heat(p, 4, pr.heat - charge);
      pr.heat = charge;
      pr.kind = charge < 0 ? "iceshard" : "heatbolt";
      pr.radius = (12 + Math.abs(charge) * 0.2) * (pr.size ?? 1);
      pr.damage = 2 + Math.abs(charge) / 7.5;
    }
    return mul(wind, 0.8);
  }
  refractShot(pr, localTime) {
    const { x, y } = pr.vel;
    const speed = Math.hypot(x, y);
    if (!speed)
      return;
    const span = 2 * FIELD_CELL;
    const offset = { x: -y * span / speed, y: x * span / speed };
    const left = this.field.metricAt(add(pr.pos, offset));
    const right = this.field.metricAt(sub(pr.pos, offset));
    if (left === right)
      return;
    const bend = 0.5 * speed * localTime * (right - left) / (span * (left + right));
    const norm = 1 / Math.sqrt(1 + bend * bend);
    pr.vel = { x: (x - y * bend) * norm, y: (y + x * bend) * norm };
  }
  updateProjectiles() {
    const count = this.projectiles.length;
    for (let n = 0;n < count; n++) {
      const pr = this.projectiles[n];
      if (pr.portalCooldown)
        pr.portalCooldown--;
      const drift = this.transportShot(pr);
      pr.ttlLeft--;
      if (pr.kind === "grenade") {
        this.field.vortex(pr.pos, 42, 0.45);
      }
      if (pr.kind === "bullet") {
        const len = Math.hypot(pr.vel.x, pr.vel.y) || 1;
        this.field.wake(pr.pos, mul(pr.vel, 1 / len), 0.2);
      }
      for (const fx of this.effects) {
        if (fx.kind === "well" && vec2Dist(fx.pos, pr.pos) < fx.radius) {
          const velocity = add(pr.vel, mul(vec2Normalized(sub(fx.pos, pr.pos)), 1.8));
          pr.vel = mul(vec2Normalized(velocity), Math.hypot(pr.vel.x, pr.vel.y));
        }
        if (fx.kind === "ward" && !pr.ownerIsPlayer && vec2Dist(fx.pos, pr.pos) < fx.radius) {
          pr.ownerIsPlayer = true;
          pr.kind = "bullet";
          pr.damage *= 2;
          pr.vel = mul(pr.vel, -1);
          pr.ttlLeft = 80;
        }
      }
      let hitBody = null, hitWall = false;
      let remaining = 1;
      while (remaining > 0) {
        const prev = pr.pos;
        const scale = this.field.metricAt(prev);
        const velocity = add(pr.vel, drift);
        const distance = Math.hypot(velocity.x, velocity.y) * scale * remaining;
        const dt = remaining / Math.max(1, Math.ceil(distance / FIELD_CELL));
        remaining -= dt;
        this.refractShot(pr, dt * scale);
        pr.pos = add(prev, mul(velocity, dt * scale));
        const exit = !pr.portalCooldown && this.field.transit(pr.pos);
        if (exit) {
          pr.pos = exit;
          pr.portalCooldown = 8;
        }
        if (pr.kind === "drill" && this.field.isSolid(pr.pos))
          this.field.carve(pr.pos, pr.radius);
        hitWall = this.field.isSolid(pr.pos);
        if (hitWall && pr.bounces && pr.ttlLeft > 0) {
          const wallX = this.field.isSolid({ x: pr.pos.x, y: prev.y });
          const wallY = this.field.isSolid({ x: prev.x, y: pr.pos.y });
          if (wallX || !wallY)
            pr.vel.x *= -1;
          if (wallY || !wallX)
            pr.vel.y *= -1;
          pr.bounces--;
          pr.pos = prev;
          this.addEffect("impact", pr.pos, 8, 14, 0);
          hitWall = false;
          break;
        }
        if (hitWall)
          break;
        if (pr.kind === "blink") {
          const b = this.player.boundingBox;
          const box = { x: pr.pos.x - b.w / 2, y: pr.pos.y - b.h / 2, w: b.w, h: b.h };
          if (!this.field.isSolidRect(box))
            pr.landing = pr.pos;
        }
        hitBody = this.projectileHitsBody(pr);
        if (hitBody)
          break;
      }
      if (!hitBody && !hitWall && pr.ttlLeft > 0)
        continue;
      this.addEffect("impact", pr.pos, 10, pr.radius || 22, pr.heat);
      if (pr.explosive) {
        const radius = 52 * (pr.size ?? 1);
        this.field.blast(pr.pos, radius, 1.6, 0.35);
        this.damageInRadius(pr.pos, radius, 12, false, 4);
        this.addEffect("impact", pr.pos, 10, radius, 1);
      }
      switch (pr.kind) {
        case "blink":
          if (pr.landing && this.player.teleport(this.field, pr.landing))
            this.rune("blink", pr.landing, 35);
          break;
        case "drill":
          this.damageInRadius(pr.pos, pr.radius, pr.damage, false, 4);
          this.field.blast(pr.pos, pr.radius, 1, 0.35);
          break;
        case "bullet":
          this.field.blast(pr.pos, 24, 0.8, 0.5, 36);
          this.damageInRadius(pr.pos, 6 * (pr.size ?? 1), pr.damage, false, 0.4);
          break;
        case "bolt":
          if (hitBody === "player")
            this.damagePlayer(pr.damage);
          break;
        case "heatbolt":
          this.field.heat(pr.pos, pr.radius, pr.heat);
          this.field.blast(pr.pos, pr.radius, 0.5, 0.3, 24);
          this.damageInRadius(pr.pos, pr.radius, pr.damage, true, 0.5);
          break;
        case "iceshard":
          this.field.heat(pr.pos, pr.radius, pr.heat);
          this.damageInRadius(pr.pos, pr.radius, pr.damage, true, 0.5);
          for (const e of this.enemies) {
            const c = e.body.center();
            if (Math.hypot(c.x - pr.pos.x, c.y - pr.pos.y) <= pr.radius + e.body.boundingBox.w / 2)
              e.body.chill = Math.min(1, e.body.chill + 0.7);
          }
          break;
        case "grenade":
          this.field.blast(pr.pos, pr.radius, 1.5, 1.2, 120);
          this.damageInRadius(pr.pos, pr.radius, pr.damage, false, 2);
          break;
      }
      pr.onImpact?.(pr.pos, pr.vel);
      pr.ttlLeft = 0;
    }
    this.projectiles = this.projectiles.filter((p) => p.ttlLeft > 0);
  }
  projectileHitsBody(pr) {
    const r = rect({ x: pr.pos.x - 3, y: pr.pos.y - 3 }, 6, 6);
    if (pr.ownerIsPlayer) {
      for (const e of this.enemies) {
        if (e.body.dead)
          continue;
        if (rectIntersects(r, e.body.boundingBox))
          return "enemy";
      }
      return null;
    }
    if (rectIntersects(r, this.player.boundingBox))
      return "player";
    return null;
  }
  updateEffects() {
    const queued = [];
    const activeCount = this.effects.length;
    for (let i = 0;i < activeCount; i++) {
      const fx = this.effects[i];
      fx.ttl--;
      switch (fx.kind) {
        case "vortex":
          this.field.vortex(fx.pos, fx.radius, fx.power);
          this.damageInRadius(fx.pos, fx.radius * 1.2, 0.22, false, 0);
          break;
        case "pump":
          this.field.heat(fx.pos, fx.radius, -fx.power);
          this.field.heat(this.player.center(), 24, fx.power * 0.6);
          break;
        case "pulse":
          if (fx.ttl % 12 === 11) {
            const pull = Math.floor(fx.ttl / 12) % 2 ? 1 : -1;
            this.field.blast(fx.pos, fx.radius, pull * 1.5, 0, 60);
            this.damageInRadius(fx.pos, fx.radius, 8, false, pull * 2);
          }
          break;
        case "well":
          this.field.blast(fx.pos, fx.radius, -0.5, 0);
          this.damageInRadius(fx.pos, fx.radius, 0, true, -1.6);
          if (!fx.ttl) {
            const radius = fx.radius * 80 / 146;
            this.damageInRadius(fx.pos, radius, fx.power, true, 6);
            this.field.blast(fx.pos, radius, 2, 0.4);
            this.addEffect("impact", fx.pos, 10, radius, 0);
          }
          break;
        case "ward":
          if (fx.ttl % 6 === 0) {
            this.field.blast(fx.pos, fx.radius, fx.power, 0);
            this.damageInRadius(fx.pos, fx.radius, 1, false, fx.power * 2);
          }
          break;
        case "mine":
          if (!fx.ttl || this.enemies.some((e) => !e.body.dead && vec2Dist(e.body.center(), fx.pos) <= fx.radius)) {
            fx.ttl = 0;
            const radius = fx.radius * 94 / 42;
            this.field.blast(fx.pos, radius, 2, 0.45);
            this.damageInRadius(fx.pos, radius, fx.power, false, 7);
            this.addEffect("impact", fx.pos, 10, radius, 0);
          }
          break;
        case "echo":
          if (!fx.ttl && fx.fire)
            queued.push(fx.fire);
          break;
      }
    }
    this.effects = this.effects.filter((fx) => fx.ttl > 0);
    for (const fire of queued)
      fire();
  }
  heatFieldDamage() {
    const sample = (body, mult) => {
      const t = this.field.temperatureInRect(body.boundingBox);
      if (t > HEAT_DMG_THRESHOLD)
        body.hit((t - HEAT_DMG_THRESHOLD) * HEAT_DPS * mult);
      if (t < COLD_DMG_THRESHOLD) {
        body.hit((COLD_DMG_THRESHOLD - t) * COLD_DPS * mult);
        body.chill = Math.min(1, body.chill + 0.02);
      }
    };
    sample(this.player, 1);
    for (const e of [...this.enemies]) {
      const before = e.body.dead;
      sample(e.body, ARCHETYPES[e.archetype].heatDamageMult);
      if (!this.practice && !before && e.body.dead) {
        const def = ARCHETYPES[e.archetype];
        this.run.gold += def.gold;
        this.goldEarned += def.gold;
      }
    }
  }
}

// src/shop.ts
var SPELL_COUNT = 4;
var REROLL_BASE = 10;
var REROLL_STEP = 2;
var WAND_STEP = 20;
function slotPrice(size) {
  const tier = Math.max(4, size - size % 2);
  return (wandPrice(tier + 2) - wandPrice(tier)) / 2;
}
function rollRarity(rng) {
  const r = rng();
  let acc = 0;
  for (const [rar, w] of Object.entries(RARITY_WEIGHT)) {
    acc += w;
    if (r < acc)
      return rar;
  }
  return "common";
}
function priceIn(band, rng) {
  return Math.round(band[0] + rng() * (band[1] - band[0]));
}

class Shop {
  rng;
  cards = [];
  rerollCost = REROLL_BASE;
  rerolls = 0;
  wandsBought = 0;
  constructor(rng = Math.random) {
    this.rng = rng;
    this.generate();
  }
  generate() {
    const previous = new Set(this.cards.flatMap((c) => c.kind === "spell" ? [c.spellId] : []));
    const pool = SPELLS.filter((s) => !previous.has(s.id));
    const cards = [];
    while (cards.length < SPELL_COUNT && pool.length > 0) {
      const old = this.cards[cards.length];
      if (old?.kind === "spell" && old.locked && !old.sold) {
        cards.push(old);
        continue;
      }
      const rarity = rollRarity(this.rng);
      const meta = cards.length === SPELL_COUNT - 1;
      const eligible = pool.filter((s) => s.school === "meta" === meta);
      const candidates = eligible.filter((s) => s.rarity === (cards.length ? rarity : "common"));
      const fallback = candidates.length > 0 ? candidates : eligible;
      const idx = Math.floor(this.rng() * fallback.length);
      const spell = fallback[idx];
      pool.splice(pool.indexOf(spell), 1);
      cards.push({ kind: "spell", spellId: spell.id, price: priceIn(RARITY_PRICE[spell.rarity], this.rng), sold: false, locked: false });
    }
    cards.push({ kind: "wand" });
    cards.push({ kind: "expand" });
    this.cards = cards;
  }
  toggleLock(i) {
    const card = this.cards[i];
    if (card?.kind === "spell" && !card.sold)
      card.locked = !card.locked;
  }
  reroll(run) {
    if (!this.cards.some((c) => c.kind === "spell" && !c.locked))
      return false;
    if (!run.debug && run.gold < this.rerollCost)
      return false;
    if (!run.debug)
      run.gold -= this.rerollCost;
    this.rerolls++;
    this.rerollCost = REROLL_BASE + REROLL_STEP * this.rerolls;
    this.generate();
    return true;
  }
  cardPrice(card, run) {
    if (card.kind === "wand")
      return wandPrice(run.wandSlots) + WAND_STEP * this.wandsBought;
    if (card.kind === "expand")
      return wandPrice(run.wandSlots + 2);
    return card.price;
  }
  buy(i, run) {
    const card = this.cards[i];
    if (!card)
      return false;
    if (card.kind === "spell" && card.sold)
      return false;
    const price = this.cardPrice(card, run);
    if (!run.debug && run.gold < price)
      return false;
    if (!run.debug)
      run.gold -= price;
    if (card.kind === "spell") {
      run.inventory.push(card.spellId);
      card.sold = true;
      card.locked = false;
    } else if (card.kind === "wand") {
      run.addWand();
      this.wandsBought++;
    } else {
      run.wandSlots += 2;
      for (const w of run.wands)
        w.slots.push(null, null);
    }
    return true;
  }
  buySlot(wandIdx, run) {
    const wand = run.wands[wandIdx];
    if (!wand)
      return false;
    const cost = slotPrice(wand.slots.length);
    if (!run.debug && run.gold < cost)
      return false;
    if (!run.debug)
      run.gold -= cost;
    wand.slots.push(null);
    return true;
  }
  sellWand(wandIdx, run) {
    if (run.wands.length <= 1 || wandIdx < 0 || wandIdx >= run.wands.length)
      return false;
    const size = run.wands[wandIdx].slots.length;
    if (!run.debug)
      run.gold += Math.round(wandPrice(size) / 2);
    for (const slot of run.wands[wandIdx].slots)
      if (slot)
        run.inventory.push(slot);
    run.wands.splice(wandIdx, 1);
    if (wandIdx < run.activeWand)
      run.activeWand--;
    if (run.activeWand >= run.wands.length)
      run.activeWand = 0;
    return true;
  }
  resetAfterBattle() {
    this.generate();
    this.rerolls = 0;
    this.rerollCost = REROLL_BASE;
  }
}

// src/art.ts
function artwork(name) {
  return typeof OPUS_ART === "undefined" ? `img/${name}.webp` : OPUS_ART[name];
}

// src/sprites.ts
var cache = new Map;
var ink = "#090720";
var steel = "#453966";
var rim = "#bdbafe";
var white = "#fcfcff";
var cyan = "#57efff";
var blue = "#2876f4";
var violet = "#7341c4";
var dark = "#382861";
var red = "#b41854";
var fire = "#ff535b";
var gold = "#ffc162";
var rose = "#ff8ba5";
function entitySprite(kind, pose, frame) {
  const phase = frame % 6;
  const key = kind + pose + phase;
  const saved = cache.get(key);
  if (saved)
    return saved;
  const out = document.createElement("canvas");
  out.width = 64;
  out.height = 52;
  const c = out.getContext("2d");
  c.translate(18, 6);
  function bar(color, x, y, w = 1, h = 1) {
    c.fillStyle = color;
    c.fillRect(Math.round(x), Math.round(y), w, h);
  }
  function line(color, x, y, u, v, width = 1) {
    const n = Math.max(Math.abs(x - u), Math.abs(y - v), 1);
    for (let i = 0;i <= n; i++)
      bar(color, x + (u - x) * i / n, y + (v - y) * i / n, width, width);
  }
  function shape(color, ...points) {
    const ys = points.filter((_, n) => n % 2);
    for (let y = Math.min(...ys);y < Math.max(...ys); y++) {
      const row = [];
      for (let j = 0;j < points.length; j += 2) {
        const k = (j + 2) % points.length;
        const a = points[j + 1], b = points[k + 1];
        if (a <= y !== b <= y)
          row.push(Math.round(points[j] + (points[k] - points[j]) * (y - a + 0.5) / (b - a)));
      }
      row.sort((a, b) => a - b);
      for (let j = 0;j < row.length; j += 2)
        bar(color, row[j], y, row[j + 1] - row[j], 1);
    }
  }
  function crystal(x, y, r, shell, shine) {
    shape(shell, x, y - r, x + r, y, x, y + r, x - r, y);
    shape(shine, x, y - r + 1, x, y + 1, x - r + 1, y);
    bar(white, x - 1, y - 1, 2, 2);
  }
  const wave = [0, 1, 2, 1, 0, -1][phase];
  const dive = pose === "lunge", ready = pose === "windup", fly = pose === "air";
  const lift = dive ? 2 : ready ? 3 : pose === "recover" ? 4 : Math.max(0, wave - 1);
  const step = pose === "walk" ? [-3, -2, 2, 3, 2, -2][phase] : dive ? 4 : fly ? 2 : 0;
  const hero = kind === "operator";
  if (kind === "dummy") {
    bar(steel, 9, 8, 6, 32);
    bar(rim, 10, 8, 1, 31);
    bar(ink, 3, 39, 18, 3);
    bar(steel, 5, 37, 14, 3);
    bar(gold, 6, 37, 12);
    bar(steel, -2, 16, 28, 4);
    for (const x of [-2, 22]) {
      bar(violet, x, 12, 4, 12);
      bar(rose, x, 14, 4, 2);
    }
    crystal(12, 5 + wave, 5, violet, rim);
    crystal(12, 19, 13, steel, rim);
    crystal(12, 19, 11, ink, dark);
    crystal(12, 19, 9, fire, gold);
    crystal(12, 19, 6, ink, dark);
    crystal(12, 19, 4, fire, gold);
  } else if (kind === "flyer") {
    c.translate(0, 2 * wave);
    for (const side of [-1, 1]) {
      c.save();
      c.translate(12, 17);
      c.scale(side, 1);
      const h = dive ? -12 : 4 - 5 * wave;
      shape(dark, 1, -4, 9, -6, 20, h - 6, 14, h + 8, 7, 10, 3, 9);
      shape("#bc3ba5", 3, -2, 10, -5, 19, h - 5, 12, h + 3, 7, 6);
      line(rose, 6, -4, 17, h - 4, 2);
      shape(fire, 6, 6, 14, h + 5, 9, h + 14, 5, 15);
      line(gold, 5, 8, 11, h + 9);
      c.restore();
    }
    crystal(12, 19, 11, steel, rim);
    crystal(12, 19, 9, ink, dark);
    crystal(12, 19, ready ? 7 : 5, fire, gold);
    shape(rose, 9, 29, 15, 29, 12, 40);
  } else if (kind === "swarmer") {
    for (const sign of [-1, 1]) {
      const dx = sign * step;
      line(steel, 10, 28, 4 + dx, 34, 4);
      line(rose, 4 + dx, 34, 1 + dx, 39, 2);
      line(red, 14, 28, 18 - dx, 36, 3);
      bar(gold, 17 - dx, 39, 6, 2);
    }
    c.translate(0, lift);
    shape(red, -4, 9, 10, 17, 19, 24, 13, 33, 2, 30);
    shape(fire, -3, 10, 8, 16, 3, 24);
    shape(steel, 2, 0, 16, 10, 20, 6, 24, 23, 15, 30, 7, 24);
    shape(rose, 3, 2, 13, 9, 7, 15);
    shape(ink, 9, 15, 23, 16, 23, 24, 12, 22);
    bar(gold, 12, 17, 10, 4);
    bar(white, 16, 17, 3, 4);
    shape(rose, 10, 25, 16, 25, 18, 31, dive ? 30 : 23, dive ? 25 : 35, 14, 35);
  } else {
    const heavy = kind === "golem";
    for (const s of [-1, 1]) {
      const x = 10 + s * (4 + step);
      const y = s * wave > 0 && step !== 0 ? 37 : 39;
      line(ink, 10 + 3 * s, 27, x, y - 1, heavy ? 6 : 4);
      bar(steel, x, y - 6, heavy ? 7 : 4, 6);
      bar(hero ? cyan : rose, x + 1, y - 5, heavy ? 5 : 3);
      bar(ink, x, y, heavy ? 9 : 6, 3);
      bar(hero ? rim : steel, x + 1, y, heavy ? 8 : 5);
    }
    c.translate(dive ? 2 : ready ? -1 : 0, lift);
    if (heavy) {
      shape(steel, -2, 9, 5, 4, 17, 3, 25, 10, 21, 29, 11, 34, 2, 30);
      shape(dark, 0, 12, 11, 9, 19, 12, 17, 28, 7, 30);
      shape(ink, 5, 1, 17, 1, 20, 10, 10, 13, 6, 9);
      bar(rim, 5, 2, 13, 2);
      bar(fire, 10, 7, 9, 2);
      bar(gold, 13, 7, 4, 2);
      crystal(12, 21, 9, ink, red);
      crystal(12, 21, 6, fire, gold);
      for (const x of [-4, 20]) {
        c.save();
        c.translate(x, ready ? -9 : dive ? 6 : wave);
        shape(steel, -1, 12, 1, 6, 8, 8, 9, 18, 6, 32, -2, 29);
        shape("#827db0", -1, 12, 1, 6, 8, 8, 5, 14);
        line(rim, 1, 7, 7, 9);
        bar(ink, -1, 17, 10, 3);
        bar(fire, 1, 18, 7);
        bar(ink, 0, 24, 9);
        bar(rose, -1, 27, 6, 2);
        c.restore();
      }
    } else {
      const wizard = kind === "mage_operator";
      const tint = hero ? cyan : wizard ? "#fc81fb" : fire;
      const coat = hero ? blue : wizard ? violet : red;
      const tail = fly ? -11 : step ? -8 : -3;
      shape(dark, 6, 14, 16, 14, 12, 31, tail, 36 - wave, 0, 29, tail - 4, 30 - wave, 2, 21);
      shape(coat, 7, 15, 11, 16, 7, 29, tail, 34 - wave, 2, 25, tail - 3, 29 - wave);
      line(tint, tail - 2, 28 - wave, 6, 20);
      shape(ink, 5, 14, 18, 13, 22, 20, 17, 25, 22, 36, 11, 32, 3, 36, 6, 26, 2, 19);
      shape(steel, 6, 15, 17, 16, 18, 23, 13, 27, 6, 22);
      shape(coat, 7, 24, 16, 23, 19, 34, 12, 30, 5, 34);
      bar(gold, 7, 25, 10, 2);
      shape(hero ? rim : steel, 2, 16, 9, 14, 14, 19, 5, 22);
      line(white, 4, 16, 9, 15);
      crystal(13, 19, 4, coat, tint);
      bar(tint, 13, 21, 1, 4);
      if (hero || wizard) {
        shape(ink, 5, 8, 18, 7, 20, 13, 16, 16, 9, 15);
        shape(coat, -3, 3, 8, -2, 14, 0, 19, 7, 27, 10, 14, 9, 0, 12, 4, 8, 8, 2);
        shape(hero ? white : rim, 1, 1, 10, -2, 15, 1, 19, 6, 10, 7, 10, 1);
        shape(hero ? rim : violet, 11, 1, 16, 3, 18, 6, 11, 6);
        line(tint, 1, 10, 15, 7);
        line(tint, 15, 7, 24, 9);
        bar(tint, 13, 11, 2, 3);
        bar(tint, 18, 11, 1, 2);
        bar(coat, 5, 14, 11, 2);
        line(tint, 6, 15, -6, 12 + wave);
        line(coat, -6, 12 + wave, -10, 16 + wave, 2);
        if (wizard) {
          line(rose, 22, 11, 24, 34);
          crystal(22, 8 + wave, 5, red, rose);
        } else {
          bar(blue, 16, 18, 4, 4);
        }
      } else {
        shape(coat, -5, 4, 4, -1, 12, 0, 14, 5, 8, 6, 4, 3);
        line(fire, 0, 2, 9, 0);
        shape(steel, 5, 7, 11, 2, 18, 3, 21, 8, 18, 15, 9, 15);
        shape(rim, 6, 7, 11, 2, 17, 4, 12, 6);
        bar(ink, 9, 8, 12, 5);
        bar(tint, 11, 9, 10, 2);
        bar(gold, 16, 9, 4, 2);
        line(rim, 10, 13, 18, 15);
        if (kind === "spearman") {
          const y = ready ? 15 : dive ? 18 : 8;
          const x = dive ? 42 : ready ? 30 : 35;
          line(ink, -5, 24, x - 3, y, 3);
          line(gold, -5, 24, x - 3, y);
          shape(tint, x - 10, y + 1, x, y - 3, x - 5, y + 4, x - 11, y + 5);
          line(white, x - 8, y + 1, x - 1, y - 2);
          crystal(7, 23, 6, steel, rim);
          crystal(7, 23, 3, red, gold);
        } else {
          bar(ink, 9, 18, 20, 5);
          bar(gold, 13, 18, 17);
          for (const s of [-1, 1]) {
            line(rim, 28, 20, 23, 20 + s * 9, 2);
            line(rose, 23, 20 + s * 9, ready ? 10 : 18, 20);
          }
          crystal(29, 20, 4, fire, gold);
        }
      }
    }
  }
  c.resetTransform();
  const base = c.getImageData(0, 0, out.width, out.height);
  const d = base.data;
  for (let i = 3;i < d.length; i += 4) {
    if (d[i] === 255)
      continue;
    if (d[i - 4] === 255 || d[i + 4] === 255 || d[i - 256] === 255 || d[i + 256] === 255) {
      d[i - 3] = 9;
      d[i - 2] = 7;
      d[i - 1] = 32;
      d[i] = 254;
    }
  }
  c.putImageData(base, 0, 0);
  cache.set(key, out);
  return out;
}

// src/atlas.ts
var rows = ["operator", "spearman", "crossbowman", "mage_operator", "flyer", "golem", "swarmer", "dummy"];
var sheets = typeof Image === "undefined" ? [] : ["arcanists", "beasts"].map((name) => {
  const img = new Image;
  img.src = artwork(name);
  return img;
});
var cache2 = new Map;
function actorFrame(kind, pose, frame) {
  const row = rows.indexOf(kind);
  const image = sheets[row >> 2];
  const stride = [0, 1, 0, 2];
  const column = pose === "lunge" || pose === "windup" ? 3 : kind === "flyer" ? frame % 4 : kind === "dummy" ? frame % 3 : pose === "walk" || pose === "air" ? stride[frame % 4] : pose === "recover" ? 2 : 0;
  const key = row * 4 + column;
  const saved = cache2.get(key);
  if (saved)
    return saved;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext("2d");
  if (image.naturalWidth) {
    ctx.imageSmoothingQuality = "high";
    const top = [0, 188, 380, 554, 0, 192, 384, 576][row];
    const end = [180, 370, 550, 768, 180, 379, 569, 768][row];
    const height = Math.round((end - top) / 4);
    const boundaries = [
      [0, 184, 376, 552, 768],
      [0, 188, 377, 556, 768],
      [0, 176, 370, 540, 768],
      [0, 177, 359, 531, 768],
      [0, 185, 378, 567, 768],
      [0, 182, 383, 554, 768],
      [0, 186, 380, 558, 768],
      [0, 191, 377, 562, 768]
    ][row];
    const left = boundaries[column];
    const width = boundaries[column + 1] - left;
    const destWidth = Math.min(48, Math.round(width / 4));
    ctx.drawImage(image, left, top, width, end - top, Math.floor((48 - destWidth) / 2), 45 - height, destWidth, height);
    cache2.set(key, canvas);
  } else
    ctx.drawImage(entitySprite(kind, pose, frame), 0, 4, 48, 40);
  return canvas;
}

// src/icons.ts
var hues = {
  aqua: ["#124479", "#177ddb", "#36eff9", "#d0fffc"],
  blue: ["#27289a", "#3453e9", "#64aeff", "#d4f7ff"],
  violet: ["#431471", "#8125dd", "#cf77ff", "#fee1ff"],
  rose: ["#67195c", "#e23788", "#ff76af", "#ffe4c1"],
  mint: ["#114964", "#1698a9", "#49fbd1", "#e2fff9"],
  gold: ["#8e345e", "#eb664f", "#ffb450", "#fff4b8"],
  lilac: ["#43218e", "#763cde", "#ac9dff", "#eeffff"]
};
var runes = {
  compression_sphere: [
    "aqua",
    [12, 7, 17, 12, 12, 17, 7, 12, 12, 7],
    [12, 11, 12, 13],
    [5, 2, 5, 5, 2, 5],
    [19, 2, 19, 5, 22, 5],
    [2, 19, 5, 19, 5, 22],
    [22, 19, 19, 19, 19, 22]
  ],
  phase_discharge: ["blue", [2, 13, 6, 13, 9, 4, 14, 20, 17, 11, 22, 11], [3, 8, 4, 8], [20, 16, 21, 16]],
  vortex: [
    "aqua",
    [2, 8, 8, 4, 16, 4, 22, 8, 16, 12, 9, 12, 6, 10, 9, 8, 14, 8],
    [4, 14, 9, 16, 15, 16, 19, 14],
    [10, 20, 15, 20]
  ],
  shockwave: [
    "lilac",
    [2, 7, 2, 17],
    [8, 6, 5, 9, 5, 15, 8, 18],
    [12, 9, 15, 12, 12, 15, 9, 12, 12, 9],
    [16, 6, 19, 9, 19, 15, 16, 18],
    [22, 7, 22, 17]
  ],
  spark: [
    "gold",
    [16, 2, 4, 14, 11, 14, 8, 22, 20, 9, 13, 9, 16, 2],
    [12, 10, 10, 12, 14, 12],
    [4, 5, 6, 5],
    [5, 4, 5, 6],
    [18, 18, 20, 18],
    [19, 17, 19, 19]
  ],
  ice_needle: [
    "aqua",
    [12, 2, 12, 22],
    [3, 7, 21, 17],
    [3, 17, 21, 7],
    [9, 4, 12, 7, 15, 4],
    [9, 20, 12, 17, 15, 20],
    [3, 11, 6, 9, 6, 6],
    [18, 18, 18, 15, 21, 13]
  ],
  heat_pump: [
    "rose",
    [2, 12, 8, 4, 16, 4, 20, 8],
    [16, 8, 20, 8, 20, 4],
    [22, 12, 16, 20, 8, 20, 4, 16],
    [8, 16, 4, 16, 4, 20],
    [12, 9, 15, 14, 9, 14, 12, 9]
  ],
  steam_blast: [
    "gold",
    [2, 16, 6, 20, 18, 20, 22, 16],
    [6, 14, 4, 11, 7, 8, 5, 5],
    [13, 13, 11, 9, 14, 6, 12, 2],
    [19, 14, 17, 11, 20, 8, 18, 5]
  ],
  bullet: [
    "blue",
    [3, 14, 12, 5, 21, 3, 19, 12, 10, 21, 3, 14],
    [8, 9, 15, 16],
    [14, 9, 16, 7],
    [2, 20, 4, 18],
    [5, 22, 7, 20]
  ],
  laser: ["rose", [2, 19, 16, 5], [5, 22, 19, 8], [4, 20, 17, 7], [16, 2, 16, 10], [12, 6, 22, 6], [17, 15, 20, 15]],
  grenade: [
    "violet",
    [3, 14, 6, 8, 13, 6, 19, 12, 17, 19, 11, 22, 6, 20, 3, 14],
    [12, 5, 15, 2, 22, 9, 19, 12],
    [7, 14, 15, 14],
    [11, 10, 11, 18]
  ],
  gravity_well: [
    "violet",
    [4, 10, 8, 5, 14, 4, 18, 6],
    [6, 18, 10, 20, 16, 19, 20, 14],
    [2, 17, 3, 14, 19, 7, 22, 7, 21, 10, 5, 17, 2, 17]
  ],
  chain_arc: [
    "blue",
    [2, 9, 8, 3, 8, 9, 15, 9, 9, 15, 16, 15, 16, 21, 22, 15],
    [3, 16, 3, 20, 7, 20],
    [17, 4, 21, 4, 21, 8]
  ],
  ward: [
    "mint",
    [12, 2, 16, 5, 21, 6, 20, 14, 17, 18, 12, 22, 7, 18, 4, 14, 3, 6, 8, 5, 12, 2],
    [8, 11, 12, 7, 16, 11, 12, 16, 8, 11],
    [12, 9, 12, 13]
  ],
  excavate: ["gold", [2, 8, 8, 2, 15, 2, 9, 9, 14, 9, 6, 20], [22, 16, 16, 22, 9, 22, 16, 13, 12, 13, 18, 5], [2, 13, 4, 15], [20, 9, 22, 11]],
  frost: ["aqua", [2, 5, 22, 5, 12, 22, 2, 5], [4, 12, 20, 12], [12, 2, 12, 8], [8, 3, 8, 6], [16, 3, 16, 6]],
  inversion: [
    "rose",
    [2, 12, 12, 2, 22, 12, 12, 22, 2, 12],
    [6, 12, 18, 12],
    [10, 8, 14, 8],
    [12, 6, 12, 10],
    [10, 16, 14, 16]
  ],
  corona: [
    "gold",
    [12, 6, 18, 12, 12, 18, 6, 12, 12, 6],
    [12, 10, 14, 12, 12, 14, 10, 12, 12, 10],
    [12, 2, 12, 3],
    [12, 21, 12, 22],
    [2, 12, 3, 12],
    [21, 12, 22, 12],
    [4, 4, 6, 6],
    [18, 18, 20, 20],
    [4, 20, 6, 18],
    [18, 6, 20, 4]
  ],
  mine: ["violet", [4, 18, 12, 3, 20, 18, 4, 18], [12, 10, 12, 13], [12, 16], [3, 21, 21, 21], [4, 6, 4, 8], [20, 6, 20, 8]],
  echo: ["lilac", [13, 4, 6, 12, 13, 20, 20, 12, 13, 4], [8, 4, 1, 12, 8, 20], [18, 4, 23, 12, 18, 20], [13, 11, 13, 13]],
  fork: ["violet", [12, 21, 12, 3], [9, 6, 12, 3, 15, 6], [12, 16, 3, 7], [3, 11, 3, 7, 7, 7], [12, 16, 21, 7], [21, 11, 21, 7, 17, 7]],
  focus: [
    "mint",
    [2, 8, 2, 3, 7, 3],
    [17, 3, 22, 3, 22, 8],
    [2, 16, 2, 21, 7, 21],
    [17, 21, 22, 21, 22, 16],
    [5, 12, 12, 7, 19, 12, 12, 17, 5, 12],
    [12, 11, 12, 13]
  ],
  relay: [
    "violet",
    [2, 7, 12, 2, 22, 7, 12, 12, 2, 7],
    [2, 17, 12, 22, 22, 17],
    [6, 15, 8, 16],
    [16, 16, 18, 15],
    [12, 7, 12, 19]
  ],
  mirror: ["lilac", [12, 2, 12, 22], [8, 5, 2, 12, 8, 19, 8, 5], [16, 5, 22, 12, 16, 19, 16, 5]],
  blink: ["blue", [2, 3, 7, 3, 15, 12, 7, 21, 2, 21, 10, 12, 2, 3], [15, 3, 22, 12, 15, 21], [4, 11, 4, 13]],
  drill: ["gold", [2, 4, 20, 7, 12, 22, 2, 4], [6, 10, 22, 4], [8, 15, 18, 11], [10, 19, 15, 17]],
  mend: ["mint", [12, 2, 21, 13, 19, 19, 12, 22, 5, 19, 3, 13, 12, 2], [12, 9, 12, 17], [8, 13, 16, 13]],
  bridge: ["aqua", [2, 8, 22, 8, 22, 12, 2, 12, 2, 8], [5, 13, 5, 19], [19, 13, 19, 19], [9, 16, 12, 13, 15, 16], [11, 4, 13, 4]],
  bulwark: [
    "blue",
    [3, 20, 3, 4, 7, 4, 7, 8, 10, 8, 10, 4, 14, 4, 14, 8, 17, 8, 17, 4, 21, 4, 21, 20, 3, 20],
    [3, 14, 21, 14],
    [9, 14, 9, 20],
    [15, 14, 15, 20],
    [12, 10, 12, 13]
  ],
  wormhole: [
    "violet",
    [2, 3, 22, 3, 16, 9, 16, 15, 22, 21, 2, 21, 8, 15, 8, 9, 2, 3],
    [12, 7, 12, 17],
    [3, 11, 3, 13],
    [21, 11, 21, 13]
  ],
  antigravity: [
    "violet",
    [12, 2, 2, 12, 7, 12, 12, 7, 17, 12, 22, 12, 12, 2],
    [12, 12, 12, 18],
    [6, 21, 18, 21],
    [5, 16, 7, 16],
    [17, 16, 19, 16]
  ],
  weight: ["blue", [3, 21, 7, 12, 17, 12, 21, 21, 3, 21], [12, 2, 12, 9], [8, 5, 12, 9, 16, 5], [10, 17, 14, 17]],
  zero_g: ["aqua", [3, 9, 9, 3, 15, 3, 21, 9, 21, 15, 15, 21, 9, 21, 3, 15, 3, 9], [3, 21, 21, 3], [6, 12, 7, 12], [17, 12, 18, 12]],
  sideways: ["lilac", [3, 3, 3, 21], [8, 12, 22, 12], [16, 6, 22, 12, 16, 18], [8, 5, 11, 5], [8, 19, 11, 19]],
  stretch: [
    "violet",
    [7, 2, 10, 7, 10, 17, 7, 22],
    [17, 2, 14, 7, 14, 17, 17, 22],
    [6, 8, 2, 12, 6, 16],
    [18, 8, 22, 12, 18, 16]
  ],
  fold: ["violet", [2, 18, 7, 6, 17, 18, 22, 6], [6, 18, 11, 6, 21, 18], [2, 10, 2, 6, 5, 6], [22, 14, 22, 18, 19, 18]],
  reciprocal: ["lilac", [4, 4, 4, 11, 6, 15, 9, 17, 13, 18, 20, 18], [2, 22, 22, 2], [12, 4, 15, 4, 15, 9]],
  flood: [
    "aqua",
    [12, 2, 18, 10, 17, 14, 12, 17, 7, 14, 6, 10, 12, 2],
    [11, 10, 11, 12],
    [2, 19, 7, 22, 12, 19, 17, 22, 22, 19],
    [2, 8, 2, 12],
    [22, 8, 22, 12]
  ],
  furnace: ["gold", [2, 16, 12, 2, 22, 16, 2, 16], [8, 16, 12, 10, 16, 16], [3, 21, 21, 21], [4, 5, 5, 5], [19, 5, 20, 5]],
  siphon: ["rose", [2, 3, 8, 9, 8, 15, 16, 15, 16, 9, 22, 3], [12, 2, 12, 10], [4, 20, 20, 20], [12, 16, 12, 22]],
  gust: ["aqua", [2, 8, 16, 8, 20, 5, 17, 2, 14, 4], [5, 12, 22, 12], [2, 16, 13, 16, 16, 19, 13, 22, 10, 20]],
  shear: ["mint", [2, 9, 22, 9, 16, 3], [22, 15, 2, 15, 8, 21], [9, 12, 15, 12]],
  equilibrium: ["lilac", [12, 2, 12, 21], [7, 21, 17, 21], [5, 6, 19, 6], [2, 15, 5, 6, 8, 15, 2, 15], [16, 15, 19, 6, 22, 15, 16, 15]],
  overpressure: ["blue", [2, 18, 2, 12, 8, 6, 16, 6, 22, 12, 22, 18, 2, 18], [12, 10, 12, 15], [9, 13, 15, 13], [9, 2, 15, 2]],
  vacuum: ["lilac", [8, 8, 16, 8, 16, 16, 8, 16, 8, 8], [2, 2, 8, 8], [16, 16, 22, 22], [2, 22, 8, 16], [16, 8, 22, 2], [11, 12, 13, 12]],
  transduce: [
    "rose",
    [2, 12, 7, 3, 12, 12, 2, 12],
    [12, 12, 17, 21, 22, 12, 12, 12],
    [13, 5, 20, 5, 17, 2],
    [11, 19, 4, 19, 7, 22]
  ],
  duet: ["lilac", [2, 12, 9, 4, 16, 12, 9, 20, 2, 12], [8, 12, 15, 4, 22, 12, 15, 20, 8, 12]],
  trigger: [
    "violet",
    [2, 4, 9, 4, 9, 10, 2, 10, 2, 4],
    [15, 14, 22, 14, 22, 20, 15, 20, 15, 14],
    [13, 7, 19, 7, 19, 10],
    [5, 14, 5, 17, 11, 17, 8, 14]
  ],
  repeat: ["lilac", [2, 17, 7, 12, 2, 7], [9, 17, 14, 12, 9, 7], [16, 17, 21, 12, 16, 7], [3, 3, 21, 3], [3, 21, 21, 21]],
  extend: ["mint", [2, 3, 14, 3, 2, 21, 14, 21, 2, 3], [18, 9, 18, 17], [14, 13, 22, 13]],
  fuse: ["rose", [2, 3, 14, 3, 2, 21, 14, 21, 2, 3], [14, 12, 22, 12]],
  seek: ["mint", [2, 21, 2, 15, 5, 12, 17, 12], [12, 7, 17, 12, 12, 17], [8, 6, 12, 3, 18, 3, 22, 7, 22, 17, 18, 21, 12, 21, 8, 18]],
  bounce: ["blue", [2, 5, 10, 17, 21, 3], [14, 4, 21, 3, 22, 10], [2, 21, 22, 21]],
  detonate: ["rose", [12, 2, 15, 8, 22, 7, 18, 13, 21, 20, 14, 17, 9, 22, 8, 15, 2, 11, 9, 9, 12, 2], [11, 12, 14, 12]],
  quicken: ["gold", [2, 9, 12, 9, 12, 4, 22, 12, 12, 20, 12, 15, 2, 15], [6, 12, 17, 12]],
  wide: [
    "violet",
    [3, 3, 10, 3],
    [3, 3, 3, 10],
    [3, 3, 10, 10],
    [21, 21, 14, 21],
    [21, 21, 21, 14],
    [21, 21, 14, 14],
    [14, 3, 21, 3, 21, 10],
    [3, 14, 3, 21, 10, 21]
  ],
  self: ["mint", [2, 8, 12, 2, 22, 8, 22, 16, 12, 22, 2, 16, 2, 8], [8, 9, 16, 9], [8, 15, 16, 15], [12, 9, 12, 15]],
  orbit: ["violet", [2, 6, 18, 6, 18, 22], [22, 18, 6, 18, 6, 2], [12, 9, 15, 12, 12, 15, 9, 12, 12, 9]],
  reverse: ["blue", [2, 8, 22, 8, 16, 2], [22, 16, 2, 16, 8, 22], [6, 5, 3, 8, 6, 11], [18, 13, 21, 16, 18, 19]],
  laplace: ["rose", [2, 5, 16, 5, 9, 21, 2, 5], [6, 10, 12, 10], [18, 3, 22, 3, 22, 6, 18, 10, 22, 10]],
  curl: ["aqua", [2, 5, 9, 5, 6, 13, 2, 5], [13, 5, 21, 13], [21, 5, 13, 13], [3, 17, 7, 21, 17, 21, 21, 17]],
  rotate: ["violet", [3, 3, 3, 21, 21, 21], [9, 7, 14, 7, 19, 12, 19, 16], [15, 12, 19, 16, 22, 12], [7, 15, 12, 15, 12, 20]],
  imprint: [
    "gold",
    [3, 4, 10, 4, 10, 12, 3, 12, 3, 4],
    [14, 12, 21, 12, 21, 20, 14, 20, 14, 12],
    [3, 16, 3, 20, 9, 20],
    [15, 4, 21, 4, 21, 8],
    [5, 8, 7, 8],
    [17, 16, 18, 16]
  ],
  distill: [
    "mint",
    [8, 3, 16, 3],
    [10, 4, 10, 10, 3, 19, 6, 22, 18, 22, 21, 19, 14, 10, 14, 4],
    [7, 15, 17, 15],
    [12, 18, 12, 19],
    [19, 6, 22, 6],
    [21, 4, 21, 8]
  ],
  wand: [
    "lilac",
    [2, 19, 12, 9, 15, 12, 5, 22, 2, 19],
    [6, 15, 9, 18],
    [17, 2, 18, 6, 22, 7, 18, 8, 17, 12, 16, 8, 12, 7, 16, 6, 17, 2],
    [4, 6, 8, 6],
    [6, 4, 6, 8],
    [17, 17, 21, 17],
    [19, 15, 19, 19]
  ]
};
function drawRune([hue, ...paths]) {
  const size = 25;
  const pixels = new Uint8Array(size * size);
  const mark = (x, y) => {
    const i = y * size + x;
    for (let dy = -1;dy <= 2; dy++)
      for (let dx = -1;dx <= 2; dx++) {
        if (x + dx < 0 || x + dx >= size || y + dy < 0 || y + dy >= size)
          continue;
        const j = i + dx + dy * size;
        pixels[j] = Math.max(pixels[j], dx >= 0 && dy >= 0 ? 2 : 1);
      }
    pixels[i + size] = Math.max(pixels[i + size], 3);
    pixels[i] = y < 9 || (x + y) % 9 < 4 ? 4 : 3;
  };
  for (const path of paths) {
    mark(path[0], path[1]);
    for (let i = 2;i < path.length; i += 2) {
      const x = path[i - 2], y = path[i - 1];
      const dx = path[i] - x, dy = path[i + 1] - y;
      const n = Math.max(Math.abs(dx), Math.abs(dy));
      for (let j = 1;j <= n; j++)
        mark(Math.round(x + j * dx / n), Math.round(y + j * dy / n));
    }
  }
  const strokes = ["", "", "", ""];
  for (let y = 0;y < size; y++) {
    for (let x = 0;x < size; ) {
      const shade = pixels[y * size + x];
      const start = x++;
      while (x < size && pixels[y * size + x] === shade)
        x++;
      if (shade)
        strokes[shade - 1] += `M${start} ${y}h${x - start}v1H${start}z`;
    }
  }
  return strokes.map((d, i) => `<path fill="${hues[hue][i]}" d="${d}"/>`).join("");
}
var svgCache = new Map;
function spellIconSvg(id) {
  let svg = svgCache.get(id);
  if (!svg) {
    svg = `<svg xmlns="http://www.w3.org/2000/svg" class="spellicon" viewBox="0 0 25 25" width="50" height="50" shape-rendering="crispEdges" aria-hidden="true">${drawRune(runes[id] ?? runes.wand)}</svg>`;
    svgCache.set(id, svg);
  }
  return svg;
}
var imgCache = new Map;
function spellIconImage(id) {
  let img = imgCache.get(id);
  if (!img) {
    img = new Image;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(spellIconSvg(id))}`;
    imgCache.set(id, img);
  }
  return img;
}

// src/effects.ts
var tau = Math.PI * 2;
var sun = "#ffb453";
var ice = "#65f6ff";
var pink = "#ff6d98";
var lilac = "#c38aff";
var lights = new Map;
function light(c, p, r, color) {
  let src = lights.get(color);
  if (!src) {
    src = document.createElement("canvas");
    src.width = src.height = 64;
    const ctx = src.getContext("2d");
    const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, color + "99");
    fade.addColorStop(0.38, color + "42");
    fade.addColorStop(1, color + "00");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 64, 64);
    lights.set(color, src);
  }
  c.drawImage(src, Math.round(p.x - r), Math.round(p.y - r), r * 2, r * 2);
}
function dot(c, x, y, size) {
  c.fillRect(Math.floor(x / 2) * 2, Math.floor(y / 2) * 2, size, size);
}
function orbit(c, p, r, color, start = 0, sweep = tau, size = 2) {
  c.fillStyle = color;
  const n = Math.ceil(r * sweep / size);
  for (let i = 0;i < n; i++) {
    const a = start + i * sweep / n;
    dot(c, p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, size);
  }
}
function beam(c, start, end, color, width, jitter = 0) {
  const n = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 1.8);
  c.fillStyle = color;
  for (let i = 0;i < n; i++) {
    const f = i / n;
    const j = jitter * Math.sin(Math.PI * f) * Math.sin(i * 0.43);
    dot(c, start.x + (end.x - start.x) * f + j - width / 2, start.y + (end.y - start.y) * f - j - width / 2, width);
  }
}
function projectile(c, pr, ticks) {
  const { kind, vel, pos } = pr;
  const hue = !pr.ownerIsPlayer ? "#ff404a" : kind === "heatbolt" ? "#ff9325" : kind === "grenade" ? "#bd53ff" : kind === "iceshard" ? ice : kind === "blink" ? "#38ffdc" : kind === "drill" ? sun : "#59cbff";
  const size = kind === "grenade" ? 6 : pr.ownerIsPlayer ? 3 : 5;
  for (let i = 8;i > 0; i--) {
    c.globalAlpha = (9 - i) / 12;
    c.fillStyle = hue;
    const f = i * 0.56;
    const width = Math.max(2, size * 2 - i);
    dot(c, pos.x - vel.x * f - width / 2, pos.y - vel.y * f - width / 2, width);
    if (i % 2 && (kind === "heatbolt" || kind === "iceshard"))
      dot(c, pos.x - vel.x * f + Math.sin(ticks + i) * 8, pos.y - vel.y * f + Math.cos(ticks + i) * 10, 2);
  }
  c.globalAlpha = 1;
  light(c, pos, size * 5, hue);
  orbit(c, pos, size, hue, 0, tau, 4);
  c.fillStyle = "#fffde6";
  dot(c, pos.x - size + 1, pos.y - size + 1, size * 2 - 2);
  if (kind === "grenade")
    orbit(c, pos, 10, lilac, ticks * 0.25, Math.PI);
  if (kind === "blink") {
    for (let side = 0;side < 2; side++)
      orbit(c, pos, 9 + Math.sin(ticks * 0.3) * 2, hue, ticks * 0.3 + Math.PI * side, 1.8);
    c.fillStyle = "#ebffff";
    for (let i = 1;i <= 3; i++) {
      const x = pos.x - i * vel.x, y = pos.y - i * vel.y;
      const r = 1 + (ticks + i * 2) % 4;
      c.fillRect(Math.round(x) - r, Math.round(y), r * 2 + 1, 1);
      c.fillRect(Math.round(x), Math.round(y) - r, 1, r * 2 + 1);
    }
  } else if (kind === "drill") {
    const heading = Math.atan2(vel.y, vel.x);
    for (let i = 0;i < 10; i++) {
      const a = i * tau / 10 + ticks * 0.4;
      orbit(c, pos, pr.radius * 0.65, hue, a, 0.31, 3);
      const age = (ticks + 7 * i) % 9;
      c.fillStyle = i % 2 ? sun : "#ffef97";
      dot(c, pos.x + Math.cos(a) * pr.radius - age * 4 * Math.cos(heading), pos.y + Math.sin(a) * pr.radius - age * 4 * Math.sin(heading), 2);
    }
  }
}
function effect(c, fx, ticks, caster) {
  const { kind, pos: p, from, radius: r, ttl, power } = fx;
  const spin = ticks * 0.12;
  if (kind === "rune" && fx.rune) {
    const f = Math.max(0, ttl / 26);
    const hue = fx.rune === "mend" ? "#52ff94" : fx.rune === "furnace" ? sun : fx.rune === "blink" || fx.rune === "flood" ? ice : lilac;
    c.save();
    c.globalAlpha = f * 0.48;
    orbit(c, p, r, hue);
    c.globalAlpha = Math.sqrt(f);
    for (let i = 0;i < 8; i++) {
      const a = i * tau / 8 + spin * 0.25;
      orbit(c, p, r - 3, hue, a, 0.35);
      orbit(c, p, r + 1, "#ffefd1", a, 0.04, 3);
    }
    const crest = { x: Math.round(p.x), y: Math.round(p.y - 17 - 21 * (1 - f)) };
    light(c, crest, 29, hue);
    c.globalCompositeOperation = "source-over";
    const icon = spellIconImage(fx.rune);
    if (icon.naturalWidth)
      c.drawImage(icon, crest.x - 12, crest.y - 12, 25, 25);
    c.restore();
  } else if (kind === "impact" || kind === "implosion") {
    const hue = kind === "implosion" ? ice : power > 0 ? sun : power < 0 ? ice : lilac;
    const f = Math.min(1, ttl / 10);
    const radius = r * (kind === "implosion" ? f : Math.sqrt(1 - f));
    c.globalAlpha = Math.sqrt(f);
    light(c, p, r, hue);
    orbit(c, p, radius, hue, 0, tau, 4);
    for (let i = 0;i < 10; i++) {
      const a = i * tau / 10 + spin * 0.1;
      const d = radius * (1.12 + 0.18 * Math.cos(i * 13));
      orbit(c, p, d, "#fff9ec", a, 0.13);
    }
    c.globalAlpha = 1;
  } else if (kind === "arc" || kind === "laserfx") {
    if (!from)
      return;
    const arc = kind === "arc";
    const jitter = arc ? 9 * Math.sin(ticks) : 0;
    const hue = arc ? "#42bbff" : "#ff478e";
    beam(c, from, p, hue + "36", 14, jitter);
    beam(c, from, p, hue, 6, jitter);
    beam(c, from, p, "#fffbe6", 2, jitter);
    if (arc || power > 0)
      light(c, p, 36, hue);
  } else if (kind === "well" || kind === "vortex") {
    const well = kind === "well";
    const hue = well ? lilac : "#66e6ff";
    light(c, p, r, hue);
    for (let arm = 0;arm < 3; arm++) {
      for (let step = 0;step < 56; step++) {
        const f = step / 56;
        const a = spin * 1.6 + arm * tau / 3 + f * 4;
        const radius = r * (1 - f);
        c.fillStyle = step % 8 === 0 ? "#fff" : hue;
        dot(c, p.x + Math.cos(a) * radius, p.y + Math.sin(a) * radius, step % 8 === 0 ? 4 : 2);
      }
    }
    if (well) {
      c.globalCompositeOperation = "source-over";
      c.fillStyle = "#12081f";
      for (let y = -12;y <= 12; y += 2) {
        const dx = Math.round(Math.sqrt(144 - y * y));
        c.fillRect(Math.round(p.x - dx), Math.round(p.y + y), dx * 2, 2);
      }
      orbit(c, p, 14, lilac);
      c.globalCompositeOperation = "lighter";
    }
  } else if (kind === "pump") {
    orbit(c, p, r, ice);
    orbit(c, caster, 24, sun);
    for (let n = 0;n < 12; n++) {
      const f = (ticks / 2 + n * 5) % 60 / 60;
      const x = p.x + (caster.x - p.x) * f, y = p.y + (caster.y - p.y) * f;
      c.fillStyle = f > 0.5 ? sun : ice;
      dot(c, x, y + Math.sin(f * 12 + spin) * 6, 4);
    }
  } else if (kind === "pulse") {
    const f = ttl % 12 / 12;
    orbit(c, p, r, lilac + "88");
    orbit(c, p, r * (Math.floor(ttl / 12) % 2 ? 1 - f : f), ice, 0, tau, 4);
  } else if (kind === "ward") {
    orbit(c, p, r, "#46ffcb99");
    for (let i = 0;i < 6; i++)
      orbit(c, p, r - 4, ice, spin + i * tau / 6, 0.56, 4);
  } else if (kind === "echo") {
    orbit(c, p, 16, lilac);
    orbit(c, p, 20, "#fffbe2", spin, tau * ttl / 16);
  } else if (kind === "mine") {
    for (let i = 0;i < 8; i++)
      orbit(c, p, r, sun, i * tau / 8, 0.35);
    light(c, p, 24, sun);
    c.fillStyle = "#ffedb9";
    for (let y = -7;y < 8; y += 2)
      c.fillRect(p.x - 8 + Math.abs(y), p.y + y, 16 - 2 * Math.abs(y), 2);
  }
}
function portal(c, pos, i, ticks) {
  const hue = [ice, lilac, sun, pink][Math.floor(i / 2) % 4];
  const spin = ticks * 0.07 * (i % 2 ? -1 : 1);
  c.save();
  c.globalCompositeOperation = "source-over";
  c.fillStyle = "#080521cf";
  for (let y = -23;y <= 23; y += 2) {
    const r = Math.round(Math.sqrt(24 ** 2 - y ** 2));
    c.fillRect(Math.round(pos.x) - r, Math.round(pos.y) + y - 1, r * 2, 2);
  }
  c.globalCompositeOperation = "lighter";
  orbit(c, pos, 24, hue);
  for (let k = 0;k < 3; k++) {
    const a = k * tau / 3 + spin;
    orbit(c, pos, 27, hue, a, 1.15);
    orbit(c, pos, 22, "#f7e7ff", a + 1.09, 0.12, 4);
    for (let j = 0;j < 11; j++) {
      const r = 20 - j * 1.6;
      c.globalAlpha = 0.8 - j * 0.07;
      c.fillStyle = hue;
      dot(c, pos.x + r * Math.cos(a + j * 0.17), pos.y + r * Math.sin(a + j * 0.17), 2);
    }
    c.globalAlpha = 1;
  }
  c.restore();
}
function drawMagic(c, w, heatmap) {
  c.save();
  if (heatmap) {
    for (const p of w.field.portals)
      orbit(c, p, 24, "#fff5ff");
  } else {
    c.globalCompositeOperation = "lighter";
    const player = w.player.center();
    w.field.portals.forEach((p, i) => portal(c, p, i, w.ticks));
    for (const fx of w.effects)
      effect(c, fx, w.ticks, player);
  }
  c.lineWidth = 1;
  for (const pr of w.projectiles) {
    if (!w.run.debug || !w.run.debugField)
      projectile(c, pr, w.ticks);
    else {
      c.strokeStyle = pr.ownerIsPlayer ? ice : pink;
      c.strokeRect(pr.pos.x - 3, pr.pos.y - 3, 6, 6);
    }
  }
  c.restore();
}
function drawWarnings(c, w) {
  if (w.practice)
    return;
  for (const e of w.enemies) {
    if (e.state !== "windup")
      continue;
    const { radius, windup } = ARCHETYPES[e.archetype];
    const f = 1 - e.stateTicks / windup;
    const p = e.body.center(), q = e.target;
    const hue = f > 0.72 ? "#ffdc87" : pink;
    light(c, p, 46, "#ff2445");
    if (radius) {
      c.fillStyle = "#ff254d32";
      for (let y = -radius;y < radius; y += 6) {
        const x = Math.sqrt(radius * radius - y * y);
        c.fillRect(q.x - x, q.y + y, x * 2, 3);
      }
      orbit(c, q, radius, "#ff406b", 0, tau, 4);
      orbit(c, q, radius * (1 - f), hue);
    } else {
      beam(c, p, q, "#ff325540", 8);
      const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 10);
      c.fillStyle = hue;
      for (let i = 0;i < n; i++) {
        const u = (i + w.ticks % 6 / 6) / n;
        dot(c, p.x + (q.x - p.x) * u, p.y + (q.y - p.y) * u, 4);
      }
      orbit(c, q, 12, hue);
    }
    const y = Math.max(20, e.body.coord.y - 24);
    c.fillStyle = "#180723";
    c.fillRect(p.x - 6, y - 9, 12, 17);
    c.fillStyle = hue;
    c.fillRect(p.x - 2, y - 8, 4, 9);
    c.fillRect(p.x - 2, y + 3, 4, 4);
    c.fillRect(p.x - 18, y + 11, 36 * f, 2);
  }
}
function drawSources(c, w) {
  const { field, ticks } = w;
  for (const source of field.sources) {
    const { pos, power, active } = source;
    const gx = Math.floor((pos.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((pos.y - FIELD_ORIGIN.y) / FIELD_CELL);
    if (!field.baseField[gy * FIELD_COLS + gx])
      continue;
    const draft = source.kind === "draft";
    const hue = !active ? "#696184" : draft ? "#5dffd7" : power < 0 ? ice : "#ff9361";
    const bright = !active ? "#9188af" : power < 0 || draft ? "#dcffff" : "#ffefaf";
    const strength = active ? Math.min(1, Math.abs(power)) : 0;
    c.save();
    c.translate(Math.round(pos.x), Math.round(pos.y));
    if (strength) {
      c.globalCompositeOperation = "lighter";
      const r = (draft ? 55 : 44) + 3 * Math.sin(ticks * 0.15);
      c.globalAlpha = 0.3 + strength * 0.7;
      light(c, { x: 0, y: -7 }, r, hue);
      if (draft) {
        for (let j = 0;j < 26; j++) {
          const age = (ticks * (1 + j % 3) + j * 43) % 192;
          const h = power < 0 ? age : 192 - age;
          const offset = j * 29 % 82 - 41;
          const v = field.velocityAt({ x: pos.x + offset, y: pos.y - h });
          const x = offset + v.x * 6 + Math.sin(h / 24 + j) * 4;
          c.globalAlpha = Math.sin(h * Math.PI / 192) * Math.min(0.86, Math.abs(v.y) + 0.1);
          c.fillStyle = j % 3 ? hue : bright;
          for (let n = 0;n < 7; n++)
            dot(c, x - n * v.x, -h - n * v.y * 1.5, 2);
        }
        for (let j = 0;j < 3; j++) {
          const h = 16 + (ticks * (power < 0 ? 1 : -1) % 144 + j * 48 + 144) % 144;
          c.globalAlpha = 0.4 * strength * Math.sin((h - 16) * Math.PI / 144);
          c.fillStyle = hue;
          for (let n = -5;n <= 5; n++)
            dot(c, n * 2, -h - Math.sign(power) * Math.abs(n), 2);
        }
      } else {
        for (let j = 0;j < 15; j++) {
          const f = (ticks + j * 13) % 36 / 36;
          const x = (1 + f) * (j * 17 % 33 - 16);
          const y = -f * (32 + j % 4 * 6);
          const v = field.velocityAt({ x: pos.x + x, y: pos.y + y });
          c.fillStyle = j % 2 ? hue : bright;
          c.globalAlpha = (1 - f) * strength;
          dot(c, x + v.x * 7, y + v.y * 7, 2);
        }
      }
      c.globalAlpha = 1;
      c.globalCompositeOperation = "source-over";
    }
    c.fillStyle = "#0d0923";
    c.fillRect(-30, 0, 60, 12);
    c.fillRect(-26, -2, 52, 16);
    c.fillStyle = "#554681";
    c.fillRect(-24, 10, 48, 2);
    for (const side of [-1, 1]) {
      c.save();
      c.scale(side, 1);
      c.fillStyle = "#9689c7";
      c.fillRect(25, 0, 5, 8);
      c.fillRect(23, -2, 5, 4);
      c.fillStyle = "#f3dbb9";
      c.fillRect(25, -2, 3, 2);
      c.fillStyle = hue;
      c.fillRect(9, 0, 13, 2);
      for (let k = 0;k < 3; k++) {
        c.fillStyle = "#605894";
        c.fillRect(12 + k * 4, 3, 2, 5);
        c.fillStyle = active ? hue : "#352a4d";
        c.fillRect(12 + k * 4, 4, 2, 2);
      }
      c.restore();
    }
    if (draft) {
      const axle = { x: 0, y: 4 };
      orbit(c, axle, 10, "#0b0823", 0, tau, 4);
      orbit(c, axle, 10, "#968bcd");
      for (let j = 0;j < 4; j++) {
        const a = j * tau / 4 + (active ? ticks * 0.16 * Math.sign(power) : 0);
        for (let n = 2;n < 9; n += 2) {
          c.fillStyle = n < 5 ? "#59528d" : hue;
          dot(c, Math.cos(a + n * 0.09) * n, 4 + Math.sin(a + n * 0.09) * n, 3);
        }
      }
      c.fillStyle = bright;
      c.fillRect(-2, 2, 4, 4);
    } else {
      const y = active ? Math.round(2 * Math.sin(ticks * 0.13)) : 2;
      for (let i = -10;i <= 10; i += 2) {
        const half = 7 - Math.floor(Math.abs(i) / 2);
        c.fillStyle = "#160f29";
        c.fillRect(-half - 2, y + i - 6, half * 2 + 4, 2);
        c.fillStyle = hue;
        c.fillRect(-half, y + i - 6, half * 2, 2);
        c.fillStyle = i < 0 ? bright : "#100a3455";
        c.fillRect(-half, y + i - 6, half, 2);
      }
      c.fillStyle = bright;
      c.fillRect(-1, y - 10, 2, 9);
      c.fillRect(-5, y - 6, 10, 2);
    }
    c.restore();
  }
}

// src/i18n.ts
var STRINGS = {
  "menu.title": { ru: "MAGNUM OPUS", en: "MAGNUM OPUS" },
  "menu.start": { ru: "Начать игру", en: "Start run" },
  "menu.guide": { ru: "Гримуар", en: "Grimoire" },
  "menu.scores": { ru: "Рекорды", en: "High scores" },
  "menu.scoresEmpty": { ru: "Здесь появятся результаты завершённых забегов.", en: "Finish a run to record your first score." },
  "menu.sound": { ru: "Звук", en: "Sound" },
  "menu.back": { ru: "Главное меню", en: "Main menu" },
  "menu.close": { ru: "Закрыть", en: "Close" },
  "menu.quit": { ru: "Завершить забег и вернуться в меню?", en: "End this run and return to the menu?" },
  "menu.pause": { ru: "Пауза", en: "Paused" },
  "menu.resume": { ru: "Продолжить", en: "Resume" },
  "menu.intro": { ru: "Пройдите пять волн за три попытки. Между боями собирайте жезлы и проверяйте их на манекенах.", en: "Clear five waves in three attempts. Build wands and test them on dummies between fights." },
  "hub.workshop": { ru: "Мастерская", en: "Workshop" },
  "hub.test": { ru: "Испытать жезл", en: "Test wand" },
  "hub.reset": { ru: "Сброс", en: "Reset" },
  "hub.return": { ru: "Назад", en: "Back" },
  "hub.incoming": { ru: "Противники", en: "Opponents" },
  "hub.cost": { ru: "Мана за цикл", en: "Mana per cycle" },
  "hub.invalid": { ru: "Добавьте заклинание в активный жезл.", en: "Add an action spell to the active wand." },
  "hub.sort": { ru: "Перетащите руну или выберите её и нажмите на слот.", en: "Drag a rune or select it and click a slot." },
  "hub.effect": { ru: "Операторы меняют следующее заклинание по кругу. Пустые слоты пропускаются.", en: "Operators modify the next spell in the loop. Empty slots are skipped." },
  "hub.stash": { ru: "Снять руну", en: "Unequip rune" },
  "hub.drop": { ru: "Сюда можно перенести руну с жезла", en: "Drop a rune here to unequip it" },
  "hub.wand": { ru: "Жезл", en: "Wand" },
  "hub.new": { ru: "Новый жезл", en: "New wand" },
  "hub.expand": { ru: "+2 слота всем", en: "+2 slots each" },
  "kinetic": { ru: "Кинетика", en: "Kinetic" },
  "heat": { ru: "Тепло", en: "Thermal" },
  "meta": { ru: "Оператор", en: "Operator" },
  "emitter": { ru: "Эмиттер", en: "Emitter" },
  "common": { ru: "Обычное", en: "Common" },
  "uncommon": { ru: "Необычное", en: "Uncommon" },
  "rare": { ru: "Редкое", en: "Rare" },
  "epic": { ru: "Эпическое", en: "Epic" },
  "hint.dodge": { ru: "Уйдите с линии удара, пока враг замахивается. Атакуйте, когда он отступает.", en: "Dodge the marked attack during windup. Strike while the enemy recovers." },
  "hint.heat": { ru: "Жар и холод ранят и вас.", en: "Heat and cold hurt you too." },
  "runend.won": { ru: "Все волны пройдены", en: "All waves cleared" },
  "hub.round": { ru: "Раунд", en: "Round" },
  "hub.attempts": { ru: "Попытки", en: "Attempts" },
  "hub.gold": { ru: "Золото", en: "Gold" },
  "hub.hp": { ru: "Здоровье", en: "Health" },
  "hub.tabShop": { ru: "Магазин", en: "Shop" },
  "hub.tabAssembly": { ru: "Сборка", en: "Assembly" },
  "hub.tabInventory": { ru: "Инвентарь", en: "Inventory" },
  "hub.startRound": { ru: "В бой", en: "Fight" },
  "shop.reroll": { ru: "Переброс", en: "Reroll" },
  "shop.buy": { ru: "Купить", en: "Buy" },
  "shop.sold": { ru: "Продано", en: "Sold" },
  "shop.wandSlots": { ru: "слотов", en: "slots" },
  "shop.expand": { ru: "Расширить жезлы", en: "Expand wands" },
  "shop.expandDesc": { ru: "+2 слота всем жезлам; новые жезлы тоже получат их", en: "+2 slots on all wands; new wands get them too" },
  "shop.spellCount": { ru: "Заклинания", en: "Spells" },
  "assembly.wands": { ru: "Жезлы", en: "Wands" },
  "assembly.emptySlot": { ru: "Пустой слот", en: "Empty slot" },
  "assembly.addSlot": { ru: "Купить слот для этого жезла", en: "Buy one slot for this wand" },
  "library.sort": { ru: "Порядок в школе", en: "Sort within school" },
  "library.name": { ru: "Название", en: "Name" },
  "library.rarity": { ru: "Редкость", en: "Rarity" },
  "assembly.active": { ru: "активный", en: "active" },
  "assembly.makeActive": { ru: "сделать активным", en: "make active" },
  "assembly.sell": { ru: "Продать жезл", en: "Sell wand" },
  "assembly.inventory": { ru: "Инвентарь (перетащите в слот)", en: "Inventory (drag into a slot)" },
  "assembly.export": { ru: "Код билда", en: "Build code" },
  "assembly.exportBtn": { ru: "Экспорт", en: "Export" },
  "assembly.importBtn": { ru: "Импорт", en: "Import" },
  "assembly.importBad": { ru: "Неверный код билда", en: "Invalid build code" },
  "inventory.empty": { ru: "Пусто — купите заклинания в магазине", en: "Empty — buy spells in the shop" },
  "inventory.equipped": { ru: "экипировано", en: "equipped" },
  "tooltip.mana": { ru: "мана", en: "mana" },
  "tooltip.damage": { ru: "урон", en: "damage" },
  "splash.round": { ru: "Раунд", en: "Round" },
  "splash.waveType": { ru: "Волна мобов", en: "Mob wave" },
  "splash.goal": { ru: "Цель: уничтожить всех врагов", en: "Goal: destroy all enemies" },
  "splash.go": { ru: "Начать бой", en: "Begin wave" },
  "result.victory": { ru: "Волна зачищена!", en: "Wave cleared!" },
  "result.stars": { ru: "Звёзды", en: "Stars" },
  "result.gold": { ru: "Золото за волну", en: "Wave gold" },
  "result.noHpBonus": { ru: "+10 — не потерял ни единого HP", en: "+10 — took no damage" },
  "result.continue": { ru: "В мастерскую", en: "Workshop" },
  "death.title": { ru: "Вы пали", en: "You fell" },
  "death.attemptsLeft": { ru: "Осталось попыток", en: "Attempts left" },
  "death.retry": { ru: "Ещё раз", en: "Try again" },
  "runend.title": { ru: "Забег окончен", en: "Run over" },
  "runend.stars": { ru: "Сумма звёзд", en: "Total stars" },
  "runend.best": { ru: "Лучший раунд", en: "Best round" },
  "runend.cleared": { ru: "Раундов пройдено", en: "Rounds cleared" },
  "runend.again": { ru: "Новая игра", en: "New run" },
  "hint.goal": { ru: "Уничтожьте всех врагов", en: "Eliminate all enemies" }
};
var lang = "ru";
if (typeof localStorage !== "undefined") {
  const saved = localStorage.getItem("nab_lang");
  if (saved === "ru" || saved === "en")
    lang = saved;
}
function getLang() {
  return lang;
}
function setLang(l) {
  lang = l;
  if (typeof localStorage !== "undefined")
    localStorage.setItem("nab_lang", l);
}
function t(key) {
  return STRINGS[key][lang];
}
function pick(pair) {
  return pair[lang];
}

// src/renderer.ts
var GAME_W = 960;
var GAME_H = 540;
var HITBOX_VIEW = { ru: "Хитбоксы", en: "Hitboxes" };
var DEBUG_FIELDS = [
  { ru: "Нет", en: "None" },
  { ru: "Плотность", en: "Density" },
  { ru: "Давление", en: "Pressure" },
  { ru: "Ветер", en: "Wind" },
  { ru: "Температура", en: "Temperature" },
  { ru: "Влажность", en: "Moisture" },
  { ru: "Гравитация", en: "Gravity" },
  { ru: "Метрика", en: "Metric" },
  { ru: "Связность", en: "Cohesion" },
  HITBOX_VIEW
];
function fieldLabel(index) {
  return pick(DEBUG_FIELDS[index] ?? DEBUG_FIELDS[0]);
}
var MATERIALS = {
  [MAT_AIR]: { ru: "Воздух", en: "Air" },
  [MAT_STONE]: { ru: "Камень", en: "Stone" },
  [MAT_WATER]: { ru: "Вода", en: "Water" },
  [MAT_ICE]: { ru: "Лёд", en: "Ice" },
  [MAT_STEAM]: { ru: "Пар", en: "Steam" }
};
var white2 = "#faf5ff";
var cyan2 = "#63deff";
var lilac2 = "#c0adff";
var rose2 = "#ff6389";
function vector(c, x, y, v, length) {
  const magnitude = Math.hypot(v.x, v.y);
  if (magnitude < 0.005) {
    c.rect(x - 0.5, y - 0.5, 1, 1);
    return;
  }
  const dx = v.x / magnitude, dy = v.y / magnitude;
  const u = x + length * 0.5 * dx, z = y + length * 0.5 * dy;
  c.moveTo(x - length * 0.5 * dx, y - length * 0.5 * dy);
  c.lineTo(u, z);
  c.lineTo(u - dx * 3 + dy * 3, z - dy * 3 - dx * 3);
  c.moveTo(u, z);
  c.lineTo(u - dx * 3 - dy * 3, z - dy * 3 + dx * 3);
}
function shadeMetric(d, metric, i, gx, gy, phase) {
  const slow = metric[i] < 1;
  const strength = Math.abs(metric[i] - 1);
  const spacing = slow ? 8 : 12;
  const u = gx + 4 * (metric[i + 5] - metric[i - 5]);
  const v = gy + 4 * (metric[i + 5 * FIELD_COLS] - metric[i - 5 * FIELD_COLS]);
  const lineX = Math.max(0, 1 - Math.abs(u - spacing * Math.round(u / spacing)));
  const lineY = Math.max(0, 1 - Math.abs(v - spacing * Math.round(v / spacing)));
  const outer = slow ? 1 - Math.max(metric[i - 1], metric[i + 1], metric[i - FIELD_COLS], metric[i + FIELD_COLS]) : Math.min(metric[i - 1], metric[i + 1], metric[i - FIELD_COLS], metric[i + FIELD_COLS]) - 1;
  const front = slow ? 0.12 + phase * 0.62 : 1.12 - phase;
  const rim = outer < 0.12 && strength >= 0.12;
  const pulse = outer < front && strength >= front;
  const light = Math.max(0.43 * (lineX + lineY), rim ? 1 : pulse ? 0.8 : 0);
  const o = 4 * i;
  const under = d[o + 3] / 255;
  const opacity = Math.min(1, (strength - 0.04) * 12) * (0.16 + 0.57 * light) * (1 - 0.68 * under);
  const alpha = opacity + under * (1 - opacity);
  const mix = opacity / alpha;
  d[o] += ((slow ? 12 + 96 * light : 255) - d[o]) * mix;
  d[o + 1] += (70 + 165 * light - d[o + 1]) * mix;
  d[o + 2] += ((slow ? 224 + 31 * light : 8 + 120 * light) - d[o + 2]) * mix;
  d[o + 3] = 255 * alpha;
}

class Renderer {
  ctx;
  fieldCvs = document.createElement("canvas");
  fieldCtx;
  fieldImg;
  viewScale = 1;
  cameraX = 0;
  cameraY = 0;
  skies = ["observatory", "castle", "caves"].map((id) => {
    const sky = new Image;
    sky.src = artwork(id);
    return sky;
  });
  lastPlayer;
  hp = new Map;
  hits = [];
  hurt = -100;
  mana = 0;
  castTick = -100;
  constructor(canvas) {
    canvas.width = GAME_W;
    canvas.height = GAME_H;
    this.ctx = canvas.getContext("2d");
    this.ctx.imageSmoothingEnabled = false;
    this.fieldCvs.width = FIELD_COLS;
    this.fieldCvs.height = FIELD_ROWS;
    this.fieldCtx = this.fieldCvs.getContext("2d");
    this.fieldImg = this.fieldCtx.createImageData(FIELD_COLS, FIELD_ROWS);
  }
  fitWindow() {
    this.viewScale = Math.min(window.innerWidth / GAME_W, window.innerHeight / GAME_H);
  }
  get scale() {
    return this.viewScale;
  }
  toGame(clientX, clientY, canvas) {
    const r = canvas.getBoundingClientRect();
    return {
      x: (clientX - r.left) * GAME_W / r.width + this.cameraX,
      y: (clientY - r.top) * GAME_H / r.height + this.cameraY
    };
  }
  track(w) {
    this.cameraX = Math.round(clamp(w.player.center().x - GAME_W / 2, 0, ARENA_W - GAME_W));
    this.cameraY = Math.round(clamp(w.player.center().y - 350, 0, ARENA_H - GAME_H));
  }
  render(w) {
    this.track(w);
    if (w.player !== this.lastPlayer) {
      this.lastPlayer = w.player;
      this.hits = [];
      this.hp.clear();
      this.hurt = -100;
      this.mana = w.run.mana;
      this.castTick = -100;
    }
    if (w.run.mana < this.mana)
      this.castTick = w.ticks;
    this.mana = w.run.mana;
    const c = this.ctx;
    const showRoutes = w.run.debug && DEBUG_FIELDS[w.run.debugField] === HITBOX_VIEW;
    const layer = w.run.debug && !showRoutes ? w.run.debugField : 0;
    if (!layer)
      this.backdrop(w.ticks, this.skies[w.field.biome]);
    c.save();
    c.translate(-this.cameraX, -this.cameraY);
    this.drawField(w, layer);
    if (!layer)
      drawSources(c, w);
    drawMagic(c, w, layer !== 0);
    drawWarnings(c, w);
    this.drawActors(w, showRoutes);
    c.restore();
    this.drawHud(w);
    this.reticle(w);
    this.drawSensor(w);
  }
  backdrop(tick, sky) {
    const c = this.ctx;
    c.fillStyle = "#14112c";
    c.fillRect(0, 0, GAME_W, GAME_H);
    if (sky.naturalWidth) {
      const scale = Math.max((GAME_W + 118) / sky.naturalWidth, (GAME_H + 92) / sky.naturalHeight);
      const width = Math.ceil(sky.naturalWidth * scale), height = Math.ceil(sky.naturalHeight * scale);
      c.drawImage(sky, Math.round((GAME_W - width + 118) / 2 - 118 * this.cameraX / (ARENA_W - GAME_W)), Math.round((GAME_H - height + 92) / 2 - 92 * this.cameraY / Math.max(1, ARENA_H - GAME_H)), width, height);
      c.fillStyle = "#09072075";
      c.fillRect(0, 0, GAME_W, GAME_H);
    }
    for (let i = 0;i < 70; i++) {
      const x = Math.floor((i * 311.3 - this.cameraX * 0.45 + GAME_W) % GAME_W);
      const y = Math.floor(((i * 157.4 - this.cameraY * 0.45 - tick * (0.1 + 0.05 * (i % 4))) % GAME_H + GAME_H) % GAME_H);
      c.fillStyle = i % 4 === 0 ? "#ccbcffb0" : "#b3f2ff78";
      c.fillRect(x, y, i % 4 === 0 ? 2 : 1, 2);
    }
  }
  drawField(w, layer) {
    const d = this.fieldImg.data;
    const {
      waveField: wave,
      baseField: base,
      tempField: temp,
      materialField: mat,
      velXField: vx,
      velYField: vy,
      waterField: water,
      flowXField: flowX,
      flowYField: flowY,
      metricField: metric
    } = w.field;
    const left = Math.floor((this.cameraX - FIELD_ORIGIN.x) / FIELD_CELL);
    const right = left + Math.ceil(GAME_W / FIELD_CELL) + 1;
    const top = Math.floor((this.cameraY - FIELD_ORIGIN.y) / FIELD_CELL);
    const bottom = top + Math.ceil(GAME_H / FIELD_CELL) + 1;
    const phase = Math.floor(w.ticks / 4);
    const metricPhase = w.ticks % 72 / 72;
    const p = { x: 0, y: 0 };
    const c = this.ctx;
    for (let gy = top;gy < bottom; gy++) {
      for (let gx = left;gx < right; gx++) {
        const i = gy * FIELD_COLS + gx;
        if (layer) {
          p.x = FIELD_ORIGIN.x + gx * FIELD_CELL;
          p.y = FIELD_ORIGIN.y + gy * FIELD_CELL;
          let signal = 0;
          switch (layer) {
            case 1:
              signal = w.field.densityAt(p);
              break;
            case 2:
              signal = wave[i] * 2;
              break;
            case 3:
              signal = Math.sqrt(vx[i] ** 2 + vy[i] ** 2) / 3;
              break;
            case 4:
              signal = temp[i] / 100;
              break;
            case 5:
              signal = w.field.moistureAt(p);
              break;
            case 6: {
              const gravity = w.field.gravityAt(p);
              signal = Math.sqrt(gravity.x ** 2 + gravity.y ** 2) / 3;
              break;
            }
            case 7:
              signal = w.field.metricAt(p) - 1;
              break;
            case 8:
              signal = w.field.cohesionAt(p);
              break;
          }
          const k = Math.sqrt(Math.min(1, Math.abs(signal)));
          const positive = signal >= 0;
          const o = 4 * i;
          d[o] = 9 + k * (positive ? 244 : 37);
          d[o + 1] = 7 + k * k * (positive ? 198 : 218);
          d[o + 2] = 30 + k * (positive ? 73 : 225);
          d[o + 3] = 255;
          continue;
        }
        let r = 0, g = 0, b = 0, a = 0;
        if (base[i] >= FIELD_SOLID_THRESHOLD) {
          const edge = base[i - FIELD_COLS] < FIELD_SOLID_THRESHOLD;
          const seam = (gx + Math.floor(gy / 4) * 4) % 9;
          const grain = (gx * 53 + gy * 13 + gx * gy) % 12;
          const cut = !base[i - 1] || !base[i + 1] || !base[i + FIELD_COLS];
          if (edge) {
            const flash = (gx + phase) % 43 < 3;
            r = flash ? 218 : 106 + grain;
            g = flash ? 232 : 101 + grain;
            b = 221 + grain;
          } else if (cut || !seam || gy % 4 === 0) {
            r = 12;
            g = 9;
            b = 33;
          } else {
            const shine = !base[i - 2 * FIELD_COLS] ? 35 : 0;
            r = 28 + grain + shine;
            g = 24 + grain + shine;
            b = 56 + grain * 2 + shine;
            if (seam === 2 && shine && gx % 3 === 2) {
              r = 125;
              g = 180;
              b = 255;
            }
          }
          if (w.field.biome === 1) {
            r += edge ? 88 : 14;
            g += edge ? 38 : 8;
            b -= edge ? 87 : 2;
          } else if (w.field.biome === 2) {
            const facet = Math.floor((gx + gy) / 3) * Math.floor((gy - gx) / 4) % 15;
            r = edge ? 95 + grain : 26 + facet;
            g = edge ? 191 + grain * 4 : 42 + facet + grain;
            b = edge ? 218 + grain : 74 + 2 * facet;
          }
          a = 255;
        } else if (Math.abs(wave[i]) > 0.015) {
          const strength = Math.abs(wave[i]);
          const line = Math.floor(strength * 40) % 4 === 3;
          r = wave[i] < 0 ? 182 : 68;
          g = wave[i] < 0 ? 89 : 194;
          b = 255;
          a = Math.min(194, strength * (line ? 780 : 375));
        }
        if (mat[i] === MAT_WATER) {
          const depth = mat[i - FIELD_COLS] !== MAT_WATER ? 0 : mat[i - 2 * FIELD_COLS] !== MAT_WATER ? 1 : mat[i - 3 * FIELD_COLS] !== MAT_WATER ? 2 : 3;
          const vertical = Math.abs(flowY[i]) > Math.abs(flowX[i]);
          const flow = vertical ? flowY[i] : flowX[i];
          const along = vertical ? gy : gx, across = vertical ? gx : gy;
          const offset = across * 7 + across * across % 23;
          const band = along * Math.sign(flow) + offset - Math.floor(w.ticks * 0.7) & 31;
          const rim = mat[i - 1] !== MAT_WATER || mat[i + 1] !== MAT_WATER || mat[i + FIELD_COLS] === MAT_AIR;
          const gleam = (rim ? 1 : 0) + Math.min(1, Math.abs(flow) * 3) * Math.max(0, 3 - band);
          r = 12 + 11 * (3 - depth) + 35 * gleam;
          g = 58 + 36 * (3 - depth) + 48 * gleam;
          b = 174 + 27 * (3 - depth) + 27 * gleam;
          a = 84 + 122 * water[i] + 15 * gleam;
        } else if (mat[i] === MAT_ICE) {
          r = (gx + gy) % 5 === 0 ? 255 : 148;
          g = 231;
          b = 255;
          a = 255;
        } else if (mat[i] === MAT_STEAM) {
          r = 250;
          g = 224;
          b = 214;
          a = 160;
        }
        if (wave[i] > 0.1) {
          p.x = FIELD_ORIGIN.x + gx * FIELD_CELL;
          p.y = FIELD_ORIGIN.y + gy * FIELD_CELL;
          if (w.field.isSolid(p)) {
            r = 144;
            g = 218;
            b = 255;
            a = 224;
          }
        }
        const value = temp[i];
        if (Math.abs(value) > 2 && mat[i] !== MAT_ICE && mat[i] !== MAT_STEAM) {
          const flicker = (gx * 37 + (gy + phase) * 125 + gx * (gy + phase)) % 29 * 2;
          const heat = Math.abs(value);
          const blend = base[i] || mat[i] === MAT_WATER ? Math.min(0.9, heat / 60) : 1;
          r += ((value > 0 ? 255 : 52 + heat) - r) * blend;
          g += ((value > 0 ? 34 : 139) + heat * 1.6 + flicker - g) * blend;
          b += ((value > 0 ? 32 + heat * 0.5 : 255) - b) * blend;
          a = Math.max(a, Math.min(225, heat * 8));
        }
        const o = i * 4;
        d[o] = r;
        d[o + 1] = g;
        d[o + 2] = b;
        d[o + 3] = a;
        if (Math.abs(metric[i] - 1) > 0.04)
          shadeMetric(d, metric, i, gx, gy, metricPhase);
      }
    }
    this.fieldCtx.putImageData(this.fieldImg, 0, 0, left, top, right - left, bottom - top);
    c.drawImage(this.fieldCvs, left, top, right - left, bottom - top, left * FIELD_CELL + FIELD_ORIGIN.x, top * FIELD_CELL + FIELD_ORIGIN.y, (right - left) * FIELD_CELL, (bottom - top) * FIELD_CELL);
    if (layer) {
      if (layer === 3 || layer === 6) {
        c.strokeStyle = white2;
        c.lineWidth = 1.5;
        c.beginPath();
        for (let gy = top - top % 6;gy < bottom; gy += 6)
          for (let gx = left - left % 6;gx < right; gx += 6) {
            p.x = FIELD_ORIGIN.x + (gx + 0.5) * FIELD_CELL;
            p.y = FIELD_ORIGIN.y + (gy + 0.5) * FIELD_CELL;
            const v = layer === 3 ? w.field.velocityAt(p) : w.field.gravityAt(p);
            if (v.x * v.x + v.y * v.y > 0.0001)
              vector(c, p.x, p.y, v, Math.min(19, 6 + 5 * Math.hypot(v.x, v.y)));
          }
        c.stroke();
      }
      return;
    }
    for (let gy = top;gy < bottom; gy++) {
      for (let gx = left;gx < right; gx++) {
        const i = gy * FIELD_COLS + gx;
        const x = FIELD_ORIGIN.x + gx * FIELD_CELL;
        const y = FIELD_ORIGIN.y + gy * FIELD_CELL;
        if ((mat[i] === MAT_WATER || mat[i] === MAT_AIR && water[i] > 0.04) && water[i - FIELD_COLS] <= 0.04) {
          const h = Math.ceil(FIELD_CELL * Math.min(1, water[i]));
          const ripple = Math.sin(gx * 0.52 - w.ticks * 0.08) + Math.sin(gx * 0.31 + w.ticks * 0.05);
          c.fillStyle = h === 1 ? "#62ceffc0" : ripple > 0.8 ? "#f1ffff" : "#7ffbff";
          c.fillRect(x, y + FIELD_CELL - h, FIELD_CELL, ripple > 0.8 && h > 1 ? 2 : 1);
        }
        if (mat[i] === MAT_STEAM && i % 3 === 0) {
          const age = (w.ticks + i * 7) % 29;
          const u = x + Math.round(5 * Math.sin(age * 0.2 + i) + age * vx[i]);
          const v = y + Math.round((vy[i] - 0.8) * age);
          const radius = 2 + Math.floor(age / 7) * 2;
          c.fillStyle = "#ffe6dd";
          c.globalAlpha = 0.44 * (1 - age / 29);
          c.fillRect(u - radius, v - 2, radius * 2, 4);
          c.fillRect(u - radius + 1, v - radius, radius * 2 - 2, radius * 2);
          c.globalAlpha = 1;
        }
        if (base[i] < FIELD_SOLID_THRESHOLD || base[i - FIELD_COLS] >= FIELD_SOLID_THRESHOLD)
          continue;
        c.fillStyle = "#e3d8ff88";
        c.fillRect(x, y, 4, 1);
        if (w.field.biome === 2) {
          if (i % 7 === 0) {
            c.fillStyle = "#219e9f";
            c.fillRect(x, y + 2, 2, 4);
          }
          continue;
        }
        if (base[i + FIELD_COLS] < FIELD_SOLID_THRESHOLD || base[i + 2 * FIELD_COLS] < FIELD_SOLID_THRESHOLD)
          continue;
        const joint = (gx + gy) % 14;
        if (!base[i - 1] || !base[i + 1] || joint === 0 || joint === 7) {
          c.fillStyle = "#8274b6";
          c.fillRect(x, y + 2, 4, 9);
          c.fillStyle = "#ffda99";
          c.fillRect(x + 1, y + 4, 2, 2);
          c.fillStyle = "#291e4c";
          c.fillRect(x + 1, y + 7, 2, 4);
        } else {
          c.fillStyle = "#26204d";
          c.fillRect(x, y + 5, 4, 4);
          c.fillStyle = joint > 7 ? "#675591" : "#b39fea";
          c.fillRect(x, y + 6, 4, 1);
          if (joint === 4 || joint === 10) {
            c.fillStyle = "#9c92ff";
            c.fillRect(x + 1, y + 5, 2, 4);
          }
        }
      }
    }
    for (let gy = top - top % 3;gy < bottom; gy += 3) {
      for (let gx = left - left % 3;gx < right; gx += 3) {
        const i = gy * FIELD_COLS + gx;
        const hot = temp[i] > 20;
        if (!hot && temp[i] >= -10)
          continue;
        const age = (w.ticks + i * 7 + gx * gy) % 23;
        const x = FIELD_ORIGIN.x + gx * FIELD_CELL + Math.round(4 * Math.sin(i + age * 0.25) + age * vx[i]);
        const y = FIELD_ORIGIN.y + gy * FIELD_CELL + Math.round(age * (vy[i] + (hot ? -1.5 : 0.6)));
        c.globalAlpha = 1 - age / 23;
        c.fillStyle = hot ? "#fff098" : "#eeffff";
        c.fillRect(x, y, 2, hot ? 6 : 4);
        if (!hot)
          c.fillRect(x - 2, y + 2, 6, 2);
      }
    }
    c.globalAlpha = 1;
    c.strokeStyle = w.showVectors ? "#98edff94" : "#acdbff85";
    c.lineWidth = w.showVectors ? 1 : 2;
    c.beginPath();
    for (let gy = top - top % 4;gy < bottom; gy += 4) {
      for (let gx = left - left % 4;gx < right; gx += 4) {
        const i = gy * FIELD_COLS + gx;
        const speed = Math.hypot(vx[i], vy[i]);
        if (speed < (w.showVectors ? 0.05 : 0.25))
          continue;
        const phase = w.showVectors ? 0 : (w.ticks + gx * 3 + gy * 7) % 13 - 6;
        const x = FIELD_ORIGIN.x + (gx + 0.5) * FIELD_CELL + phase * vx[i];
        const y = FIELD_ORIGIN.y + (gy + 0.5) * FIELD_CELL + phase * vy[i];
        const f = Math.min(14, speed * 12) / speed;
        c.moveTo(x, y);
        const u = x + vx[i] * f, v = y + vy[i] * f;
        c.lineTo(u, v);
        if (w.showVectors && speed > 0.35) {
          c.lineTo(u - (vx[i] + vy[i]) * f * 0.22, v - (vy[i] - vx[i]) * f * 0.22);
          c.moveTo(u, v);
          c.lineTo(u - (vx[i] - vy[i]) * f * 0.22, v - (vy[i] + vx[i]) * f * 0.22);
        }
      }
    }
    c.stroke();
    for (let gy = top - top % 7;gy < bottom; gy += 7) {
      for (let gx = left - left % 7;gx < right; gx += 7) {
        p.x = FIELD_ORIGIN.x + gx * FIELD_CELL;
        p.y = FIELD_ORIGIN.y + gy * FIELD_CELL;
        const g = w.field.gravityAt(p);
        if (g.y > 0.67 && g.y < 1.26 && Math.abs(g.x) < 0.14)
          continue;
        const age = (w.ticks + gx * 13 + gy * 17) % 32;
        c.globalAlpha = Math.sin(age * Math.PI / 32) * 0.78;
        c.strokeStyle = "#dda5ff";
        c.beginPath();
        if (g.x * g.x + g.y * g.y < 0.06) {
          c.rect(p.x - 2, p.y - 2, 4, 4);
        } else {
          vector(c, p.x + (age - 16) * g.x * 0.6, p.y + (age - 16) * g.y * 0.6, g, 9);
        }
        c.stroke();
      }
    }
    c.globalAlpha = 1;
  }
  drawActors(w, showRoutes) {
    const c = this.ctx, tick = w.ticks;
    const live = new Set([w.player, ...w.enemies.map((e) => e.body)]);
    if (w.practice) {
      for (const [dummy, damage] of w.dummyHits) {
        const pos = dummy.body.center();
        const recent = this.hits.find((h) => h.pos.x === pos.x && h.pos.y === pos.y && tick - h.born < 9);
        if (recent)
          recent.value += damage;
        else
          this.hits.push({ pos, value: damage, born: tick, color: "#ffda78" });
      }
      w.dummyHits.clear();
    }
    for (const body of live) {
      if (w.practice && body !== w.player)
        continue;
      const prev = this.hp.get(body) ?? body.maxHealth;
      const loss = prev - body.health;
      if (loss >= 1 || body.dead) {
        this.hits.push({ pos: body.center(), value: Math.round(loss), born: tick, color: body === w.player ? rose2 : white2 });
        if (body === w.player)
          this.hurt = tick;
      }
      if (loss >= 1 || loss <= 0)
        this.hp.set(body, body.health);
    }
    for (const [body, hp] of this.hp) {
      if (live.has(body))
        continue;
      this.hits.push({ pos: body.center(), value: Math.round(hp), born: tick, color: "#ffd388" });
      this.hp.delete(body);
    }
    const draw = (kind, body, flip, age, state) => {
      const b = body.boundingBox;
      if (w.run.debug && w.run.debugField !== 0) {
        const color = kind === "operator" ? cyan2 : kind === "dummy" ? "#ffcf83" : rose2;
        c.lineWidth = 1;
        c.fillStyle = color + "66";
        c.fillRect(b.x, b.y, b.w, b.h);
        c.strokeStyle = color;
        c.strokeRect(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5, b.w - 1, b.h - 1);
        c.fillStyle = white2;
        c.fillRect(Math.round(b.x + b.w / 2) - 1, Math.round(b.y + b.h / 2) - 1, 3, 3);
        return;
      }
      const casting = kind === "operator" && tick - this.castTick < 7;
      const pose = casting ? "lunge" : state !== "idle" ? state : body.jumpHeld ? "air" : body.goingLeft !== body.goingRight ? "walk" : "idle";
      const sprite = actorFrame(kind, pose, Math.floor(age / (pose === "idle" ? 9 : 5)));
      const size = Math.round(b.h * 1.25);
      c.save();
      c.translate(Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2));
      if (flip)
        c.scale(-1, 1);
      const x = -Math.floor(size / 2);
      if (state === "lunge") {
        c.globalAlpha = 0.24;
        c.drawImage(sprite, x - 9, x, size, size);
        c.globalAlpha = 1;
      }
      c.drawImage(sprite, x, x, size, size);
      if (kind === "operator") {
        c.globalCompositeOperation = "lighter";
        if (casting) {
          const flash = 1 - (tick - this.castTick) / 7;
          light(c, { x: size * 0.39, y: 1 }, 9 + flash * 17, cyan2);
        }
        if (body.jumpHeld && body.flyEnergy > 1.5) {
          for (let i = 0;i < 6; i++) {
            const f = (tick + 7 * i) % 18;
            c.fillStyle = f < 10 ? cyan2 : lilac2;
            c.fillRect(i * 3 - 8, Math.round(b.h / 2 + f), 2, 3);
          }
        }
      }
      c.restore();
    };
    if (showRoutes) {
      c.save();
      c.setLineDash([4, 4]);
      c.lineDashOffset = -tick % 8;
      c.lineWidth = 1.5;
      for (const e of w.enemies) {
        if (!e.route.length)
          continue;
        const origin = e.body.center(), end = e.route[0];
        c.fillStyle = c.strokeStyle = ARCHETYPES[e.archetype].color;
        c.beginPath();
        c.moveTo(origin.x, origin.y);
        for (let i = e.route.length - 1;i >= 0; i--)
          c.lineTo(e.route[i].x, e.route[i].y);
        c.stroke();
        c.fillRect(end.x - 3, end.y - 3, 6, 6);
      }
      c.restore();
    }
    for (const e of w.enemies) {
      const b = e.body.boundingBox;
      if (b.x + b.w < this.cameraX - 50 || b.x > this.cameraX + GAME_W + 50 || b.y + b.h < this.cameraY - 50 || b.y > this.cameraY + GAME_H + 50)
        continue;
      draw(w.practice ? "dummy" : e.archetype, e.body, e.body.mirrored, w.practice ? tick : e.age, e.state);
      if (!w.practice && !e.body.dead) {
        const y = Math.max(2, Math.round(b.y) - 10), x = Math.round(b.x);
        c.fillStyle = "#100b25";
        c.fillRect(x - 1, y - 1, b.w + 2, 5);
        c.fillStyle = e.body.chill > 0.08 ? cyan2 : e.state === "windup" ? "#ffcc66" : rose2;
        c.fillRect(x, y, Math.ceil(b.w * e.body.health / e.body.maxHealth), 3);
      }
    }
    draw("operator", w.player, w.mouse.x < w.player.center().x, tick, "idle");
    this.hits = this.hits.filter((h) => tick - h.born < 30);
    c.save();
    c.font = "bold 14px monospace";
    c.textAlign = "center";
    c.strokeStyle = "#100b25";
    c.lineWidth = 3;
    for (const hit of this.hits) {
      const age = tick - hit.born;
      c.globalAlpha = Math.min(1, (30 - age) / 12);
      c.fillStyle = hit.color;
      for (let j = 0;j < 8 && age < 12; j++) {
        const a = j * Math.PI / 4 + hit.born;
        c.fillRect(Math.round(hit.pos.x + Math.cos(a) * age * 3), Math.round(hit.pos.y + Math.sin(a) * age * 3), 4, 4);
      }
      if (hit.value) {
        const x = Math.round(hit.pos.x + Math.cos(hit.born) * 13), y = Math.max(16, Math.round(hit.pos.y - 34 - age * 1.5));
        const damage = hit.value < 1 ? hit.value.toFixed(1) : String(Math.round(hit.value));
        c.strokeText(damage, x, y);
        c.fillText(damage, x, y);
      }
    }
    c.restore();
  }
  drawSensor(w) {
    const p = w.mouse;
    const c = this.ctx;
    const x = Math.round(p.x - this.cameraX);
    const y = Math.round(p.y - this.cameraY);
    if (x < 140 && y < 62)
      return;
    const enemy = w.enemies.find((e) => rectContains(e.body.boundingBox, p));
    const name = rectContains(w.player.boundingBox, p) ? pick({ ru: "Маг", en: "Player" }) : enemy ? w.practice ? pick({ ru: "Манекен", en: "Dummy" }) : pick(ARCHETYPES[enemy.archetype].name) : "";
    const reading = w.showVectors || w.run.debug && w.run.debugField !== 0;
    if (!name && !reading)
      return;
    c.save();
    c.font = "bold 11px monospace";
    const width = reading ? 163 : Math.ceil(c.measureText(name).width) + 18;
    const header = reading && w.run.debug ? 16 : 0;
    const height = reading ? 75 + header : 20;
    c.translate(clamp(x + (x > GAME_W - width - 25 ? -width - 16 : 16), 6, GAME_W - width - 6), clamp(y + (y > GAME_H - height - 50 ? -height - 12 : 12), 6, GAME_H - height - 6));
    c.fillStyle = "#0b0824ed";
    c.fillRect(0, 0, width, height);
    if (header) {
      c.fillStyle = "#292047";
      c.fillRect(0, 0, width, header);
      c.fillStyle = "#ffd589";
      c.fillText(pick({ ru: "Поле", en: "Field" }) + " · " + fieldLabel(w.run.debugField), 8, 12, width - 16);
    }
    c.fillStyle = enemy ? w.practice ? "#ffcf83" : rose2 : cyan2;
    c.fillRect(0, 0, 2, height);
    c.translate(0, header);
    if (name)
      c.fillText(name, 8, 14, reading ? 85 : width - 16);
    if (reading) {
      const field = w.field;
      const temp = field.temperatureAt(p);
      const material = pick(MATERIALS[field.materialAt(p)] ?? MATERIALS[MAT_AIR]);
      c.fillStyle = white2;
      c.fillText(material, name ? 97 : 8, 14, 63);
      c.fillStyle = lilac2;
      c.fillText("ρ " + field.densityAt(p).toFixed(2), 8, 27);
      c.fillText("P " + field.pressureAt(p).toFixed(2), 59, 27, 48);
      c.fillText("κ " + field.cohesionAt(p).toFixed(2), 111, 27);
      c.fillStyle = temp > 20 ? "#ffac6f" : temp < -10 ? cyan2 : white2;
      c.fillText("T " + Math.round(temp) + "°", 8, 40, 48);
      c.fillStyle = cyan2;
      c.fillText("H " + Math.round(field.moistureAt(p) * 100) + "%", 59, 40);
      c.fillStyle = "#ffcf83";
      c.fillText("s " + field.metricAt(p).toFixed(2), 111, 40);
      const arrow = (v, symbol, y, color) => {
        c.fillStyle = c.strokeStyle = color;
        c.fillText(symbol, 8, y);
        c.beginPath();
        c.lineWidth = 1.5;
        vector(c, 27, y - 4, v, 10);
        c.stroke();
        c.fillText("(" + v.x.toFixed(2) + ", " + v.y.toFixed(2) + ")", 41, y, 117);
      };
      arrow(field.velocityAt(p), "v", 55, cyan2);
      arrow(field.gravityAt(p), "g", 69, lilac2);
    }
    c.restore();
  }
  reticle(w) {
    const c = this.ctx;
    c.save();
    c.translate(Math.round(w.mouse.x - this.cameraX), Math.round(w.mouse.y - this.cameraY));
    for (let i = 0;i < 4; i++) {
      c.rotate(Math.PI / 2);
      c.fillStyle = "#100a27";
      c.fillRect(4, -2, 10, 4);
      c.fillStyle = white2;
      c.fillRect(5, -1, 8, 2);
      c.fillRect(6, 6, 2, 2);
    }
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }
  drawHud(w) {
    const c = this.ctx, run = w.run;
    c.save();
    if (w.ticks - this.hurt < 12) {
      c.fillStyle = "#ff275f";
      c.globalAlpha = (12 - w.ticks + this.hurt) / 15;
      c.fillRect(0, 0, GAME_W, 4);
      c.fillRect(0, GAME_H - 4, GAME_W, 4);
      c.globalAlpha = 1;
    }
    const px = w.mouse.x - this.cameraX, py = w.mouse.y - this.cameraY;
    if (w.player.coord.y - this.cameraY < 76 && w.player.coord.x - this.cameraX < 140)
      c.globalAlpha = 0.5;
    c.font = "bold 11px monospace";
    const bars = [
      { label: t("hub.hp"), value: w.player.health, max: w.player.maxHealth, hue: rose2 },
      { label: pick({ ru: "Мана", en: "Mana" }), value: run.mana, max: run.maxMana, hue: cyan2 },
      { label: pick({ ru: "Полёт", en: "Flight" }), value: w.player.flyEnergy, max: 100, hue: lilac2 }
    ];
    c.fillStyle = "#07061bc9";
    c.fillRect(9, 8, 125, 53);
    bars.forEach(({ label, value, max, hue }, i) => {
      const y = 12 + i * 11;
      c.fillStyle = "#352c54";
      c.fillRect(29, y, 100, 7);
      c.fillStyle = hue;
      const amount = Math.round(100 * clamp(value / max, 0, 1));
      c.fillRect(29, y, amount, 7);
      if (i === 0) {
        c.fillRect(14, y, 4, 4);
        c.fillRect(20, y, 4, 4);
        c.fillRect(16, y + 2, 6, 4);
        c.fillRect(18, y + 6, 2, 2);
      } else if (i === 1) {
        c.fillRect(18, y - 1, 2, 8);
        c.fillRect(16, y + 1, 6, 5);
        c.fillRect(14, y + 3, 10, 2);
      } else {
        for (let k = 0;k < 3; k++)
          c.fillRect(14 + k * 2, y + 3 * k, 10 - k * 2, 2);
      }
      c.fillStyle = "#fff7ff70";
      c.fillRect(29, y, amount, 1);
      c.fillStyle = "#06031a4d";
      c.fillRect(29, y + 5, amount, 2);
      for (let k = 1;k < 5; k++)
        c.fillRect(29 + k * 20, y, 1, 7);
      if (px >= 9 && px <= 134 && py >= y - 2 && py < y + 9) {
        const text = label + " " + Math.ceil(value) + " / " + Math.round(max);
        c.fillStyle = "#080621eb";
        c.fillRect(139, y - 6, Math.ceil(c.measureText(text).width) + 14, 19);
        c.fillStyle = hue;
        c.fillText(text, 146, y + 7);
      }
    });
    c.fillStyle = "#f3a43a";
    c.fillRect(14, 49, 10, 7);
    c.fillRect(16, 48, 6, 9);
    c.fillStyle = "#ffed94";
    c.fillRect(16, 49, 6, 2);
    c.fillRect(17, 51, 2, 3);
    c.fillText(run.debug ? "∞" : String(run.gold), 30, 56);
    if (run.wands.length > 1) {
      c.fillStyle = lilac2;
      c.fillText(t("hub.wand") + " " + (run.activeWand + 1), 71, 56, 58);
    }
    c.globalAlpha = 1;
    function panel(x, width) {
      c.fillStyle = "#0b081edb";
      c.fillRect(x, 10, width, 48);
      c.fillStyle = "#8372c6";
      c.fillRect(x, 10, width, 1);
      c.fillRect(x, 57, width, 1);
      c.fillStyle = lilac2;
      for (const u of [x, x + width - 2]) {
        c.fillRect(u, 10, 2, 6);
        c.fillRect(u, 52, 2, 6);
      }
    }
    if (run.debug) {
      const wand = run.activeWandObj, next = previewCast(wand, run.maxMana);
      const size = Math.min(34, Math.floor(315 / wand.slots.length));
      const slotsWidth = size * wand.slots.length;
      const x = 458 - Math.floor((slotsWidth + 140) / 2);
      panel(x - 8, slotsWidth + 156);
      const linked = new Set;
      for (const action of [next, next?.extra]) {
        if (!action?.modifiers?.length)
          continue;
        for (let back = 1;back < wand.slots.length; back++) {
          const slot = (action.slot - back + wand.slots.length) % wand.slots.length;
          const id = wand.slots[slot];
          if (!id)
            continue;
          if (spellById(id)?.school !== "meta")
            break;
          if (action.modifiers.includes(id))
            linked.add(slot);
        }
      }
      wand.slots.forEach((id, i) => {
        const here = x + i * size, active = i === next?.slot || i === next?.extra?.slot;
        const y = 34 - Math.floor(size / 2);
        c.fillStyle = active ? "#443977" : "#19142f";
        c.fillRect(here, y, size - 2, size);
        c.strokeStyle = active ? cyan2 : "#67599a";
        c.strokeRect(here + 0.5, y + 0.5, size - 3, size - 1);
        if (!id)
          return;
        const icon = spellIconImage(id);
        if (icon.naturalWidth)
          c.drawImage(icon, here + 2, y + 3, size - 6, size - 6);
        if (active || linked.has(i)) {
          c.fillStyle = active ? cyan2 : "#ffc870";
          c.fillRect(here, y + size - 2, size - 2, 2);
        }
      });
      c.textAlign = "left";
      c.fillStyle = lilac2;
      const info = x + slotsWidth + 8;
      const spell = next && spellById(next.spellId);
      c.fillText(t("hub.wand") + " " + (run.activeWand + 1), info, 29);
      if (spell && next) {
        c.fillStyle = next.mana > run.mana ? rose2 : cyan2;
        c.fillText(next.mana + " " + t("tooltip.mana"), info + 64, 29, 68);
        c.fillStyle = white2;
        const payload = next.extra && spellById(next.extra.spellId);
        const join = next.modifiers.includes("duet") ? " + " : " → ";
        c.fillText(pick(spell.name) + (payload ? join + pick(payload.name) : ""), info, 45, 132);
      }
      c.fillStyle = "#0b081eda";
      c.fillRect(x - 8, 59, slotsWidth + 156, 17);
      c.fillStyle = "#ffd589";
      c.fillText((w.frozen ? "Ⅱ  " : "") + fieldLabel(run.debugField) + "  ·  " + Math.floor(w.mouse.x) + ", " + Math.floor(w.mouse.y) + "  ·  t " + w.ticks, x, 71, slotsWidth + 140);
    }
    if (w.practice) {
      c.fillStyle = "#0b081eda";
      c.fillRect(9, 62, 125, 19);
      c.fillStyle = "#ffcf83";
      c.fillText(pick({ ru: "Урон", en: "Damage" }) + " " + Math.round(w.practiceDamage) + "  " + pick({ ru: "УВС", en: "DPS" }) + " " + Math.round(w.practiceDps), 14, 75, 115);
    } else {
      panel(800, 148);
      c.fillStyle = white2;
      c.fillText(t("hub.round") + " " + run.round + " / " + WAVES.length, 810, 29);
      c.fillStyle = rose2;
      c.fillText("◆ ".repeat(run.attempts), 899, 29);
      c.fillStyle = lilac2;
      c.fillText(pick({ ru: "Враги", en: "Enemies" }) + " " + w.enemies.length, 810, 46);
    }
    this.offscreen(w);
    c.restore();
  }
  offscreen(w) {
    const c = this.ctx;
    const edges = Array.from({ length: 4 }, () => ({ sum: 0, count: 0 }));
    for (const e of w.enemies) {
      const b = e.body.boundingBox;
      const x = b.x - this.cameraX, y = b.y - this.cameraY;
      const side = x + b.w < 0 ? 0 : x > GAME_W ? 1 : y + b.h < 0 ? 2 : y > GAME_H ? 3 : -1;
      if (side < 0)
        continue;
      edges[side].sum += side < 2 ? y + b.h / 2 : x + b.w / 2;
      edges[side].count++;
    }
    c.textAlign = "center";
    edges.forEach(({ sum, count }, side) => {
      if (!count)
        return;
      const x = side < 2 ? side ? GAME_W - 15 : 15 : Math.round(clamp(sum / count, 35, GAME_W - 35));
      const y = side < 2 ? Math.round(clamp(sum / count, 100, GAME_H - 54)) : side === 2 ? w.run.debug || x < 145 || x > 710 ? 93 : 16 : GAME_H - (w.practice ? 60 : 21);
      c.fillStyle = "#0b081eda";
      c.fillRect(x - 11, y - 11, 22, 27);
      const dir = side % 2 ? 1 : -1;
      c.fillStyle = w.practice ? "#ffcf83" : rose2;
      for (let i = 0;i < 5; i++) {
        if (side < 2)
          c.fillRect(x + dir * (i * 2 - 4), y - 10 + i, 2, 10 - 2 * i);
        else
          c.fillRect(x - 5 + i, y - 6 + dir * (i - 2) * 2, 10 - i * 2, 2);
      }
      c.fillStyle = white2;
      c.fillText(String(count), x, y + 12);
    });
  }
}

// src/buildcode.ts
var MAX_CODE_LENGTH = 64 * 1024;
var spellIds = new Set(SPELLS.map((s) => s.id));
function isSpell(id) {
  return typeof id === "string" && spellIds.has(id);
}
function toBase64(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes)
    bin += String.fromCharCode(b);
  return btoa(bin);
}
function fromBase64(s) {
  const bin = atob(s);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function encodeBuild(run) {
  const data = {
    v: 1,
    active: run.activeWand,
    wandSlots: run.wandSlots,
    wands: run.wands.map((w) => ({ slots: [...w.slots] })),
    inv: [...run.inventory]
  };
  return "NA1:" + toBase64(JSON.stringify(data));
}
function decodeBuild(code) {
  try {
    if (!code.startsWith("NA1:") || code.length > MAX_CODE_LENGTH)
      return null;
    const data = JSON.parse(fromBase64(code.slice(4)));
    if (data?.v !== 1 || !Array.isArray(data.wands) || data.wands.length === 0 || !Number.isInteger(data.active) || data.active < 0 || data.active >= data.wands.length || !Array.isArray(data.inv) || !data.inv.every(isSpell))
      return null;
    const wands = [];
    for (const w of data.wands) {
      if (!Array.isArray(w?.slots) || !w.slots.length || !w.slots.every((id) => id === null || isSpell(id)))
        return null;
      wands.push({ slots: w.slots, cursor: 0 });
    }
    const largestTier = Math.max(4, ...wands.map((w) => Math.ceil(w.slots.length / 2) * 2));
    const wandSlots = data.wandSlots === undefined ? largestTier : data.wandSlots;
    if (!Number.isInteger(wandSlots) || wandSlots < 4 || wandSlots % 2 || wandSlots > largestTier)
      return null;
    return { active: data.active, wands, wandSlots, inv: data.inv };
  } catch {
    return null;
  }
}

// src/sound.ts
var context;
var enabled = localStorage.getItem("mo_silent") !== "1";
function toggleSound() {
  enabled = !enabled;
  localStorage.setItem("mo_silent", enabled ? "0" : "1");
  if (enabled)
    chime(660, 990);
}
function chime(from, to, length = 0.1) {
  if (!enabled || !window.AudioContext)
    return;
  const ctx = context ??= new AudioContext;
  if (ctx.state === "suspended")
    ctx.resume();
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  const now = ctx.currentTime;
  osc.type = "triangle";
  osc.frequency.setValueAtTime(from, now);
  osc.frequency.exponentialRampToValueAtTime(to, now + length);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.063, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.001, now + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + length);
}

// src/settings.ts
var actions = {
  left: ["KeyA", "Влево", "Left"],
  right: ["KeyD", "Вправо", "Right"],
  fly: ["KeyW", "Полёт", "Fly"],
  cast: ["Mouse0", "Колдовать", "Cast"],
  inventory: ["Tab", "Инвентарь", "Inventory"],
  first: ["Digit1", "Жезл 1", "Wand 1"],
  second: ["Digit2", "Жезл 2", "Wand 2"],
  third: ["Digit3", "Жезл 3", "Wand 3"],
  next: ["WheelDown", "Следующий жезл", "Next wand"],
  prev: ["WheelUp", "Предыдущий жезл", "Previous wand"],
  inspect: ["KeyV", "Датчик полей", "Field probe"],
  reset: ["KeyR", "Сброс полигона", "Reset range"],
  pause: ["Escape", "Пауза", "Pause"],
  debug: ["Backquote", "Отладка", "Debug"],
  layer: ["KeyF", "Сменить поле отладки", "Cycle debug field"],
  freeze: ["KeyP", "Стоп-кадр", "Debug freeze"],
  step: ["Period", "Один тик", "Debug step"]
};
var ids = Object.keys(actions);
var defaults = () => Object.fromEntries(ids.map((k) => [k, actions[k][0]]));
var map = defaults();
var storage = "opus.keys.1";
try {
  const saved = JSON.parse(localStorage.getItem(storage) ?? "null");
  if (saved && ids.every((id) => typeof saved[id] === "string" && /^[A-Za-z0-9]{1,24}$/.test(saved[id])) && new Set(ids.map((id) => saved[id])).size === ids.length)
    map = saved;
} catch {}
var binding = (code) => ids.find((id) => map[id] === code);
function key(id) {
  return map[id].replace(/^(Digit|Key)/, "").replace("Mouse0", pick({ ru: "ЛКМ", en: "LMB" })).replace("Mouse2", pick({ ru: "ПКМ", en: "RMB" })).replace("Backquote", "`").replace("Escape", "Esc");
}
function languageButtons() {
  return ["ru", "en"].map((lang) => `<button data-lang="${lang}" aria-pressed="${getLang() === lang}">${lang.toUpperCase()}</button>`).join("");
}
function configure(dialog, run) {
  const area = dialog.querySelector(".scroll");
  let waiting;
  function paint() {
    dialog.querySelector("#close").setAttribute("aria-label", t("menu.close"));
    area.innerHTML = `<h2>${pick({ ru: "Настройки", en: "Settings" })}</h2>
      <div class="row language">${pick({ ru: "Язык", en: "Language" })}
        <div class="tools">${languageButtons()}</div></div>
      <p>${pick({ ru: "Выберите действие и нажмите клавишу или кнопку мыши.", en: "Select an action, then press a key or mouse button." })}</p>
      <div class="bindings">${ids.map((id) => `<button data-bind="${id}">${pick({ ru: actions[id][1], en: actions[id][2] })}<kbd>${waiting === id ? "…" : key(id)}</kbd></button>`).join("")}</div>
      <div class="row"><button id="defaults">${pick({ ru: "По умолчанию", en: "Defaults" })}</button>
      <button id="debug" aria-pressed="${run.debug}">${run.debug ? "◆" : "◇"} ${pick({ ru: "Отладка", en: "Debug" })}</button>
      <select aria-label="${pick({ ru: "Слой", en: "Layer" })}">${DEBUG_FIELDS.map((f, i) => `<option value="${i}" ${run.debugField === i ? "selected" : ""}>${pick(f)}</option>`).join("")}</select></div>
      <p>${pick({
      ru: `В отладке ${key("layer")} переключает поля, Shift + ${key("layer")} возвращает предыдущее.`,
      en: `In debug mode, press ${key("layer")} to cycle fields or Shift + ${key("layer")} to go back.`
    })}</p>
      <p>${pick({ ru: "Отладка открывает все руны и бесконечное золото, показывает хитбоксы и очередь каста. Рекорды отключаются до конца забега.", en: "Debug unlocks all runes and infinite gold, shows hitboxes and cast order, and disables scores for this run." })}</p>`;
    area.querySelector("select").onchange = (e) => {
      run.debugField = +e.target.value;
      run.debug = true;
      paint();
    };
  }
  function save() {
    try {
      localStorage.setItem(storage, JSON.stringify(map));
    } catch {}
    waiting = undefined;
    paint();
  }
  area.onclick = (e) => {
    const button = e.target.closest("button");
    if (!button)
      return;
    const lang = button.dataset.lang;
    if (lang === "ru" || lang === "en") {
      setLang(lang);
      document.documentElement.lang = lang;
    }
    if (button.id === "defaults") {
      map = defaults();
      save();
      return;
    }
    if (button.id === "debug")
      run.debug = !run.debug;
    waiting = button.dataset.bind;
    paint();
  };
  function bind(e, code) {
    if (!waiting || !code || !/^[A-Za-z0-9]{1,24}$/.test(code))
      return;
    if (e.type === "pointerdown" && e.target instanceof Element && e.target.closest("#close,#defaults,[data-lang]"))
      return;
    e.preventDefault();
    e.stopPropagation();
    if (code.startsWith("Wheel") && ["left", "right", "fly"].includes(waiting))
      return;
    const other = binding(code);
    if (other && map[waiting].startsWith("Wheel") && ["left", "right", "fly"].includes(other))
      return;
    if (other)
      map[other] = map[waiting];
    map[waiting] = code;
    save();
  }
  const controller = new AbortController;
  const options = { signal: controller.signal, capture: true, passive: false };
  document.addEventListener("keydown", (e) => {
    if (dialog.open)
      bind(e, e.code);
  }, options);
  dialog.addEventListener("pointerdown", (e) => bind(e, "Mouse" + e.button), options);
  dialog.addEventListener("wheel", (e) => bind(e, e.deltaY > 0 ? "WheelDown" : "WheelUp"), options);
  dialog.addEventListener("contextmenu", (e) => e.preventDefault(), options);
  dialog.addEventListener("close", () => controller.abort(), { once: true });
  paint();
}

// src/bestiary.ts
var TACTICS = {
  spearman: {
    spell: "compression_sphere",
    ru: "Взлетите над копьём. Сферой сжатия стяните врагов в точке, где закончится рывок.",
    en: "Fly over the charge. Cast Compression sphere at the end of the dash to pull foes together."
  },
  swarmer: {
    spell: "chain_arc",
    ru: "Заманите рой к воде. Дальность скачка цепной дуги у воды удваивается.",
    en: "Lure the pack to a pool. Chain arc jumps twice as far near water."
  },
  crossbowman: {
    spell: "vortex",
    ru: "Когда арбалетчик прицелится, вызовите вихрь на пути болта. Ветер собьёт его с курса.",
    en: "When the archer takes aim, cast Vortex in the bolt’s path to bend its flight."
  },
  flyer: {
    spell: "ice_needle",
    ru: "Пока летун целится, ударьте ледяной иглой. Холод замедлит пикирование.",
    en: "Hit it with Ice needle while it takes aim. The chill slows its dive."
  },
  golem: {
    spell: "frost",
    ru: "Выйдите из круга удара. Заморозьте голема — жар и холод наносят ему двойной урон.",
    en: "Dodge the slam, then cast Cold snap. The golem takes double damage from heat and cold."
  },
  mage_operator: {
    spell: "inversion",
    ru: "Выйдите из круга. Ударьте инверсией по горячему центру, когда враги войдут в него.",
    en: "Leave the circle. Cast Inversion on its hot center when enemies step inside."
  }
};
var portraits = new Map;
function bestiary(round) {
  const counts = new Map;
  for (const pack of WAVES[round - 1])
    for (const { archetype, count } of pack.spawn)
      counts.set(archetype, (counts.get(archetype) ?? 0) + count);
  const choices = [...counts].map(([id, count], i) => {
    const def = ARCHETYPES[id];
    const name = pick(def.name);
    const tip = TACTICS[id];
    if (!portraits.has(id))
      portraits.set(id, actorFrame(id, "windup", 1).toDataURL());
    return `<input type="radio" name="scout" id="scout-${id}" ${i ? "" : "checked"}
        aria-label="${name} ×${count}" aria-describedby="tactic-${id}">
      <label for="scout-${id}" title="${name}"><img alt="" src="${portraits.get(id)}"><b>×${count}</b></label>
      <div class="tactic" id="tactic-${id}">
        <strong>${name}</strong>
        <span>♥ ${Math.round(def.hp * hpScale(round))} · ${t("tooltip.damage")} ${Math.round(def.damage * dmgScale(round))}</span>
        <p data-spell="${tip.spell}">${spellIconSvg(tip.spell)}${pick(tip)}</p>
      </div>`;
  });
  return `<fieldset class="bestiary" style="--foes:${counts.size}">
    <legend><small>${pick({ ru: "Тактика боя", en: "Combat tactics" })}</small></legend>
    <div>${choices.join("")}</div>
  </fieldset>`;
}

// src/perks.ts
var PERKS = [
  { ru: "Сердце титана · +35 здоровья", en: "Titan heart · +35 health", icon: 4, apply: (r) => r.hp += 35 },
  { ru: "Живая кровь · +2 здоровья/с", en: "Living blood · +2 health/s", icon: 7, apply: (r) => r.regen += 2 },
  { ru: "Резервуар · +40 маны", en: "Reservoir · +40 mana", icon: 1, apply: (r) => r.maxMana += 40 },
  { ru: "Перелив · +15 маны/с", en: "Overflow · +15 mana/s", icon: 6, apply: (r) => r.manaRegen += 0.3 },
  { ru: "Ртуть · +1,5 к скорости", en: "Quicksilver · +1.5 speed", icon: 8, apply: (r) => r.speed += 1.5 },
  { ru: "Гравировка · +2 слота всем", en: "Engraving · +2 slots per wand", icon: 0, apply: (r) => {
    r.wandSlots += 2;
    for (const w of r.wands)
      w.slots.push(null, null);
  } }
];
function choices(run) {
  return PERKS.map((_, i) => (i + 2 * (run.round - 2)) % PERKS.length).filter((i) => !run.perks.includes(i)).slice(0, 3);
}
function takePerk(run, i) {
  if (!choices(run).includes(i) || run.round !== run.perks.length + 2)
    return false;
  PERKS[i].apply(run);
  run.perks.push(i);
  return true;
}

// src/ui.ts
var SCORES_KEY = "noita_autobattler_scores_v1";
function scores() {
  try {
    const data = JSON.parse(localStorage.getItem(SCORES_KEY) ?? "[]");
    return data.filter((s) => Number.isInteger(s.stars) && Number.isInteger(s.cleared) && /^\d{4}-\d{2}-\d{2}$/.test(s.date));
  } catch {
    return [];
  }
}
function saveScore(entry) {
  const best = [...scores(), entry].sort((a, b) => b.stars - a.stars || b.cleared - a.cleared);
  localStorage.setItem(SCORES_KEY, JSON.stringify(best.slice(0, 10)));
}
function relic(index) {
  return `<i class="relic" aria-hidden="true" style="background-position:${index % 3 * 50}% ${Math.floor(index / 3) * 50}%"></i>`;
}
function button(action, label, icon, primary = false, disabled = false) {
  return `<button id="${action}" ${primary ? "class=primary data-primary" : ""} ${disabled ? "disabled" : ""}>
    ${icon === undefined ? "" : relic(icon)}${label}</button>`;
}
var settingsTitle = () => pick({ ru: "Настройки", en: "Settings" });
var realms = [{ ru: "Обсерватория", en: "Observatory" }, { ru: "Цитадель", en: "Citadel" }, { ru: "Гроты", en: "Grottoes" }];
function tools() {
  return `<div class="tools"><button id="settings">⚙ ${settingsTitle()}</button><button id="sound" title="${t("menu.sound")}" aria-label="${t("menu.sound")}" aria-pressed="${enabled}">
    <svg viewBox="0 0 24 24" width="21" height="21"><path fill="currentColor" d="M2 9h4l6-5v16l-6-5H2z"/>
    <path d="${enabled ? "M15 8q4 4 0 8M18 5q7 7 0 14" : "M15 9l6 6m0-6-6 6"}" stroke="currentColor" fill="none" stroke-width="2"/></svg></button>
    ${languageButtons()}</div>`;
}
function details(id) {
  const s = spellById(id);
  return `<div class="details ${s.school}">${spellIconSvg(id)}<div>
    <b>${pick(s.name)}</b><small>${t(s.school)} · ${t(s.rarity)} · ${s.mana} ${t("tooltip.mana")}</small>
    <p>${pick(s.desc)}</p></div></div>`;
}
function lineup(round) {
  const wave = WAVES[round - 1].flatMap((pack) => pack.spawn);
  const roster = new Set(wave.map((group) => group.archetype));
  return [...roster].map((id) => {
    const count = wave.reduce((n, g) => n + (g.archetype === id ? g.count : 0), 0);
    return `${pick(ARCHETYPES[id].name)} ×${count}`;
  }).join(" · ");
}
function bazaar(run, shop) {
  const fixtures = shop.cards.map((card, i) => {
    const cost = shop.cardPrice(card, run);
    const price = `<span class="gold">${relic(3)}${cost}</span>`;
    const attrs = `data-buy="${i}" ${!run.debug && cost > run.gold ? "disabled" : ""}`;
    if (card.kind !== "spell")
      return `<button ${attrs} title="${card.kind === "wand" ? run.wandSlots + " " + t("shop.wandSlots") : t("shop.expandDesc")}">
      ${card.kind === "wand" ? t("hub.new") : t("hub.expand")}${price}</button>`;
    if (card.sold)
      return `<div class="sold">${t("shop.sold")}</div>`;
    const spell = spellById(card.spellId);
    const label = card.locked ? pick({ ru: "Открепить", en: "Unlock" }) : pick({ ru: "Сохранить при обновлении", en: "Keep on reroll and next round" });
    return `<article class="${spell.school}" data-spell="${card.spellId}">
      <button class="buy" ${attrs} aria-label="${pick(spell.name)} · ${cost}">${spellIconSvg(card.spellId)}${price}</button>
      <button data-lock="${i}" aria-pressed="${card.locked}" title="${label}" aria-label="${label}">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M4 8V5a4 4 0 0 1 8 0v${card.locked ? 3 : 0}M2 8h12v7H2zM8 10v3"/></svg></button>
    </article>`;
  });
  const allLocked = shop.cards.every((c) => c.kind !== "spell" || c.locked);
  return `<section class="bazaar">
    <strong>✧　${t("hub.tabShop")}　✧</strong>
    <div class="pedestals">${fixtures.slice(0, 4).join("")}</div>
    <div class="fixtures">${fixtures.slice(4).join("")}
    ${button("reroll", `↻ <span class="gold">${relic(3)}${shop.rerollCost}</span>`, undefined, false, allLocked || !run.debug && run.gold < shop.rerollCost)}</div></section>`;
}
function slot(id, loc) {
  const s = id && spellById(id);
  return `<button data-loc="${loc}" class="slot ${s ? s.school : "vacant"}"
    ${s ? `data-spell="${s.id}"` : ""} aria-label="${s ? pick(s.name) : t("assembly.emptySlot")}">${s ? spellIconSvg(s.id) : ""}</button>`;
}
function slotUpgrade(w, i, run) {
  const cost = slotPrice(w.slots.length);
  const label = `${t("assembly.addSlot")} · ${cost} ${t("hub.gold")}`;
  return `<button class="add-slot" data-add-slot="${i}" title="${label}" aria-label="${label}"
    ${!run.debug && run.gold < cost ? "disabled" : ""}>
    <b>+</b><span class="gold">${relic(3)}${cost}</span></button>`;
}
function wand(w, i, run, combat) {
  const active = i === run.activeWand;
  const casts = previewWand(w).map((plan) => {
    const ids = [...plan.modifiers, plan.spellId];
    if (plan.extra)
      ids.push(...plan.extra.modifiers ?? [], plan.extra.spellId);
    const chain = ids.map((name) => pick(spellById(name).name)).join(" + ");
    return `<span class="${plan.mana > run.maxMana ? "expensive" : ""}">${chain} <b>${plan.mana}</b></span>`;
  });
  return `<div class="wand ${active ? "active" : ""}">
    <header><strong>${t("hub.wand")} ${i + 1}</strong>
    ${active ? `<small>◆ ${t("assembly.active")}</small>` : `<button data-activate="${i}">${t("assembly.makeActive")}</button>`}
    ${!combat && run.wands.length > 1 ? `<button data-sell="${i}">${t("assembly.sell")} +${Math.round(wandPrice(w.slots.length) / 2)}</button>` : ""}
    </header>
    <div class="slots">${w.slots.map((id, j) => slot(id, i + "/" + j)).join("")}
      ${combat ? "" : slotUpgrade(w, i, run)}</div>
    <div class="sequence">${casts.join(" → ") || (active ? t("hub.invalid") : "")}</div>
  </div>`;
}
function spellGroups(sort, render) {
  const names = new Intl.Collator(getLang());
  const rarity = ["common", "uncommon", "rare", "epic"];
  const sorted = [...SPELLS].sort((a, b) => {
    const diff = sort === "mana" ? a.mana - b.mana : sort === "rarity" ? rarity.indexOf(a.rarity) - rarity.indexOf(b.rarity) : 0;
    return diff || names.compare(pick(a.name), pick(b.name));
  });
  return ["kinetic", "heat", "emitter", "meta"].map((school) => {
    const group = sorted.filter((s) => s.school === school);
    return `<section class="spell-group ${school}"><h3>${t(school)} <span>${group.length}</span></h3>
      <div>${group.map(render).join("")}</div></section>`;
  }).join("");
}
function library(sort) {
  const labels = { name: t("library.name"), mana: t("tooltip.mana"), rarity: t("library.rarity") };
  return `<div class="library">
    <label>${t("library.sort")}<select id="sort-spells">
    ${Object.entries(labels).map(([id, label]) => `<option value="${id}" ${sort === id ? "selected" : ""}>${label}</option>`).join("")}
    </select></label>
    ${spellGroups(sort, (s) => `<button data-grant="${s.id}" data-spell="${s.id}" aria-label="${pick(s.name)}"
      class="${s.school}">${spellIconSvg(s.id)}</button>`)}
  </div>`;
}
function hub(run, combat, sort) {
  const valid = previewCast(run.activeWandObj, run.maxMana);
  return `<section class="workshop">
    <header class="status">
      <h1>${t("hub.workshop")}</h1>
      <span class="round">${t("hub.round")} ${run.round} / ${WAVES.length}</span>
      <span title="${t("hub.attempts")}">${relic(4).repeat(run.attempts)}</span>
      <span class="gold" title="${t("hub.gold")}">${relic(3)}<b id="gold">${run.debug ? "∞" : run.gold}</b></span>
      ${tools()}
    </header>
    <div class="panes">
      <section class="panel bench">
        <header>${relic(0)}<h2>${t("hub.tabAssembly")}</h2>
          ${combat ? "" : button("code", t("assembly.export"))}</header>
        <div class="roster">${run.wands.map((w, i) => wand(w, i, run, combat)).join("")}</div>
        <header>${relic(1)}<h2>${t("hub.tabInventory")}</h2>${button("stash", t("hub.stash"))}</header>
        <div class="bag" data-loc="bag">${run.inventory.map((id, j) => slot(id, "inv/" + j)).join("") || t("hub.drop")}</div>
        <p>${t("hub.sort")} ${t("hub.effect")}</p>
      </section>
      <section class="panel scout">
        <header>${relic(8)}<h2>${pick(realms[run.biome])}</h2>${button("book", t("menu.guide"))}</header>
        <div class="attributes">♥ ${run.hp} (+${run.regen}/s)　✦ ${run.maxMana} (+${Math.round(run.manaRegen * 50)}/s)　➤ ${run.speed}</div>
        ${run.perks.map((i) => `<p>${relic(PERKS[i].icon)} ${pick(PERKS[i])}</p>`).join("")}
        ${run.debug ? library(sort) : bestiary(run.round)}
      </section>
    </div>
    <footer><div><small>${t("hub.incoming")}</small>${lineup(run.round)}</div>
      ${valid ? "" : t("hub.invalid")}${button("inventory", t("menu.resume") + " [" + key("inventory") + "]", 0, true)}
    </footer>
  </section>`;
}
function runeLocation(run, key) {
  const [list, index] = key.split("/");
  return { slots: list === "inv" ? run.inventory : run.wands[Number(list)].slots, index: Number(index) };
}
function moveRune(run, from, to) {
  if (from === to || from === "bag")
    return;
  const a = runeLocation(run, from);
  const rune = a.slots[a.index];
  if (!rune)
    return;
  if (to === "bag") {
    if (a.slots === run.inventory)
      return;
    run.inventory.push(rune);
    a.slots[a.index] = null;
  } else {
    const b = runeLocation(run, to);
    const old = b.slots[b.index];
    b.slots[b.index] = rune;
    if (!old && a.slots === run.inventory)
      a.slots.splice(a.index, 1);
    else
      a.slots[a.index] = old;
  }
}

class Ui {
  actions;
  root = document.getElementById("ui");
  canvas = document.getElementById("game");
  tip = document.getElementById("tooltip");
  modal = document.getElementById("modal");
  reward = 0;
  combat = false;
  sort = "name";
  shopEl;
  camera = { x: 0, y: 0 };
  moveShop(x, y) {
    this.camera.x = x;
    this.camera.y = y;
    if (this.shopEl) {
      this.shopEl.style.left = (24 - x) / 9.6 + "%";
      this.shopEl.style.top = (144 - y) / 5.4 + "%";
    }
  }
  selected = "";
  drag;
  constructor(actions) {
    this.actions = actions;
    document.addEventListener("click", (e) => {
      if (e.target.closest("button:not(:disabled)"))
        chime(440, 590, 0.06);
    }, true);
    document.addEventListener("pointermove", (e) => {
      const drag = this.drag;
      if (!drag || e.pointerId !== drag.pointer)
        return;
      if (!drag.origin && drag.item.dataset.spell && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) {
        const origin = document.createElement("span");
        origin.className = "slot vacant";
        origin.dataset.loc = drag.item.dataset.loc;
        this.root.setPointerCapture(e.pointerId);
        drag.item.replaceWith(origin);
        drag.origin = origin;
        drag.item.classList.add("carried");
        document.body.appendChild(drag.item);
        this.tip.hidden = true;
      }
      if (drag.origin) {
        drag.item.style.left = e.clientX + "px";
        drag.item.style.top = e.clientY + "px";
        const target = this.dropTarget(e);
        if (target !== drag.target) {
          drag.target?.classList.remove("drop-target");
          drag.target = target;
          target?.classList.add("drop-target");
        }
      }
    });
    document.addEventListener("keydown", (e) => {
      if (this.drag && e.code === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.cancel();
      }
    }, true);
    window.addEventListener("pointercancel", () => this.cancel());
    window.addEventListener("blur", () => this.cancel());
  }
  dropTarget(e) {
    return document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-loc]") ?? undefined;
  }
  endDrag() {
    const drag = this.drag;
    this.drag = undefined;
    if (!drag?.origin)
      return;
    drag.target?.classList.remove("drop-target");
    drag.item.classList.remove("carried");
    drag.item.style.removeProperty("left");
    drag.item.style.removeProperty("top");
    drag.origin.replaceWith(drag.item);
    if (this.root.hasPointerCapture(drag.pointer))
      this.root.releasePointerCapture(drag.pointer);
  }
  cancel() {
    this.endDrag();
    this.selected = "";
    this.tip.hidden = true;
    this.root.querySelector(".selected")?.classList.remove("selected");
    this.root.querySelector("#stash")?.setAttribute("hidden", "");
  }
  popup(html) {
    this.tip.hidden = true;
    this.modal.innerHTML = `<button id="close" aria-label="${t("menu.close")}">×</button><div class="scroll">${html}</div>`;
    this.modal.querySelector("button").onclick = () => this.modal.close();
    this.modal.showModal();
  }
  book() {
    this.popup(`<h2>${relic(1)}${t("menu.guide")}</h2><p>${t("menu.intro")}</p>
      <p>${t("hub.effect")} ${t("hint.heat")}</p>
      <input type="search" placeholder="${pick({ ru: "Найти руну, эффект или школу", en: "Find a rune, effect or school" })}">
      <div class="catalog">${spellGroups(this.sort, (s) => details(s.id))}</div>`);
    this.modal.querySelector("input").oninput = (e) => {
      const term = e.target.value.trim().toLowerCase();
      for (const group of this.modal.querySelectorAll(".spell-group")) {
        let matches = 0;
        for (const item of group.querySelectorAll(".details")) {
          item.hidden = !item.textContent?.toLowerCase().includes(term);
          if (!item.hidden)
            matches++;
        }
        group.hidden = !matches;
        group.querySelector("h3 span").textContent = String(matches);
      }
    };
  }
  codes(run, refresh) {
    this.popup(`<h2>${t("assembly.export")}</h2><p class="notice">${pick({ ru: "Импорт заменит сборку и отключит рекорды до конца забега.", en: "Import replaces your build and disables scores for this run." })}</p><textarea id="nacode" placeholder="NA1:…"></textarea>
      <div class="row">${button("naexport", t("assembly.exportBtn"))}${button("naimport", t("assembly.importBtn"))}</div><p></p>`);
    const field = this.modal.querySelector("textarea");
    this.modal.querySelector("#naexport").onclick = () => {
      field.value = encodeBuild(run);
      field.select();
    };
    this.modal.querySelector("#naimport").onclick = () => {
      const decoded = decodeBuild(field.value.trim());
      if (!decoded) {
        this.modal.querySelector(".notice").textContent = t("assembly.importBad");
        return;
      }
      run.wands = decoded.wands;
      run.wandSlots = decoded.wandSlots;
      run.imported = true;
      run.activeWand = decoded.active;
      run.inventory = decoded.inv;
      this.modal.close();
      refresh();
    };
  }
  show(screen, run, shop) {
    this.cancel();
    this.modal.close();
    document.documentElement.lang = getLang();
    const root = this.root;
    this.canvas.hidden = ["menu", "runend"].includes(screen);
    this.shopEl = null;
    root.className = screen;
    root.innerHTML = "";
    root.onclick = null;
    root.onpointerdown = null;
    root.onpointermove = null;
    document.onpointerup = null;
    const frame = (html) => `<section class="panel summary">${html}</section>`;
    const back = button("back", t("hub.return"));
    const stars = run.stars.at(-1) ?? 0;
    switch (screen) {
      case "arena":
        return;
      case "menu":
        root.innerHTML = `${tools()}<div class="motes">${Array.from({ length: 34 }, (_, i) => `<i style="left:${i * 43 % 100}%;animation-delay:-${i * 1.6}s;animation-duration:${8 + i % 6}s"></i>`).join("")}</div>
          <section class="title">
            <h1 aria-label="${t("menu.title")}"><span>MAGNUM</span><span>OPUS</span></h1>
            <div class="filigree" aria-hidden="true"><i></i><b>✧</b><i></i></div>
            <nav>${button("start", t("menu.start"), 0, true)}${button("book", t("menu.guide"), 1)}${button("scores", t("menu.scores"), 2)}</nav>
          </section>`;
        break;
      case "hub":
        root.innerHTML = hub(run, this.combat, this.sort);
        this.assembly(run, shop);
        break;
      case "practice": {
        const valid = previewCast(run.activeWandObj, run.maxMana);
        root.innerHTML = `${bazaar(run, shop)}
          <aside>${button("realm", pick(realms[run.biome]) + " ⇄")}${button("test", t("hub.reset"))}
          ${button("settings", "⚙")}</aside>
          <div class="dock">${button("inventory", t("hub.tabInventory"), 1)}
          ${valid ? "" : `<span>${t("hub.invalid")}</span>`}
          ${button("fight", t("hub.startRound") + " " + run.round, 8, true, !valid)}</div>`;
        this.shopEl = root.querySelector(".bazaar");
        this.moveShop(this.camera.x, this.camera.y);
        root.onpointermove = this.tooltip;
        root.onpointerleave = () => this.tip.hidden = true;
        root.querySelector("#settings").setAttribute("aria-label", settingsTitle());
        root.querySelector("#reroll").setAttribute("title", t("shop.reroll"));
        break;
      }
      case "splash":
        root.innerHTML = frame(`<h2>${relic(8)}${t("hub.round")} ${run.round}</h2><p>${lineup(run.round)}</p>
          <p>${t("hint.dodge")}</p><div class="row">${run.diedThisRound ? "" : back}${button("resume", t("splash.go"), 8, true)}</div>`);
        break;
      case "pause":
        root.innerHTML = frame(`<h2>${t("menu.pause")}</h2>${tools()}
          <div class="row">${button("quit", t("menu.back"))}${button("resume", t("menu.resume"), 0, true)}</div>`);
        break;
      case "result":
        root.innerHTML = frame(`<h2>${t("result.victory")}</h2><div class="stars">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</div>
          <p>${t("result.gold")} <span class="gold">${relic(3)}+${this.reward}</span></p>
          ${stars === 3 ? `<p>${t("result.noHpBonus")}</p>` : ""}<h3>${pick({ ru: "Выберите дар", en: "Choose a perk" })}</h3>
          ${choices(run).map((i) => `<button data-perk="${i}">${relic(PERKS[i].icon)}${pick(PERKS[i])}</button>`).join("")}`);
        break;
      case "death":
        root.innerHTML = frame(`<h2>${t("death.title")}</h2><p>${t("death.attemptsLeft")} ${relic(4).repeat(run.attempts)}</p>
          <p>${t("hint.dodge")}</p>${button("retry", t("death.retry"), 8, true)}`);
        break;
      case "runend":
        root.innerHTML = frame(`<h2>${relic(2)}${t(run.attempts ? "runend.won" : "runend.title")}</h2>
          <div class="stars">★ ${run.totalStars()} / ${WAVES.length * 3}</div>
          <p>${t("runend.cleared")} ${run.roundsCleared()} / ${WAVES.length}</p>
          <div class="row">${button("menu", t("menu.back"))}${button("start", t("runend.again"), 0, true)}</div>`);
        break;
    }
    const refresh = () => {
      const offsets = Array.from(root.querySelectorAll(".panel, .workshop"), (el) => el.scrollTop);
      this.show(screen, run, shop);
      root.querySelectorAll(".panel, .workshop").forEach((el, i) => el.scrollTop = offsets[i]);
    };
    root.onclick = (e) => {
      const btn = e.target.closest("button");
      if (!btn || btn.disabled)
        return;
      const { lang, buy, activate, sell } = btn.dataset;
      const { addSlot } = btn.dataset;
      if (addSlot !== undefined && screen === "hub" && !this.combat) {
        if (shop.buySlot(+addSlot, run))
          refresh();
        return;
      }
      const { lock, perk, grant } = btn.dataset;
      if (lock) {
        shop.toggleLock(+lock);
        refresh();
        return;
      }
      if (perk && takePerk(run, +perk)) {
        this.actions.back();
        return;
      }
      if (run.debug && grant) {
        run.inventory.push(grant);
        refresh();
        return;
      }
      if (lang) {
        setLang(lang);
        refresh();
        return;
      }
      if (buy) {
        shop.buy(+buy, run);
        refresh();
        return;
      }
      if (activate) {
        run.activeWand = +activate;
        refresh();
        return;
      }
      if (sell) {
        shop.sellWand(+sell, run);
        refresh();
        return;
      }
      switch (btn.id) {
        case "settings":
          this.popup("");
          configure(this.modal, run);
          this.modal.addEventListener("close", () => {
            if (root.className === screen)
              refresh();
          }, { once: true });
          break;
        case "sound":
          toggleSound();
          refresh();
          break;
        case "book":
          this.book();
          break;
        case "scores":
          this.popup(`<h2>${relic(2)}${t("menu.scores")}</h2>${scores().map((s) => `<p class="score"><b>★ ${s.stars}</b> ${s.date} · ${t("hub.round")} ${s.cleared}/5</p>`).join("") || `<p>${t("menu.scoresEmpty")}</p>`}`);
          break;
        case "quit":
          this.popup(`<h2>${t("menu.quit")}</h2>${button("confirm", t("menu.back"))}`);
          this.modal.querySelector("#confirm").onclick = this.actions.menu;
          break;
        case "code":
          this.codes(run, refresh);
          break;
        case "reroll":
          shop.reroll(run);
          refresh();
          break;
        case "stash":
          if (this.selected)
            moveRune(run, this.selected, "bag");
          refresh();
          break;
        default:
          if (Object.hasOwn(this.actions, btn.id))
            this.actions[btn.id]();
      }
    };
  }
  assembly(run, shop) {
    const root = this.root;
    const sort = root.querySelector("#sort-spells");
    if (sort)
      sort.onchange = () => {
        this.sort = sort.value;
        const bench = root.querySelector(".bench").scrollTop;
        this.show("hub", run, shop);
        root.querySelector(".bench").scrollTop = bench;
      };
    const stash = root.querySelector("#stash");
    stash.hidden = true;
    const place = (from, to) => {
      if (from && to) {
        moveRune(run, from, to);
        chime(610, 900);
        const bench = root.querySelector(".bench").scrollTop;
        this.show("hub", run, shop);
        root.querySelector(".bench").scrollTop = bench;
      } else
        this.cancel();
    };
    const choose = (item) => {
      const loc = item.dataset.loc;
      if (this.selected)
        place(this.selected, loc);
      else if (item.dataset.spell) {
        this.selected = loc;
        item.classList.add("selected");
        stash.hidden = loc.startsWith("inv");
      }
    };
    root.querySelectorAll(".slot").forEach((item) => {
      item.onclick = (e) => {
        if (!e.detail)
          choose(item);
      };
      item.onpointerleave = () => this.tip.hidden = true;
    });
    root.onpointerdown = (e) => {
      const item = e.target.closest("[data-loc]");
      if (e.button || !item || this.drag || !item.dataset.spell && !this.selected)
        return;
      this.drag = { item, pointer: e.pointerId, x: e.clientX, y: e.clientY };
      e.preventDefault();
    };
    document.onpointerup = (e) => {
      const drag = this.drag;
      if (!drag || e.pointerId !== drag.pointer)
        return;
      const target = this.dropTarget(e);
      this.endDrag();
      if (!target || target === drag.origin)
        return this.cancel();
      if (drag.origin)
        place(drag.item.dataset.loc, target.dataset.loc);
      else if (target === drag.item)
        choose(target);
      else
        this.cancel();
    };
    root.onpointermove = this.tooltip;
  }
  tooltip = (e) => {
    const id = e.target.closest("[data-spell]")?.dataset.spell;
    if (!id || this.drag?.origin) {
      this.tip.hidden = true;
      return;
    }
    this.tip.innerHTML = details(id);
    this.tip.hidden = false;
    this.tip.style.left = Math.min(innerWidth - this.tip.offsetWidth - 8, e.clientX + 16) + "px";
    this.tip.style.top = Math.min(innerHeight - this.tip.offsetHeight - 8, e.clientY + 16) + "px";
  };
}

// src/main.ts
function main() {
  const canvas = document.getElementById("game");
  const renderer = new Renderer(canvas);
  let run = new RunState, shop = new Shop;
  let world = null;
  let unranked = false;
  let screen = "menu";
  let pointer = null;
  let firing = false, nextCast = 0;
  let acc = 0, lastTime = 0;
  function fit() {
    renderer.fitWindow();
    canvas.style.width = `${GAME_W * renderer.scale}px`;
    canvas.style.height = `${GAME_H * renderer.scale}px`;
  }
  window.addEventListener("resize", fit);
  fit();
  function release() {
    firing = false;
    if (!world)
      return;
    world.player.stopLeft();
    world.player.stopRight();
    world.player.jumpHeld = false;
  }
  const ui = new Ui({
    start() {
      run = Object.assign(new RunState, { debug: run.debug, debugField: run.debugField });
      unranked = run.debug;
      shop = new Shop;
      startRound(true);
    },
    menu: () => show("menu"),
    fight: () => startRound(false),
    test: () => startRound(true),
    back: () => startRound(true),
    inventory: () => show(screen === "hub" ? world?.practice ? "practice" : "arena" : "hub"),
    realm: () => {
      run.biome = run.biome === 0 ? 1 : run.biome === 1 ? 2 : 0;
      startRound(true);
    },
    resume: () => show(world?.practice ? "practice" : "arena"),
    retry: () => startRound(false)
  });
  function show(next) {
    release();
    acc = 0;
    screen = next;
    if (screen === "menu")
      world = null;
    ui.combat = !!world && !world.practice;
    ui.show(screen, run, shop);
  }
  function startRound(practice) {
    if (!practice && world?.practice && !previewCast(run.activeWandObj, run.maxMana)) {
      show("hub");
      return;
    }
    if (!practice && !previewCast(run.activeWandObj, run.maxMana)) {
      const valid = run.wands.findIndex((w) => previewCast(w, run.maxMana));
      if (valid >= 0)
        run.activeWand = valid;
    }
    run.mana = run.maxMana;
    for (const w of run.wands)
      w.cursor = 0;
    world = practice ? World.training(run) : new World(new Field(run.biome), run, run.round);
    if (practice)
      world.run = run;
    nextCast = 0;
    renderer.render(world);
    show(practice ? "practice" : "splash");
  }
  function finishRound() {
    const outcome = world.outcome;
    if (outcome.won) {
      const reward = 50 + (outcome.hpLost ? 0 : 10);
      run.gold += reward;
      run.stars.push(outcome.stars);
      ui.reward = reward + outcome.goldEarned;
      run.round++;
      chime(330, 1320, 0.44);
      if (run.round <= WAVES.length) {
        run.biome = run.biome === 0 ? 1 : run.biome === 1 ? 2 : 0;
        shop.resetAfterBattle();
        run.resetCombatState();
        show("result");
        return;
      }
    } else {
      run.attempts--;
      chime(230, 44, 0.5);
      if (run.attempts > 0) {
        show("death");
        return;
      }
    }
    if (!unranked && !run.imported)
      saveScore({ stars: run.totalStars(), cleared: run.roundsCleared(), date: new Date().toISOString().slice(0, 10) });
    show("runend");
  }
  const playing = () => screen === "arena" || screen === "practice";
  function select(index) {
    if (!run.wands[index] || run.activeWand === index)
      return;
    run.activeWand = index;
    chime(420, 680);
    if (screen === "practice" || screen === "hub")
      ui.show(screen, run, shop);
  }
  function input(code, down, shift = false) {
    const action = binding(code);
    if (!action || !world)
      return false;
    if (!down) {
      if (action === "cast")
        firing = false;
      if (action === "left")
        world.player.stopLeft();
      if (action === "right")
        world.player.stopRight();
      if (action === "fly")
        world.player.jumpHeld = false;
      return true;
    }
    if (ui.modal.open)
      return false;
    if (action === "pause") {
      if (screen === "splash" && !run.diedThisRound)
        startRound(true);
      else if (screen === "hub" || screen === "pause")
        show(world.practice ? "practice" : "arena");
      else if (playing())
        show("pause");
      return true;
    }
    if (action === "inventory" && (playing() || screen === "hub")) {
      show(screen === "hub" ? world.practice ? "practice" : "arena" : "hub");
      return true;
    }
    if (!playing() && screen !== "hub")
      return false;
    if (action === "first" || action === "second" || action === "third") {
      select(["first", "second", "third"].indexOf(action));
      return true;
    }
    if (!playing())
      return false;
    switch (action) {
      case "cast":
        firing = true;
        aim(world);
        cast(world);
        break;
      case "left":
        world.player.goLeft();
        break;
      case "right":
        world.player.goRight();
        break;
      case "fly":
        world.player.jumpHeld = true;
        break;
      case "next":
      case "prev":
        select((run.activeWand + (action === "next" ? 1 : -1) + run.wands.length) % run.wands.length);
        break;
      case "inspect":
        world.showVectors = !world.showVectors;
        break;
      case "debug":
        run.debug = !run.debug;
        if (world.practice)
          ui.show("practice", run, shop);
        break;
      case "freeze":
        if (run.debug)
          world.frozen = !world.frozen;
        break;
      case "step":
        if (run.debug) {
          world.frozen = true;
          acc = 20;
        }
        break;
      case "layer":
        if (run.debug) {
          const count = DEBUG_FIELDS.length;
          run.debugField = (run.debugField + (shift ? -1 : 1) + count) % count;
        }
        break;
      case "reset":
        if (world.practice)
          startRound(true);
        break;
      default:
        return false;
    }
    return true;
  }
  document.addEventListener("keydown", (e) => {
    if (ui.modal.open || e.ctrlKey || e.altKey || e.metaKey)
      return;
    if (e.repeat) {
      if (binding(e.code))
        e.preventDefault();
      return;
    }
    if (input(e.code, true, e.shiftKey))
      e.preventDefault();
    else if (!playing() && (e.code === "Enter" || e.code === "Space") && e.target === document.body) {
      e.preventDefault();
      document.querySelector("#ui [data-primary]")?.click();
    }
  });
  document.addEventListener("keyup", (e) => input(e.code, false));
  window.addEventListener("wheel", (e) => {
    if (!playing() || ui.modal.open || !e.deltaY || e.ctrlKey)
      return;
    const code = e.deltaY > 0 ? "WheelDown" : "WheelUp";
    if (input(code, true, e.shiftKey)) {
      input(code, false);
      e.preventDefault();
    }
  }, { passive: false });
  ui.modal.addEventListener("close", release);
  window.addEventListener("blur", () => {
    release();
    if (screen === "arena")
      show("pause");
  });
  function aim(w) {
    if (pointer)
      w.mouse = renderer.toGame(pointer.x, pointer.y, canvas);
  }
  function cast(w) {
    if (w.ticks < nextCast || !w.castNext(w.mouse))
      return;
    chime(820, 160, 0.125);
    nextCast = w.ticks + 10;
  }
  canvas.addEventListener("pointermove", (e) => {
    pointer = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointerdown", (e) => {
    if (!playing())
      return;
    pointer = { x: e.clientX, y: e.clientY };
    if (input("Mouse" + e.button, true, e.shiftKey))
      e.preventDefault();
  });
  window.addEventListener("pointerup", (e) => input("Mouse" + e.button, false));
  canvas.addEventListener("pointerleave", () => {
    firing = false;
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  function gameLoop(timestamp) {
    const dt = Math.min(timestamp - lastTime, 60);
    lastTime = timestamp;
    if (run.debug)
      unranked = true;
    if (world && playing() && !ui.modal.open) {
      if (!run.debug)
        world.frozen = false;
      if (!world.frozen)
        acc += dt;
      aim(world);
      while (acc >= 20 && !world.outcome) {
        acc -= 20;
        if (firing)
          cast(world);
        const hp = world.player.health;
        world.update();
        if (hp - world.player.health >= 2)
          chime(140, 50, 0.2);
      }
      renderer.track(world);
      aim(world);
      renderer.render(world);
      if (world.practice)
        ui.moveShop(renderer.cameraX, renderer.cameraY);
      if (world.outcome)
        finishRound();
    }
    requestAnimationFrame(gameLoop);
  }
  show("menu");
  requestAnimationFrame(gameLoop);
  Object.assign(window, { __m1: { get run() {
    return run;
  }, get shop() {
    return shop;
  }, getWorld: () => world } });
}
document.addEventListener("DOMContentLoaded", main);

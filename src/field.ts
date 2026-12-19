import {Liquid} from "./liquid.ts";
import {Rect, Vec2, rect, clamp} from "./types.ts";

// Four camera views with a 24px margin for wave damping.
export const ARENA_W = 1920;
export const ARENA_H = 1080;

// Initial conditions for the upper galleries. No rectangles survive as colliders.
const TERRAIN: readonly Rect[] = [
  rect({x: -24, y: -24}, ARENA_W + 48, 24),   // top wall
  rect({x: -24, y:   0}, 24, ARENA_H + 24),    // left wall
  rect({x: ARENA_W, y:   0}, 24, ARENA_H + 24),    // right wall
  rect({x: -24, y: ARENA_H - 24}, ARENA_W + 48, 24),
  rect({x: 0, y: 516}, 584, 24),
  rect({x: 692, y: 516}, 384, 24),
  rect({x: 1240, y: 516}, 340, 24),
  rect({x: 1700, y: 516}, 220, 24),
  rect({x:  60, y: 396}, 280, 16),    // left platform
  rect({x: 620, y: 396}, 280, 16),    // right platform
  rect({x: 390, y: 210}, 180, 20),    // top platform
  rect({x: 1420, y: 350}, 380, 20),
  rect({x: 1050, y: 260}, 230, 20),
  rect({x: 1620, y: 180}, 180, 20),
  rect({x: 1180, y: 410}, 24, 106),
  rect({x: 468, y: 380}, 24, 136),    // central pillar (jumpable: 136px < ~171px jump)
];

// water pools on the floor, in px
const WATER_POOLS: readonly Rect[] = [
  rect({x: 150, y: 500}, 90, 16),
  rect({x: 720, y: 500}, 90, 16),
  rect({x: 1350, y: 500}, 140, 16),
];

// Field covers the whole playable area plus a margin
export const FIELD_ORIGIN = {x: -24, y: -24};
export const FIELD_CELL = 4;
export const FIELD_COLS = (ARENA_W + 48) / FIELD_CELL; // -24..1944 px
export const FIELD_ROWS = (ARENA_H + 48) / FIELD_CELL;
// waves with density above this behave as temporary solid terrain
export const FIELD_SOLID_THRESHOLD = 0.55;

export const MAT_AIR = 0;
export const MAT_WATER = 1;
export const MAT_ICE = 2;
export const MAT_STEAM = 3;
export const MAT_STONE = 4;

export type FieldSource = {
  pos: Vec2;
  kind: "draft" | "thermal";
  power: number;
  active: boolean;
};

// The medium specifies inertia, acoustic speed and thermal diffusivity.
// Phase is a derived view of the density, water content and temperature.
const DENSITY = [0.06, 0.4, 0.85, 0.025, 1];
const ACOUSTIC = [0.45, 0.24, 0.38, 0.34, 0.12];
const DIFFUSION = [0.16, 0.08, 0.105, 0.14, 0.035];

const WAVE_DAMPING = 0.985;
const WAVE_EDGE_DAMPING = 0.5;
const WIND_DAMPING = 0.94;
const PRESSURE_FORCE = 0.45; // how hard the density gradient accelerates the wind
const WAVE_MOMENTUM = 3.0; // how hard moving density drags the air along its travel direction
const WIND_MAX = 3.0; // cells/tick

// Coupled scalar wave field (pressure) and vector field (wind), ported from
// prototype.html. Wind blows from high pressure to low pressure and is also
// dragged along by traveling wave fronts; solid cells (static geometry or
// dense waves) have zero wind and block movement.
export class Field {
  private baseDensity: Float32Array;
  private waveCurr: Float32Array;
  private wavePrev: Float32Array;
  private totalDensity: Float32Array;
  private velX: Float32Array;
  private velY: Float32Array;
  private nextVelX: Float32Array;
  private nextVelY: Float32Array;
  private temp: Float32Array;
  private tempScratch: Float32Array;
  private material: Uint8Array;

  // Liquid and vapour are continuous mass densities. Transport is through
  // face fluxes, with no swapping of cells or particle update order.
  private readonly liquid: Liquid;
  private readonly water: Float32Array;
  private vapor: Float32Array;
  private flux: Float32Array;
  readonly sources: FieldSource[] = [
    {pos: {x: 372, y: 516}, kind: "draft", power: -1, active: true},
    {pos: {x: 764, y: 516}, kind: "thermal", power: 1, active: true},
    {pos: {x: 984, y: 516}, kind: "draft", power: -1, active: true},
    {pos: {x: 1112, y: 260}, kind: "thermal", power: -1, active: true},
    {pos: {x: 1404, y: 516}, kind: "thermal", power: -1, active: true},
    {pos: {x: 1540, y: 348}, kind: "draft", power: -1, active: true},
    {pos: {x: 1732, y: 180}, kind: "thermal", power: 1, active: true},
  ];

  private cohesion: Float32Array;
  private gx: Float32Array;
  private gy: Float32Array;
  private metric: Float32Array;
  readonly portals: Vec2[] = [];
  private readonly gravity: number;
  private warped = false;

  constructor(readonly biome: 0 | 1 | 2 = 0) {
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
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++)
          this.baseDensity[y * FIELD_COLS + x] = 1;
    }
    // Seed a continuous bond field, including strata beneath the shop.
    // These are initial conditions only. Collision and art read its current
    // phase, so excavating a shaft or creating a ledge needs no geometry edit.
    for (let i = 0; i < size; i++) {
      const x = (i % FIELD_COLS) * 4 - 24, y = Math.floor(i / FIELD_COLS) * 4 - 24;
      const grain = Math.sin(x * 0.031 + y * 0.047) * Math.sin(x * 0.017 - y * 0.021);
      let bond = this.baseDensity[i] * (0.91 + 0.08 * grain);
      if (y >= 575 && y < 1056) {
        const layer = (y - 588) / 150;
        const phase = Math.round(layer);
        const ridge = Math.sin(x * 0.014 + phase * 3);
        if (biome === 0 && Math.abs(layer - phase) < 0.07 && ridge > -0.15)
          bond = 0.85;
        if (biome === 1 && (Math.abs(layer - phase) < 0.09 && (x + phase * 191) % 416 < 280 ||
            (x + phase * 191) % 416 < 32 && layer - phase > -0.45 && layer - phase < 0))
          bond = 0.95;
        if (biome === 2)
          bond = Math.max(bond, 0.25 + 0.32 * Math.cos(layer * Math.PI * 2 + ridge) + grain * 0.35);
      }
      if (biome === 1 && y < 516 && y >= 100 && y < 290 && x > 920 && x % 320 < 36)
        bond = 0.94;
      if (biome === 2 && y < 112 && y >= 0)
        bond = Math.max(bond, 0.8 - y * .005 + grain * 0.32);
      this.setBond(i, clamp(bond, 0, 1));
      this.totalDensity[i] = this.baseDensity[i] || DENSITY[this.material[i]];
    }
    this.fillWater(rect({x: 280, y: 1024}, 420, 32));
    this.fillWater(rect({x: 1216, y: 1024}, 280, 32));
    this.sources.push({pos:{x: 416, y: 1056}, kind:"thermal", power:1, active:true},
      {pos:{x: 850, y: 1056}, kind:"draft", power:-1, active:true});
    for (const pool of WATER_POOLS)
      this.fillWater(pool);
    for (const source of this.sources)
      if (source.kind === "thermal")
        this.heat(source.pos, 48, source.power * 35);
  }

  get waterField(): Float32Array { return this.water; }
  get flowXField(): Float32Array { return this.liquid.flowX; }
  get flowYField(): Float32Array { return this.liquid.flowY; }
  get metricField(): Float32Array { return this.metric; }
  get waveField(): Float32Array { return this.waveCurr; }
  get baseField(): Float32Array { return this.baseDensity; }
  get velXField(): Float32Array { return this.velX; }
  get velYField(): Float32Array { return this.velY; }
  get tempField(): Float32Array { return this.temp; }
  get materialField(): Uint8Array { return this.material; }

  private fillWater(r: Rect): void {
    const x0 = Math.max(1, Math.floor((r.x - FIELD_ORIGIN.x) / FIELD_CELL));
    const x1 = Math.min(FIELD_COLS - 2, Math.ceil((r.x + r.w - FIELD_ORIGIN.x) / FIELD_CELL) - 1);
    const y0 = Math.max(1, Math.floor((r.y - FIELD_ORIGIN.y) / FIELD_CELL));
    const y1 = Math.min(FIELD_ROWS - 2, Math.ceil((r.y + r.h - FIELD_ORIGIN.y) / FIELD_CELL) - 1);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * FIELD_COLS + x;
        if (this.baseDensity[i]) continue;
        this.water[i] = 1;
        this.material[i] = MAT_WATER;
        this.totalDensity[i] = DENSITY[MAT_WATER];
      }
  }

  // world px -> cell index, -1 when outside the grid
  private cell(p: Vec2): number {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    if (gx < 1 || gx >= FIELD_COLS - 1 || gy < 1 || gy >= FIELD_ROWS - 1)
      return -1;
    return gy * FIELD_COLS + gx;
  }

  private setBond(i: number, value: number) {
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

  cohesionAt(p: Vec2) { return this.cohesion[this.cell(p)] ?? 1; }
  metricAt(p: Vec2) {
    const i = this.cell(p);
    return i < 0 ? 1 : this.scaleAt(i);
  }
  private scaleAt(i: number) {
    return clamp(this.metric[i] - 0.15 * this.waveCurr[i], 0.25, 2.5);
  }
  gravityAt(p: Vec2): Vec2 {
    const i = this.cell(p);
    if (i < 0) return {x: 0, y: this.gravity};
    // Short-range attraction from the local cohesion gradient. Destroying
    // or growing stone changes the force on nearby bodies and projectiles.
    return {x:this.force(i,1,this.gx),y:this.force(i,FIELD_COLS,this.gy)};
  }

  private force(i: number, stride: number, gravity: Float32Array) {
    // A softened local mass gradient. The two samples also pick up moving
    // waves and liquid. Keep the stencil inside the damping margin.
    const k = stride * 6;
    const c = this.cohesion;
    const rho = this.totalDensity;
    return gravity[i] + ((c[i+k] ?? 0) - (c[i-k] ?? 0)) * .07 +
      ((rho[i+k] ?? 0) - (rho[i-k] ?? 0)) * .04;
  }

  // The discs identify two patches of space. Transfer equal and opposite
  // fluxes through each open pair, including both time levels of pressure.
  private conductPortals() {
    const layers = [this.temp,this.velX,this.velY,this.water,this.vapor,this.waveCurr,this.wavePrev];
    for (let k = 0; k < this.portals.length; k += 2) {
      const a = this.portals[k], b = this.portals[k+1];
      for (let dy = -20; dy <= 20; dy+=4) for (let dx = -20; dx <= 20; dx+=4) {
        if (dx*dx + dy*dy > 400) continue;
        const i = this.cell({x:a.x+dx,y:a.y+dy}), j = this.cell({x:b.x+dx,y:b.y+dy});
        if (i<0 || j<0 || this.baseDensity[i] || this.baseDensity[j] ||
            this.material[i] === MAT_ICE || this.material[j] === MAT_ICE) continue;
        for (const layer of layers) {
          const flow = (layer[i] - layer[j]) * .18;
          layer[i] -= flow;
          layer[j] += flow;
        }
      }
    }
  }

  link(a: Vec2, b: Vec2) {
    if (this.portals.length >= 6) this.portals.splice(0, 2);
    this.portals.push({...a}, {...b});
  }
  transit(p: Vec2): Vec2 | null {
    for (let i = 0; i < this.portals.length; i++) {
      const a = this.portals[i], b = this.portals[i ^ 1];
      if (Math.hypot(p.x - a.x, p.y - a.y) < 24)
        return {x: b.x + p.x - a.x, y: b.y + p.y - a.y};
    }
    return null;
  }

  sculpt(p: Vec2, radius: number, field: "gravityX"|"gravityY"|"metric"|"cohesion"|"water"|"heat"|"pressure"|"windX"|"windY",
      amount: number, mode: "add"|"scale"|"set" = "add") {
    const layers = {gravityX: this.gx, gravityY: this.gy, metric: this.metric, cohesion: this.cohesion, water: this.water,
      heat: this.temp, pressure: this.waveCurr, windX: this.velX, windY: this.velY};
    const values = layers[field];
    if (field.startsWith("gravity") || field === "metric") this.warped = true;
    const r = Math.max(1, radius / FIELD_CELL);
    const cx = Math.floor(p.x / FIELD_CELL) + 6, cy = Math.floor(p.y / FIELD_CELL) + 6;
    for (let y = Math.max(6, Math.ceil(cy-r)); y <= Math.min(FIELD_ROWS - 13, cy+r); y++)
      for (let x = Math.max(6, Math.ceil(cx-r)); x <= Math.min(FIELD_COLS - 7, cx+r); x++) {
        const u = Math.min(1, 2 * (1 - Math.hypot(x-cx, y-cy) / r));
        if (u <= 0) continue;
        const i = y * FIELD_COLS + x;
        if (field === "water" && this.baseDensity[i]) continue;
        const v = values[i], target = mode === "set" ? amount : mode === "scale" ? v * amount : v + amount;
        const next = v + u*u*(3 - 2*u)*(target-v);
        if (field === "cohesion") this.setBond(i, clamp(next, 0, 1));
        else if (field === "water") values[i] = clamp(next, 0, 1);
        else if (field === "metric") values[i] = clamp(next, .25, 2.5);
        else if (field === "pressure") {
          values[i] = clamp(next, -2, 2);
          this.wavePrev[i] += values[i] - v;
        } else values[i] = field === "heat" ? clamp(next,-300,300) : clamp(next,-3,3);
      }
  }

  materialAt(p: Vec2): number {
    return this.material[this.cell(p)] ?? MAT_STONE;
  }

  densityAt(p: Vec2): number {
    return this.totalDensity[this.cell(p)] ?? 1;
  }

  pressureAt(p: Vec2): number {
    return this.waveCurr[this.cell(p)] ?? 0;
  }

  waterAt(p: Vec2) { return this.water[this.cell(p)] ?? 0; }

  moistureAt(p: Vec2): number {
    const i = this.cell(p);
    return i < 0 ? 0 : Math.min(1, this.water[i] + this.vapor[i]);
  }

  // wind at a world point, in cells/tick
  velocityAt(p: Vec2): Vec2 {
    const idx = this.cell(p);
    if (idx < 0)
      return {x: 0, y: 0};
    return {x: this.velX[idx], y: this.velY[idx]};
  }

  // A full cell of moving water exerts more drag than a gust of air.
  velocityInRect(r: Rect): Vec2 {
    let vx = 0, vy = 0, n = 0;
    for (let y = r.y; y <= r.y + r.h; y += 8) {
      for (let x = r.x; x <= r.x + r.w; x += 8) {
        const i = this.cell({x, y});
        if (i < 0) continue;
        vx += this.velX[i] + 2 * this.liquid.flowX[i];
        vy += this.velY[i] + 2 * this.liquid.flowY[i];
        n++;
      }
    }
    n = n || 1;
    return {x: vx / n, y: vy / n};
  }

  // add a radial wave at a world point; strength > 0 pushes away, < 0 pulls in
  disturb(p: Vec2, radiusPx: number, strength: number): void {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.round(radiusPx / FIELD_CELL);
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx <= 1 || nx >= FIELD_COLS - 2 || ny <= 1 || ny >= FIELD_ROWS - 2)
          continue;
        const dist = Math.hypot(x, y);
        if (dist <= radius)
          this.waveCurr[ny * FIELD_COLS + nx] += strength * Math.cos(dist / radius * Math.PI / 2);
      }
    }
  }

  // stir the air at a world point; v is the stirring velocity in cells/tick
  wake(p: Vec2, v: Vec2, strength: number): void {
    const idx = this.cell(p);
    if (idx < 0)
      return;
    this.velX[idx] += v.x * strength;
    this.velY[idx] += v.y * strength;
  }

  // explosion: instant radial wind kick plus a density wave. wind > 0 shoves
  // away, < 0 drags in. A wave-only blast sloshes in and out (net ~zero push),
  // so the kick carries the knockback and the wave carries visuals/terrain.
  // windRadius may exceed radius: the gust reaches farther than the dense core
  blast(p: Vec2, radiusPx: number, wind: number, wave: number, windRadiusPx = radiusPx): void {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    const windRadius = Math.max(radius, Math.round(windRadiusPx / FIELD_CELL));
    for (let y = -windRadius; y <= windRadius; y++) {
      for (let x = -windRadius; x <= windRadius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx <= 1 || nx >= FIELD_COLS - 2 || ny <= 1 || ny >= FIELD_ROWS - 2)
          continue;
        const dist = Math.hypot(x, y);
        if (dist > windRadius)
          continue;
        const idx = ny * FIELD_COLS + nx;
        if (dist <= radius) {
          const falloff = Math.cos(dist / radius * Math.PI / 2);
          // wavePrev gets the same value so the blob decays in place like a
          // pressure dome instead of sloshing back (slosh would cancel the kick)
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

  // rotational stir ported from prototype.html applyVortex: perpendicular
  // swirl with linear falloff plus a slight upward lift (tornado updraft)
  vortex(p: Vec2, radiusPx: number, strength: number): void {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx <= 1 || nx >= FIELD_COLS - 2 || ny <= 1 || ny >= FIELD_ROWS - 2)
          continue;
        const dist = Math.hypot(x, y);
        if (dist > 0.1 && dist <= radius) {
          const falloff = 1 - dist / radius;
          const idx = ny * FIELD_COLS + nx;
          this.velX[idx] += (-y / dist) * strength * falloff;
          this.velY[idx] += (x / dist) * strength * falloff - 0.15 * falloff;
        }
      }
    }
  }

  isSolidRect(r: Rect): boolean {
    const x0 = Math.max(0, Math.floor((r.x - FIELD_ORIGIN.x) / FIELD_CELL));
    const x1 = Math.min(FIELD_COLS - 1, Math.floor((r.x + r.w - FIELD_ORIGIN.x) / FIELD_CELL));
    const y0 = Math.max(0, Math.floor((r.y - FIELD_ORIGIN.y) / FIELD_CELL));
    const y1 = Math.min(FIELD_ROWS - 1, Math.floor((r.y + r.h - FIELD_ORIGIN.y) / FIELD_CELL));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const idx = y * FIELD_COLS + x;
        // ice is a solid material on top of the density field
        if (this.material[idx] === MAT_ICE)
          return true;
        if (this.totalDensity[idx] >= FIELD_SOLID_THRESHOLD)
          return true;
      }
    return false;
  }

  // point query for raycasts (laser aim, enemy line-of-sight)
  isSolid(p: Vec2): boolean {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    if (gx < 0 || gx >= FIELD_COLS || gy < 0 || gy >= FIELD_ROWS)
      return false;
    const idx = gy * FIELD_COLS + gx;
    if (this.material[idx] === MAT_ICE)
      return true;
    return this.totalDensity[idx] >= FIELD_SOLID_THRESHOLD;
  }

  // add heat at a world point (negative amount chills); spread over the radius
  heat(p: Vec2, radiusPx: number, amount: number): void {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) {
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

  temperatureAt(p: Vec2): number {
    const idx = this.cell(p);
    return idx < 0 ? 0 : this.temp[idx];
  }

  // average temperature over a body area (FF heat damage samples this)
  temperatureInRect(r: Rect): number {
    let t = 0, n = 0;
    for (let y = r.y; y <= r.y + r.h; y += FIELD_CELL) {
      for (let x = r.x; x <= r.x + r.w; x += FIELD_CELL) {
        t += this.temperatureAt({x, y});
        n++;
      }
    }
    return n === 0 ? 0 : t / n;
  }

  // any water or ice within radius? (steam_blast strength check)
  hasWaterNear(p: Vec2, radiusPx: number): boolean {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) {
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

  // golem wall-breaking: remove static terrain cells in a radius
  carve(p: Vec2, radiusPx: number): void {
    const gx = Math.floor((p.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((p.y - FIELD_ORIGIN.y) / FIELD_CELL);
    const radius = Math.max(1, Math.round(radiusPx / FIELD_CELL));
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) {
        const nx = gx + x, ny = gy + y;
        if (nx < 6 || nx >= FIELD_COLS - 6 || ny < 6 || ny >= FIELD_ROWS - 12)
          continue; // keep the walls and floor intact
        const idx = ny * FIELD_COLS + nx;
        this.setBond(idx, 0);
      }
    }
  }

  tick(): void {
    this.driveSources();
    if (this.portals.length) this.conductPortals();
    if (this.warped) {
      for (let i = 0; i < this.metric.length; i++) {
        this.metric[i] += (1 - this.metric[i]) * 0.004;
        this.gx[i] *= 0.996;
        this.gy[i] += (this.gravity - this.gy[i]) * 0.004;
      }
    }
    // Discrete wave equation. A rigid boundary reflects the pressure front,
    // a broken wall admits it, and water slows its propagation.
    for (let y = 1; y < FIELD_ROWS - 1; y++) {
      for (let x = 1; x < FIELD_COLS - 1; x++) {
        const idx = y * FIELD_COLS + x;
        if (this.cohesion[idx] && x >= 6 && x < FIELD_COLS-6 && y >= 6 && y < FIELD_ROWS-12) {
          const stress = Math.max(0, this.temp[idx] - 95) * .00022 +
            Math.max(0, Math.abs(this.waveCurr[idx]) - .7) * .36;
          if (stress > 0) this.setBond(idx, Math.max(0, this.cohesion[idx] - stress));
        }
        const mat = this.material[idx];
        if (mat === MAT_STONE || mat === MAT_ICE) {
          this.wavePrev[idx] = this.waveCurr[idx] = 0;
          continue;
        }
        const u = this.waveCurr[idx];
        const laplace = this.waveCurr[idx - 1] + this.waveCurr[idx + 1] +
          this.waveCurr[idx - FIELD_COLS] + this.waveCurr[idx + FIELD_COLS] - 4 * u;
        let nextVal = (2 * u - this.wavePrev[idx] + ACOUSTIC[mat] * laplace) * WAVE_DAMPING;
        if (x <= 2 || x >= FIELD_COLS - 3 || y <= 2 || y >= FIELD_ROWS - 3)
          nextVal *= WAVE_EDGE_DAMPING;

        this.wavePrev[idx] = nextVal;
        this.totalDensity[idx] = this.fluidDensity(idx, nextVal);
      }
    }

    [this.waveCurr, this.wavePrev] = [this.wavePrev, this.waveCurr];

    // wind step: accelerate along -grad(density), diffuse, damp, clamp
    for (let y = 1; y < FIELD_ROWS - 1; y++) {
      for (let x = 1; x < FIELD_COLS - 1; x++) {
        const idx = y * FIELD_COLS + x;
        if (this.totalDensity[idx] >= FIELD_SOLID_THRESHOLD) {
          this.nextVelX[idx] = 0;
          this.nextVelY[idx] = 0;
          continue;
        }
        const gradX = (this.waveCurr[idx + 1] - this.waveCurr[idx - 1]) * 0.5;
        const gradY = (this.waveCurr[idx + FIELD_COLS] - this.waveCurr[idx - FIELD_COLS]) * 0.5;
        // moving density produces wind: -d(u)/dt · grad(u) is the momentum
        // flux of a traveling front (always along travel direction); a standing
        // oscillation has zero net flux, so this can't slosh back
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

  // The socket samples live field values. Cooling a draft reverses it,
  // ice plugs the outlet, and a carved-away socket cannot emit anything.
  private driveSources(): void {
    for (const s of this.sources) {
      const i = this.cell(s.pos);
      const above = i - FIELD_COLS;
      s.active = !!this.baseDensity[i] && this.material[above] !== MAT_ICE;
      if (!s.active) continue;
      const t = this.temp[i];
      if (s.kind === "thermal") {
        // Magnetic-like hysteresis: an opposing thermal impulse can flip the
        // core, which then sustains the new temperature on its own.
        if (s.power * t < -8) s.power *= -1;
        this.heat(s.pos, 48, (s.power * 125 - t) * 0.055);
      } else {
        s.power = clamp(-1 - t / 24, -1, 1);
        for (let x = -12; x <= 12; x++) {
          const gain = (1 - (x / 13) ** 2) * 0.39 * s.power;
          for (let h = 1; h <= 50; h++) {
            const j = i + x - h * FIELD_COLS;
            if (this.baseDensity[j] || this.material[j] === MAT_ICE) break;
            this.velY[j] += gain * (1 - h / 54);
          }
        }
      }
    }
  }

  private fluidDensity(i: number, wave: number) {
    const ambient = .06 + this.water[i] * .34 - Math.min(1, this.vapor[i]) * .035 -
      clamp(this.temp[i] * .0003, -.035, .02);
    return Math.max(.005, ambient + wave);
  }

  private tickTemperature(): void {
    const cols = FIELD_COLS, rows = FIELD_ROWS;
    const mat = this.material;
    for (let i = cols; i < (rows - 1) * cols; i++) {
      const dx = this.velX[i], dy = this.velY[i];
      if (mat[i] === MAT_STONE || mat[i] === MAT_ICE || (dx === 0 && dy === 0)) {
        this.tempScratch[i] = this.temp[i];
        continue;
      }
      const x = i % cols, y = Math.floor(i / cols);
      const sx = x - dx, sy = y - dy;
      const upstream = Math.round(sy) * cols + Math.round(sx);
      this.tempScratch[i] = this.baseDensity[upstream] || mat[upstream] === MAT_ICE
        ? this.temp[i] : this.sampleBilinear(this.temp, sx, sy);
    }
    const a = this.tempScratch;
    for (let i = cols; i < (rows - 1) * cols; i++) {
      const diffusion = DIFFUSION[mat[i]];
      const laplace = a[i-1] + a[i+1] + a[i-cols] + a[i+cols] - 4 * a[i];
      this.temp[i] = (a[i] + diffusion * laplace) * 0.997;
    }

    // Keep residual films in the mass balance without simulating
    // sub-pixel traces until more liquid arrives.
    this.liquid.begin();
    for (let i = cols; i < (rows - 1) * cols; i++) {
      if (this.water[i] < .0001 || this.totalDensity[i] >= FIELD_SOLID_THRESHOLD) continue;
      this.liquid.predict(i, this.force(i,1,this.gx), this.force(i,cols,this.gy),
        this.velX[i], this.velY[i], this.scaleAt(i));
    }
    this.liquid.step(this.totalDensity, FIELD_SOLID_THRESHOLD, this.temp);
    this.transportVapor();
    for (let i = cols; i < (rows - 1) * cols; i++) {
      if (mat[i] === MAT_STONE || (!this.water[i] && !this.vapor[i] && mat[i] === MAT_AIR)) continue;
      // Latent heat is stored in the vapour fraction. Expansion also excites
      // the same wave equation as a kinetic spell.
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
      mat[i] = frozen ? MAT_ICE : this.vapor[i] > 0.06 && this.vapor[i] > this.water[i]
        ? MAT_STEAM : this.water[i] > 0.15 ? MAT_WATER : MAT_AIR;
      if (frozen) this.totalDensity[i] = DENSITY[MAT_ICE];
      else this.totalDensity[i] = this.fluidDensity(i, this.waveCurr[i]);
    }
  }

  // First-order, conservative finite-volume transport. Both face outflows
  // share a CFL limit, so no cell can spend more mass than it holds.
  private transportVapor(): void {
    const mass = this.vapor;
    const flux = this.flux;
    const cols = FIELD_COLS;
    flux.fill(0);
    for (let i = cols; i < mass.length - cols; i++) {
      const m = mass[i];
      if (m < 0.0001 || this.baseDensity[i] || this.material[i] === MAT_ICE) continue;
      const vx = (this.velX[i] * 0.65 - this.force(i,1,this.gx) * 0.3) * this.scaleAt(i);
      const vy = (this.velY[i] * 0.65 - this.force(i,cols,this.gy) * 0.3) * this.scaleAt(i);
      const scale = m / Math.max(1, Math.abs(vx) + Math.abs(vy));
      const side = i + (vx < 0 ? -1 : 1);
      const vertical = i + (vy < 0 ? -cols : cols);
      for (let axis = 0; axis < 2; axis++) {
        const j = axis ? vertical : side;
        if (this.baseDensity[j] || this.material[j] === MAT_ICE) continue;
        const flow = Math.abs(axis ? vy : vx) * scale;
        flux[i] -= flow;
        flux[j] += flow;
      }
    }
    for (let i = cols; i < mass.length - cols; i++)
      if (flux[i]) mass[i] = Math.max(0, mass[i] + flux[i]);
  }

  private sampleBilinear(arr: Float32Array, cx: number, cy: number): number {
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

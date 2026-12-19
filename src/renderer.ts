import {artwork} from "./art.ts";
import {Vec2, clamp, rectContains} from "./types.ts";
import type {World} from "./world.ts";
import type {Body} from "./body.ts";
import {
  FIELD_CELL, FIELD_COLS, FIELD_ROWS, FIELD_ORIGIN, ARENA_W, ARENA_H,
  FIELD_SOLID_THRESHOLD, MAT_WATER, MAT_ICE, MAT_STEAM, MAT_AIR, MAT_STONE,
} from "./field.ts";
import {actorFrame, SpriteKind, Pose} from "./atlas.ts";
import {ARCHETYPES, WAVES} from "./enemies.ts";
import {drawMagic, drawWarnings, drawSources, light} from "./effects.ts";
import {spellIconImage} from "./icons.ts";
import {previewCast} from "./wand.ts";
import {spellById} from "./spells.ts";
import {t, pick} from "./i18n.ts";

export const GAME_W = 960;
export const GAME_H = 540;

const HITBOX_VIEW = {ru: "Хитбоксы", en: "Hitboxes"};
export const DEBUG_FIELDS = [
  {ru: "Нет", en: "None"},
  {ru: "Плотность", en: "Density"},
  {ru: "Давление", en: "Pressure"},
  {ru: "Ветер", en: "Wind"},
  {ru: "Температура", en: "Temperature"},
  {ru: "Влажность", en: "Moisture"},
  {ru: "Гравитация", en: "Gravity"},
  {ru: "Метрика", en: "Metric"},
  {ru: "Связность", en: "Cohesion"},
  HITBOX_VIEW,
];

function fieldLabel(index: number) {
  return pick(DEBUG_FIELDS[index] ?? DEBUG_FIELDS[0]);
}

const MATERIALS: Record<number, {ru: string; en: string}> = {
  [MAT_AIR]: {ru: "Воздух", en: "Air"},
  [MAT_STONE]: {ru: "Камень", en: "Stone"},
  [MAT_WATER]: {ru: "Вода", en: "Water"},
  [MAT_ICE]: {ru: "Лёд", en: "Ice"},
  [MAT_STEAM]: {ru: "Пар", en: "Steam"},
};

const white = "#faf5ff", cyan = "#63deff", lilac = "#c0adff", rose = "#ff6389";
type FloatText = {pos: Vec2; value: number; born: number; color: string};

// Appends a direction marker to the caller's path. Use the actual direction
// even for very weak fields and mark an exact zero with a small dot.
function vector(c: CanvasRenderingContext2D, x: number, y: number, v: Vec2, length: number) {
  const magnitude = Math.hypot(v.x, v.y);
  if (magnitude < .005) {
    c.rect(x - .5, y - .5, 1, 1);
    return;
  }
  const dx = v.x / magnitude, dy = v.y / magnitude;
  const u = x + length * .5 * dx, z = y + length * .5 * dy;
  c.moveTo(x - length * .5 * dx, y - length * .5 * dy);
  c.lineTo(u, z);
  c.lineTo(u - dx * 3 + dy * 3, z - dy * 3 - dx * 3);
  c.moveTo(u, z);
  c.lineTo(u - dx * 3 - dy * 3, z - dy * 3 + dx * 3);
}

// Bend the world-space lattice along the metric gradient. Contours follow the
// current field, including holes and overlaps from subsequent casts.
function shadeMetric(d: Uint8ClampedArray, metric: Float32Array, i: number, gx: number, gy: number, phase: number) {
  const slow = metric[i] < 1;
  const strength = Math.abs(metric[i] - 1);
  const spacing = slow ? 8 : 12;
  const u = gx + 4 * (metric[i + 5] - metric[i - 5]);
  const v = gy + 4 * (metric[i + 5 * FIELD_COLS] - metric[i - 5 * FIELD_COLS]);
  const lineX = Math.max(0, 1 - Math.abs(u - spacing * Math.round(u / spacing)));
  const lineY = Math.max(0, 1 - Math.abs(v - spacing * Math.round(v / spacing)));
  const outer = slow
    ? 1 - Math.max(metric[i-1], metric[i+1], metric[i-FIELD_COLS], metric[i+FIELD_COLS])
    : Math.min(metric[i-1], metric[i+1], metric[i-FIELD_COLS], metric[i+FIELD_COLS]) - 1;
  // The leading light travels inward in stretched space, outward in folds.
  const front = slow ? .12 + phase * .62 : 1.12 - phase;
  const rim = outer < .12 && strength >= .12;
  const pulse = outer < front && strength >= front;
  const light = Math.max(.43 * (lineX + lineY), rim ? 1 : pulse ? .8 : 0);
  const o = 4 * i;
  const under = d[o + 3] / 255;
  const opacity = Math.min(1, (strength - .04) * 12) * (.16 + .57 * light) * (1 - .68 * under);
  const alpha = opacity + under * (1 - opacity);
  const mix = opacity / alpha;
  d[o] += ((slow ? 12 + 96 * light : 255) - d[o]) * mix;
  d[o+1] += (70 + 165 * light - d[o+1]) * mix;
  d[o+2] += ((slow ? 224 + 31 * light : 8 + 120 * light) - d[o+2]) * mix;
  d[o+3] = 255 * alpha;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private fieldCvs = document.createElement("canvas");
  private fieldCtx: CanvasRenderingContext2D;
  private fieldImg: ImageData;
  private viewScale = 1;
  cameraX = 0;
  cameraY = 0;
  private skies = ["observatory", "castle", "caves"].map(id => {
    const sky = new Image();
    sky.src = artwork(id);
    return sky;
  });
  private lastPlayer?: Body;
  private hp = new Map<Body, number>();
  private hits: FloatText[] = [];
  private hurt = -100;
  private mana = 0;
  private castTick = -100;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = GAME_W;
    canvas.height = GAME_H;
    this.ctx = canvas.getContext("2d")!;
    this.ctx.imageSmoothingEnabled = false;
    this.fieldCvs.width = FIELD_COLS;
    this.fieldCvs.height = FIELD_ROWS;
    this.fieldCtx = this.fieldCvs.getContext("2d")!;
    this.fieldImg = this.fieldCtx.createImageData(FIELD_COLS, FIELD_ROWS);
  }

  fitWindow(): void {
    this.viewScale = Math.min(window.innerWidth / GAME_W, window.innerHeight / GAME_H);
  }

  get scale(): number { return this.viewScale; }

  toGame(clientX: number, clientY: number, canvas: HTMLCanvasElement): Vec2 {
    const r = canvas.getBoundingClientRect();
    return {
      x: (clientX - r.left) * GAME_W / r.width + this.cameraX,
      y: (clientY - r.top) * GAME_H / r.height + this.cameraY,
    };
  }

  // Call after physics and before translating the screen pointer. This avoids
  // a frame of cursor lag during high-speed movement and teleportation.
  track(w: World): void {
    this.cameraX = Math.round(clamp(w.player.center().x - GAME_W / 2, 0, ARENA_W - GAME_W));
    this.cameraY = Math.round(clamp(w.player.center().y - 350, 0, ARENA_H - GAME_H));
  }

  render(w: World): void {
    this.track(w);
    if (w.player !== this.lastPlayer) {
      this.lastPlayer = w.player;
      this.hits = [];
      this.hp.clear();
      this.hurt = -100;
      this.mana = w.run.mana;
      this.castTick = -100;
    }
    if (w.run.mana < this.mana) this.castTick = w.ticks;
    this.mana = w.run.mana;
    const c = this.ctx;
    const showRoutes = w.run.debug && DEBUG_FIELDS[w.run.debugField] === HITBOX_VIEW;
    const layer = w.run.debug && !showRoutes ? w.run.debugField : 0;
    if (!layer) this.backdrop(w.ticks, this.skies[w.field.biome]);
    c.save();
    c.translate(-this.cameraX, -this.cameraY);
    this.drawField(w, layer);
    if (!layer) drawSources(c, w);
    drawMagic(c, w, layer !== 0);
    drawWarnings(c, w);
    this.drawActors(w, showRoutes);
    c.restore();
    this.drawHud(w);
    this.reticle(w);
    this.drawSensor(w);
  }

  private backdrop(tick: number, sky: HTMLImageElement) {
    const c = this.ctx;
    c.fillStyle = "#14112c";
    c.fillRect(0, 0, GAME_W, GAME_H);
    if (sky.naturalWidth) {
      // Overscan both axes so deep shafts keep their parallax.
      const scale = Math.max((GAME_W + 118) / sky.naturalWidth, (GAME_H + 92) / sky.naturalHeight);
      const width = Math.ceil(sky.naturalWidth * scale), height = Math.ceil(sky.naturalHeight * scale);
      c.drawImage(sky, Math.round((GAME_W - width + 118) / 2 - 118 * this.cameraX / (ARENA_W - GAME_W)),
        Math.round((GAME_H - height + 92) / 2 - 92 * this.cameraY / Math.max(1, ARENA_H - GAME_H)), width, height);
      c.fillStyle = "#09072075";
      c.fillRect(0, 0, GAME_W, GAME_H);
    }
    for (let i = 0; i < 70; i++) {
      const x = Math.floor((i * 311.3 - this.cameraX * .45 + GAME_W) % GAME_W);
      const y = Math.floor(((i * 157.4 - this.cameraY * .45 - tick * (.1 + .05 * (i % 4))) % GAME_H + GAME_H) % GAME_H);
      c.fillStyle = i % 4 === 0 ? "#ccbcffb0" : "#b3f2ff78";
      c.fillRect(x, y, i % 4 === 0 ? 2 : 1, 2);
    }
  }

  // Pixel shader over the visible cells. Top edges and seams come from the
  // *current* density, so a dug or broken ledge immediately gains a new lip.
  private drawField(w: World, layer: number): void {
    const d = this.fieldImg.data;
    const {waveField: wave, baseField: base, tempField: temp, materialField: mat,
      velXField: vx, velYField: vy, waterField: water, flowXField: flowX, flowYField: flowY,
      metricField: metric} = w.field;
    const left = Math.floor((this.cameraX - FIELD_ORIGIN.x) / FIELD_CELL);
    const right = left + Math.ceil(GAME_W / FIELD_CELL) + 1;
    const top = Math.floor((this.cameraY - FIELD_ORIGIN.y) / FIELD_CELL);
    const bottom = top + Math.ceil(GAME_H / FIELD_CELL) + 1;
    const phase = Math.floor(w.ticks / 4);
    const metricPhase = w.ticks % 72 / 72;
    const p = {x: 0, y: 0};
    const c = this.ctx;
    for (let gy = top; gy < bottom; gy++) {
      for (let gx = left; gx < right; gx++) {
        const i = gy * FIELD_COLS + gx;
        if (layer) {
          p.x = FIELD_ORIGIN.x + gx * FIELD_CELL;
          p.y = FIELD_ORIGIN.y + gy * FIELD_CELL;
          let signal = 0;
          switch (layer) {
            case 1: signal = w.field.densityAt(p); break;
            case 2: signal = wave[i] * 2; break;
            case 3: signal = Math.sqrt(vx[i] ** 2 + vy[i] ** 2) / 3; break;
            case 4: signal = temp[i] / 100; break;
            case 5: signal = w.field.moistureAt(p); break;
            case 6: {
              const gravity = w.field.gravityAt(p);
              signal = Math.sqrt(gravity.x ** 2 + gravity.y ** 2) / 3;
              break;
            }
            case 7: signal = w.field.metricAt(p) - 1; break;
            case 8: signal = w.field.cohesionAt(p); break;
          }
          // Diverging heat map. Small values retain contrast near equilibrium.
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
            const flash = ((gx + phase) % 43) < 3;
            r = flash ? 218 : 106 + grain; g = flash ? 232 : 101 + grain; b = 221 + grain;
          } else if (cut || !seam || gy % 4 === 0) {
            r = 12; g = 9; b = 33;
          } else {
            const shine = !base[i - 2 * FIELD_COLS] ? 35 : 0;
            r = 28 + grain + shine; g = 24 + grain + shine; b = 56 + grain * 2 + shine;
            if (seam === 2 && shine && gx % 3 === 2) {
              r = 125; g = 180; b = 255;
            }
          }
          if (w.field.biome === 1) {
            // Oxidised brass, stained glass and slate.
            r += edge ? 88 : 14;
            g += edge ? 38 : 8;
            b -= edge ? 87 : 2;
          } else if (w.field.biome === 2) {
            // Uneven mineral facets replace the mortar lines.
            const facet = (Math.floor((gx + gy) / 3) * Math.floor((gy - gx) / 4)) % 15;
            r = edge ? 95 + grain : 26 + facet;
            g = edge ? 191 + grain * 4 : 42 + facet + grain;
            b = edge ? 218 + grain : 74 + 2 * facet;
          }
          a = 255;
        } else if (Math.abs(wave[i]) > .015) {
          const strength = Math.abs(wave[i]);
          const line = Math.floor(strength * 40) % 4 === 3;
          r = wave[i] < 0 ? 182 : 68; g = wave[i] < 0 ? 89 : 194; b = 255;
          a = Math.min(194, strength * (line ? 780 : 375));
        }
        if (mat[i] === MAT_WATER) {
          // A shallow cyan shelf darkens into the pool. Highlights move along
          // each stream's dominant axis and disappear as the water settles.
          const depth = mat[i-FIELD_COLS] !== MAT_WATER ? 0 :
            mat[i-2*FIELD_COLS] !== MAT_WATER ? 1 : mat[i-3*FIELD_COLS] !== MAT_WATER ? 2 : 3;
          const vertical = Math.abs(flowY[i]) > Math.abs(flowX[i]);
          const flow = vertical ? flowY[i] : flowX[i];
          const along = vertical ? gy : gx, across = vertical ? gx : gy;
          const offset = across * 7 + across * across % 23;
          const band = (along * Math.sign(flow) + offset - Math.floor(w.ticks * .7)) & 31;
          const rim = mat[i-1] !== MAT_WATER || mat[i+1] !== MAT_WATER || mat[i+FIELD_COLS] === MAT_AIR;
          const gleam = (rim ? 1 : 0) + Math.min(1, Math.abs(flow) * 3) * Math.max(0, 3 - band);
          r = 12 + 11 * (3 - depth) + 35 * gleam;
          g = 58 + 36 * (3 - depth) + 48 * gleam;
          b = 174 + 27 * (3 - depth) + 27 * gleam;
          a = 84 + 122 * water[i] + 15 * gleam;
        } else if (mat[i] === MAT_ICE) {
          r = (gx + gy) % 5 === 0 ? 255 : 148; g = 231; b = 255; a = 255;
        } else if (mat[i] === MAT_STEAM) {
          r = 250; g = 224; b = 214; a = 160;
        }
        // A compressed pocket can become a solid barrier at lower pressure
        // in water than in air. Match the same threshold used for collisions.
        if (wave[i] > .1) {
          p.x = FIELD_ORIGIN.x + gx * FIELD_CELL;
          p.y = FIELD_ORIGIN.y + gy * FIELD_CELL;
          if (w.field.isSolid(p)) {
            r = 144; g = 218; b = 255; a = 224;
          }
        }
        const value = temp[i];
        if (Math.abs(value) > 2 && mat[i] !== MAT_ICE && mat[i] !== MAT_STEAM) {
          const flicker = ((gx * 37 + (gy + phase) * 125 + gx * (gy + phase)) % 29) * 2;
          const heat = Math.abs(value);
          // Bulk materials retain their own color when warmed slightly.
          // In air, use transparency to show how quickly the plume drops off.
          const blend = base[i] || mat[i] === MAT_WATER ? Math.min(.9, heat / 60) : 1;
          r += ((value > 0 ? 255 : 52 + heat) - r) * blend;
          g += ((value > 0 ? 34 : 139) + heat * 1.6 + flicker - g) * blend;
          b += ((value > 0 ? 32 + heat * .5 : 255) - b) * blend;
          a = Math.max(a, Math.min(225, heat * 8));
        }
        const o = i * 4;
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = a;
        if (Math.abs(metric[i] - 1) > .04)
          shadeMetric(d, metric, i, gx, gy, metricPhase);
      }
    }
    this.fieldCtx.putImageData(this.fieldImg, 0, 0, left, top, right - left, bottom - top);
    c.drawImage(this.fieldCvs, left, top, right - left, bottom - top,
      left * FIELD_CELL + FIELD_ORIGIN.x, top * FIELD_CELL + FIELD_ORIGIN.y,
      (right - left) * FIELD_CELL, (bottom - top) * FIELD_CELL);
    if (layer) {
      if (layer === 3 || layer === 6) {
        c.strokeStyle = white;
        c.lineWidth = 1.5;
        c.beginPath();
        for (let gy = top - top % 6; gy < bottom; gy += 6)
          for (let gx = left - left % 6; gx < right; gx += 6) {
            p.x = FIELD_ORIGIN.x + (gx + .5) * FIELD_CELL;
            p.y = FIELD_ORIGIN.y + (gy + .5) * FIELD_CELL;
            const v = layer === 3 ? w.field.velocityAt(p) : w.field.gravityAt(p);
            if (v.x * v.x + v.y * v.y > .0001)
              vector(c, p.x, p.y, v, Math.min(19, 6 + 5 * Math.hypot(v.x, v.y)));
          }
        c.stroke();
      }
      return;
    }

    // Stonework follows exposed edges, including any gaps left by drilling.
    // Filigree stays inside the same cells as collision geometry.
    for (let gy = top; gy < bottom; gy++) {
      for (let gx = left; gx < right; gx++) {
        const i = gy * FIELD_COLS + gx;
        const x = FIELD_ORIGIN.x + gx * FIELD_CELL;
        const y = FIELD_ORIGIN.y + gy * FIELD_CELL;
        // Sub-cell meniscus keeps thin films readable below the bulk threshold.
        if ((mat[i] === MAT_WATER || mat[i] === MAT_AIR && water[i] > .04) &&
            water[i - FIELD_COLS] <= .04) {
          const h = Math.ceil(FIELD_CELL * Math.min(1, water[i]));
          const ripple = Math.sin(gx * .52 - w.ticks * .08) + Math.sin(gx * .31 + w.ticks * .05);
          c.fillStyle = h === 1 ? "#62ceffc0" : ripple > .8 ? "#f1ffff" : "#7ffbff";
          c.fillRect(x, y + FIELD_CELL - h, FIELD_CELL, ripple > .8 && h > 1 ? 2 : 1);
        }
        if (mat[i] === MAT_STEAM && i % 3 === 0) {
          const age = (w.ticks + i * 7) % 29;
          const u = x + Math.round(5 * Math.sin(age * .2 + i) + age * vx[i]);
          const v = y + Math.round((vy[i] - .8) * age);
          const radius = 2 + Math.floor(age / 7) * 2;
          c.fillStyle = "#ffe6dd";
          c.globalAlpha = .44 * (1 - age / 29);
          c.fillRect(u - radius, v - 2, radius * 2, 4);
          c.fillRect(u - radius + 1, v - radius, radius * 2 - 2, radius * 2);
          c.globalAlpha = 1;
        }
        if (base[i] < FIELD_SOLID_THRESHOLD || base[i - FIELD_COLS] >= FIELD_SOLID_THRESHOLD) continue;
        c.fillStyle = "#e3d8ff88";
        c.fillRect(x, y, 4, 1);
        if (w.field.biome === 2) {
          if (i % 7 === 0) {
            c.fillStyle = "#219e9f";
            c.fillRect(x, y + 2, 2, 4);
          }
          continue;
        }
        if (base[i + FIELD_COLS] < FIELD_SOLID_THRESHOLD || base[i + 2 * FIELD_COLS] < FIELD_SOLID_THRESHOLD) continue;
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

    // Heat emits rising embers. Cold sheds descending shard-shaped motes.
    // Sample the field directly so both cues follow the wind-blown footprint.
    for (let gy = top - top % 3; gy < bottom; gy += 3) {
      for (let gx = left - left % 3; gx < right; gx += 3) {
        const i = gy * FIELD_COLS + gx;
        const hot = temp[i] > 20;
        if (!hot && temp[i] >= -10) continue;
        const age = (w.ticks + i * 7 + gx * gy) % 23;
        const x = FIELD_ORIGIN.x + gx * FIELD_CELL + Math.round(4 * Math.sin(i + age * .25) + age * vx[i]);
        const y = FIELD_ORIGIN.y + gy * FIELD_CELL + Math.round(age * (vy[i] + (hot ? -1.5 : .6)));
        c.globalAlpha = 1 - age / 23;
        c.fillStyle = hot ? "#fff098" : "#eeffff";
        c.fillRect(x, y, 2, hot ? 6 : 4);
        if (!hot) c.fillRect(x - 2, y + 2, 6, 2);
      }
    }
    c.globalAlpha = 1;
    // Flow traces stay visible with V off. V overlays an explicit vector grid.
    c.strokeStyle = w.showVectors ? "#98edff94" : "#acdbff85";
    c.lineWidth = w.showVectors ? 1 : 2;
    c.beginPath();
    for (let gy = top - top % 4; gy < bottom; gy += 4) {
      for (let gx = left - left % 4; gx < right; gx += 4) {
        const i = gy * FIELD_COLS + gx;
        const speed = Math.hypot(vx[i], vy[i]);
        if (speed < (w.showVectors ? .05 : .25)) continue;
        const phase = w.showVectors ? 0 : (w.ticks + gx * 3 + gy * 7) % 13 - 6;
        const x = FIELD_ORIGIN.x + (gx + .5) * FIELD_CELL + phase * vx[i];
        const y = FIELD_ORIGIN.y + (gy + .5) * FIELD_CELL + phase * vy[i];
        const f = Math.min(14, speed * 12) / speed;
        c.moveTo(x, y);
        const u = x + vx[i] * f, v = y + vy[i] * f;
        c.lineTo(u, v);
        if (w.showVectors && speed > .35) {
          c.lineTo(u - (vx[i] + vy[i]) * f * .22, v - (vy[i] - vx[i]) * f * .22);
          c.moveTo(u, v);
          c.lineTo(u - (vx[i] - vy[i]) * f * .22, v - (vy[i] + vx[i]) * f * .22);
        }
      }
    }
    c.stroke();
    // Sample persistent spell footprints, so the player can still see where
    // a cast affects trajectories long after its initial flash has faded.
    for (let gy = top - top % 7; gy < bottom; gy += 7) {
      for (let gx = left - left % 7; gx < right; gx += 7) {
        p.x = FIELD_ORIGIN.x + gx * FIELD_CELL;
        p.y = FIELD_ORIGIN.y + gy * FIELD_CELL;
        const g = w.field.gravityAt(p);
        // Ignore small gradients near ledges. Stronger anomalies carry
        // violet arrows with velocity proportional to local gravity.
        if (g.y > .67 && g.y < 1.26 && Math.abs(g.x) < .14) continue;
        const age = (w.ticks + gx * 13 + gy * 17) % 32;
        c.globalAlpha = Math.sin(age * Math.PI / 32) * .78;
        c.strokeStyle = "#dda5ff";
        c.beginPath();
        if (g.x * g.x + g.y * g.y < .06) {
          c.rect(p.x - 2, p.y - 2, 4, 4);
        } else {
          vector(c, p.x + (age - 16) * g.x * .6, p.y + (age - 16) * g.y * .6, g, 9);
        }
        c.stroke();
      }
    }
    c.globalAlpha = 1;
  }

  private drawActors(w: World, showRoutes: boolean) {
    const c = this.ctx, tick = w.ticks;
    const live = new Set([w.player, ...w.enemies.map(e => e.body)]);
    if (w.practice) {
      for (const [dummy, damage] of w.dummyHits) {
        const pos = dummy.body.center();
        const recent = this.hits.find(h => h.pos.x === pos.x && h.pos.y === pos.y && tick - h.born < 9);
        if (recent) recent.value += damage;
        else this.hits.push({pos, value: damage, born: tick, color: "#ffda78"});
      }
      w.dummyHits.clear();
    }
    for (const body of live) {
      if (w.practice && body !== w.player) continue;
      const prev = this.hp.get(body) ?? body.maxHealth;
      const loss = prev - body.health;
      if (loss >= 1 || body.dead) {
        this.hits.push({pos: body.center(), value: Math.round(loss), born: tick, color: body === w.player ? rose : white});
        if (body === w.player) this.hurt = tick;
      }
      if (loss >= 1 || loss <= 0) this.hp.set(body, body.health);
    }
    for (const [body, hp] of this.hp) {
      if (live.has(body)) continue;
      this.hits.push({pos: body.center(), value: Math.round(hp), born: tick, color: "#ffd388"});
      this.hp.delete(body);
    }
    const draw = (kind: SpriteKind, body: Body, flip: boolean, age: number, state: Pose) => {
      const b = body.boundingBox;
      if (w.run.debug && w.run.debugField !== 0) {
        const color = kind === "operator" ? cyan : kind === "dummy" ? "#ffcf83" : rose;
        c.lineWidth = 1;
        c.fillStyle = color + "66";
        c.fillRect(b.x, b.y, b.w, b.h);
        c.strokeStyle = color;
        c.strokeRect(Math.round(b.x) + .5, Math.round(b.y) + .5, b.w - 1, b.h - 1);
        c.fillStyle = white;
        c.fillRect(Math.round(b.x + b.w / 2) - 1, Math.round(b.y + b.h / 2) - 1, 3, 3);
        return;
      }
      const casting = kind === "operator" && tick - this.castTick < 7;
      const pose = casting ? "lunge" : state !== "idle" ? state : body.jumpHeld ? "air" :
        body.goingLeft !== body.goingRight ? "walk" : "idle";
      const sprite = actorFrame(kind, pose, Math.floor(age / (pose === "idle" ? 9 : 5)));
      const size = Math.round(b.h * 1.25);
      c.save();
      c.translate(Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2));
      if (flip) c.scale(-1, 1);
      const x = -Math.floor(size / 2);
      if (state === "lunge") {
        c.globalAlpha = .24;
        c.drawImage(sprite, x - 9, x, size, size);
        c.globalAlpha = 1;
      }
      c.drawImage(sprite, x, x, size, size);
      if (kind === "operator") {
        c.globalCompositeOperation = "lighter";
        if (casting) {
          const flash = 1 - (tick - this.castTick) / 7;
          light(c, {x: size * .39, y: 1}, 9 + flash * 17, cyan);
        }
        if (body.jumpHeld && body.flyEnergy > 1.5) {
          for (let i = 0; i < 6; i++) {
            const f = (tick + 7 * i) % 18;
            c.fillStyle = f < 10 ? cyan : lilac;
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
        if (!e.route.length) continue;
        const origin = e.body.center(), end = e.route[0];
        c.fillStyle = c.strokeStyle = ARCHETYPES[e.archetype].color;
        c.beginPath();
        c.moveTo(origin.x, origin.y);
        for (let i = e.route.length - 1; i >= 0; i--) c.lineTo(e.route[i].x, e.route[i].y);
        c.stroke();
        c.fillRect(end.x - 3, end.y - 3, 6, 6);
      }
      c.restore();
    }
    for (const e of w.enemies) {
      const b = e.body.boundingBox;
      if (b.x + b.w < this.cameraX - 50 || b.x > this.cameraX + GAME_W + 50 ||
        b.y + b.h < this.cameraY - 50 || b.y > this.cameraY + GAME_H + 50) continue;
      draw(w.practice ? "dummy" : e.archetype, e.body, e.body.mirrored, w.practice ? tick : e.age, e.state);
      if (!w.practice && !e.body.dead) {
        const y = Math.max(2, Math.round(b.y) - 10), x = Math.round(b.x);
        c.fillStyle = "#100b25";
        c.fillRect(x - 1, y - 1, b.w + 2, 5);
        c.fillStyle = e.body.chill > .08 ? cyan : e.state === "windup" ? "#ffcc66" : rose;
        c.fillRect(x, y, Math.ceil(b.w * e.body.health / e.body.maxHealth), 3);
      }
    }
    draw("operator", w.player, w.mouse.x < w.player.center().x, tick, "idle");
    this.hits = this.hits.filter(h => tick - h.born < 30);
    c.save();
    c.font = "bold 14px monospace";
    c.textAlign = "center";
    c.strokeStyle = "#100b25";
    c.lineWidth = 3;
    for (const hit of this.hits) {
      const age = tick - hit.born;
      c.globalAlpha = Math.min(1, (30 - age) / 12);
      c.fillStyle = hit.color;
      for (let j = 0; j < 8 && age < 12; j++) {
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

  // Probe at the actual cast position, including after camera movement.
  // Keep the vector components, with arrows showing the direction at a glance.
  private drawSensor(w: World) {
    const p = w.mouse;
    const c = this.ctx;
    const x = Math.round(p.x - this.cameraX);
    const y = Math.round(p.y - this.cameraY);
    if (x < 140 && y < 62) return;
    const enemy = w.enemies.find(e => rectContains(e.body.boundingBox, p));
    const name = rectContains(w.player.boundingBox, p) ? pick({ru: "Маг", en: "Player"}) :
      enemy ? (w.practice ? pick({ru: "Манекен", en: "Dummy"}) : pick(ARCHETYPES[enemy.archetype].name)) : "";
    const reading = w.showVectors || (w.run.debug && w.run.debugField !== 0);
    if (!name && !reading) return;
    c.save();
    c.font = "bold 11px monospace";
    const width = reading ? 163 : Math.ceil(c.measureText(name).width) + 18;
    const header = reading && w.run.debug ? 16 : 0;
    const height = reading ? 75 + header : 20;
    c.translate(clamp(x + (x > GAME_W - width - 25 ? -width - 16 : 16), 6, GAME_W - width - 6),
      clamp(y + (y > GAME_H - height - 50 ? -height - 12 : 12), 6, GAME_H - height - 6));
    c.fillStyle = "#0b0824ed";
    c.fillRect(0, 0, width, height);
    if (header) {
      c.fillStyle = "#292047";
      c.fillRect(0, 0, width, header);
      c.fillStyle = "#ffd589";
      c.fillText(pick({ru:"Поле", en:"Field"}) + " · " + fieldLabel(w.run.debugField), 8, 12, width - 16);
    }
    c.fillStyle = enemy ? (w.practice ? "#ffcf83" : rose) : cyan;
    c.fillRect(0, 0, 2, height);
    c.translate(0, header);
    if (name) c.fillText(name, 8, 14, reading ? 85 : width - 16);
    if (reading) {
      const field = w.field;
      const temp = field.temperatureAt(p);
      const material = pick(MATERIALS[field.materialAt(p)] ?? MATERIALS[MAT_AIR]);
      c.fillStyle = white;
      c.fillText(material, name ? 97 : 8, 14, 63);
      c.fillStyle = lilac;
      c.fillText("ρ " + field.densityAt(p).toFixed(2), 8, 27);
      c.fillText("P " + field.pressureAt(p).toFixed(2), 59, 27, 48);
      c.fillText("κ " + field.cohesionAt(p).toFixed(2), 111, 27);
      c.fillStyle = temp > 20 ? "#ffac6f" : temp < -10 ? cyan : white;
      c.fillText("T " + Math.round(temp) + "°", 8, 40, 48);
      c.fillStyle = cyan;
      c.fillText("H " + Math.round(field.moistureAt(p) * 100) + "%", 59, 40);
      c.fillStyle = "#ffcf83";
      c.fillText("s " + field.metricAt(p).toFixed(2), 111, 40);
      const arrow = (v: Vec2, symbol: string, y: number, color: string) => {
        c.fillStyle = c.strokeStyle = color;
        c.fillText(symbol, 8, y);
        c.beginPath();
        c.lineWidth = 1.5;
        vector(c, 27, y - 4, v, 10);
        c.stroke();
        c.fillText("(" + v.x.toFixed(2) + ", " + v.y.toFixed(2) + ")", 41, y, 117);
      };
      arrow(field.velocityAt(p), "v", 55, cyan);
      arrow(field.gravityAt(p), "g", 69, lilac);
    }
    c.restore();
  }

  private reticle(w: World) {
    const c = this.ctx;
    c.save();
    c.translate(Math.round(w.mouse.x - this.cameraX), Math.round(w.mouse.y - this.cameraY));
    for (let i = 0; i < 4; i++) {
      c.rotate(Math.PI / 2);
      c.fillStyle = "#100a27";
      c.fillRect(4, -2, 10, 4);
      c.fillStyle = white;
      c.fillRect(5, -1, 8, 2);
      c.fillRect(6, 6, 2, 2);
    }
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  }

  private drawHud(w: World) {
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
    if (w.player.coord.y - this.cameraY < 76 && w.player.coord.x - this.cameraX < 140) c.globalAlpha = .5;
    c.font = "bold 11px monospace";
    const bars = [
      {label: t("hub.hp"), value: w.player.health, max: w.player.maxHealth, hue: rose},
      {label: pick({ru: "Мана", en: "Mana"}), value: run.mana, max: run.maxMana, hue: cyan},
      {label: pick({ru: "Полёт", en: "Flight"}), value: w.player.flyEnergy, max: 100, hue: lilac},
    ];
    c.fillStyle = "#07061bc9";
    c.fillRect(9, 8, 125, 53);
    bars.forEach(({label, value, max, hue}, i) => {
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
        for (let k = 0; k < 3; k++) c.fillRect(14 + k * 2, y + 3 * k, 10 - k * 2, 2);
      }
      c.fillStyle = "#fff7ff70";
      c.fillRect(29, y, amount, 1);
      c.fillStyle = "#06031a4d";
      c.fillRect(29, y + 5, amount, 2);
      for (let k = 1; k < 5; k++) c.fillRect(29 + k * 20, y, 1, 7);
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
      c.fillStyle = lilac;
      c.fillText(t("hub.wand") + " " + (run.activeWand + 1), 71, 56, 58);
    }
    c.globalAlpha = 1;
    function panel(x: number, width: number) {
      c.fillStyle = "#0b081edb";
      c.fillRect(x, 10, width, 48);
      c.fillStyle = "#8372c6";
      c.fillRect(x, 10, width, 1);
      c.fillRect(x, 57, width, 1);
      c.fillStyle = lilac;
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
      // An amber edge traces the operators feeding the highlighted action.
      const linked = new Set<number>();
      for (const action of [next, next?.extra]) {
        if (!action?.modifiers?.length) continue;
        for (let back = 1; back < wand.slots.length; back++) {
          const slot = (action.slot - back + wand.slots.length) % wand.slots.length;
          const id = wand.slots[slot];
          if (!id) continue;
          if (spellById(id)?.school !== "meta") break;
          if (action.modifiers.includes(id)) linked.add(slot);
        }
      }
      wand.slots.forEach((id, i) => {
        const here = x + i * size, active = i === next?.slot || i === next?.extra?.slot;
        const y = 34 - Math.floor(size / 2);
        c.fillStyle = active ? "#443977" : "#19142f";
        c.fillRect(here, y, size - 2, size);
        c.strokeStyle = active ? cyan : "#67599a";
        c.strokeRect(here + .5, y + .5, size - 3, size - 1);
        if (!id) return;
        const icon = spellIconImage(id);
        if (icon.naturalWidth)
          c.drawImage(icon, here + 2, y + 3, size - 6, size - 6);
        if (active || linked.has(i)) {
          c.fillStyle = active ? cyan : "#ffc870";
          c.fillRect(here, y + size - 2, size - 2, 2);
        }
      });
      c.textAlign = "left";
      c.fillStyle = lilac;
      const info = x + slotsWidth + 8;
      const spell = next && spellById(next.spellId);
      c.fillText(t("hub.wand") + " " + (run.activeWand + 1), info, 29);
      if (spell && next) {
        c.fillStyle = next.mana > run.mana ? rose : cyan;
        c.fillText(next.mana + " " + t("tooltip.mana"), info + 64, 29, 68);
        c.fillStyle = white;
        const payload = next.extra && spellById(next.extra.spellId);
        const join = next.modifiers.includes("duet") ? " + " : " → ";
        c.fillText(pick(spell.name) + (payload ? join + pick(payload.name) : ""), info, 45, 132);
      }
      c.fillStyle = "#0b081eda";
      c.fillRect(x - 8, 59, slotsWidth + 156, 17);
      c.fillStyle = "#ffd589";
      c.fillText((w.frozen ? "Ⅱ  " : "") + fieldLabel(run.debugField) + "  ·  " +
        Math.floor(w.mouse.x) + ", " + Math.floor(w.mouse.y) + "  ·  t " + w.ticks, x, 71, slotsWidth + 140);
    }
    if (w.practice) {
      c.fillStyle = "#0b081eda";
      c.fillRect(9, 62, 125, 19);
      c.fillStyle = "#ffcf83";
      c.fillText(pick({ru: "Урон", en: "Damage"}) + " " + Math.round(w.practiceDamage) + "  " +
        pick({ru: "УВС", en: "DPS"}) + " " + Math.round(w.practiceDps), 14, 75, 115);
    } else {
      panel(800, 148);
      c.fillStyle = white;
      c.fillText(t("hub.round") + " " + run.round + " / " + WAVES.length, 810, 29);
      c.fillStyle = rose;
      c.fillText("◆ ".repeat(run.attempts), 899, 29);
      c.fillStyle = lilac;
      c.fillText(pick({ru: "Враги", en: "Enemies"}) + " " + w.enemies.length, 810, 46);
    }
    this.offscreen(w);
    c.restore();
  }

  // Group by nearest edge; a marker above or below the camera points
  // toward an entity on another floor, avoiding ambiguous left/right hints.
  private offscreen(w: World) {
    const c = this.ctx;
    const edges = Array.from({length: 4}, () => ({sum: 0, count: 0}));
    for (const e of w.enemies) {
      const b = e.body.boundingBox;
      const x = b.x - this.cameraX, y = b.y - this.cameraY;
      const side = x + b.w < 0 ? 0 : x > GAME_W ? 1 : y + b.h < 0 ? 2 : y > GAME_H ? 3 : -1;
      if (side < 0) continue;
      edges[side].sum += side < 2 ? y + b.h / 2 : x + b.w / 2;
      edges[side].count++;
    }
    c.textAlign = "center";
    edges.forEach(({sum, count}, side) => {
      if (!count) return;
      const x = side < 2 ? side ? GAME_W - 15 : 15 : Math.round(clamp(sum / count, 35, GAME_W - 35));
      const y = side < 2 ? Math.round(clamp(sum / count, 100, GAME_H - 54)) :
        side === 2 ? (w.run.debug || x < 145 || x > 710 ? 93 : 16) : GAME_H - (w.practice ? 60 : 21);
      c.fillStyle = "#0b081eda";
      c.fillRect(x - 11, y - 11, 22, 27);
      const dir = side % 2 ? 1 : -1;
      c.fillStyle = w.practice ? "#ffcf83" : rose;
      for (let i = 0; i < 5; i++) {
        if (side < 2) c.fillRect(x + dir * (i * 2 - 4), y - 10 + i, 2, 10 - 2 * i);
        else c.fillRect(x - 5 + i, y - 6 + dir * (i - 2) * 2, 10 - i * 2, 2);
      }
      c.fillStyle = white;
      c.fillText(String(count), x, y + 12);
    });
  }
}

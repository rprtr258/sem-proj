import type {ArchetypeId} from "./enemies.ts";

export type SpriteKind = "operator" | "dummy" | ArchetypeId;
export type Pose = "idle" | "walk" | "air" | "windup" | "lunge" | "recover";

const cache = new Map<string, HTMLCanvasElement>();
const ink = "#090720", steel = "#453966", rim = "#bdbafe", white = "#fcfcff";
const cyan = "#57efff", blue = "#2876f4", violet = "#7341c4", dark = "#382861";
const red = "#b41854", fire = "#ff535b", gold = "#ffc162", rose = "#ff8ba5";

// 24×42 local body coordinates. Extra transparent bleed accommodates weapons,
// antennae and trails. Scan-convert each pose once so all edges stay pixel sharp.
export function entitySprite(kind: SpriteKind, pose: Pose, frame: number): HTMLCanvasElement {
  const phase = frame % 6;
  const key = kind + pose + phase;
  const saved = cache.get(key);
  if (saved) return saved;
  const out = document.createElement("canvas");
  out.width = 64;
  out.height = 52;
  const c = out.getContext("2d")!;
  c.translate(18, 6);
  function bar(color: string, x: number, y: number, w = 1, h = 1) {
    c.fillStyle = color;
    c.fillRect(Math.round(x), Math.round(y), w, h);
  }
  function line(color: string, x: number, y: number, u: number, v: number, width = 1) {
    const n = Math.max(Math.abs(x - u), Math.abs(y - v), 1);
    for (let i = 0; i <= n; i++)
      bar(color, x + (u - x) * i / n, y + (v - y) * i / n, width, width);
  }
  function shape(color: string, ...points: number[]) {
    const ys = points.filter((_, n) => n % 2);
    for (let y = Math.min(...ys); y < Math.max(...ys); y++) {
      const row = [];
      for (let j = 0; j < points.length; j += 2) {
        const k = (j + 2) % points.length;
        const a = points[j + 1], b = points[k + 1];
        if ((a <= y) !== (b <= y))
          row.push(Math.round(points[j] + (points[k] - points[j]) * (y - a + .5) / (b - a)));
      }
      row.sort((a, b) => a - b);
      for (let j = 0; j < row.length; j += 2)
        bar(color, row[j], y, row[j + 1] - row[j], 1);
    }
  }
  function crystal(x: number, y: number, r: number, shell: string, shine: string) {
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
    // Suspended prism with two articulated sets of pinions.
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
    // Hooked mantis, low to the ground except on the committed leap.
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
      // Broken stone plates around a furnace.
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
        // Star-fold hat, veil and split scarf. Light trim marks the player.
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
          // The operator's casting arm is articulated towards the pointer.
          bar(blue, 16, 18, 4, 4);
        }
      } else {
        // Narrow visored helm, back-swept plume.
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
  // One-pixel keyline keeps the silhouette intact over dense field effects.
  c.resetTransform();
  const base = c.getImageData(0, 0, out.width, out.height);
  const d = base.data;
  for (let i = 3; i < d.length; i += 4) {
    if (d[i] === 255) continue;
    if (d[i - 4] === 255 || d[i + 4] === 255 || d[i - 256] === 255 || d[i + 256] === 255) {
      d[i - 3] = 9; d[i - 2] = 7; d[i - 1] = 32; d[i] = 254;
    }
  }
  c.putImageData(base, 0, 0);
  cache.set(key, out);
  return out;
}

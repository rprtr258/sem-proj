import {artwork} from "./art.ts";
import {entitySprite, SpriteKind, Pose} from "./sprites.ts";
export type {SpriteKind, Pose};

const rows: SpriteKind[] = ["operator", "spearman", "crossbowman", "mage_operator", "flyer", "golem", "swarmer", "dummy"];
const sheets = typeof Image === "undefined" ? [] : ["arcanists", "beasts"].map(name => {
  const img = new Image();
  img.src = artwork(name);
  return img;
});
const cache = new Map<number, HTMLCanvasElement>();
// The fourth cel is reserved for the strike. The creatures' wing cycles
// use all four frames, while walkers pass through idle between strides.
export function actorFrame(kind: SpriteKind, pose: Pose, frame: number): HTMLCanvasElement {
  const row = rows.indexOf(kind);
  const image = sheets[row >> 2];
  const stride = [0, 1, 0, 2];
  const column = pose === "lunge" || pose === "windup" ? 3 :
    kind === "flyer" ? frame % 4 : kind === "dummy" ? frame % 3 :
    pose === "walk" || pose === "air" ? stride[frame % 4] : pose === "recover" ? 2 : 0;
  const key = row * 4 + column;
  const saved = cache.get(key);
  if (saved) return saved;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext("2d")!;
  if (image.naturalWidth) {
    ctx.imageSmoothingQuality = "high";
    // The painted rows are slightly uneven. Keep the witch's crown out
    // of the archer row, and anchor feet to the same baseline.
    const top = [0, 188, 380, 554, 0, 192, 384, 576][row];
    const end = [180, 370, 550, 768, 180, 379, 569, 768][row];
    const height = Math.round((end - top) / 4);
    const boundaries = [
      [0,184,376,552,768], [0,188,377,556,768], [0,176,370,540,768], [0,177,359,531,768],
      [0,185,378,567,768], [0,182,383,554,768], [0,186,380,558,768], [0,191,377,562,768],
    ][row];
    const left = boundaries[column];
    const width = boundaries[column+1] - left;
    const destWidth = Math.min(48, Math.round(width / 4));
    ctx.drawImage(image, left, top, width, end - top, Math.floor((48-destWidth)/2), 45-height, destWidth, height);
    cache.set(key, canvas);
  } else ctx.drawImage(entitySprite(kind, pose, frame), 0, 4, 48, 40);
  return canvas;
}

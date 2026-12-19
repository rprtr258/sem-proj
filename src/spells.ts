import {Vec2, add, mul, sub, clamp, rectContains, vec2Dist, vec2Normalized} from "./types.ts";
import {Field, ARENA_W, ARENA_H, FIELD_CELL, MAT_STONE} from "./field.ts";

// Rarity bands (GDD §7.8): common 15-25, uncommon 40-60, rare 90-120, epic 180-250
export type Rarity = "common" | "uncommon" | "rare" | "epic";

export const RARITY_PRICE: Record<Rarity, [number, number]> = {
  common: [15, 25],
  uncommon: [40, 60],
  rare: [90, 120],
  epic: [180, 250],
};

// Anything that can cast: player or enemy mage-operator
export type Caster = {
  readonly isPlayer: boolean;
  center(): Vec2;
  mirrored: boolean;
};

export type EffectKind =
  | "vortex" | "pump" | "pulse" | "laserfx"
  | "well" | "arc" | "ward" | "impact" | "implosion" | "echo" | "mine" | "rune";

// The part of World the cast functions use; keeps spells decoupled from the
// world class and the world DOM-free for the headless selftest.
export type SpellWorld = {
  readonly field: Field;
  casterOfPlayer(): Caster;
  enemyViews(): readonly {center(): Vec2; hit(damage: number): void; boundingBox: {x: number; y: number; w: number; h: number}}[];
  playerBox(): {x: number; y: number; w: number; h: number};
  spawnProjectile(spec: ProjectileSpec): void;
  addEffect(kind: EffectKind, pos: Vec2, ttl: number, radius: number, power: number, from?: Vec2): void;
  // damage enemies (and optionally the player — FF heat school) in a radius
  damageInRadius(p: Vec2, radius: number, dmg: number, hitPlayer: boolean, knock: number): void;
  heal(p: Vec2, radius: number, amount: number): void;
  restoreMana(amount: number): void;
  rune(id: string, p: Vec2, radius: number): void;
  random(): number;
};

export const GRENADE_GRAVITY = 0.4;

export type ProjectileSpec = {
  kind: "bullet" | "bolt" | "heatbolt" | "iceshard" | "grenade" | "blink" | "drill";
  pos: Vec2;
  vel: Vec2;
  ownerIsPlayer: boolean;
  damage: number;
  ttl: number;
  radius: number; // explosion radius for heatbolt/iceshard/grenade
  heat: number; // heat added at explosion for heatbolt/iceshard
};

export type SpellDef = {
  id: string;
  school: "kinetic" | "heat" | "emitter" | "meta";
  rarity: Rarity;
  mana: number; // mana cost per cast (old mana system, no per-slot cooldown)
  friendlyFire: boolean; // direct damage also hits the caster's side
  name: {ru: string; en: string};
  desc: {ru: string; en: string};
  cast: (w: SpellWorld, caster: Caster, target: Vec2) => void;
};

// Gradient-index ray. Integrate the transverse derivative of refractive
// index with two samples across the ray. Cold, dense media draw it in.
// A finite path budget also handles rays trapped inside a density lens.
function castLaser(w: SpellWorld, caster: Caster, target: Vec2): void {
  const field = w.field;
  const victims = caster.isPlayer ? [...w.enemyViews()] : [];
  const from = caster.center();
  const aim = sub(target, from);
  const index = (p: Vec2) => {
    if (field.materialAt(p) === MAT_STONE)
      return 1; // opaque, no lensing in the adjacent air
    return (1 + 0.82 * field.densityAt(p) - clamp(field.temperatureAt(p) * 0.0007, -0.15, 0.15)) / field.metricAt(p);
  };
  let dir = Math.hypot(aim.x, aim.y) ? vec2Normalized(aim) : {x: 1, y: 0};
  let p = from, segment = from, heading = dir;
  let insideGate = false;
  const step = FIELD_CELL / 2;
  for (let d = 0; d < ARENA_W + ARENA_H; d += step) {
    if (p.x < 0 || p.x >= ARENA_W || p.y < 0 || p.y >= ARENA_H || field.materialAt(p) === MAT_STONE)
      break;
    const exit = field.transit(p);
    if (!exit) insideGate = false;
    else if (!insideGate) {
      // Break the visible ray at the seam. The exit lies inside its partner
      // portal and must be cleared before entering another one.
      if (p !== segment) w.addEffect("laserfx", p, 10, 0, 0, segment);
      p = segment = exit;
      heading = dir;
      insideGate = true;
      continue;
    }
    for (let i = victims.length - 1; i >= 0; i--) {
      if (rectContains(victims[i].boundingBox, p)) {
        victims[i].hit(40);
        victims.splice(i, 1);
      }
    }
    const normal = {x: -dir.y, y: dir.x};
    const offset = mul(normal, FIELD_CELL);
    const left = index(add(p, offset)), right = index(sub(p, offset));
    const bend = clamp(step * (left - right) / (FIELD_CELL * (left + right)), -0.06, 0.06);
    dir = vec2Normalized(add(dir, mul(normal, bend)));
    if (d % 8 === 0) {
      field.wake(p, dir, -1.5);
      field.heat(p, 8, 12);
    }
    // Straight sections need only one sprite, bends use short chords.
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

// Estimate the steam available to a pulse with a radial kernel. The water
// layer is only four cells deep, so a shallow pool can fully charge a cast.
function steamYield(field: Field, target: Vec2): number {
  let mass = 0, weight = 0;
  for (let y = -40; y <= 40; y += FIELD_CELL)
    for (let x = -40; x <= 40; x += FIELD_CELL) {
      const k = 1 - (x*x + y*y) / 1600;
      if (k <= 0)
        continue;
      const p = {x: target.x + x, y: target.y + y};
      const available = clamp(1 + field.temperatureAt(p) * 0.004, 0.4, 1.4);
      mass += k * field.moistureAt(p) * available;
      weight += k;
    }
  return clamp(2.6 * mass / weight, 0, 1);
}

// Sample the whole conductive corridor between two bodies. Include the
// ground under their feet so standing in a shallow pool matters.
function arcResistance(field: Field, from: Vec2, to: Vec2): number {
  const distance = vec2Dist(from, to);
  if (distance > 360)
    return Infinity;
  const count = Math.max(1, Math.ceil(distance / 16));
  const step = mul(sub(to, from), 1 / count);
  let charge = 0;
  for (let i = 0; i <= count; i++) {
    const p = add(from, mul(step, i));
    for (const dy of [0, 16, 32, 40])
      charge += field.moistureAt({x: p.x, y: p.y});
  }
  const conductivity = clamp(charge / (count + 1), 0, 1);
  return distance / (1 + conductivity);
}

// Fields are the shared state. These actions change the medium sampled by
// later spells and by other actors, even after the short rune flash is gone.
type School = SpellDef["school"];
function action(id: string, school: School, rarity: Rarity, mana: number,
                en: string, ru: string, hint: string, tip: string,
                cast: SpellDef["cast"], friendlyFire = false): SpellDef {
  return {id, school, rarity, mana, name: {en, ru}, desc: {en: hint, ru: tip}, cast, friendlyFire};
}

function operator(id: string, rarity: Rarity, mana: number, en: string, ru: string, hint: string, tip: string) {
  return action(id, "meta", rarity, mana, en, ru, hint, tip, () => {});
}

function bolt(kind: "blink" | "drill"): SpellDef["cast"] {
  return (w, caster, target) => {
    const from = caster.center();
    const distance = vec2Dist(from, target);
    const steps = Math.max(1, Math.ceil(distance / 13));
    const drilling = kind === "drill";
    w.spawnProjectile({
      kind, pos: from, vel: mul(sub(target, from), 1 / steps), damage: drilling ? 24 : 0,
      ttl: drilling ? 32 : Math.min(steps, 52), radius: drilling ? 25 : 0, ownerIsPlayer: caster.isPlayer, heat: 0,
    });
  };
}

const FIELD_SPELLS = [
  action("laplace", "heat", "uncommon", 16, "Laplacian", "Лапласиан",
    "Smooth sharp temperature peaks and troughs. Their curvature deals up to 48 damage.",
    "Сглаживает пики и впадины температуры. Чем выше кривизна, тем сильнее урон, до 48.",
    (w, _, p) => {
      // Five-point finite difference, with the grid spacing folded into the damage scale.
      const t = (x: number, y: number) => w.field.temperatureAt(add(p, {x,y}));
      const mean = (t(48,0) + t(-48,0) + t(0,48) + t(0,-48)) / 4;
      const delta = mean - t(0,0);
      w.field.sculpt(p, 64, "heat", mean, "set");
      w.damageInRadius(p, 64, 6 + Math.min(42, Math.round(Math.abs(delta) / 2)), false, 0);
      w.rune("laplace", p, 64);
    }),
  action("curl", "kinetic", "rare", 18, "Rotor", "Ротор",
    "Harvest a vortex. Clockwise wind becomes heat, counterclockwise becomes frost. Deals up to 50 damage.",
    "Превращает вихрь по часовой стрелке в жар, а против — в мороз. Наносит до 50 урона.",
    (w, _, p) => {
      const wind = (x: number, y: number) => w.field.velocityAt(add(p, {x,y}));
      const spin = wind(24,0).y - wind(-24,0).y - wind(0,24).x + wind(0,-24).x;
      w.field.sculpt(p, 76, "windX", 0, "set");
      w.field.sculpt(p, 76, "windY", 0, "set");
      w.field.heat(p, 72, spin * 32);
      w.damageInRadius(p, 72, 6 + Math.min(44, Math.round(Math.abs(spin) * 9)), false, 2);
      w.rune("curl", p, 72);
    }),
  action("rotate", "kinetic", "uncommon", 12, "Quarter turn", "Четверть оборота",
    "Read wind and gravity at the cursor. Turn both clockwise by 90° in the zone.",
    "Считывает ветер и притяжение у курсора. Поворачивает оба вектора в зоне на 90° по часовой стрелке.",
    (w, _, p) => {
      const g = w.field.gravityAt(p), v = w.field.velocityAt(p);
      w.field.sculpt(p, 120, "gravityX", -g.y, "set");
      w.field.sculpt(p, 120, "gravityY", g.x, "set");
      w.field.sculpt(p, 120, "windX", -v.y, "set");
      w.field.sculpt(p, 120, "windY", v.x, "set");
      w.rune("rotate", p, 120);
    }),
  action("imprint", "kinetic", "epic", 26, "Terrain stencil", "Оттиск",
    "Copy the rock and empty space around your origin onto the cursor. Reverse to copy a distant formation home.",
    "Копирует камень и пустоты вокруг мага под курсор. С Взаимностью переносит далёкий рельеф к вам.",
    (w, caster, p) => {
      // Snapshot before painting so overlapping disks do not smear.
      const origin = caster.center();
      const cells: {pos: Vec2; bond: number}[] = [];
      for (let y = -52; y <= 52; y += FIELD_CELL)
        for (let x = -52; x <= 52; x += FIELD_CELL) {
          if (x*x + y*y > 52*52) continue;
          const source = add(origin, {x, y});
          if (source.x < 0 || source.y < 0 || source.x >= ARENA_W || source.y >= ARENA_H) continue;
          cells.push({pos: add(p, {x,y}), bond: w.field.cohesionAt(source)});
        }
      for (const cell of cells)
        w.field.sculpt(cell.pos, FIELD_CELL, "cohesion", cell.bond, "set");
      w.rune("imprint", p, 52);
    }),
  action("distill", "heat", "rare", 5, "Distillation", "Дистилляция",
    "Drain liquid water to recover up to 30 mana. Vapor yields nothing.",
    "Поглощает воду и восстанавливает до 30 маны. Пар не даёт маны.",
    (w, _, p) => {
      let water = 0;
      for (let y = -36; y <= 36; y += FIELD_CELL)
        for (let x = -36; x <= 36; x += FIELD_CELL)
          if (x*x + y*y <= 36*36) water += w.field.waterAt(add(p, {x,y}));
      w.field.sculpt(p, 72, "water", 0, "set");
      w.restoreMana(Math.min(30, Math.floor(water / 4)));
      w.rune("distill", p, 72);
    }),
  action("blink", "emitter", "common", 14, "Blink bolt", "Шаг сквозь свет",
    "Ride the bolt to its last safe point. Aim close to stop early.",
    "Переносит в последнюю свободную точку полёта. Дальность задаёт прицел.", bolt("blink")),
  action("drill", "emitter", "uncommon", 22, "Tunnel lance", "Бур",
    "Drill a passage through stone. The lance shatters on a foe for 24 damage.",
    "Сверлит ход в камне. При встрече с врагом раскалывается на 24 урона.", bolt("drill")),
  action("mend", "heat", "uncommon", 36, "Mending pool", "Живая вода",
    "Stand near the cast to heal 8 HP. Water adds up to 16 HP.",
    "Встаньте рядом с целью, чтобы вернуть 8 ОЗ. Вода даёт ещё до 16 ОЗ.",
    (w, _, p) => {
      const wet = steamYield(w.field, p);
      w.heal(p, 72, 8 + Math.round(16 * wet));
      w.field.sculpt(p, 72, "heat", 0, "set");
      w.rune("mend", p, 72);
    }),
  action("bridge", "kinetic", "common", 12, "Stone span", "Каменный мост",
    "Bind the air into a horizontal ledge under the cursor.",
    "Уплотняет воздух в горизонтальную опору под курсором.",
    (w, _, p) => {
      for (let x = -76; x <= 76; x += 8)
        w.field.sculpt(add(p, {x, y: 8}), 18, "cohesion", 1, "set");
      w.rune("bridge", p, 75);
    }),
  action("bulwark", "kinetic", "uncommon", 18, "Palisade", "Частокол",
    "Raise a stone wall to intercept shots and shelter from currents.",
    "Создаёт стену, за которой можно укрыться от снарядов и ветра.",
    (w, _, p) => {
      for (let y = -68; y <= 68; y += 8)
        w.field.sculpt(add(p, {x: 0, y}), 21, "cohesion", 1, "set");
      w.rune("bulwark", p, 68);
    }),
  action("wormhole", "kinetic", "rare", 32, "Wormhole", "Кротовая нора",
    "Link your origin and the cursor. Bodies, shots, heat, pressure, wind and fluids cross both ways.",
    "Соединяет точку каста с курсором. В обе стороны проходят тела, снаряды, тепло, давление, ветер, вода и пар.",
    (w, caster, p) => w.field.link(caster.center(), p)),
  action("antigravity", "kinetic", "uncommon", 20, "Upside down", "Антигравитация",
    "Reverse both axes of gravity. Cast again at the center to turn them back.",
    "Меняет знак обеих компонент гравитации. Повторный каст в центре вернёт их обратно.",
    (w, _, p) => {
      w.field.sculpt(p, 162, "gravityY", -1, "scale");
      w.field.sculpt(p, 162, "gravityX", -1, "scale");
      w.rune("antigravity", p, 162);
    }),
  action("weight", "kinetic", "common", 16, "Crushing weight", "Гравитационный пресс",
    "Drive foes down and strengthen gravity. Deals up to 32 damage in high gravity.",
    "Давит врагов вниз и усиливает притяжение. В сильном поле наносит до 32 урона.",
    (w, _, p) => {
      const g = w.field.gravityAt(p);
      w.damageInRadius(p, 88, 8 + Math.min(24, Math.round(7 * Math.hypot(g.x, g.y))), false, 0);
      w.field.sculpt(p, 122, "gravityY", 1.7);
      w.rune("weight", p, 122);
    }),
  action("zero_g", "kinetic", "rare", 20, "Free fall", "Невесомость",
    "Cancel gravity around the caster and send out a repelling pressure front.",
    "Обнуляет гравитацию вокруг мага и отталкивает врагов фронтом давления.",
    (w, caster) => {
      const p = caster.center();
      w.field.sculpt(p, 182, "gravityX", 0, "set");
      w.field.sculpt(p, 182, "gravityY", 0, "set");
      w.field.blast(p, 100, 2, 0.3);
      w.damageInRadius(p, 110, 10, false, 7);
      w.rune("zero_g", p, 182);
    }),
  action("sideways", "kinetic", "common", 12, "Tilt axis", "Наклон оси",
    "Turn gravity sideways toward your aim. Bends falling shots.",
    "Направляет гравитацию вбок по прицелу. Искривляет траектории снарядов.",
    (w, caster, p) => {
      w.field.sculpt(p, 140, "gravityX", caster.mirrored ? -1.6 : 1.6, "set");
      w.field.sculpt(p, 140, "gravityY", 0, "set");
      w.rune("sideways", p, 140);
    }),
  action("stretch", "kinetic", "uncommon", 20, "Long mile", "Длинная миля",
    "Slow movement and shots to 30% at the center. Shots curve inward at the rim.",
    "В центре линзы тела и снаряды движутся с 30% скорости. На краю снаряды загибаются внутрь.",
    (w, _, p) => {
      w.field.sculpt(p, 172, "metric", 0.3, "set");
      w.rune("stretch", p, 172);
    }),
  action("fold", "kinetic", "uncommon", 16, "Fold space", "Складка",
    "Double movement and shot speed along your aim. The edges bend shots outward.",
    "Удваивает скорость тел и снарядов вдоль прицела. Края полосы отклоняют снаряды наружу.",
    (w, caster, p) => {
      const origin = caster.center(), axis = vec2Normalized(sub(p, origin));
      for (let d = 0; d <= 300; d += 40)
        w.field.sculpt(add(origin, mul(axis, d)), 56, "metric", 2, "set");
      w.rune("fold", origin, 56);
    }),
  action("reciprocal", "kinetic", "rare", 18, "Reciprocal", "Обратная метрика",
    "Halve speed in normal space, or invert an existing warp. Stronger warps deal more damage.",
    "В обычном пространстве вдвое замедляет движение, в искажённом обращает масштаб скорости. Чем сильнее искажение, тем выше урон.",
    (w, _, p) => {
      const scale = w.field.metricAt(p);
      w.damageInRadius(p, 90, 8 + Math.min(32, Math.round(30 * Math.abs(Math.log(scale)))), false, 3);
      // Start a lens even in quiet air. Allow for small pressure ripples.
      const target = Math.abs(scale - 1) <= 0.1 ? 0.5 : 1 / scale;
      w.field.sculpt(p, 126, "metric", target, "set");
      w.rune("reciprocal", p, 126);
    }),
  action("flood", "heat", "common", 12, "Rain seed", "Ливень",
    "Condense water at the cursor. Freeze it, boil it or cast an arc through it.",
    "Собирает воду у курсора. Заморозьте её, вскипятите или пустите через неё дугу.",
    (w, _, p) => {
      w.field.sculpt(p, 60, "water", 1);
      w.rune("flood", p, 60);
    }),
  action("furnace", "heat", "uncommon", 16, "Heliostat", "Гелиостат",
    "Channel heat in a burning stripe. Boils water and melts ice. Avoid the stripe!",
    "Прожигает полосу, плавит лёд и кипятит воду. Не стойте в огне!",
    (w, _, p) => {
      for (let x = -88; x <= 88; x += 16)
        w.field.heat(add(p, {x, y: 0}), 26, 75);
      w.rune("furnace", p, 90);
    }, true),
  action("siphon", "heat", "rare", 24, "Heat sink", "Теплоотвод",
    "Drain the temperature gradient. Convert extreme heat or cold into up to 18 HP.",
    "Выравнивает температуру. Жар или мороз превращаются в здоровье, до 18 ОЗ.",
    (w, caster, p) => {
      const amount = Math.min(18, Math.floor(Math.abs(w.field.temperatureAt(p)) / 6));
      w.field.sculpt(p, 116, "heat", 0, "set");
      w.heal(caster.center(), 64, amount);
      w.rune("siphon", p, 116);
    }),
  action("gust", "kinetic", "common", 8, "Slipstream", "Попутный ветер",
    "Blow a gust along your aim. Carry heat, droplets and shots with it.",
    "Порыв ветра вдоль прицела увлекает тепло, капли и снаряды.",
    (w, caster, p) => {
      const v = vec2Normalized(sub(p, caster.center()));
      w.field.sculpt(p, 130, "windX", 3 * v.x);
      w.field.sculpt(p, 130, "windY", 3 * v.y);
      w.damageInRadius(p, 66, 7, false, 0);
      w.rune("gust", p, 130);
    }),
  action("shear", "kinetic", "uncommon", 12, "Wind shear", "Сдвиг ветра",
    "Spend the local wind for up to 44 damage. Aim at a vent or the edge of a vortex.",
    "Поглощает ветер и наносит до 44 урона. Цельтесь в поток или край вихря.",
    (w, _, p) => {
      const v = w.field.velocityAt(p);
      const power = Math.min(36, Math.round(12 * Math.hypot(v.x, v.y)));
      w.damageInRadius(p, 68, 8 + power, false, 0.2 * power);
      w.field.sculpt(p, 96, "windX", 0, "set");
      w.field.sculpt(p, 96, "windY", 0, "set");
      w.rune("shear", p, 68);
    }),
  action("equilibrium", "kinetic", "uncommon", 26, "Equilibrium", "Равновесие",
    "Restore normal gravity, metric, wind, pressure and temperature around the caster.",
    "Восстанавливает гравитацию и метрику. Гасит ветер, давление и температуру вокруг мага.",
    (w, caster) => {
      const p = caster.center();
      for (const key of ["gravityX", "gravityY", "metric", "heat", "pressure", "windX", "windY"] as const)
        w.field.sculpt(p, 140, key, key === "gravityY" || key === "metric" ? 1 : 0, "set");
      w.rune("equilibrium", p, 140);
    }),
  action("overpressure", "kinetic", "common", 15, "Pressure dome", "Купол давления",
    "Compress air until it blocks paths. The outgoing front deals 15 damage.",
    "Сжимает воздух до затвердевания. Фронт волны наносит 15 урона.",
    (w, _, p) => {
      w.field.sculpt(p, 84, "pressure", 1.15);
      w.damageInRadius(p, 84, 15, false, 5);
      w.rune("overpressure", p, 84);
    }),
  action("vacuum", "kinetic", "uncommon", 16, "Vacuum", "Вакуум",
    "Drop pressure to clear dense waves and pull foes in for 15 damage.",
    "Снижает давление, рассеивает плотные волны и стягивает врагов на 15 урона.",
    (w, _, p) => {
      w.field.sculpt(p, 118, "pressure", -0.8);
      w.field.blast(p, 118, -2.6, 0);
      w.damageInRadius(p, 118, 15, false, -7);
      w.rune("vacuum", p, 118);
    }),
  action("transduce", "heat", "rare", 20, "Transducer", "Преобразователь",
    "Swap pressure and heat. A hot spot becomes a shock, a vacuum becomes frost.",
    "Меняет местами давление и тепло. Жар превращается в удар, вакуум в мороз.",
    (w, _, p) => {
      const t = w.field.temperatureAt(p);
      const pressure = w.field.pressureAt(p);
      w.field.sculpt(p, 98, "pressure", t / 90, "set");
      w.field.sculpt(p, 98, "heat", pressure * 90, "set");
      w.damageInRadius(p, 80, Math.min(46, 8 + Math.abs(t / 4) + Math.abs(pressure * 16)), true, clamp(t / 12, -9, 9));
      w.rune("transduce", p, 98);
    }, true),
];

export const SPELLS: SpellDef[] = [
  {
    id: "compression_sphere",
    school: "kinetic",
    rarity: "common",
    mana: 10,
    friendlyFire: false,
    name: {ru: "Сфера сжатия", en: "Compression sphere"},
    desc: {
      ru: "Стягивает врагов к курсору и наносит 12 урона.",
      en: "Pull foes toward the cursor for 12 damage.",
    },
    cast: (w, _caster, target) => {
      w.field.blast(target, 60, -1.5, 0, 78);
      w.damageInRadius(target, 42, 12, false, -1.2);
      w.addEffect("implosion", target, 10, 60, 0);
    },
  },
  {
    id: "phase_discharge",
    school: "kinetic",
    rarity: "uncommon",
    mana: 14,
    friendlyFire: false,
    name: {ru: "Фазовый разряд", en: "Phase discharge"},
    desc: {
      ru: "Три импульса по 8 урона. Притягивает, отталкивает и снова притягивает.",
      en: "Three pulses for 8 each. Pull, push, then pull again.",
    },
    cast: (w, _caster, target) => {
      w.addEffect("pulse", {...target}, 36, 54, 3);
    },
  },
  {
    id: "vortex",
    school: "kinetic",
    rarity: "uncommon",
    mana: 16,
    friendlyFire: false,
    name: {ru: "Вихрь", en: "Vortex"},
    desc: {
      ru: "Вихрь на 1,5 с. Отклоняет снаряды и ранит врагов внутри.",
      en: "Spin the wind for 1.5s, deflecting shots and hurting foes inside.",
    },
    cast: (w, _caster, target) => {
      w.addEffect("vortex", {...target}, 75, 42, 1.8);
    },
  },
  {
    id: "shockwave",
    school: "kinetic",
    rarity: "rare",
    mana: 20,
    friendlyFire: false,
    name: {ru: "Ударная волна", en: "Shockwave"},
    desc: {
      ru: "Кольцо давления вокруг мага: 24 урона и сильный отброс.",
      en: "Pressure ring around the mage: 24 damage and heavy knockback.",
    },
    cast: (w, caster, _target) => {
      const p = caster.center();
      w.field.blast(p, 90, 2.5, 0.45, 120);
      w.damageInRadius(p, 102, 24, false, 10);
      w.addEffect("impact", p, 10, 102, 0);
    },
  },
  {
    id: "spark",
    school: "heat",
    rarity: "common",
    mana: 8,
    friendlyFire: true,
    name: {ru: "Искра", en: "Spark"},
    desc: {
      ru: "Переносит тепло. Мороз может превратить искру в ледяную иглу.",
      en: "Carry heat through the air. Extreme cold can turn a spark into an ice needle.",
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
        heat: 45,
      });
    },
  },
  {
    id: "ice_needle",
    school: "heat",
    rarity: "uncommon",
    mana: 12,
    friendlyFire: true,
    name: {ru: "Ледяная игла", en: "Ice needle"},
    desc: {
      ru: "Замораживает воду и замедляет врагов. Жар может превратить иглу в искру.",
      en: "Freeze water and chill foes. Extreme heat can turn an ice needle into a spark.",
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
        heat: -60,
      });
    },
  },
  {
    id: "heat_pump",
    school: "heat",
    rarity: "rare",
    mana: 18,
    friendlyFire: true,
    name: {ru: "Тепловой насос", en: "Heat pump"},
    desc: {
      ru: "2с качает тепло из зоны у курсора к магу: заморозка местности, жар вокруг вас.",
      en: "For 2s pumps heat from the cursor zone to you: freezes terrain, roasts around you.",
    },
    cast: (w, _caster, target) => {
      w.addEffect("pump", {...target}, 100, 60, 3);
    },
  },
  {
    id: "steam_blast",
    school: "heat",
    rarity: "epic",
    mana: 24,
    friendlyFire: true,
    name: {ru: "Паровой взрыв", en: "Steam blast"},
    desc: {
      ru: "Обжигает всех на 12–30 урона. Чем теплее и влажнее, тем мощнее взрыв.",
      en: "Scald everyone for 12–30 damage. Warm, wet ground yields a larger blast.",
    },
    cast: (w, _caster, target) => {
      const yieldFraction = steamYield(w.field, target);
      const radius = 40 + 50 * yieldFraction;
      const dmg = 12 + 18 * yieldFraction;
      w.field.heat(target, radius, 60 + 60 * yieldFraction);
      w.field.blast(target, radius, 1 + yieldFraction, 0.6 + 0.6 * yieldFraction);
      // FF: пар жжёт всех
      w.damageInRadius(target, radius, dmg, true, 1.5);
      w.addEffect("impact", target, 10, radius, 1);
    },
  },
  {
    id: "bullet",
    school: "emitter",
    rarity: "common",
    mana: 10,
    friendlyFire: false,
    name: {ru: "Пуля", en: "Bullet"},
    desc: {
      ru: "Быстрый выстрел на 18 урона. Оставляет воздушный след.",
      en: "A fast shot for 18 damage. Leaves a wind trail.",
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
        heat: 0,
      });
    },
  },
  {
    id: "laser",
    school: "emitter",
    rarity: "uncommon",
    mana: 30,
    friendlyFire: false,
    name: {ru: "Лазер", en: "Laser"},
    desc: {
      ru: "Луч на 40 урона гнётся в плотной среде и во льду. Нагревает воздух и камень.",
      en: "A 40-damage ray bends through dense air and ice. Heats the air and stone.",
    },
    cast: castLaser,
  },
  {
    id: "grenade",
    school: "emitter",
    rarity: "rare",
    mana: 20,
    friendlyFire: false,
    name: {ru: "Граната", en: "Grenade"},
    desc: {
      ru: "Летит по дуге, оставляя вихрь. Взрыв наносит 32 урона.",
      en: "Lob a grenade with a swirling wake. Explodes for 32 damage.",
    },
    cast: (w, caster, target) => {
      const from = caster.center();
      const dir = sub(target, from);
      // Solve the discrete arc through the cursor. World applies gravity
      // before movement, so n steps add g·n·(n + 1)/2 displacement.
      const distance = Math.hypot(dir.x, dir.y);
      const steps = clamp(Math.ceil(distance / 11), 8, 42);
      const speed = Math.min(1 / steps, 11 / (distance || 1));
      w.spawnProjectile({
        kind: "grenade",
        pos: from,
        vel: {x: dir.x * speed, y: dir.y * speed - GRENADE_GRAVITY * (steps + 1) / 2},
        ownerIsPlayer: caster.isPlayer,
        damage: 32,
        ttl: 75,
        radius: 48,
        heat: 0,
      });
    },
  },
  {
    id: "gravity_well", school: "kinetic", rarity: "rare", mana: 28, friendlyFire: true,
    name: {ru: "Сингулярность", en: "Gravity well"},
    desc: {
      ru: "Стягивает тела и снаряды на 1,6 с. Схлопывается на 32 урона. Заденет и вас!",
      en: "Draws in bodies and shots for 1.6s. Collapses for 32 damage, including you!",
    },
    cast: (w, _caster, target) => w.addEffect("well", target, 80, 146, 32),
  },
  {
    id: "chain_arc", school: "emitter", rarity: "rare", mana: 24, friendlyFire: false,
    name: {ru: "Цепная дуга", en: "Chain arc"},
    desc: {
      ru: "Бьёт до 4 целей на 18 урона. Дуга тянется по влажным путям.",
      en: "Strike up to 4 foes for 18 each. Arcs travel farther along damp paths.",
    },
    cast: (w, caster, target) => {
      const remaining = [...w.enemyViews()];
      let from = caster.center(), tip = target;
      for (let jump = 0; jump < 4; jump++) {
        let best = -1;
        let cost = jump === 0 ? 96 : 180;
        for (let i = 0; i < remaining.length; i++) {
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
    },
  },
  {
    id: "ward", school: "kinetic", rarity: "uncommon", mana: 16, friendlyFire: false,
    name: {ru: "Отражатель", en: "Deflector"},
    desc: {
      ru: "Сфера у курсора на 2,4 с. Отражает вражеские снаряды и отталкивает врагов.",
      en: "Place a 2.4s barrier at the cursor. Return enemy shots and push foes away.",
    },
    cast: (w, _caster, target) => w.addEffect("ward", target, 120, 88, 2),
  },
  {
    id: "excavate", school: "kinetic", rarity: "common", mana: 12, friendlyFire: false,
    name: {ru: "Разлом", en: "Fault line"},
    desc: {
      ru: "Пробивает платформы в точке курсора. Осколки наносят 16 урона.",
      en: "Break a hole through platforms at the cursor. Shrapnel deals 16 damage.",
    },
    cast: (w, _caster, target) => {
      const p = {
        x: clamp(target.x, 52, ARENA_W - 56),
        y: clamp(target.y, 52, ARENA_H - 80),
      };
      w.field.carve(p, 48);
      w.field.blast(p, 60, 2, 0.35);
      w.damageInRadius(p, 60, 16, false, 5);
      w.addEffect("impact", p, 10, 60, 0);
    },
  },
  {
    id: "frost", school: "heat", rarity: "common", mana: 14, friendlyFire: true,
    name: {ru: "Абсолютный ноль", en: "Cold snap"},
    desc: {
      ru: "Замораживает область у курсора. 10 урона и сильное замедление внутри.",
      en: "Freeze the area at the cursor. Deal 10 damage and slow everyone inside.",
    },
    cast: (w, _caster, target) => {
      w.field.heat(target, 92, -85);
      w.damageInRadius(target, 76, 10, true, 0);
      w.addEffect("impact", target, 10, 92, -1);
    },
  },
  {
    id: "inversion", school: "heat", rarity: "uncommon", mana: 16, friendlyFire: true,
    name: {ru: "Инверсия", en: "Inversion"},
    desc: {
      ru: "Меняет знак температуры и ветра. Чем жарче или холоднее в центре, тем сильнее взрыв.",
      en: "Reverse wind and temperature. Extreme heat or cold at the cursor fuels the blast.",
    },
    cast: (w, _caster, target) => {
      const temp = w.field.temperatureAt(target);
      // Reflect each sampled grid value through zero. Leave static terrain intact.
      const x0 = Math.floor(target.x / FIELD_CELL) * FIELD_CELL;
      const y0 = Math.floor(target.y / FIELD_CELL) * FIELD_CELL;
      for (let y = -80; y <= 80; y += FIELD_CELL)
        for (let x = -80; x <= 80; x += FIELD_CELL) {
          if (x * x + y * y > 6400)
            continue;
          const p = {x: x0 + x, y: y0 + y};
          w.field.wake(p, w.field.velocityAt(p), -2);
          w.field.heat(p, FIELD_CELL, -2 * w.field.temperatureAt(p));
        }
      w.damageInRadius(target, 80, 10 + Math.min(42, Math.round(Math.abs(temp) * 0.6)), true, 0);
      w.addEffect("impact", target, 10, 80, -temp);
    },
  },
  {
    id: "corona", school: "emitter", rarity: "epic", mana: 30, friendlyFire: false,
    name: {ru: "Корона", en: "Corona"},
    desc: {
      ru: "Кольцо из 12 игл по 14 урона разлетается от мага. Прицел задаёт первую иглу.",
      en: "Fire a ring of 12 darts for 14 each. The first flies toward the cursor.",
    },
    cast: (w, caster, target) => {
      const from = caster.center();
      const direction = Math.atan2(target.y - from.y, target.x - from.x);
      for (let i = 0; i < 12; i++) {
        const a = direction + Math.PI * i / 6;
        w.spawnProjectile({
          kind: "bullet", pos: from, vel: {x: Math.cos(a) * 11, y: Math.sin(a) * 11},
          ownerIsPlayer: caster.isPlayer, damage: 14, ttl: 55, radius: 0, heat: 0,
        });
      }
    },
  },
  {
    id: "mine", school: "emitter", rarity: "uncommon", mana: 18, friendlyFire: false,
    name: {ru: "Мина давления", en: "Pressure mine"},
    desc: {
      ru: "Ловушка у курсора. Взрыв на 34 урона при сближении врага или через 4 с.",
      en: "Lay a trap at the cursor. Detonates for 34 damage near a foe or after 4s.",
    },
    cast: (w, _caster, target) => w.addEffect("mine", target, 200, 42, 34),
  },
  ...FIELD_SPELLS,
  // Operators are compiled with the next action in previewCast. They never
  // consume a separate turn or call themselves.
  {
    id: "echo", school: "meta", rarity: "uncommon", mana: 12, friendlyFire: false,
    name: {ru: "Эхо", en: "Echo"},
    desc: {ru: "Повторяет следующее заклинание через 0,32 с.", en: "Repeat the next spell after 0.32s."},
    cast: () => {},
  },
  {
    id: "fork", school: "meta", rarity: "rare", mana: 22, friendlyFire: false,
    name: {ru: "Расщепление", en: "Trisect"},
    desc: {ru: "Копирует следующее заклинание под углами ±12°.", en: "Copy the next spell to both sides at ±12°."},
    cast: () => {},
  },
  {
    id: "focus", school: "meta", rarity: "common", mana: 4, friendlyFire: false,
    name: {ru: "Фокус", en: "Focus"},
    desc: {ru: "Смещает следующую цель к ближайшему к курсору врагу в радиусе 220.", en: "Snap the next target to the nearest foe within 220 px of the cursor."},
    cast: () => {},
  },
  {
    id: "relay", school: "meta", rarity: "uncommon", mana: 8, friendlyFire: false,
    name: {ru: "Ретранслятор", en: "Relay"},
    desc: {ru: "Следующий каст исходит из точки на 80 пикселей выше курсора.", en: "Cast the next spell from 80 px above the cursor."},
    cast: () => {},
  },
  {
    id: "mirror", school: "meta", rarity: "common", mana: 10, friendlyFire: false,
    name: {ru: "Симметрия", en: "Mirror"},
    desc: {ru: "Дублирует следующее заклинание по другую сторону мага.", en: "Duplicate the next spell on the opposite side of the caster."},
    cast: () => {},
  },
  operator("duet", "common", 8, "Superposition", "Суперпозиция",
    "Cast the next two actions together. Both spend mana.",
    "Выпускает сразу два следующих заклинания. Мана тратится на оба."),
  operator("trigger", "uncommon", 6, "Impact trigger", "Спуск",
    "Load action two into action one. Fires once on impact or expiry. Instant casts trigger at the cursor.",
    "Вкладывает второй каст в первый. Выпускает при ударе или затухании снаряда, для мгновенных — у курсора."),
  operator("repeat", "rare", 22, "Pulse train", "Очередь",
    "Cast three times, 0.18 s apart. Echo can double the volley.",
    "Три каста с интервалом 0,18 с. Эхо удваивает очередь."),
  operator("extend", "common", 8, "Long life", "Долголетие",
    "Double the lifetime of shots and timed zones.",
    "Удваивает время жизни снарядов и длительность зон."),
  operator("fuse", "common", 3, "Short fuse", "Короткий фитиль",
    "Reduce shot and zone lifetime to one third. Useful for mines and gravity wells.",
    "Сокращает время жизни снарядов и зон втрое. Полезно для мин и сингулярностей."),
  operator("seek", "uncommon", 9, "Pursuit", "Наведение",
    "Shots steer toward the nearest foe within 220 px.",
    "Снаряды доворачивают к ближайшему врагу в радиусе 220 пикселей."),
  operator("bounce", "uncommon", 6, "Reflection", "Рикошет",
    "Shots reflect off two solid surfaces before breaking.",
    "Снаряды дважды отскакивают от твёрдых поверхностей."),
  operator("detonate", "rare", 14, "Aftershock", "Афтершок",
    "Each shot releases a pressure burst on impact for 12 extra damage.",
    "При ударе каждый снаряд создаёт волну давления на 12 урона."),
  operator("quicken", "common", 4, "Impulse", "Ускорение",
    "Launch projectiles at 1.6 times normal speed.",
    "Повышает начальную скорость снарядов в 1,6 раза."),
  operator("wide", "uncommon", 10, "Dilation", "Расширение",
    "Widen timed zones and projectile blasts by 50%.",
    "Увеличивает радиус длительных зон и взрывов снарядов на 50%."),
  operator("self", "common", 2, "Identity", "Тождество",
    "Target the caster’s origin. Order with Relay changes the result.",
    "Переносит цель к точке каста. Порядок с ретранслятором важен."),
  operator("orbit", "rare", 18, "Quadrature", "Квадратура",
    "Cast in four directions around the origin at 90° intervals.",
    "Кастует в четырёх направлениях от источника с шагом в 90°."),
  operator("reverse", "common", 5, "Reciprocity", "Взаимность",
    "Exchange origin and destination. Shots fly back toward you.",
    "Меняет местами цель и источник. Снаряды летят обратно к вам."),
];

export function spellById(id: string): SpellDef | undefined {
  return SPELLS.find(s => s.id === id);
}

// shop generation weights
export const RARITY_WEIGHT: Record<Rarity, number> = {
  common: 0.5,
  uncommon: 0.3,
  rare: 0.15,
  epic: 0.05,
};

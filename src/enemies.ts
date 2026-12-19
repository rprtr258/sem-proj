import {Vec2, add, clamp, mul, rect, rectIntersects, sub, vec2Dist, vec2Normalized} from "./types.ts";
import {Body} from "./body.ts";
import {Field, ARENA_W, ARENA_H} from "./field.ts";
import {ProjectileSpec} from "./spells.ts";

export type ArchetypeId = "spearman" | "swarmer" | "crossbowman" | "flyer" | "golem" | "mage_operator";

export type ArchetypeDef = {
  id: ArchetypeId;
  name: {ru: string; en: string};
  color: string;
  hp: number;
  speed: number;
  body: Vec2;
  flying: boolean;
  damage: number;
  windup: number; // ticks of visible warning, with the target locked
  recovery: number; // retreat or reposition before the next approach
  attackRange: number;
  radius: number; // non-zero for area attacks
  gold: number;
  heatDamageMult: number;
};

export const ARCHETYPES: Record<ArchetypeId, ArchetypeDef> = {
  spearman: {
    id: "spearman", name: {ru: "Копейщик", en: "Spearman"}, color: "#d08050",
    hp: 30, speed: 3.2, body: {x: 24, y: 42}, flying: false, gold: 8, heatDamageMult: 1,
    damage: 10, windup: 24, recovery: 46, attackRange: 158, radius: 0,
  },
  swarmer: {
    id: "swarmer", name: {ru: "Роевик", en: "Swarmer"}, color: "#e0d060",
    hp: 10, speed: 5, body: {x: 15, y: 27}, flying: false, gold: 3, heatDamageMult: 1,
    damage: 4, windup: 15, recovery: 38, attackRange: 116, radius: 0,
  },
  crossbowman: {
    id: "crossbowman", name: {ru: "Арбалетчик", en: "Crossbowman"}, color: "#70a0e0",
    hp: 25, speed: 3, body: {x: 24, y: 42}, flying: false, gold: 10, heatDamageMult: 1,
    damage: 8, windup: 25, recovery: 65, attackRange: 510, radius: 0,
  },
  flyer: {
    id: "flyer", name: {ru: "Летун", en: "Flyer"}, color: "#80e0d0",
    hp: 15, speed: 4.5, body: {x: 21, y: 21}, flying: true, gold: 6, heatDamageMult: 1,
    damage: 8, windup: 22, recovery: 52, attackRange: 260, radius: 0,
  },
  golem: {
    id: "golem", name: {ru: "Голем", en: "Golem"}, color: "#909098",
    hp: 90, speed: 1.6, body: {x: 36, y: 54}, flying: false, gold: 25, heatDamageMult: 2,
    damage: 20, windup: 42, recovery: 62, attackRange: 272, radius: 106,
  },
  mage_operator: {
    id: "mage_operator", name: {ru: "Маг-оператор", en: "Mage operator"}, color: "#c070e0",
    hp: 22, speed: 2.8, body: {x: 24, y: 42}, flying: false, gold: 12, heatDamageMult: 1,
    damage: 6, windup: 36, recovery: 80, attackRange: 452, radius: 76,
  },
};

export type Enemy = {
  archetype: ArchetypeId;
  hp: number;
  body: Body;
  state: "idle" | "windup" | "lunge" | "recover";
  stateTicks: number;
  target: Vec2;
  dash: Vec2;
  age: number;
  phase: number;
  flank: number;
  route: Vec2[]; // reversed, final firing position first
  replanAt: number;
  lastAttack?: Vec2;
  lastAttackAt: number;
  dodgeAt: number;
};

export function hpScale(round: number): number {
  return 1 + 0.15 * (round - 1);
}
export function dmgScale(round: number): number {
  return 1 + 0.10 * (round - 1);
}

export function makeEnemy(archetype: ArchetypeId, round: number, pos: Vec2): Enemy {
  const def = ARCHETYPES[archetype];
  const hp = Math.round(def.hp * hpScale(round));
  const body = new Body(pos, def.body, hp, def.flying);
  body.walkSpeed = def.speed;
  const phase = Math.floor(Math.abs(pos.x * 13 + pos.y * 7)) % 180;
  return {
    archetype, hp, body, age: 0, phase, flank: phase % 2 ? 1 : -1,
    state: "idle", stateTicks: 0, target: body.center(), dash: {x: 0, y: 0},
    route: [], replanAt: 0, lastAttackAt: 0, dodgeAt: -125,
  };
}

export type EnemyCtx = {
  field: Field;
  player: Body;
  enemies: Enemy[];
  projectiles: readonly ProjectileSpec[];
  round: number;
  shoot(spec: ProjectileSpec): void;
  hit(damage: number): void;
};

function walk(b: Body, dx: number): void {
  b.goingLeft = dx < -1;
  b.goingRight = dx > 1;
}

// Navigation samples the actual density field, including freshly cut shafts
// and ice. Share the search buffers. The graph itself is rebuilt for the size
// and location of this actor rather than caching stale platform geometry.
const STEP = 16;
const COLS = Math.ceil(ARENA_W / STEP);
const ROWS = Math.ceil(ARENA_H / STEP);
const queue = new Int32Array(COLS * ROWS);
const parent = new Int32Array(queue.length);
const steps = new Int32Array(queue.length);
const directions = [1, -1, -COLS, COLS];

function plan(ctx: EnemyCtx, e: Enemy, def: ArchetypeDef): void {
  const b = e.body.boundingBox;
  const p = ctx.player.center();
  const pos = e.body.center();
  const archer = e.archetype === "crossbowman";
  const mage = e.archetype === "mage_operator";
  const melee = !archer && !mage;
  const preferred = mage ? 342 : archer ? 362 : def.attackRange - 30;
  const allies = ctx.enemies.filter(a => a !== e && a.archetype === e.archetype && !a.body.dead);
  // Reserve the destination, not just the current space occupied by a friend.
  const stations = allies.map(a => a.route[0] ?? a.body.center());
  const flank = e.archetype === "swarmer" && allies.length && ctx.enemies.indexOf(e) % 2;
  const start = Math.max(0, Math.floor(b.y / STEP)) * COLS + Math.floor(b.x / STEP);
  const x0 = b.x % STEP, y0 = b.y % STEP;
  const center = (i: number) => ({
    x: x0 + (i % COLS) * STEP + b.w / 2,
    y: y0 + Math.floor(i / COLS) * STEP + b.h / 2,
  });
  // Staying on a good perch is cheap. After shooting, favor a different
  // sightline. The mage can cast through walls, so it actually *seeks* cover.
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
    const cost = steps[i] * STEP * (melee ? .2 : .32);
    if (cost > score + 50) break;
    for (const dir of directions) {
      const j = i + dir;
      if (j < 0 || j >= parent.length || parent[j] !== -1) continue;
      if (dir === -1 && i % COLS === 0 || dir === 1 && j % COLS === 0) continue;
      const next = center(j);
      const nx = next.x - b.w / 2, ny = next.y - b.h / 2;
      if (nx < 0 || ny < 0 || nx + b.w >= ARENA_W || ny + b.h >= ARENA_H ||
          ctx.field.isSolidRect(rect({x: nx, y: ny}, b.w, b.h))) {
        parent[j] = -2;
        continue;
      }
      parent[j] = i;
      steps[j] = steps[i] + 1;
      queue[tail++] = j;
    }
    const feet = y + b.h;
    if (!ctx.field.isSolidRect(rect({x: here.x - 3, y: feet + 1}, 6, STEP - 1))) continue;
    // The node can be a step above the floor. Evaluate LOS after landing,
    // otherwise a narrow lip can permanently hide the player from an archer.
    while (here.y - y < b.h / 2 + STEP &&
           !ctx.field.isSolidRect(rect({x, y: here.y + b.h / 2 + 1}, b.w, 0))) here.y++;
    const dx = here.x - p.x, dy = here.y - p.y;
    const range = Math.hypot(dx, dy);
    let value = cost + Math.abs(range - preferred);
    if (melee) {
      value += 3 * Math.abs(dy);
      if (flank && dx * (pos.x - p.x) > 0) value += 130;
    } else {
      if (range < 195) value += 300;
      // Favor an elevated firing lane, but don't abandon a whole floor for it.
      value += Math.min(120, Math.abs(dy + 90) * .52);
      if (e.lastAttack && vec2Dist(here, e.lastAttack) < 96) value += 165;
    }
    if (range > def.attackRange) value += 150;
    if (value >= score) continue;
    const t = ctx.field.temperatureAt(here);
    value += Math.max(0, Math.abs(t) - 9) * 5;
    for (const a of stations) {
      value += Math.max(0, (melee ? 68 : 170) - vec2Dist(here, a)) * 1.7;
      if (!melee && (a.x - p.x) * dx > 0) value += 120;
    }
    if (value >= score) continue;
    const exposed = canSee(ctx.field, here, p);
    if (exposed === mage) value += mage ? 110 : 660;
    if (value < score) { score = value; best = i; }
  }
  e.route = [];
  for (let i = best; i !== start; i = parent[i]) e.route.push(center(i));
  e.replanAt = e.age + 28 + e.phase % 11;
}

function advance(ctx: EnemyCtx, e: Enemy, def: ArchetypeDef, to: Vec2): void {
  const b = e.body;
  if (b.onGround && b.flyEnergy < 28) return;
  if (e.age >= e.replanAt) plan(ctx, e, def);
  const p = b.center();
  // Skip to the farthest visible waypoint in a short lookahead. Cuts
  // corners through open air but waits until shoulders have cleared a ledge.
  const box = b.boundingBox;
  const limit = Math.max(0, e.route.length - 9);
  for (let i = limit; i < e.route.length; i++) {
    const d = sub(e.route[i], p);
    if (i < e.route.length - 1 && ctx.field.isSolidRect({
      x: box.x + Math.min(0, d.x), y: box.y + Math.min(0, d.y),
      w: box.w + Math.abs(d.x), h: box.h + Math.abs(d.y),
    })) continue;
    e.route.length = i + 1;
    if (Math.abs(d.x) < b.walkSpeed && Math.abs(d.y) < STEP) {
      e.route.pop();
      i = Math.max(-1, e.route.length - 3);
      continue;
    }
    if (Math.abs(d.x) > b.walkSpeed * .55) walk(b, d.x);
    b.jumpHeld = d.y < -9;
    return;
  }
  // A perch just outside reach or hidden by a lip needs one more step.
  const range = Math.hypot(to.x, to.y);
  if (b.onGround && range < Math.min(140, def.attackRange * .52))
    walk(b, -(Math.sign(to.x) || e.flank) * 10);
  else if (b.onGround && (range > def.attackRange || !def.radius && !canSee(ctx.field, p, ctx.player.center())))
    walk(b, to.x);
}

function canSee(field: Field, from: Vec2, to: Vec2): boolean {
  const dir = vec2Normalized(sub(to, from));
  const distance = vec2Dist(to, from);
  for (let i = 4; i < distance; i += 4)
    if (field.isSolid(add(from, mul(dir, i))))
      return false;
  return true;
}

// Estimate a shot's closest approach at its current velocity. A feint
// spends the dodge too. Once committed, even agile enemies can't cancel.
function dodge(ctx: EnemyCtx, e: Enemy): boolean {
  if (ctx.round < 2 || (e.archetype !== "swarmer" && e.archetype !== "crossbowman"))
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
    if (!ctx.field.isSolidRect({...b, y: b.y - 72, h: 72})) {
      e.dodgeAt = e.age;
      return true;
    }
  }
  return false;
}

function prepare(ctx: EnemyCtx, e: Enemy, def: ArchetypeDef, to: Vec2): void {
  const b = e.body;
  // Back out into the arena when a hit pins both actors against a wall.
  const face = Math.sign(to.x) || (b.center().x < ARENA_W / 2 ? -1 : 1);
  b.mirrored = face < 0;
  if (dodge(ctx, e)) {
    b.jumpHeld = true;
    return;
  }
  const range = Math.hypot(to.x, to.y);
  const runner = e.archetype === "spearman" || e.archetype === "swarmer";
  const ranged = e.archetype === "crossbowman" || e.archetype === "mage_operator";
  // Stagger the start of attacks. A second attacker can commit during the
  // first one's windup, but an entire pack won't dive in the same frame.
  const ready = e.age >= 24 + e.phase % 34 && !ctx.enemies.some(other =>
    other.state === "windup" && ARCHETYPES[other.archetype].windup - other.stateTicks < 10);
  // A crossbowman must finish the jump and find a perch before drawing.
  // Otherwise the shot can be buried in a wall by the end of the windup.
  const visible = def.radius > 0 || def.flying || (b.onGround && canSee(ctx.field, b.center(), ctx.player.center()));
  const aligned = !runner || Math.abs(to.y) < (b.boundingBox.h + ctx.player.boundingBox.h) * .45;
  const inReach = range <= def.attackRange;
  const sameSide = runner && ctx.enemies.some(a => a !== e &&
    (a.state === "windup" || a.state === "lunge") &&
    (a.archetype === "spearman" || a.archetype === "swarmer") &&
    (ctx.player.center().x - a.body.center().x) * to.x > 0);
  // Try to make space even when a player rushes us. A fighter cornered
  // against rock eventually risks a point-blank strike.
  const minRange = ranged ? 165 : def.flying ? 110 : runner ? 46 : 0;
  const enoughSpace = range >= minRange || e.age - e.lastAttackAt > 180;
  if (e.state === "idle" && ready && inReach && visible && aligned && enoughSpace && !sameSide) {
    b.flyVelocity = {x: 0, y: 0};
    e.state = "windup";
    e.stateTicks = def.windup;
    e.route = [];
    e.lastAttack = b.center();
    e.lastAttackAt = e.age;
    e.target = ctx.player.center();
    if (runner) {
      const speed = e.archetype === "spearman" ? 12 : 10;
      e.dash = {x: face * speed, y: 0};
      e.target = add(b.center(), mul(e.dash, 14));
    } else if (def.flying) {
      const dir = range > 0 ? vec2Normalized(to) : {x: face, y: 0};
      e.dash = mul(dir, 13);
      e.target = add(b.center(), mul(e.dash, 21));
    } else if (e.archetype === "crossbowman") {
      // Lead a running target, but never adjust after the warning appears.
      e.target.x += (Number(ctx.player.goingRight) - Number(ctx.player.goingLeft)) * 56;
    }
    return;
  }

  if (e.archetype === "swarmer" && e.state === "recover" && e.stateTicks > 22) {
    // Carry a pounce through the target so the next run comes from behind.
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
    // Siege from behind the melee line. Bore through obstructions only
    // while moving into slam range, leaving cover intact while holding.
    const box = b.boundingBox;
    if (Math.abs(to.x) > 235 || range > def.attackRange && Math.abs(to.x) > 160) {
      walk(b, to.x);
      const x = b.center().x + face * (box.w / 2 + 5);
      if (ctx.field.isSolidRect(rect({x, y: box.y}, 4, box.h)))
        for (let y = box.y; y <= box.y + box.h; y += 16)
          ctx.field.carve({x, y}, 16);
    } else if (Math.abs(to.x) < 150) walk(b, -face * 10);
    // Bore vertically to follow the player out of a chamber. Never target
    // an operator a whole floor away through an arbitrary depth of rock.
    if (range > def.attackRange && Math.abs(to.y) > 128) {
      b.jumpHeld = to.y < 0;
      const y = b.jumpHeld ? box.y - 6 : box.y + box.h + 6;
      if (ctx.field.isSolidRect(rect({x: box.x, y}, box.w, 4)))
        for (let x = box.x; x <= box.x + box.w; x += 12)
          ctx.field.carve({x, y}, 16);
    }
  } else if (runner && aligned && visible && range <= def.attackRange &&
             (e.state === "recover" || sameSide || range < 74)) {
    if (range < def.attackRange - 18) walk(b, -face * 10);
  } else {
    advance(ctx, e, def, to);
  }
}

function recover(e: Enemy, def: ArchetypeDef): void {
  e.state = "recover";
  e.stateTicks = def.recovery;
  e.flank *= -1;
  e.replanAt = e.age;
}

function release(ctx: EnemyCtx, e: Enemy, def: ArchetypeDef, damage: number): void {
  const from = e.body.center();
  if (e.archetype === "crossbowman") {
    const dir = vec2Normalized(sub(e.target, from));
    ctx.shoot({kind: "bolt", pos: from, vel: mul(dir, 10), ownerIsPlayer: false,
      damage, ttl: 75, radius: 0, heat: 0});
  } else if (def.radius > 0) {
    const slam = e.archetype === "golem";
    ctx.field.blast(e.target, def.radius, slam ? 2.5 : 1.3, 0.45);
    if (slam) {
      const x = clamp(e.target.x, 64, ARENA_W - 65);
      const y = clamp(e.target.y, 64, ARENA_H - 89);
      ctx.field.carve({x, y}, 60);
    } else {
      ctx.field.heat(e.target, def.radius, 100);
    }
    if (vec2Dist(ctx.player.center(), e.target) <= def.radius) {
      ctx.hit(damage);
      ctx.player.applyKnockback({x: Math.sign(e.target.x - from.x) * (slam ? 10 : 4), y: slam ? -13 : -4});
    }
  } else {
    e.state = "lunge";
    e.stateTicks = def.flying ? 21 : 14;
    return;
  }
  recover(e, def);
}

function separate(ctx: EnemyCtx, e: Enemy): void {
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

export function updateEnemy(ctx: EnemyCtx, e: Enemy): void {
  if (e.body.dead)
    return;
  const def = ARCHETYPES[e.archetype];
  const b = e.body;
  const damage = Math.round(def.damage * dmgScale(ctx.round));
  const to = sub(ctx.player.center(), b.center());
  b.walkSpeed = def.speed;
  b.goingLeft = b.goingRight = b.jumpHeld = false;
  b.flyVelocity = {x: 0, y: 0};
  e.age++;
  if (e.state === "windup" && --e.stateTicks <= 0)
    release(ctx, e, def, damage);
  if (e.state === "lunge") {
    if (def.flying) {
      b.flyVelocity = {...e.dash};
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
  // Only an active charge can hit. A miss costs the entire recovery window.
  if (e.state === "lunge") {
    const hit = rectIntersects(b.boundingBox, ctx.player.boundingBox);
    if (hit) {
      ctx.hit(damage);
      ctx.player.applyKnockback({x: e.dash.x * 0.65, y: -5});
    }
    if (hit || --e.stateTicks <= 0)
      recover(e, def);
  }
}

// Reinforcements sample the current level, even if the player has descended
// into the lower cavern or destroyed the original spawn platforms.
export function spawnPosition(field: Field, player: Body, enemies: Enemy[],
    archetype: ArchetypeId, point: number, index: number, random: number): Vec2 {
  const {body: size, flying} = ARCHETYPES[archetype];
  const p = player.center();
  const ranged = archetype === "crossbowman" || archetype === "mage_operator";
  const preferred = (point === 0 || index % 2 ? -1 : 1);
  const targetX = (ranged ? 382 : 330) + 52 * random;
  const targetY = flying ? -155 : ranged ? -94 : 0;
  let best = Infinity;
  let result = {x: clamp(p.x + preferred * targetX, 4, ARENA_W - size.x - 4),
    y: clamp(p.y + targetY, 4, ARENA_H - size.y - 28)};
  for (const side of [preferred, -preferred]) {
    for (let d = 176; d <= 560; d += 32) {
      const x = Math.round(p.x + side * d - size.x / 2);
      if (x < 4 || x + size.x >= ARENA_W - 4) continue;
      const ymin = Math.max(4, Math.floor(p.y) - 320);
      const ymax = Math.min(ARENA_H - size.y - 25, p.y + 250);
      for (let y = ymin; y <= ymax; y += 16) {
        const pos = {x, y};
        const box = rect(pos, size.x, size.y);
        if (field.isSolidRect(box)) continue;
        const dy = y + size.y / 2 - p.y;
        const distance = Math.hypot(d, dy);
        let score = Math.abs(d - targetX) + Math.abs(dy - targetY) + (side === preferred ? 0 : 125);
        if (distance < 250) score += 380;
        if (!flying && !field.isSolidRect({x, y: y + size.y + 1, w: size.x, h: 15})) score += 260;
        if (score >= best) continue;
        const center = add(pos, mul(size, .5));
        score += Math.abs(field.temperatureAt(center)) * 4;
        for (const e of enemies)
          score += Math.max(0, 94 - vec2Dist(center, e.body.center())) * 4;
        if (score < best) { best = score; result = pos; }
      }
    }
  }
  return result;
}

export type WavePack = {
  delayTicks: number;
  spawn: {archetype: ArchetypeId; count: number; point: number}[];
};

export const WAVES: WavePack[][] = [
  [
    {delayTicks: 0, spawn: [
      {archetype: "spearman", count: 1, point: 1},
      {archetype: "crossbowman", count: 1, point: 2},
    ]},
    {delayTicks: 180, spawn: [
      {archetype: "spearman", count: 1, point: 0},
      {archetype: "swarmer", count: 2, point: 1},
    ]},
  ],
  [
    {delayTicks: 0, spawn: [
      {archetype: "swarmer", count: 4, point: 1},
      {archetype: "flyer", count: 1, point: 3},
    ]},
    {delayTicks: 200, spawn: [
      {archetype: "spearman", count: 2, point: 0},
      {archetype: "crossbowman", count: 1, point: 2},
    ]},
  ],
  [
    {delayTicks: 0, spawn: [
      {archetype: "crossbowman", count: 2, point: 2},
      {archetype: "spearman", count: 2, point: 1},
    ]},
    {delayTicks: 165, spawn: [{archetype: "swarmer", count: 4, point: 0}]},
    {delayTicks: 330, spawn: [{archetype: "mage_operator", count: 1, point: 2}]},
  ],
  [
    {delayTicks: 0, spawn: [
      {archetype: "flyer", count: 3, point: 3},
      {archetype: "mage_operator", count: 1, point: 2},
    ]},
    {delayTicks: 180, spawn: [
      {archetype: "crossbowman", count: 2, point: 2},
      {archetype: "spearman", count: 2, point: 0},
    ]},
    {delayTicks: 360, spawn: [{archetype: "flyer", count: 2, point: 3}]},
  ],
  [
    {delayTicks: 0, spawn: [
      {archetype: "golem", count: 1, point: 1},
      {archetype: "crossbowman", count: 2, point: 2},
    ]},
    {delayTicks: 180, spawn: [
      {archetype: "mage_operator", count: 2, point: 2},
      {archetype: "swarmer", count: 3, point: 0},
    ]},
    {delayTicks: 390, spawn: [
      {archetype: "golem", count: 1, point: 0},
      {archetype: "flyer", count: 2, point: 3},
      {archetype: "spearman", count: 1, point: 1},
    ]},
  ],
];

import {vec2Dist, vec2Normalized, Vec2, add, mul, sub, rect, rectIntersects, clamp} from "./types.ts";
import {Field, ARENA_W, ARENA_H, FIELD_CELL} from "./field.ts";
import {Body} from "./body.ts";
import {RunState, Payload} from "./wand.ts";
import {spellById, GRENADE_GRAVITY, EffectKind, SpellWorld, Caster, ProjectileSpec} from "./spells.ts";
import {
  ARCHETYPES, Enemy, WavePack,
  WAVES, spawnPosition, makeEnemy, updateEnemy,
} from "./enemies.ts";

export type Outcome =
  | {won: true; stars: number; goldEarned: number; hpLost: boolean; died: boolean}
  | {won: false};

export type Projectile = ProjectileSpec & {
  ttlLeft: number;
  size?: number;
  bounces?: number;
  seeking?: boolean;
  explosive?: boolean;
  onImpact?: (p: Vec2, velocity: Vec2) => void;
  portalCooldown?: number;
  landing?: Vec2;
};

export type Effect = {
  kind: EffectKind;
  rune?: string;
  fire?: () => void; // delayed spell snapshot
  pos: Vec2;
  ttl: number;
  radius: number;
  power: number;
  from?: Vec2; // laser beam start
};

// FF heat thresholds (GDD §7.1: средовое T бьёт мага так же, как врагов)
const HEAT_DMG_THRESHOLD = 20;
const COLD_DMG_THRESHOLD = -10;
const HEAT_DPS = 0.02; // per tick per degree above threshold
const COLD_DPS = 0.015;

const PLAYER_SPAWN: Vec2 = {x: 100, y: 353};

export class World implements SpellWorld {
  field: Field;
  run: RunState;
  round: number;
  player: Body;
  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  effects: Effect[] = [];
  outcome: Outcome | null = null;
  mouse: Vec2 = {x: 480, y: 270};
  showVectors = false;
  goldEarned = 0;
  ticks = 0;
  private rng: () => number;
  private packs: WavePack[] = [];
  private playerCaster: Caster;

  constructor(field: Field, run: RunState, round: number, rng: () => number = Math.random) {
    this.field = field;
    this.run = run;
    this.round = round;
    this.rng = rng;
    this.player = new Body(PLAYER_SPAWN, {x: 24, y: 42}, run.hp);
    // Later encounters start on different shelves, including the undercroft.
    // Probe for real headroom since the three realms have different strata.
    if (round > 1) {
      const [x,y] = [[1210,230],[790,810],[1420,666],[988,912]][(round-2)%4];
      search: for (let d = 0; d <= 240; d += 16) {
        for (const dx of [d,-d]) for (let yy = y-32; yy < y+140; yy+=4) {
          const box = {x:x+dx-12,y:yy-21,w:24,h:42};
          if (field.isSolidRect({...box,y:box.y+4}) && this.player.teleport(field,{x:x+dx,y:yy}))
            break search;
        }
      }
    }
    this.playerCaster = {
      isPlayer: true,
      center: () => this.player.center(),
      mirrored: false,
    };
    for (const pack of WAVES[Math.min(round, WAVES.length) - 1])
      this.packs.push({...pack});
  }

  frozen = false;
  practice = false;
  practiceDamage = 0;
  practiceDps = 0;
  dummyHits = new Map<Enemy, number>();
  private damageWindow = new Float64Array(50);

  // A separate world owns all mutable combat state, including the wand cursors.
  static training(source: RunState): World {
    const run = Object.assign(new RunState(), source);
    run.wands = source.wands.map(w => ({slots: [...w.slots], cursor: 0}));
    run.activeWand = source.activeWand;
    run.round = source.round;
    const world = new World(new Field(source.biome), run, run.round);
    world.player.teleport(world.field, {x:PLAYER_SPAWN.x+12,y:PLAYER_SPAWN.y+21});
    world.packs = [];
    world.practice = true;
    for (const pos of [{x: 468, y: 337}, {x: 645, y: 353}, {x: 725, y: 353},
                       {x: 805, y: 353}, {x: 560, y: 473}, {x: 1260, y: 473}]) {
      const dummy = makeEnemy("spearman", 1, pos);
      dummy.body.health = dummy.body.maxHealth = 10000;
      world.enemies.push(dummy);
    }
    return world;
  }

  private measurePractice(): void {
    let damage = 0;

    for (const e of this.enemies) {
      const hit = e.body.maxHealth - e.body.health;
      if (hit > 0) this.dummyHits.set(e, (this.dummyHits.get(e) ?? 0) + hit);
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

  casterOfPlayer(): Caster {
    return this.playerCaster;
  }

  enemyViews(): ReturnType<SpellWorld["enemyViews"]> {
    return this.enemies.filter(e => !e.body.dead).map(e => ({
      center: () => e.body.center(), boundingBox: e.body.boundingBox,
      hit: damage => this.hitEnemy(e, damage),
    }));
  }

  playerBox(): {x: number; y: number; w: number; h: number} {
    return this.player.boundingBox;
  }

  random(): number {
    return this.rng();
  }

  // Operators transform immutable aim snapshots in slot order. Delayed casts
  // keep their original wand's modifiers, but sample the live world on release.
  castNext(target: Vec2): boolean {
    const next = this.run.castNext(this.run.activeWand);
    if (!next)
      return false;
    this.aimCast(next.spellId, next.modifiers, this.player.center(), {...target}, next.extra);
    return true;
  }

  private aimCast(action: string, mods: string[], origin: Vec2, aim: Vec2, extra?: Payload, inherited: string[] = []) {
    let casts = [{from: origin, target: aim, delay: 0}];
    for (const id of mods) {
      casts = casts.flatMap(cast => {
        const {from, target, delay} = cast;
        switch (id) {
          case "echo":
            return [cast, {...cast, delay: delay + 16}];
          case "repeat":
            return [cast, {...cast, delay: delay + 9}, {...cast, delay: delay + 18}];
          case "mirror":
            return [cast, {...cast, target: {x: 2 * from.x - target.x, y: target.y}}];
          case "reverse":
            return [{...cast, target: from, from: target}];
          case "self":
            return [{...cast, target: from}];
          case "orbit":
          case "fork": {
            const v = sub(target, from);
            const angles = id === "orbit" ? [0, Math.PI / 2, Math.PI, -Math.PI / 2] : [0, -Math.PI / 15, Math.PI / 15];
            return angles.map(angle => ({
              ...cast, target: add(from, {
                x: v.x * Math.cos(angle) - v.y * Math.sin(angle),
                y: v.y * Math.cos(angle) + v.x * Math.sin(angle),
              }),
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
            return [{...cast, target: nearest}];
          }
          case "relay":
            return [{...cast, from: {x: clamp(target.x, 1, ARENA_W - 1), y: Math.max(1, target.y - 80)}}];
          default:
            return [cast];
        }
      });
    }
    const bounded = (p: Vec2) => ({x: clamp(p.x, 1, ARENA_W - 1), y: clamp(p.y, 1, ARENA_H - 25)});
    for (const cast of casts) {
      const from = bounded(cast.from);
      const target = bounded(cast.target);
      const fire = () => this.releaseCast(action, [...inherited, ...mods], from, target, extra);
      if (cast.delay)
        this.effects.push({kind: "echo", pos: target, ttl: cast.delay, radius: 22, power: 0, fire});
      else
        fire();
    }
  }

  private releaseCast(id: string, mods: string[], from: Vec2, target: Vec2, extra?: Payload) {
    // Limit modifier scope to the objects emitted by this action. Nothing
    // already flying, or fired by another caster, can inherit these operators.
    const firstShot = this.projectiles.length;
    const firstEffect = this.effects.length;
    spellById(id)!.cast(this, {isPlayer: true, center: () => from, mirrored: target.x < from.x}, target);
    const lifetime = (mods.includes("extend") ? 2 : 1) / (mods.includes("fuse") ? 3 : 1);
    const size = mods.includes("wide") ? 1.5 : 1;
    const trigger = extra && mods.includes("trigger");
    let fired = false;
    const onImpact = (p: Vec2, v: Vec2) => {
      if (fired || !extra) return;
      fired = true;
      // Area spells land at the impact point. A payload that fires a shot
      // continues in the carrier's direction, beginning just behind the hit.
      const source = sub(p, mul(vec2Normalized(v), 6));
      this.aimCast(extra.spellId, extra.modifiers ?? [], source, p, undefined, mods);
    };
    for (let i = firstShot; i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      pr.ttlLeft = pr.ttl = Math.max(1, Math.round(pr.ttl * lifetime));
      pr.radius *= size;
      pr.size = size;
      if (mods.includes("quicken")) pr.vel = mul(pr.vel, 1.6);
      if (mods.includes("bounce")) pr.bounces = 2;
      if (mods.includes("seek")) pr.seeking = true;
      if (mods.includes("detonate")) pr.explosive = true;
      if (trigger) pr.onImpact = onImpact;
    }
    for (let i = firstEffect; i < this.effects.length; i++) {
      const effect = this.effects[i];
      if (["well", "ward", "vortex", "pump", "mine", "pulse"].includes(effect.kind)) {
        effect.ttl = Math.max(1, Math.round(effect.ttl * lifetime));
        effect.radius *= size;
      }
    }
    if (extra && (!trigger || firstShot === this.projectiles.length))
      this.aimCast(extra.spellId, extra.modifiers ?? [], from, target, undefined, mods);
  }

  rune(id: string, p: Vec2, radius: number): void {
    this.effects.push({kind: "rune", rune: id, pos: p, radius, ttl: 26, power: 0});
  }

  restoreMana(amount: number): void {
    this.run.mana = Math.min(this.run.maxMana, this.run.mana + amount);
  }

  heal(p: Vec2, radius: number, amount: number): void {
    if (!this.player.dead && vec2Dist(this.player.center(), p) <= radius)
      this.player.health = Math.min(this.player.maxHealth, this.player.health + amount);
  }

  update(): void {
    if (this.outcome)
      return;
    this.ticks++;
    this.run.tickMana();
    this.spawnPacks();
    this.updatePlayer();
    if (!this.practice)
      for (const e of this.enemies)
        if (!e.body.dead) this.updateEnemy(e);
    this.updateProjectiles();
    this.updateEffects();
    this.field.tick();
    this.heatFieldDamage();
    if (this.practice) {
      this.measurePractice();
      return;
    }
    this.enemies = this.enemies.filter(e => !e.body.dead);
    if (this.player.health < this.player.maxHealth)
      this.run.hpLostThisRound = true;
    if (this.player.dead) {
      this.run.diedThisRound = true;
      this.outcome = {won: false};
      return;
    }
    if (this.packs.length === 0 && this.enemies.length === 0) {
      const stars = !this.run.diedThisRound ? (!this.run.hpLostThisRound ? 3 : 2) : 1;
      this.outcome = {won: true, stars, goldEarned: this.goldEarned, hpLost: this.run.hpLostThisRound, died: this.run.diedThisRound};
    }
  }

  private spawnPacks(): void {
    for (const pack of this.packs)
      pack.delayTicks--;
    this.packs = this.packs.filter(pack => {
      if (pack.delayTicks > 0)
        return true;
      for (const s of pack.spawn) {
        for (let i = 0; i < s.count; i++) {
          const pos = spawnPosition(this.field, this.player, this.enemies, s.archetype, s.point, i, this.rng());
          this.enemies.push(makeEnemy(s.archetype, this.round, pos));
        }
      }
      return false;
    });
  }

  private updatePlayer(): void {
    this.player.walkSpeed = this.run.speed;
    if (this.player.health > 0) this.player.health = Math.min(this.player.maxHealth, this.player.health + this.run.regen / 50);
    this.player.update(this.field);
  }

  private updateEnemy(e: Enemy): void {
    updateEnemy({
      player: this.player, field: this.field, enemies: this.enemies, round: this.round,
      projectiles: this.projectiles,
      shoot: spec => this.spawnProjectile(spec),
      hit: damage => this.damagePlayer(damage),
    }, e);
  }

  private hitEnemy(e: Enemy, damage: number): void {
    if (e.body.dead)
      return;
    e.body.hit(damage);
    if (!this.practice && e.body.dead) {
      const gold = ARCHETYPES[e.archetype].gold;
      this.run.gold += gold;
      this.goldEarned += gold;
    }
  }

  // Test the nearest point of each body. A bullet touches the edge first,
  // often a full character width before its blast can reach the center.
  damageInRadius(p: Vec2, radius: number, dmg: number, hitPlayer: boolean, knock: number): void {
    const apply = (body: Body, enemy?: Enemy) => {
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

  private damagePlayer(dmg: number): void {
    if (!this.practice) this.run.hpLostThisRound = true;
    this.player.hit(dmg);
  }

  spawnProjectile(spec: ProjectileSpec): void {
    this.projectiles.push({...spec, ttlLeft: spec.ttl});
  }

  addEffect(kind: Effect["kind"], pos: Vec2, ttl: number, radius: number, power: number, from?: Vec2): void {
    this.effects.push({kind, pos, ttl, radius, power, from});
  }

  // Projectiles trade momentum and temperature with the medium before
  // adding their own wakes. Wind advects the shot, while pressure gradients
  // change its outgoing direction even after it leaves the wave front.
  private transportShot(pr: Projectile): Vec2 {
    const field = this.field;
    const {x, y} = pr.pos;
    const p = pr.pos;
    const wind = field.velocityAt(p);
    const density = clamp(field.densityAt(p), 0, 1);
    const pressureX = field.pressureAt({x: x - 6, y}) - field.pressureAt({x: x + 6, y});
    const pressureY = field.pressureAt({x, y: y - 6}) - field.pressureAt({x, y: y + 6});
    const temperature = field.temperatureAt(p);
    const moisture = field.moistureAt(p);
    const drag = clamp((density - 0.06) * (0.08 + 0.6 * moisture), 0, 0.4);
    field.wake(p, pr.vel, drag * 0.35);
    const g = field.gravityAt(p);
    // Straight emitters compensate for one unit of downward pull. Grenades
    // are unbalanced, so their ballistic arc comes entirely from the field.
    const velocity = {
      x: (1 - drag) * pr.vel.x + GRENADE_GRAVITY * g.x + clamp(pressureX * 5, -2, 2),
      y: (1 - drag) * pr.vel.y + GRENADE_GRAVITY * (g.y - (pr.kind === "grenade" ? 0 : 1)) + clamp(pressureY * 5, -2, 2) - clamp(temperature * 0.003, -0.5, 0.5),
    };
    if (pr.seeking) {
      let nearest = 220;
      let direction: Vec2 | undefined;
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
      // Exchange energy with the traversed cell. Charge can pass through
      // zero, reversing the spell rather than simply reducing its damage.
      const exchange = clamp(temperature * 0.10 - pr.heat * (0.003 + moisture * 0.09), -14, 14);
      const charge = clamp(pr.heat + exchange, -120, 120);
      field.heat(p, 4, pr.heat - charge);
      pr.heat = charge;
      pr.kind = charge < 0 ? "iceshard" : "heatbolt";
      pr.radius = (12 + Math.abs(charge) * 0.2) * (pr.size ?? 1);
      pr.damage = 2 + Math.abs(charge) / 7.5;
    }
    return mul(wind, 0.8);
  }

  // With refractive index 1/s, rays turn toward slower space. Sample the
  // transverse gradient across the trajectory, using half the optical bend
  // for massive shots. Rotate without adding kinetic energy.
  private refractShot(pr: Projectile, localTime: number): void {
    const {x, y} = pr.vel;
    const speed = Math.hypot(x, y);
    if (!speed) return;
    const span = 2 * FIELD_CELL;
    const offset = {x: -y * span / speed, y: x * span / speed};
    const left = this.field.metricAt(add(pr.pos, offset));
    const right = this.field.metricAt(sub(pr.pos, offset));
    if (left === right) return;
    const bend = 0.5 * speed * localTime * (right - left) / (span * (left + right));
    const norm = 1 / Math.sqrt(1 + bend * bend);
    pr.vel = {x: (x - y * bend) * norm, y: (y + x * bend) * norm};
  }

  private updateProjectiles(): void {
    // A triggered payload begins its flight on the following simulation tick.
    const count = this.projectiles.length;
    for (let n = 0; n < count; n++) {
      const pr = this.projectiles[n];
      if (pr.portalCooldown) pr.portalCooldown--;
      const drift = this.transportShot(pr);
      pr.ttlLeft--;
      if (pr.kind === "grenade") {
        // tornado trail along the flight path (old grenade behavior)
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
      // Spend the tick in steps of at most one cell. A lens edge or a
      // portal exit can change the remaining travel within this same tick.
      let hitBody: "enemy" | "player" | null = null, hitWall = false;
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
          const wallX = this.field.isSolid({x: pr.pos.x, y: prev.y});
          const wallY = this.field.isSolid({x: prev.x, y: pr.pos.y});
          if (wallX || !wallY) pr.vel.x *= -1;
          if (wallY || !wallX) pr.vel.y *= -1;
          pr.bounces--;
          pr.pos = prev;
          this.addEffect("impact", pr.pos, 8, 14, 0);
          hitWall = false;
          break;
        }
        if (hitWall) break;
        if (pr.kind === "blink") {
          const b = this.player.boundingBox;
          const box = {x: pr.pos.x - b.w/2, y: pr.pos.y - b.h/2, w: b.w, h: b.h};
          if (!this.field.isSolidRect(box)) pr.landing = pr.pos;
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
          this.damageInRadius(pr.pos, pr.radius, pr.damage, false, 2.0);
          break;
      }
      pr.onImpact?.(pr.pos, pr.vel);
      pr.ttlLeft = 0;
    }
    this.projectiles = this.projectiles.filter(p => p.ttlLeft > 0);
  }

  private projectileHitsBody(pr: Projectile): "player" | "enemy" | null {
    const r = rect({x: pr.pos.x - 3, y: pr.pos.y - 3}, 6, 6);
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

  private updateEffects(): void {
    // Defer callbacks until iteration ends. New effects receive their full TTL.
    const queued: (() => void)[] = [];
    const activeCount = this.effects.length;
    for (let i = 0; i < activeCount; i++) {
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
          if (!fx.ttl || this.enemies.some(e => !e.body.dead && vec2Dist(e.body.center(), fx.pos) <= fx.radius)) {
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
    this.effects = this.effects.filter(fx => fx.ttl > 0);
    for (const fire of queued)
      fire();
  }

  private heatFieldDamage(): void {
    const sample = (body: Body, mult: number) => {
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

import {Vec2, Rect, sign, rect, rectTranslated, clamp} from "./types.ts";
import {Field, ARENA_W, ARENA_H} from "./field.ts";

// wind (cells/tick) -> px/tick drift applied to the body; same ratio as the
// old game at 4px cells
const WIND_DRIFT = 0.8;
// px/tick spent digging out when a wave solidifies around the body
const UNBURY_STEP = 1;

// Shared physics for the player and all enemies, ported from the old
// Character class. Flyers skip gravity and terrain collision entirely
// (archetype "Летун ignores рельеф") and are clamped to the arena.
export class Body {
  coord: Vec2;
  vspeed = 0;
  private insideGate = false;
  walkSpeed = 7;
  health: number;
  maxHealth: number;
  boundingBox: Rect;
  jumpHeld = false;
  goingLeft = false;
  goingRight = false;
  flying = false;
  // flying bodies move toward this velocity each tick (px/tick)
  flyVelocity: Vec2 = {x: 0, y: 0};
  knockback: Vec2 = {x: 0, y: 0};
  mirrored = false;
  onGround = false;
  // chill debuff: 0..1 multiplier on walk speed, recovers over time
  chill = 0;
  // fly stamina (old Character.fly_energy): drains while hovering, restores
  // fast on the ground
  flyEnergy = 100;

  constructor(position: Vec2, size: Vec2, health: number, flying = false) {
    this.coord = {...position};
    this.health = health;
    this.maxHealth = health;
    this.boundingBox = rect(position, size.x, size.y);
    this.flying = flying;
  }

  goLeft(): void { this.goingLeft = true; }
  stopLeft(): void { this.goingLeft = false; }
  goRight(): void { this.goingRight = true; }
  stopRight(): void { this.goingRight = false; }

  hit(value: number): void {
    this.health = Math.max(0, this.health - value);
  }

  applyKnockback(v: Vec2): void {
    this.knockback = {x: this.knockback.x + v.x, y: this.knockback.y + v.y};
  }

  get dead(): boolean {
    return this.health <= 0;
  }

  teleport(field: Field, target: Vec2): boolean {
    const {w,h} = this.boundingBox;
    const dest = {x: target.x - w/2, y: target.y - h/2, w, h};
    if (dest.x < 0 || dest.y < 0 || dest.x + w > ARENA_W || dest.y + h > ARENA_H ||
        (!this.flying && field.isSolidRect(dest))) return false;
    this.coord = {x: dest.x, y: dest.y};
    this.boundingBox = dest;
    this.vspeed = 0;
    this.knockback = {x: 0, y: 0};
    this.onGround = false;
    return true;
  }

  update(field: Field): void {
    const exit = field.transit(this.center());
    if (!exit) this.insideGate = false;
    else if (!this.insideGate) this.insideGate = this.teleport(field, exit);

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
    // At high metric a tick can span a wall. Sweep in short steps.
    const steps = Math.ceil(Math.max(1, Math.abs(dx)/8, Math.abs(dy)/8));
    for (let i = 0; i < steps; i++) {
      this.moveHorizontal(field, dx / steps);
      this.moveVertical(field, dy / steps);
    }
    this.onGround = field.isSolidRect(rectTranslated(this.boundingBox, 0, 1));
    this.knockback = {x: this.knockback.x * 0.8, y: this.knockback.y * 0.8};
    // a wave can solidify engulfing the body; dig upward until free
    let unbury = 12;
    while (unbury-- > 0 && field.isSolidRect(this.boundingBox)) {
      this.coord.y -= UNBURY_STEP;
      this.boundingBox.y -= UNBURY_STEP;
    }
    this.clampToArena();
  }

  private updateFlying(field: Field, gravity: Vec2, metric: number): void {
    this.chill = Math.max(0, this.chill - 0.004);
    const wind = field.velocityInRect(this.boundingBox);
    const scale = 1 - this.chill * 0.6;
    const dx = this.flyVelocity.x * scale + wind.x * WIND_DRIFT + this.knockback.x;
    const dy = this.flyVelocity.y * scale + wind.y * WIND_DRIFT + this.knockback.y;
    this.coord.x = clamp(this.coord.x + (dx + gravity.x) * metric, 0, ARENA_W - this.boundingBox.w);
    this.coord.y = clamp(this.coord.y + (dy + gravity.y - 1) * metric, 0, ARENA_H - 24 - this.boundingBox.h);
    this.boundingBox.x = this.coord.x;
    this.boundingBox.y = this.coord.y;
    this.knockback = {x: this.knockback.x * 0.8, y: this.knockback.y * 0.8};
  }

  private clampToArena(): void {
    this.coord.x = clamp(this.coord.x, 0, ARENA_W - this.boundingBox.w);
    this.coord.y = clamp(this.coord.y, 0, ARENA_H - this.boundingBox.h);
    this.boundingBox.x = this.coord.x;
    this.boundingBox.y = this.coord.y;
  }

  // Collision-aware displacement used to keep actors from stacking.
  separateHorizontally(field: Field, dx: number): void {
    if (!this.flying)
      this.moveHorizontal(field, dx);
  }

  private moveHorizontal(field: Field, speed: number): void {
    let dx = speed;
    const delta = sign(speed);
    let newRect = rectTranslated(this.boundingBox, dx, 0);
    // retreat toward the start when blocked, never past it
    while (field.isSolidRect(newRect) && dx !== 0) {
      dx = delta > 0 ? Math.max(0, dx - 1) : Math.min(0, dx + 1);
      newRect = rectTranslated(this.boundingBox, dx, 0);
    }
    if (dx === 0)
      return;
    this.coord.x += dx;
    this.boundingBox.x += dx;
  }

  private moveVertical(field: Field, speed: number): void {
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

  center(): Vec2 {
    return {x: this.boundingBox.x + this.boundingBox.w / 2, y: this.boundingBox.y + this.boundingBox.h / 2};
  }
}

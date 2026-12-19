// Run with bun src/combinationtest.ts. Exercise whole wands against the live
// simulation, including state shared by multiple actions in a single cast.
import {strict as assert} from "node:assert";
import {RunState, previewCast, previewWand, wandPrice} from "./wand.ts";
import {World} from "./world.ts";
import {vec2Dist} from "./types.ts";

function range(...slots: string[]) {
  const run = new RunState();
  run.activeWandObj.slots = slots;
  const w = World.training(run);
  w.enemies = [];
  return w;
}

function tick(w: World, count: number) {
  for (let i = 0; i < count; i++) w.update();
}

const p = {x: 210, y: 150};

{
  const w = range("bullet", "duet", "bridge", "excavate", "trigger", "laser");
  const wand = w.run.activeWandObj;
  const groups = previewWand(wand);
  assert.deepEqual(groups.map(g => [g.spellId, g.extra?.spellId]), [["bridge", "excavate"], ["laser", "bullet"]]);
  assert.equal(w.run.castNext(0)?.spellId, "bridge");
  assert.equal(w.run.castNext(0)?.spellId, "laser");
  assert.equal(w.run.mana, 100 - 32 - 46);
  assert.equal(previewCast(wand)?.spellId, "bridge");
  assert.equal(wandPrice(1), wandPrice(4));
  assert.equal(wandPrice(5), wandPrice(6));
}

{
  const w = range("duet", "repeat", "orbit", "fork", "laser", "grenade", "bullet");
  const plan = previewCast(w.run.activeWandObj)!;
  assert.ok(plan.mana > w.run.maxMana);
  assert.equal(w.run.castNext(0)?.spellId, "bullet");
  w.run.maxMana = w.run.mana = plan.mana;
  assert.deepEqual(w.run.castNext(0), plan);
  assert.equal(w.run.mana, 0);
}

{
  const w = range("duet", "bullet", "fork", "quicken", "bullet", "laser");
  assert.ok(w.castNext(p));
  assert.equal(w.run.mana, 46);
  assert.equal(w.projectiles.length, 4);
  const speeds = w.projectiles.map(pr => Math.round(Math.hypot(pr.vel.x, pr.vel.y)));
  assert.deepEqual(speeds, [14, 22, 22, 22]);
  assert.equal(w.run.castNext(0)?.spellId, "laser");
}

{
  const w = range("repeat", "echo", "bridge");
  assert.ok(w.castNext(p));
  assert.deepEqual(w.effects.filter(fx => fx.kind === "echo").map(fx => fx.ttl).sort((a,b) => a-b), [9,16,18,25,34]);
  w.field.carve(p, 40);
  tick(w, 8);
  assert.ok(!w.field.isSolid(p));
  w.run.activeWandObj.slots = ["laser"];
  w.update();
  assert.ok(w.field.isSolid(p)); // delayed casts keep their original action
}

{
  const w = range("bridge", "excavate", "bulwark");
  assert.ok(!w.field.isSolid(p));
  w.castNext(p);
  assert.ok(w.field.isSolid({x: p.x + 56, y: p.y + 8}));
  w.castNext(p);
  assert.ok(!w.field.isSolid(p));
  w.castNext(p);
  assert.ok(w.field.isSolid({x: p.x, y: p.y - 56}));
}

{
  const w = range("antigravity", "antigravity", "sideways", "stretch", "reciprocal");
  w.castNext(p);
  assert.equal(w.field.gravityAt(p).y, -1);
  w.castNext(p);
  assert.equal(w.field.gravityAt(p).y, 1);
  w.castNext(p);
  assert.ok(w.field.gravityAt(p).x > 1);
  w.castNext(p);
  assert.ok(w.field.metricAt(p) < 0.4);
  w.castNext(p);
  assert.ok(w.field.metricAt(p) > 2);
}

// Measure travel in the same tick, before relaxation and projectile wakes.
for (const [spell, scale] of [["stretch", .3], ["fold", 2], ["reciprocal", .5]] as const) {
  const w = range(spell, "bullet");
  const from = w.player.center(), target = {x: from.x + 320, y: from.y};
  assert.ok(w.castNext(spell === "fold" ? target : from));
  assert.ok(w.castNext(target));
  const speed = w.projectiles[0].vel.x;
  w.player.goRight();
  w.update();
  assert.ok(Math.abs(w.player.center().x - from.x - w.run.speed * scale) < .001);
  assert.ok(Math.abs(w.projectiles[0].pos.x - from.x - speed * scale) < .001);
}

// Fire past the underside of a lens. Inverting it reverses the curvature.
for (const invert of [false, true]) {
  const w = invert ? range("reciprocal", "reciprocal", "bullet") : range("reciprocal", "bullet");
  const from = {x: 180, y: 200}, center = {x: 260, y: 112};
  assert.ok(w.player.teleport(w.field, from));
  w.castNext(center);
  if (invert) w.castNext(center);
  assert.equal(w.field.metricAt(center), invert ? 2 : .5);
  w.castNext({x: from.x + 360, y: from.y});
  tick(w, 10);
  const shot = w.projectiles[0];
  assert.ok(invert ? shot.pos.y > from.y + 15 : shot.pos.y < from.y - 15);
  assert.ok(Math.abs(Math.hypot(shot.vel.x, shot.vel.y) - 14) < .01);
}

// Even a quickened shot in a folded corridor must hit a single solid cell.
{
  const w = range("fold", "quicken", "bullet");
  const from = w.player.center(), target = {x: from.x + 320, y: from.y};
  w.field.sculpt({x: from.x + 24, y: from.y}, 4, "cohesion", 1, "set");
  w.castNext(target);
  w.castNext(target);
  assert.equal(w.projectiles.length, 1);
  w.update();
  assert.equal(w.projectiles.length, 0);
}

{
  const w = range("duet", "flood", "mend");
  w.player.hit(40);
  const hp = w.player.health;
  w.castNext(w.player.center());
  assert.equal(w.player.health, hp + 24);
  assert.ok(w.field.moistureAt(w.player.center()) > 0);
}

{
  const w = range("duet", "furnace", "transduce");
  w.castNext(p);
  assert.ok(w.field.pressureAt(p) > 1);
  assert.equal(w.field.temperatureAt(p), 0);
}

{
  const w = range("relay", "trigger", "blink", "stretch");
  w.castNext(p);
  assert.equal(w.field.metricAt(p), 1);
  tick(w, 7);
  assert.equal(w.projectiles.length, 0);
  assert.ok(vec2Dist(w.player.center(), p) < 1);
  assert.ok(w.field.metricAt(p) < 0.4);
  assert.equal(w.effects.filter(f => f.rune === "stretch").length, 1);
}

{
  const w = range("wormhole", "bullet");
  const from = w.player.center();
  w.castNext(p);
  assert.deepEqual(w.field.transit(p), from);
  assert.deepEqual(w.field.transit(from), p);
  w.castNext(p);
  w.update();
  assert.ok(vec2Dist(w.projectiles[0].pos, p) < 16);
  assert.ok(w.projectiles[0].portalCooldown);
}

{
  const w = range("wide", "extend", "gravity_well", "fuse", "bullet");
  w.castNext(p);
  w.castNext(p);
  assert.equal(w.effects[0].ttl, 160);
  assert.equal(w.effects[0].radius, 219);
  assert.equal(w.projectiles[0].ttl, 30);
}

{
  const w = range("relay", "bounce", "bullet", "relay", "drill");
  w.field.sculpt(p, 36, "cohesion", 1, "set");
  w.castNext(p);
  tick(w, 5);
  assert.equal(w.projectiles[0].bounces, 1);
  assert.ok(w.projectiles[0].vel.y < 0);
  w.castNext(p);
  tick(w, 7);
  assert.ok(!w.field.isSolid(p));
}

{
  const w = range("wormhole", "laser");
  w.castNext(p);
  w.castNext(p);
  const ray = w.effects.find(f => f.kind === "laserfx");
  assert.deepEqual(ray?.from, p);
}

{
  const w = range("duet", "flood", "distill");
  w.run.mana = 30;
  w.castNext(p);
  assert.equal(w.run.mana, 30 - 25 + 30);
  assert.equal(w.field.waterAt(p), 0);
}

{
  const w = range("curl", "laplace", "rotate", "imprint");
  w.field.vortex(p, 64, 2);
  w.castNext(p);
  const t = Math.abs(w.field.temperatureAt(p));
  assert.ok(t > 20);
  w.castNext(p);
  assert.ok(Math.abs(w.field.temperatureAt(p)) < t);
  w.castNext(p);
  assert.equal(w.field.gravityAt(p).x, -1);
  const center = w.player.center();
  w.field.sculpt({x: center.x, y: center.y + 24}, 8, "cohesion", 0.9, "set");
  w.castNext(p);
  assert.equal(w.field.cohesionAt({x: p.x, y: p.y + 24}), w.field.cohesionAt({x: center.x, y: center.y + 24}));
}

console.log("PASS  wand groups, mana cap, repeats, terrain, gravity, metric travel and refraction, healing, pressure, blink trigger, portals, lifetime, ricochet, drilling, distillation, curl, Laplacian, rotation and imprint");

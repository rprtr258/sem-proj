// Run with bun src/spelltest.ts. Practice targets have physics but no attack AI,
// allowing exact damage and timing checks without freezing normal enemy AI.
import {strict as assert} from "node:assert";
import {RunState, previewCast} from "./wand.ts";
import {World} from "./world.ts";
import {Shop} from "./shop.ts";
import {SPELLS, spellById} from "./spells.ts";
import {spellIconSvg} from "./icons.ts";
import {ARCHETYPES} from "./enemies.ts";
import {encodeBuild, decodeBuild} from "./buildcode.ts";

function range(...slots: string[]): World {
  const run = new RunState();
  run.activeWandObj.slots = slots;
  return World.training(run);
}

function tick(w: World, count: number): void {
  for (let i = 0; i < count; i++)
    w.update();
}

{
  const run = new RunState();
  const wand = run.activeWandObj;
  assert.equal(previewCast(wand)?.spellId, "bullet");
  assert.ok(run.inventory.includes("echo"));
  wand.slots = ["laser", null, "focus", "bullet", "echo", "echo"];
  const first = {spellId: "laser", slot: 0, modifiers: ["echo"], mana: 42};
  assert.deepEqual(previewCast(wand), first);
  run.mana = 41;
  assert.equal(run.castNext(0), null);
  assert.equal(wand.cursor, 0);
  assert.equal(run.mana, 41);
  run.mana = 100;
  assert.deepEqual(run.castNext(0), first);
  assert.deepEqual(run.castNext(0), {spellId: "bullet", slot: 3, modifiers: ["focus"], mana: 14});
  assert.deepEqual(run.castNext(0), first);
  assert.equal(run.mana, 2);
  assert.deepEqual(decodeBuild(encodeBuild(run))?.wands[0].slots, wand.slots);
  wand.slots = [null, "focus", "echo", "fork"];
  assert.equal(previewCast(wand), null);
}

{
  const w = range("fork", "echo", "mirror", "bullet");
  const point = {x: 400, y: 210};
  assert.ok(w.castNext(point));
  assert.equal(w.projectiles.length, 6);
  assert.equal(w.effects.filter(fx => fx.kind === "echo").length, 6);
  assert.equal(w.run.mana, 46);
  const launchVelocity = {...w.projectiles[0].vel};
  point.y = 510;
  w.player.goRight();
  tick(w, 15);
  assert.ok(w.projectiles.every(p => p.ttlLeft < p.ttl));
  tick(w, 1);
  const copies = w.projectiles.filter(p => p.ttlLeft === p.ttl);
  assert.equal(copies.length, 6);
  assert.deepEqual(copies[0].vel, launchVelocity);
  assert.notDeepEqual(copies[0].pos, w.player.center());
}

{
  const w = range("focus", "relay", "bullet");
  const first = w.enemies[0].body.center();
  assert.ok(w.castNext({x: first.x - 26, y: first.y - 44}));
  assert.deepEqual(w.projectiles[0].pos, {x: first.x, y: first.y - 80});
  tick(w, 6);
  assert.equal(w.practiceDamage, 18);
  const r = range("relay", "focus", "bullet");
  r.castNext({x: first.x - 26, y: first.y - 44});
  assert.equal(r.projectiles[0].pos.x, first.x - 26);
}

{
  const w = range("grenade");
  w.castNext(w.enemies[0].body.center());
  tick(w, 42);
  assert.equal(w.practiceDamage, 32);
  const arc = range("chain_arc");
  arc.castNext(arc.enemies[0].body.center());
  arc.update();
  assert.equal(arc.effects.filter(fx => fx.kind === "arc").length, 4);
  assert.equal(arc.practiceDamage, 72);
  const well = range("gravity_well");
  well.castNext(well.enemies[0].body.center());
  tick(well, 79);
  assert.equal(well.practiceDamage, 0);
  well.update();
  // The target below the pillar is drawn into the same blast.
  assert.equal(well.dummyHits.get(well.enemies[0]), 32);
  assert.equal(well.dummyHits.get(well.enemies[4]), 32);
  assert.equal(well.practiceDamage, 64);
}

{
  const w = range("ward");
  const p = {x: 300, y: 220};
  w.castNext(p);
  w.spawnProjectile({kind: "bolt", pos: p, vel: {x: -10, y: 0}, ownerIsPlayer: false, damage: 5, ttl: 30, radius: 0, heat: 0});
  w.update();
  assert.equal(w.projectiles[0].damage, 10);
  assert.equal(w.projectiles[0].vel.x, 10);
  assert.ok(w.projectiles[0].ownerIsPlayer);
}

{
  const w = range("phase_discharge");
  w.castNext(w.enemies[0].body.center());
  tick(w, 36);
  assert.equal(w.practiceDamage, 24);
  const m = range("mine");
  m.castNext(m.enemies[0].body.center());
  m.update();
  assert.equal(m.practiceDamage, 34);
  assert.ok(!m.effects.some(fx => fx.kind === "mine"));
}

{
  const w = range("excavate", "inversion");
  const p = {x: 240, y: 400};
  assert.ok(w.field.isSolid(p));
  w.castNext(p);
  assert.ok(!w.field.isSolid(p));
  assert.ok(w.field.isSolid({x: 240, y: 524}));
  w.field.heat(p, 40, 100);
  w.field.wake(p, {x: 1, y: 0}, 2);
  w.castNext(p);
  assert.equal(w.field.temperatureAt(p), -100);
  assert.equal(w.field.velocityAt(p).x, -2);
}

{
  const w = range("compression_sphere");
  w.practice = false;
  const e = w.enemies[0];
  e.body.health = 1;
  w.castNext(e.body.center());
  w.castNext(e.body.center());
  assert.equal(w.goldEarned, ARCHETYPES[e.archetype].gold);
}

{
  const icons = new Set(SPELLS.map(s => spellIconSvg(s.id)));
  assert.equal(icons.size, SPELLS.length);
  assert.ok(!icons.has(spellIconSvg("wand")));
  for (const rng of [0, 0.6, 0.93, 0.99]) {
    const shop = new Shop(() => rng);
    const offers = shop.cards.flatMap(c => c.kind === "spell" ? [spellById(c.spellId)!] : []);
    assert.equal(new Set(offers).size, 4);
    assert.equal(offers.filter(s => s.school === "meta").length, 1);
    assert.equal(offers[0].rarity, "common");
    assert.ok(shop.buy(0, new RunState()));
    shop.resetAfterBattle();
    assert.ok(shop.cards.every(c => c.kind !== "spell" || !c.sold));
  }
}
console.log("PASS  operator order, timing, mana, targeting, collision, reflection, fields, gold, sprites, offers");

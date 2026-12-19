// Headless verification of the M1 loop: field sim sanity, shop economy,
// wand casting, wave clear with stars, death/attempt loss, NA1 round-trip.
// Run: bun src/selftest.ts
import {Field, ARENA_W, ARENA_H, MAT_WATER} from "./field.ts";
import {World} from "./world.ts";
import {Body} from "./body.ts";
import {EnemyCtx, makeEnemy, spawnPosition, updateEnemy} from "./enemies.ts";
import {RunState} from "./wand.ts";
import {Shop, slotPrice} from "./shop.ts";
import {SPELLS, spellById} from "./spells.ts";
import {encodeBuild, decodeBuild} from "./buildcode.ts";

let failures = 0;
function check(cond: boolean, name: string): void {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`);
  if (!cond)
    failures++;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hasNaN(field: Field): boolean {
  for (const arr of [field.waveField, field.tempField, field.velXField, field.velYField])
    for (const v of arr)
      if (Number.isNaN(v))
        return true;
  return false;
}

// --- 1. field sanity ---
{
  const f = new Field();
  check(f.isSolid({x: -10, y: 5}), "field: left wall solid");
  check(f.isSolid({x: 480, y: 530}), "field: floor solid");
  check(!f.isSolid({x: 480, y: 300}), "field: mid-air free");
  check(f.hasWaterNear({x: 195, y: 505}, 20), "field: water pool present");
  f.heat({x: 195, y: 505}, 20, 300);
  f.tick();
  let steamedNow = 0;
  for (const m of f.materialField)
    if (m === 3)
      steamedNow++;
  check(steamedNow > 0, "field: water boils to steam under heat");
  for (let i = 0; i < 50; i++)
    f.tick();
  check(!hasNaN(f), "field: no NaN after 50 ticks with heat");
}

// --- 2. shop economy ---
{
  const run = new RunState();
  const shop = new Shop(mulberry32(7));
  const g0 = run.gold;
  let bought = false;
  for (let i = 0; i < shop.cards.length && !bought; i++) {
    if (shop.cardPrice(shop.cards[i], run) <= run.gold) {
      bought = shop.buy(i, run);
    }
  }
  check(bought, "shop: bought an affordable card");
  check(run.gold < g0, "shop: gold decreased");
  const cost0 = shop.rerollCost;
  shop.reroll(run);
  check(shop.rerollCost === cost0 + 2, "shop: reroll cost +2");
}

{
  const shop = new Shop(mulberry32(8)), run = new RunState();
  run.addWand();
  run.gold = 80;
  check(!shop.buySlot(-1,run) && shop.buySlot(0,run) && run.gold === 40 &&
    run.wands[0].slots.length === 5 && run.wands[0].slots[4] === null &&
    run.wands[1].slots.length === 4 && run.wandSlots === 4, "shop: single slot upgrades only the chosen wand");
  check(shop.buySlot(0,run) && !shop.buySlot(0,run) && run.gold === 0 &&
    run.wands[0].slots.length === 6 && slotPrice(6) === 60, "shop: next slot is blocked at insufficient gold");
  run.debug = true;
  check(shop.buySlot(1,run) && run.gold === 0 && run.wands[1].slots.length === 5,
    "shop: debug purchase succeeds with an empty wallet and preserves the balance");
  shop.buy(5,run);
  run.addWand();
  const restored = decodeBuild(encodeBuild(run));
  check(run.wands.map(w => w.slots.length).join() === "8,7,6" &&
    restored?.wands[1].slots.length === 7 && restored.wandSlots === 6,
    "shop: individual slots stack with global expansion and survive build export");
}

// --- 2b. wand card repeatable with rising price, expand card global slots ---
{
  const run = new RunState();
  const shop = new Shop(mulberry32(21));
  run.gold = 500;
  const wandIdx = shop.cards.findIndex(c => c.kind === "wand");
  const expIdx = shop.cards.findIndex(c => c.kind === "expand");
  check(wandIdx === 4 && expIdx === 5, "shop: wand+expand cards follow spells");
  check(shop.cardPrice(shop.cards[expIdx], run) === 140, "shop: expand costs next tier");
  check(shop.buy(expIdx, run), "shop: bought expand");
  check(run.wandSlots === 6 && run.wands.every(w => w.slots.length === 6), "shop: expand widens all wands");
  check(shop.cardPrice(shop.cards[wandIdx], run) === 140, "shop: wand price follows tier immediately");
  check(shop.buy(wandIdx, run), "shop: wand card stays buyable");
  check(run.wands.length === 2 && run.wands[1].slots.length === 6, "shop: new wand inherits global slots");
  check(shop.cardPrice(shop.cards[wandIdx], run) === 160, "shop: wand price +step per buy");
  shop.reroll(run);
  check(shop.cardPrice(shop.cards[wandIdx], run) === 160 &&
    shop.cardPrice(shop.cards[expIdx], run) === 260, "shop: reroll keeps wand/expand prices");
}

// --- 2c. reserve offers across paid rerolls and free round changes ---
{
  const run = new RunState();
  const shop = new Shop(mulberry32(34));
  const held = shop.cards[3];
  const initial = shop.cards[0];
  shop.toggleLock(3);
  check(shop.reroll(run) && shop.cards[3] === held && shop.cards[0] !== initial,
    "shop: a reroll replaces open offers and preserves the reserved price and position");
  const rerolled = shop.cards[0];
  shop.resetAfterBattle();
  check(shop.cards[3] === held && shop.cards[0] !== rerolled && shop.rerolls === 0,
    "shop: round transition replaces open offers and resets the reroll price");
  for (let i = 0; i < 3; i++) shop.toggleLock(i);
  const before = run.gold;
  check(!shop.reroll(run) && run.gold === before && shop.rerolls === 0,
    "shop: no charge or price increase when all offers are locked");
  run.gold = 0;
  check(!shop.buy(3, run) && held.kind === "spell" && held.locked, "shop: failed purchase retains the lock");
  run.debug = true;
  check(shop.buy(3, run) && !shop.buy(3, run) && held.kind === "spell" && !held.locked,
    "shop: a purchased reservation unlocks and cannot sell twice");
  shop.toggleLock(3);
  check(shop.reroll(run) && shop.cards[3] !== held && shop.buy(4, run) && shop.buy(5, run) && run.gold === 0,
    "shop: debug allows purchases and rerolls without spending gold");
}

// --- 3. full loop: buy -> assemble -> fight wave -> win ---
{
  const run = new RunState();
  const shop = new Shop(mulberry32(11));
  // buy the wand card and equip a sphere through inventory
  shop.buy(4, run); // wand card
  // equip 4 spheres (as if bought): simulate purchase via gold
  run.gold += 1000;
  for (let s = 0; s < 4; s++)
    run.wands[0].slots[s] = "compression_sphere";
  run.inventory.push("compression_sphere");

  const world = new World(new Field(), run, 1, mulberry32(3));
  world.player.health = 100000; // focus the test on casting/kills, not dodging
  world.player.maxHealth = 100000;
  let casts = 0;
  let ticks = 0;
  while (!world.outcome && ticks < 8000) {
    world.update();
    ticks++;
    // auto-player: fire the wand sequence at the nearest enemy
    if (world.enemies.length > 0) {
      let best = world.enemies[0], bestD = Infinity;
      for (const e of world.enemies) {
        const c = e.body.center();
        const d = (c.x - world.player.center().x) ** 2 + (c.y - world.player.center().y) ** 2;
        if (d < bestD) { bestD = d; best = e; }
      }
      world.mouse = best.body.center();
      if (world.castNext(world.mouse))
        casts++;
    }
  }
  check(world.outcome?.won === true, `loop: wave 1 cleared in ${ticks} ticks (${casts} casts)`);
  check((world.outcome?.won && world.outcome.stars >= 1) === true, "loop: stars >= 1 awarded");
  check(run.gold > 150 + 1000 - 4 * 20 - 260, "loop: gold grew from kills (or stayed sane)");
  check(!hasNaN(world.field), "loop: field clean after combat");
  check(!world.outcome?.won || run.hpLostThisRound === world.outcome.hpLost, "loop: hp-lost flag consistent");
}

// --- 4. death -> attempt loss path ---
{
  const run = new RunState();
  const world = new World(new Field(), run, 1, mulberry32(5));
  world.player.health = 1;
  let ticks = 0;
  while (!world.outcome && ticks < 6000) {
    world.update();
    ticks++;
  }
  check(world.outcome?.won === false, "death: player dies to the wave");
  check(run.diedThisRound, "death: diedThisRound flagged");
}

// --- 4b. mana + sequential casting ---
{
  const run = new RunState();
  run.wands[0].slots = ["bullet", "laser", "grenade", null];
  const world = new World(new Field(), run, 1, mulberry32(9));
  world.player.health = 1e6;
  world.player.maxHealth = 1e6;
  // drain mana below the laser cost to test the gate
  run.mana = 15;
  const fired: string[] = [];
  fired.push(world.castNext({x: 500, y: 300}) ? "bullet" : "null"); // bullet (10), mana 5
  fired.push(world.castNext({x: 500, y: 300}) ? "laser" : "null"); // laser costs 30 > 5 -> null
  run.mana = 100;
  fired.push(world.castNext({x: 500, y: 300}) ? "laser" : "null"); // sequence resumes at laser
  fired.push(world.castNext({x: 500, y: 300}) ? "grenade" : "null");
  fired.push(world.castNext({x: 500, y: 300}) ? "bullet" : "null"); // wraps to A
  check(JSON.stringify(fired) === JSON.stringify(["bullet", "null", "laser", "grenade", "bullet"]),
    `mana gate + sequential order A->B->C->A (got: ${fired.join(",")})`);
  for (let i = 0; i < 300; i++)
    world.update();
  check(run.mana > 15, "mana regenerates over time");
}

// --- 5. every spell casts without crashing/NaN ---
{
  const run = new RunState();
  const world = new World(new Field(), run, 2, mulberry32(13));
  world.player.health = 1e6;
  world.player.maxHealth = 1e6;
  let ok = true;
  for (let i = 0; i < 400 && world.enemies.length === 0; i++)
    world.update();
  for (const def of SPELLS) {
    for (const target of [{x: 500, y: 300}, {x: 195, y: 505}]) { // mid-air + water pool
      try {
        def.cast(world, world.casterOfPlayer(), target);
      } catch (err) {
        ok = false;
        console.log("  spell error:", def.id, err);
      }
      for (let i = 0; i < 30; i++)
        world.update();
    }
  }
  for (let i = 0; i < 200; i++)
    world.update();
  check(ok && !hasNaN(world.field), `spells: all ${SPELLS.length} cast cleanly, no NaN`);
}

// --- 6. NA1 build code round-trip ---
{
  const run = new RunState();
  run.wands[0].slots[0] = "compression_sphere";
  run.wandSlots = 6;
  run.addWand();
  run.wands[1].slots[2] = "grenade";
  run.inventory.push("spark");
  run.activeWand = 1;
  const code = encodeBuild(run);
  const decoded = decodeBuild(code);
  check(code.startsWith("NA1:"), "NA1: prefix");
  check(decoded !== null &&
    decoded!.wands[0].slots[0] === "compression_sphere" &&
    decoded!.wands[1].slots[2] === "grenade" &&
    decoded!.active === 1 &&
    decoded!.inv.includes("spark"), "NA1: round-trip preserves wands/inventory");
  check(decodeBuild("NA1:garbage!!!") === null, "NA1: rejects garbage");
  check(spellById("spark") !== undefined, "NA1: spell registry lookup");
  run.debug = true;
  const shop = new Shop(mulberry32(92));
  for (let i = 0; i < 3; i++) shop.buy(5, run);
  run.wands[1].slots[11] = "echo";
  check(decodeBuild(encodeBuild(run))?.wands[1].slots[11] === "echo",
    "NA1: expanded wands retain spells beyond slot eight");
  const invalid = (patch: object) => decodeBuild("NA1:" + btoa(JSON.stringify({
    v: 1, wands: [{slots: ["bullet"]}], active: 0, inv: [], ...patch,
  }))) === null;
  check(invalid({active: 1}) && invalid({active: .5}) && invalid({active: "0"}) &&
    invalid({wands: [{slots: []}]}) && invalid({wands: [{slots: ["missing"]}]}) &&
    invalid({inv: ["missing"]}) && invalid({inv: [null]}) && invalid({wandSlots: 100000}),
    "NA1: malformed selections, wands and inventory are rejected as a whole");
}

// --- 7. enemy roster: all 6 archetypes appear across the 5 waves ---
{
  const ids = ["spearman", "swarmer", "crossbowman", "flyer", "golem", "mage_operator"];
  const spawned = new Set<string>();
  for (let round = 1; round <= 5; round++) {
    const world = new World(new Field(), new RunState(), round, mulberry32(21 + round));
    world.player.health = 1e6;
    world.player.maxHealth = 1e6;
    for (let i = 0; i < 1500 && !world.outcome; i++) {
      world.update();
      for (const e of world.enemies)
        spawned.add(e.archetype);
    }
  }
  check(ids.every(id => spawned.has(id)), `waves spawn all 6 archetypes (got: ${[...spawned].join(", ")})`);
}

// A spearman must route out from under the platform, commit, and miss
// when the operator moves behind it. Standing on a recovering foe is safe.
{
  const foe = makeEnemy("spearman", 1, {x: 300, y: 473});
  const playerAt = (x: number) => new Body({x, y: 353}, {x: 24, y: 42}, 100);
  let hits = 0;
  const ctx: EnemyCtx = {
    player: playerAt(100), field: new Field(), enemies: [foe], round: 1, projectiles: [],
    hit: () => { hits++; }, shoot: () => { throw new Error("spearman fired a projectile"); },
  };
  const advance = (n: number) => {
    for (let i = 0; i < n; i++)
      updateEnemy(ctx, foe);
  };
  for (let i = 0; i < 300 && foe.state !== "windup"; i++)
    advance(1);
  check(foe.state === "windup" && foe.body.coord.y < 358 && hits === 0, "AI: climbs to the operator and warns before striking");
  const target = {...foe.target};
  ctx.player = playerAt(foe.body.coord.x + 75);
  advance(foe.stateTicks);
  check(foe.state === "lunge" && foe.target.x === target.x && foe.target.y === target.y,
    "AI: a lunge keeps the aim shown during its warning");
  advance(14);
  check(foe.state === "recover" && hits === 0, "AI: a dodged lunge spends the attack");
  ctx.player = playerAt(foe.body.coord.x);
  const start = foe.body.coord.x;
  advance(12);
  check(hits === 0 && Math.abs(foe.body.coord.x - start) > 24, "AI: recovery creates space without contact damage");

  const archer = makeEnemy("crossbowman", 2, {x: 240, y: 353});
  ctx.enemies = [archer];
  ctx.round = 2;
  updateEnemy(ctx, archer);
  ctx.projectiles = [{
    kind: "bullet", pos: {x: 140, y: 374}, vel: {x: 10, y: 0},
    ownerIsPlayer: true, damage: 8, ttl: 30, radius: 0, heat: 0,
  }];
  updateEnemy(ctx, archer);
  check(archer.body.jumpHeld, "AI: an archer can dodge an incoming shot");

  ctx.projectiles = [];
  ctx.player = playerAt(700);
  ctx.enemies = [680, 720].map(x => makeEnemy("crossbowman", 2, {x, y: 353}));
  const shots: number[] = [];
  ctx.shoot = shot => { shots.push(shot.pos.x - ctx.player.center().x); };
  for (let tick = 0; tick < 220; tick++)
    for (const e of ctx.enemies) updateEnemy(ctx, e);
  check(shots.some(x => x < -165) && shots.some(x => x > 165),
    "AI: pinned archers retreat and open opposing lines of fire");

  ctx.player = new Body({x: 810, y: 1013}, {x: 24, y: 42}, 100);
  const pos = spawnPosition(ctx.field, ctx.player, [], "spearman", 1, 0, .5);
  const guard = makeEnemy("spearman", 1, pos);
  check(pos.y > 700 && Math.abs(pos.x - ctx.player.coord.x) > 200 && !ctx.field.isSolidRect(guard.body.boundingBox),
    "AI: reinforcements find open terrain on the operator's level");
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURES`);
if (failures > 0)
  process.exit(1);

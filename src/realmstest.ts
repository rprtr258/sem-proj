// Run with bun src/realmstest.ts
import {strict as assert} from "node:assert";
import {Field, MAT_STONE} from "./field.ts";
import {Body} from "./body.ts";
import {RunState} from "./wand.ts";
import {World} from "./world.ts";
import {takePerk,choices} from "./perks.ts";

const p = {x: 256,y: 224};
const far = {x: 816,y: 144};
{
  const field = new Field();
  const above = {x:p.x,y:p.y-24};
  const g = field.gravityAt(above).y;
  field.sculpt(p,24,"cohesion",1,"set");
  assert.equal(field.materialAt(p),MAT_STONE);
  assert.ok(field.isSolid(p));
  assert.ok(field.gravityAt(above).y > g);
  const falling = new Body({x:p.x-12,y:p.y-90},{x:24,y:42},10);
  for (let i=0;i<20;i++) falling.update(field);
  assert.ok(falling.onGround);
  field.sculpt(p,42,"heat",290,"set");
  for (let i=0;i<24;i++) { field.tick(); falling.update(field); }
  assert.ok(!field.isSolid(p));
  assert.ok(falling.center().y > p.y);
}

{
  const f = new Field();
  const b = new Body({x:p.x-12,y:p.y-21},{x:24,y:42},100);
  f.sculpt(p,90,"gravityY",-1,"set");
  f.sculpt(p,90,"metric",2,"set");
  b.goRight();
  b.update(f);
  assert.equal(b.center().x,p.x+14);
  assert.equal(b.center().y,p.y-2);
  b.stopRight();
  f.link(b.center(),far);
  b.update(f);
  b.update(f);
  assert.equal(b.center().x,far.x);
  assert.ok(!b.teleport(f,{x:194,y:399}));
  f.sculpt(p,40,"heat",72);
  f.sculpt(p,40,"water",1);
  f.tick();
  assert.ok(f.temperatureAt(far)>1 && f.moistureAt(far)>0);
}

for (const biome of [0,1,2] as const) {
  const run = new RunState();
  run.biome = biome;
  const w = World.training(run);
  const target = w.enemies[0].body;
  const y = target.center().y;
  w.field.sculpt(target.center(),162,"gravityY",-1,"scale");
  for (let i=0;i<12;i++) w.update();
  assert.ok(target.center().y < y-30);
  assert.ok(!run.hpLostThisRound);
  for (const round of [1,2,3,4,5]) {
    const arena = new World(new Field(biome),run,round);
    assert.ok(!arena.field.isSolidRect(arena.player.boundingBox));
    assert.equal(arena.player.center().y > 540, round >= 3);
  }
}

{
  const run = new RunState();
  for (run.round=2;run.round<=5;run.round++) {
    const options = choices(run);
    assert.equal(options.length,3);
    assert.ok(takePerk(run,options[0]));
    assert.ok(!takePerk(run,options[1]));
  }
  assert.equal(new Set(run.perks).size,4);
  assert.equal(run.hp,135);
  assert.equal(run.maxMana,140);
  assert.equal(run.speed,8.5);
  assert.equal(run.regen,2);
}
console.log("PASS  induced platforms, gravity, portals, dummy physics, all realm spawns and perks");

// Run with bun src/liquidtest.ts
import {strict as assert} from "node:assert";
import {Field, FIELD_CELL, MAT_ICE} from "./field.ts";

// Isolate the experiment from the hot and cold vents in the starting pools.
function tank() {
  const f = new Field();
  f.sources.length = 0;
  return f;
}

function advance(f: Field, ticks: number) {
  for (let n = 0; n < ticks; n++) f.tick();
}

function mass(f: Field) {
  let total = 0;
  for (const m of f.waterField) {
    assert.ok(m >= 0 && m <= 1);
    total += m;
  }
  return total;
}

function sample(f: Field, left: number, top: number, right: number, bottom: number) {
  let sum = 0;
  for (let x = left; x < right; x += FIELD_CELL)
    for (let y = top; y < bottom; y += FIELD_CELL)
      sum += f.waterAt({x,y});
  return sum;
}

// Two communicating vessels on the left platform. Pressure must push
// water *up* past the top of the passage before we open the floor.
{
  const f = tank();
  for (let y = 316; y < 396; y += FIELD_CELL) {
    for (const x of [156,200,244]) f.sculpt({x,y}, FIELD_CELL, "cohesion", 1, "set");
    if (y >= 340)
      for (let x = 160; x < 200; x += FIELD_CELL) f.sculpt({x,y}, FIELD_CELL, "water", 1);
  }
  const initial = mass(f);
  advance(f, 10);
  assert.equal(sample(f, 204,316,244,396), 0);
  f.carve({x:200, y:392}, 4);
  advance(f, 90);
  assert.ok(sample(f, 212,364,240,384) > 5);
  assert.equal(sample(f, 180,412,284,484), 0);
  f.carve({x:224, y:404}, 12);
  advance(f, 20);
  assert.ok(sample(f, 180,412,284,484) > 20);
  assert.ok(Math.abs(mass(f) - initial) < .001);
}

const drop = {x:212, y:200};
for (const [gravity, scale, top] of [[1,1,244], [-1,1,100], [1,.25,192]]) {
  const f = tank();
  f.sculpt(drop, 24, "water", 1);
  f.sculpt(drop, 220, "gravityY", gravity, "set");
  f.sculpt(drop, 220, "metric", scale, "set");
  const amount = sample(f, 180,168,248,232);
  advance(f, 20);
  assert.ok(sample(f, 180,top,248,top+56) > amount * .9);
}

{
  const f = tank();
  f.sculpt(drop, 24, "water", 1);
  f.sculpt(drop, 100, "heat", -35, "set");
  advance(f, 12);
  assert.equal(f.materialAt(drop), MAT_ICE);
  assert.equal(f.waterAt(drop), 1);
  f.sculpt(drop, 100, "heat", 40, "set");
  advance(f, 24);
  assert.ok(f.waterAt(drop) < .01);
  assert.ok(sample(f, 172,248,252,336) > 30);
}
console.log("PASS  hydraulic head, solid barriers, drainage, conserved volume, reversed gravity, metric, freeze and thaw");

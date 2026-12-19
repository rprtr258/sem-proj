import type {World, Effect, Projectile} from "./world.ts";
import type {Vec2} from "./types.ts";
import {FIELD_ORIGIN, FIELD_CELL, FIELD_COLS} from "./field.ts";
import {ARCHETYPES} from "./enemies.ts";
import {spellIconImage} from "./icons.ts";

type Ctx = CanvasRenderingContext2D;
const tau = Math.PI * 2;
const sun = "#ffb453", ice = "#65f6ff", pink = "#ff6d98", lilac = "#c38aff";

// Reuse soft halos so additive light costs one blit per source.
const lights = new Map<string, HTMLCanvasElement>();
export function light(c: Ctx, p: Vec2, r: number, color: string) {
  let src = lights.get(color);
  if (!src) {
    src = document.createElement("canvas");
    src.width = src.height = 64;
    const ctx = src.getContext("2d")!;
    const fade = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    fade.addColorStop(0, color + "99");
    fade.addColorStop(.38, color + "42");
    fade.addColorStop(1, color + "00");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 64, 64);
    lights.set(color, src);
  }
  c.drawImage(src, Math.round(p.x - r), Math.round(p.y - r), r * 2, r * 2);
}

function dot(c: Ctx, x: number, y: number, size: number) {
  c.fillRect(Math.floor(x / 2) * 2, Math.floor(y / 2) * 2, size, size);
}

function orbit(c: Ctx, p: Vec2, r: number, color: string, start = 0, sweep = tau, size = 2) {
  c.fillStyle = color;
  const n = Math.ceil(r * sweep / size);
  for (let i = 0; i < n; i++) {
    const a = start + i * sweep / n;
    dot(c, p.x + Math.cos(a) * r, p.y + Math.sin(a) * r, size);
  }
}

function beam(c: Ctx, start: Vec2, end: Vec2, color: string, width: number, jitter = 0) {
  const n = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 1.8);
  c.fillStyle = color;
  for (let i = 0; i < n; i++) {
    const f = i / n;
    const j = jitter * Math.sin(Math.PI * f) * Math.sin(i * .43);
    dot(c, start.x + (end.x - start.x) * f + j - width / 2, start.y + (end.y - start.y) * f - j - width / 2, width);
  }
}

function projectile(c: Ctx, pr: Projectile, ticks: number) {
  const {kind, vel, pos} = pr;
  const hue = !pr.ownerIsPlayer ? "#ff404a" : kind === "heatbolt" ? "#ff9325" :
    kind === "grenade" ? "#bd53ff" : kind === "iceshard" ? ice :
      kind === "blink" ? "#38ffdc" : kind === "drill" ? sun : "#59cbff";
  const size = kind === "grenade" ? 6 : pr.ownerIsPlayer ? 3 : 5;
  for (let i = 8; i > 0; i--) {
    c.globalAlpha = (9 - i) / 12;
    c.fillStyle = hue;
    const f = i * .56;
    const width = Math.max(2, size * 2 - i);
    dot(c, pos.x - vel.x * f - width / 2, pos.y - vel.y * f - width / 2, width);
    if (i % 2 && (kind === "heatbolt" || kind === "iceshard"))
      dot(c, pos.x - vel.x * f + Math.sin(ticks + i) * 8, pos.y - vel.y * f + Math.cos(ticks + i) * 10, 2);
  }
  c.globalAlpha = 1;
  light(c, pos, size * 5, hue);
  orbit(c, pos, size, hue, 0, tau, 4);
  c.fillStyle = "#fffde6";
  dot(c, pos.x - size + 1, pos.y - size + 1, size * 2 - 2);
  if (kind === "grenade")
    orbit(c, pos, 10, lilac, ticks * .25, Math.PI);
  if (kind === "blink") {
    // Paired crescents match the gate's otherwise stationary silhouette.
    for (let side = 0; side < 2; side++)
      orbit(c, pos, 9 + Math.sin(ticks * .3) * 2, hue, ticks * .3 + Math.PI * side, 1.8);
    c.fillStyle = "#ebffff";
    for (let i = 1; i <= 3; i++) {
      const x = pos.x - i * vel.x, y = pos.y - i * vel.y;
      const r = 1 + (ticks + i * 2) % 4;
      c.fillRect(Math.round(x) - r, Math.round(y), r * 2 + 1, 1);
      c.fillRect(Math.round(x), Math.round(y) - r, 1, r * 2 + 1);
    }
  } else if (kind === "drill") {
    const heading = Math.atan2(vel.y, vel.x);
    for (let i = 0; i < 10; i++) {
      const a = i * tau / 10 + ticks * .4;
      orbit(c, pos, pr.radius * .65, hue, a, .31, 3);
      const age = (ticks + 7 * i) % 9;
      c.fillStyle = i % 2 ? sun : "#ffef97";
      dot(c, pos.x + Math.cos(a) * pr.radius - age * 4 * Math.cos(heading),
        pos.y + Math.sin(a) * pr.radius - age * 4 * Math.sin(heading), 2);
    }
  }
}

function effect(c: Ctx, fx: Effect, ticks: number, caster: Vec2) {
  const {kind, pos: p, from, radius: r, ttl, power} = fx;
  const spin = ticks * .12;
  if (kind === "rune" && fx.rune) {
    const f = Math.max(0, ttl / 26);
    const hue = fx.rune === "mend" ? "#52ff94" : fx.rune === "furnace" ? sun :
      fx.rune === "blink" || fx.rune === "flood" ? ice : lilac;
    c.save();
    c.globalAlpha = f * .48;
    orbit(c, p, r, hue);
    c.globalAlpha = Math.sqrt(f);
    for (let i = 0; i < 8; i++) {
      const a = i * tau / 8 + spin * .25;
      orbit(c, p, r - 3, hue, a, .35);
      orbit(c, p, r + 1, "#ffefd1", a, .04, 3);
    }
    const crest = {x: Math.round(p.x), y: Math.round(p.y - 17 - 21 * (1 - f))};
    light(c, crest, 29, hue);
    c.globalCompositeOperation = "source-over";
    const icon = spellIconImage(fx.rune);
    if (icon.naturalWidth) c.drawImage(icon, crest.x - 12, crest.y - 12, 25, 25);
    c.restore();
  } else if (kind === "impact" || kind === "implosion") {
    const hue = kind === "implosion" ? ice : power > 0 ? sun : power < 0 ? ice : lilac;
    const f = Math.min(1, ttl / 10);
    const radius = r * (kind === "implosion" ? f : Math.sqrt(1 - f));
    c.globalAlpha = Math.sqrt(f);
    light(c, p, r, hue);
    orbit(c, p, radius, hue, 0, tau, 4);
    for (let i = 0; i < 10; i++) {
      const a = i * tau / 10 + spin * .1;
      const d = radius * (1.12 + .18 * Math.cos(i * 13));
      orbit(c, p, d, "#fff9ec", a, .13);
    }
    c.globalAlpha = 1;
  } else if (kind === "arc" || kind === "laserfx") {
    if (!from) return;
    const arc = kind === "arc";
    const jitter = arc ? 9 * Math.sin(ticks) : 0;
    const hue = arc ? "#42bbff" : "#ff478e";
    beam(c, from, p, hue + "36", 14, jitter);
    beam(c, from, p, hue, 6, jitter);
    beam(c, from, p, "#fffbe6", 2, jitter);
    if (arc || power > 0) light(c, p, 36, hue);
  } else if (kind === "well" || kind === "vortex") {
    const well = kind === "well";
    const hue = well ? lilac : "#66e6ff";
    light(c, p, r, hue);
    for (let arm = 0; arm < 3; arm++) {
      for (let step = 0; step < 56; step++) {
        const f = step / 56;
        const a = spin * 1.6 + arm * tau / 3 + f * 4;
        const radius = r * (1 - f);
        c.fillStyle = step % 8 === 0 ? "#fff" : hue;
        dot(c, p.x + Math.cos(a) * radius, p.y + Math.sin(a) * radius, step % 8 === 0 ? 4 : 2);
      }
    }
    if (well) {
      c.globalCompositeOperation = "source-over";
      c.fillStyle = "#12081f";
      for (let y = -12; y <= 12; y += 2) {
        const dx = Math.round(Math.sqrt(144 - y * y));
        c.fillRect(Math.round(p.x - dx), Math.round(p.y + y), dx * 2, 2);
      }
      orbit(c, p, 14, lilac);
      c.globalCompositeOperation = "lighter";
    }
  } else if (kind === "pump") {
    orbit(c, p, r, ice);
    orbit(c, caster, 24, sun);
    for (let n = 0; n < 12; n++) {
      const f = ((ticks / 2 + n * 5) % 60) / 60;
      const x = p.x + (caster.x - p.x) * f, y = p.y + (caster.y - p.y) * f;
      c.fillStyle = f > .5 ? sun : ice;
      dot(c, x, y + Math.sin(f * 12 + spin) * 6, 4);
    }
  } else if (kind === "pulse") {
    const f = (ttl % 12) / 12;
    orbit(c, p, r, lilac + "88");
    orbit(c, p, r * (Math.floor(ttl / 12) % 2 ? 1 - f : f), ice, 0, tau, 4);
  } else if (kind === "ward") {
    orbit(c, p, r, "#46ffcb99");
    for (let i = 0; i < 6; i++)
      orbit(c, p, r - 4, ice, spin + i * tau / 6, .56, 4);
  } else if (kind === "echo") {
    orbit(c, p, 16, lilac);
    orbit(c, p, 20, "#fffbe2", spin, tau * ttl / 16);
  } else if (kind === "mine") {
    for (let i = 0; i < 8; i++)
      orbit(c, p, r, sun, i * tau / 8, .35);
    light(c, p, 24, sun);
    c.fillStyle = "#ffedb9";
    for (let y = -7; y < 8; y += 2)
      c.fillRect(p.x - 8 + Math.abs(y), p.y + y, 16 - 2 * Math.abs(y), 2);
  }
}

function portal(c: Ctx, pos: Vec2, i: number, ticks: number) {
  // Both ends share their colour, but the cores spiral in opposite senses.
  const hue = [ice, lilac, sun, pink][Math.floor(i / 2) % 4];
  const spin = ticks * .07 * (i % 2 ? -1 : 1);
  c.save();
  c.globalCompositeOperation = "source-over";
  c.fillStyle = "#080521cf";
  for (let y = -23; y <= 23; y += 2) {
    const r = Math.round(Math.sqrt(24 ** 2 - y ** 2));
    c.fillRect(Math.round(pos.x) - r, Math.round(pos.y) + y - 1, r * 2, 2);
  }
  c.globalCompositeOperation = "lighter";
  orbit(c, pos, 24, hue);
  for (let k = 0; k < 3; k++) {
    const a = k * tau / 3 + spin;
    orbit(c, pos, 27, hue, a, 1.15);
    orbit(c, pos, 22, "#f7e7ff", a + 1.09, .12, 4);
    for (let j = 0; j < 11; j++) {
      const r = 20 - j * 1.6;
      c.globalAlpha = .8 - j * .07;
      c.fillStyle = hue;
      dot(c, pos.x + r * Math.cos(a + j * .17), pos.y + r * Math.sin(a + j * .17), 2);
    }
    c.globalAlpha = 1;
  }
  c.restore();
}

export function drawMagic(c: Ctx, w: World, heatmap: boolean) {
  c.save();
  if (heatmap) {
    // Leave the measured samples visible under area effects.
    for (const p of w.field.portals) orbit(c, p, 24, "#fff5ff");
  } else {
    c.globalCompositeOperation = "lighter";
    const player = w.player.center();
    w.field.portals.forEach((p, i) => portal(c, p, i, w.ticks));
    for (const fx of w.effects)
      effect(c, fx, w.ticks, player);
  }
  c.lineWidth = 1;
  for (const pr of w.projectiles) {
    if (!w.run.debug || !w.run.debugField) projectile(c, pr, w.ticks);
    else {
      c.strokeStyle = pr.ownerIsPlayer ? ice : pink;
      c.strokeRect(pr.pos.x - 3, pr.pos.y - 3, 6, 6);
    }
  }
  c.restore();
}

// Warning geometry is the locked attack geometry, including the final endpoint.
export function drawWarnings(c: Ctx, w: World) {
  if (w.practice) return;
  for (const e of w.enemies) {
    if (e.state !== "windup") continue;
    const {radius, windup} = ARCHETYPES[e.archetype];
    const f = 1 - e.stateTicks / windup;
    const p = e.body.center(), q = e.target;
    const hue = f > .72 ? "#ffdc87" : pink;
    light(c, p, 46, "#ff2445");
    if (radius) {
      c.fillStyle = "#ff254d32";
      for (let y = -radius; y < radius; y += 6) {
        const x = Math.sqrt(radius * radius - y * y);
        c.fillRect(q.x - x, q.y + y, x * 2, 3);
      }
      orbit(c, q, radius, "#ff406b", 0, tau, 4);
      orbit(c, q, radius * (1 - f), hue);
    } else {
      beam(c, p, q, "#ff325540", 8);
      const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / 10);
      c.fillStyle = hue;
      for (let i = 0; i < n; i++) {
        const u = (i + (w.ticks % 6) / 6) / n;
        dot(c, p.x + (q.x - p.x) * u, p.y + (q.y - p.y) * u, 4);
      }
      orbit(c, q, 12, hue);
    }
    const y = Math.max(20, e.body.coord.y - 24);
    c.fillStyle = "#180723";
    c.fillRect(p.x - 6, y - 9, 12, 17);
    c.fillStyle = hue;
    c.fillRect(p.x - 2, y - 8, 4, 9);
    c.fillRect(p.x - 2, y + 3, 4, 4);
    c.fillRect(p.x - 18, y + 11, 36 * f, 2);
  }
}

// A source is a socket in the stone. Its crystal or turbine identifies the
// input; the moving particles above it sample the resulting local wind.
export function drawSources(c: Ctx, w: World) {
  const {field, ticks} = w;
  for (const source of field.sources) {
    const {pos, power, active} = source;
    const gx = Math.floor((pos.x - FIELD_ORIGIN.x) / FIELD_CELL);
    const gy = Math.floor((pos.y - FIELD_ORIGIN.y) / FIELD_CELL);
    if (!field.baseField[gy * FIELD_COLS + gx]) continue;
    const draft = source.kind === "draft";
    const hue = !active ? "#696184" : draft ? "#5dffd7" : power < 0 ? ice : "#ff9361";
    const bright = !active ? "#9188af" : power < 0 || draft ? "#dcffff" : "#ffefaf";
    const strength = active ? Math.min(1, Math.abs(power)) : 0;
    c.save();
    c.translate(Math.round(pos.x), Math.round(pos.y));
    if (strength) {
      c.globalCompositeOperation = "lighter";
      const r = (draft ? 55 : 44) + 3 * Math.sin(ticks * .15);
      c.globalAlpha = .3 + strength * .7;
      light(c, {x: 0, y: -7}, r, hue);
      if (draft) {
        // Broken ribbons trace the entire column, fading at the extremes.
        for (let j = 0; j < 26; j++) {
          const age = (ticks * (1 + j % 3) + j * 43) % 192;
          const h = power < 0 ? age : 192 - age;
          const offset = (j * 29 % 82) - 41;
          const v = field.velocityAt({x: pos.x + offset, y: pos.y - h});
          const x = offset + v.x * 6 + Math.sin(h / 24 + j) * 4;
          c.globalAlpha = Math.sin(h * Math.PI / 192) * Math.min(.86, Math.abs(v.y) + .1);
          c.fillStyle = j % 3 ? hue : bright;
          for (let n = 0; n < 7; n++)
            dot(c, x - n * v.x, -h - n * v.y * 1.5, 2);
        }
        // Chevron direction is fixed by the generator, even if a nearby vortex
        // bends the flow in flight.
        for (let j = 0; j < 3; j++) {
          const h = 16 + (ticks * (power < 0 ? 1 : -1) % 144 + j * 48 + 144) % 144;
          c.globalAlpha = .4 * strength * Math.sin((h - 16) * Math.PI / 144);
          c.fillStyle = hue;
          for (let n = -5; n <= 5; n++)
            dot(c, n * 2, -h - Math.sign(power) * Math.abs(n), 2);
        }
      } else {
        for (let j = 0; j < 15; j++) {
          const f = ((ticks + j * 13) % 36) / 36;
          const x = (1 + f) * ((j * 17) % 33 - 16);
          const y = -f * (32 + j % 4 * 6);
          const v = field.velocityAt({x: pos.x + x, y: pos.y + y});
          c.fillStyle = j % 2 ? hue : bright;
          c.globalAlpha = (1 - f) * strength;
          dot(c, x + v.x * 7, y + v.y * 7, 2);
        }
      }
      c.globalAlpha = 1;
      c.globalCompositeOperation = "source-over";
    }

    // Chamfered bezel, inset grate and luminous rails.
    c.fillStyle = "#0d0923";
    c.fillRect(-30, 0, 60, 12);
    c.fillRect(-26, -2, 52, 16);
    c.fillStyle = "#554681";
    c.fillRect(-24, 10, 48, 2);
    for (const side of [-1, 1]) {
      c.save();
      c.scale(side, 1);
      c.fillStyle = "#9689c7";
      c.fillRect(25, 0, 5, 8);
      c.fillRect(23, -2, 5, 4);
      c.fillStyle = "#f3dbb9";
      c.fillRect(25, -2, 3, 2);
      c.fillStyle = hue;
      c.fillRect(9, 0, 13, 2);
      for (let k = 0; k < 3; k++) {
        c.fillStyle = "#605894";
        c.fillRect(12 + k * 4, 3, 2, 5);
        c.fillStyle = active ? hue : "#352a4d";
        c.fillRect(12 + k * 4, 4, 2, 2);
      }
      c.restore();
    }
    if (draft) {
      const axle = {x: 0, y: 4};
      orbit(c, axle, 10, "#0b0823", 0, tau, 4);
      orbit(c, axle, 10, "#968bcd");
      for (let j = 0; j < 4; j++) {
        const a = j * tau / 4 + (active ? ticks * .16 * Math.sign(power) : 0);
        for (let n = 2; n < 9; n += 2) {
          c.fillStyle = n < 5 ? "#59528d" : hue;
          dot(c, Math.cos(a + n * .09) * n, 4 + Math.sin(a + n * .09) * n, 3);
        }
      }
      c.fillStyle = bright;
      c.fillRect(-2, 2, 4, 4);
    } else {
      const y = active ? Math.round(2 * Math.sin(ticks * .13)) : 2;
      for (let i = -10; i <= 10; i += 2) {
        const half = 7 - Math.floor(Math.abs(i) / 2);
        c.fillStyle = "#160f29";
        c.fillRect(-half - 2, y + i - 6, half * 2 + 4, 2);
        c.fillStyle = hue;
        c.fillRect(-half, y + i - 6, half * 2, 2);
        c.fillStyle = i < 0 ? bright : "#100a3455";
        c.fillRect(-half, y + i - 6, half, 2);
      }
      c.fillStyle = bright;
      c.fillRect(-1, y - 10, 2, 9);
      c.fillRect(-5, y - 6, 10, 2);
    }
    c.restore();
  }
}

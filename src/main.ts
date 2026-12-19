import {Field} from "./field.ts";
import {World} from "./world.ts";
import {RunState, previewCast} from "./wand.ts";
import {WAVES} from "./enemies.ts";
import {Shop} from "./shop.ts";
import {Renderer, GAME_W, GAME_H, DEBUG_FIELDS} from "./renderer.ts";
import {Ui, saveScore, Screen} from "./ui.ts";
import {binding} from "./settings.ts";
import {chime} from "./sound.ts";

function main() {
  const canvas = document.getElementById("game") as HTMLCanvasElement;
  const renderer = new Renderer(canvas);
  let run = new RunState(), shop = new Shop();
  let world: World | null = null;
  let unranked = false;
  let screen: Screen = "menu";
  let pointer: {x: number; y: number} | null = null;
  let firing = false, nextCast = 0;
  let acc = 0, lastTime = 0;

  function fit() {
    renderer.fitWindow();
    canvas.style.width = `${GAME_W * renderer.scale}px`;
    canvas.style.height = `${GAME_H * renderer.scale}px`;
  }
  window.addEventListener("resize", fit);
  fit();

  function release() {
    firing = false;
    if (!world) return;
    world.player.stopLeft();
    world.player.stopRight();
    world.player.jumpHeld = false;
  }

  const ui = new Ui({
    start() {
      run = Object.assign(new RunState(), {debug:run.debug,debugField:run.debugField});
      unranked = run.debug;
      shop = new Shop();
      startRound(true);
    },
    menu: () => show("menu"),
    fight: () => startRound(false),
    test: () => startRound(true),
    back: () => startRound(true),
    inventory: () => show(screen === "hub" ? (world?.practice ? "practice" : "arena") : "hub"),
    realm: () => {
      run.biome = run.biome === 0 ? 1 : run.biome === 1 ? 2 : 0;
      startRound(true);
    },
    resume: () => show(world?.practice ? "practice" : "arena"),
    retry: () => startRound(false),
  });

  function show(next: Screen) {
    release();
    acc = 0;
    screen = next;
    if (screen === "menu") world = null;
    ui.combat = !!world && !world.practice;
    ui.show(screen, run, shop);
  }

  function startRound(practice: boolean) {
    if (!practice && world?.practice && !previewCast(run.activeWandObj,run.maxMana)) {
      show("hub");
      return;
    }
    if (!practice && !previewCast(run.activeWandObj,run.maxMana)) {
      const valid = run.wands.findIndex(w => previewCast(w,run.maxMana));
      if (valid >= 0) run.activeWand = valid;
    }
    run.mana = run.maxMana;
    for (const w of run.wands) w.cursor = 0;
    world = practice ? World.training(run) : new World(new Field(run.biome), run, run.round);
    // The live bench shares wand edits, stats and gold. Combat always
    // starts in a fresh copy of the selected realm.
    if (practice) world.run = run;
    nextCast = 0;
    renderer.render(world);
    show(practice ? "practice" : "splash");
  }

  function finishRound() {
    const outcome = world!.outcome!;
    if (outcome.won) {
      const reward = 50 + (outcome.hpLost ? 0 : 10);
      run.gold += reward;
      run.stars.push(outcome.stars);
      ui.reward = reward + outcome.goldEarned;
      run.round++;
      chime(330, 1320, 0.44);
      if (run.round <= WAVES.length) {
        run.biome = run.biome === 0 ? 1 : run.biome === 1 ? 2 : 0;
        shop.resetAfterBattle();
        run.resetCombatState();
        show("result");
        return;
      }
    } else {
      run.attempts--;
      chime(230, 44, 0.5);
      if (run.attempts > 0) {
        show("death");
        return;
      }
    }
    if (!unranked && !run.imported) saveScore({stars: run.totalStars(), cleared: run.roundsCleared(), date: new Date().toISOString().slice(0, 10)});
    show("runend");
  }

  const playing = () => screen === "arena" || screen === "practice";
  function select(index: number) {
    if (!run.wands[index] || run.activeWand === index) return;
    run.activeWand = index;
    chime(420,680);
    if (screen === "practice" || screen === "hub") ui.show(screen,run,shop);
  }

  function input(code: string, down: boolean, shift = false): boolean {
    const action = binding(code);
    if (!action || !world) return false;
    if (!down) {
      if (action === "cast") firing = false;
      if (action === "left") world.player.stopLeft();
      if (action === "right") world.player.stopRight();
      if (action === "fly") world.player.jumpHeld = false;
      return true;
    }
    if (ui.modal.open) return false;
    if (action === "pause") {
      if (screen === "splash" && !run.diedThisRound) startRound(true);
      else if (screen === "hub" || screen === "pause") show(world.practice ? "practice" : "arena");
      else if (playing()) show("pause");
      return true;
    }
    if (action === "inventory" && (playing() || screen === "hub")) {
      show(screen === "hub" ? (world.practice ? "practice" : "arena") : "hub");
      return true;
    }
    if (!playing() && screen !== "hub") return false;
    if (action === "first" || action === "second" || action === "third") {
      select(["first","second","third"].indexOf(action));
      return true;
    }
    if (!playing()) return false;
    switch (action) {
      case "cast": firing = true; aim(world); cast(world); break;
      case "left": world.player.goLeft(); break;
      case "right": world.player.goRight(); break;
      case "fly": world.player.jumpHeld = true; break;
      case "next": case "prev":
        select((run.activeWand + (action === "next" ? 1 : -1) + run.wands.length) % run.wands.length);
        break;
      case "inspect": world.showVectors = !world.showVectors; break;
      case "debug":
        run.debug = !run.debug;
        if (world.practice) ui.show("practice",run,shop);
        break;
      case "freeze":
        if (run.debug) world.frozen = !world.frozen;
        break;
      case "step":
        if (run.debug) {
          world.frozen = true;
          acc = 20;
        }
        break;
      case "layer":
        if (run.debug) {
          const count = DEBUG_FIELDS.length;
          run.debugField = (run.debugField + (shift ? -1 : 1) + count) % count;
        }
        break;
      case "reset": if (world.practice) startRound(true); break;
      default: return false;
    }
    return true;
  }
  document.addEventListener("keydown", e => {
    if (ui.modal.open || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.repeat) {
      if (binding(e.code)) e.preventDefault();
      return;
    }
    if (input(e.code,true,e.shiftKey)) e.preventDefault();
    else if (!playing() && (e.code === "Enter" || e.code === "Space") && e.target === document.body) {
      e.preventDefault();
      document.querySelector<HTMLButtonElement>("#ui [data-primary]")?.click();
    }
  });
  document.addEventListener("keyup", e => input(e.code,false));
  window.addEventListener("wheel", e => {
    if (!playing() || ui.modal.open || !e.deltaY || e.ctrlKey) return;
    const code = e.deltaY > 0 ? "WheelDown" : "WheelUp";
    if (input(code,true,e.shiftKey)) {
      input(code,false);
      e.preventDefault();
    }
  },{passive:false});
  ui.modal.addEventListener("close",release);
  window.addEventListener("blur", () => {
    release();
    if (screen === "arena") show("pause");
  });

  function aim(w: World) {
    if (pointer) w.mouse = renderer.toGame(pointer.x, pointer.y, canvas);
  }
  function cast(w: World) {
    if (w.ticks < nextCast || !w.castNext(w.mouse)) return;
    chime(820, 160, 0.125);
    nextCast = w.ticks + 10;
  }
  canvas.addEventListener("pointermove", e => {
    pointer = {x: e.clientX, y: e.clientY};
  });
  canvas.addEventListener("pointerdown", e => {
    if (!playing()) return;
    pointer = {x:e.clientX,y:e.clientY};
    if (input("Mouse"+e.button,true,e.shiftKey)) e.preventDefault();
  });
  window.addEventListener("pointerup", e => input("Mouse"+e.button,false));
  canvas.addEventListener("pointerleave", () => { firing = false; });
  canvas.addEventListener("contextmenu", e => e.preventDefault());

  function gameLoop(timestamp: number) {
    const dt = Math.min(timestamp - lastTime, 60);
    lastTime = timestamp;
    if (run.debug) unranked = true;
    if (world && playing() && !ui.modal.open) {
      if (!run.debug) world.frozen = false;
      if (!world.frozen) acc += dt;
      aim(world);
      while (acc >= 20 && !world.outcome) {
        acc -= 20;
        if (firing) cast(world);
        const hp = world.player.health;
        world.update();
        if (hp - world.player.health >= 2) chime(140, 50, 0.2);
      }
      renderer.track(world);
      aim(world);
      renderer.render(world);
      if (world.practice) ui.moveShop(renderer.cameraX,renderer.cameraY);
      if (world.outcome) finishRound();
    }
    requestAnimationFrame(gameLoop);
  }

  show("menu");
  requestAnimationFrame(gameLoop);
  Object.assign(window, {__m1: {get run() { return run; }, get shop() { return shop; }, getWorld: () => world}});
}

document.addEventListener("DOMContentLoaded", main);

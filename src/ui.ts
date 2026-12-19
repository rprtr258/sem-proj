import {RunState, previewCast, previewWand, wandPrice, Wand} from "./wand.ts";
import {Shop, slotPrice} from "./shop.ts";
import {SPELLS, spellById, SpellDef} from "./spells.ts";
import {spellIconSvg} from "./icons.ts";
import {encodeBuild, decodeBuild} from "./buildcode.ts";
import {t, pick, getLang, setLang, Lang} from "./i18n.ts";
import {ARCHETYPES, WAVES} from "./enemies.ts";
import {chime, enabled, toggleSound} from "./sound.ts";

import {key, configure, languageButtons} from "./settings.ts";
import {bestiary} from "./bestiary.ts";
import {choices, PERKS, takePerk} from "./perks.ts";

type Actions = Record<"start" | "menu" | "fight" | "test" | "back" | "resume" | "retry" | "inventory" | "realm", () => void>;
export type Screen = "menu" | "hub" | "splash" | "arena" | "practice" | "pause" | "result" | "death" | "runend";

const SCORES_KEY = "noita_autobattler_scores_v1";
type ScoreEntry = {stars: number; cleared: number; date: string};

function scores(): ScoreEntry[] {
  try {
    const data = JSON.parse(localStorage.getItem(SCORES_KEY) ?? "[]") as ScoreEntry[];
    return data.filter(s => Number.isInteger(s.stars) && Number.isInteger(s.cleared)
      && /^\d{4}-\d{2}-\d{2}$/.test(s.date));
  } catch {
    return [];
  }
}

export function saveScore(entry: ScoreEntry) {
  const best = [...scores(), entry].sort((a, b) => b.stars - a.stars || b.cleared - a.cleared);
  localStorage.setItem(SCORES_KEY, JSON.stringify(best.slice(0, 10)));
}

// Each cell in relics.webp is one original 128px sprite.
function relic(index: number) {
  return `<i class="relic" aria-hidden="true" style="background-position:${index % 3 * 50}% ${Math.floor(index / 3) * 50}%"></i>`;
}

function button(action: string, label: string, icon?: number, primary = false, disabled = false) {
  return `<button id="${action}" ${primary ? "class=primary data-primary" : ""} ${disabled ? "disabled" : ""}>
    ${icon === undefined ? "" : relic(icon)}${label}</button>`;
}

const settingsTitle = () => pick({ru:"Настройки",en:"Settings"});
const realms = [{ru:"Обсерватория",en:"Observatory"},{ru:"Цитадель",en:"Citadel"},{ru:"Гроты",en:"Grottoes"}];

function tools() {
  return `<div class="tools"><button id="settings">⚙ ${settingsTitle()}</button><button id="sound" title="${t("menu.sound")}" aria-label="${t("menu.sound")}" aria-pressed="${enabled}">
    <svg viewBox="0 0 24 24" width="21" height="21"><path fill="currentColor" d="M2 9h4l6-5v16l-6-5H2z"/>
    <path d="${enabled ? "M15 8q4 4 0 8M18 5q7 7 0 14" : "M15 9l6 6m0-6-6 6"}" stroke="currentColor" fill="none" stroke-width="2"/></svg></button>
    ${languageButtons()}</div>`;
}

function details(id: string) {
  const s = spellById(id)!;
  return `<div class="details ${s.school}">${spellIconSvg(id)}<div>
    <b>${pick(s.name)}</b><small>${t(s.school)} · ${t(s.rarity)} · ${s.mana} ${t("tooltip.mana")}</small>
    <p>${pick(s.desc)}</p></div></div>`;
}

function lineup(round: number) {
  const wave = WAVES[round - 1].flatMap(pack => pack.spawn);
  const roster = new Set(wave.map(group => group.archetype));
  return [...roster].map(id => {
    const count = wave.reduce((n, g) => n + (g.archetype === id ? g.count : 0), 0);
    return `${pick(ARCHETYPES[id].name)} ×${count}`;
  }).join(" · ");
}

function bazaar(run: RunState, shop: Shop) {
  const fixtures = shop.cards.map((card, i) => {
    const cost = shop.cardPrice(card,run);
    const price = `<span class="gold">${relic(3)}${cost}</span>`;
    const attrs = `data-buy="${i}" ${!run.debug && cost > run.gold ? "disabled" : ""}`;
    if (card.kind !== "spell") return `<button ${attrs} title="${card.kind === "wand" ? run.wandSlots + " " + t("shop.wandSlots") : t("shop.expandDesc")}">
      ${card.kind === "wand" ? t("hub.new") : t("hub.expand")}${price}</button>`;
    if (card.sold) return `<div class="sold">${t("shop.sold")}</div>`;
    const spell = spellById(card.spellId)!;
    const label = card.locked ? pick({ru:"Открепить",en:"Unlock"}) :
      pick({ru:"Сохранить при обновлении",en:"Keep on reroll and next round"});
    return `<article class="${spell.school}" data-spell="${card.spellId}">
      <button class="buy" ${attrs} aria-label="${pick(spell.name)} · ${cost}">${spellIconSvg(card.spellId)}${price}</button>
      <button data-lock="${i}" aria-pressed="${card.locked}" title="${label}" aria-label="${label}">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M4 8V5a4 4 0 0 1 8 0v${card.locked?3:0}M2 8h12v7H2zM8 10v3"/></svg></button>
    </article>`;
  });
  const allLocked = shop.cards.every(c => c.kind !== "spell" || c.locked);
  return `<section class="bazaar">
    <strong>✧　${t("hub.tabShop")}　✧</strong>
    <div class="pedestals">${fixtures.slice(0,4).join("")}</div>
    <div class="fixtures">${fixtures.slice(4).join("")}
    ${button("reroll",`↻ <span class="gold">${relic(3)}${shop.rerollCost}</span>`,undefined,false,
      allLocked || (!run.debug && run.gold < shop.rerollCost))}</div></section>`;
}

function slot(id: string | null, loc: string) {
  const s = id && spellById(id);
  return `<button data-loc="${loc}" class="slot ${s ? s.school : "vacant"}"
    ${s ? `data-spell="${s.id}"` : ""} aria-label="${s ? pick(s.name) : t("assembly.emptySlot")}">${s ? spellIconSvg(s.id) : ""}</button>`;
}

function slotUpgrade(w: Wand, i: number, run: RunState) {
  const cost = slotPrice(w.slots.length);
  const label = `${t("assembly.addSlot")} · ${cost} ${t("hub.gold")}`;
  return `<button class="add-slot" data-add-slot="${i}" title="${label}" aria-label="${label}"
    ${!run.debug && run.gold < cost ? "disabled" : ""}>
    <b>+</b><span class="gold">${relic(3)}${cost}</span></button>`;
}

function wand(w: Wand, i: number, run: RunState, combat: boolean) {
  const active = i === run.activeWand;
  const casts = previewWand(w).map(plan => {
    const ids = [...plan.modifiers, plan.spellId];
    if (plan.extra) ids.push(...plan.extra.modifiers ?? [],plan.extra.spellId);
    const chain = ids.map(name => pick(spellById(name)!.name)).join(" + ");
    return `<span class="${plan.mana>run.maxMana?"expensive":""}">${chain} <b>${plan.mana}</b></span>`;
  });
  return `<div class="wand ${active ? "active" : ""}">
    <header><strong>${t("hub.wand")} ${i + 1}</strong>
    ${active ? `<small>◆ ${t("assembly.active")}</small>` : `<button data-activate="${i}">${t("assembly.makeActive")}</button>`}
    ${!combat && run.wands.length > 1 ? `<button data-sell="${i}">${t("assembly.sell")} +${Math.round(wandPrice(w.slots.length)/2)}</button>` : ""}
    </header>
    <div class="slots">${w.slots.map((id, j) => slot(id, i + "/" + j)).join("")}
      ${combat ? "" : slotUpgrade(w,i,run)}</div>
    <div class="sequence">${casts.join(" → ") || (active ? t("hub.invalid") : "")}</div>
  </div>`;
}

type SpellSort = "name" | "mana" | "rarity";
function spellGroups(sort: SpellSort, render: (s: SpellDef) => string) {
  const names = new Intl.Collator(getLang());
  const rarity = ["common","uncommon","rare","epic"];
  const sorted = [...SPELLS].sort((a,b) => {
    const diff = sort === "mana" ? a.mana - b.mana :
      sort === "rarity" ? rarity.indexOf(a.rarity) - rarity.indexOf(b.rarity) : 0;
    return diff || names.compare(pick(a.name),pick(b.name));
  });
  return (["kinetic","heat","emitter","meta"] as const).map(school => {
    const group = sorted.filter(s => s.school === school);
    return `<section class="spell-group ${school}"><h3>${t(school)} <span>${group.length}</span></h3>
      <div>${group.map(render).join("")}</div></section>`;
  }).join("");
}

function library(sort: SpellSort) {
  const labels = {name:t("library.name"),mana:t("tooltip.mana"),rarity:t("library.rarity")};
  return `<div class="library">
    <label>${t("library.sort")}<select id="sort-spells">
    ${Object.entries(labels).map(([id,label]) => `<option value="${id}" ${sort===id?"selected":""}>${label}</option>`).join("")}
    </select></label>
    ${spellGroups(sort, s => `<button data-grant="${s.id}" data-spell="${s.id}" aria-label="${pick(s.name)}"
      class="${s.school}">${spellIconSvg(s.id)}</button>`)}
  </div>`;
}

function hub(run: RunState, combat: boolean, sort: SpellSort) {
  const valid = previewCast(run.activeWandObj,run.maxMana);
  return `<section class="workshop">
    <header class="status">
      <h1>${t("hub.workshop")}</h1>
      <span class="round">${t("hub.round")} ${run.round} / ${WAVES.length}</span>
      <span title="${t("hub.attempts")}">${relic(4).repeat(run.attempts)}</span>
      <span class="gold" title="${t("hub.gold")}">${relic(3)}<b id="gold">${run.debug?"∞":run.gold}</b></span>
      ${tools()}
    </header>
    <div class="panes">
      <section class="panel bench">
        <header>${relic(0)}<h2>${t("hub.tabAssembly")}</h2>
          ${combat?"":button("code",t("assembly.export"))}</header>
        <div class="roster">${run.wands.map((w, i) => wand(w, i, run, combat)).join("")}</div>
        <header>${relic(1)}<h2>${t("hub.tabInventory")}</h2>${button("stash", t("hub.stash"))}</header>
        <div class="bag" data-loc="bag">${run.inventory.map((id, j) => slot(id, "inv/" + j)).join("") || t("hub.drop")}</div>
        <p>${t("hub.sort")} ${t("hub.effect")}</p>
      </section>
      <section class="panel scout">
        <header>${relic(8)}<h2>${pick(realms[run.biome])}</h2>${button("book", t("menu.guide"))}</header>
        <div class="attributes">♥ ${run.hp} (+${run.regen}/s)　✦ ${run.maxMana} (+${Math.round(run.manaRegen*50)}/s)　➤ ${run.speed}</div>
        ${run.perks.map(i=>`<p>${relic(PERKS[i].icon)} ${pick(PERKS[i])}</p>`).join("")}
        ${run.debug ? library(sort) : bestiary(run.round)}
      </section>
    </div>
    <footer><div><small>${t("hub.incoming")}</small>${lineup(run.round)}</div>
      ${valid?"":t("hub.invalid")}${button("inventory", t("menu.resume")+" ["+key("inventory")+"]",0,true)}
    </footer>
  </section>`;
}

// Inventory and wand slots share a click-to-swap / drag-to-swap model.
function runeLocation(run: RunState, key: string) {
  const [list, index] = key.split("/");
  return {slots: list === "inv" ? run.inventory : run.wands[Number(list)].slots, index: Number(index)};
}

export function moveRune(run: RunState, from: string, to: string) {
  if (from === to || from === "bag") return;
  const a = runeLocation(run, from);
  const rune = a.slots[a.index];
  if (!rune) return;
  if (to === "bag") {
    if (a.slots === run.inventory) return;
    run.inventory.push(rune);
    a.slots[a.index] = null;
  } else {
    const b = runeLocation(run, to);
    const old = b.slots[b.index];
    b.slots[b.index] = rune;
    if (!old && a.slots === run.inventory) a.slots.splice(a.index, 1);
    else a.slots[a.index] = old;
  }
}

export class Ui {
  private root = document.getElementById("ui")!;
  private canvas = document.getElementById("game")!;
  private tip = document.getElementById("tooltip")!;
  modal = document.getElementById("modal") as HTMLDialogElement;
  reward = 0;
  combat = false;
  private sort: SpellSort = "name";
  private shopEl?: HTMLElement | null;

  private camera = {x: 0, y: 0};
  moveShop(x: number, y: number) {
    this.camera.x = x;
    this.camera.y = y;
    if (this.shopEl) {
      this.shopEl.style.left = (24-x)/9.6 + "%";
      this.shopEl.style.top = (144-y)/5.4 + "%";
    }
  }
  private selected = "";
  private drag?: {
    item: HTMLElement; pointer: number; x: number; y: number;
    origin?: HTMLElement; target?: HTMLElement;
  };

  constructor(private actions: Actions) {
    document.addEventListener("click", e => {
      if ((e.target as Element).closest("button:not(:disabled)")) chime(440, 590, 0.06);
    }, true);
    document.addEventListener("pointermove", e => {
      const drag = this.drag;
      if (!drag || e.pointerId !== drag.pointer) return;
      if (!drag.origin && drag.item.dataset.spell && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) {
        // Lift the actual rune. Keep its place in the grid until drop or cancel.
        const origin = document.createElement("span");
        origin.className = "slot vacant";
        origin.dataset.loc = drag.item.dataset.loc;
        this.root.setPointerCapture(e.pointerId);
        drag.item.replaceWith(origin);
        drag.origin = origin;
        drag.item.classList.add("carried");
        document.body.appendChild(drag.item);
        this.tip.hidden = true;
      }
      if (drag.origin) {
        drag.item.style.left = e.clientX + "px";
        drag.item.style.top = e.clientY + "px";
        const target = this.dropTarget(e);
        if (target !== drag.target) {
          drag.target?.classList.remove("drop-target");
          drag.target = target;
          target?.classList.add("drop-target");
        }
      }
    });
    document.addEventListener("keydown", e => {
      if (this.drag && e.code === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.cancel();
      }
    }, true);
    window.addEventListener("pointercancel", () => this.cancel());
    window.addEventListener("blur", () => this.cancel());
  }

  private dropTarget(e: PointerEvent) {
    return document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-loc]") ?? undefined;
  }

  private endDrag() {
    const drag = this.drag;
    this.drag = undefined;
    if (!drag?.origin) return;
    drag.target?.classList.remove("drop-target");
    drag.item.classList.remove("carried");
    drag.item.style.removeProperty("left");
    drag.item.style.removeProperty("top");
    drag.origin.replaceWith(drag.item);
    if (this.root.hasPointerCapture(drag.pointer)) this.root.releasePointerCapture(drag.pointer);
  }

  cancel() {
    this.endDrag();
    this.selected = "";
    this.tip.hidden = true;
    this.root.querySelector(".selected")?.classList.remove("selected");
    this.root.querySelector("#stash")?.setAttribute("hidden", "");
  }

  private popup(html: string) {
    this.tip.hidden = true;
    this.modal.innerHTML = `<button id="close" aria-label="${t("menu.close")}">×</button><div class="scroll">${html}</div>`;
    this.modal.querySelector("button")!.onclick = () => this.modal.close();
    this.modal.showModal();
  }

  private book() {
    this.popup(`<h2>${relic(1)}${t("menu.guide")}</h2><p>${t("menu.intro")}</p>
      <p>${t("hub.effect")} ${t("hint.heat")}</p>
      <input type="search" placeholder="${pick({ru:"Найти руну, эффект или школу",en:"Find a rune, effect or school"})}">
      <div class="catalog">${spellGroups(this.sort, s => details(s.id))}</div>`);
    this.modal.querySelector("input")!.oninput = e => {
      const term = (e.target as HTMLInputElement).value.trim().toLowerCase();
      for (const group of this.modal.querySelectorAll<HTMLElement>(".spell-group")) {
        let matches = 0;
        for (const item of group.querySelectorAll<HTMLElement>(".details")) {
          item.hidden = !item.textContent?.toLowerCase().includes(term);
          if (!item.hidden) matches++;
        }
        group.hidden = !matches;
        group.querySelector("h3 span")!.textContent = String(matches);
      }
    };
  }

  private codes(run: RunState, refresh: () => void) {
    this.popup(`<h2>${t("assembly.export")}</h2><p class="notice">${pick({ru:"Импорт заменит сборку и отключит рекорды до конца забега.",en:"Import replaces your build and disables scores for this run."})}</p><textarea id="nacode" placeholder="NA1:…"></textarea>
      <div class="row">${button("naexport", t("assembly.exportBtn"))}${button("naimport", t("assembly.importBtn"))}</div><p></p>`);
    const field = this.modal.querySelector("textarea")!;
    this.modal.querySelector<HTMLButtonElement>("#naexport")!.onclick = () => {
      field.value = encodeBuild(run);
      field.select();
    };
    this.modal.querySelector<HTMLButtonElement>("#naimport")!.onclick = () => {
      const decoded = decodeBuild(field.value.trim());
      if (!decoded) {
        this.modal.querySelector(".notice")!.textContent = t("assembly.importBad");
        return;
      }
      run.wands = decoded.wands;
      run.wandSlots = decoded.wandSlots;
      run.imported = true;
      run.activeWand = decoded.active;
      run.inventory = decoded.inv;
      this.modal.close();
      refresh();
    };
  }

  show(screen: Screen, run: RunState, shop: Shop) {
    this.cancel();
    this.modal.close();
    document.documentElement.lang = getLang();
    const root = this.root;
    this.canvas.hidden = ["menu","runend"].includes(screen);
    this.shopEl = null;
    root.className = screen;
    root.innerHTML = "";
    root.onclick = null;
    root.onpointerdown = null;
    root.onpointermove = null;
    document.onpointerup = null;
    const frame = (html: string) => `<section class="panel summary">${html}</section>`;
    const back = button("back", t("hub.return"));
    const stars = run.stars.at(-1) ?? 0;
    switch (screen) {
      case "arena": return;
      case "menu":
        root.innerHTML = `${tools()}<div class="motes">${Array.from({length: 34}, (_, i) =>
          `<i style="left:${(i * 43) % 100}%;animation-delay:-${i * 1.6}s;animation-duration:${8+i%6}s"></i>`).join("")}</div>
          <section class="title">
            <h1 aria-label="${t("menu.title")}"><span>MAGNUM</span><span>OPUS</span></h1>
            <div class="filigree" aria-hidden="true"><i></i><b>✧</b><i></i></div>
            <nav>${button("start",t("menu.start"),0,true)}${button("book",t("menu.guide"),1)}${button("scores",t("menu.scores"),2)}</nav>
          </section>`;
        break;
      case "hub":
        root.innerHTML = hub(run, this.combat, this.sort);
        this.assembly(run, shop);
        break;
      case "practice": {
        const valid = previewCast(run.activeWandObj,run.maxMana);
        root.innerHTML = `${bazaar(run,shop)}
          <aside>${button("realm",pick(realms[run.biome])+" ⇄")}${button("test", t("hub.reset"))}
          ${button("settings","⚙")}</aside>
          <div class="dock">${button("inventory",t("hub.tabInventory"),1)}
          ${valid ? "" : `<span>${t("hub.invalid")}</span>`}
          ${button("fight",t("hub.startRound")+" "+run.round,8,true,!valid)}</div>`;
        this.shopEl = root.querySelector(".bazaar");
        this.moveShop(this.camera.x,this.camera.y);
        root.onpointermove = this.tooltip;
        root.onpointerleave = () => this.tip.hidden = true;
        root.querySelector("#settings")!.setAttribute("aria-label",settingsTitle());
        root.querySelector("#reroll")!.setAttribute("title",t("shop.reroll"));
        break;
      }
      case "splash":
        root.innerHTML = frame(`<h2>${relic(8)}${t("hub.round")} ${run.round}</h2><p>${lineup(run.round)}</p>
          <p>${t("hint.dodge")}</p><div class="row">${run.diedThisRound?"":back}${button("resume", t("splash.go"),8,true)}</div>`);
        break;
      case "pause":
        root.innerHTML = frame(`<h2>${t("menu.pause")}</h2>${tools()}
          <div class="row">${button("quit",t("menu.back"))}${button("resume",t("menu.resume"),0,true)}</div>`);
        break;
      case "result":
        root.innerHTML = frame(`<h2>${t("result.victory")}</h2><div class="stars">${"★".repeat(stars)}${"☆".repeat(3-stars)}</div>
          <p>${t("result.gold")} <span class="gold">${relic(3)}+${this.reward}</span></p>
          ${stars === 3 ? `<p>${t("result.noHpBonus")}</p>` : ""}<h3>${pick({ru:"Выберите дар",en:"Choose a perk"})}</h3>
          ${choices(run).map(i=>`<button data-perk="${i}">${relic(PERKS[i].icon)}${pick(PERKS[i])}</button>`).join("")}`);
        break;
      case "death":
        root.innerHTML = frame(`<h2>${t("death.title")}</h2><p>${t("death.attemptsLeft")} ${relic(4).repeat(run.attempts)}</p>
          <p>${t("hint.dodge")}</p>${button("retry",t("death.retry"),8,true)}`);
        break;
      case "runend":
        root.innerHTML = frame(`<h2>${relic(2)}${t(run.attempts ? "runend.won" : "runend.title")}</h2>
          <div class="stars">★ ${run.totalStars()} / ${WAVES.length*3}</div>
          <p>${t("runend.cleared")} ${run.roundsCleared()} / ${WAVES.length}</p>
          <div class="row">${button("menu", t("menu.back"))}${button("start", t("runend.again"),0,true)}</div>`);
        break;
    }
    const refresh = () => {
      const offsets = Array.from(root.querySelectorAll(".panel, .workshop"), el => el.scrollTop);
      this.show(screen, run, shop);
      root.querySelectorAll(".panel, .workshop").forEach((el, i) => el.scrollTop = offsets[i]);
    };
    root.onclick = e => {
      const btn = (e.target as Element).closest("button");
      if (!btn || btn.disabled) return;
      const {lang, buy, activate, sell} = btn.dataset;
      const {addSlot} = btn.dataset;
      if (addSlot !== undefined && screen === "hub" && !this.combat) {
        if (shop.buySlot(+addSlot,run)) refresh();
        return;
      }
      const {lock,perk,grant} = btn.dataset;
      if (lock) { shop.toggleLock(+lock); refresh(); return; }
      if (perk && takePerk(run,+perk)) { this.actions.back(); return; }
      if (run.debug && grant) { run.inventory.push(grant); refresh(); return; }
      if (lang) { setLang(lang as Lang); refresh(); return; }
      if (buy) { shop.buy(+buy,run); refresh(); return; }
      if (activate) { run.activeWand = +activate; refresh(); return; }
      if (sell) { shop.sellWand(+sell,run); refresh(); return; }
      switch (btn.id) {
        case "settings":
          this.popup("");
          configure(this.modal,run);
          this.modal.addEventListener("close",() => {
            if (root.className === screen) refresh();
          },{once:true});
          break;
        case "sound": toggleSound(); refresh(); break;
        case "book": this.book(); break;
        case "scores":
          this.popup(`<h2>${relic(2)}${t("menu.scores")}</h2>${scores().map(s =>
            `<p class="score"><b>★ ${s.stars}</b> ${s.date} · ${t("hub.round")} ${s.cleared}/5</p>`
          ).join("") || `<p>${t("menu.scoresEmpty")}</p>`}`);
          break;
        case "quit":
          this.popup(`<h2>${t("menu.quit")}</h2>${button("confirm",t("menu.back"))}`);
          this.modal.querySelector<HTMLButtonElement>("#confirm")!.onclick = this.actions.menu;
          break;
        case "code": this.codes(run, refresh); break;
        case "reroll": shop.reroll(run); refresh(); break;
        case "stash": if (this.selected) moveRune(run, this.selected, "bag"); refresh(); break;
        default: if (Object.hasOwn(this.actions, btn.id)) this.actions[btn.id as keyof Actions]();
      }
    };
  }

  private assembly(run: RunState, shop: Shop) {
    const root = this.root;
    const sort = root.querySelector<HTMLSelectElement>("#sort-spells");
    if (sort) sort.onchange = () => {
      this.sort = sort.value as SpellSort;
      const bench = root.querySelector(".bench")!.scrollTop;
      this.show("hub",run,shop);
      root.querySelector(".bench")!.scrollTop = bench;
    };
    const stash = root.querySelector<HTMLButtonElement>("#stash")!;
    stash.hidden = true;
    const place = (from: string, to: string) => {
      if (from && to) {
        moveRune(run, from, to);
        chime(610, 900);
        const bench = root.querySelector(".bench")!.scrollTop;
        this.show("hub", run, shop);
        root.querySelector(".bench")!.scrollTop = bench;
      } else this.cancel();
    };
    const choose = (item: HTMLElement) => {
      const loc = item.dataset.loc!;
      if (this.selected) place(this.selected, loc);
      else if (item.dataset.spell) {
        this.selected = loc;
        item.classList.add("selected");
        stash.hidden = loc.startsWith("inv");
      }
    };
    root.querySelectorAll<HTMLElement>(".slot").forEach(item => {
      item.onclick = e => { if (!e.detail) choose(item); };
      item.onpointerleave = () => this.tip.hidden = true;
    });
    root.onpointerdown = e => {
      const item = (e.target as Element).closest<HTMLElement>("[data-loc]");
      if (e.button || !item || this.drag || (!item.dataset.spell && !this.selected)) return;
      this.drag = {item, pointer: e.pointerId, x: e.clientX, y: e.clientY};
      e.preventDefault();
    };
    document.onpointerup = e => {
      const drag = this.drag;
      if (!drag || e.pointerId !== drag.pointer) return;
      const target = this.dropTarget(e);
      this.endDrag();
      if (!target || target === drag.origin) return this.cancel();
      if (drag.origin) place(drag.item.dataset.loc!, target.dataset.loc!);
      else if (target === drag.item) choose(target);
      else this.cancel();
    };
    root.onpointermove = this.tooltip;
  }
  private tooltip = (e: PointerEvent) => {
      const id = (e.target as Element).closest<HTMLElement>("[data-spell]")?.dataset.spell;
      if (!id || this.drag?.origin) { this.tip.hidden = true; return; }
      this.tip.innerHTML = details(id);
      this.tip.hidden = false;
      this.tip.style.left = Math.min(innerWidth - this.tip.offsetWidth - 8, e.clientX + 16) + "px";
      this.tip.style.top = Math.min(innerHeight - this.tip.offsetHeight - 8, e.clientY + 16) + "px";
  };
}

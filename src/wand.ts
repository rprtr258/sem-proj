import {spellById} from "./spells.ts";

// Mana instead of overheat (old Character system): mana 100, regen 0.8/tick
export const MANA_MAX = 100;
export const MANA_REGEN_PER_TICK = 0.8;

export type Wand = {
  slots: (string | null)[];
  cursor: number; // next spell to cast; wands fire spells sequentially
};

export type Payload = {spellId: string; slot: number; modifiers?: string[]};
export type CastPlan = {spellId: string; slot: number; modifiers: string[]; mana: number; extra?: Payload};

// Compile a full cycle, so an action loaded as a payload is never also fired
// independently. Binding works across empty slots and the end of the wand.
export function previewWand({slots}: Wand): CastPlan[] {
  const actions: CastPlan[] = [];
  let pending: string[] = [];
  for (let slot = 0; slot < slots.length; slot++) {
    const spell = spellById(slots[slot] ?? "");
    if (!spell) continue;
    if (spell.school === "meta") {
      pending.push(spell.id);
      continue;
    }
    actions.push({spellId: spell.id, slot, modifiers: pending, mana: spell.mana});
    pending = [];
  }
  if (!actions.length) return [];
  actions[0].modifiers.unshift(...pending);
  const binding = (id: string) => id === "trigger" || id === "duet";
  const paired = (a: CastPlan) => a.modifiers.some(binding);
  // Start after an unbound action to leave wraparound pairs intact.
  const start = actions.findIndex(a => !paired(a)) + 1;
  const order = [...actions.slice(start), ...actions.slice(0, start)];
  const groups: CastPlan[] = [];
  for (let i = 0; i < order.length; i++) {
    const a = order[i];
    // Operators can appear once per action. If multiple binding operators
    // precede the same carrier, the one nearest the action takes precedence.
    const binder = a.modifiers.findLast(binding);
    const payload = binder && order[i + 1];
    a.modifiers = [...new Set(a.modifiers.filter(id => !binding(id) || (payload && id === binder)))];
    for (const id of a.modifiers) a.mana += spellById(id)!.mana;
    if (payload) {
      i++;
      const mods = [...new Set(payload.modifiers.filter(id => !binding(id)))];
      a.extra = {spellId: payload.spellId, slot: payload.slot};
      if (mods.length) a.extra.modifiers = mods;
      a.mana += payload.mana;
      for (const id of mods) a.mana += spellById(id)!.mana;
    }
    groups.push(a);
  }
  return groups.sort((a, b) => a.slot - b.slot);
}

// Skip permanently unaffordable groups. Temporary mana shortages still
// pause the sequence until the next complete cast has recharged.
export function previewCast(wand: Wand, maxMana = Infinity): CastPlan | null {
  const groups = previewWand(wand).filter(a => a.mana <= maxMana);
  return groups.find(a => a.slot >= wand.cursor) ?? groups[0] ?? null;
}

export const WAND_PRICE: Record<number, number> = {4: 60, 6: 140, 8: 260};

// tier price for any slot count: the table covers 4/6/8, beyond that +120
// per extra +2 slots (10 → 380, 12 → 500, …)
export function wandPrice(size: number): number {
  size = Math.max(4, Math.ceil(size / 2) * 2);
  return WAND_PRICE[size] ?? WAND_PRICE[8] + 120 * ((size - 8) / 2);
}

// Everything that persists across a run: economy, roster, attempts, score.
// Lives outside the combat World so shop/assembly screens can edit it while
// no arena exists.
export class RunState {
  gold = 150;
  attempts = 3;
  round = 1; // rounds are 1..5; incremented after each victory
  hp = 100;
  regen = 0;
  speed = 7;
  maxMana = MANA_MAX;
  manaRegen = MANA_REGEN_PER_TICK;
  imported = false;
  debug = false;
  debugField = 0;
  biome: 0 | 1 | 2 = 0;
  perks: number[] = [];
  mana = MANA_MAX;
  activeWand = 0;
  wands: Wand[] = [{slots: ["bullet", "compression_sphere", null, null], cursor: 0}];
  inventory: string[] = ["echo", "trigger", "blink", "antigravity", "bridge"];
  // global slot count: raised by the shop expand card, inherited by every
  // newly bought wand
  wandSlots = 4;

  stars: number[] = []; // per round, 1..3
  hpLostThisRound = false;
  diedThisRound = false;

  addWand(): void {
    this.wands.push({slots: Array(this.wandSlots).fill(null), cursor: 0});
  }

  get activeWandObj(): Wand {
    return this.wands[this.activeWand];
  }

  tickMana(): void {
    this.mana = Math.min(this.maxMana, this.mana + this.manaRegen);
  }

  resetCombatState(): void {
    this.mana = this.maxMana;
    this.hpLostThisRound = false;
    this.diedThisRound = false;
  }

  // Operators and action spend mana atomically. A dry wand stays on this cast.
  castNext(wandIdx: number): CastPlan | null {
    const wand = this.wands[wandIdx];
    const plan = previewCast(wand, this.maxMana);
    if (!plan || this.mana < plan.mana)
      return null;
    this.mana -= plan.mana;
    wand.cursor = ((plan.extra?.slot ?? plan.slot) + 1) % wand.slots.length;
    return plan;
  }

  totalStars(): number {
    return this.stars.reduce((a, b) => a + b, 0);
  }

  roundsCleared(): number {
    return this.stars.filter(s => s > 0).length;
  }
}

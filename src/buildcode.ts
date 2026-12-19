import {RunState, Wand} from "./wand.ts";
import {SPELLS} from "./spells.ts";

// NA1 build code (GDD §7.9): "NA1:" + base64(JSON) describing wands, slots
// and inventory so a run can be shared/re-entered.
type NA1 = {
  v: 1;
  active: number;
  wandSlots?: number; // Base capacity of new wands, excluding individual upgrades.
  wands: {slots: (string | null)[]}[];
  inv: string[];
};

// Bound pasted input before allocating any decoded arrays. The format has
// no wand tier cap and older codes can contain wands of different lengths.
const MAX_CODE_LENGTH = 64 * 1024;
const spellIds = new Set(SPELLS.map(s => s.id));

function isSpell(id: unknown): id is string {
  return typeof id === "string" && spellIds.has(id);
}

function toBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes)
    bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64(s: string): string {
  const bin = atob(s);
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeBuild(run: RunState): string {
  const data: NA1 = {
    v: 1,
    active: run.activeWand,
    wandSlots: run.wandSlots,
    wands: run.wands.map(w => ({slots: [...w.slots]})),
    inv: [...run.inventory],
  };
  return "NA1:" + toBase64(JSON.stringify(data));
}

// replace the run's roster on success; return null on malformed input
export function decodeBuild(code: string): {active: number; wands: Wand[]; wandSlots: number; inv: string[]} | null {
  try {
    if (!code.startsWith("NA1:") || code.length > MAX_CODE_LENGTH)
      return null;
    const data = JSON.parse(fromBase64(code.slice(4))) as NA1;
    if (data?.v !== 1 || !Array.isArray(data.wands) || data.wands.length === 0 ||
        !Number.isInteger(data.active) || data.active < 0 || data.active >= data.wands.length ||
        !Array.isArray(data.inv) || !data.inv.every(isSpell))
      return null;
    const wands: Wand[] = [];
    for (const w of data.wands) {
      if (!Array.isArray(w?.slots) || !w.slots.length ||
          !w.slots.every(id => id === null || isSpell(id)))
        return null;
      wands.push({slots: w.slots, cursor: 0});
    }
    // Older builds stored only the wand sizes. Preserve their tier calculation.
    const largestTier = Math.max(4,...wands.map(w => Math.ceil(w.slots.length / 2) * 2));
    const wandSlots = data.wandSlots === undefined ? largestTier : data.wandSlots;
    if (!Number.isInteger(wandSlots) || wandSlots < 4 || wandSlots % 2 || wandSlots > largestTier)
      return null;
    return {active: data.active, wands, wandSlots, inv: data.inv};
  } catch {
    return null;
  }
}

import type {RunState} from "./wand.ts";

export const PERKS = [
  {ru:"Сердце титана · +35 здоровья", en:"Titan heart · +35 health", icon:4, apply:(r: RunState) => r.hp += 35},
  {ru:"Живая кровь · +2 здоровья/с", en:"Living blood · +2 health/s", icon:7, apply:(r: RunState) => r.regen += 2},
  {ru:"Резервуар · +40 маны", en:"Reservoir · +40 mana", icon:1, apply:(r: RunState) => r.maxMana += 40},
  {ru:"Перелив · +15 маны/с", en:"Overflow · +15 mana/s", icon:6, apply:(r: RunState) => r.manaRegen += .3},
  {ru:"Ртуть · +1,5 к скорости", en:"Quicksilver · +1.5 speed", icon:8, apply:(r: RunState) => r.speed += 1.5},
  {ru:"Гравировка · +2 слота всем", en:"Engraving · +2 slots per wand", icon:0, apply:(r: RunState) => {
    r.wandSlots += 2;
    for (const w of r.wands) w.slots.push(null,null);
  }},
];

export function choices(run: RunState) {
  return PERKS.map((_,i) => (i + 2 * (run.round - 2)) % PERKS.length)
    .filter(i => !run.perks.includes(i)).slice(0,3);
}

export function takePerk(run: RunState, i: number) {
  if (!choices(run).includes(i) || run.round !== run.perks.length + 2) return false;
  PERKS[i].apply(run);
  run.perks.push(i);
  return true;
}

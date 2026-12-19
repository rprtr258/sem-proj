import {ARCHETYPES, ArchetypeId, WAVES, dmgScale, hpScale} from "./enemies.ts";
import {pick, t} from "./i18n.ts";
import {spellIconSvg} from "./icons.ts";
import {actorFrame} from "./atlas.ts";

const TACTICS: Record<ArchetypeId, {spell: string; ru: string; en: string}> = {
  spearman: {
    spell: "compression_sphere",
    ru: "Взлетите над копьём. Сферой сжатия стяните врагов в точке, где закончится рывок.",
    en: "Fly over the charge. Cast Compression sphere at the end of the dash to pull foes together.",
  },
  swarmer: {
    spell: "chain_arc",
    ru: "Заманите рой к воде. Дальность скачка цепной дуги у воды удваивается.",
    en: "Lure the pack to a pool. Chain arc jumps twice as far near water.",
  },
  crossbowman: {
    spell: "vortex",
    ru: "Когда арбалетчик прицелится, вызовите вихрь на пути болта. Ветер собьёт его с курса.",
    en: "When the archer takes aim, cast Vortex in the bolt’s path to bend its flight.",
  },
  flyer: {
    spell: "ice_needle",
    ru: "Пока летун целится, ударьте ледяной иглой. Холод замедлит пикирование.",
    en: "Hit it with Ice needle while it takes aim. The chill slows its dive.",
  },
  golem: {
    spell: "frost",
    ru: "Выйдите из круга удара. Заморозьте голема — жар и холод наносят ему двойной урон.",
    en: "Dodge the slam, then cast Cold snap. The golem takes double damage from heat and cold.",
  },
  mage_operator: {
    spell: "inversion",
    ru: "Выйдите из круга. Ударьте инверсией по горячему центру, когда враги войдут в него.",
    en: "Leave the circle. Cast Inversion on its hot center when enemies step inside.",
  },
};

const portraits = new Map<ArchetypeId, string>();

export function bestiary(round: number): string {
  const counts = new Map<ArchetypeId, number>();
  for (const pack of WAVES[round - 1])
    for (const {archetype, count} of pack.spawn)
      counts.set(archetype, (counts.get(archetype) ?? 0) + count);

  const choices = [...counts].map(([id, count], i) => {
    const def = ARCHETYPES[id];
    const name = pick(def.name);
    const tip = TACTICS[id];
    if (!portraits.has(id))
      portraits.set(id, actorFrame(id, "windup", 1).toDataURL());
    return `<input type="radio" name="scout" id="scout-${id}" ${i ? "" : "checked"}
        aria-label="${name} ×${count}" aria-describedby="tactic-${id}">
      <label for="scout-${id}" title="${name}"><img alt="" src="${portraits.get(id)}"><b>×${count}</b></label>
      <div class="tactic" id="tactic-${id}">
        <strong>${name}</strong>
        <span>♥ ${Math.round(def.hp * hpScale(round))} · ${t("tooltip.damage")} ${Math.round(def.damage * dmgScale(round))}</span>
        <p data-spell="${tip.spell}">${spellIconSvg(tip.spell)}${pick(tip)}</p>
      </div>`;
  });
  return `<fieldset class="bestiary" style="--foes:${counts.size}">
    <legend><small>${pick({ru: "Тактика боя", en: "Combat tactics"})}</small></legend>
    <div>${choices.join("")}</div>
  </fieldset>`;
}

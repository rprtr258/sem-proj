// UI strings, RU default with EN switch (GDD §7.9). Spell names/descriptions
// live in their defs as {ru, en} pairs — this dict is for UI chrome only.
export type Lang = "ru" | "en";

const STRINGS = {
  "menu.title": {ru: "MAGNUM OPUS", en: "MAGNUM OPUS"},
  "menu.start": {ru: "Начать игру", en: "Start run"},
  "menu.guide": {ru: "Гримуар", en: "Grimoire"},
  "menu.scores": {ru: "Рекорды", en: "High scores"},
  "menu.scoresEmpty": {ru: "Здесь появятся результаты завершённых забегов.", en: "Finish a run to record your first score."},
  "menu.sound": {ru: "Звук", en: "Sound"},
  "menu.back": {ru: "Главное меню", en: "Main menu"},
  "menu.close": {ru: "Закрыть", en: "Close"},
  "menu.quit": {ru: "Завершить забег и вернуться в меню?", en: "End this run and return to the menu?"},
  "menu.pause": {ru: "Пауза", en: "Paused"},
  "menu.resume": {ru: "Продолжить", en: "Resume"},
  "menu.intro": {ru: "Пройдите пять волн за три попытки. Между боями собирайте жезлы и проверяйте их на манекенах.", en: "Clear five waves in three attempts. Build wands and test them on dummies between fights."},
  "hub.workshop": {ru: "Мастерская", en: "Workshop"},
  "hub.test": {ru: "Испытать жезл", en: "Test wand"},
  "hub.reset": {ru: "Сброс", en: "Reset"},
  "hub.return": {ru: "Назад", en: "Back"},
  "hub.incoming": {ru: "Противники", en: "Opponents"},
  "hub.cost": {ru: "Мана за цикл", en: "Mana per cycle"},
  "hub.invalid": {ru: "Добавьте заклинание в активный жезл.", en: "Add an action spell to the active wand."},
  "hub.sort": {ru: "Перетащите руну или выберите её и нажмите на слот.", en: "Drag a rune or select it and click a slot."},
  "hub.effect": {ru: "Операторы меняют следующее заклинание по кругу. Пустые слоты пропускаются.", en: "Operators modify the next spell in the loop. Empty slots are skipped."},
  "hub.stash": {ru: "Снять руну", en: "Unequip rune"},
  "hub.drop": {ru: "Сюда можно перенести руну с жезла", en: "Drop a rune here to unequip it"},
  "hub.wand": {ru: "Жезл", en: "Wand"},
  "hub.new": {ru: "Новый жезл", en: "New wand"},
  "hub.expand": {ru: "+2 слота всем", en: "+2 slots each"},
  "kinetic": {ru: "Кинетика", en: "Kinetic"},
  "heat": {ru: "Тепло", en: "Thermal"},
  "meta": {ru: "Оператор", en: "Operator"},
  "emitter": {ru: "Эмиттер", en: "Emitter"},
  "common": {ru: "Обычное", en: "Common"},
  "uncommon": {ru: "Необычное", en: "Uncommon"},
  "rare": {ru: "Редкое", en: "Rare"},
  "epic": {ru: "Эпическое", en: "Epic"},
  "hint.dodge": {ru: "Уйдите с линии удара, пока враг замахивается. Атакуйте, когда он отступает.", en: "Dodge the marked attack during windup. Strike while the enemy recovers."},
  "hint.heat": {ru: "Жар и холод ранят и вас.", en: "Heat and cold hurt you too."},
  "runend.won": {ru: "Все волны пройдены", en: "All waves cleared"},

  "hub.round": {ru: "Раунд", en: "Round"},
  "hub.attempts": {ru: "Попытки", en: "Attempts"},
  "hub.gold": {ru: "Золото", en: "Gold"},
  "hub.hp": {ru: "Здоровье", en: "Health"},
  "hub.tabShop": {ru: "Магазин", en: "Shop"},
  "hub.tabAssembly": {ru: "Сборка", en: "Assembly"},
  "hub.tabInventory": {ru: "Инвентарь", en: "Inventory"},
  "hub.startRound": {ru: "В бой", en: "Fight"},

  "shop.reroll": {ru: "Переброс", en: "Reroll"},
  "shop.buy": {ru: "Купить", en: "Buy"},
  "shop.sold": {ru: "Продано", en: "Sold"},
  "shop.wandSlots": {ru: "слотов", en: "slots"},
  "shop.expand": {ru: "Расширить жезлы", en: "Expand wands"},
  "shop.expandDesc": {ru: "+2 слота всем жезлам; новые жезлы тоже получат их", en: "+2 slots on all wands; new wands get them too"},
  "shop.spellCount": {ru: "Заклинания", en: "Spells"},

  "assembly.wands": {ru: "Жезлы", en: "Wands"},
  "assembly.emptySlot": {ru: "Пустой слот", en: "Empty slot"},
  "assembly.addSlot": {ru: "Купить слот для этого жезла", en: "Buy one slot for this wand"},
  "library.sort": {ru: "Порядок в школе", en: "Sort within school"},
  "library.name": {ru: "Название", en: "Name"},
  "library.rarity": {ru: "Редкость", en: "Rarity"},
  "assembly.active": {ru: "активный", en: "active"},
  "assembly.makeActive": {ru: "сделать активным", en: "make active"},
  "assembly.sell": {ru: "Продать жезл", en: "Sell wand"},
  "assembly.inventory": {ru: "Инвентарь (перетащите в слот)", en: "Inventory (drag into a slot)"},
  "assembly.export": {ru: "Код билда", en: "Build code"},
  "assembly.exportBtn": {ru: "Экспорт", en: "Export"},
  "assembly.importBtn": {ru: "Импорт", en: "Import"},
  "assembly.importBad": {ru: "Неверный код билда", en: "Invalid build code"},

  "inventory.empty": {ru: "Пусто — купите заклинания в магазине", en: "Empty — buy spells in the shop"},
  "inventory.equipped": {ru: "экипировано", en: "equipped"},

  "tooltip.mana": {ru: "мана", en: "mana"},
  "tooltip.damage": {ru: "урон", en: "damage"},

  "splash.round": {ru: "Раунд", en: "Round"},
  "splash.waveType": {ru: "Волна мобов", en: "Mob wave"},
  "splash.goal": {ru: "Цель: уничтожить всех врагов", en: "Goal: destroy all enemies"},
  "splash.go": {ru: "Начать бой", en: "Begin wave"},

  "result.victory": {ru: "Волна зачищена!", en: "Wave cleared!"},
  "result.stars": {ru: "Звёзды", en: "Stars"},
  "result.gold": {ru: "Золото за волну", en: "Wave gold"},
  "result.noHpBonus": {ru: "+10 — не потерял ни единого HP", en: "+10 — took no damage"},
  "result.continue": {ru: "В мастерскую", en: "Workshop"},

  "death.title": {ru: "Вы пали", en: "You fell"},
  "death.attemptsLeft": {ru: "Осталось попыток", en: "Attempts left"},
  "death.retry": {ru: "Ещё раз", en: "Try again"},

  "runend.title": {ru: "Забег окончен", en: "Run over"},
  "runend.stars": {ru: "Сумма звёзд", en: "Total stars"},
  "runend.best": {ru: "Лучший раунд", en: "Best round"},
  "runend.cleared": {ru: "Раундов пройдено", en: "Rounds cleared"},
  "runend.again": {ru: "Новая игра", en: "New run"},

  "hint.goal": {ru: "Уничтожьте всех врагов", en: "Eliminate all enemies"},
} as const;

export type StringKey = keyof typeof STRINGS;

let lang: Lang = "ru";
// localStorage is browser-only; headless selftest runs without it
if (typeof localStorage !== "undefined") {
  const saved = localStorage.getItem("nab_lang");
  if (saved === "ru" || saved === "en")
    lang = saved;
}

export function getLang(): Lang {
  return lang;
}

export function setLang(l: Lang): void {
  lang = l;
  if (typeof localStorage !== "undefined")
    localStorage.setItem("nab_lang", l);
}

export function t(key: StringKey): string {
  return STRINGS[key][lang];
}

export function pick(pair: {ru: string; en: string}): string {
  return pair[lang];
}

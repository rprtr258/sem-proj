import {getLang, pick, setLang, t} from "./i18n.ts";
import type {RunState} from "./wand.ts";
import {DEBUG_FIELDS} from "./renderer.ts";

const actions = {
  left: ["KeyA","Влево","Left"], right: ["KeyD","Вправо","Right"], fly: ["KeyW","Полёт","Fly"],
  cast: ["Mouse0","Колдовать","Cast"], inventory: ["Tab","Инвентарь","Inventory"],
  first: ["Digit1","Жезл 1","Wand 1"], second: ["Digit2","Жезл 2","Wand 2"], third: ["Digit3","Жезл 3","Wand 3"],
  next: ["WheelDown","Следующий жезл","Next wand"], prev: ["WheelUp","Предыдущий жезл","Previous wand"],
  inspect: ["KeyV","Датчик полей","Field probe"], reset: ["KeyR","Сброс полигона","Reset range"],
  pause: ["Escape","Пауза","Pause"], debug: ["Backquote","Отладка","Debug"],
  layer: ["KeyF","Сменить поле отладки","Cycle debug field"],
  freeze: ["KeyP","Стоп-кадр","Debug freeze"], step: ["Period","Один тик","Debug step"],
};
type Action = keyof typeof actions;
const ids = Object.keys(actions) as Action[];
const defaults = () => Object.fromEntries(ids.map(k => [k,actions[k][0]])) as Record<Action,string>;
let map = defaults();
const storage = "opus.keys.1";
try {
  const saved = JSON.parse(localStorage.getItem(storage) ?? "null");
  if (saved && ids.every(id => typeof saved[id] === "string" && /^[A-Za-z0-9]{1,24}$/.test(saved[id])) && new Set(ids.map(id => saved[id])).size === ids.length)
    map = saved;
} catch { /* No persistent storage in headless mode. */ }

export const binding = (code:string) => ids.find(id => map[id] === code);
export function key(id: Action) {
  return map[id].replace(/^(Digit|Key)/,"").replace("Mouse0",pick({ru:"ЛКМ",en:"LMB"}))
    .replace("Mouse2",pick({ru:"ПКМ",en:"RMB"})).replace("Backquote","`").replace("Escape","Esc");
}

export function languageButtons() {
  return ["ru", "en"].map(lang =>
    `<button data-lang="${lang}" aria-pressed="${getLang() === lang}">${lang.toUpperCase()}</button>`
  ).join("");
}

export function configure(dialog: HTMLDialogElement, run: RunState) {
  const area = dialog.querySelector<HTMLElement>(".scroll")!;
  let waiting: Action | undefined;
  function paint() {
    dialog.querySelector("#close")!.setAttribute("aria-label",t("menu.close"));
    area.innerHTML = `<h2>${pick({ru:"Настройки",en:"Settings"})}</h2>
      <div class="row language">${pick({ru:"Язык",en:"Language"})}
        <div class="tools">${languageButtons()}</div></div>
      <p>${pick({ru:"Выберите действие и нажмите клавишу или кнопку мыши.", en:"Select an action, then press a key or mouse button."})}</p>
      <div class="bindings">${ids.map(id => `<button data-bind="${id}">${pick({ru:actions[id][1],en:actions[id][2]})}<kbd>${waiting === id ? "…" : key(id)}</kbd></button>`).join("")}</div>
      <div class="row"><button id="defaults">${pick({ru:"По умолчанию",en:"Defaults"})}</button>
      <button id="debug" aria-pressed="${run.debug}">${run.debug?"◆":"◇"} ${pick({ru:"Отладка",en:"Debug"})}</button>
      <select aria-label="${pick({ru:"Слой",en:"Layer"})}">${DEBUG_FIELDS.map((f,i)=>`<option value="${i}" ${run.debugField===i?"selected":""}>${pick(f)}</option>`).join("")}</select></div>
      <p>${pick({ru:`В отладке ${key("layer")} переключает поля, Shift + ${key("layer")} возвращает предыдущее.`,
        en:`In debug mode, press ${key("layer")} to cycle fields or Shift + ${key("layer")} to go back.`})}</p>
      <p>${pick({ru:"Отладка открывает все руны и бесконечное золото, показывает хитбоксы и очередь каста. Рекорды отключаются до конца забега.",en:"Debug unlocks all runes and infinite gold, shows hitboxes and cast order, and disables scores for this run."})}</p>`;
    area.querySelector("select")!.onchange = e => {
      run.debugField = +(e.target as HTMLSelectElement).value;
      run.debug = true;
      paint();
    };
  }
  function save() {
    try { localStorage.setItem(storage, JSON.stringify(map)); } catch {}
    waiting = undefined;
    paint();
  }
  area.onclick = e => {
    const button = (e.target as Element).closest("button");
    if (!button) return;
    const lang = button.dataset.lang;
    if (lang === "ru" || lang === "en") {
      setLang(lang);
      document.documentElement.lang = lang;
    }
    if (button.id === "defaults") { map = defaults(); save(); return; }
    if (button.id === "debug") run.debug = !run.debug;
    waiting = button.dataset.bind as Action | undefined;
    paint();
  };
  function bind(e: Event, code: string) {
    if (!waiting || !code || !/^[A-Za-z0-9]{1,24}$/.test(code)) return;
    if (e.type === "pointerdown" && e.target instanceof Element && e.target.closest("#close,#defaults,[data-lang]")) return;
    e.preventDefault();
    e.stopPropagation();
    if (code.startsWith("Wheel") && ["left","right","fly"].includes(waiting)) return;
    const other = binding(code);
    if (other && map[waiting].startsWith("Wheel") && ["left","right","fly"].includes(other)) return;
    if (other) map[other] = map[waiting];
    map[waiting] = code;
    save();
  }
  const controller = new AbortController();
  const options = {signal: controller.signal, capture:true, passive:false};
  document.addEventListener("keydown", e => { if (dialog.open) bind(e,e.code); }, options);
  dialog.addEventListener("pointerdown", e => bind(e,"Mouse"+e.button), options);
  dialog.addEventListener("wheel", e => bind(e,e.deltaY>0?"WheelDown":"WheelUp"), options);
  dialog.addEventListener("contextmenu", e => e.preventDefault(), options);
  dialog.addEventListener("close", () => controller.abort(), {once:true});
  paint();
}

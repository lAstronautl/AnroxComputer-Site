/**
 * «АнКо Idle: смена на станции» — общие для сервера и консоли данные и расчёты.
 * Сервер (src/index.js) хранит состояние и считает прогресс по времени, консоль
 * (_javascript/modules/console/idle.js) теми же функциями показывает его между запросами.
 * Чистые функции, без обращения к базе и к DOM.
 */

export const IDLE_VERSION = 1;
export const BASE_OFFLINE_MS = 4 * 60 * 60 * 1000; // сколько смена идёт без игрока, пока он не заглянет
export const IDLE_MAX_SELL = 1000000000;

// отделы; market — тикер биржи, за курсом которого следуют цены продукции отдела
export const IDLE_SKILLS = [
  { id: 'mining', name: 'Шахта', verb: 'Добыча', desc: 'Кирка, астероид и немного удачи. Руда — основа всего.', market: 'SMIN' },
  { id: 'smelting', name: 'Плавильня', verb: 'Переплавка', desc: 'Руда превращается в листы, слитки и стекло.', market: 'SARD' },
  { id: 'hydro', name: 'Гидропоника', verb: 'Выращивание', desc: 'Лотки, удобрения и терпение. Урожай кормит кухню.', market: 'SUBE' },
  { id: 'kitchen', name: 'Кухня', verb: 'Готовка', desc: 'Из урожая — блюда, которые экипаж купит втридорога.', market: 'SUBE' },
  { id: 'science', name: 'НИО', verb: 'Сборка', desc: 'Из материалов — детали для машин и серверов.', market: 'GAUT' },
  { id: 'crypto', name: 'Майнинг ЕндКоина', verb: 'Майнинг', desc: 'Серверы АнКо считают блоки. Награда — в ЕндКоинах.', market: 'ENDI' }
];

// cat — категория на складе; price — цена в КЕ за штуку до поправки на биржу
export const IDLE_ITEMS = {
  coal: { name: 'Уголь', skill: 'mining', price: 0.2 },
  iron: { name: 'Железная руда', skill: 'mining', price: 0.25 },
  quartz: { name: 'Кварц', skill: 'mining', price: 0.45 },
  silver: { name: 'Серебряная руда', skill: 'mining', price: 0.9 },
  gold: { name: 'Золотая руда', skill: 'mining', price: 1.5 },
  plasma: { name: 'Плазменная руда', skill: 'mining', price: 2.2 },
  uranium: { name: 'Урановая руда', skill: 'mining', price: 3.2 },
  diamond: { name: 'Алмазная руда', skill: 'mining', price: 5 },
  bananium: { name: 'Бананиум', skill: 'mining', price: 8 },

  steel: { name: 'Сталь', skill: 'smelting', price: 1.4 },
  glass: { name: 'Стекло', skill: 'smelting', price: 1.4 },
  silver_ingot: { name: 'Слиток серебра', skill: 'smelting', price: 2.8 },
  gold_ingot: { name: 'Слиток золота', skill: 'smelting', price: 4.5 },
  plasteel: { name: 'Пласталь', skill: 'smelting', price: 8 },
  uglass: { name: 'Урановое стекло', skill: 'smelting', price: 10.5 },
  diamond_gem: { name: 'Огранённый алмаз', skill: 'smelting', price: 14 },
  bananium_sheet: { name: 'Лист бананиума', skill: 'smelting', price: 22 },

  wheat: { name: 'Пшеница', skill: 'hydro', price: 0.3 },
  potato: { name: 'Картофель', skill: 'hydro', price: 0.4 },
  tomato: { name: 'Томат', skill: 'hydro', price: 0.6 },
  carrot: { name: 'Морковь', skill: 'hydro', price: 0.8 },
  corn: { name: 'Кукуруза', skill: 'hydro', price: 1.2 },
  apple: { name: 'Яблоко', skill: 'hydro', price: 1.8 },
  watermelon: { name: 'Арбуз', skill: 'hydro', price: 3 },
  golden_apple: { name: 'Золотое яблоко', skill: 'hydro', price: 7 },

  bread: { name: 'Хлеб', skill: 'kitchen', price: 1.4 },
  fries: { name: 'Картошка фри', skill: 'kitchen', price: 1.1 },
  pizza: { name: 'Пицца «Маргарита»', skill: 'kitchen', price: 3.4 },
  carrot_cake: { name: 'Морковный торт', skill: 'kitchen', price: 4.2 },
  cornbread: { name: 'Кукурузный хлеб', skill: 'kitchen', price: 3.6 },
  apple_pie: { name: 'Яблочный пирог', skill: 'kitchen', price: 8 },
  fruit_bowl: { name: 'Фруктовая тарелка', skill: 'kitchen', price: 13.5 },
  golden_pie: { name: 'Пирог с золотым яблоком', skill: 'kitchen', price: 20 },

  matter_bin: { name: 'Контейнер материи', skill: 'science', price: 4 },
  capacitor: { name: 'Конденсатор', skill: 'science', price: 4 },
  micro_laser: { name: 'Микролазер', skill: 'science', price: 8 },
  scan_module: { name: 'Модуль сканирования', skill: 'science', price: 8.5 },
  cpuboard: { name: 'Процессорная плата', skill: 'science', price: 22 },
  super_capacitor: { name: 'Суперконденсатор', skill: 'science', price: 37 },
  bluespace_bin: { name: 'Блюспейс-контейнер', skill: 'science', price: 63 },

  endshard: { name: 'Осколок ЕндКоина', skill: 'crypto', price: 0.5 },
  endcoin: { name: 'ЕндКоин', skill: 'crypto', price: 3.5 },
  cryptodisk: { name: 'Зашифрованный кошелёк', skill: 'crypto', price: 18 },
  endcoin_gold: { name: 'Золотой ЕндКоин', skill: 'crypto', price: 24 },
  cryptokey: { name: 'Квантовый ключ АнКо', skill: 'crypto', price: 150 }
};

const IDLE_SEC = 1000;

// time — мс на один цикл, xp — опыт за цикл, in / out — что уходит со склада и что приходит
export const IDLE_ACTIONS = [
  { id: 'mine-coal', skill: 'mining', name: 'Уголь', level: 1, time: 3 * IDLE_SEC, xp: 5, in: {}, out: { coal: 1 } },
  { id: 'mine-iron', skill: 'mining', name: 'Железо', level: 1, time: 3 * IDLE_SEC, xp: 6, in: {}, out: { iron: 1 } },
  { id: 'mine-quartz', skill: 'mining', name: 'Кварц', level: 8, time: 4 * IDLE_SEC, xp: 10, in: {}, out: { quartz: 1 } },
  { id: 'mine-silver', skill: 'mining', name: 'Серебро', level: 15, time: 5 * IDLE_SEC, xp: 16, in: {}, out: { silver: 1 } },
  { id: 'mine-gold', skill: 'mining', name: 'Золото', level: 25, time: 6 * IDLE_SEC, xp: 25, in: {}, out: { gold: 1 } },
  { id: 'mine-plasma', skill: 'mining', name: 'Плазма', level: 35, time: 7 * IDLE_SEC, xp: 35, in: {}, out: { plasma: 1 } },
  { id: 'mine-uranium', skill: 'mining', name: 'Уран', level: 45, time: 8 * IDLE_SEC, xp: 48, in: {}, out: { uranium: 1 } },
  { id: 'mine-diamond', skill: 'mining', name: 'Алмазы', level: 55, time: 10 * IDLE_SEC, xp: 70, in: {}, out: { diamond: 1 } },
  { id: 'mine-bananium', skill: 'mining', name: 'Бананиум', level: 65, time: 12 * IDLE_SEC, xp: 90, in: {}, out: { bananium: 1 } },

  { id: 'smelt-steel', skill: 'smelting', name: 'Сталь', level: 1, time: 3 * IDLE_SEC, xp: 6, in: { iron: 2, coal: 1 }, out: { steel: 1 } },
  { id: 'smelt-glass', skill: 'smelting', name: 'Стекло', level: 8, time: 3 * IDLE_SEC, xp: 9, in: { quartz: 2 }, out: { glass: 1 } },
  { id: 'smelt-silver', skill: 'smelting', name: 'Серебро', level: 15, time: 4 * IDLE_SEC, xp: 14, in: { silver: 2 }, out: { silver_ingot: 1 } },
  { id: 'smelt-gold', skill: 'smelting', name: 'Золото', level: 25, time: 4 * IDLE_SEC, xp: 22, in: { gold: 2 }, out: { gold_ingot: 1 } },
  { id: 'smelt-plasteel', skill: 'smelting', name: 'Пласталь', level: 35, time: 5 * IDLE_SEC, xp: 32, in: { steel: 1, plasma: 2 }, out: { plasteel: 1 } },
  { id: 'smelt-uglass', skill: 'smelting', name: 'Урановое стекло', level: 45, time: 5 * IDLE_SEC, xp: 44, in: { glass: 1, uranium: 2 }, out: { uglass: 1 } },
  { id: 'smelt-diamond', skill: 'smelting', name: 'Огранка алмазов', level: 55, time: 6 * IDLE_SEC, xp: 60, in: { diamond: 2 }, out: { diamond_gem: 1 } },
  { id: 'smelt-bananium', skill: 'smelting', name: 'Бананиум', level: 65, time: 7 * IDLE_SEC, xp: 80, in: { bananium: 2 }, out: { bananium_sheet: 1 } },

  { id: 'grow-wheat', skill: 'hydro', name: 'Пшеница', level: 1, time: 4 * IDLE_SEC, xp: 5, in: {}, out: { wheat: 1 } },
  { id: 'grow-potato', skill: 'hydro', name: 'Картофель', level: 5, time: 4 * IDLE_SEC, xp: 7, in: {}, out: { potato: 1 } },
  { id: 'grow-tomato', skill: 'hydro', name: 'Томаты', level: 10, time: 5 * IDLE_SEC, xp: 11, in: {}, out: { tomato: 1 } },
  { id: 'grow-carrot', skill: 'hydro', name: 'Морковь', level: 18, time: 5 * IDLE_SEC, xp: 15, in: {}, out: { carrot: 1 } },
  { id: 'grow-corn', skill: 'hydro', name: 'Кукуруза', level: 26, time: 6 * IDLE_SEC, xp: 22, in: {}, out: { corn: 1 } },
  { id: 'grow-apple', skill: 'hydro', name: 'Яблоня', level: 35, time: 7 * IDLE_SEC, xp: 32, in: {}, out: { apple: 1 } },
  { id: 'grow-watermelon', skill: 'hydro', name: 'Арбузы', level: 45, time: 9 * IDLE_SEC, xp: 48, in: {}, out: { watermelon: 1 } },
  { id: 'grow-golden', skill: 'hydro', name: 'Золотая яблоня', level: 60, time: 12 * IDLE_SEC, xp: 85, in: {}, out: { golden_apple: 1 } },

  { id: 'cook-bread', skill: 'kitchen', name: 'Хлеб', level: 1, time: 4 * IDLE_SEC, xp: 7, in: { wheat: 3 }, out: { bread: 1 } },
  { id: 'cook-fries', skill: 'kitchen', name: 'Картошка фри', level: 6, time: 4 * IDLE_SEC, xp: 9, in: { potato: 2 }, out: { fries: 1 } },
  { id: 'cook-pizza', skill: 'kitchen', name: 'Пицца', level: 15, time: 6 * IDLE_SEC, xp: 18, in: { wheat: 2, tomato: 3 }, out: { pizza: 1 } },
  { id: 'cook-carrotcake', skill: 'kitchen', name: 'Морковный торт', level: 24, time: 7 * IDLE_SEC, xp: 26, in: { wheat: 2, carrot: 3 }, out: { carrot_cake: 1 } },
  { id: 'cook-cornbread', skill: 'kitchen', name: 'Кукурузный хлеб', level: 30, time: 6 * IDLE_SEC, xp: 30, in: { corn: 2, wheat: 1 }, out: { cornbread: 1 } },
  { id: 'cook-applepie', skill: 'kitchen', name: 'Яблочный пирог', level: 40, time: 8 * IDLE_SEC, xp: 42, in: { wheat: 2, apple: 3 }, out: { apple_pie: 1 } },
  { id: 'cook-fruitbowl', skill: 'kitchen', name: 'Фруктовая тарелка', level: 50, time: 9 * IDLE_SEC, xp: 55, in: { watermelon: 2, apple: 2 }, out: { fruit_bowl: 1 } },
  { id: 'cook-goldenpie', skill: 'kitchen', name: 'Золотой пирог', level: 65, time: 10 * IDLE_SEC, xp: 85, in: { wheat: 2, golden_apple: 2 }, out: { golden_pie: 1 } },

  { id: 'build-bin', skill: 'science', name: 'Контейнер материи', level: 1, time: 5 * IDLE_SEC, xp: 10, in: { steel: 2 }, out: { matter_bin: 1 } },
  { id: 'build-capacitor', skill: 'science', name: 'Конденсатор', level: 8, time: 5 * IDLE_SEC, xp: 14, in: { steel: 1, glass: 1 }, out: { capacitor: 1 } },
  { id: 'build-laser', skill: 'science', name: 'Микролазер', level: 16, time: 6 * IDLE_SEC, xp: 22, in: { glass: 2, silver_ingot: 1 }, out: { micro_laser: 1 } },
  { id: 'build-scanner', skill: 'science', name: 'Модуль сканирования', level: 26, time: 7 * IDLE_SEC, xp: 32, in: { gold_ingot: 1, glass: 1 }, out: { scan_module: 1 } },
  { id: 'build-cpu', skill: 'science', name: 'Процессорная плата', level: 36, time: 8 * IDLE_SEC, xp: 45, in: { gold_ingot: 1, silver_ingot: 1, plasteel: 1 }, out: { cpuboard: 1 } },
  { id: 'build-supercap', skill: 'science', name: 'Суперконденсатор', level: 46, time: 9 * IDLE_SEC, xp: 60, in: { plasteel: 2, uglass: 1 }, out: { super_capacitor: 1 } },
  { id: 'build-bluespace', skill: 'science', name: 'Блюспейс-контейнер', level: 58, time: 11 * IDLE_SEC, xp: 85, in: { diamond_gem: 2, plasteel: 1, uglass: 1 }, out: { bluespace_bin: 1 } },

  { id: 'crypto-calc', skill: 'crypto', name: 'Майнинг на калькуляторе', level: 1, time: 8 * IDLE_SEC, xp: 6, in: {}, out: { endshard: 1 } },
  { id: 'crypto-farm', skill: 'crypto', name: 'Ферма на конденсаторах', level: 10, time: 10 * IDLE_SEC, xp: 20, in: { capacitor: 1 }, out: { endcoin: 2 } },
  { id: 'crypto-laser', skill: 'crypto', name: 'Лазерный риг', level: 22, time: 12 * IDLE_SEC, xp: 35, in: { micro_laser: 1, matter_bin: 1 }, out: { cryptodisk: 1 } },
  { id: 'crypto-server', skill: 'crypto', name: 'Серверная ферма', level: 35, time: 15 * IDLE_SEC, xp: 55, in: { cpuboard: 1, scan_module: 1 }, out: { endcoin_gold: 2 } },
  { id: 'crypto-bluespace', skill: 'crypto', name: 'Блюспейс-майнер', level: 50, time: 20 * IDLE_SEC, xp: 90, in: { bluespace_bin: 1, super_capacitor: 1 }, out: { cryptokey: 1 } }
];

// снабжение: покупается за КЕ (и материалы); speed — во сколько раз дольше длится цикл (0.85 = на 15% быстрее)
export const IDLE_UPGRADES = [
  { id: 'handdrill', skill: 'mining', name: 'Ручной бур', level: 10, cost: 1500, items: { steel: 20 }, speed: 0.85 },
  { id: 'orebag', skill: 'mining', name: 'Рудная сумка', level: 25, cost: 5000, items: { silver_ingot: 10 }, speed: 0.85 },
  { id: 'diamonddrill', skill: 'mining', name: 'Алмазный бур', level: 45, cost: 20000, items: { diamond_gem: 10 }, speed: 0.8 },

  { id: 'welder', skill: 'smelting', name: 'Сварочный аппарат', level: 10, cost: 1500, items: { glass: 20 }, speed: 0.85 },
  { id: 'welder2', skill: 'smelting', name: 'Промышленная горелка', level: 25, cost: 5000, items: { gold_ingot: 10 }, speed: 0.85 },
  { id: 'welder3', skill: 'smelting', name: 'Экспериментальная горелка', level: 45, cost: 20000, items: { uglass: 10 }, speed: 0.8 },

  { id: 'shovel', skill: 'hydro', name: 'Лопата', level: 10, cost: 1500, items: { steel: 10 }, speed: 0.85 },
  { id: 'seedext', skill: 'hydro', name: 'Экстрактор семян', level: 25, cost: 5000, items: { capacitor: 5 }, speed: 0.85 },
  { id: 'hydrodisk', skill: 'hydro', name: 'Генетический диск', level: 45, cost: 20000, items: { scan_module: 5 }, speed: 0.8 },

  { id: 'rollingpin', skill: 'kitchen', name: 'Скалка', level: 10, cost: 1500, items: { wheat: 50 }, speed: 0.85 },
  { id: 'microwave', skill: 'kitchen', name: 'Микроволновка', level: 25, cost: 5000, items: { steel: 20, capacitor: 5 }, speed: 0.85 },
  { id: 'grill', skill: 'kitchen', name: 'Электрогриль', level: 45, cost: 20000, items: { plasteel: 10, super_capacitor: 2 }, speed: 0.8 },

  { id: 'rped', skill: 'science', name: 'РПЗД', level: 10, cost: 1500, items: { glass: 20 }, speed: 0.85 },
  { id: 'protolathe', skill: 'science', name: 'Протолат', level: 25, cost: 6000, items: { matter_bin: 10 }, speed: 0.85 },
  { id: 'imprinter', skill: 'science', name: 'Принтер плат', level: 45, cost: 20000, items: { cpuboard: 5 }, speed: 0.8 },

  { id: 'hdd', skill: 'crypto', name: 'Быстрый накопитель', level: 10, cost: 2500, items: { capacitor: 10 }, speed: 0.85 },
  { id: 'server', skill: 'crypto', name: 'Серверная стойка', level: 30, cost: 10000, items: { cpuboard: 5 }, speed: 0.85 },
  { id: 'telecomms', skill: 'crypto', name: 'Телекомы АнКо', level: 50, cost: 40000, items: { super_capacitor: 5 }, speed: 0.8 },

  // без отдела: смена дольше идёт без вас
  { id: 'cell', skill: null, name: 'Резервная батарея', level: 0, cost: 3000, items: {}, offline: 8 * 60 * 60 * 1000 },
  { id: 'cell2', skill: null, name: 'Микрореактор', level: 0, cost: 25000, items: { bluespace_bin: 2 }, offline: 12 * 60 * 60 * 1000 }
];

export const IDLE_SKILL = Object.fromEntries(IDLE_SKILLS.map((skill) => [skill.id, skill]));
export const IDLE_ACTION = Object.fromEntries(IDLE_ACTIONS.map((action) => [action.id, action]));
export const IDLE_UPGRADE = Object.fromEntries(IDLE_UPGRADES.map((upgrade) => [upgrade.id, upgrade]));

/* ---------- уровни ---------- */

export const IDLE_MAX_LEVEL = 99;

// опыт до уровня: каждый следующий уровень дороже предыдущего примерно на 10%
const IDLE_XP_TABLE = (() => {
  const table = [0, 0];
  let points = 0;
  for (let level = 1; level < IDLE_MAX_LEVEL; level += 1) {
    points += Math.floor(level + 300 * 2 ** (level / 7));
    table.push(Math.floor(points / 8));
  }
  return table;
})();

export const idleXpFor = (level) => IDLE_XP_TABLE[Math.max(1, Math.min(IDLE_MAX_LEVEL, level))];

export function idleLevelOf(xp) {
  let level = 1;
  while (level < IDLE_MAX_LEVEL && xp >= IDLE_XP_TABLE[level + 1]) level += 1;
  return level;
}

/* ---------- состояние ---------- */

export function idleNewState(now) {
  return { v: IDLE_VERSION, xp: {}, items: {}, act: null, up: [], dust: 0, earned: 0, t: now };
}

/** Восстанавливает состояние из JSON, отбрасывая всё незнакомое (старые версии, ручные правки). */
export function idleCleanState(raw, now) {
  const state = idleNewState(now);
  if (!raw || typeof raw !== 'object') return state;
  for (const skill of IDLE_SKILLS) {
    const xp = Number(raw.xp?.[skill.id]);
    if (Number.isFinite(xp) && xp > 0) state.xp[skill.id] = Math.floor(xp);
  }
  for (const id of Object.keys(IDLE_ITEMS)) {
    const qty = Number(raw.items?.[id]);
    if (Number.isFinite(qty) && qty > 0) state.items[id] = Math.floor(qty);
  }
  if (Array.isArray(raw.up)) state.up = raw.up.filter((id) => IDLE_UPGRADE[id]);
  if (raw.act && IDLE_ACTION[raw.act.id] && Number.isFinite(raw.act.since)) state.act = { id: raw.act.id, since: Math.min(now, raw.act.since) };
  state.dust = Number.isFinite(raw.dust) ? Math.max(0, Math.min(1, raw.dust)) : 0;
  state.earned = Number.isFinite(raw.earned) ? Math.max(0, Math.floor(raw.earned)) : 0;
  state.t = Number.isFinite(raw.t) ? raw.t : now;
  return state;
}

export const idleSkillLevel = (state, skill) => idleLevelOf(state.xp[skill] ?? 0);

export function idleOfflineCap(state) {
  return state.up.reduce((cap, id) => Math.max(cap, IDLE_UPGRADE[id]?.offline ?? 0), BASE_OFFLINE_MS);
}

/** Длительность цикла с учётом купленного снабжения. */
export function idleActionTime(state, action) {
  const factor = state.up.reduce((product, id) => (IDLE_UPGRADE[id]?.skill === action.skill ? product * (IDLE_UPGRADE[id].speed ?? 1) : product), 1);
  return Math.max(500, Math.round(action.time * factor));
}

/** Сколько полных циклов хватит материалов на складе. */
export function idleAffordable(state, action) {
  let most = Infinity;
  for (const [id, need] of Object.entries(action.in)) most = Math.min(most, Math.floor((state.items[id] ?? 0) / need));
  return most;
}

/** Почему действие нельзя начать: null — можно. */
export function idleCannotStart(state, action) {
  if (idleSkillLevel(state, action.skill) < action.level) return 'level';
  if (idleAffordable(state, action) < 1) return 'materials';
  return null;
}

/**
 * Доводит состояние до момента `now`: засчитывает все законченные циклы текущего действия.
 * Работа идёт не дольше idleOfflineCap после последнего захода; кончились материалы — действие останавливается.
 * Меняет `state` на месте и возвращает итог: { cycles, items, xp, stopped, capped }.
 */
export function idleSettle(state, now) {
  const report = { cycles: 0, items: {}, xp: {}, stopped: null, capped: false };
  const act = state.act;
  if (!act) {
    state.t = now;
    return report;
  }
  const action = IDLE_ACTION[act.id];
  if (!action) {
    state.act = null;
    return report;
  }
  const time = idleActionTime(state, action);
  const cap = idleOfflineCap(state);
  let elapsed = Math.max(0, now - act.since);
  if (elapsed > cap) {
    elapsed = cap;
    report.capped = true;
  }
  let cycles = Math.floor(elapsed / time);
  const most = idleAffordable(state, action);
  if (cycles >= most) {
    cycles = most;
    report.stopped = 'materials';
  }
  if (cycles > 0) {
    for (const [id, need] of Object.entries(action.in)) {
      state.items[id] = (state.items[id] ?? 0) - need * cycles;
      report.items[id] = -need * cycles;
      if (state.items[id] <= 0) delete state.items[id];
    }
    for (const [id, made] of Object.entries(action.out)) {
      state.items[id] = (state.items[id] ?? 0) + made * cycles;
      report.items[id] = (report.items[id] ?? 0) + made * cycles;
    }
    state.xp[action.skill] = (state.xp[action.skill] ?? 0) + action.xp * cycles;
    report.xp[action.skill] = action.xp * cycles;
  }
  report.cycles = cycles;
  if (report.stopped) state.act = null;
  else if (report.capped) act.since = now; // смена стояла: следующий цикл начинается заново
  else act.since += cycles * time;
  state.t = now;
  return report;
}

/** Множитель цены от курса бирж: корень из отношения цены к базовой, от 0.5 до 2. */
export function idleMarketFactor(price, base) {
  if (!(price > 0) || !(base > 0)) return 1;
  return Math.max(0.5, Math.min(2, Math.sqrt(price / base)));
}

/** Цена штуки в КЕ с поправкой на биржу; factors — { skill: множитель }. */
export function idleItemPrice(id, factors = {}) {
  const item = IDLE_ITEMS[id];
  if (!item) return 0;
  return Math.round(item.price * (factors[item.skill] ?? 1) * 100) / 100;
}

/** Продажа: снимает товар со склада, возвращает сколько КЕ выплатить (дробные остатки копятся в state.dust). */
export function idleSell(state, id, qty, factors) {
  const have = state.items[id] ?? 0;
  if (!IDLE_ITEMS[id] || !Number.isInteger(qty) || qty < 1 || qty > IDLE_MAX_SELL) return { error: 'bad-value' };
  if (have < qty) return { error: 'no-items' };
  const total = idleItemPrice(id, factors) * qty + state.dust;
  const payout = Math.floor(total);
  state.dust = Math.max(0, Math.min(1, total - payout));
  state.items[id] = have - qty;
  if (!state.items[id]) delete state.items[id];
  state.earned += payout;
  return { payout };
}

/** Почему снабжение нельзя купить (кроме денег, их проверяет сервер): null — можно. */
export function idleCannotBuy(state, upgrade) {
  if (state.up.includes(upgrade.id)) return 'owned';
  if (upgrade.skill && idleSkillLevel(state, upgrade.skill) < upgrade.level) return 'level';
  for (const [id, need] of Object.entries(upgrade.items)) if ((state.items[id] ?? 0) < need) return 'materials';
  return null;
}

export function idleApplyUpgrade(state, upgrade) {
  for (const [id, need] of Object.entries(upgrade.items)) {
    state.items[id] -= need;
    if (state.items[id] <= 0) delete state.items[id];
  }
  state.up.push(upgrade.id);
}

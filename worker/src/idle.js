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
  { id: 'mining', name: 'Шахта', verb: 'Добыча', desc: 'Бур вгрызается в базальт: порода, казми, ардон и кристаллы.', market: 'SMIN' },
  { id: 'smelting', name: 'Плавильня', verb: 'Переплавка', desc: 'Руда превращается в листы казми и слитки ардона.', market: 'SARD' },
  { id: 'hydro', name: 'Оранжерея', verb: 'Выращивание', desc: 'Ардоновая флора: трава, грибы и цветы, которые лучше не трогать.', market: 'SUBE' },
  { id: 'kitchen', name: 'Пищеблок', verb: 'Готовка', desc: 'Из урожая оранжереи — пайки, энергетики и ардоновое вино.', market: 'SUBE' },
  { id: 'science', name: 'Фабрикатор', verb: 'Сборка', desc: 'Из материалов — платы и энергоядра для машин корпорации.', market: 'GAUT' },
  { id: 'crypto', name: 'Майнинг ЕндКоина', verb: 'Майнинг', desc: 'Машины АнКо считают блоки. Награда — в ЕндКоинах.', market: 'ENDI' }
];

// skill — отдел, на чьём складе лежит товар; price — цена в КЕ за штуку до поправки на биржу
export const IDLE_ITEMS = {
  rock: { name: 'Порода', skill: 'mining', price: 0.2 },
  kazmie_ore: { name: 'Руда казми', skill: 'mining', price: 0.25 },
  ardon_ore: { name: 'Руда ардона', skill: 'mining', price: 0.6 },
  ardon_crystal: { name: 'Кристалл ардона', skill: 'mining', price: 1.5 },
  efs_crystal: { name: 'Кристалл EFS', skill: 'mining', price: 3.2 },
  anomaly: { name: 'Аномальное ядро', skill: 'mining', price: 7 },

  kazmie: { name: 'Лист казми', skill: 'smelting', price: 1.4 },
  ardon: { name: 'Слиток ардона', skill: 'smelting', price: 2.4 },
  kazmie_plate: { name: 'Плита казми', skill: 'smelting', price: 5 },
  ardon_plate: { name: 'Ардоновая плита', skill: 'smelting', price: 10.5 },
  ardon_block: { name: 'Блок ардона', skill: 'smelting', price: 20 },

  grass: { name: 'Ардонова трава', skill: 'hydro', price: 0.3 },
  mushroom: { name: 'Красный гриб', skill: 'hydro', price: 0.5 },
  ballflower: { name: 'Шар-цветок', skill: 'hydro', price: 0.9 },
  vine: { name: 'Резная лоза', skill: 'hydro', price: 1.4 },
  bigmushroom: { name: 'Гигантский гриб', skill: 'hydro', price: 2.4 },
  mimic: { name: 'Цветок-мимик', skill: 'hydro', price: 5 },

  ardonwater: { name: 'Ардоновая вода', skill: 'kitchen', price: 1.3 },
  snacks: { name: 'Снеки АнКо', skill: 'kitchen', price: 1.8 },
  drink: { name: 'Энергетик АнКо', skill: 'kitchen', price: 4 },
  ration: { name: 'Сухпаёк АнКо', skill: 'kitchen', price: 7 },
  ardonwine: { name: 'Ардоновое вино', skill: 'kitchen', price: 7.8 },
  ardonvodka: { name: 'Ардоновая водка', skill: 'kitchen', price: 24 },

  board_other: { name: 'Плата общего назначения', skill: 'science', price: 4 },
  board_console: { name: 'Консольная плата', skill: 'science', price: 6 },
  board_drill: { name: 'Плата бура', skill: 'science', price: 13 },
  board_crypto: { name: 'Крипто-плата', skill: 'science', price: 14 },
  board_engine: { name: 'Плата двигателя', skill: 'science', price: 26 },
  core: { name: 'Энергоядро', skill: 'science', price: 40 },
  board_proto: { name: 'Плата-прототип', skill: 'science', price: 110 },

  endcoin: { name: 'ЕндКоин', skill: 'crypto', price: 2.5 },
  cryptodisk: { name: 'Диск-кошелёк ЕндКоина', skill: 'crypto', price: 32 },
  cryptokey: { name: 'Крипто-ключ АнКо', skill: 'crypto', price: 58 },
  bankcard: { name: 'Карта Anrox InterCorp Bank', skill: 'crypto', price: 230 }
};

const IDLE_SEC = 1000;

// time — мс на один цикл, xp — опыт за цикл, in / out — что уходит со склада и что приходит
export const IDLE_ACTIONS = [
  { id: 'mine-rock', skill: 'mining', name: 'Порода', level: 1, time: 3 * IDLE_SEC, xp: 5, in: {}, out: { rock: 1 } },
  { id: 'mine-kazmie', skill: 'mining', name: 'Руда казми', level: 1, time: 3 * IDLE_SEC, xp: 6, in: {}, out: { kazmie_ore: 1 } },
  { id: 'mine-ardon', skill: 'mining', name: 'Руда ардона', level: 10, time: 4 * IDLE_SEC, xp: 11, in: {}, out: { ardon_ore: 1 } },
  { id: 'mine-crystal', skill: 'mining', name: 'Кристаллы ардона', level: 25, time: 6 * IDLE_SEC, xp: 25, in: {}, out: { ardon_crystal: 1 } },
  { id: 'mine-efs', skill: 'mining', name: 'Кристаллы EFS', level: 40, time: 8 * IDLE_SEC, xp: 45, in: {}, out: { efs_crystal: 1 } },
  { id: 'mine-anomaly', skill: 'mining', name: 'Аномальные ядра', level: 55, time: 11 * IDLE_SEC, xp: 80, in: {}, out: { anomaly: 1 } },

  { id: 'smelt-kazmie', skill: 'smelting', name: 'Листы казми', level: 1, time: 3 * IDLE_SEC, xp: 6, in: { kazmie_ore: 2, rock: 1 }, out: { kazmie: 1 } },
  { id: 'smelt-ardon', skill: 'smelting', name: 'Слитки ардона', level: 10, time: 4 * IDLE_SEC, xp: 12, in: { ardon_ore: 2, rock: 1 }, out: { ardon: 1 } },
  { id: 'smelt-kazmieplate', skill: 'smelting', name: 'Плиты казми', level: 20, time: 4 * IDLE_SEC, xp: 18, in: { kazmie: 3 }, out: { kazmie_plate: 1 } },
  { id: 'smelt-ardonplate', skill: 'smelting', name: 'Ардоновые плиты', level: 30, time: 5 * IDLE_SEC, xp: 30, in: { ardon: 2, kazmie: 1, ardon_crystal: 1 }, out: { ardon_plate: 1 } },
  { id: 'smelt-ardonblock', skill: 'smelting', name: 'Блоки ардона', level: 50, time: 6 * IDLE_SEC, xp: 60, in: { ardon_plate: 1, efs_crystal: 2 }, out: { ardon_block: 1 } },

  { id: 'grow-grass', skill: 'hydro', name: 'Ардонова трава', level: 1, time: 4 * IDLE_SEC, xp: 5, in: {}, out: { grass: 1 } },
  { id: 'grow-mushroom', skill: 'hydro', name: 'Красные грибы', level: 6, time: 4 * IDLE_SEC, xp: 8, in: {}, out: { mushroom: 1 } },
  { id: 'grow-ball', skill: 'hydro', name: 'Шар-цветы', level: 15, time: 5 * IDLE_SEC, xp: 14, in: {}, out: { ballflower: 1 } },
  { id: 'grow-vine', skill: 'hydro', name: 'Резная лоза', level: 25, time: 6 * IDLE_SEC, xp: 22, in: {}, out: { vine: 1 } },
  { id: 'grow-bigmushroom', skill: 'hydro', name: 'Гигантские грибы', level: 35, time: 7 * IDLE_SEC, xp: 33, in: {}, out: { bigmushroom: 1 } },
  { id: 'grow-mimic', skill: 'hydro', name: 'Цветы-мимики', level: 50, time: 10 * IDLE_SEC, xp: 65, in: {}, out: { mimic: 1 } },

  { id: 'cook-water', skill: 'kitchen', name: 'Ардоновая вода', level: 1, time: 4 * IDLE_SEC, xp: 7, in: { grass: 3 }, out: { ardonwater: 1 } },
  { id: 'cook-snacks', skill: 'kitchen', name: 'Снеки АнКо', level: 8, time: 4 * IDLE_SEC, xp: 10, in: { mushroom: 2, grass: 1 }, out: { snacks: 1 } },
  { id: 'cook-drink', skill: 'kitchen', name: 'Энергетик АнКо', level: 18, time: 5 * IDLE_SEC, xp: 18, in: { ballflower: 2, ardonwater: 1 }, out: { drink: 1 } },
  { id: 'cook-ration', skill: 'kitchen', name: 'Сухпаёк АнКо', level: 30, time: 6 * IDLE_SEC, xp: 28, in: { bigmushroom: 1, snacks: 2 }, out: { ration: 1 } },
  { id: 'cook-wine', skill: 'kitchen', name: 'Ардоновое вино', level: 40, time: 7 * IDLE_SEC, xp: 40, in: { vine: 3, ardonwater: 1 }, out: { ardonwine: 1 } },
  { id: 'cook-vodka', skill: 'kitchen', name: 'Ардоновая водка', level: 55, time: 9 * IDLE_SEC, xp: 65, in: { mimic: 2, ardonwine: 1 }, out: { ardonvodka: 1 } },

  { id: 'build-other', skill: 'science', name: 'Плата общего назначения', level: 1, time: 5 * IDLE_SEC, xp: 10, in: { kazmie: 2 }, out: { board_other: 1 } },
  { id: 'build-console', skill: 'science', name: 'Консольная плата', level: 8, time: 5 * IDLE_SEC, xp: 14, in: { kazmie: 1, ardon: 1 }, out: { board_console: 1 } },
  { id: 'build-drill', skill: 'science', name: 'Плата бура', level: 18, time: 6 * IDLE_SEC, xp: 22, in: { ardon: 2, kazmie_plate: 1 }, out: { board_drill: 1 } },
  { id: 'build-crypto', skill: 'science', name: 'Крипто-плата', level: 26, time: 7 * IDLE_SEC, xp: 32, in: { board_console: 1, ardon_crystal: 2 }, out: { board_crypto: 1 } },
  { id: 'build-engine', skill: 'science', name: 'Плата двигателя', level: 36, time: 8 * IDLE_SEC, xp: 45, in: { ardon_plate: 1, board_other: 2 }, out: { board_engine: 1 } },
  { id: 'build-core', skill: 'science', name: 'Энергоядро', level: 46, time: 9 * IDLE_SEC, xp: 60, in: { efs_crystal: 3, ardon_block: 1 }, out: { core: 1 } },
  { id: 'build-proto', skill: 'science', name: 'Плата-прототип', level: 58, time: 11 * IDLE_SEC, xp: 85, in: { core: 1, anomaly: 2, board_engine: 1 }, out: { board_proto: 1 } },

  { id: 'crypto-terminal', skill: 'crypto', name: 'Майнинг на терминале', level: 1, time: 30 * IDLE_SEC, xp: 15, in: {}, out: { endcoin: 1 } },
  { id: 'crypto-farm', skill: 'crypto', name: 'Ферма на платах', level: 10, time: 12 * IDLE_SEC, xp: 20, in: { board_other: 1 }, out: { endcoin: 3 } },
  { id: 'crypto-rig', skill: 'crypto', name: 'Крипто-риг', level: 22, time: 14 * IDLE_SEC, xp: 35, in: { board_crypto: 1, board_console: 1 }, out: { cryptodisk: 1 } },
  { id: 'crypto-drill', skill: 'crypto', name: 'Буровой майнер', level: 35, time: 16 * IDLE_SEC, xp: 55, in: { board_drill: 1, board_engine: 1 }, out: { cryptokey: 1 } },
  { id: 'crypto-core', skill: 'crypto', name: 'Ядро ЕндКоина', level: 50, time: 20 * IDLE_SEC, xp: 90, in: { board_proto: 1, core: 1 }, out: { bankcard: 1 } }
];

// снабжение: покупается за КЕ (и материалы); speed — во сколько раз дольше длится цикл (0.85 = на 15% быстрее)
export const IDLE_UPGRADES = [
  { id: 'shovel', skill: 'mining', name: 'Лопата АнКо', level: 10, cost: 1500, items: { kazmie: 20 }, speed: 0.85 },
  { id: 'omegatool', skill: 'mining', name: 'Омега-инструмент', level: 25, cost: 5000, items: { ardon: 15 }, speed: 0.85 },
  { id: 'minebot', skill: 'mining', name: 'Шахтёрский бот', level: 45, cost: 20000, items: { efs_crystal: 20 }, speed: 0.8 },

  { id: 'molot', skill: 'smelting', name: 'Кузнечный молот', level: 10, cost: 1500, items: { rock: 50 }, speed: 0.85 },
  { id: 'fabother', skill: 'smelting', name: 'Фабрикатор материалов', level: 25, cost: 5000, items: { board_other: 10 }, speed: 0.85 },
  { id: 'crabbot', skill: 'smelting', name: 'Бот-краб', level: 45, cost: 20000, items: { ardon_block: 5 }, speed: 0.8 },

  { id: 'axe', skill: 'hydro', name: 'Топор АнКо', level: 10, cost: 1500, items: { kazmie: 10 }, speed: 0.85 },
  { id: 'container', skill: 'hydro', name: 'Удобрения в контейнере', level: 25, cost: 5000, items: { ardonwater: 30 }, speed: 0.85 },
  { id: 'mushbot', skill: 'hydro', name: 'Садовый дрон', level: 45, cost: 20000, items: { board_drill: 5 }, speed: 0.8 },

  { id: 'flippo', skill: 'kitchen', name: 'Зажигалка АнКо', level: 10, cost: 1500, items: { grass: 60 }, speed: 0.85 },
  { id: 'boxline', skill: 'kitchen', name: 'Упаковочная линия', level: 25, cost: 5000, items: { kazmie_plate: 5 }, speed: 0.85 },
  { id: 'flatpack', skill: 'kitchen', name: 'Плоскопак-кухня', level: 45, cost: 20000, items: { board_engine: 3 }, speed: 0.8 },

  { id: 'modstation', skill: 'science', name: 'Мод-станция', level: 10, cost: 1500, items: { kazmie: 20 }, speed: 0.85 },
  { id: 'fabweapon', skill: 'science', name: 'Оружейный фабрикатор', level: 25, cost: 6000, items: { ardon_plate: 5 }, speed: 0.85 },
  { id: 'fabsuit', skill: 'science', name: 'Фабрикатор скафандров', level: 45, cost: 20000, items: { core: 2 }, speed: 0.8 },

  { id: 'server', skill: 'crypto', name: 'Сервер АнКо', level: 10, cost: 2500, items: { board_other: 10 }, speed: 0.85 },
  { id: 'miner', skill: 'crypto', name: 'Майнер ЕндКоина', level: 30, cost: 10000, items: { board_crypto: 5 }, speed: 0.85 },
  { id: 'uplink', skill: 'crypto', name: 'Аплинк АнКо', level: 50, cost: 40000, items: { core: 5 }, speed: 0.8 },

  // без отдела: смена дольше идёт без вас
  { id: 'generator', skill: null, name: 'Генератор АнКо', level: 0, cost: 3000, items: {}, offline: 8 * 60 * 60 * 1000 },
  { id: 'titan', skill: null, name: 'Титан-смотритель', level: 0, cost: 25000, items: { board_proto: 2 }, offline: 12 * 60 * 60 * 1000 }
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

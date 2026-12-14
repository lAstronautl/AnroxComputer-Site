/**
 * «АнКо Idle: смена на станции» — общие для сервера и консоли данные и расчёты.
 * Сервер (src/index.js) хранит состояние и считает прогресс по времени, консоль
 * (_javascript/modules/console/idle.js) теми же функциями показывает его между запросами.
 * Случайность — из генератора с зерном в состоянии, поэтому сервер и консоль получают один и тот же исход.
 * Чистые функции, без обращения к базе и к DOM.
 */

export const IDLE_VERSION = 2;
export const BASE_OFFLINE_MS = 4 * 60 * 60 * 1000; // сколько смена идёт без игрока, пока он не заглянет
export const IDLE_MAX_SELL = 1000000000;
export const IDLE_BANK_BASE = 50; // сколько разных товаров помещается на складе
export const IDLE_LOOT_BASE = 8; // сколько разных трофеев помещается в мешке добычи
export const IDLE_RESPAWN_MS = 2500; // пауза между врагами
export const IDLE_EAT_COOLDOWN_MS = 3000;
export const IDLE_REGEN_MS = 1000; // вне боя — 1 ОЗ за столько мс
export const IDLE_FIGHT_REGEN_MS = 4000; // в бою — 1 ОЗ за столько мс
const IDLE_PET_CHANCE = 1 / 4000; // шанс найти компаньона отдела за цикл
const IDLE_COIN_CHANCE = 0.01; // шанс найти ЕндКоин за цикл любой работы
const IDLE_MAX_EVENTS = 200000; // предохранитель боевого цикла

// отделы; market — тикер биржи, за курсом которого следуют цены продукции отдела
export const IDLE_SKILLS = [
  { id: 'mining', name: 'Шахта', verb: 'Добыча', desc: 'Бур вгрызается в базальт: порода, казми, ардон и кристаллы.', market: 'SMIN' },
  { id: 'smelting', name: 'Плавильня', verb: 'Переплавка', desc: 'Руда превращается в листы казми и слитки ардона.', market: 'SARD' },
  { id: 'hydro', name: 'Оранжерея', verb: 'Выращивание', desc: 'Ардоновая флора: трава, грибы и цветы, которые лучше не трогать.', market: 'SUBE' },
  { id: 'kitchen', name: 'Пищеблок', verb: 'Готовка', desc: 'Из урожая — пайки, энергетики и ардоновое вино. Всё это лечит в бою.', market: 'SUBE' },
  { id: 'science', name: 'Фабрикатор', verb: 'Сборка', desc: 'Из материалов — платы и энергоядра для машин корпорации.', market: 'GAUT' },
  { id: 'armory', name: 'Оружейная', verb: 'Производство', desc: 'Оружие, броня, патроны, аптечки и ключ-карты для бойцов АнКо.', market: 'GWPN' },
  { id: 'crypto', name: 'Майнинг ЕндКоина', verb: 'Майнинг', desc: 'Машины АнКо считают блоки. Награда — в ЕндКоинах.', market: 'ENDI' }
];

// боевые навыки: качаются в бою, опыт идёт в тот, что выбран фокусом
export const IDLE_COMBAT = [
  { id: 'accuracy', name: 'Меткость', desc: 'Шанс попасть по врагу.' },
  { id: 'power', name: 'Сила', desc: 'Урон холодным оружием и кулаками.' },
  { id: 'ranged', name: 'Стрельба', desc: 'Урон огнестрелом и энергооружием.' },
  { id: 'evasion', name: 'Защита', desc: 'Уклонение и запас здоровья.' }
];

export const IDLE_SLOTS = [
  { id: 'weapon', name: 'Оружие' },
  { id: 'head', name: 'Голова' },
  { id: 'body', name: 'Тело' },
  { id: 'hands', name: 'Руки' },
  { id: 'feet', name: 'Ноги' },
  { id: 'eyes', name: 'Глаза' },
  { id: 'neck', name: 'Шея' },
  { id: 'ammo', name: 'Патроны', stack: true },
  { id: 'food', name: 'Аптечка / еда', stack: true },
  { id: 'pet', name: 'Компаньон' }
];

/*
 * Товары. skill — отдел склада (и биржевой курс цены), price — КЕ за штуку.
 * slot — куда надевается; req — нужные уровни; acc/dmg/eva/armor/hp — прибавки; speed — мс между ударами оружия;
 * ammo — тип патронов оружия (energy — без патронов), ranged — стрелковое; kind — тип патрона; heal — сколько ОЗ лечит;
 * pet — компаньон: skill + speed (работа быстрее) или боевые прибавки.
 */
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

  ardonwater: { name: 'Ардоновая вода', skill: 'kitchen', price: 1.3, slot: 'food', heal: 8 },
  snacks: { name: 'Снеки АнКо', skill: 'kitchen', price: 1.8, slot: 'food', heal: 14 },
  drink: { name: 'Энергетик АнКо', skill: 'kitchen', price: 4, slot: 'food', heal: 25 },
  ration: { name: 'Сухпаёк АнКо', skill: 'kitchen', price: 7, slot: 'food', heal: 50 },
  ardonwine: { name: 'Ардоновое вино', skill: 'kitchen', price: 7.8, slot: 'food', heal: 40 },
  ardonvodka: { name: 'Ардоновая водка', skill: 'kitchen', price: 24, slot: 'food', heal: 90 },

  board_other: { name: 'Плата общего назначения', skill: 'science', price: 4 },
  board_console: { name: 'Консольная плата', skill: 'science', price: 6 },
  board_drill: { name: 'Плата бура', skill: 'science', price: 13 },
  board_crypto: { name: 'Крипто-плата', skill: 'science', price: 14 },
  board_engine: { name: 'Плата двигателя', skill: 'science', price: 26 },
  core: { name: 'Энергоядро', skill: 'science', price: 40 },
  board_proto: { name: 'Плата-прототип', skill: 'science', price: 110 },

  // оружейная: холодное оружие
  knife: { name: 'Нож АнКо', skill: 'armory', price: 5, slot: 'weapon', dmg: 6, speed: 2000, acc: 5, req: { power: 1 } },
  stunbaton: { name: 'Шок-дубинка', skill: 'armory', price: 12, slot: 'weapon', dmg: 9, speed: 2200, acc: 8, req: { power: 5 } },
  sabre: { name: 'Сабля АнКо', skill: 'armory', price: 30, slot: 'weapon', dmg: 14, speed: 2400, acc: 12, req: { power: 15 } },
  spire: { name: 'Копьё АнКо', skill: 'armory', price: 60, slot: 'weapon', dmg: 21, speed: 2800, acc: 15, req: { power: 25 } },
  sword: { name: 'Меч АнКо', skill: 'armory', price: 90, slot: 'weapon', dmg: 26, speed: 2600, acc: 22, req: { power: 35 } },
  line: { name: 'Энерголезвие', skill: 'armory', price: 160, slot: 'weapon', dmg: 36, speed: 2400, acc: 30, req: { power: 45 } },
  // огнестрел и энергооружие
  pistol: { name: 'Пистолет АнКо', skill: 'armory', price: 16, slot: 'weapon', ranged: true, ammo: 'pistol', dmg: 8, speed: 1800, acc: 10, req: { ranged: 1 } },
  vector: { name: 'ПП «Вектор»', skill: 'armory', price: 28, slot: 'weapon', ranged: true, ammo: 'pistol', dmg: 7, speed: 1100, acc: 8, req: { ranged: 12 } },
  shotgun: { name: 'Дробовик АнКо', skill: 'armory', price: 45, slot: 'weapon', ranged: true, ammo: 'shotgun', dmg: 24, speed: 2600, acc: 6, req: { ranged: 20 } },
  rifle: { name: 'Винтовка АнКо', skill: 'armory', price: 70, slot: 'weapon', ranged: true, ammo: 'rifle', dmg: 22, speed: 2000, acc: 25, req: { ranged: 30 } },
  autorifle: { name: 'Штурмовая винтовка', skill: 'armory', price: 110, slot: 'weapon', ranged: true, ammo: 'rifle', dmg: 17, speed: 1200, acc: 22, req: { ranged: 40 } },
  heatgun: { name: 'Тепловая пушка', skill: 'armory', price: 260, slot: 'weapon', ranged: true, ammo: 'energy', dmg: 32, speed: 2000, acc: 30, req: { ranged: 50 } },
  // патроны (одна штука — один выстрел)
  ammo_pistol: { name: 'Патроны 35 мм', skill: 'armory', price: 0.15, slot: 'ammo', kind: 'pistol' },
  ammo_shotgun: { name: 'Патроны 50 кал.', skill: 'armory', price: 0.3, slot: 'ammo', kind: 'shotgun' },
  ammo_rifle: { name: 'Патроны 30 мм', skill: 'armory', price: 0.3, slot: 'ammo', kind: 'rifle' },
  // броня
  helmet: { name: 'Каска АнКо', skill: 'armory', price: 5, slot: 'head', armor: 3, req: { evasion: 1 } },
  helmet_armor: { name: 'Бронешлем', skill: 'armory', price: 16, slot: 'head', armor: 7, req: { evasion: 12 } },
  dusk_helm: { name: 'Шлем «Сумрак»', skill: 'armory', price: 40, slot: 'head', armor: 12, eva: 5, req: { evasion: 26 } },
  titan_helm: { name: 'Шлем «Титан»', skill: 'armory', price: 110, slot: 'head', armor: 20, hp: 20, req: { evasion: 45 } },
  vest: { name: 'Бронежилет АнКо', skill: 'armory', price: 10, slot: 'body', armor: 6, req: { evasion: 1 } },
  granite: { name: 'Скафандр «Гранит»', skill: 'armory', price: 30, slot: 'body', armor: 14, hp: 20, req: { evasion: 16 } },
  knight: { name: 'Скафандр «Рыцарь»', skill: 'armory', price: 80, slot: 'body', armor: 24, hp: 40, req: { evasion: 32 } },
  titan_suit: { name: 'Скафандр «Титан»', skill: 'armory', price: 170, slot: 'body', armor: 36, hp: 80, req: { evasion: 50 } },
  gloves: { name: 'Перчатки АнКо', skill: 'armory', price: 4, slot: 'hands', acc: 5, req: { accuracy: 1 } },
  kazmie_gloves: { name: 'Перчатки казми', skill: 'armory', price: 12, slot: 'hands', acc: 10, armor: 2, req: { accuracy: 18 } },
  titan_gloves: { name: 'Перчатки «Титан»', skill: 'armory', price: 45, slot: 'hands', acc: 18, armor: 5, req: { accuracy: 40 } },
  boots: { name: 'Ботинки АнКо', skill: 'armory', price: 4, slot: 'feet', eva: 4, req: { evasion: 1 } },
  heavy_boots: { name: 'Тяжёлые ботинки', skill: 'armory', price: 12, slot: 'feet', armor: 4, eva: 6, req: { evasion: 15 } },
  magboots: { name: 'Магнитные ботинки', skill: 'armory', price: 50, slot: 'feet', eva: 14, req: { evasion: 36 } },
  glasses: { name: 'Очки АнКо', skill: 'armory', price: 5, slot: 'eyes', acc: 4, req: { accuracy: 5 } },
  glasseshud: { name: 'Тактический ИЛС', skill: 'armory', price: 25, slot: 'eyes', acc: 12, req: { accuracy: 28 } },
  glassesnight: { name: 'ПНВ АнКо', skill: 'armory', price: 70, slot: 'eyes', acc: 20, eva: 5, req: { accuracy: 48 } },
  // медицина (слот «еда»)
  medkit: { name: 'Аптечка АнКо', skill: 'armory', price: 6, slot: 'food', heal: 70 },
  medipen: { name: 'Медипен «Омега»', skill: 'armory', price: 18, slot: 'food', heal: 160 },
  // доступ к боссам
  keycard: { name: 'Ключ-карта сектора', skill: 'armory', price: 20 },
  // трофеи боссов
  medal: { name: 'Медаль АнКо', skill: 'armory', price: 150, slot: 'neck', acc: 8, hp: 30, req: { evasion: 20 } },
  cloak: { name: 'Плащ консула', skill: 'armory', price: 300, slot: 'neck', eva: 12, hp: 40, armor: 4, req: { evasion: 35 } },

  endcoin: { name: 'ЕндКоин', skill: 'crypto', price: 2.5 },
  cryptodisk: { name: 'Диск-кошелёк ЕндКоина', skill: 'crypto', price: 32 },
  cryptokey: { name: 'Крипто-ключ АнКо', skill: 'crypto', price: 58 },
  bankcard: { name: 'Карта Anrox InterCorp Bank', skill: 'crypto', price: 230 },

  // компаньоны: один в слоте, ускоряют свой отдел на 5% или помогают в бою
  pet_ripsi: { name: 'Плюшевый Рипси', skill: 'mining', price: 200, slot: 'pet', pet: { skill: 'mining', speed: 0.95 } },
  pet_engineer: { name: 'Плюшевый инженер', skill: 'smelting', price: 200, slot: 'pet', pet: { skill: 'smelting', speed: 0.95 } },
  pet_uma: { name: 'Кошка Ума', skill: 'hydro', price: 200, slot: 'pet', pet: { skill: 'hydro', speed: 0.95 } },
  pet_catsoid: { name: 'Кетсоид', skill: 'kitchen', price: 200, slot: 'pet', pet: { skill: 'kitchen', speed: 0.95 } },
  pet_cyclop: { name: 'Плюшевый Циклоп', skill: 'science', price: 200, slot: 'pet', pet: { skill: 'science', speed: 0.95 } },
  pet_crab: { name: 'Ручной бот-краб', skill: 'armory', price: 200, slot: 'pet', pet: { skill: 'armory', speed: 0.95 } },
  pet_luma: { name: 'Плюшевая Люма', skill: 'crypto', price: 200, slot: 'pet', pet: { skill: 'crypto', speed: 0.95 } },
  pet_titan: { name: 'Плюшевый Титан', skill: 'armory', price: 400, slot: 'pet', pet: { dmg: 0.1 } },
  pet_knight: { name: 'Плюшевый Рыцарь', skill: 'armory', price: 400, slot: 'pet', pet: { armor: 10 } }
};

const IDLE_SEC = 1000;

// time — мс на один цикл, xp — опыт за цикл, in / out — что уходит со склада и что приходит; chance — редкие находки
export const IDLE_ACTIONS = [
  { id: 'mine-rock', skill: 'mining', name: 'Порода', level: 1, time: 3 * IDLE_SEC, xp: 5, in: {}, out: { rock: 1 } },
  { id: 'mine-kazmie', skill: 'mining', name: 'Руда казми', level: 1, time: 3 * IDLE_SEC, xp: 6, in: {}, out: { kazmie_ore: 1 } },
  { id: 'mine-ardon', skill: 'mining', name: 'Руда ардона', level: 10, time: 4 * IDLE_SEC, xp: 11, in: {}, out: { ardon_ore: 1 }, chance: { ardon_crystal: 0.02 } },
  { id: 'mine-crystal', skill: 'mining', name: 'Кристаллы ардона', level: 25, time: 6 * IDLE_SEC, xp: 25, in: {}, out: { ardon_crystal: 1 }, chance: { efs_crystal: 0.02 } },
  { id: 'mine-efs', skill: 'mining', name: 'Кристаллы EFS', level: 40, time: 8 * IDLE_SEC, xp: 45, in: {}, out: { efs_crystal: 1 }, chance: { anomaly: 0.02 } },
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
  { id: 'grow-bigmushroom', skill: 'hydro', name: 'Гигантские грибы', level: 35, time: 7 * IDLE_SEC, xp: 33, in: {}, out: { bigmushroom: 1 }, chance: { mimic: 0.02 } },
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

  { id: 'arm-knife', skill: 'armory', name: 'Нож АнКо', level: 1, time: 4 * IDLE_SEC, xp: 8, in: { kazmie: 3 }, out: { knife: 1 } },
  { id: 'arm-helmet', skill: 'armory', name: 'Каска АнКо', level: 1, time: 4 * IDLE_SEC, xp: 8, in: { kazmie: 3 }, out: { helmet: 1 } },
  { id: 'arm-gloves', skill: 'armory', name: 'Перчатки АнКо', level: 2, time: 4 * IDLE_SEC, xp: 7, in: { kazmie: 2, grass: 3 }, out: { gloves: 1 } },
  { id: 'arm-boots', skill: 'armory', name: 'Ботинки АнКо', level: 3, time: 4 * IDLE_SEC, xp: 7, in: { kazmie: 2, grass: 3 }, out: { boots: 1 } },
  { id: 'arm-ammo-pistol', skill: 'armory', name: 'Патроны 35 мм ×20', level: 3, time: 4 * IDLE_SEC, xp: 6, in: { kazmie: 1, rock: 2 }, out: { ammo_pistol: 20 } },
  { id: 'arm-pistol', skill: 'armory', name: 'Пистолет АнКо', level: 5, time: 5 * IDLE_SEC, xp: 14, in: { kazmie: 5, board_other: 1 }, out: { pistol: 1 } },
  { id: 'arm-vest', skill: 'armory', name: 'Бронежилет АнКо', level: 6, time: 5 * IDLE_SEC, xp: 12, in: { kazmie: 6 }, out: { vest: 1 } },
  { id: 'arm-stunbaton', skill: 'armory', name: 'Шок-дубинка', level: 8, time: 5 * IDLE_SEC, xp: 14, in: { kazmie_plate: 1, board_other: 1 }, out: { stunbaton: 1 } },
  { id: 'arm-glasses', skill: 'armory', name: 'Очки АнКо', level: 10, time: 5 * IDLE_SEC, xp: 12, in: { kazmie: 2, ardon: 1 }, out: { glasses: 1 } },
  { id: 'arm-medkit', skill: 'armory', name: 'Аптечка АнКо ×2', level: 12, time: 5 * IDLE_SEC, xp: 14, in: { ardonwater: 3, snacks: 2 }, out: { medkit: 2 } },
  { id: 'arm-helmet2', skill: 'armory', name: 'Бронешлем', level: 14, time: 6 * IDLE_SEC, xp: 20, in: { kazmie_plate: 3 }, out: { helmet_armor: 1 } },
  { id: 'arm-vector', skill: 'armory', name: 'ПП «Вектор»', level: 15, time: 6 * IDLE_SEC, xp: 22, in: { ardon: 6, board_console: 1 }, out: { vector: 1 } },
  { id: 'arm-heavyboots', skill: 'armory', name: 'Тяжёлые ботинки', level: 16, time: 6 * IDLE_SEC, xp: 20, in: { kazmie_plate: 2, ardon: 1 }, out: { heavy_boots: 1 } },
  { id: 'arm-sabre', skill: 'armory', name: 'Сабля АнКо', level: 18, time: 6 * IDLE_SEC, xp: 24, in: { ardon: 6, kazmie_plate: 2 }, out: { sabre: 1 } },
  { id: 'arm-granite', skill: 'armory', name: 'Скафандр «Гранит»', level: 20, time: 7 * IDLE_SEC, xp: 28, in: { kazmie_plate: 5, board_other: 2 }, out: { granite: 1 } },
  { id: 'arm-kazgloves', skill: 'armory', name: 'Перчатки казми', level: 22, time: 6 * IDLE_SEC, xp: 24, in: { kazmie_plate: 2, vine: 4 }, out: { kazmie_gloves: 1 } },
  { id: 'arm-ammo-shotgun', skill: 'armory', name: 'Патроны 50 кал. ×15', level: 22, time: 4 * IDLE_SEC, xp: 14, in: { ardon: 1, rock: 2 }, out: { ammo_shotgun: 15 } },
  { id: 'arm-shotgun', skill: 'armory', name: 'Дробовик АнКо', level: 24, time: 7 * IDLE_SEC, xp: 30, in: { ardon_plate: 2, board_console: 2 }, out: { shotgun: 1 } },
  { id: 'arm-keycard', skill: 'armory', name: 'Ключ-карта сектора', level: 25, time: 8 * IDLE_SEC, xp: 30, in: { board_console: 2, ardon: 2 }, out: { keycard: 1 } },
  { id: 'arm-dusk', skill: 'armory', name: 'Шлем «Сумрак»', level: 28, time: 7 * IDLE_SEC, xp: 34, in: { ardon_plate: 3, board_other: 2 }, out: { dusk_helm: 1 } },
  { id: 'arm-spire', skill: 'armory', name: 'Копьё АнКо', level: 28, time: 7 * IDLE_SEC, xp: 34, in: { ardon_plate: 3, ardon_crystal: 4 }, out: { spire: 1 } },
  { id: 'arm-ammo-rifle', skill: 'armory', name: 'Патроны 30 мм ×20', level: 30, time: 4 * IDLE_SEC, xp: 18, in: { ardon: 1, kazmie: 1 }, out: { ammo_rifle: 20 } },
  { id: 'arm-rifle', skill: 'armory', name: 'Винтовка АнКо', level: 32, time: 8 * IDLE_SEC, xp: 40, in: { ardon_plate: 3, board_drill: 1 }, out: { rifle: 1 } },
  { id: 'arm-hud', skill: 'armory', name: 'Тактический ИЛС', level: 34, time: 8 * IDLE_SEC, xp: 40, in: { board_console: 2, ardon_crystal: 3 }, out: { glasseshud: 1 } },
  { id: 'arm-knight', skill: 'armory', name: 'Скафандр «Рыцарь»', level: 36, time: 9 * IDLE_SEC, xp: 48, in: { ardon_plate: 6, board_engine: 1 }, out: { knight: 1 } },
  { id: 'arm-sword', skill: 'armory', name: 'Меч АнКо', level: 38, time: 8 * IDLE_SEC, xp: 48, in: { ardon_plate: 4, efs_crystal: 4 }, out: { sword: 1 } },
  { id: 'arm-magboots', skill: 'armory', name: 'Магнитные ботинки', level: 40, time: 8 * IDLE_SEC, xp: 50, in: { ardon_plate: 2, board_engine: 1 }, out: { magboots: 1 } },
  { id: 'arm-medipen', skill: 'armory', name: 'Медипен «Омега» ×3', level: 42, time: 8 * IDLE_SEC, xp: 50, in: { core: 1, drink: 4 }, out: { medipen: 3 } },
  { id: 'arm-autorifle', skill: 'armory', name: 'Штурмовая винтовка', level: 44, time: 9 * IDLE_SEC, xp: 56, in: { ardon_block: 2, board_engine: 1 }, out: { autorifle: 1 } },
  { id: 'arm-titangloves', skill: 'armory', name: 'Перчатки «Титан»', level: 46, time: 9 * IDLE_SEC, xp: 58, in: { ardon_block: 1, board_drill: 1 }, out: { titan_gloves: 1 } },
  { id: 'arm-titanhelm', skill: 'armory', name: 'Шлем «Титан»', level: 48, time: 10 * IDLE_SEC, xp: 64, in: { ardon_block: 3, core: 1 }, out: { titan_helm: 1 } },
  { id: 'arm-line', skill: 'armory', name: 'Энерголезвие', level: 50, time: 10 * IDLE_SEC, xp: 70, in: { ardon_block: 3, core: 1 }, out: { line: 1 } },
  { id: 'arm-nvg', skill: 'armory', name: 'ПНВ АнКо', level: 52, time: 10 * IDLE_SEC, xp: 70, in: { core: 1, board_crypto: 2 }, out: { glassesnight: 1 } },
  { id: 'arm-titansuit', skill: 'armory', name: 'Скафандр «Титан»', level: 54, time: 12 * IDLE_SEC, xp: 85, in: { ardon_block: 5, core: 2 }, out: { titan_suit: 1 } },
  { id: 'arm-heatgun', skill: 'armory', name: 'Тепловая пушка', level: 56, time: 12 * IDLE_SEC, xp: 90, in: { core: 2, board_proto: 1 }, out: { heatgun: 1 } },

  { id: 'crypto-terminal', skill: 'crypto', name: 'Майнинг на терминале', level: 1, time: 30 * IDLE_SEC, xp: 15, in: {}, out: { endcoin: 1 } },
  { id: 'crypto-farm', skill: 'crypto', name: 'Ферма на платах', level: 10, time: 12 * IDLE_SEC, xp: 20, in: { board_other: 1 }, out: { endcoin: 3 } },
  { id: 'crypto-rig', skill: 'crypto', name: 'Крипто-риг', level: 22, time: 14 * IDLE_SEC, xp: 35, in: { board_crypto: 1, board_console: 1 }, out: { cryptodisk: 1 } },
  { id: 'crypto-drill', skill: 'crypto', name: 'Буровой майнер', level: 35, time: 16 * IDLE_SEC, xp: 55, in: { board_drill: 1, board_engine: 1 }, out: { cryptokey: 1 } },
  { id: 'crypto-core', skill: 'crypto', name: 'Ядро ЕндКоина', level: 50, time: 20 * IDLE_SEC, xp: 90, in: { board_proto: 1, core: 1 }, out: { bankcard: 1 } }
];

// компаньон, которого можно найти в каждом отделе
export const IDLE_SKILL_PETS = { mining: 'pet_ripsi', smelting: 'pet_engineer', hydro: 'pet_uma', kitchen: 'pet_catsoid', science: 'pet_cyclop', armory: 'pet_crab', crypto: 'pet_luma' };

/*
 * Враги. hp — здоровье, acc / eva — меткость и уклонение, hit — наибольший удар, speed — мс между ударами,
 * armor — броня; drops — что выпадает: [товар, от, до, шанс].
 */
export const IDLE_ENEMIES = {
  mouse: { name: 'Тоннельная мышь', hp: 10, acc: 3, eva: 2, hit: 2, speed: 2600, armor: 0, drops: [['endcoin', 1, 1, 0.5], ['rock', 1, 3, 0.4]] },
  pica: { name: 'Пика', hp: 18, acc: 4, eva: 4, hit: 3, speed: 2600, armor: 0, drops: [['grass', 2, 5, 0.6], ['mushroom', 1, 2, 0.3], ['endcoin', 1, 2, 0.5]] },
  slice: { name: 'Тоннельный ползун', hp: 28, acc: 6, eva: 6, hit: 4, speed: 2800, armor: 0, drops: [['kazmie_ore', 3, 6, 0.6], ['ammo_pistol', 3, 8, 0.3], ['endcoin', 1, 3, 0.6]] },
  spider: { name: 'Технопаук', hp: 40, acc: 9, eva: 8, hit: 5, speed: 2600, armor: 1, drops: [['board_other', 1, 1, 0.25], ['kazmie', 1, 2, 0.5], ['endcoin', 2, 4, 0.7]] },

  tonk: { name: 'Тонк', hp: 120, acc: 26, eva: 18, hit: 12, speed: 2800, armor: 3, drops: [['ardon_ore', 3, 8, 0.7], ['endcoin', 2, 5, 0.7]] },
  flyer: { name: 'Красный летун', hp: 90, acc: 34, eva: 32, hit: 11, speed: 1800, armor: 1, drops: [['ardon_crystal', 1, 2, 0.4], ['vine', 2, 4, 0.4], ['endcoin', 2, 5, 0.7]] },
  minebot: { name: 'Сбойный шахтобот', hp: 160, acc: 30, eva: 22, hit: 15, speed: 2600, armor: 6, drops: [['ardon', 1, 3, 0.6], ['board_drill', 1, 1, 0.08], ['ammo_pistol', 5, 12, 0.4], ['endcoin', 3, 6, 0.7]] },
  crab: { name: 'Бот-краб', hp: 200, acc: 34, eva: 26, hit: 17, speed: 2800, armor: 8, drops: [['kazmie_plate', 1, 2, 0.5], ['board_console', 1, 1, 0.3], ['endcoin', 3, 7, 0.7]] },

  scout: { name: 'Дрон-разведчик', hp: 180, acc: 48, eva: 44, hit: 18, speed: 1600, armor: 4, drops: [['board_crypto', 1, 1, 0.15], ['ammo_rifle', 5, 12, 0.4], ['endcoin', 4, 8, 0.7]] },
  combatbot: { name: 'Боевой бот', hp: 320, acc: 52, eva: 38, hit: 26, speed: 2400, armor: 12, drops: [['ardon_plate', 1, 1, 0.4], ['ammo_shotgun', 5, 12, 0.4], ['endcoin', 5, 10, 0.7]] },
  mushbot: { name: 'Сбойный дрон-садовник', hp: 260, acc: 46, eva: 40, hit: 22, speed: 2200, armor: 8, drops: [['bigmushroom', 2, 4, 0.6], ['mimic', 1, 1, 0.2], ['endcoin', 4, 9, 0.7]] },
  assault: { name: 'Штурмовой дрон', hp: 380, acc: 58, eva: 50, hit: 28, speed: 2000, armor: 10, drops: [['efs_crystal', 1, 3, 0.5], ['board_engine', 1, 1, 0.12], ['endcoin', 6, 12, 0.7]] },

  cyclop: { name: 'Циклоп', hp: 600, acc: 70, eva: 55, hit: 38, speed: 2600, armor: 20, drops: [['ardon_block', 1, 1, 0.4], ['core', 1, 1, 0.08], ['endcoin', 8, 16, 0.8]] },
  predator: { name: 'Хищник', hp: 520, acc: 84, eva: 72, hit: 42, speed: 2000, armor: 14, drops: [['anomaly', 1, 2, 0.4], ['board_proto', 1, 1, 0.04], ['endcoin', 8, 16, 0.8]] },
  titanbot: { name: 'Взбесившийся Титан', hp: 900, acc: 78, eva: 50, hit: 50, speed: 3000, armor: 30, drops: [['ardon_block', 1, 2, 0.5], ['core', 1, 1, 0.12], ['endcoin', 10, 20, 0.8]] },
  heavy: { name: 'Тяжёлый дрон', hp: 750, acc: 88, eva: 70, hit: 46, speed: 2400, armor: 22, drops: [['efs_crystal', 3, 6, 0.5], ['cryptokey', 1, 1, 0.06], ['endcoin', 10, 20, 0.8]] },

  goliath: { name: 'Голиаф', boss: true, hp: 3000, acc: 90, eva: 60, hit: 60, speed: 3000, armor: 35, drops: [['endcoin', 80, 150, 1], ['ardon_block', 3, 6, 1], ['medal', 1, 1, 0.25], ['pet_titan', 1, 1, 0.05]] },
  begemoth: { name: 'Бегемот', boss: true, hp: 4500, acc: 100, eva: 70, hit: 70, speed: 3200, armor: 45, drops: [['endcoin', 120, 200, 1], ['core', 1, 2, 1], ['cloak', 1, 1, 0.2], ['pet_knight', 1, 1, 0.05]] },
  larry: { name: 'Злой Ларри', boss: true, hp: 6000, acc: 120, eva: 110, hit: 80, speed: 2200, armor: 30, drops: [['endcoin', 200, 350, 1], ['board_proto', 1, 2, 1], ['glassesnight', 1, 1, 0.2], ['pet_luma', 1, 1, 0.05]] }
};

export const IDLE_ZONES = [
  { id: 'tunnels', name: 'Технические тоннели', level: 1, desc: 'Сырые тоннели под станцией. Мелкая живность и мусор.', enemies: ['mouse', 'pica', 'slice', 'spider'] },
  { id: 'caves', name: 'Базальтовые пещеры', level: 12, desc: 'Пещеры у ардоновых жил. Сюда сбежали сломанные боты шахты.', enemies: ['tonk', 'flyer', 'minebot', 'crab'] },
  { id: 'factory', name: 'Заброшенный цех', level: 25, desc: 'Цех после сбоя ИИ. Дроны до сих пор охраняют периметр.', enemies: ['scout', 'combatbot', 'mushbot', 'assault'] },
  { id: 'proto', name: 'Сектор прототипов', level: 40, desc: 'Закрытый сектор НИО. Прототипы вышли из-под контроля.', enemies: ['cyclop', 'predator', 'titanbot', 'heavy'] }
];

// боссы: бой до одной победы, вход — по ключ-картам; level — рекомендуемый уровень
export const IDLE_BOSSES = [
  { id: 'goliath', level: 30, key: { keycard: 1 } },
  { id: 'begemoth', level: 45, key: { keycard: 2 } },
  { id: 'larry', level: 60, key: { keycard: 3 } }
];

// снабжение: покупается за КЕ (и материалы); speed — во сколько раз дольше длится цикл (0.85 = на 15% быстрее)
// give — разовая покупка товаров (можно повторять)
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
  { id: 'fabsuit', skill: 'science', name: 'Фабрикатор скафандров', level: 25, cost: 6000, items: { ardon_plate: 5 }, speed: 0.85 },
  { id: 'telepad', skill: 'science', name: 'Телепад снабжения', level: 45, cost: 20000, items: { core: 2 }, speed: 0.8 },

  { id: 'weaponvend', skill: 'armory', name: 'Оружейный автомат', level: 10, cost: 1500, items: { kazmie: 20 }, speed: 0.85 },
  { id: 'fabweapon', skill: 'armory', name: 'Оружейные кейсы', level: 25, cost: 6000, items: { ardon_plate: 5 }, speed: 0.85 },
  { id: 'protopod', skill: 'armory', name: 'Капсула прототипов', level: 45, cost: 20000, items: { core: 2 }, speed: 0.8 },

  { id: 'server', skill: 'crypto', name: 'Сервер АнКо', level: 10, cost: 2500, items: { board_other: 10 }, speed: 0.85 },
  { id: 'miner', skill: 'crypto', name: 'Майнер ЕндКоина', level: 30, cost: 10000, items: { board_crypto: 5 }, speed: 0.85 },
  { id: 'uplink', skill: 'crypto', name: 'Аплинк АнКо', level: 50, cost: 40000, items: { core: 5 }, speed: 0.8 },

  // станция: без отдела
  { id: 'generator', skill: null, name: 'Генератор АнКо', level: 0, cost: 3000, items: {}, offline: 8 * 60 * 60 * 1000, desc: 'смена идёт без вас до 8 ч' },
  { id: 'titan', skill: null, name: 'Титан-смотритель', level: 0, cost: 25000, items: { board_proto: 2 }, offline: 12 * 60 * 60 * 1000, desc: 'смена идёт без вас до 12 ч' },
  { id: 'closet', skill: null, name: 'Шкаф АнКо', level: 0, cost: 3000, items: {}, bank: 25, desc: '+25 мест на складе' },
  { id: 'closetwall', skill: null, name: 'Стенной шкаф', level: 0, cost: 12000, items: { kazmie_plate: 10 }, bank: 25, desc: '+25 мест на складе' },
  { id: 'cratebig', skill: null, name: 'Склад ящиков', level: 0, cost: 40000, items: { ardon_block: 5 }, bank: 50, desc: '+50 мест на складе' },

  // бой
  { id: 'autoeat', skill: null, combat: true, name: 'Автодоктор', level: 0, cost: 2000, items: {}, desc: 'сам лечит из слота «еда», когда ОЗ меньше половины' },
  { id: 'foodsave', skill: null, combat: true, name: 'Экономный паёк', level: 0, cost: 6000, items: { ration: 10 }, desc: '20% шанс не потратить аптечку или еду' },
  { id: 'satchel', skill: null, combat: true, name: 'Сумка добычи', level: 0, cost: 2500, items: {}, loot: 8, desc: '+8 мест в мешке добычи' },
  { id: 'bigsatchel', skill: null, combat: true, name: 'Большая сумка', level: 0, cost: 10000, items: { kazmie_plate: 5 }, loot: 16, desc: '+16 мест в мешке добычи' },
  { id: 'trainer', skill: null, combat: true, name: 'Статуя Рипси', level: 0, cost: 8000, items: {}, combatXp: 0.15, desc: '+15% боевого опыта' },

  // расходники за КЕ (можно покупать сколько угодно)
  { id: 'buy-medkit', skill: null, give: { medkit: 5 }, name: 'Аптечки АнКо ×5', level: 0, cost: 300, items: {} },
  { id: 'buy-ammo', skill: null, give: { ammo_pistol: 100 }, name: 'Патроны 35 мм ×100', level: 0, cost: 150, items: {} },
  { id: 'buy-knife', skill: null, give: { knife: 1 }, name: 'Нож АнКо', level: 0, cost: 120, items: {} },
  { id: 'buy-keycard', skill: null, give: { keycard: 1 }, name: 'Ключ-карта сектора', level: 0, cost: 2500, items: {} }
];

export const IDLE_SKILL = Object.fromEntries(IDLE_SKILLS.map((skill) => [skill.id, skill]));
export const IDLE_ACTION = Object.fromEntries(IDLE_ACTIONS.map((action) => [action.id, action]));
export const IDLE_UPGRADE = Object.fromEntries(IDLE_UPGRADES.map((upgrade) => [upgrade.id, upgrade]));
export const IDLE_ZONE = Object.fromEntries(IDLE_ZONES.map((zone) => [zone.id, zone]));
export const IDLE_BOSS = Object.fromEntries(IDLE_BOSSES.map((boss) => [boss.id, boss]));
const IDLE_ALL_SKILLS = [...IDLE_SKILLS.map((skill) => skill.id), ...IDLE_COMBAT.map((skill) => skill.id)];
export const IDLE_FOCUS = ['accuracy', 'power', 'evasion'];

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

/** Мастерство действия: растёт с числом циклов, до 10 уровня; каждый уровень — на 1% быстрее. */
export const idleMasteryOf = (count) => Math.min(10, Math.floor(Math.sqrt((count ?? 0) / 25)));
export const idleMasteryNext = (level) => (level >= 10 ? null : (level + 1) ** 2 * 25);

/* ---------- случайность ---------- */

/** Следующее число генератора (mulberry32): меняет state.seed, возвращает [0, 1). */
function idleRandom(state) {
  state.seed = (state.seed + 0x6d2b79f5) >>> 0;
  let t = state.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const idleRoll = (state, from, to) => from + Math.floor(idleRandom(state) * (to - from + 1));

/* ---------- состояние ---------- */

export function idleNewState(now, seed = 1) {
  return {
    v: IDLE_VERSION,
    xp: {},
    items: {},
    act: null,
    fight: null,
    eq: {},
    hp: 100,
    hpT: now,
    focus: 'accuracy',
    loot: {},
    mastery: {},
    kills: {},
    deaths: 0,
    lastDeath: null,
    up: [],
    dust: 0,
    earned: 0,
    seed: seed >>> 0,
    t: now
  };
}

const idleNum = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

/** Восстанавливает состояние из JSON, отбрасывая всё незнакомое (старые версии, ручные правки). */
export function idleCleanState(raw, now, seed = 1) {
  const state = idleNewState(now, seed);
  if (!raw || typeof raw !== 'object') return state;
  for (const id of IDLE_ALL_SKILLS) {
    const xp = idleNum(raw.xp?.[id]);
    if (xp > 0) state.xp[id] = Math.floor(xp);
  }
  for (const id of Object.keys(IDLE_ITEMS)) {
    const qty = idleNum(raw.items?.[id]);
    if (qty > 0) state.items[id] = Math.floor(qty);
    const loot = idleNum(raw.loot?.[id]);
    if (loot > 0) state.loot[id] = Math.floor(loot);
  }
  for (const slot of IDLE_SLOTS) {
    const piece = raw.eq?.[slot.id];
    if (piece && IDLE_ITEMS[piece.id]?.slot === slot.id) state.eq[slot.id] = { id: piece.id, n: Math.max(1, Math.floor(idleNum(piece.n, 1))) };
  }
  for (const action of IDLE_ACTIONS) {
    const count = idleNum(raw.mastery?.[action.id]);
    if (count > 0) state.mastery[action.id] = Math.floor(count);
  }
  for (const id of Object.keys(IDLE_ENEMIES)) {
    const count = idleNum(raw.kills?.[id]);
    if (count > 0) state.kills[id] = Math.floor(count);
  }
  if (Array.isArray(raw.up)) state.up = raw.up.filter((id, index) => IDLE_UPGRADE[id] && !IDLE_UPGRADE[id].give && raw.up.indexOf(id) === index);
  if (raw.act && IDLE_ACTION[raw.act.id] && Number.isFinite(raw.act.since)) state.act = { id: raw.act.id, since: Math.min(now, raw.act.since) };
  const fight = raw.fight;
  if (fight && (IDLE_ZONE[fight.zone] || IDLE_BOSS[fight.boss]) && Number.isFinite(fight.t)) {
    state.fight = {
      zone: IDLE_ZONE[fight.zone] ? fight.zone : null,
      boss: IDLE_ZONE[fight.zone] ? null : fight.boss,
      enemy: IDLE_ENEMIES[fight.enemy] ? fight.enemy : null,
      ehp: idleNum(fight.ehp),
      pNext: idleNum(fight.pNext, now),
      eNext: idleNum(fight.eNext, now),
      respawn: idleNum(fight.respawn, now),
      eatReady: idleNum(fight.eatReady),
      reg: idleNum(fight.reg, now),
      t: Math.min(now, fight.t)
    };
    state.act = null; // одно занятие за раз
  }
  state.hp = Math.max(1, Math.floor(idleNum(raw.hp, 100)));
  state.hpT = Math.min(now, idleNum(raw.hpT, now));
  state.focus = IDLE_FOCUS.includes(raw.focus) ? raw.focus : 'accuracy';
  state.deaths = Math.max(0, Math.floor(idleNum(raw.deaths)));
  const death = raw.lastDeath;
  if (death && (death.item === null || IDLE_ITEMS[death.item])) state.lastDeath = { item: death.item, enemy: IDLE_ENEMIES[death.enemy] ? death.enemy : null, t: idleNum(death.t) };
  state.dust = Math.max(0, Math.min(1, idleNum(raw.dust)));
  state.earned = Math.max(0, Math.floor(idleNum(raw.earned)));
  state.seed = Number.isFinite(raw.seed) ? raw.seed >>> 0 : seed >>> 0;
  state.t = idleNum(raw.t, now);
  state.hp = Math.min(state.hp, idleStats(state).maxHp);
  return state;
}

export const idleSkillLevel = (state, skill) => idleLevelOf(state.xp[skill] ?? 0);

const idleSumUp = (state, field) => state.up.reduce((sum, id) => sum + (IDLE_UPGRADE[id]?.[field] ?? 0), 0);

export function idleOfflineCap(state) {
  return state.up.reduce((cap, id) => Math.max(cap, IDLE_UPGRADE[id]?.offline ?? 0), BASE_OFFLINE_MS);
}

export const idleBankSize = (state) => IDLE_BANK_BASE + idleSumUp(state, 'bank');
export const idleLootSize = (state) => IDLE_LOOT_BASE + idleSumUp(state, 'loot');
export const idleBankUsed = (state) => Object.keys(state.items).length;
export const idleBankHasRoom = (state, id) => (state.items[id] ?? 0) > 0 || idleBankUsed(state) < idleBankSize(state);

function idleAddItem(state, id, n) {
  state.items[id] = (state.items[id] ?? 0) + n;
  if (state.items[id] <= 0) delete state.items[id];
}

const idlePetOf = (state) => IDLE_ITEMS[state.eq.pet?.id]?.pet ?? null;

/** Длительность цикла: снабжение, компаньон и мастерство. */
export function idleActionTime(state, action) {
  let factor = state.up.reduce((product, id) => (IDLE_UPGRADE[id]?.skill === action.skill ? product * (IDLE_UPGRADE[id].speed ?? 1) : product), 1);
  const pet = idlePetOf(state);
  if (pet?.skill === action.skill) factor *= pet.speed;
  factor *= 1 - 0.01 * idleMasteryOf(state.mastery[action.id]);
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
  if (Object.keys(action.out).some((id) => !idleBankHasRoom(state, id))) return 'bank';
  return null;
}

/* ---------- бой: характеристики ---------- */

export const IDLE_FISTS = { name: 'Кулаки', dmg: 3, speed: 2200, acc: 0 };

/** Боевые характеристики бойца с учётом уровней, снаряжения и компаньона. */
export function idleStats(state) {
  const lv = (id) => idleSkillLevel(state, id);
  const worn = IDLE_SLOTS.map((slot) => IDLE_ITEMS[state.eq[slot.id]?.id]).filter(Boolean);
  const sum = (field) => worn.reduce((total, item) => total + (item[field] ?? 0), 0);
  const weapon = IDLE_ITEMS[state.eq.weapon?.id] ?? IDLE_FISTS;
  const ranged = Boolean(weapon.ranged);
  const pet = idlePetOf(state);
  const power = ranged ? lv('ranged') : lv('power');
  return {
    weapon,
    ranged,
    ammo: weapon.ammo ?? null,
    speed: weapon.speed,
    acc: 10 + 3 * lv('accuracy') + sum('acc'),
    maxHit: Math.max(1, Math.round(weapon.dmg * (1 + 0.04 * power) * (1 + (pet?.dmg ?? 0)))),
    eva: 10 + 3 * lv('evasion') + sum('eva'),
    armor: sum('armor') + (pet?.armor ?? 0),
    maxHp: 100 + 4 * lv('evasion') + sum('hp')
  };
}

/** Шанс попасть: меткость против уклонения, от 5% до 95%. */
export function idleHitChance(acc, eva) {
  return Math.max(0.05, Math.min(0.95, 0.6 + (0.4 * (acc - eva)) / Math.max(acc, eva, 1)));
}

/** Урон после брони: каждые 60 брони вдвое снижают удар. */
export const idleArmorCut = (damage, armor) => Math.max(1, Math.round((damage * 60) / (60 + armor)));

/** Можно ли надеть: null — можно. */
export function idleCannotEquip(state, id) {
  const item = IDLE_ITEMS[id];
  if (!item?.slot) return 'slot';
  if (!(state.items[id] > 0)) return 'no-items';
  for (const [skill, level] of Object.entries(item.req ?? {})) if (idleSkillLevel(state, skill) < level) return 'level';
  return null;
}

/** Надевает товар со склада; стопки (патроны, еда) переносит целиком. Старое снимается на склад. */
export function idleEquip(state, id) {
  const why = idleCannotEquip(state, id);
  if (why) return why;
  const slot = IDLE_SLOTS.find((entry) => entry.id === IDLE_ITEMS[id].slot);
  const old = state.eq[slot.id];
  if (old && old.id === id && slot.stack) {
    old.n += state.items[id];
    delete state.items[id];
    return null;
  }
  const n = slot.stack ? state.items[id] : 1;
  idleAddItem(state, id, -n);
  if (old) idleAddItem(state, old.id, old.n);
  state.eq[slot.id] = { id, n };
  const max = idleStats(state).maxHp;
  if (state.hp > max) state.hp = max;
  return null;
}

export function idleUnequip(state, slotId) {
  const old = state.eq[slotId];
  if (!old) return 'empty';
  if (!idleBankHasRoom(state, old.id)) return 'bank';
  idleAddItem(state, old.id, old.n);
  delete state.eq[slotId];
  const max = idleStats(state).maxHp;
  if (state.hp > max) state.hp = max;
  return null;
}

/** Вне боя ОЗ восстанавливаются сами. */
function idleRegen(state, now) {
  if (!state.fight) {
    const ticks = Math.floor(Math.max(0, now - state.hpT) / IDLE_REGEN_MS);
    state.hp = Math.min(idleStats(state).maxHp, state.hp + ticks);
    state.hpT += ticks * IDLE_REGEN_MS;
    if (state.hpT < now - IDLE_REGEN_MS) state.hpT = now;
  } else {
    state.hpT = now;
  }
}

/** Съесть из слота «еда»; null — съедено, иначе причина. */
function idleEatAt(state, at) {
  const food = state.eq.food;
  if (!food) return 'empty';
  const max = idleStats(state).maxHp;
  if (state.hp >= max) return 'full';
  state.hp = Math.min(max, state.hp + IDLE_ITEMS[food.id].heal);
  const saved = state.up.includes('foodsave') && idleRandom(state) < 0.2;
  if (!saved) food.n -= 1;
  if (food.n <= 0) delete state.eq.food;
  if (state.fight) state.fight.eatReady = at + IDLE_EAT_COOLDOWN_MS;
  return null;
}

export function idleEat(state, now) {
  if (state.fight && state.fight.eatReady > now) return 'cooldown';
  return idleEatAt(state, now);
}

/** Почему бой нельзя начать: null — можно. */
export function idleCannotFight(state, target) {
  const boss = IDLE_BOSS[target];
  if (!boss && !IDLE_ZONE[target]) return 'bad-value';
  const stats = idleStats(state);
  if (stats.ranged && stats.ammo !== 'energy' && IDLE_ITEMS[state.eq.ammo?.id]?.kind !== stats.ammo) return 'ammo';
  if (!boss) return null;
  for (const [id, need] of Object.entries(boss.key)) if ((state.items[id] ?? 0) < need) return 'key';
  return null;
}

export function idleStartFight(state, target, now) {
  const why = idleCannotFight(state, target);
  if (why) return why;
  idleRegen(state, now);
  const boss = IDLE_BOSS[target];
  if (boss) for (const [id, need] of Object.entries(boss.key)) idleAddItem(state, id, -need);
  state.act = null;
  state.fight = { zone: boss ? null : target, boss: boss ? target : null, enemy: null, ehp: 0, pNext: now, eNext: now, respawn: now + 500, eatReady: 0, reg: now, t: now };
  state.hpT = now;
  return null;
}

/** Остановить работу или бой. */
export function idleStop(state, now) {
  if (state.fight) {
    state.fight = null;
    state.hpT = now;
  }
  state.act = null;
}

function idlePickEnemy(state) {
  const fight = state.fight;
  if (fight.boss) return fight.boss;
  const list = IDLE_ZONE[fight.zone].enemies;
  return list[Math.floor(idleRandom(state) * list.length)];
}

function idleAddLoot(state, id, n, report) {
  if (!state.loot[id] && Object.keys(state.loot).length >= idleLootSize(state)) {
    report.lost = (report.lost ?? 0) + n;
    return;
  }
  state.loot[id] = (state.loot[id] ?? 0) + n;
  report.loot[id] = (report.loot[id] ?? 0) + n;
}

/** Смерть: теряется одна случайная надетая вещь (сначала — не стопки, компаньон не теряется), бой кончается. */
function idleDie(state, at, enemy, report) {
  const pieces = IDLE_SLOTS.filter((slot) => state.eq[slot.id] && !slot.stack && slot.id !== 'pet').map((slot) => slot.id);
  const stacks = IDLE_SLOTS.filter((slot) => state.eq[slot.id] && slot.stack).map((slot) => slot.id);
  const pool = pieces.length ? pieces : stacks;
  let lost = null;
  if (pool.length) {
    const slot = pool[Math.floor(idleRandom(state) * pool.length)];
    lost = state.eq[slot].id;
    delete state.eq[slot];
  }
  state.deaths += 1;
  state.lastDeath = { item: lost, enemy, t: at };
  state.fight = null;
  state.hp = idleStats(state).maxHp;
  state.hpT = at;
  report.died = { item: lost, enemy };
  report.stopped = 'death';
}

/** Бой от fight.t до `end`: удары по очереди, добыча, опыт, еда, смерть. */
function idleSettleFight(state, end, report) {
  const fight = state.fight;
  let stats = idleStats(state);
  const xpBoost = 1 + idleSumUp(state, 'combatXp');
  const autoEat = state.up.includes('autoeat');
  let events = 0;
  while (state.fight && events < IDLE_MAX_EVENTS) {
    events += 1;
    if (!fight.enemy) {
      if (fight.respawn > end) break;
      fight.enemy = idlePickEnemy(state);
      fight.ehp = IDLE_ENEMIES[fight.enemy].hp;
      fight.pNext = fight.respawn + stats.speed;
      fight.eNext = fight.respawn + IDLE_ENEMIES[fight.enemy].speed;
    }
    const enemy = IDLE_ENEMIES[fight.enemy];
    const at = Math.min(fight.pNext, fight.eNext);
    if (at > end) break;
    if (at - fight.reg >= IDLE_FIGHT_REGEN_MS) {
      const ticks = Math.floor((at - fight.reg) / IDLE_FIGHT_REGEN_MS);
      state.hp = Math.min(stats.maxHp, state.hp + ticks);
      fight.reg += ticks * IDLE_FIGHT_REGEN_MS;
    }
    if (fight.pNext <= fight.eNext) {
      // ход бойца
      if (stats.ranged && stats.ammo !== 'energy') {
        const ammo = state.eq.ammo;
        if (!ammo || IDLE_ITEMS[ammo.id].kind !== stats.ammo) {
          state.fight = null;
          state.hpT = at;
          report.stopped = 'ammo';
          break;
        }
        ammo.n -= 1;
        if (ammo.n <= 0) delete state.eq.ammo;
      }
      fight.pNext += stats.speed;
      if (idleRandom(state) < idleHitChance(stats.acc, enemy.eva)) {
        const damage = Math.min(fight.ehp, idleArmorCut(idleRoll(state, 1, stats.maxHit), enemy.armor));
        fight.ehp -= damage;
        const skill = state.focus === 'power' && stats.ranged ? 'ranged' : state.focus;
        const xp = Math.round(damage * 1.2 * xpBoost);
        const before = idleLevelOf(state.xp[skill] ?? 0);
        state.xp[skill] = (state.xp[skill] ?? 0) + xp;
        if (idleLevelOf(state.xp[skill]) !== before) stats = idleStats(state); // новый уровень — сразу в силе
        report.xp[skill] = (report.xp[skill] ?? 0) + xp;
        if (fight.ehp <= 0) {
          state.kills[fight.enemy] = (state.kills[fight.enemy] ?? 0) + 1;
          report.kills[fight.enemy] = (report.kills[fight.enemy] ?? 0) + 1;
          for (const [id, from, to, chance] of enemy.drops) if (idleRandom(state) < chance) idleAddLoot(state, id, idleRoll(state, from, to), report);
          if (enemy.boss) {
            state.fight = null;
            state.hpT = at;
            report.stopped = 'boss';
            break;
          }
          fight.enemy = null;
          fight.respawn = at + IDLE_RESPAWN_MS;
        }
      }
    } else {
      // ход врага
      fight.eNext += enemy.speed;
      if (idleRandom(state) < idleHitChance(enemy.acc, stats.eva)) {
        state.hp -= idleArmorCut(idleRoll(state, 1, enemy.hit), stats.armor);
        if (state.hp <= 0) {
          idleDie(state, at, fight.enemy, report);
          break;
        }
      }
      if (autoEat && state.eq.food && state.hp <= stats.maxHp / 2 && at >= fight.eatReady) {
        idleEatAt(state, at);
        report.eaten = (report.eaten ?? 0) + 1;
      }
    }
  }
  if (state.fight) fight.t = end;
}

/**
 * Доводит состояние до момента `now`: засчитывает законченные циклы работы или ход боя.
 * Работа и бой идут не дольше idleOfflineCap после последнего захода.
 * Меняет `state` на месте и возвращает итог: { cycles, items, xp, loot, kills, stopped, capped, died }.
 */
export function idleSettle(state, now) {
  const report = { cycles: 0, items: {}, xp: {}, loot: {}, kills: {}, stopped: null, capped: false, died: null };
  const cap = idleOfflineCap(state);

  if (state.fight) {
    const from = state.fight.t;
    let end = now;
    if (now - from > cap) {
      end = from + cap;
      report.capped = true;
    }
    idleSettleFight(state, end, report);
    if (state.fight && report.capped) {
      // смена стояла: бой продолжается с текущего момента
      const shift = now - end;
      state.fight.pNext += shift;
      state.fight.eNext += shift;
      state.fight.respawn += shift;
      state.fight.eatReady += shift;
      state.fight.reg += shift;
      state.fight.t = now;
    }
    idleRegen(state, now);
    state.t = now;
    return report;
  }

  idleRegen(state, now);
  const act = state.act;
  const action = act ? IDLE_ACTION[act.id] : null;
  if (!action) {
    state.act = null;
    state.t = now;
    return report;
  }
  const time = idleActionTime(state, action);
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
  if (cycles > 0 && Object.keys(action.out).some((id) => !idleBankHasRoom(state, id))) {
    cycles = 0;
    report.stopped = 'bank';
  }
  if (cycles > 0) {
    for (const [id, need] of Object.entries(action.in)) {
      idleAddItem(state, id, -need * cycles);
      report.items[id] = -need * cycles;
    }
    for (const [id, made] of Object.entries(action.out)) {
      idleAddItem(state, id, made * cycles);
      report.items[id] = (report.items[id] ?? 0) + made * cycles;
    }
    // редкие находки: каждый цикл — свой бросок
    const finds = Object.entries({ ...(action.chance ?? {}), endcoin: IDLE_COIN_CHANCE, [IDLE_SKILL_PETS[action.skill]]: IDLE_PET_CHANCE });
    for (let i = 0; i < cycles; i += 1) {
      for (const [id, chance] of finds) {
        if (idleRandom(state) < chance && idleBankHasRoom(state, id)) {
          idleAddItem(state, id, 1);
          report.items[id] = (report.items[id] ?? 0) + 1;
          if (IDLE_ITEMS[id].pet) report.pet = id;
        }
      }
    }
    state.xp[action.skill] = (state.xp[action.skill] ?? 0) + action.xp * cycles;
    report.xp[action.skill] = action.xp * cycles;
    state.mastery[action.id] = (state.mastery[action.id] ?? 0) + cycles;
  }
  report.cycles = cycles;
  if (report.stopped) state.act = null;
  else if (report.capped) act.since = now;
  else act.since += cycles * time;
  state.t = now;
  return report;
}

/** Забрать мешок добычи на склад (сколько поместится); возвращает число забранных видов. */
export function idleTakeLoot(state) {
  let taken = 0;
  for (const [id, n] of Object.entries(state.loot)) {
    if (!idleBankHasRoom(state, id)) continue;
    idleAddItem(state, id, n);
    delete state.loot[id];
    taken += 1;
  }
  return taken;
}

/* ---------- деньги ---------- */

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
  idleAddItem(state, id, -qty);
  state.earned += payout;
  return { payout };
}

/** Почему снабжение нельзя купить (кроме денег, их проверяет сервер): null — можно. */
export function idleCannotBuy(state, upgrade) {
  if (!upgrade.give && state.up.includes(upgrade.id)) return 'owned';
  if (upgrade.skill && idleSkillLevel(state, upgrade.skill) < upgrade.level) return 'level';
  for (const [id, need] of Object.entries(upgrade.items)) if ((state.items[id] ?? 0) < need) return 'materials';
  for (const id of Object.keys(upgrade.give ?? {})) if (!idleBankHasRoom(state, id)) return 'bank';
  return null;
}

export function idleApplyUpgrade(state, upgrade) {
  for (const [id, need] of Object.entries(upgrade.items)) idleAddItem(state, id, -need);
  for (const [id, n] of Object.entries(upgrade.give ?? {})) idleAddItem(state, id, n);
  if (!upgrade.give) state.up.push(upgrade.id);
}

// Единый файл для вставки в редактор Worker в панели Cloudflare (собран из src/config.js + src/economy.js + src/liar.js + src/tanks.js + src/arcade.js + src/idle.js + src/index.js).
// Не правьте вручную: меняйте src/ и пересобирайте (python3 worker/build-bundle.py).

// с этого уровня доступны promote, demote, transfer, resetpass, fire, broadcast (adduser — всем вошедшим, но не выше своего уровня)
const ADMIN_LEVEL = 10;
const MAX_LEVEL = 999;
// с этого уровня доступно редактирование рынка (команда marketedit); держите в соответствии с `market_admin_level` в `_data/console.yml`
const MARKET_ADMIN_LEVEL = 999;

const ACTIONS = new Set(['read', 'denied', 'bad-code', 'hack-failed', 'article']);

const START_BALANCE = 1000;
const MAX_BET = 10000;
const FEE = 0.05; // комиссия биржи с каждой сделки (5%)
const TICK_MS = 5000; // как часто меняются цены
const HISTORY_TICKS = 72; // сколько тиков истории отдаём клиенту (6 минут)
const LIQUIDITY = 20000; // сделка на столько КЕ двигает цену примерно на 100% (на деле — на долю этого)
const DEMAND_HALF_MS = 4 * 60 * 1000; // за это время влияние спроса ослабевает вдвое
const MAX_PRESSURE = 0.7; // цена от спроса меняется не больше чем в e^0.7 ≈ 2 раза
const MAX_IMPACT = 0.07; // одна сделка двигает цену не больше чем на ≈ 7%
const CRASH_RATE = 0.09; // рост множителя «Взлёта» в секунду (экспонента)
const CRASH_GRACE_MS = 400; // запас на задержку сети: нажатие «Забрать» засчитывается, если успело до обвала с учётом пинга

// group — корпорация-владелец: компании одной корпорации движутся отчасти вместе
// vol — размах колебаний, noise — «шум» отдельных тиков
const ASSETS = [
  { id: 'ANRX', name: 'AnroxComputers', group: 'Anrox', kind: 'акции', base: 120, vol: 0.2, noise: 0.012 },
  { id: 'AIB', name: 'Anrox InterCorp Bank', group: 'Anrox', kind: 'банк', base: 95, vol: 0.16, noise: 0.01 },
  { id: 'GNG', name: 'Girls&Guns', group: 'Anrox', kind: 'акции', base: 70, vol: 0.38, noise: 0.022 },
  { id: 'ENDI', name: 'EndiCoin', group: 'Anrox', kind: 'крипто', base: 15, vol: 0.75, noise: 0.05 },
  { id: 'MGLX', name: 'MiliGalax', group: 'MiliGalax', kind: 'акции', base: 150, vol: 0.24, noise: 0.014 },
  { id: 'GWPN', name: 'Galax Weapons', group: 'MiliGalax', kind: 'оружие', base: 80, vol: 0.3, noise: 0.018 },
  { id: 'GAUT', name: 'Galax Automatics', group: 'MiliGalax', kind: 'автоматика', base: 55, vol: 0.34, noise: 0.02 },
  { id: 'STDU', name: 'StarDust', group: 'StarDust', kind: 'акции', base: 110, vol: 0.22, noise: 0.013 },
  { id: 'SMIN', name: 'Star Minerals', group: 'StarDust', kind: 'ресурс', base: 40, vol: 0.45, noise: 0.028 },
  { id: 'SARD', name: 'Star Ardon', group: 'StarDust', kind: 'ресурс', base: 210, vol: 0.55, noise: 0.032 },
  { id: 'SUBE', name: 'Subea', group: 'Subea', kind: 'акции', base: 130, vol: 0.2, noise: 0.012 },
  { id: 'SIMP', name: 'Subea Implanters', group: 'Subea', kind: 'импланты', base: 65, vol: 0.36, noise: 0.022 },
  { id: 'SPHA', name: 'Subea Pharmaceutics', group: 'Subea', kind: 'фарма', base: 90, vol: 0.28, noise: 0.017 }
];

/* ---------- цены ---------- */

function mix(a, b) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function saltOf(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
}

// шум, плавный между отметками, чтобы график выглядел живым, а не «пилой»
function smoothNoise(salt, tick, scale) {
  const x = tick / scale;
  const i = Math.floor(x);
  const f = x - i;
  const t = f * f * (3 - 2 * f);
  return mix(salt, i) * (1 - t) + mix(salt, i + 1) * t - 0.5;
}

function waves(salt, tick) {
  const phase = (n) => mix(salt, 1000 + n) * Math.PI * 2;
  return 0.55 * Math.sin(tick / 42 + phase(1)) + 0.3 * Math.sin(tick / 11.5 + phase(2)) + 0.15 * Math.sin(tick / 3.4 + phase(3));
}

function priceAt(asset, tick, seed = '') {
  const salt = saltOf(`${seed}:${asset.id}`);
  const groupSalt = saltOf(`${seed}:group:${asset.group ?? asset.id}`);
  // half of the swing is shared with the corporation's other companies, half is the company's own
  const swing = 0.5 * waves(groupSalt, tick) + 0.5 * waves(salt, tick);
  const noise = smoothNoise(salt, tick, 6) * 0.5 + smoothNoise(salt ^ 0x5bd1e995, tick, 1.7) * 0.5;
  const price = asset.base * Math.exp(asset.vol * swing * 1.15 + asset.noise * 4 * noise);
  return Math.max(1, Math.round(price * 100) / 100);
}

const tickOf = (now) => Math.floor(now / TICK_MS);

/**
 * Давление спроса на момент `at`: сумма влияний сделок (покупка +, продажа −), каждое затухает со временем.
 * events — [{ t, impact }] по одному активу. Цена = базовая цена × e^давление.
 */
function pressureAt(events, at) {
  let sum = 0;
  for (const event of events) {
    if (event.t <= at) sum += event.impact * 0.5 ** ((at - event.t) / DEMAND_HALF_MS);
  }
  return Math.max(-MAX_PRESSURE, Math.min(MAX_PRESSURE, sum));
}

function marketPrice(asset, tick, seed, events, at) {
  return Math.max(1, Math.round(priceAt(asset, tick, seed) * Math.exp(pressureAt(events ?? [], at)) * 100) / 100);
}

// насколько сделка на сумму `value` сдвинет цену; считается точно, чтобы игрок заранее видел итоговую сумму
function tradeImpact(value) {
  return Math.min(MAX_IMPACT, value / LIQUIDITY);
}

function snapshot(now, seed, demand = {}, assets = ASSETS) {
  const tick = tickOf(now);
  return {
    tick,
    tickMs: TICK_MS,
    nextIn: TICK_MS - (now % TICK_MS),
    assets: assets.map((asset) => {
      const events = demand[asset.id] ?? [];
      const history = [];
      for (let k = tick - HISTORY_TICKS + 1; k <= tick; k += 1) {
        history.push(marketPrice(asset, k, seed, events, k === tick ? now : k * TICK_MS));
      }
      return {
        id: asset.id,
        name: asset.name,
        group: asset.group,
        kind: asset.kind,
        price: history[history.length - 1],
        demand: Math.round(pressureAt(events, now) * 1000) / 1000,
        history
      };
    })
  };
}

/* ---------- казино ---------- */

function randomFloat() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}

const randomInt = (max, rng = randomFloat) => Math.floor(rng() * max);

// слоты: три барабана, символы с весами, выигрыш — три одинаковых или пара
const SLOT_SYMBOLS = [
  { s: '7', weight: 1, triple: 100 },
  { s: '◆', weight: 2, triple: 40 },
  { s: '★', weight: 3, triple: 20 },
  { s: 'Ω', weight: 4, triple: 12 },
  { s: '♥', weight: 6, triple: 7 },
  { s: '♣', weight: 7, triple: 5 },
  { s: '¤', weight: 8, triple: 3 }
];
const SLOT_PAIR = 1.6; // две одинаковые — небольшой выигрыш (общая отдача около 92%)

function spinSlots(rng = randomFloat) {
  const total = SLOT_SYMBOLS.reduce((sum, item) => sum + item.weight, 0);
  const pick = () => {
    let roll = rng() * total;
    for (const item of SLOT_SYMBOLS) {
      roll -= item.weight;
      if (roll < 0) return item;
    }
    return SLOT_SYMBOLS[SLOT_SYMBOLS.length - 1];
  };
  const reels = [pick(), pick(), pick()];
  let multiplier = 0;
  if (reels[0].s === reels[1].s && reels[1].s === reels[2].s) multiplier = reels[0].triple;
  else if (reels[0].s === reels[1].s || reels[1].s === reels[2].s || reels[0].s === reels[2].s) multiplier = SLOT_PAIR;
  return { reels: reels.map((item) => item.s), multiplier };
}

// рулетка (европейская, один ноль)
const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
const rouletteColor = (n) => (n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black');

const ROULETTE_BETS = {
  red: { pays: 2, wins: (n) => rouletteColor(n) === 'red' },
  black: { pays: 2, wins: (n) => rouletteColor(n) === 'black' },
  odd: { pays: 2, wins: (n) => n > 0 && n % 2 === 1 },
  even: { pays: 2, wins: (n) => n > 0 && n % 2 === 0 },
  low: { pays: 2, wins: (n) => n >= 1 && n <= 18 },
  high: { pays: 2, wins: (n) => n >= 19 },
  dozen: { pays: 3, wins: (n, v) => n >= 1 && Math.ceil(n / 12) === v, check: (v) => v >= 1 && v <= 3 },
  number: { pays: 36, wins: (n, v) => n === v, check: (v) => v >= 0 && v <= 36 }
};

function spinRoulette(type, value, rng = randomFloat) {
  const bet = ROULETTE_BETS[type];
  if (!bet || (bet.check && !bet.check(value))) return null;
  const number = randomInt(37, rng);
  return { number, color: rouletteColor(number), multiplier: bet.wins(number, value) ? bet.pays : 0 };
}

// кости: бросок 1–100, ставка «меньше» или «больше» порога; выплата обратно пропорциональна шансу
const DICE_EDGE = 0.98;

function diceChance(mode, target) {
  return mode === 'under' ? (target - 1) / 100 : (100 - target) / 100;
}

const diceMultiplier = (mode, target) => Math.floor((DICE_EDGE / diceChance(mode, target)) * 100) / 100;

function rollDice(mode, target, rng = randomFloat) {
  if (!['under', 'over'].includes(mode) || !Number.isInteger(target) || target < 2 || target > 99) return null;
  if (diceChance(mode, target) <= 0.01 || diceChance(mode, target) >= 0.98) return null;
  const roll = 1 + randomInt(100, rng);
  const win = mode === 'under' ? roll < target : roll > target;
  return { roll, multiplier: win ? diceMultiplier(mode, target) : 0 };
}

// «Взлёт»: множитель растёт, пока не «рухнет»; игрок должен успеть забрать выигрыш
function crashPoint(rng = randomFloat) {
  const r = rng();
  return Math.min(500, Math.max(1, Math.floor(93 / (1 - r)) / 100)); // 93 + запас на пинг ≈ 96% отдачи
}

const crashMultiplier = (elapsedMs) => Math.floor(Math.exp((CRASH_RATE * elapsedMs) / 1000) * 100) / 100;

// общий «Взлёт»: один раунд на всех — кто-то запускает раунд, минута на ставки, полёт, показ итога, затем снова можно запускать
const CRASH_BET_WINDOW_MS = 60000; // минута на ставки после запуска раунда
const CRASH_RESULT_MS = 7000;

// с какого момента полёта раунд считается рухнувшим (с запасом на пинг)
const crashDurationMs = (crash) => Math.ceil((Math.log(crash) / CRASH_RATE) * 1000) + CRASH_GRACE_MS + 50;

const LIAR_TURN_MS = 40000; // время на ход; потом ход делается за игрока
const LIAR_AFK_LIMIT = 3; // сколько ходов подряд можно пропустить, прежде чем вылетишь
const LIAR_HAND = 5;
const LIAR_LOG = 40;
const TABLE_CARDS = ['Q', 'K', 'A'];

// the deck is sized to the number of players still in the game, so every hand is dealt out of the whole deck:
// 4 players — 20 cards, 3 — 15, 2 — 10 (five cards each)
const LIAR_DECKS = {
  4: { A: 6, K: 6, Q: 6, J: 2 },
  3: { A: 4, K: 4, Q: 4, J: 3 },
  2: { A: 3, K: 3, Q: 3, J: 1 }
};

function shuffle(list, rng) {
  const cards = [...list];
  for (let i = cards.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

const aliveSeats = (state) => state.players.map((player, seat) => (player.alive ? seat : -1)).filter((seat) => seat >= 0);

function nextAlive(state, seat) {
  const count = state.players.length;
  for (let step = 1; step <= count; step += 1) {
    const candidate = (seat + step) % count;
    if (state.players[candidate].alive) return candidate;
  }
  return seat;
}

const note = (state, event, now) => {
  state.log.push({ t: now, ...event });
  if (state.log.length > LIAR_LOG) state.log.splice(0, state.log.length - LIAR_LOG);
};

/** A new game: seats in the order given, a secret bullet position in every revolver. */
function liarStart(players, stake, rng, now) {
  const state = {
    round: 0,
    stake,
    pot: stake * players.length,
    players: players.map((player) => ({ key: player.key, name: player.name, alive: true, hand: [], pulls: 0, bullet: Math.floor(rng() * 6), idle: 0 })),
    table: 'A',
    turn: 0,
    last: null,
    deadline: 0,
    log: [],
    winner: null
  };
  newRound(state, 0, rng, now);
  return state;
}

function newRound(state, starter, rng, now) {
  const mix = LIAR_DECKS[Math.min(4, Math.max(2, aliveSeats(state).length))];
  const deck = shuffle(Object.entries(mix).flatMap(([card, count]) => Array(count).fill(card === 'J' ? 'J' : card)), rng);
  for (const player of state.players) player.hand = [];
  for (let round = 0; round < LIAR_HAND; round += 1) {
    for (const player of state.players) if (player.alive) player.hand.push(deck.pop());
  }
  state.round += 1;
  state.table = TABLE_CARDS[Math.floor(rng() * TABLE_CARDS.length)];
  state.last = null;
  state.turn = state.players[starter].alive ? starter : nextAlive(state, starter);
  state.deadline = now + LIAR_TURN_MS;
  note(state, { type: 'round', round: state.round, table: state.table, starter: state.turn }, now);
}

function finishIfAlone(state, now) {
  const alive = aliveSeats(state);
  if (alive.length === 1) {
    state.winner = alive[0];
    state.deadline = 0;
    note(state, { type: 'win', seat: alive[0], pot: state.pot }, now);
    return true;
  }
  return false;
}

function error(code) {
  const failure = new Error(code);
  failure.code = code;
  return failure;
}

/** The player puts 1–3 cards face down and says they are the table card. */
function liarPlay(state, seat, indexes, rng, now) {
  if (state.winner !== null) throw error('over');
  if (seat !== state.turn) throw error('not-your-turn');
  const player = state.players[seat];
  const picked = [...new Set(indexes)];
  if (picked.length < 1 || picked.length > 3 || picked.length !== indexes.length || picked.some((i) => !Number.isInteger(i) || i < 0 || i >= player.hand.length)) {
    throw error('bad-cards');
  }
  const cards = picked.map((i) => player.hand[i]);
  player.hand = player.hand.filter((_, i) => !picked.includes(i));
  player.idle = 0;
  state.last = { seat, cards, count: cards.length };
  note(state, { type: 'play', seat, count: cards.length }, now);
  state.turn = nextAlive(state, seat);
  state.deadline = now + LIAR_TURN_MS;
  // a player with an empty hand has nothing to play: he has to call the previous player a liar
  if (state.players[state.turn].hand.length === 0) liarCall(state, state.turn, rng, now, true);
}

/** "Лжец!": the last cards are shown; the loser of the dispute pulls the trigger of his own revolver. */
function liarCall(state, seat, rng, now, forced = false) {
  if (state.winner !== null) throw error('over');
  if (seat !== state.turn) throw error('not-your-turn');
  if (!state.last) throw error('nothing-to-call');
  const caller = seat;
  const accused = state.last.seat;
  const cards = state.last.cards;
  const truth = cards.every((card) => card === state.table || card === 'J');
  const loser = truth ? caller : accused;
  state.players[caller].idle = forced ? state.players[caller].idle : 0;
  note(state, { type: 'liar', caller, accused, cards, truth, loser, forced, table: state.table }, now);

  const victim = state.players[loser];
  const fired = victim.pulls === victim.bullet;
  victim.pulls += 1;
  note(state, { type: 'shot', seat: loser, pull: victim.pulls, fired }, now);
  if (fired) {
    victim.alive = false;
    victim.hand = [];
    note(state, { type: 'out', seat: loser, reason: 'shot' }, now);
    if (finishIfAlone(state, now)) return;
  }
  newRound(state, loser, rng, now);
}

/** Leaving a running game: the player is out and his stake stays in the pot. */
function liarForfeit(state, seat, reason, rng, now) {
  const player = state.players[seat];
  if (!player || !player.alive || state.winner !== null) return;
  player.alive = false;
  player.hand = [];
  note(state, { type: 'out', seat, reason }, now);
  if (finishIfAlone(state, now)) return;
  newRound(state, nextAlive(state, seat), rng, now);
}

/** Nobody acts for too long: the game plays the first card for the player, and kicks out those who keep sleeping. */
function liarTimeout(state, rng, now) {
  if (state.winner !== null || !state.deadline || now <= state.deadline) return false;
  const seat = state.turn;
  const player = state.players[seat];
  const skipped = player.idle + 1;
  if (skipped >= LIAR_AFK_LIMIT) {
    liarForfeit(state, seat, 'afk', rng, now);
    return true;
  }
  if (player.hand.length > 0) liarPlay(state, seat, [0], rng, now);
  else liarCall(state, seat, rng, now, true);
  player.idle = skipped; // a move made for the player must not look like his own
  return true;
}

/** What one player may see: his own hand, the others' card counts, revolver wear, the public log. */
function liarView(state, key, now) {
  const me = state.players.findIndex((player) => player.key === key);
  const lastBack = state.last ? { seat: state.last.seat, count: state.last.count } : null;
  return {
    round: state.round,
    stake: state.stake,
    pot: state.pot,
    table: state.winner === null ? state.table : null,
    turn: state.winner === null ? state.turn : null,
    deadline: state.deadline,
    now,
    me,
    hand: me >= 0 ? state.players[me].hand : [],
    last: lastBack,
    winner: state.winner,
    players: state.players.map((player, seat) => ({ name: player.name, seat, alive: player.alive, cards: player.hand.length, pulls: player.pulls, me: seat === me })),
    log: state.log
  };
}

const TANK_TICK_MS = 300;
const TANK_COUNTDOWN = 10; // тактов до начала боя
const TANK_MAX_TICKS = 600; // бой не длиннее трёх минут
const TANK_LIVES = 3;
const TANK_SHIELD = 5; // тактов неуязвимости после возрождения
const BULLET_STEPS = 2; // клеток за такт у снаряда
const TANK_LOG = 30;

const TANK_W = 19;
const TANK_H = 13;

// . пусто · B кирпич (пробивается) · S сталь · W вода (танк не проедет, снаряд пролетит) · G кусты (скрывают танк)
const TANK_MAPS = {
  yard: {
    name: 'Кирпичный двор',
    rows: [
      '...................',
      '.BB.BB..S.S..BB.BB.',
      '.BB.BB.......BB.BB.',
      '...................',
      '.SS..BBB...BBB..SS.',
      '.....B.......B.....',
      '..B..B.GGGGG.B..B..',
      '.....B.......B.....',
      '.SS..BBB...BBB..SS.',
      '...................',
      '.BB.BB.......BB.BB.',
      '.BB.BB..S.S..BB.BB.',
      '...................'
    ]
  },
  maze: {
    name: 'Стальной лабиринт',
    rows: [
      '...................',
      '.S.BBB.S...S.BBB.S.',
      '.S.....S.B.S.....S.',
      '.S.SSS.......SSS.S.',
      '...S...BB.BB...S...',
      'BB.S.BB.....BB.S.BB',
      '...W...........W...',
      'BB.S.BB.....BB.S.BB',
      '...S...BB.BB...S...',
      '.S.SSS.......SSS.S.',
      '.S.....S.B.S.....S.',
      '.S.BBB.S...S.BBB.S.',
      '...................'
    ]
  },
  river: {
    name: 'Река',
    rows: [
      '...................',
      '.BB..GG.....GG..BB.',
      '.BB..GG.B.B.GG..BB.',
      '...................',
      '.S...............S.',
      'WWW..WWWWWWWWW..WWW',
      'WWW..W.......W..WWW',
      'WWW..WWWWWWWWW..WWW',
      '.S...............S.',
      '...................',
      '.BB..GG.B.B.GG..BB.',
      '.BB..GG.....GG..BB.',
      '...................'
    ]
  }
};

// где появляется каждый танк: по углам арены
const TANK_SPAWNS = [
  [0, 0],
  [TANK_W - 1, TANK_H - 1],
  [TANK_W - 1, 0],
  [0, TANK_H - 1]
];

const TANK_DIRS = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };
const isDir = (value) => Object.hasOwn(TANK_DIRS, value);

const tankNote = (state, event) => {
  state.log.push({ tick: state.tick, ...event });
  if (state.log.length > TANK_LOG) state.log.splice(0, state.log.length - TANK_LOG);
};

const tankCell = (state, x, y) => (x < 0 || y < 0 || x >= TANK_W || y >= TANK_H ? '#' : state.grid[y][x]);
const tankAt = (state, x, y) => state.players.findIndex((player) => player.alive && player.x === x && player.y === y);

function tankSetCell(state, x, y, value) {
  const row = state.grid[y];
  state.grid[y] = row.slice(0, x) + value + row.slice(x + 1);
}

/** The nearest free cell to a spawn point (the spawn itself unless a tank sits on it). */
function tankFreeNear(state, [sx, sy]) {
  const seen = new Set([`${sx},${sy}`]);
  const queue = [[sx, sy]];
  while (queue.length) {
    const [x, y] = queue.shift();
    if (['.', 'G'].includes(tankCell(state, x, y)) && tankAt(state, x, y) < 0) return [x, y];
    for (const [dx, dy] of Object.values(TANK_DIRS)) {
      const next = [x + dx, y + dy];
      const mark = `${next[0]},${next[1]}`;
      if (tankCell(state, next[0], next[1]) !== '#' && !seen.has(mark)) {
        seen.add(mark);
        queue.push(next);
      }
    }
  }
  return [sx, sy];
}

function tankStart(players, mapId, stake, now) {
  const map = TANK_MAPS[mapId] ?? TANK_MAPS.yard;
  const state = {
    map: TANK_MAPS[mapId] ? mapId : 'yard',
    mapName: map.name,
    grid: [...map.rows],
    tick: 0,
    nextTick: now + TANK_TICK_MS,
    stake,
    pot: stake * players.length,
    players: players.map((player, seat) => ({
      key: player.key,
      name: player.name,
      x: TANK_SPAWNS[seat][0],
      y: TANK_SPAWNS[seat][1],
      dir: seat === 1 || seat === 2 ? 'L' : 'R',
      alive: true,
      lives: TANK_LIVES,
      kills: 0,
      shield: 0,
      cool: 0,
      cmd: { move: null, fire: null },
      seen: 0 // the stamp of the last input that was carried out
    })),
    bullets: [],
    log: [],
    over: false,
    winners: []
  };
  tankNote(state, { type: 'start' });
  return state;
}

/** The player's wish for the next tick: where to drive and/or where to shoot. A newer wish replaces the older one. */
function tankInput(state, seat, move, fire) {
  const player = state.players[seat];
  if (!player || !player.alive || state.over) return;
  if (isDir(move)) player.cmd.move = move;
  if (isDir(fire)) player.cmd.fire = fire;
}

function tankFinish(state, winners) {
  state.over = true;
  state.winners = winners;
  state.bullets = [];
  tankNote(state, { type: 'over', winners });
}

function tankCheckEnd(state) {
  if (state.over) return;
  const alive = state.players.map((player, seat) => (player.alive ? seat : -1)).filter((seat) => seat >= 0);
  if (alive.length <= 1) tankFinish(state, alive);
}

function tankHit(state, victimSeat, ownerSeat) {
  const victim = state.players[victimSeat];
  victim.lives -= 1;
  const owner = state.players[ownerSeat];
  if (owner && ownerSeat !== victimSeat) owner.kills += 1;
  if (victim.lives <= 0) {
    victim.alive = false;
    tankNote(state, { type: 'dead', victim: victimSeat, owner: ownerSeat });
    tankCheckEnd(state);
    return;
  }
  tankNote(state, { type: 'hit', victim: victimSeat, owner: ownerSeat, lives: victim.lives });
  const [x, y] = tankFreeNear(state, TANK_SPAWNS[victimSeat]);
  victim.x = x;
  victim.y = y;
  victim.shield = TANK_SHIELD;
}

function tankMoveBullets(state) {
  for (let step = 0; step < BULLET_STEPS; step += 1) {
    for (const bullet of [...state.bullets]) {
      if (!state.bullets.includes(bullet)) continue; // already removed in this step
      const [dx, dy] = TANK_DIRS[bullet.dir];
      const x = bullet.x + dx;
      const y = bullet.y + dy;
      const remove = () => {
        state.bullets = state.bullets.filter((item) => item !== bullet);
      };
      const cell = tankCell(state, x, y);
      if (cell === '#' || cell === 'S') {
        remove();
        continue;
      }
      if (cell === 'B') {
        tankSetCell(state, x, y, '.');
        remove();
        continue;
      }
      const other = state.bullets.find((item) => item !== bullet && item.x === x && item.y === y);
      if (other) {
        state.bullets = state.bullets.filter((item) => item !== bullet && item !== other);
        continue;
      }
      const victim = tankAt(state, x, y);
      if (victim >= 0) {
        remove();
        if (state.players[victim].shield <= 0) tankHit(state, victim, bullet.owner);
        if (state.over) return;
        continue;
      }
      bullet.x = x;
      bullet.y = y;
    }
  }
}

/** One tick of the battle. */
function tankStep(state) {
  if (state.over) return;
  state.tick += 1;

  if (state.tick <= TANK_COUNTDOWN) {
    for (const player of state.players) player.cmd = { move: null, fire: null };
    if (state.tick === TANK_COUNTDOWN) tankNote(state, { type: 'go' });
    return;
  }

  const count = state.players.length;
  for (let i = 0; i < count; i += 1) {
    // the order of moves is rotated, so nobody always wins the fight for a cell
    const seat = (i + state.tick) % count;
    const player = state.players[seat];
    if (!player.alive) continue;
    const { move, fire } = player.cmd;
    player.cmd = { move: null, fire: null };
    if (move) {
      player.dir = move;
      const [dx, dy] = TANK_DIRS[move];
      const x = player.x + dx;
      const y = player.y + dy;
      if (['.', 'G'].includes(tankCell(state, x, y)) && tankAt(state, x, y) < 0) {
        player.x = x;
        player.y = y;
      }
    }
    // one shell in the air per tank, like in the original
    if (fire && player.cool <= 0 && !state.bullets.some((bullet) => bullet.owner === seat)) {
      state.bullets.push({ x: player.x, y: player.y, dir: fire, owner: seat });
      player.cool = 1;
    }
  }
  for (const player of state.players) {
    if (player.cool > 0) player.cool -= 1;
    if (player.shield > 0) player.shield -= 1;
  }

  tankMoveBullets(state);
  if (state.over) return;

  if (state.tick >= TANK_MAX_TICKS) {
    // time is up: the most lives win, then the most kills; equal tanks share the pot
    const alive = state.players.map((player, seat) => ({ seat, player })).filter((item) => item.player.alive);
    const best = Math.max(...alive.map((item) => item.player.lives * 100 + item.player.kills));
    tankFinish(state, alive.filter((item) => item.player.lives * 100 + item.player.kills === best).map((item) => item.seat));
  }
}

/** Runs the ticks that are due; `inputs` are the newest wishes as { seat, t, move, fire }. Returns true if anything changed. */
function tankAdvance(state, now, inputs = []) {
  if (state.over || now < state.nextTick) return false;
  let first = true;
  let guard = 0;
  while (!state.over && now >= state.nextTick && guard < 6) {
    if (first) {
      for (const input of inputs) {
        const player = state.players[input.seat];
        if (player && input.t > player.seen) {
          tankInput(state, input.seat, input.move, input.fire);
          player.seen = input.t;
        }
      }
      first = false;
    }
    tankStep(state);
    state.nextTick += TANK_TICK_MS;
    guard += 1;
  }
  if (!state.over && now >= state.nextTick) state.nextTick = now + TANK_TICK_MS; // far behind: do not try to catch up
  return true;
}

function tankForfeit(state, seat) {
  const player = state.players[seat];
  if (!player || !player.alive || state.over) return;
  player.alive = false;
  player.lives = 0;
  tankNote(state, { type: 'left', victim: seat });
  tankCheckEnd(state);
}

/** What one player sees: everything, except enemy tanks hiding in the bushes (unless right next to him). */
function tankView(state, key, now) {
  const me = state.players.findIndex((player) => player.key === key);
  const watcher = me >= 0 && state.players[me].alive ? state.players[me] : null;
  return {
    map: state.map,
    mapName: state.mapName,
    grid: state.grid,
    tick: state.tick,
    countdown: Math.max(0, TANK_COUNTDOWN - state.tick),
    timeLeft: Math.max(0, TANK_MAX_TICKS - state.tick),
    tickMs: TANK_TICK_MS,
    now,
    nextTick: state.nextTick,
    me,
    stake: state.stake,
    pot: state.pot,
    over: state.over,
    winners: state.winners,
    bullets: state.bullets.map((bullet) => ({ x: bullet.x, y: bullet.y, dir: bullet.dir, owner: bullet.owner })),
    players: state.players.map((player, seat) => {
      const base = { seat, name: player.name, alive: player.alive, lives: player.lives, kills: player.kills, me: seat === me };
      if (!player.alive) return base;
      const hidden = watcher && seat !== me && tankCell(state, player.x, player.y) === 'G' && (Math.abs(player.x - watcher.x) > 1 || Math.abs(player.y - watcher.y) > 1);
      return hidden ? { ...base, hidden: true } : { ...base, x: player.x, y: player.y, dir: player.dir, shield: player.shield };
    }),
    log: state.log
  };
}

const ARCADE_TICK_MS = 250;
const ARCADE_COUNTDOWN = 12; // тактов на подготовку
const ARCADE_LOG = 20;
const TRON_MAX_TICKS = 480;
const SNAKE_MAX_TICKS = 480;
const SNAKE_START_LEN = 3;

const ARC_DIRS = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };
const ARC_OPPOSITE = { U: 'D', D: 'U', L: 'R', R: 'L' };

const ARC_W = 28;
const ARC_H = 16;

const arcBlank = () => Array.from({ length: ARC_H }, () => '.'.repeat(ARC_W));

function arcCarve(rows, cells) {
  const grid = rows.map((row) => [...row]);
  for (const [x, y] of cells) if (grid[y]?.[x] !== undefined) grid[y][x] = '#';
  return grid.map((row) => row.join(''));
}

const arcRect = (x0, y0, x1, y1) => {
  const cells = [];
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) cells.push([x, y]);
  return cells;
};

/** Seats start in the corners, looking at the middle. */
const ARC_STARTS = [
  { x: 3, y: 3, dir: 'R' },
  { x: ARC_W - 4, y: ARC_H - 4, dir: 'L' },
  { x: ARC_W - 4, y: 3, dir: 'D' },
  { x: 3, y: ARC_H - 4, dir: 'U' }
];

const ARCADE_MAPS = {
  open: { name: 'Пустошь', rows: arcBlank() },
  pillars: {
    name: 'Колонны',
    rows: arcCarve(arcBlank(), [...arcRect(8, 4, 9, 5), ...arcRect(18, 4, 19, 5), ...arcRect(8, 10, 9, 11), ...arcRect(18, 10, 19, 11), ...arcRect(13, 7, 14, 8)])
  },
  cross: {
    name: 'Крест',
    rows: arcCarve(arcBlank(), [...arcRect(12, 3, 15, 4), ...arcRect(12, 11, 15, 12), ...arcRect(6, 7, 9, 8), ...arcRect(18, 7, 21, 8)])
  }
};

const arcNote = (state, event) => {
  state.log.push({ ...event, tick: state.tick });
  if (state.log.length > ARCADE_LOG) state.log.shift();
};

const arcWall = (state, x, y) => x < 0 || y < 0 || x >= ARC_W || y >= ARC_H || state.grid[y][x] === '#';

function arcBase(kind, players, mapId, stake, now) {
  const id = ARCADE_MAPS[mapId] ? mapId : 'open';
  return {
    kind,
    map: id,
    mapName: ARCADE_MAPS[id].name,
    w: ARC_W,
    h: ARC_H,
    grid: [...ARCADE_MAPS[id].rows],
    tick: 0,
    nextTick: now + ARCADE_TICK_MS,
    stake,
    pot: stake * players.length,
    players: players.map((player, seat) => ({
      key: player.key,
      name: player.name,
      alive: true,
      x: ARC_STARTS[seat].x,
      y: ARC_STARTS[seat].y,
      dir: ARC_STARTS[seat].dir,
      want: ARC_STARTS[seat].dir,
      seen: 0
    })),
    log: [],
    over: false,
    winners: []
  };
}

function arcadeStart(kind, players, mapId, stake, now) {
  const state = arcBase(kind, players, mapId, stake, now);
  if (kind === 'tron') {
    state.trail = arcBlank(); // the seat digit where a light wall stands
    state.players.forEach((player, seat) => arcTrail(state, player.x, player.y, String(seat)));
  } else {
    state.snakes = state.players.map((player) => {
      const [dx, dy] = ARC_DIRS[player.dir];
      return Array.from({ length: SNAKE_START_LEN }, (_, i) => [player.x - dx * i, player.y - dy * i]); // head first
    });
    state.food = [];
    state.scores = state.players.map(() => 0);
    for (let i = 0; i < 2 + players.length; i += 1) arcFood(state);
  }
  arcNote(state, { type: 'start' });
  return state;
}

function arcTrail(state, x, y, value) {
  const row = [...state.trail[y]];
  row[x] = value;
  state.trail[y] = row.join('');
}

/** A tiny deterministic generator keeps the state reproducible and free of Math.random in the middle of a tick. */
function arcRand(state) {
  state.seed = (Math.imul(state.seed ?? 1234567 + state.tick * 7919, 1103515245) + 12345) >>> 0;
  return state.seed / 4294967296;
}

function arcOccupied(state, x, y) {
  if (state.grid[y][x] === '#') return true;
  if (state.food.some(([fx, fy]) => fx === x && fy === y)) return true;
  return state.snakes.some((snake, seat) => state.players[seat].alive && snake.some(([sx, sy]) => sx === x && sy === y));
}

function arcFood(state) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const x = Math.floor(arcRand(state) * ARC_W);
    const y = Math.floor(arcRand(state) * ARC_H);
    if (!arcOccupied(state, x, y)) {
      state.food.push([x, y]);
      return;
    }
  }
}

/** The player's wish: a direction (a turn back into oneself is ignored). */
function arcadeInput(state, seat, move) {
  const player = state.players[seat];
  if (!player || !player.alive || state.over || !ARC_DIRS[move]) return;
  if (move !== ARC_OPPOSITE[player.dir]) player.want = move;
}

function arcAlive(state) {
  const alive = state.players.map((player, seat) => (player.alive ? seat : -1)).filter((seat) => seat >= 0);
  return alive;
}

function arcFinish(state, winners) {
  state.over = true;
  state.winners = winners;
  arcNote(state, { type: 'over', winners });
}

function arcKill(state, seat, reason) {
  const player = state.players[seat];
  if (!player.alive) return;
  player.alive = false;
  arcNote(state, { type: 'crash', seat, reason });
  if (state.kind === 'tron') {
    // a dead cycle's wall vanishes, so the arena does not clog up
    state.trail = state.trail.map((row) => [...row].map((ch) => (ch === String(seat) ? '.' : ch)).join(''));
  }
}

function arcJudge(state, diedNow) {
  const alive = arcAlive(state);
  if (alive.length === 1) arcFinish(state, alive);
  else if (alive.length === 0) arcFinish(state, diedNow); // everyone fell in the same tick: a draw
  else if (state.tick - ARCADE_COUNTDOWN >= (state.kind === 'tron' ? TRON_MAX_TICKS : SNAKE_MAX_TICKS)) {
    if (state.kind === 'tron') arcFinish(state, alive);
    else {
      const best = Math.max(...alive.map((seat) => state.snakes[seat].length));
      arcFinish(state, alive.filter((seat) => state.snakes[seat].length === best));
    }
  }
}

/** One tick of the match. */
function arcadeStep(state) {
  if (state.over) return;
  state.tick += 1;
  if (state.tick <= ARCADE_COUNTDOWN) {
    for (const player of state.players) player.dir = player.want;
    if (state.tick === ARCADE_COUNTDOWN) arcNote(state, { type: 'go' });
    return;
  }

  const heads = state.players.map((player) => {
    if (!player.alive) return null;
    player.dir = player.want;
    const [dx, dy] = ARC_DIRS[player.dir];
    return [player.x + dx, player.y + dy];
  });
  const dead = new Map(); // seat -> reason

  if (state.kind === 'tron') {
    heads.forEach((head, seat) => {
      if (!head) return;
      const [x, y] = head;
      if (arcWall(state, x, y)) dead.set(seat, 'wall');
      else if (state.trail[y][x] !== '.') dead.set(seat, 'trail');
    });
  } else {
    const eats = heads.map((head) => head && state.food.some(([fx, fy]) => fx === head[0] && fy === head[1]));
    const solid = new Set();
    state.snakes.forEach((snake, seat) => {
      if (!state.players[seat].alive) return;
      snake.forEach(([sx, sy], i) => {
        if (i === snake.length - 1 && !eats[seat]) return; // the tail moves away
        solid.add(`${sx},${sy}`);
      });
    });
    heads.forEach((head, seat) => {
      if (!head) return;
      if (arcWall(state, head[0], head[1])) dead.set(seat, 'wall');
      else if (solid.has(`${head[0]},${head[1]}`)) dead.set(seat, 'body');
    });
    state.eats = eats;
  }

  // two heads in one cell, or two cycles swapping places: both are lost
  heads.forEach((head, a) => {
    if (!head) return;
    heads.forEach((other, b) => {
      if (a >= b || !other) return;
      const same = head[0] === other[0] && head[1] === other[1];
      const swap = head[0] === state.players[b].x && head[1] === state.players[b].y && other[0] === state.players[a].x && other[1] === state.players[a].y;
      if (same || swap) {
        dead.set(a, 'head');
        dead.set(b, 'head');
      }
    });
  });

  heads.forEach((head, seat) => {
    if (!head || dead.has(seat)) return;
    const player = state.players[seat];
    player.x = head[0];
    player.y = head[1];
    if (state.kind === 'tron') arcTrail(state, head[0], head[1], String(seat));
    else {
      const snake = state.snakes[seat];
      snake.unshift([head[0], head[1]]);
      if (state.eats[seat]) {
        state.food = state.food.filter(([fx, fy]) => fx !== head[0] || fy !== head[1]);
        state.scores[seat] += 1;
        arcFood(state);
      } else snake.pop();
    }
  });
  delete state.eats;
  for (const [seat, reason] of dead) arcKill(state, seat, reason);
  arcJudge(state, [...dead.keys()]);
}

/** Runs the ticks that are due. Steering wishes arrive as inputs [{seat, t, move}]. */
function arcadeAdvance(state, now, inputs = []) {
  if (state.over || now < state.nextTick) return false;
  let first = true;
  let guard = 0;
  while (!state.over && now >= state.nextTick && guard < 6) {
    if (first) {
      for (const input of inputs) {
        const player = state.players[input.seat];
        if (player && input.t > player.seen) {
          arcadeInput(state, input.seat, input.move);
          player.seen = input.t;
        }
      }
      first = false;
    }
    arcadeStep(state);
    state.nextTick += ARCADE_TICK_MS;
    guard += 1;
  }
  if (!state.over && now >= state.nextTick) state.nextTick = now + ARCADE_TICK_MS;
  return true;
}

function arcadeForfeit(state, seat) {
  const player = state.players[seat];
  if (!player || !player.alive || state.over) return;
  arcKill(state, seat, 'left');
  if (state.kind === 'snake') state.snakes[seat] = [];
  arcJudge(state, []);
}

function arcadeView(state, key, now) {
  const base = {
    kind: state.kind,
    map: state.map,
    mapName: state.mapName,
    w: state.w,
    h: state.h,
    grid: state.grid,
    tick: state.tick,
    countdown: Math.max(0, ARCADE_COUNTDOWN - state.tick),
    timeLeft: Math.max(0, (state.kind === 'tron' ? TRON_MAX_TICKS : SNAKE_MAX_TICKS) - Math.max(0, state.tick - ARCADE_COUNTDOWN)),
    tickMs: ARCADE_TICK_MS,
    now,
    nextTick: state.nextTick,
    me: state.players.findIndex((player) => player.key === key),
    stake: state.stake,
    pot: state.pot,
    over: state.over,
    winners: state.winners,
    players: state.players.map((player, seat) => ({
      seat,
      name: player.name,
      alive: player.alive,
      me: player.key === key,
      x: player.x,
      y: player.y,
      dir: player.dir,
      ...(state.kind === 'snake' ? { len: state.snakes[seat].length, score: state.scores[seat] } : {})
    })),
    log: state.log
  };
  if (state.kind === 'tron') return { ...base, trail: state.trail };
  return { ...base, snakes: state.snakes, food: state.food };
}

const IDLE_VERSION = 4;
const BASE_OFFLINE_MS = 4 * 60 * 60 * 1000; // сколько смена идёт без игрока, пока он не заглянет
const IDLE_MAX_SELL = 1000000000;
const IDLE_BANK_BASE = 50; // сколько разных товаров помещается на складе
const IDLE_LOOT_BASE = 8; // сколько разных трофеев помещается в мешке добычи
const IDLE_RESPAWN_MS = 2500; // пауза между врагами
const IDLE_EAT_COOLDOWN_MS = 3000;
const IDLE_REGEN_MS = 1000; // вне боя — 1 ОЗ за столько мс
const IDLE_FIGHT_REGEN_MS = 4000; // в бою — 1 ОЗ за столько мс
const IDLE_PET_CHANCE = 1 / 4000; // шанс найти компаньона отдела за цикл
const IDLE_COIN_CHANCE = 0.01; // шанс найти ЕндКоин за цикл любой работы
const IDLE_MAX_EVENTS = 400000; // предохранитель боевого цикла
const IDLE_STIM_CHARGES = 25; // столько циклов работы действует один стимулятор
const IDLE_CHRONO_BASE = 12 * 60 * 60 * 1000; // хроно-банк вмещает столько времени без улучшений
const IDLE_SPEEDS = [1, 1.5, 2, 3, 5, 7.5, 10]; // ускорения хроно; 7.5 и 10 открываются снабжением
const IDLE_RP_BASE = 500; // очков НИО помещается в банк
const IDLE_HUNT_ROLLS = 2; // замен контракта СБ
const IDLE_PET_FLEE = 0.03; // шанс, что компаньон сбежит, когда бойца ранят (меньше с «Командованием»)
const IDLE_DOT_TICK_MS = 2000; // яд и ожоги врагов бьют раз в столько мс

// отделы; market — тикер биржи, за курсом которого следуют цены продукции отдела
const IDLE_SKILLS = [
  { id: 'mining', name: 'Шахта', verb: 'Добыча', desc: 'Бур вгрызается в базальт: порода, казми, ардон и кристаллы.', market: 'SMIN' },
  { id: 'smelting', name: 'Плавильня', verb: 'Переплавка', desc: 'Руда превращается в листы казми и слитки ардона.', market: 'SARD' },
  { id: 'hydro', name: 'Оранжерея', verb: 'Выращивание', desc: 'Ардоновая флора: трава, грибы и цветы, которые лучше не трогать.', market: 'SUBE' },
  { id: 'kitchen', name: 'Пищеблок', verb: 'Готовка', desc: 'Из урожая — пайки, энергетики и ардоновое вино. Всё это лечит в бою.', market: 'SUBE' },
  { id: 'science', name: 'Фабрикатор', verb: 'Сборка', desc: 'Из материалов — платы и энергоядра для машин корпорации.', market: 'GAUT' },
  { id: 'armory', name: 'Оружейная', verb: 'Производство', desc: 'Оружие, броня, патроны, аптечки и ключ-карты для бойцов АнКо.', market: 'GWPN' },
  { id: 'crypto', name: 'Майнинг ЕндКоина', verb: 'Майнинг', desc: 'Машины АнКо считают блоки. Награда — в ЕндКоинах.', market: 'ENDI' },
  { id: 'reactor', name: 'Энергоблок', verb: 'Выработка', desc: 'Энергоячейки для всей станции: без них не работают Фабрикатор, Оружейная, майнинг и сделки.', market: 'STDU' },
  {
    id: 'contraband',
    name: 'Контрабанда',
    verb: 'Сборка',
    desc: 'Подпольная мастерская: взрывчатка и краденое снаряжение. Быстро и дорого, но каждая партия стоит здоровья.',
    market: 'GNG',
    locked: 'unlock-contraband'
  },
  { id: 'blackmarket', name: 'Чёрный рынок', verb: 'Сделка', desc: 'Теневые сделки с ЕндКоинами и картами банка. Только для проверенных сотрудников.', market: 'AIB', locked: 'unlock-blackmarket' },
  {
    id: 'implants',
    name: 'Имплантология',
    verb: 'Сборка',
    desc: 'Нейрочипы и импланты для бойцов. Из каждой партии может выйти имплант классом выше.',
    market: 'SIMP',
    locked: 'unlock-implants'
  },
  { id: 'memes', name: 'Мем-отдел', verb: 'Постинг', desc: 'Корпоративный юмор в промышленных масштабах. Ест энергию, производит стикеры и легенды.', market: 'ANRX', locked: 'unlock-memes' }
];

// особые правила отделов (подробности — в idleSettleAction)
const IDLE_RULES = {
  mining: 'Глубокие жилы опасны: у работы есть шанс обвала — без добычи и с уроном по здоровью. Ранен слишком сильно — шахта ждёт, пока боец отлежится.',
  smelting: 'Серия: чем дольше плавильня гонит одно и то же, тем быстрее (до −10%, больше — со снабжением). Смена работы сбрасывает серию.',
  hydro: 'Лотки: с первым лотком каждая грядка заодно даёт урожай соседней слева, со вторым — и справа (если хватает уровня).',
  kitchen: 'Печи: каждая печь удваивает выход младших рецептов — первая печь удваивает первый рецепт, вторая — первые два и т. д.',
  contraband: 'Кровь на руках: каждая партия стоит здоровья. Когда здоровья не хватает, мастерская ждёт, пока боец не отлежится.',
  armory: 'Разнообразие: каждый освоенный рецепт ускоряет всю оружейную на 2% (до 5 рецептов, больше — со снабжением).',
  reactor: 'Энергоячейки нужны другим отделам. Опасные работы энергоблока дают быстрые деньги ценой опыта, а разгон реактора может убить бойца — и хроно на них не действует.',
  implants: 'Каждая сборка с шансом 5% даёт имплант классом выше, а с шансом 20% — два импланта.',
  memes: 'Мемы делаются за секунды, но жгут энергоячейки. Без энергии отдел встаёт.'
};

// навыки вне отделов: опыт за заказы НИО и контракты СБ
const IDLE_EXTRA = [
  { id: 'research', name: 'НИО', desc: 'Заказы научного отдела: сдайте предметы — получите очки НИО и опыт.' },
  { id: 'hunting', name: 'Контракты СБ', desc: 'Убейте N врагов из заказа СБ — получите опыт и ЕндКоины в мешок добычи.' }
];

// боевые навыки: качаются в бою, опыт идёт в тот, что выбран фокусом
const IDLE_COMBAT = [
  { id: 'accuracy', name: 'Меткость', desc: 'Шанс попасть по врагу.' },
  { id: 'power', name: 'Сила', desc: 'Урон холодным оружием и кулаками.' },
  { id: 'ranged', name: 'Стрельба', desc: 'Урон огнестрелом и энергооружием.' },
  { id: 'evasion', name: 'Защита', desc: 'Уклонение и запас здоровья.' },
  { id: 'command', name: 'Командование', desc: 'Компаньоны реже сбегают, урон немного выше.' }
];

const IDLE_SLOTS = [
  { id: 'weapon', name: 'Оружие' },
  { id: 'head', name: 'Голова' },
  { id: 'body', name: 'Тело' },
  { id: 'hands', name: 'Руки' },
  { id: 'feet', name: 'Ноги' },
  { id: 'eyes', name: 'Глаза' },
  { id: 'neck', name: 'Шея' },
  { id: 'ammo', name: 'Патроны', stack: true },
  { id: 'food', name: 'Аптечка / еда', stack: true },
  { id: 'implant', name: 'Имплант' },
  { id: 'pet', name: 'Компаньоны', stack: true }
];

/*
 * Товары. skill — отдел склада (и биржевой курс цены), price — КЕ за штуку.
 * slot — куда надевается; req — нужные уровни; acc/dmg/eva/armor/hp — прибавки; speed — мс между ударами оружия;
 * ammo — тип патронов оружия (energy — без патронов), ranged — стрелковое; kind — тип патрона; heal — сколько ОЗ лечит;
 * pet — компаньон: skill + speed (работа быстрее) или боевые прибавки.
 */
const IDLE_ITEMS = {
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
  stunbaton: { name: 'Шок-дубинка', skill: 'armory', price: 12, slot: 'weapon', burn: true, dmg: 9, speed: 2200, acc: 8, req: { power: 5 } },
  sabre: { name: 'Сабля АнКо', skill: 'armory', price: 30, slot: 'weapon', dmg: 14, speed: 2400, acc: 12, req: { power: 15 } },
  spire: { name: 'Копьё АнКо', skill: 'armory', price: 60, slot: 'weapon', dmg: 21, speed: 2800, acc: 15, req: { power: 25 } },
  sword: { name: 'Меч АнКо', skill: 'armory', price: 90, slot: 'weapon', dmg: 26, speed: 2600, acc: 22, req: { power: 35 } },
  line: { name: 'Энерголезвие', skill: 'armory', price: 160, slot: 'weapon', burn: true, dmg: 36, speed: 2400, acc: 30, req: { power: 45 } },
  // огнестрел и энергооружие
  pistol: { name: 'Пистолет АнКо', skill: 'armory', price: 16, slot: 'weapon', ranged: true, ammo: 'pistol', dmg: 8, speed: 1800, acc: 10, req: { ranged: 1 } },
  vector: { name: 'ПП «Вектор»', skill: 'armory', price: 28, slot: 'weapon', ranged: true, ammo: 'pistol', dmg: 7, speed: 1100, acc: 8, req: { ranged: 12 } },
  shotgun: { name: 'Дробовик АнКо', skill: 'armory', price: 45, slot: 'weapon', ranged: true, ammo: 'shotgun', dmg: 24, speed: 2600, acc: 6, req: { ranged: 20 } },
  rifle: { name: 'Винтовка АнКо', skill: 'armory', price: 70, slot: 'weapon', ranged: true, ammo: 'rifle', dmg: 22, speed: 2000, acc: 25, req: { ranged: 30 } },
  autorifle: { name: 'Штурмовая винтовка', skill: 'armory', price: 110, slot: 'weapon', ranged: true, ammo: 'rifle', dmg: 17, speed: 1200, acc: 22, req: { ranged: 40 } },
  heatgun: { name: 'Тепловая пушка', skill: 'armory', price: 260, slot: 'weapon', ranged: true, burn: true, ammo: 'energy', dmg: 32, speed: 2000, acc: 30, req: { ranged: 50 } },
  // патроны (одна штука — один выстрел)
  ammo_pistol: { name: 'Патроны 35 мм', skill: 'armory', price: 0.15, slot: 'ammo', kind: 'pistol' },
  ammo_shotgun: { name: 'Патроны 50 кал.', skill: 'armory', price: 0.3, slot: 'ammo', kind: 'shotgun' },
  ammo_rifle: { name: 'Патроны 30 мм', skill: 'armory', price: 0.3, slot: 'ammo', kind: 'rifle' },
  // броня
  helmet: { name: 'Каска АнКо', skill: 'armory', price: 5, slot: 'head', armor: 3, req: { evasion: 1 } },
  helmet_armor: { name: 'Бронешлем', skill: 'armory', price: 16, slot: 'head', armor: 7, req: { evasion: 12 } },
  dusk_helm: { name: 'Шлем «Сумрак»', skill: 'armory', price: 40, slot: 'head', armor: 12, burnArmor: 6, eva: 5, req: { evasion: 26 } },
  titan_helm: { name: 'Шлем «Титан»', skill: 'armory', price: 110, slot: 'head', armor: 20, burnArmor: 8, hp: 20, req: { evasion: 45 } },
  vest: { name: 'Бронежилет АнКо', skill: 'armory', price: 10, slot: 'body', armor: 6, req: { evasion: 1 } },
  granite: { name: 'Скафандр «Гранит»', skill: 'armory', price: 30, slot: 'body', armor: 14, hp: 20, req: { evasion: 16 } },
  knight: { name: 'Скафандр «Рыцарь»', skill: 'armory', price: 80, slot: 'body', armor: 24, burnArmor: 10, hp: 40, req: { evasion: 32 } },
  titan_suit: { name: 'Скафандр «Титан»', skill: 'armory', price: 170, slot: 'body', armor: 36, burnArmor: 16, hp: 80, req: { evasion: 50 } },
  gloves: { name: 'Перчатки АнКо', skill: 'armory', price: 4, slot: 'hands', acc: 5, req: { accuracy: 1 } },
  kazmie_gloves: { name: 'Перчатки казми', skill: 'armory', price: 12, slot: 'hands', acc: 10, armor: 2, req: { accuracy: 18 } },
  titan_gloves: { name: 'Перчатки «Титан»', skill: 'armory', price: 45, slot: 'hands', acc: 18, armor: 5, req: { accuracy: 40 } },
  boots: { name: 'Ботинки АнКо', skill: 'armory', price: 4, slot: 'feet', eva: 4, req: { evasion: 1 } },
  heavy_boots: { name: 'Тяжёлые ботинки', skill: 'armory', price: 12, slot: 'feet', armor: 4, eva: 6, req: { evasion: 15 } },
  magboots: { name: 'Магнитные ботинки', skill: 'armory', price: 50, slot: 'feet', eva: 14, req: { evasion: 36 } },
  glasses: { name: 'Очки АнКо', skill: 'armory', price: 5, slot: 'eyes', acc: 4, luck: 5, req: { accuracy: 5 } },
  glasseshud: { name: 'Тактический ИЛС', skill: 'armory', price: 25, slot: 'eyes', acc: 12, luck: 8, req: { accuracy: 28 } },
  glassesnight: { name: 'ПНВ АнКо', skill: 'armory', price: 70, slot: 'eyes', acc: 20, eva: 5, luck: 12, req: { accuracy: 48 } },
  // медицина (слот «еда»)
  medkit: { name: 'Аптечка АнКо', skill: 'armory', price: 6, slot: 'food', heal: 70 },
  medipen: { name: 'Медипен «Омега»', skill: 'armory', price: 18, slot: 'food', heal: 160 },
  // доступ к боссам
  keycard: { name: 'Ключ-карта сектора', skill: 'armory', price: 20 },
  // трофеи боссов
  medal: { name: 'Медаль АнКо', skill: 'armory', price: 150, slot: 'neck', acc: 8, hp: 30, regen: 1, huntXp: 0.15, req: { evasion: 20 } },
  cloak: { name: 'Плащ консула', skill: 'armory', price: 300, slot: 'neck', eva: 12, hp: 40, armor: 4, burnArmor: 8, req: { evasion: 35 } },

  // стимуляторы: кладутся в отдел, действуют IDLE_STIM_CHARGES циклов
  stim_hydro: { name: 'Удобрение АнКо', skill: 'kitchen', price: 4, stim: { skill: 'hydro', next: 0.2, text: '20% шанс урожая следующей культуры' } },
  stim_mining: { name: 'Стабилизатор породы', skill: 'kitchen', price: 5, stim: { skill: 'mining', noRisk: true, text: 'обвалов не бывает' } },
  stim_smelting: { name: 'Флюс АнКо', skill: 'kitchen', price: 8, stim: { skill: 'smelting', double: 0.25, text: '25% шанс двойного выхода' } },
  stim_kitchen: { name: 'Рецептурный чип', skill: 'kitchen', price: 12, stim: { skill: 'kitchen', anyLevel: true, text: 'рецепты без требования уровня' } },
  stim_armory: { name: 'Оружейная смазка', skill: 'kitchen', price: 14, stim: { skill: 'armory', save: 0.3, text: '30% шанс не потратить материалы' } },
  stim_science: { name: 'Разгонный гель', skill: 'kitchen', price: 12, stim: { skill: 'science', xp: 0.5, text: '+50% опыта' } },
  stim_crypto: { name: 'Хладагент', skill: 'kitchen', price: 16, stim: { skill: 'crypto', double: 0.25, text: '25% шанс двойного выхода' } },
  stim_contraband: { name: 'Адреналин', skill: 'kitchen', price: 34, stim: { skill: 'contraband', blood: 0.5, text: 'партии стоят вдвое меньше здоровья' } },
  stim_blackmarket: { name: 'Фальшивые печати', skill: 'kitchen', price: 60, stim: { skill: 'blackmarket', double: 0.25, text: '25% шанс двойного выхода' } },
  stim_reactor: { name: 'Охлаждающий гель', skill: 'kitchen', price: 10, stim: { skill: 'reactor', double: 0.25, text: '25% шанс двойного выхода' } },
  stim_implants: { name: 'Нейростимулятор', skill: 'kitchen', price: 24, stim: { skill: 'implants', levelCut: 10, text: 'сборки доступны на 10 уровней раньше' } },
  stim_memes: { name: 'Энергетик дежурного', skill: 'kitchen', price: 40, stim: { skill: 'memes', save: 0.5, text: '50% шанс не потратить материалы' } },
  // инструменты отделов: лежат в отделе, пока их не снимут
  tool_hydro: { name: 'Садовый пояс', skill: 'science', price: 8, tool: { skill: 'hydro', time: 0.85, text: '−15% времени' } },
  tool_mining: { name: 'Шахтёрская разгрузка', skill: 'science', price: 16, tool: { skill: 'mining', time: 0.9, riskDmg: 0.5, text: '−10% времени, урон обвалов вдвое меньше' } },
  tool_smelting: { name: 'Термомаска', skill: 'science', price: 20, tool: { skill: 'smelting', streak: 0.1, text: 'серия ускоряет ещё на 10%' } },
  tool_kitchen: { name: 'Гарнитура шеф-повара', skill: 'science', price: 22, tool: { skill: 'kitchen', xp: 0.5, text: '+50% опыта' } },
  tool_armory: { name: 'Ножны оружейника', skill: 'science', price: 40, tool: { skill: 'armory', save: 0.15, text: '15% шанс не потратить материалы' } },
  tool_crypto: { name: 'Крипто-сейф', skill: 'science', price: 50, tool: { skill: 'crypto', time: 0.85, text: '−15% времени' } },
  tool_science: { name: 'Конфигуратор доступа', skill: 'science', price: 60, tool: { skill: 'science', double: 0.15, text: '15% шанс двойного выхода' } },
  tool_contraband: { name: 'Биомаска', skill: 'science', price: 70, tool: { skill: 'contraband', time: 0.8, text: '−20% времени' } },
  tool_blackmarket: { name: 'Тяжёлый кейс', skill: 'science', price: 90, tool: { skill: 'blackmarket', xp: 0.5, text: '+50% опыта' } },
  tool_reactor: { name: 'Изолированные перчатки', skill: 'science', price: 30, tool: { skill: 'reactor', time: 0.85, text: '−15% времени' } },
  tool_implants: { name: 'Хирургический набор', skill: 'science', price: 70, tool: { skill: 'implants', xp: 1, hpCost: 4, text: 'опыт ×2, но −4 ОЗ за сборку' } },
  tool_memes: { name: 'Нейросеть мемов', skill: 'science', price: 120, tool: { skill: 'memes', time: 0.6, text: '−40% времени' } },

  // контрабанда
  grenade: { name: 'Самодельная граната', skill: 'contraband', price: 9 },
  handcuffs: { name: 'Краденые наручники', skill: 'contraband', price: 12 },
  botgrenade: { name: 'Бот-граната', skill: 'contraband', price: 40 },
  c4: { name: 'Заряд C4', skill: 'contraband', price: 60 },
  clustergrenade: { name: 'Кассетная граната', skill: 'contraband', price: 150 },
  explocase: { name: 'Ящик взрывчатки', skill: 'contraband', price: 460 },
  // чёрный рынок
  flashpen: { name: 'Ручка-флешка', skill: 'blackmarket', price: 9.5 },
  wallet: { name: 'Подпольный кошелёк', skill: 'blackmarket', price: 52 },
  greypda: { name: 'Левый КПК', skill: 'blackmarket', price: 30 },
  mgcase: { name: 'Кейс MiliGalax', skill: 'blackmarket', price: 110 },
  blackcard: { name: 'Чёрная карта банка', skill: 'blackmarket', price: 340 },

  // энергоблок
  energy: { name: 'Энергоячейка', skill: 'reactor', price: 0.15 },
  kecash: { name: 'Пачка крипто-ендов', skill: 'crypto', price: 1, fixed: true },
  // особые товары
  bosspart: { name: 'Обломок босса', skill: 'armory', price: 25 },
  modchip: { name: 'Чип модификации', skill: 'blackmarket', price: 80 },
  quantum: { name: 'Квантовый прототип', skill: 'science', price: 900 },
  // ящики: открываются со склада, rolls — сколько раз тянуть из таблицы [товар, от, до, вес]
  crate_supply: {
    name: 'Ящик снабжения',
    skill: 'armory',
    price: 30,
    crate: { rolls: 3, table: [['rock', 20, 60, 30], ['kazmie', 5, 15, 20], ['ardon', 3, 8, 15], ['medkit', 2, 5, 15], ['ammo_pistol', 20, 60, 10], ['energy', 50, 150, 10]] }
  },
  crate_weapon: {
    name: 'Оружейный ящик',
    skill: 'armory',
    price: 80,
    crate: {
      rolls: 1,
      table: [['knife', 1, 1, 20], ['pistol', 1, 1, 18], ['stunbaton', 1, 1, 15], ['vector', 1, 1, 12], ['sabre', 1, 1, 10], ['shotgun', 1, 1, 8], ['rifle', 1, 1, 6], ['spire', 1, 1, 5], ['sword', 1, 1, 3], ['autorifle', 1, 1, 2], ['heatgun', 1, 1, 1]]
    }
  },
  crate_boss: {
    name: 'Трофейный ящик',
    skill: 'armory',
    price: 200,
    crate: { rolls: 2, table: [['modchip', 1, 2, 30], ['keycard', 1, 2, 30], ['core', 1, 3, 20], ['medal', 1, 1, 10], ['cloak', 1, 1, 6], ['pet_titan', 1, 1, 2], ['pet_knight', 1, 1, 2]] }
  },
  gift: {
    name: 'Подарок АнКо',
    skill: 'kitchen',
    price: 15,
    crate: { rolls: 2, table: [['kecash', 20, 100, 40], ['drink', 2, 5, 20], ['q_ardonwine', 1, 2, 15], ['santa_hat', 1, 1, 10], ['crate_supply', 1, 1, 10], ['pet_uma', 1, 1, 1]] }
  },
  santa_hat: { name: 'Праздничный колпак', skill: 'kitchen', price: 60, slot: 'head', armor: 4, luck: 15, regen: 1, req: { evasion: 10 } },
  // премиальная еда пищеблока
  q_ardonwater: { name: 'Ардоновая вода «Премиум»', skill: 'kitchen', price: 3.2, slot: 'food', heal: 13 },
  q_snacks: { name: 'Снеки АнКо «Премиум»', skill: 'kitchen', price: 4.5, slot: 'food', heal: 22 },
  q_drink: { name: 'Энергетик «Премиум»', skill: 'kitchen', price: 10, slot: 'food', heal: 40 },
  q_ration: { name: 'Сухпаёк «Премиум»', skill: 'kitchen', price: 17.5, slot: 'food', heal: 80 },
  q_ardonwine: { name: 'Ардоновое вино «Премиум»', skill: 'kitchen', price: 19.5, slot: 'food', heal: 64 },
  q_ardonvodka: { name: 'Ардоновая водка «Премиум»', skill: 'kitchen', price: 60, slot: 'food', heal: 145 },
  // модифицированное оружие (чипы модификации)
  sword_mk2: { name: 'Меч АнКо мк2', skill: 'armory', price: 300, slot: 'weapon', dmg: 34, speed: 2400, acc: 30, luck: 10, req: { power: 45 } },
  line_mk2: { name: 'Энерголезвие мк2', skill: 'armory', price: 520, slot: 'weapon', burn: true, dmg: 47, speed: 2200, acc: 40, req: { power: 55 } },
  autorifle_mk2: { name: 'Штурмовая винтовка мк2', skill: 'armory', price: 380, slot: 'weapon', ranged: true, ammo: 'rifle', dmg: 22, speed: 1100, acc: 30, req: { ranged: 50 } },
  heatgun_mk2: { name: 'Тепловая пушка мк2', skill: 'armory', price: 800, slot: 'weapon', ranged: true, burn: true, ammo: 'energy', dmg: 42, speed: 1800, acc: 40, req: { ranged: 60 } },
  // импланты: каждый класс сильнее
  implant_1: { name: 'Нейрочип I', skill: 'implants', price: 8, slot: 'implant', acc: 3, req: { accuracy: 1 } },
  implant_2: { name: 'Имплант II «Рефлекс»', skill: 'implants', price: 25, slot: 'implant', eva: 4, hp: 10, req: { accuracy: 10 } },
  implant_3: { name: 'Имплант III «Регенерат»', skill: 'implants', price: 70, slot: 'implant', acc: 6, regen: 1, req: { accuracy: 20 } },
  implant_4: { name: 'Имплант IV «Панцирь»', skill: 'implants', price: 180, slot: 'implant', armor: 4, burnArmor: 6, hp: 20, req: { accuracy: 30 } },
  implant_5: { name: 'Имплант V «Фортуна»', skill: 'implants', price: 450, slot: 'implant', acc: 10, eva: 10, luck: 10, req: { accuracy: 40 } },
  implant_6: { name: 'Имплант VI «Титан»', skill: 'implants', price: 1200, slot: 'implant', hp: 50, regen: 2, luck: 15, armor: 6, req: { accuracy: 50 } },
  // мем-отдел
  meme_sticker: { name: 'Стикер с Рипси', skill: 'memes', price: 0.8 },
  meme_chat: { name: 'Флуд в корпоративном чате', skill: 'memes', price: 1.8 },
  meme_voice: { name: 'Голосовое на 40 минут', skill: 'memes', price: 4 },
  meme_print: { name: 'Мем на принтере НИО', skill: 'memes', price: 9 },
  meme_legend: { name: 'Легендарный пост', skill: 'memes', price: 70 },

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
  pet_catsoid2: { name: 'Кетсоид-контрабандист', skill: 'contraband', price: 250, slot: 'pet', pet: { skill: 'contraband', speed: 0.95 } },
  pet_uma2: { name: 'Ума-брокер', skill: 'blackmarket', price: 250, slot: 'pet', pet: { skill: 'blackmarket', speed: 0.95 } },
  pet_implants: { name: 'Нейро-Рипси', skill: 'implants', price: 300, slot: 'pet', pet: { skill: 'implants', speed: 0.95 } },
  pet_memes: { name: 'Кот-мемолог', skill: 'memes', price: 300, slot: 'pet', pet: { skill: 'memes', speed: 0.95 } },
  pet_reactor: { name: 'Плюшевый реактор', skill: 'reactor', price: 200, slot: 'pet', pet: { skill: 'reactor', speed: 0.95 } },
  // тёмные компаньоны: после ритуала контрабанды — быстрее в отделе и злее в бою
  pet_ripsi_dark: { name: 'Тёмный Рипси', skill: 'contraband', price: 900, slot: 'pet', pet: { skill: 'mining', speed: 0.9, dmg: 0.1 } },
  pet_engineer_dark: { name: 'Тёмный инженер', skill: 'contraband', price: 900, slot: 'pet', pet: { skill: 'smelting', speed: 0.9, armor: 8 } },
  pet_crab_dark: { name: 'Тёмный бот-краб', skill: 'contraband', price: 900, slot: 'pet', pet: { skill: 'armory', speed: 0.9, dmg: 0.12 } },
  pet_titan: { name: 'Плюшевый Титан', skill: 'armory', price: 400, slot: 'pet', pet: { dmg: 0.1 } },
  pet_knight: { name: 'Плюшевый Рыцарь', skill: 'armory', price: 400, slot: 'pet', pet: { armor: 10 } }
};

// плащи мастера: за 99-й уровень отдела, отдел работает на 10% быстрее
for (const skill of IDLE_SKILLS) {
  IDLE_ITEMS[`cape_${skill.id}`] = { name: `Плащ мастера: ${skill.name}`, skill: skill.id, price: 5000, slot: 'neck', acc: 5, eva: 5, hp: 20, cape: skill.id, req: { [skill.id]: 99 } };
}

const IDLE_SEC = 1000;

// time — мс на один цикл, xp — опыт за цикл, in / out — что уходит со склада и что приходит; chance — редкие находки
const IDLE_ACTIONS = [
  { id: 'mine-rock', skill: 'mining', name: 'Порода', level: 1, time: 3 * IDLE_SEC, xp: 5, in: {}, out: { rock: 1 } },
  { id: 'mine-kazmie', skill: 'mining', name: 'Руда казми', level: 1, time: 3 * IDLE_SEC, xp: 6, in: {}, out: { kazmie_ore: 1 } },
  { id: 'mine-ardon', skill: 'mining', name: 'Руда ардона', level: 10, time: 4 * IDLE_SEC, xp: 11, in: {}, out: { ardon_ore: 1 }, chance: { ardon_crystal: 0.02 }, risk: { fail: 0.05, dmg: 8 } },
  { id: 'mine-crystal', skill: 'mining', name: 'Кристаллы ардона', level: 25, time: 6 * IDLE_SEC, xp: 25, in: {}, out: { ardon_crystal: 1 }, chance: { efs_crystal: 0.02 }, risk: { fail: 0.08, dmg: 15 } },
  { id: 'mine-efs', skill: 'mining', name: 'Кристаллы EFS', level: 40, time: 8 * IDLE_SEC, xp: 45, in: {}, out: { efs_crystal: 1 }, chance: { anomaly: 0.02 }, risk: { fail: 0.1, dmg: 25 } },
  { id: 'mine-anomaly', skill: 'mining', name: 'Аномальные ядра', level: 55, time: 11 * IDLE_SEC, xp: 80, in: {}, out: { anomaly: 1 }, risk: { fail: 0.12, dmg: 40 } },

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

  { id: 'cook-water', skill: 'kitchen', name: 'Ардоновая вода', level: 1, time: 4 * IDLE_SEC, xp: 7, in: { grass: 3 }, out: { ardonwater: 1 }, premium: 'q_ardonwater' },
  { id: 'cook-snacks', skill: 'kitchen', name: 'Снеки АнКо', level: 8, time: 4 * IDLE_SEC, xp: 10, in: { mushroom: 2, grass: 1 }, out: { snacks: 1 }, premium: 'q_snacks' },
  { id: 'cook-drink', skill: 'kitchen', name: 'Энергетик АнКо', level: 18, time: 5 * IDLE_SEC, xp: 18, in: { ballflower: 2, ardonwater: 1 }, out: { drink: 1 }, premium: 'q_drink' },
  { id: 'cook-ration', skill: 'kitchen', name: 'Сухпаёк АнКо', level: 30, time: 6 * IDLE_SEC, xp: 28, in: { bigmushroom: 1, snacks: 2 }, out: { ration: 1 }, premium: 'q_ration' },
  { id: 'cook-wine', skill: 'kitchen', name: 'Ардоновое вино', level: 40, time: 7 * IDLE_SEC, xp: 40, in: { vine: 3, ardonwater: 1 }, out: { ardonwine: 1 }, premium: 'q_ardonwine' },
  { id: 'cook-vodka', skill: 'kitchen', name: 'Ардоновая водка', level: 55, time: 9 * IDLE_SEC, xp: 65, in: { mimic: 2, ardonwine: 1 }, out: { ardonvodka: 1 }, premium: 'q_ardonvodka' },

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

  // пищеблок: стимуляторы отделов
  { id: 'cook-stim-hydro', skill: 'kitchen', name: 'Удобрение АнКо', level: 10, time: 5 * IDLE_SEC, xp: 13, in: { grass: 5, mushroom: 2 }, out: { stim_hydro: 1 } },
  { id: 'cook-stim-mining', skill: 'kitchen', name: 'Стабилизатор породы', level: 14, time: 5 * IDLE_SEC, xp: 16, in: { ardonwater: 2, ardon_crystal: 1 }, out: { stim_mining: 1 } },
  { id: 'cook-stim-smelting', skill: 'kitchen', name: 'Флюс АнКо', level: 20, time: 5 * IDLE_SEC, xp: 20, in: { drink: 1, rock: 10 }, out: { stim_smelting: 1 } },
  { id: 'cook-stim-kitchen', skill: 'kitchen', name: 'Рецептурный чип', level: 25, time: 6 * IDLE_SEC, xp: 25, in: { snacks: 3, board_other: 1 }, out: { stim_kitchen: 1 } },
  { id: 'cook-stim-armory', skill: 'kitchen', name: 'Оружейная смазка', level: 32, time: 6 * IDLE_SEC, xp: 30, in: { ration: 1, kazmie: 3 }, out: { stim_armory: 1 } },
  { id: 'cook-stim-science', skill: 'kitchen', name: 'Разгонный гель', level: 38, time: 7 * IDLE_SEC, xp: 36, in: { drink: 2, ardon_crystal: 2 }, out: { stim_science: 1 } },
  { id: 'cook-stim-crypto', skill: 'kitchen', name: 'Хладагент', level: 45, time: 7 * IDLE_SEC, xp: 44, in: { ardonwine: 1, efs_crystal: 1 }, out: { stim_crypto: 1 } },
  { id: 'cook-stim-contraband', skill: 'kitchen', name: 'Адреналин', level: 50, time: 8 * IDLE_SEC, xp: 55, in: { ardonvodka: 1, mimic: 1 }, out: { stim_contraband: 1 } },
  { id: 'cook-stim-blackmarket', skill: 'kitchen', name: 'Фальшивые печати', level: 58, time: 9 * IDLE_SEC, xp: 70, in: { ardonvodka: 1, cryptodisk: 1 }, out: { stim_blackmarket: 1 } },
  { id: 'cook-stim-reactor', skill: 'kitchen', name: 'Охлаждающий гель', level: 18, time: 5 * IDLE_SEC, xp: 18, in: { ardonwater: 3, kazmie: 2 }, out: { stim_reactor: 1 } },
  { id: 'cook-stim-implants', skill: 'kitchen', name: 'Нейростимулятор', level: 40, time: 7 * IDLE_SEC, xp: 40, in: { drink: 2, implant_1: 1 }, out: { stim_implants: 1 } },
  { id: 'cook-stim-memes', skill: 'kitchen', name: 'Энергетик дежурного', level: 55, time: 8 * IDLE_SEC, xp: 60, in: { snacks: 4, meme_sticker: 2 }, out: { stim_memes: 1 } },

  // фабрикатор: инструменты отделов
  { id: 'build-tool-hydro', skill: 'science', name: 'Садовый пояс', level: 12, time: 6 * IDLE_SEC, xp: 18, in: { kazmie: 4, grass: 10 }, out: { tool_hydro: 1 } },
  { id: 'build-tool-mining', skill: 'science', name: 'Шахтёрская разгрузка', level: 16, time: 6 * IDLE_SEC, xp: 22, in: { kazmie_plate: 2, ardon: 2 }, out: { tool_mining: 1 } },
  { id: 'build-tool-smelting', skill: 'science', name: 'Термомаска', level: 22, time: 7 * IDLE_SEC, xp: 28, in: { ardon: 4, board_other: 2 }, out: { tool_smelting: 1 } },
  { id: 'build-tool-kitchen', skill: 'science', name: 'Гарнитура шеф-повара', level: 28, time: 7 * IDLE_SEC, xp: 34, in: { board_console: 2, ardon: 2 }, out: { tool_kitchen: 1 } },
  { id: 'build-tool-armory', skill: 'science', name: 'Ножны оружейника', level: 34, time: 8 * IDLE_SEC, xp: 42, in: { ardon_plate: 2, kazmie_plate: 2 }, out: { tool_armory: 1 } },
  { id: 'build-tool-crypto', skill: 'science', name: 'Крипто-сейф', level: 40, time: 8 * IDLE_SEC, xp: 50, in: { board_crypto: 2, ardon_plate: 1 }, out: { tool_crypto: 1 } },
  { id: 'build-tool-science', skill: 'science', name: 'Конфигуратор доступа', level: 44, time: 9 * IDLE_SEC, xp: 56, in: { board_engine: 1, ardon_block: 1 }, out: { tool_science: 1 } },
  { id: 'build-tool-contraband', skill: 'science', name: 'Биомаска', level: 50, time: 9 * IDLE_SEC, xp: 64, in: { core: 1, mimic: 2 }, out: { tool_contraband: 1 } },
  { id: 'build-tool-blackmarket', skill: 'science', name: 'Тяжёлый кейс', level: 56, time: 10 * IDLE_SEC, xp: 75, in: { core: 1, cryptokey: 1 }, out: { tool_blackmarket: 1 } },
  { id: 'build-tool-reactor', skill: 'science', name: 'Изолированные перчатки', level: 20, time: 6 * IDLE_SEC, xp: 25, in: { kazmie_plate: 3, energy: 50 }, out: { tool_reactor: 1 } },
  { id: 'build-tool-implants', skill: 'science', name: 'Хирургический набор', level: 46, time: 9 * IDLE_SEC, xp: 58, in: { board_proto: 1, implant_2: 2 }, out: { tool_implants: 1 } },
  { id: 'build-tool-memes', skill: 'science', name: 'Нейросеть мемов', level: 60, time: 10 * IDLE_SEC, xp: 80, in: { board_console: 2, meme_chat: 3 }, out: { tool_memes: 1 } },

  // контрабанда: blood — сколько здоровья стоит партия
  { id: 'smug-grenade', skill: 'contraband', name: 'Самодельные гранаты', level: 1, time: 4 * IDLE_SEC, xp: 14, in: { kazmie: 2, ardon_crystal: 1 }, out: { grenade: 2 }, blood: 5 },
  { id: 'smug-cuffs', skill: 'contraband', name: 'Краденые наручники', level: 10, time: 4 * IDLE_SEC, xp: 20, in: { kazmie_plate: 1 }, out: { handcuffs: 1 }, blood: 6 },
  { id: 'smug-botgrenade', skill: 'contraband', name: 'Бот-гранаты', level: 20, time: 5 * IDLE_SEC, xp: 32, in: { board_drill: 1, grenade: 1 }, out: { botgrenade: 1 }, blood: 10 },
  { id: 'smug-c4', skill: 'contraband', name: 'Заряды C4', level: 35, time: 6 * IDLE_SEC, xp: 48, in: { efs_crystal: 2, ardon_plate: 1 }, out: { c4: 1 }, blood: 15 },
  { id: 'smug-cluster', skill: 'contraband', name: 'Кассетные гранаты', level: 50, time: 7 * IDLE_SEC, xp: 70, in: { c4: 1, core: 1 }, out: { clustergrenade: 1 }, blood: 25 },
  { id: 'smug-case', skill: 'contraband', name: 'Ящик взрывчатки', level: 60, time: 9 * IDLE_SEC, xp: 110, in: { clustergrenade: 2, board_proto: 1 }, out: { explocase: 1 }, blood: 40 },

  // чёрный рынок
  { id: 'bm-pen', skill: 'blackmarket', name: 'Ручки-флешки', level: 1, time: 5 * IDLE_SEC, xp: 16, in: { endcoin: 3 }, out: { flashpen: 1 } },
  { id: 'bm-pda', skill: 'blackmarket', name: 'Левые КПК', level: 12, time: 6 * IDLE_SEC, xp: 26, in: { board_crypto: 1, board_console: 1 }, out: { greypda: 1 } },
  { id: 'bm-wallet', skill: 'blackmarket', name: 'Подпольные кошельки', level: 25, time: 7 * IDLE_SEC, xp: 40, in: { cryptodisk: 1, endcoin: 5 }, out: { wallet: 1 } },
  { id: 'bm-case', skill: 'blackmarket', name: 'Кейсы MiliGalax', level: 40, time: 9 * IDLE_SEC, xp: 62, in: { cryptokey: 1, ardon_block: 1 }, out: { mgcase: 1 } },
  { id: 'bm-card', skill: 'blackmarket', name: 'Чёрные карты банка', level: 55, time: 12 * IDLE_SEC, xp: 100, in: { bankcard: 1, cryptokey: 1 }, out: { blackcard: 1 } },

  { id: 'crypto-terminal', skill: 'crypto', name: 'Майнинг на терминале', level: 1, time: 30 * IDLE_SEC, xp: 15, in: {}, out: { endcoin: 1 } },
  { id: 'crypto-farm', skill: 'crypto', name: 'Ферма на платах', level: 10, time: 12 * IDLE_SEC, xp: 20, in: { board_other: 1 }, out: { endcoin: 3 } },
  { id: 'crypto-rig', skill: 'crypto', name: 'Крипто-риг', level: 22, time: 14 * IDLE_SEC, xp: 35, in: { board_crypto: 1, board_console: 1 }, out: { cryptodisk: 1 } },
  { id: 'crypto-drill', skill: 'crypto', name: 'Буровой майнер', level: 35, time: 16 * IDLE_SEC, xp: 55, in: { board_drill: 1, board_engine: 1 }, out: { cryptokey: 1 } },
  { id: 'crypto-core', skill: 'crypto', name: 'Ядро ЕндКоина', level: 50, time: 20 * IDLE_SEC, xp: 90, in: { board_proto: 1, core: 1 }, out: { bankcard: 1 } },

  // энергоблок; recipe — рецепт НИО, без которого работу не начать
  { id: 'pw-bike', skill: 'reactor', name: 'Ручная динамо-машина', level: 1, time: 3 * IDLE_SEC, xp: 5, in: {}, out: { energy: 2 } },
  { id: 'pw-solar', skill: 'reactor', name: 'Солнечные панели', level: 8, time: 4 * IDLE_SEC, xp: 10, in: { kazmie: 1 }, out: { energy: 8 } },
  { id: 'pw-plasma', skill: 'reactor', name: 'Плазменный котёл', level: 20, time: 5 * IDLE_SEC, xp: 20, in: { ardon_ore: 2 }, out: { energy: 16 } },
  { id: 'pw-ardon', skill: 'reactor', name: 'Ардоновый реактор', level: 35, time: 6 * IDLE_SEC, xp: 35, in: { ardon_crystal: 1 }, out: { energy: 35 } },
  { id: 'pw-anomaly', skill: 'reactor', name: 'Аномальный реактор', level: 50, time: 8 * IDLE_SEC, xp: 60, in: { anomaly: 1 }, out: { energy: 90 }, recipe: 'rc-anomaly' },
  // опасные работы: деньги ценой опыта, разгон с шансом гибели (fatal) и без хроно (noChrono)
  { id: 'pw-scrap', skill: 'reactor', name: 'Сдать запчасти генератора на лом', level: 15, time: 5 * IDLE_SEC, xp: -30, in: {}, out: { kecash: 25 } },
  { id: 'pw-overload', skill: 'reactor', name: 'Разогнать реактор до предела', level: 45, time: 10 * IDLE_SEC, xp: 150, in: { ardon_crystal: 2 }, out: { energy: 400 }, fatal: 0.1, noChrono: true },

  // особые рецепты
  { id: 'build-quantum', skill: 'science', name: 'Квантовый прототип', level: 65, time: 30 * IDLE_SEC, xp: 300, recipe: 'rc-quantum',
    in: { rock: 1, kazmie: 1, ardon: 1, grass: 1, mushroom: 1, ballflower: 1, vine: 1, ardonwater: 1, snacks: 1, board_other: 1, board_console: 1, endcoin: 1, ardon_crystal: 1, efs_crystal: 1, anomaly: 1 },
    out: { quantum: 1 } },
  { id: 'bm-modchip', skill: 'blackmarket', name: 'Чипы модификации', level: 30, time: 10 * IDLE_SEC, xp: 60, in: { greypda: 1, cryptodisk: 1 }, out: { modchip: 1 }, recipe: 'rc-modchip' },
  { id: 'arm-mk2-sword', skill: 'armory', name: 'Модификация: меч мк2', level: 45, time: 12 * IDLE_SEC, xp: 90, in: { sword: 1, modchip: 2 }, out: { sword_mk2: 1 }, recipe: 'rc-mk2' },
  { id: 'arm-mk2-autorifle', skill: 'armory', name: 'Модификация: винтовка мк2', level: 50, time: 12 * IDLE_SEC, xp: 100, in: { autorifle: 1, modchip: 3 }, out: { autorifle_mk2: 1 }, recipe: 'rc-mk2' },
  { id: 'arm-mk2-line', skill: 'armory', name: 'Модификация: энерголезвие мк2', level: 55, time: 14 * IDLE_SEC, xp: 115, in: { line: 1, modchip: 3 }, out: { line_mk2: 1 }, recipe: 'rc-mk2' },
  { id: 'arm-mk2-heatgun', skill: 'armory', name: 'Модификация: тепловая пушка мк2', level: 60, time: 16 * IDLE_SEC, xp: 130, in: { heatgun: 1, modchip: 4 }, out: { heatgun_mk2: 1 }, recipe: 'rc-mk2' },
  // ритуалы контрабанды: компаньон отдела становится тёмным
  { id: 'smug-ritual-ripsi', skill: 'contraband', name: 'Ритуал: Тёмный Рипси', level: 30, time: 20 * IDLE_SEC, xp: 150, in: { pet_ripsi: 1, ardonvodka: 1 }, out: { pet_ripsi_dark: 1 }, blood: 30, recipe: 'rc-ritual' },
  { id: 'smug-ritual-engineer', skill: 'contraband', name: 'Ритуал: Тёмный инженер', level: 40, time: 20 * IDLE_SEC, xp: 180, in: { pet_engineer: 1, ardonvodka: 1 }, out: { pet_engineer_dark: 1 }, blood: 40, recipe: 'rc-ritual' },
  { id: 'smug-ritual-crab', skill: 'contraband', name: 'Ритуал: Тёмный бот-краб', level: 50, time: 20 * IDLE_SEC, xp: 220, in: { pet_crab: 1, ardonvodka: 2 }, out: { pet_crab_dark: 1 }, blood: 50, recipe: 'rc-ritual' },

  // имплантология: tierUp — шанс получить следующий класс, twin — шанс двух штук
  { id: 'imp-1', skill: 'implants', name: 'Нейрочип I', level: 1, time: 6 * IDLE_SEC, xp: 12, in: { board_other: 1 }, out: { implant_1: 1 }, tierUp: 'implant_2' },
  { id: 'imp-2', skill: 'implants', name: 'Имплант II', level: 10, time: 8 * IDLE_SEC, xp: 25, in: { implant_1: 2, ardon: 1 }, out: { implant_2: 1 }, tierUp: 'implant_3' },
  { id: 'imp-3', skill: 'implants', name: 'Имплант III', level: 22, time: 10 * IDLE_SEC, xp: 45, in: { implant_2: 2, board_console: 1 }, out: { implant_3: 1 }, tierUp: 'implant_4' },
  { id: 'imp-4', skill: 'implants', name: 'Имплант IV', level: 35, time: 12 * IDLE_SEC, xp: 70, in: { implant_3: 2, ardon_crystal: 2 }, out: { implant_4: 1 }, tierUp: 'implant_5', recipe: 'rc-implants' },
  { id: 'imp-5', skill: 'implants', name: 'Имплант V', level: 48, time: 14 * IDLE_SEC, xp: 100, in: { implant_4: 2, core: 1 }, out: { implant_5: 1 }, tierUp: 'implant_6', recipe: 'rc-implants' },
  { id: 'imp-6', skill: 'implants', name: 'Имплант VI', level: 60, time: 16 * IDLE_SEC, xp: 140, in: { implant_5: 2, board_proto: 1 }, out: { implant_6: 1 }, recipe: 'rc-implants' },

  // мем-отдел
  { id: 'meme-sticker', skill: 'memes', name: 'Стикеры с Рипси', level: 1, time: 1 * IDLE_SEC, xp: 2, in: {}, out: { meme_sticker: 1 } },
  { id: 'meme-chat', skill: 'memes', name: 'Флуд в корпоративном чате', level: 10, time: 1.5 * IDLE_SEC, xp: 5, in: {}, out: { meme_chat: 1 } },
  { id: 'meme-voice', skill: 'memes', name: 'Голосовое на 40 минут', level: 25, time: 2 * IDLE_SEC, xp: 10, in: {}, out: { meme_voice: 1 } },
  { id: 'meme-print', skill: 'memes', name: 'Мем на принтере НИО', level: 40, time: 3 * IDLE_SEC, xp: 22, in: { kazmie: 1 }, out: { meme_print: 1 } },
  { id: 'meme-legend', skill: 'memes', name: 'Легендарный пост', level: 60, time: 6 * IDLE_SEC, xp: 85, in: { meme_print: 2, meme_voice: 2 }, out: { meme_legend: 1 } }
];

// энергоячейки на цикл: отделы, которым нужна энергия, и сколько её уходит (растёт с уровнем работы)
const IDLE_ENERGY_USE = { science: 4, armory: 6, crypto: 3, blackmarket: 4, implants: 3, memes: 1 };
for (const action of IDLE_ACTIONS) {
  const per = IDLE_ENERGY_USE[action.skill];
  if (per) action.in = { energy: Math.max(1, Math.ceil((action.level + 1) / per)), ...action.in };
}

// компаньон, которого можно найти в каждом отделе
const IDLE_SKILL_PETS = {
  mining: 'pet_ripsi',
  smelting: 'pet_engineer',
  hydro: 'pet_uma',
  kitchen: 'pet_catsoid',
  science: 'pet_cyclop',
  armory: 'pet_crab',
  crypto: 'pet_luma',
  contraband: 'pet_catsoid2',
  blackmarket: 'pet_uma2',
  reactor: 'pet_reactor',
  implants: 'pet_implants',
  memes: 'pet_memes'
};

/*
 * Враги. hp — здоровье, acc / eva — меткость и уклонение, hit — наибольший удар, speed — мс между ударами,
 * armor — броня от ударов, burnArmor — от ожогов (по умолчанию половина брони); burn — враг бьёт ожогом;
 * dot — яд или горение после попадания: { dmg, ms }; drops — что выпадает: [товар, от, до, шанс].
 */
const IDLE_ENEMIES = {
  mouse: { name: 'Тоннельная мышь', hp: 10, acc: 3, eva: 2, hit: 2, speed: 2600, armor: 0, drops: [['endcoin', 1, 1, 0.5], ['rock', 1, 3, 0.4], ['kecash', 1, 2, 0.5]] },
  pica: { name: 'Пика', hp: 18, acc: 4, eva: 4, hit: 3, speed: 2600, armor: 0, drops: [['grass', 2, 5, 0.6], ['mushroom', 1, 2, 0.3], ['endcoin', 1, 2, 0.5], ['kecash', 1, 2, 0.5]] },
  slice: { name: 'Тоннельный ползун', hp: 28, acc: 6, eva: 6, hit: 4, speed: 2800, armor: 0, drops: [['kazmie_ore', 3, 6, 0.6], ['ammo_pistol', 3, 8, 0.3], ['endcoin', 1, 3, 0.6], ['kecash', 1, 2, 0.5]] },
  spider: { name: 'Технопаук', dot: { dmg: 1, ms: 8000 }, hp: 40, acc: 9, eva: 8, hit: 5, speed: 2600, armor: 1, drops: [['board_other', 1, 1, 0.25], ['kazmie', 1, 2, 0.5], ['endcoin', 2, 4, 0.7], ['kecash', 1, 3, 0.5]] },

  tonk: { name: 'Тонк', hp: 120, acc: 26, eva: 18, hit: 12, speed: 2800, armor: 3, drops: [['ardon_ore', 3, 8, 0.7], ['endcoin', 2, 5, 0.7], ['kecash', 1, 10, 0.5], ['keycard', 1, 1, 0.01]] },
  flyer: { name: 'Красный летун', burn: true, hp: 90, acc: 34, eva: 32, hit: 11, speed: 1800, armor: 1, drops: [['ardon_crystal', 1, 2, 0.4], ['vine', 2, 4, 0.4], ['endcoin', 2, 5, 0.7], ['kecash', 1, 7, 0.5], ['keycard', 1, 1, 0.01]] },
  minebot: { name: 'Сбойный шахтобот', hp: 160, acc: 30, eva: 22, hit: 15, speed: 2600, armor: 6, burnArmor: 1, drops: [['ardon', 1, 3, 0.6], ['board_drill', 1, 1, 0.08], ['ammo_pistol', 5, 12, 0.4], ['endcoin', 3, 6, 0.7], ['kecash', 1, 13, 0.5], ['keycard', 1, 1, 0.01]] },
  crab: { name: 'Бот-краб', hp: 200, acc: 34, eva: 26, hit: 17, speed: 2800, armor: 8, burnArmor: 2, drops: [['kazmie_plate', 1, 2, 0.5], ['board_console', 1, 1, 0.3], ['endcoin', 3, 7, 0.7], ['kecash', 1, 16, 0.5], ['keycard', 1, 1, 0.01]] },

  scout: { name: 'Дрон-разведчик', burn: true, hp: 180, acc: 48, eva: 44, hit: 18, speed: 1600, armor: 4, drops: [['board_crypto', 1, 1, 0.15], ['ammo_rifle', 5, 12, 0.4], ['endcoin', 4, 8, 0.7], ['kecash', 1, 15, 0.5], ['keycard', 1, 1, 0.01]] },
  combatbot: { name: 'Боевой бот', hp: 320, acc: 52, eva: 38, hit: 26, speed: 2400, armor: 12, burnArmor: 3, drops: [['ardon_plate', 1, 1, 0.4], ['ammo_shotgun', 5, 12, 0.4], ['endcoin', 5, 10, 0.7], ['kecash', 1, 26, 0.5], ['keycard', 1, 1, 0.01]] },
  mushbot: { name: 'Сбойный дрон-садовник', dot: { dmg: 3, ms: 10000 }, hp: 260, acc: 46, eva: 40, hit: 22, speed: 2200, armor: 8, drops: [['bigmushroom', 2, 4, 0.6], ['mimic', 1, 1, 0.2], ['endcoin', 4, 9, 0.7], ['kecash', 1, 21, 0.5], ['keycard', 1, 1, 0.01]] },
  assault: { name: 'Штурмовой дрон', hp: 380, acc: 58, eva: 50, hit: 28, speed: 2000, armor: 10, drops: [['efs_crystal', 1, 3, 0.5], ['board_engine', 1, 1, 0.12], ['endcoin', 6, 12, 0.7], ['kecash', 1, 31, 0.5], ['keycard', 1, 1, 0.01]] },

  cyclop: { name: 'Циклоп', hp: 600, acc: 70, eva: 55, hit: 38, speed: 2600, armor: 20, burnArmor: 5, drops: [['ardon_block', 1, 1, 0.4], ['core', 1, 1, 0.08], ['endcoin', 8, 16, 0.8], ['kecash', 1, 50, 0.5], ['keycard', 1, 1, 0.01]] },
  predator: { name: 'Хищник', burn: true, dot: { dmg: 5, ms: 8000 }, hp: 520, acc: 84, eva: 72, hit: 42, speed: 2000, armor: 14, drops: [['anomaly', 1, 2, 0.4], ['board_proto', 1, 1, 0.04], ['endcoin', 8, 16, 0.8], ['kecash', 1, 43, 0.5], ['keycard', 1, 1, 0.01]] },
  titanbot: { name: 'Взбесившийся Титан', hp: 900, acc: 78, eva: 50, hit: 50, speed: 3000, armor: 30, burnArmor: 7, drops: [['ardon_block', 1, 2, 0.5], ['core', 1, 1, 0.12], ['endcoin', 10, 20, 0.8], ['kecash', 1, 75, 0.5], ['keycard', 1, 1, 0.01]] },
  heavy: { name: 'Тяжёлый дрон', burn: true, hp: 750, acc: 88, eva: 70, hit: 46, speed: 2400, armor: 22, drops: [['efs_crystal', 3, 6, 0.5], ['cryptokey', 1, 1, 0.06], ['endcoin', 10, 20, 0.8], ['kecash', 1, 62, 0.5], ['keycard', 1, 1, 0.01]] },

  // праздничный коридор
  giftmimic: { name: 'Мимик-подарок', hp: 140, acc: 30, eva: 20, hit: 12, speed: 2400, armor: 4, drops: [['gift', 1, 1, 0.25], ['kecash', 2, 12, 0.6], ['snacks', 1, 3, 0.4]] },
  xmascrab: { name: 'Ёлочный краб', hp: 190, acc: 32, eva: 22, hit: 15, speed: 2800, armor: 9, burnArmor: 2, drops: [['gift', 1, 1, 0.2], ['kazmie_plate', 1, 2, 0.4], ['kecash', 2, 15, 0.6]] },
  wilduma: { name: 'Дикая Ума', hp: 110, acc: 40, eva: 40, hit: 13, speed: 1700, armor: 1, dot: { dmg: 2, ms: 6000 }, drops: [['gift', 1, 1, 0.2], ['grass', 3, 8, 0.5], ['kecash', 2, 10, 0.6]] },
  wildcat: { name: 'Бродячий кетсоид', hp: 160, acc: 36, eva: 30, hit: 16, speed: 2200, armor: 3, drops: [['gift', 1, 1, 0.25], ['santa_hat', 1, 1, 0.01], ['kecash', 3, 14, 0.6]] },

  goliath: { name: 'Голиаф', boss: true, hp: 3000, acc: 90, eva: 60, hit: 60, speed: 3000, armor: 35, drops: [['endcoin', 80, 150, 1], ['ardon_block', 3, 6, 1], ['medal', 1, 1, 0.25], ['pet_titan', 1, 1, 0.05], ['bosspart', 2, 4, 1], ['modchip', 1, 1, 0.3]] },
  begemoth: { name: 'Бегемот', boss: true, hp: 4500, acc: 100, eva: 70, hit: 70, speed: 3200, armor: 45, burnArmor: 11, drops: [['endcoin', 120, 200, 1], ['core', 1, 2, 1], ['cloak', 1, 1, 0.2], ['pet_knight', 1, 1, 0.05], ['bosspart', 3, 5, 1], ['modchip', 1, 2, 0.4]] },
  larry: { name: 'Злой Ларри', boss: true, burn: true, dot: { dmg: 8, ms: 10000 }, hp: 6000, acc: 120, eva: 110, hit: 80, speed: 2200, armor: 30, drops: [['endcoin', 200, 350, 1], ['board_proto', 1, 2, 1], ['glassesnight', 1, 1, 0.2], ['pet_luma', 1, 1, 0.05], ['bosspart', 4, 7, 1], ['modchip', 1, 3, 0.5]] }
};

const IDLE_ZONES = [
  { id: 'tunnels', name: 'Технические тоннели', level: 1, desc: 'Сырые тоннели под станцией. Мелкая живность и мусор.', enemies: ['mouse', 'pica', 'slice', 'spider'] },
  { id: 'caves', name: 'Базальтовые пещеры', level: 12, desc: 'Пещеры у ардоновых жил. Сюда сбежали сломанные боты шахты.', enemies: ['tonk', 'flyer', 'minebot', 'crab'] },
  { id: 'factory', name: 'Заброшенный цех', level: 25, desc: 'Цех после сбоя ИИ. Дроны до сих пор охраняют периметр.', enemies: ['scout', 'combatbot', 'mushbot', 'assault'] },
  { id: 'holiday', name: 'Праздничный коридор', level: 18, desc: 'Коридор с гирляндами, где подарки иногда кусаются. Из врагов падают подарки АнКо.', enemies: ['giftmimic', 'xmascrab', 'wilduma', 'wildcat'] },
  { id: 'proto', name: 'Сектор прототипов', level: 40, desc: 'Закрытый сектор НИО. Прототипы вышли из-под контроля.', enemies: ['cyclop', 'predator', 'titanbot', 'heavy'] }
];

// боссы: бой до одной победы, вход — по ключ-картам; level — рекомендуемый уровень
const IDLE_BOSSES = [
  { id: 'goliath', level: 30, key: { keycard: 1 } },
  { id: 'begemoth', level: 45, key: { keycard: 2 } },
  { id: 'larry', level: 60, key: { keycard: 3 } }
];

// снабжение: покупается за КЕ (и материалы); speed — во сколько раз дольше длится цикл (0.85 = на 15% быстрее)
// give — разовая покупка товаров (можно повторять); requires — что нужно купить раньше; recipe — рецепт НИО (открывает работы)
const IDLE_UPGRADES = [
  { id: 'shovel', skill: 'mining', name: 'Лопата АнКо', level: 10, cost: 1500, items: { kazmie: 20 }, speed: 0.85 },
  { id: 'omegatool', skill: 'mining', requires: 'shovel', name: 'Омега-инструмент', level: 25, cost: 5000, items: { ardon: 15 }, speed: 0.85 },
  { id: 'minebot', skill: 'mining', requires: 'omegatool', name: 'Шахтёрский бот', level: 45, cost: 20000, items: { efs_crystal: 20 }, speed: 0.8 },

  { id: 'molot', skill: 'smelting', name: 'Кузнечный молот', level: 10, cost: 1500, items: { rock: 50 }, speed: 0.85 },
  { id: 'fabother', skill: 'smelting', requires: 'molot', name: 'Фабрикатор материалов', level: 25, cost: 5000, items: { board_other: 10 }, speed: 0.85 },
  { id: 'crabbot', skill: 'smelting', requires: 'fabother', name: 'Бот-краб', level: 45, cost: 20000, items: { ardon_block: 5 }, speed: 0.8 },

  { id: 'axe', skill: 'hydro', name: 'Топор АнКо', level: 10, cost: 1500, items: { kazmie: 10 }, speed: 0.85 },
  { id: 'container', skill: 'hydro', requires: 'axe', name: 'Удобрения в контейнере', level: 25, cost: 5000, items: { ardonwater: 30 }, speed: 0.85 },
  { id: 'mushbot', skill: 'hydro', requires: 'container', name: 'Садовый дрон', level: 45, cost: 20000, items: { board_drill: 5 }, speed: 0.8 },

  { id: 'flippo', skill: 'kitchen', name: 'Зажигалка АнКо', level: 10, cost: 1500, items: { grass: 60 }, speed: 0.85 },
  { id: 'boxline', skill: 'kitchen', requires: 'flippo', name: 'Упаковочная линия', level: 25, cost: 5000, items: { kazmie_plate: 5 }, speed: 0.85 },
  { id: 'flatpack', skill: 'kitchen', requires: 'boxline', name: 'Плоскопак-кухня', level: 45, cost: 20000, items: { board_engine: 3 }, speed: 0.8 },

  { id: 'modstation', skill: 'science', name: 'Мод-станция', level: 10, cost: 1500, items: { kazmie: 20 }, speed: 0.85 },
  { id: 'fabsuit', skill: 'science', requires: 'modstation', name: 'Фабрикатор скафандров', level: 25, cost: 6000, items: { ardon_plate: 5 }, speed: 0.85 },
  { id: 'telepad', skill: 'science', requires: 'fabsuit', name: 'Телепад снабжения', level: 45, cost: 20000, items: { core: 2 }, speed: 0.8 },

  { id: 'weaponvend', skill: 'armory', name: 'Оружейный автомат', level: 10, cost: 1500, items: { kazmie: 20 }, speed: 0.85 },
  { id: 'fabweapon', skill: 'armory', requires: 'weaponvend', name: 'Оружейные кейсы', level: 25, cost: 6000, items: { ardon_plate: 5 }, speed: 0.85 },
  { id: 'protopod', skill: 'armory', requires: 'fabweapon', name: 'Капсула прототипов', level: 45, cost: 20000, items: { core: 2 }, speed: 0.8 },

  { id: 'server', skill: 'crypto', name: 'Сервер АнКо', level: 10, cost: 2500, items: { board_other: 10 }, speed: 0.85 },
  { id: 'miner', skill: 'crypto', requires: 'server', name: 'Майнер ЕндКоина', level: 30, cost: 10000, items: { board_crypto: 5 }, speed: 0.85 },
  { id: 'uplink', skill: 'crypto', requires: 'miner', name: 'Аплинк АнКо', level: 50, cost: 40000, items: { core: 5 }, speed: 0.8 },

  // станция: без отдела
  { id: 'generator', skill: null, name: 'Генератор АнКо', level: 0, cost: 3000, items: {}, offline: 8 * 60 * 60 * 1000, desc: 'смена идёт без вас до 8 ч' },
  { id: 'titan', skill: null, requires: 'generator', name: 'Титан-смотритель', level: 0, cost: 25000, items: { board_proto: 2 }, offline: 12 * 60 * 60 * 1000, desc: 'смена идёт без вас до 12 ч' },
  { id: 'closet', skill: null, name: 'Шкаф АнКо', level: 0, cost: 3000, items: {}, bank: 25, desc: '+25 мест на складе' },
  { id: 'closetwall', skill: null, requires: 'closet', name: 'Стенной шкаф', level: 0, cost: 12000, items: { kazmie_plate: 10 }, bank: 25, desc: '+25 мест на складе' },
  { id: 'cratebig', skill: null, requires: 'closetwall', name: 'Склад ящиков', level: 0, cost: 40000, items: { ardon_block: 5 }, bank: 50, desc: '+50 мест на складе' },

  // особые правила отделов
  { id: 'tray1', skill: 'hydro', name: 'Гидропонный лоток', level: 20, cost: 4000, points: 50, items: { kazmie_plate: 5 }, trays: 1, desc: 'грядки дают урожай соседа слева' },
  { id: 'tray2', skill: 'hydro', requires: 'tray1', name: 'Второй лоток', level: 40, cost: 15000, points: 150, items: { ardon_plate: 5 }, trays: 1, desc: 'и соседа справа' },
  { id: 'oven1', skill: 'kitchen', name: 'Термокамера', level: 15, cost: 3000, points: 40, items: { kazmie: 20 }, ovens: 1, desc: 'печь: ×2 к первому рецепту' },
  { id: 'oven2', skill: 'kitchen', requires: 'oven1', name: 'Плазменная печь', level: 35, cost: 12000, points: 120, items: { ardon_plate: 4 }, ovens: 1, desc: 'вторая печь' },
  { id: 'oven3', skill: 'kitchen', requires: 'oven2', name: 'Кухонный ИИ', level: 55, cost: 35000, points: 300, items: { core: 2 }, ovens: 1, desc: 'третья печь' },
  { id: 'streak1', skill: 'smelting', name: 'Знамя смены', level: 20, cost: 4000, points: 50, items: { kazmie: 30 }, streak: 0.05, desc: 'серия ускоряет ещё на 5%' },
  { id: 'streak2', skill: 'smelting', requires: 'streak1', name: 'Верстак казми', level: 40, cost: 15000, points: 150, items: { kazmie_plate: 10 }, streak: 0.05, desc: 'и ещё на 5%' },

  { id: 'variety1', skill: 'armory', name: 'Каталог чертежей', level: 20, cost: 5000, points: 60, items: { board_other: 5 }, variety: 5, desc: 'разнообразие: учитываются 10 рецептов' },
  { id: 'variety2', skill: 'armory', name: 'Архив оружейника', level: 40, cost: 18000, points: 180, items: { board_engine: 2 }, variety: 5, requires: 'variety1', desc: 'разнообразие: учитываются 15 рецептов' },
  { id: 'premium1', skill: 'kitchen', name: 'Дегустатор', level: 20, cost: 5000, points: 60, items: { drink: 10 }, premium: 0.15, desc: '15% шанс «премиум»-блюда' },
  { id: 'premium2', skill: 'kitchen', name: 'Шеф-ИИ', level: 45, cost: 20000, points: 200, items: { core: 1 }, premium: 0.15, requires: 'premium1', desc: 'ещё +15% к шансу «премиума»' },

  // скрытые отделы
  { id: 'unlock-contraband', skill: null, name: 'Ключи от подпольной мастерской', level: 0, cost: 10000, points: 150, items: {}, unlock: 'contraband', desc: 'открывает отдел «Контрабанда»' },
  { id: 'unlock-blackmarket', skill: null, name: 'Пароль чёрного рынка', level: 0, cost: 20000, points: 300, items: { cryptodisk: 3 }, unlock: 'blackmarket', desc: 'открывает отдел «Чёрный рынок»' },
  { id: 'unlock-implants', skill: null, name: 'Лицензия Subea Implanters', level: 0, cost: 30000, items: {}, unlock: 'implants', desc: 'открывает отдел «Имплантология»' },
  { id: 'unlock-memes', skill: null, name: 'Админка корпоративного чата', level: 0, cost: 250000, items: {}, unlock: 'memes', desc: 'открывает «Мем-отдел»' },

  // рецепты НИО: покупаются за очки, открывают новые работы
  { id: 'rc-anomaly', skill: 'research', recipe: true, name: 'Рецепт: аномальный реактор', level: 20, cost: 0, points: 200, items: {}, desc: 'Энергоблок: 90 ячеек из аномального ядра' },
  { id: 'rc-modchip', skill: 'research', recipe: true, name: 'Рецепт: чипы модификации', level: 20, cost: 0, points: 200, items: {}, desc: 'Чёрный рынок: чипы для оружия мк2' },
  { id: 'rc-ritual', skill: 'research', recipe: true, name: 'Рецепт: тёмные ритуалы', level: 25, cost: 0, points: 300, items: {}, desc: 'Контрабанда: компаньон отдела → тёмный компаньон' },
  { id: 'rc-mk2', skill: 'research', recipe: true, name: 'Рецепт: оружие мк2', level: 30, cost: 0, points: 400, items: {}, desc: 'Оружейная: модификация лучшего оружия' },
  { id: 'rc-implants', skill: 'research', recipe: true, name: 'Рецепт: импланты IV–VI', level: 35, cost: 0, points: 450, items: {}, desc: 'Имплантология: старшие классы' },
  { id: 'rc-quantum', skill: 'research', recipe: true, name: 'Рецепт: квантовый прототип', level: 40, cost: 0, points: 600, items: {}, desc: 'Фабрикатор: 15 разных товаров → прототип за 900 КЕ' },

  // НИО и СБ
  { id: 'reactor-xp1', skill: 'reactor', name: 'Кабельная разводка', level: 15, cost: 4000, items: { kazmie_plate: 5 }, xp: 0.15, desc: '+15% опыта энергоблока' },
  { id: 'reactor-xp2', skill: 'reactor', requires: 'reactor-xp1', name: 'Шинопровод', level: 35, cost: 15000, items: { ardon_plate: 5 }, xp: 0.15, desc: 'ещё +15% опыта' },
  { id: 'supports', skill: 'mining', name: 'Крепь штолен', level: 20, cost: 5000, items: { kazmie_plate: 10 }, riskCut: 0.5, desc: 'обвалы вдвое реже' },
  { id: 'bins1', skill: 'science', name: 'Сортировщик материалов', level: 20, cost: 6000, items: { board_other: 3 }, save: 0.1, desc: '10% шанс не потратить материалы' },
  { id: 'bins2', skill: 'implants', name: 'Стерильный бокс', level: 25, cost: 12000, items: { implant_2: 3 }, save: 0.1, desc: '10% шанс не потратить материалы' },
  { id: 'rdserver1', skill: null, name: 'Сервер НИО', level: 0, cost: 4000, items: { board_console: 5 }, rp: 250, desc: '+250 мест в банке очков НИО' },
  { id: 'rdserver2', skill: null, requires: 'rdserver1', name: 'Портал данных', level: 0, cost: 20000, items: { core: 2 }, rp: 500, desc: '+500 мест в банке очков НИО' },
  { id: 'huntradio', skill: null, combat: true, name: 'Рация СБ', level: 0, cost: 6000, items: {}, huntRolls: 1, desc: '+1 замена контракта СБ' },

  // хроно
  { id: 'chrono1', skill: null, name: 'Хроно-аккумулятор', level: 0, cost: 5000, points: 50, items: {}, chrono: 12 * 60 * 60 * 1000, desc: 'хроно-банк +12 ч' },
  { id: 'chrono2', skill: null, requires: 'chrono1', name: 'Хроно-ядро', level: 0, cost: 20000, points: 200, items: { core: 2 }, chrono: 24 * 60 * 60 * 1000, desc: 'хроно-банк +24 ч' },
  { id: 'speed75', skill: null, name: 'Разгон ×7,5', level: 0, cost: 8000, points: 100, items: {}, unlockSpeed: 7.5, desc: 'хроно-ускорение ×7,5' },
  { id: 'speed10', skill: null, requires: 'speed75', name: 'Разгон ×10', level: 0, cost: 25000, points: 300, items: { board_proto: 1 }, unlockSpeed: 10, desc: 'хроно-ускорение ×10' },

  // бой
  { id: 'autoeat', skill: null, combat: true, name: 'Автодоктор', level: 0, cost: 2000, items: {}, desc: 'сам лечит из слота «еда», когда ОЗ меньше половины' },
  { id: 'foodsave', skill: null, combat: true, name: 'Экономный паёк', level: 0, cost: 6000, items: { ration: 10 }, desc: '20% шанс не потратить аптечку или еду' },
  { id: 'satchel', skill: null, combat: true, name: 'Сумка добычи', level: 0, cost: 2500, items: {}, loot: 8, desc: '+8 мест в мешке добычи' },
  { id: 'bigsatchel', skill: null, combat: true, requires: 'satchel', name: 'Большая сумка', level: 0, cost: 10000, items: { kazmie_plate: 5 }, loot: 16, desc: '+16 мест в мешке добычи' },
  { id: 'ammosaver', skill: null, combat: true, name: 'Экономный магазин', level: 0, cost: 7000, items: { kazmie_plate: 5 }, ammoSaver: true, desc: 'каждый 5-й выстрел — без патрона' },
  { id: 'trainer', skill: null, combat: true, name: 'Статуя Рипси', level: 0, cost: 8000, items: {}, combatXp: 0.15, desc: '+15% боевого опыта' },
  { id: 'trainer2', skill: null, combat: true, requires: 'trainer', name: 'Тир СБ', level: 0, cost: 30000, items: { ammo_pistol: 300 }, combatXp: 0.15, desc: 'ещё +15% боевого опыта' },

  // расходники за КЕ (можно покупать сколько угодно)
  { id: 'buy-medkit', skill: null, give: { medkit: 5 }, name: 'Аптечки АнКо ×5', level: 0, cost: 300, items: {} },
  { id: 'buy-ammo', skill: null, give: { ammo_pistol: 100 }, name: 'Патроны 35 мм ×100', level: 0, cost: 150, items: {} },
  { id: 'buy-knife', skill: null, give: { knife: 1 }, name: 'Нож АнКо', level: 0, cost: 120, items: {} },
  { id: 'buy-keycard', skill: null, give: { keycard: 1 }, name: 'Ключ-карта сектора', level: 0, cost: 2500, items: {} },
  { id: 'buy-stims', skill: null, give: { stim_mining: 3 }, name: 'Стабилизаторы ×3 (за очки НИО)', level: 0, cost: 0, points: 60, items: {} },
  { id: 'buy-crate-supply', skill: null, give: { crate_supply: 1 }, name: 'Ящик снабжения', level: 0, cost: 1000, items: {} },
  { id: 'buy-crate-weapon', skill: null, give: { crate_weapon: 1 }, name: 'Оружейный ящик', level: 0, cost: 2500, items: {} },
  { id: 'buy-crate-boss', skill: null, give: { crate_boss: 1 }, name: 'Трофейный ящик (за обломки боссов)', level: 0, cost: 0, items: { bosspart: 10 } },
  { id: 'call-goliath', skill: null, fight: 'goliath', name: 'Сигнал Голиафу', level: 0, cost: 6000, items: {}, desc: 'сразу начинает бой с Голиафом, без ключ-карты' }
];

// плащи мастера продаются тем, у кого отдел на 99-м уровне
for (const skill of IDLE_SKILLS) {
  IDLE_UPGRADES.push({ id: `buy-cape-${skill.id}`, skill: skill.id, give: { [`cape_${skill.id}`]: 1 }, name: `Плащ мастера: ${skill.name}`, level: 99, cost: 250000, items: {} });
}

const IDLE_SKILL = Object.fromEntries(IDLE_SKILLS.map((skill) => [skill.id, skill]));
const IDLE_ACTION = Object.fromEntries(IDLE_ACTIONS.map((action) => [action.id, action]));
const IDLE_UPGRADE = Object.fromEntries(IDLE_UPGRADES.map((upgrade) => [upgrade.id, upgrade]));
const IDLE_ZONE = Object.fromEntries(IDLE_ZONES.map((zone) => [zone.id, zone]));
const IDLE_BOSS = Object.fromEntries(IDLE_BOSSES.map((boss) => [boss.id, boss]));
const IDLE_ALL_SKILLS = [...IDLE_SKILLS, ...IDLE_COMBAT, ...IDLE_EXTRA].map((skill) => skill.id);
const IDLE_FOCUS = ['accuracy', 'power', 'evasion', 'command'];

/*
 * Лавка облигаций: облигации даёт реструктуризация (вместе с акциями) и вехи реестра.
 * repeat — можно покупать снова; cash — КЕ на баланс (выплачивает сервер); skill — нужен выбор отдела.
 */
const IDLE_BONDS = [
  { id: 'bond-cash', name: 'Дивиденды', cost: 1, repeat: true, cash: 10000, desc: '10 000 КЕ на баланс' },
  { id: 'bond-time', name: 'Хроно-купон', cost: 1, repeat: true, desc: '+2 ч в хроно-банк' },
  { id: 'bond-rp', name: 'Грант НИО', cost: 2, repeat: true, desc: '+200 очков НИО' },
  { id: 'bond-xp', name: 'Ускоренный курс', cost: 1, repeat: true, skill: true, desc: 'отдел получает опыт до следующего уровня, кратного 5 (до 50-го)' },
  { id: 'bond-roll', name: 'Связи в СБ', cost: 3, desc: '+1 замена контракта СБ навсегда' },
  { id: 'bond-exchange', name: 'Биржа времени', cost: 3, desc: 'можно продавать хроно-время: 1 ч за 2 500 КЕ' },
  { id: 'bond-sell-hour', name: 'Продать 1 ч хроно', cost: 0, repeat: true, cash: 2500, requires: 'bond-exchange', desc: '−1 ч из хроно-банка, +2 500 КЕ' },
  { id: 'bond-pause', name: 'Хроно-предохранитель', cost: 1, desc: 'хроно не тратится, пока смена стоит' },
  { id: 'bond-hidden', name: 'Кадровый перевод', cost: 5, repeat: true, desc: 'открывает случайный закрытый отдел' }
];
const IDLE_BOND = Object.fromEntries(IDLE_BONDS.map((bond) => [bond.id, bond]));
const IDLE_HOUR = 60 * 60 * 1000;

// вехи реестра: за каждую новую — облигация и акция при реструктуризации
const IDLE_MILESTONES = {
  items: [20, 35, 50, 65, 75, 85, 92, 97, 100],
  enemies: [60, 80, 100],
  levels: [25, 45, 60, 70, 80, 90, 95, 97, 99, 100]
};

// магазин сырья: цена — вдвое выше продажной, скидка за объём
const IDLE_SUPPLY = ['rock', 'kazmie_ore', 'ardon_ore', 'grass', 'mushroom', 'ballflower', 'energy'];
const IDLE_SUPPLY_DISCOUNTS = [
  [5000, 0.2],
  [1000, 0.1],
  [100, 0.05]
];

// что нового: окно показывается один раз на каждую запись
const IDLE_CHANGELOG = [
  { v: 1, title: 'Бой', items: ['Зоны, враги и боссы', 'Снаряжение и боец в надетом', 'Оружейная'] },
  { v: 2, title: 'Отделы и хроно', items: ['Стимуляторы и инструменты', 'Особые правила отделов', 'НИО, контракты СБ, хроно-банк, реестр и реструктуризация'] },
  {
    v: 3,
    title: 'Энергия, ящики и облигации',
    items: [
      'Энергоблок: ячейки нужны Фабрикатору, Оружейной, майнингу и сделкам',
      'Рецепты НИО открывают новые работы',
      'Облигации, лавка облигаций и вехи реестра',
      'Ящики, магазин сырья, компаньоны стопкой и навык «Командование»',
      'Ожоги и яд, удача и регенерация, деньги и подарки в добыче, праздничный коридор',
      'Имплантология, Мем-отдел, премиум-блюда, оружие мк2, тёмные ритуалы, плащи мастера',
      'Новые настройки и окна: шансы добычи, цепочка покупок'
    ]
  },
  {
    v: 4,
    title: 'Мелочи смены',
    items: [
      'Стимуляторы и инструменты для Энергоблока, Имплантологии и Мем-отдела',
      'Улучшения: опыт энергоблока, крепь штолен, экономия материалов, тир СБ',
      'Плащ мастера даёт +10% опыта отдела, медаль — +15% за контракты СБ',
      'Хроно-предохранитель в лавке облигаций и премия за возвращение раз в сутки',
      'Сила врагов у зон, подчёркнутые новинки, внешность бойца, полный сброс смены',
      'Можно выключить премиум-блюда и лотки; кнопка «Кроме 1» на складе'
    ]
  }
];
const IDLE_LOG = IDLE_CHANGELOG[IDLE_CHANGELOG.length - 1].v;
const IDLE_OPTIONS = ['autoeat', 'virtual', 'bankStop', 'ammoStop', 'hideLocked', 'fullNumbers', 'xpLeft', 'newMarks', 'premium', 'trays', 'allButOne'];
const IDLE_OPTION_DEFAULTS = { autoeat: true, virtual: false, bankStop: true, ammoStop: true, hideLocked: false, fullNumbers: false, xpLeft: false, newMarks: true, premium: true, trays: true, allButOne: false };
/** Внешность бойца: оттенки формы. */
const IDLE_LOOKS = ['Красная форма АнКо', 'Синяя форма', 'Зелёная форма', 'Фиолетовая форма', 'Золотая форма', 'Серая форма'];
/** Ежедневная премия за возвращение на смену. */
const IDLE_DAILY_MS = 30 * 60 * 1000;
const IDLE_DAILY_EVERY = 23 * 60 * 60 * 1000;
const IDLE_CHRONO_ONLINE_MS = 5 * 60 * 1000; // ускорение тратится только пока консоль открыта (между запросами не дольше 5 мин)

/** Покупку можно повторять (расходники и вызов босса). */
const idleRepeatable = (upgrade) => Boolean(upgrade.give || upgrade.fight);

/** Работы отдела по порядку. */
const idleSkillActions = (skill) => IDLE_ACTIONS.filter((action) => action.skill === skill);

/* ---------- уровни ---------- */

const IDLE_MAX_LEVEL = 99;
const IDLE_VIRTUAL_MAX = 120;

// опыт до уровня: каждый следующий уровень дороже предыдущего примерно на 10%; после 99 — «виртуальные» уровни для настроек
const IDLE_XP_TABLE = (() => {
  const table = [0, 0];
  let points = 0;
  for (let level = 1; level < IDLE_VIRTUAL_MAX; level += 1) {
    points += Math.floor(level + 300 * 2 ** (level / 7));
    table.push(Math.floor(points / 8));
  }
  return table;
})();

const idleXpFor = (level) => IDLE_XP_TABLE[Math.max(1, Math.min(IDLE_MAX_LEVEL, level))];

function idleLevelOf(xp) {
  let level = 1;
  while (level < IDLE_MAX_LEVEL && xp >= IDLE_XP_TABLE[level + 1]) level += 1;
  return level;
}

/** Уровень сверх 99 — только для показа (настройка «виртуальные уровни»). */
function idleVirtualLevelOf(xp) {
  let level = 1;
  while (level < IDLE_VIRTUAL_MAX && xp >= IDLE_XP_TABLE[level + 1]) level += 1;
  return level;
}

/** Мастерство действия: растёт с числом циклов, до 10 уровня; каждый уровень — на 1% быстрее. */
const idleMasteryOf = (count) => Math.min(10, Math.floor(Math.sqrt((count ?? 0) / 25)));
const idleMasteryNext = (level) => (level >= 10 ? null : (level + 1) ** 2 * 25);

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

/*
 * Время в состоянии — «игровые часы» g: они идут как настоящие, но быстрее под хроно-ускорением
 * и стоят, когда игрок отсутствует дольше idleOfflineCap. Все отметки работ и боя (since, pNext, hpT…) — по g.
 * t — настоящее время последнего расчёта.
 */
function idleNewState(now, seed = 1) {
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
    t: now,
    g: now,
    stims: {},
    tools: {},
    streak: null,
    rp: 0,
    bounty: null,
    hunt: null,
    huntRolls: IDLE_HUNT_ROLLS,
    chrono: 0,
    speed: 1,
    shares: 0,
    resets: 0,
    seen: { items: {}, enemies: {} },
    time: {},
    opt: { ...IDLE_OPTION_DEFAULTS },
    bonds: 0,
    bondUps: [],
    milestones: {},
    log: 0,
    look: 0,
    daily: 0
  };
}

const idleNum = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const idleCount = (value) => Math.max(0, Math.floor(idleNum(value)));

/** Восстанавливает состояние из JSON, отбрасывая всё незнакомое (старые версии, ручные правки). */
function idleCleanState(raw, now, seed = 1) {
  const state = idleNewState(now, seed);
  if (!raw || typeof raw !== 'object') return state;
  const g = idleNum(raw.g, idleNum(raw.t, now)); // у старых сохранений игровые часы совпадали с настоящими
  for (const id of IDLE_ALL_SKILLS) {
    const xp = idleNum(raw.xp?.[id]);
    if (xp > 0) state.xp[id] = Math.floor(xp);
    const time = idleNum(raw.time?.[id]);
    if (time > 0) state.time[id] = Math.floor(time);
  }
  if (idleNum(raw.time?.combat) > 0) state.time.combat = Math.floor(raw.time.combat);
  for (const id of Object.keys(IDLE_ITEMS)) {
    const qty = idleCount(raw.items?.[id]);
    if (qty > 0) state.items[id] = qty;
    const loot = idleCount(raw.loot?.[id]);
    if (loot > 0) state.loot[id] = loot;
    if (raw.seen?.items?.[id] || qty > 0 || loot > 0) state.seen.items[id] = 1;
  }
  for (const slot of IDLE_SLOTS) {
    const piece = raw.eq?.[slot.id];
    if (piece && IDLE_ITEMS[piece.id]?.slot === slot.id) {
      state.eq[slot.id] = { id: piece.id, n: Math.max(1, idleCount(piece.n)) };
      state.seen.items[piece.id] = 1;
    }
  }
  for (const skill of IDLE_SKILLS) {
    const stim = raw.stims?.[skill.id];
    if (stim && IDLE_ITEMS[stim.id]?.stim?.skill === skill.id && idleCount(stim.n) > 0) state.stims[skill.id] = { id: stim.id, n: Math.min(IDLE_STIM_CHARGES, idleCount(stim.n)) };
    const tool = raw.tools?.[skill.id];
    if (IDLE_ITEMS[tool]?.tool?.skill === skill.id) state.tools[skill.id] = tool;
  }
  for (const action of IDLE_ACTIONS) {
    const count = idleCount(raw.mastery?.[action.id]);
    if (count > 0) state.mastery[action.id] = count;
  }
  for (const id of Object.keys(IDLE_ENEMIES)) {
    const count = idleCount(raw.kills?.[id]);
    if (count > 0) state.kills[id] = count;
    if (raw.seen?.enemies?.[id] || count > 0) state.seen.enemies[id] = 1;
  }
  if (Array.isArray(raw.up)) state.up = raw.up.filter((id, index) => IDLE_UPGRADE[id] && !idleRepeatable(IDLE_UPGRADE[id]) && raw.up.indexOf(id) === index);
  if (raw.act && IDLE_ACTION[raw.act.id] && Number.isFinite(raw.act.since)) state.act = { id: raw.act.id, since: Math.min(g, raw.act.since) };
  const fight = raw.fight;
  if (fight && (IDLE_ZONE[fight.zone] || IDLE_BOSS[fight.boss]) && Number.isFinite(fight.t)) {
    state.fight = {
      zone: IDLE_ZONE[fight.zone] ? fight.zone : null,
      boss: IDLE_ZONE[fight.zone] ? null : fight.boss,
      enemy: IDLE_ENEMIES[fight.enemy] ? fight.enemy : null,
      ehp: idleNum(fight.ehp),
      pNext: idleNum(fight.pNext, g),
      eNext: idleNum(fight.eNext, g),
      respawn: idleNum(fight.respawn, g),
      eatReady: idleNum(fight.eatReady),
      reg: idleNum(fight.reg, g),
      shots: idleCount(fight.shots),
      dotUntil: idleNum(fight.dotUntil),
      dotDmg: idleCount(fight.dotDmg),
      dotNext: idleNum(fight.dotNext),
      t: Math.min(g, fight.t)
    };
    state.act = null; // одно занятие за раз
  }
  if (raw.streak && IDLE_ACTION[raw.streak.id]) state.streak = { id: raw.streak.id, n: idleCount(raw.streak.n) };
  const bounty = raw.bounty;
  if (bounty && typeof bounty.items === 'object') {
    const items = Object.fromEntries(Object.entries(bounty.items).filter(([id, n]) => IDLE_ITEMS[id] && idleCount(n) > 0).map(([id, n]) => [id, idleCount(n)]));
    if (Object.keys(items).length) state.bounty = { items, points: idleCount(bounty.points), xp: idleCount(bounty.xp) };
  }
  const hunt = raw.hunt;
  if (hunt && IDLE_ENEMIES[hunt.enemy] && !IDLE_ENEMIES[hunt.enemy].boss) state.hunt = { enemy: hunt.enemy, need: Math.max(1, idleCount(hunt.need)), done: idleCount(hunt.done) };
  state.hp = Math.max(1, Math.floor(idleNum(raw.hp, 100)));
  state.hpT = Math.min(g, idleNum(raw.hpT, g));
  state.focus = IDLE_FOCUS.includes(raw.focus) ? raw.focus : 'accuracy';
  state.deaths = idleCount(raw.deaths);
  const death = raw.lastDeath;
  if (death && (death.item === null || IDLE_ITEMS[death.item])) {
    state.lastDeath = { item: death.item, enemy: IDLE_ENEMIES[death.enemy] ? death.enemy : null, t: idleNum(death.t) };
    if (IDLE_ACTION[death.action]) state.lastDeath.action = death.action;
  }
  state.dust = Math.max(0, Math.min(1, idleNum(raw.dust)));
  state.earned = idleCount(raw.earned);
  state.seed = Number.isFinite(raw.seed) ? raw.seed >>> 0 : seed >>> 0;
  state.t = idleNum(raw.t, now);
  state.g = g;
  state.rp = Math.min(idleRpMax(state), idleCount(raw.rp));
  state.huntRolls = Math.min(idleHuntRollsMax(state), raw.huntRolls === undefined ? IDLE_HUNT_ROLLS : idleCount(raw.huntRolls));
  state.chrono = Math.min(idleChronoMax(state), idleCount(raw.chrono));
  state.speed = idleSpeeds(state).includes(raw.speed) ? raw.speed : 1;
  state.shares = idleCount(raw.shares);
  state.resets = idleCount(raw.resets);
  state.opt = Object.fromEntries(IDLE_OPTIONS.map((key) => [key, typeof raw.opt?.[key] === 'boolean' ? raw.opt[key] : IDLE_OPTION_DEFAULTS[key]]));
  state.bonds = idleCount(raw.bonds);
  if (Array.isArray(raw.bondUps)) state.bondUps = raw.bondUps.filter((id, index) => IDLE_BOND[id] && !IDLE_BOND[id].repeat && raw.bondUps.indexOf(id) === index);
  for (const [kind, list] of Object.entries(IDLE_MILESTONES)) for (const mark of list) if (raw.milestones?.[`${kind}${mark}`]) state.milestones[`${kind}${mark}`] = 1;
  state.log = idleCount(raw.log);
  state.look = Math.min(IDLE_LOOKS.length - 1, idleCount(raw.look));
  state.daily = idleCount(raw.daily);
  state.huntRolls = Math.min(idleHuntRollsMax(state), raw.huntRolls === undefined ? IDLE_HUNT_ROLLS : idleCount(raw.huntRolls));
  state.hp = Math.min(state.hp, idleStats(state).maxHp);
  return state;
}

const idleSkillLevel = (state, skill) => idleLevelOf(state.xp[skill] ?? 0);

const idleSumUp = (state, field) => state.up.reduce((sum, id) => sum + (IDLE_UPGRADE[id]?.[field] ?? 0), 0);

function idleOfflineCap(state) {
  return state.up.reduce((cap, id) => Math.max(cap, IDLE_UPGRADE[id]?.offline ?? 0), BASE_OFFLINE_MS);
}

const idleBankSize = (state) => IDLE_BANK_BASE + idleSumUp(state, 'bank');
const idleLootSize = (state) => IDLE_LOOT_BASE + idleSumUp(state, 'loot');
const idleBankUsed = (state) => Object.keys(state.items).length;
const idleBankHasRoom = (state, id) => (state.items[id] ?? 0) > 0 || idleBankUsed(state) < idleBankSize(state);
const idleRpMax = (state) => IDLE_RP_BASE + idleSumUp(state, 'rp');
const idleChronoMax = (state) => IDLE_CHRONO_BASE + idleSumUp(state, 'chrono');
const idleHuntRollsMax = (state) => IDLE_HUNT_ROLLS + idleSumUp(state, 'huntRolls') + (state.bondUps?.includes('bond-roll') ? 1 : 0);
const idleSpeeds = (state) => IDLE_SPEEDS.filter((speed) => speed <= 5 || state.up.some((id) => (IDLE_UPGRADE[id]?.unlockSpeed ?? 0) >= speed));
/** Бонус привилегированных акций: +2% к скорости и опыту за каждую. */
const idleShareBoost = (state) => 1 + 0.02 * state.shares;

/** Открыт ли отдел (скрытые отделы открываются покупкой). */
function idleUnlocked(state, skill) {
  const lock = IDLE_SKILL[skill]?.locked;
  return !lock || state.up.includes(lock);
}

function idleAddItem(state, id, n) {
  state.items[id] = (state.items[id] ?? 0) + n;
  if (state.items[id] <= 0) delete state.items[id];
  else state.seen.items[id] = 1;
}

const firstKey = (object) => Object.keys(object)[0];

/** Опасная работа отнимает опыт (не ниже нуля). */
function idleLoseXp(state, skill, amount, report) {
  const lost = Math.min(state.xp[skill] ?? 0, Math.round(amount));
  if (lost <= 0) return;
  state.xp[skill] -= lost;
  if (!state.xp[skill]) delete state.xp[skill];
  report.xp[skill] = (report.xp[skill] ?? 0) - lost;
}

/** Начислить опыт (с бонусом акций) и записать в отчёт; возвращает, вырос ли уровень. */
function idleGainXp(state, skill, amount, report) {
  const xp = Math.round(amount * idleShareBoost(state));
  if (xp <= 0) return false;
  const before = idleLevelOf(state.xp[skill] ?? 0);
  state.xp[skill] = (state.xp[skill] ?? 0) + xp;
  if (report) report.xp[skill] = (report.xp[skill] ?? 0) + xp;
  return idleLevelOf(state.xp[skill]) !== before;
}

const idlePetOf = (state) => IDLE_ITEMS[state.eq.pet?.id]?.pet ?? null;
const idleStimOf = (state, skill) => IDLE_ITEMS[state.stims[skill]?.id]?.stim ?? null;
const idleToolOf = (state, skill) => IDLE_ITEMS[state.tools[skill]]?.tool ?? null;

/** Ускорение серии плавильни (0…предел). */
function idleStreakBonus(state, action) {
  if (action.skill !== 'smelting' || state.streak?.id !== action.id) return 0;
  const cap = 0.1 + idleSumUp(state, 'streak') + (idleToolOf(state, 'smelting')?.streak ?? 0);
  return Math.min(cap, 0.01 * Math.floor(state.streak.n / 5));
}

/** Длительность цикла: снабжение, компаньон, мастерство, инструмент, серия и акции. */
function idleActionTime(state, action) {
  let factor = state.up.reduce((product, id) => (IDLE_UPGRADE[id]?.skill === action.skill ? product * (IDLE_UPGRADE[id].speed ?? 1) : product), 1);
  const pet = idlePetOf(state);
  if (pet?.skill === action.skill) factor *= pet.speed;
  factor *= 1 - 0.01 * idleMasteryOf(state.mastery[action.id]);
  factor *= idleToolOf(state, action.skill)?.time ?? 1;
  factor *= 1 - idleStreakBonus(state, action);
  factor *= 1 - idleVarietyBonus(state, action);
  if (IDLE_ITEMS[state.eq.neck?.id]?.cape === action.skill) factor *= 0.9;
  factor /= idleShareBoost(state);
  return Math.max(500, Math.round(action.time * factor));
}

/** Разнообразие оружейной: +2% скорости за каждый освоенный рецепт (сколько учитывается — растёт со снабжением). */
function idleVarietyBonus(state, action) {
  if (action.skill !== 'armory') return 0;
  const known = idleSkillActions('armory').filter((entry) => state.mastery[entry.id] > 0).length;
  return 0.02 * Math.min(known, 5 + idleSumUp(state, 'variety'));
}

/** Шанс «премиум»-блюда пищеблока. */
const idlePremiumChance = (state, action) => (action.premium && state.opt.premium !== false ? idleSumUp(state, 'premium') : 0);

/** Множитель печей пищеблока для рецепта (×2 за каждую печь, начиная с младших рецептов). */
function idleOvenMultiplier(state, action) {
  if (action.skill !== 'kitchen') return 1;
  const tier = IDLE_ACTIONS.filter((entry) => entry.skill === 'kitchen' && !entry.id.startsWith('cook-stim')).indexOf(action) + 1;
  if (tier < 1) return 1;
  return 2 ** Math.max(0, idleSumUp(state, 'ovens') - tier + 1);
}

/** Соседние грядки, которые дают урожай вместе с выбранной (лотки оранжереи). */
function idleTrayNeighbours(state, action) {
  if (action.skill !== 'hydro' || state.opt.trays === false) return [];
  const trays = idleSumUp(state, 'trays');
  const list = idleSkillActions('hydro');
  const index = list.indexOf(action);
  const level = idleSkillLevel(state, 'hydro');
  return [trays >= 1 ? list[index - 1] : null, trays >= 2 ? list[index + 1] : null].filter((entry) => entry && entry.level <= level);
}

/** Что даёт один удачный цикл (без случайных бонусов). */
function idleOutputs(state, action) {
  const out = {};
  const mult = idleOvenMultiplier(state, action);
  for (const [id, n] of Object.entries(action.out)) out[id] = n * mult;
  for (const other of idleTrayNeighbours(state, action)) for (const [id, n] of Object.entries(other.out)) out[id] = (out[id] ?? 0) + n;
  return out;
}

/** Сколько здоровья стоит партия контрабанды. */
const idleBloodCost = (state, action) => (action.blood ? Math.max(1, Math.round(action.blood * (idleStimOf(state, action.skill)?.blood ?? 1))) : 0);

/** Сколько полных циклов хватит материалов на складе. */
function idleAffordable(state, action) {
  let most = Infinity;
  for (const [id, need] of Object.entries(action.in)) most = Math.min(most, Math.floor((state.items[id] ?? 0) / need));
  return most;
}

/** Почему действие нельзя начать или продолжить: null — можно. */
function idleCannotStart(state, action) {
  if (!idleUnlocked(state, action.skill)) return 'locked';
  if (action.recipe && !state.up.includes(action.recipe)) return 'recipe';
  if (idleSkillLevel(state, action.skill) < idleLevelNeed(state, action)) return 'level';
  if (idleAffordable(state, action) < 1) return 'materials';
  if (state.opt.bankStop !== false && Object.keys(action.out).some((id) => !idleBankHasRoom(state, id))) return 'bank';
  if (action.blood && state.hp <= idleBloodCost(state, action)) return 'hurt';
  if (action.risk && !idleStimOf(state, action.skill)?.noRisk && state.hp <= action.risk.dmg * (idleToolOf(state, action.skill)?.riskDmg ?? 1)) return 'hurt';
  const hpCost = idleToolOf(state, action.skill)?.hpCost ?? 0;
  if (hpCost && state.hp <= hpCost) return 'hurt';
  return null;
}

/** Какой уровень нужен работе сейчас (стимуляторы снимают или снижают требование). */
function idleLevelNeed(state, action) {
  const stim = idleStimOf(state, action.skill);
  if (stim?.anyLevel) return 1;
  return Math.max(1, action.level - (stim?.levelCut ?? 0));
}

/** Сумма поля улучшений одного отдела. */
const idleSkillUp = (state, skill, field) => state.up.reduce((sum, id) => sum + (IDLE_UPGRADE[id]?.skill === skill ? (IDLE_UPGRADE[id][field] ?? 0) : 0), 0);

/** Надбавка к опыту работы: стимулятор, инструмент, улучшения отдела и плащ мастера. */
function idleXpBonus(state, skill) {
  const cape = IDLE_ITEMS[state.eq.neck?.id]?.cape === skill ? 0.1 : 0;
  return (idleStimOf(state, skill)?.xp ?? 0) + (idleToolOf(state, skill)?.xp ?? 0) + idleSkillUp(state, skill, 'xp') + cape;
}

/** Шанс не потратить материалы. */
const idleSaveChance = (state, skill) => (idleStimOf(state, skill)?.save ?? 0) + (idleToolOf(state, skill)?.save ?? 0) + idleSkillUp(state, skill, 'save');

/** Шанс обвала с учётом крепи. */
const idleRiskChance = (state, action) => (action.risk ? action.risk.fail * Math.max(0, 1 - idleSkillUp(state, action.skill, 'riskCut')) : 0);

/** Начать работу (останавливает бой). Серия плавильни сбрасывается, если работа другая. */
function idleStartAction(state, action) {
  if (state.fight?.boss) return 'boss'; // из боя с боссом не уйти
  const why = idleCannotStart(state, action);
  if (why && why !== 'hurt') return why; // раненый боец начнёт, когда отлежится
  if (state.act?.id === action.id) return null;
  idleStop(state);
  state.act = { id: action.id, since: state.g };
  if (state.streak?.id !== action.id) state.streak = action.skill === 'smelting' ? { id: action.id, n: 0 } : state.streak;
  return null;
}

/* ---------- стимуляторы и инструменты ---------- */

/** Положить стимулятор в отдел: берётся одна штука со склада, прежний полный возвращается. */
function idleSetStim(state, skill, id) {
  const item = IDLE_ITEMS[id];
  if (!IDLE_SKILL[skill] || item?.stim?.skill !== skill) return 'slot';
  if (!(state.items[id] > 0)) return 'no-items';
  const old = state.stims[skill];
  if (old && old.n >= IDLE_STIM_CHARGES) idleAddItem(state, old.id, 1);
  idleAddItem(state, id, -1);
  state.stims[skill] = { id, n: IDLE_STIM_CHARGES };
  return null;
}

function idleClearStim(state, skill) {
  const old = state.stims[skill];
  if (!old) return 'empty';
  if (old.n >= IDLE_STIM_CHARGES) {
    if (!idleBankHasRoom(state, old.id)) return 'bank';
    idleAddItem(state, old.id, 1);
  }
  delete state.stims[skill];
  return null;
}

/** Потратить заряд; кончился — со склада берётся следующий такой же. */
function idleSpendStim(state, skill) {
  const stim = state.stims[skill];
  if (!stim) return;
  stim.n -= 1;
  if (stim.n > 0) return;
  if (state.items[stim.id] > 0) {
    idleAddItem(state, stim.id, -1);
    stim.n = IDLE_STIM_CHARGES;
  } else {
    delete state.stims[skill];
  }
}

function idleSetTool(state, skill, id) {
  const item = IDLE_ITEMS[id];
  if (!IDLE_SKILL[skill] || item?.tool?.skill !== skill) return 'slot';
  if (!(state.items[id] > 0)) return 'no-items';
  const old = state.tools[skill];
  idleAddItem(state, id, -1);
  if (old) idleAddItem(state, old, 1);
  state.tools[skill] = id;
  return null;
}

function idleClearTool(state, skill) {
  const old = state.tools[skill];
  if (!old) return 'empty';
  if (!idleBankHasRoom(state, old)) return 'bank';
  idleAddItem(state, old, 1);
  delete state.tools[skill];
  return null;
}

/* ---------- бой: характеристики ---------- */

const IDLE_FISTS = { name: 'Кулаки', dmg: 3, speed: 2200, acc: 0 };

/** Боевые характеристики бойца с учётом уровней, снаряжения и компаньона. */
function idleStats(state) {
  const lv = (id) => idleSkillLevel(state, id);
  const worn = IDLE_SLOTS.map((slot) => IDLE_ITEMS[state.eq[slot.id]?.id]).filter(Boolean);
  const sum = (field) => worn.reduce((total, item) => total + (item[field] ?? 0), 0);
  let weapon = IDLE_ITEMS[state.eq.weapon?.id] ?? IDLE_FISTS;
  // без патронов и с выключенной остановкой боя боец дерётся кулаками
  if (weapon.ranged && weapon.ammo !== 'energy' && IDLE_ITEMS[state.eq.ammo?.id]?.kind !== weapon.ammo && state.opt?.ammoStop === false) weapon = IDLE_FISTS;
  const ranged = Boolean(weapon.ranged);
  const pet = idlePetOf(state);
  const power = ranged ? lv('ranged') : lv('power');
  const armor = sum('armor') + (pet?.armor ?? 0);
  const maxHit = Math.max(1, Math.round(weapon.dmg * (1 + 0.04 * power) * (1 + (pet?.dmg ?? 0)) * (1 + 0.005 * lv('command'))));
  const luck = Math.min(90, 5 + sum('luck'));
  return {
    weapon,
    ranged,
    burn: Boolean(weapon.burn),
    ammo: weapon.ammo ?? null,
    speed: weapon.speed,
    acc: 10 + 3 * lv('accuracy') + sum('acc'),
    maxHit,
    minHit: Math.max(1, Math.round((maxHit * luck) / 100)),
    luck,
    regen: 1 + sum('regen'),
    eva: 10 + 3 * lv('evasion') + sum('eva'),
    armor,
    burnArmor: Math.round(armor / 2) + sum('burnArmor'),
    flee: Math.max(0.002, IDLE_PET_FLEE - 0.0004 * lv('command')),
    maxHp: 100 + 4 * lv('evasion') + sum('hp')
  };
}

/** Шанс попасть: меткость против уклонения, от 5% до 95%. */
function idleHitChance(acc, eva) {
  return Math.max(0.05, Math.min(0.95, 0.6 + (0.4 * (acc - eva)) / Math.max(acc, eva, 1)));
}

/** Урон после брони: каждые 60 брони вдвое снижают удар. */
const idleArmorCut = (damage, armor) => Math.max(1, Math.round((damage * 60) / (60 + armor)));

/** Броня врага против оружия бойца: ожоги проходят через половину брони, если не указано иное. */
const idleEnemyArmor = (enemy, burn) => (burn ? (enemy.burnArmor ?? Math.round(enemy.armor / 2)) : enemy.armor);

/** Сила врага: по ней подбираются контракты СБ и считается награда. */
function idleRobustness(enemy) {
  return Math.round(enemy.acc / 3 + enemy.eva / 3 + (enemy.hit * 1000) / enemy.speed + enemy.hp / 35 + enemy.armor / 2);
}

/** Боевой уровень: среднее меткости, лучшего из силы и стрельбы, и защиты. */
function idleCombatLevel(state) {
  const lv = (id) => idleSkillLevel(state, id);
  return Math.round((lv('accuracy') + Math.max(lv('power'), lv('ranged')) + lv('evasion')) / 3);
}

/** Сила бойца в тех же единицах, что у врагов: по боевому уровню и броне (зоны рассчитаны примерно так же). */
function idleFighterRobustness(state) {
  return Math.round(3 + 2.2 * idleCombatLevel(state) + idleStats(state).armor / 2);
}

/** Можно ли надеть: null — можно. */
function idleCannotEquip(state, id) {
  const item = IDLE_ITEMS[id];
  if (!item?.slot) return 'slot';
  if (!(state.items[id] > 0)) return 'no-items';
  for (const [skill, level] of Object.entries(item.req ?? {})) if (idleSkillLevel(state, skill) < level) return 'level';
  return null;
}

/** Надевает товар со склада; стопки (патроны, еда) переносит целиком. Старое снимается на склад. */
function idleEquip(state, id) {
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

function idleUnequip(state, slotId) {
  const old = state.eq[slotId];
  if (!old) return 'empty';
  if (!idleBankHasRoom(state, old.id)) return 'bank';
  idleAddItem(state, old.id, old.n);
  delete state.eq[slotId];
  const max = idleStats(state).maxHp;
  if (state.hp > max) state.hp = max;
  return null;
}

/** Вне боя ОЗ восстанавливаются сами (по игровым часам). */
function idleRegen(state, at) {
  if (state.fight) {
    state.hpT = at;
    return;
  }
  const max = idleStats(state).maxHp;
  if (state.hp >= max) {
    state.hpT = Math.max(state.hpT, at);
    return;
  }
  const ticks = Math.floor(Math.max(0, at - state.hpT) / IDLE_REGEN_MS);
  state.hp = Math.min(max, state.hp + ticks);
  state.hpT += ticks * IDLE_REGEN_MS;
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

function idleEat(state) {
  if (state.fight && state.fight.eatReady > state.g) return 'cooldown';
  return idleEatAt(state, state.g);
}

/** Почему бой нельзя начать: null — можно. free — вызов босса покупкой, без ключ-карт. */
function idleCannotFight(state, target, free = false) {
  const boss = IDLE_BOSS[target];
  if (!boss && !IDLE_ZONE[target]) return 'bad-value';
  const stats = idleStats(state);
  if (stats.ranged && stats.ammo !== 'energy' && IDLE_ITEMS[state.eq.ammo?.id]?.kind !== stats.ammo) return 'ammo';
  if (!boss || free) return null;
  for (const [id, need] of Object.entries(boss.key)) if ((state.items[id] ?? 0) < need) return 'key';
  return null;
}

function idleStartFight(state, target, free = false) {
  if (state.fight?.boss) return 'boss';
  const why = idleCannotFight(state, target, free);
  if (why) return why;
  const now = state.g;
  idleRegen(state, now);
  const boss = IDLE_BOSS[target];
  if (boss && !free) for (const [id, need] of Object.entries(boss.key)) idleAddItem(state, id, -need);
  state.act = null;
  state.fight = { zone: boss ? null : target, boss: boss ? target : null, enemy: null, ehp: 0, pNext: now, eNext: now, respawn: now + 500, eatReady: 0, reg: now, shots: 0, dotUntil: 0, dotDmg: 0, dotNext: 0, t: now };
  state.hpT = now;
  return null;
}

/** Остановить работу или бой (из боя с боссом не уйти — только победить или погибнуть). */
function idleStop(state) {
  if (state.fight?.boss) return 'boss';
  if (state.fight) {
    state.fight = null;
    state.hpT = state.g;
  }
  state.act = null;
  return null;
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
  state.seen.items[id] = 1;
  report.loot[id] = (report.loot[id] ?? 0) + n;
}

/** Смерть: теряется одна случайная надетая вещь (сначала — не стопки, компаньон не теряется), бой кончается. */
function idleDie(state, at, enemy, report) {
  const pieces = IDLE_SLOTS.filter((slot) => state.eq[slot.id] && !slot.stack && slot.id !== 'pet').map((slot) => slot.id);
  const stacks = IDLE_SLOTS.filter((slot) => state.eq[slot.id] && slot.stack && slot.id !== 'pet').map((slot) => slot.id);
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
  state.act = null;
  state.hp = Math.max(1, Math.floor(idleStats(state).maxHp / 2)); // очнулся в медотсеке с половиной здоровья
  state.hpT = at;
  report.died = { item: lost, enemy };
  report.stopped = 'death';
}

/* ---------- контракты СБ ---------- */

/**
 * Новый контракт: враг по силе бойца (не сильнее его в полтора раза, из пяти самых близких),
 * 10 + случайно до половины уровня охоты убийств.
 */
function idleNewHunt(state) {
  const level = idleSkillLevel(state, 'hunting');
  const mine = Math.max(1, idleFighterRobustness(state));
  const pool = Object.keys(IDLE_ENEMIES)
    .filter((id) => !IDLE_ENEMIES[id].boss && idleRobustness(IDLE_ENEMIES[id]) <= mine * 1.5)
    .sort((a, b) => Math.abs(idleRobustness(IDLE_ENEMIES[a]) - mine) - Math.abs(idleRobustness(IDLE_ENEMIES[b]) - mine))
    .slice(0, 5);
  if (!pool.length) pool.push('mouse');
  return { enemy: pool[Math.floor(idleRandom(state) * pool.length)], need: 10 + idleRoll(state, 0, Math.floor(level / 2)), done: 0 };
}

/** Награда за контракт: опыт охоты по силе врага и ЕндКоины. */
function idleHuntReward(hunt) {
  const enemy = IDLE_ENEMIES[hunt.enemy];
  return { xp: Math.round(Math.max(3, idleRobustness(enemy)) * hunt.need * 6), coins: hunt.need };
}

function idleHuntKill(state, enemy, report) {
  const hunt = state.hunt;
  if (!hunt || hunt.enemy !== enemy) return;
  hunt.done += 1;
  if (hunt.done < hunt.need) return;
  const reward = idleHuntReward(hunt);
  idleGainXp(state, 'hunting', reward.xp * (1 + idleHuntXpBonus(state)), report);
  idleAddLoot(state, 'endcoin', reward.coins, report);
  report.hunts = (report.hunts ?? 0) + 1;
  state.hunt = idleNewHunt(state);
  state.huntRolls = idleHuntRollsMax(state);
}

/** Заменить контракт (тратит одну замену). */
function idleRerollHunt(state) {
  if (state.huntRolls < 1) return 'rolls';
  state.huntRolls -= 1;
  state.hunt = idleNewHunt(state);
  return null;
}

/* ---------- заказы НИО ---------- */

// по уровню НИО: чем выше, тем дороже товары в заказе
const IDLE_BOUNTY_POOLS = [
  ['rock', 'kazmie_ore', 'grass', 'kazmie', 'ardonwater', 'mushroom'],
  ['ardon_ore', 'ardon', 'snacks', 'board_other', 'knife', 'helmet', 'ammo_pistol'],
  ['ardon_crystal', 'kazmie_plate', 'ballflower', 'drink', 'board_console', 'medkit', 'vest', 'endcoin'],
  ['efs_crystal', 'ardon_plate', 'vine', 'ration', 'board_drill', 'board_crypto', 'grenade', 'sabre'],
  ['ardon_block', 'core', 'mimic', 'ardonvodka', 'board_engine', 'cryptokey', 'c4', 'granite']
];

function idleNewBounty(state) {
  const tier = Math.min(IDLE_BOUNTY_POOLS.length, 1 + Math.floor(idleSkillLevel(state, 'research') / 10));
  const pool = IDLE_BOUNTY_POOLS[tier - 1].filter((id) => idleUnlocked(state, IDLE_ITEMS[id].skill));
  const wanted = Math.min(pool.length, tier === 1 ? 2 : 3);
  const items = {};
  let value = 0;
  while (Object.keys(items).length < wanted) {
    const id = pool[Math.floor(idleRandom(state) * pool.length)];
    if (items[id]) continue;
    const target = 15 * tier ** 1.5 * (0.7 + idleRandom(state) * 0.6);
    items[id] = Math.max(1, Math.round(target / IDLE_ITEMS[id].price));
    value += items[id] * IDLE_ITEMS[id].price;
  }
  const points = Math.max(10, Math.round(value * 0.8));
  return { items, points, xp: points * 4 };
}

/** Сдать заказ: предметы уходят со склада, очки — в банк НИО (лишнее сгорает), опыт — в НИО. */
function idleSubmitBounty(state, report) {
  const bounty = state.bounty;
  if (!bounty) return 'empty';
  for (const [id, n] of Object.entries(bounty.items)) if ((state.items[id] ?? 0) < n) return 'materials';
  for (const [id, n] of Object.entries(bounty.items)) idleAddItem(state, id, -n);
  state.rp = Math.min(idleRpMax(state), state.rp + bounty.points);
  idleGainXp(state, 'research', bounty.xp, report);
  state.bounty = idleNewBounty(state);
  return null;
}

/** Замена заказа стоит 25 очков НИО (или все, что есть, если их меньше). */
const idleBountyRerollCost = (state) => Math.min(25, state.rp);

function idleRerollBounty(state) {
  state.rp -= idleBountyRerollCost(state);
  state.bounty = idleNewBounty(state);
  return null;
}

/* ---------- расчёт времени ---------- */

/** Бой от fight.t до `end` (игровые часы): удары по очереди, яд, добыча, опыт, еда, побег компаньонов, смерть. */
function idleSettleFight(state, end, report) {
  const fight = state.fight;
  const start = fight.t;
  let stats = idleStats(state);
  const xpBoost = 1 + idleSumUp(state, 'combatXp');
  const autoEat = state.up.includes('autoeat') && state.opt.autoeat;
  const ammoSaver = state.up.includes('ammosaver');
  let events = 0;
  let stopAt = end;
  while (state.fight && events < IDLE_MAX_EVENTS) {
    events += 1;
    if (!fight.enemy) {
      if (fight.respawn > end) break;
      fight.enemy = idlePickEnemy(state);
      state.seen.enemies[fight.enemy] = 1;
      fight.ehp = IDLE_ENEMIES[fight.enemy].hp;
      fight.pNext = fight.respawn + stats.speed;
      fight.eNext = fight.respawn + IDLE_ENEMIES[fight.enemy].speed;
    }
    const enemy = IDLE_ENEMIES[fight.enemy];
    const dotAt = fight.dotUntil > fight.dotNext ? fight.dotNext : Infinity;
    const at = Math.min(fight.pNext, fight.eNext, dotAt);
    if (at > end) break;
    stopAt = at;
    if (at - fight.reg >= IDLE_FIGHT_REGEN_MS) {
      const ticks = Math.floor((at - fight.reg) / IDLE_FIGHT_REGEN_MS);
      state.hp = Math.min(stats.maxHp, state.hp + ticks * stats.regen);
      fight.reg += ticks * IDLE_FIGHT_REGEN_MS;
    }
    if (at === dotAt) {
      // яд или горение
      fight.dotNext += IDLE_DOT_TICK_MS;
      state.hp -= fight.dotDmg;
      report.dot = (report.dot ?? 0) + fight.dotDmg;
      if (state.hp <= 0) {
        idleDie(state, at, fight.enemy, report);
        break;
      }
      continue;
    }
    if (fight.pNext <= fight.eNext) {
      // ход бойца
      if (stats.ranged && stats.ammo !== 'energy') {
        const ammo = state.eq.ammo;
        if (!ammo || IDLE_ITEMS[ammo.id].kind !== stats.ammo) {
          if (state.opt.ammoStop === false) {
            stats = idleStats(state); // патроны кончились — дальше кулаками
            fight.pNext = at + stats.speed;
            continue;
          }
          state.fight = null;
          state.hpT = at;
          report.stopped = 'ammo';
          break;
        }
        fight.shots += 1;
        if (!(ammoSaver && fight.shots % 5 === 0)) {
          ammo.n -= 1;
          if (ammo.n <= 0) delete state.eq.ammo;
        }
      }
      fight.pNext += stats.speed;
      if (idleRandom(state) < idleHitChance(stats.acc, enemy.eva)) {
        const damage = Math.min(fight.ehp, idleArmorCut(idleRoll(state, Math.min(stats.minHit, stats.maxHit), stats.maxHit), idleEnemyArmor(enemy, stats.burn)));
        fight.ehp -= damage;
        const skill = state.focus === 'power' && stats.ranged ? 'ranged' : state.focus;
        if (idleGainXp(state, skill, damage * 1.2 * xpBoost, report)) stats = idleStats(state); // новый уровень — сразу в силе
        if (fight.ehp <= 0) {
          state.kills[fight.enemy] = (state.kills[fight.enemy] ?? 0) + 1;
          report.kills[fight.enemy] = (report.kills[fight.enemy] ?? 0) + 1;
          for (const [id, from, to, chance] of enemy.drops) if (idleRandom(state) < chance) idleAddLoot(state, id, idleRoll(state, from, to), report);
          idleHuntKill(state, fight.enemy, report);
          fight.dotUntil = 0;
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
        state.hp -= idleArmorCut(idleRoll(state, 1, enemy.hit), enemy.burn ? stats.burnArmor : stats.armor);
        if (enemy.dot) {
          if (fight.dotUntil <= at) fight.dotNext = at + IDLE_DOT_TICK_MS;
          fight.dotUntil = at + enemy.dot.ms;
          fight.dotDmg = enemy.dot.dmg;
        }
        if (state.hp <= 0) {
          idleDie(state, at, fight.enemy, report);
          break;
        }
        // раненый боец: компаньоны могут сбежать
        const pets = state.eq.pet;
        if (pets && idleRandom(state) < stats.flee) {
          pets.n -= 1;
          report.fled = (report.fled ?? 0) + 1;
          if (pets.n <= 0) delete state.eq.pet;
          stats = idleStats(state);
        }
      }
      if (autoEat && state.eq.food && state.hp <= stats.maxHp / 2 && at >= fight.eatReady) {
        idleEatAt(state, at);
        report.eaten = (report.eaten ?? 0) + 1;
      }
    }
  }
  if (state.fight) {
    fight.t = end;
    stopAt = end;
  }
  state.time.combat = (state.time.combat ?? 0) + Math.max(0, stopAt - start);
}

/** Работа отдела от act.since до `end` (игровые часы), цикл за циклом. */
function idleSettleAction(state, end, report) {
  const act = state.act;
  const action = IDLE_ACTION[act.id];
  const list = idleSkillActions(action.skill);
  let guard = 0;
  while (state.act && guard < IDLE_MAX_EVENTS) {
    guard += 1;
    const time = idleActionTime(state, action);
    const at = act.since + time;
    if (at > end) break;
    idleRegen(state, at);
    const why = idleCannotStart(state, action);
    if (why === 'hurt') {
      // боец ранен: цикл пропадает, пока здоровье не восстановится
      act.since = at;
      report.rested = (report.rested ?? 0) + 1;
      continue;
    }
    if (why) {
      report.stopped = why;
      state.act = null;
      break;
    }
    const stim = idleStimOf(state, action.skill);
    const tool = idleToolOf(state, action.skill);
    const save = idleSaveChance(state, action.skill);
    if (!(save > 0 && idleRandom(state) < save)) {
      for (const [id, need] of Object.entries(action.in)) {
        idleAddItem(state, id, -need);
        report.items[id] = (report.items[id] ?? 0) - need;
      }
    }
    let failed = false;
    if (tool?.hpCost) {
      state.hp = Math.max(1, state.hp - tool.hpCost);
      report.hurt = (report.hurt ?? 0) + tool.hpCost;
    }
    if (action.risk && !stim?.noRisk && idleRandom(state) < idleRiskChance(state, action)) {
      failed = true;
      const dmg = Math.max(1, Math.round(idleRoll(state, Math.ceil(action.risk.dmg / 2), action.risk.dmg) * (tool?.riskDmg ?? 1)));
      state.hp = Math.max(1, state.hp - dmg);
      report.failed = (report.failed ?? 0) + 1;
      report.hurt = (report.hurt ?? 0) + dmg;
    }
    if (action.blood) {
      const cost = idleBloodCost(state, action);
      state.hp = Math.max(1, state.hp - cost);
      report.hurt = (report.hurt ?? 0) + cost;
    }
    if (action.fatal && idleRandom(state) < action.fatal) {
      // разгон не удался: боец гибнет, отдел встаёт
      idleDie(state, at, null, report);
      report.died.action = action.id;
      state.lastDeath.action = action.id;
      report.stopped = 'death';
      state.time[action.skill] = (state.time[action.skill] ?? 0) + time;
      break;
    }
    let xp = action.xp;
    if (!failed) {
      const double = (stim?.double ?? 0) + (tool?.double ?? 0);
      const mult = double > 0 && idleRandom(state) < double ? 2 : 1;
      const gain = (id, n) => {
        if (!idleBankHasRoom(state, id)) {
          report.wasted = (report.wasted ?? 0) + n; // склад полон, а остановка выключена
          return;
        }
        idleAddItem(state, id, n);
        report.items[id] = (report.items[id] ?? 0) + n;
      };
      const premium = idlePremiumChance(state, action) > 0 && idleRandom(state) < idlePremiumChance(state, action);
      const twin = action.tierUp && idleRandom(state) < 0.2 ? 2 : 1;
      const upgraded = action.tierUp && idleRandom(state) < 0.05;
      for (const [id, n] of Object.entries(idleOutputs(state, action))) {
        if (premium && id === firstKey(action.out)) gain(action.premium, n * mult);
        else if (upgraded && id === firstKey(action.out)) gain(action.tierUp, n * mult);
        else gain(id, n * mult * twin);
      }
      if (premium) report.premium = (report.premium ?? 0) + 1;
      if (upgraded) report.tierUp = (report.tierUp ?? 0) + 1;
      for (const other of idleTrayNeighbours(state, action)) xp += other.xp;
      if (stim?.next && idleRandom(state) < stim.next) {
        const next = list[list.indexOf(action) + 1];
        if (next) for (const [id, n] of Object.entries(next.out)) gain(id, n);
      }
      // редкие находки
      const finds = { ...(action.chance ?? {}), endcoin: IDLE_COIN_CHANCE, [IDLE_SKILL_PETS[action.skill]]: IDLE_PET_CHANCE };
      for (const [id, chance] of Object.entries(finds)) {
        if (idleRandom(state) < chance && idleBankHasRoom(state, id)) {
          gain(id, 1);
          if (IDLE_ITEMS[id].pet) report.pet = id;
        }
      }
    } else {
      xp = Math.round(xp / 2);
    }
    if (xp < 0) idleLoseXp(state, action.skill, -xp, report);
    else idleGainXp(state, action.skill, xp * (1 + idleXpBonus(state, action.skill)), report);
    state.mastery[action.id] = (state.mastery[action.id] ?? 0) + 1;
    state.time[action.skill] = (state.time[action.skill] ?? 0) + time;
    if (action.skill === 'smelting') state.streak = { id: action.id, n: (state.streak?.id === action.id ? state.streak.n : 0) + 1 };
    if (stim) idleSpendStim(state, action.skill);
    report.cycles += 1;
    act.since = at;
  }
}

/**
 * Доводит состояние до настоящего момента `now`: засчитывает циклы работы или ход боя.
 * Без игрока игровые часы идут не дольше idleOfflineCap — остальное время копится в хроно-банке.
 * Хроно-ускорение тратит банк (только пока консоль открыта: не больше 5 мин между расчётами).
 * Меняет `state` на месте и возвращает итог.
 */
function idleSettle(state, now) {
  const report = { cycles: 0, items: {}, xp: {}, loot: {}, kills: {}, stopped: null, capped: false, died: null, banked: 0 };
  if (!state.bounty) state.bounty = idleNewBounty(state);
  if (!state.hunt) state.hunt = idleNewHunt(state);
  const real = Math.max(0, now - state.t);
  let game = real;
  const cap = idleOfflineCap(state);
  if (real > cap) {
    const before = state.chrono;
    state.chrono = Math.min(idleChronoMax(state), state.chrono + (real - cap));
    report.banked = state.chrono - before;
    report.capped = true;
    game = cap;
  }
  if (now - state.daily >= IDLE_DAILY_EVERY) {
    // премия за возвращение раз в сутки: полчаса в хроно-банк
    const before = state.chrono;
    state.chrono = Math.min(idleChronoMax(state), state.chrono + IDLE_DAILY_MS);
    report.daily = state.chrono - before;
    state.daily = now;
  }
  const idle = !state.act && !state.fight && state.bondUps.includes('bond-pause'); // предохранитель: стоящая смена не тратит хроно
  const calm = !idle && !(state.act && IDLE_ACTION[state.act.id].noChrono); // на опасных работах хроно не действует
  if (calm && state.speed > 1 && state.chrono > 0) {
    const extra = Math.min(state.chrono, Math.floor(Math.min(game, IDLE_CHRONO_ONLINE_MS) * (state.speed - 1)));
    state.chrono -= extra;
    game += extra;
  }
  const end = state.g + game;
  if (state.fight) idleSettleFight(state, end, report);
  else if (state.act) idleSettleAction(state, end, report);
  idleRegen(state, end);
  state.g = end;
  state.t = now;
  return report;
}

/** Забрать мешок добычи на склад (сколько поместится); возвращает число забранных видов. */
function idleTakeLoot(state) {
  let taken = 0;
  for (const [id, n] of Object.entries(state.loot)) {
    if (!idleBankHasRoom(state, id)) continue;
    idleAddItem(state, id, n);
    delete state.loot[id];
    taken += 1;
  }
  return taken;
}

/* ---------- хроно, настройки, реестр, реструктуризация ---------- */

function idleSetSpeed(state, speed) {
  if (!idleSpeeds(state).includes(speed)) return 'bad-value';
  state.speed = speed;
  return null;
}

function idleSetOption(state, key, value) {
  if (!IDLE_OPTIONS.includes(key) || typeof value !== 'boolean') return 'bad-value';
  state.opt[key] = value;
  return null;
}

/** Реестр АнКо: сколько открыто товаров, врагов и уровней (доли от 0 до 1). */
function idleRegistry(state) {
  const items = Object.keys(IDLE_ITEMS);
  const enemies = Object.keys(IDLE_ENEMIES);
  const levels = IDLE_ALL_SKILLS.reduce((sum, id) => sum + idleSkillLevel(state, id), 0);
  return {
    items: items.filter((id) => state.seen.items[id]).length / items.length,
    enemies: enemies.filter((id) => state.seen.enemies[id]).length / enemies.length,
    levels: levels / (IDLE_ALL_SKILLS.length * IDLE_MAX_LEVEL),
    totalLevel: levels
  };
}

/** Вехи реестра, которые уже достигнуты, но ещё не принесли облигаций. */
function idleNewMilestones(state) {
  const reg = idleRegistry(state);
  const out = [];
  for (const [kind, list] of Object.entries(IDLE_MILESTONES)) {
    for (const mark of list) if (reg[kind] * 100 >= mark - 1e-9 && !state.milestones[`${kind}${mark}`]) out.push(`${kind}${mark}`);
  }
  return out;
}

/** Сколько акций (и столько же облигаций) даст реструктуризация: 1 за каждые 25 уровней сверх стартовых и 1 за каждую новую веху реестра. */
function idlePrestigeGain(state) {
  const levels = Math.max(0, Math.floor((idleRegistry(state).totalLevel - IDLE_ALL_SKILLS.length) / 25));
  return levels ? levels + idleNewMilestones(state).length : 0;
}

/**
 * Реструктуризация: смена начинается заново (уровни, склад, снаряжение, снабжение, мастерство),
 * взамен — привилегированные акции. Остаются акции, реестр, хроно-банк, настройки и статистика.
 * Баланс КЕ общий для всей консоли и не трогается.
 */
function idlePrestige(state) {
  const gain = idlePrestigeGain(state);
  if (gain < 1) return 'prestige';
  const milestones = { ...state.milestones, ...Object.fromEntries(idleNewMilestones(state).map((key) => [key, 1])) };
  const keep = {
    shares: state.shares + gain,
    bonds: state.bonds + gain,
    bondUps: state.bondUps,
    milestones,
    log: state.log,
    look: state.look,
    daily: state.daily,
    resets: state.resets + 1,
    seen: state.seen,
    chrono: state.chrono,
    speed: 1,
    opt: state.opt,
    seed: state.seed,
    dust: state.dust,
    earned: state.earned,
    time: state.time,
    deaths: state.deaths
  };
  const fresh = idleNewState(state.t, state.seed);
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, fresh, keep, { g: fresh.t, hpT: fresh.t });
  state.bounty = idleNewBounty(state);
  state.hunt = idleNewHunt(state);
  return null;
}

/* ---------- деньги ---------- */

/** Множитель цены от курса бирж: корень из отношения цены к базовой, от 0.5 до 2. */
function idleMarketFactor(price, base) {
  if (!(price > 0) || !(base > 0)) return 1;
  return Math.max(0.5, Math.min(2, Math.sqrt(price / base)));
}

/** Цена штуки в КЕ с поправкой на биржу; factors — { skill: множитель }. */
function idleItemPrice(id, factors = {}) {
  const item = IDLE_ITEMS[id];
  if (!item) return 0;
  if (item.fixed) return item.price;
  return Math.round(item.price * (factors[item.skill] ?? 1) * 100) / 100;
}

/** Продажа: снимает товар со склада, возвращает сколько КЕ выплатить (дробные остатки копятся в state.dust). */
function idleSell(state, id, qty, factors) {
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
function idleCannotBuy(state, upgrade) {
  if (!idleRepeatable(upgrade) && state.up.includes(upgrade.id)) return 'owned';
  if (upgrade.requires && !state.up.includes(upgrade.requires)) return 'requires';
  if (upgrade.skill && !idleUnlocked(state, upgrade.skill)) return 'locked';
  if (upgrade.skill && idleSkillLevel(state, upgrade.skill) < upgrade.level) return 'level';
  if ((upgrade.points ?? 0) > state.rp) return 'points';
  for (const [id, need] of Object.entries(upgrade.items)) if ((state.items[id] ?? 0) < need) return 'materials';
  for (const id of Object.keys(upgrade.give ?? {})) if (!idleBankHasRoom(state, id)) return 'bank';
  if (upgrade.fight) return idleCannotFight(state, upgrade.fight, true);
  return null;
}

function idleApplyUpgrade(state, upgrade) {
  for (const [id, need] of Object.entries(upgrade.items)) idleAddItem(state, id, -need);
  for (const [id, n] of Object.entries(upgrade.give ?? {})) idleAddItem(state, id, n);
  state.rp -= upgrade.points ?? 0;
  if (upgrade.fight) idleStartFight(state, upgrade.fight, true);
  else if (!upgrade.give) state.up.push(upgrade.id);
}

/** Цепочка покупок: всё, что нужно купить раньше, и сама покупка — по порядку (уже купленное пропускается). */
function idleUpgradeChain(state, upgrade) {
  const chain = [];
  for (let up = upgrade; up && !(state.up.includes(up.id) && !idleRepeatable(up)); up = IDLE_UPGRADE[up.requires]) chain.unshift(up);
  return chain;
}

/* ---------- ящики и сырьё ---------- */

/** Открыть ящики со склада: содержимое идёт на склад (что не влезло — пропадает). */
function idleOpenCrate(state, id, count, report) {
  const crate = IDLE_ITEMS[id]?.crate;
  if (!crate) return 'bad-value';
  if (!Number.isInteger(count) || count < 1 || count > 1000) return 'bad-value';
  if ((state.items[id] ?? 0) < count) return 'no-items';
  const total = crate.table.reduce((sum, row) => sum + row[3], 0);
  for (let i = 0; i < count; i += 1) {
    idleAddItem(state, id, -1);
    for (let roll = 0; roll < crate.rolls; roll += 1) {
      let pick = idleRandom(state) * total;
      const row = crate.table.find((entry) => (pick -= entry[3]) < 0) ?? crate.table[crate.table.length - 1];
      const n = idleRoll(state, row[1], row[2]);
      if (!idleBankHasRoom(state, row[0])) {
        report.lost = (report.lost ?? 0) + n;
        continue;
      }
      idleAddItem(state, row[0], n);
      report.items[row[0]] = (report.items[row[0]] ?? 0) + n;
    }
  }
  return null;
}

/** Цена закупки сырья в КЕ (целая, со скидкой за объём). */
function idleSupplyCost(id, qty) {
  if (!IDLE_SUPPLY.includes(id) || !Number.isInteger(qty) || qty < 1 || qty > 100000) return null;
  const discount = IDLE_SUPPLY_DISCOUNTS.find(([from]) => qty >= from)?.[1] ?? 0;
  return Math.max(1, Math.ceil(IDLE_ITEMS[id].price * 2 * qty * (1 - discount)));
}

function idleCannotSupply(state, id, qty) {
  if (idleSupplyCost(id, qty) === null) return 'bad-value';
  if (!idleBankHasRoom(state, id)) return 'bank';
  return null;
}

function idleApplySupply(state, id, qty) {
  idleAddItem(state, id, qty);
}

/* ---------- облигации ---------- */

/** Почему облигационную покупку нельзя сделать: null — можно. skill — для «Ускоренного курса». */
function idleCannotBond(state, id, skill) {
  const bond = IDLE_BOND[id];
  if (!bond) return 'bad-value';
  if (!bond.repeat && state.bondUps.includes(id)) return 'owned';
  if (bond.requires && !state.bondUps.includes(bond.requires)) return 'requires';
  if (state.bonds < bond.cost) return 'bonds';
  if (id === 'bond-time' && state.chrono >= idleChronoMax(state)) return 'full';
  if (id === 'bond-sell-hour' && state.chrono < IDLE_HOUR) return 'chrono';
  if (id === 'bond-rp' && state.rp >= idleRpMax(state)) return 'full';
  if (id === 'bond-hidden' && !IDLE_SKILLS.some((entry) => !idleUnlocked(state, entry.id))) return 'owned';
  if (id === 'bond-xp') {
    if (!IDLE_SKILL[skill] || !idleUnlocked(state, skill)) return 'bad-value';
    if (idleSkillLevel(state, skill) >= 50) return 'level';
  }
  return null;
}

/** Применить покупку (деньги bond.cash выплачивает сервер); возвращает, что сделано. */
function idleApplyBond(state, id, skill) {
  const bond = IDLE_BOND[id];
  state.bonds -= bond.cost;
  if (!bond.repeat) state.bondUps.push(id);
  if (id === 'bond-time') state.chrono = Math.min(idleChronoMax(state), state.chrono + 2 * IDLE_HOUR);
  if (id === 'bond-sell-hour') state.chrono -= IDLE_HOUR;
  if (id === 'bond-rp') state.rp = Math.min(idleRpMax(state), state.rp + 200);
  if (id === 'bond-roll') state.huntRolls += 1;
  if (id === 'bond-xp') {
    const target = Math.min(50, (Math.floor(idleSkillLevel(state, skill) / 5) + 1) * 5);
    state.xp[skill] = Math.max(state.xp[skill] ?? 0, idleXpFor(target));
    return { skill, level: target };
  }
  if (id === 'bond-hidden') {
    const closed = IDLE_SKILLS.filter((entry) => !idleUnlocked(state, entry.id));
    const pick = closed[Math.floor(idleRandom(state) * closed.length)];
    state.up.push(pick.locked);
    return { skill: pick.id };
  }
  return {};
}

/** Отметить, что окно «Что нового» прочитано. */
function idleReadLog(state) {
  state.log = IDLE_LOG;
}

/** Сменить внешность бойца. */
function idleSetLook(state, look) {
  if (!Number.isInteger(look) || look < 0 || look >= IDLE_LOOKS.length) return 'bad-value';
  state.look = look;
  return null;
}

/** Полный сброс смены: всё с нуля, кроме настроек и внешности. Баланс КЕ не трогается. */
function idleResetAll(state, now) {
  const fresh = idleNewState(now, state.seed);
  fresh.opt = state.opt;
  fresh.look = state.look;
  fresh.daily = state.daily;
  fresh.log = state.log;
  for (const key of Object.keys(state)) delete state[key];
  Object.assign(state, fresh);
  state.bounty = idleNewBounty(state);
  state.hunt = idleNewHunt(state);
  return null;
}

/** Надбавка к опыту за контракты СБ от снаряжения (медаль и т. п.). */
const idleHuntXpBonus = (state) => Object.values(state.eq).reduce((sum, slot) => sum + (IDLE_ITEMS[slot?.id]?.huntXp ?? 0), 0);

/**
 * API ролевой консоли АнКо (Cloudflare Worker + база D1).
 * Хранит сотрудников, сессии и журнал обращений. Пароли хешируются здесь (PBKDF2),
 * уровень допуска и коды проверяются здесь же — браузеру доверять нельзя.
 */


const NAME_RULE = /^[\p{L}\p{N}_-]{2,24}$/u;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100000;
const MAX_FAILS = 5;
const LOCK_MS = 60 * 1000;
const KEEP_ATTEMPTS = 200;
const SHOW_ATTEMPTS = 20;
const MAX_BODY = 4096;
const MAIL_SUBJECT = 60;
const MAIL_TEXT = 1000;
const MAIL_INBOX = 100; // older letters are dropped beyond this
const MAIL_PER_HOUR = 20;
const ADDUSER_PER_DAY = 2;

class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/* ---------- helpers ---------- */

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

function randomHex(length) {
  return hex(crypto.getRandomValues(new Uint8Array(length)));
}

async function sha256(text) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

// readable password without look-alike characters (no 0/O, 1/l/I)
function generatePassword(length = 10) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: PBKDF2_ITERATIONS },
    key,
    256
  );
  return hex(bits);
}

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const userKey = (name) => name.trim().toLowerCase();

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') ?? '';
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const ok = allowed.includes(origin) || (local && env.ALLOW_LOCALHOST === 'true');

  return {
    ...(ok ? { 'Access-Control-Allow-Origin': origin } : {}),
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400'
  };
}

function reply(request, env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(request, env) }
  });
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new ApiError(413, 'too-large');
  try {
    const body = JSON.parse(text || '{}');
    return body && typeof body === 'object' ? body : {};
  } catch {
    throw new ApiError(400, 'bad-json');
  }
}

/* ---------- data access ---------- */

async function publicUser(env, row) {
  const unread = await env.DB.prepare('SELECT COUNT(*) AS n FROM mail WHERE to_key = ? AND is_read = 0').bind(row.key).first();
  const { results } = await env.DB.prepare('SELECT t, action, target FROM attempts WHERE user_key = ? ORDER BY id DESC LIMIT ?')
    .bind(row.key, SHOW_ATTEMPTS)
    .all();

  return {
    name: row.name,
    realName: row.real_name,
    department: row.department,
    baseLevel: row.base_level,
    level: row.level,
    codes: JSON.parse(row.codes),
    attempts: results.reverse().map((item) => ({ t: item.t, action: item.action, ...(item.target ? { target: item.target } : {}) })),
    stats: { snake: row.snake, hacks: row.hacks },
    registered: row.registered,
    unread: unread?.n ?? 0
  };
}

async function startSession(env, row) {
  const token = randomHex(32);
  const now = Date.now();
  await env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now).run();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_key, expires) VALUES (?, ?, ?)')
    .bind(await sha256(token), row.key, now + SESSION_MS)
    .run();
  return token;
}

async function authenticate(request, env) {
  const header = request.headers.get('Authorization') ?? '';
  let token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  // a browser cannot set headers on a WebSocket, so the socket carries the token as its sub-protocol (not in the address, which gets logged)
  if (!token && new URL(request.url).pathname === '/api/ws') token = request.headers.get('Sec-WebSocket-Protocol')?.split(',')[0].trim() ?? '';
  if (!token) throw new ApiError(401, 'unauthorized');

  const session = await env.DB.prepare('SELECT user_key, expires FROM sessions WHERE token_hash = ?')
    .bind(await sha256(token))
    .first();
  if (!session || session.expires < Date.now()) throw new ApiError(401, 'unauthorized');

  const row = await env.DB.prepare('SELECT * FROM users WHERE key = ?').bind(session.user_key).first();
  if (!row) throw new ApiError(401, 'unauthorized');
  return { row, tokenHash: await sha256(token) };
}

/* ---------- admin helpers ---------- */

/** Real (out-of-game) name: 2–60 letters, digits, spaces and . , ' -. Null when invalid. */
function cleanRealName(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  return name.length >= 2 && name.length <= 60 && /^[\p{L}\p{N} .,'-]+$/u.test(name) ? name : null;
}

/** The department is written in by hand: 2–60 characters, no control characters. Null when invalid. */
function resolveDepartment(body) {
  const name = String(body.customDepartment ?? '').replace(/\s+/g, ' ').trim();
  // eslint-disable-next-line no-control-regex
  if (name.length < 2 || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) return null;
  return { name, level: 1 };
}

function requireAdmin(row) {
  if (row.level < ADMIN_LEVEL) throw new ApiError(403, 'forbidden');
}

/** Whole number 0..MAX_LEVEL, or the fallback when none was given; null when it is not valid. */
function parseLevel(value, fallback) {
  if (value === undefined || value === null || value === '') return Number.isInteger(fallback) ? fallback : null;
  const level = Number(value);
  return Number.isInteger(level) && level >= 0 && level <= MAX_LEVEL ? level : null;
}

function mailFields(body) {
  const subject = String(body.subject ?? '').trim().slice(0, MAIL_SUBJECT);
  const text = String(body.body ?? '').trim();
  if (!subject) throw new ApiError(400, 'bad-subject');
  if (!text || text.length > MAIL_TEXT) throw new ApiError(400, 'bad-text');
  return { subject, text };
}

async function deliver(env, toKey, from, subject, text) {
  await env.DB.prepare('INSERT INTO mail (to_key, from_name, subject, body, t) VALUES (?, ?, ?, ?, ?)')
    .bind(toKey, from, subject, text, Date.now())
    .run();
  await env.DB.prepare('DELETE FROM mail WHERE to_key = ? AND id NOT IN (SELECT id FROM mail WHERE to_key = ? ORDER BY id DESC LIMIT ?)')
    .bind(toKey, toKey, MAIL_INBOX)
    .run();
}

/** The employee an admin wants to manage: must exist, not be the admin, and rank below them. */
async function manageable(env, actor, name) {
  const key = userKey(String(name ?? ''));
  const target = key ? await env.DB.prepare('SELECT * FROM users WHERE key = ?').bind(key).first() : null;
  if (!target) throw new ApiError(404, 'not-found');
  if (target.key === actor.key) throw new ApiError(403, 'self');
  if (target.level >= actor.level) throw new ApiError(403, 'above');
  return target;
}

/* ---------- routes ---------- */

/** Open registration is closed: only the very first account can be created this way (it becomes an administrator). */
async function register(request, env) {
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
  if (count.n > 0) throw new ApiError(403, 'closed');

  const body = await readBody(request);
  const name = String(body.name ?? '').trim();
  const password = String(body.password ?? '');
  const department = resolveDepartment(body);
  const realName = body.realName ? cleanRealName(body.realName) : '';

  if (!NAME_RULE.test(name)) throw new ApiError(400, 'bad-name');
  if (password.length < 4 || password.length > 100) throw new ApiError(400, 'bad-password');
  if (!department) throw new ApiError(400, 'bad-department');
  if (realName === null) throw new ApiError(400, 'bad-realname');

  const key = userKey(name);
  const salt = randomHex(16);
  await env.DB.prepare(
    'INSERT INTO users (key, name, real_name, department, salt, hash, base_level, level, registered) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(key, name, realName, department.name, salt, await hashPassword(password, salt), ADMIN_LEVEL, ADMIN_LEVEL, Date.now())
    .run();

  const row = await env.DB.prepare('SELECT * FROM users WHERE key = ?').bind(key).first();
  return { token: await startSession(env, row), user: await publicUser(env, row) };
}

async function login(request, env) {
  const body = await readBody(request);
  const key = userKey(String(body.name ?? ''));
  const password = String(body.password ?? '');
  const row = key ? await env.DB.prepare('SELECT * FROM users WHERE key = ?').bind(key).first() : null;

  if (!row) {
    await hashPassword(password, 'no-such-user'); // keep the timing similar
    throw new ApiError(401, 'credentials');
  }

  if (row.locked_until > Date.now()) throw new ApiError(429, 'rate');

  if (!sameText(await hashPassword(password, row.salt), row.hash)) {
    const fails = row.fails + 1;
    const lock = fails >= MAX_FAILS ? Date.now() + LOCK_MS : 0;
    await env.DB.prepare('UPDATE users SET fails = ?, locked_until = ? WHERE key = ?')
      .bind(lock ? 0 : fails, lock, key)
      .run();
    throw new ApiError(lock ? 429 : 401, lock ? 'rate' : 'credentials');
  }

  await env.DB.prepare('UPDATE users SET fails = 0, locked_until = 0 WHERE key = ?').bind(key).run();
  return { token: await startSession(env, row), user: await publicUser(env, row) };
}

async function addAttempt(env, key, action, target) {
  await env.DB.prepare('INSERT INTO attempts (user_key, t, action, target) VALUES (?, ?, ?, ?)')
    .bind(key, Date.now(), action, target || null)
    .run();
  await env.DB.prepare(
    'DELETE FROM attempts WHERE user_key = ? AND id NOT IN (SELECT id FROM attempts WHERE user_key = ? ORDER BY id DESC LIMIT ?)'
  )
    .bind(key, key, KEEP_ATTEMPTS)
    .run();
}

/* ---------- economy: wallet, market, casino ---------- */

let economyReady = false;

// the tables are created on first use, so the economy needs no manual database migration
async function ensureEconomy(env) {
  if (economyReady) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS solo_claims (user_key TEXT PRIMARY KEY, t INTEGER NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS idle_state (user_key TEXT PRIMARY KEY, state TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS wallets (user_key TEXT PRIMARY KEY, balance INTEGER NOT NULL, dole_at INTEGER NOT NULL DEFAULT 0)'),
    env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS holdings (user_key TEXT NOT NULL, asset TEXT NOT NULL, qty INTEGER NOT NULL, cost INTEGER NOT NULL, PRIMARY KEY (user_key, asset))'
    ),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS demand (id INTEGER PRIMARY KEY AUTOINCREMENT, asset TEXT NOT NULL, t INTEGER NOT NULL, impact REAL NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS trades (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, name TEXT NOT NULL, asset TEXT NOT NULL, side TEXT NOT NULL, qty INTEGER NOT NULL, price REAL NOT NULL, pct REAL NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS market_edits (asset TEXT PRIMARY KEY, base REAL, vol REAL, hidden INTEGER NOT NULL DEFAULT 0)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS custom_assets (id TEXT PRIMARY KEY, name TEXT NOT NULL, grp TEXT NOT NULL, kind TEXT NOT NULL, base REAL NOT NULL, vol REAL NOT NULL)'),
    env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS liar_lobbies (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_key TEXT NOT NULL, owner_name TEXT NOT NULL, stake INTEGER NOT NULL, max INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT \'{}\')'
    ),
    env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS tank_lobbies (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_key TEXT NOT NULL, owner_name TEXT NOT NULL, stake INTEGER NOT NULL, max INTEGER NOT NULL, map TEXT NOT NULL, kind TEXT NOT NULL DEFAULT \'tank\', status TEXT NOT NULL, created INTEGER NOT NULL, ended INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT \'{}\')'
    ),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS tank_players (lobby INTEGER NOT NULL, user_key TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (lobby, user_key))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS tank_inputs (lobby INTEGER NOT NULL, user_key TEXT NOT NULL, t INTEGER NOT NULL, move TEXT, fire TEXT, PRIMARY KEY (lobby, user_key))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS liar_players (lobby INTEGER NOT NULL, user_key TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (lobby, user_key))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS crash_rounds (id INTEGER PRIMARY KEY AUTOINCREMENT, bet_until INTEGER NOT NULL, start INTEGER NOT NULL, crash REAL NOT NULL)'),
    env.DB.prepare(
      'CREATE TABLE IF NOT EXISTS crash_bets (id INTEGER PRIMARY KEY AUTOINCREMENT, round INTEGER NOT NULL, user_key TEXT NOT NULL, name TEXT NOT NULL, bet INTEGER NOT NULL, cashed REAL, payout INTEGER NOT NULL DEFAULT 0, UNIQUE (round, user_key))'
    )
  ]);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS demand_asset ON demand (asset, t)').run();
  try {
    await env.DB.prepare('ALTER TABLE tank_lobbies ADD COLUMN kind TEXT NOT NULL DEFAULT \'tank\'').run(); // lobbies made before «Трон» and «Змейка»
  } catch {
    // the column is already there
  }
  economyReady = true;
}

const seedOf = (env) => String(env.MARKET_SEED ?? 'anrox-market');

async function balanceOf(env, key) {
  await ensureEconomy(env);
  await env.DB.prepare('INSERT OR IGNORE INTO wallets (user_key, balance) VALUES (?, ?)').bind(key, START_BALANCE).run();
  return (await env.DB.prepare('SELECT balance FROM wallets WHERE user_key = ?').bind(key).first()).balance;
}

async function holdingsOf(env, key) {
  const { results } = await env.DB.prepare('SELECT asset, qty, cost FROM holdings WHERE user_key = ? AND qty > 0 ORDER BY asset').bind(key).all();
  return results.map((item) => ({ asset: item.asset, qty: item.qty, cost: item.cost }));
}

// money is taken in one conditional statement, so two parallel requests cannot spend the same crypto-ends twice
async function takeMoney(env, key, amount) {
  const result = await env.DB.prepare('UPDATE wallets SET balance = balance - ? WHERE user_key = ? AND balance >= ?').bind(amount, key, amount).run();
  if (!result.meta.changes) throw new ApiError(402, 'funds');
}

async function giveMoney(env, key, amount) {
  if (amount > 0) await env.DB.prepare('UPDATE wallets SET balance = balance + ? WHERE user_key = ?').bind(amount, key).run();
}

function betOf(body) {
  const bet = Math.floor(Number(body.bet));
  if (!Number.isFinite(bet) || bet < 1 || bet > MAX_BET) throw new ApiError(400, 'bad-bet');
  return bet;
}

/** The shared "Взлёт" round: a player launches it, everybody has a minute to bet, then it flies. */
async function latestCrash(env) {
  await ensureEconomy(env);
  return env.DB.prepare('SELECT id, bet_until, start, crash FROM crash_rounds ORDER BY id DESC LIMIT 1').first();
}

const crashOver = (round, now) => now >= round.start + crashDurationMs(round.crash) + CRASH_RESULT_MS;

function crashPhase(round, now) {
  if (!round || crashOver(round, now)) return 'idle';
  if (now < round.start) return 'betting';
  const low = crashMultiplier(Math.max(0, now - round.start - CRASH_GRACE_MS));
  return low >= round.crash ? 'crashed' : 'flying';
}

async function crashState(env, row, now) {
  const round = await latestCrash(env);
  const phase = crashPhase(round, now);
  const live = phase !== 'idle';
  const { results: bets } = live
    ? await env.DB.prepare('SELECT name, user_key, bet, cashed, payout FROM crash_bets WHERE round = ? ORDER BY id').bind(round.id).all()
    : { results: [] };
  // the finished rounds, newest first (the round that just ended counts once its result is gone)
  const { results: past } = await env.DB.prepare('SELECT crash FROM crash_rounds WHERE id < ? ORDER BY id DESC LIMIT 14')
    .bind(live ? round.id : (round?.id ?? 0) + 1)
    .all();
  return {
    round: round?.id ?? 0,
    phase,
    now,
    start: round?.start ?? 0,
    betUntil: round?.bet_until ?? 0,
    window: CRASH_BET_WINDOW_MS,
    ...(phase === 'crashed' ? { at: round.crash } : {}),
    // the top level sees where the plane will fall
    ...(live && row.level >= MARKET_ADMIN_LEVEL ? { peek: round.crash } : {}),
    history: past.map((item) => item.crash),
    bets: bets.map((item) => ({ name: item.name, bet: item.bet, cashed: item.cashed, payout: item.payout, me: item.user_key === row.key })),
    balance: await balanceOf(env, row.key)
  };
}

async function placeCrashBet(env, row, round, bet) {
  const placed = await env.DB.prepare('SELECT 1 AS x FROM crash_bets WHERE round = ? AND user_key = ?').bind(round.id, row.key).first();
  if (placed) throw new ApiError(409, 'placed');
  await takeMoney(env, row.key, bet);
  await env.DB.prepare('INSERT INTO crash_bets (round, user_key, name, bet) VALUES (?, ?, ?, ?)').bind(round.id, row.key, row.name, bet).run();
}

async function wipeEconomy(env, key) {
  try {
    await ensureEconomy(env);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM wallets WHERE user_key = ?').bind(key),
      env.DB.prepare('DELETE FROM holdings WHERE user_key = ?').bind(key),
      env.DB.prepare('DELETE FROM crash_bets WHERE user_key = ?').bind(key),
      env.DB.prepare('DELETE FROM liar_players WHERE user_key = ?').bind(key),
      env.DB.prepare('DELETE FROM tank_players WHERE user_key = ?').bind(key)
    ]);
  } catch {
    // the economy was never used
  }
}

// a company that left the exchange is bought back at the price the player paid for it
async function refundRetired(env, key) {
  const assets = await assetsOf(env);
  const held = await holdingsOf(env, key);
  const gone = held.filter((item) => !assets.some((asset) => asset.id === item.asset));
  if (!gone.length) return 0;
  const refund = gone.reduce((sum, item) => sum + item.cost, 0);
  await env.DB.prepare(`DELETE FROM holdings WHERE user_key = ? AND asset IN (${gone.map(() => '?').join(',')})`)
    .bind(key, ...gone.map((item) => item.asset))
    .run();
  await giveMoney(env, key, refund);
  return refund;
}

// recent trades of everyone: they are what moves the prices (older ones have faded away)
async function loadDemand(env, now) {
  await ensureEconomy(env);
  const { results } = await env.DB.prepare('SELECT asset, t, impact FROM demand WHERE t > ?').bind(now - 12 * DEMAND_HALF_MS).all();
  const byAsset = {};
  for (const item of results) (byAsset[item.asset] ??= []).push({ t: item.t, impact: item.impact });
  return byAsset;
}

// the companies on the exchange: the built-in ones with the market editor's changes, plus the ones it added
async function assetsOf(env) {
  await ensureEconomy(env);
  const { results: edits } = await env.DB.prepare('SELECT asset, base, vol, hidden FROM market_edits').all();
  const { results: custom } = await env.DB.prepare('SELECT id, name, grp, kind, base, vol FROM custom_assets ORDER BY rowid').all();
  const changed = new Map(edits.map((item) => [item.asset, item]));
  const builtin = ASSETS.filter((asset) => !changed.get(asset.id)?.hidden).map((asset) => {
    const edit = changed.get(asset.id);
    return { ...asset, base: edit?.base ?? asset.base, vol: edit?.vol ?? asset.vol };
  });
  const added = custom.map((item) => ({ id: item.id, name: item.name, group: item.grp, kind: item.kind, base: item.base, vol: item.vol, noise: Math.min(0.06, item.vol * 0.07) }));
  return [...builtin, ...added];
}

async function recentTrades(env) {
  await ensureEconomy(env);
  const { results } = await env.DB.prepare('SELECT t, name, asset, side, qty, price, pct FROM trades ORDER BY id DESC LIMIT 40').all();
  return results;
}

async function economyState(env, key) {
  await balanceOf(env, key);
  const refunded = await refundRetired(env, key);
  return { balance: await balanceOf(env, key), holdings: await holdingsOf(env, key), ...(refunded ? { refunded } : {}) };
}

/* ---------- «Колода лжеца»: lobbies, stakes and the game itself ---------- */

const LIAR_OPEN_MS = 20 * 60 * 1000; // an open lobby nobody starts is closed and the stakes are returned
const LIAR_RESULT_MS = 120 * 1000; // how long the players still see the finished game

async function liarPlayersOf(env, id) {
  const { results } = await env.DB.prepare('SELECT user_key, name FROM liar_players WHERE lobby = ? ORDER BY rowid').bind(id).all();
  return results;
}

// the lobby a player is sitting in: waiting, playing, or just finished
async function liarMine(env, key, now) {
  await ensureEconomy(env);
  return env.DB.prepare(
    'SELECT l.* FROM liar_lobbies l JOIN liar_players p ON p.lobby = l.id WHERE p.user_key = ? AND (l.status IN (\'open\', \'playing\') OR (l.status = \'done\' AND l.ended > ?)) ORDER BY l.id DESC LIMIT 1'
  )
    .bind(key, now - LIAR_RESULT_MS)
    .first();
}

// a lobby that did not start: everybody gets the stake back
async function liarCancel(env, lobby, now) {
  const closed = await env.DB.prepare('UPDATE liar_lobbies SET status = \'closed\', ended = ? WHERE id = ? AND status = \'open\'').bind(now, lobby.id).run();
  if (!closed.meta.changes) return;
  for (const player of await liarPlayersOf(env, lobby.id)) await giveMoney(env, player.user_key, lobby.stake);
  await env.DB.prepare('DELETE FROM liar_players WHERE lobby = ?').bind(lobby.id).run();
}

const liarFail = (error) => (error instanceof ApiError || !error.code ? error : new ApiError(409, error.code));

/** Changes the game state of a running lobby; two players acting at once cannot overwrite each other (retry on a clash). */
async function liarMutate(env, id, now, change) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const row = await env.DB.prepare('SELECT * FROM liar_lobbies WHERE id = ?').bind(id).first();
    if (!row || row.status !== 'playing') return null;
    const state = JSON.parse(row.state);
    let changed;
    try {
      changed = change(state, row);
    } catch (error) {
      throw liarFail(error);
    }
    if (changed === false) return { row, state };
    const done = state.winner !== null;
    const saved = await env.DB.prepare('UPDATE liar_lobbies SET state = ?, rev = rev + 1, status = ?, ended = ? WHERE id = ? AND rev = ?')
      .bind(JSON.stringify(state), done ? 'done' : 'playing', done ? now : 0, id, row.rev)
      .run();
    if (saved.meta.changes) {
      // the winner takes the whole pot: his own stake and the stakes of everybody who was shot or left
      if (done) await giveMoney(env, state.players[state.winner].key, state.pot);
      return { row: { ...row, status: done ? 'done' : 'playing' }, state };
    }
  }
  throw new ApiError(409, 'busy');
}

// a player who does not move for too long is moved for (see liarTimeout)
async function liarSettle(env, row, now) {
  if (row.status !== 'playing') return;
  const state = JSON.parse(row.state);
  if (!state.deadline || now <= state.deadline) return;
  await liarMutate(env, row.id, now, (current) => {
    let any = false;
    for (let guard = 0; guard < 8 && liarTimeout(current, randomFloat, now); guard += 1) any = true;
    return any;
  });
}

async function liarSnapshot(env, row, key, now) {
  const balance = await balanceOf(env, key);
  if (!row) return { lobby: null, balance };
  const fresh = await env.DB.prepare('SELECT * FROM liar_lobbies WHERE id = ?').bind(row.id).first();
  if (fresh.status === 'open') {
    const players = await liarPlayersOf(env, fresh.id);
    return {
      balance,
      lobby: {
        id: fresh.id,
        status: 'open',
        stake: fresh.stake,
        max: fresh.max,
        owner: fresh.owner_name,
        mine: fresh.owner_key === key,
        players: players.map((player) => ({ name: player.name, me: player.user_key === key })),
        now
      }
    };
  }
  return { balance, lobby: { id: fresh.id, status: fresh.status, max: fresh.max, owner: fresh.owner_name, ...liarView(JSON.parse(fresh.state), key, now) } };
}

async function liarRoute(game, env, row, body, now) {
  const key = row.key;

  if (game === 'liar/list') {
    const { results: stale } = await env.DB.prepare('SELECT * FROM liar_lobbies WHERE status = \'open\' AND created < ?').bind(now - LIAR_OPEN_MS).all();
    for (const lobby of stale) await liarCancel(env, lobby, now);
    const { results: open } = await env.DB.prepare('SELECT id, owner_name, stake, max FROM liar_lobbies WHERE status = \'open\' ORDER BY id DESC LIMIT 20').all();
    const lobbies = [];
    for (const lobby of open) lobbies.push({ id: lobby.id, owner: lobby.owner_name, stake: lobby.stake, max: lobby.max, players: (await liarPlayersOf(env, lobby.id)).map((player) => player.name) });
    const mine = await liarMine(env, key, now);
    return { lobbies, mine: mine ? mine.id : null, balance: await balanceOf(env, key) };
  }

  if (game === 'liar/state') {
    let mine = await liarMine(env, key, now);
    if (mine) {
      await liarSettle(env, mine, now);
      mine = await liarMine(env, key, now);
    }
    return liarSnapshot(env, mine, key, now);
  }

  if (game === 'liar/create') {
    const stake = Math.floor(Number(body.stake));
    const max = Math.floor(Number(body.max ?? 4));
    if (!Number.isFinite(stake) || stake < 10 || stake > MAX_BET || !(max >= 2 && max <= 4)) throw new ApiError(400, 'bad-bet');
    await balanceOf(env, key);
    const active = await liarMine(env, key, now);
    if (active && active.status !== 'done') throw new ApiError(409, 'in-lobby');
    await takeMoney(env, key, stake);
    const created = await env.DB.prepare('INSERT INTO liar_lobbies (owner_key, owner_name, stake, max, status, created) VALUES (?, ?, ?, ?, \'open\', ?)').bind(key, row.name, stake, max, now).run();
    if (!created.meta.changes) {
      await giveMoney(env, key, stake);
      throw new ApiError(500, 'server');
    }
    const lobby = await env.DB.prepare('SELECT id FROM liar_lobbies WHERE owner_key = ? ORDER BY id DESC LIMIT 1').bind(key).first();
    await env.DB.prepare('INSERT INTO liar_players (lobby, user_key, name) VALUES (?, ?, ?)').bind(lobby.id, key, row.name).run();
    return liarSnapshot(env, await liarMine(env, key, now), key, now);
  }

  if (game === 'liar/join') {
    const id = Math.floor(Number(body.id));
    const lobby = await env.DB.prepare('SELECT * FROM liar_lobbies WHERE id = ? AND status = \'open\'').bind(id).first();
    if (!lobby) throw new ApiError(404, 'no-lobby');
    await balanceOf(env, key);
    const active = await liarMine(env, key, now);
    if (active && active.status !== 'done') throw new ApiError(409, 'in-lobby');
    await takeMoney(env, key, lobby.stake);
    // the seat is taken only while the lobby is still open and has room
    const seated = await env.DB.prepare(
      'INSERT INTO liar_players (lobby, user_key, name) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM liar_players WHERE lobby = ?) < (SELECT max FROM liar_lobbies WHERE id = ? AND status = \'open\')'
    )
      .bind(id, key, row.name, id, id)
      .run();
    if (!seated.meta.changes) {
      await giveMoney(env, key, lobby.stake);
      throw new ApiError(409, 'full');
    }
    return liarSnapshot(env, await liarMine(env, key, now), key, now);
  }

  if (game === 'liar/leave') {
    const mine = await liarMine(env, key, now);
    if (!mine) return { lobby: null, balance: await balanceOf(env, key) };
    if (mine.status === 'open') {
      if (mine.owner_key === key) {
        await liarCancel(env, mine, now);
      } else {
        const left = await env.DB.prepare('DELETE FROM liar_players WHERE lobby = ? AND user_key = ?').bind(mine.id, key).run();
        if (left.meta.changes) await giveMoney(env, key, mine.stake);
      }
    } else if (mine.status === 'playing') {
      // leaving a running game: the player is out and his stake stays in the pot
      await liarMutate(env, mine.id, now, (state) => {
        const seat = state.players.findIndex((player) => player.key === key);
        liarForfeit(state, seat, 'left', randomFloat, now);
      });
      await env.DB.prepare('DELETE FROM liar_players WHERE lobby = ? AND user_key = ?').bind(mine.id, key).run();
    } else {
      await env.DB.prepare('DELETE FROM liar_players WHERE lobby = ? AND user_key = ?').bind(mine.id, key).run();
    }
    return { lobby: null, balance: await balanceOf(env, key) };
  }

  const mine = await liarMine(env, key, now);
  if (!mine) throw new ApiError(409, 'no-lobby');

  if (game === 'liar/start') {
    if (mine.status !== 'open') throw new ApiError(409, 'started');
    if (mine.owner_key !== key) throw new ApiError(403, 'forbidden');
    const players = await liarPlayersOf(env, mine.id);
    if (players.length < 2) throw new ApiError(409, 'few-players');
    const state = liarStart(players.map((player) => ({ key: player.user_key, name: player.name })), mine.stake, randomFloat, now);
    const started = await env.DB.prepare('UPDATE liar_lobbies SET status = \'playing\', state = ?, rev = rev + 1 WHERE id = ? AND status = \'open\'').bind(JSON.stringify(state), mine.id).run();
    if (!started.meta.changes) throw new ApiError(409, 'started');
    return liarSnapshot(env, mine, key, now);
  }

  if (game === 'liar/play' || game === 'liar/call') {
    if (mine.status !== 'playing') throw new ApiError(409, 'over');
    await liarSettle(env, mine, now);
    const cards = Array.isArray(body.cards) ? body.cards.map(Number) : [];
    const result = await liarMutate(env, mine.id, now, (state) => {
      const seat = state.players.findIndex((player) => player.key === key);
      if (seat < 0 || !state.players[seat].alive) throw new ApiError(409, 'not-your-turn');
      if (game === 'liar/play') liarPlay(state, seat, cards, randomFloat, now);
      else liarCall(state, seat, randomFloat, now);
    });
    if (!result) throw new ApiError(409, 'over');
    return liarSnapshot(env, await liarMine(env, key, now), key, now);
  }

  throw new ApiError(404, 'not-found');
}

/* ---------- «Танчики»: lobbies, stakes and the battle ---------- */

// «Танчики», «Трон» and «Змейка» share one kind of lobby: same tables, same stakes, a different battle inside
const ARENAS = {
  tank: { maps: TANK_MAPS, start: tankStart, advance: tankAdvance, forfeit: tankForfeit, view: tankView },
  tron: { maps: ARCADE_MAPS, start: (...args) => arcadeStart('tron', ...args), advance: arcadeAdvance, forfeit: arcadeForfeit, view: arcadeView },
  snake: { maps: ARCADE_MAPS, start: (...args) => arcadeStart('snake', ...args), advance: arcadeAdvance, forfeit: arcadeForfeit, view: arcadeView }
};

const TANK_OPEN_MS = 20 * 60 * 1000;
const TANK_RESULT_MS = 120 * 1000;

async function tankPlayersOf(env, id) {
  const { results } = await env.DB.prepare('SELECT user_key, name FROM tank_players WHERE lobby = ? ORDER BY rowid').bind(id).all();
  return results;
}

async function tankMine(env, key, now) {
  await ensureEconomy(env);
  return env.DB.prepare(
    'SELECT l.* FROM tank_lobbies l JOIN tank_players p ON p.lobby = l.id WHERE p.user_key = ? AND (l.status IN (\'open\', \'playing\') OR (l.status = \'done\' AND l.ended > ?)) ORDER BY l.id DESC LIMIT 1'
  )
    .bind(key, now - TANK_RESULT_MS)
    .first();
}

async function tankCancel(env, lobby, now) {
  const closed = await env.DB.prepare('UPDATE tank_lobbies SET status = \'closed\', ended = ? WHERE id = ? AND status = \'open\'').bind(now, lobby.id).run();
  if (!closed.meta.changes) return;
  for (const player of await tankPlayersOf(env, lobby.id)) await giveMoney(env, player.user_key, lobby.stake);
  await env.DB.prepare('DELETE FROM tank_players WHERE lobby = ?').bind(lobby.id).run();
}

// the pot goes to the winner, or is shared by tanks that finished equal; a remainder smaller than a share is burnt
async function tankPayout(env, state) {
  if (!state.winners.length) return;
  const share = Math.floor(state.pot / state.winners.length);
  for (const seat of state.winners) await giveMoney(env, state.players[seat].key, share);
}

async function tankMutate(env, id, now, change) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const row = await env.DB.prepare('SELECT * FROM tank_lobbies WHERE id = ?').bind(id).first();
    if (!row || row.status !== 'playing') return null;
    const state = JSON.parse(row.state);
    let changed;
    try {
      changed = change(state, row);
    } catch (error) {
      throw liarFail(error);
    }
    if (changed === false) return { row, state };
    const done = state.over;
    const saved = await env.DB.prepare('UPDATE tank_lobbies SET state = ?, rev = rev + 1, status = ?, ended = ? WHERE id = ? AND rev = ?')
      .bind(JSON.stringify(state), done ? 'done' : 'playing', done ? now : 0, id, row.rev)
      .run();
    if (saved.meta.changes) {
      if (done) await tankPayout(env, state);
      return { row: { ...row, status: done ? 'done' : 'playing' }, state };
    }
  }
  return null; // somebody else advanced the battle at the same moment: that is fine
}

// runs the ticks that are due, with the newest wishes of the players
async function tankSettle(env, row, now) {
  if (row.status !== 'playing') return;
  const state = JSON.parse(row.state);
  if (now < state.nextTick) return;
  const { results } = await env.DB.prepare('SELECT user_key, t, move, fire FROM tank_inputs WHERE lobby = ?').bind(row.id).all();
  await tankMutate(env, row.id, now, (current) => {
    const inputs = results
      .map((item) => ({ seat: current.players.findIndex((player) => player.key === item.user_key), t: item.t, move: item.move, fire: item.fire }))
      .filter((item) => item.seat >= 0);
    return ARENAS[row.kind ?? 'tank'].advance(current, now, inputs);
  });
}

async function tankSnapshot(env, row, key, now) {
  const balance = await balanceOf(env, key);
  if (!row) return { lobby: null, balance };
  const fresh = await env.DB.prepare('SELECT * FROM tank_lobbies WHERE id = ?').bind(row.id).first();
  if (fresh.status === 'open') {
    const players = await tankPlayersOf(env, fresh.id);
    return {
      balance,
      lobby: {
        id: fresh.id,
        status: 'open',
        stake: fresh.stake,
        max: fresh.max,
        map: fresh.map,
        kind: fresh.kind,
        mapName: ARENAS[fresh.kind]?.maps[fresh.map]?.name ?? fresh.map,
        owner: fresh.owner_name,
        mine: fresh.owner_key === key,
        players: players.map((player) => ({ name: player.name, me: player.user_key === key })),
        now
      }
    };
  }
  return { balance, lobby: { id: fresh.id, status: fresh.status, max: fresh.max, owner: fresh.owner_name, ...ARENAS[fresh.kind].view(JSON.parse(fresh.state), key, now) } };
}

/* ---------- live rooms: a Durable Object per battle, WebSocket instead of polling ---------- */

// Without the ARENA binding everything above keeps working through polling; with it a battle lives in memory
// of one object that ticks by itself and pushes the state to every player, and D1 is written only now and then.
/* global WebSocketPair */
export class ArenaRoom {
  constructor(ctx, env) {
    this.env = env;
    this.sockets = new Map();
    this.game = null;
    this.row = null;
    this.timer = 0;
    this.ticks = 0;
  }

  // two first requests may arrive together: they share one load, so only one timer is ever started
  load(id) {
    this.loading ??= this.read(id);
    return this.loading;
  }

  async read(id) {
    if (this.game) return !this.game.over;
    const row = await this.env.DB.prepare('SELECT * FROM tank_lobbies WHERE id = ?').bind(id).first();
    if (!row || row.status !== 'playing') {
      this.loading = null; // nothing to run (yet): the next request looks again
      return false; // finished battles are served from D1
    }
    this.row = row;
    this.game = JSON.parse(row.state);
    this.arena = ARENAS[row.kind];
    this.timer = setInterval(() => void this.run(), 50);
    return true;
  }

  lobbyFor(key, now) {
    return { id: this.row.id, status: this.game.over ? 'done' : 'playing', max: this.row.max, owner: this.row.owner_name, ...this.arena.view(this.game, key, now) };
  }

  broadcast(now) {
    for (const [socket, key] of this.sockets) {
      try {
        socket.send(JSON.stringify({ lobby: this.lobbyFor(key, now) }));
      } catch {
        this.sockets.delete(socket);
      }
    }
  }

  apply(key, body) {
    const seat = this.game.players.findIndex((player) => player.key === key);
    if (seat < 0 || this.game.over) return;
    if (this.row.kind === 'tank') tankInput(this.game, seat, isDir(body.move) ? body.move : null, isDir(body.fire) ? body.fire : null);
    else arcadeInput(this.game, seat, body.move);
  }

  async run() {
    if (this.busy || !this.game) return;
    const now = Date.now();
    this.busy = true;
    try {
      if (!this.game.over) {
        if (!this.arena.advance(this.game, now, [])) return;
        this.ticks += 1;
        this.broadcast(now);
        if (!this.game.over && this.ticks % 4 === 0) await this.save();
      }
      if (this.game.over && !this.finished) await this.finish(now); // retried on the next tick if D1 failed
    } catch (error) {
      console.error(error);
    } finally {
      this.busy = false;
    }
  }

  async save() {
    await this.env.DB.prepare('UPDATE tank_lobbies SET state = ?, rev = rev + 1 WHERE id = ? AND status = \'playing\'').bind(JSON.stringify(this.game), this.row.id).run();
  }

  // the final write happens once even if the tick loop and a leaving player both get here; a failure is retried
  finish(now) {
    this.ending ??= this.settle(now).catch((error) => {
      this.ending = null;
      throw error;
    });
    return this.ending;
  }

  async settle(now) {
    const saved = await this.env.DB.prepare('UPDATE tank_lobbies SET state = ?, rev = rev + 1, status = \'done\', ended = ? WHERE id = ? AND status = \'playing\'')
      .bind(JSON.stringify(this.game), now, this.row.id)
      .run();
    if (saved.meta.changes) await tankPayout(this.env, this.game);
    this.finished = true;
    clearInterval(this.timer);
    this.timer = 0;
    for (const socket of this.sockets.keys()) {
      try {
        socket.close(1000, 'finished');
      } catch {
        // already gone
      }
    }
    this.sockets.clear();
  }

  async fetch(request) {
    const id = Number(new URL(request.url).searchParams.get('id'));
    const key = decodeURIComponent(request.headers.get('x-arena-key') ?? '');
    const live = await this.load(id);

    if (request.headers.get('Upgrade') === 'websocket') {
      if (!live) return new Response('finished', { status: 409 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      this.sockets.set(server, key);
      server.addEventListener('message', (event) => {
        try {
          this.apply(key, JSON.parse(String(event.data)));
        } catch {
          // a garbled message is ignored
        }
      });
      const drop = () => this.sockets.delete(server);
      server.addEventListener('close', drop);
      server.addEventListener('error', drop);
      server.send(JSON.stringify({ lobby: this.lobbyFor(key, Date.now()) }));
      // the browser asked for the session token as a sub-protocol: it has to be answered with the same value
      const protocol = request.headers.get('Sec-WebSocket-Protocol');
      return new Response(null, { status: 101, webSocket: client, ...(protocol ? { headers: { 'Sec-WebSocket-Protocol': protocol } } : {}) });
    }

    if (!live && !this.game) return Response.json({ lobby: null });
    const body = await request.json().catch(() => ({}));
    if (body.op === 'input') this.apply(key, body);
    if (body.op === 'leave') {
      if (!this.game.over) {
        this.arena.forfeit(this.game, this.game.players.findIndex((player) => player.key === key));
        this.broadcast(Date.now());
        if (this.game.over) await this.finish(Date.now());
      }
      for (const [socket, owner] of this.sockets) {
        if (owner !== key) continue;
        this.sockets.delete(socket);
        try {
          socket.close(1000, 'left');
        } catch {
          // already gone
        }
      }
    }
    return Response.json({ lobby: this.lobbyFor(key, Date.now()) });
  }
}

async function arenaCall(env, lobby, key, payload) {
  const stub = env.ARENA.get(env.ARENA.idFromName(`lobby-${lobby.id}`));
  try {
    const response = await stub.fetch(`https://arena/?id=${lobby.id}`, { method: 'POST', headers: { 'x-arena-key': encodeURIComponent(key) }, body: JSON.stringify(payload) });
    if (!response.ok) throw new Error(`arena ${response.status}`);
    return await response.json();
  } catch (error) {
    console.error(error); // the room is unreachable: the caller falls back to the D1 copy of the battle
    return { lobby: null, failed: true };
  }
}

async function socketRoute(request, env) {
  const url = new URL(request.url);
  const ok = corsHeaders(request, env)['Access-Control-Allow-Origin'];
  if (!ok) return new Response('forbidden', { status: 403 });
  if (!env.ARENA || request.headers.get('Upgrade') !== 'websocket') return new Response('no live rooms', { status: 426 });
  const { row } = await authenticate(request, env);
  const mine = await tankMine(env, row.key, Date.now());
  if (!mine || mine.status !== 'playing' || mine.kind !== url.searchParams.get('game')) return new Response('no battle', { status: 409 });
  const stub = env.ARENA.get(env.ARENA.idFromName(`lobby-${mine.id}`));
  return stub.fetch(`https://arena/?id=${mine.id}`, { headers: { Upgrade: 'websocket', 'x-arena-key': encodeURIComponent(row.key), 'Sec-WebSocket-Protocol': request.headers.get('Sec-WebSocket-Protocol') ?? '' } });
}

async function tankRoute(game, env, row, body, now) {
  const key = row.key;
  const [kind, action] = game.split('/');
  const arena = ARENAS[kind];
  if (!arena) throw new ApiError(404, 'not-found');

  if (action === 'list') {
    const { results: stale } = await env.DB.prepare('SELECT * FROM tank_lobbies WHERE status = \'open\' AND created < ?').bind(now - TANK_OPEN_MS).all();
    for (const lobby of stale) await tankCancel(env, lobby, now);
    const { results: open } = await env.DB.prepare('SELECT id, owner_name, stake, max, map FROM tank_lobbies WHERE status = \'open\' AND kind = ? ORDER BY id DESC LIMIT 20').bind(kind).all();
    const lobbies = [];
    for (const lobby of open) {
      lobbies.push({ id: lobby.id, owner: lobby.owner_name, stake: lobby.stake, max: lobby.max, mapName: arena.maps[lobby.map]?.name ?? lobby.map, players: (await tankPlayersOf(env, lobby.id)).map((player) => player.name) });
    }
    const mine = await tankMine(env, key, now);
    return { lobbies, maps: Object.entries(arena.maps).map(([id, map]) => ({ id, name: map.name })), mine: mine ? mine.id : null, balance: await balanceOf(env, key) };
  }

  if (action === 'state') {
    let mine = await tankMine(env, key, now);
    if (mine && mine.kind !== kind) return { lobby: null, balance: await balanceOf(env, key), busy: mine.kind };
    if (mine?.status === 'playing' && env.ARENA) {
      const live = await arenaCall(env, mine, key, { op: 'state' });
      if (live.lobby) return { balance: await balanceOf(env, key), lobby: live.lobby };
    }
    if (mine) {
      await tankSettle(env, mine, now);
      mine = await tankMine(env, key, now);
    }
    return tankSnapshot(env, mine, key, now);
  }

  if (action === 'create') {
    const stake = Math.floor(Number(body.stake));
    const max = Math.floor(Number(body.max ?? 4));
    const map = String(body.map ?? Object.keys(arena.maps)[0]);
    if (!Number.isFinite(stake) || stake < 10 || stake > MAX_BET || !(max >= 2 && max <= 4) || !arena.maps[map]) throw new ApiError(400, 'bad-bet');
    await balanceOf(env, key);
    const active = await tankMine(env, key, now);
    if (active && active.status !== 'done') throw new ApiError(409, 'in-lobby');
    await takeMoney(env, key, stake);
    const created = await env.DB.prepare('INSERT INTO tank_lobbies (owner_key, owner_name, stake, max, map, kind, status, created) VALUES (?, ?, ?, ?, ?, ?, \'open\', ?)').bind(key, row.name, stake, max, map, kind, now).run();
    if (!created.meta.changes) {
      await giveMoney(env, key, stake);
      throw new ApiError(500, 'server');
    }
    const lobby = await env.DB.prepare('SELECT id FROM tank_lobbies WHERE owner_key = ? ORDER BY id DESC LIMIT 1').bind(key).first();
    await env.DB.prepare('INSERT INTO tank_players (lobby, user_key, name) VALUES (?, ?, ?)').bind(lobby.id, key, row.name).run();
    return tankSnapshot(env, await tankMine(env, key, now), key, now);
  }

  if (action === 'join') {
    const id = Math.floor(Number(body.id));
    const lobby = await env.DB.prepare('SELECT * FROM tank_lobbies WHERE id = ? AND status = \'open\' AND kind = ?').bind(id, kind).first();
    if (!lobby) throw new ApiError(404, 'no-lobby');
    await balanceOf(env, key);
    const active = await tankMine(env, key, now);
    if (active && active.status !== 'done') throw new ApiError(409, 'in-lobby');
    await takeMoney(env, key, lobby.stake);
    const seated = await env.DB.prepare(
      'INSERT INTO tank_players (lobby, user_key, name) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM tank_players WHERE lobby = ?) < (SELECT max FROM tank_lobbies WHERE id = ? AND status = \'open\')'
    )
      .bind(id, key, row.name, id, id)
      .run();
    if (!seated.meta.changes) {
      await giveMoney(env, key, lobby.stake);
      throw new ApiError(409, 'full');
    }
    return tankSnapshot(env, await tankMine(env, key, now), key, now);
  }

  if (action === 'leave') {
    const mine = await tankMine(env, key, now);
    if (!mine) return { lobby: null, balance: await balanceOf(env, key) };
    if (mine.status === 'open') {
      if (mine.owner_key === key) {
        await tankCancel(env, mine, now);
      } else {
        const left = await env.DB.prepare('DELETE FROM tank_players WHERE lobby = ? AND user_key = ?').bind(mine.id, key).run();
        if (left.meta.changes) await giveMoney(env, key, mine.stake);
      }
    } else if (mine.status === 'playing') {
      if (env.ARENA && !(await arenaCall(env, mine, key, { op: 'leave' })).failed) {
        // the room has settled the forfeit
      } else {
        await tankMutate(env, mine.id, now, (state) => {
          const seat = state.players.findIndex((player) => player.key === key);
          ARENAS[mine.kind].forfeit(state, seat);
        });
      }
      await env.DB.prepare('DELETE FROM tank_players WHERE lobby = ? AND user_key = ?').bind(mine.id, key).run();
    } else {
      await env.DB.prepare('DELETE FROM tank_players WHERE lobby = ? AND user_key = ?').bind(mine.id, key).run();
    }
    return { lobby: null, balance: await balanceOf(env, key) };
  }

  const mine = await tankMine(env, key, now);
  if (!mine || mine.kind !== kind) throw new ApiError(409, 'no-lobby');

  if (action === 'start') {
    if (mine.status !== 'open') throw new ApiError(409, 'started');
    if (mine.owner_key !== key) throw new ApiError(403, 'forbidden');
    const players = await tankPlayersOf(env, mine.id);
    if (players.length < 2) throw new ApiError(409, 'few-players');
    const state = arena.start(players.map((player) => ({ key: player.user_key, name: player.name })), mine.map, mine.stake, now);
    const started = await env.DB.prepare('UPDATE tank_lobbies SET status = \'playing\', state = ?, rev = rev + 1 WHERE id = ? AND status = \'open\'').bind(JSON.stringify(state), mine.id).run();
    if (!started.meta.changes) throw new ApiError(409, 'started');
    await env.DB.prepare('DELETE FROM tank_inputs WHERE lobby = ?').bind(mine.id).run();
    return tankSnapshot(env, mine, key, now);
  }

  if (action === 'input') {
    if (mine.status === 'playing' && env.ARENA) {
      const live = await arenaCall(env, mine, key, { op: 'input', move: body.move, fire: body.fire });
      if (live.lobby) return { balance: await balanceOf(env, key), lobby: live.lobby };
    }
    if (mine.status === 'playing') {
      const move = isDir(body.move) ? body.move : null;
      const fire = isDir(body.fire) ? body.fire : null;
      if (move || fire) {
        await env.DB.prepare(
          'INSERT INTO tank_inputs (lobby, user_key, t, move, fire) VALUES (?, ?, ?, ?, ?) ON CONFLICT (lobby, user_key) DO UPDATE SET t = excluded.t, move = excluded.move, fire = excluded.fire'
        )
          .bind(mine.id, key, now, move, fire)
          .run();
      }
      await tankSettle(env, mine, now);
    }
    return tankSnapshot(env, await tankMine(env, key, now), key, now);
  }

  throw new ApiError(404, 'not-found');
}

/** Market editor (level MARKET_ADMIN_LEVEL and up): news shocks, price levels, volatility, new and removed companies. */
async function editMarket(env, row, body, now) {
  const op = String(body.op ?? '');
  const id = String(body.asset ?? '').trim().toUpperCase();
  const assets = await assetsOf(env);
  const known = assets.find((asset) => asset.id === id);
  const number = Number(body.value);
  const need = () => {
    if (!known) throw new ApiError(404, 'no-asset');
    return known;
  };
  let summary;

  if (op === 'shock') {
    const asset = need();
    if (!Number.isFinite(number) || Math.abs(number) > 90) throw new ApiError(400, 'bad-value');
    await env.DB.prepare('INSERT INTO demand (asset, t, impact) VALUES (?, ?, ?)').bind(asset.id, now, Math.log(1 + number / 100)).run();
    summary = `shock ${asset.id} ${number}%`;
  } else if (op === 'base') {
    const asset = need();
    if (!Number.isFinite(number) || number < 1 || number > 100000) throw new ApiError(400, 'bad-value');
    await env.DB.prepare('INSERT INTO market_edits (asset, base) VALUES (?, ?) ON CONFLICT (asset) DO UPDATE SET base = excluded.base').bind(asset.id, number).run();
    if (!ASSETS.some((entry) => entry.id === asset.id)) await env.DB.prepare('UPDATE custom_assets SET base = ? WHERE id = ?').bind(number, asset.id).run();
    summary = `base ${asset.id} ${number}`;
  } else if (op === 'vol') {
    const asset = need();
    if (!Number.isFinite(number) || number < 0.01 || number > 2) throw new ApiError(400, 'bad-value');
    await env.DB.prepare('INSERT INTO market_edits (asset, vol) VALUES (?, ?) ON CONFLICT (asset) DO UPDATE SET vol = excluded.vol').bind(asset.id, number).run();
    if (!ASSETS.some((entry) => entry.id === asset.id)) await env.DB.prepare('UPDATE custom_assets SET vol = ? WHERE id = ?').bind(number, asset.id).run();
    summary = `vol ${asset.id} ${number}`;
  } else if (op === 'add') {
    const name = String(body.name ?? '').trim().slice(0, 40);
    const group = String(body.group ?? '').trim().slice(0, 24) || 'Прочее';
    const kind = String(body.kind ?? '').trim().slice(0, 16) || 'акции';
    const base = Number(body.base);
    const vol = Number(body.vol ?? 0.3);
    if (!/^[A-Z0-9]{2,5}$/.test(id) || !name || !(base >= 1 && base <= 100000) || !(vol >= 0.01 && vol <= 2)) throw new ApiError(400, 'bad-value');
    const taken = known || ASSETS.some((entry) => entry.id === id);
    if (taken) throw new ApiError(409, 'taken');
    await env.DB.prepare('INSERT INTO custom_assets (id, name, grp, kind, base, vol) VALUES (?, ?, ?, ?, ?, ?)').bind(id, name, group, kind, base, vol).run();
    summary = `add ${id} ${name}`;
  } else if (op === 'remove') {
    const asset = need();
    if (ASSETS.some((entry) => entry.id === asset.id)) {
      await env.DB.prepare('INSERT INTO market_edits (asset, hidden) VALUES (?, 1) ON CONFLICT (asset) DO UPDATE SET hidden = 1').bind(asset.id).run();
    } else {
      await env.DB.prepare('DELETE FROM custom_assets WHERE id = ?').bind(asset.id).run();
    }
    summary = `remove ${asset.id}`;
  } else if (op === 'reset') {
    if (!id) throw new ApiError(400, 'bad-value');
    await env.DB.prepare('DELETE FROM market_edits WHERE asset = ?').bind(id).run();
    await env.DB.prepare('DELETE FROM demand WHERE asset = ?').bind(id).run();
    summary = `reset ${id}`;
  } else {
    throw new ApiError(400, 'bad-value');
  }

  await addAttempt(env, row.key, 'market-edit', summary.slice(0, 120));
  return { ok: true, summary, assets: (await assetsOf(env)).map((asset) => ({ id: asset.id, name: asset.name, group: asset.group, kind: asset.kind, base: asset.base, vol: asset.vol })) };
}

/* ---------- «АнКо Idle»: смена на станции ---------- */

// цены продукции отделов следуют за курсами их компаний на бирже (worker/src/idle.js: IDLE_SKILLS[].market)
async function idleFactors(env, now) {
  const assets = await assetsOf(env);
  const demand = await loadDemand(env, now);
  const tick = tickOf(now);
  const factors = {};
  for (const skill of IDLE_SKILLS) {
    const asset = assets.find((entry) => entry.id === skill.market);
    factors[skill.id] = asset ? Math.round(idleMarketFactor(marketPrice(asset, tick, seedOf(env), demand[asset.id], now), asset.base) * 1000) / 1000 : 1;
  }
  return factors;
}

async function idleLoad(env, key, now) {
  await ensureEconomy(env);
  const stored = await env.DB.prepare('SELECT state, rev FROM idle_state WHERE user_key = ?').bind(key).first();
  let raw;
  try {
    raw = stored ? JSON.parse(stored.state) : null;
  } catch {
    raw = null; // испорченная запись — смена начинается заново
  }
  // зерно случайности новой смены — от ключа игрока и времени, дальше оно живёт в состоянии
  let seed = now >>> 0;
  for (const char of String(key)) seed = Math.imul(seed ^ char.charCodeAt(0), 0x01000193) >>> 0;
  return { state: idleCleanState(raw, now, seed), rev: stored?.rev ?? -1 };
}

// запись только поверх той версии, что была прочитана: два запроса подряд не продадут один товар дважды
async function idleSave(env, key, state, rev) {
  const json = JSON.stringify(state);
  const result =
    rev < 0
      ? await env.DB.prepare('INSERT OR IGNORE INTO idle_state (user_key, state, rev) VALUES (?, ?, 0)').bind(key, json).run()
      : await env.DB.prepare('UPDATE idle_state SET state = ?, rev = rev + 1 WHERE user_key = ? AND rev = ?').bind(json, key, rev).run();
  if (!result.meta.changes) throw new ApiError(409, 'busy');
}

/** Ошибка правил idle-игры → ответ API. */
function idleFail(why) {
  if (!why) return;
  if (why === 'bad-value' || why === 'slot') throw new ApiError(400, 'bad-value');
  throw new ApiError(409, why === 'no-items' ? 'idle-items' : `idle-${why}`);
}

const IDLE_REPORT_MS = 60 * 1000; // отчёт «пока вас не было» — если прошло больше минуты

async function idleRoute(path, method, request, env, row) {
  if (path !== '/api/idle' && !path.startsWith('/api/idle/')) return null;
  const now = Date.now();
  const body = method === 'POST' ? await readBody(request) : {};
  const { state, rev } = await idleLoad(env, row.key, now);
  const away = now - state.t;
  const report = idleSettle(state, now);
  const answer = {};

  if (path === '/api/idle' && method === 'GET') {
    const busy = report.cycles > 0 || Object.keys(report.kills).length > 0 || report.banked > 0 || report.hunts;
    if (away >= IDLE_REPORT_MS && busy) answer.report = { ...report, away };
    else if (report.died || report.daily) answer.report = { ...report, away };
  } else if (path === '/api/idle/start' && method === 'POST') {
    const action = IDLE_ACTION[String(body.action ?? '')];
    if (!action) throw new ApiError(400, 'bad-value');
    idleFail(idleStartAction(state, action));
  } else if (path === '/api/idle/stop' && method === 'POST') {
    idleFail(idleStop(state));
  } else if (path === '/api/idle/open' && method === 'POST') {
    const got = { items: {} };
    idleFail(idleOpenCrate(state, String(body.item ?? ''), body.qty === 'all' ? state.items[String(body.item ?? '')] ?? 0 : Math.floor(Number(body.qty ?? 1)), got));
    answer.got = got;
  } else if (path === '/api/idle/log' && method === 'POST') {
    idleReadLog(state);
  } else if (path === '/api/idle/supply' && method === 'POST') {
    const id = String(body.item ?? '');
    const qty = Math.floor(Number(body.qty));
    idleFail(idleCannotSupply(state, id, qty));
    const cost = idleSupplyCost(id, qty);
    await balanceOf(env, row.key);
    await takeMoney(env, row.key, cost);
    idleApplySupply(state, id, qty);
    try {
      await idleSave(env, row.key, state, rev);
    } catch (error) {
      await giveMoney(env, row.key, cost);
      throw error;
    }
    return { state, now, factors: await idleFactors(env, now), supplied: { item: id, qty, cost }, balance: await balanceOf(env, row.key) };
  } else if (path === '/api/idle/bond' && method === 'POST') {
    const id = String(body.id ?? '');
    const skill = String(body.skill ?? '');
    idleFail(idleCannotBond(state, id, skill));
    answer.bond = { id, ...idleApplyBond(state, id, skill) };
    const cash = IDLE_BOND[id].cash ?? 0;
    if (cash) {
      await balanceOf(env, row.key);
      await idleSave(env, row.key, state, rev);
      await giveMoney(env, row.key, cash);
      return { ...answer, state, now, factors: await idleFactors(env, now), balance: await balanceOf(env, row.key) };
    }
  } else if (path === '/api/idle/fight' && method === 'POST') {
    idleFail(idleStartFight(state, String(body.target ?? '')));
  } else if (path === '/api/idle/stim' && method === 'POST') {
    const skill = String(body.skill ?? '');
    idleFail(body.item ? idleSetStim(state, skill, String(body.item)) : idleClearStim(state, skill));
  } else if (path === '/api/idle/tool' && method === 'POST') {
    const skill = String(body.skill ?? '');
    idleFail(body.item ? idleSetTool(state, skill, String(body.item)) : idleClearTool(state, skill));
  } else if (path === '/api/idle/bounty' && method === 'POST') {
    if (body.reroll) idleFail(idleRerollBounty(state));
    else {
      const got = { xp: {}, items: {}, loot: {} };
      idleFail(idleSubmitBounty(state, got));
      answer.got = got;
    }
  } else if (path === '/api/idle/hunt' && method === 'POST') {
    idleFail(idleRerollHunt(state));
  } else if (path === '/api/idle/speed' && method === 'POST') {
    idleFail(idleSetSpeed(state, Number(body.speed)));
  } else if (path === '/api/idle/option' && method === 'POST') {
    idleFail(idleSetOption(state, String(body.key ?? ''), body.value));
  } else if (path === '/api/idle/look' && method === 'POST') {
    idleFail(idleSetLook(state, body.look));
  } else if (path === '/api/idle/reset' && method === 'POST') {
    if (body.confirm !== 'СБРОС') throw new ApiError(400, 'bad-value');
    idleFail(idleResetAll(state, now));
  } else if (path === '/api/idle/prestige' && method === 'POST') {
    if (body.confirm !== true) throw new ApiError(400, 'bad-value');
    idleFail(idlePrestige(state));
  } else if (path === '/api/idle/equip' && method === 'POST') {
    const why = idleEquip(state, String(body.item ?? ''));
    if (why) throw new ApiError(409, why === 'no-items' ? 'idle-items' : `idle-${why}`);
  } else if (path === '/api/idle/unequip' && method === 'POST') {
    const why = idleUnequip(state, String(body.slot ?? ''));
    if (why) throw new ApiError(409, `idle-${why}`);
  } else if (path === '/api/idle/eat' && method === 'POST') {
    idleFail(idleEat(state));
  } else if (path === '/api/idle/loot' && method === 'POST') {
    if (!idleTakeLoot(state) && Object.keys(state.loot).length) throw new ApiError(409, 'idle-bank');
  } else if (path === '/api/idle/focus' && method === 'POST') {
    const focus = String(body.focus ?? '');
    if (!IDLE_FOCUS.includes(focus)) throw new ApiError(400, 'bad-value');
    state.focus = focus;
  } else if (path === '/api/idle/sell' && method === 'POST') {
    const factors = await idleFactors(env, now);
    const id = String(body.item ?? '');
    const qty = body.qty === 'all' ? state.items[id] ?? 0 : Math.floor(Number(body.qty));
    const sold = idleSell(state, id, qty, factors);
    if (sold.error) throw new ApiError(409, sold.error === 'no-items' ? 'idle-items' : 'bad-value');
    await balanceOf(env, row.key);
    await idleSave(env, row.key, state, rev);
    await giveMoney(env, row.key, sold.payout);
    return { state, now, factors, sold: { item: id, qty, payout: sold.payout }, balance: await balanceOf(env, row.key) };
  } else if (path === '/api/idle/buy' && method === 'POST') {
    const upgrade = IDLE_UPGRADE[String(body.upgrade ?? '')];
    if (!upgrade) throw new ApiError(400, 'bad-value');
    // цепочка: сначала всё, что требуется, потом сама покупка; если что-то не проходит — не покупается ничего
    const chain = body.chain === true ? idleUpgradeChain(state, upgrade) : [upgrade];
    let cost = 0;
    for (const up of chain) {
      idleFail(idleCannotBuy(state, up));
      idleApplyUpgrade(state, up);
      cost += up.cost;
    }
    await balanceOf(env, row.key);
    if (cost) await takeMoney(env, row.key, cost);
    try {
      await idleSave(env, row.key, state, rev);
    } catch (error) {
      if (cost) await giveMoney(env, row.key, cost); // склад успел измениться — деньги назад
      throw error;
    }
    return { state, now, factors: await idleFactors(env, now), bought: upgrade.id, chain: chain.map((up) => up.id), balance: await balanceOf(env, row.key) };
  } else {
    throw new ApiError(404, 'not-found');
  }

  await idleSave(env, row.key, state, rev);
  return { ...answer, state, now, factors: await idleFactors(env, now), balance: await balanceOf(env, row.key) };
}

async function economyRoute(path, method, request, env, row) {
  const now = Date.now();
  const seed = seedOf(env);

  if (path === '/api/wallet' && method === 'GET') {
    const state = await economyState(env, row.key);
    const tick = tickOf(now);
    const demand = await loadDemand(env, now);
    const assets = await assetsOf(env);
    const quote = (asset) => marketPrice(asset, tick, seed, demand[asset.id], now);
    const worth = state.holdings.reduce((sum, item) => {
      const asset = assets.find((entry) => entry.id === item.asset);
      return sum + (asset ? Math.floor(quote(asset) * item.qty) : 0);
    }, 0);
    return { ...state, worth, assets: assets.map((asset) => ({ id: asset.id, name: asset.name, price: quote(asset) })) };
  }

  if (path === '/api/market' && method === 'GET') {
    const state = await economyState(env, row.key);
    return { ...snapshot(now, seed, await loadDemand(env, now), await assetsOf(env)), ...state, fee: FEE, liquidity: LIQUIDITY, maxImpact: MAX_IMPACT, trades: await recentTrades(env), editor: row.level >= MARKET_ADMIN_LEVEL };
  }

  if (path === '/api/market/trade' && method === 'POST') {
    const body = await readBody(request);
    const asset = (await assetsOf(env)).find((entry) => entry.id === String(body.asset ?? '').toUpperCase());
    const qty = Math.floor(Number(body.qty));
    if (!asset || !Number.isFinite(qty) || qty < 1 || qty > 1000000) throw new ApiError(400, 'bad-trade');
    const side = String(body.side ?? '');
    if (side !== 'buy' && side !== 'sell') throw new ApiError(400, 'bad-trade');

    await balanceOf(env, row.key);
    const demand = await loadDemand(env, now);
    const quoted = marketPrice(asset, tickOf(now), seed, demand[asset.id], now);
    // a big order moves the price, and it is filled at the average of the price before and after
    const impact = tradeImpact(quoted * qty);
    const price = Math.round(quoted * Math.exp(side === 'buy' ? impact / 2 : -impact / 2) * 100) / 100;
    let total;
    if (side === 'buy') {
      total = Math.ceil(price * qty * (1 + FEE));
      await takeMoney(env, row.key, total);
      await env.DB.prepare(
        'INSERT INTO holdings (user_key, asset, qty, cost) VALUES (?, ?, ?, ?) ON CONFLICT (user_key, asset) DO UPDATE SET qty = qty + excluded.qty, cost = cost + excluded.cost'
      )
        .bind(row.key, asset.id, qty, total)
        .run();
    } else {
      const held = await env.DB.prepare('SELECT qty, cost FROM holdings WHERE user_key = ? AND asset = ?').bind(row.key, asset.id).first();
      if (!held || held.qty < qty) throw new ApiError(409, 'no-assets');
      const costOut = Math.round((held.cost * qty) / held.qty);
      const sold = await env.DB.prepare('UPDATE holdings SET qty = qty - ?, cost = MAX(0, cost - ?) WHERE user_key = ? AND asset = ? AND qty >= ?')
        .bind(qty, costOut, row.key, asset.id, qty)
        .run();
      if (!sold.meta.changes) throw new ApiError(409, 'no-assets');
      await env.DB.prepare('DELETE FROM holdings WHERE user_key = ? AND qty <= 0').bind(row.key).run();
      total = Math.floor(price * qty * (1 - FEE));
      await giveMoney(env, row.key, total);
    }
    // the journal everyone sees: who traded what, and where the price stood against six minutes ago
    const sixMinutesAgo = marketPrice(asset, tickOf(now) - HISTORY_TICKS + 1, seed, demand[asset.id], (tickOf(now) - HISTORY_TICKS + 1) * TICK_MS);
    const pct = Math.round((quoted / sixMinutesAgo - 1) * 1000) / 10;
    await env.DB.prepare('INSERT INTO trades (t, name, asset, side, qty, price, pct) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(now, row.name, asset.id, side, qty, price, pct).run();
    await env.DB.prepare('DELETE FROM trades WHERE id <= (SELECT MAX(id) FROM trades) - 200').run();
    await env.DB.prepare('INSERT INTO demand (asset, t, impact) VALUES (?, ?, ?)').bind(asset.id, now, side === 'buy' ? impact : -impact).run();
    await env.DB.prepare('DELETE FROM demand WHERE t < ?').bind(now - 12 * DEMAND_HALF_MS).run();
    return { trade: { asset: asset.id, side, qty, price, total }, ...(await economyState(env, row.key)) };
  }

  if (path === '/api/market/edit' && method === 'POST') {
    if (row.level < MARKET_ADMIN_LEVEL) throw new ApiError(403, 'forbidden');
    return editMarket(env, row, await readBody(request), now);
  }

  if (path === '/api/wallet/send' && method === 'POST') {
    const body = await readBody(request);
    const key = userKey(String(body.to ?? ''));
    const target = key ? await env.DB.prepare('SELECT key, name FROM users WHERE key = ?').bind(key).first() : null;
    if (!target) throw new ApiError(404, 'not-found');
    if (target.key === row.key) throw new ApiError(403, 'self');
    const amount = Math.floor(Number(body.amount));
    if (!Number.isFinite(amount) || amount < 1 || amount > 1000000) throw new ApiError(400, 'bad-amount');
    const note = String(body.note ?? '').trim().slice(0, 200);
    await balanceOf(env, row.key);
    await balanceOf(env, target.key);
    await takeMoney(env, row.key, amount);
    await giveMoney(env, target.key, amount);
    await deliver(env, target.key, row.name, `Перевод ${amount} КЕ`, `${row.name} перевёл(а) вам ${amount} КЕ (крипто-енды).${note ? `\n\n${note}` : ''}`);
    return { sent: { to: target.name, amount }, balance: await balanceOf(env, row.key) };
  }

  // «Змейка: соло» runs in the player's console, so the server only caps what a run may pay:
  // 2 КЕ per apple, 50 КЕ per run and no more than 1 КЕ per second since the previous payout
  if (path === '/api/wallet/solo' && method === 'POST') {
    const body = await readBody(request);
    const apples = Math.floor(Number(body.apples));
    if (!Number.isFinite(apples) || apples < 0 || apples > 1000) throw new ApiError(400, 'bad-value');
    await balanceOf(env, row.key);
    const last = await env.DB.prepare('SELECT t FROM solo_claims WHERE user_key = ?').bind(row.key).first();
    const seconds = Math.floor((now - (last?.t ?? now - 60000)) / 1000);
    const reward = Math.max(0, Math.min(50, apples * 2, seconds));
    await env.DB.prepare('INSERT INTO solo_claims (user_key, t) VALUES (?, ?) ON CONFLICT (user_key) DO UPDATE SET t = excluded.t').bind(row.key, now).run();
    await giveMoney(env, row.key, reward);
    return { reward, balance: await balanceOf(env, row.key) };
  }

  if (path === '/api/rich' && method === 'GET') {
    await ensureEconomy(env);
    const tick = tickOf(now);
    const { results: wallets } = await env.DB.prepare('SELECT w.user_key AS key, u.name AS name, w.balance AS balance FROM wallets w JOIN users u ON u.key = w.user_key').all();
    const { results: held } = await env.DB.prepare('SELECT user_key, asset, qty FROM holdings WHERE qty > 0').all();
    const demand = await loadDemand(env, now);
    const assets = await assetsOf(env);
    const worth = new Map(wallets.map((item) => [item.key, item.balance]));
    for (const item of held) {
      const asset = assets.find((entry) => entry.id === item.asset);
      if (asset && worth.has(item.user_key)) worth.set(item.user_key, worth.get(item.user_key) + Math.floor(marketPrice(asset, tick, seed, demand[asset.id], now) * item.qty));
    }
    const top = wallets.map((item) => ({ name: item.name, worth: worth.get(item.key), me: item.key === row.key })).sort((a, b) => b.worth - a.worth).slice(0, 10);
    return { top };
  }

  if (!path.startsWith('/api/casino/') || method !== 'POST') return null;
  const body = await readBody(request);
  const game = path.slice('/api/casino/'.length);

  if (game === 'slots') {
    const bet = betOf(body);
    await balanceOf(env, row.key);
    await takeMoney(env, row.key, bet);
    const spin = spinSlots();
    const payout = Math.floor(bet * spin.multiplier);
    await giveMoney(env, row.key, payout);
    return { ...spin, bet, payout, balance: await balanceOf(env, row.key) };
  }

  if (game === 'roulette') {
    const bet = betOf(body);
    const type = String(body.type ?? '');
    const value = Math.floor(Number(body.value ?? 0));
    if (!ROULETTE_BETS[type]) throw new ApiError(400, 'bad-bet');
    await balanceOf(env, row.key);
    const spin = spinRoulette(type, value);
    if (!spin) throw new ApiError(400, 'bad-bet');
    await takeMoney(env, row.key, bet);
    const payout = Math.floor(bet * spin.multiplier);
    await giveMoney(env, row.key, payout);
    return { ...spin, type, value, bet, payout, balance: await balanceOf(env, row.key) };
  }

  if (game === 'dice') {
    const bet = betOf(body);
    const target = Math.floor(Number(body.target));
    const roll = rollDice(String(body.mode ?? ''), target);
    if (!roll) throw new ApiError(400, 'bad-bet');
    await balanceOf(env, row.key);
    await takeMoney(env, row.key, bet);
    const payout = Math.floor(bet * roll.multiplier);
    await giveMoney(env, row.key, payout);
    return { ...roll, mode: body.mode, target, bet, payout, balance: await balanceOf(env, row.key) };
  }

  if (game.startsWith('liar/')) return liarRoute(game, env, row, body, now);
  if (/^(tank|tron|snake)\//.test(game)) return tankRoute(game, env, row, body, now);

  if (game === 'crash/state') return crashState(env, row, now);

  if (game === 'crash/launch') {
    // anybody may start a round when none is running; the launcher's own bet is optional
    const last = await latestCrash(env);
    if (crashPhase(last, now) !== 'idle') throw new ApiError(409, 'running');
    const bet = body.bet == null ? 0 : betOf(body);
    await balanceOf(env, row.key);
    if (bet) await takeMoney(env, row.key, bet);
    const betUntil = now + CRASH_BET_WINDOW_MS;
    // only one of several simultaneous launches starts the round
    const started = await env.DB.prepare('INSERT INTO crash_rounds (bet_until, start, crash) SELECT ?, ?, ? WHERE COALESCE((SELECT MAX(id) FROM crash_rounds), 0) = ?')
      .bind(betUntil, betUntil, crashPoint(), last?.id ?? 0)
      .run();
    if (!started.meta.changes) {
      await giveMoney(env, row.key, bet);
      throw new ApiError(409, 'running');
    }
    const round = await latestCrash(env);
    if (bet) await env.DB.prepare('INSERT INTO crash_bets (round, user_key, name, bet) VALUES (?, ?, ?, ?)').bind(round.id, row.key, row.name, bet).run();
    await env.DB.prepare('DELETE FROM crash_rounds WHERE id < ?').bind(round.id - 60).run();
    await env.DB.prepare('DELETE FROM crash_bets WHERE round < ?').bind(round.id - 60).run();
    return crashState(env, row, now);
  }

  if (game === 'crash/bet') {
    const bet = betOf(body);
    const round = await latestCrash(env);
    if (crashPhase(round, now) !== 'betting') throw new ApiError(409, 'closed');
    await balanceOf(env, row.key);
    await placeCrashBet(env, row, round, bet);
    return crashState(env, row, now);
  }

  if (game === 'crash/cashout') {
    const round = await latestCrash(env);
    if (!round) throw new ApiError(409, 'no-round');
    const mine = await env.DB.prepare('SELECT bet, cashed FROM crash_bets WHERE round = ? AND user_key = ?').bind(round.id, row.key).first();
    if (!mine || mine.cashed != null) throw new ApiError(409, 'no-round');
    const phase = crashPhase(round, now);
    if (phase === 'betting') throw new ApiError(409, 'closed');
    if (phase === 'idle') throw new ApiError(409, 'no-round');
    if (phase === 'crashed') return { crashed: true, at: round.crash, ...(await crashState(env, row, now)) };

    // the player reports the multiplier on their screen; it may only lie between "a moment ago" and "now"
    const elapsed = now - round.start;
    const high = crashMultiplier(elapsed);
    const low = crashMultiplier(Math.max(0, elapsed - CRASH_GRACE_MS));
    const claimed = Number(body.at);
    const asked = Number.isFinite(claimed) ? claimed : low;
    const multiplier = Math.max(1, Math.min(Math.max(low, Math.min(asked, high)), Math.floor((round.crash - 0.01) * 100) / 100));
    const payout = Math.floor(mine.bet * multiplier);
    const done = await env.DB.prepare('UPDATE crash_bets SET cashed = ?, payout = ? WHERE round = ? AND user_key = ? AND cashed IS NULL').bind(multiplier, payout, round.id, row.key).run();
    if (!done.meta.changes) throw new ApiError(409, 'no-round');
    await giveMoney(env, row.key, payout);
    return { won: true, multiplier, payout, ...(await crashState(env, row, now)) };
  }

  throw new ApiError(404, 'not-found');
}

async function route(request, env) {
  const { pathname } = new URL(request.url);
  const path = pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  if (path === '/api/register' && method === 'POST') return register(request, env);
  if (path === '/api/login' && method === 'POST') return login(request, env);
  if (path === '/' || path === '/api') return { ok: true, service: 'anco-console' };

  if (!path.startsWith('/api/')) throw new ApiError(404, 'not-found');
  const { row, tokenHash } = await authenticate(request, env);

  if (path === '/api/me' && method === 'GET') return { user: await publicUser(env, row) };

  const idle = await idleRoute(path, method, request, env, row);
  if (idle) return idle;

  const economy = await economyRoute(path, method, request, env, row);
  if (economy) return economy;

  if (path === '/api/logout' && method === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return { ok: true };
  }

  if (path === '/api/me' && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM sessions WHERE user_key = ?').bind(row.key).run();
    await env.DB.prepare('DELETE FROM attempts WHERE user_key = ?').bind(row.key).run();
    await env.DB.prepare('DELETE FROM mail WHERE to_key = ?').bind(row.key).run();
    await wipeEconomy(env, row.key);
    await env.DB.prepare('DELETE FROM users WHERE key = ?').bind(row.key).run();
    return { ok: true };
  }

  if (path === '/api/log' && method === 'POST') {
    const body = await readBody(request);
    const action = String(body.action ?? '');
    if (!ACTIONS.has(action)) throw new ApiError(400, 'bad-action');
    await addAttempt(env, row.key, action, String(body.target ?? '').slice(0, 120));
    return { user: await publicUser(env, row) };
  }

  if (path === '/api/stats' && method === 'POST') {
    const body = await readBody(request);
    const snake = Number.isFinite(body.snake) ? Math.min(10000, Math.max(row.snake, Math.floor(body.snake))) : row.snake;
    const hacks = Number.isFinite(body.hacks) ? Math.min(row.hacks + 1, Math.max(row.hacks, Math.floor(body.hacks))) : row.hacks;
    await env.DB.prepare('UPDATE users SET snake = ?, hacks = ? WHERE key = ?').bind(snake, hacks, row.key).run();
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE key = ?').bind(row.key).first();
    return { user: await publicUser(env, fresh) };
  }

  if (path === '/api/adduser' && method === 'POST') {
    // any signed-in employee may add someone, but never above their own level
    const body = await readBody(request);
    const name = String(body.name ?? '').trim();
    const password = String(body.password ?? '');
    const department = resolveDepartment(body);
    const realName = cleanRealName(body.realName);
    const level = parseLevel(body.level, department ? Math.min(department.level, row.level) : undefined);

    if (!NAME_RULE.test(name)) throw new ApiError(400, 'bad-name');
    if (!realName) throw new ApiError(400, 'bad-realname');
    if (password.length < 4 || password.length > 100) throw new ApiError(400, 'bad-password');
    if (!department) throw new ApiError(400, 'bad-department');
    if (level === null) throw new ApiError(400, 'bad-level');
    if (level > row.level) throw new ApiError(403, 'too-high');

    const added = await env.DB.prepare('SELECT COUNT(*) AS n FROM attempts WHERE user_key = ? AND action = ? AND t > ?')
      .bind(row.key, 'adduser', Date.now() - 24 * 3600000)
      .first();
    // the top level (market editor) adds people without a daily limit
    if (row.level < MARKET_ADMIN_LEVEL && added.n >= ADDUSER_PER_DAY) throw new ApiError(429, 'rate');

    const key = userKey(name);
    if (await env.DB.prepare('SELECT key FROM users WHERE key = ?').bind(key).first()) throw new ApiError(409, 'taken');

    const salt = randomHex(16);
    await env.DB.prepare(
      'INSERT INTO users (key, name, real_name, department, salt, hash, base_level, level, registered) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(key, name, realName, department.name, salt, await hashPassword(password, salt), department.level, level, Date.now())
      .run();
    await addAttempt(env, row.key, 'adduser', `${name} L${level}`);
    return { created: { name, department: department.name, level } };
  }

  if (path === '/api/mail' && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT id, from_name AS "from", subject, t, is_read AS read FROM mail WHERE to_key = ? ORDER BY id DESC LIMIT 50'
    )
      .bind(row.key)
      .all();
    return { mail: results.map((item) => ({ ...item, read: Boolean(item.read) })) };
  }

  if (path === '/api/mail' && method === 'POST') {
    const body = await readBody(request);
    const key = userKey(String(body.to ?? ''));
    const target = key ? await env.DB.prepare('SELECT key, name FROM users WHERE key = ?').bind(key).first() : null;
    if (!target) throw new ApiError(404, 'not-found');
    if (target.key === row.key) throw new ApiError(403, 'self');
    const { subject, text } = mailFields(body);

    const sent = await env.DB.prepare('SELECT COUNT(*) AS n FROM mail WHERE from_name = ? AND t > ?').bind(row.name, Date.now() - 3600000).first();
    if (sent.n >= MAIL_PER_HOUR) throw new ApiError(429, 'rate');

    await deliver(env, target.key, row.name, subject, text);
    return { sent: { to: target.name } };
  }

  if (path === '/api/broadcast' && method === 'POST') {
    requireAdmin(row);
    const { subject, text } = mailFields(await readBody(request));
    const { results } = await env.DB.prepare('SELECT key FROM users WHERE key != ?').bind(row.key).all();
    for (const person of results) await deliver(env, person.key, row.name, subject, text);
    await addAttempt(env, row.key, 'broadcast', subject);
    return { sent: { count: results.length } };
  }

  const mailId = path.match(/^\/api\/mail\/(\d+)$/);
  if (mailId && method === 'GET') {
    const message = await env.DB.prepare('SELECT id, from_name AS "from", subject, body, t FROM mail WHERE id = ? AND to_key = ?')
      .bind(Number(mailId[1]), row.key)
      .first();
    if (!message) throw new ApiError(404, 'not-found');
    await env.DB.prepare('UPDATE mail SET is_read = 1 WHERE id = ?').bind(message.id).run();
    return { message };
  }

  if (mailId && method === 'DELETE') {
    await env.DB.prepare('DELETE FROM mail WHERE id = ? AND to_key = ?').bind(Number(mailId[1]), row.key).run();
    return { ok: true };
  }

  if (path === '/api/unlock' && method === 'POST') {
    // the browser checks the word against the files; here it is only remembered for this employee
    const body = await readBody(request);
    const keyword = String(body.keyword ?? '').trim().toUpperCase();
    if (keyword.length < 1 || keyword.length > 40) throw new ApiError(400, 'bad-keyword');

    const known = JSON.parse(row.codes);
    if (known.includes(keyword)) throw new ApiError(409, 'already');
    if (known.length >= 50) throw new ApiError(400, 'bad-keyword');

    await env.DB.prepare('UPDATE users SET codes = ? WHERE key = ?').bind(JSON.stringify([...known, keyword]), row.key).run();
    await addAttempt(env, row.key, 'auth', keyword);
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE key = ?').bind(row.key).first();
    return { user: await publicUser(env, fresh) };
  }

  if (path === '/api/staff' && method === 'GET') {
    // real names are only sent to administrators; everyone else gets none (the console shows scrambled symbols)
    const { results } = await env.DB.prepare('SELECT name, real_name, department, level FROM users ORDER BY level DESC, name COLLATE NOCASE ASC').all();
    const seeReal = row.level >= ADMIN_LEVEL;
    return { staff: results.map(({ name, real_name: realName, department, level }) => ({ name, department, level, ...(seeReal ? { realName } : {}) })) };
  }

  if (path === '/api/setname' && method === 'POST') {
    // your own real name, or (administrators) the real name of someone below you
    const body = await readBody(request);
    const realName = cleanRealName(body.realName);
    if (!realName) throw new ApiError(400, 'bad-realname');

    const own = !body.name || userKey(String(body.name)) === row.key;
    let target = row;
    if (!own) {
      requireAdmin(row);
      target = await manageable(env, row, body.name);
    }

    await env.DB.prepare('UPDATE users SET real_name = ? WHERE key = ?').bind(realName, target.key).run();
    await addAttempt(env, row.key, 'setname', target.name);
    return { target: { name: target.name } };
  }

  if (path === '/api/promote' && method === 'POST') {
    requireAdmin(row);
    const body = await readBody(request);
    const target = await manageable(env, row, body.name);

    const level = parseLevel(body.level, target.level + 1);
    if (level === null) throw new ApiError(400, 'bad-level');
    if (level > row.level) throw new ApiError(403, 'too-high');
    if (level <= target.level) throw new ApiError(409, 'not-higher');

    await env.DB.prepare('UPDATE users SET level = ? WHERE key = ?').bind(level, target.key).run();
    await addAttempt(env, row.key, 'promote', `${target.name} L${target.level}→L${level}`);
    return { target: { name: target.name, level } };
  }

  if (path === '/api/demote' && method === 'POST') {
    requireAdmin(row);
    const body = await readBody(request);
    const target = await manageable(env, row, body.name);

    const level = parseLevel(body.level, target.level - 1);
    if (level === null || level < 0) throw new ApiError(400, 'bad-level');
    if (level >= target.level) throw new ApiError(409, 'not-lower');

    await env.DB.prepare('UPDATE users SET level = ? WHERE key = ?').bind(level, target.key).run();
    await addAttempt(env, row.key, 'demote', `${target.name} L${target.level}→L${level}`);
    return { target: { name: target.name, level } };
  }

  if (path === '/api/transfer' && method === 'POST') {
    requireAdmin(row);
    const body = await readBody(request);
    const target = await manageable(env, row, body.name);
    const department = resolveDepartment(body);
    if (!department) throw new ApiError(400, 'bad-department');

    await env.DB.prepare('UPDATE users SET department = ? WHERE key = ?').bind(department.name, target.key).run();
    await addAttempt(env, row.key, 'transfer', `${target.name} → ${department.name}`.slice(0, 120));
    return { target: { name: target.name, department: department.name } };
  }

  if (path === '/api/resetpass' && method === 'POST') {
    requireAdmin(row);
    const body = await readBody(request);
    const target = await manageable(env, row, body.name);
    // an empty password means "make one up": it is shown to the administrator once and stored only as a hash
    const generated = String(body.password ?? '') === '';
    const password = generated ? generatePassword() : String(body.password);
    if (password.length < 4 || password.length > 100) throw new ApiError(400, 'bad-password');

    const salt = randomHex(16);
    await env.DB.prepare('UPDATE users SET salt = ?, hash = ?, fails = 0, locked_until = 0 WHERE key = ?')
      .bind(salt, await hashPassword(password, salt), target.key)
      .run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_key = ?').bind(target.key).run(); // sign them out everywhere
    await addAttempt(env, row.key, 'resetpass', target.name);
    return { target: { name: target.name }, ...(generated ? { password } : {}) };
  }

  if (path === '/api/fire' && method === 'POST') {
    requireAdmin(row);
    const body = await readBody(request);
    const target = await manageable(env, row, body.name);

    await env.DB.prepare('DELETE FROM sessions WHERE user_key = ?').bind(target.key).run();
    await env.DB.prepare('DELETE FROM attempts WHERE user_key = ?').bind(target.key).run();
    await env.DB.prepare('DELETE FROM mail WHERE to_key = ?').bind(target.key).run();
    await wipeEconomy(env, target.key);
    await env.DB.prepare('DELETE FROM users WHERE key = ?').bind(target.key).run();
    await addAttempt(env, row.key, 'fire', `${target.name} L${target.level}`);
    return { target: { name: target.name } };
  }

  throw new ApiError(404, 'not-found');
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) });

    try {
      if (new URL(request.url).pathname === '/api/ws') return await socketRoute(request, env);
      return reply(request, env, await route(request, env));
    } catch (error) {
      if (error instanceof ApiError) return reply(request, env, { error: error.code }, error.status);
      console.error(error);
      return reply(request, env, { error: 'server' }, 500);
    }
  }
};

/**
 * «АнКо Idle: смена на станции» — idle-игра консоли (команда `idle`).
 * Отделы станции добывают и перерабатывают ресурсы, склад продаётся за крипто-енды (КЕ) на общий баланс.
 * Бойцы АнКо зачищают тоннели, пещеры и цеха от тварей и сбойных ботов: добыча идёт в мешок, опыт — в боевые навыки.
 * Прогресс считает сервер (worker/src/idle.js + /api/idle): смена идёт, даже когда консоль закрыта.
 * Здесь — окно поверх терминала со спрайтами из StarHorizon (SS14) и те же расчёты, чтобы полоски шли плавно.
 */

import { c } from './ansi';
import { errorText, fmt } from './tui';
import {
  IDLE_ACTIONS,
  IDLE_BOSSES,
  IDLE_COMBAT,
  IDLE_ENEMIES,
  IDLE_ITEMS,
  IDLE_SKILL,
  IDLE_SKILLS,
  IDLE_SLOTS,
  IDLE_UPGRADES,
  IDLE_ZONES,
  idleActionTime,
  idleAffordable,
  idleBankSize,
  idleCannotBuy,
  idleCannotEquip,
  idleCleanState,
  idleHitChance,
  idleArmorCut,
  idleItemPrice,
  idleLootSize,
  idleMasteryNext,
  idleMasteryOf,
  idleOfflineCap,
  idleSettle,
  idleSkillLevel,
  idleStats,
  idleXpFor
} from '../../../worker/src/idle.js';

const SYNC_MS = 30000; // как часто сверяться с сервером
const TICK_MS = 200;

const ERRORS = {
  'idle-level': 'Не хватает уровня отдела.',
  'idle-materials': 'Не хватает материалов на складе.',
  'idle-items': 'На складе нет столько.',
  'idle-owned': 'Уже куплено.',
  'idle-bank': 'Склад полон: продайте что-нибудь или купите шкаф в «Снабжении».',
  'idle-key': 'Нужны ключ-карты сектора (Оружейная или «Снабжение»).',
  'idle-slot': 'Это не надевается.',
  'idle-empty': 'Слот пуст.',
  'idle-full': 'Здоровье и так полное.',
  'idle-ammo': 'Нет патронов к этому оружию: зарядите их в «Снаряжении».',
  'idle-cooldown': 'Ещё не время: аптечка не сработает так быстро.',
  'not-found': 'Сервер консоли ещё не знает про смену: его нужно обновить (worker/README.md).'
};
const errorOf = (code) => ERRORS[code] ?? errorText(code);

const esc = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[ch]);

/** Деньги и цены: целые — с пробелами, мелкие — с сотыми. */
const price = (n) => (n >= 100 ? fmt(n) : String(Math.round(n * 100) / 100).replace('.', ','));
const qty = (n) => fmt(n);
const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} с`;

function duration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return `${Math.max(1, Math.round(ms / 1000))} с`;
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} ч ${minutes % 60} мин` : `${minutes} мин`;
}

const VIEWS = [...IDLE_SKILLS.map((skill) => skill.id), 'combat', 'gear', 'store', 'shop', 'help'];
const VIEW_KEYS = '1234567890'; // клавиши экранов по порядку
const COMBAT = Object.fromEntries(IDLE_COMBAT.map((skill) => [skill.id, skill]));
const SKILL_NAME = (id) => IDLE_SKILL[id]?.name ?? COMBAT[id]?.name ?? id;
const FOCUS = [
  ['accuracy', 'Меткость'],
  ['power', 'Сила / стрельба'],
  ['evasion', 'Защита']
];
const STOPPED = {
  materials: 'Смена остановилась: кончились материалы.',
  bank: 'Смена остановилась: склад полон.',
  ammo: 'Бой остановился: кончились патроны.',
  boss: 'Босс повержен — бой окончен.',
  death: 'Боец погиб — бой окончен.'
};
const pct = (part) => `${(Math.max(0, Math.min(1, part)) * 100).toFixed(1)}%`;
/** Боевой уровень: среднее меткости, лучшего из силы и стрельбы, и защиты. */
const combatLevel = (state) =>
  Math.round((idleSkillLevel(state, 'accuracy') + Math.max(idleSkillLevel(state, 'power'), idleSkillLevel(state, 'ranged')) + idleSkillLevel(state, 'evasion')) / 3);

export function playIdle(shell) {
  return new Promise((resolve) => {
    const host = shell.screen?.closest('.rp-console');
    if (!host) {
      shell.println(c.red('Окно смены недоступно.'));
      resolve();
      return;
    }

    const sprites = shell.idleSprites || '/assets/img/idle/';
    const img = (id, cls = '') => `<img class="idle-sprite ${cls}" src="${sprites}${id}.png" alt="" draggable="false">`;
    const firstOut = (action) => Object.keys(action.out)[0];

    let base = null; // состояние, каким его вернул сервер
    let offset = 0; // часы сервера минус часы браузера
    let factors = {};
    let balance = null;
    let view = 'mining';
    let selected = null; // товар на складе, выбранный для продажи
    let shape = ''; // от чего зависит разметка текущего экрана; поменялось — перерисовать
    let navShape = '';
    let statusShape = '';
    let levels = {};
    let deaths = null; // сколько раз погиб боец — чтобы заметить новую смерть
    let lastFight = ''; // где шёл бой на прошлом кадре — чтобы заметить, что он кончился сам
    let quiet = false; // бой остановил сам игрок
    const parts = new WeakMap(); // разметка подблоков экрана боя
    let busy = false;
    let closed = false;
    const timers = [];

    const serverNow = () => Date.now() + offset;
    const tick = () => shell.sound?.tick?.();

    /** Состояние на сейчас: серверное, доведённое до текущей секунды теми же правилами. */
    function current() {
      const now = serverNow();
      const state = idleCleanState(base, now); // свежая копия: серверное состояние не трогаем
      idleSettle(state, now);
      return state;
    }

    /* ---------- окно ---------- */

    const root = document.createElement('div');
    root.className = 'rp-idle';
    root.tabIndex = -1;
    root.innerHTML = `
      <header class="idle-top">
        <span class="idle-title">${img('logo', 'idle-logo')}<b>АнКо IDLE</b><span class="idle-dim"> // смена на станции</span></span>
        <span class="idle-now" data-now></span>
        <span class="idle-bal">баланс <b data-balance>…</b> КЕ</span>
        <button type="button" class="idle-close" data-close title="Закрыть (Esc)">✕</button>
      </header>
      <nav class="idle-nav" data-nav></nav>
      <main class="idle-main" data-main><p class="idle-dim idle-pad">Связь с сервером смены…</p></main>
      <div class="idle-toasts" data-toasts></div>
      <div class="idle-modal" data-modal hidden></div>`;
    const $ = (sel) => root.querySelector(sel);
    const nav = $('[data-nav]');
    const main = $('[data-main]');
    const modal = $('[data-modal]');

    function toast(text, tone = '') {
      const note = document.createElement('div');
      note.className = `idle-toast ${tone}`;
      note.textContent = text;
      $('[data-toasts]').append(note);
      setTimeout(() => note.remove(), 3500);
    }

    /* ---------- сервер ---------- */

    function accept(result) {
      if (result.state) {
        base = result.state;
        offset = result.now - Date.now();
      }
      if (result.factors) factors = result.factors;
      if (typeof result.balance === 'number') balance = result.balance;
    }

    async function call(method, path, body) {
      let result = await shell.backend.call(method, path, body);
      if (result.error === 'busy') result = await shell.backend.call(method, path, body); // параллельный запрос — ещё раз
      if (!result.error) accept(result);
      return result;
    }

    async function act(path, body) {
      if (busy) return null;
      busy = true;
      quiet = ['stop', 'start', 'fight'].includes(path);
      const result = await call('POST', `/api/idle/${path}`, body);
      busy = false;
      if (result.error) toast(errorOf(result.error), 'bad');
      shape = '';
      navShape = '';
      paint();
      quiet = false;
      return result.error ? null : result;
    }

    /* ---------- экраны ---------- */

    function navHtml(state) {
      const skills = IDLE_SKILLS.map((skill, index) => {
        const level = idleSkillLevel(state, skill.id);
        const xp = state.xp[skill.id] ?? 0;
        const from = idleXpFor(level);
        const to = idleXpFor(level + 1);
        const part = to > from ? Math.min(1, (xp - from) / (to - from)) : 1;
        const working = state.act && IDLE_ACTIONS.find((a) => a.id === state.act.id)?.skill === skill.id;
        return `<button type="button" class="idle-tab${view === skill.id ? ' on' : ''}${working ? ' busy' : ''}" data-view="${skill.id}" title="${index + 1}">
          ${img(`skill-${skill.id}`)}<span class="idle-tab-name">${esc(skill.name)}</span><span class="idle-tab-lvl">${level}</span>
          <span class="idle-bar"><i data-navbar="${skill.id}" style="width:${(part * 100).toFixed(1)}%"></i></span></button>`;
      });
      const fighting = Boolean(state.fight);
      const extra = [
        ['combat', 'skill-combat', 'Бой', `<span class="idle-tab-lvl">${combatLevel(state)}</span>`],
        ['gear', 'skill-gear', 'Снаряжение', ''],
        ['store', 'skill-store', 'Склад', `<span class="idle-tab-lvl">${Object.keys(state.items).length}/${idleBankSize(state)}</span>`],
        ['shop', 'skill-shop', 'Снабжение', ''],
        ['help', 'skill-help', 'Справка', '']
      ].map(([id, icon, name, tail]) => {
        const key = VIEW_KEYS[VIEWS.indexOf(id)];
        return `<button type="button" class="idle-tab idle-tab-extra${view === id ? ' on' : ''}${id === 'combat' && fighting ? ' busy' : ''}" data-view="${id}"${key ? ` title="${key}"` : ''}>${img(icon)}<span class="idle-tab-name">${name}</span>${tail}</button>`;
      });
      return `${skills.join('')}<hr>${extra.slice(0, 2).join('')}<hr>${extra.slice(2).join('')}`;
    }

    function needsHtml(state, list, times = 1) {
      return Object.entries(list)
        .map(([id, n]) => {
          const have = state.items[id] ?? 0;
          return `<span class="idle-need${have >= n * times ? '' : ' short'}" title="${esc(IDLE_ITEMS[id].name)}">${img(id)}<b>${qty(n * times)}</b><small data-have="${id}">/${qty(have)}</small></span>`;
        })
        .join('');
    }

    function skillHtml(state, skill) {
      const level = idleSkillLevel(state, skill.id);
      const xp = state.xp[skill.id] ?? 0;
      const ups = IDLE_UPGRADES.filter((up) => up.skill === skill.id && state.up.includes(up.id));
      const factor = factors[skill.id] ?? 1;
      const trend = factor > 1.02 ? 'good' : factor < 0.98 ? 'bad' : '';
      const cards = IDLE_ACTIONS.filter((action) => action.skill === skill.id).map((action) => {
        const locked = level < action.level;
        const product = firstOut(action);
        const mastery = idleMasteryOf(state.mastery[action.id]);
        const outValue = Object.entries(action.out).reduce((sum, [id, n]) => sum + idleItemPrice(id, factors) * n, 0);
        return `<button type="button" class="idle-card${locked ? ' locked' : ''}" data-action="${action.id}">
          <span class="idle-card-img">${img(product, 'big')}</span>
          <span class="idle-card-body">
            <span class="idle-card-name">${esc(action.name)}</span>
            ${
              locked
                ? `<span class="idle-lock">нужен уровень ${action.level}</span>`
                : `<span class="idle-card-meta">${seconds(idleActionTime(state, action))} · ${action.xp} опыта · ≈ ${price(outValue)} КЕ</span>
                   <span class="idle-mastery" title="Мастерство: каждый уровень — на 1% быстрее">★ ${mastery}/10<span class="idle-bar"><i data-mastery="${action.id}"></i></span></span>
                   <span class="idle-card-io">${Object.keys(action.in).length ? `${needsHtml(state, action.in)}<span class="idle-arrow">→</span>` : ''}${Object.entries(action.out)
                     .map(([id, n]) => `<span class="idle-need out" title="${esc(IDLE_ITEMS[id].name)}">${img(id)}<b>${n}</b></span>`)
                     .join('')}</span>`
            }
            <span class="idle-card-state" data-state="${action.id}"></span>
          </span>
          <span class="idle-progress"><i data-progress="${action.id}"></i></span>
        </button>`;
      });
      return `<section class="idle-head">
          ${img(`skill-${skill.id}`, 'huge')}
          <div class="idle-head-text">
            <h2>${esc(skill.name)} <span class="idle-lvl">ур. ${level}</span></h2>
            <p class="idle-dim">${esc(skill.desc)}</p>
            <div class="idle-xp"><span class="idle-bar wide"><i data-xpbar style="width:0"></i></span><small data-xptext>${qty(xp)} опыта</small></div>
            <p class="idle-small">Цены отдела следуют за <b>${esc(skill.market)}</b> на бирже: <b class="${trend}">×${factor.toFixed(2).replace('.', ',')}</b>${
              ups.length ? ` · снабжение: ${ups.map((up) => esc(up.name)).join(', ')}` : ''
            }</p>
          </div>
        </section>
        <div class="idle-grid">${cards.join('')}</div>`;
    }

    function storeHtml(state) {
      const groups = IDLE_SKILLS.map((skill) => {
        const ids = Object.keys(IDLE_ITEMS).filter((id) => IDLE_ITEMS[id].skill === skill.id && state.items[id]);
        if (!ids.length) return '';
        const tiles = ids.map(
          (id) => `<button type="button" class="idle-item${selected === id ? ' on' : ''}" data-item="${id}" title="${esc(IDLE_ITEMS[id].name)}">
            ${img(id, 'big')}<b data-count="${id}">${qty(state.items[id])}</b><small>${price(idleItemPrice(id, factors))} КЕ</small></button>`
        );
        return `<h3>${img(`skill-${skill.id}`)} ${esc(skill.name)}</h3><div class="idle-items">${tiles.join('')}</div>`;
      });
      const worth = Object.entries(state.items).reduce((sum, [id, n]) => sum + idleItemPrice(id, factors) * n, 0);
      const body = groups.join('') || '<p class="idle-dim idle-pad">Склад пуст. Начните смену в любом отделе — продукция появится здесь.</p>';
      return `<section class="idle-head flat"><div class="idle-head-text"><h2>Склад</h2>
          <p class="idle-dim">Нажмите на товар, чтобы продать или надеть его. Всё вместе стоит <b data-worth>${price(worth)}</b> КЕ, заработано за смены: <b>${qty(state.earned)}</b> КЕ.
          Занято мест: <b class="${Object.keys(state.items).length >= idleBankSize(state) ? 'bad' : ''}">${Object.keys(state.items).length} из ${idleBankSize(state)}</b>.</p></div></section>
        <div class="idle-store">${body}</div>
        <div class="idle-sell" data-sell></div>`;
    }

    function sellHtml(state) {
      if (!selected || !state.items[selected]) return '';
      const have = state.items[selected];
      const each = idleItemPrice(selected, factors);
      const button = (n, label) =>
        n >= 1 && n <= have ? `<button type="button" class="idle-btn" data-sell-qty="${n}">${label}<small>${price(each * n)} КЕ</small></button>` : '';
      const item = IDLE_ITEMS[selected];
      const why = item.slot ? idleCannotEquip(state, selected) : 'slot';
      const wear = item.slot
        ? `<button type="button" class="idle-btn" data-equip="${selected}" ${why ? 'disabled' : ''} title="${why === 'level' ? 'не хватает уровня' : ''}">${item.slot === 'food' ? 'В слот еды' : item.slot === 'ammo' ? 'Зарядить' : 'Надеть'}<small>${esc(itemStats(item))}</small></button>`
        : '';
      return `${img(selected, 'big')}<div><b>${esc(item.name)}</b><br><span class="idle-dim">на складе ${qty(have)} · ${price(each)} КЕ за штуку</span></div>
        <div class="idle-sell-buttons">${wear}${button(1, '×1')}${button(10, '×10')}${button(100, '×100')}${have > 1 ? `<button type="button" class="idle-btn hot" data-sell-qty="all">Всё<small>${price(each * have)} КЕ</small></button>` : ''}</div>`;
    }

    function shopHtml(state) {
      const card = (up) => {
        const why = idleCannotBuy(state, up);
        const skill = up.skill ? IDLE_SKILL[up.skill] : null;
        const effect = up.give
          ? `на склад: ${Object.entries(up.give).map(([id, n]) => `${esc(IDLE_ITEMS[id].name)} ×${n}`).join(', ')}`
          : up.desc
            ? esc(up.desc)
            : `−${Math.round((1 - up.speed) * 100)}% ко времени: ${esc(skill.name)}`;
        const need = up.skill ? `<span class="${idleSkillLevel(state, up.skill) >= up.level ? '' : 'short'}">ур. ${up.level} (${esc(skill.name)})</span>` : '';
        const owned = why === 'owned';
        const poor = balance !== null && balance < up.cost;
        return `<div class="idle-up${owned ? ' owned' : ''}">
          ${img(up.give ? Object.keys(up.give)[0] : `up-${up.id}`, 'big')}
          <div class="idle-up-body"><b>${esc(up.name)}</b><span class="idle-small">${effect}</span>
            <span class="idle-card-io">${need}${needsHtml(state, up.items)}<span class="idle-need${poor ? ' short' : ''}"><b>${qty(up.cost)}</b>&nbsp;КЕ</span></span></div>
          <button type="button" class="idle-btn${owned ? '' : ' hot'}" data-buy="${up.id}" ${owned || why || poor ? 'disabled' : ''}>${owned ? 'Куплено' : 'Купить'}</button>
        </div>`;
      };
      const groups = [
        ['Отделы', IDLE_UPGRADES.filter((up) => up.skill)],
        ['Станция', IDLE_UPGRADES.filter((up) => !up.skill && !up.combat && !up.give)],
        ['Бой', IDLE_UPGRADES.filter((up) => up.combat)],
        ['Расходники (можно покупать снова)', IDLE_UPGRADES.filter((up) => up.give)]
      ];
      const cards = groups.map(([title, list]) => `<h3>${title}</h3><div class="idle-ups">${list.map(card).join('')}</div>`);
      return `<section class="idle-head flat"><div class="idle-head-text"><h2>Снабжение</h2>
        <p class="idle-dim">Инструменты и машины для отделов. Платите КЕ с общего баланса и материалами со склада. Сейчас смена идёт без вас до ${idleOfflineCap(state) / 3600000} ч.</p></div></section>
        <div class="idle-store">${cards.join('')}</div>`;
    }

    // слои одетого бойца снизу вверх, как их рисует игра: тело, форма, обувь, перчатки, броня, очки, шея, голова, оружие
    const DOLL = ['feet', 'hands', 'body', 'eyes', 'neck', 'head', 'weapon'];

    /** Боец в надетом снаряжении: спрайты «надето» и «в руке» поверх тела рипсоида. */
    function dollHtml(state, cls = 'huge') {
      const layer = (id) => `<img src="${sprites}worn/${id}.png" alt="" draggable="false">`;
      const worn = DOLL.map((slot) => state.eq[slot]?.id).filter(Boolean);
      return `<span class="idle-doll ${cls}" title="${worn.length ? esc(worn.map((id) => IDLE_ITEMS[id].name).join(', ')) : 'без снаряжения'}">${['base', 'uniform', ...worn].map(layer).join('')}</span>`;
    }

    /** Короткая сводка прибавок вещи: «урон 14 · 2,4 с · меткость +12». */
    function itemStats(item) {
      const out = [];
      if (item.dmg) out.push(`урон ${item.dmg}`, seconds(item.speed));
      if (item.acc) out.push(`меткость +${item.acc}`);
      if (item.eva) out.push(`уклонение +${item.eva}`);
      if (item.armor) out.push(`броня +${item.armor}`);
      if (item.hp) out.push(`здоровье +${item.hp}`);
      if (item.heal) out.push(`лечит ${item.heal}`);
      if (item.ammo) out.push(item.ammo === 'energy' ? 'без патронов' : `патроны: ${esc(IDLE_ITEMS[`ammo_${item.ammo}`].name)}`);
      if (item.pet?.skill) out.push(`${SKILL_NAME(item.pet.skill)} −5% времени`);
      if (item.pet?.dmg) out.push(`урон +${Math.round(item.pet.dmg * 100)}%`);
      if (item.pet?.armor) out.push(`броня +${item.pet.armor}`);
      return out.join(' · ');
    }

    const reqText = (item) =>
      Object.entries(item.req ?? {})
        .map(([skill, level]) => `${SKILL_NAME(skill)} ${level}`)
        .join(', ');

    /** Отрисовать подблок, только если его разметка поменялась (кнопки под курсором не пересоздаются зря). */
    function patch(el, html) {
      if (!el || parts.get(el) === html) return;
      parts.set(el, html);
      el.innerHTML = html;
    }

    function fightHtml(state, stats) {
      const fight = state.fight;
      const focus = FOCUS.map(
        ([id, name]) => `<button type="button" class="idle-chip${state.focus === id ? ' on' : ''}" data-focus="${id}">${img(`skill-${id === 'power' && stats.ranged ? 'ranged' : id}`)}${name}</button>`
      ).join('');
      const food = state.eq.food;
      const ammo = state.eq.ammo;
      const ammoLine = stats.ranged
        ? stats.ammo === 'energy'
          ? '<span class="idle-dim">энергооружие: патроны не нужны</span>'
          : ammo && IDLE_ITEMS[ammo.id].kind === stats.ammo
            ? `${img(ammo.id)}<span>${esc(IDLE_ITEMS[ammo.id].name)}: <b data-ammo></b></span>`
            : `<span class="bad">нет патронов: ${esc(IDLE_ITEMS[`ammo_${stats.ammo}`].name)}</span>`
        : '';
      const supplies = `<div class="idle-supplies">
          ${food ? `${img(food.id)}<span>${esc(IDLE_ITEMS[food.id].name)}: <b data-food></b> · лечит ${IDLE_ITEMS[food.id].heal}</span>` : '<span class="idle-dim">слот еды пуст — положите аптечки или еду со склада</span>'}
          <button type="button" class="idle-btn" data-eat ${food ? '' : 'disabled'}>Съесть</button>
          ${ammoLine}
          ${state.up.includes('autoeat') ? '<span class="idle-small good">Автодоктор включён</span>' : ''}
        </div>`;
      if (!fight) {
        const last = state.lastDeath;
        return `<div class="idle-fight idle">
            <div class="idle-fighter">${dollHtml(state)}<div><b>Боец АнКо</b>
              <div class="idle-hp"><span class="idle-bar hp"><i data-php></i></span><small data-phptext></small></div>
              <span class="idle-small idle-dim">вне боя здоровье восстанавливается</span></div></div>
            <p class="idle-dim">Выберите зону ниже, чтобы начать бой.${last ? ` Последняя гибель: ${last.enemy ? esc(IDLE_ENEMIES[last.enemy].name) : 'враг'}${last.item ? `, потеряно: ${esc(IDLE_ITEMS[last.item].name)}` : ''}.` : ''}</p>
          </div>
          <div class="idle-focus"><span class="idle-small">Фокус опыта:</span>${focus}</div>${supplies}`;
      }
      const place = fight.boss ? IDLE_ENEMIES[fight.boss].name : IDLE_ZONES.find((zone) => zone.id === fight.zone).name;
      const enemy = fight.enemy ? IDLE_ENEMIES[fight.enemy] : null;
      return `<div class="idle-fight">
          <div class="idle-fighter">${dollHtml(state)}<div><b>Боец АнКо</b> <span class="idle-small idle-dim">${esc(stats.weapon.name)}</span>
            <div class="idle-hp"><span class="idle-bar hp"><i data-php></i></span><small data-phptext></small></div>
            <div class="idle-hp"><span class="idle-bar atk"><i data-patk></i></span><small>удар до ${stats.maxHit}${enemy ? ` · попадание ${Math.round(idleHitChance(stats.acc, enemy.eva) * 100)}%` : ''}</small></div></div></div>
          <div class="idle-vs"><b>VS</b><span class="idle-small idle-dim">${esc(place)}</span><button type="button" class="idle-btn" data-flee>Отступить</button></div>
          <div class="idle-fighter enemy">${
            enemy
              ? `${img(`mob-${fight.enemy}`, 'huge')}<div><b>${esc(enemy.name)}</b>${enemy.boss ? ' <span class="idle-tag bad">босс</span>' : ''}
            <div class="idle-hp"><span class="idle-bar hp"><i data-ehp></i></span><small data-ehptext></small></div>
            <div class="idle-hp"><span class="idle-bar atk"><i data-eatk></i></span><small>удар до ${idleArmorCut(enemy.hit, stats.armor)} · по вам ${Math.round(idleHitChance(enemy.acc, stats.eva) * 100)}%</small></div></div>`
              : '<div class="idle-dim idle-pad">ищем следующего врага…</div>'
          }</div>
        </div>
        <div class="idle-focus"><span class="idle-small">Фокус опыта:</span>${focus}</div>${supplies}`;
    }

    function lootHtml(state) {
      const ids = Object.keys(state.loot);
      const size = idleLootSize(state);
      return `<h3>Мешок добычи <span class="idle-small idle-dim">${ids.length}/${size} видов${ids.length >= size ? ' — <span class="bad">полон, новое теряется</span>' : ''}</span>
          ${ids.length ? '<button type="button" class="idle-btn hot" data-loot>Забрать всё</button>' : ''}</h3>
        <div class="idle-items">${
          ids.length
            ? ids.map((id) => `<span class="idle-item" title="${esc(IDLE_ITEMS[id].name)}">${img(id, 'big')}<b data-lootn="${id}"></b></span>`).join('')
            : '<span class="idle-dim">пусто</span>'
        }</div>`;
    }

    function zonesHtml(state, stats) {
      const level = combatLevel(state);
      const enemyRow = (id) => {
        const enemy = IDLE_ENEMIES[id];
        return `<span class="idle-enemy" title="${esc(enemy.name)}: здоровье ${enemy.hp}, броня ${enemy.armor}">${img(`mob-${id}`, 'big')}<span><b>${esc(enemy.name)}</b>
          <small>ОЗ ${enemy.hp} · вы попадаете ${Math.round(idleHitChance(stats.acc, enemy.eva) * 100)}% · он ${Math.round(idleHitChance(enemy.acc, stats.eva) * 100)}% до ${idleArmorCut(enemy.hit, stats.armor)}
          · убито <span data-kills="${id}"></span></small></span></span>`;
      };
      const zones = IDLE_ZONES.map((zone) => {
        const here = state.fight?.zone === zone.id;
        return `<div class="idle-zone${here ? ' on' : ''}">
          <div class="idle-zone-head"><b>${esc(zone.name)}</b><span class="idle-small ${level >= zone.level ? '' : 'short'}">рекомендуемый боевой уровень ${zone.level}</span>
            <button type="button" class="idle-btn${here ? '' : ' hot'}" data-fight="${zone.id}" ${here ? 'disabled' : ''}>${here ? 'Идёт бой' : 'В бой'}</button></div>
          <p class="idle-small idle-dim">${esc(zone.desc)}</p>
          <div class="idle-enemies">${zone.enemies.map(enemyRow).join('')}</div></div>`;
      });
      const bosses = IDLE_BOSSES.map((boss) => {
        const enemy = IDLE_ENEMIES[boss.id];
        const here = state.fight?.boss === boss.id;
        const keys = Object.entries(boss.key);
        const enough = keys.every(([id, n]) => (state.items[id] ?? 0) >= n);
        return `<div class="idle-zone boss${here ? ' on' : ''}">
          ${img(`mob-${boss.id}`, 'huge')}
          <div class="idle-zone-body"><div class="idle-zone-head"><b>${esc(enemy.name)}</b><span class="idle-small ${level >= boss.level ? '' : 'short'}">рекомендуемый уровень ${boss.level}</span></div>
            <span class="idle-small">ОЗ ${qty(enemy.hp)} · броня ${enemy.armor} · удар до ${idleArmorCut(enemy.hit, stats.armor)} · вы попадаете ${Math.round(idleHitChance(stats.acc, enemy.eva) * 100)}% · побед <span data-kills="${boss.id}"></span></span>
            <span class="idle-card-io">вход: ${needsHtml(state, boss.key)} · трофеи: ${enemy.drops.map(([id]) => img(id)).join('')}</span></div>
          <button type="button" class="idle-btn${here ? '' : ' hot'}" data-fight="${boss.id}" ${here || !enough ? 'disabled' : ''}>${here ? 'Идёт бой' : 'Вызвать'}</button></div>`;
      });
      return `<h3>Зоны</h3><div class="idle-zones">${zones.join('')}</div><h3>Боссы</h3><div class="idle-zones">${bosses.join('')}</div>`;
    }

    function combatHtml(state) {
      const skills = IDLE_COMBAT.map(
        (skill) => `<span class="idle-cskill" title="${esc(skill.desc)}">${img(`skill-${skill.id}`)}<span>${esc(skill.name)} <b>${idleSkillLevel(state, skill.id)}</b>
          <span class="idle-bar"><i data-cxp="${skill.id}"></i></span></span></span>`
      ).join('');
      return `<section class="idle-head">
          ${img('skill-combat', 'huge')}
          <div class="idle-head-text"><h2>Бой <span class="idle-lvl">боевой ур. ${combatLevel(state)}</span></h2>
            <p class="idle-dim">Тоннели и цеха станции кишат тварями и сбойными ботами. Боец дерётся сам, даже когда консоль закрыта.</p>
            <div class="idle-cskills">${skills}</div></div>
        </section>
        <div data-part="fight"></div>
        <div class="idle-store" data-part="loot"></div>
        <div class="idle-store" data-part="zones"></div>`;
    }

    function gearHtml(state) {
      const stats = idleStats(state);
      const slots = IDLE_SLOTS.map((slot) => {
        const piece = state.eq[slot.id];
        const item = piece ? IDLE_ITEMS[piece.id] : null;
        return `<button type="button" class="idle-slot${item ? ' full' : ''}" data-unequip="${slot.id}" ${item ? '' : 'disabled'} title="${item ? `${esc(item.name)} — снять` : esc(slot.name)}">
          ${item ? img(piece.id, 'big') : '<span class="idle-slot-empty"></span>'}<small>${esc(slot.name)}</small>${item && slot.stack ? `<b>${qty(piece.n)}</b>` : ''}</button>`;
      }).join('');
      const line = (name, value) => `<li><span>${name}</span><b>${value}</b></li>`;
      const statList = [
        line('Оружие', `${esc(stats.weapon.name)}${stats.ranged ? ' (стрелковое)' : ''}`),
        line('Удар', `до ${stats.maxHit} раз в ${seconds(stats.speed)}`),
        line('Меткость', stats.acc),
        line('Уклонение', stats.eva),
        line('Броня', `${stats.armor} (урон −${Math.round((1 - 60 / (60 + stats.armor)) * 100)}%)`),
        line('Здоровье', '<span data-phptext></span>')
      ].join('');
      const skills = IDLE_COMBAT.map((skill) => line(`${img(`skill-${skill.id}`)} ${esc(skill.name)}`, `ур. ${idleSkillLevel(state, skill.id)} · ${qty(state.xp[skill.id] ?? 0)} оп.`)).join('');
      const wearable = Object.keys(state.items).filter((id) => IDLE_ITEMS[id].slot);
      const list = wearable.length
        ? wearable
            .map((id) => {
              const item = IDLE_ITEMS[id];
              const why = idleCannotEquip(state, id);
              const slotName = IDLE_SLOTS.find((slot) => slot.id === item.slot).name;
              return `<div class="idle-wear${why ? ' locked' : ''}">${img(id, 'big')}<div><b>${esc(item.name)}</b> <span class="idle-small idle-dim">${esc(slotName)} · ×${qty(state.items[id])}</span>
                <span class="idle-small">${itemStats(item)}</span>${item.req ? `<span class="idle-small ${why === 'level' ? 'short' : 'idle-dim'}">нужно: ${esc(reqText(item))}</span>` : ''}</div>
                <button type="button" class="idle-btn" data-equip="${id}" ${why ? 'disabled' : ''}>Надеть</button></div>`;
            })
            .join('')
        : '<p class="idle-dim">На складе нечего надеть. Оружие, броню и аптечки делает Оружейная, их же можно купить в «Снабжении» или выбить из врагов.</p>';
      return `<section class="idle-head flat"><div class="idle-head-text"><h2>Снаряжение</h2>
          <p class="idle-dim">Нажмите на слот, чтобы снять вещь на склад. При гибели пропадает одна случайная надетая вещь.</p></div></section>
        <div class="idle-gear">
          <div class="idle-paperdoll">${dollHtml(state, 'giant')}<div class="idle-slots">${slots}</div></div>
          <ul class="idle-report idle-stats">${statList}${skills}</ul>
        </div>
        <h3>Со склада</h3><div class="idle-wears">${list}</div>`;
    }

    function helpHtml() {
      return `<section class="idle-head flat"><div class="idle-head-text"><h2>Справка</h2></div></section>
        <div class="idle-help">
          <p>Вы — смена станции АнКо. Выберите отдел слева и нажмите на работу: она будет повторяться сама, даже когда консоль закрыта
          (до ${idleOfflineCap(base) / 3600000} ч, больше — с «Снабжением»). Нажмите ещё раз — остановить. Одновременно идёт одна работа.</p>
          <p><b>Цепочки.</b> Шахта добывает породу, казми, ардон и кристаллы → Плавильня делает листы казми и слитки ардона →
          Фабрикатор собирает платы и энергоядра → Майнинг превращает их в ЕндКоины, крипто-ключи и карты Anrox InterCorp Bank.
          Оранжерея растит ардоновую флору → Пищеблок делает воду, пайки, энергетики и ардоновое вино. Чем дальше по цепочке, тем дороже товар.</p>
          <p><b>Деньги.</b> Всё со склада продаётся за крипто-енды (КЕ) — тот же баланс, что у биржи и казино. Цены отделов идут за курсом их
          компаний на бирже: руда — за Star Minerals, металлы — за Star Ardon, флора и еда — за Subea, платы — за Galax Automatics, оружие — за Galax Weapons, ЕндКоины — за EndiCoin.</p>
          <p><b>Оружейная</b> делает оружие, броню, патроны, аптечки и ключ-карты из металла, плат и еды.</p>
          <p><b>Бой.</b> Наденьте снаряжение (экран «Снаряжение» или кнопка «Надеть» на складе), положите еду или аптечки в слот еды и выберите зону.
          Боец дерётся сам, в том числе без вас. Опыт идёт в навык из «фокуса»: меткость (чаще попадать), сила или стрельба (сильнее бить — зависит от оружия)
          и защита (реже получать удар, больше здоровья). Огнестрелу нужны патроны своего калибра в слоте патронов, тепловой пушке — нет.
          Добыча копится в мешке у зоны — заберите её на склад, пока мешок не переполнился. «Автодоктор» из «Снабжения» сам лечит бойца из слота еды.
          Если боец погибнет, бой остановится и пропадёт одна случайная надетая вещь (компаньон не пропадает). Боссы требуют ключ-карт и дерутся до одной победы.</p>
          <p><b>Мастерство.</b> Каждая работа копит своё мастерство (★ до 10): каждый уровень — на 1% быстрее. Иногда работа приносит ЕндКоин, редкий
          кристалл или даже компаньона отдела — его можно надеть в слот компаньона, и отдел станет работать на 5% быстрее.</p>
          <p><b>Склад</b> вмещает ограниченное число разных товаров — шкафы из «Снабжения» добавляют места.</p>
          <p><b>Клавиши.</b> 1–${IDLE_SKILLS.length} — отделы, ${VIEW_KEYS[VIEWS.indexOf('combat')]} — бой, ${VIEW_KEYS[VIEWS.indexOf('gear')]} — снаряжение, ${VIEW_KEYS[VIEWS.indexOf('store')]} — склад, Esc — выйти в консоль.</p>
          <p class="idle-dim">Спрайты фракции АнКо из сборки StarHorizon (Space Station 14), автор — Xigovir. Лицензия CLA StarHorizon:
          использовать их вне сайта фракции нельзя. <a href="${sprites}CREDITS.md" target="_blank" rel="noopener">Подробнее</a>.</p>
        </div>`;
    }

    /* ---------- отрисовка ---------- */

    function shapeOf(state) {
      const lv = [...IDLE_SKILLS, ...IDLE_COMBAT].map((skill) => idleSkillLevel(state, skill.id)).join(',');
      const items = view === 'store' || view === 'shop' || view === 'gear' ? Object.keys(state.items).sort().join(',') : '';
      const eq = view === 'gear' ? JSON.stringify(state.eq) : '';
      const mastery = IDLE_SKILL[view]
        ? IDLE_ACTIONS.filter((action) => action.skill === view)
            .map((action) => idleMasteryOf(state.mastery[action.id]))
            .join(',')
        : '';
      return [view, lv, state.up.join(','), items, eq, mastery, selected ?? '', JSON.stringify(factors), view === 'shop' ? balance : ''].join('|');
    }

    /** Подблоки экрана боя: перерисовываются по отдельности, когда меняется их разметка. */
    function paintCombat(state) {
      const stats = idleStats(state);
      patch(main.querySelector('[data-part="fight"]'), fightHtml(state, stats));
      patch(main.querySelector('[data-part="loot"]'), lootHtml(state));
      patch(main.querySelector('[data-part="zones"]'), zonesHtml(state, stats));
    }

    function paint() {
      if (closed || !base) return;
      const state = current();

      // новые уровни — поздравление
      for (const skill of [...IDLE_SKILLS, ...IDLE_COMBAT]) {
        const level = idleSkillLevel(state, skill.id);
        if (levels[skill.id] && level > levels[skill.id]) toast(`${skill.name}: уровень ${level}!`, 'good');
        levels[skill.id] = level;
      }
      const fightNow = state.fight ? (state.fight.boss ?? state.fight.zone) : '';
      const died = deaths !== null && state.deaths > deaths;
      if (lastFight && !fightNow && !died && !quiet) toast(IDLE_BOSSES.some((boss) => boss.id === lastFight) ? STOPPED.boss : STOPPED.ammo, IDLE_BOSSES.some((boss) => boss.id === lastFight) ? 'good' : 'bad');
      lastFight = fightNow;
      if (died && state.lastDeath) showDeath(state.lastDeath);
      deaths = state.deaths;

      $('[data-balance]').textContent = balance === null ? '…' : fmt(balance);
      const navNext = `${view}|${IDLE_SKILLS.map((skill) => idleSkillLevel(state, skill.id)).join(',')}|${combatLevel(state)}|${state.act?.id ?? ''}|${state.fight ? 1 : 0}|${Object.keys(state.items).length}|${idleBankSize(state)}`;
      if (navNext !== navShape) {
        navShape = navNext;
        nav.innerHTML = navHtml(state);
      }

      const next = shapeOf(state);
      if (next !== shape) {
        shape = next;
        const skill = IDLE_SKILL[view];
        const screens = { combat: combatHtml, gear: gearHtml, store: storeHtml, shop: shopHtml, help: helpHtml };
        main.innerHTML = skill ? skillHtml(state, skill) : screens[view](state);
      }
      if (view === 'combat') paintCombat(state);
      update(state);
    }

    /** Меняет только числа и полоски, без перестройки экрана. */
    function update(state = current()) {
      const now = serverNow();
      const action = state.act ? IDLE_ACTIONS.find((a) => a.id === state.act.id) : null;
      const time = action ? idleActionTime(state, action) : 0;
      const part = action ? Math.min(1, (now - state.act.since) / time) : 0;

      const status = $('[data-now]');
      const fight = state.fight;
      const stats = idleStats(state);
      const statusNext = fight ? `fight|${fight.zone ?? fight.boss}|${fight.enemy ?? ''}` : (action?.id ?? '');
      if (statusShape !== statusNext) {
        statusShape = statusNext;
        const place = fight ? (fight.boss ? IDLE_ENEMIES[fight.boss].name : IDLE_ZONES.find((zone) => zone.id === fight.zone).name) : '';
        status.innerHTML = fight
          ? `${img(fight.enemy ? `mob-${fight.enemy}` : 'skill-combat')}<span>Бой: <b>${esc(place)}</b>${fight.enemy ? ` — ${esc(IDLE_ENEMIES[fight.enemy].name)}` : ''}</span><span class="idle-bar hp"><i data-nowbar></i></span>`
          : action
            ? `${img(firstOut(action))}<span>${esc(IDLE_SKILL[action.skill].verb)}: <b>${esc(action.name)}</b></span><span class="idle-bar"><i data-nowbar></i></span>`
            : '<span class="idle-dim">смена стоит — выберите работу или бой</span>';
      }
      const nowBar = status.querySelector('[data-nowbar]');
      if (nowBar) nowBar.style.width = fight ? pct(state.hp / stats.maxHp) : pct(part);

      // бой: полоски здоровья и ударов, счётчики
      main.querySelectorAll('[data-php]').forEach((bar) => {
        bar.style.width = pct(state.hp / stats.maxHp);
        bar.parentElement.classList.toggle('low', state.hp <= stats.maxHp / 3);
      });
      main.querySelectorAll('[data-phptext]').forEach((label) => {
        label.textContent = `${qty(state.hp)} / ${qty(stats.maxHp)}`;
      });
      const enemy = fight?.enemy ? IDLE_ENEMIES[fight.enemy] : null;
      const ehp = main.querySelector('[data-ehp]');
      if (ehp && enemy) ehp.style.width = pct(fight.ehp / enemy.hp);
      const ehpText = main.querySelector('[data-ehptext]');
      if (ehpText && enemy) ehpText.textContent = `${qty(fight.ehp)} / ${qty(enemy.hp)}`;
      const patk = main.querySelector('[data-patk]');
      if (patk && enemy) patk.style.width = pct(1 - (fight.pNext - now) / stats.speed);
      const eatk = main.querySelector('[data-eatk]');
      if (eatk && enemy) eatk.style.width = pct(1 - (fight.eNext - now) / enemy.speed);
      const food = main.querySelector('[data-food]');
      if (food) food.textContent = qty(state.eq.food?.n ?? 0);
      const ammo = main.querySelector('[data-ammo]');
      if (ammo) ammo.textContent = qty(state.eq.ammo?.n ?? 0);
      main.querySelectorAll('[data-lootn]').forEach((label) => {
        label.textContent = qty(state.loot[label.dataset.lootn] ?? 0);
      });
      main.querySelectorAll('[data-kills]').forEach((label) => {
        label.textContent = qty(state.kills[label.dataset.kills] ?? 0);
      });
      main.querySelectorAll('[data-cxp]').forEach((bar) => {
        const id = bar.dataset.cxp;
        const level = idleSkillLevel(state, id);
        const from = idleXpFor(level);
        const to = idleXpFor(level + 1);
        bar.style.width = to > from ? pct(((state.xp[id] ?? 0) - from) / (to - from)) : '100%';
      });
      main.querySelectorAll('[data-mastery]').forEach((bar) => {
        const count = state.mastery[bar.dataset.mastery] ?? 0;
        const level = idleMasteryOf(count);
        const next = idleMasteryNext(level);
        const from = level ? level ** 2 * 25 : 0;
        bar.style.width = next ? pct((count - from) / (next - from)) : '100%';
      });
      nav.querySelectorAll('[data-navbar]').forEach((bar) => {
        const id = bar.dataset.navbar;
        const level = idleSkillLevel(state, id);
        const from = idleXpFor(level);
        const to = idleXpFor(level + 1);
        bar.style.width = `${to > from ? Math.min(100, (((state.xp[id] ?? 0) - from) / (to - from)) * 100).toFixed(1) : 100}%`;
      });

      main.querySelectorAll('[data-progress]').forEach((bar) => {
        bar.style.width = bar.dataset.progress === action?.id ? `${(part * 100).toFixed(1)}%` : '0';
      });
      main.querySelectorAll('[data-state]').forEach((label) => {
        const id = label.dataset.state;
        const card = label.closest('.idle-card');
        const mine = IDLE_ACTIONS.find((a) => a.id === id);
        const on = action?.id === id;
        card.classList.toggle('on', on);
        if (card.classList.contains('locked')) return;
        const can = idleAffordable(state, mine);
        card.classList.toggle('short', can < 1 && !on);
        label.textContent = on ? `▶ идёт · ещё ${seconds(Math.max(0, time - (now - state.act.since)))}${can !== Infinity ? ` · хватит на ${qty(can)}` : ''}` : can < 1 ? 'нет материалов' : '';
      });
      main.querySelectorAll('[data-have]').forEach((label) => {
        label.textContent = `/${qty(state.items[label.dataset.have] ?? 0)}`;
      });
      main.querySelectorAll('[data-count]').forEach((label) => {
        label.textContent = qty(state.items[label.dataset.count] ?? 0);
      });
      const worth = main.querySelector('[data-worth]');
      if (worth) worth.textContent = price(Object.entries(state.items).reduce((sum, [id, n]) => sum + idleItemPrice(id, factors) * n, 0));
      const sellBox = main.querySelector('[data-sell]');
      if (sellBox) {
        const html = sellHtml(state);
        if (sellBox.dataset.html !== html) {
          sellBox.dataset.html = html;
          sellBox.innerHTML = html;
          sellBox.hidden = !html;
        }
      }
      const skill = IDLE_SKILL[view];
      if (skill) {
        const level = idleSkillLevel(state, skill.id);
        const xp = state.xp[skill.id] ?? 0;
        const from = idleXpFor(level);
        const to = idleXpFor(level + 1);
        const bar = main.querySelector('[data-xpbar]');
        if (bar) bar.style.width = `${to > from ? Math.min(100, ((xp - from) / (to - from)) * 100).toFixed(1) : 100}%`;
        const text = main.querySelector('[data-xptext]');
        if (text) text.textContent = to > from ? `${qty(xp)} / ${qty(to)} опыта` : `${qty(xp)} опыта · максимум`;
      }
    }

    /* ---------- отчёт «пока вас не было» ---------- */

    function showReport(report) {
      const lines = Object.entries(report.items)
        .filter(([, n]) => n)
        .map(([id, n]) => `<li>${img(id)}<span>${esc(IDLE_ITEMS[id].name)}</span><b class="${n > 0 ? 'good' : 'bad'}">${n > 0 ? '+' : '−'}${qty(Math.abs(n))}</b></li>`);
      const xp = Object.entries(report.xp).map(([id, n]) => `<li>${img(`skill-${id}`)}<span>${esc(SKILL_NAME(id))}: опыт</span><b class="good">+${qty(n)}</b></li>`);
      const kills = Object.entries(report.kills ?? {}).map(([id, n]) => `<li>${img(`mob-${id}`)}<span>${esc(IDLE_ENEMIES[id].name)}: побеждено</span><b class="good">${qty(n)}</b></li>`);
      const loot = Object.entries(report.loot ?? {}).map(([id, n]) => `<li>${img(id)}<span>${esc(IDLE_ITEMS[id].name)} (в мешок)</span><b class="good">+${qty(n)}</b></li>`);
      const died = report.died
        ? `<p class="bad">Боец погиб${report.died.enemy ? ` (${esc(IDLE_ENEMIES[report.died.enemy].name)})` : ''}${report.died.item ? `, потеряно: ${esc(IDLE_ITEMS[report.died.item].name)}` : ''}.</p>`
        : '';
      if (report.died) deaths = null; // смерть уже показана в отчёте
      modal.innerHTML = `<div class="idle-dialog"><h2>Пока вас не было — ${duration(report.away)}</h2>
        <ul class="idle-report">${kills.join('')}${loot.join('')}${lines.join('')}${xp.join('')}</ul>
        ${report.pet ? `<p class="good">Найден компаньон: ${esc(IDLE_ITEMS[report.pet].name)}!</p>` : ''}
        ${report.lost ? `<p class="bad">Мешок добычи переполнился: пропало ${qty(report.lost)} шт.</p>` : ''}
        ${died}
        ${report.stopped && report.stopped !== 'death' ? `<p class="bad">${STOPPED[report.stopped]}</p>` : ''}
        ${report.capped ? '<p class="idle-dim">Смена шла не всё время: без вас она работает ограниченно (см. «Снабжение»).</p>' : ''}
        <button type="button" class="idle-btn hot" data-modal-close>Принять смену</button></div>`;
      modal.hidden = false;
    }

    function showDeath(death) {
      modal.innerHTML = `<div class="idle-dialog"><h2>Боец погиб</h2>
        <p>${death.enemy ? `${img(`mob-${death.enemy}`, 'big')} ${esc(IDLE_ENEMIES[death.enemy].name)} оказался сильнее.` : 'Бой проигран.'}</p>
        <p>${death.item ? `Потеряно снаряжение: ${img(death.item)} <b>${esc(IDLE_ITEMS[death.item].name)}</b>.` : 'Терять было нечего.'}</p>
        <p class="idle-dim">Здоровье восстановлено. Наденьте броню получше, возьмите аптечки или выберите зону полегче.</p>
        <button type="button" class="idle-btn hot" data-modal-close>Понятно</button></div>`;
      modal.hidden = false;
    }

    /* ---------- ввод ---------- */

    root.addEventListener('click', async (event) => {
      event.stopPropagation(); // клик по окну не должен уводить фокус в терминал
      const target = event.target.closest('button, a');
      if (!target || target.disabled) return;
      if (target.tagName === 'A') return;
      tick();
      const { dataset } = target;
      if ('close' in dataset) finish();
      else if ('modalClose' in dataset) modal.hidden = true;
      else if (dataset.view) switchView(dataset.view);
      else if (dataset.action) {
        if (target.classList.contains('locked')) return;
        if (base.act?.id === dataset.action && current().act?.id === dataset.action) await act('stop');
        else await act('start', { action: dataset.action });
      } else if (dataset.item) {
        selected = selected === dataset.item ? null : dataset.item;
        shape = '';
        paint();
      } else if (dataset.sellQty) {
        const amount = dataset.sellQty === 'all' ? 'all' : Number(dataset.sellQty);
        const result = await act('sell', { item: selected, qty: amount });
        if (result?.sold) toast(`Продано: ${IDLE_ITEMS[result.sold.item].name} ×${qty(result.sold.qty)} → +${qty(result.sold.payout)} КЕ`, 'good');
      } else if (dataset.fight) {
        if (await act('fight', { target: dataset.fight })) toast('Бой начался', 'good');
      } else if ('flee' in dataset) {
        await act('stop');
      } else if ('eat' in dataset) {
        await act('eat');
      } else if ('loot' in dataset) {
        await act('loot');
      } else if (dataset.focus) {
        await act('focus', { focus: dataset.focus });
      } else if (dataset.equip) {
        const result = await act('equip', { item: dataset.equip });
        if (result) toast(`Надето: ${IDLE_ITEMS[dataset.equip].name}`, 'good');
      } else if (dataset.unequip) {
        await act('unequip', { slot: dataset.unequip });
      } else if (dataset.buy) {
        const result = await act('buy', { upgrade: dataset.buy });
        if (result?.bought) toast(`Куплено: ${IDLE_UPGRADES.find((up) => up.id === result.bought).name}`, 'good');
      }
    });

    function switchView(next) {
      if (!VIEWS.includes(next) || next === view) return;
      view = next;
      selected = null;
      shape = '';
      navShape = '';
      main.scrollTop = 0;
      paint();
    }

    function onKey(event) {
      if (closed) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!modal.hidden) modal.hidden = true;
        else finish();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const index = event.key.length === 1 ? VIEW_KEYS.indexOf(event.key) : -1;
      if (index >= 0 && VIEWS[index]) {
        event.preventDefault();
        event.stopPropagation();
        switchView(VIEWS[index]);
      }
    }

    function finish() {
      if (closed) return;
      closed = true;
      timers.forEach((id) => clearInterval(id));
      document.removeEventListener('keydown', onKey, true);
      shell.setKeyHandler(null);
      root.remove();
      shell.term?.focus?.();
      if (base) {
        const state = current();
        const action = state.act ? IDLE_ACTIONS.find((a) => a.id === state.act.id) : null;
        const fight = state.fight;
        const place = fight ? (fight.boss ? IDLE_ENEMIES[fight.boss].name : IDLE_ZONES.find((zone) => zone.id === fight.zone).name) : '';
        if (fight) shell.println(`${c.grey('Бой продолжается:')} ${c.amber(place)}${c.grey('. Вернуться: idle')}`);
        else shell.println(action ? `${c.grey('Смена продолжается:')} ${c.amber(`${IDLE_SKILL[action.skill].verb.toLowerCase()} — ${action.name}`)}${c.grey('. Вернуться: idle')}` : c.grey('Смена остановлена. Вернуться: idle'));
      }
      resolve();
    }

    /* ---------- запуск ---------- */

    (async () => {
      const first = await shell.backend.call('GET', '/api/idle');
      if (first.error) {
        shell.println(c.red(first.error === 'offline' ? 'Смена на станции работает только с подключённым сервером консоли.' : errorOf(first.error)));
        resolve();
        return;
      }
      accept(first);
      host.append(root);
      shell.setKeyHandler(() => {}); // пока окно открыто, терминал не принимает команды
      document.addEventListener('keydown', onKey, true);
      root.focus({ preventScroll: true });
      const state = current();
      [...IDLE_SKILLS, ...IDLE_COMBAT].forEach((skill) => {
        levels[skill.id] = idleSkillLevel(state, skill.id);
      });
      deaths = state.deaths;
      if (state.act) view = IDLE_ACTIONS.find((a) => a.id === state.act.id)?.skill ?? view;
      if (state.fight) view = 'combat';
      paint();
      if (first.report) showReport(first.report);
      timers.push(setInterval(paint, TICK_MS));
      timers.push(
        setInterval(async () => {
          if (!busy && !closed) {
            await call('GET', '/api/idle');
            paint();
          }
        }, SYNC_MS)
      );
    })();
  });
}

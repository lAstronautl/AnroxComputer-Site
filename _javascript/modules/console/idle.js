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
  IDLE_BONDS,
  IDLE_BOSSES,
  IDLE_CHANGELOG,
  IDLE_COMBAT,
  IDLE_ENEMIES,
  IDLE_EXTRA,
  IDLE_ITEMS,
  IDLE_LOG,
  IDLE_MILESTONES,
  IDLE_RULES,
  IDLE_SKILL,
  IDLE_SKILLS,
  IDLE_SLOTS,
  IDLE_SKILL_PETS,
  IDLE_SPEEDS,
  IDLE_STIM_CHARGES,
  IDLE_SUPPLY,
  IDLE_UPGRADE,
  IDLE_UPGRADES,
  IDLE_ZONES,
  idleActionTime,
  idleAffordable,
  idleArmorCut,
  idleBankSize,
  idleBloodCost,
  idleBountyRerollCost,
  idleCannotBond,
  idleCannotBuy,
  idleCannotEquip,
  idleCannotStart,
  idleChronoMax,
  idleCleanState,
  idleCombatLevel,
  idleEnemyArmor,
  idleHitChance,
  idleHuntReward,
  idleHuntRollsMax,
  idleItemPrice,
  idleLevelOf,
  idleLootSize,
  idleMasteryNext,
  idleMasteryOf,
  idleNewMilestones,
  idleOfflineCap,
  idleOutputs,
  idlePremiumChance,
  idlePrestigeGain,
  idleRegistry,
  idleRobustness,
  idleRpMax,
  idleSettle,
  idleShareBoost,
  idleSkillActions,
  idleSkillLevel,
  idleSpeeds,
  idleStats,
  idleStimOf,
  idleLevelNeed,
  idleFighterRobustness,
  idleRiskChance,
  idleXpBonus,
  idleSaveChance,
  idleHuntXpBonus,
  IDLE_LOOKS,
  IDLE_DAILY_MS,
  idleStreakBonus,
  idleSupplyCost,
  idleToolOf,
  idleUnlocked,
  idleUpgradeChain,
  idleVarietyBonus,
  idleVirtualLevelOf,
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
  'idle-locked': 'Отдел закрыт: откройте его в «Снабжении».',
  'idle-hurt': 'Боец ранен: работа начнётся, когда он отлежится.',
  'idle-points': 'Не хватает очков НИО.',
  'idle-rolls': 'Замены кончились: они вернутся после выполнения контракта.',
  'idle-prestige': 'Пока рано: нужно больше уровней.',
  'idle-requires': 'Сначала купите предыдущее улучшение (или всю цепочку сразу).',
  'idle-recipe': 'Нужен рецепт НИО: купите его в «Снабжении».',
  'idle-boss': 'Из боя с боссом не уйти: только победить или погибнуть.',
  'idle-bonds': 'Не хватает облигаций.',
  'idle-chrono': 'В хроно-банке меньше часа.',
  'funds': 'Не хватает КЕ на балансе.',
  'not-found': 'Сервер консоли ещё не знает про смену: его нужно обновить (worker/README.md).'
};
const errorOf = (code) => ERRORS[code] ?? errorText(code);

const esc = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[ch]);

let fullNumbers = false; // настройка: большие числа целиком или коротко (1,2 млн)
/** Короткая запись больших чисел: 12,3 тыс. не пишем — до миллиона числа целиком. */
function short(n) {
  if (fullNumbers || Math.abs(n) < 1e6) return fmt(n);
  const [div, word] = Math.abs(n) >= 1e9 ? [1e9, 'млрд'] : [1e6, 'млн'];
  return `${(Math.floor((n / div) * 10) / 10).toString().replace('.', ',')} ${word}`;
}
/** Деньги и цены: целые — с пробелами, мелкие — с сотыми. */
const price = (n) => (n >= 100 ? short(n) : String(Math.round(n * 100) / 100).replace('.', ','));
const qty = (n) => short(n);
const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} с`;

const hours = (ms) => `${(Math.floor(ms / 360000) / 10).toString().replace('.', ',')} ч`;

function duration(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return `${Math.round(ms / 1000)} с`;
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} ч ${minutes % 60} мин` : `${minutes} мин`;
}

const VIEWS = [...IDLE_SKILLS.map((skill) => skill.id), 'combat', 'gear', 'research', 'hunting', 'chrono', 'registry', 'bonds', 'store', 'shop', 'help'];
// отделы — цифрами и «-», «=» по порядку; остальные экраны — буквами (код клавиши, чтобы работало и в русской раскладке)
const SKILL_CODES = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'];
const VIEW_CODES = {
  ...Object.fromEntries(IDLE_SKILLS.map((skill, index) => [SKILL_CODES[index], skill.id])),
  KeyF: 'combat',
  KeyG: 'gear',
  KeyR: 'research',
  KeyH: 'hunting',
  KeyT: 'chrono',
  KeyK: 'registry',
  KeyO: 'bonds',
  KeyS: 'store',
  KeyU: 'shop',
  Slash: 'help'
};
const KEY_NAME = (code) => code.replace('Digit', '').replace('Key', '').replace('Minus', '-').replace('Equal', '=').replace('Slash', '?');
const VIEW_KEY = (view) => KEY_NAME(Object.keys(VIEW_CODES).find((code) => VIEW_CODES[code] === view) ?? '');
const COMBAT = Object.fromEntries([...IDLE_COMBAT, ...IDLE_EXTRA].map((skill) => [skill.id, skill]));
const SKILL_NAME = (id) => IDLE_SKILL[id]?.name ?? COMBAT[id]?.name ?? (id === 'combat' ? 'Бой' : id);
const LEVEL_SKILLS = [...IDLE_SKILLS, ...IDLE_COMBAT, ...IDLE_EXTRA];
const percent = (part) => `${Math.round(part * 1000) / 10}`.replace('.', ',');
const speedName = (speed) => `×${String(speed).replace('.', ',')}`;
/** Ключ-предметы улучшений: какой купить, чтобы открыть отдел. */
const UNLOCK_OF = (skill) => IDLE_UPGRADE[IDLE_SKILL[skill]?.locked];
const FOCUS = [
  ['accuracy', 'Меткость'],
  ['power', 'Сила / стрельба'],
  ['evasion', 'Защита'],
  ['command', 'Командование']
];
const STOPPED = {
  materials: 'Смена остановилась: кончились материалы.',
  recipe: 'Смена остановилась: нужен рецепт НИО.',
  bank: 'Смена остановилась: склад полон.',
  ammo: 'Бой остановился: кончились патроны.',
  boss: 'Босс повержен — бой окончен.',
  death: 'Боец погиб — бой окончен.'
};
const pct = (part) => `${(Math.max(0, Math.min(1, part)) * 100).toFixed(1)}%`;
const combatLevel = idleCombatLevel;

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
      quiet = ['stop', 'start', 'fight', 'prestige', 'buy'].includes(path);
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

    /** Уровень для показа: настоящий или «виртуальный» (сверх 99), если так выбрано в настройках. */
    function shownLevel(state, id) {
      const xp = state.xp[id] ?? 0;
      return state.opt.virtual ? idleVirtualLevelOf(xp) : idleLevelOf(xp);
    }

    /** Доля до следующего уровня (полоска опыта). */
    function levelPart(state, id) {
      const level = idleSkillLevel(state, id);
      const from = idleXpFor(level);
      const to = idleXpFor(level + 1);
      return to > from ? Math.min(1, ((state.xp[id] ?? 0) - from) / (to - from)) : 1;
    }

    function navHtml(state) {
      const skills = IDLE_SKILLS.filter((skill) => !state.opt.hideLocked || idleUnlocked(state, skill.id) || view === skill.id).map((skill) => {
        const open = idleUnlocked(state, skill.id);
        const working = state.act && IDLE_ACTIONS.find((a) => a.id === state.act.id)?.skill === skill.id;
        return `<button type="button" class="idle-tab${view === skill.id ? ' on' : ''}${working ? ' busy' : ''}${open ? '' : ' closed'}" data-view="${skill.id}" title="${VIEW_KEY(skill.id)}">
          ${img(`skill-${skill.id}`)}<span class="idle-tab-name">${esc(skill.name)}</span><span class="idle-tab-lvl">${open ? shownLevel(state, skill.id) : '🔒'}</span>
          <span class="idle-bar"><i data-navbar="${skill.id}" style="width:${(levelPart(state, skill.id) * 100).toFixed(1)}%"></i></span></button>`;
      });
      const fighting = Boolean(state.fight);
      const hunt = state.hunt ? `${state.hunt.done}/${state.hunt.need}` : '';
      const tab = ([id, icon, name, tail]) => {
        const key = VIEW_KEY(id);
        return `<button type="button" class="idle-tab idle-tab-extra${view === id ? ' on' : ''}${id === 'combat' && fighting ? ' busy' : ''}" data-view="${id}"${key ? ` title="${key}"` : ''}>${img(icon)}<span class="idle-tab-name">${name}</span>${tail}</button>`;
      };
      const fightTabs = [
        ['combat', 'skill-combat', 'Бой', `<span class="idle-tab-lvl">${combatLevel(state)}</span>`],
        ['gear', 'skill-gear', 'Снаряжение', ''],
        ['hunting', 'skill-hunting', 'Контракты СБ', `<span class="idle-tab-lvl">${hunt}</span>`]
      ].map(tab);
      const stationTabs = [
        ['research', 'skill-research', 'НИО', `<span class="idle-tab-lvl">${qty(state.rp)}</span>`],
        ['chrono', 'skill-chrono', 'Хроно', `<span class="idle-tab-lvl">${state.speed > 1 ? speedName(state.speed) : hours(state.chrono)}</span>`],
        ['registry', 'skill-registry', 'Реестр', state.shares ? `<span class="idle-tab-lvl">${state.shares}</span>` : ''],
        ['bonds', 'skill-bonds', 'Облигации', state.bonds ? `<span class="idle-tab-lvl">${state.bonds}</span>` : ''],
        ['store', 'skill-store', 'Склад', `<span class="idle-tab-lvl">${Object.keys(state.items).length}/${idleBankSize(state)}</span>`],
        ['shop', 'skill-shop', 'Снабжение', ''],
        ['help', 'skill-help', 'Справка', '']
      ].map(tab);
      return `${skills.join('')}<hr>${fightTabs.join('')}<hr>${stationTabs.join('')}`;
    }

    function needsHtml(state, list, times = 1) {
      return Object.entries(list)
        .map(([id, n]) => {
          const have = state.items[id] ?? 0;
          return `<span class="idle-need${have >= n * times ? '' : ' short'}" title="${esc(IDLE_ITEMS[id].name)}">${img(id)}<b>${qty(n * times)}</b><small data-have="${id}">/${qty(have)}</small></span>`;
        })
        .join('');
    }

    /** Риск и цена здоровьем на карточке работы. */
    function dangerText(state, action) {
      const out = [];
      if (action.risk) {
        out.push(
          idleStimOf(state, action.skill)?.noRisk
            ? '<span class="good">обвалов нет</span>'
            : `<span class="bad">обвал ${Math.round(idleRiskChance(state, action) * 100)}% · −${Math.round(action.risk.dmg * (idleToolOf(state, action.skill)?.riskDmg ?? 1))} ОЗ</span>`
        );
      }
      if (action.blood) out.push(`<span class="bad">−${idleBloodCost(state, action)} ОЗ за партию</span>`);
      const hpCost = idleToolOf(state, action.skill)?.hpCost;
      if (hpCost) out.push(`<span class="bad">−${hpCost} ОЗ (инструмент)</span>`);
      const save = idleSaveChance(state, action.skill);
      if (save > 0 && Object.keys(action.in).length) out.push(`<span class="good">экономия ${Math.round(save * 100)}%</span>`);
      const bonus = idleXpBonus(state, action.skill);
      if (bonus > 0 && action.xp > 0) out.push(`<span class="good">опыт +${Math.round(bonus * 100)}%</span>`);
      if (action.fatal) out.push(`<span class="bad">гибель ${Math.round(action.fatal * 100)}%</span>`);
      if (action.noChrono) out.push('<span class="idle-dim">без хроно</span>');
      if (action.premium && idlePremiumChance(state, action)) out.push(`<span class="good">премиум ${Math.round(idlePremiumChance(state, action) * 100)}%</span>`);
      if (action.tierUp) out.push('<span class="good">5% класс выше · 20% ×2</span>');
      return out.length ? ` · ${out.join(' · ')}` : '';
    }

    /** Слот стимулятора или инструмента отдела: что стоит сейчас и что можно поставить со склада. */
    function kitHtml(state, skill, kind) {
      const stim = kind === 'stim';
      const current = stim ? state.stims[skill.id] : state.tools[skill.id] ? { id: state.tools[skill.id] } : null;
      const fits = Object.keys(IDLE_ITEMS).filter((id) => (stim ? IDLE_ITEMS[id].stim : IDLE_ITEMS[id].tool)?.skill === skill.id);
      if (!fits.length) return '';
      const label = stim ? 'Стимулятор' : 'Инструмент';
      const effect = (id) => (stim ? IDLE_ITEMS[id].stim : IDLE_ITEMS[id].tool).text;
      const maker = stim ? 'Пищеблок' : 'Фабрикатор';
      const spare = fits.filter((id) => state.items[id] > 0 && (stim || id !== current?.id));
      const body = current
        ? `${img(current.id, 'big')}<span><b>${esc(IDLE_ITEMS[current.id].name)}</b><small>${esc(effect(current.id))}${
            stim ? ` · зарядов <b data-stimn="${skill.id}"></b>/${IDLE_STIM_CHARGES}` : ''
          }</small></span><button type="button" class="idle-btn" data-${kind}-off="${skill.id}">Снять</button>`
        : `<span class="idle-slot-empty"></span><span class="idle-dim idle-small">${stim ? `пусто — делает ${maker}` : `пусто — собирает ${maker}`}: ${fits.map((id) => esc(effect(id))).join('; ')}</span>`;
      const put = spare.map((id) => `<button type="button" class="idle-btn hot" data-${kind}="${id}" data-skill="${skill.id}">${img(id)}${current ? 'Заменить' : 'Поставить'} <small>×${qty(state.items[id])}</small></button>`).join('');
      return `<div class="idle-kit"><span class="idle-small">${label}${stim ? ' (кончится — со склада берётся следующий)' : ''}</span><div class="idle-kit-row">${body}${put}</div></div>`;
    }

    /** Особое правило отдела и его текущее состояние. */
    function ruleHtml(state, skill) {
      const rule = IDLE_RULES[skill.id];
      if (!rule) return '';
      let now = '';
      if (skill.id === 'smelting' && state.streak?.n) {
        const action = IDLE_ACTIONS.find((entry) => entry.id === state.streak.id);
        now = `Серия: <b>${esc(action?.name ?? '')}</b> × <b data-streak>${qty(state.streak.n)}</b> — быстрее на <b data-streakb>${Math.round(idleStreakBonus(state, action) * 100)}</b>%.`;
      }
      if (skill.id === 'hydro') now = `Лотков: <b>${state.up.filter((id) => IDLE_UPGRADE[id]?.trays).length}</b> из 2.`;
      if (skill.id === 'kitchen') now = `Печей: <b>${state.up.filter((id) => IDLE_UPGRADE[id]?.ovens).length}</b> из 3.`;
      if (skill.id === 'armory') now = `Сейчас: <b>−${Math.round(idleVarietyBonus(state, { skill: 'armory' }) * 100)}%</b> ко времени.`;
      if (skill.id === 'reactor') now = `На складе: <b data-count="energy">${qty(state.items.energy ?? 0)}</b> ячеек.`;
      const hp = skill.id === 'mining' || skill.id === 'contraband' ? '<div class="idle-hp"><span class="idle-bar hp"><i data-php></i></span><small data-phptext></small></div>' : '';
      return `<div class="idle-rule"><b>Правило отдела.</b> ${esc(rule)} ${now}${hp}</div>`;
    }

    function lockedHtml(state, skill) {
      const up = UNLOCK_OF(skill.id);
      const why = idleCannotBuy(state, up);
      const poor = balance !== null && balance < up.cost;
      return `<section class="idle-head">
          ${img(`skill-${skill.id}`, 'huge')}
          <div class="idle-head-text"><h2>${esc(skill.name)} <span class="idle-lvl">🔒 закрыт</span></h2>
            <p class="idle-dim">${esc(skill.desc)}</p>
            <p>Отдел открывается покупкой <b>${esc(up.name)}</b>: ${qty(up.cost)} КЕ${up.points ? `, ${qty(up.points)} очков НИО` : ''}${Object.keys(up.items).length ? ' и материалы:' : '.'}
              <span class="idle-card-io">${needsHtml(state, up.items)}</span></p>
            <button type="button" class="idle-btn hot" data-buy="${up.id}" ${why || poor ? 'disabled' : ''}>Открыть отдел</button>
            ${why === 'points' ? '<p class="idle-small bad">Не хватает очков НИО — сдавайте заказы НИО.</p>' : ''}
          </div></section>
        <div class="idle-grid">${idleSkillActions(skill.id)
          .map((action) => `<div class="idle-card locked"><span class="idle-card-img">${img(firstOut(action), 'big')}</span><span class="idle-card-body"><span class="idle-card-name">${esc(action.name)}</span><span class="idle-lock">ур. ${action.level}</span></span></div>`)
          .join('')}</div>`;
    }

    function skillHtml(state, skill) {
      if (!idleUnlocked(state, skill.id)) return lockedHtml(state, skill);
      const level = idleSkillLevel(state, skill.id);
      const xp = state.xp[skill.id] ?? 0;
      const ups = IDLE_UPGRADES.filter((up) => up.skill === skill.id && state.up.includes(up.id));
      const factor = factors[skill.id] ?? 1;
      const trend = factor > 1.02 ? 'good' : factor < 0.98 ? 'bad' : '';
      const cards = idleSkillActions(skill.id).map((action) => {
        const why = idleCannotStart(state, action);
        const locked = why === 'level' || why === 'recipe';
        const product = firstOut(action);
        const mastery = idleMasteryOf(state.mastery[action.id]);
        const out = idleOutputs(state, action);
        const outValue = Object.entries(out).reduce((sum, [id, n]) => sum + idleItemPrice(id, factors) * n, 0);
        const anyLevel = level < action.level && !locked && idleLevelNeed(state, action) < action.level;
        const fresh = state.opt.newMarks !== false && !locked && Object.keys(action.out).some((id) => !state.seen.items[id]);
        return `<button type="button" class="idle-card${locked ? ' locked' : ''}${fresh ? ' fresh' : ''}" data-action="${action.id}" ${fresh ? 'title="даёт то, чего ещё нет в реестре"' : ''}>
          <span class="idle-card-img">${img(product, 'big')}</span>
          <span class="idle-card-body">
            <span class="idle-card-name">${esc(action.name)}${anyLevel ? ' <span class="idle-tag good">стимулятор</span>' : ''}</span>
            ${
              locked
                ? `<span class="idle-lock">${why === 'recipe' ? `нужен рецепт НИО «${esc(IDLE_UPGRADE[action.recipe].name.replace('Рецепт: ', ''))}»` : `нужен уровень ${action.level}`}</span>`
                : `<span class="idle-card-meta">${seconds(idleActionTime(state, action))} · ${action.xp < 0 ? `<span class="bad">${action.xp} опыта</span>` : `${action.xp} опыта`} · ≈ ${price(outValue)} КЕ${dangerText(state, action)}</span>
                   <span class="idle-mastery" title="Мастерство: каждый уровень — на 1% быстрее">★ ${mastery}/10<span class="idle-bar"><i data-mastery="${action.id}"></i></span></span>
                   <span class="idle-card-io">${Object.keys(action.in).length ? `${needsHtml(state, action.in)}<span class="idle-arrow">→</span>` : ''}${Object.entries(out)
                     .map(([id, n]) => `<span class="idle-need out" title="${esc(IDLE_ITEMS[id].name)}">${img(id)}<b>${qty(n)}</b></span>`)
                     .join('')}</span>`
            }
            <span class="idle-card-state" data-state="${action.id}"></span>
          </span>
          <span class="idle-progress"><i data-progress="${action.id}"></i></span>
          <span class="idle-info" data-chances="${action.id}" title="Шансы">i</span>
        </button>`;
      });
      const shown = shownLevel(state, skill.id);
      return `<section class="idle-head">
          ${img(`skill-${skill.id}`, 'huge')}
          <div class="idle-head-text">
            <h2>${esc(skill.name)} <span class="idle-lvl">ур. ${shown}</span></h2>
            <p class="idle-dim">${esc(skill.desc)}</p>
            <div class="idle-xp"><span class="idle-bar wide"><i data-xpbar style="width:0"></i></span><small data-xptext>${qty(xp)} опыта</small></div>
            <p class="idle-small">Цены отдела следуют за <b>${esc(skill.market)}</b> на бирже: <b class="${trend}">×${factor.toFixed(2).replace('.', ',')}</b>${
              ups.length ? ` · снабжение: ${ups.map((up) => esc(up.name)).join(', ')}` : ''
            }</p>
          </div>
        </section>
        ${ruleHtml(state, skill)}
        <div class="idle-kits">${kitHtml(state, skill, 'stim')}${kitHtml(state, skill, 'tool')}</div>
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
      const open = item.crate
        ? `<button type="button" class="idle-btn hot" data-open="${selected}" data-n="1">Открыть</button>${have > 1 ? `<button type="button" class="idle-btn hot" data-open="${selected}" data-n="all">Открыть все</button>` : ''}<button type="button" class="idle-btn" data-chances="crate:${selected}">Шансы</button>`
        : '';
      return `${img(selected, 'big')}<div><b>${esc(item.name)}</b><br><span class="idle-dim">на складе ${qty(have)} · ${price(each)} КЕ за штуку</span></div>
        <div class="idle-sell-buttons">${open}${wear}${button(1, '×1')}${button(10, '×10')}${button(100, '×100')}${state.opt.allButOne && have > 2 ? button(have - 1, 'Кроме 1') : ''}${have > 1 ? `<button type="button" class="idle-btn hot" data-sell-qty="all">Всё<small>${price(each * have)} КЕ</small></button>` : ''}</div>`;
    }

    /** Закупка сырья за КЕ: партии с ценой и скидкой. */
    function supplyHtml(state) {
      const rows = IDLE_SUPPLY.map((id) => {
        const buttons = [10, 100, 1000, 5000]
          .map((n) => {
            const cost = idleSupplyCost(id, n);
            const poor = balance !== null && balance < cost;
            return `<button type="button" class="idle-btn" data-supply="${id}" data-n="${n}" ${poor ? 'disabled' : ''}>×${qty(n)}<small>${qty(cost)} КЕ</small></button>`;
          })
          .join('');
        return `<div class="idle-wear">${img(id, 'big')}<div><b>${esc(IDLE_ITEMS[id].name)}</b><span class="idle-small idle-dim">на складе <span data-count="${id}">${qty(state.items[id] ?? 0)}</span></span></div><div class="idle-sell-buttons">${buttons}</div></div>`;
      });
      return `<h3>Закупка сырья <span class="idle-small idle-dim">вдвое дороже продажи, скидка 5% от 100 шт., 10% от 1 000, 20% от 5 000</span></h3><div class="idle-wears">${rows.join('')}</div>`;
    }

    function shopHtml(state) {
      const card = (up) => {
        const why = idleCannotBuy(state, up);
        const effect = up.give
          ? `на склад: ${Object.entries(up.give).map(([id, n]) => `${esc(IDLE_ITEMS[id].name)} ×${n}`).join(', ')}`
          : up.desc
            ? esc(up.desc)
            : `−${Math.round((1 - up.speed) * 100)}% ко времени: ${esc(SKILL_NAME(up.skill))}`;
        const need = up.skill ? `<span class="${idleSkillLevel(state, up.skill) >= up.level ? '' : 'short'}">ур. ${up.level} (${esc(SKILL_NAME(up.skill))})</span>` : '';
        const owned = why === 'owned';
        const poor = balance !== null && balance < up.cost;
        const points = up.points ? `<span class="idle-need${state.rp < up.points ? ' short' : ''}"><b>${qty(up.points)}</b>&nbsp;НИО</span>` : '';
        const cost = up.cost ? `<span class="idle-need${poor ? ' short' : ''}"><b>${qty(up.cost)}</b>&nbsp;КЕ</span>` : '';
        const requires = up.requires && !state.up.includes(up.requires) ? `<span class="short">сначала: ${esc(IDLE_UPGRADE[up.requires].name)}</span>` : '';
        const label = owned ? 'Куплено' : up.fight ? 'Вызвать' : 'Купить';
        const chain = why === 'requires' ? idleUpgradeChain(state, up) : [];
        const chainCost = chain.reduce((sum, entry) => sum + entry.cost, 0);
        const chainButton = chain.length
          ? `<button type="button" class="idle-btn hot" data-buy="${up.id}" data-chain ${balance !== null && balance < chainCost ? 'disabled' : ''} title="${esc(chain.map((entry) => entry.name).join(' → '))}">Цепочка ×${chain.length}<small>${qty(chainCost)} КЕ</small></button>`
          : '';
        return `<div class="idle-up${owned ? ' owned' : ''}">
          ${img(up.give ? Object.keys(up.give)[0] : up.fight ? `mob-${up.fight}` : `up-${up.id}`, 'big')}
          <div class="idle-up-body"><b>${esc(up.name)}</b><span class="idle-small">${effect}</span>
            <span class="idle-card-io">${need}${requires}${needsHtml(state, up.items)}${points}${cost}</span></div>
          ${chainButton || `<button type="button" class="idle-btn${owned ? '' : ' hot'}" data-buy="${up.id}" ${owned || why || poor ? 'disabled' : ''}>${label}</button>`}
        </div>`;
      };
      const station = (up) => !up.skill && !up.combat && !up.give && !up.fight;
      const groups = [
        ['Отделы', IDLE_UPGRADES.filter((up) => up.skill && up.speed)],
        ['Особые правила отделов', IDLE_UPGRADES.filter((up) => up.skill && !up.speed && !up.recipe && !up.give)],
        ['Рецепты НИО (за очки)', IDLE_UPGRADES.filter((up) => up.recipe)],
        ['Скрытые отделы', IDLE_UPGRADES.filter((up) => up.unlock)],
        ['Станция', IDLE_UPGRADES.filter((up) => station(up) && !up.unlock && !up.rp && !up.chrono && !up.unlockSpeed)],
        ['НИО и хроно', IDLE_UPGRADES.filter((up) => station(up) && (up.rp || up.chrono || up.unlockSpeed))],
        ['Бой', IDLE_UPGRADES.filter((up) => up.combat || up.fight)],
        ['Ящики', IDLE_UPGRADES.filter((up) => up.give && IDLE_ITEMS[Object.keys(up.give)[0]].crate)],
        ['Расходники (можно покупать снова)', IDLE_UPGRADES.filter((up) => up.give && !up.skill && !IDLE_ITEMS[Object.keys(up.give)[0]].crate)],
        ['Плащи мастера (99-й уровень отдела)', IDLE_UPGRADES.filter((up) => up.give && up.skill)]
      ];
      const cards = groups.map(([title, list]) => `<h3>${title}</h3><div class="idle-ups">${list.map(card).join('')}</div>`);
      return `<section class="idle-head flat"><div class="idle-head-text"><h2>Снабжение</h2>
        <p class="idle-dim">Инструменты и машины для отделов. Платите КЕ с общего баланса, материалами со склада и очками НИО (сейчас <b>${qty(state.rp)}</b>).
        Сейчас смена идёт без вас до ${idleOfflineCap(state) / 3600000} ч. Если не хватает предыдущего улучшения — кнопка «Цепочка» купит всё по порядку.</p></div></section>
        <div class="idle-store">${cards.join('')}${supplyHtml(state)}</div>`;
    }

    // слои одетого бойца снизу вверх, как их рисует игра: тело, форма, обувь, перчатки, броня, очки, шея, голова, оружие
    const LOOK_FILTERS = ['none', 'hue-rotate(210deg)', 'hue-rotate(110deg)', 'hue-rotate(270deg)', 'hue-rotate(45deg) saturate(1.4)', 'grayscale(1)'];
    const DOLL = ['feet', 'hands', 'body', 'eyes', 'neck', 'head', 'weapon'];

    /** Боец в надетом снаряжении: спрайты «надето» и «в руке» поверх тела рипсоида. */
    function dollHtml(state, cls = 'huge') {
      const layer = (id) => `<img src="${sprites}worn/${id}.png" alt="" draggable="false">`;
      const worn = DOLL.map((slot) => state.eq[slot]?.id).filter(Boolean);
      const tint = LOOK_FILTERS[state.look] ?? 'none';
      // внешность перекрашивает форму и надетое, оружие остаётся своего цвета
      const dyed = (id) => (id === state.eq.weapon?.id ? layer(id) : layer(id).replace('<img ', `<img style="filter:${tint}" `));
      return `<span class="idle-doll ${cls}" title="${worn.length ? esc(worn.map((id) => IDLE_ITEMS[id].name).join(', ')) : 'без снаряжения'}">${layer('base')}${['uniform', ...worn].map(dyed).join('')}</span>`;
    }

    /** Короткая сводка прибавок вещи: «урон 14 · 2,4 с · меткость +12». */
    function itemStats(item) {
      const out = [];
      if (item.dmg) out.push(`${item.burn ? 'ожог' : 'урон'} ${item.dmg}`, seconds(item.speed));
      if (item.luck) out.push(`удача +${item.luck}`);
      if (item.regen) out.push(`регенерация +${item.regen}`);
      if (item.burnArmor) out.push(`защита от ожогов +${item.burnArmor}`);
      if (item.cape) out.push(`${SKILL_NAME(item.cape)} −10% времени`);
      if (item.acc) out.push(`меткость +${item.acc}`);
      if (item.eva) out.push(`уклонение +${item.eva}`);
      if (item.armor) out.push(`броня +${item.armor}`);
      if (item.hp) out.push(`здоровье +${item.hp}`);
      if (item.heal) out.push(`лечит ${item.heal}`);
      if (item.ammo) out.push(item.ammo === 'energy' ? 'без патронов' : `патроны: ${esc(IDLE_ITEMS[`ammo_${item.ammo}`].name)}`);
      if (item.pet?.skill) out.push(`${SKILL_NAME(item.pet.skill)} −${Math.round((1 - item.pet.speed) * 100)}% времени`);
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
          ${state.up.includes('autoeat') ? `<button type="button" class="idle-chip${state.opt.autoeat ? ' on' : ''}" data-option="autoeat">${state.opt.autoeat ? '☑' : '☐'} Автодоктор</button>` : ''}
          ${state.eq.pet ? `${img(state.eq.pet.id)}<span>${esc(IDLE_ITEMS[state.eq.pet.id].name)}: <b data-pets></b> · сбегают ${percent(stats.flee)}% при ранении</span>` : ''}
          <span class="idle-small idle-dim">удар ${stats.minHit}–${stats.maxHit}${stats.burn ? ' (ожог)' : ''} · удача ${stats.luck} · регенерация ${stats.regen} · броня ${stats.armor} / от ожогов ${stats.burnArmor}</span>
        </div>
        ${state.hunt ? `<div class="idle-supplies">${img(`mob-${state.hunt.enemy}`)}<span>Контракт СБ: ${esc(IDLE_ENEMIES[state.hunt.enemy].name)} — <b data-hunttext>${state.hunt.done} / ${state.hunt.need}</b></span></div>` : ''}`;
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
          <div class="idle-vs"><b>VS</b><span class="idle-small idle-dim">${esc(place)}</span>${fight.boss ? '<span class="idle-small bad">из боя с боссом не уйти</span>' : '<button type="button" class="idle-btn" data-flee>Отступить</button>'}</div>
          <div class="idle-fighter enemy">${
            enemy
              ? `${img(`mob-${fight.enemy}`, 'huge')}<div><b>${esc(enemy.name)}</b>${enemy.boss ? ' <span class="idle-tag bad">босс</span>' : ''}
            <div class="idle-hp"><span class="idle-bar hp"><i data-ehp></i></span><small data-ehptext></small></div>
            <div class="idle-hp"><span class="idle-bar atk"><i data-eatk></i></span><small>${enemy.burn ? 'ожог' : 'удар'} до ${idleArmorCut(enemy.hit, enemy.burn ? stats.burnArmor : stats.armor)}${enemy.dot ? ` + яд ${enemy.dot.dmg}/2 с` : ''} · по вам ${Math.round(idleHitChance(enemy.acc, stats.eva) * 100)}%</small></div></div>`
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
      const mine = idleFighterRobustness(state);
      // сила врагов зоны против силы бойца: зелёный — легко, жёлтый — вровень, красный — опасно
      const robustRange = (ids) => {
        const values = ids.map((id) => idleRobustness(IDLE_ENEMIES[id]));
        const low = Math.min(...values);
        const high = Math.max(...values);
        const tone = high <= mine ? 'good' : low > mine * 1.3 ? 'bad' : 'warn';
        return ` <span class="idle-small ${tone}" title="ваша сила ${mine}">сила ${low === high ? low : `${low}–${high}`}</span>`;
      };
      const enemyRow = (id) => {
        const enemy = IDLE_ENEMIES[id];
        const tags = `${enemy.burn ? ' <span class="idle-tag bad">ожог</span>' : ''}${enemy.dot ? ' <span class="idle-tag bad">яд</span>' : ''}`;
        const fresh = state.opt.newMarks !== false && (!state.seen.enemies[id] || (enemy.drops ?? []).some(([item]) => !state.seen.items[item]));
        return `<span class="idle-enemy${fresh ? ' fresh' : ''}" title="${esc(enemy.name)}: здоровье ${enemy.hp}, броня ${enemy.armor}, от ожогов ${idleEnemyArmor(enemy, true)}">${img(`mob-${id}`, 'big')}<span><span><b>${esc(enemy.name)}</b>${tags}</span>
          <small>ОЗ ${enemy.hp} · сила ${idleRobustness(enemy)} · вы попадаете ${Math.round(idleHitChance(stats.acc, enemy.eva) * 100)}% · он ${Math.round(idleHitChance(enemy.acc, stats.eva) * 100)}% до ${idleArmorCut(enemy.hit, enemy.burn ? stats.burnArmor : stats.armor)}
          · убито <span data-kills="${id}"></span></small></span><button type="button" class="idle-info" data-chances="enemy:${id}" title="Добыча">i</button></span>`;
      };
      const zones = IDLE_ZONES.map((zone) => {
        const here = state.fight?.zone === zone.id;
        return `<div class="idle-zone${here ? ' on' : ''}">
          <div class="idle-zone-head"><b>${esc(zone.name)}</b><span class="idle-small ${level >= zone.level ? '' : 'short'}">рекомендуемый боевой уровень ${zone.level}</span>${robustRange(zone.enemies)}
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
        <h3>Внешность</h3><div class="idle-focus">${IDLE_LOOKS.map((name, index) => `<button type="button" class="idle-chip${state.look === index ? ' on' : ''}" data-look="${index}">${esc(name)}</button>`).join('')}</div>
        <h3>Со склада</h3><div class="idle-wears">${list}</div>`;
    }

    /** Шапка навыка вне отделов (НИО, контракты СБ). */
    function extraHead(state, id, text) {
      const skill = COMBAT[id];
      return `<section class="idle-head">
          ${img(`skill-${id}`, 'huge')}
          <div class="idle-head-text"><h2>${esc(skill.name)} <span class="idle-lvl">ур. ${shownLevel(state, id)}</span></h2>
            <p class="idle-dim">${esc(skill.desc)} ${text}</p>
            <div class="idle-xp"><span class="idle-bar wide"><i data-cxp="${id}"></i></span><small>${qty(state.xp[id] ?? 0)} опыта</small></div></div>
        </section>`;
    }

    function researchHtml(state) {
      const bounty = state.bounty;
      const ready = bounty && Object.entries(bounty.items).every(([id, n]) => (state.items[id] ?? 0) >= n);
      const cost = idleBountyRerollCost(state);
      const shopping = IDLE_UPGRADES.filter((up) => up.points && !state.up.includes(up.id)).length;
      return `${extraHead(state, 'research', 'Чем выше уровень НИО, тем дороже заказы и щедрее награда.')}
        <div class="idle-store">
          <h3>Банк очков НИО</h3>
          <div class="idle-meter"><span class="idle-bar wide"><i style="width:${pct(state.rp / idleRpMax(state))}"></i></span><b>${qty(state.rp)} / ${qty(idleRpMax(state))}</b></div>
          <p class="idle-small idle-dim">Сверх лимита очки сгорают — расширьте банк серверами НИО. Очки тратятся в «Снабжении» (${shopping} предложений) и на замену заказов.</p>
          <h3>Заказ НИО</h3>
          ${
            bounty
              ? `<div class="idle-bounty">
              <div><span class="idle-small">Нужно сдать:</span><span class="idle-card-io">${needsHtml(state, bounty.items)}</span></div>
              <div><span class="idle-small">Награда:</span> <b class="good">${qty(bounty.points)} очков НИО</b> · <b>${qty(Math.round(bounty.xp * idleShareBoost(state)))}</b> опыта НИО</div>
              <div class="idle-sell-buttons"><button type="button" class="idle-btn hot" data-bounty="submit" ${ready ? '' : 'disabled'}>Сдать заказ</button>
              <button type="button" class="idle-btn" data-bounty="reroll">Другой заказ<small>${cost ? `${cost} очков` : 'бесплатно'}</small></button></div></div>`
              : '<p class="idle-dim">Заказ готовится…</p>'
          }
        </div>`;
    }

    function huntingHtml(state) {
      const hunt = state.hunt;
      const enemy = hunt ? IDLE_ENEMIES[hunt.enemy] : null;
      const zone = hunt ? IDLE_ZONES.find((entry) => entry.enemies.includes(hunt.enemy)) : null;
      const reward = hunt ? idleHuntReward(hunt) : null;
      const here = state.fight?.zone === zone?.id;
      return `${extraHead(state, 'hunting', 'С уровнем растут зоны, из которых берутся цели, и число нужных убийств.')}
        <div class="idle-store">
          <h3>Контракт СБ</h3>
          ${
            hunt
              ? `<div class="idle-zone boss">
              ${img(`mob-${hunt.enemy}`, 'huge')}
              <div class="idle-zone-body"><div class="idle-zone-head"><b>${esc(enemy.name)}</b><span class="idle-small idle-dim">${esc(zone.name)}</span></div>
                <div class="idle-meter"><span class="idle-bar wide"><i data-hunt style="width:${pct(hunt.done / hunt.need)}"></i></span><b data-hunttext>${hunt.done} / ${hunt.need}</b></div>
                <span class="idle-small">Награда: <b>${qty(Math.round(reward.xp * (1 + idleHuntXpBonus(state)) * idleShareBoost(state)))}</b> опыта СБ и ${img('endcoin')} <b>${reward.coins}</b> ЕндКоинов в мешок добычи.</span></div>
              <div class="idle-sell-buttons"><button type="button" class="idle-btn hot" data-fight="${zone.id}" ${here ? 'disabled' : ''}>${here ? 'Идёт бой' : 'В бой'}</button>
              <button type="button" class="idle-btn" data-hunt ${state.huntRolls > 0 ? '' : 'disabled'}>Другой контракт<small>замен ${state.huntRolls}/${idleHuntRollsMax(state)}</small></button></div></div>`
              : '<p class="idle-dim">Контракт готовится…</p>'
          }
          <p class="idle-small idle-dim">Убийства засчитываются в любом бою. Замены восстанавливаются после выполнения контракта; «Рация СБ» в «Снабжении» добавляет ещё одну.</p>
        </div>`;
    }

    function chronoHtml(state) {
      const unlocked = idleSpeeds(state);
      const chips = IDLE_SPEEDS.map((speed) => {
        const open = unlocked.includes(speed);
        return `<button type="button" class="idle-chip${state.speed === speed ? ' on' : ''}" data-speed="${speed}" ${open ? '' : 'disabled title="откройте в «Снабжении»"'}>${speedName(speed)}${open ? '' : ' 🔒'}</button>`;
      }).join('');
      return `<section class="idle-head">
          ${img('skill-chrono', 'huge')}
          <div class="idle-head-text"><h2>Хроно-банк</h2>
            <p class="idle-dim">Когда вас нет дольше, чем смена может работать сама (${idleOfflineCap(state) / 3600000} ч), лишнее время не пропадает, а копится здесь.
            Его можно потратить на ускорение: смена и бой пойдут быстрее, пока консоль открыта.
            Раз в сутки за возвращение на смену банк получает ещё ${IDLE_DAILY_MS / 60000} минут.</p></div>
        </section>
        <div class="idle-store">
          <div class="idle-meter"><span class="idle-bar wide"><i data-chronobar></i></span><b data-chronotext></b></div>
          <h3>Ускорение</h3>
          <div class="idle-focus">${chips}</div>
          <p class="idle-small idle-dim">Ускорение ×N тратит из банка N−1 секунд за каждую секунду и только пока консоль открыта. Банк кончился — смена идёт обычным ходом.
          Больше банка и скоростей ×7,5 и ×10 — в «Снабжении» (раздел «НИО и хроно»).</p>
        </div>`;
    }

    function registryHtml(state) {
      const reg = idleRegistry(state);
      const meter = (name, part, tail = '') =>
        `<div class="idle-meter"><span class="idle-small">${name}</span><span class="idle-bar wide"><i style="width:${pct(part)}"></i></span><b>${percent(part)}%</b>${tail}</div>`;
      const items = Object.keys(IDLE_ITEMS)
        .map((id) => (state.seen.items[id] ? `<span class="idle-item" title="${esc(IDLE_ITEMS[id].name)}">${img(id, 'big')}</span>` : '<span class="idle-item unseen" title="ещё не найдено">?</span>'))
        .join('');
      const enemies = Object.keys(IDLE_ENEMIES)
        .map((id) => (state.seen.enemies[id] ? `<span class="idle-item" title="${esc(IDLE_ENEMIES[id].name)}">${img(`mob-${id}`, 'big')}</span>` : '<span class="idle-item unseen" title="ещё не встречен">?</span>'))
        .join('');
      const time = [...IDLE_SKILLS.map((skill) => skill.id), 'combat']
        .filter((id) => state.time[id])
        .map((id) => `<li>${img(`skill-${id}`)}<span>${esc(SKILL_NAME(id))}</span><b>${duration(state.time[id])}</b></li>`)
        .join('');
      const gain = idlePrestigeGain(state);
      const options = [
        ['autoeat', 'Автодоктор лечит сам', state.up.includes('autoeat') ? '' : 'нужен «Автодоктор» из «Снабжения»'],
        ['virtual', 'Показывать уровни выше 99 («виртуальные»)', ''],
        ['bankStop', 'Останавливать работу, когда склад полон', 'иначе лишнее пропадает'],
        ['ammoStop', 'Останавливать бой без патронов', 'иначе боец дерётся кулаками'],
        ['hideLocked', 'Прятать закрытые отделы', ''],
        ['fullNumbers', 'Большие числа целиком', 'иначе «1,2 млн»'],
        ['xpLeft', 'Показывать, сколько опыта осталось до уровня', ''],
        ['newMarks', 'Отмечать работы и врагов с новинками для реестра', ''],
        ['premium', 'Премиум-блюда пищеблока', 'выключите, если нужны обычные'],
        ['trays', 'Лотки оранжереи растят соседей', 'выключите, чтобы растить одну культуру'],
        ['allButOne', 'Кнопка «Всё, кроме одного» на складе', '']
      ]
        .map(
          ([key, name, note]) =>
            `<button type="button" class="idle-chip${state.opt[key] ? ' on' : ''}" data-option="${key}">${state.opt[key] ? '☑' : '☐'} ${name}${note ? ` <small class="idle-dim">(${note})</small>` : ''}</button>`
        )
        .join('');
      return `<section class="idle-head">
          ${img('skill-registry', 'huge')}
          <div class="idle-head-text"><h2>Реестр АнКо</h2>
            <p class="idle-dim">Всё, что смена нашла, сделала и победила. Сумма уровней: <b>${reg.totalLevel}</b>.
            Заработано за смены: <b>${qty(state.earned)}</b> КЕ · гибелей: <b>${qty(state.deaths)}</b> · реструктуризаций: <b>${state.resets}</b>.</p></div>
        </section>
        <div class="idle-store">
          ${meter('Предметы', reg.items)}${meter('Враги', reg.enemies)}${meter('Уровни', reg.levels)}
          <h3>Время в отделах</h3>${time ? `<ul class="idle-report">${time}</ul>` : '<p class="idle-dim">Смена ещё не работала.</p>'}
          <h3>Реструктуризация</h3>
          <div class="idle-bounty">
            <p>Привилегированные акции АнКо: <b>${state.shares}</b> — весь опыт и скорость работ <b class="good">+${Math.round((idleShareBoost(state) - 1) * 100)}%</b>.</p>
            <p class="idle-small">Реструктуризация начинает смену заново: уровни, склад, мешок, снаряжение, снабжение, мастерство и очки НИО обнуляются.
            Остаются акции, реестр, хроно-банк, настройки и статистика. Баланс КЕ общий для консоли и не трогается.
            Акции: 1 за каждые 25 уровней сверх стартовых.</p>
            <button type="button" class="idle-btn hot" data-prestige ${gain ? '' : 'disabled'}>${gain ? `Реструктуризация: +${gain} акций` : 'Пока рано: нужно 25 уровней сверх стартовых'}</button>
          </div>
          <h3>Настройки</h3><div class="idle-focus">${options}</div>
          <p><button type="button" class="idle-btn" data-reset>Сбросить смену полностью</button> <span class="idle-small idle-dim">всё с нуля, включая акции и облигации; баланс КЕ не трогается</span></p>
          <h3>Предметы</h3><div class="idle-items">${items}</div>
          <h3>Враги</h3><div class="idle-items">${enemies}</div>
        </div>`;
    }

    function bondsHtml(state) {
      const skills = IDLE_SKILLS.filter((skill) => idleUnlocked(state, skill.id) && idleSkillLevel(state, skill.id) < 50);
      const picker = skills.length
        ? `<select class="idle-select" data-bondskill>${skills.map((skill) => `<option value="${skill.id}">${esc(skill.name)} (ур. ${idleSkillLevel(state, skill.id)})</option>`).join('')}</select>`
        : '<span class="short">все открытые отделы уже 50+</span>';
      const cards = IDLE_BONDS.map((bond) => {
        const why = idleCannotBond(state, bond.id, bond.skill ? skills[0]?.id : '');
        const owned = why === 'owned' && !bond.repeat;
        const note = { requires: 'сначала «Биржа времени»', bonds: '', full: 'банк полон', chrono: 'меньше часа в банке', level: '', owned: bond.repeat ? 'все отделы открыты' : '' }[why] ?? '';
        return `<div class="idle-up${owned ? ' owned' : ''}">${img(`up-${bond.id}`, 'big')}
          <div class="idle-up-body"><b>${esc(bond.name)}</b><span class="idle-small">${esc(bond.desc)}</span>
            <span class="idle-card-io"><span class="idle-need${state.bonds < bond.cost ? ' short' : ''}"><b>${bond.cost}</b>&nbsp;обл.</span>${note ? `<span class="short">${note}</span>` : ''}${bond.skill ? picker : ''}</span></div>
          <button type="button" class="idle-btn${owned ? '' : ' hot'}" data-bond="${bond.id}" ${why && !(bond.skill && why === 'bad-value' && skills.length) ? 'disabled' : ''}>${owned ? 'Куплено' : 'Купить'}</button></div>`;
      }).join('');
      const fresh = new Set(idleNewMilestones(state));
      const reg = idleRegistry(state);
      const names = { items: 'Предметы', enemies: 'Враги', levels: 'Уровни' };
      const marks = Object.entries(IDLE_MILESTONES)
        .map(([kind, list]) => `<li><span>${names[kind]} — сейчас ${percent(reg[kind])}%</span><b>${list
          .map((mark) => {
            const key = `${kind}${mark}`;
            const cls = state.milestones[key] ? 'good' : fresh.has(key) ? 'warn' : 'idle-dim';
            return `<span class="${cls}" title="${state.milestones[key] ? 'уже принесла облигацию' : fresh.has(key) ? 'даст облигацию при реструктуризации' : 'ещё не достигнута'}">${mark}%</span>`;
          })
          .join(' ')}</b></li>`)
        .join('');
      return `<section class="idle-head">
          ${img('skill-bonds', 'huge')}
          <div class="idle-head-text"><h2>Облигации АнКо <span class="idle-lvl">${state.bonds}</span></h2>
            <p class="idle-dim">Облигации даёт реструктуризация: столько же, сколько акций, плюс по одной за каждую новую веху реестра.
            Они не сгорают при реструктуризации.</p></div>
        </section>
        <div class="idle-store">
          <h3>Лавка облигаций</h3><div class="idle-ups">${cards}</div>
          <h3>Вехи реестра <span class="idle-small idle-dim">зелёные уже оплачены, жёлтые оплатятся при следующей реструктуризации</span></h3>
          <ul class="idle-report">${marks}</ul>
        </div>`;
    }

    /** Окно шансов: добыча врага, содержимое ящика или всё, что может дать работа. */
    function showChances(key) {
      const state = current();
      const [kind, id] = key.includes(':') ? key.split(':') : ['action', key];
      const row = (sprite, name, chance, amount = '') => `<li>${img(sprite)}<span>${esc(name)}${amount ? ` <small class="idle-dim">${amount}</small>` : ''}</span><b>${chance}</b></li>`;
      const share = (n) => `${percent(n)}%`;
      let title;
      let rows = [];
      if (kind === 'enemy') {
        const enemy = IDLE_ENEMIES[id];
        title = `${enemy.name}: добыча`;
        rows = enemy.drops.map(([item, from, to, chance]) => row(item, IDLE_ITEMS[item].name, share(chance), from === to ? `×${from}` : `×${from}–${to}`));
      } else if (kind === 'crate') {
        const crate = IDLE_ITEMS[id].crate;
        const total = crate.table.reduce((sum, entry) => sum + entry[3], 0);
        title = `${IDLE_ITEMS[id].name}: ${crate.rolls} ${crate.rolls === 1 ? 'предмет' : 'предмета'} из таблицы`;
        rows = crate.table.map(([item, from, to, weight]) => row(item, IDLE_ITEMS[item].name, share(weight / total), from === to ? `×${from}` : `×${from}–${to}`));
      } else {
        const action = IDLE_ACTIONS.find((entry) => entry.id === id);
        const stim = idleStimOf(state, action.skill);
        const tool = idleToolOf(state, action.skill);
        const first = firstOut(action);
        title = `${action.name}: что может выпасть`;
        rows.push(...Object.entries(idleOutputs(state, action)).map(([item, n]) => row(item, IDLE_ITEMS[item].name, 'всегда', `×${n}`)));
        const double = (stim?.double ?? 0) + (tool?.double ?? 0);
        if (double) rows.push(row(first, 'Двойной выход', share(double)));
        if (action.premium && idlePremiumChance(state, action)) rows.push(row(action.premium, IDLE_ITEMS[action.premium].name, share(idlePremiumChance(state, action)), 'вместо обычного'));
        if (action.tierUp) rows.push(row(action.tierUp, IDLE_ITEMS[action.tierUp].name, share(0.05), 'вместо обычного'), row(first, 'Две штуки', share(0.2)));
        for (const [item, chance] of Object.entries(action.chance ?? {})) rows.push(row(item, IDLE_ITEMS[item].name, share(chance)));
        rows.push(row('endcoin', IDLE_ITEMS.endcoin.name, share(0.01)), row(IDLE_SKILL_PETS[action.skill], IDLE_ITEMS[IDLE_SKILL_PETS[action.skill]].name, share(1 / 4000)));
        if (action.risk && !stim?.noRisk) rows.push(row(first, 'Обвал: нет добычи, урон', share(action.risk.fail)));
        if (action.fatal) rows.push(row(first, 'Гибель бойца', share(action.fatal)));
      }
      modal.innerHTML = `<div class="idle-dialog"><h2>${esc(title)}</h2><ul class="idle-report">${rows.join('')}</ul>
        <button type="button" class="idle-btn hot" data-modal-close>Закрыть</button></div>`;
      modal.hidden = false;
    }

    /** «Что нового»: записи, которые игрок ещё не видел. */
    function showChangelog(from) {
      const entries = IDLE_CHANGELOG.filter((entry) => entry.v > from);
      if (!entries.length) return;
      modal.innerHTML = `<div class="idle-dialog"><h2>Что нового на смене</h2>
        ${entries.map((entry) => `<h3>${esc(entry.title)}</h3><ul class="idle-list">${entry.items.map((line) => `<li>${esc(line)}</li>`).join('')}</ul>`).join('')}
        <button type="button" class="idle-btn hot" data-modal-close data-log>Понятно</button></div>`;
      modal.hidden = false;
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
          <p><b>Стимуляторы и инструменты.</b> У каждого отдела есть слот стимулятора (их делает Пищеблок) и слот инструмента (собирает Фабрикатор).
          Стимулятор действует ${IDLE_STIM_CHARGES} циклов, потом со склада берётся следующий такой же. Инструмент работает, пока стоит.</p>
          <p><b>Особые правила.</b> В Шахте глубокие жилы обваливаются и ранят бойца, Плавильня ускоряется серией, лотки Оранжереи собирают и соседние грядки,
          печи Пищеблока умножают выход, а Контрабанда стоит здоровья. Раненый боец не работает, пока не отлежится.</p>
          <p><b>Скрытые отделы.</b> Контрабанда и Чёрный рынок закрыты, пока вы не купите к ним доступ в «Снабжении».</p>
          <p><b>НИО.</b> Сдавайте заказы научного отдела — получите очки НИО и опыт. Очки идут на особое снабжение. <b>Контракты СБ</b> — убейте N врагов, получите опыт и ЕндКоины.</p>
          <p><b>Хроно.</b> Время сверх лимита смены копится в банке и тратится на ускорение до ×10, пока консоль открыта.
          <b>Реестр</b> показывает, что открыто, и даёт реструктуризацию: начать заново ради акций, которые ускоряют всё навсегда.</p>
          <p><b>Энергия.</b> Энергоблок делает энергоячейки — их тратят Фабрикатор, Оружейная, майнинг, Чёрный рынок, Имплантология и Мем-отдел.
          Кончились ячейки — эти отделы встают. Опасные работы энергоблока дают деньги ценой опыта, а разгон реактора может убить бойца.</p>
          <p><b>Рецепты НИО</b> покупаются за очки НИО в «Снабжении» и открывают новые работы: аномальный реактор, чипы модификации, оружие мк2,
          тёмные ритуалы, старшие импланты, квантовый прототип.</p>
          <p><b>Ящики</b> покупаются в «Снабжении» или выпадают (подарки — в праздничном коридоре) и открываются на складе. Там же — <b>закупка сырья</b> за КЕ со скидкой за объём.</p>
          <p><b>Бой.</b> Оружие бьёт ударом или ожогом (энергооружие), броня защищает от удара, а от ожога — вполовину, если вещь не даёт защиту от ожогов отдельно.
          Удача поднимает самый слабый удар, регенерация лечит в бою, яд и горение врагов бьют со временем. Компаньонов можно надеть стопкой:
          когда бойца ранят, один может сбежать — «Командование» (фокус опыта) удерживает их и чуть усиливает удар. Из боя с боссом не уйти,
          а после гибели боец приходит в себя с половиной здоровья. Враги роняют пачки КЕ (продаются по 1 КЕ) и иногда ключ-карты.</p>
          <p><b>Облигации</b> даёт реструктуризация — столько же, сколько акций, плюс по одной за каждую новую веху реестра. Их тратят в лавке облигаций.</p>
          <p><b>Особые отделы.</b> Оружейная ускоряется разнообразием рецептов, Пищеблок иногда делает «премиум»-блюда, Имплантология может выдать имплант классом выше,
          Мем-отдел быстро жжёт энергию. На 99-м уровне отдела продаётся плащ мастера.</p>
          <p><b>Клавиши.</b> 1–9, 0, −, = — отделы по порядку, F — бой, G — снаряжение, H — контракты СБ, R — НИО, T — хроно, K — реестр, O — облигации, S — склад, U — снабжение, ? — справка, Esc — выйти в консоль.</p>
          <p class="idle-dim">Спрайты фракции АнКо из сборки StarHorizon (Space Station 14), автор — Xigovir. Лицензия CLA StarHorizon:
          использовать их вне сайта фракции нельзя. <a href="${sprites}CREDITS.md" target="_blank" rel="noopener">Подробнее</a>.</p>
        </div>`;
    }

    /* ---------- отрисовка ---------- */

    function shapeOf(state) {
      const lv = LEVEL_SKILLS.map((skill) => shownLevel(state, skill.id)).join(',');
      const items = ['store', 'shop', 'gear', ...IDLE_SKILLS.map((skill) => skill.id)].includes(view) ? Object.keys(state.items).sort().join(',') : '';
      const eq = view === 'gear' ? JSON.stringify(state.eq) : '';
      const mastery = IDLE_SKILL[view]
        ? IDLE_ACTIONS.filter((action) => action.skill === view)
            .map((action) => idleMasteryOf(state.mastery[action.id]))
            .join(',')
        : '';
      const kits = IDLE_SKILL[view] ? `${state.stims[view]?.id ?? ''},${state.tools[view] ?? ''},${state.streak?.id ?? ''},${IDLE_SKILL[view] && view === 'smelting' ? Math.floor((state.streak?.n ?? 0) / 5) : ''}` : '';
      const extra = {
        research: () => `${JSON.stringify(state.bounty)},${state.rp},${Object.keys(state.bounty?.items ?? {}).map((id) => state.items[id] ?? 0)}`,
        hunting: () => `${JSON.stringify(state.hunt && { ...state.hunt, done: 0 })},${state.huntRolls},${state.fight?.zone ?? ''}`,
        chrono: () => `${state.speed},${idleSpeeds(state)}`,
        registry: () => `${Object.keys(state.seen.items).length},${Object.keys(state.seen.enemies).length},${JSON.stringify(state.opt)},${state.shares},${Object.keys(state.time).map((id) => Math.floor(state.time[id] / 60000))}`,
        shop: () => `${balance},${state.rp}`,
        bonds: () => `${state.bonds},${state.bondUps},${Math.floor(state.chrono / 3600000)},${JSON.stringify(state.milestones)},${idleNewMilestones(state)},${state.rp}`,
        combat: () => `${state.hunt?.enemy}`
      }[view];
      return [view, lv, state.up.join(','), items, eq, mastery, selected ?? '', JSON.stringify(factors), kits, extra ? extra() : '', JSON.stringify(state.opt), state.eq.pet?.id ?? '', state.look].join('|');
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
      for (const skill of LEVEL_SKILLS) {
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

      fullNumbers = state.opt.fullNumbers;
      $('[data-balance]').textContent = balance === null ? '…' : fmt(balance);
      const navNext = `${view}|${IDLE_SKILLS.map((skill) => shownLevel(state, skill.id)).join(',')}|${combatLevel(state)}|${state.act?.id ?? ''}|${state.fight ? 1 : 0}|${Object.keys(state.items).length}|${idleBankSize(state)}|${state.up.length}|${state.rp}|${state.speed}|${hours(state.chrono)}|${state.shares}|${state.hunt?.done}/${state.hunt?.need}`;
      if (navNext !== navShape) {
        navShape = navNext;
        nav.innerHTML = navHtml(state);
      }

      const next = shapeOf(state);
      if (next !== shape) {
        shape = next;
        const skill = IDLE_SKILL[view];
        const screens = {
          combat: combatHtml,
          gear: gearHtml,
          research: researchHtml,
          hunting: huntingHtml,
          chrono: chronoHtml,
          registry: registryHtml,
          bonds: bondsHtml,
          store: storeHtml,
          shop: shopHtml,
          help: helpHtml
        };
        main.innerHTML = skill ? skillHtml(state, skill) : screens[view](state);
      }
      if (view === 'combat') paintCombat(state);
      update(state);
    }

    /** Меняет только числа и полоски, без перестройки экрана. */
    function update(state = current()) {
      const now = state.g; // все отметки времени работы и боя — на игровых часах
      const action = state.act ? IDLE_ACTIONS.find((a) => a.id === state.act.id) : null;
      const time = action ? idleActionTime(state, action) : 0;
      const part = action ? Math.min(1, (now - state.act.since) / time) : 0;

      const status = $('[data-now]');
      const fight = state.fight;
      const stats = idleStats(state);
      const statusNext = `${fight ? `fight|${fight.zone ?? fight.boss}|${fight.enemy ?? ''}` : (action?.id ?? '')}|${state.speed}`;
      if (statusShape !== statusNext) {
        statusShape = statusNext;
        const place = fight ? (fight.boss ? IDLE_ENEMIES[fight.boss].name : IDLE_ZONES.find((zone) => zone.id === fight.zone).name) : '';
        status.innerHTML = fight
          ? `${img(fight.enemy ? `mob-${fight.enemy}` : 'skill-combat')}<span>Бой: <b>${esc(place)}</b>${fight.enemy ? ` — ${esc(IDLE_ENEMIES[fight.enemy].name)}` : ''}</span><span class="idle-bar hp"><i data-nowbar></i></span>`
          : action
            ? `${img(firstOut(action))}<span>${esc(IDLE_SKILL[action.skill].verb)}: <b>${esc(action.name)}</b></span><span class="idle-bar"><i data-nowbar></i></span>`
            : '<span class="idle-dim">смена стоит — выберите работу или бой</span>';
        if (state.speed > 1) status.insertAdjacentHTML('beforeend', `<span class="idle-tag good" data-speedtag>${speedName(state.speed)}</span>`);
      }
      const speedTag = status.querySelector('[data-speedtag]');
      if (speedTag) speedTag.hidden = !(state.chrono > 0);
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
      const pets = main.querySelector('[data-pets]');
      if (pets) pets.textContent = `×${qty(state.eq.pet?.n ?? 0)}`;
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
        const why = idleCannotStart(state, mine);
        card.classList.toggle('short', can < 1 && !on);
        if (on && why === 'hurt') label.textContent = '⏸ боец ранен — ждём, пока отлежится';
        else label.textContent = on ? `▶ идёт · ещё ${seconds(Math.max(0, time - (now - state.act.since)))}${can !== Infinity ? ` · хватит на ${qty(can)}` : ''}` : can < 1 ? 'нет материалов' : '';
      });
      main.querySelectorAll('[data-stimn]').forEach((label) => {
        label.textContent = qty(state.stims[label.dataset.stimn]?.n ?? 0);
      });
      const streak = main.querySelector('[data-streak]');
      if (streak) streak.textContent = qty(state.streak?.n ?? 0);
      main.querySelectorAll('[data-hunttext]').forEach((label) => {
        label.textContent = state.hunt ? `${state.hunt.done} / ${state.hunt.need}` : '';
      });
      const huntBar = main.querySelector('[data-hunt]');
      if (huntBar && state.hunt) huntBar.style.width = pct(state.hunt.done / state.hunt.need);
      const chronoBar = main.querySelector('[data-chronobar]');
      if (chronoBar) chronoBar.style.width = pct(state.chrono / idleChronoMax(state));
      const chronoText = main.querySelector('[data-chronotext]');
      if (chronoText) chronoText.textContent = `${duration(state.chrono)} / ${duration(idleChronoMax(state))}`;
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
        if (text) {
          if (to <= from) text.textContent = `${qty(xp)} опыта · максимум${state.opt.virtual ? ` (вирт. ${idleVirtualLevelOf(xp)})` : ''}`;
          else text.textContent = state.opt.xpLeft ? `осталось ${qty(to - xp)} опыта до ур. ${level + 1}` : `${qty(xp)} / ${qty(to)} опыта`;
        }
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
        ? `<p class="bad">Боец погиб${report.died.enemy ? ` (${esc(IDLE_ENEMIES[report.died.enemy].name)})` : report.died.action ? ' (разгон реактора)' : ''}${report.died.item ? `, потеряно: ${esc(IDLE_ITEMS[report.died.item].name)}` : ''}.</p>`
        : '';
      if (report.died) deaths = null; // смерть уже показана в отчёте
      modal.innerHTML = `<div class="idle-dialog"><h2>Пока вас не было — ${duration(report.away)}</h2>
        <ul class="idle-report">${kills.join('')}${loot.join('')}${lines.join('')}${xp.join('')}</ul>
        ${report.pet ? `<p class="good">Найден компаньон: ${esc(IDLE_ITEMS[report.pet].name)}!</p>` : ''}
        ${report.lost ? `<p class="bad">Мешок добычи переполнился: пропало ${qty(report.lost)} шт.</p>` : ''}
        ${died}
        ${report.stopped && report.stopped !== 'death' ? `<p class="bad">${STOPPED[report.stopped]}</p>` : ''}
        ${report.failed ? `<p class="bad">Обвалов в шахте: ${qty(report.failed)}.</p>` : ''}
        ${report.hurt ? `<p class="bad">Боец потерял на работе ${qty(report.hurt)} ОЗ${report.rested ? `, отлёживался ${qty(report.rested)} раз` : ''}.</p>` : ''}
        ${report.hunts ? `<p class="good">Выполнено контрактов СБ: ${qty(report.hunts)}.</p>` : ''}
        ${report.eaten ? `<p class="idle-dim">Автодоктор лечил бойца: ${qty(report.eaten)} раз.</p>` : ''}
        ${report.dot ? `<p class="bad">Яд и горение: −${qty(report.dot)} ОЗ.</p>` : ''}
        ${report.fled ? `<p class="bad">Сбежало компаньонов: ${qty(report.fled)}.</p>` : ''}
        ${report.premium ? `<p class="good">«Премиум»-блюд: ${qty(report.premium)}.</p>` : ''}
        ${report.tierUp ? `<p class="good">Имплантов классом выше: ${qty(report.tierUp)}.</p>` : ''}
        ${report.wasted ? `<p class="bad">Склад был полон: пропало ${qty(report.wasted)} шт.</p>` : ''}
        ${report.daily ? `<p class="good">Премия за возвращение на смену: +${duration(report.daily)} в хроно-банк (раз в сутки).</p>` : ''}
        ${report.banked ? `<p class="good">В хроно-банк ушло ${duration(report.banked)} — потратьте их на ускорение (экран «Хроно»).</p>` : ''}
        ${report.capped && !report.banked ? '<p class="idle-dim">Смена шла не всё время, а хроно-банк полон.</p>' : ''}
        <button type="button" class="idle-btn hot" data-modal-close>Принять смену</button></div>`;
      modal.hidden = false;
    }

    function showReset() {
      modal.innerHTML = `<div class="idle-dialog"><h2>Полный сброс смены</h2>
        <p class="bad">Пропадёт всё: уровни, склад, снаряжение, снабжение, акции, облигации, реестр и хроно-банк.</p>
        <p class="idle-dim">Останутся настройки и внешность бойца. Баланс КЕ общий для консоли и не трогается. Отменить сброс нельзя.</p>
        <div class="idle-sell-buttons"><button type="button" class="idle-btn" data-modal-close>Отмена</button>
        <button type="button" class="idle-btn hot" data-reset-confirm>Да, сбросить всё</button></div></div>`;
      modal.hidden = false;
    }

    function showPrestige() {
      const state = current();
      const gain = idlePrestigeGain(state);
      modal.innerHTML = `<div class="idle-dialog"><h2>Реструктуризация</h2>
        <p>Смена начнётся заново: уровни, склад, мешок добычи, снаряжение, снабжение, мастерство и очки НИО пропадут.</p>
        <p>Взамен: <b class="good">+${gain}</b> привилегированных акций — всего ${state.shares + gain}, это <b class="good">+${(state.shares + gain) * 2}%</b> к опыту и скорости всех работ навсегда.</p>
        <p class="idle-dim">Баланс КЕ, реестр, хроно-банк и настройки сохранятся.</p>
        <div class="idle-sell-buttons"><button type="button" class="idle-btn" data-modal-close>Отмена</button>
        <button type="button" class="idle-btn hot" data-prestige-confirm>Начать заново</button></div></div>`;
      modal.hidden = false;
    }

    function showDeath(death) {
      modal.innerHTML = `<div class="idle-dialog"><h2>Боец погиб</h2>
        <p>${death.enemy ? `${img(`mob-${death.enemy}`, 'big')} ${esc(IDLE_ENEMIES[death.enemy].name)} оказался сильнее.` : death.action ? 'Реактор не выдержал разгона.' : 'Бой проигран.'}</p>
        <p>${death.item ? `Потеряно снаряжение: ${img(death.item)} <b>${esc(IDLE_ITEMS[death.item].name)}</b>.` : 'Терять было нечего.'}</p>
        <p class="idle-dim">Боец очнулся в медотсеке с половиной здоровья. Наденьте броню получше, возьмите аптечки или выберите зону полегче.</p>
        <button type="button" class="idle-btn hot" data-modal-close>Понятно</button></div>`;
      modal.hidden = false;
    }

    /* ---------- ввод ---------- */

    root.addEventListener('click', async (event) => {
      event.stopPropagation(); // клик по окну не должен уводить фокус в терминал
      const target = event.target.closest('button, a');
      if (!target || target.disabled) return;
      if (target.tagName === 'A') return;
      const info = event.target.closest('[data-chances]');
      if (info && target.contains(info) && info !== target) {
        tick();
        showChances(info.dataset.chances); // «i» на карточке работы
        return;
      }
      tick();
      const { dataset } = target;
      if ('close' in dataset) finish();
      else if ('modalClose' in dataset) {
        modal.hidden = true;
        if ('log' in dataset) await act('log');
        else if (current().log < IDLE_LOG) showChangelog(current().log); // после отчёта — что нового
      } else if (dataset.chances) showChances(dataset.chances);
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
      } else if (dataset.stim || dataset.tool) {
        const kind = dataset.stim ? 'stim' : 'tool';
        if (await act(kind, { skill: dataset.skill, item: dataset[kind] })) toast(`Поставлено: ${IDLE_ITEMS[dataset[kind]].name}`, 'good');
      } else if (dataset.stimOff) {
        await act('stim', { skill: dataset.stimOff });
      } else if (dataset.toolOff) {
        await act('tool', { skill: dataset.toolOff });
      } else if (dataset.bounty) {
        const result = await act('bounty', dataset.bounty === 'reroll' ? { reroll: true } : {});
        if (result?.got) toast(`Заказ сдан: +${qty(result.got.xp.research ?? 0)} опыта НИО`, 'good');
      } else if ('hunt' in dataset) {
        await act('hunt');
      } else if (dataset.speed) {
        await act('speed', { speed: Number(dataset.speed) });
      } else if (dataset.option) {
        await act('option', { key: dataset.option, value: !current().opt[dataset.option] });
      } else if (dataset.look) {
        await act('look', { look: Number(dataset.look) });
      } else if ('reset' in dataset) {
        showReset();
      } else if ('resetConfirm' in dataset) {
        modal.hidden = true;
        if (await act('reset', { confirm: 'СБРОС' })) {
          toast('Смена сброшена', 'good');
          deaths = base.deaths;
          lastFight = '';
          switchView('mining');
        }
      } else if ('prestige' in dataset) {
        showPrestige();
      } else if ('prestigeConfirm' in dataset) {
        modal.hidden = true;
        if (await act('prestige', { confirm: true })) {
          toast(`Реструктуризация проведена: акций ${base.shares}`, 'good');
          deaths = base.deaths;
          lastFight = '';
          switchView('mining');
        }
      } else if (dataset.open) {
        const result = await act('open', { item: dataset.open, qty: dataset.n === 'all' ? 'all' : 1 });
        if (result?.got) {
          const got = Object.entries(result.got.items).map(([id, n]) => `${IDLE_ITEMS[id].name} ×${qty(n)}`);
          toast(`Из ящика: ${got.join(', ') || 'ничего не влезло'}`, 'good');
        }
      } else if (dataset.supply) {
        const result = await act('supply', { item: dataset.supply, qty: Number(dataset.n) });
        if (result?.supplied) toast(`Закуплено: ${IDLE_ITEMS[result.supplied.item].name} ×${qty(result.supplied.qty)} за ${qty(result.supplied.cost)} КЕ`, 'good');
      } else if (dataset.bond) {
        const skill = main.querySelector('[data-bondskill]')?.value ?? '';
        const result = await act('bond', { id: dataset.bond, skill });
        if (result?.bond) {
          const bond = IDLE_BONDS.find((entry) => entry.id === dataset.bond);
          const extra = result.bond.level ? `: ${SKILL_NAME(result.bond.skill)} — ур. ${result.bond.level}` : result.bond.skill ? `: открыт отдел «${SKILL_NAME(result.bond.skill)}»` : '';
          toast(`${bond.name}${extra}`, 'good');
        }
      } else if (dataset.buy && 'chain' in dataset) {
        const result = await act('buy', { upgrade: dataset.buy, chain: true });
        if (result?.chain) toast(`Куплено по цепочке: ${result.chain.map((id) => IDLE_UPGRADES.find((up) => up.id === id).name).join(' → ')}`, 'good');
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
      const next = VIEW_CODES[event.code];
      if (next) {
        event.preventDefault();
        event.stopPropagation();
        switchView(next);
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
      LEVEL_SKILLS.forEach((skill) => {
        levels[skill.id] = idleSkillLevel(state, skill.id);
      });
      deaths = state.deaths;
      if (state.act) view = IDLE_ACTIONS.find((a) => a.id === state.act.id)?.skill ?? view;
      if (state.fight) view = 'combat';
      paint();
      if (first.report) showReport(first.report);
      else if (state.log < IDLE_LOG) showChangelog(state.log);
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

/**
 * «АнКо Idle: смена на станции» — idle-игра консоли (команда `idle`).
 * Отделы станции добывают и перерабатывают ресурсы, склад продаётся за крипто-енды (КЕ) на общий баланс.
 * Прогресс считает сервер (worker/src/idle.js + /api/idle): смена идёт, даже когда консоль закрыта.
 * Здесь — окно поверх терминала со спрайтами из StarHorizon (SS14) и те же расчёты, чтобы полоски шли плавно.
 */

import { c } from './ansi';
import { errorText, fmt } from './tui';
import {
  IDLE_ACTIONS,
  IDLE_ITEMS,
  IDLE_SKILL,
  IDLE_SKILLS,
  IDLE_UPGRADES,
  idleActionTime,
  idleAffordable,
  idleCannotBuy,
  idleCleanState,
  idleItemPrice,
  idleOfflineCap,
  idleSettle,
  idleSkillLevel,
  idleXpFor
} from '../../../worker/src/idle.js';

const SYNC_MS = 30000; // как часто сверяться с сервером
const TICK_MS = 200;

const ERRORS = {
  'idle-level': 'Не хватает уровня отдела.',
  'idle-materials': 'Не хватает материалов на складе.',
  'idle-items': 'На складе нет столько.',
  'idle-owned': 'Уже куплено.',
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

const VIEWS = [...IDLE_SKILLS.map((skill) => skill.id), 'store', 'shop', 'help'];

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
      const result = await call('POST', `/api/idle/${path}`, body);
      busy = false;
      if (result.error) toast(errorOf(result.error), 'bad');
      shape = '';
      navShape = '';
      paint();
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
      const extra = [
        ['store', 'skill-store', 'Склад'],
        ['shop', 'skill-shop', 'Снабжение'],
        ['help', 'skill-help', 'Справка']
      ].map(
        ([id, icon, name], i) =>
          `<button type="button" class="idle-tab idle-tab-extra${view === id ? ' on' : ''}" data-view="${id}" title="${IDLE_SKILLS.length + i + 1}">${img(icon)}<span class="idle-tab-name">${name}</span></button>`
      );
      return skills.join('') + '<hr>' + extra.join('');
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
        const outValue = Object.entries(action.out).reduce((sum, [id, n]) => sum + idleItemPrice(id, factors) * n, 0);
        return `<button type="button" class="idle-card${locked ? ' locked' : ''}" data-action="${action.id}">
          <span class="idle-card-img">${img(product, 'big')}</span>
          <span class="idle-card-body">
            <span class="idle-card-name">${esc(action.name)}</span>
            ${
              locked
                ? `<span class="idle-lock">нужен уровень ${action.level}</span>`
                : `<span class="idle-card-meta">${seconds(idleActionTime(state, action))} · ${action.xp} опыта · ≈ ${price(outValue)} КЕ</span>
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
          <p class="idle-dim">Нажмите на товар, чтобы продать его за КЕ. Всё вместе стоит <b data-worth>${price(worth)}</b> КЕ, заработано за смены: <b>${qty(state.earned)}</b> КЕ.</p></div></section>
        <div class="idle-store">${body}</div>
        <div class="idle-sell" data-sell></div>`;
    }

    function sellHtml(state) {
      if (!selected || !state.items[selected]) return '';
      const have = state.items[selected];
      const each = idleItemPrice(selected, factors);
      const button = (n, label) =>
        n >= 1 && n <= have ? `<button type="button" class="idle-btn" data-sell-qty="${n}">${label}<small>${price(each * n)} КЕ</small></button>` : '';
      return `${img(selected, 'big')}<div><b>${esc(IDLE_ITEMS[selected].name)}</b><br><span class="idle-dim">на складе ${qty(have)} · ${price(each)} КЕ за штуку</span></div>
        <div class="idle-sell-buttons">${button(1, '×1')}${button(10, '×10')}${button(100, '×100')}${have > 1 ? `<button type="button" class="idle-btn hot" data-sell-qty="all">Всё<small>${price(each * have)} КЕ</small></button>` : ''}</div>`;
    }

    function shopHtml(state) {
      const cards = IDLE_UPGRADES.map((up) => {
        const why = idleCannotBuy(state, up);
        const skill = up.skill ? IDLE_SKILL[up.skill] : null;
        const effect = up.offline ? `смена идёт без вас до ${up.offline / 3600000} ч` : `−${Math.round((1 - up.speed) * 100)}% ко времени: ${esc(skill.name)}`;
        const need = up.skill ? `<span class="${idleSkillLevel(state, up.skill) >= up.level ? '' : 'short'}">ур. ${up.level} (${esc(skill.name)})</span>` : '';
        const owned = why === 'owned';
        const poor = balance !== null && balance < up.cost;
        return `<div class="idle-up${owned ? ' owned' : ''}">
          ${img(`up-${up.id}`, 'big')}
          <div class="idle-up-body"><b>${esc(up.name)}</b><span class="idle-small">${effect}</span>
            <span class="idle-card-io">${need}${needsHtml(state, up.items)}<span class="idle-need${poor ? ' short' : ''}"><b>${qty(up.cost)}</b>&nbsp;КЕ</span></span></div>
          <button type="button" class="idle-btn${owned ? '' : ' hot'}" data-buy="${up.id}" ${owned || why || poor ? 'disabled' : ''}>${owned ? 'Куплено' : 'Купить'}</button>
        </div>`;
      });
      return `<section class="idle-head flat"><div class="idle-head-text"><h2>Снабжение</h2>
        <p class="idle-dim">Инструменты и машины для отделов. Платите КЕ с общего баланса и материалами со склада. Сейчас смена идёт без вас до ${idleOfflineCap(state) / 3600000} ч.</p></div></section>
        <div class="idle-ups">${cards.join('')}</div>`;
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
          компаний на бирже: руда — за Star Minerals, металлы — за Star Ardon, флора и еда — за Subea, платы — за Galax Automatics, ЕндКоины — за EndiCoin.</p>
          <p><b>Клавиши.</b> 1–${IDLE_SKILLS.length} — отделы, ${IDLE_SKILLS.length + 1} — склад, ${IDLE_SKILLS.length + 2} — снабжение, Esc — выйти в консоль.</p>
          <p class="idle-dim">Спрайты фракции АнКо из сборки StarHorizon (Space Station 14), автор — Xigovir. Лицензия CLA StarHorizon:
          использовать их вне сайта фракции нельзя. <a href="${sprites}CREDITS.md" target="_blank" rel="noopener">Подробнее</a>.</p>
        </div>`;
    }

    /* ---------- отрисовка ---------- */

    function shapeOf(state) {
      const lv = IDLE_SKILLS.map((skill) => idleSkillLevel(state, skill.id)).join(',');
      const items = view === 'store' || view === 'shop' ? Object.keys(state.items).sort().join(',') : '';
      return [view, lv, state.up.join(','), items, selected ?? '', JSON.stringify(factors), view === 'shop' ? balance : ''].join('|');
    }

    function paint() {
      if (closed || !base) return;
      const state = current();

      // новые уровни — поздравление
      for (const skill of IDLE_SKILLS) {
        const level = idleSkillLevel(state, skill.id);
        if (levels[skill.id] && level > levels[skill.id]) toast(`${skill.name}: уровень ${level}!`, 'good');
        levels[skill.id] = level;
      }

      $('[data-balance]').textContent = balance === null ? '…' : fmt(balance);
      const navNext = `${view}|${IDLE_SKILLS.map((skill) => idleSkillLevel(state, skill.id)).join(',')}|${state.act?.id ?? ''}`;
      if (navNext !== navShape) {
        navShape = navNext;
        nav.innerHTML = navHtml(state);
      }

      const next = shapeOf(state);
      if (next !== shape) {
        shape = next;
        const skill = IDLE_SKILL[view];
        main.innerHTML = skill ? skillHtml(state, skill) : view === 'store' ? storeHtml(state) : view === 'shop' ? shopHtml(state) : helpHtml();
      }
      update(state);
    }

    /** Меняет только числа и полоски, без перестройки экрана. */
    function update(state = current()) {
      const now = serverNow();
      const action = state.act ? IDLE_ACTIONS.find((a) => a.id === state.act.id) : null;
      const time = action ? idleActionTime(state, action) : 0;
      const part = action ? Math.min(1, (now - state.act.since) / time) : 0;

      const status = $('[data-now]');
      if (statusShape !== (action?.id ?? '')) {
        statusShape = action?.id ?? '';
        status.innerHTML = action
          ? `${img(firstOut(action))}<span>${esc(IDLE_SKILL[action.skill].verb)}: <b>${esc(action.name)}</b></span><span class="idle-bar"><i data-nowbar></i></span>`
          : '<span class="idle-dim">смена стоит — выберите работу</span>';
      }
      const nowBar = status.querySelector('[data-nowbar]');
      if (nowBar) nowBar.style.width = `${(part * 100).toFixed(1)}%`;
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
      const xp = Object.entries(report.xp).map(([id, n]) => `<li>${img(`skill-${id}`)}<span>${esc(IDLE_SKILL[id].name)}: опыт</span><b class="good">+${qty(n)}</b></li>`);
      modal.innerHTML = `<div class="idle-dialog"><h2>Пока вас не было — ${duration(report.away)}</h2>
        <ul class="idle-report">${lines.join('')}${xp.join('')}</ul>
        ${report.stopped ? '<p class="bad">Смена остановилась: кончились материалы.</p>' : ''}
        ${report.capped ? '<p class="idle-dim">Смена шла не всё время: без вас она работает ограниченно (см. «Снабжение»).</p>' : ''}
        <button type="button" class="idle-btn hot" data-modal-close>Принять смену</button></div>`;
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
        if (base.act?.id === dataset.action && current().act) await act('stop');
        else await act('start', { action: dataset.action });
      } else if (dataset.item) {
        selected = selected === dataset.item ? null : dataset.item;
        shape = '';
        paint();
      } else if (dataset.sellQty) {
        const amount = dataset.sellQty === 'all' ? 'all' : Number(dataset.sellQty);
        const result = await act('sell', { item: selected, qty: amount });
        if (result?.sold) toast(`Продано: ${IDLE_ITEMS[result.sold.item].name} ×${qty(result.sold.qty)} → +${qty(result.sold.payout)} КЕ`, 'good');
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
      const digit = Number(event.key);
      if (Number.isInteger(digit) && digit >= 1 && digit <= VIEWS.length) {
        event.preventDefault();
        event.stopPropagation();
        switchView(VIEWS[digit - 1]);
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
        shell.println(action ? `${c.grey('Смена продолжается:')} ${c.amber(`${IDLE_SKILL[action.skill].verb.toLowerCase()} — ${action.name}`)}${c.grey('. Вернуться: idle')}` : c.grey('Смена остановлена. Вернуться: idle'));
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
      IDLE_SKILLS.forEach((skill) => {
        levels[skill.id] = idleSkillLevel(state, skill.id);
      });
      if (state.act) view = IDLE_ACTIONS.find((a) => a.id === state.act.id)?.skill ?? view;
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

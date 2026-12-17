/**
 * Phones: the console is driven by taps instead of typing.
 * Two tabs under the terminal — «Терминал» and «Команды». A tapped command (with its arguments
 * picked from lists) is typed into the terminal letter by letter and run. Questions the console asks
 * get answer buttons; full-screen programs (биржа, казино, игры) get an on-screen keypad.
 */

import { ESC } from './ansi';

export const isPhone = () => window.matchMedia('(pointer: coarse) and (max-width: 820px)').matches;

const KEYS = {
  up: `${ESC}[A`,
  down: `${ESC}[B`,
  right: `${ESC}[C`,
  left: `${ESC}[D`
};

const ALIASES = new Set(['dir', 'type', 'open', 'find', 'cls', 'exit', '?', 'inbox', 'home']);

const quote = (value) => (/\s/.test(value) ? `"${value}"` : value);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(label, onTap, className = '') {
  const node = el('button', `rp-m-btn ${className}`.trim(), label);
  node.type = 'button';
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    onTap();
  });
  return node;
}

/** A key that repeats while held (arrows, W A S D in real-time games). */
function holdKey(label, send, className = '') {
  const node = el('button', `rp-m-btn rp-m-key ${className}`.trim(), label);
  node.type = 'button';
  let timer = 0;
  const stop = () => {
    clearInterval(timer);
    timer = 0;
  };
  node.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    send();
    stop();
    timer = setInterval(send, 140);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) node.addEventListener(type, stop);
  node.addEventListener('click', (event) => event.stopPropagation());
  return node;
}

/**
 * Argument pickers. Each step returns `{ title, options }` (options: `{ label, value }`, a value of null
 * skips the argument), or `{ text }` when only the keyboard will do.
 */
function argSteps(shell) {
  const letters = async () => {
    const rows = (await shell.mailRows()) ?? [];
    return rows.map((letter, i) => ({ label: `${letter.read ? '' : '● '}${i + 1}. ${letter.from} — ${letter.subject}`, value: String(i + 1) }));
  };
  const staff = (title) => async () => ({ title, options: await shell.staffChoices() });

  return {
    cat: [() => ({ title: 'Файл', browse: 'file' })],
    cd: [() => ({ title: 'Каталог', browse: 'dir' })],
    ls: [],
    search: [() => ({ text: 'Слово для поиска' })],
    auth: [() => ({ text: 'Ключевое слово' })],
    mail: [async () => ({ title: 'Письмо', options: [{ label: 'Весь список', value: null }, ...(await letters())] })],
    reply: [async () => ({ title: 'Ответить на письмо', options: await letters() })],
    delmail: [async () => ({ title: 'Удалить письмо', options: await letters() })],
    send: [staff('Кому')],
    pay: [
      staff('Кому перевести'),
      () => ({
        title: 'Сумма, КЕ',
        options: [10, 50, 100, 500, 1000, 5000].map((sum) => ({ label: `${sum} КЕ`, value: String(sum) })),
        text: 'Другая сумма'
      })
    ],
    setname: [async () => ({ title: 'Чьё имя', options: [{ label: 'Своё', value: null }, ...(await shell.staffChoices())] })],
    adduser: [],
    promote: [staff('Кого повысить'), () => ({ title: 'Уровень', options: [{ label: 'На один', value: null }], text: 'Указать уровень' })],
    demote: [staff('Кого понизить'), () => ({ title: 'Уровень', options: [{ label: 'На один', value: null }], text: 'Указать уровень' })],
    transfer: [staff('Кого перевести')],
    resetpass: [staff('Чей пароль сменить')],
    fire: [staff('Кого уволить')],
    sound: [
      () => ({
        title: 'Громкость',
        options: [
          { label: 'Выкл', value: 'off' },
          { label: 'Вкл', value: 'on' },
          ...[25, 50, 75, 100].map((level) => ({ label: `${level}%`, value: String(level) }))
        ]
      })
    ],
    play: [() => ({ title: 'Игра', options: [{ label: 'Взлом (hack)', value: 'hack' }] })],
    help: [],
    marketedit: [() => ({ text: 'Параметры' })]
  };
}

export function mountMobile(shell, windowEl, root) {
  windowEl.classList.add('rp-mobile');

  const strip = el('div', 'rp-m-strip');
  const panel = el('div', 'rp-m-panel');
  panel.hidden = true;
  const tabs = el('nav', 'rp-m-tabs');
  const termTab = button('▣ Терминал', () => showTab('term'));
  const cmdTab = button('☰ Команды', () => showTab('cmds'));
  tabs.append(termTab, cmdTab);
  root.append(panel); // over the terminal, so the terminal keeps its size
  windowEl.append(strip, tabs);

  const steps = argSteps(shell);
  let tab = 'term';
  let picking = null; // { name, args, step } while arguments are being chosen
  let hotkeyTimer = 0;
  let renderId = 0;

  function showTab(next) {
    tab = next;
    picking = null;
    panel.hidden = tab !== 'cmds';
    termTab.classList.toggle('is-on', tab === 'term');
    cmdTab.classList.toggle('is-on', tab === 'cmds');
    render();
  }

  function keyboard(prefill = '') {
    showTab('term');
    if (prefill) void shell.typeIn(prefill, { submit: false });
    shell.term.focus();
  }

  function run(text) {
    showTab('term');
    void shell.typeIn(text);
  }

  /* ---------- the «Команды» tab ---------- */

  function commandList() {
    const reach = shell.user?.level ?? 0;
    const seen = new Set();
    const groups = new Map();
    for (const [name, command] of Object.entries(shell.commands)) {
      if (seen.has(command) || command.hidden || ALIASES.has(name) || /[^a-z]/.test(name)) continue;
      seen.add(command);
      if (command.auth && !shell.user) continue;
      const level = shell.commandLevel(command);
      if (level > reach) continue;
      groups.set(level, [...(groups.get(level) ?? []), { name, command }]);
    }
    return [...groups.entries()].sort(([a], [b]) => a - b);
  }

  function renderCommands() {
    panel.replaceChildren();
    if (shell.mode !== 'prompt') {
      panel.append(el('p', 'rp-m-note', 'Терминал занят — дождитесь окончания или ответьте на вопрос во вкладке «Терминал».'));
      return;
    }
    if (picking) {
      void renderPick();
      return;
    }
    for (const [level, list] of commandList()) {
      const title = level === 0 ? 'Для всех' : `${shell.levelName(level)} (L${level}+)`;
      panel.append(el('h3', 'rp-m-group', title));
      const box = el('div', 'rp-m-list');
      for (const { name, command } of list) {
        const item = button('', () => choose(name));
        item.classList.add('rp-m-cmd');
        item.append(el('b', '', name), el('span', '', command.desc ?? ''));
        box.append(item);
      }
      panel.append(box);
    }
  }

  function choose(name) {
    const plan = steps[name];
    if (!plan || plan.length === 0) {
      run(name);
      return;
    }
    picking = { name, args: [], step: 0, dir: shell.cwd };
    render();
  }

  function advance(value) {
    if (value != null) picking.args.push(quote(value));
    picking.step += 1;
    // a skipped optional argument ends the line: the next ones would land in its place
    if (value == null || picking.step >= steps[picking.name].length) {
      run([picking.name, ...picking.args].join(' '));
      return;
    }
    render();
  }

  async function renderPick() {
    const id = ++renderId;
    const { name, args } = picking;
    const head = el('div', 'rp-m-pickhead');
    head.append(
      button('◄ Назад', () => {
        picking = null;
        render();
      }),
      el('code', '', [name, ...args].join(' '))
    );
    panel.append(head);
    const loading = el('p', 'rp-m-note', 'Загрузка…');
    panel.append(loading);

    const spec = await steps[name][picking.step]();
    if (id !== renderId || !picking) return;
    loading.remove();

    if (spec.title) panel.append(el('h3', 'rp-m-group', spec.title));
    const box = el('div', 'rp-m-list');
    panel.append(box);

    if (spec.browse) {
      const { folders, files } = shell.fs.list(picking.dir);
      if (picking.dir !== '/') {
        box.append(button('↰ ..', () => {
          picking.dir = picking.dir.replace(/\/[^/]+$/, '') || '/';
          render();
        }, 'rp-m-dir'));
      }
      if (spec.browse === 'dir') box.append(button(`✓ Перейти сюда: ${picking.dir}`, () => advance(picking.dir), 'rp-m-ok'));
      for (const folder of folders) {
        box.append(button(`▸ ${folder}/`, () => {
          picking.dir = picking.dir === '/' ? `/${folder}` : `${picking.dir}/${folder}`;
          render();
        }, 'rp-m-dir'));
      }
      if (spec.browse === 'file') {
        for (const file of files) {
          const open = shell.canRead(file);
          const item = button('', () => advance(file.path), open ? '' : 'rp-m-locked');
          item.classList.add('rp-m-cmd');
          item.append(el('b', '', `${open ? '' : '✗ '}${file.path.split('/').pop()}`), el('span', '', file.title ?? ''));
          box.append(item);
        }
        if (!files.length && !folders.length) box.append(el('p', 'rp-m-note', '(пусто)'));
      }
      return;
    }

    for (const option of spec.options ?? []) box.append(button(option.label, () => advance(option.value)));
    if (spec.options && spec.options.length === 0) box.append(el('p', 'rp-m-note', 'Нечего выбрать.'));
    if (spec.text) {
      box.append(
        button(`⌨ ${spec.text}`, () => {
          const line = `${[name, ...picking.args].join(' ')} `;
          keyboard(line);
        }, 'rp-m-ok')
      );
    }
  }

  /* ---------- the strip under the terminal ---------- */

  const send = (key) => shell.handleData(key);

  function hotkeys() {
    const text = shell.screen?.innerText ?? '';
    const found = new Map();
    if (/W\s*A\s*S\s*D/.test(text)) for (const key of 'WASD') found.set(key, key);
    for (const match of text.matchAll(/(?:^|[\s·(|,])([A-ZА-Я0-9])\s+[—–-]\s+([а-яё]+)/gmu)) {
      if (!found.has(match[1])) found.set(match[1], match[2]);
      if (found.size >= 10) break;
    }
    return found;
  }

  function renderKeys() {
    const pad = el('div', 'rp-m-pad');
    pad.append(
      holdKey('←', () => send(KEYS.left)),
      holdKey('↑', () => send(KEYS.up)),
      holdKey('↓', () => send(KEYS.down)),
      holdKey('→', () => send(KEYS.right)),
      button('Enter', () => send('\r'), 'rp-m-ok'),
      button('Esc', () => send(ESC)),
      button('Tab', () => send('\t')),
      button('Пробел', () => send(' ')),
      button('⌫', () => send('\x7f'))
    );
    const letters = el('div', 'rp-m-row');
    for (const [key, hint] of hotkeys()) {
      const node = /[WASD]/.test(key) && hint === key ? holdKey(key, () => send(key.toLowerCase())) : button(`${key} ${hint}`, () => send(key.toLowerCase()));
      letters.append(node);
    }
    letters.append(button('⌨', () => shell.term.focus()));
    strip.append(pad, letters);
  }

  async function renderAsk() {
    const id = ++renderId;
    const row = el('div', 'rp-m-row');
    strip.append(row);
    const { choices } = shell.askState;
    const list = typeof choices === 'function' ? await choices() : choices;
    if (id !== renderId || shell.mode !== 'ask') return;
    for (const choice of list ?? []) row.append(button(choice.label, () => void shell.typeIn(choice.value)));
    row.append(button('⌨ Ввести', () => shell.term.focus(), 'rp-m-ok'), button('✕ Отмена', () => send('\x03')));
  }

  function renderPrompt() {
    const row = el('div', 'rp-m-row');
    if (!shell.user) row.append(button('login', () => run('login'), 'rp-m-ok'));
    row.append(button('help', () => run('help')));
    if (shell.user) {
      row.append(button('ls', () => run('ls')), button('mail', () => run('mail')), button('wallet', () => run('wallet')));
    }
    row.append(button('clear', () => run('clear')), button('⌨', () => shell.term.focus()));
    strip.append(row);
  }

  function renderStrip() {
    renderId += 1;
    strip.replaceChildren();
    clearInterval(hotkeyTimer);
    hotkeyTimer = 0;
    const idleOpen = Boolean(document.querySelector('.rp-idle'));
    strip.hidden = idleOpen; // the shift window has its own buttons
    tabs.hidden = idleOpen;
    if (idleOpen) return;

    const mode = shell.mode;
    if (mode === 'keys') {
      renderKeys();
      // a program redraws its own hints: re-read them now and then
      let last = [...hotkeys().keys()].join();
      hotkeyTimer = setInterval(() => {
        const now = [...hotkeys().keys()].join();
        if (now !== last) {
          last = now;
          renderStrip();
        }
      }, 600);
    } else if (mode === 'ask') void renderAsk();
    else if (mode === 'prompt') renderPrompt();
    else {
      const row = el('div', 'rp-m-row');
      row.append(button('⏩ Пропустить печать', () => shell.skipTyping()));
      strip.append(row);
    }
  }

  function render() {
    if (tab === 'cmds') {
      renderId += 1;
      renderCommands();
    }
    renderStrip();
  }

  shell.onState = () => {
    // a full-screen program or a question always needs the terminal
    if (tab === 'cmds' && shell.mode !== 'prompt' && shell.mode !== 'busy') showTab('term');
    else render();
  };

  // the idle window opens and closes without telling the shell: watch for it
  new MutationObserver(() => renderStrip()).observe(root, { childList: true });

  showTab('term');
}

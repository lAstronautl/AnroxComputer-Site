/**
 * Role-play corporate console ("Консоль" tab).
 * wterm provides the terminal emulator (WASM core + DOM renderer); this file is
 * the "operating system" on top of it: line editing, commands, accounts, files.
 * Content comes from `_data/console.yml`, accounts are kept in the browser.
 */

import { WTerm } from '@wterm/dom';
import { ESC, c, crlf, plainSwaps, visibleLength, withConsoleSwaps } from './ansi';
import { buildFs } from './storage';
import { createBackend } from './backend';
import { playHack } from './games';
import { playCasino } from './casino';
import { playIdle } from './idle';
import { playMap } from './mapview';
import { cmdMarketEdit, playMarket, sendMoney, showTop, showWallet } from './market';
import { ConsoleSound } from './sound';
import { createKnob } from './knob';
import { isPhone, mountMobile } from './mobile';
import { LOGO, LOGO_SMALL, LOGO_WIDTH } from './logo';

// eslint-disable-next-line no-control-regex
const TOKENS = /\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|\x1b|[\s\S]/gu;
const NAME_RULE = /^[\p{L}\p{N}_-]{2,24}$/u;
const REAL_NAME_RULE = /^[\p{L}\p{N} .,'-]{2,60}$/u;

// the "staff" list hides real names behind shimmering symbols
const GLYPHS = '#$@%&!*?§¤^+=~<>/|';
const SHIMMER_MS = 140;
const SHIMMER_TOTAL = 3500;

function scramble(length) {
  let text = '';
  for (let i = 0; i < length; i += 1) text += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
  return text;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// typewriter: one character every CHAR_MS; escape sequences cost nothing and are never split
const CHAR_MS = 10;
const PUMP_MS = 16;
const FAST_AFTER = 700; // long dumps speed up so a big file never takes more than a few seconds
const UNITS = /\x1b\[[0-9;?]*[A-Za-z~]|\x1b[\s\S]|[\s\S]/gu; // eslint-disable-line no-control-regex



const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };

// a file or folder name that is easy to type: latin letters, digits and dashes
function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[а-яё]/g, (letter) => TRANSLIT[letter])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 26)
    .replace(/-[^-]*$/, (tail, at, whole) => (whole.length >= 26 ? '' : tail)); // do not cut a word in half
}

class Shell {
  constructor(data) {
    this.data = data;
    this.term = null;
    this.fs = buildFs(data.files ?? []);
    this.user = null;
    this.cwd = '/';
    this.line = '';
    this.cursor = 0;
    this.history = [];
    this.historyIndex = -1;
    this.promptText = '';
    this.askState = null;
    this.keyHandler = null;
    this.busy = true;
    this.backend = createBackend(data);
    this.chain = Promise.resolve(); // account calls run one after another, so a refresh never overtakes a write
    this.sound = null;
    this.articlesUrl = '';
    this.homeUrl = '';
    this.idleSprites = ''; // папка спрайтов «смены» (assets/img/idle/)
    this.screen = null;
    this.articles = null;
    this.shimmerTimer = 0;
    this.pendingShimmer = null;
    this.mailBox = null; // letters from the last `mail` listing, so numbers stay stable
    this.queue = [];
    this.pumpTimer = 0;
    this.pumpedAt = 0;
    this.onState = null; // phones: the tap panel redraws itself when the shell changes what it waits for
    this.autoTyping = false;
    this.staffCache = null;
    this.commands = this.buildCommands();
  }

  /* ---------- output ---------- */

  get typing() {
    return this.queue.length > 0;
  }

  /** Raw terminal output. Keeps its place behind any text that is still being typed. */
  raw(text) {
    this.stopShimmer();
    if (this.typing) this.queue.push({ text, typed: false });
    else this.term.write(text);
  }

  /** Text that appears character by character. */
  type(text) {
    this.stopShimmer();
    const units = text.match(UNITS) ?? [];
    this.queue.push({ units, at: 0, typed: true });
    this.startPump();
  }

  print(text = '') {
    this.type(crlf(text));
  }

  println(text = '') {
    this.type(`${crlf(text)}\r\n`);
  }

  /** Instant line (used for the big banner, which would take forever to type). */
  printlnFast(text = '') {
    this.raw(`${crlf(text)}\r\n`);
  }

  startPump() {
    if (this.pumpTimer) return;
    this.pumpedAt = performance.now();
    this.pumpTimer = setInterval(() => this.pump(), PUMP_MS);
  }

  pending() {
    return this.queue.reduce((sum, item) => sum + (item.typed ? item.units.length - item.at : 0), 0);
  }

  pump() {
    const now = performance.now();
    const speed = this.pending() > FAST_AFTER ? Math.ceil(this.pending() / FAST_AFTER) : 1;
    let budget = Math.max(1, Math.floor(((now - this.pumpedAt) / CHAR_MS) * speed));
    this.pumpedAt = now;
    let out = '';
    let visible = 0;

    while (this.queue.length > 0 && budget > 0) {
      const item = this.queue[0];
      if (!item.typed) {
        out += item.text;
        this.queue.shift();
        continue;
      }

      while (item.at < item.units.length && budget > 0) {
        const unit = item.units[item.at];
        item.at += 1;
        out += unit;
        if (unit.length === 1 && unit >= ' ') {
          budget -= 1;
          if (unit !== ' ') visible += 1;
        }
      }
      if (item.at >= item.units.length) this.queue.shift();
    }

    if (out) this.term.write(out);
    if (visible) this.sound?.tick();
    if (this.queue.length === 0) this.stopPump();
  }

  stopPump() {
    clearInterval(this.pumpTimer);
    this.pumpTimer = 0;
  }

  /** Write everything still queued at once (a key press skips the typing effect). */
  skipTyping() {
    let out = '';
    for (const item of this.queue) out += item.typed ? item.units.slice(item.at).join('') : item.text;
    this.queue = [];
    this.stopPump();
    if (out) this.term.write(out);
  }

  clear() {
    this.raw(`${ESC}[2J${ESC}[3J${ESC}[H`);
  }

  get adminLevel() {
    return this.data.admin_level ?? 10;
  }

  isAdmin() {
    return (this.user?.level ?? 0) >= this.adminLevel;
  }

  // a level between two named ones (say 12) is called after the nearest lower one
  levelName(level) {
    const levels = this.data.levels ?? {};
    const named = Object.keys(levels)
      .map(Number)
      .filter((key) => key <= level)
      .sort((a, b) => b - a)[0];
    return named === undefined ? `УРОВЕНЬ ${level}` : levels[named];
  }

  /* ---------- line editor ---------- */

  promptString() {
    if (!this.user) return `${c.grey('guest@anrox')} ${c.red('$')} `;
    return `${c.green(this.user.name)}${c.grey('@anrox')} ${c.blue(this.cwd)}${c.red(' $')} `;
  }

  showPrompt() {
    this.promptText = this.promptString();
    this.line = '';
    this.cursor = 0;
    this.historyIndex = -1;
    this.redraw();
    this.notify();

    if (this.pendingShimmer) {
      const request = this.pendingShimmer;
      this.pendingShimmer = null;
      void this.flush().then(() => this.startShimmer(request));
    }
  }

  /** Re-draws the hidden-name cells of the staff table with fresh random symbols for a few seconds. */
  startShimmer({ count, col, width }) {
    this.stopShimmer();
    if (this.busy || this.askState) return;

    const started = performance.now();
    this.shimmerTimer = setInterval(() => {
      if (performance.now() - started > SHIMMER_TOTAL) {
        this.stopShimmer();
        return;
      }

      let out = '';
      for (let i = 0; i < count; i += 1) {
        const up = count - i + 1; // rows between this table row and the prompt line
        out += `${ESC}[${up}A${ESC}[${col}G${c.grey(scramble(width))}${ESC}[${up}B`;
      }
      const column = visibleLength(this.promptText) + this.cursor + 1;
      this.term.write(`${out}${ESC}[${column}G`);
    }, SHIMMER_MS);
  }

  stopShimmer() {
    this.pendingShimmer = null;
    if (!this.shimmerTimer) return;
    clearInterval(this.shimmerTimer);
    this.shimmerTimer = 0;
  }

  redraw() {
    const shown = this.askState?.secret ? '•'.repeat(this.line.length) : this.line;
    const back = [...this.line].length - this.cursor;
    this.raw(`\r${this.promptText}${shown}${ESC}[K${back > 0 ? `${ESC}[${back}D` : ''}`);
  }

  /**
   * One line of input. `choices` (a list or an async function returning one of `{ label, value }`)
   * are the answers the phone panel offers as buttons; the keyboard always works too.
   */
  ask(question, { secret = false, choices = null } = {}) {
    return new Promise((resolve) => {
      this.askState = { resolve, secret, choices };
      this.promptText = question;
      this.line = '';
      this.cursor = 0;
      this.redraw();
      this.notify();
    });
  }

  setKeyHandler(handler) {
    this.keyHandler = handler;
    this.notify();
  }

  notify() {
    this.onState?.();
  }

  /** What the shell waits for now: 'keys' (a full-screen program), 'ask', 'prompt' or 'busy'. */
  get mode() {
    if (this.keyHandler) return 'keys';
    if (this.askState) return 'ask';
    return this.busy ? 'busy' : 'prompt';
  }

  /** Types the text into the input line letter by letter (as if on a keyboard), then presses Enter. */
  async typeIn(text, { submit = true } = {}) {
    if (this.autoTyping || this.keyHandler || (this.busy && !this.askState)) return;
    this.autoTyping = true;
    if (this.typing) this.skipTyping();
    try {
      if (!this.askState) {
        this.line = '';
        this.cursor = 0;
        this.redraw();
      }
      for (const char of text) {
        this.edit(char);
        await sleep(45);
      }
      if (submit) {
        await sleep(120);
        this.edit('\r');
      }
    } finally {
      this.autoTyping = false;
    }
  }

  /** Staff list for the phone panel's pickers (cached for half a minute). */
  async staffList() {
    if (!this.user) return [];
    if (this.staffCache && Date.now() - this.staffCache.at < 30000) return this.staffCache.list;
    await this.chain;
    const result = await this.backend.staff(this.user);
    const list = result.error ? [] : result.staff;
    this.staffCache = { at: Date.now(), list };
    return list;
  }

  async staffChoices({ others = true } = {}) {
    const me = this.user?.name.toLowerCase();
    return (await this.staffList())
      .filter((person) => !others || person.name.toLowerCase() !== me)
      .map((person) => ({ label: `${person.name} · L${person.level}`, value: person.name }));
  }

  handleData(data) {
    this.stopShimmer();
    if (this.typing) this.skipTyping(); // a key press skips the effect and still counts as input

    for (const token of data.match(TOKENS) ?? []) {
      if (this.keyHandler) {
        this.keyHandler(token);
      } else if (!this.busy || this.askState) {
        this.edit(token);
      }
    }
  }

  edit(token) {
    if (token === '\r' || token === '\x7f' || token === '\b' || (token.codePointAt(0) >= 32 && !token.startsWith(ESC))) {
      this.sound?.key();
    }

    const chars = [...this.line];
    const maxLen = Math.max(10, (this.term.cols ?? 80) - visibleLength(this.promptText) - 2);

    switch (token) {
      case '\r':
        this.submit();
        return;
      case '\x7f':
      case '\b':
        if (this.cursor > 0) {
          chars.splice(this.cursor - 1, 1);
          this.line = chars.join('');
          this.cursor -= 1;
        }
        break;
      case `${ESC}[3~`:
        chars.splice(this.cursor, 1);
        this.line = chars.join('');
        break;
      case `${ESC}[D`:
        this.cursor = Math.max(0, this.cursor - 1);
        break;
      case `${ESC}[C`:
        this.cursor = Math.min(chars.length, this.cursor + 1);
        break;
      case `${ESC}[H`:
      case '\x01':
        this.cursor = 0;
        break;
      case `${ESC}[F`:
      case '\x05':
        this.cursor = chars.length;
        break;
      case `${ESC}[A`:
      case `${ESC}[B`:
        this.browseHistory(token === `${ESC}[A` ? 1 : -1);
        break;
      case '\x15':
        this.line = '';
        this.cursor = 0;
        break;
      case '\x0c':
        this.clear();
        break;
      case '\x03':
        this.cancel();
        return;
      case '\t':
        if (!this.askState) this.complete();
        return;
      default:
        // printable text only: control characters and unknown escape sequences are dropped
        if (token.codePointAt(0) >= 32 && token !== ESC && !token.startsWith(ESC) && chars.length < maxLen) {
          chars.splice(this.cursor, 0, token);
          this.line = chars.join('');
          this.cursor += 1;
        } else {
          return;
        }
    }

    this.redraw();
  }

  browseHistory(step) {
    if (this.askState || this.history.length === 0) return;
    const next = this.historyIndex + step;
    if (next < -1 || next >= this.history.length) return;

    this.historyIndex = next;
    this.line = next === -1 ? '' : this.history[this.history.length - 1 - next];
    this.cursor = [...this.line].length;
  }

  cancel() {
    this.raw(`${c.grey('^C')}\r\n`);
    if (this.askState) {
      const { resolve } = this.askState;
      this.askState = null;
      this.line = '';
      this.cursor = 0;
      resolve(null);
      this.notify();
      return;
    }
    this.showPrompt();
  }

  submit() {
    const text = this.line;
    this.raw('\r\n');

    if (this.askState) {
      const { resolve } = this.askState;
      this.askState = null;
      this.line = '';
      this.cursor = 0;
      resolve(text);
      this.notify();
      return;
    }

    this.line = '';
    this.cursor = 0;
    void this.run(text);
  }

  async run(text) {
    this.busy = true;
    this.notify();
    const trimmed = text.trim();
    if (trimmed) this.history.push(trimmed);

    try {
      await this.exec(trimmed);
    } catch (error) {
      this.println(c.red(`Сбой терминала: ${error.message}`));
    }

    await this.refreshUser(); // keeps the ✉ counter in the prompt current
    this.busy = false;
    this.showPrompt();
  }

  /* ---------- tab completion ---------- */

  complete() {
    const before = [...this.line].slice(0, this.cursor).join('');
    const parts = before.split(/\s+/);
    const word = parts[parts.length - 1];
    let options;
    let prefix = '';

    if (parts.length === 1) {
      options = Object.keys(this.commands).filter(
        (name) =>
          !this.commands[name].hidden &&
          this.commandLevel(this.commands[name]) <= (this.user?.level ?? 0) &&
          name.startsWith(word.toLowerCase())
      );
    } else {
      const slash = word.lastIndexOf('/');
      prefix = word.slice(0, slash + 1);
      const dir = this.fs.getDir(this.fs.resolve(this.cwd, prefix || '.'));
      if (!dir) return;
      const { folders, files } = this.fs.list(dir);
      const base = word.slice(slash + 1).toLowerCase();
      options = [
        ...folders.map((name) => `${name}/`),
        ...files.map((file) => file.path.split('/').pop())
      ].filter((name) => name.toLowerCase().startsWith(base));
    }

    if (options.length === 0) return;

    if (options.length === 1) {
      const rest = [...this.line].slice(this.cursor).join('');
      const completed = parts.slice(0, -1).concat(prefix + options[0]).join(' ');
      this.line = `${completed}${options[0].endsWith('/') ? '' : ' '}${rest}`;
      this.cursor = [...completed].length + (options[0].endsWith('/') ? 0 : 1);
      this.redraw();
      return;
    }

    this.raw(`\r\n${c.grey(options.join('  '))}\r\n`);
    this.redraw();
  }

  /* ---------- session ---------- */

  signIn(user, { silent = false } = {}) {
    this.user = user;
    this.mailBox = null;
    this.cwd = '/';
    if (silent) return;

    this.println(c.green(`Вход выполнен. Добро пожаловать, ${user.name}.`));
    this.println(`Допуск: ${c.bright(this.levelName(user.level))} (L${user.level}). Введите ${c.amber('help')}.`);
    this.mailNotice();
  }

  mailNotice() {
    if (this.user?.unread > 0) {
      this.println(c.amber(`✉ Новых писем: ${this.user.unread}.`) + c.grey(' Команда: mail'));
    }
  }

  /** Queue an account call; the result (a user) replaces the in-memory copy. */
  sync(task) {
    this.chain = this.chain.then(async () => {
      const user = await task(this.user);
      if (user && this.user) this.user = user;
    }).catch(() => {});
    return this.chain;
  }

  refreshUser() {
    if (!this.user) return Promise.resolve();
    return this.sync((user) => this.backend.refresh(user));
  }

  saveStats(patch) {
    if (!this.user) return Promise.resolve();
    return this.sync((user) => this.backend.saveStats(user, patch));
  }

  log(entry) {
    if (!this.user) return Promise.resolve();
    return this.sync((user) => this.backend.log(user, entry));
  }

  failure(error) {
    const text = {
      network: 'Сервер недоступен. Попробуйте позже.',
      rate: 'Слишком много попыток или писем. Подождите.',
      taken: 'Сотрудник с таким позывным уже зарегистрирован.',
      credentials: 'Неверный позывной или пароль.',
      'bad-name': 'Позывной: 2–24 символа, только буквы, цифры, «_» и «-».',
      'bad-password': 'Пароль: от 4 до 100 символов.',
      forbidden: 'ДОСТУП ЗАПРЕЩЁН. Недостаточный уровень допуска.',
      'too-high': 'Нельзя выдать уровень выше собственного.',
      'bad-level': 'Уровень — целое число от 0.',
      'bad-department': 'Название отдела: от 2 до 60 символов.',
      'not-found': 'Сотрудник не найден.',
      'not-higher': 'Это не повышение: у сотрудника уже такой или более высокий уровень.',
      self: 'Над собой эта команда не действует.',
      above: 'Нельзя управлять сотрудником равного или более высокого уровня.',
      'bad-keyword': 'Некорректное ключевое слово.',
      'bad-realname': 'Имя: 2–60 символов — буквы, цифры, пробел, точка, запятая, дефис.',
      closed: 'Регистрация закрыта. Аккаунт создаёт вышестоящий сотрудник командой adduser.',
      'bad-subject': 'Нужна тема письма (до 60 символов).',
      'bad-text': 'Текст письма: от 1 до 1000 символов.',
      'not-lower': 'Это не понижение: у сотрудника уже такой или более низкий уровень.'
    }[error] ?? 'Сбой сервера. Попробуйте позже.';
    this.println(c.red(text));
  }

  requireLogin() {
    if (this.user) return true;
    this.println(c.red('Требуется вход в систему.') + ` Команда: ${c.amber('login')}.`);
    return false;
  }

  hasKeyword(file) {
    if (!file.keyword || this.isAdmin()) return true;
    return (this.user?.codes ?? []).includes(file.keyword.toUpperCase());
  }

  canRead(file) {
    return (this.user?.level ?? 0) >= file.level && this.hasKeyword(file);
  }

  /** Keywords the current employee has not entered yet (hints for the hacking game). */
  closedKeywords() {
    const known = this.user?.codes ?? [];
    return [...new Set(this.fs.files.map((file) => file.keyword?.toUpperCase()).filter(Boolean))].filter((word) => !known.includes(word));
  }

  findFile(arg) {
    if (!arg) return null;
    const direct = this.fs.getFile(this.fs.resolve(this.cwd, arg));
    if (direct) return direct;

    // `cat readme` — match by name without extension, anywhere
    const wanted = arg.toLowerCase().replace(/\.[^.]+$/, '');
    const hits = this.fs.files.filter((file) => {
      const base = file.path.split('/').pop().toLowerCase().replace(/\.[^.]+$/, '');
      return base === wanted;
    });
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return null;

    // a unique beginning is enough: `cat otryad-k`
    const starts = this.fs.files.filter((file) => file.path.split('/').pop().toLowerCase().startsWith(wanted));
    return starts.length === 1 ? starts[0] : null;
  }

  /* ---------- commands ---------- */

  exec(text) {
    if (!text) return Promise.resolve();

    const args = [...text.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
    const name = args.shift().toLowerCase();
    const command = this.commands[name];

    if (!command) {
      this.println(`${c.red(`команда не найдена: ${name}`)}. Введите ${c.amber('help')}.`);
      return Promise.resolve();
    }

    if (command.auth && !this.requireLogin()) return Promise.resolve();

    if (command.minLevel && (this.user?.level ?? 0) < command.minLevel) {
      this.println(c.red(`ДОСТУП ЗАПРЕЩЁН. Требуется допуск: ${this.levelName(command.minLevel)} (L${command.minLevel}).`));
      return Promise.resolve();
    }

    if (command.admin && !this.isAdmin()) {
      this.println(c.red(`ДОСТУП ЗАПРЕЩЁН. Требуется допуск: ${this.levelName(this.adminLevel)} (L${this.adminLevel}).`));
      return Promise.resolve();
    }
    return command.run(args);
  }

  buildCommands() {
    const commands = {
      help: {
        desc: 'список команд (help <команда> — описание)',
        run: (args) => this.cmdHelp(args)
      },
      about: {
        desc: 'о системе',
        run: () => this.cmdAbout()
      },
      clear: {
        desc: 'очистить экран',
        run: () => this.clear()
      },
      login: {
        desc: 'войти в систему',
        run: () => this.cmdLogin()
      },
      logout: {
        desc: 'выйти',
        auth: true,
        run: () => this.cmdLogout()
      },
      whoami: {
        desc: 'сведения о сотруднике',
        auth: true,
        run: () => this.cmdWhoami()
      },
      ls: {
        desc: 'список файлов',
        auth: true,
        run: (args) => this.cmdLs(args)
      },
      cd: {
        desc: 'сменить каталог',
        auth: true,
        run: (args) => this.cmdCd(args)
      },
      pwd: {
        desc: 'текущий каталог',
        auth: true,
        run: () => this.println(this.cwd)
      },
      tree: {
        desc: 'дерево каталогов',
        auth: true,
        run: () => this.cmdTree()
      },
      cat: {
        desc: 'прочитать файл (cat <файл>)',
        auth: true,
        run: (args) => this.cmdCat(args)
      },
      search: {
        desc: 'поиск по базе (search <слово>)',
        auth: true,
        run: (args) => this.cmdSearch(args)
      },
      mail: {
        desc: 'почта (mail — список, mail <номер> — прочитать)',
        auth: true,
        run: (args) => this.cmdMail(args)
      },
      send: {
        desc: 'написать письмо (send <позывной>)',
        auth: true,
        run: (args) => this.cmdSend(args)
      },
      reply: {
        desc: 'ответить на письмо (reply <номер>)',
        auth: true,
        run: (args) => this.cmdReply(args)
      },
      delmail: {
        desc: 'удалить письмо (delmail <номер>)',
        auth: true,
        run: (args) => this.cmdDelMail(args)
      },
      broadcast: {
        desc: 'рассылка всему персоналу',
        auth: true,
        admin: true,
        run: () => this.cmdBroadcast()
      },
      auth: {
        desc: 'ввести ключевое слово (auth <СЛОВО>)',
        auth: true,
        run: (args) => this.cmdAuth(args)
      },
      adduser: {
        desc: 'добавить сотрудника (adduser [позывной])',
        auth: true,
        run: (args) => this.cmdAddUser(args)
      },
      staff: {
        desc: 'весь персонал: отдел и уровень',
        auth: true,
        run: () => this.cmdStaff()
      },
      setname: {
        desc: 'указать имя человека (setname [позывной])',
        auth: true,
        run: (args) => this.cmdSetName(args)
      },
      demote: {
        desc: 'понизить сотрудника (demote <позывной> [уровень])',
        auth: true,
        admin: true,
        run: (args) => this.cmdDemote(args)
      },
      transfer: {
        desc: 'перевести в другой отдел (transfer <позывной>)',
        auth: true,
        admin: true,
        run: (args) => this.cmdTransfer(args)
      },
      resetpass: {
        desc: 'сменить пароль сотруднику (resetpass <позывной>)',
        auth: true,
        admin: true,
        run: (args) => this.cmdResetPass(args)
      },
      fire: {
        desc: 'уволить сотрудника (fire <позывной>)',
        auth: true,
        admin: true,
        run: (args) => this.cmdFire(args)
      },
      promote: {
        desc: 'повысить сотрудника (promote <позывной> [уровень])',
        auth: true,
        admin: true,
        run: (args) => this.cmdPromote(args)
      },
      log: {
        desc: 'журнал ваших обращений',
        auth: true,
        run: () => this.cmdLog()
      },
      explosionegg: {
        hidden: true, // secret: not in help, not in tab completion
        run: () => this.cmdExplosionEgg()
      },
      flashbang: {
        hidden: true, // secret: not in help, not in tab completion
        run: () => this.cmdFlashbang()
      },
      site: {
        desc: 'вернуться на сайт',
        run: () => this.cmdSite()
      },
      sound: {
        desc: 'громкость (sound 0–100, on, off)',
        run: (args) => this.cmdSound(args)
      },
      wallet: {
        desc: 'кошелёк: баланс в крипто-ендах',
        auth: true,
        run: () => showWallet(this)
      },
      market: {
        desc: 'биржа: торговля акциями, ресурсами и ЕндКоином',
        auth: true,
        run: () => playMarket(this)
      },
      casino: {
        desc: 'казино: слоты, рулетка, кости, взлёт',
        auth: true,
        run: () => playCasino(this)
      },
      marketedit: {
        desc: 'править рынок: новости, цены, новые компании',
        auth: true,
        minLevel: 999,
        run: (args) => cmdMarketEdit(this, args)
      },
      idle: {
        desc: 'смена на станции: idle-добыча, производство и бой за КЕ',
        auth: true,
        run: () => playIdle(this)
      },
      top: {
        desc: 'рейтинг самых богатых сотрудников',
        auth: true,
        run: () => showTop(this)
      },
      pay: {
        desc: 'перевести КЕ сотруднику письмом (pay <имя> <сумма> [текст])',
        auth: true,
        run: (args) => sendMoney(this, args)
      },
      games: {
        desc: 'список игр',
        auth: true,
        run: () => this.cmdGames()
      },
      play: {
        desc: 'запустить игру (play <игра>)',
        auth: true,
        run: (args) => this.cmdPlay(args)
      }
    };

    // short aliases
    commands.dir = commands.ls;
    commands.type = commands.cat;
    commands.open = commands.cat;
    commands.find = commands.search;
    commands.cls = commands.clear;
    commands.home = commands.site;
    commands.сайт = commands.site;
    commands.useradd = commands.adduser;
    commands.unlock = commands.auth;
    commands.inbox = commands.mail;
    commands.почта = commands.mail;
    commands.написать = commands.send;
    commands.рассылка = commands.broadcast;
    commands.ключ = commands.auth;
    commands.промоушен = commands.promote;
    commands.персонал = commands.staff;
    commands.имя = commands.setname;
    commands.понизить = commands.demote;
    commands.перевод = commands.transfer;
    commands.уволить = commands.fire;
    commands.флешбенг = commands.flashbang;
    commands.баланс = commands.wallet;
    commands.кошелёк = commands.wallet;
    commands.биржа = commands.market;
    commands.казино = commands.casino;
    commands.смена = commands.idle;
    commands.станция = commands.idle;
    commands.рейтинг = commands.top;
    commands.платить = commands.pay;
    commands.рынок = commands.marketedit;
    commands.mkt = commands.marketedit;
    commands.exit = commands.logout;
    commands['?'] = commands.help;
    return commands;
  }

  /** The position (level) from which a command is available. */
  commandLevel(command) {
    if (command.minLevel) return command.minLevel;
    if (command.admin) return this.adminLevel;
    return command.auth ? 1 : 0;
  }

  /** Commands grouped by the position that unlocks them; only those the reader can use are listed. */
  cmdHelp(args = []) {
    const aliases = ['dir', 'type', 'open', 'find', 'cls', 'exit', '?', 'inbox', 'home'];
    const shown = new Set();
    const groups = new Map();
    const reach = this.user?.level ?? 0; // only what this reader can actually use

    // help <command>: the description of one command
    const asked = args[0]?.toLowerCase();
    if (asked) {
      const command = this.commands[asked];
      if (!command || command.hidden || this.commandLevel(command) > reach) {
        this.println(c.red(`команда не найдена: ${asked}`));
        return;
      }
      this.println(`  ${c.amber(asked)} — ${command.desc}`);
      return;
    }

    for (const [name, command] of Object.entries(this.commands)) {
      if (shown.has(command) || command.hidden || aliases.includes(name)) continue;
      shown.add(command);

      const level = this.commandLevel(command);
      if (level > reach) continue;
      groups.set(level, [...(groups.get(level) ?? []), { name, command }]);
    }

    // names only, wrapped to the terminal width, so the whole list fits on one screen
    const width = Math.max(20, (this.term.cols ?? 80) - 2);
    this.println(c.bold(c.red('Команды по должностям:')));
    for (const level of [...groups.keys()].sort((a, b) => a - b)) {
      const title = level === 0 ? 'ДЛЯ ВСЕХ' : `${this.levelName(level)} (L${level}+)`;
      this.println(c.red(`── ${title} `));
      let line = '';
      let length = 0;
      for (const { name } of groups.get(level)) {
        if (length && length + 1 + name.length > width) {
          this.println(line);
          line = '';
          length = 0;
        }
        line += `${length ? ' ' : '  '}${c.amber(name)}`;
        length += name.length + (length ? 1 : 2);
      }
      if (line) this.println(line);
    }

    this.println('');
    this.println(c.amber('help <команда>') + c.grey(' — описание команды. Tab — дополнить, ↑/↓ — история, Ctrl+C — отмена, Ctrl+L — очистить.'));
  }

  cmdAbout() {
    this.println(`${c.red(this.data.title ?? 'КОНСОЛЬ')}`);
    this.println(c.grey(this.data.version ?? ''));
    if (this.data.subtitle) this.println(c.grey(this.data.subtitle));
    this.println('Anrox-OS c доступом в корпоротивную сеть которая развернута искуственным интелектом для работы в этом секторе');
    this.println('Внимание! Несанкционированный доступ в эту сеть может каратся казнью.');
  }

  async cmdLogin() {
    if (this.user) {
      this.println(c.grey(`Вы уже вошли как ${this.user.name}. Сначала logout.`));
      return;
    }

    const name = (await this.ask(c.amber('Позывной: ')))?.trim();
    if (!name) return;
    const password = await this.ask(c.amber('Пароль: '), { secret: true });
    if (password == null) return;

    const result = await this.backend.login(name, password);
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.signIn(result.user);
  }

  async cmdLogout() {
    this.println(c.grey(`Сеанс ${this.user.name} завершён.`));
    await this.chain;
    await this.backend.logout();
    this.user = null;
    this.cwd = '/';
  }

  cmdWhoami() {
    const user = this.user;
    const stats = user.stats ?? {};
    this.println(`${c.bold(c.red(user.name))}`);
    this.println(`  Имя:     ${user.realName || c.grey('не указано (setname)')}`);
    this.println(`  Отдел:   ${user.department}`);
    this.println(`  Допуск:  ${c.bright(this.levelName(user.level))} (L${user.level})`);
    this.println(`  Регистрация: ${new Date(user.registered).toLocaleString('ru-RU')}`);
    this.println(`  Взломов: ${stats.hacks ?? 0}`);
  }

  tag(file) {
    const ok = this.canRead(file);
    const label = file.keyword ? `L${file.level}+ключ` : `L${file.level}`;
    return ok ? c.green(`[${label}]`) : c.red(`[${label} ✗]`);
  }

  cmdLs(args) {
    const target = this.fs.getDir(this.fs.resolve(this.cwd, args[0] ?? '.'));
    if (!target) {
      this.println(c.red('Нет такого каталога.'));
      return;
    }

    const { folders, files } = this.fs.list(target);
    if (folders.length === 0 && files.length === 0) {
      this.println(c.grey('(пусто)'));
      return;
    }

    for (const folder of folders) this.println(`  ${c.blue(`${folder}/`)}`);
    for (const file of files) {
      this.println(`  ${this.tag(file).padEnd(18)} ${file.path.split('/').pop()}  ${c.grey(file.title ?? '')}`);
    }
  }

  cmdCd(args) {
    const dir = this.fs.getDir(this.fs.resolve(this.cwd, args[0] ?? '/'));
    if (!dir) {
      this.println(c.red('Нет такого каталога.'));
      return;
    }
    this.cwd = dir;
  }

  cmdTree() {
    // branches are drawn with box characters: ├── for an entry, └── for the last one, │ continues the parent's line
    const walk = (dir, prefix) => {
      const { folders, files } = this.fs.list(dir);
      const entries = [
        ...folders.map((folder) => ({ folder })),
        ...files.map((file) => ({ file }))
      ];
      entries.forEach((entry, index) => {
        const last = index === entries.length - 1;
        const branch = c.red(`${prefix}${last ? '└── ' : '├── '}`);
        if (entry.folder) {
          this.println(`${branch}${c.blue(`${entry.folder}/`)}`);
          walk(dir === '/' ? `/${entry.folder}` : `${dir}/${entry.folder}`, `${prefix}${last ? '    ' : '│   '}`);
        } else {
          this.println(`${branch}${entry.file.path.split('/').pop()} ${this.tag(entry.file)}`);
        }
      });
    };

    this.println(c.blue('/'));
    walk('/', '');
  }

  cmdCat(args) {
    if (!args[0]) {
      this.println(c.grey('Использование: cat <файл>'));
      return;
    }

    const file = this.findFile(args[0]);
    if (!file) {
      this.println(c.red(`Файл не найден: ${args[0]}`));
      return;
    }

    if (!this.canRead(file)) {
      if ((this.user?.level ?? 0) < file.level) {
        this.println(c.red(`ДОСТУП ЗАПРЕЩЁН. Требуется допуск: ${this.levelName(file.level)} (L${file.level}).`));
      } else {
        this.println(c.red('ДОСТУП ЗАПРЕЩЁН. Файл защищён ключевым словом.') + c.grey(' Введите: auth <СЛОВО>'));
      }
      this.println(c.grey('Попытка обращения записана в журнал.'));
      this.log({ action: 'denied', target: file.path });
      return;
    }

    this.println(c.red(`── ${file.title ?? file.path} ${'─'.repeat(Math.max(2, 40 - [...(file.title ?? file.path)].length))}`));
    const body = String(file.text ?? '').trimEnd();
    this.println(file.wrap ? this.wrap(withConsoleSwaps(body)) : body);
    this.println(c.red('─'.repeat(44)));
    this.log({ action: 'read', target: file.path });

    // a post with an interactive map: the map opens right away, below the text
    if (file.zones?.length) return playMap(this, file);
    return undefined;
  }

  cmdSearch(args) {
    const query = args.join(' ').trim();
    if (!query) {
      this.println(c.grey('Использование: search <слово>'));
      return;
    }

    const needle = query.toLowerCase();
    const hits = this.fs.files.filter((file) => plainSwaps(`${file.title ?? ''}\n${file.text ?? ''}`).toLowerCase().includes(needle));

    if (hits.length === 0) {
      this.println(c.grey('Совпадений не найдено.'));
      return;
    }

    this.println(c.bold(c.red(`Найдено: ${hits.length}`)));
    for (const file of hits) {
      if (!this.canRead(file)) {
        // classified entries show up in the index, but their contents stay hidden
        this.println(`  ${c.red(`[ЗАСЕКРЕЧЕНО L${file.level}${file.keyword ? '+ключ' : ''}]`)} ${file.path}  ${c.red('██████████')}`);
        continue;
      }

      const flat = plainSwaps(file.text ?? '').replace(/\s+/g, ' ');
      const at = flat.toLowerCase().indexOf(needle);
      const snippet = at === -1 ? flat.slice(0, 60) : `…${flat.slice(Math.max(0, at - 24), at + needle.length + 30)}…`;
      this.println(`  ${this.tag(file)} ${c.bright(file.path)}  ${c.grey(file.title ?? '')}`);
      if (snippet) this.println(`      ${c.grey(snippet)}`);
    }
  }

  /** Department written in by hand. Returns null when cancelled or invalid (the reason is already printed). */
  async askDepartment(title) {
    const answer = await this.ask(c.amber(`${title} (впишите название): `), {
      choices: async () =>
        [...new Set((await this.staffList()).map((person) => person.department).filter(Boolean))].map((name) => ({ label: name, value: name }))
    });
    if (answer == null) return null;

    const name = answer.replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 60) {
      this.println(c.red('Название отдела: от 2 до 60 символов.'));
      return null;
    }

    // a hand-written department has no preset level: the employee starts at the lowest working level
    return { name, level: 1 };
  }

  /** Several lines of text; an empty line sends. Returns null when cancelled. */
  async composeText() {
    this.println(c.grey('Текст письма. Пустая строка — отправить, Ctrl+C — отмена.'));
    const lines = [];
    while (lines.length < 14) {
      const line = await this.ask(c.grey('| '), { choices: lines.length ? [{ label: '✉ Отправить', value: '' }] : null });
      if (line == null) return null;
      if (!line.trim() && lines.length > 0) break;
      if (line.trim()) lines.push(line.trim());
    }
    return lines.join('\n');
  }

  async mailRows() {
    await this.chain;
    const result = await this.backend.mailList(this.user);
    if (result.error) {
      this.failure(result.error);
      return null;
    }
    this.mailBox = result.mail;
    return result.mail;
  }

  /** Letter number the player typed → letter from the last list. */
  async pickLetter(text, usage) {
    const number = Number(String(text ?? '').trim());
    if (!Number.isInteger(number) || number < 1) {
      this.println(c.grey(`Использование: ${usage}`));
      return null;
    }
    if (!this.mailBox && !(await this.mailRows())) return null;

    const letter = this.mailBox[number - 1];
    if (!letter) this.println(c.red('Нет письма с таким номером.') + c.grey(' Список: mail'));
    return letter ?? null;
  }

  async cmdMail(args) {
    if (args[0]) {
      const letter = await this.pickLetter(args[0], 'mail <номер>');
      if (!letter) return;

      const result = await this.backend.mailRead(this.user, letter.id);
      if (result.error) {
        this.failure(result.error);
        return;
      }

      const { message } = result;
      this.println(c.red(`── ${message.subject} ${'─'.repeat(Math.max(2, 40 - [...message.subject].length))}`));
      this.println(c.grey(`От: ${message.from}   ${new Date(message.t).toLocaleString('ru-RU')}`));
      this.println('');
      this.println(this.wrap(message.body));
      this.println(c.red('─'.repeat(44)));
      this.println(c.grey(`Ответить: reply ${args[0]}   Удалить: delmail ${args[0]}`));
      letter.read = true;
      await this.refreshUser();
      return;
    }

    const rows = await this.mailRows();
    if (!rows) return;
    if (rows.length === 0) {
      this.println(c.grey('Писем нет.'));
      return;
    }

    this.println(c.bold(c.red(`Почта — писем: ${rows.length}`)));
    rows.forEach((letter, i) => {
      const mark = letter.read ? ' ' : c.amber('●');
      const when = new Date(letter.t).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      this.println(`  ${mark} ${c.bright(String(i + 1).padStart(2))}. ${c.grey(when)}  ${c.green(letter.from.padEnd(14))} ${letter.subject}`);
    });
    this.println(c.grey('mail <номер> — прочитать, send <позывной> — написать.'));
  }

  async sendLetter(to, subject) {
    const text = await this.composeText();
    if (text == null) return;

    await this.chain;
    const result = await this.backend.mailSend(this.user, { to, subject, body: text });
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.println(c.green(`Письмо отправлено: ${result.sent.to}.`));
  }

  async cmdSend(args) {
    const to = args[0] ?? (await this.ask(c.amber('Кому (позывной): '), { choices: () => this.staffChoices() }))?.trim();
    if (!to) return;

    const subject = (await this.ask(c.amber('Тема: ')))?.trim();
    if (!subject) return;
    await this.sendLetter(to, subject.slice(0, 60));
  }

  async cmdReply(args) {
    const letter = await this.pickLetter(args[0], 'reply <номер>');
    if (!letter) return;

    const subject = /^re:/i.test(letter.subject) ? letter.subject : `Re: ${letter.subject}`;
    this.println(c.grey(`Кому: ${letter.from}   Тема: ${subject}`));
    await this.sendLetter(letter.from, subject.slice(0, 60));
  }

  async cmdDelMail(args) {
    const letter = await this.pickLetter(args[0], 'delmail <номер>');
    if (!letter) return;

    const result = await this.backend.mailDelete(this.user, letter.id);
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.mailBox = null;
    this.println(c.grey('Письмо удалено.'));
    await this.refreshUser();
  }

  async cmdBroadcast() {
    this.println(c.bold(c.red('=== РАССЫЛКА ВСЕМУ ПЕРСОНАЛУ ===')) + c.grey('  (Ctrl+C — отмена)'));
    const subject = (await this.ask(c.amber('Тема: ')))?.trim();
    if (!subject) return;
    const text = await this.composeText();
    if (text == null) return;

    await this.chain;
    const result = await this.backend.broadcast(this.user, { subject: subject.slice(0, 60), body: text });
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.println(c.green(`Рассылка отправлена: ${result.sent.count}.`));
  }

  async cmdAuth(args) {
    const typed = args.join(' ').trim().toUpperCase();
    if (!typed) {
      this.println(c.grey('Использование: auth <СЛОВО>'));
      return;
    }

    const opens = this.fs.files.filter((file) => file.keyword?.toUpperCase() === typed);
    if (opens.length === 0) {
      this.println(c.red('КЛЮЧЕВОЕ СЛОВО НЕДЕЙСТВИТЕЛЬНО.'));
      await this.log({ action: 'bad-code', target: typed });
      return;
    }

    await this.chain;
    const result = await this.backend.unlock(this.user, typed);
    if (result.error === 'already') {
      this.println(c.grey('Это слово уже введено.'));
      return;
    }
    if (result.error) {
      this.failure(result.error);
      return;
    }

    this.user = result.user;
    this.println(c.green('КЛЮЧЕВОЕ СЛОВО ПРИНЯТО. ОТКРЫТЫ ФАЙЛЫ:'));
    for (const file of opens) {
      const need = (this.user.level ?? 0) < file.level ? c.grey(`  (нужен допуск L${file.level})`) : '';
      this.println(`  ${c.bright(file.path)}${need}`);
    }
    await this.refreshUser();
  }

  /** Level typed by the player: a whole number, or null when it is not one. */
  parseLevel(text) {
    const value = String(text ?? '').trim();
    return /^\d{1,3}$/.test(value) ? Number(value) : null;
  }

  async cmdAddUser(args) {
    this.println(c.bold(c.red('=== ДОБАВЛЕНИЕ СОТРУДНИКА ===')) + c.grey('  (Ctrl+C — отмена)'));

    const name = (args[0] ?? (await this.ask(c.amber('Позывной: '))))?.trim();
    if (!name) return;
    if (!NAME_RULE.test(name)) {
      this.failure('bad-name');
      return;
    }

    const realText = await this.ask(c.amber('Имя человека: '));
    if (realText == null) return;
    const realName = realText.replace(/\s+/g, ' ').trim();
    if (!REAL_NAME_RULE.test(realName)) {
      this.failure('bad-realname');
      return;
    }

    const department = await this.askDepartment('Отдел');
    if (!department) return;

    const maxLevel = this.user.level;
    const defaultLevel = Math.min(department.level, maxLevel);
    const levelText = await this.ask(c.amber(`Уровень допуска (0–${maxLevel}, Enter — ${defaultLevel}): `), {
      choices: [
        { label: `По умолчанию (L${defaultLevel})`, value: '' },
        ...Array.from({ length: Math.min(maxLevel, 12) + 1 }, (_, level) => ({ label: `L${level}`, value: String(level) }))
      ]
    });
    if (levelText == null) return;
    const level = levelText.trim() ? this.parseLevel(levelText) : defaultLevel;
    if (level == null) {
      this.failure('bad-level');
      return;
    }
    if (level > maxLevel) {
      this.failure('too-high');
      return;
    }

    const password = await this.ask(c.amber('Пароль сотрудника (от 4 символов): '), { secret: true });
    if (password == null) return;
    if (password.length < 4) {
      this.failure('bad-password');
      return;
    }

    const result = await this.backend.addUser(this.user, { name, realName, department, level, password });
    if (result.error) {
      this.failure(result.error);
      return;
    }

    this.println(c.green(`Сотрудник ${result.created.name} внесён в реестр: ${result.created.department}, `) +
      c.bright(`${this.levelName(result.created.level)} (L${result.created.level})`) + c.green('.'));
    this.println(c.grey('Передайте ему позывной и пароль.'));
    await this.refreshUser();
  }

  async cmdPromote(args) {
    const name = args[0];
    if (!name) {
      this.println(c.grey('Использование: promote <позывной> [уровень]  — без уровня повышает на 1'));
      return;
    }

    let level = null;
    if (args[1] !== undefined) {
      level = this.parseLevel(args[1]);
      if (level == null) {
        this.failure('bad-level');
        return;
      }
    }

    await this.chain;
    const result = await this.backend.promote(this.user, name, level);
    if (result.error) {
      this.failure(result.error);
    } else {
      this.println(c.green(`Сотрудник ${result.target.name} повышен: `) +
        c.bright(`${this.levelName(result.target.level)} (L${result.target.level})`) + c.green('.'));
    }

    await this.refreshUser();
  }

  /** "ОСН — отряд специального назначения" → "ОСН" */
  shortDepartment(name) {
    return String(name ?? '').split(' — ')[0];
  }

  async cmdStaff() {
    await this.chain;
    const result = await this.backend.staff(this.user);
    if (result.error) {
      this.failure(result.error);
      return;
    }

    const list = result.staff;
    const seeReal = this.isAdmin();
    const cell = (text, width) => String(text).slice(0, width).padEnd(width);

    // narrow terminals (phones) get a compact table without the department column
    const compact = (this.term.cols ?? 80) < 64;
    const callsignWidth = compact ? 12 : 16;
    const nameWidth = compact ? 11 : 14;
    const nameColumn = 2 + 2 + 2 + callsignWidth + 1 + 1; // 1-based terminal column where the name field starts

    this.println(c.bold(c.red(`Персонал АнКо — ${list.length}`)));
    this.println(
      c.grey(
        `  ${'№'.padStart(2)}  ${cell('Позывной', callsignWidth)} ${cell('Имя', nameWidth)} ${compact ? '' : `${cell('Отдел', 14)} `}Уровень`
      )
    );

    list.forEach((person, i) => {
      const me = this.user && person.name.toLowerCase() === this.user.name.toLowerCase();
      const callsign = cell(me ? `${person.name} *` : person.name, callsignWidth);
      // real names are for level 10+; everyone else sees noise
      const real = seeReal ? c.bright(cell(person.realName || '—', nameWidth)) : c.grey(scramble(nameWidth));
      const department = compact ? '' : `${cell(this.shortDepartment(person.department), 14)} `;
      const level = compact ? `L${person.level}` : `${this.levelName(person.level)} (L${person.level})`;
      this.println(`  ${c.grey(String(i + 1).padStart(2))}  ${me ? c.green(callsign) : c.bright(callsign)} ${real} ${department}${c.amber(level)}`);
    });
    this.println(c.grey('* — это вы.'));

    const fits = list.length + 4 <= (this.term.rows ?? 24);
    if (!seeReal && fits) this.pendingShimmer = { count: list.length, col: nameColumn, width: nameWidth };
  }

  async cmdSetName(args) {
    const target = args[0];
    const text = await this.ask(c.amber(target ? `Имя сотрудника ${target}: ` : 'Ваше имя: '));
    if (text == null) return;

    const realName = text.replace(/\s+/g, ' ').trim();
    if (!REAL_NAME_RULE.test(realName)) {
      this.failure('bad-realname');
      return;
    }

    await this.chain;
    const result = await this.backend.setName(this.user, target, realName);
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.println(c.green(`Имя сохранено: ${result.target.name}.`));
    await this.refreshUser();
  }

  async cmdDemote(args) {
    const name = args[0];
    if (!name) {
      this.println(c.grey('Использование: demote <позывной> [уровень]  — без уровня понижает на 1'));
      return;
    }

    let level = null;
    if (args[1] !== undefined) {
      level = this.parseLevel(args[1]);
      if (level == null) {
        this.failure('bad-level');
        return;
      }
    }

    await this.chain;
    const result = await this.backend.demote(this.user, name, level);
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.println(c.green(`Сотрудник ${result.target.name} понижен: `) +
      c.bright(`${this.levelName(result.target.level)} (L${result.target.level})`) + c.green('.'));
    await this.refreshUser();
  }

  async cmdTransfer(args) {
    const name = args[0];
    if (!name) {
      this.println(c.grey('Использование: transfer <позывной>'));
      return;
    }

    const department = await this.askDepartment('Новый отдел');
    if (!department) return;

    await this.chain;
    const result = await this.backend.transfer(this.user, name, department);
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.println(c.green(`Сотрудник ${result.target.name} переведён: ${result.target.department}.`));
    await this.refreshUser();
  }

  async cmdResetPass(args) {
    const name = args[0];
    if (!name) {
      this.println(c.grey('Использование: resetpass <позывной>'));
      return;
    }

    const password = await this.ask(c.amber(`Новый пароль для ${name} (от 4 символов, Enter — сгенерировать): `), {
      secret: true,
      choices: [{ label: 'Сгенерировать', value: '' }]
    });
    if (password == null) return;
    if (password !== '' && password.length < 4) {
      this.failure('bad-password');
      return;
    }

    await this.chain;
    const result = await this.backend.resetPassword(this.user, name, password);
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.println(c.green(`Пароль сотрудника ${result.target.name} изменён. Все его сеансы завершены.`));
    if (result.password) {
      this.println(`Новый пароль: ${c.bold(c.amber(result.password))}`);
      this.println(c.grey('Он показан один раз и нигде не сохраняется — передайте его сотруднику.'));
    }
    await this.refreshUser();
  }

  async cmdFire(args) {
    const name = args[0];
    if (!name) {
      this.println(c.grey('Использование: fire <позывной>'));
      return;
    }

    const answer = await this.ask(c.red(`Уволить ${name}? Аккаунт будет удалён. Введите ДА для подтверждения: `), {
      choices: [
        { label: 'ДА, уволить', value: 'ДА' },
        { label: 'Нет', value: 'нет' }
      ]
    });
    if (answer == null || !['да', 'yes', 'y'].includes(answer.trim().toLowerCase())) {
      this.println(c.grey('Отменено.'));
      return;
    }

    await this.chain;
    const result = await this.backend.fire(this.user, name);
    if (result.error) {
      this.failure(result.error);
      return;
    }
    this.println(c.bold(c.red(`СОТРУДНИК ${result.target.name} УВОЛЕН. ДОСТУП АННУЛИРОВАН.`)));
    await this.refreshUser();
  }

  async cmdLog() {
    await this.refreshUser();
    const attempts = this.user.attempts ?? [];
    if (attempts.length === 0) {
      this.println(c.grey('Журнал пуст.'));
      return;
    }

    for (const item of attempts.slice(-12)) {
      const when = new Date(item.t).toLocaleString('ru-RU');
      const mark = item.action === 'denied' || item.action === 'bad-code' || item.action === 'hack-failed' ? c.red : c.grey;
      this.println(`  ${c.grey(when)}  ${mark(item.action.padEnd(12))} ${item.target ?? ''}`);
    }
  }

  /* ---------- site articles ---------- */

  /** The site's posts become ordinary files: /posts/<category>/<name>.txt, open them with cat. */
  async mountArticles() {
    if (this.articles || !this.articlesUrl) return;

    try {
      const response = await fetch(this.articlesUrl);
      if (!response.ok) throw new Error(String(response.status));
      this.articles = await response.json();
    } catch {
      return; // the posts stay out of the file system; everything else keeps working
    }

    const decoder = document.createElement('textarea');
    const taken = new Set();
    const files = this.articles.map((article) => {
      const category = slugify((article.categories ?? '').split(',')[0]) || 'other';
      let name = slugify(article.title) || 'post';
      while (taken.has(`${category}/${name}`)) name += '-2';
      taken.add(`${category}/${name}`);

      const text = article.text
        .split('¶')
        .map((line) => {
          decoder.innerHTML = line;
          return decoder.value.replace(/\s+/g, ' ').trim();
        })
        .filter(Boolean)
        .join('\n\n');

      return {
        path: `/posts/${category}/${name}.txt`,
        level: 0,
        title: article.title,
        text: text || '(текст записи — только на сайте: схема или изображение)',
        zones: article.zones,
        wrap: true
      };
    });
    this.fs.add(files);
  }

  /** Word wrap to the terminal width, so words are not cut in the middle. */
  wrap(text) {
    const width = Math.max(20, (this.term.cols ?? 80) - 2);
    return text
      .split('\n')
      .map((paragraph) => {
        const lines = [];
        let line = '';
        for (const word of paragraph.split(' ')) {
          if (line && visibleLength(line) + 1 + visibleLength(word) > width) {
            lines.push(line);
            line = word;
          } else {
            line = line ? `${line} ${word}` : word;
          }
        }
        lines.push(line);
        return lines.join('\n');
      })
      .join('\n');
  }

  async cmdExplosionEgg() {
    if (!this.user) {
      this.println(c.red('ДОСТУП ЗАПРЕЩЁН.'));
      return;
    }

    const name = this.user.name;
    this.println(c.red('ПРОТОКОЛ «ВЗРЫВНОЕ ЯЙЦО» АКТИВИРОВАН.'));
    await this.flush();
    for (const line of ['Отзыв допуска', 'Изъятие личных вещей', 'Удаление из реестра']) {
      await sleep(500);
      this.println(c.grey(`${line} `.padEnd(30, '.') + ' ') + c.green('OK'));
      await this.flush();
    }

    await sleep(500);
    await this.chain;
    await this.backend.remove(this.user);
    this.user = null;
    this.cwd = '/';
    this.println(c.bold(c.red(`СОТРУДНИК ${name} СНЯТ С ДОЛЖНОСТИ. ДОСТУП АННУЛИРОВАН.`)));
    this.println(c.grey('Аккаунт удалён. Новый аккаунт создаёт вышестоящий сотрудник.'));
  }

  cmdFlashbang() {
    this.println(c.red('ВНИМАНИЕ: светошумовая граната!'));

    const flash = document.createElement('div');
    flash.className = 'rp-flash';
    document.body.append(flash);
    this.sound?.flashbang();

    // the screen stays white for a moment, then slowly recovers
    setTimeout(() => flash.classList.add('rp-flash-fade'), 1200);
    setTimeout(() => flash.remove(), 6500);
  }

  async cmdSite() {
    if (!this.homeUrl) {
      this.println(c.grey('Адрес сайта неизвестен.'));
      return;
    }

    this.println(c.grey('Возврат на сайт ...'));
    await this.flush();
    await sleep(300);
    window.location.href = this.homeUrl;
  }

  cmdSound(args) {
    const mode = (args[0] ?? '').toLowerCase().replace('%', '');
    if (!this.sound?.supported) {
      this.println(c.grey('Звук недоступен в этом браузере.'));
      return;
    }

    if (mode === 'on' || mode === 'вкл') this.sound.setEnabled(true);
    else if (mode === 'off' || mode === 'выкл') this.sound.setEnabled(false);
    else if (/^\d{1,3}$/.test(mode)) {
      this.sound.unlock();
      this.sound.setVolume(Math.min(100, Number(mode)) / 100);
      if (this.sound.enabled) void this.sound.start();
      else this.sound.stop();
    } else {
      this.println(c.grey(`Громкость: ${Math.round(this.sound.level * 100)}%. Использование: sound <0–100> | sound on | sound off`));
      return;
    }
    this.println(c.grey(`Громкость: ${Math.round(this.sound.level * 100)}%.`));
  }

  cmdGames() {
    this.println(c.bold(c.red('Игры для перерывов:')));
    this.println(`  ${c.amber('hack')}   — «Взлом»   ${c.grey('(найдите пароль в дампе памяти)')}`);
    this.println(c.grey('Запуск: play hack'));
    this.println('');
    this.println(c.bold(c.red('На крипто-енды (КЕ):')));
    this.println(`  ${c.amber('market')}  — биржа    ${c.grey('(цены меняются каждые 5 секунд)')}`);
    this.println(`  ${c.amber('casino')}  — казино   ${c.grey('(слоты, рулетка, кости, лжец, танчики, трон, змейка, взлёт)')}`);
    this.println(`  ${c.amber('idle')}    — смена    ${c.grey('(отделы станции добывают ресурсы, пока вас нет)')}`);
    this.println(`  ${c.amber('wallet')}  — кошелёк  ${c.grey('(общий баланс биржи и казино)')}`);
  }

  async cmdPlay(args) {
    const game = (args[0] ?? '').toLowerCase();
    if (game === 'hack' || game === 'взлом') await playHack(this);
    else this.println(c.grey('Использование: play hack'));
  }

  /** Resolves once the typewriter has caught up. */
  flush() {
    return new Promise((resolve) => {
      const check = () => (this.typing ? setTimeout(check, PUMP_MS) : resolve());
      check();
    });
  }

  /* ---------- start-up ---------- */

  async boot() {
    this.busy = true;

    const logo = (this.term.cols ?? 80) >= LOGO_WIDTH + 2 ? LOGO : LOGO_SMALL;
    for (const row of logo) {
      this.printlnFast(c.red(row));
      await sleep(40);
    }
    this.println('');
    for (const line of this.wrap(this.data.title ?? 'КОНСОЛЬ').split('\n')) this.println(c.bright(line));
    this.println(c.grey(this.data.version ?? ''));
    if (this.data.subtitle) this.println(c.grey(this.data.subtitle));
    await this.flush();
    const checks = this.data.boot_checks ?? ['Проверка каналов связи', 'Шифрование'];
    for (const check of checks) {
      const dots = Math.max(check.length + 3, Math.min(38, (this.term.cols ?? 80) - 5));
      this.println(c.grey(`${check} `.padEnd(dots, '.') + ' ') + c.green('OK'));
      await this.flush();
      await sleep(120 + Math.random() * 180);
    }

    const user = await this.backend.restore();
    if (user) {
      this.signIn(user, { silent: true });
      this.println(c.green(`Сеанс восстановлен: ${user.name} (${this.levelName(user.level)}).`));
      this.mailNotice();
    } else {
      this.println('');
      this.println(`Для доступа: ${c.amber('login')} — вход, ${c.amber('help')} — команды`);
    }
    this.println('');

    this.busy = false;
    this.showPrompt();
  }
}

export async function initConsole() {
  const root = document.getElementById('rp-console');
  if (!root || root.dataset.ready === 'true') return;
  root.dataset.ready = 'true';

  const screen = root.querySelector('.rp-console-screen');
  const dataEl = document.getElementById('rp-console-data');
  let data;

  try {
    data = JSON.parse(dataEl?.textContent ?? 'null');
  } catch {
    data = null;
  }

  if (!screen || !data) {
    root.textContent = 'Консоль недоступна: не удалось загрузить данные.';
    return;
  }

  const shell = new Shell(data);
  const sound = new ConsoleSound({ startUrl: root.dataset.soundStart, loopUrl: root.dataset.soundLoop });
  shell.sound = sound;
  shell.articlesUrl = root.dataset.articles ?? '';
  void shell.mountArticles();
  shell.homeUrl = root.dataset.home ?? '';
  shell.idleSprites = root.dataset.idleSprites ?? '';
  shell.screen = screen;
  const term = new WTerm(screen, {
    cursorBlink: true,
    onData: (input) => shell.handleData(input)
  });
  shell.term = term;

  try {
    await term.init();
  } catch (error) {
    root.textContent = `Консоль недоступна: ${error.message}`;
    return;
  }

  // phones: taps instead of typing; the keyboard opens only from the ⌨ button
  const phone = isPhone();
  if (phone) mountMobile(shell, root.closest('.console-window') ?? root.parentElement, root);
  else root.addEventListener('click', () => term.focus());

  // browsers only allow audio after a gesture, so the terminal "powers on" with a click
  const knobHost = document.getElementById('rp-console-sound');
  const knob = knobHost
    ? createKnob(knobHost, {
        value: sound.level,
        onInput: (value) => {
          sound.unlock();
          sound.setVolume(value);
          if (value > 0) void sound.start();
          else sound.stop();
          sound.tick();
        }
      })
    : null;
  if (knobHost) knobHost.hidden = !sound.supported;

  // the `sound` command and the knob stay in step
  const syncKnob = () => knob?.set(sound.level);
  for (const name of ['setEnabled', 'setVolume']) {
    const original = sound[name].bind(sound);
    sound[name] = (value) => {
      original(value);
      syncKnob();
    };
  }

  window.addEventListener('pagehide', () => sound.stop());

  const gate = document.createElement('button');
  gate.type = 'button';
  gate.className = 'rp-console-power';
  gate.textContent = sound.enabled && sound.supported ? '[ ВКЛЮЧИТЬ ТЕРМИНАЛ ]' : '[ ЗАПУСТИТЬ ТЕРМИНАЛ ]';
  root.append(gate);
  gate.focus({ preventScroll: true });

  await new Promise((resolve) => {
    gate.addEventListener('click', resolve, { once: true });
  });
  gate.remove();

  sound.unlock();
  void sound.start();
  if (!phone) term.focus();
  await shell.boot();
}

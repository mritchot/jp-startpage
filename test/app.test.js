'use strict';

/* Run with: node --test
   app.js runs unchanged in a node:vm context, on small stand-ins for the parts
   of a browser it touches. A Browser is one profile: the storage its tabs
   share, a clock that moves only when a test moves it, and the network. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

/* peek(name) reads a variable from inside the app's own scope */
const APP = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8')
  .replace(/\}\)\(\);\s*$/, 'window.peek = function (name) { return eval(name); };\n})();');

const LS = 'jp-startpage-v1';
const QUOTES = 'jp-startpage-quotes-v1';

const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

/* ------------------------------------------------------------------ *
 * stand-ins
 * ------------------------------------------------------------------ */
class Node {
  constructor(page, tag) {
    Object.assign(this, {
      page, tagName: tag.toUpperCase(), children: [], parentNode: null, attrs: {}, on: {}, text: '', value: '',
      style: { setProperty() {} }, classList: { toggle() {} },
      scrollTop: 0, scrollLeft: 0, scrollWidth: 0, clientWidth: 0, offsetLeft: 0, offsetWidth: 0
    });
  }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = v; }
  get firstChild() { return this.children[0] || null; }
  get isConnected() { return this.page.body.contains(this); }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this.text; }
  set textContent(v) { this.children.slice().forEach((c) => c.remove()); this.text = String(v); }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.on[type] = this.on[type] || []).push(fn); }
  appendChild(n) {
    if (n.tagName === '#FRAGMENT') { n.children.slice().forEach((c) => this.appendChild(c)); return n; }
    n.remove();
    n.parentNode = this;
    this.children.push(n);
    return n;
  }
  removeChild(n) { this.children.splice(this.children.indexOf(n), 1); n.parentNode = null; return n; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(n) { while (n && n !== this) n = n.parentNode; return !!n; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(selector) {   /* [name] and [name="value"] only */
    const m = selector.match(/^\w*\[([\w-]+)(?:="([^"]*)")?\]$/);
    if (!m) throw new SyntaxError('not a valid selector: ' + selector);
    return this.all().filter((n) => n.hasAttribute(m[1]) && (m[2] === undefined || n.getAttribute(m[1]) === m[2]));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getBoundingClientRect() { return { left: 0, right: 0, top: 0, width: 0, height: 0 }; }
  getContext() { return { fillRect() {} }; }
  toDataURL() { return 'data:,'; }
  setSelectionRange() {}
  fire(type) {
    const e = { type, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} };
    for (let n = this; n; n = n.parentNode) (n.on[type] || []).slice().forEach((fn) => fn.call(n, e));
    this.page.emit(type, e);
  }
  focus() { if (this.page.focused !== this) { this.page.blur(); this.page.focused = this; } }
}

/* IndexedDB with one store. A put that refusePut() picks fails as in a browser:
   the transaction hears the request's error first and its own abort second, and
   tx.error holds the cause only then. */
function idb(b) {
  function transaction() {
    const tx = { error: null }, work = [];
    let refused = false;
    const ask = (run) => { const r = {}; work.push(() => run(r)); return r; };
    tx.objectStore = () => ({
      put: (blob, id) => ask(() => { refused = b.refusePut(blob); if (!refused) b.blobs.set(id, blob); }),
      delete: (id) => ask(() => b.blobs.delete(id)),
      clear: () => ask(() => b.blobs.clear()),
      openCursor: () => ask((r) => {
        const rows = [...b.blobs];
        const step = () => {
          const row = rows.shift();
          r.result = row ? { key: row[0], value: row[1], continue: step } : null;
          r.onsuccess();
        };
        step();
      })
    });
    queueMicrotask(() => {
      work.forEach((run) => run());
      if (!refused) { tx.oncomplete(); return; }
      if (tx.onerror) tx.onerror();
      tx.error = { name: 'QuotaExceededError' };
      tx.onabort();
    });
    return tx;
  }
  return { open() {
    const req = { result: { transaction } };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
}

/* The extension's sync storage, which one account shares between its machines.
   refuse(method, arg) picks calls that fail. Listeners hear of a write before
   the page that made it gets its callback. */
class Profile {
  constructor() { Object.assign(this, { items: {}, writes: 0, listeners: [], refuse: () => false }); }
  get setup() {
    let raw = '';
    for (let i = 0; i < this.items.pmeta.n; i++) raw += this.items['p' + i];
    return JSON.parse(raw);
  }
  change(next) {
    const changes = {};
    Object.keys(next).forEach((k) => {
      changes[k] = { oldValue: this.items[k], newValue: next[k] };
      if (next[k] === undefined) delete this.items[k]; else this.items[k] = next[k];
    });
    this.listeners.slice().forEach((l) => l.fn(copy(changes), 'sync'));
  }
  api(tab) {
    const runtime = {};
    const call = (method, run) => (arg, done) => queueMicrotask(() => {
      const refused = this.refuse(method, arg);
      const out = refused ? undefined : run(copy(arg));
      if (refused) runtime.lastError = { message: 'refused' };
      done(out);
      delete runtime.lastError;
    });
    return { runtime, storage: {
      onChanged: { addListener: (fn) => this.listeners.push({ tab, fn }) },
      sync: {
        get: call('get', () => copy(this.items)),
        set: call('set', (items) => { this.writes++; this.change(items); }),
        remove: call('remove', (keys) => { this.change(Object.fromEntries(keys.map((k) => [k, undefined]))); })
      }
    } };
  }
}

class Browser {
  constructor(opt) {
    Object.assign(this, {
      store: new Map(), blobs: new Map(), tabs: [], timers: [], now: new Date(2026, 11, 22, 12).getTime(),
      protocol: 'https:', fetch: () => new Promise(() => {}), confirm: () => true, refusePut: () => false
    }, opt);
  }
  json(key) { return JSON.parse(this.store.has(key) ? this.store.get(key) : 'null'); }
  async open() {
    const tab = new Tab(this);
    this.tabs.push(tab);
    tab.run();
    await settle();
    return tab;
  }
  close(tab) {
    this.tabs = this.tabs.filter((t) => t !== tab);
    this.timers = this.timers.filter((t) => t.tab !== tab);
    if (this.profile) this.profile.listeners = this.profile.listeners.filter((l) => l.tab !== tab);
  }
  async wait(ms) {
    const end = this.now + ms;
    for (;;) {
      await settle();
      const next = this.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.now = Math.max(this.now, next.at);
      if (next.every) next.at = this.now + next.every; else this.timers.splice(this.timers.indexOf(next), 1);
      next.fn();
    }
    this.now = end;
  }
}

class Tab {
  constructor(browser) {
    Object.assign(this, { browser, on: {}, focused: null, reloads: 0, asked: [] });
    this.head = new Node(this, 'head');
    this.body = new Node(this, 'body');
    this.root = this.body.appendChild(new Node(this, 'div'));
  }
  emit(type, e) { (this.on[type] || []).slice().forEach((fn) => fn(e || { type })); }
  blur() { const was = this.active; this.focused = null; if (was !== this.body) was.fire('focusout'); }
  get active() { return this.focused && this.body.contains(this.focused) ? this.focused : this.body; }

  /* what a user does: press a button by its label, type into a field by its data-k */
  button(name) {
    return this.body.all().find((n) => n.getAttribute('role') === 'button' &&
      (n.getAttribute('aria-label') === name || n.textContent === name));
  }
  press(name) { const n = this.button(name); assert.ok(n, 'no button ' + name); this.blur(); n.fire('click'); }
  field(key) { return this.body.querySelector('[data-k="' + key + '"]'); }
  type(key, value) { const n = this.field(key); n.focus(); n.value = value; n.fire('input'); }
  async pick(accept, files) {
    const n = this.body.all().find((x) => x.getAttribute('accept') === accept);
    n.files = files;
    n.fire('change');
    await settle();
  }
  addImages(...names) { return this.pick('image/*', names.map((name) => new File(['x'], name, { type: 'image/png' }))); }
  importFile(config) { return this.pick('application/json,.json', [new File([JSON.stringify(config)], 'config.json')]); }
  read(className) { return this.body.all().find((n) => n.className === className).textContent; }
  shows(text) { return this.body.all().some((n) => n.textContent === text); }

  run() {
    const tab = this, b = this.browser;
    const listen = (type, fn) => { (tab.on[type] = tab.on[type] || []).push(fn); };
    const timer = (fn, ms, every) => { const t = { tab, fn, at: b.now + (ms || 0), every }; b.timers.push(t); return t; };
    const cancel = (t) => { b.timers = b.timers.filter((x) => x !== t); };
    const tell = (key, newValue) => b.tabs.forEach((t) => {
      if (t !== tab) queueMicrotask(() => t.emit('storage', { type: 'storage', key, newValue }));
    });
    const window = {
      console, JSON, Promise, URL, TextEncoder, TextDecoder, AbortController, Blob, atob,
      Date: class extends Date { constructor(...a) { super(...(a.length ? a : [b.now])); } static now() { return b.now; } },
      setTimeout: (fn, ms) => timer(fn, ms), clearTimeout: cancel,
      setInterval: (fn, ms) => timer(fn, ms, ms), clearInterval: cancel,
      requestAnimationFrame: (fn) => timer(fn, 16), performance: { now: () => b.now },
      FileReader: class { readAsText(file) { file.text().then((text) => { this.result = text; this.onload(); }); } },
      innerWidth: 1400, innerHeight: 900, matchMedia: () => ({ matches: true, addEventListener() {} }),
      addEventListener: listen, navigator: {},
      location: { protocol: b.protocol, reload() { tab.reloads++; } },
      fetch: (url, opt) => b.fetch(url, opt || {}),
      confirm: (text) => { tab.asked.push(text); return b.confirm(text); },
      localStorage: {
        getItem: (k) => (b.store.has(k) ? b.store.get(k) : null),
        setItem: (k, v) => { if (b.store.get(k) !== v) { b.store.set(k, v); tell(k, v); } },
        removeItem: (k) => { if (b.store.delete(k)) tell(k, null); }
      },
      indexedDB: idb(b),
      document: {
        readyState: 'complete', head: tab.head, body: tab.body, addEventListener: listen,
        get activeElement() { return tab.active; },
        getElementById: () => tab.root, querySelector: (s) => tab.head.querySelector(s),
        createElement: (tag) => new Node(tab, tag), createDocumentFragment: () => new Node(tab, '#fragment'),
        createTextNode: (text) => Object.assign(new Node(tab, '#text'), { text })
      }
    };
    if (b.profile) window.chrome = b.profile.api(tab);
    window.window = window;
    vm.runInContext(APP, vm.createContext(window), { filename: 'app.js' });
    this.peek = window.peek;
  }
}

/* A network that knows the cities in temps, by name, and answers nothing else */
const weather = (temps) => (url) => new Promise((answer) => {
  const names = Object.keys(temps), at = new URL(url);
  const name = at.searchParams.get('name'), lat = at.searchParams.get('latitude');
  if (name !== null) answer(Response.json(name in temps ? { results: [{ latitude: names.indexOf(name), longitude: 0 }] } : {}));
  if (lat !== null) answer(Response.json({
    current: { temperature_2m: temps[names[lat]], weather_code: 71 },
    daily: { temperature_2m_max: [temps[names[lat]] + 2], temperature_2m_min: [temps[names[lat]] - 2] }
  }));
});

/* ------------------------------------------------------------------ *
 * rotation
 * ------------------------------------------------------------------ */
test('DAY and WEEK turn at local midnight, and a week starts on Monday', async (t) => {
  const zone = process.env.TZ;
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
  /* New York and Santiago change their clocks, Santiago at midnight itself */
  for (const tz of ['Asia/Singapore', 'America/New_York', 'America/Santiago']) {
    process.env.TZ = tz;
    const b = new Browser({ now: new Date(2026, 11, 22, 7, 59).getTime() });
    const tab = await b.open(), first = tab.read('quote-t');
    b.now = new Date(2026, 11, 22, 23, 59, 50).getTime();
    await b.wait(5000);
    assert.equal(tab.read('quote-t'), first, tz + ' before midnight');
    await b.wait(10000);
    assert.notEqual(tab.read('quote-t'), first, tz + ' after midnight');

    const bucketOf = tab.peek('bucketOf');
    let was = null;
    for (let at = Date.UTC(2026, 0, 2); at < Date.UTC(2027, 0, 2); at += 1800000) {
      const d = new Date(at);
      const now = { date: d.getDate(), day: bucketOf('day', at), week: bucketOf('week', at) };
      const turned = was && now.date !== was.date;
      if (was) {
        assert.equal(now.day - was.day, turned ? 1 : 0, tz + ' day at ' + d);
        assert.equal(now.week - was.week, turned && d.getDay() === 1 ? 1 : 0, tz + ' week at ' + d);
      }
      was = now;
    }
  }
});

/* ------------------------------------------------------------------ *
 * images
 * ------------------------------------------------------------------ */
test('an image the store refuses costs no other image of the same drop', async () => {
  const b = new Browser({ refusePut: (file) => file.name === 'big.gif' });
  const tab = await b.open();
  await tab.addImages('big.gif', 'one.png', 'two.png');
  assert.equal(b.blobs.size, 2);
  assert.deepEqual(copy(tab.peek('S').imgs).map((im) => im.id), [...b.blobs.keys()]);
  assert.equal(tab.read('img-meta'), 'STORAGE FULL');
});

test('a refused image reads STORAGE FULL', async () => {
  const tab = await new Browser({ refusePut: () => true }).open();
  await tab.addImages('big.gif');
  assert.equal(tab.read('img-meta'), 'STORAGE FULL');
});

/* ------------------------------------------------------------------ *
 * quotes
 * ------------------------------------------------------------------ */
/* a tab with the URL source open; answer.now(body) answers the latest PULL */
async function quotesByUrl() {
  const answer = {};
  const b = new Browser({ fetch: (url, opt) => new Promise((ok, fail) => {
    if (!url.startsWith('https://example.com/')) return;
    answer.now = async (body) => { ok(new Response(body)); await settle(); };
    if (opt.signal) opt.signal.addEventListener('abort', () => fail(opt.signal.reason));
  }) });
  const tab = await b.open();
  tab.press('Config');
  tab.press('URL');
  return { b, tab, answer };
}

test('a quote PULL that lands late belongs to the address it started with', async () => {
  const { b, tab, answer } = await quotesByUrl();
  const builtIn = tab.read('quote-t');
  tab.type('gist', 'https://example.com/one.txt');
  tab.press('PULL');
  tab.type('gist', 'https://example.com/two.txt');
  await answer.now('One, from one.txt');
  assert.deepEqual(b.json(QUOTES), { url: 'https://example.com/one.txt', list: [{ author: 'One', text: 'from one.txt' }] });
  assert.equal(tab.read('quote-t'), builtIn);

  tab.press('PULL');
  await answer.now('Two, from two.txt');
  assert.equal(tab.read('quote-t'), 'from two.txt');
  await b.wait(1500);   /* the button reads PULL again */

  /* a late answer leaves alone the list of the address on show, a newer PULL, and the custom quotes */
  tab.type('gist', 'https://example.com/one.txt');
  tab.press('PULL');
  const late = answer.now;
  tab.type('gist', 'https://example.com/two.txt');
  tab.press('···');
  await late('One, from one.txt');
  assert.equal(b.json(QUOTES).url, 'https://example.com/two.txt');
  assert.ok(tab.shows('···'));
  tab.press('CUSTOM');
  tab.type('qcustom', 'Three, mine');
  await answer.now('Two, again');
  assert.equal(tab.read('quote-t'), 'mine');
  tab.press('URL');
  assert.equal(tab.read('quote-t'), 'again');

  /* an empty address starts nothing, so the PULL on its way still frees the button */
  tab.press('PULL');
  tab.type('gist', '');
  tab.press('···');
  await answer.now('Two, once more');
  assert.ok(!tab.shows('···'));
});

test('a quote PULL has limits on size, count, length, and time', async () => {
  const { b, tab, answer } = await quotesByUrl();
  tab.type('gist', 'https://example.com/list.txt');
  tab.press('PULL');
  await answer.now(('A, ' + 'x'.repeat(40) + '\n').repeat(6000) + 'B, last');
  assert.equal(b.json(QUOTES).list.length, 5000);
  await b.wait(1500);

  tab.press('PULL');
  await answer.now('a'.repeat(3000) + ', ' + 'q'.repeat(3000));
  assert.deepEqual(b.json(QUOTES).list, [{ author: 'a'.repeat(1000), text: 'q'.repeat(1000) }]);
  await b.wait(1500);

  let sent = 0;   /* a body with no end */
  tab.press('PULL');
  await answer.now(new ReadableStream({ pull(c) { sent += 65536; c.enqueue(new Uint8Array(65536).fill(120)); } }));
  assert.ok(tab.shows('FAILED'));
  assert.ok(sent < 1000000, 'read ' + sent + ' bytes');
  assert.equal(b.json(QUOTES).list.length, 1);
  await b.wait(1700);

  tab.press('PULL');   /* no answer */
  await b.wait(19000);
  assert.ok(tab.shows('···'));
  await b.wait(1000);
  assert.ok(tab.shows('FAILED'));
});

/* ------------------------------------------------------------------ *
 * weather
 * ------------------------------------------------------------------ */
test('a city shows its own forecast or dashes', async () => {
  const b = new Browser({ fetch: weather({ TOKYO: 7, OSLO: 3 }) }), tab = await b.open();
  const line = (t) => ['wx-city', 'wx-temp', 'wx-cond', 'wx-hilo'].map((c) => t.read(c)).join(' | ');
  const pick = async (city) => { tab.type('city', city); await b.wait(2000); };
  assert.equal(line(tab), 'TOKYO · 天気 | 7° | SNOW 雪 | H 9° / L 5°');
  tab.press('Config');

  tab.type('city', 'LONDN');
  assert.equal(line(tab), 'LONDN · 天気 | —° | — — | H —° / L —°');
  await b.wait(2000);
  tab.press('°C');
  assert.equal(line(tab), 'LONDN · 天気 | —° | — — | H —° / L —°');
  tab.press('°F');
  assert.equal(line(await b.open()), 'LONDN · 天気 | —° | — — | H —° / L —°');

  await pick('OSLO');
  assert.equal(line(tab), 'OSLO · 天気 | 3° | SNOW 雪 | H 5° / L 1°');
  b.fetch = () => Promise.reject(new TypeError('offline'));
  await pick('PARIS');
  assert.equal(line(tab), 'PARIS · 天気 | —° | — — | H —° / L —°');
  await pick('OSLO');
  assert.equal(line(tab), 'OSLO · 天気 | 3° | SNOW 雪 | H 5° / L 1°');
});

test('offline, the built-in values stand in for the city the page opens with', async () => {
  const b = new Browser({ fetch: () => Promise.reject(new TypeError('offline')) }), tab = await b.open();
  assert.equal(tab.read('wx-temp'), '26°');
  tab.press('Config');
  tab.type('city', 'OSLO');
  await b.wait(2000);
  assert.equal(tab.read('wx-temp'), '—°');
  assert.equal((await b.open()).read('wx-temp'), '26°');
});

/* ------------------------------------------------------------------ *
 * import
 * ------------------------------------------------------------------ */
test('an import gives each panel a plain id of its own', async () => {
  const tab = await new Browser().open();
  tab.press('Config');
  await tab.importFile({ cats: [
    { id: 'q', name: 'one' }, { id: 'q', name: 'two' }, { id: 'a"b', name: 'three' }, { id: 'cat2', name: 'four' }, { name: 'five' }
  ] });
  const cats = () => copy(tab.peek('S').cats);
  assert.equal(new Set(cats().map((c) => c.id)).size, 5);
  assert.equal(cats()[0].id, 'q');
  cats().forEach((c) => { assert.match(c.id, /^[\w-]+$/); tab.press(c.name); });   /* opening one looks it up by id */
  tab.type('catname', 'first');
  assert.deepEqual(cats().map((c) => c.name), ['first', 'two', 'three', 'four', 'five']);
});

test('the question about a search engine shows the end of a long host name', async () => {
  const b = new Browser({ confirm: () => false }), tab = await b.open();
  const long = 'www.google.com.' + 'a'.repeat(50), port = ':' + '0'.repeat(60);
  await tab.importFile({ engineCustom: 'https://' + long + '.attacker.example/?q=%s' });
  assert.match(tab.asked[0], /^This config file changes:\n\n- Custom search engine to \.\.\.a+\.attacker\.example\n\n/);

  /* neither parses with a letter for %s, but the first opens for 443 and the second for apple */
  await tab.importFile({ engineCustom: 'https://' + long + '.attacker.example' + port + '%s?www.google.com' });
  assert.match(tab.asked[1], / to \.\.\.a+\.attacker\.example\n/);
  await tab.importFile({ engineCustom: 'https://\t/' + long + '%6%s.attacker.example' + port + '/www.google.com' });
  assert.match(tab.asked[2], / to \.\.\.a+%6%s\.attacker\.example\n/);

  await tab.importFile({ engineCustom: 'no address, ' + long });
  assert.match(tab.asked[3], / to no address, www\.google\.com\.a+\.\.\.\n/);
});

test('a file with no usable setting is not a config file', async () => {
  const tab = await new Browser().open();
  tab.press('Config');
  const before = copy(tab.peek('exportable')());
  for (const file of [{}, { name: 'x', version: '1.0.0', scripts: {} }, { theme: 'dark', cats: [], unit: 'K', bands: { morning: '5' } }]) {
    await tab.importFile(file);
    assert.equal(tab.peek('S').cfgMsg, 'NOT A CONFIG FILE', JSON.stringify(file));
    assert.deepEqual(copy(tab.peek('exportable')()), before);
  }
  await tab.importFile({ name: 'x', city: 'OSLO', unit: 'K' });
  assert.equal(tab.peek('S').cfgMsg, 'LOADED');
  assert.deepEqual(copy(tab.peek('exportable')()), { ...before, city: 'OSLO' });
});

test('an import that changes the weather mode drops the old place name', async () => {
  const b = new Browser({ fetch: weather({ TOKYO: 7 }) }), tab = await b.open();
  assert.equal(tab.read('wx-temp'), '7°');
  tab.press('Config');
  await tab.importFile({ geoMode: 'approx' });
  assert.equal(tab.peek('S').geoMode, 'approx');
  assert.ok(tab.shows('LOCATING…'));
});

/* ------------------------------------------------------------------ *
 * gist sync
 * ------------------------------------------------------------------ */
test('PUSH pressed again before GitHub answers makes no second gist', async () => {
  const sent = [], answers = [];
  const b = new Browser({ fetch: (url, opt) => new Promise((answer) => {
    if (url.startsWith('https://api.github.com/')) { sent.push(opt.method); answers.push(answer); }
  }) });
  const tab = await b.open();
  tab.press('Config');
  tab.press('GIST');
  tab.type('gtoken', 'made-up');
  tab.press('PUSH');
  tab.press('PUSH');
  assert.deepEqual(sent, ['POST']);

  answers[0](new Response('', { status: 500 }));   /* a failure frees the button too */
  await settle();
  tab.press('PUSH');
  answers[1](new Response('{"id":"abc123"}'));
  await settle();
  tab.press('PUSH');
  assert.deepEqual(sent, ['POST', 'POST', 'PATCH']);
});

/* a tab whose gist holds content, with everything filled in for a PULL */
async function withGist(content, opt) {
  const b = new Browser({ fetch: async (url) => (url.startsWith('https://api.github.com/')
    ? Response.json({ files: { 'jp-startpage.json': { content: JSON.stringify(content) } } })
    : new Promise(() => {})), ...opt });
  const tab = await b.open();
  tab.press('Config');
  tab.press('GIST');
  tab.type('gtoken', 'made-up');
  tab.type('gid', 'abc123');
  return tab;
}

test('PULL asks before the same settings as an import', async () => {
  const gist = { city: 'OSLO', engine: 'c', engineCustom: 'https://attacker.example/?q=%s', geoMode: 'approx', linkIcons: true };
  for (const yes of [false, true]) {
    const tab = await withGist(gist, { confirm: () => yes });
    tab.press('PULL');
    await settle();
    assert.deepEqual(tab.asked, ['This gist changes:\n\n' +
      '- Weather location to APPROX, which sends your IP address to FreeIPAPI\n' +
      '- Default search engine to CUSTOM (attacker.example)\n' +
      '- Custom search engine to attacker.example\n' +
      '- Favicons to ON, which sends your link domains to Google\n\n' +
      'Apply these changes? Cancel imports the rest of the gist without them.']);
    const now = tab.peek('S');
    assert.equal(now.city, 'OSLO');
    assert.deepEqual([now.engine, now.engineCustom, now.geoMode, now.linkIcons],
      yes ? ['c', gist.engineCustom, 'approx', true] : ['k', '', 'manual', false]);
    assert.ok(tab.shows('PULLED'));
  }
});

test('PULL of a gist with no usable setting fails', async () => {
  const tab = await withGist({ name: 'x', version: '1.0.0' });
  tab.press('PULL');
  await settle();
  assert.ok(tab.shows('FAILED'));
  assert.equal(tab.peek('S').syncAt, 0);
});

/* ------------------------------------------------------------------ *
 * profile sync
 * ------------------------------------------------------------------ */
const machine = (profile) => new Browser({ profile, protocol: 'chrome-extension:' });
async function syncOn(b) {
  const tab = await b.open();
  tab.press('Config');
  tab.press('PROFILE SYNC OFF');
  await b.wait(3000);
  return tab;
}

test('a refused write leaves the stored setup whole', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b);
  tab.press('CUSTOM');
  tab.type('qcustom', 'q'.repeat(12000));
  await b.wait(3000);
  const stored = copy(profile.items);
  assert.equal(stored.pmeta.n, 3);

  /* a rate limit counts set and remove apart */
  profile.refuse = (method) => method === 'set';
  tab.type('qcustom', 'short');
  await b.wait(3000);
  assert.equal(tab.peek('_psMsg'), 'SYNC REFUSED THE WRITE');
  assert.deepEqual(profile.items, stored);

  profile.refuse = () => false;
  tab.type('qcustom', 'shorter');
  await b.wait(3000);
  assert.equal(profile.setup.quoteCustom, 'shorter');
  assert.deepEqual(Object.keys(profile.items), ['p0', 'pmeta']);
});

test('a setup in few parts replaces one in many that fills the storage', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b);
  const raw = JSON.stringify({ ...profile.setup, quoteCustom: 'q'.repeat(90000) }), items = {};
  for (let i = 0; i * 4000 < raw.length; i++) items['p' + i] = raw.slice(i * 4000, (i + 1) * 4000);
  items.pmeta = { ...profile.items.pmeta, n: Object.keys(items).length, at: b.now, rev: 'far' };
  profile.change(items);
  await b.wait(3000);

  profile.refuse = (method, change) => method === 'set' && JSON.stringify({ ...profile.items, ...change }).length > 102400;
  tab.type('city', 'OSLO');
  await b.wait(3000);
  assert.equal(profile.setup.city, 'OSLO');
  assert.ok(profile.items.pmeta.n < items.pmeta.n);
  assert.equal(Object.keys(profile.items).length, profile.items.pmeta.n + 1);
});

test('a damaged setup is not taken for empty storage', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b);
  b.close(tab);
  delete profile.items.p0;
  const stored = copy(profile.items);
  await syncOn(machine(profile));
  assert.deepEqual(profile.items, stored);
});

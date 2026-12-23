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
const IMAGES = 'jp-startpage-images-v1';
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
  fire(type, init) {
    const e = { type, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...init };
    for (let n = this; n; n = n.parentNode) (n.on[type] || []).slice().forEach((fn) => fn.call(n, e));
    this.page.emit(type, e);
  }
  /* ring stands for the focus outline: a mouse press shows none */
  focus(opt) { if (this.page.focused !== this) { this.page.blur(this); this.page.focused = this; } this.ring = !opt || opt.focusVisible !== false; }
  matches() { return this.ring; }
  click() { this.fire('click'); }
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
   the page that made it gets its callback. The answer to a write is null, as in
   Firefox. */
class Profile {
  constructor() { Object.assign(this, { items: {}, reads: 0, writes: 0, listeners: [], refuse: () => false }); }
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
        get: call('get', () => { this.reads++; return copy(this.items); }),
        set: call('set', (items) => { this.writes++; this.change(items); return null; }),
        remove: call('remove', (keys) => { this.change(Object.fromEntries(keys.map((k) => [k, undefined]))); return null; })
      }
    } };
  }
}

class Browser {
  constructor(opt) {
    Object.assign(this, {
      store: new Map(), blobs: new Map(), tabs: [], timers: [], now: new Date(2026, 11, 22, 12).getTime(),
      protocol: 'https:', platform: 'MacIntel', dark: true,
      fetch: () => new Promise(() => {}), confirm: () => true, refusePut: () => false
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
  system(dark) { this.dark = dark; this.tabs.forEach((t) => t.emit('scheme')); }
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
    Object.assign(this, { browser, on: {}, focused: null, writes: 0, reloads: 0, asked: [] });
    this.head = new Node(this, 'head');
    this.body = new Node(this, 'body');
    this.root = this.body.appendChild(new Node(this, 'div'));
  }
  emit(type, e) { (this.on[type] || []).slice().forEach((fn) => fn(e || { type })); }
  blur(to) { const was = this.active; this.focused = null; if (was !== this.body) was.fire('focusout', { relatedTarget: to }); }
  get active() { return this.focused && this.body.contains(this.focused) ? this.focused : this.body; }

  /* what a user does: press a button by its label, type into a field by its data-k */
  button(name) {
    return this.body.all().find((n) => n.getAttribute('role') === 'button' &&
      (n.getAttribute('aria-label') === name || n.textContent === name));
  }
  press(name) { const n = this.button(name); assert.ok(n, 'no button ' + name); this.blur(); n.fire('click'); }
  /* the mouse button goes down on n, and 80 ms later it is up. No click comes if n is gone by then. */
  async mouse(n) {
    n.fire('mousedown', { button: 0 });
    n.focus({ focusVisible: false });
    await this.browser.wait(80);
    n.fire('mouseup');
    if (n.isConnected) n.fire('click');
    await this.browser.wait(0);
  }
  key(key, init) { this.active.fire('keydown', { key, ...init }); }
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
    /* a sleeping tab misses the storage events */
    const tell = (key, newValue) => b.tabs.forEach((t) => {
      if (t !== tab && !t.asleep) queueMicrotask(() => t.emit('storage', { type: 'storage', key, newValue }));
    });
    const window = {
      console, JSON, Promise, URL, TextEncoder, TextDecoder, AbortController, Blob, atob,
      Date: class extends Date { constructor(...a) { super(...(a.length ? a : [b.now])); } static now() { return b.now; } },
      setTimeout: (fn, ms) => timer(fn, ms), clearTimeout: cancel,
      setInterval: (fn, ms) => timer(fn, ms, ms), clearInterval: cancel,
      requestAnimationFrame: (fn) => timer(fn, 16), performance: { now: () => b.now },
      FileReader: class { readAsText(file) { file.text().then((text) => { this.result = text; this.onload(); }); } },
      innerWidth: 1400, innerHeight: 900,
      matchMedia: () => ({ matches: b.dark, addEventListener: (type, fn) => listen('scheme', fn) }),
      addEventListener: listen, navigator: { platform: b.platform },
      location: { protocol: b.protocol, reload() { tab.reloads++; } },
      fetch: (url, opt) => b.fetch(url, opt || {}),
      confirm: (text) => { tab.asked.push(text); return b.confirm(text); },
      localStorage: b.localStorage || {
        getItem: (k) => (b.store.has(k) ? b.store.get(k) : null),
        setItem: (k, v) => { tab.writes++; if (b.store.get(k) !== v) { b.store.set(k, v); tell(k, v); } },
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

/* The extension on one of the machines that share a profile */
const machine = (profile) => new Browser({ profile, protocol: 'chrome-extension:' });
async function syncOn(b) {
  const tab = await b.open();
  tab.press('Config');
  tab.press('PROFILE SYNC OFF');
  await b.wait(3000);
  return tab;
}

/* What the browser does to a machine's own storage when another setup was first in
   the account. Most tests need no such step, because their machines share one. */
const replace = (profile, items) => {
  profile.change({ ...Object.fromEntries(Object.keys(profile.items).map((k) => [k, undefined])), ...copy(items) });
};

/* ------------------------------------------------------------------ *
 * two tabs
 * ------------------------------------------------------------------ */
const names = (list) => list.map((x) => x.name || x.label).join(' ');

/* Each case runs twice, because a sleeping tab misses the storage events. */
for (const asleep of [false, true]) {
  const older = asleep ? 'an older tab that slept' : 'an older tab';

  test(older + ' saves without losing what a newer tab has saved', async () => {
    const b = new Browser({ protocol: 'chrome-extension:' }), a = await b.open();
    a.press('Config');
    a.press('GIST');
    a.type('gtoken', 'made-up');
    a.blur();
    a.asleep = asleep;

    let c = await b.open();
    c.press('Config');
    c.press('Add panel');
    c.type('catname', 'mine');
    c.press('GIST');
    c.type('gtoken', '');
    b.close(c);
    a.press('Next quote');
    assert.match(names(b.json(LS).cats), / mine$/);
    assert.equal(b.json(LS).gistToken, '');
    assert.deepEqual(copy(a.peek('record')()), b.json(LS));

    c = await b.open();
    c.press('Config');
    c.press('Delete panel');
    b.close(c);
    b.now += 86400000;   /* no click here: the DAY tick saves by itself */
    await b.wait(2000);
    assert.doesNotMatch(names(b.json(LS).cats), /workspace/);
    assert.deepEqual(copy(a.peek('record')()), b.json(LS));
  });

  test(older + ' keeps the images that a newer tab has added, and none that it removed', async () => {
    const b = new Browser(), a = await b.open();
    const drop = a.addImages('one.png', 'two.png', 'three.png');
    const c = await b.open();   /* before the first image is stored */
    await drop;
    c.emit('visibilitychange');
    a.press('Config');
    a.press('Image 3');
    a.asleep = asleep;
    await c.addImages('four.png');
    c.press('Config');
    c.press('Image 1');
    c.press('Delete image');
    await settle();
    a.press('Zoom in');
    await settle();
    const list = b.json(IMAGES);
    assert.deepEqual(list.map((im) => im.s), asleep ? [1, 1.1, 1] : [1.1, 1, 1]);   /* asleep it still shows three.png */
    assert.equal(a.peek('curImg')().s, 1.1);
    assert.deepEqual([...b.blobs.keys()], list.map((im) => im.id));
    assert.deepEqual(copy(a.peek('S').imgs), list);
    assert.ok(a.peek('S').imgs.every((im) => a.peek('imgSrc')(im)), 'every image has its picture');
  });

  test(older + ' starts over after RESET DEFAULTS in another, and writes nothing back', async () => {
    const b = machine(new Profile()), a = await syncOn(b);
    a.press('GIST');
    a.type('gtoken', 'made-up');
    await a.addImages('one.png');
    a.asleep = asleep;
    const c = await b.open();
    c.press('Config');
    c.press('RESET DEFAULTS');
    await settle();
    a.press('Next quote');
    await a.addImages('two.png');
    b.now += 86400000;
    await b.wait(2000);
    assert.deepEqual([...b.store.keys()], []);
    assert.deepEqual([a.reloads, c.reloads], [1, 1]);
  });
}

test('two tabs that change the same panel keep both changes', async () => {
  const b = new Browser(), a = await b.open(), c = await b.open();
  a.asleep = c.asleep = true;
  [a, c].forEach((tab) => tab.press('Config'));
  a.type('catname', 'work');
  c.type('nl', 'chat');
  c.press('ADD');
  a.press('Remove gmail');
  a.type('city', 'OSLO');
  c.press('24H');
  const now = b.json(LS);
  assert.equal(now.cats[0].name, 'work');
  assert.equal(names(now.cats[0].links), 'calendar drive notion linear chat');
  assert.deepEqual([now.city, now.clock24], ['OSLO', false]);
  a.blur();
  a.emit('visibilitychange');
  assert.deepEqual(copy(a.peek('record')()), now);

  a.asleep = c.asleep = false;   /* the panel in a's tray goes, so the next edit lands on the one now shown */
  c.press('Delete panel');
  await settle();
  a.type('catname', 'boards');
  assert.match(names(b.json(LS).cats), /^boards social/);

  await a.importFile({ cats: [{ id: 'x', name: 'x' }, { id: 'y', name: 'y' }] });   /* the last panel stays */
  a.asleep = c.asleep = true;
  a.press('Delete panel');
  c.field('catsel').value = 'y';
  c.field('catsel').fire('change');
  c.press('Delete panel');
  a.emit('visibilitychange');
  assert.equal(b.json(LS).cats.length, 1);
  assert.deepEqual(copy(a.peek('S').cats), b.json(LS).cats);
});

test('PUSH, EXPORT, and the question before a setup go by what another tab has just saved', async () => {
  const sent = [], setup = { linkIcons: true, city: 'TOKYO' };
  let file;
  const b = new Browser({ fetch: async (url, opt) => {
    if (!url.startsWith('https://api.github.com/')) return new Promise(() => {});
    if (opt.body) sent.push(JSON.parse(JSON.parse(opt.body).files['jp-startpage.json'].content));
    return Response.json({ id: 'abc123', files: { 'jp-startpage.json': { content: JSON.stringify(setup) } } });
  } });
  const a = await b.open(), c = await b.open();
  a.peek('window').URL = class extends URL { static createObjectURL(blob) { file = blob; return ''; } };
  [a, c].forEach((tab) => tab.press('Config'));
  a.press('GIST');
  a.type('gtoken', 'made-up');
  const meanwhile = async (change) => { a.field('gid').focus(); change(); await settle(); };   /* a waits for its field */

  await meanwhile(() => c.type('greeting', 'one'));
  a.press('PUSH');
  await settle();
  assert.equal(sent[0].greeting, 'one');
  await meanwhile(() => c.type('greeting', 'two'));
  a.press('EXPORT');
  assert.equal(JSON.parse(await file.text()).greeting, 'two');

  for (const load of [() => a.press('PULL'), () => a.importFile(setup)]) {
    c.press('FAVICONS OFF');
    a.blur();
    await b.wait(2000);
    await meanwhile(() => c.press('FAVICONS ON'));
    b.confirm = () => { c.type('city', 'OSLO'); return false; };   /* the other tab saves again while the question is open */
    await load();
    await settle();
    assert.match(a.asked.pop(), /changes:\n\n- Favicons to ON,/);
    assert.deepEqual([b.json(LS).linkIcons, b.json(LS).city], [false, 'TOKYO']);
  }
});

test('a tab shows another one\'s change at once, or as soon as it is not busy, and writes nothing', async () => {
  const b = new Browser(), a = await b.open(), c = await b.open();
  [a, c].forEach((tab) => tab.press('Config'));
  const writes = a.writes;
  c.press('°C');
  await settle();
  assert.equal(a.read('wx-temp'), '79°');

  for (const [start, stop] of [
    [() => a.field('greeting').focus(), () => a.blur()],
    [() => a.field('catsel').focus(), () => a.blur()],
    [() => a.peek('_dragC = 0'), () => a.peek('_dragC = null')],
    [() => a.peek('_dragL = 0'), () => a.peek('_dragL = null')]
  ]) {
    const was = a.read('wx-temp'), field = a.field('greeting');
    start();
    c.press('°' + b.json(LS).unit);
    await b.wait(5000);
    assert.equal(a.read('wx-temp'), was);
    assert.ok(a.field('greeting') === field, 'the field stays');
    stop();
    await b.wait(2000);
    assert.notEqual(a.read('wx-temp'), was);
  }
  assert.equal(a.writes, writes);
});

test('an HOUR rotation turns once with two tabs open', async () => {
  for (const turns of [['imgSched'], ['quoteSched'], ['imgSched', 'quoteSched']]) {
    const b = new Browser(), a = await b.open();
    await a.addImages('one.png', 'two.png', 'three.png', 'four.png');
    await a.importFile({ imgSched: 'off', quoteSched: 'off', ...Object.fromEntries(turns.map((k) => [k, 'hour'])) });
    b.now += 300;   /* the two clocks do not tick together */
    const c = await b.open();
    for (const asleep of [false, true]) {
      a.asleep = c.asleep = asleep;
      a.press('Next quote');
      a.press('Config');
      a.press('Image 1');
      a.press('Config');
      const was = b.json(LS);
      b.now += 3600000;
      await b.wait(3000);
      const now = b.json(LS), turned = (k) => (turns.includes(k) ? 1 : 0);
      assert.deepEqual([now.imgIdx, now.quoteIdx], [turned('imgSched'), (was.quoteIdx + turned('quoteSched')) % 4]);
    }
  }
});

test('a tab runs without working storage', async () => {
  const fail = () => { throw new Error('blocked'); }, nothing = () => null;
  for (const [getItem, setItem] of [[fail, fail], [nothing, fail], [nothing, nothing]]) {
    const b = new Browser({ localStorage: { getItem, setItem, removeItem: setItem } }), tab = await b.open();
    tab.press('Config');
    tab.press('Add panel');
    tab.press('Next quote');
    await tab.addImages('one.png');
    await tab.addImages('two.png');
    b.now += 86400000;
    await b.wait(2000);
    assert.deepEqual([tab.peek('S').cats.length, tab.peek('S').imgs.length, tab.reloads], [8, 2, 0]);
  }
});

test('a stored record is checked before use', async () => {
  const b = new Browser(), tab = await b.open(), good = b.json(LS);
  await tab.addImages('one.png');
  const some = { greets: null, bands: 5, boxH: '9', unit: 'K', imgIdx: 9, cats: [{}, { id: 'q' }, { id: 'q', links: 5 }] };
  for (const bad of [some, { ...some, theme: 'x' }, { cats: 5 }, [], 5, null]) {
    b.store.set(LS, JSON.stringify(bad));
    tab.emit('visibilitychange');
    for (const open of [() => tab, () => b.open()]) {
      const t = await open(), now = copy(t.peek('S'));
      assert.deepEqual([now.greets, now.bands, now.theme, now.boxH, now.unit],
        [good.greets, good.bands, good.theme, good.boxH, good.unit]);
      if (bad && bad.greets === null) assert.equal(new Set(now.cats.map((c) => c.id)).size, 3);
      assert.ok(now.cats.length && t.peek('curImg')());
      if (t !== tab) b.close(t);
    }
  }
});

/* ------------------------------------------------------------------ *
 * tray
 * ------------------------------------------------------------------ */
test('the first click on a tray button counts while a field has the focus', async () => {
  const b = new Browser(), tab = await b.open(), links = () => names(b.json(LS).cats[0].links);
  tab.press('Config');
  tab.press('Edit calendar');
  tab.type('el-l', 'diary');
  tab.type('nl', 'extra');
  await tab.mouse(tab.button('ADD'));
  assert.equal(links(), 'gmail diary drive notion linear extra');

  tab.type('el-l', 'agenda');   /* a drag of another row starts the same way */
  const row = tab.button('Edit notion').parentNode;
  row.fire('mousedown', { button: 0 });
  tab.blur();
  await b.wait(80);
  row.fire('dragstart', { clientY: 100, dataTransfer: { setData() {} } });
  row.fire('dragover', { clientY: -1 });
  assert.equal(links(), 'notion gmail agenda drive linear extra');
  await b.wait(300);
  row.fire('dragover', { clientY: 5 });
  row.fire('dragend');
  assert.equal(links(), 'gmail agenda drive linear extra notion');
});

test('a dropdown pressed from a field stays, and lists the name just typed', async () => {
  const b = new Browser(), tab = await b.open();
  tab.press('Config');
  tab.type('catname', 'renamed');
  const list = tab.field('catsel');
  await tab.mouse(list);
  assert.ok(tab.field('catsel') === list);
  assert.equal(list.children[0].textContent, 'renamed');
});

test('a press that ends without a mouseup holds the tray no longer than that', async () => {
  const b = new Browser(), tab = await b.open(), move = (buttons) => { tab.emit('mousemove', { type: 'mousemove', buttons }); return b.wait(0); };
  tab.press('Config');
  tab.button('GRID ON').fire('mousedown', { button: 0 });
  tab.press('24H');
  await move(1);
  assert.ok(tab.button('24H'));
  await move(0);
  assert.ok(tab.button('12H'));
});

test('a press removes the link it lands on while another tab changes the list', async () => {
  const b = new Browser(), tab = await b.open(), c = await b.open();
  [tab, c].forEach((t) => t.press('Config'));
  const x = tab.button('Remove drive');
  x.fire('mousedown', { button: 0 });
  c.press('Remove gmail');
  await settle();
  x.fire('mouseup');
  x.fire('click');
  assert.equal(names(b.json(LS).cats[0].links), 'calendar notion linear');
});

test('a link row stays open while another tab changes the panels, until its link is gone', async () => {
  const b = new Browser(), tab = await b.open(), c = await b.open(), S = tab.peek('S');
  const row = () => tab.field('el-l') && tab.field('el-l').value;
  [tab, c].forEach((t) => t.press('Config'));
  tab.type('tabtitle', 'x');
  c.press('Remove gmail');
  await settle();
  tab.press('Edit drive');
  await settle();
  assert.deepEqual([names(S.cats[0].links), row()], ['calendar drive notion linear', 'drive']);
  tab.type('el-u', 'files.example.com');   /* https:// comes when the row closes */
  tab.blur();
  await settle();
  c.press('Remove calendar');
  await settle();
  await b.wait(1500);
  assert.deepEqual([names(S.cats[0].links), row()], ['drive notion linear', 'drive']);
  c.press('Remove drive');
  await settle();
  await b.wait(1500);
  assert.deepEqual([names(S.cats[0].links), row()], ['notion linear', null]);
});

test('links keep their places when two tabs change a panel before either knows', async () => {
  const rename = (from, to) => (t) => { t.press('Edit ' + from); t.type('el-l', to); t.press('Done editing'); };
  const add = (t) => { t.type('nl', 'new'); t.press('ADD'); };
  const move = (label, clientY) => (t) => {
    const row = t.button('Edit ' + label).parentNode;
    row.fire('dragstart', { clientY: 100, dataTransfer: { setData() {} } });
    row.fire('dragover', { clientY });
    row.fire('dragend');
  };
  for (const [one, other, after] of [
    [rename('drive', 'files'), (t) => t.press('Remove gmail'), 'calendar files notion linear'],
    [rename('calendar', 'diary'), rename('gmail', 'mail'), 'mail diary drive notion linear'],
    [rename('linear', 'tasks'), add, 'gmail calendar drive notion tasks new'],
    [rename('calendar', 'diary'), move('gmail', 5), 'diary drive notion linear gmail'],
    [add, move('linear', -1), 'linear gmail calendar drive notion new']
  ]) {
    for (const order of [[one, other], [other, one]]) {
      const b = new Browser(), tabs = [await b.open(), await b.open()];
      tabs.forEach((t) => t.press('Config'));
      tabs.forEach((t, i) => order[i](t));
      await settle();
      await b.wait(1500);
      tabs.forEach((t) => assert.equal(names(t.peek('S').cats[0].links), after));
    }
  }
});

test('a press on a panel tab opens the panel while another tab saves', async () => {
  const b = new Browser(), tab = await b.open(), c = await b.open(), S = tab.peek('S');
  const panel = tab.button('workspace');
  panel.fire('mousedown', { button: 0 });
  c.press('Config');
  c.press('24H');
  await settle();
  assert.ok(panel.isConnected);
  panel.fire('mouseup');
  panel.fire('click');
  assert.equal(S.openId, 'workspace');
  await b.wait(1500);
  assert.equal(S.clock24, false);   /* the change comes later */
});

test('one rebuild follows when the focus moves from field to field', async () => {
  const b = new Browser(), tab = await b.open(), host = tab.peek('D').trayHost, remove = host.removeChild;
  host.removeChild = (n) => { tab.blur(); return remove.call(host, n); };   /* Chromium sends focusout for a field it removes */
  const due = () => b.timers.filter((t) => t.at === b.now);
  tab.press('Config');
  tab.type('greeting', 'one');
  tab.type('tabtitle', 'two');
  b.timers.splice(b.timers.indexOf(due()[0]), 1)[0].fn();
  assert.deepEqual(due(), []);
  assert.equal(tab.active, tab.field('tabtitle'));
});

test('a tray button or a panel tab keeps the focus when it is drawn anew', async () => {
  const b = machine(new Profile());
  b.confirm = () => false;
  const tab = await b.open(), S = tab.peek('S');
  await tab.addImages('one.png', 'two.png');
  tab.press('Config');
  const all = () => ['tray', 'panels'].flatMap((host) => tab.peek('D')[host].all())
    .filter((n) => n.getAttribute('role') === 'button' && !/^Remove /.test(n.getAttribute('aria-label')));
  const kept = (name, label) => {
    assert.ok(tab.active !== tab.body, 'the focus is lost after ' + label);
    assert.equal(tab.active.getAttribute('data-k'), name);
    assert.equal(all().filter((n) => n.getAttribute('data-k') === name).length, 1);
  };
  const visit = (n) => {
    const name = n.getAttribute('data-k'), label = n.getAttribute('aria-label') || n.textContent;
    n.focus();
    tab.key('Enter');
    kept(name, label);
    tab.peek('render')();   /* as another tab can cause it */
    kept(name, label);
  };
  for (let i = 0; i < all().length; i++) visit(all()[i]);
  tab.press('PROFILE');
  visit(tab.button('PROFILE SYNC OFF'));

  await tab.mouse(tab.button('FIT'));
  tab.key('w');
  assert.equal(tab.active.ring, false);   /* the hotkey draws no outline on it */
  kept('FIT', 'FIT');

  const panels = S.cats.length;   /* a held key acts once */
  tab.button('Delete panel').focus();
  tab.key('Enter');
  tab.key('Enter', { repeat: true });
  assert.equal(S.cats.length, panels - 1);
});

test('what takes the place of a control that is gone gets the focus', async () => {
  const tab = await new Browser().open(), on = () => tab.active.getAttribute('aria-label') || tab.active.textContent;
  const enter = (n) => { n.focus(); tab.peek('render')(); tab.key('Enter'); };
  tab.press('Config');
  enter(tab.button('Remove drive'));
  assert.equal(on(), 'Edit notion');
  enter(tab.button('Remove linear'));
  assert.equal(on(), 'Edit notion');
  tab.key('Enter');
  enter(tab.field('el-l'));
  assert.equal(on(), 'Edit notion');
  ['gmail', 'calendar', 'notion'].forEach((name) => enter(tab.button('Remove ' + name)));
  assert.equal(on(), 'ADD');
  tab.press('APPROX');
  tab.peek('geoFail')('NO CONSENT');
  enter(tab.button('NO CONSENT'));
  assert.equal(on(), 'APPROX');

  tab.press('Config');
  tab.press('forums·boards');
  tab.peek('D').panels.querySelector('[href]').focus();
  tab.key('Escape');
  assert.equal(on(), 'forums·boards');
});

test('every tray field has a name of its own', async () => {
  const tab = await new Browser().open(), found = {};
  const look = () => tab.body.all().forEach((n) => {
    const key = n.getAttribute('data-k');
    if (key && /^(INPUT|SELECT|TEXTAREA)$/.test(n.tagName)) found[key] = n.getAttribute('aria-label') || n.getAttribute('placeholder');
  });
  tab.press('Config');
  tab.press('Edit gmail');
  tab.press('CUSTOM');
  look();
  tab.press('URL');
  tab.press('GIST');
  tab.press('ONE GREETING');
  look();
  assert.equal(Object.keys(found).length, 28);
  assert.deepEqual(Object.keys(found).filter((key) => !found[key]), []);
  delete found['el-l'];   /* the open row and the row that adds a link both ask for a label and a url */
  delete found['el-u'];
  assert.equal(new Set(Object.values(found)).size, 26);
});

test('an option says that it is on, and an opener that it is open', async () => {
  const tab = await new Browser().open();
  await tab.addImages('one.png', 'two.png');
  const state = (name, what) => tab.button(name).getAttribute('aria-' + what);
  const open = () => ['Config', 'workspace', 'servers'].map((name) => state(name, 'expanded')).join(' ');
  assert.equal(open(), 'false false false');
  tab.press('workspace');
  tab.press('Config');
  assert.equal(open(), 'true true false');

  for (const name of ['MANUAL', 'BUILT-IN', 'PROFILE', 'Accent #d4cdb8', 'Image 1']) assert.equal(state(name, 'pressed'), 'true', name);
  tab.press('Accent #c1503c');
  tab.press('Image 2');
  tab.press('GIST');
  for (const name of ['Accent #d4cdb8', 'Image 1', 'PROFILE']) assert.equal(state(name, 'pressed'), 'false', name);
  const all = tab.body.all().filter((n) => /^(opt|sw|th)( on)?$/.test(n.className));
  assert.ok(all.length > 20 && all.every((n) => n.getAttribute('aria-pressed') === String(/ on$/.test(n.className))));

  tab.press('Config');
  tab.press('workspace');
  assert.equal(open(), 'false false false');
});

test('an open tray shows and edits the colors of the mode that the system turns to', async () => {
  const b = new Browser(), tab = await b.open(), S = tab.peek('S');
  const shown = () => ['accent', 'ground'].map((kind) => tab.field('hex-' + kind).value + ' ' + tab.field(kind + '-1').getAttribute('aria-label'));
  tab.press('Config');
  tab.field('hex-accent').focus();
  b.system(false);
  assert.deepEqual(shown(), ['33302a Accent #8c3122', 'c9c6b5 Ground #ded9c6']);
  assert.equal(tab.active, tab.field('hex-accent'));
  tab.type('hex-accent', '112233');
  assert.deepEqual(copy(S.theme.ac), { d: '#d4cdb8', l: '#112233' });
  tab.press('SYSTEM');   /* now DARK */
  b.system(true);
  b.system(false);
  assert.deepEqual(shown(), ['d4cdb8 Accent #c1503c', '12100d Ground #000000']);
});

test('the text size depends only on the greetings in use', async () => {
  const tab = await new Browser().open(), S = tab.peek('S');
  const size = (greetMode, greeting, night) => {
    const text = (n) => 'x'.repeat(n);
    Object.assign(S, { greetMode, greeting: text(greeting), greets: { morning: text(2), afternoon: text(2), evening: text(2), night: text(night) } });
    return tab.peek('computeSizing')().sc;
  };
  assert.equal(size('static', 2, 40), size('static', 2, 2));
  assert.ok(size('static', 40, 2) < size('static', 2, 2));
  assert.equal(size('time', 40, 2), size('time', 2, 2));
  assert.ok(size('time', 2, 40) < size('time', 2, 2));
});

/* ------------------------------------------------------------------ *
 * keyboard
 * ------------------------------------------------------------------ */
test('Escape closes the tray from inside a field, but not during a composition', async () => {
  const tab = await new Browser().open(), S = tab.peek('S');
  for (const name of ['greeting', 'hex-accent', 'catsel', 'qcustom']) {
    tab.press('Config');
    if (!tab.field(name)) tab.press('CUSTOM');
    tab.field(name).focus();
    tab.key('Escape', { isComposing: true });
    tab.key('Escape', { keyCode: 229 });
    tab.key('Escape', { altKey: true });
    assert.ok(S.trayOpen);
    tab.key('Escape');
    assert.ok(!S.trayOpen, name);
  }
});

test('a paste goes to the field with the focus, not to an unfinished search line', async () => {
  const tab = await new Browser().open(), S = tab.peek('S');
  let taken;
  const paste = () => { taken = false; tab.active.fire('paste', { clipboardData: { getData: () => 'made-up' }, preventDefault() { taken = true; } }); };
  tab.press('Config');
  tab.press('GIST');
  tab.key('/');
  tab.field('gtoken').focus();
  paste();
  assert.deepEqual([S.line, taken], ['/', false]);
  tab.blur();
  paste();
  assert.deepEqual([S.line, taken], ['/made-up', true]);
});

test('characters typed with Option on a Mac reach the search line', async () => {
  for (const [platform, line] of [['MacIntel', '/@łd÷'], ['Win32', '/']]) {
    const tab = await new Browser({ platform }).open(), S = tab.peek('S');
    tab.key('w', { altKey: true });   /* a hotkey takes no Option */
    assert.equal(S.line, '');
    tab.key('/');
    for (const key of ['@', 'ł', 'd', '÷', 'Dead', 'Backspace', 'Enter', 'Escape']) tab.key(key, { altKey: true });
    tab.key('@', { altKey: true, ctrlKey: true });
    tab.key('@', { altKey: true, metaKey: true });
    assert.equal(S.line, line);
  }
});

test('Backspace removes a whole character from the search line', async () => {
  const tab = await new Browser().open(), S = tab.peek('S');
  const after = (text) => {
    S.line = '/a' + text;
    tab.key('Backspace');
    return S.line;
  };
  const whole = {
    letter: 'b', emoji: '\u{1f44d}', 'skin tone': '\u{1f44d}\u{1f3fd}', flag: '\u{1f1f8}\u{1f1ec}',
    family: '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', heart: '\u2764\ufe0f', keycap: '1\ufe0f\u20e3',
    'rare kanji': '\u{20bb7}', 'kanji variant': '\u845b\u{e0100}'
  };
  for (const name in whole) {
    assert.equal(after(whole[name]), '/a', name);
    assert.equal(after(whole[name] + whole[name]), '/a' + whole[name], name);
  }
  assert.equal(after('e\u0301'), '/ae');   /* a separate accent, and a Thai tone mark, go first */
  assert.equal(after('\u0e17\u0e35\u0e48'), '/a\u0e17\u0e35');
  S.line = '/';
  tab.key('Backspace');
  assert.equal(S.line, '');

  tab.peek('Intl').Segmenter = undefined;   /* an older browser */
  assert.equal(after(whole.emoji), '/a');
});

test('the hotkey that a name shows is the one that works', async () => {
  const tab = await new Browser().open(), S = tab.peek('S');
  const shown = () => tab.peek('D').panels.children[0].children[0].textContent;
  const opens = (key) => { tab.blur(); S.openId = null; tab.key(key); return (S.cats.find((c) => c.id === S.openId) || {}).name; };
  tab.press('Config');
  tab.type('catkey', '');
  assert.deepEqual([shown(), opens('w')], ['/w/orkspace', 'workspace']);
  tab.type('catname', '日本 Web');
  assert.deepEqual([shown(), opens('w')], ['日本 /W/eb', '日本 Web']);
  tab.type('catname', '日本');
  assert.deepEqual([shown(), opens('w'), opens('日')], ['日本', undefined, undefined]);
  tab.type('catkey', '日');
  assert.equal(shown(), '日本');
  tab.type('catkey', '');
  for (const blank of ['', ' ']) {   /* with no text at all there is nothing to click */
    tab.type('catname', blank);
    assert.equal(shown().trim(), '//');
  }
  tab.type('catname', 'files');   /* another panel's own key comes first, and the tray warns */
  assert.equal(opens('f'), 'forums·boards');
  tab.peek('render')();
  assert.match(tab.field('catkey').className, / bad$/);

  tab.press('Edit gmail');
  tab.type('el-k', '');
  tab.type('nl', '日本');
  tab.press('ADD');
  assert.equal(S.cats[0].links[5].key, '');
  tab.key('Escape');   /* the row is still open */
  S.openId = S.cats[0].id;
  tab.key('g');
  assert.match(tab.peek('location').href, /mail\.google/);
  S.editLinkIdx = null;
  tab.press('Config');
  assert.deepEqual(['gmail', '日本'].map((name) => tab.button('Edit ' + name).children[0].textContent), ['g', '']);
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

test('images from before the image store move into it, and one that is refused stays where it was', async () => {
  const b = new Browser({ refusePut: (blob) => blob.type === 'image/gif' });
  const old = (id, type) => ({ id, s: 1, x: 0, y: 0, src: 'data:' + type + ';base64,' + btoa(type) });
  b.store.set(IMAGES, JSON.stringify([old('one', 'image/png'), old('two', 'image/gif')]));
  const start = async () => {
    const tab = await b.open(), S = tab.peek('S');
    assert.ok(S.imgs.length === 2 && S.imgs.every((im) => tab.peek('imgSrc')(im)), 'both show');
    b.close(tab);
    return b.json(IMAGES).map((im) => 'src' in im);
  };
  assert.deepEqual(await start(), [false, true]);
  assert.equal(await b.blobs.get('one').text(), 'image/png');
  b.refusePut = () => false;   /* the next start tries again */
  assert.deepEqual(await start(), [false, false]);
  assert.equal(await b.blobs.get('two').text(), 'image/gif');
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

test('a city picked in one tab gets its forecast in the other, which does not ask again', async () => {
  const asked = [], answer = weather({ TOKYO: 7, OSLO: 3 });
  const b = new Browser({ fetch: (url) => { asked.push(url); return answer(url); } });
  const a = await b.open(), c = await b.open(), before = asked.length;
  c.press('Config');
  c.type('city', 'OSLO');
  await settle();
  assert.deepEqual([a.read('wx-city'), a.read('wx-temp')], ['OSLO · 天気', '—°']);
  await b.wait(5000);
  assert.equal(a.read('wx-temp'), '3°');
  assert.equal(asked.length, before + 2);   /* the place and its forecast */
});

test('a weather mode changed and changed back in one tab leaves the other its place name', async () => {
  const asked = [], city = weather({ TOKYO: 7 }), berlin = { latitude: 52.5, longitude: 13.4, cityName: 'BERLIN' };
  const forecast = { current: { temperature_2m: 3, weather_code: 0 }, daily: { temperature_2m_max: [5], temperature_2m_min: [1] } };
  const b = new Browser({ fetch: (url) => {
    asked.push(url);
    if (/freeipapi/.test(url)) return Promise.resolve(Response.json(berlin));
    return /latitude=52/.test(url) ? Promise.resolve(Response.json(forecast)) : city(url);
  } });
  const a = await b.open();
  a.press('Config');
  a.press('APPROX');
  await settle();
  const c = await b.open();
  assert.deepEqual([a, c].map((t) => t.read('wx-city')), ['BERLIN · 天気', 'BERLIN · 天気']);
  for (const mode of ['MANUAL', 'APPROX']) { a.press(mode); await settle(); }
  const before = asked.length;
  await b.wait(5000);
  assert.deepEqual([c.read('wx-city'), c.read('wx-temp')], ['BERLIN · 天気', '3°']);
  assert.equal(asked.length, before);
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

  /* many panels with one id stay quick to read and small to store */
  await tab.importFile({ cats: Array.from({ length: 300 }, () => ({ id: 'q' })) });
  assert.equal(new Set(cats().map((c) => c.id)).size, 300);
  assert.ok(cats().every((c) => c.id.length < 8));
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
  for (const file of [{}, { name: 'x', version: '1.0.0', scripts: {} }, { theme: 'dark', cats: [], unit: 'K', bands: { morning: '5' } },
    { city: 'OSLO', cats: [{ id: { toString: 1 } }] }]) {
    await tab.importFile(file);
    assert.equal(tab.peek('S').cfgMsg, 'NOT A CONFIG FILE', JSON.stringify(file));
    assert.deepEqual(copy(tab.peek('exportable')()), before);
  }
  await tab.importFile({ name: 'x', city: 'OSLO', unit: 'K' });
  assert.equal(tab.peek('S').cfgMsg, 'LOADED');
  assert.deepEqual(copy(tab.peek('exportable')()), { ...before, city: 'OSLO' });
});

test('a weather mode that comes from an import or another machine drops the old place name', async () => {
  const profile = new Profile(), b = machine(profile), c = machine(profile);
  b.fetch = c.fetch = weather({ TOKYO: 7 });
  const tab = await syncOn(b), far = await syncOn(c);
  assert.equal(tab.read('wx-temp'), '7°');
  await far.importFile({ geoMode: 'approx' });
  await c.wait(3000);
  for (const t of [far, tab]) {
    assert.equal(t.peek('S').geoMode, 'approx');
    assert.ok(t.shows('LOCATING…'));
  }
});

test('an address typed in one tab gets its icon in another once the panel is opened again', async () => {
  const b = new Browser(), a = await b.open(), c = await b.open();
  const icons = (t) => t.body.all().map((n) => (String(n.getAttribute('src')).match(/favicons\?.*domain=(.+)/) || [])[1]).filter(Boolean);
  a.press('Config');
  a.press('FAVICONS OFF');
  await settle();
  c.press('workspace');
  const others = icons(c).slice(1);
  assert.equal(others.length, 4);
  a.press('Edit gmail');
  for (const typed of ['https://payroll.ac', 'https://payroll.acme.in', 'https://payroll.acme.internal']) {
    a.type('el-u', typed);
    await b.wait(20000);
    assert.equal(c.peek('S').cats[0].links[0].url, typed);
    assert.deepEqual(icons(c), others);
  }
  a.type('el-u', 'https://payroll.acme.com');
  a.press('Done editing');
  await b.wait(60000);
  assert.deepEqual(icons(c), others);
  c.press('workspace');
  c.press('workspace');
  assert.deepEqual(icons(c), ['payroll.acme.com', ...others]);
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

test('a PUSH that gets no answer ends, and a late answer still counts', async () => {
  const sent = [], answers = [];
  const b = new Browser({ fetch: (url, opt) => new Promise((answer, fail) => {
    if (!url.startsWith('https://api.github.com/')) return;
    sent.push(opt.method);
    answers.push(answer);
    if (opt.signal) opt.signal.addEventListener('abort', () => fail(opt.signal.reason));
  }) });
  const tab = await b.open();
  tab.press('Config');
  tab.press('GIST');
  tab.type('gtoken', 'made-up');
  tab.press('PUSH');
  await b.wait(20000);
  assert.ok(tab.shows('FAILED'));
  tab.press('PUSH');
  assert.deepEqual(sent, ['POST', 'POST']);
  await b.wait(20000);

  answers[0](new Response('{"id":"abc123"}'));   /* the gist was made after all */
  await settle();
  tab.press('PUSH');
  assert.deepEqual(sent, ['POST', 'POST', 'PATCH']);
  answers[1](new Response('{"id":"def456"}'));
  await settle();
  assert.equal(b.json(LS).gistId, 'abc123');
  assert.ok(!tab.shows('PUSHED'));
});

test('the newest PUSH says which gist is used', async () => {
  const sent = [];
  const b = new Browser({ fetch: (url, opt) => new Promise((answer, fail) => {
    if (!url.startsWith('https://api.github.com/')) return;
    opt.signal.addEventListener('abort', () => fail(opt.signal.reason));
    sent.push({ signal: opt.signal, answer: (id) => { answer(Response.json({ id })); return settle(); } });
  }) });
  const tab = await b.open(), id = () => [b.json(LS).gistId, tab.field('gid').value];
  tab.press('Config');
  tab.press('GIST');
  tab.type('gtoken', 'made-up');
  tab.press('PUSH');
  await b.wait(20000);
  tab.press('PUSH');
  await sent[0].answer('first');   /* this gist holds what the setup was then */
  assert.deepEqual(id(), ['first', 'first']);
  await sent[1].answer('second');
  assert.deepEqual(id(), ['second', 'second']);

  tab.press('PUSH');
  await b.wait(20000);
  assert.ok(sent[2].signal.aborted);   /* it could reach the gist after a newer one */
  tab.press('PUSH');
  tab.type('gid', '');
  await sent[3].answer('second');
  assert.deepEqual(id(), ['', '']);
});

test('two tabs that each make a gist keep the one of the newer PUSH', async () => {
  for (const order of [['older', 'newer'], ['newer', 'older']]) {
    const answer = {};
    const b = new Browser({ fetch: (url) => new Promise((done) => {
      if (url.startsWith('https://api.github.com/')) answer[answer.older ? 'newer' : 'older'] = (id) => done(Response.json({ id }));
    }) });
    const tabs = [await b.open(), await b.open()];
    for (const tab of tabs) {
      tab.press('Config');
      tab.press('GIST');
      tab.type('gtoken', 'made-up');
      tab.press('PUSH');
      await b.wait(600);
    }
    for (const id of order) {
      answer[id](id);
      await b.wait(1000);
    }
    assert.deepEqual([b.json(LS).gistId, ...tabs.map((tab) => tab.field('gid').value)], ['newer', 'newer', 'newer']);
  }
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

test('the GitHub token is stored only in the extension', async () => {
  for (const protocol of ['chrome-extension:', 'moz-extension:', 'file:', 'http:', 'https:']) {
    const sent = [], kept = protocol.endsWith('-extension:');
    const b = new Browser({ protocol, fetch: async (url, opt) => {
      if (!url.startsWith('https://api.github.com/')) return new Promise(() => {});
      sent.push(opt.headers.Authorization);
      return Response.json({ id: 'abc123' });
    } });
    /* an earlier version stored it everywhere; it still serves the page that finds it */
    b.store.set(LS, JSON.stringify({ gistToken: 'made-up-1', gistId: 'abc123' }));
    const tab = await b.open(), inStore = () => [...b.store.values()].join().match(/made-up-\d/g);
    assert.deepEqual(inStore(), kept ? ['made-up-1'] : null, protocol);
    tab.press('Config');
    tab.press('GIST');
    tab.press('PUSH');
    await settle();
    tab.type('gtoken', 'made-up-2');
    tab.press('PUSH');
    await settle();
    assert.deepEqual(sent, ['Bearer made-up-1', 'Bearer made-up-2']);

    const next = await b.open();   /* and a change here leaves the token of the first tab alone */
    next.press('Next quote');
    await settle();
    assert.equal(tab.field('gtoken').value, 'made-up-2');
    assert.equal(next.peek('S').gistToken, kept ? 'made-up-2' : '');
    assert.deepEqual(inStore(), kept ? ['made-up-2'] : null, protocol);
  }
});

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
  b.close(tab);
  await b.open();   /* the next start tries again */
  assert.equal(profile.setup.quoteCustom, 'short');
  assert.deepEqual(Object.keys(profile.items), ['p0', 'pmeta']);
});

test('a setup of kana and emoji is cut into parts that fit, and comes back whole', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b);
  const text = ('作者, "静けさ" ' + '\u{1f338}'.repeat(20) + '\n').repeat(500);
  tab.press('CUSTOM');
  for (const lead of ['', 'x', 'xx', 'xxx']) {   /* each one moves the cuts */
    tab.type('qcustom', lead + text);
    await b.wait(3000);
    assert.equal(profile.setup.quoteCustom, lead + text);
    for (let i = 0; i < profile.items.pmeta.n; i++) {
      const key = 'p' + i, part = profile.items[key];
      assert.ok(Buffer.byteLength(key + JSON.stringify(part)) <= 8192, key);
      assert.ok(part.isWellFormed(), key + ' ends inside an emoji');
    }
  }
  const far = await syncOn(machine(profile));
  assert.equal(far.peek('S').quoteCustom, 'xxx' + text);
});

test('a setup in few parts replaces one in many that fills the storage', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b);
  const raw = JSON.stringify({ ...profile.setup, quoteCustom: 'q'.repeat(90000) }), items = {};
  for (let i = 0; i * 4000 < raw.length; i++) items['p' + i] = raw.slice(i * 4000, (i + 1) * 4000);
  items.pmeta = { n: Object.keys(items).length, at: b.now, rev: 'far', sum: tab.peek('psSum')(raw), has: { far: b.now } };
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
  for (const missing of ['pmeta', 'p0']) {
    const profile = new Profile(), b = machine(profile), tab = await syncOn(b);
    b.close(tab);
    delete profile.items[missing];
    const c = machine(profile), fresh = await syncOn(c);
    fresh.type('city', 'OSLO');
    await c.wait(3000);
    assert.equal(profile.writes, 1, missing);
    if (missing === 'pmeta') continue;
    await b.open();   /* this machine knows what is missing */
    assert.equal(profile.setup.city, 'TOKYO');
  }
});

test('a failed read of the profile writes nothing', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b);
  profile.refuse = (method) => method === 'get';
  tab.type('city', 'OSLO');
  await b.wait(3000);
  await b.open();
  assert.deepEqual([profile.writes, profile.setup.city], [1, 'TOKYO']);
  profile.refuse = () => false;
  await b.open();
  assert.equal(profile.setup.city, 'OSLO');
});

test('a change made just before the page closes is pushed at the next start', async () => {
  const profile = new Profile(), b = machine(profile), c = machine(profile);
  let tab = await syncOn(b);
  const far = await syncOn(c);
  tab.type('greeting', 'one');
  b.close(tab);
  tab = await b.open();
  assert.equal(profile.setup.greeting, 'one');

  tab.press('Config');   /* a change from another machine comes first */
  tab.type('greeting', 'two');
  tab.press('Add panel');
  b.close(tab);
  far.type('city', 'OSLO');
  far.press('Delete panel');
  await c.wait(3000);
  tab = await b.open();
  for (const setup of [profile.setup, copy(far.peek('S')), copy(tab.peek('S'))]) {
    assert.deepEqual([setup.greeting, setup.city], ['two', 'OSLO']);
    assert.match(names(setup.cats), /^forums.* new panel$/);
  }

  tab.press('Config');   /* the next change comes while the first is on its way */
  tab.press('24H');
  profile.refuse = (method) => { if (method === 'set') tab.press('°C'); return false; };
  await b.wait(2600);
  profile.refuse = () => false;
  b.close(tab);
  tab = await b.open();
  assert.deepEqual([profile.setup.clock24, profile.setup.unit], [false, 'F']);
});

test('what an earlier version has synced is taken as it stands', async () => {
  const profile = new Profile(), b = machine(profile), c = machine(profile), SYNC = 'jp-startpage-sync-v1';
  let tab = await syncOn(b);
  const far = await syncOn(c), first = b.store.get(SYNC);
  tab.type('greeting', 'one');
  await b.wait(3000);
  b.close(tab);
  b.store.set(SYNC, first);   /* it knows nothing of this key, which still holds an older setup */
  c.now += 1000;
  far.type('greeting', 'two');
  await c.wait(3000);
  tab = await b.open();
  assert.deepEqual([profile.setup.greeting, tab.peek('S').greeting], ['two', 'two']);

  tab.press('Config');
  tab.press('24H');
  b.close(tab);
  b.store.delete(SYNC);
  await b.open();
  assert.equal(profile.setup.clock24, false);
});

test('what two machines save before their browsers sync is kept on both', async () => {
  const here = new Profile(), there = new Profile(), b = machine(here), c = machine(there);
  const tab = await syncOn(b);
  replace(there, here.items);
  const far = await syncOn(c);
  tab.type('greeting', 'one');
  tab.press('Add panel');
  far.type('city', 'OSLO');
  far.press('Delete panel');
  await b.wait(3000);
  await c.wait(3000);
  replace(here, there.items);
  await b.wait(3000);
  replace(there, here.items);
  await c.wait(3000);
  for (const setup of [here.setup, copy(tab.peek('S')), copy(far.peek('S'))]) {
    assert.deepEqual([setup.greeting, setup.city], ['one', 'OSLO']);
    assert.match(names(setup.cats), /^forums.* new panel$/);
  }
  assert.deepEqual([here.writes, there.writes], [3, 1]);

  tab.type('greeting', 'two');   /* a later change replaces those, also when another one crosses it */
  tab.press('Delete panel');
  far.type('city', 'PARIS');
  await b.wait(3000);
  await c.wait(3000);
  replace(here, there.items);
  await b.wait(3000);
  assert.deepEqual([here.setup.greeting, here.setup.city], ['two', 'PARIS']);
  assert.doesNotMatch(names(here.setup.cats), /new panel/);
});

test('a setup from an earlier version and a fast clock hides no later change', async () => {
  const here = new Profile(), there = new Profile(), b = machine(here), c = machine(there), tab = await syncOn(b);
  here.change({ pmeta: { n: 1, at: b.now + 3600000, rev: 'old' } });   /* 1.3.3 writes no more than this */
  await b.wait(3000);
  replace(there, here.items);
  const far = await syncOn(c);
  tab.type('greeting', 'one');
  far.type('city', 'OSLO');
  [tab, far].forEach((t) => t.blur());
  await b.wait(3000);
  await c.wait(3000);
  replace(here, there.items);
  await b.wait(3000);
  assert.deepEqual([here.setup.greeting, here.setup.city], ['one', 'OSLO']);
});

test('an earlier setup that the browser puts back undoes nothing', async () => {
  const profile = new Profile(), b = machine(profile);
  let tab = await syncOn(b);
  const old = copy(profile.items);
  for (const city of ['OSLO', 'PARIS']) {
    tab.type('city', city);
    tab.press('Delete panel');
    await b.wait(3000);
  }
  b.close(tab);
  replace(profile, old);
  tab = await b.open();
  for (const setup of [profile.setup, copy(tab.peek('S'))]) assert.deepEqual([setup.city, setup.cats.length], ['PARIS', 5]);
});

test('two machines that turn sync on before their browsers sync keep both setups', async () => {
  const here = new Profile(), there = new Profile(), b = machine(here), c = machine(there);
  const tab = await b.open(), far = await syncOn(c);
  tab.press('Config');
  tab.type('city', 'OSLO');
  tab.press('Delete panel');
  tab.press('PROFILE SYNC OFF');
  far.type('greeting', 'from afar');
  far.blur();
  await b.wait(3000);
  await c.wait(3000);
  replace(here, there.items);
  await b.wait(3000);
  replace(there, here.items);
  await c.wait(3000);
  for (const setup of [here.setup, copy(tab.peek('S')), copy(far.peek('S'))]) {
    assert.deepEqual([setup.city, setup.greeting, setup.cats.length], ['OSLO', 'from afar', 6]);
  }
});

test('two machines that got a panel from one file keep the links of both', async () => {
  const here = new Profile(), there = new Profile(), b = machine(here), c = machine(there);
  const tab = await b.open(), far = await c.open();
  for (const [t, name] of [[tab, 'near'], [far, 'far']]) {
    const links = ['one', name].map((label) => ({ label, key: '', url: 'https://' + label + '.example' }));
    await t.importFile({ cats: [{ id: 'shared', name: 'shared', key: 's', links }] });
    t.press('Config');
    t.press('PROFILE SYNC OFF');
  }
  await b.wait(3000);
  await c.wait(3000);
  replace(here, there.items);
  await b.wait(3000);
  replace(there, here.items);
  await c.wait(3000);
  for (const setup of [here.setup, tab.peek('S'), far.peek('S')]) assert.equal(names(setup.cats[0].links), 'one near far');
});

test('a copy of a browser profile on another machine undoes nothing', async () => {
  const here = new Profile(), there = new Profile(), b = machine(here), c = machine(there), tab = await syncOn(b);
  replace(there, here.items);
  c.store = new Map(b.store);
  const far = await c.open();
  far.press('Config');
  far.type('city', 'OSLO');
  await c.wait(3000);
  b.now += 60000;
  for (const label of ['one', 'two']) {   /* each of the two saves something that the other has not got */
    tab.type('greeting', label);
    tab.press('Add panel');
    await b.wait(3000);
  }
  replace(there, here.items);
  far.blur();
  await c.wait(3000);
  replace(here, there.items);
  tab.blur();
  await b.wait(3000);
  for (const setup of [here.setup, copy(tab.peek('S')), copy(far.peek('S'))]) {
    assert.deepEqual([setup.greeting, setup.city, setup.cats.length], ['two', 'OSLO', 9]);
  }
});

test('a machine that was away for many saves keeps its own change and takes the others', async () => {
  const here = new Profile(), there = new Profile(), b = machine(here), c = machine(there), tab = await syncOn(b);
  replace(there, here.items);
  const far = await syncOn(c);
  far.type('city', 'OSLO');
  await c.wait(3000);
  tab.press('Delete panel');
  for (let i = 0; i < 60; i++) {   /* more than the IDs that a setup carries */
    tab.type('greeting', 'no. ' + i);
    await b.wait(3000);
  }
  assert.equal(here.items.pmeta.was.length, 40);
  replace(there, here.items);
  far.blur();
  await c.wait(3000);
  assert.deepEqual([there.setup.greeting, there.setup.city, there.setup.cats.length], ['no. 59', 'OSLO', 6]);
});

test('a setup with parts of another is not taken, and is made whole', async () => {
  const here = new Profile(), there = new Profile(), b = machine(here), c = machine(there);
  const tab = await syncOn(b);
  tab.press('CUSTOM');
  tab.type('qcustom', 'q'.repeat(12000));
  await b.wait(3000);
  replace(there, here.items);
  const far = await syncOn(c), before = copy(there.items);
  tab.type('city', 'OSAKA');
  await b.wait(3000);
  const mixed = { ...copy(here.items), p0: before.p0 };

  replace(there, mixed);
  await c.wait(3000);
  await c.open();
  assert.deepEqual([far.peek('S').city, there.writes], ['TOKYO', 0]);
  here.change({ p0: before.p0 });   /* the machine that wrote it hears of the part alone */
  await b.wait(3000);
  assert.deepEqual([here.setup.city, here.writes], ['OSAKA', 4]);
  replace(there, here.items);
  await c.wait(3000);
  assert.equal(far.peek('S').city, 'OSAKA');

  replace(there, { ...mixed, pmeta: { ...mixed.pmeta, rev: 'far' } });   /* and if that one never comes back */
  await c.wait(600000);
  await c.open();
  assert.equal(there.setup.city, 'OSAKA');
});

test('the record of earlier setups has a limit and keeps the first', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b), SYNC = 'jp-startpage-sync-v1';
  tab.press('CUSTOM');
  for (let i = 0; i < 20; i++) {
    tab.type('qcustom', i + 'q'.repeat(20000));
    await b.wait(3000);
  }
  const log = b.json(SYNC).log;
  assert.ok(b.store.get(SYNC).length < 310000);
  assert.ok(log.length > 10);
  assert.deepEqual([log[0].cfg.quoteCustom.length, log.at(-1).cfg.quoteCustom], [20002, '']);
});

test('turning sync on takes a newer setup as a whole', async () => {
  const profile = new Profile(), b = machine(profile), c = machine(profile);
  const tab = await syncOn(b), far = await syncOn(c);
  tab.press('PROFILE SYNC ON');
  tab.type('city', 'OSLO');
  tab.press('24H');
  c.now += 1000;
  far.type('city', 'PARIS');
  await c.wait(3000);
  tab.press('PROFILE SYNC OFF');
  await b.wait(3000);
  for (const setup of [profile.setup, tab.peek('S')]) assert.deepEqual([setup.city, setup.clock24], ['PARIS', true]);
});

test('a push carries what another tab has stored', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b), c = await b.open();
  tab.type('city', 'OSLO');
  c.press('Config');
  c.press('24H');
  b.close(c);
  await b.wait(5000);
  tab.blur();
  await b.wait(5000);
  assert.deepEqual([profile.setup.city, profile.setup.clock24], ['OSLO', false]);
});

test('sync that ends in one tab ends in another that has a field in use', async () => {
  /* two timers look for a change by turns, so the field is left at several moments */
  for (const end of ['PROFILE SYNC ON', 'RESET DEFAULTS']) for (let left = 500; left <= 2500; left += 500) {
    const profile = new Profile(), b = machine(profile), c = machine(profile);
    const tab = await syncOn(b), far = await syncOn(c);
    let next = await b.open();
    next.press('Config');
    tab.type('city', 'OSLO');
    tab.asleep = true;
    next.press(end);
    await settle();
    if (next.reloads) { b.close(next); next = await b.open(); next.press('Config'); }
    next.type('tabtitle', 'for this computer');
    far.type('greeting', 'from afar');
    await c.wait(3000);
    const writes = profile.writes;
    await b.wait(left);
    tab.blur();
    await b.wait(6000);
    for (const now of [b.json(LS), tab.peek('S')]) {
      assert.deepEqual([now.profileSync, now.greeting, now.tabTitle], [false, 'ターミナル接続確立：ハロー', 'for this computer'], end + ' ' + left);
    }
    assert.equal(profile.writes, writes);
  }
});

test('sync that starts in one tab pushes what another was typing', async () => {
  const profile = new Profile(), b = machine(profile), tab = await b.open(), next = await b.open();
  [tab, next].forEach((t) => t.press('Config'));
  tab.field('greeting').focus();
  next.press('PROFILE SYNC OFF');
  await b.wait(10000);   /* that tab has no push waiting */
  tab.type('greeting', 'typed meanwhile');
  tab.blur();
  await b.wait(6000);
  assert.equal(profile.setup.greeting, 'typed meanwhile');
});

test('sync that ends while another tab writes leaves no record of earlier setups', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b), c = await b.open();
  c.press('Config');
  profile.refuse = (method) => { if (method === 'set') c.press('PROFILE SYNC ON'); return false; };
  tab.type('city', 'OSLO');
  await b.wait(3000);
  assert.deepEqual([...b.store.keys()], [LS]);
});

test('a link typed in one tab while another hears of a shorter setup is not doubled', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b);
  tab.press('CUSTOM');
  tab.type('qcustom', 'q'.repeat(12000));
  await b.wait(3000);
  await b.open();
  tab.type('qcustom', '');
  tab.press('Edit gmail');
  const field = tab.body.all().find((n) => n.value === 'gmail').getAttribute('data-k');
  tab.type(field, 'mail');
  const writes = profile.writes;
  profile.refuse = (method) => {   /* the other tab reads what this one has just written */
    if (method === 'get' && profile.writes > writes) { profile.refuse = () => false; tab.type(field, 'my mail'); }
    return false;
  };
  await b.wait(3000);
  tab.blur();
  await b.wait(9000);
  assert.equal(names(tab.peek('S').cats[0].links).match(/mail/g).length, 1);
});

test('RESET DEFAULTS while a push is on its way leaves nothing behind', async () => {
  const profile = new Profile(), b = machine(profile), tab = await syncOn(b), c = await b.open();
  c.press('Config');
  profile.refuse = (method) => { if (method === 'set') c.press('RESET DEFAULTS'); return false; };
  tab.press('24H');
  await b.wait(3000);
  assert.deepEqual([...b.store.keys()], []);
});

test('a change from another machine waits for a field in use and is not overwritten', async () => {
  const profile = new Profile(), b = machine(profile), c = machine(profile);
  const tab = await syncOn(b), far = await syncOn(c), field = tab.field('city'), quote = tab.read('quote-t');
  b.now += 5400000;
  field.focus();
  await far.importFile({ greeting: 'from afar', quoteSched: 'hour' });
  await c.wait(3000);
  tab.type('city', 'OSLO');
  await b.wait(10000);
  assert.ok(tab.field('city') === field, 'the field stays');
  assert.equal(profile.setup.greeting, 'from afar');
  tab.blur();
  await b.wait(3000);
  for (const setup of [profile.setup, far.peek('S'), tab.peek('S')]) {
    assert.deepEqual([setup.greeting, setup.city], ['from afar', 'OSLO']);
  }
  assert.equal(tab.read('quote-t'), quote);   /* a new schedule starts from here */
});

test('machines that share a profile never trade writes', async () => {
  const profile = new Profile(), machines = [machine(profile), machine(profile)], tabs = [];
  for (const b of machines) tabs.push(await syncOn(b), await b.open());
  assert.ok(!tabs[2].shows('ON · NOTHING SAVED YET'));   /* it found the same setup there */
  const rest = async () => { for (let i = 0; i < 4; i++) for (const b of machines) await b.wait(3000); };
  assert.equal(profile.writes, 1);
  tabs[0].press('24H');
  await rest();
  assert.equal(profile.writes, 2);

  /* another version may leave a setting out, order the keys its own way, and
     name an engine that has no address yet */
  const { bands, ...setup } = profile.setup;
  setup.theme = Object.fromEntries(Object.entries(setup.theme).reverse());
  profile.change({ p0: JSON.stringify({ ...setup, engine: 'c' }), pmeta: { n: 1, at: machines[0].now, rev: 'x' } });
  machines.forEach((b) => { b.now += 86400000; });
  await rest();
  tabs[1].press('Next quote');
  await machines[1].open();
  await rest();
  const reads = profile.reads;
  await rest();
  assert.deepEqual([profile.writes, profile.reads], [2, reads]);
  tabs.forEach((tab) => assert.equal(tab.peek('S').engine, 'c'));
});

test('PUSH and PULL force either direction', async () => {
  const profile = new Profile(), b = machine(profile), c = machine(profile);
  const tab = await b.open(), next = await b.open(), far = await syncOn(c);
  [tab, next].forEach((t) => t.press('Config'));
  far.press('Delete panel');
  await c.wait(3000);
  tab.asleep = true;   /* what the other tab has stored counts as local */
  next.type('city', 'OSLO');
  tab.type('greeting', 'here');
  tab.press('PUSH');
  await settle();
  assert.ok(tab.shows('PUSHED'));
  assert.deepEqual([far.peek('S').greeting, far.peek('S').city, far.peek('S').cats.length], ['here', 'OSLO', 7]);

  far.press('24H');
  await c.wait(3000);
  next.type('city', 'PARIS');
  tab.press('PULL');
  await settle();
  assert.ok(tab.shows('PULLED'));
  const now = b.json(LS);
  assert.deepEqual([now.greeting, now.city, now.clock24], ['here', 'OSLO', false]);
  assert.ok(!b.store.has('jp-startpage-sync-v1'));   /* sync is off here */
});

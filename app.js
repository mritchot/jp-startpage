(function () {
'use strict';

/* ------------------------------------------------------------------ *
 * constants
 * ------------------------------------------------------------------ */
var LS_KEY  = 'jp-startpage-v1';
var IMG_KEY = 'jp-startpage-images-v1';
var WX_KEY  = 'jp-startpage-wx-v1';
var Q_KEY   = 'jp-startpage-quotes-v1';
var PS_KEY  = 'jp-startpage-sync-v1';

/* Index 3 is the user's custom pair (theme.ac / theme.gc). Each preset
   carries both modes, so a GROUND choice has an effect in light mode too. */
var ACCENTS = [
  { d: '#d4cdb8', l: '#33302a' },
  { d: '#c1503c', l: '#8c3122' },
  { d: '#3ce0ec', l: '#0d7a86' }
];
var GROUNDS = [
  { d: '#12100d', l: '#c9c6b5' },
  { d: '#000000', l: '#ded9c6' },
  { d: '#141a17', l: '#bcc0b0' }
];
function accentPair() { var t = S.theme; return (t.a === 3 && t.ac) ? t.ac : (ACCENTS[t.a] || ACCENTS[0]); }
function groundPair() { var t = S.theme; return (t.b === 3 && t.gc) ? t.gc : (GROUNDS[t.b] || GROUNDS[0]); }
function modeKey() { return _inv ? 'l' : 'd'; }

var BASE_QUOTES = [
  { text: 'Simplicity is a discipline, not a style.', author: '' },
  { text: 'The terminal remembers what the desktop forgets.', author: '' },
  { text: 'A tool you understand beats a tool that is merely fast.', author: '' },
  { text: 'Do less, but do it on purpose.', author: '' }
];
var QUOTES = BASE_QUOTES.slice();
var QSOURCES = [
  { id: 'builtin', label: 'BUILT-IN' },
  { id: 'custom',  label: 'CUSTOM'   },
  { id: 'url',     label: 'URL'      }
];

/* %s stands in for the query, so any engine can be added without a code change */
var BASE_ENGINES = [
  { id: 'k', name: 'KAGI',      url: 'https://kagi.com/search?q=%s' },
  { id: 'g', name: 'GOOGLE',    url: 'https://www.google.com/search?q=%s' },
  { id: 'w', name: 'WIKIPEDIA', url: 'https://en.wikipedia.org/w/index.php?search=%s' },
  { id: 'y', name: 'YOUTUBE',   url: 'https://www.youtube.com/results?search_query=%s' }
];
function engineList(custom) {
  var l = BASE_ENGINES.slice();
  var t = String((custom === undefined ? S.engineCustom : custom) || '').trim();
  /* the one navigation target outside safeUrl(), so it carries its own gate */
  if (t.indexOf('%s') >= 0 && /^https?:\/\//i.test(t)) l.push({ id: 'c', name: 'CUSTOM', url: t });
  return l;
}
function searchUrl(eng, term) { return eng.url.replace('%s', encodeURIComponent(term)); }

var SCHED = [
  { id: 'open', label: 'OPEN' }, { id: 'hour', label: 'HOUR' },
  { id: 'day',  label: 'DAY'  }, { id: 'week', label: 'WEEK' }, { id: 'off', label: 'OFF' }
];

/* WMO weather codes -> { cond, kana } display pair */
var WMO = {
  0:['CLEAR','晴'], 1:['MOSTLY CLEAR','快晴'], 2:['PARTLY CLOUDY','薄曇'], 3:['OVERCAST','曇'],
  45:['FOG','霧'], 48:['RIME FOG','霧'],
  51:['DRIZZLE','霧雨'], 53:['DRIZZLE','霧雨'], 55:['DRIZZLE','霧雨'],
  56:['ICE DRIZZLE','凍雨'], 57:['ICE DRIZZLE','凍雨'],
  61:['RAIN','雨'], 63:['RAIN','雨'], 65:['HEAVY RAIN','大雨'],
  66:['FREEZING RAIN','凍雨'], 67:['FREEZING RAIN','凍雨'],
  71:['SNOW','雪'], 73:['SNOW','雪'], 75:['HEAVY SNOW','大雪'], 77:['SNOW GRAINS','雪'],
  80:['SHOWERS','俄雨'], 81:['SHOWERS','俄雨'], 82:['HEAVY SHOWERS','豪雨'],
  85:['SNOW SHOWERS','俄雪'], 86:['SNOW SHOWERS','俄雪'],
  95:['THUNDERSTORM','雷雨'], 96:['HAIL STORM','雹'], 99:['HAIL STORM','雹']
};

/* fallback values, shown until a live fetch lands */
var WX  = { c: 26, hi: 29, lo: 21, cond: 'CLEAR', kana: '晴' };
var NO_WX = { c: '—', hi: '—', lo: '—', cond: '—', kana: '—' };

/* ------------------------------------------------------------------ *
 * state
 * ------------------------------------------------------------------ */
function defaults() {
  return {
    now: Date.now(), openId: null, trayOpen: false, line: '', quoteIdx: 0,
    greeting: 'ターミナル接続確立：ハロー',
    city: 'TOKYO', geoMode: 'manual', unit: 'C', clock24: true,
    gistUrl: '', quoteSource: 'builtin', quoteCustom: '',
    gistToken: '', gistId: '', syncAt: 0,
    syncTab: 'profile', profileSync: false, profileAt: 0,
    editCatId: 'workspace', editLinkIdx: null, nl: '', nk: '', nu: '',
    textScale: 1, fitMode: 'fit', boxH: 320,
    align: 'top', imgs: [], imgIdx: 0, imgSched: 'day', imgAt: 0, quoteSched: 'day', quoteAt: 0,
    engine: 'k', engineCustom: '', searchEnabled: true, linkIcons: false,
    greetMode: 'static', themeMode: 'auto',
    greets: { morning: 'おはよう', afternoon: 'こんにちは', evening: 'こんばんは', night: 'おやすみ' },
    bands: { morning: 5, afternoon: 11, evening: 17, night: 22 },
    tabTitle: '新規タブ · START',
    cfgMsg: '', dragCid: null, dragLid: null,
    theme: { a: 0, b: 0, grid: true,
             ac: { d: '#d4cdb8', l: '#33302a' }, gc: { d: '#12100d', l: '#c9c6b5' } },
    cats: [
      { id: 'workspace', name: 'workspace', key: 'w', links: [
        { label: 'gmail', key: 'g', url: 'https://mail.google.com' },
        { label: 'calendar', key: 'c', url: 'https://calendar.google.com' },
        { label: 'drive', key: 'd', url: 'https://drive.google.com' },
        { label: 'notion', key: 'n', url: 'https://notion.so' },
        { label: 'linear', key: 'l', url: 'https://linear.app' } ] },
      { id: 'forums', name: 'forums·boards', key: 'f', links: [
        { label: 'reddit', key: 'r', url: 'https://reddit.com' },
        { label: 'hacker news', key: 'h', url: 'https://news.ycombinator.com' },
        { label: 'lobsters', key: 'l', url: 'https://lobste.rs' },
        { label: 'stack overflow', key: 's', url: 'https://stackoverflow.com' } ] },
      { id: 'social', name: 'social media', key: 's', links: [
        { label: 'mastodon', key: 'm', url: 'https://mastodon.social' },
        { label: 'bluesky', key: 'b', url: 'https://bsky.app' },
        { label: 'discord', key: 'd', url: 'https://discord.com/app' },
        { label: 'instagram', key: 'i', url: 'https://instagram.com' } ] },
      { id: 'entertainment', name: 'entertainment', key: 'e', links: [
        { label: 'youtube', key: 'y', url: 'https://youtube.com' },
        { label: 'twitch', key: 't', url: 'https://twitch.tv' },
        { label: 'spotify', key: 's', url: 'https://open.spotify.com' },
        { label: 'netflix', key: 'n', url: 'https://netflix.com' },
        { label: 'anilist', key: 'a', url: 'https://anilist.co' } ] },
      { id: 'servers', name: 'servers', key: 'r', links: [
        { label: 'proxmox', key: 'p', url: 'https://192.168.1.10:8006' },
        { label: 'jellyfin', key: 'j', url: 'https://192.168.1.12:8096' },
        { label: 'home assistant', key: 'h', url: 'https://homeassistant.local:8123' },
        { label: 'grafana', key: 'g', url: 'https://192.168.1.14:3000' },
        { label: 'nas', key: 'n', url: 'https://192.168.1.20' } ] },
      { id: 'careers', name: 'careers', key: 'c', links: [
        { label: 'linkedin', key: 'l', url: 'https://linkedin.com' },
        { label: 'indeed', key: 'i', url: 'https://indeed.com' },
        { label: 'wellfound', key: 'w', url: 'https://wellfound.com' },
        { label: 'glassdoor', key: 'g', url: 'https://glassdoor.com' } ] },
      { id: 'brand', name: 'website·brand', key: 'b', links: [
        { label: 'figma', key: 'f', url: 'https://figma.com/files' },
        { label: 'github', key: 'g', url: 'https://github.com' },
        { label: 'analytics', key: 'a', url: 'https://plausible.io' },
        { label: 'cloudflare', key: 'c', url: 'https://dash.cloudflare.com' } ] }
    ]
  };
}
var S = defaults();

/* ------------------------------------------------------------------ *
 * dom helpers
 * ------------------------------------------------------------------ */
function h(tag, opt, kids) {
  var e = document.createElement(tag), k, v;
  if (opt) {
    if (opt.c) e.className = opt.c;
    if (opt.t != null) e.textContent = opt.t;
    if (opt.s) e.setAttribute('style', opt.s);
    if (opt.a) for (k in opt.a) {
      v = opt.a[k];
      if (v == null || v === false) continue;
      e.setAttribute(k, v === true ? '' : v);
    }
    if (opt.on) for (k in opt.on) e.addEventListener(k, opt.on[k]);
    if (opt.btn) {
      e.setAttribute('role', 'button');
      e.setAttribute('tabindex', '0');
      if (opt.al) e.setAttribute('aria-label', opt.al);
      e.addEventListener('keydown', function (ev) {
        if (typing()) return;   /* the command line owns the keyboard */
        /* a held key repeats keydown; it acts once */
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); if (!ev.repeat) e.click(); }
      });
    }
  }
  if (kids != null) (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
    if (c == null || c === false) return;
    e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return e;
}
function frag(kids) {
  var f = document.createDocumentFragment();
  kids.forEach(function (c) { if (c != null && c !== false) f.appendChild(c); });
  return f;
}
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
var D = {};

/* ------------------------------------------------------------------ *
 * persistence
 * ------------------------------------------------------------------ */
/* Only the extension has storage that no other page can read. A copy opened from
   disk or from a server shares its storage with other pages, so there the GitHub
   token stays in this page's memory and is never stored. */
var KEEP_TOKEN = /-extension:$/.test(location.protocol);

/* The settings that localStorage keeps, as this tab holds them */
function record() {
  var o = {
    greeting: S.greeting, city: S.city, geoMode: S.geoMode, unit: S.unit, clock24: S.clock24,
    gistUrl: S.gistUrl, quoteSource: S.quoteSource, quoteCustom: S.quoteCustom,
    theme: S.theme, cats: S.cats, quoteIdx: S.quoteIdx,
    textScale: S.textScale, fitMode: S.fitMode, boxH: S.boxH,
    align: S.align, imgIdx: S.imgIdx, imgSched: S.imgSched, imgAt: S.imgAt, quoteSched: S.quoteSched, quoteAt: S.quoteAt,
    engine: S.engine, engineCustom: S.engineCustom, searchEnabled: S.searchEnabled, linkIcons: S.linkIcons,
    greetMode: S.greetMode, greets: S.greets, bands: S.bands, themeMode: S.themeMode,
    tabTitle: S.tabTitle,
    gistToken: S.gistToken, gistId: S.gistId, syncAt: S.syncAt,
    syncTab: S.syncTab, profileSync: S.profileSync, profileAt: S.profileAt
  };
  if (!KEEP_TOKEN) delete o.gistToken;
  return o;
}

/* Every open tab holds its own copy of the settings and of the image list, and
   all tabs share one stored copy of each. _seen and _imgSeen are the stored
   texts as this tab last read or wrote them. What differs from them here was
   changed in this tab, and what differs from them in storage was changed in
   another. After a save that merged in another tab's change, _seen holds only
   this tab's side, so that change still counts as new until catchUp() takes it
   over. */
var _seen = null, _imgSeen = null, _had = false, _leaving = false;

/* True once this tab is on its way out. A record that was there and is gone
   means that another tab ran RESET DEFAULTS or that the browser cleared the
   site's data. Writing this tab's copy back would undo that, so the tab starts
   over. Storage that never held a record is no reason to. */
function wiped() {
  try {
    if (_had && !_leaving && localStorage.getItem(LS_KEY) === null) { _leaving = true; location.reload(); }
  } catch (e) {}
  return _leaving;
}

function persist() {
  if (wiped()) return;
  var mine = JSON.stringify(record()), text = mine;
  try {
    var now = localStorage.getItem(LS_KEY);
    if (now !== null && now !== _seen) text = JSON.stringify(withStored(now));
    localStorage.setItem(LS_KEY, text);
    _seen = mine;
    _had = localStorage.getItem(LS_KEY) !== null;
  } catch (e) {}
  if (text !== mine) catchUp();
  psQueue();
}

/* The text of a stored record as checked settings, because another version or,
   on a shared origin, another page may have written it. What it lacks or holds
   in an unusable form comes from this tab. */
function parseRecord(text) {
  var mine = record();
  try {
    var o = JSON.parse(text) || {};
    if (!o.themeMode) o.themeMode = o.autoTheme ? 'auto' : ((o.theme && o.theme.invert) ? 'light' : 'auto');
    if (o.theme && typeof o.theme === 'object') {
      if (o.theme.grid === undefined) o.theme.grid = o.theme.crt !== false;
      if (o.theme.ac === undefined && o.theme.a > 2) o.theme.a = 0;
      if (o.theme.gc === undefined && o.theme.b > 2) o.theme.b = 0;
    }
    return tidy(o, mine);
  } catch (e) { return tidy({}, mine); }
}

function alike(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

/* Three-way merge. A value that one side changed since base wins over the
   other side's old one. Where both changed it, lists merge item by item and
   objects key by key, and anything else stays as it is here. What base does not
   have at all is new on both sides. */
function merge(base, mine, theirs) {
  if (alike(mine, base)) return theirs;
  if (alike(theirs, base) || alike(theirs, mine)) return mine;
  if (base === undefined) base = Array.isArray(mine) ? [] : {};
  var all = [base, mine, theirs];
  if (all.every(Array.isArray)) return mergeList(base, mine, theirs);
  if (!all.every(function (o) { return o && typeof o === 'object' && !Array.isArray(o); })) return mine;
  var out = {};
  Object.keys(Object.assign({}, mine, theirs)).forEach(function (k) {
    var v = merge(base[k], mine[k], theirs[k]);
    if (v !== undefined) out[k] = v;
  });
  return out;
}

/* A panel and an image are known by id, a link by what it holds. An item that
   either side removed is out, and one that either side added is in. The order
   is the one here, unless only the other side moved something. Of the items
   that only one side has, a changed link takes the place of the old one, and
   another comes right after the item it follows there, or last if it ends the
   list there. */
function mergeList(base, mine, theirs) {
  var keys = function (l) { return l.map(function (x) { return x.id || linkKey(x); }); };
  var b = keys(base), m = keys(mine), t = keys(theirs);
  var on = function (l) { return function (k) { return l.indexOf(k) >= 0; }; };
  var moved = function (l) { return !alike(l.filter(on(b)), b.filter(on(l))); };
  var here = moved(t) && !moved(m) ? t : m, there = here === m ? t : m, all = here.slice();
  there.forEach(function (k, i) {
    if (on(here)(k)) return;
    var at = on(b)(k) || on(there)(b[i]) ? -1 : all.indexOf(b[i]);
    if (at < 0) at = there.slice(i + 1).some(on(here)) ? all.indexOf(there[i - 1]) + 1 : all.length;
    all.splice(at, 0, k);
  });
  return all.filter(function (k) { return b.indexOf(k) < 0 || on(m)(k) && on(t)(k); })
    .map(function (k) { return merge(base[b.indexOf(k)], mine[m.indexOf(k)], theirs[t.indexOf(k)]); });
}

/* The settings in out, with every one that the other side has changed since base
   taken from theirs. */
function takeOver(out, base, theirs) {
  var mine = tidy(out, out);
  Object.keys(out).forEach(function (k) {
    var v = merge(base[k], mine[k], theirs[k]);
    if (!alike(v, mine[k])) out[k] = v;   /* otherwise it stays as typed */
  });
  if (!out.cats.length) out.cats = theirs.cats;
  return out;
}

/* This tab's settings, with what another tab has changed since _seen */
function withStored(text) { return takeOver(record(), parseRecord(_seen), parseRecord(text)); }

function isField(el) { return /^(INPUT|TEXTAREA|SELECT)$/.test((el && el.tagName) || ''); }

/* A redraw takes the cursor out of a field, closes an open list, and ends a
   live drag or a press. */
function busy() { return isField(document.activeElement) || _dragC != null || _dragL != null || _pressed; }

/* Takes over what another tab has stored, now or as soon as this tab is not
   busy. It never writes, so two tabs cannot answer each other. Returns true
   when nothing is left to take over. */
var _catchUp;
function catchUp(force) {
  clearTimeout(_catchUp);
  if (wiped()) return false;
  var text, list;
  try { text = localStorage.getItem(LS_KEY); list = localStorage.getItem(IMG_KEY); } catch (e) { return true; }
  if (text === null) text = _seen; else _had = true;
  if (text === _seen && list === _imgSeen) return true;
  if (!force && busy()) {
    _catchUp = setTimeout(function () { catchUp(); }, 1500);
    return false;
  }
  var next = withStored(text);   /* before takeImages() moves S.imgIdx */
  if (list !== _imgSeen) { takeImages(imagesWithStored(list)); _imgSeen = list; _storeWarn = ''; }
  var synced = S.profileSync;
  takeSettings(next); _seen = text;
  if (S.profileSync && !synced) psQueue();   /* this tab's own changes did not know of the sync yet */
  applyQuotes();
  applyTheme();
  render();
  return true;
}

function takeSettings(next) {
  var place = wxKey(), cats = S.cats, panel = S.editCatId, row = (editCat().links || [])[S.editLinkIdx];
  if (next.geoMode !== S.geoMode) { WX_LABEL = ''; _wxKey = null; }   /* a mode changed and changed back needs its place again */
  Object.assign(S, next);
  S.imgIdx = Math.max(0, Math.min(S.imgIdx, S.imgs.length - 1));
  if (S.cats !== cats) {
    holdIcons(cats);
    settleCats();
    /* the open link row stays open, wherever its link is now; the address may be as typed */
    if (row) row = linkKey(Object.assign({}, row, { url: safeUrl(row.url) }));
    var at = row && S.editCatId === panel ? (editCat().links || []).map(linkKey).indexOf(row) : -1;
    if (at >= 0) S.editLinkIdx = at;
  }
  if (wxKey() === place) return;
  /* By then the other tab has cached the forecast it fetched for the change. */
  clearTimeout(_wxDebounce);
  _wxDebounce = setTimeout(function () { fetchWeather(); }, 3000);
}

/* An address that came from another tab or machine may be half-typed there, so
   it gets no icon here until a panel is opened or closed. */
var _heldUrls = new Set();
function holdIcons(before) {
  var known = new Set();
  before.forEach(function (c) { c.links.forEach(function (l) { known.add(safeUrl(l.url)); }); });
  S.cats.forEach(function (c) { c.links.forEach(function (l) { if (!known.has(l.url)) _heldUrls.add(l.url); }); });
}

function exportable() {
  return {
    greeting: S.greeting, greetMode: S.greetMode, greets: S.greets, bands: S.bands,
    city: S.city, geoMode: S.geoMode, unit: S.unit, clock24: S.clock24,
    gistUrl: S.gistUrl, quoteSource: S.quoteSource, quoteCustom: S.quoteCustom,
    theme: S.theme, themeMode: S.themeMode, align: S.align,
    textScale: S.textScale, fitMode: S.fitMode, boxH: S.boxH,
    engine: S.engine, engineCustom: S.engineCustom, searchEnabled: S.searchEnabled, linkIcons: S.linkIcons,
    tabTitle: S.tabTitle, imgSched: S.imgSched,
    quoteSched: S.quoteSched, cats: S.cats
  };
}

function setState(patch, cb) { Object.assign(S, patch); render(); if (cb) cb(); }
function set(patch, theme) {
  Object.assign(S, patch);
  if (theme) applyTheme(); else applySizing();
  render();
  persist();
}

/* Command-line edits change only S.line; the rail and the tray never read it,
   so a text repaint is the whole update — no strip or tray rebuild. */
function setLine(line) { S.line = line; paint(); }

/* A focused tray field owns its own value: recreating it mid-type is what the
   old snapFocus/restoreFocus dance had to undo, and what broke IME composition.
   A field edit updates state and runs its own side effect, but skips the tray
   rebuild. Derived readouts (dup marks, the HEIGHT value, the active band, the
   engine and panel selects) reconcile on focusout through renderTray().
   Structural changes — toggles, add/delete, mode switches, drag — still use
   set()/setState() and rebuild in full. */
function fieldEdit(patch, opt) {
  opt = opt || {};
  Object.assign(S, patch);
  if (opt.theme) applyTheme(); else applySizing();
  if (opt.rail) renderPanels();      /* a name/key/link edit shows in the rail */
  paint();
  persist();
}
function editCatField(patch) {
  fieldEdit({ cats: S.cats.map(function (c) {
    return c.id === S.editCatId ? Object.assign({}, c, patch) : c;
  }) }, { rail: true });
}

/* ------------------------------------------------------------------ *
 * theme + sizing
 * ------------------------------------------------------------------ */
var _inv = null;

/* AUTO follows the operating system's light/dark setting */
function prefersDark() {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches; }
  catch (e) { return true; }
}

function applyTheme() {
  var el = D.root; if (!el) return;
  var t = S.theme;
  var inv = S.themeMode === 'auto' ? !prefersDark() : S.themeMode === 'light';
  var Sv = function (k, v) { el.style.setProperty(k, v); };
  _inv = inv;
  var A = accentPair(), G = groundPair();
  Sv('--bg',      inv ? G.l : G.d);
  Sv('--fg',      inv ? '#565243' : '#bab3a1');
  Sv('--dim',     inv ? 'rgba(69,65,54,.55)' : 'rgba(186,179,161,.62)');
  Sv('--line',    inv ? 'rgba(69,65,54,.38)' : 'rgba(190,178,152,.26)');
  Sv('--panel',   inv ? 'rgba(249,246,235,.46)' : 'rgba(214,201,173,.055)');
  Sv('--panelHi', inv ? 'rgba(249,246,235,.72)' : 'rgba(214,201,173,.12)');
  Sv('--accent',  inv ? A.l : A.d);
  Sv('--accent2', inv ? '#8c3122' : '#c1503c');
  Sv('--vig',     inv ? 'rgba(120,112,92,.24)' : 'rgba(10,6,3,.62)');
  Sv('--grid',    inv ? 'rgba(69,65,54,.03)' : 'rgba(190,175,150,.018)');
  Sv('--imgBg',   inv ? 'rgba(69,65,54,.08)' : 'rgba(0,0,0,.25)');
  if (D.grid) D.grid.style.opacity = t.grid ? '1' : '0';
  document.body.style.background = inv ? G.l : G.d;
  document.title = S.tabTitle || '新規タブ';
  setFavicon(inv ? A.l : A.d, inv ? G.l : G.d);
  applySizing();
}

function setFavicon(fg, bg) {
  try {
    var c = document.createElement('canvas'); c.width = 64; c.height = 64;
    var x = c.getContext('2d');
    x.fillStyle = bg; x.fillRect(0, 0, 64, 64);
    x.fillStyle = fg; x.fillRect(16, 16, 32, 32);
    var l = document.querySelector('link[rel="icon"]');
    if (!l) { l = document.createElement('link'); l.rel = 'icon'; document.head.appendChild(l); }
    l.href = c.toDataURL('image/png');
  } catch (e) {}
}

function effGreeting() {
  if (S.greetMode !== 'time') return S.greeting;
  var hh = new Date(S.now).getHours();
  var bands = ['morning', 'afternoon', 'evening', 'night']
    .map(function (k) { return { k: k, start: Number(S.bands[k]) || 0 }; })
    .sort(function (a, b) { return a.start - b.start; });
  var pick = bands[bands.length - 1];
  bands.forEach(function (b) { if (hh >= b.start) pick = b; });
  return S.greets[pick.k];
}

function computeSizing() {
  var B = { greet: 17, greetLs: 5, date: 13, wk: 9, time: 19, cat: 14, catLs: 2, link: 14 };
  var need = function (sc) {
    var texts = S.greetMode === 'time'
      ? ['morning', 'afternoon', 'evening', 'night'].map(function (k) { return S.greets[k]; })
      : [S.greeting];
    var gN = Math.max.apply(null, texts.map(function (t) { return (t || '').length; })) || 1;
    var g = gN * (B.greet * sc + B.greetLs * sc) + 46;
    var timeN = S.clock24 ? 5 : 8;
    var c = 30 + 10 * (B.date * sc + 1) + 3 * (B.wk * sc + 2) + timeN * (B.time * sc + 1) + 18;
    var catN = Math.max.apply(null, S.cats.map(function (x) { return (x.name || '').length; }));
    var strip = catN * (B.cat * sc + B.catLs * sc) + 30;
    var ln = Math.max.apply(null, S.cats.map(function (x) { return x.links.length; }));
    var p = 34 + ln * (B.link * sc * 1.5) + Math.max(0, ln - 1) * (12 * sc);
    return Math.max(g, c, strip, p);
  };
  /* Never let a box grow past what the window can show: 230px stays reserved
     for the quote and the weather/terminal cluster, 170px once weather hides.
     S.boxH keeps the user's preference untouched; only the applied height is
     clamped, so a tall setting still applies in full on a taller display. */
  var short = (window.innerHeight || 800) <= 560;
  var maxH = Math.max(140, (window.innerHeight || 800) - (short ? 170 : 230));
  var sc = S.textScale, H = Math.min(Math.max(140, S.boxH), maxH);
  var capped = Math.max(140, S.boxH) > maxH;
  if (S.fitMode !== 'fit') {
    H = Math.max(H, Math.ceil(need(sc)));
    if (H > maxH) { H = maxH; capped = true; }
  }
  if (S.fitMode === 'fit' || capped) {
    for (var i = 0; i < 10 && need(sc) > H; i++) sc = Math.max(0.3, sc * (H / need(sc)) * 0.995);
    if (need(sc) > H) sc = Math.max(0.3, sc * (H / need(sc)) * 0.98);
  }
  return { sc: sc, H: Math.round(H), B: B, capped: capped };
}

/* Width of one open pane, kept in step with .pane in the stylesheet. The rail
   reserves this whether or not a panel is open, so opening one moves nothing. */
var PANE_W = 244;
var RAIL_EDGE = 40;

/* Span from the first child to the last, which counts every gap and margin
   exactly. Both offsets carry the rail's own padding, so it cancels out and the
   result cannot feed back into the padding this function is about to write. */
function railNatural() {
  var kids = D.rail && D.rail.children;
  if (!kids || !kids.length) return 0;
  var first = kids[0], last = kids[kids.length - 1];
  return (last.offsetLeft + last.offsetWidth) - first.offsetLeft;
}

/* Centre the composition on its closed width plus one reserved pane. Opening a
   panel consumes the reserve instead of pushing everything left. Below the fit
   threshold the reserve is abandoned and the rail scrolls from its left edge. */
function applyRailPad(el) {
  var closed = railNatural() - (S.openId ? PANE_W : 0);
  var want = closed + PANE_W;
  var room = (D.rail && D.rail.clientWidth) || window.innerWidth || 0;
  var pad = Math.floor((room - want) / 2);
  var fits = pad >= RAIL_EDGE;
  el.style.setProperty('--railPad', (fits ? pad : RAIL_EDGE) + 'px');
  el.style.setProperty('--railPadR', fits ? '0px' : '140px');
  railFades();
}

function applySizing() {
  var el = D.root; if (!el) return;
  var z = computeSizing(), sc = z.sc, B = z.B;
  var Sv = function (k, v) { el.style.setProperty(k, v); };
  var px = function (v) { return (Math.round(v * 10) / 10) + 'px'; };
  Sv('--boxH', z.H + 'px');
  Sv('--fs-greet', px(B.greet * sc)); Sv('--ls-greet', px(B.greetLs * sc));
  Sv('--fs-date', px(B.date * sc));
  Sv('--fs-wk', px(Math.max(7, B.wk * sc)));
  Sv('--fs-time', px(B.time * sc));
  Sv('--fs-cat', px(B.cat * sc)); Sv('--ls-cat', px(B.catLs * sc));
  Sv('--fs-link', px(B.link * sc));
  Sv('--gap-link', px(12 * sc));
  Sv('--tAlign', S.align === 'top' ? 'flex-start' : 'center');
  Sv('--tGap', px(14 * sc));
  Sv('--cmdSlot', S.searchEnabled ? '326px' : '140px');
  Sv('--cmdEng', S.searchEnabled ? '74px' : '0px');
  var above = Math.floor(((window.innerHeight || 800) - z.H) / 2) - 34 - 24;
  Sv('--quoteLines', String(Math.max(2, Math.floor(above / 22.2))));
  applyRailPad(el);
  applyImage();
}

/* ------------------------------------------------------------------ *
 * images
 * ------------------------------------------------------------------ */
var _storeWarn = '';

/* Binaries live as Blobs in IndexedDB; IMG_KEY keeps only the small metadata
   array. A null from idbAll means the READ failed, which must never be
   mistaken for an empty store — the same contract psGet enforces. */
var IDB_NAME = 'jp-startpage', IDB_STORE = 'images';
var _idb = null, _idbBroken = false;

function idbOpen(cb) {
  if (_idb) return cb(_idb);
  if (_idbBroken || typeof indexedDB === 'undefined') return cb(null);
  var req;
  try { req = indexedDB.open(IDB_NAME, 1); }
  catch (e) { _idbBroken = true; return cb(null); }
  req.onupgradeneeded = function () {
    if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
  };
  req.onsuccess = function () {
    _idb = req.result;
    _idb.onclose = function () { _idb = null; };
    cb(_idb);
  };
  req.onerror = function () { _idbBroken = true; cb(null); };
}

function idbTx(mode, run, done) {
  idbOpen(function (db) {
    if (!db) return done(false, null);
    var tx;
    try { tx = db.transaction(IDB_STORE, mode); }
    catch (e) { return done(false, null); }
    var out = run(tx.objectStore(IDB_STORE));
    tx.oncomplete = function () { done(true, out); };
    /* A failed request fires error and then abort. Abort alone comes once for
       every failure, and tx.error holds the cause by then. */
    tx.onabort = function () { done(false, tx.error); };
  });
}

function idbPut(id, blob, cb) {
  idbTx('readwrite', function (st) { st.put(blob, id); }, function (ok, res) {
    cb(ok, ok ? '' : (res && res.name === 'QuotaExceededError' ? 'STORAGE FULL' : 'STORAGE ERROR'));
  });
}

function idbDel(id) {
  idbTx('readwrite', function (st) { st.delete(id); }, function () {});
}

function idbClear(cb) {
  idbTx('readwrite', function (st) { st.clear(); }, function () { if (cb) cb(); });
}

function idbAll(cb) {
  idbTx('readonly', function (st) {
    var map = {};
    var cur = st.openCursor();
    cur.onsuccess = function () {
      var c = cur.result;
      if (c) { map[c.key] = c.value; c.continue(); }
    };
    return map;
  }, function (ok, res) { cb(ok ? res : null); });
}

/* Object URLs are runtime-only handles to the blobs; entries never carry
   them. imgSrc falls back to a legacy data-URL src until migration lands. */
var _urls = {};

function imgSrc(im) { return _urls[im.id] || im.src || ''; }

function holdUrl(id, blob) {
  if (_urls[id]) return;
  try { _urls[id] = URL.createObjectURL(blob); } catch (e) {}
}

function dropUrl(id) {
  if (!_urls[id]) return;
  try { URL.revokeObjectURL(_urls[id]); } catch (e) {}
  delete _urls[id];
}

/* FileReader only ever produced ";base64," data URLs, so migration handles
   just that shape. atob keeps this working on file://, where fetch of a
   data: URL is blocked. */
function dataToBlob(u) {
  try {
    var i = u.indexOf(',');
    var head = u.slice(0, i);
    if (!/;base64$/.test(head)) return null;
    var mime = (head.match(/^data:([^;,]+)/) || [])[1] || 'image/png';
    var bin = atob(u.slice(i + 1));
    var arr = new Uint8Array(bin.length);
    for (var j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j);
    return new Blob([arr], { type: mime });
  } catch (e) { return null; }
}

function curImg() { return S.imgs[S.imgIdx] || null; }

function imgMeta(imgs) {
  return imgs.map(function (im) {
    var o = { id: im.id, s: im.s, x: im.x, y: im.y };
    if (im.src) o.src = im.src;   /* legacy entry, blob not stored yet */
    return o;
  });
}

/* The image list in a stored text, or null when the text is damaged */
function parseImages(text) {
  try { return imgMeta(JSON.parse(text || '[]') || []); } catch (e) { return null; }
}

/* This tab's images, with what another tab has added, removed, or cropped since
   _imgSeen taken from the stored text. */
function imagesWithStored(text) {
  var theirs = parseImages(text);
  return theirs ? merge(parseImages(_imgSeen) || [], imgMeta(S.imgs), theirs) : S.imgs;
}

/* The image on screen stays there unless it is gone. */
function takeImages(imgs) {
  var on = curImg(), next = ids(imgs);
  ids(S.imgs).forEach(function (id) { if (next.indexOf(id) < 0) dropUrl(id); });
  S.imgs = imgs;
  S.imgIdx = on && next.indexOf(on.id) >= 0 ? next.indexOf(on.id) : Math.max(0, Math.min(S.imgIdx, imgs.length - 1));
  if (imgs.some(function (im) { return !imgSrc(im); })) loadBlobs();
}

function saveImages() {
  if (wiped()) return;
  try {
    var now = localStorage.getItem(IMG_KEY);
    if (now !== _imgSeen) takeImages(imagesWithStored(now));
    var text = JSON.stringify(imgMeta(S.imgs));
    localStorage.setItem(IMG_KEY, text);
    if (localStorage.getItem(IMG_KEY) === text) _imgSeen = text;
    _storeWarn = '';
  } catch (e) { _storeWarn = 'STORAGE FULL'; }
}

function setImgs(imgs, idx) {
  var next = typeof idx === 'number' ? Math.max(0, Math.min(idx, imgs.length - 1)) : S.imgIdx;
  S.imgs = imgs;
  S.imgIdx = imgs.length ? next : 0;
  saveImages();   /* first, because it can bring in images from another tab */
  render(); applyImage(); persist();
}

function loadImages() {
  var raw = null, readOk = true, stored = null;
  try { raw = localStorage.getItem(IMG_KEY); }
  catch (e) { readOk = false; raw = null; }
  if (readOk) { _imgSeen = raw; stored = parseImages(raw); }
  if (stored === null) {
    /* Read or parse FAILED. A failure must never read as an empty store: leave
       every blob intact (no purge), surface the error, and retry next boot —
       the same contract idbAll/psGet enforce. */
    _storeWarn = 'STORAGE ERROR';
    applyImage(); paint();
    return;
  }
  if (!stored.length) {
    applyImage();
    if (raw == null) idbClear();   /* metadata genuinely absent: purge any orphaned blobs */
    return;
  }
  var idx = S.imgIdx, now = Date.now(), due = imgDue(now);
  if (stored.length > 1 && (S.imgSched === 'open' || due)) idx = (idx + 1) % stored.length;
  if (due) S.imgAt = now;
  setState({ imgs: stored, imgIdx: Math.min(idx, stored.length - 1) }, function () {
    applyImage(); persist();
  });
  loadBlobs();
}

function loadBlobs() {
  idbAll(function (map) {
    if (map === null) {
      /* Store unreadable. Legacy entries still render from src; nothing on
         disk changes, so the next boot tries again. */
      _storeWarn = 'STORAGE ERROR';
      applyImage(); paint();
      return;
    }
    migrate(map);
  });
}

/* One-way and idempotent: a legacy entry keeps its data-URL src until its
   blob is safely stored, so a failed put loses nothing and retries next
   boot. */
function migrate(map) {
  var dirty = false, lost = false, pending = 0;
  S.imgs.forEach(function (im) {
    if (map[im.id]) {
      holdUrl(im.id, map[im.id]);
      if (im.src) { delete im.src; dirty = true; }   /* stored last run, strip now */
      return;
    }
    if (!im.src) { lost = true; return; }            /* blob gone, nothing to rebuild from */
    var blob = dataToBlob(im.src);
    if (!blob) return;
    pending++;
    idbPut(im.id, blob, function (ok) {
      if (ok) { holdUrl(im.id, blob); delete im.src; dirty = true; }
      if (--pending === 0) finish();
    });
  });
  if (!pending) finish();
  function finish() {
    if (dirty) saveImages();
    if (lost) _storeWarn = 'STORAGE ERROR';
    applyImage();
    if (S.trayOpen) renderTray();
    paint();
  }
}

function ingest(files) {
  var list = Array.prototype.slice.call(files || []).filter(function (f) { return /^image\//.test(f.type); });
  if (!list.length) return;
  /* A tab that opens and finds no list clears the store, so the list is there
     before the first image is. */
  if (_imgSeen === null) saveImages();
  var pending = list.length, added = [], warn = '';
  list.forEach(function (f) {
    var id = 'i' + Date.now() + Math.random().toString(36).slice(2, 6);
    idbPut(id, f, function (ok, w) {
      if (ok) { holdUrl(id, f); added.push({ id: id, s: 1, x: 0, y: 0 }); }
      else warn = w;
      if (--pending === 0) {
        if (added.length) setImgs(S.imgs.concat(added), S.imgs.length);
        if (warn) { _storeWarn = warn; paint(); }
      }
    });
  });
}

/* Days and weeks turn at local midnight, and a week starts on Monday. The day
   is counted from the calendar date, because a day on which the clocks change
   is not 24 hours long. */
function bucketOf(sched, now) {
  if (sched === 'hour') return Math.floor(now / 3600000);
  if (sched !== 'day' && sched !== 'week') return sched;
  var d = new Date(now), day = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  return sched === 'day' ? day : Math.floor((day + 3) / 7);   /* day 0 was a Thursday */
}
/* The image schedule is checked against a persisted timestamp, not a
   module variable: a new-tab page rarely lives across an hour or day
   boundary, so the boundary has to be detected on the next boot. 'open'
   and 'off' map to themselves in bucketOf and are never due here. */
function imgDue(now) { return bucketOf(S.imgSched, S.imgAt || 0) !== bucketOf(S.imgSched, now); }
function quoteDue(now) { return bucketOf(S.quoteSched, S.quoteAt || 0) !== bucketOf(S.quoteSched, now); }

/* Another tab may have turned the image or the quote already, so a tick that
   finds one due looks at the stored settings first. */
function tickQuoteRotation() {
  var now = Date.now();
  if (!quoteDue(now) || !catchUp() || !quoteDue(now)) return;
  S.quoteAt = now;
  if (QUOTES.length > 1) {
    S.quoteIdx = (S.quoteIdx + 1) % QUOTES.length;
    paint();
  }
  persist();
}

function tickRotation() {
  var now = Date.now();
  if (!imgDue(now) || !catchUp() || !imgDue(now)) return;
  S.imgAt = now;
  if (S.imgs.length > 1) {
    S.imgIdx = (S.imgIdx + 1) % S.imgs.length;
    applyImage(); paint();
    if (S.trayOpen) renderTray();
  }
  persist();
}

function applyImage(live) {
  var el = D.img, hint = D.imgHint;
  if (!el) return;
  var im = live || curImg();
  var src = im ? imgSrc(im) : '';
  if (!src) { el.style.display = 'none'; if (hint) hint.style.display = 'flex'; return; }
  if (el.getAttribute('src') !== src) el.setAttribute('src', src);
  el.style.display = 'block';
  el.style.transform = 'translate(' + (im.x || 0) + 'px,' + (im.y || 0) + 'px) scale(' + (im.s || 1) + ')';
  if (hint) hint.style.display = 'none';
}

function patchImg(patch) {
  var im = curImg(); if (!im) return;
  var imgs = S.imgs.map(function (x, i) { return i === S.imgIdx ? Object.assign({}, x, patch) : x; });
  setImgs(imgs);
}

/* ------------------------------------------------------------------ *
 * quotes — PULL fetches the configured source, falls back to built-ins
 * ------------------------------------------------------------------ */
/* One quote per line, "Author, the quote text". A line with no comma is
   taken as an unattributed quote. Only the first comma splits, so commas
   inside the quote itself survive. */
function parseQuotes(raw) {
  return String(raw || '').split(/\r?\n/).map(function (l) {
    l = l.trim();
    if (!l) return null;
    var i = l.indexOf(',');
    if (i < 0) return { text: l, author: '' };
    return { author: l.slice(0, i).trim(), text: l.slice(i + 1).trim() };
  }).filter(function (q) { return q && q.text; });
}

function cachedRemoteQuotes() {
  try {
    var c = JSON.parse(localStorage.getItem(Q_KEY) || 'null');
    if (c && c.url === S.gistUrl && Array.isArray(c.list) && c.list.length) return c.list;
  } catch (e) {}
  return null;
}

function applyQuotes() {
  var list = null;
  if (S.quoteSource === 'custom') list = parseQuotes(S.quoteCustom);
  else if (S.quoteSource === 'url') list = cachedRemoteQuotes();
  QUOTES = (list && list.length) ? list : BASE_QUOTES.slice();
  if (S.quoteIdx >= QUOTES.length) S.quoteIdx = 0;
}

function gistEndpoint(url) {
  var u = String(url || '').trim();
  if (!u) return null;
  if (!/^https?:\/\//.test(u)) u = 'https://' + u;
  var m = u.match(/^https?:\/\/gist\.github\.com\/[^/]+\/([0-9a-f]{8,})/i);
  if (m) return { api: true, url: 'https://api.github.com/gists/' + m[1] };
  return { api: false, url: u };
}

/* What one PULL may take: milliseconds, bytes, quotes, and characters in a
   quote or an author. The list shares its storage with the settings, which stop
   saving once it is full. */
var Q_WAIT = 20000, Q_BYTES = 512 * 1024, Q_COUNT = 5000, Q_CHARS = 1000;

/* A response body as text, or a throw as soon as it passes max bytes */
function readText(r, max) {
  var rd = r.body.getReader(), dec = new TextDecoder(), out = '', size = 0;
  return rd.read().then(function take(part) {
    if (part.done) return out + dec.decode();
    size += part.value.length;
    if (size > max) throw 0;
    out += dec.decode(part.value, { stream: true });
    return rd.read().then(take);
  });
}

var _pullMsg = 'PULL', _pullSeq = 0;

function pullQuotes() {
  var from = S.gistUrl, ep = gistEndpoint(from);
  if (!ep) return;
  var seq = ++_pullSeq;
  _pullMsg = '···'; renderTray();
  /* The source can change before the answer lands. Then nothing on screen
     belongs to this pull, and the button goes back to PULL unless a newer
     pull holds it. */
  var left = function () {
    if (seq !== _pullSeq) return true;
    if (S.quoteSource === 'url' && S.gistUrl === from) return false;
    _pullMsg = 'PULL'; renderTray();
    return true;
  };
  var ctl = new AbortController();
  var guard = setTimeout(function () { ctl.abort(); }, Q_WAIT);
  fetch(ep.url, { cache: 'no-store', signal: ctl.signal })
    .then(function (r) { if (!r.ok) throw 0; return readText(r, Q_BYTES); })
    .then(function (text) {
      clearTimeout(guard);
      if (ep.api) {
        var files = JSON.parse(text).files || {};
        text = '';
        Object.keys(files).forEach(function (k) { text += (files[k].content || '') + '\n'; });
      }
      var list = parseQuotes(text).slice(0, Q_COUNT).map(function (q) {
        return { text: q.text.slice(0, Q_CHARS), author: q.author.slice(0, Q_CHARS) };
      });
      if (!list.length) throw 0;
      /* one list is cached: the one for the address now in the field stays */
      if (S.gistUrl === from || !cachedRemoteQuotes()) {
        try { localStorage.setItem(Q_KEY, JSON.stringify({ url: from, list: list })); } catch (e) {}
      }
      if (left()) return;
      QUOTES = list;
      _pullMsg = 'PULLED';
      set({ quoteIdx: 0 });
      setTimeout(function () { _pullMsg = 'PULL'; renderTray(); }, 1400);
    })
    .catch(function () {
      clearTimeout(guard);
      ctl.abort();   /* stops a download that ran past the limit */
      if (left()) return;
      applyQuotes();
      _pullMsg = 'FAILED';
      render();
      setTimeout(function () { _pullMsg = 'PULL'; renderTray(); }, 1600);
    });
}

/* ------------------------------------------------------------------ *
 * weather — Open-Meteo, no key required; static values stand in on failure
 * ------------------------------------------------------------------ */
var _wxKey = null, _wxSeq = 0, WX_LABEL = '';
/* The key of the place whose forecast is on screen. MANUAL prints the city from
   the settings, so paint() shows dashes while the two differ. */
var _wxFor = null;
function wxKey() { return S.geoMode === 'manual' ? 'city:' + (S.city || '').trim().toUpperCase() : S.geoMode; }
var GEOMODES = [
  { id: 'manual',  label: 'MANUAL'  },
  { id: 'approx',  label: 'APPROX'  },
  { id: 'precise', label: 'PRECISE' }
];

/* Firefox 140+ gates optional data collection behind a browser-level grant
   the manifest advertises, and PRECISE needs the geolocation permission
   besides. Both ride one request, because permissions.request() is only
   honoured inside the user gesture that started it — a second call from the
   first one's callback is already outside it and Firefox rejects it. */
/* Chromium gets no request at all: its geolocation permission is compiled
   kFlagCannotBeOptional, so permissions.request() can never grant it and
   settles with lastError instead. The manifest carries it as required, the
   install grant is the only one there is, and geoState still reads the
   effective state because a site-level block overrides it. */
/* The combined request may name geolocation only while this build's manifest
   lists it as optional — the Firefox package does, the Chrome-shaped tree
   does not. Firefox rejects a request that names a required permission, and
   the data_collection consent riding with it would die too. */
function geoOptional() {
  try {
    var op = browser.runtime.getManifest().optional_permissions;
    return !!op && op.indexOf('geolocation') !== -1;
  } catch (e) { return false; }
}
/* True while a consent request waits on Firefox's prompt. Firefox queues a
   second request behind the first and shows its prompt once the first is
   answered, even after a grant, so a second ask is dropped until then. A
   dismissed prompt settles as a refusal, which clears it. */
var _geoAsking = false;
function askGeo(precise, cb) {
  if (_geoAsking) return;
  var done = psOnce(function (ok) { _geoAsking = false; cb(ok); });
  try {
    var ff = typeof browser !== 'undefined' && browser.permissions && browser.permissions.request;
    if (!ff) { done(true); return; }
    var req = { data_collection: ['locationInfo'] };
    if (precise && geoOptional()) req.permissions = ['geolocation'];
    _geoAsking = true;
    var r = browser.permissions.request(req, function (ok) {
      done(!!ok && !(browser.runtime && browser.runtime.lastError));
    });
    if (r && typeof r.then === 'function') r.then(function (ok) { done(ok !== false); }, function () { done(true); });
  } catch (e) { done(true); }
}
function geoAllowed(cb) {
  try {
    if (typeof browser !== 'undefined' && browser.permissions && browser.permissions.contains) {
      browser.permissions.contains({ data_collection: ['locationInfo'] })
        .then(function (ok) { cb(!!ok); }, function () { cb(true); });
      return;
    }
  } catch (e) {}
  cb(true);
}

/* A grant can land while this document is open — a doorhanger answered in
   Firefox, a site-settings flip in Chrome — and the document that asked does
   not always get to use it. _geoAtBoot records the state this document
   started with, which is what tells a grant that landed since apart from one
   already in place; the click path reloads on that difference. */
var _geoAtBoot = null;

/* A settled request() is not proof of a grant. A call that never prompts —
   no gesture, a key the browser will not take, a throw the catch swallows —
   still settles, and reading that as success is what left the readout waiting
   on a permission it never had. geoState reads the effective state instead:
   what a position request would actually meet, which on Chromium extension
   pages is the site-level setting for the extension's own origin, not the
   extension permission. null means the browser will not answer, and the
   position request itself is the only probe left. */
function geoState(cb) {
  var one = psOnce(cb);
  try {
    navigator.permissions.query({ name: 'geolocation' }).then(
      function (st) { one(st && st.state ? st.state : null); },
      function () { one(null); }
    );
  } catch (e) { one(null); }
}

function geoFail(msg) {
  WX_LABEL = msg;
  paint();
  if (S.trayOpen) renderTray();
}

/* Only Firefox reports NO CONSENT. While it shows, the tray readout and the
   weather line both ask again. */
function wxAsks() { return S.geoMode !== 'manual' && WX_LABEL === 'NO CONSENT'; }

/* After a grant the NO CONSENT status that asked is no longer a control: the
   tray rebuilds its readout as plain text and the weather line loses its
   button role. Focus moves to the selected mode in the tray, or from the
   weather line to CONFIG, the next control after it, instead of falling to
   the page. Focus the user has moved elsewhere meanwhile stays there. */
function geoRefocus(from) {
  var a = document.activeElement;
  if (a && a !== from && a !== document.body) return;
  var to = from !== D.wxCity && D.tray && D.tray.querySelector('[data-k="geo-' + S.geoMode + '"]');
  (to || D.cfgBtn).focus();
}

/* The mode buttons and both NO CONSENT statuses land here, and each calls it
   straight from its own input handler, so askGeo's request runs inside that
   gesture. An import cannot ask: its file read finishes outside any gesture,
   which is why it can leave the readout at NO CONSENT. from is the NO CONSENT
   status that asked, if one did. */
function pickGeo(id, from) {
  if (id === 'manual') { WX_LABEL = ''; set({ geoMode: 'manual' }); fetchWeather(true); return; }
  askGeo(id === 'precise', function (ok) {
    if (!ok) return;
    WX_LABEL = '';
    set({ geoMode: id });
    if (from) geoRefocus(from);
    if (id !== 'precise') { fetchWeather(true); return; }
    geoState(function (s) {
      /* No fetch starts here, so cancel the one in flight: an APPROX lookup
         that lands later would otherwise replace NO PERMISSION. */
      if (s === 'denied') { _wxKey = null; _wxSeq++; geoFail('NO PERMISSION'); return; }
      /* A grant this document did not load with cannot always reach
         navigator.geolocation, whether it came from a doorhanger or
         from the browser's own settings. Reloading is what makes
         PRECISE work on the click instead of on the next new tab, and
         every setting is already persisted by the set() above. */
      if (s === 'granted' && _geoAtBoot && _geoAtBoot !== 'granted') { location.reload(); return; }
      fetchWeather(true);
    });
  });
}

/* Open-Meteo returns an IANA zone, so the last segment gives a usable place
   name without a second round trip to a reverse geocoder. */
function tzLabel(tz) {
  var seg = String(tz || '').split('/').pop() || '';
  return seg.replace(/_/g, ' ').toUpperCase() || '';
}

/* The IP lookup's city name is untrusted text: a string or nothing, with
   control characters and line or paragraph separators turned to spaces and
   format characters such as bidi overrides removed, capped at 40 characters
   after uppercasing, and written to the page only as textContent. */
function placeName(s) {
  if (typeof s !== 'string') return '';
  var a = Array.from(s.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').replace(/\p{Cf}/gu, '').trim().toUpperCase());
  return a.length > 40 ? a.slice(0, 40).join('').trim() : a.join('');
}

/* seq is the fetchWeather call this forecast belongs to. Only the newest one
   may ask for a forecast or show one: an older lookup that answers late would
   otherwise replace a newer place name, forecast or failure. */
function forecastAt(lat, lon, label, key, seq) {
  if (seq !== _wxSeq) return Promise.resolve();
  lat = Math.round(lat * 100) / 100;   /* ~1km: enough for a forecast, not a household */
  lon = Math.round(lon * 100) / 100;
  var ctl = new AbortController();
  var guard = setTimeout(function () { ctl.abort(); }, 10000);   /* an answer in 10 s, or a failure */
  return fetch('https://api.open-meteo.com/v1/forecast?forecast_days=1&timezone=auto' +
    '&latitude=' + lat + '&longitude=' + lon +
    '&current=temperature_2m,weather_code' +
    '&daily=temperature_2m_max,temperature_2m_min', { signal: ctl.signal })
    .then(function (r) { return r.json(); })
    .then(function (f) {
      clearTimeout(guard);
      if (seq !== _wxSeq) return;   /* a newer fetch has since run; do not overwrite it */
      if (!f || !f.current || !f.daily) throw 0;
      var code = WMO[f.current.weather_code] || ['—', '—'];
      var wx = {
        c:  Math.round(f.current.temperature_2m),
        hi: Math.round(f.daily.temperature_2m_max[0]),
        lo: Math.round(f.daily.temperature_2m_min[0]),
        cond: code[0], kana: code[1]
      };
      WX = wx; _wxFor = key;
      WX_LABEL = label || tzLabel(f.timezone) || WX_LABEL;
      try {
        localStorage.setItem(WX_KEY, JSON.stringify({ key: key, at: Date.now(), wx: WX, label: WX_LABEL }));
      } catch (e) {}
      paint();
      /* The location readout is built from WX_LABEL. MANUAL has no readout,
         only the city field, which a rebuild would recreate mid-edit. */
      if (S.trayOpen && key.indexOf('city:') !== 0) renderTray();
    }, function (e) { clearTimeout(guard); throw e; });
}

/* fresh is the 30-minute refresh. The cache it reads is usually its own last
   forecast, a few seconds under 30 minutes old, so with the full window it
   skipped every other refresh. It takes a cache under 25 minutes old only,
   which another open tab wrote. A new tab reads the cache for 30 minutes. */
function fetchWeather(force, fresh) {
  var mode = S.geoMode || 'manual';
  var city = (S.city || '').trim();
  var key = wxKey();
  if (!force && _wxKey === key) return;
  _wxKey = key;
  var seq = ++_wxSeq;   /* every APPROX lookup shares one key; this marks the newest fetch */
  /* Only the newest fetch may show a failure. An older lookup that fails late,
     such as a PRECISE fix that times out after APPROX was picked, would
     otherwise overwrite the newer answer or a mode picked since. */
  var fail = function (msg) { if (seq === _wxSeq) geoFail(msg); };

  try {
    var c = JSON.parse(localStorage.getItem(WX_KEY) || 'null');
    if (c && c.key === key && Date.now() - c.at < (fresh ? 1500000 : 1800000)) {
      WX = c.wx; _wxFor = key; if (c.label) WX_LABEL = c.label;
      paint();
      /* The location readout is built from WX_LABEL. MANUAL has no readout,
         only the city field, which a rebuild would recreate mid-edit. */
      if (S.trayOpen && mode !== 'manual') renderTray();
      return;
    }
  } catch (e) {}

  var quiet = function () { /* leave whatever is already on screen */ };
  /* The position resolved but the forecast failed or got no answer in 10 s.
     Without this the readout stays at LOCATING… It ends at the place name
     when one is known, otherwise at NO LOCATION. The forecast already on
     screen stays. */
  var noForecast = function (label) {
    if (seq !== _wxSeq) return;
    var place = label || (/^NO (LOCATION|CONSENT|PERMISSION)$/.test(WX_LABEL) ? '' : WX_LABEL);
    if ((place || 'NO LOCATION') !== WX_LABEL) geoFail(place || 'NO LOCATION');
  };

  if (mode === 'approx') {
    geoAllowed(function (ok) {
      if (!ok) { fail('NO CONSENT'); return; }
      var ctl = new AbortController();
      var guard = setTimeout(function () { ctl.abort(); }, 10000);
      /* IP lookup: no permission prompt, city name comes back with the position.
         Tested 20-12-2026: this keyless GET returns 200 with CORS * and no Referer
         from Chromium and Firefox extension pages and from http and https pages. */
      fetch('https://free.freeipapi.com/api/v1/json', { credentials: 'omit', redirect: 'error', signal: ctl.signal })
        .then(function (r) { if (!r.ok) throw 0; return r.json(); })
        .then(function (j) {
          clearTimeout(guard);
          var lat = j && j.latitude, lon = j && j.longitude;
          if (!(Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
                Number.isFinite(lon) && lon >= -180 && lon <= 180)) throw 0;
          var place = placeName(j.cityName);
          forecastAt(lat, lon, place, key, seq).catch(function () { noForecast(place); });
        })
        .catch(function () {
          /* A network error, a non-2xx answer, a bad body or no answer in 10 s.
             Without this the tray reads LOCATING… forever. geoFail changes only
             the label, so a forecast already on screen stays. */
          clearTimeout(guard);
          fail('NO LOCATION');
        });
    });
    return;
  }

  if (mode === 'precise') {
    geoAllowed(function (ok) {
      if (!ok) { fail('NO CONSENT'); return; }
      if (!navigator.geolocation) { fail('NO LOCATION'); return; }
      /* The option below cannot bound this call. Per the Geolocation spec the
         timeout covers only the position acquisition, never the wait for
         permission, so a permission that never resolves fires neither
         callback and the readout waits forever. This guard is what ends it. */
      var guard = setTimeout(function () {
        geoState(function (s) { fail(s === 'granted' || s === null ? 'NO LOCATION' : 'NO PERMISSION'); });
      }, 12000);
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          clearTimeout(guard);
          forecastAt(pos.coords.latitude, pos.coords.longitude, '', key, seq).catch(function () { noForecast(''); });
        },
        function (err) {
          /* denied or unavailable: without this the tray reads LOCATING… forever */
          clearTimeout(guard);
          fail(err && err.code === 1 ? 'NO PERMISSION' : 'NO LOCATION');
        },
        { timeout: 10000, maximumAge: 600000 }
      );
    });
    return;
  }

  if (!city) return;
  fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=' + encodeURIComponent(city))
    .then(function (r) { if (!r.ok) throw 0; return r.json(); })
    .then(function (g) {
      var p = g && g.results && g.results[0];
      if (!p) {
        /* No such city, so not even the built-in values stand in for it. */
        if (seq === _wxSeq) { _wxFor = null; paint(); }
        return;
      }
      return forecastAt(p.latitude, p.longitude, city.toUpperCase(), key, seq);
    })
    .catch(quiet);
}

/* ------------------------------------------------------------------ *
 * config as a file
 * ------------------------------------------------------------------ */
var _cfgTimer;
function cfgFlash(m) {
  clearTimeout(_cfgTimer);
  S.cfgMsg = m;
  if (S.trayOpen) renderTray();
  _cfgTimer = setTimeout(function () { S.cfgMsg = ''; if (S.trayOpen) renderTray(); }, 1800);
}

function cfgExport() {
  try {
    catchUp(true);   /* the file holds what is stored now, not what this tab last saw */
    var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
    var name = 'jp-startpage-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '.json';
    var blob = new Blob([JSON.stringify(exportable(), null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    cfgFlash('SAVED');
  } catch (e) { cfgFlash('FAILED'); }
}

/* Everything a link URL passes through: no http(s) scheme means it gets
   https:// prefixed, so no stored link can carry a script scheme. */
function safeUrl(raw) {
  var u = String(raw == null ? '' : raw).trim();
  if (!u || u === '#') return '#';
  return /^https?:/i.test(u) ? u : 'https://' + u;
}

/* A URL under the cursor is half-typed, so it cannot be normalised on every
   keystroke. This only strips the schemes that would execute; safeUrl() adds
   the https:// when the edit closes, and every use site calls it anyway. */
function liveUrl(raw) {
  var u = String(raw == null ? '' : raw);
  return /^\s*(javascript|data|vbscript|file)\s*:/i.test(u) ? '' : u;
}

/* The hotkey of a panel or a link: its own key, or else the first letter or
   digit of its name. No other character can be one: handleKey() ignores them. */
function hotkey(x) {
  var m = (String(x.key || '') + String(x.name || x.label || '')).toLowerCase().match(/[a-z0-9]/);
  return m ? m[0] : '';
}
/* The entry that a key picks. A key of its own comes before a first letter. */
function byKey(list, k) {
  var all = list.filter(function (x) { return hotkey(x) === k; });
  return all.filter(function (x) { return String(x.key || '').toLowerCase() === k; })[0] || all[0];
}

/* hotkeys claimed by more than one entry in the same list — only one wins at
   the keyboard, so the loser needs to be visible in the tray */
function dupeKeys(list) {
  var seen = {}, dupe = {};
  (list || []).forEach(function (x) {
    var k = hotkey(x);
    if (!k) return;
    if (seen[k]) dupe[k] = true; else seen[k] = true;
  });
  return dupe;
}

function sanitizeCats(cats) {
  if (!Array.isArray(cats)) return null;
  var used = new Set();
  var out = cats.filter(function (c) { return c && typeof c === 'object'; })
    .map(function (c, i) {
      /* An edit finds its panel by id, and revealOpen() puts the id in a
         selector, so every id is plain and belongs to one panel. */
      var id = String(c.id || '');
      if (!/^[\w-]+$/.test(id)) id = 'cat' + i;
      while (used.has(id)) id += '-' + i;
      used.add(id);
      return {
        id: id,
        name: String(c.name || ''),
        key: String(c.key || '').slice(0, 1).toLowerCase(),
        links: (Array.isArray(c.links) ? c.links : []).map(function (l) {
          l = (l && typeof l === 'object') ? l : {};
          return {
            label: String(l.label || ''),
            key: String(l.key || '').slice(0, 1).toLowerCase(),
            url: safeUrl(l.url)
          };
        })
      };
    });
  return out.length ? out : null;
}

/* Theme colours reach applyTheme() -> style.setProperty and body.style
   unvalidated: shaped() gates only on type, so an imported, pulled, synced or
   locally tampered payload could carry any CSS string (a url(...) beacon, an
   overlay) where a #hex belongs. Force every colour to a #RGB/#RRGGBB literal
   and every slot index into range before it can reach a sink. */
function hexColor(v, fb) {
  return (typeof v === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v.trim())) ? v.trim() : fb;
}
function themePair(v, def) {
  v = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  return { d: hexColor(v.d, def.d), l: hexColor(v.l, def.l) };
}
function sanitizeTheme(t) {
  var d = defaults().theme;
  t = (t && typeof t === 'object' && !Array.isArray(t)) ? t : {};
  var slot = function (v) { return (v === 1 || v === 2 || v === 3) ? v : 0; };
  return { a: slot(t.a), b: slot(t.b), grid: t.grid !== false,
           ac: themePair(t.ac, d.ac), gc: themePair(t.gc, d.gc) };
}

/* A payload value lands only where its shape matches the defaults: a null or
   mistyped leaf keeps the current value instead of poisoning S, where a later
   persist() would carry it into localStorage and crash the next boot. */
function shaped(d, v, cur) {
  if (d === null || typeof d !== 'object') return typeof v === typeof d ? v : cur;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return cur;
  var out = {}, k;
  for (k in d) out[k] = shaped(d[k], v[k], (cur && typeof cur === 'object' && !Array.isArray(cur)) ? cur[k] : d[k]);
  return out;
}

/* True when a payload value holds something shaped() would take */
function fits(d, v) {
  if (d === null || typeof d !== 'object') return typeof v === typeof d;
  return !!v && typeof v === 'object' && Object.keys(d).some(function (k) { return fits(d[k], v[k]); });
}

/* shaped() checks type only, so an enumerated setting is also held to its
   allowed values. A value outside the list keeps the current one. */
function ids(list) { return list.map(function (o) { return o.id; }); }
var ENUMS = {
  geoMode: ids(GEOMODES), unit: ['C', 'F'], align: ['top', 'center'],
  themeMode: ['auto', 'dark', 'light'], fitMode: ['fit', 'grow'], greetMode: ['static', 'time'],
  quoteSource: ids(QSOURCES), imgSched: ids(SCHED), quoteSched: ids(SCHED)
};

/* The settings named in cur, in checked form: taken from o where o has a usable
   value, and from cur where it has none. */
function tidy(o, cur) {
  var base = defaults(), out = {};
  Object.keys(cur).forEach(function (k) {
    var v = k === 'cats' ? sanitizeCats(o.cats) || sanitizeCats(cur.cats) : shaped(base[k], o[k], cur[k]);
    out[k] = ENUMS[k] && ENUMS[k].indexOf(v) < 0 ? cur[k] : v;
  });
  out.theme = sanitizeTheme(out.theme);
  return out;
}

/* What a payload would set, without touching S. A value of the wrong type is
   left out. engine is checked last, against the engines on offer once the
   payload's own template is in. */
function configPlan(o) {
  var base = defaults(), next = {};
  Object.keys(exportable()).forEach(function (k) {
    if (k === 'cats' || !fits(base[k], o[k])) return;
    var v = shaped(base[k], o[k], S[k]);
    if (ENUMS[k] && ENUMS[k].indexOf(v) < 0) return;
    next[k] = v;
  });
  var custom = next.engineCustom !== undefined ? next.engineCustom : S.engineCustom;
  if (next.engine !== undefined && ids(engineList(custom)).indexOf(next.engine) < 0) delete next.engine;
  return next;
}

/* An import changes these only after a yes: each one starts requests to
   another service or moves where searches go. */
var GUARDED = ['geoMode', 'engine', 'engineCustom', 'linkIcons'];

/* The file controls this text, so it reaches the dialog on one line and
   capped: whitespace and control characters fold to single spaces. A host name
   that is too long loses its start, because its end says whose site it is. The
   port is left out, because %s may stand there, and a host that is valid only
   for some searches is shown as written. */
function engineHost(t) {
  t = String(t || '').trim();
  var host, s, url = t.replace(/:[^:\]@/\\?#]+(?=[/\\?#]|$)/, '');
  try { host = new URL(url.replace(/%s/g, 'x')).hostname; }
  catch (e) { host = (url.match(/^https?:[/\\\s]*([^/\\?#]+)/i) || [])[1]; }
  s = Array.from((host || t).replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu, ' ').trim());
  if (s.length <= 60) return s.join('');
  return host ? '...' + s.slice(-60).join('') : s.slice(0, 60).join('').trim() + '...';
}

function importAsks(next) {
  var out = [];
  if (next.geoMode !== undefined && next.geoMode !== 'manual' && next.geoMode !== S.geoMode) {
    out.push(next.geoMode === 'approx'
      ? 'Weather location to APPROX, which sends your IP address to FreeIPAPI'
      : 'Weather location to PRECISE, which reads this device\'s location');
  }
  var custom = next.engineCustom !== undefined ? next.engineCustom : S.engineCustom;
  if (next.engine !== undefined && next.engine !== S.engine) {
    var eng = engineList(custom).filter(function (e) { return e.id === next.engine; })[0];
    out.push('Default search engine to ' + eng.name + (eng.id === 'c' ? ' (' + engineHost(eng.url) + ')' : ''));
  }
  if (next.engineCustom !== undefined && next.engineCustom.trim() !== String(S.engineCustom || '').trim()) {
    out.push(next.engineCustom.trim()
      ? 'Custom search engine to ' + engineHost(next.engineCustom)
      : 'Custom search engine removed');
  }
  if (next.linkIcons === true && !S.linkIcons) {
    out.push('Favicons to ON, which sends your link domains to Google');
  }
  return out;
}

/* After the panels came from elsewhere: the panel in the tray and the open one
   must exist, and the open link row may hold another link now. */
function settleCats() {
  if (!S.cats.some(function (c) { return c.id === S.editCatId; })) S.editCatId = S.cats[0].id;
  if (S.openId && !S.cats.some(function (c) { return c.id === S.openId; })) S.openId = null;
  S.editLinkIdx = null;
}

/* Imports and pulled payloads merge through this whitelist: only the keys
   exportable() emits are accepted, so a crafted config can never set the
   token, the gist id, or transient state. Cats are rebuilt field by field.
   hold lists settings that keep their current value. */
function applyConfig(o, hold) {
  catchUp(true);   /* a setup replaces what is stored now, not what this tab last saw */
  var next = configPlan(o);
  (hold || []).forEach(function (k) { delete next[k]; });
  /* the place on show belongs to the mode that found it */
  if (next.geoMode !== undefined && next.geoMode !== S.geoMode) WX_LABEL = '';
  Object.keys(next).forEach(function (k) { S[k] = next[k]; });
  S.theme = sanitizeTheme(S.theme);
  var cats = sanitizeCats(o.cats);
  if (cats) S.cats = cats;
  settleCats();
  S.imgAt = Date.now();
  S.quoteAt = Date.now();
  applyQuotes();
  applyTheme();
  render();
  persist();
  fetchWeather(true);
}

/* Applies a setup that came as text, from a file or a gist, and throws when it
   holds nothing to use. name and rest are what the question calls the source. */
function loadConfig(text, name, rest) {
  var o = JSON.parse(text);
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw 0;
  catchUp(true);   /* the question compares the setup with what is stored now */
  var next = configPlan(o), cats = sanitizeCats(o.cats);   /* before anything changes: a broken panel throws */
  if (!Object.keys(next).length && !cats) throw 0;
  var asks = importAsks(next);
  /* Cancel keeps the guarded settings as they are and imports the rest. */
  applyConfig(o, asks.length && !window.confirm('This ' + name + ' changes:\n\n- ' +
    asks.join('\n- ') + '\n\nApply these changes? Cancel imports the rest of the ' + rest + ' without them.')
    ? GUARDED : null);
}

function cfgImportFile(file) {
  if (!file) return;
  var r = new FileReader();
  r.onload = function () {
    try {
      loadConfig(r.result, 'config file', 'file');
      cfgFlash('LOADED');
    } catch (e) { cfgFlash('NOT A CONFIG FILE'); }
  };
  r.onerror = function () { cfgFlash('FAILED'); };
  r.readAsText(file);
}

/* ------------------------------------------------------------------ *
 * profile sync
 *
 * The browser's own extension storage, which Chrome and Firefox replicate
 * across a signed-in profile. Same payload as the gist path, so the token and
 * the gist id are excluded by construction. Images stay out: they are Blobs in
 * IndexedDB, and a single one can exceed the whole quota.
 *
 * Both browsers cap an item at 8,192 bytes and the whole area at 102,400, so
 * the payload is sliced across numbered items. Chrome also rate-limits writes
 * to 120 a minute, which the debounce below stays well clear of.
 *
 * Both replicate item by item. When two machines have changed an item before
 * they sync, the value that reached the account first replaces the other one.
 * A write can therefore vanish after it was accepted, and pmeta says what the
 * stored setup contains.
 * ------------------------------------------------------------------ */
/* Both quotas are enforced in UTF-8 bytes of the JSON-encoded value: CJK text
   costs up to three bytes per character and a control character six, so chunks
   are cut by measured bytes, never by character count. */
var PS_ITEM = 7600;
var PS_MAX = 100000;
var PS_DEBOUNCE = 2500;
var PS_WAIT = 600000;    /* before another machine's unreadable setup is written over */
var PS_LOG = 300000;     /* characters of earlier setups that PS_KEY may hold */
var PS_PAST = 40;        /* IDs of earlier setups that go with each setup */
var _psWrite, _psRev = '', _psMsg = '';
var _psId = 'm' + Math.random().toString(36).slice(2, 8);

var PS_ENC = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
function psUtf8(s) { return PS_ENC ? PS_ENC.encode(s).length : s.length * 3; }

function psSlice(raw, max) {
  var out = [], i = 0, take, bytes, next;
  while (i < raw.length) {
    take = Math.min(raw.length - i, max);
    for (;;) {
      if (take > 1) {
        var c = raw.charCodeAt(i + take - 1);
        if (c >= 0xD800 && c < 0xDC00) take--;   /* never split a surrogate pair */
      }
      bytes = psUtf8(JSON.stringify(raw.slice(i, i + take)));
      if (bytes <= max || take <= 1) break;
      next = Math.floor(take * max / bytes);
      take = next < take ? next : take - 1;
    }
    out.push(raw.slice(i, i + take));
    i += take;
  }
  return out;
}

/* True while psNote() saves what it recorded. persist() is what queues a push, so
   without this, a push would schedule the next one forever. */
var _psApplying = false;
function psQuiet(fn) {
  _psApplying = true;
  try { fn(); } finally { _psApplying = false; }
}

function psApi() {
  try {
    /* chrome first: Firefox exposes both, and only the chrome namespace takes
       the callback form. The browser namespace returns a promise and drops the
       callback on the floor, which would hang every call made through it. */
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) return chrome;
    if (typeof browser !== 'undefined' && browser.storage && browser.storage.sync) return browser;
  } catch (e) {}
  return null;
}
function psArea() { var a = psApi(); return a ? a.storage.sync : null; }
function psAvailable() { return !!psArea(); }

/* Whichever flavour answers first wins, so the same call works against a
   callback API and a promise-returning one without firing the handler twice. */
function psOnce(cb) {
  var spent = false;
  return function (v) { if (spent) return; spent = true; cb(v); };
}
function psDo(method, arg, cb) {
  var a = psArea();
  var one = psOnce(cb || function () {});
  if (!a) { one(null); return; }
  try {
    var r = a[method](arg, function (v) {
      var api = psApi();
      var err = api && api.runtime && api.runtime.lastError;
      one(err ? null : (v == null ? true : v));   /* Firefox answers a write with null */
    });
    if (r && typeof r.then === 'function') {
      r.then(function (v) { one(v == null ? true : v); }, function () { one(null); });
    }
  } catch (e) { one(null); }
}

/* what the browsers actually charge for: the key plus the stringified value */
function psBytes(obj) {
  var t = 0;
  Object.keys(obj).forEach(function (k) { t += psUtf8(k) + psUtf8(JSON.stringify(obj[k])); });
  return t;
}

function psFlash(m) {
  _psMsg = m;
  if (S.trayOpen) renderTray();
  setTimeout(function () {
    if (_psMsg === m) { _psMsg = ''; if (S.trayOpen) renderTray(); }
  }, 2200);
}

/* null strictly means the read FAILED; empty storage comes back as {} */
function psGet(cb) {
  psDo('get', null, function (all) { cb(all && typeof all === 'object' ? all : null); });
}

/* The setup in the profile. One with parts missing or mixed is still known whole
   where it is on record. */
function psUnpack(all) {
  var o = null, meta = all.pmeta;
  try { o = JSON.parse(psRaw(all)); } catch (e) {}
  if (o && typeof o === 'object' && !Array.isArray(o)) return { cfg: o, meta: meta };
  var e = meta && psRecord().log.find(function (e) { return e.rev === meta.rev; });
  return e ? { cfg: e.cfg, meta: meta, torn: true } : null;
}

/* The stored text, or null when parts are missing or belong to two setups. An
   earlier version leaves no sum, but it cuts a text always in the same places. */
function psRaw(all) {
  var meta = all.pmeta, parts = [], i;
  if (!meta || !meta.n) return null;
  for (i = 0; i < meta.n; i++) {
    if (typeof all['p' + i] !== 'string') return null;
    parts.push(all['p' + i]);
  }
  var raw = parts.join('');
  return (meta.sum === undefined ? alike(psSlice(raw, PS_ITEM), parts) : meta.sum === psSum(raw)) ? raw : null;
}
function psSum(raw) {
  for (var h = 0, i = 0; i < raw.length; i++) h = (h * 31 + raw.charCodeAt(i)) | 0;
  return h;
}

/* While sync is on, PS_KEY holds a name for this machine, a log of the setups it
   has written to the profile or taken from there, newest first, and the IDs of
   the setups that are part of the one here. An earlier version moves profileAt
   without it, so it counts only while the two agree. */
function psRecord() {
  try {
    var rec = JSON.parse(localStorage.getItem(PS_KEY));
    if (rec.log[0].at === JSON.parse(localStorage.getItem(LS_KEY)).profileAt) return rec;
  } catch (e) {}
  return { id: _psId, log: [], was: [] };
}
function psNote(meta, cfg) {
  var rec = psRecord(), log = rec.log, on = false;
  S.profileAt = meta.at;
  psQuiet(persist);
  /* another tab may have turned sync off */
  try { on = JSON.parse(localStorage.getItem(LS_KEY)).profileSync; } catch (e) {}
  if (_leaving || !on || log.length && log[0].rev === meta.rev) return;
  log.unshift({ rev: meta.rev, at: meta.at, has: psHas(meta), cfg: cfg });
  rec.was = psPast(rec.was, meta);
  /* the newer half stays whole, and the older one thins out down to its last */
  while (log.length > 2 && JSON.stringify(log).length > PS_LOG) {
    log.splice(-2 - Math.floor(Math.random() * (log.length / 2 - 1)), 1);
  }
  try { localStorage.setItem(PS_KEY, JSON.stringify(rec)); } catch (e) {}
}

/* What a setup contains: for each machine, the time of its newest write in it.
   An earlier version says nothing of this. Its setups pass for the writes of one
   machine, named old, that had seen whatever was written before. */
function psHas(meta) { return meta.has || { old: meta.at }; }
function psWithin(a, b) { return Object.keys(a).every(function (id) { return a[id] <= b[id]; }); }
function psKnown(log) {
  var all = {};
  log.forEach(function (e) {
    Object.keys(e.has).forEach(function (id) { all[id] = Math.max(all[id] || 0, e.has[id]); });
  });
  return all;
}

/* The same as IDs of setups, oldest first. They go back only so far, but they stay
   right when two machines have one name, as after a copy of a browser profile. */
function psPast(was, meta) {
  return was.concat(meta.was || [], meta.rev).sort()
    .filter(function (rev, i, all) { return rev !== all[i - 1]; }).slice(-PS_PAST);
}
/* Whether a setup with these IDs and times contains the setup e */
function psHolds(was, has, e) {
  return was.length < PS_PAST || e.rev >= was[0] ? was.indexOf(e.rev) >= 0 : psWithin(psHas(e), has);
}

/* The last setup that this machine and the one in the profile have in common.
   What differs from it on one side was changed there. */
function psBase(got, mine, theirs) {
  var rec = psRecord(), log = rec.log, meta = got.meta, has = psHas(meta);
  if (!log.length) return meta.at > S.profileAt ? mine : theirs;   /* the newer side wins as a whole */
  /* an earlier setup that the browser has put back holds nothing new */
  if (log.some(function (e) { return e.rev === meta.rev; })) return theirs;
  if (meta.has && psHolds(rec.was, psKnown(log), meta)) return theirs;
  var e = log.find(function (e) {
    return psHolds(meta.was || [], has, e) || e.at <= has.old && !(e.has.old >= has.old);
  });
  return tidy(e ? e.cfg : defaults(), mine);
}

/* Writes the setup here over the one in all, which was just read */
function psWrite(all, loud) {
  var raw = JSON.stringify(exportable()), rec = psRecord(), now = Date.now();
  /* PUSH replaces what is stored, so no machine may bring that back */
  var has = psKnown(loud && all.pmeta ? rec.log.concat({ has: psHas(all.pmeta) }) : rec.log);
  /* Identical content is not worth a write, and refusing it is what stops two
     machines trading rewrites of the same setup until the rate limit bites. */
  if (psRaw(all) === raw) {
    psNote(all.pmeta, exportable());
    if (loud) psFlash('ALREADY SAVED'); else if (S.trayOpen) renderTray();
    return;
  }
  has[rec.id] = Math.max(now, (has[rec.id] || 0) + 1);
  Object.keys(has).sort(function (a, b) { return has[b] - has[a]; }).slice(100)
    .forEach(function (id) { delete has[id]; });
  /* Every write cuts the text in other places, so that all its parts are new. When
     two machines write at once, one setup then wins in every part. */
  var body = {}, chunks = psSlice(raw, PS_ITEM - Math.floor(Math.random() * 600));
  chunks.forEach(function (c, i) { body['p' + i] = c; });
  body.pmeta = {
    n: chunks.length, at: now, rev: 'r' + now + Math.random().toString(36).slice(2, 6), sum: psSum(raw), has: has,
    was: loud && all.pmeta ? psPast(rec.was, all.pmeta) : rec.was
  };
  if (psBytes(body) > PS_MAX) { psFlash('TOO LARGE TO SYNC'); return; }

  /* A shorter payload must not leave the old tail behind. The write itself empties
     the tail, so the area quota never counts both, and a refused write leaves the
     stored setup whole. */
  var stale = [];
  Object.keys(all).forEach(function (k) {
    if (/^p\d+$/.test(k) && body[k] === undefined) { stale.push(k); body[k] = ''; }
  });
  var done = function () {
    if (loud) psFlash('PUSHED'); else if (S.trayOpen) renderTray();
  };
  /* before the write: storage.onChanged fires in the writing context too */
  _psRev = body.pmeta.rev;
  psDo('set', body, function (ok) {
    if (!ok) { psFlash('SYNC REFUSED THE WRITE'); return; }
    psNote(body.pmeta, JSON.parse(raw));   /* before the tail goes, because another tab may save by then */
    if (stale.length) psDo('remove', stale, done); else done();
  });
}

function psQueue() {
  if (_psApplying || !S.profileSync || !psAvailable()) return;
  clearTimeout(_psWrite);
  _psWrite = setTimeout(psReconcile, PS_DEBOUNCE);
}

/* Puts a setup from the profile in place. Unlike applyConfig() it leaves nothing
   out, because a value left out would count as a change made here. */
function psTake(cfg) {
  takeSettings(cfg);
  S.imgAt = S.quoteAt = Date.now();
  applyQuotes();
  applyTheme();
  render();
  fetchWeather();
}

/* The two buttons force either direction. */
function psPush() {
  if (!psAvailable()) { psFlash('EXTENSION ONLY'); return; }
  psGet(function (all) {
    if (all === null) { psFlash('FAILED'); return; }
    catchUp(true);
    var got = psUnpack(all);
    if (got) psNote(got.meta, got.cfg);
    psWrite(all, true);
  });
}
function psPull() {
  if (!psAvailable()) { psFlash('EXTENSION ONLY'); return; }
  psGet(function (all) {
    if (all === null) { psFlash('FAILED'); return; }
    var got = psUnpack(all);
    if (!got) { psFlash('NOTHING STORED'); return; }
    catchUp(true);
    psTake(tidy(got.cfg, exportable()));
    psNote(got.meta, got.cfg);
    psFlash('PULLED');
  });
}

/* Another machine wrote, or another tab did. Skip our own echo. A part that
   changes alone may leave the setup mixed, or it may be the end of a tail. */
function psRemote(changes, area) {
  if (area !== 'sync' || !changes) return;
  var meta = (changes.pmeta || {}).newValue;
  if (!changes.pmeta) psQueue();
  else if (meta && meta.rev !== _psRev) psReconcile();
}

function psWatch() {
  var api = psApi();
  if (!api || !api.storage || !api.storage.onChanged) return;
  try { api.storage.onChanged.addListener(psRemote); } catch (e) {}
}

/* What runs without a button: on open, after a change here, and after one
   elsewhere. It takes what the profile has gained since psBase(), lays this
   machine's own changes over it, and writes only when such a change is left, so
   two machines never trade writes. */
function psReconcile() {
  if (!S.profileSync || !psAvailable()) return;
  psGet(function (all) {
    if (all === null) return;   /* a failed read must not be mistaken for empty storage */
    if (!catchUp()) { psQueue(); return; }
    if (!S.profileSync) return;   /* another tab has turned it off */
    var got = psUnpack(all), meta = all.pmeta;
    if (!got) {
      /* Nothing stored yet, or a setup that is damaged or still arriving. A machine
         that has it on record makes it whole again, so the others wait before they
         write theirs over it. */
      if (meta ? meta.at === S.profileAt || Math.abs(Date.now() - meta.at) > PS_WAIT : !all.p0) psWrite(all);
      return;
    }
    var mine = tidy(exportable(), exportable()), theirs = tidy(got.cfg, mine);
    var next = takeOver(exportable(), psBase(got, mine, theirs), theirs), checked = tidy(next, next);
    if (!alike(checked, mine)) {
      if (busy()) { psQueue(); return; }
      psTake(next);
      psFlash('UPDATED');
    }
    psNote(got.meta, got.cfg);
    if (got.torn || !alike(checked, theirs)) psWrite(all);
    else if (S.trayOpen && !busy()) renderTray();
  });
}

function psStamp() {
  if (!psAvailable()) return 'UNAVAILABLE';
  if (!S.profileSync) return 'OFF';
  if (!S.profileAt) return 'ON · NOTHING SAVED YET';
  var d = new Date(S.profileAt), p = function (n) { return String(n).padStart(2, '0'); };
  return 'SAVED ' + d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) +
         ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/* ------------------------------------------------------------------ *
 * gist sync
 *
 * A classic GitHub token with the `gist` scope, kept in this browser's
 * localStorage by the extension and in memory by any other copy (KEEP_TOKEN).
 * It is deliberately absent from exportable(), so neither the file export nor
 * the synced payload can ever carry it.
 * ------------------------------------------------------------------ */
var SYNC_FILE = 'jp-startpage.json';
var _syncMsg = '';
var _syncTimer;

function syncFlash(m, hold) {
  clearTimeout(_syncTimer);
  _syncMsg = m;
  if (S.trayOpen) renderTray();
  if (hold !== false) {
    _syncTimer = setTimeout(function () { _syncMsg = ''; if (S.trayOpen) renderTray(); }, 2200);
  }
}

function gistHeaders() {
  return {
    'Authorization': 'Bearer ' + String(S.gistToken || '').trim(),
    'Accept': 'application/vnd.github+json',
    'Content-Type': 'application/json'
  };
}

function syncErr(status) {
  if (status === 401) return 'BAD TOKEN';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'GIST NOT FOUND';
  return 'FAILED';
}

/* The PUSH that waits for GitHub, for 20 s at most. One that creates the gist runs on
   after that, because its id comes only with the answer, and the next one would create
   another. An id that has come in by then stays, unless an older PUSH brought it, here
   or in another tab. So LAST SYNC is the time of the press. */
var _syncPushing = null;

function syncPush() {
  if (_syncPushing) return;
  catchUp(true);   /* the gist gets what is stored now, not what this tab last saw */
  if (!String(S.gistToken || '').trim()) { syncFlash('NO TOKEN'); return; }
  var id = String(S.gistId || '').trim();
  var body = { description: 'jp-startpage config', files: {} };
  body.files[SYNC_FILE] = { content: JSON.stringify(exportable(), null, 1) };
  if (!id) body.public = false;          /* secret gist on first push */
  var push = _syncPushing = {}, ctl = new AbortController(), was = S.syncAt, at = Date.now();
  function done(msg) { if (_syncPushing === push) { _syncPushing = null; syncFlash(msg); } }
  syncFlash('···', false);
  setTimeout(function () { if (id) ctl.abort(); done('FAILED'); }, 20000);
  fetch(id ? 'https://api.github.com/gists/' + id : 'https://api.github.com/gists',
        { method: id ? 'PATCH' : 'POST', headers: gistHeaders(), body: JSON.stringify(body), signal: ctl.signal })
    .then(function (r) { if (!r.ok) throw r.status; return r.json(); })
    .then(function (j) {
      var late = _syncPushing !== push, now = String(S.gistId || '').trim();
      if (!id && (!now || !late && S.syncAt !== was && S.syncAt < at)) S.gistId = j.id;
      if (S.syncAt === was || S.syncAt < at) S.syncAt = at;
      persist();
      if (!late) done('PUSHED');
      else if (S.trayOpen) renderTray();
    })
    .catch(function (e) { done(syncErr(e)); });
}

function syncPull() {
  if (!String(S.gistToken || '').trim()) { syncFlash('NO TOKEN'); return; }
  var id = String(S.gistId || '').trim();
  if (!id) { syncFlash('NO GIST ID'); return; }
  syncFlash('···', false);
  fetch('https://api.github.com/gists/' + id, { headers: gistHeaders(), cache: 'no-store' })
    .then(function (r) { if (!r.ok) throw r.status; return r.json(); })
    .then(function (j) {
      var f = j.files && j.files[SYNC_FILE];
      if (!f || !f.content) throw 404;
      loadConfig(f.content, 'gist', 'gist');
      S.syncAt = Date.now();
      persist();
      syncFlash('PULLED');
    })
    .catch(function (e) { syncFlash(syncErr(e)); });
}

function syncStamp() {
  if (!S.syncAt) return 'NEVER SYNCED';
  var d = new Date(S.syncAt), p = function (n) { return String(n).padStart(2, '0'); };
  return 'LAST SYNC ' + d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate()) +
         ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

/* ------------------------------------------------------------------ *
 * search
 * ------------------------------------------------------------------ */
function parseQuery(q) {
  var m = String(q || '').match(/^([a-z])(?:\s+(.*))?$/i);
  if (m) {
    var eng = engineList().filter(function (x) { return x.id === m[1].toLowerCase(); })[0];
    if (eng) return { eng: eng, term: m[2] || '' };
  }
  var all = engineList();
  var cur = all.filter(function (x) { return x.id === S.engine; })[0] || all[0];
  return { eng: cur, term: String(q || '') };
}

/* the line is the whole command buffer; a leading slash means it is a query */
function typing() { return S.line.charAt(0) === '/'; }
function queryText() { return S.line.replace(/^\//, ''); }

/* The text without its last character, as Backspace leaves it in a text field:
   an emoji goes whole, and an accent goes before its letter. */
function chop(s) {
  var last = Array.from(s).pop();
  if (Intl.Segmenter) {
    var whole = Array.from(new Intl.Segmenter().segment(s)).pop().segment;
    if (/\p{ExtPict}|\p{RI}|\p{VS}/u.test(whole)) last = whole;
  }
  return s.slice(0, -last.length);
}

function submitLine() {
  var r = parseQuery(queryText());
  if (!r.term.trim()) return;
  location.href = searchUrl(r.eng, r.term.trim());
  setLine('');
}

/* ------------------------------------------------------------------ *
 * keyboard
 * ------------------------------------------------------------------ */
function handleKey(e) {
  /* On a Mac, Option types characters such as @. Elsewhere Alt is for shortcuts. */
  var option = e.altKey && typing() && e.key.length === 1 && /^Mac/.test(navigator.platform);
  if (e.metaKey || e.ctrlKey || (e.altKey && !option)) return;
  if (isField(e.target)) {
    /* An Escape during a composition belongs to the input method. Safari sends
       it once the composition is over, with key code 229. */
    if (e.key === 'Escape' && S.trayOpen && !e.isComposing && e.keyCode !== 229) setState({ trayOpen: false });
    return;
  }

  /* once the line holds a slash every keystroke is text, not a shortcut */
  if (typing()) {
    if (e.key === 'Escape')    { e.preventDefault(); setLine(''); return; }
    if (e.key === 'Enter')     { e.preventDefault(); submitLine(); return; }
    if (e.key === 'Backspace') { e.preventDefault(); setLine(chop(S.line)); return; }
    if (e.key.length === 1)    { e.preventDefault(); setLine(S.line + e.key); return; }
    return;
  }

  if (e.key === 'Escape') {
    if (S.trayOpen) setState({ trayOpen: false });
    else setState({ openId: null, line: '' });
    return;
  }
  if (e.key === '/' && S.searchEnabled) {
    e.preventDefault();
    try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (err) {}
    setLine('/');
    return;
  }

  var k = (e.key || '').toLowerCase();
  if (k.length !== 1 || !/[a-z0-9]/.test(k)) return;

  var open = S.cats.filter(function (c) { return c.id === S.openId; })[0];
  if (open) {
    var link = byKey(open.links, k);
    if (link) {
      e.preventDefault();
      location.href = safeUrl(link.url);
      setState({ openId: null, line: hotkey(open) + ' ' + k + ' ▸' });
      return;
    }
  }
  var cat = byKey(S.cats, k);
  if (cat) {
    e.preventDefault();
    var same = S.openId === cat.id;
    setState({ openId: same ? null : cat.id, line: same ? '' : k });
  } else {
    setLine('?');
  }
}

function handlePaste(e) {
  if (!typing() || isField(e.target)) return;
  var cd = e.clipboardData || window.clipboardData;
  var t = cd ? (cd.getData('text') || '') : '';
  if (!t) return;
  e.preventDefault();
  setLine(S.line + t.replace(/[\r\n]+/g, ' '));
}

/* ------------------------------------------------------------------ *
 * reorder + FLIP
 * ------------------------------------------------------------------ */
function reorder(list, from, to) {
  var out = list.slice();
  var it = out.splice(from, 1)[0];
  out.splice(to, 0, it);
  return out;
}

/* dragover fires continuously, even with the pointer still, and
   getBoundingClientRect() reports mid-flight positions while the FLIP
   transition runs. Both feed bad indices straight back into the reorder,
   which is what makes two panels trade places over and over. Three guards:
   wait out the animation, require real pointer movement, and pick the slot
   by midpoint crossing so reversing needs a deliberate move back. */
var _dragLock = 0, _dragLastPos = null, _dragNode = null;
var FLIP_MS = 190;

function dragSettled(pos) {
  if (performance.now() - _dragLock < FLIP_MS + 20) return false;
  if (_dragLastPos != null && Math.abs(pos - _dragLastPos) < 4) return false;
  return true;
}

function dragTarget(container, pos, horizontal, dragNode) {
  var others = Array.prototype.slice.call(container.children).filter(function (k) { return k !== dragNode; });
  for (var i = 0; i < others.length; i++) {
    var r = others[i].getBoundingClientRect();
    var mid = horizontal ? r.left + r.width / 2 : r.top + r.height / 2;
    if (pos < mid) return i;
  }
  return others.length;
}

function dragBegin(pos) { _dragLock = 0; _dragLastPos = pos; }
function dragTook(pos) { _dragLock = performance.now(); _dragLastPos = pos; }

var _flip = null;
function snapFlip(container, attr) {
  if (!container) return;
  var map = {};
  container.querySelectorAll('[' + attr + ']').forEach(function (el) {
    map[el.getAttribute(attr)] = el.getBoundingClientRect();
  });
  _flip = { container: container, attr: attr, map: map };
}
function playFlip(container) {
  var f = _flip;
  if (!f || !f.container || !f.container.isConnected) { _flip = null; return; }
  if (container && f.container !== container) return;
  _flip = null;
  f.container.querySelectorAll('[' + f.attr + ']').forEach(function (el) {
    var prev = f.map[el.getAttribute(f.attr)];
    if (!prev) return;
    var now = el.getBoundingClientRect();
    var dx = prev.left - now.left, dy = prev.top - now.top;
    if (!dx && !dy) return;
    el.style.transition = 'none';
    el.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    requestAnimationFrame(function () {
      el.style.transition = 'transform ' + FLIP_MS + 'ms cubic-bezier(.2,.75,.3,1)';
      el.style.transform = 'translate(0,0)';
    });
  });
}

/* The name of a panel or a link with its hotkey set off by slashes, as in
   /g/mail. A name with no hotkey has no slashes. A blank name keeps them,
   because a link with no text has no height and cannot be clicked. */
function mark(x) {
  var n = String(x.name || x.label || ''), k = hotkey(x);
  if (!k) return { pre: n, sl: n.trim() ? '' : '/', k: '', post: '' };
  var i = n.toLowerCase().indexOf(k);
  if (i < 0) return { pre: '', sl: '/', k: k, post: n };
  return { pre: n.slice(0, i), sl: '/', k: n.slice(i, i + 1), post: n.slice(i + 1) };
}

/* Only a public host name reaches the favicon service. The URL is parsed, not
   split, so credentials, port, path, query and fragment never leave with it.
   IP literals, single-label names and special-use or private suffixes get no
   icon. A suffix matches whole labels: foo.example gets none, example.com does. */
var PRIVATE_SUFFIX = /(^|\.)(localhost|local|localdomain|lan|internal|intranet|private|home|corp|test|invalid|example|onion|alt|arpa)$/;
function faviconFor(url) {
  if (!S.linkIcons) return '';
  var host;
  try { host = new URL(safeUrl(url)).hostname.toLowerCase(); }
  catch (e) { return ''; }
  host = host.replace(/\.$/, '');
  if (!host || host.charAt(0) === '[') return '';                 /* IPv6 literal */
  var labels = host.split('.');
  if (labels.length < 2 || labels.indexOf('') >= 0) return '';    /* single label, or an empty one */
  if (/^(\d+|0x[0-9a-f]*)$/.test(labels[labels.length - 1])) return '';   /* IPv4, by the URL parser's own test */
  if (PRIVATE_SUFFIX.test(host)) return '';
  return 'https://www.google.com/s2/favicons?sz=32&domain=' + encodeURIComponent(host);
}

function updateCat(patch) {
  set({ cats: S.cats.map(function (c) {
    return c.id === S.editCatId ? Object.assign({}, c, patch) : c;
  }) });
}
function editCat() {
  return S.cats.filter(function (c) { return c.id === S.editCatId; })[0]
      || S.cats[0] || { links: [], name: '', key: '' };
}

/* ------------------------------------------------------------------ *
 * static shell
 * ------------------------------------------------------------------ */
function buildShell() {
  D.root = document.getElementById('root');

  D.vig = h('div', { c: 'vig' });
  D.grid = h('div', { c: 'grid' });

  D.quoteT = h('div', { c: 'quote-t' });
  D.quoteA = h('div', { c: 'quote-a' });
  D.quote = h('div', { c: 'quote', btn: 1, al: 'Next quote', on: { click: function () {
    set({ quoteIdx: (S.quoteIdx + 1) % QUOTES.length });
  } } }, [D.quoteT, D.quoteA]);

  /* While the line reads NO CONSENT it asks for consent like the tray readout.
     paint() sets the role, because every change to WX_LABEL reaches this line
     through paint(). */
  D.wxCity = h('div', { c: 'wx-city', on: {
    click: function () { if (wxAsks()) pickGeo(S.geoMode, D.wxCity); },
    keydown: function (ev) {
      if (!wxAsks() || typing()) return;
      /* a held key repeats keydown; it asks once */
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); if (!ev.repeat) pickGeo(S.geoMode, D.wxCity); }
    }
  } });
  D.wxTemp = h('span', { c: 'wx-temp' });
  D.wxCond = h('span', { c: 'wx-cond' });
  D.wxHilo = h('div', { c: 'wx-hilo' });
  D.wx = h('div', { c: 'wx' }, [
    D.wxCity,
    h('div', { c: 'wx-row' }, [D.wxTemp, D.wxCond]),
    D.wxHilo
  ]);

  D.cmdP    = h('span', { c: 'cmd-p', t: '>' });
  D.cmdLine = h('span', { c: 'cmd-line' });
  D.cmdCur  = h('span', { c: 'cmd-cur' });
  D.cmdEng  = h('span', { c: 'cmd-eng' });
  D.cmdSlot = h('div', { c: 'cmd-slot' }, [D.cmdLine, D.cmdCur]);
  D.cmd = h('div', { c: 'cmd' }, [D.cmdP, D.cmdSlot, D.cmdEng]);

  D.cDate = h('div', { c: 'vt c-date' });
  D.cWk   = h('div', { c: 'vt c-wk' });
  D.cTime = h('div', { c: 'vt c-time' });
  var clock = h('div', { c: 'box clock' }, [D.cDate, D.cWk, D.cTime]);

  D.img = h('img', { c: 'img-el', a: { alt: '' } });
  D.imgHint = h('div', { c: 'img-hint' }, [
    h('b', { t: 'DROP IMAGES OR GIFS' }),
    h('i', { t: '画像をドロップ' })
  ]);
  D.imgMeta = h('div', { c: 'img-meta' });
  var vp = h('div', { c: 'img-vp', on: { mousedown: startPan } }, [D.img, D.imgHint]);
  D.imgBox = h('div', { c: 'box imgbox' }, [
    vp, D.imgMeta, h('div', { c: 'mk mk-tl' }), h('div', { c: 'mk mk-br' })
  ]);

  D.greetT = h('div', { c: 'vt greet-t' });
  var greet = h('div', { c: 'box greet' }, D.greetT);

  D.panels = h('div', { c: 'panels' });

  D.rail = h('div', { c: 'rail' }, [clock, D.imgBox, greet, D.panels]);
  D.rail.addEventListener('scroll', railFades, { passive: true });

  D.cfgBtn = h('div', { c: 'cfg-btn', btn: 1, al: 'Config', on: { click: function () {
    setState({ trayOpen: !S.trayOpen });
  } } }, [
    h('span', { c: 'cfg-dot' }),
    h('span', { c: 'cfg-lbl', t: '設定 CONFIG' })
  ]);

  D.trayHost = h('div');
  /* Delegated on the stable host, not the rebuilt inputs: composition events
     bubble here and survive every tray rebuild. */
  D.trayHost.addEventListener('compositionstart', function () { _composing = true; });
  D.trayHost.addEventListener('compositionend', function () { _composing = false; renderTray(); });
  /* Field edits skip the tray rebuild for speed; reconcile the derived readouts
     once focus leaves a field. Deferred so focus settles first — if it moved to
     another field, renderTray's snapFocus/restoreFocus carry it over. A dropdown
     may be opening its list, which a rebuild would close, so it only gets a
     current list, and the rebuild waits until focus leaves it. Chromium also sends
     this event for a field that a rebuild removes. D.tray is null then. */
  D.trayHost.addEventListener('focusout', function (e) {
    if (!D.tray || !isField(e.target)) return;
    var to = e.relatedTarget;
    if (to && to.tagName === 'SELECT') { fillList(to); return; }
    setTimeout(function () { if (S.trayOpen && !_composing) renderTray(); }, 0);
  });
  D.root.addEventListener('mousedown', function (e) {
    _pressed = e.button === 0 && e.target.tagName !== 'SELECT';
  });
  /* A drag or a menu can take the place of the mouseup, so a mouse that moves
     with no button down ends the press as well. */
  ['mouseup', 'dragstart', 'contextmenu', 'mousemove'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (type === 'mousemove' && e.buttons) return;
      _pressed = false;
      if (_due) setTimeout(function () { if (_due) renderTray(); }, 0);   /* the click comes first */
    }, true);
  });

  D.root.appendChild(frag([D.rail, D.quote, D.wx, D.cmd, D.cfgBtn, D.trayHost, D.vig, D.grid]));

  D.fileIn = h('input', { a: { type: 'file', accept: 'image/*', multiple: true }, s: 'display:none', on: {
    change: function (e) { ingest(e.target.files); e.target.value = ''; }
  } });
  document.body.appendChild(D.fileIn);

  D.cfgFileIn = h('input', { a: { type: 'file', accept: 'application/json,.json' }, s: 'display:none', on: {
    change: function (e) { cfgImportFile(e.target.files && e.target.files[0]); e.target.value = ''; }
  } });
  document.body.appendChild(D.cfgFileIn);

  /* No wheel handling here on purpose: the browser already scrolls the rail
     from a trackpad's horizontal swipe and from shift+wheel. Intercepting
     either only gets in the way. */

  D.imgBox.addEventListener('dragover',  function (e) { e.preventDefault(); D.imgBox.style.borderColor = 'var(--accent)'; });
  D.imgBox.addEventListener('dragleave', function ()  { D.imgBox.style.borderColor = ''; });
  D.imgBox.addEventListener('drop',      function (e) {
    e.preventDefault(); D.imgBox.style.borderColor = '';
    ingest(e.dataTransfer && e.dataTransfer.files);
  });
}

function startPan(e) {
  var im = curImg(); if (!im) return;
  e.preventDefault();
  var x0 = e.clientX, y0 = e.clientY, ix = im.x || 0, iy = im.y || 0;
  var move = function (ev) {
    applyImage(Object.assign({}, im, { x: ix + (ev.clientX - x0), y: iy + (ev.clientY - y0) }));
  };
  var up = function (ev) {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    patchImg({ x: ix + (ev.clientX - x0), y: iy + (ev.clientY - y0) });
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

/* ------------------------------------------------------------------ *
 * paint — text-only pass, safe to run every tick
 * ------------------------------------------------------------------ */
var _lastGreet = null;

function paint() {
  var d = new Date(S.now);
  var p = function (n) { return String(n).padStart(2, '0'); };
  var hh = d.getHours(), suffix = '';
  if (!S.clock24) { suffix = hh >= 12 ? 'PM' : 'AM'; hh = hh % 12 || 12; }

  D.cDate.textContent = d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate());
  D.cWk.textContent   = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getDay()];
  D.cTime.textContent = p(hh) + ':' + p(d.getMinutes()) + (suffix ? ' ' + suffix : '');

  var q = QUOTES[S.quoteIdx % QUOTES.length] || { text: '', author: '' };
  D.quoteT.textContent = q.text || '';
  D.quoteA.textContent = q.author ? '— ' + q.author : '';
  D.quoteA.style.display = q.author ? '' : 'none';

  var wx = S.geoMode === 'manual' && _wxFor !== wxKey() ? NO_WX : WX;
  var conv = function (v) { return S.unit === 'C' || wx === NO_WX ? v : Math.round(v * 9 / 5 + 32); };
  D.wxCity.textContent = ((S.geoMode === 'manual' ? S.city : (WX_LABEL || S.city)) || '—') + ' · 天気';
  var ask = wxAsks();
  if (ask !== D.wxCity.hasAttribute('role')) {   /* attributes change only when the state does */
    if (ask) { D.wxCity.setAttribute('role', 'button'); D.wxCity.setAttribute('tabindex', '0'); }
    else { D.wxCity.removeAttribute('role'); D.wxCity.removeAttribute('tabindex'); }
    D.wxCity.style.cursor = ask ? 'pointer' : '';
  }
  D.wxTemp.textContent = conv(wx.c) + '°';
  D.wxCond.textContent = wx.cond + ' ' + wx.kana;
  D.wxHilo.textContent = 'H ' + conv(wx.hi) + '° / L ' + conv(wx.lo) + '°';

  var g = effGreeting();
  D.greetT.textContent = g;
  if (g !== _lastGreet) { _lastGreet = g; applySizing(); }

  D.cmdLine.textContent = S.line;
  D.cmdEng.textContent = typing() ? parseQuery(queryText()).eng.name : '';
  /* keep the cursor in view once the line runs past the slot */
  D.cmdSlot.scrollLeft = D.cmdSlot.scrollWidth;

  D.imgMeta.textContent = _storeWarn || (S.imgs.length
    ? p(S.imgIdx + 1) + '/' + p(S.imgs.length) + ' · ' +
      ((SCHED.filter(function (o) { return o.id === S.imgSched; })[0] || {}).label || '')
    : 'NO IMAGE');
}

/* ------------------------------------------------------------------ *
 * category strip
 * ------------------------------------------------------------------ */
var _shownOpen;
function revealOpen() {
  if (S.openId === _shownOpen) return;
  _shownOpen = S.openId;
  if (!S.openId || !D.rail || !D.panels) return;
  var n = D.panels.querySelector('[data-cid="' + S.openId + '"]');
  if (!n) return;
  var r = n.getBoundingClientRect(), rail = D.rail.getBoundingClientRect();
  var pad = 68, at = D.rail.scrollLeft, target = at;   /* clears the edge fade */
  if (r.right > rail.right - pad) target = at + (r.right - (rail.right - pad));
  else if (r.left < rail.left + pad) target = at - ((rail.left + pad) - r.left);
  if (target === at) return;
  D.rail.scrollLeft = target;   /* plain write: smooth scrollTo is unreliable here */
  railFades();
}

function renderPanels() {
  /* while a drag is live, move the existing nodes instead of rebuilding —
     destroying the dragged element would abort the drag operation */
  if (_dragC != null && D.panels.children.length === S.cats.length) { reflowPanels(); return; }
  if (S.openId !== _shownOpen) _heldUrls.clear();
  var focus = snapFocus(D.panels);
  clear(D.panels);
  D.panels.appendChild(frag(S.cats.map(buildCat)));
  restoreFocus(D.panels, focus);
  playFlip(D.panels);
  if (D.root) applyRailPad(D.root);
  revealOpen();
  railFades();
}

function reflowPanels() {
  var byId = {};
  Array.prototype.forEach.call(D.panels.children, function (n) { byId[n.getAttribute('data-cid')] = n; });
  S.cats.forEach(function (c) {
    var n = byId[c.id];
    if (!n) return;
    n.style.opacity = S.dragCid === c.id ? '.34' : '1';
    D.panels.appendChild(n);
  });
  playFlip(D.panels);
}

/* The rail hides its scrollbar, so overflow needs its own signal: a gradient
   at whichever edge still has content behind it. */
function railFades() {
  if (!D.rail || !D.root) return;
  var max = D.rail.scrollWidth - D.rail.clientWidth;
  var at = D.rail.scrollLeft;
  D.root.style.setProperty('--fadeL', at > 4 ? '64px' : '0px');
  D.root.style.setProperty('--fadeR', at < max - 4 ? '64px' : '0px');
}

function catIndex(node) { return Array.prototype.indexOf.call(D.panels.children, node); }

function buildCat(c) {
  var m = mark(c);
  var isOpen = S.openId === c.id;

  var tabT = isOpen
    ? h('div', { c: 'vt tab-t', t: m.pre + m.sl + m.k + m.sl + m.post })
    : h('div', { c: 'vt tab-t' }, [
        m.pre, h('span', { c: 'sl', t: m.sl }), h('span', { c: 'hk', t: m.k }),
        h('span', { c: 'sl', t: m.sl }), m.post
      ]);

  var tab = h('div', { c: 'box tab' + (isOpen ? ' on' : ''), btn: 1, al: c.name, a: { 'data-k': c.id, 'aria-expanded': String(isOpen) }, on: { click: function () {
    setState({ openId: S.openId === c.id ? null : c.id, line: '' });
  } } }, tabT);

  var kids = [tab];
  if (isOpen) {
    kids.push(h('div', { c: 'pane' }, c.links.map(function (l, i) {
      var lm = mark(l);
      /* the row open in the tray holds a half-typed URL; its icon waits for the close */
      var icon = (c.id === S.editCatId && i === S.editLinkIdx) || _heldUrls.has(l.url) ? '' : faviconFor(l.url);
      return h('a', { c: 'lnk', a: { href: safeUrl(l.url), rel: 'noreferrer', 'data-k': c.id + '/' + i } }, [
        icon ? h('img', { a: { src: icon, alt: '' } }) : null,
        h('span', {}, [
          lm.pre, h('span', { c: 'sl', t: lm.sl }), h('span', { c: 'hk', t: lm.k }),
          h('span', { c: 'sl', t: lm.sl }), lm.post
        ])
      ]);
    })));
  }

  var node = h('div', {
    c: 'cat',
    s: 'opacity:' + (S.dragCid === c.id ? '.34' : '1'),
    a: { 'data-cid': c.id, draggable: 'true' },
    on: {
      dragstart: function (e) {
        _dragC = catIndex(node);
        _dragNode = node;
        dragBegin(e.clientX);
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', c.id); } catch (err) {}
        setState({ dragCid: c.id });
      },
      dragenter: over, dragover: over,
      dragend: end, drop: end
    }
  }, kids);
  return node;

  function over(e) {
    e.preventDefault();
    if (!_dragNode || _dragC == null || !dragSettled(e.clientX)) return;
    var from = catIndex(_dragNode);
    var to = dragTarget(D.panels, e.clientX, true, _dragNode);
    if (from < 0 || to === from) return;
    dragTook(e.clientX);
    snapFlip(D.panels, 'data-cid');
    _dragC = to;
    set({ cats: reorder(S.cats, from, to) });
  }
  function end(e) {
    e.preventDefault();
    _dragC = null; _dragNode = null; _dragLastPos = null;
    setState({ dragCid: null });
  }
}
var _dragC = null, _dragL = null;

/* ------------------------------------------------------------------ *
 * config tray
 * ------------------------------------------------------------------ */
/* Focus finds a control again after a rebuild by its data-k. A button whose
   label changes needs opt.k for that. */
function btn(label, fn, opt) {
  opt = opt || {};
  return h('div', {
    c: 'btn' + (opt.f ? ' f' : '') + (opt.warn ? ' warn' : ''),
    t: label, s: opt.s || null, btn: 1, al: opt.al || null, a: { 'data-k': opt.k || opt.al || label }, on: { click: fn }
  });
}
function stp(label, fn, al) {
  return h('div', { c: 'stp', t: label, btn: 1, al: al, a: { 'data-k': al }, on: { click: fn } });
}
/* One of the options that a setting has */
function choice(key, on, label, fn) {
  return h('div', { c: 'opt' + (on ? ' on' : ''), t: label, btn: 1, a: { 'data-k': key, 'aria-pressed': String(on) }, on: { click: fn } });
}
function field(key, value, fn, opt) {
  opt = opt || {};
  var on = { input: fn };
  if (opt.on) Object.keys(opt.on).forEach(function (k) { on[k] = opt.on[k]; });
  var e = h('input', {
    c: 'in' + (opt.c ? ' ' + opt.c : ''), s: opt.s || null,
    a: { 'data-k': key, maxlength: opt.max || null, placeholder: opt.ph || null, 'aria-label': opt.al || null },
    on: on
  });
  e.value = value == null ? '' : value;
  return e;
}
function head(t) { return h('div', { c: 'sh', t: t }); }

/* One colour control: three presets for the current mode, then a hex field.
   Typing a valid six-digit hex selects the custom slot (index 3) and sets it
   for whichever mode is on screen, so what you see is what you edit. */
function colorControl(kind) {
  var isAccent = kind === 'accent';
  var presets = isAccent ? ACCENTS : GROUNDS;
  var slot = isAccent ? 'a' : 'b';
  var customKey = isAccent ? 'ac' : 'gc';
  var mode = modeKey();
  var active = isAccent ? accentPair() : groundPair();
  var cur = active[mode];

  function pick(patch) { set({ theme: Object.assign({}, S.theme, patch) }, true); }

  var swatches = presets.map(function (pr, i) {
    var on = S.theme[slot] === i;
    return h('div', {
      c: 'sw' + (on ? ' on' : ''), s: 'background:' + pr[mode],
      btn: 1, al: (isAccent ? 'Accent ' : 'Ground ') + pr[mode], a: { 'data-k': kind + '-' + i, 'aria-pressed': String(on) },
      on: { click: function () { var o = {}; o[slot] = i; pick(o); } }
    });
  });

  var input = h('input', {
    c: 'hex',
    a: { 'data-k': 'hex-' + kind, maxlength: '6', spellcheck: 'false',
         'aria-label': (isAccent ? 'Accent' : 'Ground') + ' hex value' },
    on: { input: function (e) {
      var raw = e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).toLowerCase();
      e.target.value = raw;
      e.target.classList.toggle('bad', raw.length === 6 ? false : raw.length > 0);
      if (raw.length !== 6) return;
      var next = Object.assign({}, active);
      next[mode] = '#' + raw;
      var o = {}; o[customKey] = next; o[slot] = 3;
      pick(o);
    } }
  });
  input.value = String(cur || '').replace('#', '');

  return [
    h('div', { c: 'row sw-row' }, [
      h('span', { c: 'lab', t: isAccent ? 'ACCENT' : 'GROUND' }),
      h('div', { s: 'display:flex;gap:7px' }, swatches)
    ]),
    h('div', { c: 'hexrow' }, [
      h('span', { c: 'hash', t: '#' }),
      input,
      h('div', { c: 'prev', s: 'background:' + cur })
    ])
  ];
}
function sec(cls, kids) { return h('div', { c: 'sec' + (cls ? ' ' + cls : '') }, kids); }
function note(t) { return h('div', { c: 'note', t: t }); }

function snapFocus(host) {
  var a = document.activeElement;
  if (!a || !host || !host.contains(a)) return null;
  var k = a.getAttribute('data-k');
  if (!k) return null;
  var o = { k: k };
  try { o.s = a.selectionStart; o.e = a.selectionEnd; o.ring = a.matches(':focus-visible'); } catch (err) {}
  return o;
}
function restoreFocus(host, f) {
  if (!f) return;
  /* a link in a pane that has closed leaves the focus to its tab */
  var el = focusOn(host, f.k, f.ring) || focusOn(host, f.k.split('/')[0], f.ring);
  if (el && f.s != null) { try { el.setSelectionRange(f.s, f.e); } catch (err) {} }
}
/* No scrolling, because a forecast can rebuild the tray after the reader has
   scrolled the control out of view. ring says whether the focus outline shows.
   Without it the browser decides, and after a hotkey it would show one on a
   control that the mouse had pressed. */
function focusOn(host, k, ring) {
  var el = host && host.querySelector('[data-k="' + k + '"]');
  if (el) el.focus({ preventScroll: true, focusVisible: ring });
  return el;
}

function linkKey(l) { return (l.label || '') + '|' + (l.key || '') + '|' + (l.url || ''); }
function linkIndex(node) {
  return D.linksBox ? Array.prototype.indexOf.call(D.linksBox.children, node) : -1;
}

function reflowLinks() {
  var byId = {};
  Array.prototype.forEach.call(D.linksBox.children, function (n) { byId[n.getAttribute('data-lid')] = n; });
  (editCat().links || []).forEach(function (l) {
    var key = linkKey(l), n = byId[key];
    if (!n) return;
    n.style.opacity = S.dragLid === key ? '.34' : '1';
    D.linksBox.appendChild(n);
  });
  playFlip(D.linksBox);
}

/* The stored URL is left exactly as typed while a row is open, so the field
   does not fight the cursor. safeUrl() lands when the row closes. */
function normalizedLinks(i) {
  var links = editCat().links || [];
  if (i == null || !links[i]) return null;
  var l = links[i];
  var fix = { url: safeUrl(l.url) };
  if (!l.key && hotkey(l)) fix.key = hotkey(l);
  if (fix.url === l.url && fix.key === undefined) return null;
  return links.map(function (x, j) { return j === i ? Object.assign({}, x, fix) : x; });
}
function setLinkEdit(next) {
  var fixed = normalizedLinks(S.editLinkIdx);
  S.editLinkIdx = next;
  if (fixed) updateCat({ links: fixed }); else set({});
}
function openLinkEdit(i) { setLinkEdit(S.editLinkIdx === i ? null : i); }
function closeLinkEdit() { setLinkEdit(null); }

function patchLink(i, o) {
  editCatField({ links: (editCat().links || []).map(function (x, j) {
    return j === i ? Object.assign({}, x, o) : x;
  }) });
  /* a drag of another row finds this one by its data-lid */
  D.linksBox.children[i].setAttribute('data-lid', linkKey(editCat().links[i]));
}
/* The key field carries the live duplicate warning, so it takes the full render
   path — a single-character field, so the rebuild is imperceptible. Label and
   URL edits (multi-character, IME-capable, no derived readout) keep the
   no-rebuild fieldEdit path through patchLink. */
function patchLinkKey(i, key) {
  updateCat({ links: (editCat().links || []).map(function (x, j) {
    return j === i ? Object.assign({}, x, { key: key }) : x;
  }) });
}

/* The open row is not draggable, so the pointer belongs to its fields. The
   other rows still are. */
function buildLinkEdit(l, i, dupe) {
  var commit = { keydown: function (e) {
    if (e.key === 'Enter') { e.preventDefault(); closeLinkEdit(); focusOn(D.tray, 'link-' + i); }
  } };
  var keyIn = field('el-k', l.key, function (e) {
    patchLinkKey(i, e.target.value.slice(0, 1).toLowerCase());
  }, { c: 'tiny' + (dupe[hotkey(l)] ? ' bad' : ''), max: '1', al: 'Link hotkey',
       s: 'width:34px;flex:none;color:var(--accent);text-align:center;padding:8px 4px', on: commit });
  var labIn = field('el-l', l.label, function (e) {
    patchLink(i, { label: e.target.value });
  }, { c: 'tiny', ph: 'label', on: commit });
  var urlIn = field('el-u', l.url === '#' ? '' : l.url, function (e) {
    patchLink(i, { url: liveUrl(e.target.value) });
  }, { c: 'tiny', ph: 'url', on: commit });

  return h('div', { c: 'lrow edit', a: { 'data-lid': linkKey(l) } }, [
    h('div', { c: 'erow' }, [
      keyIn, labIn,
      h('div', { c: 'stp', t: '✓', btn: 1, al: 'Done editing', a: { 'data-k': 'link-' + i }, on: { click: closeLinkEdit } })
    ]),
    h('div', { c: 'erow' }, [urlIn])
  ]);
}

function buildLinkRow(l, i, dupe) {
  if (S.editLinkIdx === i) return buildLinkEdit(l, i, dupe);

  var lid = linkKey(l);
  var node = h('div', {
    c: 'lrow', s: 'opacity:' + (S.dragLid === lid ? '.34' : '1'),
    a: { 'data-lid': lid, draggable: 'true' },
    on: {
      dragstart: function (e) {
        _dragL = linkIndex(node);
        _dragNode = node;
        dragBegin(e.clientY);
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', lid); } catch (err) {}
        setState({ dragLid: lid });
      },
      dragenter: over, dragover: over,
      dragend: end, drop: end
    }
  }, [
    h('span', { c: 'grip', t: '⣿' }),
    /* one focusable target for the whole middle: a drag suppresses the click,
       so grabbing the row to reorder never opens the editor */
    h('div', { c: 'lmid', btn: 1, al: 'Edit ' + (l.label || 'link'), a: { 'data-k': 'link-' + i }, on: { click: function () {
      openLinkEdit(linkIndex(node));
    } } }, [
      h('span', { c: 'k' + (dupe[hotkey(l)] ? ' dup' : ''), t: hotkey(l) }),
      h('span', { c: 'nm', t: l.label }),
      h('span', { c: 'hs', t: String(l.url).replace(/^https?:\/\//, '').split('/')[0] })
    ]),
    h('span', { c: 'rm', t: '×', btn: 1, al: 'Remove ' + (l.label || 'link'), a: { 'data-k': 'rm-' + i }, on: { click: function (e) {
      e.stopPropagation();
      var i = linkIndex(node), cur = editCat().links || [];
      S.editLinkIdx = null;
      updateCat({ links: cur.filter(function (_, j) { return j !== i; }) });
      /* the row that takes this one's place, the last one, or none */
      focusOn(D.tray, 'link-' + i) || focusOn(D.tray, 'link-' + (i - 1)) || focusOn(D.tray, 'ADD');
    } } })
  ]);
  return node;

  function over(e) {
    e.preventDefault();
    if (!_dragNode || _dragL == null || !dragSettled(e.clientY)) return;
    var from = linkIndex(_dragNode);
    var to = dragTarget(D.linksBox, e.clientY, false, _dragNode);
    if (from < 0 || to === from) return;
    dragTook(e.clientY);
    snapFlip(D.linksBox, 'data-lid');
    _dragL = to;
    var ei = S.editLinkIdx;
    if (ei != null) {
      if (from < ei && to >= ei) S.editLinkIdx = ei - 1;
      else if (from > ei && to <= ei) S.editLinkIdx = ei + 1;
    }
    updateCat({ links: reorder(editCat().links || [], from, to) });
  }
  function end(e) {
    e.preventDefault();
    _dragL = null; _dragNode = null; _dragLastPos = null;
    setState({ dragLid: null });
  }
}

/* True between compositionstart and compositionend on a tray field. An IME
   builds a word across several keystrokes bound to one <input> node; tearing
   that node down mid-compose drops the pre-edit, so the rebuild waits. */
var _composing = false;

/* True while the mouse button is down. A click comes only if what was pressed
   is still there at the release, so a rebuild of the tray waits until then, and
   so does another tab's change. _due is true while a rebuild waits. */
var _pressed = false, _due = false;

/* Lists the panels or the engines in their dropdown */
function fillList(sel) {
  var panels = sel.getAttribute('data-k') === 'catsel';
  var list = panels ? S.cats : engineList(), on = panels ? S.editCatId : S.engine;
  clear(sel);
  list.forEach(function (o) { sel.appendChild(h('option', { t: o.name, a: { value: o.id } })); });
  sel.value = ids(list).indexOf(on) < 0 ? list[0].id : on;
}

function renderTray() {
  if (S.trayOpen && _dragL != null && D.tray && D.linksBox) { reflowLinks(); return; }
  /* Hold the rebuild while an IME composition is live in the tray. paint() and
     renderPanels() still run each keystroke, so the greeting preview stays
     current; compositionend fires one rebuild to reconcile. */
  if (_composing && S.trayOpen && D.tray) return;
  if (_pressed && S.trayOpen && D.tray) { _due = true; return; }
  _due = false;
  var focus = snapFocus(D.tray);
  var scrolled = D.tray ? D.tray.scrollTop : 0;
  D.tray = null;   /* before the clear, which can send a focusout */
  D.linksBox = null;
  clear(D.trayHost);
  D.cfgBtn.setAttribute('aria-expanded', String(S.trayOpen));
  if (!S.trayOpen) { _composing = false; return; }

  var ec = editCat();
  var sizing = computeSizing();

  /* 01 COLOR */
  var s01 = sec('wide', [head('01 COLOR · 色')]
    .concat(colorControl('accent'))
    .concat(colorControl('ground')));

  /* 02 DISPLAY */
  var s02 = sec(null, [
    head('02 DISPLAY · 表示'),
    h('div', { c: 'row' }, [
      btn(S.themeMode === 'auto' ? 'SYSTEM' : (S.themeMode === 'light' ? 'LIGHT' : 'DARK'), function () {
        set({ themeMode: S.themeMode === 'auto' ? 'dark' : (S.themeMode === 'dark' ? 'light' : 'auto') }, true);
      }, { k: 'themeMode', f: 1 }),
      btn(S.theme.grid ? 'GRID ON' : 'GRID OFF', function () {
        set({ theme: Object.assign({}, S.theme, { grid: !S.theme.grid }) }, true);
      }, { k: 'grid', f: 1 }),
      btn(S.clock24 ? '24H' : '12H', function () { set({ clock24: !S.clock24 }); }, { k: 'clock24', f: 1 })
    ]),
    h('div', { c: 'row' }, [
      btn(S.fitMode === 'fit' ? 'TEXT FITS BOX' : 'BOX GROWS TO TEXT', function () {
        set({ fitMode: S.fitMode === 'fit' ? 'grow' : 'fit' });
      }, { k: 'fitMode', f: 1 }),
      btn(S.align === 'top' ? 'PANELS TOP' : 'PANELS MID', function () {
        set({ align: S.align === 'top' ? 'center' : 'top' });
      }, { k: 'align', s: 'width:112px;flex:none' })
    ]),
    h('div', { c: 'row mid' }, [
      h('span', { c: 'lab', t: 'TEXT' }),
      stp('−', function () { set({ textScale: Math.max(0.6, Math.round((S.textScale - 0.1) * 10) / 10) }); }, 'Smaller text'),
      h('span', { c: 'val', t: Math.round(S.textScale * 100) + '%' }),
      stp('＋', function () { set({ textScale: Math.min(1.6, Math.round((S.textScale + 0.1) * 10) / 10) }); }, 'Larger text')
    ]),
    h('div', { c: 'row mid' }, [
      h('span', { c: 'lab', t: 'HEIGHT' }),
      stp('−', function () { set({ boxH: Math.max(200, S.boxH - 20) }); }, 'Shorter boxes'),
      h('span', { c: 'val', t: sizing.H + 'PX' + (sizing.capped ? ' · CAPPED' : (S.fitMode === 'fit' ? '' : ' · AUTO')) }),
      stp('＋', function () { set({ boxH: Math.min(760, S.boxH + 20) }); }, 'Taller boxes')
    ]),
    h('div', { c: 'row' }, [
      btn(S.linkIcons ? 'FAVICONS ON' : 'FAVICONS OFF', function () {
        set({ linkIcons: !S.linkIcons });
      }, { k: 'linkIcons', f: 1 })
    ])
  ]);

  /* 03 GREETING */
  var greetBody;
  if (S.greetMode === 'time') {
    var kana = { morning: '朝', afternoon: '昼', evening: '夕', night: '夜' };
    greetBody = h('div', { s: 'display:flex;flex-direction:column;gap:7px' },
      ['morning', 'afternoon', 'evening', 'night'].map(function (k) {
        var active = effGreeting() === S.greets[k];
        var col = active ? 'var(--accent)' : 'var(--dim)';
        var name = k.charAt(0).toUpperCase() + k.slice(1);
        var hourIn = h('input', {
          c: 'hour', s: 'color:' + col,
          a: { 'data-k': 'hr-' + k, maxlength: '2', 'aria-label': name + ' start hour' },
          on: { input: function (e) {
            var v = Math.max(0, Math.min(23, parseInt(e.target.value, 10) || 0));
            fieldEdit({ bands: Object.assign({}, S.bands, defineOne(k, v)) });
          } }
        });
        hourIn.value = String(S.bands[k]);
        return h('div', { s: 'display:flex;align-items:center;gap:8px' }, [
          hourIn,
          h('span', { c: 'band', s: 'color:' + col, t: kana[k] }),
          field('gr-' + k, S.greets[k], function (e) {
            fieldEdit({ greets: Object.assign({}, S.greets, defineOne(k, e.target.value)) });
          }, { al: name + ' greeting' })
        ]);
      })
    );
  } else {
    greetBody = field('greeting', S.greeting, function (e) { fieldEdit({ greeting: e.target.value }); },
      { al: 'Greeting', s: 'flex:none;width:100%;box-sizing:border-box' });
  }
  var s03 = sec(null, [
    head('03 GREETING · 挨拶'),
    btn(S.greetMode === 'time' ? 'BY TIME OF DAY' : 'ONE GREETING', function () {
      set({ greetMode: S.greetMode === 'time' ? 'static' : 'time' });
    }, { k: 'greetMode' }),
    greetBody
  ]);

  /* 04 WEATHER */
  var unitBtn = btn('°' + S.unit, function () { set({ unit: S.unit === 'C' ? 'F' : 'C' }); },
    { k: 'unit', s: 'width:64px;flex:none;letter-spacing:1px' });
  var s04 = sec(null, [
    head('04 WEATHER · 天気'),
    h('div', { c: 'row' }, GEOMODES.map(function (o) {
      return choice('geo-' + o.id, S.geoMode === o.id, o.label, function () { pickGeo(o.id); });
    })),
    S.geoMode === 'manual'
      ? h('div', { c: 'row' }, [
          field('city', S.city, function (e) {
            fieldEdit({ city: e.target.value.toUpperCase() });
            clearTimeout(_wxDebounce);
            _wxDebounce = setTimeout(function () { fetchWeather(); }, 700);
          }, { al: 'City' }),
          unitBtn
        ])
      : h('div', { c: 'row' }, [
          /* Only Firefox reports NO CONSENT. There the readout asks again. */
          WX_LABEL === 'NO CONSENT'
            ? h('div', { c: 'in', s: 'color:var(--dim);cursor:pointer', t: WX_LABEL, btn: 1, a: { 'data-k': 'geo-ask' },
                on: { click: function (ev) { pickGeo(S.geoMode, ev.currentTarget); } } })
            : h('div', { c: 'in', s: 'color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis',
                t: WX_LABEL || 'LOCATING…' }),
          unitBtn
        ])
  ]);

  /* 05 QUOTE */
  D.pull = btn(_pullMsg, pullQuotes, { k: 'quotePull', s: 'width:64px;flex:none;letter-spacing:1px' });
  var qCustom = h('textarea', { c: 'ta', s: 'height:74px', a: { 'data-k': 'qcustom', spellcheck: 'false',
    placeholder: 'Author, the quote text' }, on: {
    input: function (e) { S.quoteCustom = e.target.value; applyQuotes(); paint(); persist(); }
  } });
  qCustom.value = S.quoteCustom;

  var s05 = sec(null, [
    head('05 QUOTE · 引用'),
    h('div', { c: 'row' }, QSOURCES.map(function (o) {
      return choice('quoteSource-' + o.id, S.quoteSource === o.id, o.label, function () {
        S.quoteAt = Date.now();
        S.quoteSource = o.id; S.quoteIdx = 0;
        applyQuotes();
        set({ quoteSource: o.id, quoteIdx: 0 });
      });
    })),
    S.quoteSource === 'custom' ? qCustom : null,
    S.quoteSource === 'url' ? h('div', { c: 'row' }, [
      field('gist', S.gistUrl, function (e) { fieldEdit({ gistUrl: e.target.value }); },
        { c: 'tiny', ph: 'raw gist URL', s: 'font-size:11px;padding:9px 10px' }),
      D.pull
    ]) : null,
    h('div', { c: 'row mid' }, [
      h('span', { c: 'lab', t: 'ROTATE' }),
      h('div', { s: 'flex:1;display:flex;gap:5px' }, SCHED.map(function (o) {
        return choice('quoteSched-' + o.id, S.quoteSched === o.id, o.label, function () {
          set({ quoteSched: o.id, quoteAt: Date.now() });
        });
      }))
    ])
  ]);

  /* 06 PANELS */
  var catSel = h('select', { c: 'sel', a: { 'data-k': 'catsel', 'aria-label': 'Panel' }, on: {
    change: function (e) {
      var fixed = normalizedLinks(S.editLinkIdx);
      S.editLinkIdx = null;
      if (fixed) updateCat({ links: fixed });
      setState({ editCatId: e.target.value });
    }
  } });
  fillList(catSel);

  var linkDupe = dupeKeys(ec.links);
  D.linksBox = h('div', { s: 'display:flex;flex-direction:column;gap:3px;margin-top:2px' },
    (ec.links || []).map(function (l, i) { return buildLinkRow(l, i, linkDupe); }));

  var s06 = sec(null, [
    head('06 PANELS · パネル'),
    h('div', { c: 'row' }, [
      catSel,
      btn('＋', function () {
        var id = 'cat' + Date.now();
        S.editLinkIdx = null;
        set({ cats: S.cats.concat([{ id: id, name: 'new panel', key: 'n', links: [] }]), editCatId: id });
      }, { al: 'Add panel', s: 'width:44px;flex:none;font-size:11px;letter-spacing:0' }),
      btn('×', function () {
        if (S.cats.length <= 1) return;
        var rest = S.cats.filter(function (c) { return c.id !== S.editCatId; });
        S.editLinkIdx = null;
        set({ cats: rest, editCatId: rest[0].id, openId: null });
      }, { warn: 1, al: 'Delete panel', s: 'width:44px;flex:none;font-size:11px;letter-spacing:0' })
    ]),
    h('div', { c: 'row' }, [
      field('catname', ec.name, function (e) { editCatField({ name: e.target.value }); }, { al: 'Panel name' }),
      field('catkey', ec.key, function (e) { updateCat({ key: e.target.value.slice(0, 1).toLowerCase() }); },
        { c: 'key' + (dupeKeys(S.cats)[hotkey(ec)] ? ' bad' : ''), max: '1', al: 'Panel hotkey' })
    ]),
    D.linksBox,
    h('div', { s: 'display:flex;gap:6px;margin-top:4px' }, [
      field('nl', S.nl, function (e) { S.nl = e.target.value; }, { c: 'tiny', ph: 'label' }),
      field('nk', S.nk, function (e) { S.nk = e.target.value.slice(0, 1).toLowerCase(); e.target.value = S.nk; },
        { c: 'tiny', max: '1', al: 'New link hotkey', s: 'width:34px;flex:none;color:var(--accent);text-align:center;padding:8px 4px' }),
      field('nu', S.nu, function (e) { S.nu = e.target.value; }, { c: 'tiny', ph: 'url' }),
      btn('ADD', function () {
        if (!S.nl.trim()) return;
        var label = S.nl.trim();
        var key = S.nk || hotkey({ label: label });
        var url = safeUrl(S.nu);
        S.nl = ''; S.nk = ''; S.nu = '';
        updateCat({ links: (editCat().links || []).concat([{ label: label, key: key, url: url }]) });
      }, { s: 'width:44px;flex:none;padding:8px;font-size:10px;letter-spacing:0' })
    ])
  ]);

  /* 07 IMAGE */
  var im = curImg();
  var s07 = sec(null, [
    head('07 IMAGE · 画像'),
    h('div', { c: 'row' }, [
      btn('ADD IMAGE', function () { D.fileIn.click(); }, { f: 1 }),
      btn('‹', function () {
        if (!S.imgs.length) return;
        setState({ imgIdx: (S.imgIdx - 1 + S.imgs.length) % S.imgs.length }, function () { applyImage(); persist(); });
      }, { al: 'Previous image', s: 'width:38px;flex:none;font-size:11px;letter-spacing:0' }),
      btn('›', function () {
        if (!S.imgs.length) return;
        setState({ imgIdx: (S.imgIdx + 1) % S.imgs.length }, function () { applyImage(); persist(); });
      }, { al: 'Next image', s: 'width:38px;flex:none;font-size:11px;letter-spacing:0' }),
      btn('×', function () {
        if (!S.imgs.length) return;
        var gone = S.imgs[S.imgIdx];
        idbDel(gone.id); dropUrl(gone.id);
        setImgs(S.imgs.filter(function (_, i) { return i !== S.imgIdx; }), Math.max(0, S.imgIdx - 1));
      }, { warn: 1, al: 'Delete image', s: 'width:38px;flex:none;font-size:11px;letter-spacing:0' })
    ]),
    h('div', { c: 'thumbs' }, S.imgs.map(function (t, i) {
      var on = i === S.imgIdx;
      return h('div', { c: 'th' + (on ? ' on' : ''), btn: 1, al: 'Image ' + (i + 1), a: { 'data-k': 'thumb-' + i, 'aria-pressed': String(on) }, on: { click: function () {
        setState({ imgIdx: i }, function () { applyImage(); persist(); });
      } } }, imgSrc(t) ? h('img', { a: { src: imgSrc(t), alt: '' } }) : null);
    })),
    h('div', { c: 'row mid' }, [
      h('span', { c: 'lab', t: 'CROP' }),
      stp('−', function () { patchImg({ s: Math.max(1, Math.round(((curImg() || {}).s || 1) * 10 - 1) / 10) }); }, 'Zoom out'),
      h('span', { c: 'val', t: im ? Math.round((im.s || 1) * 100) + '%' : '—' }),
      stp('＋', function () { patchImg({ s: Math.min(4, Math.round(((curImg() || {}).s || 1) * 10 + 1) / 10) }); }, 'Zoom in'),
      btn('FIT', function () { patchImg({ s: 1, x: 0, y: 0 }); },
        { s: 'width:52px;flex:none;padding:7px;font-size:9px;letter-spacing:1px' })
    ]),
    h('div', { c: 'row mid' }, [
      h('span', { c: 'lab', t: 'ROTATE' }),
      h('div', { s: 'flex:1;display:flex;gap:5px' }, SCHED.map(function (o) {
        return choice('imgSched-' + o.id, S.imgSched === o.id, o.label, function () {
          set({ imgSched: o.id, imgAt: Date.now() });
        });
      }))
    ])
  ]);

  /* 08 SEARCH */
  var engSel = h('select', { c: 'sel', a: { 'data-k': 'engsel', 'aria-label': 'Default search engine' }, on: {
    change: function (e) { set({ engine: e.target.value }); }
  } });
  fillList(engSel);
  var s08 = sec(null, [
    head('08 SEARCH · 検索'),
    h('div', { c: 'row' }, [
      engSel,
      btn(S.searchEnabled ? 'SEARCH ON' : 'SEARCH OFF', function () { set({ searchEnabled: !S.searchEnabled }); },
        { k: 'searchEnabled', s: 'width:96px;flex:none' })
    ]),
    field('engcustom', S.engineCustom, function (e) { fieldEdit({ engineCustom: e.target.value }); },
      { c: 'tiny', ph: 'https://example.com/search?q=%s' })
  ]);

  /* 09 TAB */
  var s09 = sec(null, [
    head('09 TAB · タブ'),
    h('div', { c: 'row' }, [
      field('tabtitle', S.tabTitle, function (e) { fieldEdit({ tabTitle: e.target.value }, { theme: true }); }, { al: 'Tab title' }),
    ])
  ]);

  /* 10 CONFIG */
  var s10 = sec(null, [
    head('10 CONFIG · 設定'),
    h('div', { c: 'row' }, [
      btn('EXPORT', cfgExport, { f: 1 }),
      btn('IMPORT', function () { if (D.cfgFileIn) D.cfgFileIn.click(); }, { f: 1 })
    ]),
    S.cfgMsg ? note(S.cfgMsg) : null
  ]);

  /* 11 SYNC */
  var tokenField = h('input', {
    c: 'in tiny', a: { 'data-k': 'gtoken', type: 'password', spellcheck: 'false',
                       placeholder: 'github token, gist scope' },
    on: { input: function (e) { S.gistToken = e.target.value; persist(); } }
  });
  tokenField.value = S.gistToken || '';

  var SYNCTABS = [{ id: 'profile', label: 'PROFILE' }, { id: 'gist', label: 'GIST' }];
  var syncBody;
  if (S.syncTab === 'gist') {
    syncBody = [
      h('div', { c: 'row' }, [tokenField]),
      h('div', { c: 'row' }, [
        field('gid', S.gistId, function (e) { fieldEdit({ gistId: e.target.value.trim() }); },
          { c: 'tiny', ph: 'gist id (filled on first push)' })
      ]),
      h('div', { c: 'row' }, [
        btn('PUSH', syncPush, { f: 1 }),
        btn('PULL', syncPull, { f: 1 })
      ]),
      note(_syncMsg || syncStamp())
    ];
  } else {
    var live = psAvailable();
    syncBody = [
      h('div', { c: 'row' }, [
        btn(S.profileSync ? 'PROFILE SYNC ON' : 'PROFILE SYNC OFF', function () {
          if (!live) { psFlash('EXTENSION ONLY'); return; }
          set({ profileSync: !S.profileSync });
          /* What changes while sync is off stays here on purpose, so the newer side
             wins as a whole when it is on again. */
          try { localStorage.removeItem(PS_KEY); } catch (e) {}
          psReconcile();
        }, { k: 'profileSync', f: 1 })
      ]),
      h('div', { c: 'row' }, [
        btn('PUSH', psPush, { f: 1 }),
        btn('PULL', psPull, { f: 1 })
      ]),
      note(_psMsg || psStamp())
    ];
  }

  var s11 = sec(null, [
    head('11 SYNC · 同期'),
    h('div', { c: 'row' }, SYNCTABS.map(function (o) {
      return choice('syncTab-' + o.id, S.syncTab === o.id, o.label, function () { set({ syncTab: o.id }); });
    }))
  ].concat(syncBody));

  var foot = h('div', { c: 'foot' }, [
    h('span', { t: 'ESC TO CLOSE' }),
    h('span', { c: 'reset', t: 'RESET DEFAULTS', btn: 1, a: { 'data-k': 'reset' }, on: { click: function () {
      if (!window.confirm('Reset every panel, link, and setting to defaults?')) return;
      _leaving = true;   /* nothing saves again before the reload */
      try { [LS_KEY, IMG_KEY, WX_KEY, Q_KEY, PS_KEY].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {}
      /* Wait for the blob store to clear, but never let a hung open leave
         the confirmed reset unfinished. */
      var done = false;
      function go() { if (!done) { done = true; location.reload(); } }
      idbClear(go);
      setTimeout(go, 800);
    } } })
  ]);

  D.tray = h('div', { c: 'tray' }, [s01, s02, s03, s04, s05, s06, s07, s08, s09, s10, s11, foot]);
  D.trayHost.appendChild(D.tray);
  D.tray.scrollTop = scrolled;   /* a rebuild must not throw the reader back to the top */
  restoreFocus(D.tray, focus);
  playFlip(D.linksBox);
}

var _wxDebounce;
function defineOne(k, v) { var o = {}; o[k] = v; return o; }

/* ------------------------------------------------------------------ *
 * render + boot
 * ------------------------------------------------------------------ */
function render() { paint(); renderPanels(); renderTray(); }

function boot() {
  buildShell();

  var text = null;
  try { text = localStorage.getItem(LS_KEY); } catch (e) {}
  if (text) {
    Object.assign(S, parseRecord(text));
    settleCats();
  }
  _had = text !== null;
  _seen = text || JSON.stringify(record());
  /* A token that an earlier version stored outside the extension leaves the
     record here and serves this page until it closes. */
  var token;
  try { token = JSON.parse(text).gistToken; } catch (e) {}
  if (!KEEP_TOKEN && token !== undefined) { S.gistToken = String(token || ''); persist(); }
  applyQuotes();
  /* Nothing else persists at boot when there are no images, so a quote
     advance writes itself: otherwise the stamp stays stale and every load
     advances from the same index. */
  var qNow = Date.now(), qDue = quoteDue(qNow);
  var qAdv = QUOTES.length > 1 && (S.quoteSched === 'open' || qDue);
  if (qAdv) S.quoteIdx = (S.quoteIdx + 1) % QUOTES.length;
  if (qDue) S.quoteAt = qNow;
  if (qAdv || qDue) persist();

  _wxFor = wxKey();   /* the built-in values stand in for the place the page opens with */
  render();
  applyTheme();
  loadImages();
  geoState(function (s) { _geoAtBoot = s; });
  fetchWeather();

  window.addEventListener('keydown', handleKey);
  window.addEventListener('paste', handlePaste);

  /* A sleeping tab can miss a storage event, so it also looks when it is back. */
  window.addEventListener('storage', function (e) {
    if (e.key === null || e.key === LS_KEY || e.key === IMG_KEY) catchUp();
  });
  window.addEventListener('pageshow', function () { catchUp(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) catchUp(); });

  psWatch();
  psReconcile();

  try {
    window.matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', function () {
        if (S.themeMode !== 'auto') return;
        applyTheme();
        if (S.trayOpen) renderTray();   /* it shows the colors of the current mode */
      });
  } catch (e) {}

  var resizeRaf = null;
  window.addEventListener('resize', function () {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = null;
      applySizing();                    /* box height is computed in JS, not CSS */
      if (S.trayOpen) renderTray();     /* so the HEIGHT readout stays honest */
    });
  });

  setInterval(function () {
    S.now = Date.now();
    paint();
    tickRotation();
    tickQuoteRotation();
  }, 1000);

  setInterval(function () { fetchWeather(true, true); }, 1800000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

})();

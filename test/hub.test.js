'use strict';
// Plain-Node tests for BMW HUBS' cards that do not need a car: RSS, the offline caches, the clock and
// the extra cover sources.
//   node test/hub.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP = path.join(__dirname, '..', 'apps', 'aref_carlyrics');
const News = require(path.join(APP, 'news', 'news.js'));
const Weather = require(path.join(APP, 'weather', 'weather.js'));
const Clock = require(path.join(APP, 'time', 'clock.js'));
const Traffic = require(path.join(APP, 'traffic', 'trafficlight.js'));
const Github = require(path.join(APP, 'github', 'gitslides.js'));
const Speller = require(path.join(APP, 'github', 'speller.js'));
const HW = require(path.join(__dirname, '..', 'kit', 'runtime', 'homewidget.js'));
const DayPhoto = require(path.join(APP, 'photo', 'dayphoto.js'));
const CardOrder = require(path.join(APP, 'cardorder.js'));
const { Canvas: TestCanvas } = require(path.join(__dirname, '..', 'kit', 'runtime', 'canvas.js'));
// app modules require each other as './name' (installed side by side on the car)
const Module = require('module');
const resolve0 = Module._resolveFilename;
const FLAT = { './lyrics': path.join(APP, 'stage', 'lyrics.js'), './jpeg_decoder': path.join(APP, 'vendor', 'jpeg_decoder.js') };
Module._resolveFilename = function (req) { return FLAT[req] || resolve0.apply(this, arguments); };
const ART = require(path.join(APP, 'art', 'artwork.js'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('news: RSS items keep their category, source and date', () => {
    const xml = '<rss><channel><item><title>First &amp; second</title><link>https://x/1</link>' +
        '<pubDate>Fri, 06 Nov 2026 12:00:00 GMT</pubDate></item></channel></rss>';
    const items = News.parseRss(xml, { category: 'SCIENCE', source: 'BBC NEWS' });
    assert.strictEqual(items.length, 1);
    assert.strictEqual(items[0].title, 'First & second');
    assert.strictEqual(items[0].category, 'SCIENCE');
    assert.strictEqual(items[0].link, 'https://x/1');
    assert.ok(items[0].published > 0);
});

test('news: the cache is shown when every feed is offline', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-news-'));
    fs.writeFileSync(path.join(dir, 'news.json'), JSON.stringify({ v: 1, fetchedAt: Date.now() - 60000, items: [
        { title: 'Cached headline', category: 'TECHNOLOGY', source: 'BBC NEWS', published: Date.now() - 120000 },
    ] }));
    const n = new News.News({ dataDir: dir, request: () => Promise.reject(new Error('offline')) }, { info() {}, warn() {} });
    assert.strictEqual(n.rotateMs, 30000);
    assert.strictEqual(n.current(3).length, 1);
    n.start();
    await wait(80);
    assert.strictEqual(n.current(3).length, 1);
    assert.strictEqual(n.current(3)[0].title, 'Cached headline');
    assert.ok(n.status(false).count >= 1);
    n.stop();
});

test('weather: the last answer survives with no internet', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-weather-'));
    fs.writeFileSync(path.join(dir, 'weather.json'), JSON.stringify({
        cityKey: 'ankara', city: 'Ankara', temp: 17, high: 20, low: 9, code: 1, isDay: true,
        icon: 'partly', text: 'MAINLY CLEAR', utcOffsetSeconds: 10800, at: Date.now() - 60000,
    }));
    const w = new Weather.Weather({ dataDir: dir, city: 'ankara', request: () => Promise.reject(new Error('offline')) }, { info() {}, warn() {} });
    w.start();
    await wait(80);
    const s = w.state();
    assert.ok(s);
    assert.strictEqual(s.temp, 17);
    assert.strictEqual(s.utcOffsetSeconds, 10800);
    assert.strictEqual(s.city, 'Ankara');
    w.stop();
});

test('weather: a fresh answer replaces the cache and keeps its UTC offset', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-weather-'));
    const answer = {
        utc_offset_seconds: 10800, timezone: 'Europe/Istanbul',
        current: { temperature_2m: 21.4, apparent_temperature: 20.9, is_day: 1, weather_code: 2 },
        daily: { temperature_2m_max: [24], temperature_2m_min: [12] },
    };
    const w = new Weather.Weather({ dataDir: dir, city: 'ankara', request: () => Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify(answer)) }) }, { info() {}, warn() {} });
    w.start();
    await wait(80);
    const s = w.state();
    assert.strictEqual(Math.round(s.temp), 21);
    assert.strictEqual(s.high, 24);
    assert.strictEqual(s.icon, 'partly');
    assert.strictEqual(s.utcOffsetSeconds, 10800);
    w.stop();
});

test('news: switching language switches the feeds and keeps the caches apart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-lang-'));
    fs.writeFileSync(path.join(dir, 'news.json'), JSON.stringify({ v: 1, fetchedAt: Date.now(), items: [
        { title: 'Türkçe başlık', category: 'GÜNDEM', source: 'BBC TÜRKÇE', lang: 'tr', published: Date.now() },
        { title: 'English headline', category: 'TECHNOLOGY', source: 'BBC NEWS', lang: 'en', published: Date.now() - 1000 },
    ] }));
    const n = new News.News({ dataDir: dir, request: () => Promise.reject(new Error('offline')) }, { info() {}, warn() {} });
    assert.strictEqual(n.current(1)[0].title, 'Türkçe başlık');
    n.setLanguage('en');
    assert.strictEqual(n.current(1)[0].title, 'English headline');
    assert.strictEqual(n.feeds[0].path, '/news/technology/rss.xml');
    assert.strictEqual(n.status(false).count, 1);
    n.setLanguage('tr');
    assert.strictEqual(n.current(1)[0].title, 'Türkçe başlık');
});

test('clock: automatic uses the weather offset, and the month grid marks today', () => {
    assert.strictEqual(Clock.offsetMinutes('auto', { utcOffsetSeconds: 10800 }), 180);
    assert.strictEqual(Clock.offsetMinutes('plus3', null), 180);
    const d = Clock.local(180, Date.UTC(2026, 10, 6, 15, 42));
    assert.strictEqual(d.hours, 18);
    assert.strictEqual(d.minutes, 42);
    assert.strictEqual(d.day, 6);
    assert.strictEqual(Clock.timeText(d, false), '18:42');
    assert.strictEqual(Clock.dateText(d, 'tr'), 'Cuma, 6 Kasım 2026');
    assert.strictEqual(Clock.dateText(d, 'en'), 'Friday, 6 November 2026');
    assert.deepStrictEqual(Clock.dayHeads('tr'), ['P', 'S', 'Ç', 'P', 'C', 'C', 'P']);
    const g = Clock.monthGrid(2026, 10, d);
    assert.strictEqual(g.length, 42);
    assert.ok(g.some((c) => c.today && c.day === 6));
});

test('weather: conditions are Turkish by default and English with lang en', () => {
    assert.strictEqual(Weather.textOf(1), 'ÇOĞUNLUKLA AÇIK');
    assert.strictEqual(Weather.textOf(1, 'en'), 'MAINLY CLEAR');
    assert.strictEqual(Weather.textOf(95, 'tr'), 'FIRTINA');
});

test('artwork: Deezer and MusicBrainz results are matched by title and artist', () => {
    const d = ART.deezerPick([
        { title: 'Other', artist: { name: 'Nobody' }, album: { title: 'Other', cover_xl: 'https://x/1.jpg' } },
        { title: 'Night Drive', artist: { name: 'Sample Artist' }, album: { title: 'Demo Tapes', cover_xl: 'https://x/2.jpg' } },
    ], { title: 'Night Drive', artist: 'Sample Artist', album: 'Demo Tapes' });
    assert.strictEqual(d.album.cover_xl, 'https://x/2.jpg');
    const m = ART.musicbrainzPick([
        { title: 'Night Drive', score: 100, 'artist-credit': [{ name: 'Sample Artist' }], releases: [{ id: 'release-1' }] },
    ], { title: 'Night Drive', artist: 'Sample Artist' });
    assert.strictEqual(m.releases[0].id, 'release-1');
});

test('traffic light: the matched colour codes, the no-light defaults and nested values', () => {
    const red = Traffic.decode({ trafficLightID: 3, trafficLightColor: 0, trafficLightStatus: 0, trafficLightArrow: 1, qualityRecognitionTrafficLight: 10 });
    assert.strictEqual(red.present, true);
    assert.strictEqual(Traffic.colourOf(red.color), 'red');
    assert.strictEqual(red.quality, 10);
    const green = Traffic.decode({ trafficLight: { trafficLightID: '4', trafficLightColor: '2' } });
    assert.strictEqual(green.present, true);
    assert.strictEqual(Traffic.colourOf(green.color), 'green');
    assert.strictEqual(Traffic.colourOf(0), 'red');
    assert.strictEqual(Traffic.colourOf(2), 'green');
    assert.strictEqual(Traffic.colourOf(1), '');
    assert.strictEqual(Traffic.colourOf(3), '');
    const none = Traffic.decode({ trafficLightID: 63, trafficLightColor: 15 });
    assert.strictEqual(none.present, false);
    assert.strictEqual(Traffic.decode(null), null);
});

test('traffic light: red and green are fresh for 1.5 s, then the colour is dropped', async () => {
    let receive = null, shutdown = 0;
    const signals = {
        proxy: () => Promise.resolve({ shutdown: () => { shutdown++; return Promise.resolve(); } }),
        onAvailable: () => Promise.resolve(),
        on: (proxy, name, fn) => { receive = fn; return Promise.resolve(); },
    };
    const log = { info() {}, warn() {} };
    const tl = new Traffic.TrafficLight(signals, log);
    tl.start();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(tl.state().status, 'waiting');
    receive({ trafficLightID: 4, trafficLightColor: 2, qualityRecognitionTrafficLight: 9 });
    assert.strictEqual(tl.state().status, 'green');
    assert.strictEqual(tl.state(Date.now() + Traffic.FRESH_MS + 1).status, 'stale');
    receive({ trafficLightID: 63, trafficLightColor: 15 });
    assert.strictEqual(tl.state().status, 'none');
    receive({ trafficLightID: 5, trafficLightColor: 3 });
    assert.strictEqual(tl.state().status, 'unknown');
    tl.stop();
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(shutdown, 1);
});

test('traffic light: a car without the service stays quiet', () => {
    const tl = new Traffic.TrafficLight({}, { info() {}, warn() {} });
    tl.start();
    const s = tl.state();
    assert.strictEqual(s.status, 'unavailable');
    assert.ok(/SOME\/IP/.test(s.error));
});

test('github slides: GitHub addresses become owner/repo/branch/folder', () => {
    assert.deepStrictEqual(Github.parse('https://www.github.com/onur/slides/tree/main/cars'),
        { owner: 'onur', repo: 'slides', ref: 'main', dir: 'cars', kind: 'tree', path: 'onur/slides/tree/main/cars' });
    assert.strictEqual(Github.normalize('https://github.com/onur/slides'), 'onur/slides');
    assert.strictEqual(Github.normalize('www.github.com/onur/slides/.git'), 'onur/slides');
    assert.strictEqual(Github.parse('onur/slides').dir, '');
    assert.strictEqual(Github.parse('onur/slides/tree/main').dir, '');
    assert.strictEqual(Github.parse('onur/slides/blob/main/a.jpg').dir, 'a.jpg');
    assert.strictEqual(Github.parse('onur'), null);
    assert.strictEqual(Github.parse(''), null);
});

test('github slides: pictures are cropped to the card size', () => {
    const src = Buffer.alloc(4 * 2 * 4);
    for (let i = 0; i < 4 * 2; i++) { src[i * 4] = i < 4 ? 255 : 0; src[i * 4 + 3] = 255; }
    const out = Github.coverResize(src, 4, 2, 4, 2);
    assert.strictEqual(out.length, 4 * 2 * 4);
    assert.strictEqual(out[0], 255);
    assert.strictEqual(out[4 * 4], 0);
    assert.throws(() => Github.coverResize(src, 0, 2, 4, 2));
});

test('github slides: a folder is fetched, cached and loaded without the network', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-github-'));
    let online = 0;
    const request = (method, host, p) => {
        online++;
        if (host === 'api.github.com') return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify([
            { type: 'file', name: 'a.jpg', sha: 'aaa', size: 100, download_url: 'https://raw.githubusercontent.com/o/r/main/a.jpg' },
            { type: 'file', name: 'b.png', sha: 'bbb', size: 100, download_url: 'https://raw.githubusercontent.com/o/r/main/b.png' },
            { type: 'dir', name: 'nested', sha: 'ccc' },
        ])) });
        return Promise.resolve({ status: 200, body: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 1]) });
    };
    const decode = () => ({ w: 2, h: 2, data: Buffer.alloc(16, 128) });
    const log = { info() {}, warn() {} };
    const slides = new Github.GithubSlides({ request, dataDir: dir, decode, log });
    slides.start('o/r/tree/main/pics');
    for (let i = 0; i < 100 && slides.state().status !== 'ready' && slides.state().status !== 'error'; i++) await wait(10);
    const st = slides.state();
    assert.strictEqual(st.status, 'ready');
    assert.strictEqual(st.items.length, 2);
    assert.strictEqual(st.items[0].w, Github.SLIDE_W);
    assert.strictEqual(st.items[0].data.length, Github.SLIDE_W * Github.SLIDE_H * 4);
    assert.ok(online > 0);
    slides.stop();
    const before = online;
    const again = new Github.GithubSlides({ request: () => { online++; return Promise.reject(new Error('offline')); }, dataDir: dir, decode, log });
    again.start('o/r/tree/main/pics');
    assert.strictEqual(again.state().status, 'ready');
    assert.strictEqual(again.state().items.length, 2);
    assert.strictEqual(online, before);
    again.stop();
});

test('speller: the HMI text entry returns the confirmed text', async () => {
    let notify = null;
    const inst = {
        token: 'token', proxy: {
            init: () => Promise.resolve(),
            waitUntilAvailable: () => Promise.resolve(),
            notify: { subscribe: (fn) => { notify = fn; return Promise.resolve(7); }, unsubscribe: () => Promise.resolve() },
            interactionState: { getValue: () => Promise.resolve('READY') },
            start: () => {
                setImmediate(() => notify({ interactionParameters: new Map([[102, 'owner/repo'], [105, true]]) }));
                return Promise.resolve();
            },
        },
    };
    const app = { getUseCaseFactory: () => Promise.resolve({ create: () => Promise.resolve(inst) }) };
    assert.strictEqual(await Speller.spell(app, 'GitHub images'), 'owner/repo');
    const left = { getUseCaseFactory: () => Promise.resolve({ create: () => Promise.resolve({
        token: 't', proxy: {
            init: () => Promise.resolve(), waitUntilAvailable: () => Promise.resolve(),
            notify: { subscribe: (fn) => { notify = fn; return Promise.resolve(1); }, unsubscribe: () => Promise.resolve() },
            interactionState: { getValue: () => Promise.resolve('READY') },
            start: () => { setImmediate(() => notify({ interactionState: 'ABORTED' })); return Promise.resolve(); },
        },
    }) }) };
    assert.strictEqual(await Speller.spell(left, 'x'), null);
});

test('home widget: a long news headline wraps to the small widget\'s second line', () => {
    const title = 'Israil de rakip liderler secim cikmazi icin kritik bir gun';
    const lines = HW.splitSmall(title, 34, 44);
    assert.ok(lines[0].length <= 34);
    assert.ok(lines[1].length > 0);
    assert.ok(lines[1].length <= 44);
    assert.strictEqual(lines[0] + ' ' + lines[1], title);
    const short = HW.splitSmall('Kisa haber', 34, 44);
    assert.deepStrictEqual(short, ['Kisa haber', '']);
    const huge = HW.splitSmall('a '.repeat(60), 34, 44);
    assert.ok(huge[0].length <= 34 && huge[1].length <= 44);
});

test('home widget: the big news headline fills up to three lines', () => {
    const cv = new TestCanvas(384, 256);
    const lines = HW.wrapWords(cv, 'Turkiye de elektrikli arac sarj agi hizla buyuyor ve bu haber basligi uzuyor', 32, 316, 3, { font: 'bold' });
    assert.ok(lines.length > 1 && lines.length <= 3);
    lines.forEach((line) => assert.ok(cv.textWidth(line, 32, { font: 'bold' }) <= 316));
});

test('github slides: raw pictures fall back to the GitHub contents API', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-github-api-'));
    const request = (method, host, p) => {
        if (host === 'api.github.com' && p.indexOf('/contents/folder/') >= 0) {
            return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify({ encoding: 'base64', content: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 1]).toString('base64') })) });
        }
        if (host === 'api.github.com') return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify([
            { type: 'file', name: 'a.jpg', sha: 'api-a', size: 100, path: 'folder/a.jpg', download_url: 'https://raw.githubusercontent.com/o/r/main/folder/a.jpg' },
        ])) });
        return Promise.resolve({ status: 500, body: Buffer.alloc(0) });
    };
    const decode = () => ({ w: 2, h: 2, data: Buffer.alloc(16, 128) });
    const slides = new Github.GithubSlides({ request, dataDir: dir, decode, log: { info() {}, warn() {} } });
    slides.start('o/r/tree/main/folder');
    for (let i = 0; i < 100 && slides.state().status !== 'ready' && slides.state().status !== 'error'; i++) await wait(10);
    const state = slides.state();
    slides.stop();
    assert.strictEqual(state.status, 'ready');
    assert.strictEqual(state.items.length, 1);
});

test('github slides: a full app quota keeps the pictures in memory', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-github-quota-'));
    const request = (method, host, p) => {
        if (host === 'api.github.com') return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify([
            { type: 'file', name: 'a.jpg', sha: 'quota-a', size: 100, download_url: 'https://raw.githubusercontent.com/o/r/main/a.jpg' },
        ])) });
        return Promise.resolve({ status: 200, body: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 1]) });
    };
    const decode = () => ({ w: 2, h: 2, data: Buffer.alloc(16, 128) });
    const realWrite = fs.writeFileSync;
    fs.writeFileSync = () => { const e = new Error('disk quota exceeded'); e.code = 'EDQUOT'; e.errno = -122; throw e; };
    const slides = new Github.GithubSlides({ request, dataDir: dir, decode, log: { info() {}, warn() {} } });
    try {
        slides.start('o/r/tree/main/pics');
        for (let i = 0; i < 100 && slides.state().status !== 'ready' && slides.state().status !== 'error'; i++) await wait(10);
        const st = slides.state();
        slides.stop();
        assert.strictEqual(st.status, 'ready');
        assert.strictEqual(st.items.length, 1);
        assert.strictEqual(st.items[0].file, null);
    } finally { fs.writeFileSync = realWrite; slides.stop(); }
});

test('weather: the forecast carries hourly slots and five days', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-forecast-'));
    const answer = {
        utc_offset_seconds: 10800, timezone: 'Europe/Istanbul',
        current: { time: '2026-11-06T18:42', temperature_2m: 18.4, apparent_temperature: 17.9, is_day: 1, weather_code: 1 },
        hourly: {
            time: ['2026-11-06T18:00', '2026-11-06T21:00', '2026-11-07T00:00'],
            temperature_2m: [18, 16, 13], weather_code: [1, 2, 0],
            precipitation_probability: [10, 20, 0], is_day: [1, 0, 0],
        },
        daily: {
            time: ['2026-11-06', '2026-11-07'], weather_code: [1, 2],
            temperature_2m_max: [22, 21], temperature_2m_min: [9, 10], precipitation_probability_max: [10, 20],
        },
    };
    const w = new Weather.Weather({ dataDir: dir, city: 'ankara', request: () => Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify(answer)) }) }, { info() {}, warn() {} });
    w.start();
    await wait(80);
    const s = w.state();
    assert.strictEqual(s.hourly.time.length, 3);
    assert.strictEqual(s.hourly.temp[1], 16);
    assert.strictEqual(s.daily.length, 2);
    assert.strictEqual(s.daily[1].high, 21);
    assert.strictEqual(s.daily[1].pop, 20);
    assert.strictEqual(s.now, '2026-11-06T18:42');
    w.stop();
});

test('photo of the day: the Commons feed gives a 960 px image and its caption', () => {
    const xml = '<?xml version="1.0"?><rss><channel><item><title>Picture</title>' +
        '<description>&lt;div&gt;&lt;img src=&quot;https://thumb.wikimedia.org/x/330px-cover.jpg&quot; ' +
        'srcset=&quot;https://thumb.wikimedia.org/x/330px-cover.jpg 1x, https://thumb.wikimedia.org/x/960px-cover.jpg 2x&quot;/&gt;' +
        '&lt;div class=&quot;description en&quot;&gt;A &amp;amp; B in the mountains.&lt;/div&gt;&lt;/div&gt;</description>' +
        '<pubDate>Fri, 06 Nov 2026 00:00:00 GMT</pubDate></item></channel></rss>';
    const p = DayPhoto.parseFeed(xml);
    assert.ok(/960px-cover\.jpg/.test(p.image));
    assert.strictEqual(p.caption, 'A & B in the mountains.');
    assert.strictEqual(DayPhoto.parseFeed('<rss></rss>'), null);
});

test('card order: a saved order is used, and new cards join at the end', () => {
    const def = CardOrder.normalize(null);
    assert.deepStrictEqual(def.left, ['news', 'github']);
    assert.deepStrictEqual(def.middle, ['media', 'photo', 'lyrics']);
    assert.deepStrictEqual(def.right, ['weather', 'calendar', 'forecast']);
    const saved = CardOrder.normalize('{"left":["github","news"],"middle":["lyrics","nope","lyrics"],"right":[]}');
    assert.deepStrictEqual(saved.left, ['github', 'news']);
    assert.deepStrictEqual(saved.middle, ['lyrics', 'media', 'photo']);
    assert.deepStrictEqual(saved.right, ['weather', 'calendar', 'forecast']);
    assert.deepStrictEqual(CardOrder.normalize('{broken').middle, def.middle);
});

test('card order: a drag moves one card and rounds through settings', () => {
    const list = ['news', 'github'];
    assert.deepStrictEqual(CardOrder.move(list, 0, 1), ['github', 'news']);
    assert.deepStrictEqual(CardOrder.move(list, 1, 0), ['github', 'news']);
    assert.deepStrictEqual(list, ['news', 'github']);
    const orders = CardOrder.normalize(null);
    orders.middle = CardOrder.move(orders.middle, 2, 0);
    const again = CardOrder.normalize(CardOrder.encode(orders));
    assert.deepStrictEqual(again.middle, ['lyrics', 'media', 'photo']);
    assert.deepStrictEqual(again.left, orders.left);
});

test('card order: a card crosses columns, but a column never empties', () => {
    const start = CardOrder.normalize(null);
    const moved = CardOrder.transfer(start, 'middle', 1, 'right', 0);
    assert.deepStrictEqual(moved.middle, ['media', 'lyrics']);
    assert.deepStrictEqual(moved.right, ['photo', 'weather', 'calendar', 'forecast']);
    assert.deepStrictEqual(start.middle, ['media', 'photo', 'lyrics']);
    assert.deepStrictEqual(CardOrder.transfer(start, 'middle', 2, 'right', 3).right, ['weather', 'calendar', 'forecast', 'lyrics']);
    assert.deepStrictEqual(CardOrder.transfer(start, 'middle', 0, 'middle', 2).middle, ['photo', 'lyrics', 'media']);
    const one = CardOrder.normalize({ left: ['news'], middle: ['github', 'media', 'photo', 'lyrics'], right: ['weather', 'calendar', 'forecast'] });
    assert.deepStrictEqual(CardOrder.transfer(one, 'left', 0, 'right', 0), one);
    const repaired = CardOrder.normalize({ left: [], middle: ['media', 'photo', 'lyrics'], right: ['weather', 'calendar', 'forecast', 'news', 'github'] });
    assert.ok(repaired.left.length >= 1);
    assert.strictEqual(repaired.left.length + repaired.middle.length + repaired.right.length, 8);
    assert.deepStrictEqual(CardOrder.normalize(CardOrder.encode(moved)), moved);
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok', name); } catch (e) { console.log('FAIL', name, '\n', e.stack); process.exitCode = 1; }
    }
    console.log(process.exitCode ? 'some tests failed' : tests.length + ' tests passed');
})();

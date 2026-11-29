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

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok', name); } catch (e) { console.log('FAIL', name, '\n', e.stack); process.exitCode = 1; }
    }
    console.log(process.exitCode ? 'some tests failed' : tests.length + ' tests passed');
})();

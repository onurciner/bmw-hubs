'use strict';
/**
 * screens.js - renders each app's screens on a PC with made-up data, for the READMEs.
 *
 *   node tools/screens.js            -> docs/screenshots/<id>/*.png (outside apps/: the build would install them)
 *
 * It runs an app's real main.js and drawing code against stand-ins for the head unit: the kit's runtime
 * (mgu.js: screens, buttons, settings), the car's signals (Car), the diagnostic link (Diag) and the
 * network. The pictures are the app's own drawing, at the size it draws (1600 x 520); the values are
 * invented. Nothing here is installed on the car.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..');
const RUNTIME = path.join(ROOT, 'kit', 'runtime');
const { Canvas } = require(path.join(RUNTIME, 'canvas'));
const { Recorder, play } = require(path.join(RUNTIME, 'record'));
const themes = require(path.join(RUNTIME, 'themes'));

/* the GPU renderer draws scaled pictures filtered: do the same here (bilinear) so the shots look as on the car */
Canvas.prototype.drawImage = function (src, sw, sh, x, y, w, h) {
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y)), x1 = Math.min(this.w, Math.round(x + w)), y1 = Math.min(this.h, Math.round(y + h));
    const d = this.d, fx = sw / w, fy = sh / h;
    for (let py = y0; py < y1; py++) {
        const sy = Math.max(0, Math.min(sh - 1.001, (py - y + 0.5) * fy - 0.5)), ya = sy | 0, wy = sy - ya, yb = Math.min(sh - 1, ya + 1);
        for (let px = x0; px < x1; px++) {
            const sx = Math.max(0, Math.min(sw - 1.001, (px - x + 0.5) * fx - 0.5)), xa = sx | 0, wx = sx - xa, xb = Math.min(sw - 1, xa + 1), di = (py * this.w + px) * 4;
            const v = [0, 0, 0, 0];
            for (let c = 0; c < 4; c++) {
                const p = (yy, xx) => { const q = src[(yy * sw + xx) * 4 + c]; return q === undefined ? 255 : q; };
                v[c] = (p(ya, xa) * (1 - wx) + p(ya, xb) * wx) * (1 - wy) + (p(yb, xa) * (1 - wx) + p(yb, xb) * wx) * wy;
            }
            const k = v[3] / 255, q = 1 - k;
            d[di] = v[0] * k + d[di] * q; d[di + 1] = v[1] * k + d[di + 1] * q; d[di + 2] = v[2] * k + d[di + 2] * q; d[di + 3] = 255;
        }
    }
    return this;
};

/* ---------- module stand-ins ---------- */
const stubs = {};          // './kit/<name>' -> exports
let appDir = '';
const resolve0 = Module._resolveFilename;
Module._resolveFilename = function (req, parent, isMain, opts) {
    if (stubs[req]) return 'stub:' + req;
    if (req.indexOf('./kit/') === 0) return resolve0.call(this, path.join(RUNTIME, req.slice(6)), parent, isMain, opts);
    // an app module required as './name': installed side by side on the car, kept in folders here
    if (req.indexOf('./') === 0 && parent && parent.filename && (parent.filename.indexOf(appDir) === 0 || parent.filename.indexOf(path.join(ROOT, 'apps')) === 0)) {
        const name = req.slice(2).replace(/\.js$/, '') + '.js';
        const found = walk(appDir).find((f) => path.basename(f) === name);
        if (found) return found;
        // app.json "share": another app's module, installed beside the app's own
        try {
            const share = JSON.parse(fs.readFileSync(path.join(appDir, 'app.json'), 'utf8')).share || [];
            const rel = share.find((r) => path.basename(r) === name);
            if (rel) return path.join(ROOT, 'apps', rel);
        } catch (e) { /* no app.json */ }
    }
    return resolve0.call(this, req, parent, isMain, opts);
};
const load0 = Module._load;
Module._load = function (req, parent, isMain) {
    if (stubs[req]) return stubs[req];
    return load0.apply(this, arguments);
};
function walk(d) {
    let out = [];
    fs.readdirSync(d).forEach((n) => {
        const p = path.join(d, n), st = fs.statSync(p);
        if (st.isDirectory() && n !== 'screenshots') out = out.concat(walk(p)); else if (/\.js$/.test(n)) out.push(p);
    });
    return out;
}

/* ---------- a stand-in for the kit's runtime (mgu.run) ---------- */
function harness(id, opts) {
    const spec = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', id, 'app.json'), 'utf8'));
    const dataDir = opts.dataDir || fs.mkdtempSync(path.join(os.tmpdir(), id + '-'));
    Object.keys(opts.files || {}).forEach((f) => fs.writeFileSync(path.join(dataDir, f), JSON.stringify(opts.files[f])));
    const values = {};
    (spec.settings || []).forEach((s) => { values[s.key] = s.default; });
    Object.assign(values, opts.settings || {});
    const settingsListeners = [];
    let touchFn = null;
    const clicks = {}, loops = {}, images = {}, layout = [];
    let widgetFn = null;
    const ctx = {
        spec, dataDir, display: null,
        log: { info() {}, warn() {}, error(m) { console.error(id + ': ' + m); }, debug() {} },
        settings: {
            get: (k) => values[k],
            set: (k, v) => { values[k] = v; settingsListeners.forEach((fn) => { try { fn(k, v); } catch (e) { console.error(e); } }); },
            onChange: (fn) => settingsListeners.push(fn),
        },
        theme: () => themes.theme(values.theme),
        canvas: (w, h) => {                     // what the car gives an app to draw on: a recording
            const r = new Recorder(w, h);
            if (opts.own) { r.own = true; r.place = { scale: opts.own.scale, ox: opts.own.ox, oy: opts.own.oy, full: true }; r.extra = opts.own.extra; r.chrome = { tabs: null }; }
            return r;
        },
        hideButton() {}, onTab: (fn) => { ctx.tab = fn; }, onTouch: (fn) => { touchFn = fn; },
        onLayout: (fn) => layout.push(fn),
        signals: opts.signals || { watch: () => Promise.resolve({ available: false, error: 'PC' }), loadConfig: () => { throw new Error('PC'); } },
        loop: (name, fps, fn) => { loops[name] = fn; return { stop() {}, kick() {} }; },
        widget: { loop: (fps, fn) => { widgetFn = fn; }, set() {}, onChange() {}, active: () => true },
        ui: {
            onClick: (b, fn) => { clicks[b] = fn; }, text() { return Promise.resolve(); }, visible() { return Promise.resolve(); },
            open() { return Promise.resolve(); }, isVisible: () => true,
            image: (name, cv) => { images[name] = cv; return Promise.resolve(); },
        },
    };
    stubs['./kit/mgu'] = { run: (app) => { ctx.started = app.start(ctx); } };
    appDir = path.join(ROOT, 'apps', id);
    Object.keys(require.cache).forEach((k) => { if (k.indexOf(appDir) === 0) delete require.cache[k]; });
    require(path.join(appDir, 'main.js'));
    return {
        ctx, clicks,
        ready: () => Promise.resolve(ctx.started).then(() => new Promise((r) => setTimeout(r, 50))),
        touch: (phase, x, y) => { if (touchFn) touchFn(phase, x, y); },
        async widget(file) {
            const cv = await widgetFn({ spawnId: 1, big: true, visible: true });
            const out = path.join(ROOT, 'docs', 'screenshots', id);
            fs.mkdirSync(out, { recursive: true });
            fs.writeFileSync(path.join(out, file), cv.png(9));
            console.log('wrote docs/screenshots/' + id + '/' + file);
        },
        async shot(screen, file) {
            await loops[screen]();
            const rec = images[screen + '_GFX'], extra = rec.extra || 0;
            let cv = new Canvas(rec.w, rec.h + extra);
            play(rec.words(), cv);                // played back into pixels, as the car does without the GPU renderer
            if (rec.own) {                        // the part full-screen mode shows (display.js FULL.src)
                const out = new Canvas(1576, rec.h + extra - 38);
                for (let y = 0; y < out.h; y++) out.d.set(cv.d.subarray(((y + 38) * cv.w + 12) * 4, ((y + 38) * cv.w + 12 + 1576) * 4), y * out.w * 4);
                cv = out;
            }
            const out = path.join(ROOT, 'docs', 'screenshots', id);
            fs.mkdirSync(out, { recursive: true });
            fs.writeFileSync(path.join(out, file), cv.png(9));
            console.log('wrote docs/screenshots/' + id + '/' + file);
        },
    };
}

const NOW = Date.UTC(2026, 10, 6, 15, 42);
const realNow = Date.now;
let later = 0;                 // ms the clock has moved on (animations)
Date.now = () => NOW + later;

async function carLyrics() {
    // made-up lyrics, news and weather for the previews: nobody's work
    const lrc = ['[00:10.00]Headlights on the empty road', '[00:14.50]Counting every mile we owe', '[00:19.00]Radio low, the windows down and the city fading in the mirror',
        '[00:23.50]Leaving all the lights of town', '[00:28.00]', '[00:31.00]And the night keeps rolling on', '[00:35.50]Like the last line of a song',
        '[00:40.00]Hold on, hold on', '[00:44.00]We were never meant to stay'].join('\n');
    const meta = [{ key: 'TITLE', value: { stringValue: 'Night Drive' } }, { key: 'ARTIST', value: { stringValue: 'Sample Artist' } }, { key: 'ALBUM', value: { stringValue: 'Demo Tapes' } }];
    const signals = {
        loadConfig: (iface) => {
            if (/GPSData$/.test(iface)) return { instances: ['1'], fields: { GPSPositionCAN: {}, GPSPositionExtendedCAN: {}, gpsRawData: {} } };
            if (/navigation\.positioning\.Positioning$/.test(iface)) return { instances: ['Main_Instance'], fields: { currentLocation: {} } };
            if (/NavigationStatus$/.test(iface)) return { instances: ['1'], fields: { currentLocation: {} } };
            return /MediaPlayer$/.test(iface) ? { instances: ['CarPlayMedia'], fields: { currentItemMetadata: {}, currentItemTime: {}, playerState: {}, playbackSpeed: {} } } : { instances: [], fields: {} };
        },
        watch: (iface, inst, h) => {
            if (inst === 'CarPlayMedia') { h.currentItemMetadata(meta); h.currentItemTime({ elapsed: 24900, total: 212000 }); h.playerState('PLAYER_STATE_PLAY'); h.playbackSpeed(1000); }
            if (/navigation\.positioning\.Positioning$/.test(iface)) h.currentLocation({ coordinatesValid: true, latitude: 39.9334, longitude: 32.8597, heading: 0 });
            if (/GPSData$/.test(iface)) {
                h.GPSPositionCAN({ statusGPSLatitudeCAN: 399334000, statusGPSLongitudeCAN: 328597000 });
                h.GPSPositionExtendedCAN({ statusHeadingGPSCAN: 0, statusHeightGPSCAN: 900, statusQualityPositionGPSCAN: 10, speedGPSCAN: 60 });
                h.gpsRawData({ gpsStatusReceiver: 'EMPFANG_OPTIMAL', gpsFixedStatusReceiver: '_3D_MINUS_FIX', gpsQuantitySatelliteUsage: 12 });
            }
            return Promise.resolve({ available: true, error: null });
        },
        proxy: () => Promise.resolve({ shutdown: () => Promise.resolve() }),
        onAvailable: () => Promise.resolve(),
        on: () => Promise.resolve(),
    };
    const cover = fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'cover_demo.jpg'));
    const rss = (category, titles) => '<?xml version="1.0"?><rss><channel>' + titles.map((t, i) =>
        '<item><title>' + t + '</title><link>https://example.test/' + category + '/' + i + '</link><pubDate>Fri, 06 Nov 2026 ' + (14 - i) + ':10:00 GMT</pubDate></item>').join('') + '</channel></rss>';
    const feeds = {
        'feeds.bbci.co.uk/turkce/rss.xml': rss('gundem', [
            'Türkiye\'de elektrikli araç şarj ağı hızla büyüyor',
            'Şehirlerde yeni toplu taşıma planı: hatlar ve aktarma merkezleri değişiyor',
            'Kış öncesi doğal gaz ve elektrik faturalarında yeni dönem']),
        'www.webtekno.com/rss.xml': rss('teknoloji', [
            'Yerli yapay zeka modeli ilk kez açık kaynak olarak yayınlandı',
            'Yeni akıllı telefon çipi, oyunlarda pil ömrünü iki katına çıkarıyor',
            'Türkiye\'nin ilk kuantum haberleşme testi başarıyla tamamlandı']),
        'www.aa.com.tr/tr/rss/default?cat=spor': rss('spor', [
            'Milli takım son dakika golüyle galibiyete uzandı',
            'Süper Lig\'de zirve yarışı yeniden alevlendi',
            'Genç yüzücü dünya şampiyonasında finale kaldı']),
        'feeds.bbci.co.uk/news/technology/rss.xml': rss('technology', [
            'A smaller chip turns the car key into a computer that stays in your pocket',
            'The quiet return of the physical button, and why drivers asked for it',
            'Software updates are becoming the longest part of buying a new car']),
        'feeds.bbci.co.uk/news/science_and_environment/rss.xml': rss('science', [
            'A telescope in Chile maps the coldest clouds between the stars',
            'Why this winter forecast is more uncertain than the last one',
            'Engineers test a battery that keeps its range in freezing weather']),
        'feeds.bbci.co.uk/sport/rss.xml': rss('sport', [
            'A late goal turns a quiet night into a stadium on its feet',
            'The rookie who made the fastest lap look easy',
            'Relief and rain as the season reaches its last race']),
    };
    const mkLogo = (text, bg, fg) => {
        const c = new Canvas(52, 52);
        c.clear(bg);
        c.text(text, 26, 34, 20, fg, { font: 'bold', align: 'center', literal: true });
        return c.png(9);
    };
    const gsLogo = mkLogo('GS', '#7a1f3d', '#ffcc33');
    const oppLogo = mkLogo('FB', '#0b1f4b', '#ffd400');
    const fixture = {
        events: [{
            id: '9001', date: '2026-11-06T17:00:00Z', league: { slug: 'tur.1' },
            competitions: [{ competitors: [
                { id: '432', homeAway: 'home', team: { displayName: 'Galatasaray', abbreviation: 'GAL',
                    logos: [{ href: 'https://cdn.espn.com/i/teamlogos/soccer/500/432.png' }] } },
                { id: '123', homeAway: 'away', team: { displayName: 'Fenerbahce', abbreviation: 'FEN',
                    logos: [{ href: 'https://cdn.espn.com/i/teamlogos/soccer/500/123.png' }] } },
            ] }],
        }],
    };
    const weather = {
        latitude: 39.93, longitude: 32.86, utc_offset_seconds: 10800, timezone: 'Europe/Istanbul',
        current: { time: '2026-11-06T18:42', temperature_2m: 18.4, apparent_temperature: 17.9, is_day: 1, weather_code: 1 },
        hourly: {
            time: ['2026-11-06T18:00', '2026-11-06T21:00', '2026-11-07T00:00', '2026-11-07T03:00',
                '2026-11-07T06:00', '2026-11-07T09:00', '2026-11-07T12:00', '2026-11-07T15:00',
                '2026-11-07T18:00', '2026-11-07T21:00', '2026-11-08T00:00', '2026-11-08T03:00'],
            temperature_2m: [18, 16, 13, 11, 10, 14, 19, 21, 18, 15, 12, 10],
            weather_code: [1, 2, 0, 0, 45, 1, 2, 3, 61, 61, 3, 0],
            precipitation_probability: [10, 20, 0, 0, 5, 10, 15, 30, 70, 80, 40, 10],
            is_day: [1, 0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0],
        },
        daily: {
            time: ['2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10'],
            weather_code: [1, 2, 61, 3, 0],
            temperature_2m_max: [22.1, 21.0, 17.0, 15.0, 19.0],
            temperature_2m_min: [9.4, 10.0, 8.0, 6.0, 7.0],
            precipitation_probability_max: [10, 20, 80, 35, 0],
        },
    };
    const potd = '<?xml version="1.0"?><rss><channel><item>' +
        '<title>Wikimedia Commons picture of the day for November 6</title>' +
        '<description>&lt;div class=&quot;mw-content-ltr&quot;&gt;&lt;img src=&quot;https://thumb.wikimedia.org/wikipedia/commons/thumb/x/960px-cover.jpg&quot; width=&quot;300&quot;/&gt;&lt;div class=&quot;description en&quot;&gt;A sample picture of the day for BMW HUBS.&lt;/div&gt;&lt;/div&gt;</description>' +
        '<pubDate>Fri, 06 Nov 2026 00:00:00 GMT</pubDate></item></channel></rss>';
    stubs['./http'] = { client: () => ({ online: () => true, request: (m, host, p) => {
        if (feeds[host + p] !== undefined) return Promise.resolve({ status: 200, body: Buffer.from(feeds[host + p]) });
        if (host === 'api.open-meteo.com') return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify(weather)) });
        if (host === 'commons.wikimedia.org') return Promise.resolve({ status: 200, body: Buffer.from(potd) });
        if (host === 'thumb.wikimedia.org') return Promise.resolve({ status: 200, body: cover });
        if (host === 'maps.mail.ru' || host === 'overpass-api.de') return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify({ elements: [
            { type: 'node', id: 1, lat: 39.9380, lon: 32.8600, tags: { highway: 'speed_camera', maxspeed: '50', name: 'Kızılay radarı' } },
            { type: 'node', id: 2, lat: 39.9500, lon: 32.8800, tags: { highway: 'speed_camera', maxspeed: '70', name: 'Eskişehir yolu' } },
            { type: 'node', id: 3, lat: 39.9000, lon: 32.8000, tags: { highway: 'avg_speed_camera', maxspeed: '82', name: 'Çevre yolu' } },
        ] })) });
        if (host === 'site.api.espn.com') return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify(fixture)) });
        if (host === 'sports.core.api.espn.com') {
            if (p.indexOf('/status') >= 0) return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify({ type: { state: 'in', description: 'Second Half' }, displayClock: "67'" })) });
            const value = /competitors\/432\/score/.test(p) ? 1 : 0;
            return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify({ value: value })) });
        }
        if (host === 'cdn.espn.com' || host === 'a.espncdn.com') return Promise.resolve({ status: 200, body: /\/432\.png/.test(p) ? gsLogo : oppLogo });
        if (host === 'api.github.com' && /\/contents\/slides/.test(p)) return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify([
            { type: 'file', name: 'coast-road.jpg', sha: 'slide-one', size: cover.length, download_url: 'https://raw.githubusercontent.com/onurciner/bmw-hubs/main/slides/coast-road.jpg' },
            { type: 'file', name: 'mountain-pass.jpg', sha: 'slide-two', size: cover.length, download_url: 'https://raw.githubusercontent.com/onurciner/bmw-hubs/main/slides/mountain-pass.jpg' },
            { type: 'file', name: 'city-lights.jpg', sha: 'slide-three', size: cover.length, download_url: 'https://raw.githubusercontent.com/onurciner/bmw-hubs/main/slides/city-lights.jpg' },
        ])) });
        if (host === 'raw.githubusercontent.com') return Promise.resolve({ status: 200, body: cover });
        if (host === 'itunes.apple.com') return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify({ results: [{ trackName: 'Night Drive', artistName: 'Sample Artist', artworkUrl100: 'https://is1-ssl.mzstatic.com/x/100x100bb.jpg' }] })) });
        if (host === 'lrclib.net') return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify({ syncedLyrics: lrc })) });
        return Promise.resolve({ status: 200, body: cover });
    } }) };
    // as the car's full-screen mode shows the page (display.js, 1920 x 720 screen): scaled 1.165, 53 px more below
    const h = harness('aref_carlyrics', { signals, settings: { slides_github: 'onurciner/bmw-hubs/tree/main/slides' }, own: { scale: 1.165, ox: 70, oy: 36, extra: 53 } });
    await h.ready();
    await h.shot('MAIN', 'hub-loading.png');
    await new Promise((r) => setTimeout(r, 2200));
    await h.shot('MAIN', 'hub.png');
    later = 1400;
    await new Promise((r) => setTimeout(r, 300));
    await h.shot('MAIN', 'hub.png');
    later = 0;
    // English UI and the English BBC feeds
    h.ctx.settings.set('language', 'en');
    await new Promise((r) => setTimeout(r, 1200));
    await h.shot('MAIN', 'hub-en.png');
    h.ctx.settings.set('language', 'tr');
    // swipe each column up: all-news, full lyrics, calendar
    h.touch(1, 200, 300); h.touch(2, 200, 150); h.touch(3, 200, 150);
    h.touch(1, 700, 300); h.touch(2, 700, 150); h.touch(3, 700, 150);
    h.touch(1, 1200, 300); h.touch(2, 1200, 150); h.touch(3, 1200, 150);
    later = 1000;
    await h.shot('MAIN', 'hub-page2.png');
    // swipe the media and weather columns again: lyrics and the forecast
    h.touch(1, 700, 300); h.touch(2, 700, 150); h.touch(3, 700, 150);
    h.touch(1, 1200, 300); h.touch(2, 1200, 150); h.touch(3, 1200, 150);
    later = 2600;
    await h.shot('MAIN', 'hub-page3.png');
    later = 0;
    h.ctx.settings.set('slides_github', '');
    await new Promise((r) => setTimeout(r, 120));
    await h.shot('MAIN', 'hub-github-empty.png');
    h.ctx.settings.set('probe_tab', true);
    h.ctx.tab(1);
    await h.shot('MAIN', 'probe.png');
    h.ctx.tab(0);
    await h.widget('widget.png');
    later = 10000;
    await h.widget('widget-match.png');
    later = 20000;
    await h.widget('widget-news.png');
    later = 0;
    // put the gallery back for the layout picture, then hold the middle card and drag it onto the
    // right column: all three card lists open and the target column shows where it will land
    h.ctx.settings.set('slides_github', 'onurciner/bmw-hubs/tree/main/slides');
    await new Promise((r) => setTimeout(r, 600));
    h.touch(1, 800, 300);
    await new Promise((r) => setTimeout(r, 700));
    h.touch(2, 1250, 280);
    await h.shot('MAIN', 'hub-reorder.png');
    h.touch(3, 1250, 280);
    // the same card set with no uplink: news and weather come from the cache
    const cachedNews = { v: 1, fetchedAt: NOW - 120000, items: [
        { title: 'Türkiye\'de elektrikli araç şarj ağı hızla büyüyor', link: '', category: 'GÜNDEM', source: 'BBC TÜRKÇE', published: NOW - 3600000 },
        { title: 'Yerli yapay zeka modeli ilk kez açık kaynak olarak yayınlandı', link: '', category: 'TEKNOLOJİ', source: 'WEBTEKNO', published: NOW - 7200000 },
        { title: 'Milli takım son dakika golüyle galibiyete uzandı', link: '', category: 'SPOR', source: 'AA SPOR', published: NOW - 9000000 },
        { title: 'Kış öncesi doğal gaz ve elektrik faturalarında yeni dönem', link: '', category: 'GÜNDEM', source: 'BBC TÜRKÇE', published: NOW - 10800000 },
        { title: 'Türkiye\'nin ilk kuantum haberleşme testi başarıyla tamamlandı', link: '', category: 'TEKNOLOJİ', source: 'WEBTEKNO', published: NOW - 12600000 },
    ] };
    const cachedWeather = { cityKey: 'ankara', city: 'Ankara', temp: 18, feels: 17.9, high: 22, low: 9, code: 1, isDay: 1, icon: 'partly', text: 'MAINLY CLEAR', utcOffsetSeconds: 10800, at: NOW - 120000 };
    stubs['./http'] = { client: () => ({ online: () => false, request: () => Promise.resolve({ status: 200, body: Buffer.from('{}') }) }) };
    const h2 = harness('aref_carlyrics', { signals, settings: { slides_github: 'onurciner/bmw-hubs/tree/main/slides' }, dataDir: h.ctx.dataDir, files: { 'news.json': cachedNews, 'weather.json': cachedWeather }, own: { scale: 1.165, ox: 70, oy: 36, extra: 53 } });
    await h2.ready();
    await new Promise((r) => setTimeout(r, 4200));
    later = 3200;
    await new Promise((r) => setTimeout(r, 200));
    await h2.shot('MAIN', 'hub-offline.png');
    later = 0;
    delete stubs['./http'];
}

(async () => {
    const only = process.argv[2];
    const all = { carlyrics: carLyrics };
    for (const k of Object.keys(all)) if (!only || only === k) await all[k]();
    Date.now = realNow;
    setTimeout(() => process.exit(0), 100);
})().catch((e) => { console.error(e.stack || e); process.exit(1); });

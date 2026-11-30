'use strict';
/**
 * BMW HUBS - one screen for the car: news, the song playing, the weather, the clock and the calendar.
 *
 * Three cards, left to right:
 *   NEWS     BBC technology / science / sport headlines, cached on the car and rotated every minute;
 *            swiped up, a slideshow of pictures from a public GitHub folder set in Settings.
 *   MEDIA    the song's own cover blurred behind the card, the cover, title, artist, synced lyrics and
 *            progress. The track and its time come from BMW's own media interfaces; lyrics from LRCLIB;
 *            the cover from the car's COVER_FILE first, then iTunes, Deezer and MusicBrainz.
 *   WEATHER  Open-Meteo now / high / low, the local time, the Galatasaray strip and a radar block;
 *            swiped up, a month calendar. The clock is the car's clock plus the weather answer's UTC
 *            offset (or the time_zone setting).
 *
 * News, weather, lyrics, covers, the GitHub pictures, the photo of the day and the speed cameras are
 * all kept on disk: with no internet the last answer stays on the
 * card, with its age. Read-only toward the car: the app subscribes to and reads fields, never writes.
 *
 * Node 8 only (the car's 8.16.2): no ?. ?? import, object spread, flat(), class fields or optional catch
 * binding. Nothing may throw out of a callback: every callback goes through guard().
 */
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const FS = require('./kit/fullscreen');
const record = require('./kit/record');
const fonts = require('./kit/fonts');
const pack = require('./kit/pack');
const { Canvas } = require('./kit/canvas');
const NP = require('./nowplaying');
const LyricsLib = require('./lyrics');
const ART = require('./artwork');
const http = require('./http');
const TR = require('./translate');
const HW = require('./kit/homewidget');
const NewsLib = require('./news');
const WeatherLib = require('./weather');
const PaintIcon = require('./icons');
const Clock = require('./clock');
const Match = require('./galatasaray');
const GithubLib = require('./gitslides');
const DayPhoto = require('./dayphoto');
const CardOrder = require('./cardorder');
const LocationLib = require('./location');
const CamerasLib = require('./cameras');
const { spell } = require('./speller');
const decodeJpeg = require('./jpeg_decoder');
const Png = require('./kit/png');

const VERSION = '0.32.0';
const HOMEPAGE = 'https://github.com/arefahmad/idrive7-apps';
const W = 1600, H = 520;
const IFACES = [
    { iface: 'de.bmw.infotainment.a4a.carplay.CarPlayManager', instances: ['CarPlayManagerInst1'] },
    { iface: 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer', instances: [] },
    { iface: 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState', instances: [] },
    { iface: 'de.bmw.infotainment.entertainment.dynamicmediaplayer.DynamicMediaPlayer', instances: [] },
];
// pixel picture ids (record.setImage): two sets, so the last song's pictures stay while the new ones fade in over them
const SLOTS = [{ art: 41, bg: 42, bg2: 43, blob: 44 }, { art: 61, bg: 62, bg2: 63, blob: 64 }];
const ids = (a) => (a && a.ids) || SLOTS[0];
const ICON_ID = 120, ICON_PX = 128;
const ART_FADE_MS = 650;
const LYR_IN_MS = 400;
const SLOW_MS = 1000 / 30;
const FRAME_MS = 1000 / 60;
const LEAD_MS = 250;
const NUDGE = 0.3;
const SNAP_MS = 1500;
const HOLD_MS = 4000;
const IDLE_MS = 60000;
const REPORT_MS = 60000;
const CARD_R = 26, CARD_GAP = 20, PAD = 22;
const CARD_M = 20;                 // equal margin around the card block
const LINE_HEIGHT = 1.5;          // line-height for the card's text blocks
const V_GAP = 20, STACK_ANIM = 280; // vertical card stack gap and transition time
const REORDER_HOLD_MS = 520;        // a card picked up after this long a press, then dragged
const REORDER_SLOP = 12;            // a shorter move is still a press, a longer one is a swipe
const SLIDE_MS = 7000, SLIDE_FADE_MS = 650; // GitHub gallery: one picture, then the next
const SLIDE_IDS = [200, 201, 202, 203, 204, 205, 206, 207];
const PHOTO_ID = 210;
const ACCENT_NEWS = '#ff8a65', ACCENT_WEATHER = '#5ec8ff', ACCENT_MEDIA = '#c9a7ff', ACCENT_GALLERY = '#78d7b0', ACCENT_PHOTO = '#ffc75f', ACCENT_RADAR = '#ff7a59';
const WHITE = '#ffffff';
const DIM = '#9aa3b2';
const easeOut = (e) => 1 - Math.pow(1 - Math.max(0, Math.min(1, e)), 3);
const mmss = (ms) => { const s2 = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s2 / 60) + ':' + (s2 % 60 < 10 ? '0' : '') + (s2 % 60); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Cut s to fit width w at size (an ellipsis when cut). */
function fit(cv, s, size, w, opt) {
    s = LyricsLib.fold(String(s || ''));
    const o = Object.assign({ literal: true }, opt || {});
    if (cv.textWidth(s, size, o) <= w) return s;
    let lo = 0, hi = s.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cv.textWidth(s.slice(0, mid) + '...', size, o) <= w) lo = mid; else hi = mid - 1; }
    return s.slice(0, lo).replace(/\s+$/, '') + '...';
}
/** Word-wrap s to lines of at most w px (at most max lines; the last one cut). */
function wrap(cv, s, size, w, max, opt) {
    const o = Object.assign({ literal: true }, opt || {});
    const words = LyricsLib.fold(String(s || '')).split(/\s+/).filter(Boolean), out = [];
    let cur = '';
    words.forEach((word) => {
        const next = cur ? cur + ' ' + word : word;
        if (!cur || cv.textWidth(next, size, o) <= w) cur = next; else { out.push(cur); cur = word; }
    });
    if (cur) out.push(cur);
    if (max && out.length > max) { const rest = out.slice(max - 1).join(' '); out.length = max - 1; out.push(fit(cv, rest, size, w, opt)); }
    return out;
}
/** Same as fit(), but keeps the letters: the news feeds are Turkish and the app font has Turkish glyphs. */
function fitRaw(cv, s, size, w, opt) {
    s = String(s || '');
    const o = Object.assign({ literal: true }, opt || {});
    if (cv.textWidth(s, size, o) <= w) return s;
    let lo = 0, hi = s.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cv.textWidth(s.slice(0, mid) + '...', size, o) <= w) lo = mid; else hi = mid - 1; }
    return s.slice(0, lo).replace(/\s+$/, '') + '...';
}
/** "350 m", "1.2 km": the radar card and its warning. */
function fmtDist(m) {
    if (typeof m !== 'number' || !isFinite(m)) return '';
    return m < 1000 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km';
}
/** Same as wrap(), but keeps Turkish letters (the news card). */
function wrapRaw(cv, s, size, w, max, opt) {
    const o = Object.assign({ literal: true }, opt || {});
    const words = String(s || '').split(/\s+/).filter(Boolean), out = [];
    let cur = '';
    words.forEach((word) => {
        const next = cur ? cur + ' ' + word : word;
        if (!cur || cv.textWidth(next, size, o) <= w) cur = next; else { out.push(cur); cur = word; }
    });
    if (cur) out.push(cur);
    if (max && out.length > max) { const rest = out.slice(max - 1).join(' '); out.length = max - 1; out.push(fitRaw(cv, rest, size, w, opt)); }
    return out;
}
/** Colours for a song without artwork, from its name (each song its own). */
function nameColours(seed) {
    let h = 0;
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
    const hue = h % 360, hsl = (hh, ss, ll) => {
        const a = ss * Math.min(ll, 1 - ll), f = (n) => { const k = (n + hh / 30) % 12; const v = Math.round(255 * (ll - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); return ('0' + v.toString(16)).slice(-2); };
        return '#' + f(0) + f(8) + f(4);
    };
    return { top: hsl(hue, 0.5, 0.24), bottom: hsl((hue + 35) % 360, 0.55, 0.08), glow: hsl((hue + 330) % 360, 0.7, 0.42), art1: hsl(hue, 0.6, 0.5), art2: hsl((hue + 45) % 360, 0.65, 0.28) };
}
function hexOf(rgb) {
    const c = (v) => ('0' + Math.max(0, Math.min(255, Math.round(v))).toString(16)).slice(-2);
    return '#' + c(rgb[0]) + c(rgb[1]) + c(rgb[2]);
}
/** Signed distance to a rounded rect (local helper for the cover mask). */
function rrDist(dx, dy, hw, hh, r) {
    const qx = Math.abs(dx) - (hw - r), qy = Math.abs(dy) - (hh - r);
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
    return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
}

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const guard = (name, fn) => function () {
            try { return fn.apply(this, arguments); } catch (e) { log.error('error in ' + name + ': ' + (e && e.stack || e)); return undefined; }
        };
        try {
            const net = http.client(ctx.dataDir);
            const request = (m, h, p, hd, b, max) => net.request(m, h, p, hd, b, max);
            /** The safe page area. With BMW's top strip shown, the kit centres the page and leaves its
             *  38 px tab row above the content; start there just under the strip instead of below a gap. */
            function workArea(cv) {
                const a = FS.area(cv), pl = cv.place;
                const hh = ctx.display && typeof ctx.display.headH === 'function' ? ctx.display.headH() : 0;
                if (!a.own || !pl || !pl.scale || !hh) return a;
                const top = Math.max(0, Math.ceil((hh - pl.oy) / pl.scale) + 2);
                return top < a.y ? Object.assign({}, a, { y: top, h: a.bottom - top }) : a;
            }
            const lyrics = new LyricsLib.Lyrics(request, log, 'BMW-HUBS/' + VERSION + ' (iDrive 7 head-unit app; ' + HOMEPAGE + ')', path.join(ctx.dataDir, 'lyrics'));
            const artwork = new ART.Artwork(request, log, undefined, { dir: path.join(ctx.dataDir, 'covers'), png: Png });
            const location = new LocationLib.Location(ctx.signals, log);
            const cameras = new CamerasLib.Cameras({
                request: request, dataDir: ctx.dataDir, log: log,
                location: function () { return location.state(); },
                online: function () { return net.online(); },
            });
            const translator = new TR.Translator((m, h, p, hd, b) => net.request(m, h, p, hd, b), log, ctx.dataDir, path.join(ctx.dataDir, 'lyrics'), LyricsLib.Lyrics.diskKey);
            const np = new NP.NowPlaying(ctx.signals, log, IFACES);
            const news = new NewsLib.News({ request: request, dataDir: ctx.dataDir, language: settings.get('language') }, log);
            const weather = new WeatherLib.Weather({ request: request, dataDir: ctx.dataDir, city: settings.get('weather_city') }, log);
            const match = new Match({ request: request, dataDir: ctx.dataDir }, log);
            const decodeImage = function (buf, ext) {
                if (ext === 'png' || (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) return Png.decode(buf);
                const im = decodeJpeg(buf, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 8, maxMemoryUsageInMB: 64 });
                return { w: im.width, h: im.height, data: im.data };
            };
            const slides = new GithubLib.GithubSlides({ request: request, dataDir: ctx.dataDir, log: log, decode: decodeImage });
            const photo = new DayPhoto.DayPhoto({ request: request, dataDir: ctx.dataDir, log: log, decode: decodeImage, resize: GithubLib.coverResize });
            // Inter (OFL), the open look-alike of Apple's SF Pro: data/fonts/, baked by tools/bake_fonts.py
            let F_BOLD = 'bold', F_MED = 'label';
            try {
                const dirs = [path.join(__dirname, 'fonts'), path.join(__dirname, 'data', 'fonts')];
                const src = pack.open(fs.existsSync(dirs[0] + '.pack') || fs.existsSync(dirs[0]) ? dirs[0] : dirs[1]);
                if (fonts.register('cl_bold', src.json('cl_bold.json'))) F_BOLD = 'cl_bold';
                if (fonts.register('cl_med', src.json('cl_med.json'))) F_MED = 'cl_med';
            } catch (e) { log.warn('fonts: ' + e.message); }
            log.info('fonts: ' + F_BOLD + ', ' + F_MED);

            // weather icons: white glyphs, uploaded once
            PaintIcon.NAMES.forEach((name, i) => record.setImage(ICON_ID + i, ICON_PX, ICON_PX, PaintIcon.paintIcon(name, ICON_PX, ICON_PX, [255, 255, 255, 255])));
            const iconId = (name) => ICON_ID + Math.max(0, PaintIcon.NAMES.indexOf(name));

            let cur = null;
            let clk = null;
            let idle = false;
            let startAt = Date.now();
            let toast = null;
            let catalog = { error: 'not read yet', hits: [], total: 0 };
            const lang = () => (settings.get('language') === 'en' ? 'en' : 'tr');
            const T = (tr, en) => (lang() === 'en' ? en : tr);
            const ago = (ms) => {
                if (!ms) return '';
                const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
                if (s < 60) return T('az önce', 'just now');
                if (s < 3600) return Math.floor(s / 60) + T(' dk önce', ' min ago');
                if (s < 86400) return Math.floor(s / 3600) + T(' sa önce', ' h ago');
                return Math.floor(s / 86400) + T(' gün önce', ' d ago');
            };
            const say = (text, ms) => { toast = { text: text, at: Date.now(), until: Date.now() + (ms || 3000) }; };
            const clockAt = (now) => clk.pos + (clk.playing ? Math.min(now - clk.at, HOLD_MS) : 0);
            const follow = () => {
                const t = np.track();
                if (!t) return;
                const key = t.title + '|' + t.artist;
                if (!cur || cur.key !== key) {
                    const last = cur ? cur.duration : 0;
                    cur = { key: key, title: t.title, artist: t.artist, album: t.album, duration: t.duration && t.duration !== last ? t.duration : 0, playing: true, since: Date.now(), lastLen: last };
                    clk = null; startAt = Date.now();
                    log.info('track: "' + t.title + '" by "' + t.artist + '" on "' + (t.album || '') + '" (' + Math.round((t.duration || 0) / 1000) + ' s) from ' + t.from);
                }
                if (t.duration && t.duration !== cur.duration) {
                    const fresh = t.duration !== cur.lastLen || (t.position != null && t.position < 20000 && (t.positionAt || Date.now()) > cur.since);
                    if (fresh) cur.duration = t.duration;
                }
                if (t.album) cur.album = t.album;
                if (t.cover) cur.cover = t.cover;
                const playing = t.direct ? !!t.playing : true;
                cur.playing = playing;
                if (t.position === null || t.position === undefined) return;
                const at = t.positionAt || Date.now();
                if (!clk) { clk = { pos: t.position, at: at, playing: playing, last: t.position }; return; }
                if (t.position === clk.last && playing === clk.playing) return;
                const predicted = clockAt(at), gap = t.position - predicted;
                if (!playing || !clk.playing || Math.abs(gap) > SNAP_MS) clk.pos = t.position;
                else clk.pos = predicted + gap * NUDGE;
                clk.at = at; clk.playing = playing; clk.last = t.position;
            };
            np.onChange(guard('change', follow));
            const lyricsNow = () => (!cur.duration && Date.now() - (cur.since || 0) < 3000 ? { state: 'loading' }
                : lyrics.get({ title: cur.title, artist: cur.artist, album: cur.album, duration: cur.duration }));
            const offset = () => Number(settings.get('offset')) || 0;
            const position = (now) => (clk ? clockAt(now || Date.now()) : (now || Date.now()) - startAt) + offset();

            /* artwork: uploaded to the renderer once per song */
            let lastArt = null;
            let artState = 'none';        // none | loading | ready | missing | error
            const slotVer = [null, null];
            const artFor = () => {
                if (!cur) { artState = 'none'; return null; }
                const a = artwork.get({ title: cur.title, artist: cur.artist, album: cur.album, cover: cur.cover });
                artState = a.state;
                if (a.state === 'loading' && Date.now() - (cur.since || 0) > 8000) artState = 'missing';
                if (artState !== 'ready') return (lastArt = null);
                lastArt = a;
                let k = slotVer.indexOf(a.ver);
                if (k < 0) {
                    k = back.a && back.a.ids === SLOTS[0] ? 1 : 0;
                    const sl = SLOTS[k];
                    record.setImage(sl.art, ART.ART_PX, ART.ART_PX, a.cover);
                    record.setImage(sl.bg, ART.BG_W, ART.BG_H, a.blur);
                    record.setImage(sl.bg2, ART.BG_W, ART.BG_H, a.blur2);
                    (a.blobs || []).forEach((b, i) => record.setImage(sl.blob + i, ART.BLOB_PX, ART.BLOB_PX, b));
                    slotVer[k] = a.ver;
                }
                a.ids = SLOTS[k];
                return a;
            };

            /* ---------- smooth changes ---------- */
            let back = { a: null, P: null, key: '' }, backPrev = null, backAt = 0;
            let busyUntil = 0, lastDrawAt = 0;
            const busy = (until) => { if (until > busyUntil) busyUntil = until; };

            /* ---------- GitHub gallery: the decoded pictures live in the renderer by id ---------- */
            let galleryAt = Date.now(), galleryKey = '';
            const slideVer = [];
            function uploadSlides() {
                const st = slides.state(), items = st.items || [];
                items.forEach((it, i) => {
                    if (i >= SLIDE_IDS.length || !it.data) return;
                    const key = it.sha + '|' + it.w + 'x' + it.h;
                    if (slideVer[i] !== key) { record.setImage(SLIDE_IDS[i], it.w, it.h, it.data); slideVer[i] = key; }
                });
                for (let i = items.length; i < SLIDE_IDS.length; i++) {
                    if (slideVer[i]) { record.dropImage(SLIDE_IDS[i]); slideVer[i] = null; }
                }
                const key = st.source + '|' + items.map((it) => it.sha).join(',');
                if (key !== galleryKey) { galleryKey = key; galleryAt = Date.now(); }
            }
            slides.onChange(guard('github slides', () => { uploadSlides(); busy(Date.now() + 300); }));

            /* ---------- photo of the day ---------- */
            let photoVer = 0;
            function uploadPhoto() {
                const st = photo.state();
                if (st.image && st.w && st.h && st.at !== photoVer) {
                    record.setImage(PHOTO_ID, st.w, st.h, st.image);
                    photoVer = st.at;
                } else if (!st.image && photoVer) {
                    record.dropImage(PHOTO_ID);
                    photoVer = 0;
                }
            }
            photo.onChange(guard('day photo', () => { uploadPhoto(); busy(Date.now() + 300); }));
            function setBack(a, P, now) {
                const key = a ? 'a' + a.ver : 'p' + (cur ? cur.title + '|' + cur.artist : '');
                if (key === back.key) { back.P = P; return; }
                backPrev = back.key ? back : null;
                back = { a: a, P: P, key: key }; backAt = now;
                busy(now + ART_FADE_MS);
            }
            const backFade = (now) => (backPrev ? easeOut((now - backAt) / ART_FADE_MS) : 1);

            /** A rounded, darkened copy of the cover's blurred backdrop, cached until the cover changes. */
            let coverLay = { key: '', id: 70 };
            function coverLayer(a, w, h) {
                if (!a || !a.blur) return 0;
                const key = a.ver + '|' + w + 'x' + h;
                if (coverLay.key === key) return coverLay.id;
                const c = new Canvas(w, h);
                c.drawImage(a.blur, ART.BG_W, ART.BG_H, 0, 0, w, h);
                c.fillRect(0, 0, w, h, '#00000055');
                c.gradientRect(0, 0, w, h, [[0, '#05070acc'], [0.5, '#05070a99'], [1, '#05070aee']]);
                const r = CARD_R, hw = w / 2, hh = h / 2;
                for (let py = 0; py < h; py++) {
                    for (let px = 0; px < w; px++) {
                        const dist = rrDist(px + 0.5 - hw, py + 0.5 - hh, hw, hh, r);
                        const cov = clamp(0.5 - dist, 0, 1);
                        const i = (py * w + px) * 4 + 3;
                        c.d[i] = Math.round(c.d[i] * cov);
                    }
                }
                record.setImage(coverLay.id, w, h, c.d);
                coverLay = { key: key, id: coverLay.id };
                return coverLay.id;
            }

            /* ---------- the page ---------- */
            try { ctx.hideButton('BTN_SETTINGS'); } catch (e) { /* older kit */ }
            function openSettings() {
                try {
                    // two ways in: the kit's refreshed state, and the HMI's own Settings action.
                    // (The bar button is hidden; its component is still the action the HMI knows.)
                    if (typeof ctx.openSettings === 'function') ctx.openSettings();
                    const b = ui.rhmi && ui.rhmi.getByName('BTN_SETTINGS');
                    if (b && b.emit) setTimeout(function () { try { b.emit('action', {}); } catch (e) { /* older */ } }, 250);
                    // if the renderer's surface stays in front of the HMI state, let the state show
                    setTimeout(function () {
                        try {
                            if (ui.isVisible && ui.isVisible('SETTINGS') && ctx.display && ctx.display.gpu) ctx.display.gpu.show(false);
                        } catch (e) { /* older kit */ }
                    }, 600);
                } catch (e) { log.warn('settings: ' + (e && e.message || e)); }
            }
            let probe = false;
            let page = 0, vpage = 0;
            /** Header tabs: the hub and Probe when it is enabled or open. Settings is on the weather card. */
            function headerTabs() {
                const tabs = [];
                if (settings.get('probe_tab') || probe) tabs.push(T('Merkez', 'Hub'), T('Prob', 'Probe'));
                return tabs;
            }
            const PAGES = {
                tr: ['Arabanın gönderdiği değerler', 'Katalogdaki medya arayüzleri', 'Abonelikler'],
                en: ['Values the car sends', 'Media interfaces in the catalog', 'Subscriptions'],
            };
            if (ctx.onTab) ctx.onTab(guard('tab', (i) => {
                if (headerTabs().length < 2) return;
                probe = i === 1;
                page = 0; vpage = 0;
            }));

            function pageBackdrop(cv, fullH) {
                // solid black behind everything: the cards, the BMW header and the home/back column
                // share one background, so no strip of the page shows beside the column
                cv.fillRect(0, -160, W, fullH + 320, '#000000');
            }

            /** The page plus BMW's home/back column are one black surface; only the HMI's own home
             *  and back icons are drawn over it. */
            function coverLeftColumn(cv, fullH) {
                const pl = cv.place;
                if (!pl || !pl.scale) return;
                const end = (FS.TOUCH_LEFT - pl.ox) / pl.scale;
                const start = -pl.ox / pl.scale;
                if (end > 0) cv.fillRect(start - 1, -160, end - start + 2, fullH + 320, '#000000');
            }

            function cardBorder(cv, x, y, w, h, accent) {
                // a visible neutral edge and a faint tint of the card's own accent just inside it
                cv.strokeRoundRect(x, y, w, h, CARD_R, 1.5, G.withAlpha(WHITE, 0.24));
                cv.strokeRoundRect(x + 1, y + 1, w - 2, h - 2, CARD_R - 1, 1, G.withAlpha(accent, 0.10));
            }

            function cardBase(cv, x, y, w, h, accent) {
                for (let k = 3; k >= 1; k--) cv.roundRect(x - k * 2, y + k * 2, w + k * 4, h + k * 2, CARD_R + k * 2, G.withAlpha('#000000', 0.12 + k * 0.03));
                cv.card(x, y, w, h, CARD_R, [[0, '#151b26'], [1, '#0a0d13']]);
                cardBorder(cv, x, y, w, h, accent);
            }

            function cardHead(cv, x, y, w, label, accent, right) {
                // a short accent bar and a white label; no rule across the card
                cv.roundRect(x + PAD, y + 24, 3, 14, 1.5, accent);
                cv.text(label, x + PAD + 13, y + 36, 12, G.withAlpha(WHITE, 0.94), { font: F_BOLD, spacing: 1.8, literal: true });
                if (right) cv.text(right, x + w - PAD, y + 36, 10, DIM, { font: F_MED, align: 'right', spacing: 1, literal: true });
            }

            function statusPill(cv, x, y, text, color) {
                const o = { font: F_BOLD, literal: true }, tw = cv.textWidth(text, 9, o), w = tw + 22;
                cv.roundRect(x - w, y, w, 18, 9, G.withAlpha(color, 0.13));
                cv.circle(x - w + 8, y + 9, 3, color);
                cv.text(text, x - w + 15, y + 12.5, 9, color, o);
            }

            /** The settings sliders in the media card's header: opens the HMI's Settings screen. */
            function settingsButton(cv, x, y, d) {
                const cx = x + d / 2, cy = y + d / 2, half = d * 0.27, on = G.withAlpha(WHITE, 0.62);
                cv.roundRect(x, y, d, d, d / 2, G.withAlpha(WHITE, 0.07));
                cv.strokeRoundRect(x, y, d, d, d / 2, 1, G.withAlpha(WHITE, 0.2));
                for (let i = 0; i < 3; i++) {
                    const yy = cy - d * 0.18 + i * d * 0.18, kx = cx + (i === 0 ? -half * 0.45 : i === 1 ? half * 0.4 : -half * 0.1);
                    cv.line(cx - half, yy, cx + half, yy, 1.4, G.withAlpha(WHITE, 0.5));
                    cv.circle(kx, yy, 2.2, on);
                }
                FS.button(cv, 'settings', x, y, d, d, openSettings, { r: d / 2, slop: 6 });
            }

            function newsStatus() {
                const st = news.status(net.online());
                if (st.fetching) return [T('GÜNCELLENİYOR', 'UPDATING'), ACCENT_NEWS];
                if (!st.online && st.count) return [T('ÖNBELLEK', 'CACHED'), '#ffb74d'];
                if (st.error && st.count) return [T('ÖNBELLEK', 'CACHED'), '#ffb74d'];
                if (!st.online && !st.count) return [T('ÇEVRİMDIŞI', 'OFFLINE'), '#ff8a80'];
                return [T('CANLI', 'LIVE'), '#76d49b'];
            }
            function weatherStatus(w) {
                if (!w) return net.online() ? [T('GÜNCELLENİYOR', 'UPDATING'), ACCENT_WEATHER] : [T('ÇEVRİMDIŞI', 'OFFLINE'), '#ff8a80'];
                if (!w.fresh) return [T('ÖNBELLEK', 'CACHED'), '#ffb74d'];
                return [net.online() ? T('CANLI', 'LIVE') : T('ÖNBELLEK', 'CACHED'), net.online() ? '#76d49b' : '#ffb74d'];
            }

            function drawNews(cv, x, y, w, h) {
                cardBase(cv, x, y, w, h, ACCENT_NEWS);
                const st = news.status(net.online()), items = news.current(5), right = newsStatus();
                cardHead(cv, x, y, w, T('HABERLER', 'NEWS'), ACCENT_NEWS, '');
                statusPill(cv, x + w - PAD, y + 22, right[0], right[1]);
                let ty = y + 78;
                if (!items.length) {
                    cv.text(st.fetching ? T('HABERLER ALINIYOR...', 'FETCHING HEADLINES...') : T('HENÜZ HABER YOK', 'NO HEADLINES YET'), x + PAD, ty + 40, 20, WHITE, { font: F_BOLD, literal: true });
                    wrapRaw(cv, st.fetching ? T('İlk cevaplar geliyor.', 'The first answers are on their way.') : T('Store uplink\'ini bir kez bağla; son haberler çevrimdışı sürüşler için burada kalsın.', 'Connect the Store uplink once and the latest headlines stay here for offline drives.'),
                        16, w - 2 * PAD, 4, { font: F_MED }).forEach((r, k) => cv.text(r, x + PAD, ty + 70 + k * 23, 16, DIM, { font: F_MED, literal: true }));
                    return;
                }
                const main = items[0];
                cv.text(main.category, x + PAD, ty, 10, ACCENT_NEWS, { font: F_BOLD, spacing: 1.5, literal: true });
                cv.text(main.source, x + w - PAD, ty, 10, DIM, { font: F_MED, align: 'right', spacing: 1, literal: true });
                ty += 38;
                const mainSize = 25, mainLH = Math.round(mainSize * LINE_HEIGHT);
                const rows = wrapRaw(cv, main.title, mainSize, w - 2 * PAD, 5, { font: F_BOLD });
                rows.forEach((r, k) => cv.text(r, x + PAD, ty + k * mainLH, mainSize, k === rows.length - 1 && rows.length === 5 ? G.withAlpha(WHITE, 0.88) : WHITE, { font: F_BOLD, literal: true }));
                ty += rows.length * mainLH + 16;
                cv.text(ago(main.published || st.fetchedAt), x + PAD, ty, 11, DIM, { font: F_MED, literal: true });
                cv.fillRect(x + PAD, ty + 18, w - 2 * PAD, 1, G.withAlpha(WHITE, 0.08));
                ty += 36;
                // four sub-headlines, one line each; the gap is distributed over the space left by the main story
                const bottom = y + h - 26, list = items.slice(1, 5);
                const catH = 20, lineH = 22;
                const gap = list.length ? Math.max(8, Math.min(20, Math.floor(((bottom - ty) - list.length * (catH + lineH)) / list.length))) : 0;
                list.forEach((it, k) => {
                    if (ty + catH + lineH > bottom) return;
                    if (k > 0) cv.fillRect(x + PAD, ty - 6, w - 2 * PAD, 1, G.withAlpha(WHITE, 0.06));
                    cv.text(it.category, x + PAD, ty, 9, ACCENT_NEWS, { font: F_BOLD, spacing: 1.3, literal: true });
                    ty += catH;
                    cv.text(wrapRaw(cv, it.title, 15, w - 2 * PAD, 1, { font: F_MED })[0] || '', x + PAD, ty, 15, G.withAlpha(WHITE, 0.62), { font: F_MED, literal: true });
                    ty += lineH + gap;
                });
                cv.text((st.count ? Math.min(news.index + 1, st.count) : 0) + ' / ' + st.count, x + PAD, y + h - 18, 10, DIM, { font: F_MED, literal: true });
            }

            /** Open the iDrive's own text entry for the GitHub image folder. */
            let spelling = false;
            function openGithubSpeller() {
                if (spelling) return;
                if (!ctx.app || typeof ctx.app.getUseCaseFactory !== 'function') {
                    say(T('Metin girişi bu araçta yok', 'Text entry is not available on this car'), 5000);
                    return;
                }
                spelling = true;
                spell(ctx.app, T('GitHub görselleri', 'GitHub images')).then(function (text) {
                    spelling = false;
                    if (text === null) return;
                    const norm = GithubLib.normalize(text);
                    if (!GithubLib.parse(norm)) {
                        say(T('Geçerli bir GitHub adresi değil', 'Not a valid GitHub address'), 5000);
                        return;
                    }
                    settings.set('slides_github', norm);
                    slides.sync();
                    say(T('GitHub adresi kaydedildi', 'GitHub address saved'), 4000);
                }).catch(function (e) {
                    spelling = false;
                    log.warn('github speller: ' + (e && e.message));
                    say(T('Metin girişi açılamadı', 'Could not open text entry'), 5000);
                });
            }

            /** The news column's second card: images from the GitHub folder set in Settings. */
            function drawGithubSlides(cv, x, y, w, h, now) {
                cardBase(cv, x, y, w, h, ACCENT_GALLERY);
                cardHead(cv, x, y, w, T('GITHUB GALERİSİ', 'GITHUB GALLERY'), ACCENT_GALLERY, '');
                const st = slides.state(), items = st.items || [], n = items.length;
                const age = st.fetchedAt ? Math.max(0, Date.now() - st.fetchedAt) : 0;
                const cached = !!st.error || !st.fetchedAt || age > 6 * 3600 * 1000;
                const pill = st.status === 'off' ? [T('AYAR YOK', 'NOT SET'), DIM]
                    : st.status === 'loading' && !n ? [T('YÜKLENİYOR', 'LOADING'), ACCENT_GALLERY]
                        : st.status === 'error' ? [T('HATA', 'ERROR'), '#ff8a65']
                            : n ? [cached ? T('ÖNBELLEK', 'CACHED') : T('CANLI', 'LIVE'), cached ? '#ffb74d' : '#76d49b']
                                : [T('GÖRSEL YOK', 'NO IMAGES'), DIM];
                statusPill(cv, x + w - PAD, y + 22, pill[0], pill[1]);
                const ix = x + PAD, iw = w - 2 * PAD, iy = y + 64;
                galleryButtonRect = null;

                if (!n) {
                    const button = (key, label, fn) => {
                        const bw = Math.min(250, iw - 40), bh = 42, bx = x + (w - bw) / 2, by = y + h - 108;
                        cv.roundRect(bx, by, bw, bh, 21, G.withAlpha(ACCENT_GALLERY, 0.13));
                        cv.strokeRoundRect(bx, by, bw, bh, 21, 1, G.withAlpha(ACCENT_GALLERY, 0.45));
                        cv.text(label, bx + bw / 2, by + 27, 11, ACCENT_GALLERY, { font: F_BOLD, align: 'center', spacing: 1.2, literal: true });
                        FS.button(cv, key, bx, by, bw, bh, guard('github ' + key, fn), { r: 21, slop: 6 });
                        galleryButtonRect = { x: bx, y: by, w: bw, h: bh };
                    };
                    if (st.status === 'loading') {
                        drawSpinner(cv, ix + iw / 2, iy + 100, 22, ACCENT_GALLERY);
                        cv.text(T('GÖRSELLER ALINIYOR...', 'LOADING IMAGES...'), x + w / 2, iy + 168, 16, G.withAlpha(WHITE, 0.6), { font: F_BOLD, align: 'center', literal: true });
                        busy(now + 200);
                    } else if (st.status === 'off') {
                        cv.text(fitRaw(cv, T('GITHUB ADRESİ EKLE', 'ADD A GITHUB ADDRESS'), 24, iw, { font: F_BOLD }), x + w / 2, iy + 34, 24, WHITE, { font: F_BOLD, align: 'center', literal: true });
                        cv.text(T('Ayarlar > GitHub görselleri', 'Settings > GitHub images'), x + w / 2, iy + 63, 12, DIM, { font: F_MED, align: 'center', literal: true });
                        cv.text('github.com/owner/repo/tree/main/folder', x + w / 2, iy + 84, 10, G.withAlpha(WHITE, 0.3), { font: F_MED, align: 'center', literal: true });
                        button('github-set', T('ADRES GİR', 'SET ADDRESS'), openGithubSpeller);
                    } else if (st.status === 'error' || st.error) {
                        cv.text(T('GITHUB\'A ULAŞILAMIYOR', 'CAN\'T REACH GITHUB'), x + w / 2, iy + 34, 22, WHITE, { font: F_BOLD, align: 'center', literal: true });
                        cv.text(fitRaw(cv, st.error || '', 11, iw, { font: F_MED }), x + w / 2, iy + 64, 11, G.withAlpha(WHITE, 0.45), { font: F_MED, align: 'center', literal: true });
                        button('github-retry', T('TEKRAR DENE', 'TRY AGAIN'), function () { slides.sync(); });
                    } else {
                        cv.text(T('GÖRSEL YOK', 'NO IMAGES'), x + w / 2, iy + 34, 22, WHITE, { font: F_BOLD, align: 'center', literal: true });
                        cv.text(T('Bu klasörde JPG veya PNG bulunamadı.', 'No JPG or PNG in this folder.'), x + w / 2, iy + 64, 12, G.withAlpha(WHITE, 0.45), { font: F_MED, align: 'center', literal: true });
                        button('github-set', T('ADRESİ DEĞİŞTİR', 'CHANGE ADDRESS'), openGithubSpeller);
                    }
                    return;
                }

                const ih = Math.max(140, Math.min(336, h - 150));
                const cycle = Math.max(0, now - galleryAt);
                const idx = Math.floor(cycle / SLIDE_MS) % n;
                const local = cycle % SLIDE_MS;
                const fade = Math.min(1, local / SLIDE_FADE_MS);
                const first = cycle < SLIDE_MS;
                const drawOne = (i, alpha) => {
                    if (!slideVer[i]) {
                        cv.fade(alpha);
                        cv.roundRect(ix, iy, iw, ih, 14, G.withAlpha(WHITE, 0.04));
                        cv.fade(1);
                        return;
                    }
                    const sc = Math.max(iw / items[i].w, ih / items[i].h), dw = items[i].w * sc, dh = items[i].h * sc;
                    cv.fade(alpha);
                    cv.image(SLIDE_IDS[i], ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
                    cv.fade(1);
                };
                cv.clip(ix, iy, iw, ih);
                drawOne(idx, 1);
                if (!first && local < SLIDE_FADE_MS && n > 1) drawOne((idx + n - 1) % n, 1 - fade);
                cv.noclip();
                cv.strokeRoundRect(ix, iy, iw, ih, 14, 1, G.withAlpha(WHITE, 0.10));
                const capY = iy + ih + 18;
                cv.text(fitRaw(cv, items[idx].name, 11, iw - 72, { font: F_MED }), ix, capY, 11, G.withAlpha(WHITE, 0.68), { font: F_MED, literal: true });
                cv.text((idx + 1) + ' / ' + n, ix + iw, capY, 10, G.withAlpha(WHITE, 0.35), { font: F_MED, align: 'right', literal: true });
                const seg = (iw - (n - 1) * 6) / n;
                for (let i = 0; i < n; i++) cv.roundRect(ix + i * (seg + 6), y + h - 34, seg, 3, 1.5, i === idx ? ACCENT_GALLERY : G.withAlpha(WHITE, 0.16));
            }

            function drawLyrics(cv, x, y, w, h, now) {
                const st = lyricsNow();
                if (settings.get('translation') !== 'off') translator.want(cur, st, net.online());
                if (st.state === 'synced' && st.lines.length) {
                    const p = position(now) + LEAD_MS, i = LyricsLib.lineAt(st.lines, p);
                    const size = ({ small: 25, medium: 29, large: 33, huge: 37 })[settings.get('lyrics_size')] || 29;
                    const lh = Math.round(size * LINE_HEIGHT), psize = Math.round(size * 0.66), nsize = Math.round(size * 0.72);
                    let at = y;
                    if (i > 0) {
                        cv.text(fit(cv, st.lines[i - 1].text, psize, Math.round(w * 0.8)), x, at + psize, psize, G.withAlpha(WHITE, 0.23), { font: F_MED, literal: true });
                        at += Math.round(psize * 1.6);
                    }
                    if (i >= 0) {
                        const rows = wrap(cv, st.lines[i].text, size, w, 2, { font: F_BOLD });
                        if (rows.length) rows.forEach((r, k) => cv.text(r, x, at + size + k * lh, size, WHITE, { font: F_BOLD, literal: true }));
                        else cv.text('· · ·', x, at + size, size, G.withAlpha(WHITE, 0.32), { font: F_BOLD, literal: true });
                        at += Math.max(1, rows.length) * lh + 12;
                        const mode = settings.get('translation') || 'en', ln = st.lines[i];
                        const sub = mode !== 'off' && (mode === 'ro' || mode === 'both') && ln.ro ? ln.ro
                            : mode !== 'off' && (mode === 'en' || mode === 'both') && ln.tr ? ln.tr : '';
                        if (sub) { cv.text(fit(cv, sub, 15, w), x, at + 14, 15, G.withAlpha(WHITE, 0.5), { font: F_MED, literal: true }); at += 26; }
                        at += 8;
                    } else {
                        cv.text('...', x, at + size, size, G.withAlpha(WHITE, 0.35), { font: F_BOLD, literal: true });
                        at += Math.round(size * 1.55);
                    }
                    for (let j = Math.max(0, i + 1); j < Math.min(st.lines.length, i + 4); j++) {
                        if (at > y + h - 12) break;
                        const rows = wrap(cv, st.lines[j].text, nsize, w, 1, { font: F_MED });
                        rows.forEach((r, k) => cv.text(r, x, at + nsize + k * Math.round(nsize * 1.5), nsize, G.withAlpha(WHITE, 0.36), { font: F_MED, literal: true }));
                        at += rows.length * Math.round(nsize * 1.5) + 14;
                    }
                    return;
                }
                if (st.state === 'plain') {
                    cv.text(T('SÖZLER (SENKRON DEĞİL)', 'LYRICS (NOT SYNCED)'), x, y + 16, 9, DIM, { font: F_BOLD, spacing: 1.5, literal: true });
                    st.text.filter(Boolean).slice(0, 4).forEach((s, k) => cv.text(fit(cv, s, 19, w), x, y + 48 + k * 29, 19, G.withAlpha(WHITE, k ? 0.5 : 0.9), { font: F_MED, literal: true }));
                    return;
                }
                const msg = st.state === 'loading' ? T('Şarkı sözleri aranıyor...', 'Finding the lyrics...')
                    : st.state === 'none' ? T('Bu şarkı için söz yok', 'No lyrics for this song')
                        : st.state === 'instrumental' ? T('Enstrümantal', 'Instrumental')
                            : st.state === 'undrawable' ? T('Bu yazı tipiyle çizilemeyen sözler', 'Lyrics in letters this app cannot draw')
                                : T('Sözlere ulaşılamıyor', 'Can\'t reach the lyrics');
                cv.text(msg, x, y + 30, 22, G.withAlpha(WHITE, 0.55), { font: F_BOLD, literal: true });
                if (st.state === 'error' || st.state === 'none') cv.text(net.online() ? T('LRCLIB henüz cevap vermedi; tekrar deneyecek.', 'LRCLIB has no answer yet; it will try again.') : T('Çevrimdışı: Store uplink\'i geri gelince sözler yeniden görünür.', 'Offline: the lyrics show again when the Store uplink is back.'),
                    x, y + 58, 15, G.withAlpha(WHITE, 0.3), { font: F_MED, literal: true });
            }

            /** The media column's second card: Wikimedia Commons' picture of the day. */
            function drawPhotoPage(cv, x, y, w, h, now) {
                cardBase(cv, x, y, w, h, ACCENT_PHOTO);
                cardHead(cv, x, y, w, T('GÜNÜN FOTOĞRAFI', 'PHOTO OF THE DAY'), ACCENT_PHOTO, '');
                const st = photo.state();
                const live = st.at && !st.error && Date.now() - st.at < 12 * 60 * 60 * 1000;
                const pill = st.status === 'error' ? [T('HATA', 'ERROR'), '#ff8a65'] : (st.status === 'loading' || st.loading) && !st.image ? [T('YÜKLENİYOR', 'LOADING'), ACCENT_PHOTO] : live ? [T('CANLI', 'LIVE'), '#76d49b'] : [T('ÖNBELLEK', 'CACHED'), '#ffb74d'];
                statusPill(cv, x + w - PAD, y + 22, pill[0], pill[1]);
                const ix = x + PAD, iw = w - 2 * PAD, iy = y + 64, ih = Math.max(150, Math.min(300, h - 158));
                if (!st.image) {
                    if (st.status === 'loading' || st.loading) {
                        drawSpinner(cv, ix + iw / 2, iy + ih / 2 - 10, 22, ACCENT_PHOTO);
                        cv.text(T('FOTOĞRAF ALINIYOR...', 'LOADING PHOTO...'), x + w / 2, iy + ih / 2 + 38, 14, G.withAlpha(WHITE, 0.55), { font: F_BOLD, align: 'center', literal: true });
                        busy(now + 200);
                    } else {
                        cv.text(T('FOTOĞRAF YOK', 'NO PHOTO'), x + w / 2, iy + 80, 22, G.withAlpha(WHITE, 0.55), { font: F_BOLD, align: 'center', literal: true });
                        cv.text(fitRaw(cv, st.error || T('Wikimedia Commons yanıtı bekleniyor.', 'Waiting for the Wikimedia Commons answer.'), 11, iw, { font: F_MED }), x + w / 2, iy + 110, 11, G.withAlpha(WHITE, 0.4), { font: F_MED, align: 'center', literal: true });
                    }
                    return;
                }
                if (photoVer !== st.at) uploadPhoto();
                const sc = Math.max(iw / st.w, ih / st.h), dw = st.w * sc, dh = st.h * sc;
                cv.clip(ix, iy, iw, ih);
                cv.image(PHOTO_ID, ix + (iw - dw) / 2, iy + (ih - dh) / 2, dw, dh);
                cv.noclip();
                cv.strokeRoundRect(ix, iy, iw, ih, 14, 1, G.withAlpha(WHITE, 0.12));
                const cap = st.caption || st.file || '';
                const cy = iy + ih + 20;
                wrapRaw(cv, cap, 12, iw, 2, { font: F_MED }).forEach((line, i) => cv.text(line, ix, cy + i * 18, 12, G.withAlpha(WHITE, i ? 0.55 : 0.78), { font: F_MED, literal: true }));
                cv.text('WIKIMEDIA COMMONS' + (st.date ? ' · ' + String(st.date).replace(/\s+\d\d:\d\d:\d\d.*$/, '') : ''), ix, y + h - 18, 8, G.withAlpha(WHITE, 0.24), { font: F_MED, spacing: 1, literal: true });
            }

            /** The media column's second card: a fuller lyrics page. */
            function drawLyricsPage(cv, x, y, w, h, now) {
                cardBase(cv, x, y, w, h, ACCENT_MEDIA);
                cardHead(cv, x, y, w, T('SÖZLER', 'LYRICS'), ACCENT_MEDIA, '');
                if (!cur) {
                    cv.text(T('ŞARKI YOK', 'NO SONG'), x + PAD, y + 120, 24, G.withAlpha(WHITE, 0.55), { font: F_BOLD, literal: true });
                    return;
                }
                cv.text(fit(cv, cur.title, 26, w - 2 * PAD, { font: F_BOLD }), x + PAD, y + 84, 26, WHITE, { font: F_BOLD, literal: true });
                cv.text(fit(cv, cur.artist || '', 15, w - 2 * PAD, { font: F_MED }), x + PAD, y + 108, 15, G.withAlpha(WHITE, 0.56), { font: F_MED, literal: true });
                drawLyrics(cv, x + PAD, y + 136, w - 2 * PAD - 10, h - 160, now);
            }

            /** The standard cover when the song's own artwork is missing: a small BMW HUBS record. */
            function drawDefaultCover(cv, x, y, s) {
                const cx = x + s / 2, cy = y + s / 2, r = s * 0.30;
                cv.card(x, y, s, s, 14, [[0, '#1b2130'], [1, '#0a0d14']]);
                cv.circle(cx, cy, r, G.withAlpha(WHITE, 0.045));
                cv.arc(cx, cy, r - 2, r, 0, 360, G.withAlpha(WHITE, 0.10));
                cv.arc(cx, cy, r * 0.72, r * 0.72 + 2, 0, 360, G.withAlpha(WHITE, 0.09));
                cv.arc(cx, cy, r * 0.48, r * 0.48 + 2, 0, 360, G.withAlpha(WHITE, 0.08));
                cv.circle(cx, cy, s * 0.055, ACCENT_MEDIA);
                cv.circle(cx, cy, s * 0.018, '#0a0d14');
                cv.text('BMW HUBS', cx, y + s - 13, 8, G.withAlpha(WHITE, 0.42), { font: F_BOLD, align: 'center', spacing: 1.5, literal: true });
            }

            /** A loading ring over the standard cover while the artwork lookup is running. */
            function drawSpinner(cv, cx, cy, r, accent) {
                cv.circle(cx, cy, r + 12, G.withAlpha('#000000', 0.55));
                cv.arc(cx, cy, r - 2, r, 0, 360, G.withAlpha(WHITE, 0.16));
                const a0 = (Date.now() / 5) % 360;
                cv.arc(cx, cy, r - 2, r, a0, a0 + 250, accent || ACCENT_MEDIA);
            }

            function drawMedia(cv, x, y, w, h, now) {
                cardBase(cv, x, y, w, h, ACCENT_MEDIA);
                const a = artFor(), P = cur ? nameColours(cur.title + cur.artist) : nameColours('BMW HUBS');
                const bgImg = coverLayer(a, w, h);
                if (bgImg) {
                    cv.image(bgImg, x, y, w, h);
                    cardBorder(cv, x, y, w, h, ACCENT_MEDIA);
                }
                cardHead(cv, x, y, w, T('ŞİMDİ ÇALIYOR', 'NOW PLAYING'), ACCENT_MEDIA, '');
                if (cur) {
                    const playing = !clk ? T('ZAMANLI', 'TIMED') : (cur.playing ? T('ÇALIYOR', 'PLAYING') : T('DURAKLADI', 'PAUSED'));
                    statusPill(cv, x + w - PAD, y + 22, playing, cur.playing || !clk ? '#76d49b' : '#ffb74d');
                }
                if (!cur) {
                    cv.text(T('Şu anda çalan yok', 'Nothing playing'), x + PAD, y + 115, 34, WHITE, { font: F_BOLD, literal: true });
                    wrapRaw(cv, T('Telefonunda bir şarkı başlat: CarPlay veya Android Auto ile ya da Bluetooth ile herhangi bir uygulama. Kapak ve sözler burada görünür.', 'Play a song on your phone: over CarPlay or Android Auto, or any app over Bluetooth. The cover and lyrics show here.'),
                        19, w - 2 * PAD, 3, { font: F_MED }).forEach((r, k) => cv.text(r, x + PAD, y + 150 + k * 29, 19, G.withAlpha(WHITE, 0.55), { font: F_MED, literal: true }));
                    cv.text(T('HABERLER  ·  HAVA  ·  TAKVİM', 'NEWS  ·  WEATHER  ·  CALENDAR'), x + PAD, y + h - 22, 9, G.withAlpha(WHITE, 0.25), { font: F_BOLD, spacing: 2, literal: true });
                    return;
                }
                const S = 174, cx = x + PAD, cy = y + 62;
                for (let k = 1; k <= 5; k++) cv.roundRect(cx - k * 3, cy + 6 + k, S + k * 6, S + k * 2, 16 + k * 3, G.withAlpha('#000000', 0.07));
                const sl = ids(a);
                if (a) cv.image(sl.art, cx, cy, S, S);
                else {
                    drawDefaultCover(cv, cx, cy, S);
                    if (artState === 'loading') { drawSpinner(cv, cx + S / 2, cy + S / 2, S * 0.13); busy(now + 200); }
                }
                const tx = cx + S + 24, tw = x + w - PAD - tx;
                cv.text(fit(cv, cur.title, 32, tw, { font: F_BOLD }), tx, cy + 46, 32, WHITE, { font: F_BOLD, literal: true });
                cv.text(fit(cv, cur.artist || '', 21, tw, { font: F_MED }), tx, cy + 78, 21, G.withAlpha(WHITE, 0.66), { font: F_MED, literal: true });
                if (cur.album) cv.text(fit(cv, cur.album, 15, tw, { font: F_MED }), tx, cy + 104, 15, G.withAlpha(WHITE, 0.38), { font: F_MED, literal: true });
                const coverNote = a
                    ? (net.online() ? T('KAPAK: ARAÇ / APPLE / DEEZER / MUSICBRAINZ', 'COVER: CAR / APPLE / DEEZER / MUSICBRAINZ') : T('KAPAK: ÖNBELLEK', 'COVER: CACHED'))
                    : (artState === 'loading' ? T('KAPAK ARANIYOR...', 'FINDING COVER...') : T('KAPAK YOK', 'NO COVER'));
                cv.text(coverNote, tx, cy + 140, 8, G.withAlpha(WHITE, 0.25), { font: F_MED, spacing: 1, literal: true });
                // lyrics, under the cover
                const lx = x + PAD, ly = cy + S + 32, lw = w - 2 * PAD, lh = h - (ly - y) - 54;
                cv.clip(lx - 2, ly - 8, lw + 4, lh + 8);
                drawLyrics(cv, lx, ly, lw - 10, lh, now);
                cv.noclip();
                // progress
                const pos = Math.max(0, position(now) - offset()), dur = cur.duration || 0, py = y + h - 44;
                cv.roundRect(lx, py, lw, 5, 2.5, G.withAlpha(WHITE, 0.18));
                if (dur) cv.roundRect(lx, py, Math.max(5, Math.min(1, pos / dur) * lw), 5, 2.5, G.withAlpha(WHITE, 0.92));
                cv.text(mmss(pos), lx, py + 24, 12, G.withAlpha(WHITE, 0.5), { font: F_MED, literal: true });
                if (dur) cv.text('-' + mmss(dur - pos), lx + lw, py + 24, 12, G.withAlpha(WHITE, 0.5), { font: F_MED, align: 'right', literal: true });
            }

            function drawCalendar(cv, x, y, w, d) {
                const grid = Clock.monthGrid(d.year, d.month, d), cw = w / 7, rh = 18;
                cv.text(Clock.monthText(d, lang()).toUpperCase(), x, y, 12, WHITE, { font: F_BOLD, spacing: 1.2, literal: true });
                Clock.dayHeads(lang()).forEach((t, i) => cv.text(t, x + cw * i + cw / 2, y + 20, 9, G.withAlpha(WHITE, 0.35), { font: F_MED, align: 'center', literal: true }));
                grid.forEach((c, i) => {
                    const gx = x + cw * (i % 7) + cw / 2, gy = y + 34 + Math.floor(i / 7) * rh;
                    if (c.other) { cv.text(String(c.day), gx, gy + 12, 10, G.withAlpha(WHITE, 0.16), { font: F_MED, align: 'center', literal: true }); return; }
                    if (c.today) cv.circle(gx, gy + 5, 10, G.withAlpha(ACCENT_WEATHER, 0.22));
                    cv.text(String(c.day), gx, gy + 12, 10, c.today ? ACCENT_WEATHER : G.withAlpha(WHITE, 0.72), { font: c.today ? F_BOLD : F_MED, align: 'center', literal: true });
                });
            }

            let matchLogoRef = { gs: null, opp: null };
            let weatherGearRect = null, galleryButtonRect = null;
            function drawMatchLogo(cv, side, x, y, size, abbr) {
                const buf = match.logo(side), id = side === 'gs' ? 150 : 151;
                if (buf) {
                    if (matchLogoRef[side] !== buf) { record.setImage(id, 52, 52, buf); matchLogoRef[side] = buf; }
                    cv.image(id, x, y, size, size);
                    return;
                }
                matchLogoRef[side] = null;
                cv.circle(x + size / 2, y + size / 2, size / 2, G.withAlpha(ACCENT_WEATHER, 0.14));
                const text = String(abbr || (side === 'gs' ? 'GS' : T('RAKIP', 'OPP'))).slice(0, 3).toUpperCase();
                cv.text(text, x + size / 2, y + size / 2 + 4, 10, WHITE, { font: F_BOLD, align: 'center', literal: true });
            }

            /** A flat match strip inside the weather card: no nested card, just the score row. */
            function drawMatch(cv, x, y, w) {
                const pX = x + PAD, pW = w - 2 * PAD, top = y + 238;
                cv.fillRect(pX, top, pW, 1, G.withAlpha(WHITE, 0.08));
                cv.text(T('MAÇ', 'MATCH'), pX, top + 20, 9, ACCENT_WEATHER, { font: F_BOLD, spacing: 1.5, literal: true });
                const sc = match.data(), S = 44, ly = top + 28;
                drawMatchLogo(cv, 'gs', pX + 6, ly, S, sc.gsAbbr);
                drawMatchLogo(cv, 'opp', pX + pW - 6 - S, ly, S, sc.oppAbbr);
                cv.text(sc.score, pX + pW / 2, ly + 31, 38, WHITE, { font: F_BOLD, align: 'center', literal: true });
                const info = sc.info || (sc.away === 'NO MATCH' ? T('MAÇ YOK', 'NO MATCH') : '');
                if (info) cv.text(info, pX + pW / 2, ly + S + 18, 11, ACCENT_WEATHER, { font: F_MED, align: 'center', spacing: 0.8, literal: true });
            }

            /** The weather column's second card: the month calendar. */
            function drawCalendarPage(cv, x, y, w, h, now) {
                cardBase(cv, x, y, w, h, ACCENT_WEATHER);
                cardHead(cv, x, y, w, T('TAKVİM', 'CALENDAR'), ACCENT_WEATHER, '');
                const wd = weather.state();
                const d = Clock.local(Clock.offsetMinutes(settings.get('time_zone'), wd), now);
                cv.text(Clock.monthText(d, lang()).toUpperCase(), x + PAD, y + 86, 22, WHITE, { font: F_BOLD, spacing: 1.2, literal: true });
                cv.text(fit(cv, Clock.dateText(d, lang()), 11, w - 2 * PAD - 150), x + w - PAD, y + 86, 11, DIM, { font: F_MED, align: 'right', literal: true });
                const grid = Clock.monthGrid(d.year, d.month, d), cw = (w - 2 * PAD) / 7, rh = 32;
                Clock.dayHeads(lang()).forEach((t, i) => cv.text(t, x + PAD + cw * i + cw / 2, y + 122, 11, G.withAlpha(WHITE, 0.35), { font: F_MED, align: 'center', literal: true }));
                grid.forEach((c, i) => {
                    const gx = x + PAD + cw * (i % 7) + cw / 2, gy = y + 144 + Math.floor(i / 7) * rh;
                    if (c.other) { cv.text(String(c.day), gx, gy + 16, 12, G.withAlpha(WHITE, 0.16), { font: F_MED, align: 'center', literal: true }); return; }
                    if (c.today) cv.circle(gx, gy + 7, 16, G.withAlpha(ACCENT_WEATHER, 0.20));
                    cv.text(String(c.day), gx, gy + 16, 14, c.today ? ACCENT_WEATHER : G.withAlpha(WHITE, 0.74), { font: c.today ? F_BOLD : F_MED, align: 'center', literal: true });
                });
            }

            /** The radar block in the weather card, in the place of the old traffic-light indicator. */
            function drawRadarBlock(cv, x, y, w, h, now) {
                const pX = x + PAD, pW = w - 2 * PAD, top = y + 340;
                const st = location.state(), cs = cameras.state(st), near = cs.nearest || [];
                const enabled = settings.get('speed_cameras') !== false;
                let pill = [T('KAPALI', 'OFF'), DIM];
                if (enabled) {
                    if (!st.valid) pill = [T('GPS YOK', 'NO GPS'), '#ffb74d'];
                    else if (cs.loading) pill = [T('GÜNCELLENİYOR', 'UPDATING'), ACCENT_RADAR];
                    else if (cs.status === 'error') pill = [T('HATA', 'ERROR'), '#ff8a65'];
                    else if (cs.status === 'offline' || cs.status === 'cached') pill = [T('ÖNBELLEK', 'CACHED'), '#ffb74d'];
                    else if (cs.count) pill = [T('CANLI', 'LIVE'), '#76d49b'];
                    else pill = [T('VERİ YOK', 'NO DATA'), DIM];
                }
                cv.fillRect(pX, top, pW, 1, G.withAlpha(WHITE, 0.08));
                cv.text(T('RADAR', 'SPEED CAMERAS'), pX, top + 16, 9, ACCENT_RADAR, { font: F_BOLD, spacing: 1.5, literal: true });
                statusPill(cv, pX + pW, top + 12, pill[0], pill[1]);
                if (!enabled) {
                    cv.text(T('RADAR UYARILARI KAPALI', 'RADAR WARNINGS OFF'), pX, top + 43, 18, G.withAlpha(WHITE, 0.55), { font: F_BOLD, literal: true });
                    cv.text(T('Ayarlar > Hava durumu', 'Settings > Weather & clock'), pX, top + 63, 10, G.withAlpha(WHITE, 0.35), { font: F_MED, literal: true });
                    return;
                }
                if (!st.valid) {
                    cv.text(T('GPS FIX YOK', 'NO GPS FIX'), pX, top + 43, 18, G.withAlpha(WHITE, 0.55), { font: F_BOLD, literal: true });
                    cv.text(T('Konum gelince 50 km çevresindeki radarlar alınır.', 'Cameras within 50 km load when the car has a position.'), pX, top + 63, 10, G.withAlpha(WHITE, 0.35), { font: F_MED, literal: true });
                    return;
                }
                if (!near.length) {
                    cv.text(T('YAKINDA RADAR YOK', 'NO CAMERAS NEARBY'), pX, top + 43, 18, G.withAlpha(WHITE, 0.5), { font: F_BOLD, literal: true });
                    cv.text(T('50 km içinde sabit radar bulunamadı.', 'No fixed camera within 50 km.'), pX, top + 63, 10, G.withAlpha(WHITE, 0.35), { font: F_MED, literal: true });
                } else {
                    near.slice(0, 2).forEach((r, i) => {
                        const c = r.cam, hot = r.dist <= CamerasLib.ALERT_M, ry = top + 35 + i * 30;
                        cv.text(fmtDist(r.dist), pX, ry + 15, i === 0 ? 18 : 15, hot ? ACCENT_RADAR : WHITE, { font: F_BOLD, literal: true });
                        cv.text(c.limit || '—', pX + 86, ry + 15, 13, c.limit ? ACCENT_RADAR : DIM, { font: F_BOLD, literal: true });
                        cv.text(fitRaw(cv, c.name || T('Sabit radar', 'Fixed camera'), 10, pW - 132, { font: F_MED }), pX + 128, ry + 14, 10, G.withAlpha(WHITE, 0.65), { font: F_MED, literal: true });
                    });
                }
                cv.text((cs.radius ? Math.round(cs.radius / 1000) + ' KM' : '50 KM') + ' · © OSM', pX + pW, y + h - 18, 8, G.withAlpha(WHITE, 0.22), { font: F_MED, align: 'right', spacing: 0.8, literal: true });
            }

            /** The weather column's third card: the next hours and the five-day forecast. */
            function drawForecastPage(cv, x, y, w, h, now) {
                cardBase(cv, x, y, w, h, ACCENT_WEATHER);
                cardHead(cv, x, y, w, T('HAVA TAHMİNİ', 'FORECAST'), ACCENT_WEATHER, '');
                const wd = weather.state();
                const pX = x + PAD, pW = w - 2 * PAD;
                if (!wd) {
                    cv.text(T('TAHMİN YOK', 'NO FORECAST'), x + w / 2, y + 120, 22, G.withAlpha(WHITE, 0.55), { font: F_BOLD, align: 'center', literal: true });
                    cv.text(T('Open-Meteo yanıtı bekleniyor.', 'Waiting for the Open-Meteo answer.'), x + w / 2, y + 150, 12, G.withAlpha(WHITE, 0.4), { font: F_MED, align: 'center', literal: true });
                    return;
                }
                let ty = y + 76;
                const hourly = wd.hourly;
                if (hourly && hourly.time && hourly.time.length) {
                    cv.text(T('SAATLIK', 'HOURLY'), pX, ty + 10, 9, G.withAlpha(WHITE, 0.35), { font: F_BOLD, spacing: 1.4, literal: true });
                    const nowKey = wd.now ? String(wd.now).slice(0, 13) : '';
                    let at = 0;
                    for (let i = 0; i < hourly.time.length; i++) { if (!nowKey || String(hourly.time[i]).slice(0, 13) >= nowKey) { at = i; break; } }
                    const slots = [];
                    for (let i = 0; i < 6 && at + i * 3 < hourly.time.length; i++) {
                        const k = at + i * 3;
                        slots.push({ at: hourly.time[k], temp: hourly.temp[k], code: hourly.code[k], pop: hourly.pop[k], isDay: hourly.isDay[k] });
                    }
                    const sw = pW / Math.max(1, slots.length);
                    slots.forEach((s, i) => {
                        const cx = pX + sw * (i + 0.5);
                        cv.text(String(s.at).slice(11, 16), cx, ty + 31, 11, G.withAlpha(WHITE, 0.55), { font: F_MED, align: 'center', literal: true });
                        cv.image(iconId(WeatherLib.iconOf(s.code, s.isDay)), cx - 14, ty + 39, 28, 28);
                        cv.text(Math.round(s.temp) + '°', cx, ty + 88, 18, WHITE, { font: F_BOLD, align: 'center', literal: true });
                        if (s.pop !== null && s.pop > 0) cv.text('%' + Math.round(s.pop), cx, ty + 103, 9, G.withAlpha(ACCENT_WEATHER, 0.8), { font: F_MED, align: 'center', literal: true });
                    });
                    ty += 116;
                    cv.fillRect(pX, ty, pW, 1, G.withAlpha(WHITE, 0.07));
                }
                cv.text(T('5 GÜNLÜK', '5-DAY'), pX, ty + 13, 9, G.withAlpha(WHITE, 0.35), { font: F_BOLD, spacing: 1.4, literal: true });
                ty += 25;
                const days = (wd.daily || []).slice(0, 5);
                if (!days.length) {
                    cv.text(T('Günlük tahmin yok', 'No daily forecast'), x + w / 2, ty + 60, 18, G.withAlpha(WHITE, 0.45), { font: F_BOLD, align: 'center', literal: true });
                    return;
                }
                const bottom = y + h - 44, rowH = Math.max(30, Math.min(40, Math.floor((bottom - ty) / days.length)));
                days.forEach((r, i) => {
                    const ry = ty + i * rowH, cy = ry + rowH / 2;
                    const label = i === 0 ? T('BUGÜN', 'TODAY') : i === 1 ? T('YARIN', 'TOMORROW') :
                        (lang() === 'en' ? Clock.DAYS : Clock.DAYS_TR)[new Date(r.date + 'T12:00:00Z').getUTCDay()];
                    cv.text(label || '', pX, cy + 4, 11, i < 2 ? WHITE : G.withAlpha(WHITE, 0.62), { font: F_BOLD, literal: true });
                    cv.image(iconId(WeatherLib.iconOf(r.code, true)), pX + 104, cy - 12, 24, 24);
                    cv.text(Math.round(r.high) + '°', pX + 150, cy + 5, 16, WHITE, { font: F_BOLD, literal: true });
                    cv.text(Math.round(r.low) + '°', pX + 195, cy + 5, 14, G.withAlpha(WHITE, 0.42), { font: F_MED, literal: true });
                    if (r.pop !== null && r.pop > 0) cv.text('%' + Math.round(r.pop), pX + pW, cy + 4, 10, G.withAlpha(ACCENT_WEATHER, 0.75), { font: F_MED, align: 'right', literal: true });
                });
                cv.text('OPEN-METEO', pX + pW, y + h - 18, 8, G.withAlpha(WHITE, 0.22), { font: F_MED, align: 'right', spacing: 1.2, literal: true });
            }

            /** A floating warning over the cards when a camera is within 1 km. */
            function drawCameraAlert(cv, A) {
                const st = location.state();
                if (!st.valid) return;
                const a = cameras.alert(st);
                if (!a) return;
                const s = T('RADAR', 'SPEED CAMERA') + ' · ' + fmtDist(a.dist) + (a.cam.limit ? ' · ' + a.cam.limit : '');
                const o = { font: F_BOLD, literal: true, spacing: 1.2 };
                const tw = cv.textWidth(s, 16, o), w = Math.max(320, tw + 92), h = 46;
                const x = A.x + (A.w - w) / 2, y = A.y + 8;
                cv.roundRect(x, y, w, h, 23, '#1a0d0be6');
                cv.strokeRoundRect(x, y, w, h, 23, 1.5, ACCENT_RADAR);
                const ix = x + 22, iy = y + 13;
                cv.roundRect(ix, iy, 22, 17, 4, G.withAlpha(ACCENT_RADAR, 0.9));
                cv.circle(ix + 11, iy + 8, 4, '#1a0d0b');
                cv.fillRect(ix + 8, iy + 17, 6, 4, G.withAlpha(ACCENT_RADAR, 0.9));
                cv.text(T('SABİT RADAR', 'FIXED CAMERA'), x + 54, y + 13, 8, G.withAlpha(WHITE, 0.45), { font: F_MED, spacing: 1.2, literal: true });
                cv.text(s, x + 54, y + 30, 16, WHITE, o);
            }

            function drawWeather(cv, x, y, w, h, now) {
                cardBase(cv, x, y, w, h, ACCENT_WEATHER);
                const wd = weather.state(), right = weatherStatus(wd);
                cardHead(cv, x, y, w, T('HAVA DURUMU', 'WEATHER'), ACCENT_WEATHER, '');
                settingsButton(cv, x + w - PAD - 28, y + 16, 28);
                weatherGearRect = { x: x + w - PAD - 28, y: y + 16, w: 28, h: 28 };
                statusPill(cv, x + w - PAD - 36, y + 22, right[0], right[1]);
                const top = y + 78, gap = 16, colW = Math.floor((w - 2 * PAD - gap) / 2);
                const rx = x + PAD + colW + gap;
                // weather, left column
                if (wd) {
                    cv.text(wd.city.toUpperCase(), x + PAD, top + 4, 10, G.withAlpha(WHITE, 0.45), { font: F_BOLD, spacing: 1.5, literal: true });
                    cv.image(iconId(wd.icon), x + PAD - 2, top + 16, 78, 78);
                    cv.text(Math.round(wd.temp) + '°', x + PAD + 86, top + 82, 50, WHITE, { font: F_BOLD, literal: true });
                    cv.text(WeatherLib.textOf(wd.code, lang()) || wd.text, x + PAD, top + 118, 10, G.withAlpha(WHITE, 0.62), { font: F_MED, spacing: 1.1, literal: true });
                    cv.text(T('GÜNCELLENDİ ', 'UPDATED ') + ago(wd.at).toUpperCase(), x + PAD, top + 138, 8, G.withAlpha(WHITE, 0.24), { font: F_MED, spacing: 1, literal: true });
                } else {
                    cv.text('--°', x + PAD, top + 72, 50, G.withAlpha(WHITE, 0.5), { font: F_BOLD, literal: true });
                    cv.text(T('HAVA DURUMU YOK', 'WEATHER UNAVAILABLE'), x + PAD, top + 118, 10, G.withAlpha(WHITE, 0.45), { font: F_MED, spacing: 1.1, literal: true });
                    cv.text(T('Son cevap çevrimdışı burada görünür.', 'The last answer shows here offline.'), x + PAD, top + 138, 11, G.withAlpha(WHITE, 0.3), { font: F_MED, literal: true });
                }
                // clock, right column
                const d = Clock.local(Clock.offsetMinutes(settings.get('time_zone'), wd), now);
                const rightEdge = x + w - PAD;
                cv.text(T('YEREL SAAT', 'LOCAL TIME'), rightEdge, top + 4, 9, G.withAlpha(WHITE, 0.32), { font: F_BOLD, spacing: 1.5, align: 'right', literal: true });
                cv.text(Clock.timeText(d, false), rightEdge, top + 76, 48, WHITE, { font: F_BOLD, align: 'right', literal: true });
                cv.text(Clock.dateText(d, lang()), rightEdge, top + 106, 13, G.withAlpha(WHITE, 0.56), { font: F_MED, align: 'right', literal: true });
                cv.fillRect(x + PAD + colW + Math.floor(gap / 2), top - 2, 1, 154, G.withAlpha(WHITE, 0.06));
                drawMatch(cv, x, y, w);
                drawRadarBlock(cv, x, y, w, h, now);
            }

            /* ---------- the three vertical card stacks ---------- */
            const CARD_DRAW = {
                news: drawNews, github: drawGithubSlides,
                media: drawMedia, photo: drawPhotoPage, lyrics: drawLyricsPage,
                weather: drawWeather, calendar: drawCalendarPage, forecast: drawForecastPage,
            };
            const CARD_ACCENT = {
                news: ACCENT_NEWS, github: ACCENT_GALLERY, media: ACCENT_MEDIA,
                photo: ACCENT_PHOTO, lyrics: ACCENT_MEDIA, weather: ACCENT_WEATHER,
                calendar: ACCENT_WEATHER, forecast: ACCENT_WEATHER,
            };
            const CARD_LABEL = {
                news: ['Haberler', 'News'], github: ['GitHub görselleri', 'GitHub images'],
                media: ['Şimdi Çalıyor', 'Now Playing'], photo: ['Günün Fotoğrafı', 'Photo of the day'],
                lyrics: ['Şarkı sözleri', 'Full lyrics'], weather: ['Hava durumu', 'Weather'],
                calendar: ['Takvim', 'Calendar'], forecast: ['Tahmin', 'Forecast'],
            };
            const COLUMN_LABEL = [['SOL SÜTUN', 'LEFT COLUMN'], ['ORTA SÜTUN', 'MIDDLE COLUMN'], ['SAĞ SÜTUN', 'RIGHT COLUMN']];
            const cardName = (id) => { const n = CARD_LABEL[id]; return n ? T(n[0], n[1]) : id; };
            let cardOrders = CardOrder.normalize(settings.get('card_order'));
            let pageSets = CardOrder.COLUMNS.map((col) => cardOrders[col].map((id) => CARD_DRAW[id]));
            const STACK_ACCENTS = [ACCENT_NEWS, ACCENT_MEDIA, ACCENT_WEATHER];
            const stackState = [
                { index: 0, off: 0, anim: null },
                { index: 0, off: 0, anim: null },
                { index: 0, off: 0, anim: null },
            ];
            const stackRects = [null, null, null];
            let stackDrag = null;

            function stackOffset(col, now) {
                const st = stackState[col];
                if (!st.anim) return st.off;
                const p = Math.min(1, Math.max(0, (now - st.anim.at) / STACK_ANIM));
                const off = st.anim.from + (st.anim.to - st.anim.from) * easeOut(p);
                if (p >= 1) { st.index = st.anim.toIndex; st.off = 0; st.anim = null; }
                busy(now + STACK_ANIM);
                return p >= 1 ? 0 : off;
            }

            function stackDots(cv, x, y, w, h, n, index, accent) {
                if (n < 2) return;
                const cx = x + w / 2, cy = y + h - 13;
                for (let i = 0; i < n; i++) cv.circle(cx + (i - (n - 1) / 2) * 10, cy, i === index ? 3 : 2, i === index ? accent : G.withAlpha(WHITE, 0.20));
            }

            /** How many cards each column has while the held card sits in the target column. */
            function reorderCounts(sd) {
                const counts = [pageSets[0].length, pageSets[1].length, pageSets[2].length];
                if (sd.toCol !== sd.col && counts[sd.col] > 1) { counts[sd.col] -= 1; counts[sd.toCol] += 1; }
                return counts;
            }

            function reorderInvalid(sd) {
                return sd.toCol !== sd.col && pageSets[sd.col].length <= 1;
            }

            /** The three card lists share a row height, so a card can cross a column without jumping. */
            function reorderLayout(sd) {
                const counts = reorderCounts(sd), gap = 10;
                let maxN = 1;
                counts.forEach((n) => { if (n > maxN) maxN = n; });
                const h = stackRects[0] ? stackRects[0].h : 480;
                const rowH = Math.max(44, Math.min(64, Math.floor((h - 168 - (maxN - 1) * gap) / maxN)));
                const geos = [0, 1, 2].map((col) => {
                    const r = stackRects[col], n = counts[col];
                    const total = rowH * n + gap * (n - 1);
                    return { x: r.x + PAD, w: r.w - PAD * 2, y: r.y + (r.h - total) / 2 + 28, rowH: rowH, gap: gap, n: n };
                });
                return { counts: counts, geos: geos, rowH: rowH, gap: gap };
            }

            function drawReorderRow(cv, geo, y, id, lifted, edge) {
                const ac = edge || CARD_ACCENT[id] || WHITE;
                if (lifted) cv.roundRect(geo.x + 5, y + 7, geo.w - 10, geo.rowH, 16, '#000000a0');
                cv.roundRect(geo.x, y, geo.w, geo.rowH, 16, lifted ? G.withAlpha(ac, 0.18) : G.withAlpha(WHITE, 0.055));
                cv.strokeRoundRect(geo.x, y, geo.w, geo.rowH, 16, lifted ? 2 : 1, lifted ? ac : G.withAlpha(WHITE, 0.12));
                cv.fillRect(geo.x + 14, y + geo.rowH / 2 - 9, 3, 18, G.withAlpha(ac, 0.9));
                cv.text(cardName(id), geo.x + 30, y + geo.rowH / 2 + 5, 16, lifted ? WHITE : G.withAlpha(WHITE, 0.72), { font: F_BOLD, literal: true });
                const gx = geo.x + geo.w - 24;
                for (let k = 0; k < 3; k++) cv.fillRect(gx, y + geo.rowH / 2 - 6 + k * 5, 9, 2, G.withAlpha(WHITE, lifted ? 0.55 : 0.22));
            }

            function drawReorderPanel(cv, col, sd, layout) {
                const r = stackRects[col], key = CardOrder.COLUMNS[col], order = cardOrders[key], geo = layout.geos[col];
                const source = col === sd.col, target = col === sd.toCol, invalid = target && reorderInvalid(sd);
                const card = cardOrders[CardOrder.COLUMNS[sd.col]][sd.from] || '';
                const ac = invalid ? '#ff6b6b' : (CARD_ACCENT[card] || STACK_ACCENTS[sd.col]), label = COLUMN_LABEL[col];
                cv.roundRect(r.x, r.y, r.w, r.h, CARD_R, '#000000');
                cv.strokeRoundRect(r.x, r.y, r.w, r.h, CARD_R, target ? 2 : 1,
                    target ? ac : source ? G.withAlpha(ac, 0.45) : G.withAlpha(WHITE, 0.12));
                if (source) {
                    cv.text(T('KARTLARI SIRALA', 'REORDER CARDS'), r.x + PAD, r.y + 38, 13, WHITE, { font: F_BOLD, spacing: 1.8, literal: true });
                    cv.text(T('Karta basılı tutup sürükleyin', 'Hold a card, then drag it'), r.x + PAD, r.y + 60, 10, G.withAlpha(WHITE, 0.45), { font: F_MED, literal: true });
                } else {
                    cv.text(T(label[0], label[1]), r.x + PAD, r.y + 38, 11, G.withAlpha(WHITE, 0.55), { font: F_BOLD, spacing: 1.6, literal: true });
                }
                if (target && !source) {
                    cv.text(invalid ? T('BURAYA BIRAKILAMAZ', 'CANNOT MOVE HERE') : T('BURAYA BIRAK', 'DROP HERE'),
                        r.x + PAD, r.y + 60, 10, invalid ? '#ff6b6b' : ac, { font: F_BOLD, literal: true });
                }
                if (target && !invalid) {
                    const destY = geo.y + sd.to * (geo.rowH + geo.gap);
                    cv.roundRect(geo.x, destY, geo.w, geo.rowH, 16, G.withAlpha(ac, 0.10));
                    cv.strokeRoundRect(geo.x, destY, geo.w, geo.rowH, 16, 1, G.withAlpha(ac, 0.55));
                }
                const items = order.slice();
                if (source) items.splice(sd.from, 1);
                if (target && !invalid) items.splice(sd.to, 0, null);
                items.forEach((id, slot) => {
                    if (id) drawReorderRow(cv, geo, geo.y + slot * (geo.rowH + geo.gap), id, false);
                });
                if (target) {
                    cv.text(invalid ? T('HER SÜTUNDA EN AZ BİR KART KALMALI', 'KEEP AT LEAST ONE CARD PER COLUMN') :
                        T('BIRAKINCA KAYDEDİLİR', 'RELEASE TO SAVE'), r.x + r.w / 2, r.y + r.h - 22, 9,
                        invalid ? '#ff6b6b' : G.withAlpha(WHITE, 0.32),
                        { font: F_BOLD, align: 'center', spacing: 1.4, literal: true });
                }
            }

            /** All three lists while a card is held; the held card follows the finger to any column. */
            function drawReorder(cv) {
                const sd = stackDrag;
                if (!sd || sd.mode !== 'reorder') return;
                const layout = reorderLayout(sd);
                [0, 1, 2].forEach((col) => drawReorderPanel(cv, col, sd, layout));
                const geo = layout.geos[sd.toCol], r = stackRects[sd.toCol];
                const card = cardOrders[CardOrder.COLUMNS[sd.col]][sd.from] || '';
                drawReorderRow(cv, { x: r.x + PAD, w: r.w - PAD * 2, rowH: geo.rowH }, sd.dragY, card, true,
                    reorderInvalid(sd) ? '#ff6b6b' : null);
            }

            function drawStack(cv, col, x, y, w, h, now) {
                const st = stackState[col], pages = pageSets[col], off = stackOffset(col, now);
                stackRects[col] = { x: x, y: y, w: w, h: h };
                const page = (i, py) => { if (i >= 0 && i < pages.length) pages[i](cv, x, py, w, h, now); };
                cv.clip(x - 3, y - 3, w + 6, h + 6);
                if (off < 0) { page(st.index + 1, y + off + h + V_GAP); page(st.index, y + off); }
                else if (off > 0) { page(st.index - 1, y + off - h - V_GAP); page(st.index, y + off); }
                else page(st.index, y);
                cv.noclip();
                if (off === 0) stackDots(cv, x, y, w, h, pages.length, st.index, STACK_ACCENTS[col]);
            }

            function stopHold(sd) {
                if (sd && sd.timer) { clearTimeout(sd.timer); sd.timer = null; }
            }

            /** The finger has stayed still long enough: open the card layout for all three columns. */
            function beginReorder(sd) {
                if (!stackDrag || stackDrag !== sd || sd.mode !== 'pending') return;
                sd.mode = 'reorder';
                sd.from = stackState[sd.col].index;
                sd.toCol = sd.col;
                sd.to = sd.from;
                const geo = reorderLayout(sd).geos[sd.col];
                sd.rowY = geo.y + sd.from * (geo.rowH + geo.gap);
                sd.offsetY = Math.max(0, Math.min(geo.rowH - 1, sd.startY - sd.rowY));
                sd.dragY = sd.rowY;
                busy(Date.now() + 600);
            }

            FS.drag(ctx, (x, y) => {
                if (stackDrag) return false;
                for (let col = 0; col < 3; col++) {
                    const r = stackRects[col];
                    if (!r || x < r.x || x >= r.x + r.w || y < r.y || y >= r.y + r.h) continue;
                    if (stackState[col].anim) return false;
                    const card = cardOrders[CardOrder.COLUMNS[col]][stackState[col].index];
                    if (card === 'weather' && weatherGearRect && x >= weatherGearRect.x && x < weatherGearRect.x + weatherGearRect.w && y >= weatherGearRect.y && y < weatherGearRect.y + weatherGearRect.h) return false;
                    if (card === 'github' && galleryButtonRect && x >= galleryButtonRect.x && x < galleryButtonRect.x + galleryButtonRect.w && y >= galleryButtonRect.y && y < galleryButtonRect.y + galleryButtonRect.h) return false;
                    const sd = { col: col, startX: x, startY: y, mode: 'pending', timer: null, from: 0, toCol: col, to: 0, rowY: 0, offsetY: 0, dragY: 0 };
                    sd.timer = setTimeout(guard('card hold', () => beginReorder(sd)), REORDER_HOLD_MS);
                    if (sd.timer.unref) sd.timer.unref();
                    stackDrag = sd;
                    return true;
                }
                return false;
            }, (phase, x, y) => {
                if (!stackDrag) return;
                const sd = stackDrag, col = sd.col, r = stackRects[col], st = stackState[col], pages = pageSets[col];
                if (!r) { stopHold(sd); stackDrag = null; return; }
                if (phase === 2) {
                    const dy = y - sd.startY;
                    if (sd.mode === 'pending') {
                        if (Math.abs(dy) < REORDER_SLOP && Math.abs(x - sd.startX) < REORDER_SLOP) return;
                        sd.mode = 'swipe';
                        stopHold(sd);
                    }
                    if (sd.mode === 'reorder') {
                        sd.toCol = x < stackRects[1].x ? 0 : x < stackRects[2].x ? 1 : 2;
                        const geo = reorderLayout(sd).geos[sd.toCol];
                        const minY = geo.y - 8, maxY = geo.y + Math.max(0, geo.n - 1) * (geo.rowH + geo.gap) + 8;
                        sd.dragY = Math.max(minY, Math.min(maxY, y - sd.offsetY));
                        const center = sd.dragY + geo.rowH / 2, first = geo.y + geo.rowH / 2;
                        sd.to = clamp(Math.round((center - first) / (geo.rowH + geo.gap)), 0, Math.max(0, geo.n - 1));
                        busy(Date.now() + STACK_ANIM);
                        return;
                    }
                    const up = st.index < pages.length - 1 ? r.h + V_GAP : r.h * 0.15;
                    const down = st.index > 0 ? r.h + V_GAP : r.h * 0.15;
                    st.off = Math.max(-up, Math.min(down, dy));
                    busy(Date.now() + STACK_ANIM);
                    return;
                }
                if (phase !== 3) return;
                stopHold(sd);
                if (sd.mode === 'reorder') {
                    const sourceKey = CardOrder.COLUMNS[col];
                    if (sd.toCol !== col) {
                        if (cardOrders[sourceKey].length <= 1) {
                            say(T('Her sütunda en az bir kart kalmalı', 'Keep at least one card in each column'), 3200);
                        } else {
                            const targetKey = CardOrder.COLUMNS[sd.toCol];
                            cardOrders = CardOrder.transfer(cardOrders, sourceKey, sd.from, targetKey, sd.to);
                            pageSets[col] = cardOrders[sourceKey].map((id) => CARD_DRAW[id]);
                            pageSets[sd.toCol] = cardOrders[targetKey].map((id) => CARD_DRAW[id]);
                            settings.set('card_order', CardOrder.encode(cardOrders));
                            stackState[col].index = Math.min(sd.from, pageSets[col].length - 1);
                            stackState[sd.toCol].index = Math.min(sd.to, pageSets[sd.toCol].length - 1);
                            stackState[col].off = 0; stackState[col].anim = null;
                            stackState[sd.toCol].off = 0; stackState[sd.toCol].anim = null;
                            say(T('Kart taşındı', 'Card moved'), 2400);
                        }
                    } else if (sd.from !== sd.to) {
                        cardOrders[sourceKey] = CardOrder.move(cardOrders[sourceKey], sd.from, sd.to);
                        pageSets[col] = cardOrders[sourceKey].map((id) => CARD_DRAW[id]);
                        settings.set('card_order', CardOrder.encode(cardOrders));
                        st.index = sd.to;
                        say(T('Kart sırası kaydedildi', 'Card order saved'), 2400);
                    }
                    st.off = 0; st.anim = null; stackDrag = null;
                    busy(Date.now() + 120);
                    return;
                }
                if (sd.mode === 'pending') {
                    stackDrag = null;
                    busy(Date.now() + 40);
                    return;
                }
                const threshold = Math.max(40, Math.min(90, r.h * 0.16));
                let to = 0, toIndex = st.index;
                if (st.off < -threshold && st.index < pages.length - 1) { to = -(r.h + V_GAP); toIndex = st.index + 1; }
                else if (st.off > threshold && st.index > 0) { to = r.h + V_GAP; toIndex = st.index - 1; }
                st.anim = { from: st.off, to: to, at: Date.now(), toIndex: toIndex };
                st.off = 0; stackDrag = null;
                busy(Date.now() + STACK_ANIM);
            });

            ctx.loop('MAIN', 6, guard('main', async () => {
                if (probe) { await drawProbe(); return; }
                const now = Math.floor(Date.now() / FRAME_MS) * FRAME_MS;
                const t = Date.now(), fadingIn = ctx.display && ctx.display.fadeLevel && ctx.display.fadeLevel() < 1;
                const quick = t < busyUntil || fadingIn || (toast && t < toast.until + 50 && (t - toast.at < 300 || toast.until - t < 350));
                if (!quick && t - lastDrawAt < SLOW_MS - 4) return;
                lastDrawAt = t;
                const cv = ctx.canvas(W, H), A0 = workArea(cv), fullH = H + (cv.extra || 0);
                if (!!A0.own !== ownNow) {
                    ownNow = !!A0.own;
                    if (ownNow && ctx.display && ctx.display._hmiBar) { ctx.display.hmiBarHidden = null; try { ctx.display._hmiBar(); } catch (e) { /* older kit */ } }
                    else if (!ownNow) { /* HMI frame: no app bar */ }
                }
                const backHidden = settings.get('hide_back_arrow') !== false;
                const SIDE = A0.own || backHidden ? 0 : 72;
                const A = Object.assign({}, A0, { x: A0.x + SIDE, w: A0.w - SIDE });
                // With BMW's back arrow hidden its 84 px column is empty: start the cards at that edge
                // instead of leaving the page's touch margin there too. The column stays the HMI's black.
                if (A0.own && backHidden && cv.place && cv.place.scale) {
                    const edge = (FS.TOUCH_LEFT - cv.place.ox) / cv.place.scale;
                    const left = Math.max(FS.PAGE.x0, edge) - CARD_M;
                    if (left < A.x) { A.x = left; A.w = A0.right - left; }
                }
                if (cv.chrome) G.frame(cv, ctx.theme(), headerTabs(), 0, []);
                if (!cur) follow();
                const P = cur ? nameColours(cur.title + cur.artist) : nameColours('BMW HUBS');
                const a = cur ? artFor() : null;
                if (cur) setBack(a, P, now);
                pageBackdrop(cv, fullH);
                coverLeftColumn(cv, fullH);
                // cards
                // three equal columns; each column is its own vertical stack of cards
                const gap = CARD_GAP, m = A.own ? CARD_M : 12;
                const cardW = (A.w - m * 2 - gap * 2) / 3;
                const cy = A.y + m, ch = A.h - m * 2;
                drawStack(cv, 0, A.x + m, cy, cardW, ch, now);
                drawStack(cv, 1, A.x + m + cardW + gap, cy, cardW, ch, now);
                drawStack(cv, 2, A.x + m + (cardW + gap) * 2, cy, cardW, ch, now);
                if (stackDrag && stackDrag.mode === 'reorder') drawReorder(cv);
                else drawCameraAlert(cv, A);
                if (toast && Date.now() < toast.until) {
                    const tb = cv.fade(), tn = Date.now();
                    cv.fade(tb * Math.min(easeOut((tn - toast.at) / 250), easeOut((toast.until - tn) / 300)));
                    const TO = { font: F_MED, literal: true }, s = fit(cv, toast.text, 16, 620, TO), w = cv.textWidth(s, 16, TO) + 40, ty = A.bottom - 46;
                    cv.roundRect((W - w) / 2, ty, w, 34, 17, '#000000cc');
                    cv.strokeRoundRect((W - w) / 2, ty, w, 34, 17, 1, G.withAlpha(WHITE, 0.22));
                    cv.text(s, W / 2, ty + 22, 16, WHITE, Object.assign({ align: 'center' }, TO));
                    cv.fade(tb);
                }
                await ui.image('MAIN_GFX', cv);
            }));

            /* ---------- home-screen widget: weather, match and news, cycling every 10 s ---------- */
            const widgetAt = Date.now();
            HW.start(ctx, () => {
                const ascii = (s) => LyricsLib.fold(String(s || ''));
                const wd = weather.state();
                const d = Clock.local(Clock.offsetMinutes(settings.get('time_zone'), wd), Date.now());
                const time = Clock.timeText(d, false);
                const date = Clock.dateText(d, lang());
                const phase = Math.floor((Date.now() - widgetAt) / 10000) % 3;
                const fonts = { boldFont: F_BOLD, medFont: F_MED };
                if (phase === 1) {
                    const sc = match.data(), has = sc.away && sc.away !== 'NO MATCH';
                    const detail = has ? sc.home + ' - ' + sc.away : T('MAÇ YOK', 'NO MATCH');
                    const info = (sc.info ? sc.info + ' · ' : '') + time;
                    return Object.assign(fonts, {
                        label: T('MAÇ', 'MATCH'), value: sc.score, sub: detail, sub2: info,
                        small: [ascii(detail + ' ' + sc.score), ascii(info)],
                    });
                }
                if (phase === 2) {
                    const item = news.current(1)[0];
                    const value = item ? item.title : T('HABER YOK', 'NO NEWS');
                    const source = item ? item.source : T('HABERLER ALINIYOR...', 'FETCHING NEWS...');
                    // the HMI's small size has two single-line cells: continue a long headline on line 2
                    const lines = HW.splitSmall(ascii(value), 34, 44);
                    const src = ascii(source);
                    let second = lines[1];
                    if (!second) second = src + ' · ' + ascii(time);
                    else if (second.length + src.length + 3 <= 44 && second.slice(-3) !== '...') second += ' · ' + src;
                    return Object.assign(fonts, {
                        label: T('HABERLER', 'NEWS') + (item && item.category ? ' · ' + item.category : ''),
                        value: value, sub: source, sub2: time + ' · ' + date, wrap: true,
                        small: [lines[0], second],
                    });
                }
                const city = wd ? wd.city : '';
                const temp = wd ? Math.round(wd.temp) + '°' : '--°';
                const condition = wd ? (WeatherLib.textOf(wd.code, lang()) || wd.text) : T('HAVA DURUMU YOK', 'WEATHER UNAVAILABLE');
                return Object.assign(fonts, {
                    label: T('HAVA DURUMU', 'WEATHER') + (city ? ' · ' + city.toUpperCase() : ''),
                    value: temp, sub: condition, sub2: time + ' · ' + date,
                    small: [ascii(temp + ' · ' + condition), ascii(time + (city ? ' · ' + city.toUpperCase() : ''))],
                });
            }, { fps: 1 });

            /* ---------- Probe: everything the car reports ---------- */
            let ownNow = false;
            const nextPage = () => { page = (page + 1) % PAGES.length; vpage = 0; };
            const report = () => {
                const L = ['BMW HUBS ' + VERSION + ' probe, ' + new Date().toISOString(), ''];
                L.push('== track picked: ' + (cur ? JSON.stringify(cur) : 'none') + (clk ? ', clock ' + JSON.stringify(clk) : ', no time from the car'), '');
                L.push('== subscriptions');
                np.status().forEach((s) => L.push(s.iface + ' / ' + s.instance + ': ' + (s.available ? 'available' : 'not available') + ', ' + s.fields + ' fields' + (s.error ? ', error ' + s.error : '')));
                L.push('', '== values (newest first)');
                np.values().forEach((v) => L.push(v.key + ' = ' + v.text + (v.changes ? '  (' + v.changes + ' changes)' : '')));
                L.push('', '== weather');
                const wd = weather.state();
                L.push(wd ? JSON.stringify(wd) : 'no cached answer');
                L.push('', '== GitHub gallery');
                L.push(JSON.stringify(slides.summary()));
                L.push('', '== Photo of the day');
                L.push(JSON.stringify(photo.summary()));
                L.push('', '== location');
                L.push(JSON.stringify(location.summary()));
                L.push('', '== speed cameras');
                L.push(JSON.stringify(cameras.summary()));
                L.push('', '== news');
                const ns = news.status(net.online());
                L.push(JSON.stringify(ns));
                news.current(5).forEach((it) => L.push('- ' + it.category + ': ' + it.title));
                L.push('', '== catalog (' + (catalog.error ? 'error ' + catalog.error : catalog.total + ' interfaces') + '): interfaces naming a title, artist, album or now-playing data');
                catalog.hits.forEach((h) => L.push(h.iface + ': ' + h.words.join(', ')));
                return L.join('\n') + '\n';
            };
            const reportFile = path.join(ctx.dataDir, 'bmw-hubs-probe.txt');
            let lastReport = '';
            const saveReport = () => {
                const r = report();
                if (r.slice(r.indexOf('\n')) === lastReport) return false;
                lastReport = r.slice(r.indexOf('\n'));
                fs.writeFileSync(reportFile, r);
                return true;
            };
            const saveNow = () => { saveReport(); say(T('Kaydedildi: ', 'Saved to ') + reportFile, 5000); };
            setInterval(guard('report', () => { if (!idle && np.values().length) saveReport(); }), REPORT_MS);

            const RANK = /metadata|item|title|artist|album|state|time|track|song/i;
            async function drawProbe() {
                const t = ctx.theme(), cv = ctx.canvas(W, H).clear(t.bg), A = workArea(cv), PGS = PAGES[lang()];
                coverLeftColumn(cv, H + (cv.extra || 0));
                G.frame(cv, t, cv.chrome ? headerTabs() : ['BMW HUBS: probe'], cv.chrome ? 1 : 0, []);
                const PER = Math.max(8, Math.floor((A.h - 120) / 24));
                cv.text(PGS[page] + '  (' + (page + 1) + '/' + PGS.length + ')', A.x + 16, A.y + 30, 26, t.text, { font: 'bold', literal: true });
                cv.text(fit(cv, cur ? 'Track: "' + cur.title + '" by "' + cur.artist + '"' + (clk ? ', time from the car' : '') : 'Track: not found yet', 18, 760), A.right - 16, A.y + 30, 18, t.dim, { align: 'right', literal: true });
                let rows = [];
                if (page === 0) {
                    const v = np.values().slice().sort((a, b) => (RANK.test(b.key) ? 1 : 0) - (RANK.test(a.key) ? 1 : 0) || b.changes - a.changes || b.at - a.at);
                    if (!v.length) rows.push(T('Henüz bir şey yok. CarPlay veya Android Auto bağlıyken telefonundan bir şarkı başlat.', 'Nothing yet. Play a song on your phone with CarPlay or Android Auto connected.'));
                    rows = rows.concat(v.map((x) => x.key.replace('MediaPlayer/', '') + ' = ' + x.text + (x.changes ? '  (' + x.changes + T(' değişim', ' changes') + ')' : '')));
                } else if (page === 1) {
                    if (catalog.error) rows.push(T('Katalog okunamadı: ', 'Catalog not read: ') + catalog.error);
                    rows = rows.concat(catalog.hits.map((h) => h.iface.replace('de.bmw.infotainment.', '') + ': ' + h.words.join(', ')));
                    if (!catalog.error && !catalog.hits.length) rows.push(T('Katalogda başlık veya sanatçı adı taşıyan arayüz yok.', 'No interface in the catalog names a title or an artist.'));
                } else {
                    np.status().forEach((s2) => rows.push(s2.iface.split('.').pop() + ' / ' + s2.instance + ': ' + (s2.available ? 'available' : 'not available') + ', ' + s2.fields + ' fields' + (s2.error ? ' - ' + s2.error : '')));
                    rows.push('', T('Rapor dosyası: ', 'Report file: ') + reportFile, T('Çevrimiçi: ', 'Online: ') + (net.online() ? T('evet', 'yes') : T('hayır (kartlar önbelleği kullanıyor)', 'no (the cards use their caches)')));
                    const ns = news.status(net.online());
                    rows.push(T('Haberler: ', 'News: ') + ns.count + T(' önbellekte, ', ' cached, ') + (ns.fetchedAt ? ago(ns.fetchedAt) : T('hiç alınmadı', 'never fetched')));
                    const wd = weather.state();
                    rows.push(T('Hava: ', 'Weather: ') + (wd ? wd.city + ' ' + Math.round(wd.temp) + '°, ' + ago(wd.at) : T('önbellek yok', 'no cached answer')));
                    const ls = location.summary(), cs2 = cameras.summary();
                    rows.push(T('Konum: ', 'Location: ') + (ls.valid ? ls.lat.toFixed(4) + ', ' + ls.lon.toFixed(4) + ' · ' + (ls.fix || ls.source) : T('GPS fix yok', 'no GPS fix')));
                    rows.push(T('Radar: ', 'Speed cameras: ') + cs2.status + T(', ', ', ') + cs2.count + T(' kamera', ' cameras') + (cs2.error ? ' · ' + cs2.error : ''));
                    const gs = slides.summary();
                    rows.push(T('GitHub galerisi: ', 'GitHub gallery: ') + gs.status + T(', ', ', ') + gs.count + T(' görsel', ' images') +
                        (gs.source ? ' · ' + gs.source : '') + (gs.error ? ' · ' + gs.error : ''));
                    const ph = photo.summary();
                    rows.push(T('Günün fotoğrafı: ', 'Photo of the day: ') + ph.status + (ph.file ? ' · ' + ph.file : '') + (ph.error ? ' · ' + ph.error : ''));
                }
                const pages = Math.max(1, Math.ceil(rows.length / PER)), pg = vpage % pages;
                rows.slice(pg * PER, pg * PER + PER).forEach((r, k) => cv.text(fit(cv, r, 19, A.w - 32), A.x + 16, A.y + 66 + k * 24, 19, k % 2 ? t.dim : t.text, { literal: true }));
                if (cv.own) {
                    const bw = 200, bh = 52, by = A.bottom - bh;
                    [[T('Sonraki sayfa', 'Next page'), nextPage], [T('Daha fazla', 'More'), () => { vpage++; }], [T('Raporu kaydet', 'Save report'), saveNow]].forEach((b, k) => {
                        const bx = A.right - (3 - k) * (bw + 14);
                        cv.roundRect(bx, by, bw, bh, 14, G.withAlpha(WHITE, 0.07));
                        cv.strokeRoundRect(bx, by, bw, bh, 14, 1, G.withAlpha(WHITE, 0.2));
                        cv.text(b[0].toUpperCase(), bx + bw / 2, by + 33, 17, t.text, { align: 'center', font: 'bold', spacing: 1.5, literal: true });
                        FS.button(cv, 'probe' + k, bx, by, bw, bh, guard('probe button', b[1]), { r: 14, slop: 6 });
                    });
                }
                cv.text((pages > 1 ? T('Sayfa ', 'Page ') + (pg + 1) + ' / ' + pages + (cv.own ? '' : T(' (Daha fazla)', ' (More)')) : '') + (toast && Date.now() < toast.until ? '   ' + toast.text : ''), A.x + 16, A.bottom - 18, 16, t.dim, { literal: true });
                await ui.image('MAIN_GFX', cv);
            }

            /* ---------- settings ---------- */
            settings.onChange(guard('setting', (key, value) => {
                if (key === 'weather_city') weather.setCity(value);
                if (key === 'language') news.setLanguage(value);
                if (key === 'slides_github') slides.start(value);
                if (key === 'speed_cameras') cameras.setEnabled(value);
            }));
            // the GitHub row is a text setting: its tap opens the HMI's own speller instead of cycling a value
            ui.onClick('SET_SLIDES_GITHUB', guard('github setting', openGithubSpeller));

            /* ---------- start ---------- */
            catalog = NP.scanCatalog();
            log.info('catalog: ' + (catalog.error ? 'error ' + catalog.error : catalog.total + ' interfaces, ' + catalog.hits.length + ' look like media'));
            np.start().then(() => log.info('subscribed: ' + JSON.stringify(np.status())), (e) => log.error('nowplaying start: ' + (e && e.stack || e)));
            news.start();
            weather.start();
            match.start();
            slides.start(settings.get('slides_github'));
            uploadSlides();
            photo.start();
            uploadPhoto();
            location.onChange(guard('location', () => { cameras.tick(); busy(Date.now() + 200); }));
            cameras.onChange(guard('cameras', () => busy(Date.now() + 250)));
            location.start();
            cameras.start(settings.get('speed_cameras') !== false);

            // BMW's volume signal, logged only (kept from Car Lyrics' probe)
            (async () => {
                if (!ctx.signals || !ctx.signals.proxy) return;
                try {
                    const vp = await ctx.signals.proxy('org.genivi.am.commandinterface.CommandControl', '1');
                    await ctx.signals.on(vp, 'volumeChanged', guard('volume', (v) => {
                        log.info('volume: ' + JSON.stringify(v) + (cur ? ' (' + (cur.playing ? 'playing' : 'paused') + ')' : ''));
                    }), log);
                    log.info('volume: watching');
                } catch (e) { log.info('volume: not available (' + e.message + ')'); }
            })();

            /* ---------- idle off screen ---------- */
            let idleTimer = null;
            const goIdle = guard('idle', () => {
                idleTimer = null;
                if (idle || (ui.isVisible && ui.isVisible('MAIN'))) return;
                idle = true;
                np.pause(); cur = null; clk = null;
                news.stop(); weather.stop(); match.stop();
                slides.stop(); photo.stop(); location.stop(); cameras.stop();
                if (artwork.cache) artwork.cache.clear();
                if (lyrics.cache) lyrics.cache.clear();
                if (typeof global.gc === 'function') { try { global.gc(); } catch (e) { /* */ } }
                log.info('idle: off screen, subscriptions and feeds closed');
            });
            if (ui.onVisible) ui.onVisible(guard('visible', (name, v) => {
                if (name !== 'MAIN') return;
                if (!v) { if (!idleTimer && !idle) idleTimer = setTimeout(goIdle, IDLE_MS); return; }
                if (ownNow && ctx.display && ctx.display._hmiBar) { ctx.display.hmiBarHidden = null; try { ctx.display._hmiBar(); } catch (e) { /* older kit */ } }
                if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
                if (idle) {
                    idle = false;
                    np.start().then(() => log.info('awake: subscribed again'), (e) => log.error('nowplaying restart: ' + (e && e.message)));
                    news.start(); weather.start(); match.start();
                    slides.start(settings.get('slides_github')); uploadSlides(); photo.start(); uploadPhoto();
                    location.start(); cameras.start(settings.get('speed_cameras') !== false);
                }
            }));
            if (ui.isVisible && !ui.isVisible('MAIN')) idleTimer = setTimeout(goIdle, IDLE_MS);
            log.info('started ' + VERSION);
        } catch (e) {
            log.error('start: ' + (e && e.stack || e));
        }
    },
});

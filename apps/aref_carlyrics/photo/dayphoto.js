'use strict';
/**
 * dayphoto.js - Wikimedia Commons' Picture of the Day, cached for the media column's second card.
 *
 * The Commons featured feed is public and needs no key. The latest item names a 960 px thumbnail;
 * the picture is decoded, cropped to the card and kept as pixels, so the card works offline.
 *
 *   const photo = new DayPhoto({ request, dataDir, log, decode, resize });
 *   photo.onChange(fn).start();
 *
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const fs = require('fs');
const path = require('path');

const HOST = 'commons.wikimedia.org';
const FEED = '/w/api.php?action=featuredfeed&feed=potd&feedformat=rss&language=en';
const UA = 'BMW-HUBS/0.28.0 (iDrive 7 head-unit app; github.com/onurciner/bmw-hubs)';
const PHOTO_W = 480, PHOTO_H = 300;
const EVERY_MS = 6 * 60 * 60 * 1000;
const MAX_IMAGE = 10 * 1024 * 1024;
const MAX_FEED = 2 * 1024 * 1024;

function unescape(s) {
    return String(s || '')
        .replace(/&#(x?)([0-9a-f]+);/gi, (m, hex, n) => String.fromCharCode(parseInt(n, hex ? 16 : 10)))
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function stripTags(s) {
    return unescape(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function attr(tag, name) {
    const m = new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i').exec(tag || '');
    return m ? unescape(m[1]) : '';
}

/** The newest RSS item -> { image, caption, file, date }, or null. */
function parseFeed(xml) {
    const items = String(xml || '').match(/<item>[\s\S]*?<\/item>/gi) || [];
    if (!items.length) return null;
    const item = items[items.length - 1];
    const descRaw = (item.match(/<description>([\s\S]*?)<\/description>/i) || [])[1] || '';
    const desc = unescape(descRaw);
    const img = (desc.match(/<img\b[^>]*>/i) || [])[0] || '';
    let image = attr(img, 'src');
    const srcset = attr(img, 'srcset');
    if (srcset) {
        const candidates = srcset.split(',').map((x) => x.trim().split(/\s+/)[0]).filter(Boolean);
        const wide = candidates.filter((u) => /\/\d+px-/.test(u)).sort((a, b) => {
            const na = parseInt((a.match(/\/(\d+)px-/) || [])[1], 10) || 0;
            const nb = parseInt((b.match(/\/(\d+)px-/) || [])[1], 10) || 0;
            return nb - na;
        })[0];
        if (wide) image = wide;
    }
    if (image) image = image.replace(/\/\d+px-/, '/960px-');
    const file = (desc.match(/\/wiki\/File:([^"&]+)/i) || [])[1] || '';
    const cap = desc.match(/<div[^>]*class="[^"]*description[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const caption = stripTags(cap ? cap[1] : '') || stripTags(desc).slice(0, 240);
    const date = (item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';
    return { image: image, caption: caption, file: file ? decodeURIComponent(file).replace(/_/g, ' ') : '', date: stripTags(date) };
}

class DayPhoto {
    constructor(opts) {
        this.request = opts.request;
        this.dataDir = opts.dataDir;
        this.decode = opts.decode;
        this.resize = opts.resize;
        this.log = opts.log || { info: function () {}, warn: function () {} };
        this.onChangeFn = null;
        this.dir = path.join(this.dataDir, 'dayphoto');
        this.jsonFile = path.join(this.dir, 'day.json');
        this.pxFile = path.join(this.dir, 'day.rgba');
        this.data = null;
        this.status = 'loading';
        this.error = null;
        this.loading = false;
        this.timer = null;
        this.started = false;
    }

    onChange(fn) { this.onChangeFn = fn; return this; }

    _notify() {
        if (!this.onChangeFn) return;
        try { this.onChangeFn(); } catch (e) { this.log.warn('day photo: ' + e); }
    }

    start() {
        this.started = true;
        if (!this.data) this._load();
        if (!this.data || !this.data.at || Date.now() - this.data.at > EVERY_MS) this.fetch();
        else { this.status = 'ready'; this._notify(); }
        if (this.timer) clearInterval(this.timer);
        this.timer = setInterval(() => { this.fetch(); }, EVERY_MS);
        if (this.timer.unref) this.timer.unref();
    }

    stop() {
        this.started = false;
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }

    _load() {
        try {
            const j = JSON.parse(fs.readFileSync(this.jsonFile, 'utf8'));
            const px = fs.readFileSync(this.pxFile);
            if (!j || !j.w || !j.h || px.length !== j.w * j.h * 4) return;
            j.image = px;
            this.data = j;
            this.status = 'ready';
            this.log.info('day photo: cached ' + (j.file || j.caption || ''));
        } catch (e) { /* no cache */ }
    }

    _save(d) {
        try {
            fs.mkdirSync(this.dir);
        } catch (e) {
            if (e.code === 'ENOENT') {
                try { fs.mkdirSync(path.dirname(this.dir)); } catch (e2) { /* root exists */ }
                try { fs.mkdirSync(this.dir); } catch (e2) { /* existing */ }
            } else if (e.code !== 'EEXIST') { this.log.warn('day photo: cache dir: ' + e); return; }
        }
        try {
            fs.writeFileSync(this.pxFile + '.tmp', d.image);
            fs.renameSync(this.pxFile + '.tmp', this.pxFile);
            const meta = { v: 1, file: d.file, caption: d.caption, date: d.date, w: d.w, h: d.h, at: d.at };
            fs.writeFileSync(this.jsonFile + '.tmp', JSON.stringify(meta));
            fs.renameSync(this.jsonFile + '.tmp', this.jsonFile);
        } catch (e) {
            this.log.warn('day photo: cache: ' + e.message + ' (the picture stays in memory)');
        }
    }

    _get(host, p, accept, max) {
        let current = 'https://' + host + p;
        const once = (n) => {
            const u = require('url').parse(current);
            if (!u.hostname) return Promise.reject(new Error('bad URL'));
            return this.request('GET', u.hostname, u.path, { 'User-Agent': UA, Accept: accept }, null, max).then((r) => {
                if (r.status >= 300 && r.status < 400 && r.headers && r.headers.location && n < 4) {
                    current = require('url').resolve(current, r.headers.location);
                    return once(n + 1);
                }
                return r;
            });
        };
        return once(0);
    }

    fetch() {
        if (!this.started || this.loading) return Promise.resolve();
        this.loading = true;
        this.error = null;
        if (!this.data) this.status = 'loading';
        this._notify();
        const self = this;
        return this._get(HOST, FEED, 'application/rss+xml, application/xml, text/xml', MAX_FEED).then((r) => {
            if (r.status !== 200) throw new Error('Commons HTTP ' + r.status);
            const item = parseFeed(r.body.toString('utf8'));
            if (!item || !item.image) throw new Error('no picture in the Commons feed');
            return this._getImage(item.image).then((buf) => {
                if (!buf || buf.length < 9) throw new Error('empty picture');
                const ext = /\.png(?:[?#]|$)/i.test(item.image) ? 'png' : 'jpg';
                const im = self.decode(buf, ext);
                if (!im || !im.w || !im.h || !im.data) throw new Error('cannot decode the picture');
                const px = self.resize(im.data, im.w, im.h, PHOTO_W, PHOTO_H);
                const d = { image: px, w: PHOTO_W, h: PHOTO_H, at: Date.now(), file: item.file, caption: item.caption, date: item.date };
                self.data = d;
                self.status = 'ready';
                self._save(d);
                self.log.info('day photo: ' + (item.file || item.caption || 'ready') + ' (' + im.w + 'x' + im.h + ')');
            });
        }).catch((e) => {
            self.error = String(e && e.message || e).slice(0, 160);
            self.status = self.data ? 'ready' : 'error';
            self.log.warn('day photo: ' + self.error);
        }).then(() => {
            self.loading = false;
            self._notify();
        });
    }

    _getImage(href) {
        const u = require('url').parse(href);
        if (!u.hostname) return Promise.reject(new Error('bad image URL'));
        return this._get(u.hostname, u.path, 'image/jpeg,image/png,*/*', MAX_IMAGE).then((r) => {
            if (r.status !== 200) throw new Error('image HTTP ' + r.status);
            if (r.body.length > MAX_IMAGE) throw new Error('image too large');
            return r.body;
        });
    }

    state() {
        const d = this.data || {};
        return { status: this.status, loading: this.loading, error: this.error,
            image: d.image || null, w: d.w || PHOTO_W, h: d.h || PHOTO_H,
            file: d.file || '', caption: d.caption || '', date: d.date || '', at: d.at || 0 };
    }

    summary() {
        const s = this.state();
        return { status: s.status, loading: s.loading, error: s.error, file: s.file, caption: s.caption, at: s.at };
    }
}

module.exports = { DayPhoto, parseFeed, PHOTO_W, PHOTO_H, EVERY_MS };

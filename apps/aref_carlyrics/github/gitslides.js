'use strict';
/**
 * gitslides.js - images from a public GitHub folder, cached for the news column's gallery card.
 *
 * The setting holds a path, not a full address: "owner/repo" or "owner/repo/tree/main/folder".
 * https://github.com/ is put in front of it automatically. The GitHub contents API lists the
 * folder (JPG and PNG only), the images are downloaded through the Store uplink, cropped to the
 * card's size and kept as raw pixels in the app's data folder, so the slideshow works offline.
 *
 *   const slides = new GithubSlides({ request, dataDir, log, decode });
 *   slides.onChange(fn).start(setting);
 *   slides.state()   // { status, source, items: [{ name, sha, w, h, data }], fetchedAt, error, loading }
 *
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const fs = require('fs');
const path = require('path');
const url = require('url');

const SLIDE_W = 480, SLIDE_H = 336;
const MAX_SLIDES = 8;
const SYNC_MS = 10 * 60 * 1000;          // refresh a cached folder at most this often
const IMAGE_MAX = 10 * 1024 * 1024;      // bytes one picture may be
const API_MAX = 4 * 1024 * 1024;
const UA = 'BMW-HUBS/0.30.0 (iDrive 7 head-unit app)';

function normalize(input) {
    let s = String(input === undefined || input === null ? '' : input).trim();
    if (!s) return '';
    s = s.split('#')[0].split('?')[0];
    s = s.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/^github\.com\/?/i, '');
    s = s.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\.git$/i, '').replace(/^\/|\/$/g, '');
    return s;
}

/** "owner/repo/tree/main/folder" -> { owner, repo, ref: 'main', dir: 'folder', kind: 'tree' }, or null. */
function parse(input) {
    const n = normalize(input);
    if (!n) return null;
    const p = n.split('/').filter(Boolean);
    if (p.length < 2 || !/^[A-Za-z0-9_.-]+$/.test(p[0]) || !/^[A-Za-z0-9_.-]+$/.test(p[1])) return null;
    const rest = p.slice(2);
    let ref = '', dir = '', kind = '';
    if (rest[0] === 'tree' || rest[0] === 'blob') {
        kind = rest[0];
        ref = rest[1] || '';
        dir = rest.slice(2).join('/');
    } else if (rest.length) dir = rest.join('/');
    return { owner: p[0], repo: p[1], ref: ref, dir: dir, kind: kind, path: n };
}

function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
    return (h >>> 0).toString(36);
}

function mkdirp(dir) {
    try { fs.mkdirSync(dir); } catch (e) {
        if (e.code === 'ENOENT') { mkdirp(path.dirname(dir)); return mkdirp(dir); }
        if (e.code !== 'EEXIST') throw e;
    }
}

/** Centre-crop and bilinear-resize RGBA bytes from sw x sh to dw x dh. */
function coverResize(src, sw, sh, dw, dh) {
    if (!(sw > 0 && sh > 0 && dw > 0 && dh > 0)) throw new Error('bad picture size');
    const scale = Math.max(dw / sw, dh / sh), cw = dw / scale, ch = dh / scale;
    const ox = (sw - cw) / 2, oy = (sh - ch) / 2;
    const out = Buffer.alloc(dw * dh * 4);
    for (let y = 0; y < dh; y++) {
        const fy = Math.max(0, Math.min(sh - 1, oy + (y + 0.5) * ch / dh - 0.5));
        const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), wy = fy - y0;
        for (let x = 0; x < dw; x++) {
            const fx = Math.max(0, Math.min(sw - 1, ox + (x + 0.5) * cw / dw - 0.5));
            const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), wx = fx - x0;
            const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4, o = (y * dw + x) * 4;
            for (let k = 0; k < 4; k++) {
                out[o + k] = Math.round((src[a + k] * (1 - wx) + src[b + k] * wx) * (1 - wy) +
                    (src[c + k] * (1 - wx) + src[d + k] * wx) * wy);
            }
        }
    }
    return out;
}

function extOf(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
}

/** A real JPEG or PNG, not an error page a host answered with 200. */
function isImage(buf) {
    return !!buf && buf.length > 8 && ((buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
        (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47));
}

/** EDQUOT (disk quota exceeded) on the car is Node's -122; ENOSPC is no space. */
function isQuota(e) {
    return !!e && (e.code === 'EDQUOT' || e.code === 'ENOSPC' || e.errno === -122 ||
        /quota|no space|unknown system error -122/i.test(String(e.message || '')));
}

function rmrf(p) {
    let st;
    try { st = fs.statSync(p); } catch (e) { return; }
    if (st.isDirectory()) {
        try { fs.readdirSync(p).forEach((n) => rmrf(path.join(p, n))); } catch (e) { /* as far as possible */ }
        try { fs.rmdirSync(p); } catch (e) { /* as far as possible */ }
    } else {
        try { fs.unlinkSync(p); } catch (e) { /* as far as possible */ }
    }
}

class GithubSlides {
    constructor(opts) {
        this.request = opts.request;
        this.dataDir = opts.dataDir;
        this.decode = opts.decode;
        this.log = opts.log || { info: function () {}, warn: function () {} };
        this.onChangeFn = null;
        this.source = '';
        this.cacheDir = '';
        this.items = [];
        this.status = 'off';
        this.fetchedAt = 0;
        this.error = null;
        this.loading = false;
        this.timer = null;
        this.gen = 0;
    }

    onChange(fn) { this.onChangeFn = fn; return this; }

    _notify() {
        if (!this.onChangeFn) return;
        try { this.onChangeFn(); } catch (e) { this.log.warn('github slides: ' + e); }
    }

    start(source) {
        const next = normalize(source);
        if (next !== this.source) {
            this.gen++;
            this.loading = false;
            this.source = next;
            this.cacheDir = next ? path.join(this.dataDir, 'github', hash(next)) : '';
            this.items = [];
            this.fetchedAt = 0;
            this.error = null;
            this.status = next ? 'loading' : 'off';
            this._load();
            this._notify();
        }
        if (!this.source) {
            this.status = 'off';
            this._timer();
            return;
        }
        if (!this.items.length || !this.fetchedAt || Date.now() - this.fetchedAt > SYNC_MS) this.sync();
        else if (this.status !== 'ready') { this.status = 'ready'; this._notify(); }
        this._timer();
    }

    stop() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.gen++;
        this.loading = false;
    }

    _timer() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        if (this.source) this.timer = setInterval(() => { this.sync(); }, SYNC_MS);
    }

    _load() {
        if (!this.cacheDir) return;
        try {
            const idx = JSON.parse(fs.readFileSync(path.join(this.cacheDir, 'index.json'), 'utf8'));
            if (!idx || idx.source !== this.source || !Array.isArray(idx.items)) return;
            const items = [];
            idx.items.forEach((it) => {
                if (!it || !it.file || !it.w || !it.h) return;
                try {
                    const data = fs.readFileSync(path.join(this.cacheDir, it.file));
                    if (data.length !== it.w * it.h * 4) return;
                    items.push({ name: String(it.name || ''), sha: String(it.sha || ''), file: it.file, w: it.w, h: it.h, data: data });
                } catch (e) { /* one missing file: the rest still show */ }
            });
            this.items = items;
            this.fetchedAt = Number(idx.fetchedAt) || 0;
            this.status = items.length ? 'ready' : 'empty';
            this.log.info('github slides: ' + items.length + ' cached from ' + this.source);
        } catch (e) { /* no cache yet */ }
    }

    _get(host, pathname, accept, limit) {
        let current = 'https://' + host + pathname;
        const self = this;
        const once = (n) => {
            const u = url.parse(current);
            if (!u.hostname) return Promise.reject(new Error('bad GitHub URL'));
            return self.request('GET', u.hostname, u.path, { 'User-Agent': UA, Accept: accept }, null, limit).then((r) => {
                if (r.status >= 300 && r.status < 400 && r.headers && r.headers.location && n < 4) {
                    current = url.resolve(current, r.headers.location);
                    return once(n + 1);
                }
                return r;
            });
        };
        return once(0);
    }

    _list(parsed) {
        const base = '/repos/' + encodeURIComponent(parsed.owner) + '/' + encodeURIComponent(parsed.repo) + '/contents';
        const p = parsed.dir ? base + '/' + parsed.dir.split('/').map(encodeURIComponent).join('/') : base;
        const q = parsed.ref ? '?ref=' + encodeURIComponent(parsed.ref) : '';
        return this._get('api.github.com', p + q, 'application/vnd.github+json', API_MAX).then((r) => {
            if (r.status !== 200) throw new Error('GitHub API HTTP ' + r.status);
            const body = JSON.parse(r.body.toString('utf8'));
            return Array.isArray(body) ? body : [body];
        });
    }

    sync() {
        if (!this.source || this.loading) return Promise.resolve();
        const parsed = parse(this.source);
        if (!parsed) { this.error = 'invalid GitHub path'; this.status = this.items.length ? 'ready' : 'error'; this._notify(); return Promise.resolve(); }
        const gen = this.gen, cacheDir = this.cacheDir;
        this.loading = true;
        this.error = null;
        if (!this.items.length) this.status = 'loading';
        this._notify();
        const self = this, t0 = Date.now();
        return this._list(parsed).then((list) => {
            if (gen !== self.gen) return;
            const files = list.filter((f) => f && f.type === 'file' && f.download_url && /\.(jpe?g|png)$/i.test(f.name || '') && (!f.size || f.size <= IMAGE_MAX))
                .sort((a, b) => String(a.name).localeCompare(String(b.name))).slice(0, MAX_SLIDES);
            if (!files.length) {
                if (!self.items.length) { self.status = 'empty'; self.fetchedAt = Date.now(); self._saveIndex([]); }
                return;
            }
            const old = {};
            self.items.forEach((it) => { if (it.sha) old[it.sha + '|' + it.name] = it; });
            const items = [], keep = {};
            files.forEach((f) => {
                const name = String(f.name || ''), sha = String(f.sha || hash(name + '|' + f.download_url));
                const have = old[sha + '|' + name];
                if (have) { items.push(have); keep[have.file] = true; return; }
                items.push({ name: name, sha: sha, file: sha + '.rgba', w: SLIDE_W, h: SLIDE_H, data: null,
                    url: f.download_url, path: f.path, ref: parsed.ref, owner: parsed.owner, repo: parsed.repo });
            });
            const load = (i) => {
                if (i >= items.length || gen !== self.gen) return Promise.resolve();
                const it = items[i];
                if (it.data) return load(i + 1);
                return self._getImage(it).then((buf) => {
                    if (gen !== self.gen) return;
                    const ext = extOf(it.name);
                    const im = self.decode(buf, ext);
                    if (!im || !im.w || !im.h || !im.data) throw new Error('cannot decode ' + it.name);
                    const px = coverResize(im.data, im.w, im.h, SLIDE_W, SLIDE_H);
                    it.data = px;
                    if (self._writeSlide(it.file, px)) keep[it.file] = true;
                    else it.file = null;             // in memory only; the next start fetches it again
                    self.log.info('github slides: ' + it.name + ' ' + im.w + 'x' + im.h + ' -> ' + SLIDE_W + 'x' + SLIDE_H);
                }).catch((e) => {
                    self.log.warn('github slides: ' + it.name + ': ' + (e && e.message || e));
                    it.failed = true; it.error = String(e && e.message || e).slice(0, 100);
                }).then(() => load(i + 1));
            };
            return load(0).then(() => {
                if (gen !== self.gen) return;
                const ok = items.filter((it) => it.data && !it.failed);
                if (!ok.length) {
                    const bad = items.filter((it) => it.error)[0];
                    throw new Error(bad ? 'no picture could be read: ' + bad.error : 'no picture could be read');
                }
                self.items = ok;
                self.fetchedAt = Date.now();
                self.status = 'ready';
                self._saveIndex(ok);
                self._clean(keep, cacheDir);
                self.log.info('github slides: ' + ok.length + ' pictures in ' + (Date.now() - t0) + ' ms');
            });
        }).catch((e) => {
            if (gen !== self.gen) return;
            self.error = String(e && e.message || e).slice(0, 140);
            self.status = self.items.length ? 'ready' : 'error';
            self.log.warn('github slides: ' + self.error);
        }).then(() => {
            if (gen !== self.gen) return;
            self.loading = false;
            self._notify();
        });
    }

    _getImage(it) {
        const fromRaw = (href) => {
            const u = url.parse(href);
            if (!u.hostname) return Promise.reject(new Error('bad image URL'));
            return this._get(u.hostname, u.path, 'image/jpeg,image/png,*/*', IMAGE_MAX).then((r) => {
                if (r.status !== 200) throw new Error('image HTTP ' + r.status);
                if (r.body.length > IMAGE_MAX) throw new Error('image too large');
                if (!isImage(r.body)) throw new Error('not an image');
                return r.body;
            });
        };
        // raw.githubusercontent.com first; if the car's uplink cannot reach it, the same file comes
        // through the contents API's base64 (the listing host, which just answered)
        return fromRaw(it.url).catch((rawErr) => {
            if (!it.path || !it.ref) throw rawErr;
            const p = '/repos/' + encodeURIComponent(it.owner) + '/' + encodeURIComponent(it.repo) + '/contents/' +
                String(it.path).split('/').map(encodeURIComponent).join('/') + '?ref=' + encodeURIComponent(it.ref);
            return this._get('api.github.com', p, 'application/vnd.github+json', API_MAX).then((r) => {
                if (r.status !== 200) throw new Error('raw: ' + rawErr.message + '; API: HTTP ' + r.status);
                const j = JSON.parse(r.body.toString('utf8'));
                if (!j || j.encoding !== 'base64' || !j.content) throw new Error('raw: ' + rawErr.message + '; API: no content');
                const buf = Buffer.from(String(j.content).replace(/\s+/g, ''), 'base64');
                if (!isImage(buf)) throw new Error('raw: ' + rawErr.message + '; API: not an image');
                return buf;
            });
        });
    }

    /** Make room when the app's data quota is full: other sources' galleries and decoded covers
     *  are caches and can be rebuilt. Called only after a write failed with EDQUOT/ENOSPC. */
    _freeSpace() {
        try {
            const root = path.join(this.dataDir, 'github');
            fs.readdirSync(root).forEach((n) => {
                const d = path.join(root, n);
                if (path.resolve(d) !== path.resolve(this.cacheDir)) rmrf(d);
            });
        } catch (e) { /* no old galleries */ }
        try {
            const covers = path.join(this.dataDir, 'covers');
            fs.readdirSync(covers).filter((n) => /\.rgba$/.test(n)).forEach((n) => {
                try { fs.unlinkSync(path.join(covers, n)); } catch (e) { /* next */ }
            });
        } catch (e) { /* no decoded cover cache */ }
        this.log.info('github slides: freed the cache after a disk-quota error');
    }

    _writeSlide(file, px) {
        const write = () => {
            mkdirp(this.cacheDir);
            const out = path.join(this.cacheDir, file);
            fs.writeFileSync(out + '.tmp', px);
            fs.renameSync(out + '.tmp', out);
        };
        try { write(); return true; } catch (e) {
            if (!isQuota(e)) throw e;
            this.log.warn('github slides: cache write: ' + (e.message || e) + ' - freeing space');
            this._freeSpace();
            try { write(); return true; } catch (e2) {
                if (!isQuota(e2)) throw e2;
                this.log.warn('github slides: still no cache space; the picture stays in memory');
                return false;
            }
        }
    }

    _saveIndex(items) {
        if (!this.cacheDir) return;
        try {
            mkdirp(this.cacheDir);
            const idx = {
                v: 1, source: this.source, fetchedAt: this.fetchedAt,
                items: items.filter((it) => it.file).map((it) => ({ name: it.name, sha: it.sha, file: it.file, w: it.w, h: it.h })),
            };
            const f = path.join(this.cacheDir, 'index.json');
            fs.writeFileSync(f + '.tmp', JSON.stringify(idx));
            fs.renameSync(f + '.tmp', f);
        } catch (e) { this.log.warn('github slides: cache index: ' + e); }
    }

    _clean(keep, dir) {
        dir = dir || this.cacheDir;
        try {
            fs.readdirSync(dir).forEach((n) => {
                if (/\.rgba$/.test(n) && !keep[n]) fs.unlinkSync(path.join(dir, n));
                if (/\.rgba\.tmp$/.test(n)) fs.unlinkSync(path.join(dir, n));
            });
        } catch (e) { /* nothing to clean */ }
    }

    state() {
        return {
            status: this.status, source: this.source, items: this.items,
            fetchedAt: this.fetchedAt, error: this.error, loading: this.loading,
        };
    }

    /** Without the pixel buffers, for the Probe page and the report. */
    summary() {
        return {
            status: this.status, source: this.source, count: this.items.length,
            fetchedAt: this.fetchedAt, error: this.error, loading: this.loading,
        };
    }
}

module.exports = { GithubSlides: GithubSlides, parse: parse, normalize: normalize, coverResize: coverResize, SLIDE_W: SLIDE_W, SLIDE_H: SLIDE_H, MAX_SLIDES: MAX_SLIDES };

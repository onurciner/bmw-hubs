'use strict';
/**
 * news.js - the News card: Turkish politics, technology and sport headlines.
 *
 * BBC Türkçe, Webtekno and Anadolu Ajansı publish public RSS feeds that need no key and no account.
 * They are fetched every 30 minutes, merged with the items already on the car and cached in
 * <data>/news.json. Without internet the last cache stays on the card; a failed refresh never clears
 * it. The card rotates through the queue every minute.
 *
 * Only the feed URLs are requested; no car or driver data is sent.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const fs = require('fs');
const path = require('path');

const USER_AGENT = 'BMW-HUBS/0.14.1 (iDrive 7 head-unit app)';
const EVERY_MS = 30 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const ROTATE_MS = 60 * 1000;
const CACHE_MAX = 400;
const FEEDS = [
    { category: 'GUNDEM', source: 'BBC TURKCE', host: 'feeds.bbci.co.uk', path: '/turkce/rss.xml' },
    { category: 'TEKNOLOJI', source: 'WEBTEKNO', host: 'www.webtekno.com', path: '/rss.xml' },
    { category: 'SPOR', source: 'AA SPOR', host: 'www.aa.com.tr', path: '/tr/rss/default?cat=spor' },
];
const isNum = (v) => typeof v === 'number' && isFinite(v);

function decodeEntities(s) {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return String(s === undefined || s === null ? '' : s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code) => {
        if (code.charAt(0) === '#') {
            const n = code.charAt(1).toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
            if (isNum(n) && n > 0 && n <= 0x10ffff) {
                try { return String.fromCodePoint(n); } catch (e) { return m; }
            }
            return m;
        }
        const v = named[code.toLowerCase()];
        return v === undefined ? m : v;
    });
}

/** RSS/Atom text: CDATA, tags and entities removed, one line. */
function xmlText(v) {
    let s = String(v === undefined || v === null ? '' : v);
    s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    s = s.replace(/<[^>]*>/g, ' ');
    s = decodeEntities(s);
    s = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...');
    return s.replace(/\s+/g, ' ').trim();
}

/** A stable key for merging the same headline from two fetches. */
function keyOf(title) {
    return String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function parseRss(xml, feed) {
    const out = [];
    const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = re.exec(String(xml || '')))) {
        const block = m[1];
        const title = xmlText((/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(block) || [])[1]);
        if (!title) continue;
        let link = xmlText((/<link\b[^>]*>([\s\S]*?)<\/link>/i.exec(block) || [])[1]);
        if (!link) {
            const href = /<link\b[^>]*href="([^"]+)"/i.exec(block);
            link = href ? decodeEntities(href[1]) : '';
        }
        if (!link) link = xmlText((/<guid\b[^>]*>([\s\S]*?)<\/guid>/i.exec(block) || [])[1]);
        const pub = Date.parse(xmlText((/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i.exec(block) || [])[1])) || 0;
        out.push({
            title: title.slice(0, 300),
            link: link.slice(0, 500),
            category: String(feed.category || 'NEWS').toUpperCase(),
            source: String(feed.source || 'BBC NEWS').toUpperCase(),
            published: pub,
        });
    }
    return out;
}

class News {
    /**
     * opts: { request, dataDir, everyMs, rotateMs }; onChange(): new items or the rotation changed.
     */
    constructor(opts, log, onChange) {
        opts = opts || {};
        this.request = opts.request;
        this.log = log || { info: function () {}, warn: function () {} };
        this.onChange = onChange || function () {};
        this.cachePath = opts.dataDir ? path.join(opts.dataDir, 'news.json') : null;
        this.everyMs = isNum(opts.everyMs) && opts.everyMs >= 60000 ? opts.everyMs : EVERY_MS;
        this.rotateMs = isNum(opts.rotateMs) && opts.rotateMs >= 1000 ? opts.rotateMs : ROTATE_MS;
        this.items = [];
        this.fetchedAt = 0;
        this.lastError = '';
        this.fetching = false;
        this.started = false;
        this.index = 0;
        this.timer = null;
        this.rotateTimer = null;
        this._load();
    }

    start() {
        this.started = true;
        this._schedule(this.items.length ? Math.max(0, this.everyMs - (Date.now() - this.fetchedAt)) : 0);
        if (this.rotateTimer) clearInterval(this.rotateTimer);
        this.rotateTimer = setInterval(() => {
            if (!this.started || !this.items.length) return;
            this.index = (this.index + 1) % this.items.length;
            this.onChange();
        }, this.rotateMs);
        if (this.rotateTimer.unref) this.rotateTimer.unref();
        this.onChange();
    }

    stop() {
        this.started = false;
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        if (this.rotateTimer) { clearInterval(this.rotateTimer); this.rotateTimer = null; }
    }

    /** The queue, newest first, interleaved by category so the card changes subject. */
    queue() {
        if (!this.items.length) return [];
        const cats = [];
        this.items.forEach((it) => {
            const c = String(it.category || 'NEWS').toUpperCase();
            if (cats.indexOf(c) < 0) cats.push(c);
        });
        const groups = {};
        cats.forEach((c) => { groups[c] = []; });
        this.items.forEach((it) => {
            const c = String(it.category || 'NEWS').toUpperCase();
            if (!groups[c]) groups[c] = [];
            groups[c].push(it);
        });
        const out = [];
        let any = true;
        while (any) {
            any = false;
            cats.forEach((c) => {
                const g = groups[c];
                if (g && g.length) { out.push(g.shift()); any = true; }
            });
        }
        return out;
    }

    /** The current item and the next `n` - 1 items, wrapping around the queue. */
    current(n) {
        const q = this.queue(), out = [];
        if (!q.length) return out;
        n = Math.max(1, n || 3);
        for (let i = 0; i < n && i < q.length; i++) out.push(q[(this.index + i) % q.length]);
        return out;
    }

    /** What the card says about the feed itself. */
    status(online) {
        return {
            online: online === true,
            count: this.items.length,
            fetchedAt: this.fetchedAt,
            fetching: this.fetching,
            error: this.lastError,
            cached: this.items.length > 0 && (this.lastError !== '' || this.fetchedAt === 0),
        };
    }

    _schedule(ms) {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        if (!this.started) return;
        this.timer = setTimeout(() => { this.timer = null; this._fetch(); }, Math.max(0, ms));
        if (this.timer.unref) this.timer.unref();
    }

    _fetch() {
        if (!this.started || this.fetching) return;
        this.fetching = true;
        Promise.all(FEEDS.map((feed) => this._feed(feed))).then((lists) => {
            const incoming = [];
            let answered = 0;
            lists.forEach((list) => {
                if (list && list.length) { answered++; list.forEach((it) => incoming.push(it)); }
            });
            this.fetching = false;
            if (!answered) {
                this.lastError = 'no feed answered';
                this.log.warn('news: no feed answered (keeping the cache)');
                this._schedule(RETRY_MS);
                this.onChange();
                return;
            }
            const seen = {};
            const all = [];
            this.items.concat(incoming).forEach((item) => {
                if (!item || !item.title) return;
                const k = keyOf(item.title);
                if (!k || seen[k]) return;
                seen[k] = 1;
                all.push(item);
            });
            all.sort((a, b) => (b.published || 0) - (a.published || 0));
            this.items = all.slice(0, CACHE_MAX);
            this.fetchedAt = Date.now();
            this.lastError = '';
            this.index = 0;
            this._save();
            this.log.info('news: ' + this.items.length + ' items from ' + answered + ' feed' + (answered === 1 ? '' : 's'));
            this._schedule(this.everyMs);
            this.onChange();
        }).catch((e) => {
            this.fetching = false;
            this.lastError = String(e && e.message || e);
            this.log.warn('news: ' + this.lastError + ' (keeping the cache)');
            this._schedule(RETRY_MS);
            this.onChange();
        });
    }

    _feed(feed) {
        return this.request('GET', feed.host, feed.path, {
            'User-Agent': USER_AGENT, 'Accept': 'application/rss+xml, application/xml, text/xml',
        }).then((r) => {
            if (r.status !== 200) throw new Error('HTTP ' + r.status);
            return parseRss(r.body.toString('utf8'), feed);
        }).catch((e) => {
            this.log.info('news: ' + feed.category + ': ' + (e && e.message || e));
            return [];
        });
    }

    _load() {
        if (!this.cachePath) return;
        let c = null;
        try { c = JSON.parse(fs.readFileSync(this.cachePath, 'utf8')); } catch (e) { return; }
        if (!c || !Array.isArray(c.items)) return;
        const items = [];
        c.items.forEach((it) => {
            if (!it || typeof it.title !== 'string' || !it.title.trim()) return;
            items.push({
                title: it.title.trim().slice(0, 300),
                link: typeof it.link === 'string' ? it.link.slice(0, 500) : '',
                category: String(it.category || 'NEWS').toUpperCase(),
                source: String(it.source || 'BBC NEWS').toUpperCase(),
                published: isNum(it.published) ? it.published : 0,
            });
        });
        items.sort((a, b) => (b.published || 0) - (a.published || 0));
        this.items = items.slice(0, CACHE_MAX);
        this.fetchedAt = isNum(c.fetchedAt) ? c.fetchedAt : 0;
    }

    _save() {
        if (!this.cachePath) return;
        try {
            fs.writeFileSync(this.cachePath, JSON.stringify({ v: 1, fetchedAt: this.fetchedAt, items: this.items }));
        } catch (e) { /* data folder not writable */ }
    }
}

module.exports = { News, parseRss, FEEDS };

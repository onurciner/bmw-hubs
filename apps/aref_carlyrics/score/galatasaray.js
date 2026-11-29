'use strict';
/**
 * galatasaray.js - the next Galatasaray match, its score and the minute, for the weather card's scoreboard.
 *
 * Adapted from bmw-cluster's shared/galatasaray.js (MIT). ESPN's public fixtures endpoint lists the club's
 * next matches (Super Lig, Champions League and the cups). The next fixture is cached on the car; around
 * kick-off the small core status and score endpoints are polled once a minute. Before the match the card
 * shows "-" and the Turkish date/time; during it the score and minute; after the final whistle the final
 * score stays for one day, then the next fixture is shown. Crests are cached as RGBA too.
 *
 * No key and no personal data: only the club's fixed team id (432) and its match ids are sent.
 * Node 8: no optional chaining, no ??, no fetch.
 */
const fs = require('fs');
const path = require('path');
const urlmod = require('url');
const png = require('./kit/png');
const jpeg = require('./jpeg_decoder');

const TEAM_ID = '432';

/** A tiny callback wrapper over the app's open http client, so the ESPN code keeps its original shape. */
function netFor(request) {
    return {
        get(u, opts, cb) {
            let parsed = null, done = false;
            try { parsed = urlmod.parse(u); } catch (e) { cb(e); return null; }
            if (!parsed || !parsed.hostname) { cb(new Error('bad URL')); return null; }
            const finish = (err, res) => { if (done) return; done = true; cb(err, res); };
            request('GET', parsed.hostname, parsed.path, (opts && opts.headers) || {}).then(
                (res) => finish(null, res), (err) => finish(err)
            );
            return { abort() { done = true; } };
        },
    };
}

const FIXTURES_URL = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/' + TEAM_ID + '/schedule?fixture=true';
const POLL_MS = 60 * 1000;
const FIXTURE_TTL = 6 * 60 * 60 * 1000;
const POST_KEEP_MS = 24 * 60 * 60 * 1000;
const NEAR_KICKOFF_MS = 2 * 60 * 60 * 1000;
const PAST_KICKOFF_MS = 6 * 60 * 60 * 1000;
const APPROX_MATCH_MS = 3 * 60 * 60 * 1000;
const MAX_JSON = 1024 * 1024;
const TIMEOUT_MS = 12000;
const LOGO_RETRY_MS = 2 * 60 * 1000;
const USER_AGENT = 'BMW-HUBS/0.20.0 (iDrive 7 head-unit app)';
const LOGO = 52;

const isNum = (v) => typeof v === 'number' && isFinite(v);

/** Uppercase, plain ASCII team text for the baked fonts. */
function cleanName(v) {
    let s = String(v === undefined || v === null ? '' : v).trim();
    s = s.replace(/[\u0130\u0131]/g, 'I').replace(/[\u015e\u015f]/g, 'S').replace(/[\u011e\u011f]/g, 'G')
        .replace(/[\u00c7\u00e7]/g, 'C').replace(/[\u00d6\u00f6]/g, 'O').replace(/[\u00dc\u00fc]/g, 'U')
        .replace(/[^\x20-\x7e]/g, '');
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* no ICU */ }
    return s.toUpperCase().replace(/\s+/g, ' ').trim();
}

/** Date and time in Turkey (UTC+3, no daylight saving), e.g. 24.11 20:45. */
function trDate(ms) {
    const d = new Date(ms + 3 * 60 * 60 * 1000);
    const p = (n) => (n < 10 ? '0' : '') + n;
    return p(d.getUTCDate()) + '.' + p(d.getUTCMonth() + 1) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}

/** Whether a crest buffer has any visible pixels (a cached empty/transparent image is not a crest). */
function hasInk(buf) {
    for (let i = 3; i < buf.length; i += 4) if (buf[i] > 8) return true;
    return false;
}

/** A team logo PNG/JPEG, centre-cropped square and resized to the scoreboard's LOGO x LOGO RGBA. */
function logoRGBA(buf) {
    const pngImage = buf[0] === 0x89 && buf[1] === 0x50;
    const img = pngImage ? png.decode(buf) : jpeg(buf, { useTArray: false, formatAsRGBA: true });
    if (!img || !img.data) throw new Error('unreadable logo');
    const w = pngImage ? img.w : img.width, h = pngImage ? img.h : img.height, side = Math.min(w, h), sx = (w - side) / 2, sy = (h - side) / 2;
    const src = img.data, out = Buffer.alloc(LOGO * LOGO * 4);
    const sample = (x, y, o) => {
        const x0 = Math.max(0, Math.min(w - 1, Math.floor(x))), y0 = Math.max(0, Math.min(h - 1, Math.floor(y)));
        const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
        const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, d = (y1 * w + x1) * 4;
        for (let k = 0; k < 4; k++) {
            const u = src[a + k] + (src[b + k] - src[a + k]) * fx;
            const v = src[c + k] + (src[d + k] - src[c + k]) * fx;
            out[o + k] = Math.max(0, Math.min(255, Math.round(u + (v - u) * fy)));
        }
    };
    for (let y = 0; y < LOGO; y++) {
        const yy = sy + (y + 0.5) * side / LOGO - 0.5;
        for (let x = 0; x < LOGO; x++) sample(sx + (x + 0.5) * side / LOGO - 0.5, yy, (y * LOGO + x) * 4);
    }
    if (!hasInk(out)) throw new Error('empty logo');
    return out;
}

/**
 * ESPN's crest URLs are on a.espncdn.com, which some car uplinks reset; cdn.espn.com serves the same files.
 * Try the mirror first, then the URL ESPN gave us.
 */
function logoUrls(url) {
    const u = String(url || '');
    const mirror = u.replace(/^https?:\/\/a\d*\.espncdn\.com\//i, 'https://cdn.espn.com/');
    const dark = mirror.replace('/teamlogos/soccer/500/', '/teamlogos/soccer/500-dark/');
    const out = [];
    [mirror, dark, u].forEach((v) => { if (v && out.indexOf(v) < 0) out.push(v); });
    return out;
}

/** ESPN's crest path for a team id, when the fixture has no logo href. */
function logoUrl(id) {
    return id ? 'https://cdn.espn.com/i/teamlogos/soccer/500/' + encodeURIComponent(id) + '.png' : '';
}


class Galatasaray {
    /**
     * opts: { dataDir }. onChange(): the scoreboard text changed.
     */
    constructor(opts, log, onChange) {
        opts = opts || {};
        this.request = opts.request;
        this.net = netFor(this.request);
        this.log = log || { info: function () {}, warn: function () {} };
        this.onChange = onChange || function () {};
        this.cachePath = opts.dataDir ? path.join(opts.dataDir, 'gs.json') : null;
        this.fixtures = [];
        this.fixturesAt = 0;
        this.match = null;
        this.logos = { gs: null, opp: null };
        this.started = false;
        this.wanted = false;
        this.timer = null;
        this.req = null;
        this.busy = false;
        this.warned = '';
        this._load();
    }

    /** Start or stop the one-minute feed while the layout shows the scoreboard. */
    want(on) {
        on = on === true;
        if (on === this.wanted) return;
        this.wanted = on;
        if (on) this._start(); else this._stop();
    }

    start() { this.wanted = true; this._start(); }
    stop() { this.wanted = false; this._stop(); }

    /** The four texts the Dusk scoreboard draws. */
    data() {
        const m = this.match;
        if (!m) return { home: 'GALATASARAY', away: 'NO MATCH', score: '-', info: '' };
        return {
            home: 'GALATASARAY',
            away: m.opponent || 'GALATASARAY',
            score: m.state === 'pre' ? '-' : (isNum(m.gsScore) && isNum(m.oppScore) ? m.gsScore + ' - ' + m.oppScore : '-'),
            info: m.info || '',
            gsAbbr: m.gsAbbr || 'GS',
            oppAbbr: m.oppAbbr || '',
        };
    }

    /** The current match's crest for a side ('gs' or 'opp'), or null (the HUD then draws nothing). */
    logo(side) {
        if (!this.match) return null;
        const id = side === 'gs' ? this.match.gsId : this.match.oppId;
        const l = this.logos[side];
        return l && String(l.id) === String(id) && l.buf && l.buf.length === LOGO * LOGO * 4 ? l.buf : null;
    }

    _start() {
        if (this.started) return;
        this.started = true;
        this.warned = '';
        this._publish();
        // A cached final result older than a day is done; the next fixture can come from the cache/refresh at once.
        this._tick();
    }

    _stop() {
        this.started = false;
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        const req = this.req;
        this.req = null;
        if (req) { try { req.abort(); } catch (e) { /* gone */ } }
        this.busy = false;
    }

    _timer(ms) {
        if (!this.started || !this.wanted) return;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => { this.timer = null; this._tick(); }, Math.max(1000, ms));
        if (this.timer.unref) this.timer.unref();
    }

    _tick() {
        if (!this.started || !this.wanted) return;
        const now = Date.now();
        // A final score stays for one day, then the next fixture is selected.
        if (this.match && this.match.finishedAt && now - this.match.finishedAt >= POST_KEEP_MS) {
            this.log.info('gs: final score shown for a day, moving to the next match');
            this.match = null;
            this._save();
        }
        if (this.match) {
            this._ensureLogos(this.match);
            if (this.match.state === 'post') { this._publish(); return this._timer(POLL_MS); }
            if (now < Date.parse(this.match.date) - NEAR_KICKOFF_MS) { this._publish(); return this._timer(POLL_MS); }
            return this._poll();
        }
        this._needFixtures((err) => {
            if (!this.started || !this.wanted) return;
            if (err && !this.fixtures.length) {
                this._warn('gs: ' + (err.message || err));
                return this._timer(POLL_MS);
            }
            this._select(now);
            this._publish();
            if (this.match && now >= Date.parse(this.match.date) - NEAR_KICKOFF_MS) this._poll();
            else this._timer(POLL_MS);
        });
    }

    /** Refresh the fixture list when it is old, then call back. A network error keeps the old list. */
    _needFixtures(cb) {
        if (this.fixtures.length && Date.now() - this.fixturesAt < FIXTURE_TTL) return cb(null);
        this._getJson(FIXTURES_URL, (err, j) => {
            if (!err && j && Array.isArray(j.events)) {
                this.fixtures = j.events;
                this.fixturesAt = Date.now();
                this._save();
                this.log.info('gs: ' + this.fixtures.length + ' fixtures');
                return cb(null);
            }
            cb(err || new Error('no fixtures'));
        });
    }

    /** The next fixture, including one that started within the last few hours (a live or just-finished match). */
    _select(now) {
        const rows = (this.fixtures || []).filter((e) => e && e.id && e.date).map((e) => {
            const t = Date.parse(e.date);
            return { e: e, t: t };
        }).filter((x) => isNum(x.t) && x.t >= now - PAST_KICKOFF_MS).sort((a, b) => a.t - b.t);
        if (!rows.length) { this.match = null; this._save(); return; }
        const e = rows[0].e, comp = (e.competitions || [])[0] || {}, teams = comp.competitors || [];
        if (teams.length < 2) { this.match = null; this._save(); return; }
        const gs = teams.filter((x) => String(x.id) === TEAM_ID)[0];
        const op = teams.filter((x) => String(x.id) !== TEAM_ID)[0];
        if (!gs || !op || !e.league || !e.league.slug) { this.match = null; this._save(); return; }
        const gsHome = gs.homeAway === 'home';
        const teamMeta = (c) => {
            const t = c.team || c;
            const logos = (t.logos || c.logos || []).filter((l) => l && typeof l.href === 'string' && /\.(png|jpe?g)(\?|$)/i.test(l.href));
            const def = logos.filter((l) => (l.rel || []).indexOf('default') >= 0)[0] || logos[0];
            const id = String(c.id || t.id || '');
            return {
                abbr: cleanName(t.abbreviation || t.shortDisplayName || ''),
                logo: def ? String(def.href) : logoUrl(id),
            };
        };
        const gm = teamMeta(gs), om = teamMeta(op);
        const gsAbbr = gm.abbr || 'GS', oppAbbr = om.abbr || 'RAKIP';
        this.match = {
            id: String(e.id),
            league: String(e.league.slug),
            date: e.date,
            gsId: String(gs.id),
            oppId: String(op.id),
            opponent: cleanName(op.team && op.team.displayName || op.displayName || ''),
            gsAbbr: gsAbbr,
            oppAbbr: oppAbbr,
            gsLogo: gm.logo,
            oppLogo: om.logo,
            gsHome: gsHome,
            state: 'pre',
            info: trDate(Date.parse(e.date)),
            gsScore: null,
            oppScore: null,
            finishedAt: null,
            approxFinishAt: Date.parse(e.date) + APPROX_MATCH_MS,
        };
        if (!this.logos.gs || String(this.logos.gs.id) !== this.match.gsId) this.logos.gs = { id: this.match.gsId, buf: null, real: false, url: gm.logo, loading: false };
        if (!this.logos.opp || String(this.logos.opp.id) !== this.match.oppId) this.logos.opp = { id: this.match.oppId, buf: null, real: false, url: om.logo, loading: false };
        this.log.info('gs: next "' + this.match.opponent + '" ' + this.match.date + ' (' + this.match.league + ')');
        this._save();
        this._publish();
        this._ensureLogos(this.match);
    }

    /** Poll the tiny status and score endpoints; only around kick-off. */
    _poll() {
        const m = this.match;
        if (!m || this.busy) return this._timer(POLL_MS);
        this.busy = true;
        const base = 'https://sports.core.api.espn.com/v2/sports/soccer/leagues/' + encodeURIComponent(m.league) +
            '/events/' + encodeURIComponent(m.id) + '/competitions/' + encodeURIComponent(m.id);
        const statusUrl = base + '/status?lang=en&region=us';
        const gsUrl = base + '/competitors/' + encodeURIComponent(m.gsId) + '/score?lang=en&region=us';
        const opUrl = base + '/competitors/' + encodeURIComponent(m.oppId) + '/score?lang=en&region=us';
        this._getJson(statusUrl, (e1, status) => {
            if (!this.started || !this.wanted || this.match !== m) { this.busy = false; return; }
            if (e1) {
                this.busy = false;
                this._warn('gs: status ' + (e1.message || e1));
                return this._timer(POLL_MS);
            }
            this._getJson(gsUrl, (e2, gs) => {
                if (!this.started || !this.wanted || this.match !== m) { this.busy = false; return; }
                this._getJson(opUrl, (e3, op) => {
                    this.busy = false;
                    if (!this.started || !this.wanted || this.match !== m) return;
                    if (e2 || e3) {
                        this._warn('gs: score ' + ((e2 || e3).message || (e2 || e3)));
                        return this._timer(POLL_MS);
                    }
                    const type = status && status.type || {};
                    const was = m.state;
                    const state = type.state === 'in' ? 'live' : type.state === 'post' ? 'post' : 'pre';
                    m.gsScore = gs && isNum(gs.value) ? Math.round(gs.value) : m.gsScore;
                    m.oppScore = op && isNum(op.value) ? Math.round(op.value) : m.oppScore;
                    m.state = state;
                    if (state === 'live') {
                        const clock = String(status.displayClock || '').trim();
                        m.info = /half.?time/i.test(type.description || '') ? 'HT' : (clock || '');
                    } else if (state === 'post') {
                        m.info = 'FT';
                        if (!m.finishedAt) m.finishedAt = was === 'live' ? Date.now() : Math.min(Date.now(), m.approxFinishAt || Date.now());
                    } else {
                        m.info = trDate(Date.parse(m.date));
                        m.finishedAt = null;
                    }
                    this._publish();
                    // Do not rewrite the cached fixture list every minute: only a state change needs the disk.
                    if (state !== was || state === 'post') this._save();
                    if (state === 'post' && was !== 'post') this.log.info('gs: final ' + m.gsScore + '-' + m.oppScore + ' (' + m.opponent + ')');
                    this._timer(POLL_MS);
                });
            });
        });
    }

    _getJson(url, cb) {
        let req = null;
        req = this.net.get(url, { headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' }, limit: MAX_JSON, timeout: TIMEOUT_MS }, (err, res) => {
            if (this.req === req) this.req = null;
            if (err) return cb(err);
            if (res.status !== 200) return cb(new Error('HTTP ' + res.status));
            let j;
            try { j = JSON.parse(res.body.toString('utf8')); } catch (e) { return cb(e); }
            cb(null, j);
        });
        this.req = req;
    }

    _publish() { try { this.onChange(this.data()); } catch (e) { /* the HUD was stopped */ } }

    /** Download the two crests once per team; the initials placeholder stays if this fails. */
    _ensureLogos(m) {
        if (!m) return;
        const one = (side, id, url, abbr) => {
            if (!url) return;
            let l = this.logos[side];
            if (!l || String(l.id) !== String(id)) { l = this.logos[side] = { id: String(id), buf: null, real: false, url: url, loading: false }; }
            if (l.real || l.loading || (l.failedAt && Date.now() - l.failedAt < LOGO_RETRY_MS)) return;
            l.loading = true;
            const urls = logoUrls(url);
            const attempt = (i) => {
                this._getImage(urls[i], (err, buf) => {
                    const cur = this.match;
                    if (!cur || (side === 'gs' ? cur.gsId : cur.oppId) !== String(id)) return;
                    let px = null;
                    if (!err) { try { px = logoRGBA(buf); } catch (e) { err = e; } }
                    if (err && i + 1 < urls.length) { attempt(i + 1); return; }
                    l.loading = false;
                    if (err) { l.failedAt = Date.now(); this._warn('gs: logo ' + (err.message || err)); return; }
                    this.logos[side] = { id: String(id), buf: px, real: true, url: urls[i], loading: false };
                    this._save();
                    this._publish();
                    if (this.logos.gs && this.logos.opp && this.logos.gs.real && this.logos.opp.real) this.log.info('gs: team crests ready');
                });
            };
            attempt(0);
        };
        one('gs', m.gsId, m.gsLogo || logoUrl(m.gsId), m.gsAbbr);
        one('opp', m.oppId, m.oppLogo || logoUrl(m.oppId), m.oppAbbr);
    }

    _getImage(url, cb) {
        this.net.get(url, { headers: { 'User-Agent': USER_AGENT, 'Accept': 'image/*' }, limit: 512 * 1024, timeout: TIMEOUT_MS }, (err, res) => {
            if (err) return cb(err);
            if (res.status !== 200) return cb(new Error('HTTP ' + res.status));
            cb(null, res.body);
        });
    }

    _warn(s) {
        if (s === this.warned) return;
        this.warned = s;
        this.log.warn(s);
    }

    _load() {
        if (!this.cachePath) return;
        let c = null;
        try { c = JSON.parse(fs.readFileSync(this.cachePath, 'utf8')); } catch (e) { return; }
        if (!c || typeof c !== 'object') return;
        if (Array.isArray(c.fixtures)) this.fixtures = c.fixtures;
        if (isNum(c.fixturesAt)) this.fixturesAt = c.fixturesAt;
        if (c.match && c.match.id && c.match.date && c.match.league) {
            const m = c.match;
            const approxEnd = Date.parse(m.date) + APPROX_MATCH_MS;
            const fresh = m.finishedAt ? Date.now() - m.finishedAt < POST_KEEP_MS : approxEnd >= Date.now() - POST_KEEP_MS;
            if (fresh) {
                if (m.state === 'pre') m.info = trDate(Date.parse(m.date));
                if (m.state === 'post' && !isNum(m.finishedAt)) m.finishedAt = Math.min(Date.now(), approxEnd);
                this.match = m;
            }
        }
        if (c.logos && typeof c.logos === 'object') {
            ['gs', 'opp'].forEach((side) => {
                const l = c.logos[side];
                if (!l || !l.id || typeof l.buf !== 'string') return;
                try {
                    const buf = Buffer.from(l.buf, 'base64');
                    if (buf.length === LOGO * LOGO * 4 && hasInk(buf)) this.logos[side] = { id: String(l.id), buf: buf, real: !!l.real, url: l.url || '', loading: false };
                } catch (e) { /* bad cache */ }
            });
        }
    }

    _save() {
        if (!this.cachePath) return;
        const logos = {};
        ['gs', 'opp'].forEach((side) => {
            const l = this.logos[side];
            if (l && l.buf && l.buf.length === LOGO * LOGO * 4) logos[side] = { id: l.id, real: !!l.real, url: l.url || '', buf: l.buf.toString('base64') };
        });
        try {
            fs.writeFileSync(this.cachePath, JSON.stringify({ v: 1, fixtures: this.fixtures, fixturesAt: this.fixturesAt, match: this.match, logos: logos }));
        } catch (e) { /* read-only data folder */ }
    }
}

module.exports = Galatasaray;
module.exports.trDate = trDate;
module.exports.cleanName = cleanName;
module.exports.LOGO = LOGO;
module.exports.netFor = netFor;

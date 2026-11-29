'use strict';
/**
 * trafficlight.js - the car's own traffic-light recognition, read-only.
 *
 * The front camera's picture is not available to an app, but BMW publishes what the camera
 * recognised over SOME/IP: de.bmw.environmentalmodel.TrafficLightRecognitionFrontCameraLegacy
 * (0xD536), event RecognitionTrafficLightCamera. The event carries raw codes; on one 2020 G12
 * 750i the owner matched 0 to red and 2 to green. Yellow has not been matched, and the service
 * sends only while the camera follows a light, so nothing here is a driving aid.
 *
 * Node 8: no ?., ??, object spread or optional catch binding.
 */

const IFACE = 'de.bmw.environmentalmodel.TrafficLightRecognitionFrontCameraLegacy';
const EVENT = 'RecognitionTrafficLightCamera';
const FRESH_MS = 1500;              // no event for this long: the last colour is not shown
const NO_LIGHT_ID = 63;             // the catalog's default for "no light"
const NO_LIGHT_COLOR = 15;

function num(v) {
    if (typeof v === 'number' && isFinite(v)) return v;
    if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return null;
}

/** The first value named `key`: the value itself or a wrapper a few levels down. */
function pick(v, key, depth) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    if (v[key] !== undefined) return v[key];
    if ((depth || 0) >= 3) return undefined;
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length; i++) {
        const found = pick(v[keys[i]], key, (depth || 0) + 1);
        if (found !== undefined) return found;
    }
    return undefined;
}

/** The event value -> { id, color, status, arrow, quality, present } (raw codes, no guesses). */
function decode(value) {
    const id = num(pick(value, 'trafficLightID'));
    const color = num(pick(value, 'trafficLightColor'));
    if (id === null && color === null) return null;
    return {
        id: id,
        color: color,
        status: num(pick(value, 'trafficLightStatus')),
        arrow: num(pick(value, 'trafficLightArrow')),
        quality: num(pick(value, 'qualityRecognitionTrafficLight')),
        present: id !== null && id !== NO_LIGHT_ID && color !== null && color !== NO_LIGHT_COLOR,
    };
}

/** 0 red and 2 green are the two codes matched on a car; everything else is unknown. */
function colourOf(code) {
    return code === 0 ? 'red' : code === 2 ? 'green' : '';
}

class TrafficLight {
    constructor(signals, log) {
        this.signals = signals;
        this.log = log;
        this.proxy = null;
        this.started = false;
        this.stopped = false;
        this.subscribed = false;
        this.available = false;
        this.error = null;
        this.count = 0;
        this.lastAt = null;
        this.latest = null;
        this.seen = {};
        this.seenCount = 0;
        this.gen = 0;
    }

    start() {
        if (this.started) return;
        this.started = true;
        this.stopped = false;
        this.gen++;
        const gen = this.gen;
        this.count = 0;
        this.lastAt = null;
        this.latest = null;
        this.error = null;
        this.available = false;
        this.subscribed = false;
        if (!this.signals || typeof this.signals.proxy !== 'function') {
            this.error = 'no SOME/IP';
            return;
        }
        const self = this;
        this.signals.proxy(IFACE, '1').then(function (p) {
            if (self.stopped || gen !== self.gen) {
                if (p && p.shutdown) Promise.resolve().then(function () { p.shutdown(); }).catch(function () {});
                return;
            }
            self.proxy = p;
            if (self.signals.onAvailable) {
                try {
                    const av = self.signals.onAvailable(p, function (on) { self.available = !!on; });
                    if (av && av.catch) av.catch(function () {});
                } catch (e) { /* older binding */ }
            }
            return self.signals.on(p, EVENT, function (v) { self._receive(v); }, self.log).then(function () {
                self.subscribed = true;
                self.log.info('traffic light: subscribed');
            });
        }).catch(function (e) {
            self.error = String(e && e.message || e).slice(0, 160);
            self.log.info('traffic light: not available (' + self.error + ')');
        });
    }

    stop() {
        this.stopped = true;
        this.started = false;
        this.gen++;
        this.subscribed = false;
        this.available = false;
        this.count = 0;
        this.lastAt = null;
        this.latest = null;
        const p = this.proxy;
        this.proxy = null;
        if (p && p.shutdown) Promise.resolve().then(function () { p.shutdown(); }).catch(function () {});
    }

    _receive(value) {
        const d = decode(value);
        if (!d) return;
        this.count++;
        this.lastAt = Date.now();
        this.latest = d;
        // The first values of each distinct shape once: enough to match the codes on a car,
        // without filling the log at 17 events a second.
        const key = JSON.stringify([d.id, d.color, d.status, d.arrow, d.quality]);
        if (this.seenCount < 12 && !this.seen[key]) {
            this.seen[key] = true;
            this.seenCount++;
            this.log.info('traffic light: ' + (d.present ? 'colour code ' + d.color : 'no light') +
                ' (id ' + d.id + ', status ' + d.status + ', arrow ' + d.arrow + ', quality ' + d.quality + ') ' +
                JSON.stringify(value));
        }
    }

    /** The latest value with its age; status: unavailable, waiting, none, red, green, unknown, stale. */
    state(now) {
        now = now || Date.now();
        const age = this.lastAt === null ? null : Math.max(0, now - this.lastAt);
        if (this.error) return { status: 'unavailable', age: age, lastAt: this.lastAt, error: this.error, available: this.available };
        if (this.lastAt === null) return { status: 'waiting', age: null, lastAt: null, error: null, available: this.available };
        const d = this.latest || {};
        if (age > FRESH_MS) return { status: 'stale', age: age, lastAt: this.lastAt, error: null, available: this.available, code: d.color };
        if (!d.present) return { status: 'none', age: age, lastAt: this.lastAt, error: null, available: this.available };
        return {
            status: colourOf(d.color) || 'unknown',
            age: age,
            lastAt: this.lastAt,
            error: null,
            available: this.available,
            code: d.color,
            id: d.id,
            quality: d.quality,
        };
    }

    /** For the Probe page and the report: the status plus the raw codes behind it. */
    snapshot() {
        const s = this.state();
        s.count = this.count;
        s.subscribed = this.subscribed;
        s.latest = this.latest;
        return s;
    }
}

module.exports = { TrafficLight: TrafficLight, decode: decode, colourOf: colourOf, IFACE: IFACE, EVENT: EVENT, FRESH_MS: FRESH_MS };

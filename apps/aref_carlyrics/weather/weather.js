'use strict';
/**
 * weather.js - the Weather card: current conditions and today's high / low.
 *
 * Open-Meteo (open-meteo.com, no key, no account) is asked every 15 minutes for the chosen city. The
 * last answer is kept in <data>/weather.json and is shown while the car has no internet, with its age
 * in the card. The answer also carries the city's UTC offset, so the clock and calendar keep the right
 * local time after a restart even before the first new request.
 *
 * Only the fixed coordinates are sent. Node 8: no ?., ??, object spread or optional catch binding.
 */
const fs = require('fs');
const path = require('path');

const CITIES = {
    ankara: { name: 'Ankara', lat: 39.9334, lon: 32.8597 },
    istanbul: { name: 'Istanbul', lat: 41.0082, lon: 28.9784 },
    izmir: { name: 'Izmir', lat: 38.4237, lon: 27.1428 },
    bursa: { name: 'Bursa', lat: 40.1885, lon: 29.0610 },
    antalya: { name: 'Antalya', lat: 36.8969, lon: 30.7133 },
    london: { name: 'London', lat: 51.5074, lon: -0.1278 },
    berlin: { name: 'Berlin', lat: 52.5200, lon: 13.4050 },
    newyork: { name: 'New York', lat: 40.7128, lon: -74.0060 },
};
const EVERY_MS = 15 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const STALE_MS = 6 * 60 * 60 * 1000;
const isNum = (v) => typeof v === 'number' && isFinite(v);

/** WMO weather code -> the icon names in icons.js (day / night for the clear skies). */
function iconOf(code, day) {
    if (code === 0) return day ? 'sun' : 'moon';
    if (code === 1 || code === 2) return 'partly';
    if (code === 3) return 'cloud';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 51 && code <= 67) return 'rain';
    if (code >= 71 && code <= 77) return 'snow';
    if (code >= 80 && code <= 82) return 'rain';
    if (code >= 85 && code <= 86) return 'snow';
    if (code >= 95) return 'storm';
    return 'cloud';
}

/** A short condition, for the card's second line: Turkish by default, English for the English UI. */
function textOf(code, lang) {
    if (lang === 'en') {
        if (code === 0) return 'CLEAR';
        if (code === 1) return 'MAINLY CLEAR';
        if (code === 2) return 'PARTLY CLOUDY';
        if (code === 3) return 'OVERCAST';
        if (code === 45 || code === 48) return 'FOG';
        if (code >= 51 && code <= 57) return 'DRIZZLE';
        if (code >= 61 && code <= 67) return 'RAIN';
        if (code >= 71 && code <= 77) return 'SNOW';
        if (code >= 80 && code <= 82) return 'SHOWERS';
        if (code >= 85 && code <= 86) return 'SNOW SHOWERS';
        if (code >= 95) return 'THUNDER';
        return '';
    }
    if (code === 0) return 'AÇIK';
    if (code === 1) return 'ÇOĞUNLUKLA AÇIK';
    if (code === 2) return 'PARÇALI BULUTLU';
    if (code === 3) return 'KAPALI';
    if (code === 45 || code === 48) return 'SİSLİ';
    if (code >= 51 && code <= 57) return 'ÇİSENTİ';
    if (code >= 61 && code <= 67) return 'YAĞMURLU';
    if (code >= 71 && code <= 77) return 'KARLI';
    if (code >= 80 && code <= 82) return 'SAĞANAK';
    if (code >= 85 && code <= 86) return 'KAR SAĞANAĞI';
    if (code >= 95) return 'FIRTINA';
    return '';
}

class Weather {
    /**
     * opts: { request(method, host, path, headers) -> Promise<{status, body}>, dataDir, city }
     * onChange(): a new answer (or the cached one) is ready.
     */
    constructor(opts, log, onChange) {
        opts = opts || {};
        this.request = opts.request;
        this.log = log || { info: function () {}, warn: function () {} };
        this.onChange = onChange || function () {};
        this.dataDir = opts.dataDir || '';
        this.cachePath = opts.dataDir ? path.join(opts.dataDir, 'weather.json') : null;
        this.cityKey = CITIES[opts.city] ? opts.city : 'ankara';
        this.city = CITIES[this.cityKey];
        this.data = null;
        this.lastError = '';
        this.fetching = false;
        this.started = false;
        this.timer = null;
        this._load();
    }

    /** Change the city (the settings row): a cached answer for another city is not shown. */
    setCity(key) {
        key = CITIES[key] ? key : 'ankara';
        if (key === this.cityKey) return;
        this.cityKey = key;
        this.city = CITIES[key];
        this.data = null;
        this.lastError = '';
        if (this.started) this._schedule(0);
        this.onChange();
    }

    start() {
        this.started = true;
        this._schedule(this.data ? Math.max(0, EVERY_MS - (Date.now() - this.data.at)) : 0);
    }

    stop() {
        this.started = false;
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    }

    /** The cached answer with its age, or null. Fresh data is under STALE_MS old. */
    state() {
        if (!this.data) return null;
        const age = Math.max(0, Date.now() - this.data.at);
        return Object.assign({}, this.data, { age: age, fresh: age <= STALE_MS });
    }

    _load() {
        if (!this.cachePath) return;
        let c = null;
        try { c = JSON.parse(fs.readFileSync(this.cachePath, 'utf8')); } catch (e) { return; }
        if (!c || !isNum(c.temp)) return;
        if (c.cityKey && c.cityKey !== this.cityKey) return;
        if (!c.cityKey && c.city && c.city !== this.city.name) return;
        this._set(c, true);
    }

    _set(d, fromCache) {
        d.cityKey = this.cityKey;
        d.city = this.city.name;
        d.at = isNum(d.at) ? d.at : Date.now();
        d.icon = d.icon || iconOf(isNum(d.code) ? d.code : 3, d.isDay !== false);
        d.text = d.text || textOf(isNum(d.code) ? d.code : 3);
        this.data = d;
        if (!fromCache) {
            try { fs.writeFileSync(this.cachePath, JSON.stringify(d)); } catch (e) { /* data folder not writable */ }
        }
        this.onChange();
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
        const query = '/v1/forecast?latitude=' + this.city.lat + '&longitude=' + this.city.lon +
            '&current=temperature_2m,apparent_temperature,is_day,weather_code' +
            '&hourly=temperature_2m,weather_code,precipitation_probability,is_day' +
            '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
            '&timezone=auto&forecast_days=5';
        this.request('GET', 'api.open-meteo.com', query, {
            'User-Agent': 'BMW-HUBS/0.32.0', 'Accept': 'application/json',
        }).then((r) => {
            if (r.status !== 200) throw new Error('HTTP ' + r.status);
            const j = JSON.parse(r.body.toString('utf8'));
            const cur = (j && j.current) || {}, day = (j && j.daily) || {};
            if (!isNum(cur.temperature_2m)) throw new Error('no temperature in the answer');
            const high = day.temperature_2m_max && day.temperature_2m_max[0];
            const low = day.temperature_2m_min && day.temperature_2m_min[0];
            const code = isNum(cur.weather_code) ? cur.weather_code : 3;
            const isDay = cur.is_day !== 0;
            const hourly = { time: [], temp: [], code: [], pop: [], isDay: [] };
            const ht = Array.isArray((j.hourly || {}).time) ? j.hourly.time : [];
            const htemp = Array.isArray((j.hourly || {}).temperature_2m) ? j.hourly.temperature_2m : [];
            const hcode = Array.isArray((j.hourly || {}).weather_code) ? j.hourly.weather_code : [];
            const hpop = Array.isArray((j.hourly || {}).precipitation_probability) ? j.hourly.precipitation_probability : [];
            const hday = Array.isArray((j.hourly || {}).is_day) ? j.hourly.is_day : [];
            for (let i = 0; i < ht.length && isNum(htemp[i]); i++) {
                hourly.time.push(String(ht[i]));
                hourly.temp.push(htemp[i]);
                hourly.code.push(isNum(hcode[i]) ? hcode[i] : 3);
                hourly.pop.push(isNum(hpop[i]) ? hpop[i] : null);
                hourly.isDay.push(hday[i] === undefined ? true : hday[i] !== 0);
            }
            const daily = [];
            const dtime = Array.isArray((j.daily || {}).time) ? j.daily.time : [];
            const dcode = Array.isArray((j.daily || {}).weather_code) ? j.daily.weather_code : [];
            const dmax = Array.isArray((j.daily || {}).temperature_2m_max) ? j.daily.temperature_2m_max : [];
            const dmin = Array.isArray((j.daily || {}).temperature_2m_min) ? j.daily.temperature_2m_min : [];
            const dpop = Array.isArray((j.daily || {}).precipitation_probability_max) ? j.daily.precipitation_probability_max : [];
            for (let i = 0; i < dtime.length && isNum(dmax[i]) && isNum(dmin[i]); i++) {
                daily.push({ date: String(dtime[i]), code: isNum(dcode[i]) ? dcode[i] : 3, high: dmax[i], low: dmin[i], pop: isNum(dpop[i]) ? dpop[i] : null });
            }
            const d = {
                temp: cur.temperature_2m,
                feels: isNum(cur.apparent_temperature) ? cur.apparent_temperature : null,
                high: isNum(high) ? high : null,
                low: isNum(low) ? low : null,
                code: code,
                isDay: isDay,
                icon: iconOf(code, isDay),
                text: textOf(code, 'en'),
                now: typeof cur.time === 'string' ? cur.time : '',
                hourly: hourly,
                daily: daily,
                utcOffsetSeconds: isNum(j.utc_offset_seconds) ? j.utc_offset_seconds : null,
                timezone: typeof j.timezone === 'string' ? j.timezone : '',
                at: Date.now(),
            };
            this.fetching = false;
            this.lastError = '';
            this._set(d, false);
            this._schedule(EVERY_MS);
        }).catch((e) => {
            this.fetching = false;
            this.lastError = String(e && e.message || e);
            this.log.warn('weather: ' + this.lastError + ' (keeping the last answer)');
            this._schedule(RETRY_MS);
        });
    }
}

module.exports = { Weather, CITIES, iconOf, textOf };

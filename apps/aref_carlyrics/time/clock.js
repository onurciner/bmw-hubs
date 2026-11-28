'use strict';
/**
 * clock.js - local time, date and the small month calendar for the right-hand card.
 *
 * The head unit's clock is the car's own (Date.now); no signal gives the local zone. The "time_zone"
 * setting can fix an offset, and "auto" uses the weather answer's own UTC offset (Open-Meteo returns
 * it for the chosen city), so the clock stays right offline once the weather cache is there.
 *
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAYS_TR = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const HEADS_TR = ['P', 'S', 'Ç', 'P', 'C', 'C', 'P'];
const HEADS_EN = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const OFFSETS = { utc: 0, plus1: 60, plus2: 120, plus3: 180, plus4: 240, minus5: -300, minus8: -480 };
const isNum = (v) => typeof v === 'number' && isFinite(v);

/** Minutes from UTC for the "time_zone" setting; automatic uses the weather answer, then the head unit. */
function offsetMinutes(setting, weather) {
    if (isNum(setting)) return setting;
    if (setting === 'auto') {
        const w = weather || null;
        if (w && isNum(w.utcOffsetSeconds)) return Math.round(w.utcOffsetSeconds / 60);
        return -new Date().getTimezoneOffset();
    }
    return OFFSETS[setting] === undefined ? -new Date().getTimezoneOffset() : OFFSETS[setting];
}

/** The shifted date's UTC fields, so the car's own UTC clock plus the offset reads as local time. */
function local(offset, at) {
    const d = new Date((isNum(at) ? at : Date.now()) + (isNum(offset) ? offset : 0) * 60000);
    return {
        year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate(),
        weekday: d.getUTCDay(), hours: d.getUTCHours(), minutes: d.getUTCMinutes(),
    };
}

const pad = (n) => (n < 10 ? '0' : '') + n;

function timeText(d, ampm) {
    const h = d.hours;
    if (ampm) return ((h % 12) || 12) + ':' + pad(d.minutes);
    return pad(h) + ':' + pad(d.minutes);
}

function dateText(d, lang) {
    const tr = lang !== 'en';
    return (tr ? DAYS_TR : DAYS)[d.weekday] + ', ' + d.day + ' ' + (tr ? MONTHS_TR : MONTHS)[d.month] + ' ' + d.year;
}

function monthText(d, lang) {
    return (lang !== 'en' ? MONTHS_TR : MONTHS)[d.month] + ' ' + d.year;
}

function dayHeads(lang) {
    return lang === 'en' ? HEADS_EN : HEADS_TR;
}

/**
 * A month laid out for a Monday-first grid: 42 cells, each { day, month } (0 = blank) and
 * `today` marks the current local day. Extra days from the adjacent months are filled in.
 */
function monthGrid(year, month, today) {
    const first = new Date(Date.UTC(year, month, 1));
    const lead = (first.getUTCDay() + 6) % 7;              // Monday = 0
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < 42; i++) {
        const n = i - lead + 1;
        if (n < 1) {
            const prev = new Date(Date.UTC(year, month, 0)).getUTCDate() + n;
            cells.push({ day: prev, month: -1, other: true });
        } else if (n > days) {
            cells.push({ day: n - days, month: 1, other: true });
        } else {
            cells.push({ day: n, month: 0, other: false, today: today && today.day === n && today.month === month && today.year === year });
        }
    }
    return cells;
}

module.exports = { MONTHS, MONTHS_TR, DAYS, DAYS_TR, OFFSETS, offsetMinutes, local, timeText, dateText, monthText, monthGrid, dayHeads, pad };

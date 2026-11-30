'use strict';
/**
 * location.js - the car's own position, from BMW's GPS/navigation interfaces.
 *
 * The best source is the navigation's current location (decimal degrees and a valid flag);
 * when that service is not offered, the GPSData service's CAN fields give the same position plus
 * the receiver/fix status. It is read-only: fields are subscribed and read, never written.
 *
 *   const loc = new Location(ctx.signals, log);
 *   loc.onChange(fn).start();
 *   loc.state() // { valid, lat, lon, heading, speed, fix, satellites, at, source, error }
 *
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const GPS_IFACE = 'de.bmw.infotainment.GPSData';
const POS_IFACE = 'de.bmw.infotainment.navigation.positioning.Positioning';
const NAV_IFACE = 'de.bmw.infotainment.navigation.navigationstatus.NavigationStatus';
const STALE_MS = 15000;

function isNum(v) { return typeof v === 'number' && isFinite(v); }
function signed32(v) { v = Number(v) || 0; return v > 0x7fffffff ? v - 0x100000000 : v; }
function validCoord(lat, lon) { return isNum(lat) && isNum(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180; }

/**
 * A GPSPositionCAN pair to decimal degrees. The MGU's CAN wrapper is a signed 32-bit value in
 * 1e-7 degrees; on the units seen the positive Turkish longitudes arrive 240 degrees too low,
 * so that offset is tried after the plain value. A value outside -90..90 / -180..180 is not used.
 */
function decodeRaw(latRaw, lonRaw) {
    if (!isNum(latRaw) || !isNum(lonRaw)) return null;
    const lat = signed32(latRaw) / 1e7, lon = signed32(lonRaw) / 1e7;
    if (validCoord(lat, lon)) return { lat: lat, lon: lon };
    const a = lat + 240, b = lon + 240;
    if (validCoord(a, b)) return { lat: a, lon: b };
    return null;
}

function fixText(raw) {
    const fixed = String(raw.fixed || '');
    if (fixed === '_3D_MINUS_FIX' || fixed === '2') return '3D';
    if (fixed === '_2D_MINUS_FIX' || fixed === '1') return '2D';
    if (fixed === 'NO_FIX' || fixed === '0') return 'NO_FIX';
    return fixed || String(raw.status || '');
}
function fixOk(raw) {
    const s = String(raw.status || '');
    const f = String(raw.fixed || '');
    return (s === 'EMPFANG_OPTIMAL' || s === '1') &&
        (f === '_3D_MINUS_FIX' || f === '_2D_MINUS_FIX' || f === '2' || f === '1');
}

class Location {
    constructor(signals, log) {
        this.signals = signals;
        this.log = log || { info: function () {}, warn: function () {} };
        this.listeners = [];
        this.subs = [];
        this.started = false;
        this.error = '';
        this.raw = { latRaw: null, lonRaw: null, heading: null, speed: null, quality: null, status: '', fixed: '', satellites: null, at: 0, lat: null, lon: null, valid: false };
        this.pos = null;
        this.nav = null;
    }

    onChange(fn) { this.listeners.push(fn); return this; }
    _notify() { this.listeners.forEach((fn) => { try { fn(); } catch (e) { this.log.warn('location onChange: ' + e.message); } }); }

    _watch(iface, instance, handlers) {
        if (!this.signals || typeof this.signals.watch !== 'function') return;
        let p;
        try { p = this.signals.watch(iface, instance, handlers, this.log, { pollMs: 5000 }); } catch (e) { this.log.warn('location ' + iface + ': ' + (e && e.message || e)); return; }
        Promise.resolve(p).then((sub) => {
            if (this.started) this.subs.push(sub);
            else if (sub && sub.shutdown) sub.shutdown();
        }, (e) => { this.log.warn('location ' + iface + ': ' + (e && e.message || e)); });
    }

    start() {
        if (this.started) return;
        this.started = true;
        const self = this;
        this._watch(GPS_IFACE, '1', {
            GPSPositionCAN: (v) => {
                if (!v || typeof v !== 'object') return;
                self.raw.latRaw = v.statusGPSLatitudeCAN;
                self.raw.lonRaw = v.statusGPSLongitudeCAN;
                self.raw.at = Date.now();
                self._rawCoord();
            },
            GPSPositionExtendedCAN: (v) => {
                if (!v || typeof v !== 'object') return;
                self.raw.heading = isNum(v.statusHeadingGPSCAN) && v.statusHeadingGPSCAN >= 0 && v.statusHeadingGPSCAN <= 360 ? v.statusHeadingGPSCAN : null;
                self.raw.speed = isNum(v.speedGPSCAN) && v.speedGPSCAN >= 0 && v.speedGPSCAN < 400 ? v.speedGPSCAN : null;
                self.raw.quality = isNum(v.statusQualityPositionGPSCAN) ? v.statusQualityPositionGPSCAN : null;
                self.raw.at = Date.now();
                self._notify();
            },
            gpsRawData: (v) => {
                if (!v || typeof v !== 'object') return;
                self.raw.status = v.gpsStatusReceiver;
                self.raw.fixed = v.gpsFixedStatusReceiver;
                self.raw.satellites = isNum(v.gpsQuantitySatelliteUsage) ? v.gpsQuantitySatelliteUsage : null;
                self.raw.at = Date.now();
                self._rawCoord();
            },
        });
        this._watch(POS_IFACE, 'Main_Instance', {
            currentLocation: (v) => {
                if (!v || typeof v !== 'object') return;
                if ((v.coordinatesValid === false) || !validCoord(v.latitude, v.longitude)) return;
                self.pos = { valid: true, lat: v.latitude, lon: v.longitude, heading: isNum(v.heading) ? v.heading : null, speed: null, at: Date.now(), source: 'nav' };
                self._notify();
            },
        });
        this._watch(NAV_IFACE, '1', {
            currentLocation: (v) => {
                if (!v || typeof v !== 'object' || !v.valid || !v.coordinates) return;
                if (!validCoord(v.coordinates.latitude, v.coordinates.longitude)) return;
                self.nav = { valid: true, lat: v.coordinates.latitude, lon: v.coordinates.longitude, heading: null, speed: null, at: Date.now(), source: 'navigation' };
                self._notify();
            },
        });
    }

    _rawCoord() {
        const raw = this.raw;
        const c = decodeRaw(raw.latRaw, raw.lonRaw);
        raw.valid = !!(c && fixOk(raw));
        raw.lat = c ? c.lat : null;
        raw.lon = c ? c.lon : null;
        this._notify();
    }

    stop() {
        this.started = false;
        const subs = this.subs || [];
        this.subs = [];
        subs.forEach((s) => { if (s && s.shutdown) { try { s.shutdown(); } catch (e) { /* older binding */ } } });
    }

    state() {
        const now = Date.now();
        const fresh = (p) => p && p.valid && now - (p.at || 0) <= STALE_MS;
        let p = fresh(this.pos) ? this.pos : fresh(this.nav) ? this.nav : fresh(this.raw) ? this.raw : null;
        if (!p && this.raw.lat !== null && this.raw.lon !== null && now - (this.raw.at || 0) <= STALE_MS) {
            // keep the last coordinates for the card, but not as a valid fix
            return { valid: false, lat: this.raw.lat, lon: this.raw.lon, heading: this.raw.heading, speed: this.raw.speed,
                fix: fixText(this.raw), satellites: this.raw.satellites, at: this.raw.at, source: 'gps', error: this.error };
        }
        if (!p) return { valid: false, lat: null, lon: null, heading: null, speed: null, fix: fixText(this.raw), satellites: this.raw.satellites, at: 0, source: '', error: this.error };
        return { valid: true, lat: p.lat, lon: p.lon, heading: p.heading, speed: p.speed,
            fix: p.source === 'gps' ? fixText(this.raw) : p.source === 'nav' ? 'NAV' : 'NAV',
            satellites: this.raw.satellites, at: p.at, source: p.source, error: this.error };
    }

    summary() {
        const s = this.state();
        return { valid: s.valid, lat: s.lat, lon: s.lon, fix: s.fix, satellites: s.satellites, source: s.source, at: s.at, error: s.error };
    }
}

module.exports = { Location, decodeRaw, fixText, fixOk, validCoord, GPS_IFACE, POS_IFACE, NAV_IFACE, STALE_MS };

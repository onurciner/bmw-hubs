'use strict';
// Plain-Node tests for the speed-camera card: OpenStreetMap parsing, distance warnings and cache.
//   node test/radar.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP = path.join(__dirname, '..', 'apps', 'aref_carlyrics');
const CamerasLib = require(path.join(APP, 'cameras', 'cameras.js'));
const Cameras = CamerasLib.Cameras;
const Location = require(path.join(APP, 'car', 'location.js'));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const ANKARA = { valid: true, lat: 39.9334, lon: 32.8597, heading: 0 };
const answer = {
    elements: [
        { type: 'node', id: 1, lat: 39.9400, lon: 32.8600, tags: { highway: 'speed_camera', maxspeed: '50', name: 'Kızılay radar' } },
        { type: 'node', id: 2, lat: 40.1000, lon: 32.9500, tags: { highway: 'avg_speed_camera', maxspeed: '82' } },
        { type: 'node', id: 3, lat: 39.5000, lon: 32.0000, tags: { highway: 'traffic_signals' } },
    ],
};

test('radar: Overpass nodes become cameras with their limit and name', () => {
    const list = CamerasLib.parse(JSON.stringify(answer), ANKARA);
    assert.strictEqual(list.length, 2);
    assert.strictEqual(list[0].limit, '50');
    assert.strictEqual(list[0].name, 'Kızılay radar');
    assert.strictEqual(list[1].type, 'average');
    assert.strictEqual(list[1].limit, '82');
});

test('radar: the nearest camera and a warning only ahead', () => {
    const list = CamerasLib.parse(JSON.stringify(answer), ANKARA);
    const c = new Cameras({ request: () => Promise.reject(new Error('offline')), dataDir: os.tmpdir(), log: { info() {}, warn() {} }, location: () => ANKARA, online: () => false });
    c.list = list;
    const near = c.nearest(ANKARA, 5);
    assert.ok(near.length === 2 && near[0].dist < 1000);
    assert.strictEqual(c.alert(ANKARA).cam.id, '1');
    // the same camera behind the car: still warned when it is very close, not when 0.7 km behind
    const behind = { valid: true, lat: 39.9334, lon: 32.8597, heading: 180 };
    assert.strictEqual(c.alert(behind), null);
});

test('radar: the GPSData CAN pair decodes to a usable position', () => {
    const p = Location.decodeRaw(2290935271, 2265678992);
    assert.ok(p && Math.abs(p.lat - 39.5968) < 0.01 && Math.abs(p.lon - 37.0712) < 0.01);
    assert.strictEqual(Location.decodeRaw(null, null), null);
    assert.strictEqual(Location.fixOk({ status: 'EMPFANG_OPTIMAL', fixed: '_3D_MINUS_FIX' }), true);
    assert.strictEqual(Location.fixOk({ status: 'SIGNAL_UNGUELTIG', fixed: 'SIGNAL_UNGUELTIG' }), false);
});

test('radar: an Overpass answer is cached and survives offline', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-radar-'));
    let calls = 0;
    const request = () => { calls++; return Promise.resolve({ status: 200, body: Buffer.from(JSON.stringify(answer)) }); };
    const c = new Cameras({ request, dataDir: dir, log: { info() {}, warn() {} }, location: () => ANKARA, online: () => true });
    c.started = true;
    await c.fetch(ANKARA);
    assert.ok(calls > 0);
    assert.strictEqual(c.state(ANKARA).count, 2);
    const again = new Cameras({ request: () => Promise.reject(new Error('offline')), dataDir: dir, log: { info() {}, warn() {} }, location: () => ANKARA, online: () => false });
    again.started = true;
    again._load();
    assert.strictEqual(again.state(ANKARA).count, 2);
    assert.strictEqual(again.state(ANKARA).status, 'offline');
    again.stop();
    c.stop();
});

test('radar: a busy 50 km query falls back to a smaller radius', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hubs-radar-radius-'));
    const seen = [];
    const request = (m, host, p, h, body) => {
        const q = decodeURIComponent(String(body || ''));
        seen.push(q);
        return Promise.resolve(q.indexOf('around:50000') >= 0 || q.indexOf('around:25000') >= 0
            ? { status: 504, body: Buffer.from('') }
            : { status: 200, body: Buffer.from(JSON.stringify(answer)) });
    };
    const c = new Cameras({ request, dataDir: dir, log: { info() {}, warn() {} }, location: () => ANKARA, online: () => true });
    c.started = true;
    await c.fetch(ANKARA);
    assert.ok(seen.some((q) => q.indexOf('around:10000') >= 0));
    assert.strictEqual(c.radius, 10000);
    c.stop();
});

(async () => {
    for (const [name, fn] of tests) {
        try { await fn(); console.log('ok', name); } catch (e) { console.log('FAIL', name, '\n', e.stack); process.exitCode = 1; }
    }
    console.log(process.exitCode ? 'some tests failed' : tests.length + ' tests passed');
})();

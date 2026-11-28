'use strict';
/**
 * icons.js - the weather icons, drawn as distance functions (no image files).
 *
 * From bmw-cluster's shared/icons.js (MIT, Alex Perea): the same cloud, sun and moon shapes, reduced to
 * the weather set. paintIcon() returns RGBA bytes for record.setImage().
 */
function seg(px, py, ax, ay, bx, by) {
    const pax = px - ax, pay = py - ay, bax = bx - ax, bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h);
}
const disc = (px, py, cx, cy, r) => Math.hypot(px - cx, py - cy) - r;

function cloudShape(x, y) {
    return Math.min(
        disc(x, y, 0.32, 0.60, 0.12), disc(x, y, 0.48, 0.52, 0.17), disc(x, y, 0.65, 0.60, 0.12),
        Math.max(Math.abs(x - 0.49) - 0.30, Math.abs(y - 0.66) - 0.08));
}
function sunShape(x, y, cx, cy, r) {
    let d = disc(x, y, cx, cy, r);
    for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        d = Math.min(d, seg(x, y, cx + (r + 0.07) * Math.sin(a), cy - (r + 0.07) * Math.cos(a),
            cx + (r + 0.16) * Math.sin(a), cy - (r + 0.16) * Math.cos(a)) - 0.025);
    }
    return d;
}
const moonShape = (x, y) => Math.max(disc(x, y, 0.5, 0.48, 0.28), -disc(x, y, 0.64, 0.36, 0.24));

const ICONS = {
    sun: (x, y) => sunShape(x, y, 0.5, 0.48, 0.15),
    moon: (x, y) => moonShape(x, y),
    partly: (x, y) => Math.min(sunShape(x, y, 0.36, 0.34, 0.13), cloudShape(x, y)),
    cloud: (x, y) => cloudShape(x, y),
    rain: (x, y) => Math.min(cloudShape(x, y + 0.06),
        seg(x, y, 0.32, 0.78, 0.27, 0.90) - 0.025, seg(x, y, 0.5, 0.80, 0.45, 0.92) - 0.025,
        seg(x, y, 0.68, 0.78, 0.63, 0.90) - 0.025),
    snow: (x, y) => Math.min(cloudShape(x, y + 0.06),
        disc(x, y, 0.32, 0.84, 0.035), disc(x, y, 0.5, 0.86, 0.035), disc(x, y, 0.68, 0.84, 0.035)),
    storm: (x, y) => Math.min(cloudShape(x, y + 0.06),
        seg(x, y, 0.54, 0.70, 0.44, 0.84) - 0.03, seg(x, y, 0.44, 0.84, 0.52, 0.84) - 0.03,
        seg(x, y, 0.52, 0.84, 0.46, 0.96) - 0.03),
    fog: (x, y) => Math.min(cloudShape(x, y + 0.08),
        seg(x, y, 0.28, 0.82, 0.72, 0.82) - 0.025, seg(x, y, 0.34, 0.92, 0.66, 0.92) - 0.025),
};
const NAMES = ['sun', 'moon', 'partly', 'cloud', 'rain', 'snow', 'storm', 'fog'];

function paintIcon(name, w, h, color) {
    const f = ICONS[name], out = Buffer.alloc(w * h * 4, 0);
    if (!f) return out;
    const s = Math.min(w, h), ox = (w - s) / 2, oy = (h - s) / 2, aa = 1 / s;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const d = f((x + 0.5 - ox) / s, (y + 0.5 - oy) / s);
            const a = Math.max(0, Math.min(1, 0.5 - d / aa));
            if (a <= 0) continue;
            const o = (y * w + x) * 4;
            out[o] = color[0]; out[o + 1] = color[1]; out[o + 2] = color[2];
            out[o + 3] = Math.round(a * (color[3] === undefined ? 255 : color[3]));
        }
    }
    return out;
}

module.exports = { paintIcon, ICONS, NAMES };

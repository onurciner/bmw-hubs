'use strict';
/**
 * cardorder.js - which cards live in each column, in which order.
 *
 * A card can be dragged inside its column or onto another column. Every card appears exactly once,
 * and every column keeps at least one card. The layout is saved as one JSON string in the app's
 * settings ("card_order"), so a later version can add a card without losing the driver's layout:
 * unknown names are dropped and missing cards go back to their default column.
 *
 *   const saved = CardOrder.normalize(settings.get('card_order'));
 *   const next = CardOrder.transfer(saved, 'middle', 2, 'right', 0);
 *   settings.set('card_order', CardOrder.encode(next));
 *
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const COLUMNS = ['left', 'middle', 'right'];
const DEFAULTS = {
    left: ['news', 'github'],
    middle: ['media', 'photo', 'lyrics'],
    right: ['weather', 'calendar', 'forecast'],
};
const ALL = [];
COLUMNS.forEach((col) => {
    DEFAULTS[col].forEach((id) => { if (ALL.indexOf(id) < 0) ALL.push(id); });
});

function parse(value) {
    let saved = value;
    if (typeof saved === 'string') {
        try { saved = JSON.parse(saved); } catch (e) { saved = null; }
    }
    return saved && typeof saved === 'object' ? saved : null;
}

function copy(orders) {
    const o = orders || {};
    return { left: (o.left || []).slice(), middle: (o.middle || []).slice(), right: (o.right || []).slice() };
}

/** The saved value (JSON string, object or nothing) -> every column in a usable order. */
function normalize(value) {
    const saved = parse(value);
    const out = { left: [], middle: [], right: [] };
    const seen = {};
    COLUMNS.forEach((col) => {
        const got = saved && Array.isArray(saved[col]) ? saved[col] : [];
        got.forEach((id) => {
            if (ALL.indexOf(id) >= 0 && !seen[id]) { seen[id] = true; out[col].push(id); }
        });
    });
    // a card added in a later version, or lost in an old/broken value, goes back to its default column
    COLUMNS.forEach((col) => {
        DEFAULTS[col].forEach((id) => {
            if (!seen[id]) { seen[id] = true; out[col].push(id); }
        });
    });
    // every column keeps at least one card; prefer a card that belongs to the empty column
    COLUMNS.forEach(() => {
        let empty = null;
        COLUMNS.some((col) => { if (!out[col].length) { empty = col; return true; } return false; });
        if (!empty) return;
        let from = null, id = null;
        DEFAULTS[empty].some((wanted) => {
            COLUMNS.some((col) => {
                if (out[col].length > 1 && out[col].indexOf(wanted) >= 0) { from = col; id = wanted; return true; }
                return false;
            });
            return !!id;
        });
        if (!id) {
            COLUMNS.forEach((col) => {
                if (out[col].length > 1 && (!from || out[col].length > out[from].length)) from = col;
            });
            if (from) id = out[from][out[from].length - 1];
        }
        if (from && id) {
            out[from].splice(out[from].indexOf(id), 1);
            out[empty].push(id);
        }
    });
    return out;
}

/** A copy of list with the item at from moved to to (out-of-range from leaves it as it is). */
function move(list, from, to) {
    const out = list.slice();
    if (from < 0 || from >= out.length) return out;
    const item = out.splice(from, 1)[0];
    out.splice(Math.max(0, Math.min(out.length, to)), 0, item);
    return out;
}

/** A copy of the layout with one card moved to another column (the last card of a column stays). */
function transfer(orders, fromCol, fromIndex, toCol, toIndex) {
    const out = copy(orders);
    if (!out[fromCol] || !out[toCol]) return out;
    if (fromCol === toCol) {
        out[fromCol] = move(out[fromCol], fromIndex, toIndex);
        return out;
    }
    if (out[fromCol].length <= 1 || fromIndex < 0 || fromIndex >= out[fromCol].length) return out;
    const item = out[fromCol][fromIndex];
    out[fromCol].splice(fromIndex, 1);
    out[toCol].splice(Math.max(0, Math.min(out[toCol].length, toIndex)), 0, item);
    return out;
}

/** The value settings keeps: one string, so an undefined key simply means the default layout. */
function encode(orders) {
    const o = normalize(orders);
    return JSON.stringify({ left: o.left, middle: o.middle, right: o.right });
}

module.exports = { COLUMNS, DEFAULTS, ALL, normalize, move, transfer, encode };

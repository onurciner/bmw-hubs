'use strict';
/**
 * speller.js - the iDrive's own full-screen text entry, used for the GitHub image folder.
 *
 * The use case x_call opens through the SDK's use case factory; the HMI shows its keyboard and
 * returns the text the driver confirmed with OK. Written for this kit from the use-case protocol;
 * the Store's speller is GPL and was not copied.
 *
 *   spell(ctx.app, 'GitHub images').then((text) => ...)   // null: left without OK
 *
 * Node 8: no ?., ?? or object spread.
 */
const SPELLER_USE_CASE = '02076b22-d19b-4aef-9e8c-0d7305d8b88c';
const PARAM = { title: 4, input: 102, confirmed: 105 };
const FINAL = ['ABORTED', 'FAILED', 'COMPLETED'];
const FACTORY_TIMEOUT_MS = 10000;

function withTimeout(promise, ms, what) {
    let timer = null;
    return Promise.race([
        promise,
        new Promise(function (resolve, reject) {
            timer = setTimeout(function () { reject(new Error(what + ' timed out')); }, ms);
        }),
    ]).then(function (v) {
        clearTimeout(timer);
        return v;
    }, function (err) {
        clearTimeout(timer);
        throw err;
    });
}

function spell(app, title) {
    return new Promise(function (resolve, reject) {
        let inst = null;
        let subscription = null;
        let text = '';
        let done = false;
        const finish = function (err, result) {
            if (done) return;
            done = true;
            Promise.resolve()
                .then(function () { return inst && subscription !== null ? inst.proxy.notify.unsubscribe(subscription) : undefined; })
                .catch(function () { /* the instance is gone with the speller */ })
                .then(function () { return err ? reject(err) : resolve(result); });
        };
        withTimeout(Promise.resolve().then(function () { return app.getUseCaseFactory(); }), FACTORY_TIMEOUT_MS, 'use case factory')
            .then(function (factory) { return factory.create(SPELLER_USE_CASE); })
            .then(function (created) {
                inst = created;
                return inst.proxy.init();
            })
            .then(function () { return inst.proxy.waitUntilAvailable(); })
            .then(function () {
                return inst.proxy.notify.subscribe(function (n) {
                    const p = n && n.interactionParameters;
                    const has = function (k) { return !!p && typeof p.has === 'function' && p.has(k); };
                    if (has(PARAM.input)) text = String(p.get(PARAM.input));
                    if (has(PARAM.confirmed)) finish(null, text);
                    else if (n && FINAL.indexOf(n.interactionState) >= 0) finish(null, null);
                });
            })
            .then(function (id) {
                subscription = id === undefined ? null : id;
                if (done) {
                    subscription = null;
                    return Promise.resolve().then(function () { return inst.proxy.notify.unsubscribe(id); }).catch(function () { return undefined; });
                }
                return Promise.resolve(inst.proxy.interactionState.getValue()).then(function (state) {
                    if (state !== 'READY') throw new Error('speller is ' + state + ', not READY');
                    return inst.proxy.start({ token: inst.token, startParameters: new Map([[PARAM.title, String(title).slice(0, 22)]]) });
                });
            })
            .catch(function (err) { finish(err); });
    });
}

module.exports = { spell: spell, SPELLER_USE_CASE: SPELLER_USE_CASE };

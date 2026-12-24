// The app runs as a single process, so an in-memory queue per key is enough to serialise work
const tails = new Map();

function withLock(key, fn) {
    const prev = tails.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
    return run;
}

/** Returns a function that says 'ok', 'warn' (first time over the limit) or 'drop' */
function createRateLimiter(max, windowMs) {
    const hits = new Map();
    setInterval(() => {
        const now = Date.now();
        for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }, windowMs).unref();
    return key => {
        const now = Date.now();
        let entry = hits.get(key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(key, entry);
        }
        entry.count++;
        return entry.count <= max ? 'ok' : entry.count === max + 1 ? 'warn' : 'drop';
    };
}

module.exports = { withLock, createRateLimiter };

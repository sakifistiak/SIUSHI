const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
}

let mongoClient = null;
let mongoDb = null;
let isConnectedToMongo = false;

const COLLECTIONS = ['users', 'linkCodes', 'sessions', 'finance', 'dues', 'clients', 'urgent', 'vault', 'reminders', 'settings', 'wa_session', 'usage', 'payments'];

// Standard Dhaka Timezone Date Helpers
function getDhakaDateString(d = new Date()) {
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}

function getDhakaMonthString(d = new Date()) {
    return getDhakaDateString(d).substring(0, 7);
}

function bengaliToEnglishDigits(str) {
    if (!str) return '';
    const bn = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
    return String(str).replace(/[০-৯]/g, d => bn.indexOf(d));
}

function getLocalFilePath(collectionName) {
    if (collectionName === 'reminders') {
        return process.env.DATA_DIR ? path.join(DATA_DIR, 'data.json') : path.join(__dirname, '..', 'data.json');
    }
    return path.join(DATA_DIR, `${collectionName}.json`);
}

function readLocalArray(collectionName) {
    const filePath = getLocalFilePath(collectionName);
    if (!fs.existsSync(filePath)) return [];
    try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        if (Array.isArray(raw)) return raw;
        if (collectionName === 'finance') return raw.transactions || [];
        if (collectionName === 'dues') return raw.dues || [];
        if (collectionName === 'clients') return raw.projects || [];
        if (collectionName === 'urgent') return raw.tasks || [];
        if (collectionName === 'vault') return raw.files || [];
        if (collectionName === 'users') return raw.users || [];
        if (collectionName === 'reminders') return raw.reminders || [];
        if (collectionName === 'sessions') return Array.isArray(raw) ? raw : [];
        if (collectionName === 'linkCodes') return Array.isArray(raw) ? raw : [];
        if (collectionName === 'settings') return raw ? [{ _id: 'config', ...raw }] : [];
        if (collectionName === 'wa_session') return raw ? [{ _id: 'config', ...raw }] : [];
        return [];
    } catch (e) {
        return [];
    }
}

function writeLocalArray(collectionName, items) {
    const filePath = getLocalFilePath(collectionName);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    if (collectionName === 'settings' || collectionName === 'wa_session') {
        const doc = { ...(items[0] || {}) };
        delete doc._id;
        fs.writeFileSync(filePath, JSON.stringify(doc, null, 2));
        return;
    }
    if (collectionName === 'reminders') {
        let existing = {};
        if (fs.existsSync(filePath)) {
            try { existing = JSON.parse(fs.readFileSync(filePath, 'utf-8')); } catch (_) {}
        }
        const payload = {
            users: existing.users || { telegramChatId: null, whatsappChatId: null, authorizedWhatsApp: [] },
            reminders: items
        };
        fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
        return;
    }
    fs.writeFileSync(filePath, JSON.stringify(items, null, 2));
}

// Simple MongoDB-style filter matcher for local dev/test fallback
function toComparable(val) {
    if (val instanceof Date) return val.getTime();
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(val)) {
        const t = Date.parse(val);
        if (!Number.isNaN(t)) return t;
    }
    return val;
}

function matchesFilter(doc, filter = {}) {
    if (!filter || Object.keys(filter).length === 0) return true;
    for (const [key, cond] of Object.entries(filter)) {
        if (key === '$or') {
            if (!Array.isArray(cond) || !cond.some(sub => matchesFilter(doc, sub))) return false;
            continue;
        }
        if (key === '$and') {
            if (!Array.isArray(cond) || !cond.every(sub => matchesFilter(doc, sub))) return false;
            continue;
        }
        const val = doc[key];
        if (cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof RegExp)) {
            if ('$exists' in cond) {
                const exists = val !== undefined && val !== null;
                if (exists !== Boolean(cond.$exists)) return false;
            }
            if ('$in' in cond) {
                if (!cond.$in.includes(val)) return false;
            }
            if ('$ne' in cond) {
                if (val === cond.$ne) return false;
            }
            if ('$lte' in cond) {
                if (val === undefined || val === null) return false;
                if (toComparable(val) > toComparable(cond.$lte)) return false;
            }
            if ('$lt' in cond) {
                if (val === undefined || val === null) return false;
                if (toComparable(val) >= toComparable(cond.$lt)) return false;
            }
            if ('$gte' in cond) {
                if (val === undefined || val === null) return false;
                if (toComparable(val) < toComparable(cond.$gte)) return false;
            }
            if ('$gt' in cond) {
                if (val === undefined || val === null) return false;
                if (toComparable(val) <= toComparable(cond.$gt)) return false;
            }
            if ('$regex' in cond) {
                const flags = cond.$options || '';
                const re = new RegExp(cond.$regex, flags);
                if (!re.test(String(val || ''))) return false;
            }
        } else if (cond instanceof RegExp) {
            if (!cond.test(String(val || ''))) return false;
        } else if (cond === null) {
            if (val !== null && val !== undefined) return false;
        } else {
            if (val !== cond) return false;
        }
    }
    return true;
}

function applySort(items, sort = {}) {
    const entries = Object.entries(sort || {});
    if (entries.length === 0) return items;
    return items.slice().sort((a, b) => {
        for (const [field, dir] of entries) {
            const av = toComparable(a[field]);
            const bv = toComparable(b[field]);
            if (av === bv) continue;
            if (av === undefined || av === null) return dir >= 0 ? -1 : 1;
            if (bv === undefined || bv === null) return dir >= 0 ? 1 : -1;
            return (av > bv ? 1 : -1) * (dir >= 0 ? 1 : -1);
        }
        return 0;
    });
}

function applyUpdate(doc, update = {}) {
    const next = { ...doc };
    if (update.$set) {
        Object.assign(next, update.$set);
    }
    if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc)) {
            next[k] = (Number(next[k]) || 0) + Number(v);
        }
    }
    if (update.$unset) {
        for (const k of Object.keys(update.$unset)) {
            delete next[k];
        }
    }
    return next;
}

function stripId(doc) {
    if (!doc) return null;
    const copy = { ...doc };
    if (copy._id !== undefined && copy._id !== 'config') {
        delete copy._id;
    }
    return copy;
}

/**
 * Create all required MongoDB indexes at startup
 */
async function ensureIndexes() {
    if (!isConnectedToMongo || !mongoDb) return;
    const indexes = [
        ['users', { id: 1 }, { unique: true }],
        ['users', { email: 1 }, { unique: true, sparse: true }],
        ['users', { phone: 1 }, { unique: true, sparse: true }],
        ['users', { telegramChatId: 1 }, { sparse: true }],
        ['users', { whatsappJid: 1 }, { sparse: true }],
        ['users', { whatsappLid: 1 }, { sparse: true }],
        ['users', { whatsappPhone: 1 }, { sparse: true }],
        ['finance', { userId: 1, date: 1 }],
        ['finance', { userId: 1, month: 1 }],
        ['finance', { userId: 1, createdAt: -1 }],
        ['dues', { userId: 1, status: 1 }],
        ['clients', { userId: 1, status: 1 }],
        ['urgent', { userId: 1, status: 1 }],
        ['vault', { userId: 1, status: 1 }],
        ['reminders', { userId: 1, completed: 1 }],
        ['reminders', { completed: 1, targetDate: 1 }],
        ['sessions', { token: 1 }, { unique: true }],
        ['sessions', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
        ['linkCodes', { code: 1 }, { unique: true }],
        ['linkCodes', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
        ['usage', { userId: 1, month: 1 }, { unique: true }],
        ['payments', { reference: 1 }, { unique: true, sparse: true }],
        ['payments', { userId: 1, createdAt: -1 }]
    ];
    // One by one, so a single failing index does not hide the rest
    for (const [col, keys, options] of indexes) {
        try {
            await mongoDb.collection(col).createIndex(keys, options || {});
        } catch (err) {
            console.warn(`[Database] Index warning on ${col} ${JSON.stringify(keys)}:`, err.message);
        }
    }
    console.log('[Database] MongoDB indexes checked.');
}

/**
 * Initializes Database Connection (MongoDB as single source of truth; local JSON dev fallback only)
 */
async function initDatabase() {
    let uri = process.env.MONGODB_URI;

    if (!uri) {
        try {
            const settingsArr = readLocalArray('settings');
            if (settingsArr[0] && settingsArr[0].mongoUri) {
                uri = settingsArr[0].mongoUri;
            }
        } catch (_) {}
    }

    if (!uri) {
        if (process.env.NODE_ENV === 'production') {
            console.error('[Database] MONGODB_URI is required in production. Please configure MONGODB_URI in environment variables.');
        } else {
            console.warn('[Database] MONGODB_URI is not set. Using local JSON fallback for development/testing.');
        }
        return false;
    }

    if (isConnectedToMongo) return true;

    try {
        console.log('[Database] Connecting to MongoDB...');
        mongoClient = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
        await mongoClient.connect();
        mongoDb = mongoClient.db();
        isConnectedToMongo = true;
        console.log(`[Database] Connected successfully to MongoDB: "${mongoDb.databaseName}"!`);
        await ensureIndexes();
        return true;
    } catch (err) {
        console.warn('[Database] MongoDB connection failed:', err.message);
        isConnectedToMongo = false;
        return false;
    }
}

/**
 * Repository Layer: Per-document operations (NO whole-collection rewrites)
 */
async function insertOne(col, doc) {
    if (isConnectedToMongo && mongoDb) {
        const res = await mongoDb.collection(col).insertOne({ ...doc });
        return { insertedId: res.insertedId, doc: { ...doc } };
    }
    const items = readLocalArray(col);
    items.push({ ...doc });
    writeLocalArray(col, items);
    return { insertedId: doc.id || doc._id || null, doc: { ...doc } };
}

async function findMany(col, filter = {}, opts = {}) {
    if (isConnectedToMongo && mongoDb) {
        let cursor = mongoDb.collection(col).find(filter);
        if (opts.sort) cursor = cursor.sort(opts.sort);
        if (opts.skip) cursor = cursor.skip(opts.skip);
        if (opts.limit) cursor = cursor.limit(opts.limit);
        const docs = await cursor.toArray();
        return docs.map(stripId);
    }
    let items = readLocalArray(col).filter(d => matchesFilter(d, filter));
    if (opts.sort) items = applySort(items, opts.sort);
    if (opts.skip) items = items.slice(opts.skip);
    if (opts.limit) items = items.slice(0, opts.limit);
    return items.map(stripId);
}

async function findOne(col, filter = {}, opts = {}) {
    if (isConnectedToMongo && mongoDb) {
        const doc = await mongoDb.collection(col).findOne(filter, opts.sort ? { sort: opts.sort } : undefined);
        return doc ? stripId(doc) : null;
    }
    let items = readLocalArray(col).filter(d => matchesFilter(d, filter));
    if (opts.sort) items = applySort(items, opts.sort);
    return items.length > 0 ? stripId(items[0]) : null;
}

async function updateOne(col, filter, update, opts = {}) {
    if (isConnectedToMongo && mongoDb) {
        const res = await mongoDb.collection(col).updateOne(filter, update, opts);
        return { matchedCount: res.matchedCount, modifiedCount: res.modifiedCount, upsertedCount: res.upsertedCount };
    }
    const items = readLocalArray(col);
    const idx = items.findIndex(d => matchesFilter(d, filter));
    if (idx === -1) {
        if (opts.upsert) {
            const base = {};
            for (const [k, v] of Object.entries(filter || {})) {
                if (!k.startsWith('$') && (typeof v !== 'object' || v instanceof Date || v === null)) {
                    base[k] = v;
                }
            }
            const inserted = applyUpdate(base, update);
            items.push(inserted);
            writeLocalArray(col, items);
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
        }
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    }
    items[idx] = applyUpdate(items[idx], update);
    writeLocalArray(col, items);
    return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
}

async function updateMany(col, filter, update) {
    if (isConnectedToMongo && mongoDb) {
        const res = await mongoDb.collection(col).updateMany(filter, update);
        return { matchedCount: res.matchedCount, modifiedCount: res.modifiedCount };
    }
    let matchedCount = 0;
    const items = readLocalArray(col).map(d => {
        if (!matchesFilter(d, filter)) return d;
        matchedCount++;
        return applyUpdate(d, update);
    });
    if (matchedCount > 0) writeLocalArray(col, items);
    return { matchedCount, modifiedCount: matchedCount };
}

async function deleteOne(col, filter) {
    if (isConnectedToMongo && mongoDb) {
        const res = await mongoDb.collection(col).deleteOne(filter);
        return { deletedCount: res.deletedCount };
    }
    const items = readLocalArray(col);
    const idx = items.findIndex(d => matchesFilter(d, filter));
    if (idx === -1) return { deletedCount: 0 };
    items.splice(idx, 1);
    writeLocalArray(col, items);
    return { deletedCount: 1 };
}

async function deleteMany(col, filter) {
    if (isConnectedToMongo && mongoDb) {
        const res = await mongoDb.collection(col).deleteMany(filter);
        return { deletedCount: res.deletedCount };
    }
    const items = readLocalArray(col);
    const remaining = items.filter(d => !matchesFilter(d, filter));
    const deletedCount = items.length - remaining.length;
    if (deletedCount > 0) {
        writeLocalArray(col, remaining);
    }
    return { deletedCount };
}

async function countDocuments(col, filter = {}) {
    if (isConnectedToMongo && mongoDb) {
        return mongoDb.collection(col).countDocuments(filter);
    }
    return readLocalArray(col).filter(d => matchesFilter(d, filter)).length;
}

/**
 * Full Snapshot Export for 1-Click Backup
 */
async function exportFullSnapshot() {
    const backupCols = ['users', 'finance', 'dues', 'clients', 'urgent', 'vault', 'settings', 'reminders', 'usage', 'payments'];
    const snapshot = {
        exportedAt: new Date().toISOString(),
        version: '3.0.0',
        databaseEngine: isConnectedToMongo ? 'MongoDB' : 'Local JSON (dev fallback)'
    };

    for (const col of backupCols) {
        if (col === 'settings') {
            const doc = await findOne('settings', { _id: 'config' });
            snapshot[col] = doc ? stripId({ ...doc }) : {};
            delete snapshot[col]._id;
        } else {
            snapshot[col] = await findMany(col, {});
        }
    }
    return snapshot;
}

/**
 * Full Snapshot Restore (only place allowed to replace whole collections)
 */
async function restoreFullSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') {
        return { success: false, error: 'Invalid snapshot data structure.' };
    }

    const backupCols = ['users', 'finance', 'dues', 'clients', 'urgent', 'vault', 'settings', 'reminders', 'usage', 'payments'];
    let restoredCount = 0;

    for (const col of backupCols) {
        if (snapshot[col] === undefined) continue;
        if (col === 'settings' && snapshot[col] && typeof snapshot[col] === 'object' && !Array.isArray(snapshot[col])) {
            await updateOne('settings', { _id: 'config' }, { $set: snapshot[col] }, { upsert: true });
            restoredCount++;
        } else {
            const items = Array.isArray(snapshot[col]) ? snapshot[col] : [];
            if (isConnectedToMongo && mongoDb) {
                await mongoDb.collection(col).deleteMany({});
                if (items.length > 0) {
                    await mongoDb.collection(col).insertMany(items);
                }
            } else {
                writeLocalArray(col, items);
            }
            restoredCount++;
        }
    }

    return { success: true, restoredCollections: restoredCount };
}

// Auto-boot DB
const initPromise = initDatabase().catch(err => console.warn('[Database Init]:', err.message));

module.exports = {
    COLLECTIONS,
    initDatabase,
    ensureIndexes,
    waitForDatabase: () => initPromise,
    close: async () => { if (mongoClient) await mongoClient.close(); },
    insertOne,
    findMany,
    findOne,
    updateOne,
    updateMany,
    deleteOne,
    deleteMany,
    countDocuments,
    exportFullSnapshot,
    restoreFullSnapshot,
    getDhakaDateString,
    getDhakaMonthString,
    bengaliToEnglishDigits,
    isMongoConnected: () => isConnectedToMongo,
    getDatabaseInfo: () => ({
        connected: isConnectedToMongo,
        type: isConnectedToMongo ? 'MongoDB' : 'Local File Storage (Dev Fallback)',
        name: isConnectedToMongo ? mongoDb?.databaseName : 'Local'
    })
};

const fs = require('fs');
const path = require('path');
const db = require('./db');
const usersService = require('./users');
const { checkFeature } = require('./entitlements');
const { withLock } = require('./lock');
const { WaClient, getMainNumber, digits } = require('../whatsapp');

// Customers who link their own second number. The bot runs on that number and answers only
// its owner: people who message the number normally never get a reply.
const AUTH_ROOT = process.env.WA_OWN_DIR || path.join(__dirname, '..', 'wa_sessions');
const START_GAP_MS = 1500;

const clients = new Map(); // userId -> WaClient
let onMessage = async () => {};
let notify = async () => {};

const authDirFor = userId => path.join(AUTH_ROOT, path.basename(userId));

async function maxConnections() {
    const settings = await usersService.getSettings();
    return Number.isInteger(settings.maxOwnNumbers) ? settings.maxOwnNumbers : 50;
}

/** Is this message from the customer who owns the connection? */
async function isOwner(userId, incoming) {
    const user = await usersService.getUserById(userId);
    if (!user || user.status === 'suspended') return false;
    if (incoming.selfChat) return true;
    if (user.whatsappLid && incoming.from === user.whatsappLid) return true;
    if (user.whatsappPhone && incoming.phoneJid && digits(incoming.phoneJid) === user.whatsappPhone) return true;
    // First contact from the owner's main phone: a link code belonging to this same account
    return incoming.type === 'text' && /^\/link[\s:]+[0-9০-৯]{6}$/.test(incoming.text);
}

function createClient(userId) {
    return new WaClient({
        label: `own:${userId}`,
        authDir: authDirFor(userId),
        accept: incoming => isOwner(userId, incoming),
        onMessage: incoming => onMessage(incoming, userId),
        onOpen: async client => {
            const number = digits(client.sock?.user?.id);
            const user = await usersService.getUserById(userId);
            const other = await db.findOne('users', { ownWaNumber: number, id: { $ne: userId } });
            let error = null;
            if (number === getMainNumber()) error = 'এটি আমাদের বটের নম্বর। আপনার নিজের আলাদা একটি নম্বর কানেক্ট করুন।';
            else if (other) error = 'এই নম্বরটি অন্য একটি অ্যাকাউন্টে কানেক্ট করা আছে।';
            if (error || !user) {
                await client.logout();
                client.lastError = error;
                await setState(userId, { ownWaEnabled: false, ownWaNumber: null });
                return;
            }
            const isNew = user.ownWaNumber !== number;
            await setState(userId, { ownWaEnabled: true, ownWaNumber: number });
            if (isNew) {
                await notify(userId, `✅ আপনার নিজের WhatsApp নম্বর (${number}) বটের সাথে কানেক্ট হয়েছে!\nএখন থেকে এই নম্বরে মেসেজ দিয়েই বট ব্যবহার করতে পারবেন।`);
            }
        },
        onLoggedOut: async () => {
            clients.delete(userId);
            await setState(userId, { ownWaEnabled: false, ownWaNumber: null });
            await notify(userId, '⚠️ আপনার নিজের WhatsApp নম্বরটি বট থেকে লগআউট হয়ে গেছে। আবার চালু করতে ড্যাশবোর্ড থেকে QR স্ক্যান করুন।');
        },
        onGaveUp: async () => {
            clients.delete(userId);
        }
    });
}

function setState(userId, fields) {
    return db.updateOne('users', { id: userId }, { $set: fields });
}

async function connect(userId) {
    return withLock(`waOwn:${userId}`, async () => {
        const user = await usersService.getUserById(userId);
        if (!user) return { success: false, error: 'ইউজার পাওয়া যায়নি।' };
        const allowed = await checkFeature(user, 'whatsappOwn');
        if (!allowed.ok) return { success: false, error: 'নিজের নম্বর কানেক্ট করার সুবিধা আপনার প্যাকেজে নেই।' };

        const existing = clients.get(userId);
        if (existing && !existing.stopped) return { success: true };
        if (clients.size - (existing ? 1 : 0) >= await maxConnections()) {
            return { success: false, error: 'এই মুহূর্তে নতুন নম্বর কানেক্ট করার জায়গা নেই। অ্যাডমিনের সাথে যোগাযোগ করুন।' };
        }
        const client = createClient(userId);
        clients.set(userId, client);
        try {
            await client.start();
        } catch (err) {
            clients.delete(userId);
            throw err;
        }
        return { success: true };
    });
}

/** Customer pressed "disconnect": unlink the device and forget the login */
async function disconnect(userId) {
    return withLock(`waOwn:${userId}`, async () => {
        const client = clients.get(userId) || createClient(userId);
        clients.delete(userId);
        await client.logout();
        await setState(userId, { ownWaEnabled: false, ownWaNumber: null });
    });
}

/**
 * Brings one customer's connection in line with their plan. When a plan expires the connection
 * stops but the login stays on disk, so renewing resumes it without a new QR scan.
 */
async function sync(userId) {
    const user = await usersService.getUserById(userId);
    const client = clients.get(userId);
    const allowed = Boolean(user) && user.status !== 'suspended' && (await checkFeature(user, 'whatsappOwn')).ok;
    if (!allowed) {
        client?.stop();
        clients.delete(userId);
        return;
    }
    if (user.ownWaEnabled && !client && fs.existsSync(path.join(authDirFor(userId), 'creds.json'))) {
        const result = await connect(userId);
        if (!result.success) console.warn(`[Own WhatsApp] ${userId} not started: ${result.error}`);
    }
}

async function syncAll() {
    const users = await db.findMany('users', { ownWaEnabled: true });
    const ids = new Set([...users.map(u => u.id), ...clients.keys()]);
    for (const id of ids) {
        const before = clients.size;
        await sync(id).catch(e => console.error(`[Own WhatsApp] ${id}:`, e.message));
        // Spread logins out: many at once from one server looks suspicious and spikes the CPU
        if (clients.size > before) await new Promise(r => setTimeout(r, START_GAP_MS));
    }
}

async function start(handlers) {
    onMessage = handlers.onMessage;
    notify = handlers.notify;
    await syncAll();
}

function getClient(userId) {
    const client = clients.get(userId);
    return client?.isConnected ? client : null;
}

function getStatus(userId) {
    const client = clients.get(userId);
    return {
        running: Boolean(client && !client.stopped),
        connected: Boolean(client?.isConnected),
        qr: client?.qr || null,
        pairingCode: client?.pairingCode || null,
        error: client?.lastError || null
    };
}

async function requestPairingCode(userId, number) {
    const client = clients.get(userId);
    return client ? client.requestPairingCode(usersService.normalizePhone(number)) : null;
}

const countConnected = () => [...clients.values()].filter(c => c.isConnected).length;

module.exports = { start, sync, syncAll, connect, disconnect, getClient, getStatus, requestPairingCode, countConnected, maxConnections };

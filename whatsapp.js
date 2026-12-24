const {
    default: makeWASocket, useMultiFileAuthState, DisconnectReason, downloadMediaMessage, generateMessageIDV2,
    fetchLatestBaileysVersion, fetchLatestWaWebVersion
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const db = require('./services/db');

const silent = pino({ level: 'silent' });
const MAIN_AUTH_DIR = path.join(__dirname, 'baileys_auth_info');
const SESSION_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'wa_session.json');
const MAX_APPEND_AGE_MS = 2 * 60 * 1000;

// Shared by every connected number. A message has the same ID on both ends, so this also stops
// one of our numbers from answering another one of our numbers in an endless loop.
const botSentMessageIds = new Set();
function rememberSent(id) {
    botSentMessageIds.add(id);
    setTimeout(() => botSentMessageIds.delete(id), 10 * 60 * 1000).unref();
}

// WhatsApp refuses old web versions (close code 405) and the one bundled with the library goes stale,
// so the current one is looked up and reused for a few hours.
const VERSION_TTL_MS = 6 * 60 * 60 * 1000;
const VERSION_REJECTED = 405;
let versionCache = { version: null, fetchedAt: 0 };
let versionLookup = null;

async function lookUpVersion() {
    for (const source of [fetchLatestBaileysVersion, fetchLatestWaWebVersion]) {
        const result = await Promise.race([
            source().catch(() => null),
            new Promise(resolve => setTimeout(resolve, 8000, null).unref())
        ]);
        // Both return the bundled version with isLatest=false when the lookup fails
        if (!result?.isLatest) continue;
        if (result.version.join('.') === versionCache.rejected) continue;
        versionCache = { ...versionCache, version: result.version, fetchedAt: Date.now() };
        break;
    }
    return versionCache.version;
}

async function getWaVersion() {
    if (versionCache.version && Date.now() - versionCache.fetchedAt < VERSION_TTL_MS) return versionCache.version;
    versionLookup ||= lookUpVersion().finally(() => { versionLookup = null; }); // one lookup for many numbers
    return versionLookup;
}

function rejectWaVersion(version) {
    if (!version || versionCache.version?.join('.') !== version.join('.')) return;
    versionCache = { version: null, fetchedAt: 0, rejected: version.join('.') };
}

const digits = jid => String(jid || '').split('@')[0].split(':')[0];

function extractMessageContent(msg) {
    let m = msg.message;
    // Unwrap nested message wrappers (ephemeral, view-once, forwarded, edited)
    for (const wrapper of ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage', 'editedMessage']) {
        if (m[wrapper]?.message) m = m[wrapper].message;
    }
    const text = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.documentMessage?.caption || '';
    return { text: text.trim(), raw: m };
}

/** One linked WhatsApp number: the shared bot number, or a customer's own number */
class WaClient {
    /**
     * accept(msg, info)   -> false to ignore a message before anything is downloaded
     * onMessage(incoming) -> { client, from, phoneJid, name, type, text, size, mimeType, fileName, download() }
     */
    constructor({ label, authDir, selfNumber = '', accept, onMessage, onOpen, onCredsSaved, onLoggedOut, onGaveUp, keepAwaitingScan = false }) {
        Object.assign(this, { label, authDir, selfNumber, accept, onMessage, onOpen, onCredsSaved, onLoggedOut, onGaveUp, keepAwaitingScan });
        this.sock = null;
        this.isConnected = false;
        this.qr = null;
        this.pairingCode = null;
        this.lastError = null;
        this.stopped = true;
        this.retries = 0;
        this.qrShown = false;
        this.retryTimer = null;
    }

    async start() {
        this.stopped = false;
        clearTimeout(this.retryTimer);
        fs.mkdirSync(this.authDir, { recursive: true });
        const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
        const version = await getWaVersion();
        if (this.stopped) return;
        this.version = version;

        const sock = makeWASocket({
            auth: state,
            ...(version ? { version } : {}),
            logger: silent,
            browser: ['Ubuntu', 'Chrome', '20.0.04'],
            syncFullHistory: false,
            shouldSyncHistoryMessage: () => false, // old chats are never needed and cost memory
            markOnlineOnConnect: false,            // keeps notifications working on the owner's phone
            keepAliveIntervalMs: 15000,
            connectTimeoutMs: 60000,
            defaultQueryTimeoutMs: 60000
        });
        this.sock = sock;

        sock.ev.on('creds.update', async () => {
            if (this.sock !== sock) return; // a stopped session must not recreate its deleted files
            try {
                await saveCreds();
                this.onCredsSaved?.();
            } catch (e) {
                console.error(`[WhatsApp ${this.label}] Saving credentials failed:`, e.message);
            }
        });
        sock.ev.on('connection.update', update => {
            if (this.sock !== sock) return;
            this.handleConnection(update, state).catch(e => console.error(`[WhatsApp ${this.label}]`, e.message));
        });
        sock.ev.on('messages.upsert', ({ messages, type }) => {
            if (this.sock !== sock || (type !== 'notify' && type !== 'append')) return;
            for (const msg of messages) {
                this.handleMessage(msg, type).catch(e => console.error(`[WhatsApp ${this.label}] Message failed:`, e.message));
            }
        });
    }

    async handleConnection({ connection, lastDisconnect, qr }, state) {
        if (qr) this.qrShown = true;
        if (qr) this.qr = await QRCode.toDataURL(qr, { scale: 8, margin: 2 }).catch(() => null);

        if (connection === 'open') {
            this.isConnected = true;
            this.retries = 0;
            this.qr = this.pairingCode = this.lastError = null;
            console.log(`✅ [WhatsApp ${this.label}] connected`);
            await this.onOpen?.(this);
        } else if (connection === 'close') {
            this.isConnected = false;
            this.qr = null;
            if (this.stopped) return;
            const code = lastDisconnect?.error?.output?.statusCode;
            console.log(`⚠️ [WhatsApp ${this.label}] closed (code ${code || 'unknown'})`);

            if (code === DisconnectReason.loggedOut) {
                this.stop();
                this.clearAuth();
                await this.onLoggedOut?.(this);
                return;
            }
            // Nobody scanned the QR: do not keep generating codes forever for a customer who left the page
            if (code === VERSION_REJECTED) rejectWaVersion(this.version);
            const unscanned = !state.creds.me && (this.qrShown || this.retries >= 5);
            if (unscanned && code !== DisconnectReason.restartRequired && !this.keepAwaitingScan) {
                this.stop();
                await this.onGaveUp?.(this);
                return;
            }
            const delay = code === DisconnectReason.restartRequired ? 500 : Math.min(3000 * 2 ** this.retries++, 5 * 60 * 1000);
            this.scheduleRestart(delay);
        }
    }

    scheduleRestart(delay) {
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => {
            if (this.stopped) return;
            this.start().catch(e => {
                console.error(`[WhatsApp ${this.label}] Restart failed:`, e.message);
                this.scheduleRestart(60 * 1000);
            });
        }, delay);
    }

    /** Closes the connection but keeps the login, so it can be resumed later */
    stop() {
        this.stopped = true;
        this.isConnected = false;
        this.qr = this.pairingCode = null;
        clearTimeout(this.retryTimer);
        const sock = this.sock;
        this.sock = null;
        try { sock?.end(undefined); } catch (_) {}
    }

    /** Unlinks the device from the phone and deletes the login */
    async logout() {
        const sock = this.sock;
        this.stopped = true;
        if (sock && this.isConnected) {
            await Promise.race([sock.logout().catch(() => {}), new Promise(r => setTimeout(r, 5000))]);
        }
        this.stop();
        this.clearAuth();
    }

    clearAuth() {
        fs.rmSync(this.authDir, { recursive: true, force: true });
    }

    isSelfChat(remoteJid) {
        const remote = digits(remoteJid);
        const me = this.sock?.user;
        return Boolean(remote) && [this.selfNumber, digits(me?.id), digits(me?.lid)].includes(remote);
    }

    async handleMessage(msg, type) {
        const from = msg.key?.remoteJid;
        if (!msg.message || !from) return;
        if (!from.endsWith('@s.whatsapp.net') && !from.endsWith('@lid')) return; // no groups, status or channels
        if (botSentMessageIds.has(msg.key.id)) return;

        const selfChat = this.isSelfChat(from);
        if (msg.key.fromMe && !selfChat) return; // the owner talking to somebody else

        // "append" also carries old synced messages; those must not be run as commands
        if (type === 'append' && Date.now() - Number(msg.messageTimestamp || 0) * 1000 > MAX_APPEND_AGE_MS) return;

        const phoneJid = [from, msg.key.remoteJidAlt].find(j => j?.endsWith('@s.whatsapp.net')) || null;
        const { text, raw } = extractMessageContent(msg);
        const media = raw.audioMessage || raw.imageMessage || raw.documentMessage;
        if (!text && !media) return;

        const incoming = {
            client: this,
            from,
            phoneJid,
            selfChat,
            name: selfChat ? '' : (msg.pushName || ''),
            type: raw.audioMessage ? 'audio' : media ? 'media' : 'text',
            text,
            size: Number(media?.fileLength || 0),
            mimeType: media?.mimetype || 'application/octet-stream',
            fileName: raw.documentMessage?.fileName || (raw.imageMessage ? 'photo.jpg' : 'file.bin'),
            download: () => downloadMediaMessage({ key: msg.key, message: raw }, 'buffer', {}, { logger: silent, reuploadRequest: this.sock?.updateMediaMessage })
        };
        if (this.accept && !(await this.accept(incoming))) return;
        await this.onMessage(incoming);
    }

    normalizeJid(jid) {
        if (!jid) return jid;
        // Replies to our own hidden address must go to our phone address to show up in "Message yourself"
        const me = this.sock?.user;
        if (me?.lid && digits(jid) === digits(me.lid)) return `${digits(me.id)}@s.whatsapp.net`;
        return `${digits(jid)}@${jid.split('@')[1] || 's.whatsapp.net'}`;
    }

    async send(jid, content) {
        if (!this.sock || !this.isConnected) return false;
        try {
            const messageId = generateMessageIDV2(this.sock.user?.id);
            rememberSent(messageId); // before sending, because the echo can arrive first
            await this.sock.sendMessage(this.normalizeJid(jid), content, { messageId });
            return true;
        } catch (err) {
            console.error(`❌ [WhatsApp ${this.label}] Send failed:`, err.message);
            return false;
        }
    }

    sendText(jid, text) {
        return this.send(jid, { text });
    }

    async sendFile(jid, file, caption) {
        let buffer;
        try {
            buffer = await fs.promises.readFile(file.storedPath);
        } catch (err) {
            console.error('❌ Vault file missing:', err.message);
            return false;
        }
        const mimetype = file.mimeType || 'application/octet-stream';
        return this.send(jid, mimetype.startsWith('image/')
            ? { image: buffer, caption }
            : { document: buffer, mimetype, fileName: file.originalName, caption });
    }

    async requestPairingCode(number) {
        const clean = String(number || '').replace(/[^0-9]/g, '');
        if (!clean) this.lastError = 'No phone number provided';
        else if (!this.sock) this.lastError = 'Socket not ready yet';
        else if (this.isConnected) this.lastError = 'Already connected';
        else {
            try {
                this.pairingCode = await this.sock.requestPairingCode(clean);
                this.lastError = null;
                return this.pairingCode;
            } catch (err) {
                console.error(`❌ [WhatsApp ${this.label}] Pairing code failed:`, err.message);
                this.lastError = err.message;
            }
        }
        return null;
    }
}

// ---------------- The shared bot number ----------------
let mainClient = null;

function getSessionBase64() {
    if (!fs.existsSync(path.join(MAIN_AUTH_DIR, 'creds.json'))) return null;
    try {
        const bundle = {};
        for (const file of fs.readdirSync(MAIN_AUTH_DIR)) {
            if (file !== 'creds.json' && !file.startsWith('app-state-sync-key-')) continue;
            bundle[file] = fs.readFileSync(path.join(MAIN_AUTH_DIR, file), 'utf-8');
        }
        return Buffer.from(JSON.stringify(bundle)).toString('base64');
    } catch (e) {
        console.error('Error generating session base64:', e.message);
        return null;
    }
}

function restoreSessionFromBase64(base64Str) {
    if (!base64Str || typeof base64Str !== 'string') return false;
    try {
        const rawBuf = Buffer.from(base64Str.trim().replace(/^['"]|['"]$/g, ''), 'base64');
        // Both plain base64 JSON and gzip-compressed payloads are supported
        const isGzip = rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b;
        const bundle = JSON.parse((isGzip ? zlib.gunzipSync(rawBuf) : rawBuf).toString('utf-8'));
        if (!bundle || !bundle['creds.json']) return false;

        fs.mkdirSync(MAIN_AUTH_DIR, { recursive: true });
        for (const [filename, content] of Object.entries(bundle)) {
            const safeName = path.basename(filename);
            if (safeName) fs.writeFileSync(path.join(MAIN_AUTH_DIR, safeName), content, 'utf-8');
        }
        return true;
    } catch (err) {
        console.error('[WhatsApp Auth] Failed to restore session:', err.message);
        return false;
    }
}

function persistMainSession() {
    const token = getSessionBase64();
    if (!token) return;
    const payload = { token, updatedAt: new Date().toISOString() };
    try {
        fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
        fs.writeFileSync(SESSION_FILE, JSON.stringify(payload, null, 2));
    } catch (_) {}
    if (db.isMongoConnected()) {
        db.updateOne('wa_session', { _id: 'config' }, { $set: payload }, { upsert: true }).catch(() => {});
    }
}

async function restoreMainSession() {
    if (fs.existsSync(path.join(MAIN_AUTH_DIR, 'creds.json'))) return;
    if (restoreSessionFromBase64(process.env.WA_SESSION_DATA || process.env.WA_SESSION_BASE64)) return;
    try {
        if (restoreSessionFromBase64(JSON.parse(fs.readFileSync(SESSION_FILE, 'utf-8')).token)) return;
    } catch (_) {}
    await db.waitForDatabase();
    if (db.isMongoConnected()) {
        const doc = await db.findOne('wa_session', { _id: 'config' }).catch(() => null);
        restoreSessionFromBase64(doc?.token);
    }
}

/**
 * WA_ONLY_NUMBERS limits who the shared number answers: "self" (Message yourself) and/or phone
 * numbers, separated by commas. For testing on a number that other people also write to.
 */
function mainNumberFilter(value = process.env.WA_ONLY_NUMBERS) {
    if (!value) return undefined;
    const allowed = value.split(',').map(v => {
        const number = v.replace(/[^0-9]/g, '');
        return v.trim() === 'self' ? 'self' : number.replace(/^01(?=\d{9}$)/, '8801'); // 01XXXXXXXXX works too
    }).filter(Boolean);
    return ({ selfChat, phoneJid }) => selfChat ? allowed.includes('self') : Boolean(phoneJid) && allowed.includes(digits(phoneJid));
}

async function startMainWhatsApp({ onMessage }) {
    await restoreMainSession();
    mainClient = new WaClient({
        label: 'main',
        authDir: MAIN_AUTH_DIR,
        selfNumber: (process.env.BOT_PHONE_NUMBER || '').replace(/[^0-9]/g, ''),
        keepAwaitingScan: true,
        accept: mainNumberFilter(),
        onMessage,
        onOpen: persistMainSession,
        onCredsSaved: persistMainSession,
        onLoggedOut: async client => {
            fs.rmSync(SESSION_FILE, { force: true });
            if (db.isMongoConnected()) {
                await db.updateOne('wa_session', { _id: 'config' }, { $set: { token: null, updatedAt: new Date().toISOString() } }, { upsert: true }).catch(() => {});
            }
            client.stopped = false;
            client.scheduleRestart(2000); // shows a new QR in the admin panel
        }
    });
    await mainClient.start();
    return mainClient;
}

const getMainClient = () => mainClient;
const getMainNumber = () => digits(mainClient?.sock?.user?.id) || (process.env.BOT_PHONE_NUMBER || '').replace(/[^0-9]/g, '');

async function requestNewPairingCode(number) {
    return mainClient ? mainClient.requestPairingCode(number) : null;
}

function getWhatsAppStatus() {
    return {
        isConnected: Boolean(mainClient?.isConnected),
        currentPairingCode: mainClient?.pairingCode || null,
        currentQRCodeDataUrl: mainClient?.qr || null,
        lastPairingError: mainClient?.lastError || null,
        sessionBase64: getSessionBase64()
    };
}

module.exports = {
    WaClient,
    startMainWhatsApp,
    mainNumberFilter,
    getMainClient,
    getMainNumber,
    requestNewPairingCode,
    getWhatsAppStatus,
    restoreSessionFromBase64,
    digits
};

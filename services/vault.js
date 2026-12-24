const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const db = require('./db');

const COLLECTION = 'vault';
const VAULT_DIR = process.env.VAULT_DIR || path.join(__dirname, '..', 'vault_files');

// Files live on the VPS disk (a Docker volume), so they survive restarts and redeploys.

function ensureVaultDir() {
    if (!fs.existsSync(VAULT_DIR)) {
        fs.mkdirSync(VAULT_DIR, { recursive: true });
    }
}

function assertUserId(userId) {
    if (!userId) throw new Error('userId required');
}

async function saveAttachment(userId, { buffer, originalName, caption, mimeType }) {
    assertUserId(userId);
    ensureVaultDir();

    const safeName = (originalName || 'file_' + Date.now()).replace(/[^a-zA-Z0-9._-]/g, '_');
    const storedFileName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeName.slice(-100)}`;
    const storedPath = path.join(VAULT_DIR, storedFileName);

    fs.writeFileSync(storedPath, buffer);
    const sizeBytes = Buffer.isBuffer(buffer) ? buffer.length : fs.statSync(storedPath).size;

    const record = {
        id: 'doc_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
        userId,
        originalName: originalName || storedFileName,
        storedPath,
        caption: (caption || '').trim(),
        mimeType: mimeType || 'application/octet-stream',
        sizeBytes,
        status: 'active',
        createdAt: new Date().toISOString()
    };

    await db.insertOne(COLLECTION, record);
    return record;
}

async function getAttachmentById(userId, id) {
    assertUserId(userId);
    if (!id) return null;
    const file = await db.findOne(COLLECTION, { id, userId, status: 'active' });
    if (!file || file.userId !== userId) return null;
    return file;
}

async function deleteAttachment(userId, id) {
    const file = await getAttachmentById(userId, id);
    if (!file) return false;
    await db.deleteOne(COLLECTION, { id, userId });
    await fs.promises.unlink(file.storedPath).catch(() => {});
    return true;
}

async function getFiles(userId) {
    assertUserId(userId);
    return db.findMany(COLLECTION, { userId, status: 'active' }, { sort: { createdAt: -1 } });
}

async function searchAttachment(userId, query) {
    assertUserId(userId);
    if (!query) return null;

    const userFiles = await db.findMany(COLLECTION, { userId, status: 'active' });
    if (userFiles.length === 0) return null;

    const terms = query.toLowerCase().split(/\s+/).filter(t => t.length > 1);
    let bestMatch = null;
    let highestScore = 0;

    for (const file of userFiles) {
        const text = `${file.originalName} ${file.caption}`.toLowerCase();
        let score = 0;
        for (const term of terms) {
            if (text.includes(term)) score += 1;
        }
        if (score > highestScore) {
            highestScore = score;
            bestMatch = file;
        }
    }

    if (highestScore > 0 && bestMatch && bestMatch.userId === userId && fs.existsSync(bestMatch.storedPath)) {
        return bestMatch;
    }
    return null;
}

async function listVaultFiles(userId) {
    assertUserId(userId);
    const userFiles = await db.findMany(COLLECTION, { userId, status: 'active' }, { sort: { createdAt: -1 } });
    if (userFiles.length === 0) {
        return `📂 আপনার ভল্টে বর্তমানে কোনো ফাইল বা ডকুমেন্ট সংরক্ষিত নেই।`;
    }

    let msg = `📂 *আপনার ভল্টে সংরক্ষিত ডকুমেন্টসমূহ:*\n`;
    msg += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
    userFiles.forEach((f, idx) => {
        const sizeKb = typeof f.sizeBytes === 'number' ? ` (${Math.max(1, Math.round(f.sizeBytes / 1024))} KB)` : '';
        msg += `${idx + 1}. 📄 *${f.caption || f.originalName}*${sizeKb}\n`;
        msg += `   📎 নাম: \`${f.originalName}\`\n\n`;
    });
    msg += `💡 যেকোনো ফাইল পেতে লিখুন: *"আমার [ফাইলের নাম] পাঠাও"*`;
    return msg;
}

module.exports = {
    saveAttachment,
    getAttachmentById,
    deleteAttachment,
    getFiles,
    searchAttachment,
    listVaultFiles
};

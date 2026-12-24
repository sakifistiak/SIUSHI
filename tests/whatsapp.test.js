// Which incoming WhatsApp messages the real client accepts (no network needed)
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
process.env.DATA_DIR = process.env.DATA_DIR || os.tmpdir();
process.env.MONGODB_URI = '';
const { WaClient, mainNumberFilter } = require('../whatsapp');

function setup(accept) {
    const got = [];
    const client = new WaClient({ label: 't', authDir: '/nonexistent', accept, onMessage: async m => got.push(m) });
    client.isConnected = true;
    client.sent = [];
    client.sock = { user: { id: '8801:5@s.whatsapp.net', lid: '999:5@lid' }, sendMessage: async (jid, content, opts) => client.sent.push({ jid, id: opts.messageId }) };
    return { client, got };
}
const now = () => Math.floor(Date.now() / 1000);
const msg = (key, extra = {}) => ({ key: { id: Math.random().toString(), ...key }, message: { conversation: 'hi' }, messageTimestamp: now(), ...extra });

test('accepts direct and self messages, ignores the rest', async () => {
    const { client, got } = setup();
    await client.handleMessage(msg({ remoteJid: '1@s.whatsapp.net' }), 'notify');
    await client.handleMessage(msg({ remoteJid: '999@lid', fromMe: true }), 'append');
    assert.equal(got.length, 2);
    assert.equal(got[1].selfChat, true);
    await client.handleMessage(msg({ remoteJid: '1@s.whatsapp.net', fromMe: true }), 'notify'); // owner chatting with a friend
    await client.handleMessage(msg({ remoteJid: '1@g.us' }), 'notify');
    await client.handleMessage(msg({ remoteJid: 'status@broadcast' }), 'notify');
    await client.handleMessage(msg({ remoteJid: '999@lid', fromMe: true }, { messageTimestamp: now() - 600 }), 'append'); // old history
    assert.equal(got.length, 2);
});

test('phone number is taken from the alternate address of a hidden @lid sender', async () => {
    const { client, got } = setup();
    await client.handleMessage(msg({ remoteJid: '555@lid', remoteJidAlt: '8802@s.whatsapp.net' }), 'notify');
    assert.equal(got[0].phoneJid, '8802@s.whatsapp.net');
});

test('a message sent by one of our numbers is never answered by another', async () => {
    const a = setup(), b = setup();
    await a.client.sendText('999:5@lid', 'reminder');
    assert.equal(a.client.sent[0].jid, '8801@s.whatsapp.net');
    await b.client.handleMessage(msg({ remoteJid: '8801@s.whatsapp.net', id: a.client.sent[0].id }), 'notify');
    assert.equal(b.got.length, 0);
});

test('rejected senders are dropped', async () => {
    const { client, got } = setup(async () => false);
    await client.handleMessage(msg({ remoteJid: '1@s.whatsapp.net' }), 'notify');
    assert.equal(got.length, 0);
});

test('WA_ONLY_NUMBERS keeps the shared number silent for everybody else', async () => {
    assert.equal(mainNumberFilter(''), undefined);
    const { client, got } = setup(mainNumberFilter('self, +8803, 01700-000000'));
    await client.handleMessage(msg({ remoteJid: '1@s.whatsapp.net' }), 'notify');
    await client.handleMessage(msg({ remoteJid: '777@lid' }), 'notify'); // hidden number: cannot be checked
    assert.equal(got.length, 0);
    await client.handleMessage(msg({ remoteJid: '999@lid', fromMe: true }), 'notify');
    await client.handleMessage(msg({ remoteJid: '555@lid', remoteJidAlt: '8803@s.whatsapp.net' }), 'notify');
    await client.handleMessage(msg({ remoteJid: '8801700000000@s.whatsapp.net' }), 'notify');
    assert.equal(got.length, 3);
});

/**
 * Runs the real bot and panels on this computer: npm run local
 * Real Telegram, WhatsApp and data/ files; the panel opens only from this computer.
 * Admin login and other local settings are created once in .env.local.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
process.chdir(root);
if (process.env.NODE_ENV === 'production') {
    console.error('npm run local is only for testing on your own computer.');
    process.exit(1);
}

const envFile = path.join(root, '.env.local');
if (!fs.existsSync(envFile)) {
    fs.writeFileSync(envFile, [
        `SESSION_SECRET=${crypto.randomBytes(32).toString('hex')}`,
        'ADMIN_USERNAME=admin',
        `ADMIN_PASSWORD=${crypto.randomBytes(6).toString('hex')}`,
        'PORT=3000',
        'HOST=127.0.0.1',
        'PUBLIC_URL=http://localhost:3000',
        '# Who the bot answers on WhatsApp: self = your own "Message yourself" chat.',
        '# Add test phones after a comma (self,8801XXXXXXXXX). Empty = everybody.',
        'WA_ONLY_NUMBERS=self',
        ''
    ].join('\n'), { mode: 0o600 });
}
require('dotenv').config({ path: [envFile, path.join(root, '.env')], quiet: true });

// Home connections can need longer than Node's default 250 ms to reach Telegram
net.setDefaultAutoSelectFamilyAttemptTimeout(3000);

// A second copy would fight over the same Telegram token and WhatsApp login
const { PORT = 3000, HOST = '127.0.0.1' } = process.env;
const probe = net.createServer();
probe.once('error', () => {
    console.error(`Port ${PORT} is busy. The bot is probably already running: http://localhost:${PORT}`);
    process.exit(1);
});
probe.listen(PORT, HOST, () => probe.close(() => {
    console.log(`Site: http://localhost:${PORT}  Admin: http://localhost:${PORT}/admin  (login is in .env.local)`);
    require('../index');
}));

#!/usr/bin/env node
/**
 * One-time migration script to assign orphan records (missing userId or userId === 'default')
 * to a real owner userId.
 *
 * Usage:
 *   node scripts/migrate-orphans.js --owner=<userId> --dry-run
 *   node scripts/migrate-orphans.js --owner=<userId>
 */

require('dotenv').config();
const db = require('../services/db');

const TARGET_COLLECTIONS = ['finance', 'dues', 'clients', 'urgent', 'vault', 'reminders'];

function parseArgs(argv) {
    const args = { dryRun: false, owner: null };
    for (const a of argv) {
        if (a === '--dry-run') {
            args.dryRun = true;
        } else if (a.startsWith('--owner=')) {
            args.owner = a.slice('--owner='.length).trim();
        }
    }
    return args;
}

const ORPHAN_FILTER = {
    $or: [
        { userId: { $exists: false } },
        { userId: null },
        { userId: '' },
        { userId: 'default' }
    ]
};

async function run() {
    const { dryRun, owner } = parseArgs(process.argv.slice(2));
    if (!owner) {
        console.error('Usage: node scripts/migrate-orphans.js --owner=<userId> [--dry-run]');
        process.exit(1);
    }

    await db.waitForDatabase();
    const dbInfo = db.getDatabaseInfo();
    console.log(`[migrate-orphans] Mode: ${dryRun ? 'DRY-RUN (no writes)' : 'LIVE'}`);
    console.log(`[migrate-orphans] Database: ${dbInfo.type}`);
    console.log(`[migrate-orphans] Target owner userId: ${owner}`);
    console.log('------------------------------------------------------------');

    let totalOrphans = 0;
    let totalUpdated = 0;

    for (const col of TARGET_COLLECTIONS) {
        const orphans = await db.findMany(col, ORPHAN_FILTER);
        totalOrphans += orphans.length;
        console.log(`- ${col}: ${orphans.length} orphan record(s) found`);

        if (!dryRun && orphans.length > 0) {
            for (const doc of orphans) {
                const filter = doc.id ? { id: doc.id } : ORPHAN_FILTER;
                const res = await db.updateOne(col, filter, { $set: { userId: owner } });
                totalUpdated += res.modifiedCount;
            }
        }
    }

    console.log('------------------------------------------------------------');
    if (dryRun) {
        console.log(`[migrate-orphans] DRY-RUN COMPLETE. Total records that would be updated: ${totalOrphans}`);
    } else {
        console.log(`[migrate-orphans] MIGRATION COMPLETE. Total records updated: ${totalUpdated}/${totalOrphans}`);
    }

    process.exit(0);
}

run().catch(err => {
    console.error('[migrate-orphans] Error:', err.message);
    process.exit(1);
});

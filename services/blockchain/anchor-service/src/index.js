/*
 * Verified Kitchen anchoring service.
 *
 *   npm start        anchor every ANCHOR_INTERVAL_SECONDS (default 120)
 *   npm run once     one run, then exit
 *
 * If the ledger or Supabase is unreachable, records simply stay pending and
 * the next run anchors them; nothing is lost.
 */

import { runOnce } from './anchor.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { openLedger } from './ledger.js';

const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const log = {
    info: (m) => console.log(`${stamp()} ${m}`),
    warn: (m) => console.warn(`${stamp()} ${m}`),
    error: (m) => console.error(`${stamp()} ${m}`),
};

const cfg = loadConfig();
const db = openDb(cfg);
let ledger = null;
let stopping = false;

async function tick() {
    try {
        ledger ??= await openLedger(cfg.fabric);
        const s = await runOnce({ db, ledger, log });
        if (s.kitchens === 0) log.info('[anchor] nothing to anchor');
        else log.info(`[anchor] ${s.records} record(s) anchored · ${s.anchored} new, ${s.reconciled} reconciled, ${s.failed} refused`);
        return s.failed === 0;
    } catch (error) {
        log.warn(`[anchor] ledger or database unavailable, records stay pending: ${error.message}`);
        ledger?.close();
        ledger = null;
        return false;
    }
}

if (process.argv.includes('--once')) {
    const ok = await tick();
    ledger?.close();
    process.exit(ok ? 0 : 1);
}

log.info(`[anchor] anchoring every ${cfg.intervalSeconds} s to ${cfg.fabric.endpoint} (${cfg.fabric.channel}/${cfg.fabric.chaincode})`);
const timer = setInterval(() => { if (!stopping) tick(); }, cfg.intervalSeconds * 1000);
await tick();

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
        stopping = true;
        clearInterval(timer);
        ledger?.close();
        log.info('[anchor] stopped');
        process.exit(0);
    });
}

/*
 * Against the RUNNING audit ledger (./network.sh up), with an in-memory
 * database: proves endorsement by both organisations, the receipt (tx +
 * block) and the crash-recovery block lookup. Leaves a test checkpoint under
 * a made-up kitchen ID (anchors cannot be deleted).
 *
 *   npm run ledger-check
 */
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';

import { runOnce } from '../src/anchor.js';
import { openLedger } from '../src/ledger.js';
import { loadConfig } from '../src/config.js';

const cfg = loadConfig({ SUPABASE_URL: 'unused', SUPABASE_SECRET_KEY: 'unused', ...process.env }).fabric;
const ledger = await openLedger(cfg);
const kitchen = randomUUID();
const hash = (s) => createHash('sha256').update(s).digest('hex');
const recs = [1, 2, 3].map((seq) => ({ seq, hash: hash(`${kitchen}/${seq}`), status: 'pending' }));
const db = {
    async candidates() { const p = recs.filter((r) => r.status === 'pending'); return p.length ? [{ kitchenId: kitchen, headSeq: recs.at(-1).seq, headHash: recs.at(-1).hash, pendingCount: p.length }] : []; },
    async chainStatus() { return { ok: true }; },
    async hashAt(_k, seq) { return recs.find((r) => r.seq === seq)?.hash ?? null; },
    async markAnchored(_k, upto, receipt) { let n = 0; for (const r of recs) if (r.seq <= upto && r.status === 'pending') { Object.assign(r, { status: 'verified', ...receipt }); n++; } return n; },
    async markFailed() { throw new Error('unexpected'); },
};
try {
    const t0 = Date.now();
    const s = await runOnce({ db, ledger, log: console });
    const ms = Date.now() - t0;
    assert.equal(s.records, 3);
    const head = await ledger.latestCheckpoint(kitchen);
    assert.equal(head.eventHash, recs[2].hash);
    assert.equal(await ledger.blockOfTx(head.txId), recs[0].blockNumber);
    console.log(`OK: 3 records anchored in block ${recs[0].blockNumber} (tx ${recs[0].txId.slice(0, 12)}...) in ${ms} ms; block lookup matches`);
} finally {
    ledger.close();
}

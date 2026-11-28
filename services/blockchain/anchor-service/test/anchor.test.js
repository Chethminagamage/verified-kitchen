import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_CHECKPOINTS, newBatchId, runOnce } from '../src/anchor.js';

const K1 = '11111111-1111-4111-8111-111111111111';
const K2 = '22222222-2222-4222-8222-222222222222';
const silent = { info() {}, warn() {}, error() {} };
const h = (kitchen, seq) => `${kitchen[0]}${String(seq).padStart(63, '0')}`;

/** Audit records per kitchen: [{seq, hash, status, txId, block}], plus a broken flag per kitchen. */
function fakeDb(chains) {
    const broken = new Map();
    return {
        chains,
        broken,
        async candidates() {
            return Object.entries(chains)
                .filter(([, recs]) => recs.some((r) => r.status === 'pending'))
                .map(([kitchenId, recs]) => {
                    const head = recs[recs.length - 1];
                    return { kitchenId, headSeq: head.seq, headHash: head.hash, pendingCount: recs.filter((r) => r.status === 'pending').length };
                });
        },
        async chainStatus(k) {
            const bad = broken.get(k);
            return bad ? { records: chains[k].length, ok: false, firstBadSeq: bad, reason: 'record content modified' } : { records: chains[k].length, ok: true };
        },
        async hashAt(k, seq) {
            return chains[k].find((r) => r.seq === seq)?.hash ?? null;
        },
        async markAnchored(k, upto, receipt) {
            let n = 0;
            for (const r of chains[k]) if (r.seq <= upto && r.status === 'pending') Object.assign(r, { status: 'verified', txId: receipt.txId, block: receipt.blockNumber }, n++);
            return n;
        },
        async markFailed(k, upto) {
            let n = 0;
            for (const r of chains[k]) if (r.seq <= upto && r.status === 'pending') Object.assign(r, { status: 'failed' }, n++);
            return n;
        },
    };
}

/** The ledger: append-only checkpoints per kitchen, like the chaincode. */
function fakeLedger() {
    const heads = new Map();
    let block = 10;
    let offline = false;
    return {
        heads,
        batches: [],
        setOffline(v) { offline = v; },
        async latestCheckpoint(k) {
            if (offline) throw new Error('UNAVAILABLE');
            return heads.get(k) ?? null;
        },
        async anchorBatch(batch) {
            if (offline) throw new Error('UNAVAILABLE');
            block += 1;
            const txId = String(block).padStart(64, 'a');
            for (const c of batch.checkpoints) {
                const head = heads.get(c.kitchenId);
                if (head && c.seq <= head.seq) throw new Error('append-only');
                heads.set(c.kitchenId, { ...c, txId, anchoredAt: '2026-11-29T10:00:00.000Z' });
            }
            this.batches.push(batch);
            return { txId, anchoredAt: '2026-11-29T10:00:00.000Z', blockNumber: block };
        },
        async blockOfTx(txId) { return Number(txId.replace(/^a+/, '')); },
    };
}

const records = (k, n, status = 'pending') => Array.from({ length: n }, (_, i) => ({ seq: i + 1, hash: h(k, i + 1), status }));

test('anchors the newest record of each kitchen in one batch and writes the receipt back', async () => {
    const db = fakeDb({ [K1]: records(K1, 3), [K2]: records(K2, 2) });
    const ledger = fakeLedger();
    const s = await runOnce({ db, ledger, log: silent });
    assert.deepEqual(s, { kitchens: 2, anchored: 2, reconciled: 0, failed: 0, records: 5 });
    assert.equal(ledger.batches.length, 1);
    assert.deepEqual(ledger.heads.get(K1).seq, 3);
    assert.ok(db.chains[K1].every((r) => r.status === 'verified' && r.block === 11));
    // Nothing left: the next run does nothing.
    assert.equal((await runOnce({ db, ledger, log: silent })).kitchens, 0);
});

test('later records extend the anchored chain', async () => {
    const db = fakeDb({ [K1]: records(K1, 2) });
    const ledger = fakeLedger();
    await runOnce({ db, ledger, log: silent });
    db.chains[K1].push({ seq: 3, hash: h(K1, 3), status: 'pending' });
    const s = await runOnce({ db, ledger, log: silent });
    assert.equal(s.records, 1);
    assert.equal(ledger.heads.get(K1).seq, 3);
    assert.equal(db.chains[K1][2].block, 12);
});

test('if the receipt was not written back last time, it is recovered from the ledger (not anchored twice)', async () => {
    const db = fakeDb({ [K1]: records(K1, 2) });
    const ledger = fakeLedger();
    await ledger.anchorBatch({ batchId: 'b-crashed-run', checkpoints: [{ kitchenId: K1, seq: 2, eventHash: h(K1, 2), recordCount: 2 }] });
    const s = await runOnce({ db, ledger, log: silent });
    assert.deepEqual(s, { kitchens: 1, anchored: 0, reconciled: 1, failed: 0, records: 2 });
    assert.equal(ledger.batches.length, 1);
    assert.ok(db.chains[K1].every((r) => r.status === 'verified' && r.block === 11));
});

test('a broken hash chain is never anchored; its records are marked failed', async () => {
    const db = fakeDb({ [K1]: records(K1, 3), [K2]: records(K2, 1) });
    db.broken.set(K1, 2);
    const ledger = fakeLedger();
    const s = await runOnce({ db, ledger, log: silent });
    assert.equal(s.failed, 1);
    assert.equal(s.anchored, 1);
    assert.equal(ledger.heads.has(K1), false);
    assert.ok(db.chains[K1].every((r) => r.status === 'failed'));
    assert.equal(db.chains[K2][0].status, 'verified');
});

test('a record rewritten after anchoring (chain recomputed to look valid) is detected', async () => {
    const db = fakeDb({ [K1]: records(K1, 2) });
    const ledger = fakeLedger();
    await runOnce({ db, ledger, log: silent });
    // Someone with database access rewrites record 2 and recomputes its hash, then a new record arrives.
    db.chains[K1][1].hash = 'f'.repeat(64);
    db.chains[K1].push({ seq: 3, hash: h(K1, 3), status: 'pending' });
    const s = await runOnce({ db, ledger, log: silent });
    assert.equal(s.failed, 1);
    assert.equal(ledger.heads.get(K1).seq, 2); // the ledger keeps the original
    assert.equal(db.chains[K1][2].status, 'failed');
});

test('a deleted record is detected', async () => {
    const db = fakeDb({ [K1]: records(K1, 3) });
    const ledger = fakeLedger();
    await runOnce({ db, ledger, log: silent });
    db.chains[K1].pop(); // the anchored head disappears
    db.chains[K1][1].status = 'pending';
    const s = await runOnce({ db, ledger, log: silent });
    assert.equal(s.failed, 1);
    assert.equal(s.reconciled, 0);
});

test('when the ledger is offline, records stay pending for the next run', async () => {
    const db = fakeDb({ [K1]: records(K1, 2) });
    const ledger = fakeLedger();
    ledger.setOffline(true);
    await assert.rejects(runOnce({ db, ledger, log: silent }), /UNAVAILABLE/);
    assert.ok(db.chains[K1].every((r) => r.status === 'pending'));
    ledger.setOffline(false);
    assert.equal((await runOnce({ db, ledger, log: silent })).records, 2);
});

test('large runs are split into transactions of at most 200 kitchens', async () => {
    const chains = {};
    for (let i = 0; i < MAX_CHECKPOINTS + 5; i++) {
        const k = `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;
        chains[k] = records(k, 1);
    }
    const ledger = fakeLedger();
    const s = await runOnce({ db: fakeDb(chains), ledger, log: silent });
    assert.equal(s.anchored, MAX_CHECKPOINTS + 5);
    assert.deepEqual(ledger.batches.map((b) => b.checkpoints.length), [200, 5]);
});

test('batch IDs are unique and accepted by the chaincode format', () => {
    const a = newBatchId(new Date('2026-11-29T10:00:00Z'));
    assert.match(a, /^b-20261129100000-[0-9a-f]{8}$/);
    assert.notEqual(a, newBatchId(new Date('2026-11-29T10:00:00Z')));
});

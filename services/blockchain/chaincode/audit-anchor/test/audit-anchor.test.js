'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { AuditAnchorContract } = require('../lib/audit-anchor-contract');

const K1 = '11111111-1111-4111-8111-111111111111';
const K2 = '22222222-2222-4222-8222-222222222222';
const hash = (c) => c.repeat(64);

/** A minimal in-memory stand-in for the Fabric stub (state is shared between calls). */
function ledger() {
    const state = new Map();
    const events = [];
    let tx = 0;
    const ctx = (msp = 'VerifiedKitchenMSP') => {
        tx += 1;
        const txId = `tx${tx}`;
        return {
            clientIdentity: { getMSPID: () => msp },
            stub: {
                getTxID: () => txId,
                getTxTimestamp: () => ({ seconds: 1764300000 + tx, nanos: 0 }),
                createCompositeKey: (type, attrs) => `\u0000${type}\u0000${attrs.join('\u0000')}\u0000`,
                getState: async (k) => state.get(k) ?? Buffer.alloc(0),
                putState: async (k, v) => void state.set(k, v),
                setEvent: (name, payload) => events.push({ name, payload: JSON.parse(payload.toString()) }),
                getStateByPartialCompositeKey: async (type, attrs) => {
                    const prefix = `\u0000${type}\u0000${attrs.join('\u0000')}\u0000`;
                    const rows = [...state.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1));
                    let i = 0;
                    return {
                        next: async () => (i < rows.length ? { done: false, value: { key: rows[i][0], value: rows[i++][1] } } : { done: true }),
                        close: async () => {},
                    };
                },
            },
        };
    };
    return { ctx, state, events };
}

const batch = (batchId, checkpoints) => JSON.stringify({ batchId, checkpoints });
const cp = (kitchenId, seq, h, recordCount = 1) => ({ kitchenId, seq, eventHash: hash(h), recordCount });

test('anchors checkpoints and returns a receipt; queries read them back', async () => {
    const { ctx, events } = ledger();
    const c = new AuditAnchorContract();
    const receipt = JSON.parse(await c.AnchorBatch(ctx(), batch('batch-0001', [cp(K1, 5, 'a', 5), cp(K2, 2, 'b', 2)])));
    assert.deepEqual(receipt, { batchId: 'batch-0001', txId: 'tx1', anchoredAt: '2025-11-28T03:20:01.000Z', submitter: 'VerifiedKitchenMSP', checkpoints: 2 });
    assert.equal(events[0].name, 'AuditAnchored');

    const latest = JSON.parse(await c.GetLatestCheckpoint(ctx('HealthAuthorityMSP'), K1));
    assert.equal(latest.seq, 5);
    assert.equal(latest.eventHash, hash('a'));
    assert.equal(latest.txId, 'tx1');
    assert.equal(JSON.parse(await c.GetBatch(ctx(), 'batch-0001')).checkpoints, 2);
});

test('the Health Authority (or anyone else) cannot submit anchors', async () => {
    const { ctx } = ledger();
    await assert.rejects(
        new AuditAnchorContract().AnchorBatch(ctx('HealthAuthorityMSP'), batch('batch-0001', [cp(K1, 1, 'a')])),
        /Only VerifiedKitchenMSP may anchor/,
    );
});

test('append-only: a kitchen cannot be anchored again at the same or an earlier position', async () => {
    const { ctx } = ledger();
    const c = new AuditAnchorContract();
    await c.AnchorBatch(ctx(), batch('batch-0001', [cp(K1, 5, 'a')]));
    await assert.rejects(c.AnchorBatch(ctx(), batch('batch-0002', [cp(K1, 5, 'f')])), /append-only/);
    await assert.rejects(c.AnchorBatch(ctx(), batch('batch-0003', [cp(K1, 3, 'f')])), /append-only/);
    // The original checkpoint is untouched.
    assert.equal(JSON.parse(await c.GetCheckpoint(ctx(), K1, '5')).eventHash, hash('a'));
    await c.AnchorBatch(ctx(), batch('batch-0004', [cp(K1, 9, 'c', 4)]));
    assert.deepEqual(JSON.parse(await c.ListCheckpoints(ctx(), K1)).map((x) => x.seq), [5, 9]);
});

test('a batch ID can only be used once', async () => {
    const { ctx } = ledger();
    const c = new AuditAnchorContract();
    await c.AnchorBatch(ctx(), batch('batch-0001', [cp(K1, 1, 'a')]));
    await assert.rejects(c.AnchorBatch(ctx(), batch('batch-0001', [cp(K2, 1, 'b')])), /already anchored/);
});

test('rejects malformed batches', async () => {
    const { ctx } = ledger();
    const c = new AuditAnchorContract();
    const bad = [
        ['not json', /not valid JSON/],
        [batch('x', [cp(K1, 1, 'a')]), /batchId/],
        [batch('batch-0001', []), /1 to 200/],
        [batch('batch-0001', [{ ...cp(K1, 1, 'a'), kitchenId: 'kitchen-001' }]), /UUID/],
        [batch('batch-0001', [cp(K1, 0, 'a')]), /seq/],
        [batch('batch-0001', [{ ...cp(K1, 1, 'a'), eventHash: 'A'.repeat(64) }]), /eventHash/],
        [batch('batch-0001', [cp(K1, 1, 'a'), cp(K1, 2, 'b')]), /appears twice/],
    ];
    for (const [input, message] of bad) await assert.rejects(c.AnchorBatch(ctx(), input), message);
});

test('verifies a database record against the anchored checkpoint', async () => {
    const { ctx } = ledger();
    const c = new AuditAnchorContract();
    await c.AnchorBatch(ctx(), batch('batch-0001', [cp(K1, 5, 'a')]));
    assert.equal(JSON.parse(await c.VerifyCheckpoint(ctx(), K1, '5', hash('a'))).matches, true);
    assert.equal(JSON.parse(await c.VerifyCheckpoint(ctx(), K1, '5', hash('e'))).matches, false); // tampered
    assert.deepEqual(JSON.parse(await c.VerifyCheckpoint(ctx(), K1, '4', hash('a'))), { anchored: false, matches: false });
});

test('the contract has no way to change or delete anchors', () => {
    const methods = Object.getOwnPropertyNames(AuditAnchorContract.prototype).filter((m) => m !== 'constructor');
    assert.deepEqual(methods.sort(), ['AnchorBatch', 'GetBatch', 'GetCheckpoint', 'GetLatestCheckpoint', 'ListCheckpoints', 'VerifyCheckpoint']);
});

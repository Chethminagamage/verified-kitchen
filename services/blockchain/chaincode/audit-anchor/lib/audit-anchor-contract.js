'use strict';

/*
 * Audit anchoring chaincode of Verified Kitchen.
 *
 * Supabase keeps every kitchen's audit records in a SHA-256 hash chain: each
 * record's event_hash covers the previous record's hash. Anchoring the latest
 * (chain_seq, event_hash) of a kitchen - a "checkpoint" - therefore commits to
 * that record AND every record before it. Afterwards, editing, deleting or
 * re-ordering any of those records (even by rewriting all later hashes) no
 * longer matches the checkpoint kept here.
 *
 * Rules enforced by every endorsing peer (both organisations must endorse):
 *   - only the platform (VerifiedKitchenMSP) submits anchors;
 *   - a kitchen's checkpoints only move forward (append-only);
 *   - nothing is ever overwritten or deleted; there is no such function.
 * Only hashes are stored: no readings, images or personal data.
 */

const { Contract } = require('fabric-contract-api');

const SUBMITTER_MSP = 'VerifiedKitchenMSP';
const MAX_CHECKPOINTS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const BATCH_ID = /^[A-Za-z0-9_-]{8,64}$/;

const CHECKPOINT = 'checkpoint';
const HEAD = 'head';
const BATCH = 'batch';

/** Sequence numbers are zero-padded so keys sort in chain order. */
const seqKey = (seq) => String(seq).padStart(12, '0');

function txTime(ctx) {
    const ts = ctx.stub.getTxTimestamp();
    const seconds = typeof ts.seconds === 'object' && ts.seconds !== null ? ts.seconds.toNumber() : Number(ts.seconds);
    return new Date(seconds * 1000 + Math.floor(Number(ts.nanos || 0) / 1e6)).toISOString();
}

async function readJson(ctx, key) {
    const bytes = await ctx.stub.getState(key);
    return bytes && bytes.length ? JSON.parse(Buffer.from(bytes).toString('utf8')) : null;
}

function writeJson(ctx, key, value) {
    return ctx.stub.putState(key, Buffer.from(JSON.stringify(value)));
}

/** Validates one batch; throws with a clear message (the transaction is then rejected). */
function parseBatch(batchJson) {
    let batch;
    try {
        batch = JSON.parse(batchJson);
    } catch {
        throw new Error('The batch is not valid JSON.');
    }
    if (!batch || typeof batch.batchId !== 'string' || !BATCH_ID.test(batch.batchId)) {
        throw new Error('batchId must be 8-64 letters, digits, "-" or "_".');
    }
    const list = batch.checkpoints;
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_CHECKPOINTS) {
        throw new Error(`A batch holds 1 to ${MAX_CHECKPOINTS} checkpoints.`);
    }
    const seen = new Set();
    const checkpoints = list.map((c, i) => {
        const where = `Checkpoint ${i + 1}`;
        if (!c || typeof c.kitchenId !== 'string' || !UUID.test(c.kitchenId)) throw new Error(`${where}: kitchenId must be a UUID.`);
        if (!Number.isSafeInteger(c.seq) || c.seq < 1) throw new Error(`${where}: seq must be a positive whole number.`);
        if (typeof c.eventHash !== 'string' || !HASH.test(c.eventHash)) throw new Error(`${where}: eventHash must be 64 lowercase hex characters.`);
        if (!Number.isSafeInteger(c.recordCount) || c.recordCount < 1) throw new Error(`${where}: recordCount must be a positive whole number.`);
        if (seen.has(c.kitchenId)) throw new Error(`${where}: kitchen ${c.kitchenId} appears twice in the batch.`);
        seen.add(c.kitchenId);
        return { kitchenId: c.kitchenId, seq: c.seq, eventHash: c.eventHash, recordCount: c.recordCount };
    });
    return { batchId: batch.batchId, checkpoints };
}

class AuditAnchorContract extends Contract {
    constructor() {
        super('AuditAnchor');
    }

    /**
     * Anchors the latest chain position of one or more kitchens.
     * batchJson: {"batchId": "...", "checkpoints": [{"kitchenId", "seq", "eventHash", "recordCount"}]}
     */
    async AnchorBatch(ctx, batchJson) {
        const msp = ctx.clientIdentity.getMSPID();
        if (msp !== SUBMITTER_MSP) {
            throw new Error(`Only ${SUBMITTER_MSP} may anchor audit records (caller: ${msp}).`);
        }
        const { batchId, checkpoints } = parseBatch(batchJson);

        const batchKey = ctx.stub.createCompositeKey(BATCH, [batchId]);
        if (await readJson(ctx, batchKey)) throw new Error(`Batch ${batchId} was already anchored.`);

        const txId = ctx.stub.getTxID();
        const anchoredAt = txTime(ctx);

        for (const c of checkpoints) {
            const headKey = ctx.stub.createCompositeKey(HEAD, [c.kitchenId]);
            const head = await readJson(ctx, headKey);
            if (head && c.seq <= head.seq) {
                throw new Error(`Kitchen ${c.kitchenId}: checkpoint ${c.seq} is not after the anchored ${head.seq} (append-only).`);
            }
            const checkpoint = { ...c, batchId, txId, anchoredAt };
            await writeJson(ctx, ctx.stub.createCompositeKey(CHECKPOINT, [c.kitchenId, seqKey(c.seq)]), checkpoint);
            await writeJson(ctx, headKey, checkpoint);
        }

        const record = { batchId, txId, anchoredAt, submitter: msp, checkpoints: checkpoints.length };
        await writeJson(ctx, batchKey, record);
        ctx.stub.setEvent('AuditAnchored', Buffer.from(JSON.stringify({ batchId, txId, checkpoints: checkpoints.length })));
        return JSON.stringify(record);
    }

    /** The checkpoint of a kitchen at exactly this sequence number, or "" if none. */
    async GetCheckpoint(ctx, kitchenId, seq) {
        const key = ctx.stub.createCompositeKey(CHECKPOINT, [kitchenId, seqKey(Number(seq))]);
        const c = await readJson(ctx, key);
        return c ? JSON.stringify(c) : '';
    }

    /** The newest checkpoint of a kitchen, or "" if it has none. */
    async GetLatestCheckpoint(ctx, kitchenId) {
        const head = await readJson(ctx, ctx.stub.createCompositeKey(HEAD, [kitchenId]));
        return head ? JSON.stringify(head) : '';
    }

    /** All checkpoints of a kitchen, oldest first. */
    async ListCheckpoints(ctx, kitchenId) {
        const out = [];
        const iterator = await ctx.stub.getStateByPartialCompositeKey(CHECKPOINT, [kitchenId]);
        try {
            for (let r = await iterator.next(); !r.done; r = await iterator.next()) {
                out.push(JSON.parse(Buffer.from(r.value.value).toString('utf8')));
            }
        } finally {
            await iterator.close();
        }
        return JSON.stringify(out);
    }

    /** A batch's receipt, or "" if unknown. */
    async GetBatch(ctx, batchId) {
        const b = await readJson(ctx, ctx.stub.createCompositeKey(BATCH, [batchId]));
        return b ? JSON.stringify(b) : '';
    }

    /**
     * Does the database's record at (kitchenId, seq) match what was anchored?
     * {"anchored": false} when no checkpoint exists at that position.
     */
    async VerifyCheckpoint(ctx, kitchenId, seq, eventHash) {
        const raw = await this.GetCheckpoint(ctx, kitchenId, seq);
        if (!raw) return JSON.stringify({ anchored: false, matches: false });
        const c = JSON.parse(raw);
        return JSON.stringify({ anchored: true, matches: c.eventHash === eventHash, checkpoint: c });
    }
}

module.exports = { AuditAnchorContract, parseBatch, SUBMITTER_MSP };

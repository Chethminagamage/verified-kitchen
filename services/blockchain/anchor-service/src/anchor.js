/*
 * One anchoring run: finds kitchens with unanchored audit records, checks
 * their hash chain, anchors each kitchen's newest record (a checkpoint) on
 * the Fabric ledger and writes the receipt back to every covered record.
 *
 * Pure logic: the database and the ledger are passed in, so it is tested
 * with fakes (test/anchor.test.js).
 *
 *   db:     candidates(), chainStatus(kitchenId), hashAt(kitchenId, seq),
 *           markAnchored(kitchenId, uptoSeq, receipt), markFailed(kitchenId, uptoSeq)
 *   ledger: latestCheckpoint(kitchenId), anchorBatch(batch), blockOfTx(txId)
 */

import { randomBytes } from 'node:crypto';

/** The chaincode accepts at most this many checkpoints per transaction. */
export const MAX_CHECKPOINTS = 200;

export function newBatchId(now = new Date()) {
    return `b-${now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${randomBytes(4).toString('hex')}`;
}

function chunks(list, size) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
}

/**
 * @returns {Promise<{kitchens: number, anchored: number, reconciled: number, failed: number, records: number}>}
 */
export async function runOnce({ db, ledger, log = console, makeBatchId = newBatchId }) {
    const summary = { kitchens: 0, anchored: 0, reconciled: 0, failed: 0, records: 0 };
    const candidates = await db.candidates();
    summary.kitchens = candidates.length;
    const checkpoints = [];

    const fail = async (c, why) => {
        // The records stay in the database but are marked as not anchorable;
        // the inspector console shows them as failed.
        await db.markFailed(c.kitchenId, c.headSeq);
        summary.failed += 1;
        log.error(`[anchor] kitchen ${c.kitchenId}: NOT anchored - ${why}`);
    };

    for (const c of candidates) {
        const onLedger = await ledger.latestCheckpoint(c.kitchenId);

        // An earlier run anchored this position but could not write the receipt back.
        if (onLedger && onLedger.seq >= c.headSeq) {
            const dbHash = await db.hashAt(c.kitchenId, onLedger.seq);
            if (dbHash !== onLedger.eventHash) {
                await fail(c, `record ${onLedger.seq} does not match the hash anchored on the ledger`);
                continue;
            }
            const blockNumber = await ledger.blockOfTx(onLedger.txId);
            summary.records += await db.markAnchored(c.kitchenId, onLedger.seq, {
                txId: onLedger.txId,
                blockNumber,
                anchoredAt: onLedger.anchoredAt,
            });
            summary.reconciled += 1;
            continue;
        }

        // Never anchor a chain that no longer verifies, or one rewritten since its last anchor.
        const status = await db.chainStatus(c.kitchenId);
        if (!status.ok) {
            await fail(c, `the hash chain is broken at record ${status.firstBadSeq} (${status.reason})`);
            continue;
        }
        if (onLedger) {
            const dbHash = await db.hashAt(c.kitchenId, onLedger.seq);
            if (dbHash !== onLedger.eventHash) {
                await fail(c, `record ${onLedger.seq} was changed after it was anchored`);
                continue;
            }
        }
        checkpoints.push({ kitchenId: c.kitchenId, seq: c.headSeq, eventHash: c.headHash, recordCount: c.pendingCount });
    }

    for (const batch of chunks(checkpoints, MAX_CHECKPOINTS)) {
        const receipt = await ledger.anchorBatch({ batchId: makeBatchId(), checkpoints: batch });
        for (const cp of batch) {
            summary.records += await db.markAnchored(cp.kitchenId, cp.seq, receipt);
        }
        summary.anchored += batch.length;
        log.info(`[anchor] block ${receipt.blockNumber}: ${batch.length} kitchen(s) anchored (tx ${receipt.txId.slice(0, 12)}...)`);
    }
    return summary;
}

/*
 * The Supabase side: service-role functions from migration
 * 20261129000000_inspector_console.sql (the secret key never leaves this service).
 */

import { createClient } from '@supabase/supabase-js';

function check({ data, error }, what) {
    if (error) throw new Error(`${what}: ${error.message}`);
    return data;
}

export function openDb(cfg) {
    const sb = createClient(cfg.supabaseUrl, cfg.supabaseSecretKey, {
        auth: { persistSession: false, autoRefreshToken: false },
    });

    return {
        async candidates() {
            const rows = check(await sb.rpc('audit_anchor_candidates', { p_limit: 200 }), 'audit_anchor_candidates');
            return rows.map((r) => ({
                kitchenId: r.kitchen_id,
                headSeq: Number(r.head_seq),
                headHash: r.head_hash,
                pendingCount: Number(r.pending_count),
            }));
        },

        async chainStatus(kitchenId) {
            const rows = check(await sb.rpc('audit_chain_status', { p_kitchen: kitchenId }), 'audit_chain_status');
            const r = rows[0];
            return { records: Number(r.records), ok: r.ok, firstBadSeq: r.first_bad_seq, reason: r.reason };
        },

        async hashAt(kitchenId, seq) {
            const row = check(
                await sb.from('audit_records').select('event_hash').eq('kitchen_id', kitchenId).eq('chain_seq', seq).maybeSingle(),
                'read audit record',
            );
            return row?.event_hash ?? null;
        },

        async markAnchored(kitchenId, uptoSeq, receipt) {
            return check(
                await sb.rpc('audit_mark_anchored', {
                    p_kitchen: kitchenId,
                    p_upto_seq: uptoSeq,
                    p_tx_id: receipt.txId,
                    p_block: receipt.blockNumber,
                    p_anchored_at: receipt.anchoredAt,
                }),
                'audit_mark_anchored',
            );
        },

        async markFailed(kitchenId, uptoSeq) {
            return check(await sb.rpc('audit_mark_failed', { p_kitchen: kitchenId, p_upto_seq: uptoSeq }), 'audit_mark_failed');
        },
    };
}

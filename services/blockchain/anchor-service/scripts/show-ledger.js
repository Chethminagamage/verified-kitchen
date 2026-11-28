/*
 * Prints the audit ledger block by block, read from the Health Authority's
 * peer: each block's hash, the hash of the block before it (the "chain"),
 * and what each transaction did and who endorsed it.
 *
 *   npm run show-ledger            (all blocks)
 *   npm run show-ledger -- 6       (from block 6)
 */
import { createHash, createPrivateKey } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { common, msp, peer } from '@hyperledger/fabric-protos';

const here = path.dirname(fileURLToPath(import.meta.url));
const org = path.resolve(here, '../../network/organizations/peerOrganizations/health.vk');
const user = path.join(org, 'users', 'User1@health.vk', 'msp');
const first = async (dir) => readFile(path.join(dir, (await readdir(dir)).filter((f) => !f.startsWith('.'))[0]));

const VALIDATION = { 0: 'VALID', 10: 'REJECTED (endorsement policy not met)', 11: 'REJECTED (MVCC conflict)' };
const hex = (b) => Buffer.from(b).toString('hex');
const short = (b) => `${hex(b).slice(0, 16)}…`;

/** Block hash = SHA-256 of the DER encoding of (number, previous hash, data hash), as Fabric computes it. */
function blockHash(header) {
    const der = (tag, body) => Buffer.concat([Buffer.from([tag, body.length]), body]);
    let n = BigInt(header.getNumber());
    const bytes = [];
    do { bytes.unshift(Number(n & 0xffn)); n >>= 8n; } while (n > 0n);
    if (bytes[0] & 0x80) bytes.unshift(0);
    const body = Buffer.concat([
        der(0x02, Buffer.from(bytes)),
        der(0x04, Buffer.from(header.getPreviousHash_asU8())),
        der(0x04, Buffer.from(header.getDataHash_asU8())),
    ]);
    return createHash('sha256').update(der(0x30, body)).digest();
}

function describe(envelopeBytes) {
    const payload = common.Payload.deserializeBinary(common.Envelope.deserializeBinary(envelopeBytes).getPayload_asU8());
    const ch = common.ChannelHeader.deserializeBinary(payload.getHeader().getChannelHeader_asU8());
    const when = new Date(ch.getTimestamp().getSeconds() * 1000).toISOString().replace('T', ' ').slice(0, 19);
    if (ch.getType() === common.HeaderType.CONFIG) return { when, what: 'Channel configuration (members, rules)', by: [] };

    const action = peer.Transaction.deserializeBinary(payload.getData_asU8()).getActionsList()[0];
    const cap = peer.ChaincodeActionPayload.deserializeBinary(action.getPayload_asU8());
    const spec = peer.ChaincodeInvocationSpec.deserializeBinary(
        peer.ChaincodeProposalPayload.deserializeBinary(cap.getChaincodeProposalPayload_asU8()).getInput_asU8(),
    ).getChaincodeSpec();
    const args = spec.getInput().getArgsList_asU8().map((a) => Buffer.from(a).toString('utf8'));
    const by = cap.getAction().getEndorsementsList().map((e) => msp.SerializedIdentity.deserializeBinary(e.getEndorser_asU8()).getMspid());
    const contract = spec.getChaincodeId().getName();

    let what = `${contract}.${args[0]}`;
    if (contract === '_lifecycle') what = `Install rules: ${args[0]} (chaincode lifecycle)`;
    if (args[0] === 'AnchorBatch') {
        const batch = JSON.parse(args[1]);
        what = `AnchorBatch ${batch.batchId}\n${batch.checkpoints
            .map((c) => `        kitchen ${c.kitchenId.slice(0, 8)}…  record #${c.seq} (${c.recordCount} records)  fingerprint ${c.eventHash.slice(0, 16)}…`)
            .join('\n')}`;
    }
    return { when, what, by, txId: ch.getTxId() };
}

const client = new grpc.Client('localhost:9051', grpc.credentials.createSsl(await readFile(path.join(org, 'tlsca', 'tlsca.health.vk-cert.pem'))));
const gateway = connect({
    client,
    identity: { mspId: 'HealthAuthorityMSP', credentials: await first(path.join(user, 'signcerts')) },
    signer: signers.newPrivateKeySigner(createPrivateKey(await first(path.join(user, 'keystore')))),
    hash: hash.sha256,
});
try {
    const qscc = gateway.getNetwork('audit-anchors').getContract('qscc');
    const info = common.BlockchainInfo.deserializeBinary(await qscc.evaluateTransaction('GetChainInfo', 'audit-anchors'));
    const height = Number(info.getHeight());
    const from = Math.max(0, Number(process.argv[2] ?? 0));
    console.log(`Audit ledger "audit-anchors" on the Health Authority's peer: ${height} blocks\n`);

    let previous = null;
    for (let n = from; n < height; n++) {
        const block = common.Block.deserializeBinary(await qscc.evaluateTransaction('GetBlockByNumber', 'audit-anchors', String(n)));
        const header = block.getHeader();
        const own = blockHash(header);
        const prevHash = header.getPreviousHash_asU8();
        const linked = previous === null ? '' : Buffer.compare(previous, Buffer.from(prevHash)) === 0 ? '  ✔ matches block ' + (n - 1) : '  ✘ BROKEN LINK';
        const flags = block.getMetadata().getMetadataList_asU8()[common.BlockMetadataIndex.TRANSACTIONS_FILTER] ?? new Uint8Array();

        console.log(`┌─ Block ${n}`);
        console.log(`│  block hash     ${short(own)}`);
        console.log(`│  previous hash  ${n === 0 ? '(none: first block)' : short(prevHash)}${linked}`);
        block.getData().getDataList_asU8().forEach((env, i) => {
            const t = describe(env);
            console.log(`│  transaction    ${t.when} UTC  ${VALIDATION[flags[i]] ?? `code ${flags[i]}`}`);
            console.log(`│    ${t.what.replace(/\n/g, '\n│')}`);
            if (t.by.length) console.log(`│    endorsed by  ${t.by.join(' + ')}`);
        });
        console.log('└─\n');
        previous = own;
    }
} finally {
    gateway.close();
    client.close();
}

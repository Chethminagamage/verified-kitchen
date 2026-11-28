/*
 * The Fabric ledger as the anchoring service uses it, through the Fabric
 * Gateway of the platform's peer. The gateway collects the endorsements the
 * policy requires (platform AND Health Authority) before ordering.
 */

import { createPrivateKey } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { common } from '@hyperledger/fabric-protos';

const utf8 = new TextDecoder();

async function firstFile(dir) {
    const files = (await readdir(dir)).filter((f) => !f.startsWith('.'));
    if (files.length === 0) throw new Error(`no file in ${dir}`);
    return readFile(path.join(dir, files[0]));
}

export async function openLedger(cfg) {
    const client = new grpc.Client(cfg.endpoint, grpc.credentials.createSsl(await readFile(cfg.tlsCertPath)));
    const gateway = connect({
        client,
        identity: { mspId: cfg.mspId, credentials: await firstFile(cfg.certDir) },
        signer: signers.newPrivateKeySigner(createPrivateKey(await firstFile(cfg.keyDir))),
        hash: hash.sha256,
        evaluateOptions: () => ({ deadline: Date.now() + 5_000 }),
        endorseOptions: () => ({ deadline: Date.now() + 15_000 }),
        submitOptions: () => ({ deadline: Date.now() + 5_000 }),
        commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
    });
    const network = gateway.getNetwork(cfg.channel);
    const contract = network.getContract(cfg.chaincode);
    const qscc = network.getContract('qscc');

    return {
        async latestCheckpoint(kitchenId) {
            const text = utf8.decode(await contract.evaluateTransaction('GetLatestCheckpoint', kitchenId));
            return text ? JSON.parse(text) : null;
        },

        async anchorBatch(batch) {
            const commit = await contract.submitAsync('AnchorBatch', { arguments: [JSON.stringify(batch)] });
            const receipt = JSON.parse(utf8.decode(commit.getResult()));
            const status = await commit.getStatus();
            if (!status.successful) {
                throw new Error(`anchor transaction ${status.transactionId} was rejected (validation code ${status.code})`);
            }
            return { txId: receipt.txId, anchoredAt: receipt.anchoredAt, blockNumber: Number(status.blockNumber) };
        },

        async blockOfTx(txId) {
            const bytes = await qscc.evaluateTransaction('GetBlockByTxID', cfg.channel, txId);
            return Number(common.Block.deserializeBinary(bytes).getHeader().getNumber());
        },

        close() {
            gateway.close();
            client.close();
        },
    };
}

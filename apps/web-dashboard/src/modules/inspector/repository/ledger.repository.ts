import "server-only";

import { createPrivateKey } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import * as grpc from "@grpc/grpc-js";
import { connect, hash, signers } from "@hyperledger/fabric-gateway";

import type { LedgerCheckpoint, LedgerRead } from "../model/inspector.model";

/*
 * Reads the audit ledger through the HEALTH AUTHORITY's own peer, as the
 * Health Authority, so the inspector compares the database with a copy the
 * platform cannot change on its own.
 *
 *   FABRIC_HEALTH_PEER_ENDPOINT  default localhost:9051
 *   FABRIC_HEALTH_ORG_DIR        default ../../services/blockchain/network/organizations/peerOrganizations/health.vk
 */
function settings() {
  const orgDir =
    process.env.FABRIC_HEALTH_ORG_DIR ??
    // The certificate paths are read at run time only; nothing here belongs in the build trace.
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "../../services/blockchain/network/organizations/peerOrganizations/health.vk");
  const user = path.join(orgDir, "users", "User1@health.vk", "msp");
  return {
    endpoint: process.env.FABRIC_HEALTH_PEER_ENDPOINT ?? "localhost:9051",
    tlsCert: path.join(orgDir, "tlsca", "tlsca.health.vk-cert.pem"),
    certDir: path.join(user, "signcerts"),
    keyDir: path.join(user, "keystore"),
    channel: process.env.FABRIC_CHANNEL ?? "audit-anchors",
    chaincode: process.env.FABRIC_CHAINCODE ?? "audit-anchor",
  };
}

async function firstFile(dir: string): Promise<Buffer> {
  const files = (await readdir(/* turbopackIgnore: true */ dir)).filter((f) => !f.startsWith("."));
  if (files.length === 0) throw new Error(`no file in ${dir}`);
  return readFile(/* turbopackIgnore: true */ path.join(dir, files[0]));
}

export class LedgerRepository {
  /** All checkpoints of a kitchen, or why the ledger could not be read. */
  async checkpoints(kitchenId: string): Promise<LedgerRead> {
    const cfg = settings();
    let client: grpc.Client | undefined;
    let gateway: ReturnType<typeof connect> | undefined;
    try {
      client = new grpc.Client(cfg.endpoint, grpc.credentials.createSsl(await readFile(/* turbopackIgnore: true */ cfg.tlsCert)));
      gateway = connect({
        client,
        identity: { mspId: "HealthAuthorityMSP", credentials: await firstFile(cfg.certDir) },
        signer: signers.newPrivateKeySigner(createPrivateKey(await firstFile(cfg.keyDir))),
        hash: hash.sha256,
        evaluateOptions: () => ({ deadline: Date.now() + 4_000 }),
      });
      const contract = gateway.getNetwork(cfg.channel).getContract(cfg.chaincode);
      const text = new TextDecoder().decode(await contract.evaluateTransaction("ListCheckpoints", kitchenId));
      return { available: true, checkpoints: JSON.parse(text || "[]") as LedgerCheckpoint[] };
    } catch (error) {
      console.warn("[inspector] ledger read failed:", error instanceof Error ? error.message : error);
      return { available: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      gateway?.close();
      client?.close();
    }
  }
}

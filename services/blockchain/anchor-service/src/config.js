import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serviceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Settings from the environment (and ./.env, which is never committed). */
export function loadConfig(env = process.env) {
    const envFile = path.join(serviceDir, '.env');
    if (env === process.env && existsSync(envFile)) process.loadEnvFile(envFile);

    const required = (name) => {
        const value = env[name];
        if (!value) throw new Error(`${name} is not set (see .env.example)`);
        return value;
    };
    const orgDir = env.FABRIC_ORG_DIR ?? path.resolve(serviceDir, '../network/organizations/peerOrganizations/platform.vk');
    const user = path.join(orgDir, 'users', 'User1@platform.vk', 'msp');
    const interval = Number(env.ANCHOR_INTERVAL_SECONDS ?? 120);

    return {
        supabaseUrl: required('SUPABASE_URL'),
        supabaseSecretKey: required('SUPABASE_SECRET_KEY'),
        intervalSeconds: Number.isFinite(interval) && interval >= 10 ? interval : 120,
        fabric: {
            endpoint: env.FABRIC_PEER_ENDPOINT ?? 'localhost:7051',
            mspId: 'VerifiedKitchenMSP',
            tlsCertPath: path.join(orgDir, 'tlsca', 'tlsca.platform.vk-cert.pem'),
            certDir: path.join(user, 'signcerts'),
            keyDir: path.join(user, 'keystore'),
            channel: env.FABRIC_CHANNEL ?? 'audit-anchors',
            chaincode: env.FABRIC_CHAINCODE ?? 'audit-anchor',
        },
    };
}

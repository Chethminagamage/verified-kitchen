# Audit ledger (Hyperledger Fabric)

Makes the audit trail **tamper-evident beyond the database**: fingerprints of the
Supabase audit hash chain are anchored on a permissioned Fabric network that the
Health Authority holds a copy of and must endorse. No readings, images or personal
data are stored on the ledger, only SHA-256 hashes.

## What is protected

| Audit record | Written when | By |
|---|---|---|
| `violation_created`, `violation_status_changed` | a violation is raised or its status changes | database trigger |
| `phi_inspection_recorded` | a Public Health Inspector records an inspection | `inspector_record_inspection` |
| `grade_changed` | the published grade or rating status changes | trigger on `rating_changes` |
| `daily_score_closed` | a kitchen-local day is over (after 01:00 next day) | `audit_close_score_days`, hourly via pg_cron |
| `daily_score_revised` | monitoring data for a closed day arrives late; keeps the previous figures | same job |

Verification also recomputes every closed day from the score tables and compares the
grade history and the published grade with these records, so a changed score or grade
is reported even though the score tables themselves are ordinary tables. Sample (demo)
kitchens are left out. Raw sensor readings and detections are not anchored one by one
(thousands a day); the scores computed from them are.

## How it works

- Supabase `audit_records` form one SHA-256 hash chain per kitchen (each record covers the previous one).
- The anchoring service (`anchor-service/`) periodically anchors each kitchen's newest
  position - a **checkpoint** `(kitchen_id, chain_seq, event_hash)`. Because of the
  chain, a checkpoint commits to that record **and everything before it**.
- Editing, deleting or re-ordering an anchored record - even rewriting every later
  hash - no longer matches the checkpoint on the ledger, so verification fails.

| Organisation | MSP | Role |
|---|---|---|
| Verified Kitchen (platform) | `VerifiedKitchenMSP` | runs a peer; the only organisation allowed to submit anchors |
| Health Authority (MOH / PHI) | `HealthAuthorityMSP` | runs its own peer and copy of the ledger; **must endorse every anchor** |
| Orderer | `OrdererMSP` | orders transactions into blocks (single Raft node in the prototype) |

Endorsement policy: `AND('VerifiedKitchenMSP.peer','HealthAuthorityMSP.peer')`.
The chaincode (`chaincode/audit-anchor`) is append-only and has no update or delete
function.

## Running it

**Everything with one command** (Colima, the ledger and the anchoring service; leave the window open):

```bash
./services/blockchain/start.sh
./services/blockchain/stop.sh      # when finished: stops it all and frees the memory
```

Step by step instead:

Needs [Colima](https://github.com/abiosoft/colima) (free) with Docker; the Fabric tools
are downloaded into `.fabric/` (not committed).

```bash
colima start --cpu 2 --memory 2      # Docker for the ledger (about 140 MB in use)
cd services/blockchain/network
./network.sh up        # first time: creates identities, channel and chaincode
./network.sh status    # containers, block height on both peers, chaincode approvals
./network.sh smoke     # anchors a test checkpoint; overwrite and single-org anchors are refused
./network.sh stop      # stop, keeping the ledger
colima stop            # give the memory back to the Mac
```

`./network.sh reset` deletes the ledger, keys and certificates (asks first).
Keys and certificates live in `network/organizations/` and are never committed.

Chaincode tests: `cd chaincode/audit-anchor && npm test`.

## Anchoring service (`anchor-service/`)

Every `ANCHOR_INTERVAL_SECONDS` (default 120) it:

1. asks Supabase for kitchens with `pending` audit records (`audit_anchor_candidates`);
2. refuses a kitchen whose chain no longer verifies, or whose last anchored record was
   rewritten, and marks those records `failed`;
3. anchors each remaining kitchen's newest record in one Fabric transaction (both
   organisations endorse);
4. writes the receipt (`fabric_tx_id`, `fabric_block`, `anchored_at`, status `verified`)
   to every record the checkpoint covers.

If the ledger or Supabase is down, records stay `pending` and the next run anchors them;
if a run anchored but could not write back, the next run recovers the receipt from the ledger.

```bash
cd services/blockchain/anchor-service
cp .env.example .env     # SUPABASE_URL and SUPABASE_SECRET_KEY (same as the edge service)
npm install
npm start                # or: npm run once
npm test                 # logic tests (no network)
npm run ledger-check     # against the running ledger, with an in-memory database
```

Measured on the Mac: a batch is endorsed by both organisations and committed in about
**2.2 s** (the orderer cuts a block within 2 s).

## Inspector console

Public Health Inspectors sign in at `/inspector/login` on the web dashboard. For each
kitchen assigned to them they see the daily hygiene timeline, violations with the
kitchen's response, and inspections; they record inspections (immutable, and written
into the audit chain so they are anchored too). **Verify on the blockchain** recomputes
the chain in the database and compares every checkpoint with the **Health Authority's**
peer (`localhost:9051`, identity `User1@health.vk`). Each visit, verification and
inspection is logged and shown to the kitchen's operator on the Audit Trail page.

## Limits (prototype)

- Both organisations run on one machine; in a deployment the MOH runs its own peer.
- The ledger proves records were not changed after anchoring, not that a reading was correct.
- Records created since the last anchor are not yet covered.
- A day's figures are recorded once the day is over, so today's score is not protected until tomorrow.

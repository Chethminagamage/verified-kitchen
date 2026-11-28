#!/usr/bin/env bash
#
# Verified Kitchen audit ledger (Hyperledger Fabric 3.1) - start, stop, inspect.
#
#   ./network.sh up       create (first time) or start the network and the chaincode
#   ./network.sh stop     stop the containers, keeping the ledger
#   ./network.sh status   containers, channel membership and chaincode
#   ./network.sh smoke    anchor a test checkpoint and read it back from both peers
#   ./network.sh reset    DELETE the ledger, keys and certificates (asks first)
#
# Needs Colima/Docker running (`colima start`). Everything is idempotent:
# running `up` again only does what is missing.

set -euo pipefail

cd "$(dirname "$0")"
NET_DIR=$(pwd)
FABRIC_HOME=$(cd ../.fabric && pwd)
export PATH="$FABRIC_HOME/bin:$PATH"
export FABRIC_LOGGING_SPEC=WARN # the CLI tools are very chatty at INFO

CHANNEL=audit-anchors
CC_NAME=audit-anchor
CC_VERSION=1.0
CC_SEQUENCE=1
CC_LABEL="${CC_NAME}_${CC_VERSION}"
CC_POLICY="AND('VerifiedKitchenMSP.peer','HealthAuthorityMSP.peer')"
COMPOSE=(docker compose -f compose.yaml)
CC_ENV=.chaincode.env

ORGS="$NET_DIR/organizations"
ORDERER_CA="$ORGS/ordererOrganizations/orderer.vk/tlsca/tlsca.orderer.vk-cert.pem"
ORDERER_ADMIN_TLS="$ORGS/ordererOrganizations/orderer.vk/users/Admin@orderer.vk/tls"
PLATFORM_TLS_CA="$ORGS/peerOrganizations/platform.vk/tlsca/tlsca.platform.vk-cert.pem"
HEALTH_TLS_CA="$ORGS/peerOrganizations/health.vk/tlsca/tlsca.health.vk-cert.pem"

say() { printf '\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\033[31mError: %s\033[0m\n' "$*" >&2; exit 1; }

# Act as an organisation's administrator against its own peer.
as_org() {
  export FABRIC_CFG_PATH="$FABRIC_HOME/config"
  export CORE_PEER_TLS_ENABLED=true
  case "$1" in
    platform)
      export CORE_PEER_LOCALMSPID=VerifiedKitchenMSP
      export CORE_PEER_TLS_ROOTCERT_FILE="$PLATFORM_TLS_CA"
      export CORE_PEER_MSPCONFIGPATH="$ORGS/peerOrganizations/platform.vk/users/Admin@platform.vk/msp"
      export CORE_PEER_ADDRESS=localhost:7051
      ;;
    health)
      export CORE_PEER_LOCALMSPID=HealthAuthorityMSP
      export CORE_PEER_TLS_ROOTCERT_FILE="$HEALTH_TLS_CA"
      export CORE_PEER_MSPCONFIGPATH="$ORGS/peerOrganizations/health.vk/users/Admin@health.vk/msp"
      export CORE_PEER_ADDRESS=localhost:9051
      ;;
    *) fail "unknown organisation $1" ;;
  esac
}

orderer_flags=(-o localhost:7050 --tls --cafile "$ORDERER_CA")
both_peers=(--peerAddresses localhost:7051 --tlsRootCertFiles "$PLATFORM_TLS_CA"
            --peerAddresses localhost:9051 --tlsRootCertFiles "$HEALTH_TLS_CA")

require_docker() {
  docker info >/dev/null 2>&1 || fail "Docker is not running. Start it with: colima start"
}

wait_healthy() { # name url
  for _ in $(seq 1 60); do
    if curl -fsS "$2" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  fail "$1 did not become healthy (docker logs $1)"
}

generate_identities() {
  if [ -d "$ORGS" ]; then return; fi
  say "Generating keys and certificates for the three organisations"
  cryptogen generate --config=crypto-config.yaml --output=organizations >/dev/null
}

generate_channel_block() {
  if [ -f channel-artifacts/$CHANNEL.block ]; then return; fi
  say "Creating the genesis block of channel '$CHANNEL'"
  mkdir -p channel-artifacts
  FABRIC_CFG_PATH="$NET_DIR" configtxgen -profile AuditAnchorChannel -channelID $CHANNEL \
    -outputBlock channel-artifacts/$CHANNEL.block 2>&1 | grep -v "^$" | tail -1
}

start_nodes() {
  say "Starting the orderer and both peers"
  "${COMPOSE[@]}" up -d orderer.orderer.vk peer0.platform.vk peer0.health.vk 2>&1 | grep -v "^$" | tail -3
  wait_healthy orderer.orderer.vk http://127.0.0.1:9443/healthz
  wait_healthy peer0.platform.vk http://127.0.0.1:9444/healthz
  wait_healthy peer0.health.vk http://127.0.0.1:9445/healthz
}

join_channel() {
  if osnadmin channel list -o localhost:7053 --ca-file "$ORDERER_CA" \
      --client-cert "$ORDERER_ADMIN_TLS/client.crt" --client-key "$ORDERER_ADMIN_TLS/client.key" 2>/dev/null \
      | grep -q "\"name\": \"$CHANNEL\""; then
    :
  else
    say "Orderer joins '$CHANNEL'"
    osnadmin channel join --channelID $CHANNEL --config-block channel-artifacts/$CHANNEL.block \
      -o localhost:7053 --ca-file "$ORDERER_CA" \
      --client-cert "$ORDERER_ADMIN_TLS/client.crt" --client-key "$ORDERER_ADMIN_TLS/client.key" >/dev/null
  fi
  for org in platform health; do
    as_org $org
    if peer channel list 2>/dev/null | grep -qx "$CHANNEL"; then continue; fi
    say "Peer of $org joins '$CHANNEL'"
    for _ in 1 2 3 4 5; do
      if peer channel join -b channel-artifacts/$CHANNEL.block >/dev/null 2>&1; then break; fi
      sleep 2
    done
    peer channel list 2>/dev/null | grep -qx "$CHANNEL" || fail "peer of $org could not join $CHANNEL"
  done
}

# Each organisation installs its own package: it points the peer at that
# organisation's own chaincode container.
package_and_install() { # org
  local org=$1 pkg="channel-artifacts/$CC_NAME-$1.tgz" tmp
  if [ ! -f "$pkg" ]; then
    tmp=$(mktemp -d)
    printf '{"address":"anchor-cc.%s.vk:9999","dial_timeout":"10s","tls_required":false}\n' "$org" > "$tmp/connection.json"
    printf '{"type":"ccaas","label":"%s"}\n' "$CC_LABEL" > "$tmp/metadata.json"
    # COPYFILE_DISABLE: no macOS "._" metadata files inside the package.
    COPYFILE_DISABLE=1 tar -C "$tmp" -czf "$tmp/code.tar.gz" connection.json
    COPYFILE_DISABLE=1 tar -C "$tmp" -czf "$pkg" metadata.json code.tar.gz
    rm -rf "$tmp"
  fi
  as_org "$org"
  local id
  id=$(peer lifecycle chaincode calculatepackageid "$pkg" 2>/dev/null)
  if ! peer lifecycle chaincode queryinstalled 2>/dev/null | grep -q "$id"; then
    say "Installing the anchoring chaincode on the $org peer"
    peer lifecycle chaincode install "$pkg" >/dev/null 2>&1
  fi
  echo "$id"
}

deploy_chaincode() {
  local platform_id health_id
  platform_id=$(package_and_install platform | tail -1)
  health_id=$(package_and_install health | tail -1)
  printf 'PLATFORM_CC_ID=%s\nHEALTH_CC_ID=%s\n' "$platform_id" "$health_id" > "$CC_ENV"

  say "Starting each organisation's chaincode service"
  "${COMPOSE[@]}" --env-file "$CC_ENV" --profile chaincode up -d --build anchor-cc.platform.vk anchor-cc.health.vk 2>&1 \
    | grep -E "Started|Running|Created|Built|rror" | tail -4

  as_org platform
  if peer lifecycle chaincode querycommitted -C $CHANNEL -n $CC_NAME >/dev/null 2>&1; then return; fi
  for org in platform health; do
    as_org $org
    local id; id=$([ $org = platform ] && echo "$platform_id" || echo "$health_id")
    say "The $org organisation approves '$CC_NAME' (both must endorse every anchor)"
    peer lifecycle chaincode approveformyorg "${orderer_flags[@]}" -C $CHANNEL -n $CC_NAME \
      -v $CC_VERSION --sequence $CC_SEQUENCE --package-id "$id" --signature-policy "$CC_POLICY" 2>&1 | tail -1 | grep -v "^$" || true
  done
  say "Committing the chaincode definition to '$CHANNEL'"
  as_org platform
  peer lifecycle chaincode commit "${orderer_flags[@]}" -C $CHANNEL -n $CC_NAME -v $CC_VERSION \
    --sequence $CC_SEQUENCE --signature-policy "$CC_POLICY" "${both_peers[@]}" 2>&1 | tail -1 | grep -v "^$" || true
  peer lifecycle chaincode querycommitted -C $CHANNEL -n $CC_NAME >/dev/null || fail "chaincode was not committed"
}

cmd_up() {
  require_docker
  generate_identities
  generate_channel_block
  start_nodes
  join_channel
  deploy_chaincode
  say "Audit ledger is running"
  cmd_status
}

cmd_stop() {
  require_docker
  "${COMPOSE[@]}" --profile chaincode stop 2>&1 | tail -1
  say "Stopped (the ledger is kept; ./network.sh up starts it again)"
}

cmd_status() {
  require_docker
  docker ps --filter network=vk-ledger --format 'table {{.Names}}\t{{.Status}}'
  if [ -d "$ORGS" ] && curl -fsS http://127.0.0.1:9444/healthz >/dev/null 2>&1; then
    as_org platform
    echo
    peer channel getinfo -c $CHANNEL 2>/dev/null | sed 's/^Blockchain info: /platform peer: /' || true
    as_org health
    peer channel getinfo -c $CHANNEL 2>/dev/null | sed 's/^Blockchain info: /health peer:   /' || true
    as_org platform
    peer lifecycle chaincode querycommitted -C $CHANNEL -n $CC_NAME 2>/dev/null | tail -1 || true
  fi
}

cmd_smoke() {
  require_docker
  local kitchen=00000000-0000-4000-8000-$(date +%s | tail -c 13 | xargs printf '%012d')
  local batch="smoke-$(date +%s)"
  local hash; hash=$(printf 'smoke %s' "$batch" | shasum -a 256 | cut -d' ' -f1)
  as_org platform
  say "Platform anchors a test checkpoint (endorsed by BOTH organisations)"
  peer chaincode invoke "${orderer_flags[@]}" -C $CHANNEL -n $CC_NAME "${both_peers[@]}" --waitForEvent \
    -c "{\"function\":\"AnchorBatch\",\"Args\":[\"{\\\"batchId\\\":\\\"$batch\\\",\\\"checkpoints\\\":[{\\\"kitchenId\\\":\\\"$kitchen\\\",\\\"seq\\\":1,\\\"eventHash\\\":\\\"$hash\\\",\\\"recordCount\\\":1}]}\"]}" 2>&1 | tail -1
  say "Health Authority reads it from its own peer"
  as_org health
  peer chaincode query -C $CHANNEL -n $CC_NAME -c "{\"function\":\"VerifyCheckpoint\",\"Args\":[\"$kitchen\",\"1\",\"$hash\"]}"
  say "Platform tries to overwrite it (must be refused)"
  as_org platform
  if peer chaincode invoke "${orderer_flags[@]}" -C $CHANNEL -n $CC_NAME "${both_peers[@]}" --waitForEvent \
      -c "{\"function\":\"AnchorBatch\",\"Args\":[\"{\\\"batchId\\\":\\\"$batch-x\\\",\\\"checkpoints\\\":[{\\\"kitchenId\\\":\\\"$kitchen\\\",\\\"seq\\\":1,\\\"eventHash\\\":\\\"$(printf 'f%.0s' $(seq 1 64))\\\",\\\"recordCount\\\":1}]}\"]}" >/tmp/vk-smoke.$$ 2>&1; then
    rm -f /tmp/vk-smoke.$$; fail "an existing checkpoint was overwritten"
  fi
  grep -o "append-only[^\"]*" /tmp/vk-smoke.$$ | head -1; rm -f /tmp/vk-smoke.$$
  say "Platform alone (without the Health Authority) tries to anchor (must be refused)"
  if peer chaincode invoke "${orderer_flags[@]}" -C $CHANNEL -n $CC_NAME \
      --peerAddresses localhost:7051 --tlsRootCertFiles "$PLATFORM_TLS_CA" --waitForEvent \
      -c "{\"function\":\"AnchorBatch\",\"Args\":[\"{\\\"batchId\\\":\\\"$batch-y\\\",\\\"checkpoints\\\":[{\\\"kitchenId\\\":\\\"$kitchen\\\",\\\"seq\\\":2,\\\"eventHash\\\":\\\"$hash\\\",\\\"recordCount\\\":1}]}\"]}" >/tmp/vk-smoke.$$ 2>&1; then
    rm -f /tmp/vk-smoke.$$; fail "a single-organisation anchor was accepted"
  fi
  grep -o "ENDORSEMENT_POLICY_FAILURE" /tmp/vk-smoke.$$ | head -1; rm -f /tmp/vk-smoke.$$
  as_org health
  peer chaincode query -C $CHANNEL -n $CC_NAME -c "{\"function\":\"GetLatestCheckpoint\",\"Args\":[\"$kitchen\"]}"
}

cmd_reset() {
  require_docker
  if [ "${1:-}" != "--yes" ]; then
    read -r -p "This deletes the audit ledger, keys and certificates. Type 'delete' to continue: " answer
    [ "$answer" = "delete" ] || fail "cancelled"
  fi
  "${COMPOSE[@]}" --profile chaincode down -v --remove-orphans 2>&1 | tail -1
  rm -rf organizations channel-artifacts "$CC_ENV"
  say "Ledger removed"
}

case "${1:-}" in
  up) cmd_up ;;
  stop) cmd_stop ;;
  status) cmd_status ;;
  smoke) cmd_smoke ;;
  reset) shift; cmd_reset "${1:-}" ;;
  *) sed -n '3,12p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

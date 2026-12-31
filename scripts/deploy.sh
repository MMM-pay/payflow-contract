#!/usr/bin/env bash
# Deploy the Payflow contract suite in dependency order.
#
#   ./scripts/deploy.sh [--dry-run] [--confirm-mainnet] [network] [source-identity]
#
# Dependency order is not optional: the subscription contract is constructed
# with the addresses of the registry and the vault, and the vault must be told
# which subscription contract may debit it.
#
# Writes the resulting deployment details to deployments/<network>.env and
# deployments/<network>.json.
set -euo pipefail

NETWORK="testnet"
SOURCE="payflow-deployer"
DRY_RUN=false
CONFIRM_MAINNET=false
POSITIONAL=()

while (($#)); do
  case "$1" in
    --dry-run)
      DRY_RUN=true
      ;;
    --confirm-mainnet)
      CONFIRM_MAINNET=true
      ;;
    --help|-h)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    -* )
      echo "Unknown option: $1" >&2
      exit 2
      ;;
    *)
      POSITIONAL+=("$1")
      ;;
  esac
  shift
done

if ((${#POSITIONAL[@]} > 2)); then
  echo "Usage: $0 [--dry-run] [--confirm-mainnet] [network] [source-identity]" >&2
  exit 2
fi

NETWORK="${POSITIONAL[0]:-testnet}"
SOURCE="${POSITIONAL[1]:-payflow-deployer}"
FEE_BPS="${FEE_BPS:-100}"
# Largest share of a subscriber's balance that may be reserved (#348), in
# basis points. 9000 keeps 10% free and withdrawable.
RESERVE_CAP_BPS="${RESERVE_CAP_BPS:-9000}"
# Ledgers after each deposit during which the full balance can be withdrawn,
# reserves included (#430). 17280 is about 24 hours; 0 turns it off.
COOLDOWN_LEDGERS="${COOLDOWN_LEDGERS:-17280}"
# Optional social recovery (#506): a JSON array of recovery addresses, the
# M-of-N threshold, and the delay in seconds before a recovery completes.
# The default empty array disables recovery.
RECOVERY_ADDRESSES="${RECOVERY_ADDRESSES:-[]}"
RECOVERY_THRESHOLD="${RECOVERY_THRESHOLD:-0}"
RECOVERY_DELAY_SECS="${RECOVERY_DELAY_SECS:-0}"
# Fewest ledgers between scheduling a protocol fee change and it taking effect
# (#426). 51840 is about 72 hours. Cannot be changed after deployment.
MIN_FEE_DELAY="${MIN_FEE_DELAY:-51840}"
if [[ "$NETWORK" == "mainnet" ]]; then
  RPC_URL="${RPC_URL:-}"
else
  RPC_URL="${RPC_URL:-https://soroban-testnet.stellar.org}"
fi
# The packaged build: same code and interface, without the doc strings that
# would put the subscription contract over the network's size limit.
WASM_DIR="${WASM_DIR:-target/deploy}"
# Set SKIP_BUILD=1 to deploy WASMs already in WASM_DIR, such as a CI artifact.
SKIP_BUILD="${SKIP_BUILD:-}"

command -v stellar >/dev/null || { echo "stellar CLI not found" >&2; exit 1; }

if ! stellar keys address "$SOURCE" >/dev/null 2>&1; then
  echo "Identity '$SOURCE' not found. Create it with:" >&2
  echo "  stellar keys generate $SOURCE --network $NETWORK --fund" >&2
  exit 1
fi

DEPLOYER="$(stellar keys address "$SOURCE")"
ADMIN_OVERRIDE="${ADMIN:-}"
FEE_TO_OVERRIDE="${FEE_TO:-}"
ADMIN="${ADMIN_OVERRIDE:-$DEPLOYER}"
FEE_TO="${FEE_TO_OVERRIDE:-$ADMIN}"

if [[ "$NETWORK" == "mainnet" ]]; then
  if [[ "$CONFIRM_MAINNET" != true ]]; then
    echo "Mainnet deployment requires --confirm-mainnet." >&2
    exit 2
  fi
  if [[ -z "$ADMIN_OVERRIDE" ]]; then
    echo "Mainnet deployment requires ADMIN to be set to the multisig admin address." >&2
    exit 2
  fi
  if [[ -z "$FEE_TO_OVERRIDE" ]]; then
    echo "Mainnet deployment requires FEE_TO to be set explicitly." >&2
    exit 2
  fi
  if [[ "$ADMIN" == "$DEPLOYER" ]]; then
    echo "Mainnet ADMIN must not be the deployer address." >&2
    exit 2
  fi
  if [[ "$FEE_TO" == "$DEPLOYER" ]]; then
    echo "Mainnet FEE_TO must not be the deployer address." >&2
    exit 2
  fi
  if [[ -z "$RPC_URL" ]]; then
    echo "Mainnet deployment requires RPC_URL to be set explicitly." >&2
    exit 2
  fi
fi

echo "network : $NETWORK"
echo "admin   : $ADMIN"
echo "fee     : ${FEE_BPS}bps -> $FEE_TO"
echo

# Print shell-escaped commands in dry-run mode without running any command that
# could contact a network or write deployment output.
print_command() {
  printf '  '
  printf '%q ' "$@"
  printf '\n'
}

if [[ "$DRY_RUN" == true ]]; then
  printf 'DRY RUN: no commands will be executed except local key lookup.\n\n'
  echo '==> building'
  print_command stellar contract build
  print_command python3 scripts/strip_spec_docs.py target/wasm32v1-none/release "$WASM_DIR"
  echo '==> reading latest ledger'
  print_command curl -s -X POST -H 'content-type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' "$RPC_URL"
  echo '==> 1/3 plan-registry'
  print_command stellar contract deploy --wasm "$WASM_DIR/payflow_plan_registry.wasm" \
    --source "$SOURCE" --network "$NETWORK" -- --admin "$ADMIN"
  echo '    result: <REGISTRY_ID>'
  echo '==> 2/3 vault'
  print_command stellar contract deploy --wasm "$WASM_DIR/payflow_vault.wasm" \
    --source "$SOURCE" --network "$NETWORK" -- --admin "$ADMIN" \
    --reserve_cap_bps "$RESERVE_CAP_BPS" --cooldown_ledgers "$COOLDOWN_LEDGERS" \
    --recovery_addresses "$RECOVERY_ADDRESSES" --recovery_threshold "$RECOVERY_THRESHOLD" \
    --recovery_delay_secs "$RECOVERY_DELAY_SECS"
  echo '    result: <VAULT_ID>'
  echo '==> 3/3 subscription'
  print_command stellar contract deploy --wasm "$WASM_DIR/payflow_subscription.wasm" \
    --source "$SOURCE" --network "$NETWORK" -- --admin "$ADMIN" \
    --plan_registry '<REGISTRY_ID>' --vault '<VAULT_ID>' --fee_bps "$FEE_BPS" --fee_to "$FEE_TO" \
    --min_fee_delay "$MIN_FEE_DELAY"
  echo '    result: <SUBSCRIPTION_ID>'
  echo '==> granting debit rights to subscription'
  print_command stellar contract invoke --id '<VAULT_ID>' --source "$SOURCE" \
    --network "$NETWORK" -- set_subscription --subscription '<SUBSCRIPTION_ID>'
  echo '==> configuring subscription address in plan registry'
  print_command stellar contract invoke --id '<REGISTRY_ID>' --source "$SOURCE" \
    --network "$NETWORK" -- set_subscription_contract --subscription '<SUBSCRIPTION_ID>'
  echo '==> reading native token id'
  print_command stellar contract id asset --asset native --network "$NETWORK"
  echo "==> writing deployments/$NETWORK.env and deployments/$NETWORK.json (after successful deployment)"
  exit 0
fi

command -v jq >/dev/null || { echo "jq not found" >&2; exit 1; }
command -v sha256sum >/dev/null || { echo "sha256sum not found" >&2; exit 1; }

if [[ -z "$SKIP_BUILD" ]]; then
  echo "==> building"
  stellar contract build >/dev/null
  python3 scripts/strip_spec_docs.py target/wasm32v1-none/release "$WASM_DIR"
fi

wasm_sha256() {
  sha256sum "$WASM_DIR/$1" | cut -d ' ' -f 1
}

REGISTRY_WASM_SHA256="$(wasm_sha256 payflow_plan_registry.wasm)"
VAULT_WASM_SHA256="$(wasm_sha256 payflow_vault.wasm)"
SUBSCRIPTION_WASM_SHA256="$(wasm_sha256 payflow_subscription.wasm)"

# deploy <wasm> [constructor args...]
# stderr is left alone on purpose: hiding it made a failed deploy
# undiagnosable. pipefail plus set -e already turn a failure into a non-zero
# exit for the caller.
deploy() {
  local wasm="$1"
  shift
  stellar contract deploy --wasm "$WASM_DIR/$wasm" --source "$SOURCE" --network "$NETWORK" \
    -- "$@" | tail -1
}

# Indexers can start from here instead of scanning older ledgers.
START_LEDGER="$(curl -s -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' "$RPC_URL" \
  | sed -n 's/.*"sequence":\([0-9]*\).*/\1/p')"

# Each contract takes its configuration as constructor arguments, so it is
# deployed and configured in one transaction and there is no window in which
# someone else could claim it.
echo "==> 1/3 plan-registry"
REGISTRY="$(deploy payflow_plan_registry.wasm --admin "$ADMIN")"

echo "==> 2/3 vault"
VAULT="$(deploy payflow_vault.wasm --admin "$ADMIN" --reserve_cap_bps "$RESERVE_CAP_BPS" \
  --cooldown_ledgers "$COOLDOWN_LEDGERS" --recovery_addresses "$RECOVERY_ADDRESSES" \
  --recovery_threshold "$RECOVERY_THRESHOLD" --recovery_delay_secs "$RECOVERY_DELAY_SECS")"

echo "==> 3/3 subscription"
SUBSCRIPTION="$(deploy payflow_subscription.wasm --admin "$ADMIN" \
  --plan_registry "$REGISTRY" --vault "$VAULT" --fee_bps "$FEE_BPS" --fee_to "$FEE_TO" \
    --min_fee_delay "$MIN_FEE_DELAY")"

# Both contracts are wired to the subscription after all three contracts exist.
echo "==> granting debit rights to subscription"
stellar contract invoke --id "$VAULT" --source "$SOURCE" --network "$NETWORK" \
  -- set_subscription --subscription "$SUBSCRIPTION" >/dev/null

echo "==> configuring subscription address in plan registry"
stellar contract invoke --id "$REGISTRY" --source "$SOURCE" --network "$NETWORK" \
  -- set_subscription_contract --subscription "$SUBSCRIPTION" >/dev/null

TOKEN="$(stellar contract id asset --asset native --network "$NETWORK" | tail -1)"

mkdir -p deployments
cat > "deployments/$NETWORK.env" <<EOF
# Written by scripts/deploy.sh on $(date -u +%Y-%m-%dT%H:%M:%SZ)
NETWORK=$NETWORK
ADMIN=$ADMIN
FEE_BPS=$FEE_BPS
FEE_TO=$FEE_TO
RESERVE_CAP_BPS=$RESERVE_CAP_BPS
COOLDOWN_LEDGERS=$COOLDOWN_LEDGERS
RECOVERY_ADDRESSES=$RECOVERY_ADDRESSES
RECOVERY_THRESHOLD=$RECOVERY_THRESHOLD
RECOVERY_DELAY_SECS=$RECOVERY_DELAY_SECS
MIN_FEE_DELAY=$MIN_FEE_DELAY
PLAN_REGISTRY_ID=$REGISTRY
VAULT_ID=$VAULT
SUBSCRIPTION_ID=$SUBSCRIPTION
TOKEN_ID=$TOKEN
START_LEDGER=$START_LEDGER
EOF

jq -n \
  --arg NETWORK "$NETWORK" \
  --arg ADMIN "$ADMIN" \
  --arg FEE_BPS "$FEE_BPS" \
  --arg FEE_TO "$FEE_TO" \
  --arg RESERVE_CAP_BPS "$RESERVE_CAP_BPS" \
  --arg COOLDOWN_LEDGERS "$COOLDOWN_LEDGERS" \
  --arg RECOVERY_ADDRESSES "$RECOVERY_ADDRESSES" \
  --arg RECOVERY_THRESHOLD "$RECOVERY_THRESHOLD" \
  --arg RECOVERY_DELAY_SECS "$RECOVERY_DELAY_SECS" \
  --arg MIN_FEE_DELAY "$MIN_FEE_DELAY" \
  --arg PLAN_REGISTRY_ID "$REGISTRY" \
  --arg VAULT_ID "$VAULT" \
  --arg SUBSCRIPTION_ID "$SUBSCRIPTION" \
  --arg TOKEN_ID "$TOKEN" \
  --arg START_LEDGER "$START_LEDGER" \
  --arg PLAN_REGISTRY_WASM_SHA256 "$REGISTRY_WASM_SHA256" \
  --arg VAULT_WASM_SHA256 "$VAULT_WASM_SHA256" \
  --arg SUBSCRIPTION_WASM_SHA256 "$SUBSCRIPTION_WASM_SHA256" \
  '{
    NETWORK: $NETWORK,
    ADMIN: $ADMIN,
    FEE_BPS: $FEE_BPS,
    FEE_TO: $FEE_TO,
    RESERVE_CAP_BPS: $RESERVE_CAP_BPS,
    COOLDOWN_LEDGERS: $COOLDOWN_LEDGERS,
    RECOVERY_ADDRESSES: $RECOVERY_ADDRESSES,
    RECOVERY_THRESHOLD: $RECOVERY_THRESHOLD,
    RECOVERY_DELAY_SECS: $RECOVERY_DELAY_SECS,
    MIN_FEE_DELAY: $MIN_FEE_DELAY,
    PLAN_REGISTRY_ID: $PLAN_REGISTRY_ID,
    VAULT_ID: $VAULT_ID,
    SUBSCRIPTION_ID: $SUBSCRIPTION_ID,
    TOKEN_ID: $TOKEN_ID,
    START_LEDGER: $START_LEDGER,
    PLAN_REGISTRY_WASM_SHA256: $PLAN_REGISTRY_WASM_SHA256,
    VAULT_WASM_SHA256: $VAULT_WASM_SHA256,
    SUBSCRIPTION_WASM_SHA256: $SUBSCRIPTION_WASM_SHA256
  }' > "deployments/$NETWORK.json"
jq empty "deployments/$NETWORK.json"

echo
echo "Wrote deployments/$NETWORK.env:"
echo
cat "deployments/$NETWORK.env"
echo
echo "Wrote deployments/$NETWORK.json:"
cat "deployments/$NETWORK.json"

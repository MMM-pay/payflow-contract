#!/usr/bin/env bash
# Measure the committed per-call resource budgets for every contract and print
# a reviewable table. The tests fail when CPU instructions, memory bytes,
# ledger write entries or write bytes grow beyond the budgets defined in
# benches/budgets.toml by more than 5%, so this script exits non-zero on a
# regression.
set -euo pipefail

# Resolve the project root (works whether called from repo root or a worktree)
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BENCHES_BUDGETS="$ROOT/benches/budgets.toml"
LOG="$(mktemp)"
trap 'rm -f "$LOG"' EXIT

set +e
cargo test --all call_budgets -- --nocapture 2>&1 | tee "$LOG"
status=${PIPESTATUS[0]}
set -e

if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "## Contract resource budgets"
    echo
    echo "Per-call CPU, memory and storage footprint. CI fails when any metric"
    echo "exceeds the budget defined in benches/budgets.toml by more than 5%."
    echo
    grep -E '^(###|\|)' "$LOG" || true
  } >> "$GITHUB_STEP_SUMMARY"
fi

# 5% tolerance: value + floor(value/20)
tolerance_limit() {
  echo $(( $1 + $1 / 20 ))
}

# Print the call names defined in one [section] of the budgets TOML.
calls_in_section() {
  awk -v want="[$1]" '
    /^\[/        { in_section = ($0 == want); next }
    !in_section  { next }
    /^[[:space:]]*#/ { next }
    /=/          { split($0, f, "="); gsub(/[[:space:]"]/, "", f[1]); if (f[1] != "") print f[1] }
  ' "$BENCHES_BUDGETS"
}

# Print "cpu|memory|write_entries|write_bytes" for one call's TOML budget.
# TOML numbers may carry readability underscores (1_283_526), which are not
# digits to the shell, so they are stripped here.
budget_for() {
  awk -v want="[$1]" -v call="$2" '
    function num(key,   s) {
      if (match(line, key "[[:space:]]*=[[:space:]]*[0-9_]+")) {
        s = substr(line, RSTART, RLENGTH)
        sub(/^[^=]*=[[:space:]]*/, "", s)
        gsub(/_/, "", s)
        return s
      }
      return ""
    }
    /^\[/       { in_section = ($0 == want); next }
    !in_section { next }
    $0 ~ "^[[:space:]]*" call "[[:space:]]*=" {
      line = $0
      print num("cpu_instructions") "|" num("memory_bytes") "|" \
            num("write_entries") "|" num("write_bytes")
      exit
    }
  ' "$BENCHES_BUDGETS"
}

# Print "cpu|memory|write_entries|write_bytes" measured for one call.
# Each contract's test prints "### <contract> per-call resource budgets" above
# its own table, so the row is read from that contract's block only: two
# contracts may expose calls of the same name.
measurement_for() {
  awk -v heading="### $1 per-call resource budgets" -v call="$2" '
    $0 == heading { in_block = 1; next }
    /^### /       { in_block = 0 }
    !in_block     { next }
    $0 ~ "^\\|[[:space:]]*" call "[[:space:]]*\\|" {
      split($0, f, "|")
      for (i = 3; i <= 6; i++) gsub(/[[:space:]]/, "", f[i])
      print f[3] "|" f[4] "|" f[5] "|" f[6]
      exit
    }
  ' "$LOG"
}

# Compare every budget in one [section] against what the tests measured.
# Returns non-zero when any metric is over its budget by more than 5%.
validate_contract() {
  local contract=$1
  local ok=0

  if ! grep -q "^\[${contract}\]" "$BENCHES_BUDGETS"; then
    echo "FAIL: no [${contract}] section in $BENCHES_BUDGETS" >&2
    return 1
  fi

  local call budget measured
  while IFS= read -r call; do
    [[ -z "$call" ]] && continue
    budget=$(budget_for "$contract" "$call")
    measured=$(measurement_for "$contract" "$call")

    if [[ -z "${budget//|/}" ]]; then
      echo "FAIL: ${contract}/${call} has no readable budget in $BENCHES_BUDGETS" >&2
      ok=1
      continue
    fi
    if [[ -z "$measured" ]]; then
      echo "FAIL: no measurement for ${contract}/${call}; is it still measured by the call_budgets test?" >&2
      ok=1
      continue
    fi

    local i metric limit actual
    local names=(CPU memory write-entries write-bytes)
    for i in 1 2 3 4; do
      metric=$(echo "$budget" | cut -d'|' -f"$i")
      actual=$(echo "$measured" | cut -d'|' -f"$i")
      limit=$(tolerance_limit "$metric")
      if (( actual > limit )); then
        echo "FAIL: ${contract}/${call} ${names[i-1]}: ${actual} > ${limit} (budget ${metric} + 5%)" >&2
        ok=1
      fi
    done
  done < <(calls_in_section "$contract")

  return "$ok"
}

pass=0
for contract in subscription plan-registry vault; do
  validate_contract "$contract" || pass=1
done

if (( pass == 0 )); then
  echo "All resource budgets within 5% tolerance of benches/budgets.toml"
else
  echo "Budget validation FAILED" >&2
  exit 1
fi

# The call_budgets tests assert against their own committed snapshots; a failure
# there is a regression too, so it must still fail this script.
exit "$status"

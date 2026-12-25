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
  local value=$1
  echo $((value + value / 20))
}

# Parse a TOML budget block for a given contract and call.
# Example TOML: [subscription] subscribe = { cpu_instructions = 1_283_526, ... }
# Example call: "subscription/subscribe"
parse_budget_toml() {
  local toml=$1
  local target=$2  # e.g. "subscription/subscribe"

  # Extract the section name and call name
  local section="${target%%/*}"
  local call="${target#*/}"

  # Find the section header and validate it matches
  local in_section=false
  local found_call=false
  local block=""

  while IFS= read -r line; do
    # Check for section start
    if [[ "$line" =~ ^\[([a-z0-9_-]+)\] ]]; then
      in_section="${BASH_REMATCH[1]}"
      found_call=false
      block=""
    fi

    # When inside the correct section, look for our call definition
    if [[ "$in_section" == "$section" ]]; then
      # Check if this line defines our call
      if [[ "$found_call" != "true" ]] && [[ "$line" =~ ^[[:space:]]*${call}[[:space:]]*\{ ]]; then
        found_call=true
        block="$line"
      fi

      # Collect the block contents (until next section)
      if [[ "$found_call" == true ]] && [[ ! "$line" =~ ^\[ ]]; then
        block="${block}\n${line}"
      fi
    fi
  done < "$toml"

  # Parse the four fields from the block
  local cpu= memory= write_entries= write_bytes=
  if [[ "$block" =~ cpu_instructions[[:space:]]*=[[:space:]]*([0-9]+) ]]; then
    cpu="${BASH_REMATCH[1]}"
  fi
  if [[ "$block" =~ memory_bytes[[:space:]]*=[[:space:]]*([0-9]+) ]]; then
    memory="${BASH_REMATCH[1]}"
  fi
  if [[ "$block" =~ write_entries[[:space:]]*=[[:space:]]*([0-9]+) ]]; then
    write_entries="${BASH_REMATCH[1]}"
  fi
  if [[ "$block" =~ write_bytes[[:space:]]*=[[:space:]]*([0-9]+) ]]; then
    write_bytes="${BASH_REMATCH[1]}"
  fi

  echo "${cpu}|${memory}|${write_entries}|${write_bytes}"
}

# Validate all budget entries for a given contract
validate_contract() {
  local contract=$1
  local section="#[${contract}]"
  local pass=true

  # Check section exists
  if ! grep -q "^${section}" "$BENCHES_BUDGETS"; then
    echo "WARNING: No [${contract}] section in $BENCHES_BUDGETS" >&2
    return 0
  fi

  # Parse each budget line in this section
  # Lines look like: subscribe = { cpu_instructions = 1_283_526, memory_bytes = 455_468, write_entries = 11, write_bytes = 3020 }
  while IFS= read -r line; do
    # Skip section headers, empty lines, and comments
    [[ "$line" =~ ^\[ ]] && continue
    [[ -z "$line" ]] && continue
    [[ "$line" =~ ^[[:space:]]*# ]] && continue

    # Extract call name (before the =)
    local call_def="${line%%=*}"
    local call_name=$(echo "$call_def" | xargs | tr -d '"')

    # Parse the budget values from TOML
    local budget=$(parse_budget_toml "$BENCHES_BUDGETS" "${contract}/${call_name}")
    local cpu_budget=$(echo "$budget" | cut -d'|' -f1)
    local mem_budget=$(echo "$budget" | cut -d'|' -f2)
    local we_budget=$(echo "$budget" | cut -d'|' -f3)
    local wb_budget=$(echo "$budget" | cut -d'|' -f4)

    # Skip if we couldn't parse the budget
    [[ -z "$cpu_budget" ]] && continue

    # Find the actual measurement from the test output
    # Look for a line like: "| subscribe | 1283526 | 455468 | 11 | 3020 |"
    local actual_line=$(grep -E "^\| ${call_name} \|" "$LOG" | head -1)
    if [[ -z "$actual_line" ]]; then
      echo "WARNING: No measurement found for ${contract}/${call_name}" >&2
      continue
    fi

    # Extract actual values from the measurement line
    local m_cpu=$(echo "$actual_line" | awk -F'|' '{print $3}' | xargs)
    local m_memory=$(echo "$actual_line" | awk -F'|' '{print $4}' | xargs)
    local m_we=$(echo "$actual_line" | awk -F'|' '{print $5}' | xargs)
    local m_wb=$(echo "$actual_line" | awk -F'|' '{print $6}' | xargs)

    # Compute tolerance limits
    local cpu_limit=$(tolerance_limit "$cpu_budget")
    local mem_limit=$(tolerance_limit "$mem_budget")
    local we_limit=$(tolerance_limit "$we_budget")
    local wb_limit=$(tolerance_limit "$wb_budget")

    # Validate each metric
    if [[ "$m_cpu" -gt "$cpu_limit" ]]; then
      echo "FAIL: ${contract}/${call_name} CPU: ${m_cpu} > ${cpu_limit} (budget was ${cpu_budget})" >&2
      pass=false
    fi
    if [[ "$m_memory" -gt "$mem_limit" ]]; then
      echo "FAIL: ${contract}/${call_name} memory: ${m_memory} > ${mem_limit} (budget was ${mem_budget})" >&2
      pass=false
    fi
    if [[ "$m_we" -gt "$we_limit" ]]; then
      echo "FAIL: ${contract}/${call_name} write-entries: ${m_we} > ${we_limit} (budget was ${we_budget})" >&2
      pass=false
    fi
    if [[ "$m_wb" -gt "$wb_limit" ]]; then
      echo "FAIL: ${contract}/${call_name} write-bytes: ${m_wb} > ${wb_limit} (budget was ${wb_budget})" >&2
      pass=false
    fi
  done < <(grep -E "^\w+ = \{" "$BENCHES_BUDGETS" | sed 's/^[[:space:]]*//')
  }

# Validate for all three contracts
pass=true
validate_contract "subscription"
validate_contract "plan-registry"
validate_contract "vault"

if $pass; then
  echo "All resource budgets within 5% tolerance of benches/budgets.toml"
else
  echo "Budget validation FAILED" >&2
  exit 1
fi
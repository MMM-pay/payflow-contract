# Testing Networks: Testnet vs Futurenet

## Overview

This document explains the differences between testing on **Testnet** and **Futurenet**, and provides the recommended workflow for contributors.

## Networks at a Glance

| Feature | Testnet | Futurenet |
|---|---|---|
| Purpose | Public, stable test network | Pre-release network for upcoming features |
| XLM obtained from | [friendbot.stellar.org](https://friendbot.stellar.org/) | [futures friendbot](https://friendbot-futurenet.stellar.org/) |
| Contract IDs | Committed to `deployments/testnet.env` | Dynamically deployed per session |
| Fee environment | Fixed low fees | Fixed low fees (may differ from testnet) |
| Token contracts | Test-only SEP-41 tokens | Same token contracts, possibly different instances |
| Documentation | [Testnet quickstart](docs/testnet-quickstart.md) | See below |

## Getting Friendboard XLM

### Testnet

1. Generate a keypair: `stellar keys generate payflow-deployer --network testnet`
2. Fund from Friendbot: open `https://friendbot.stellar.org/?addr=<public_key>` in your browser
3. Fund the vault: deposit 5 XLM via the frontend or use the vault's `deposit` operation

### Futurenet

1. Generate a keypair: `stellar keys generate payflow-deployer --network futurenet`
2. Fund from Friendbot: open `https://friendbot-futurenet.stellar.org/?addr=<public_key>` in your browser
3. Note: Futurenet may have different initial state; always verify the funded balance

## Deploying Contracts

### Testnet

Deploy the full suite in dependency order:

```bash
# 1. Generate funded deployer identity
stellar keys generate payflow-deployer --network testnet --fund

# 2. Deploy in order: plan-registry → vault → subscription
./scripts/deploy.sh testnet payflow-deployer

# 3. Verify deployment
./scripts/verify.sh testnet
```

The deployed contract IDs are written to `deployments/testnet.env` and committed to the repo.

### Futurenet

Futurenet deployments are ephemeral — each session gets fresh contract IDs. Do **not** commit Futurenet IDs to the repo.

```bash
# 1. Generate funded deployer identity
stellar keys generate payflow-deployer --network futurenet --fund

# 2. Deploy in dependency order
./scripts/deploy.sh futurenet payflow-deployer

# 3. The IDs are written to a temporary file, not testnet.env
#    Use `./scripts/verify.sh futurenet` to compare built WASM against deployed code
```

## Running the Full Test Suite

### Testnet

The complete test suite runs against a live testnet deployment:

```bash
# Prerequisites: running testnet deployment + funded identities
just test
```

This runs:
1. `cargo fmt --all -- --check`
2. `cargo clippy --all-targets -- -D warnings`
3. `cargo test --all` — 250+ Rust unit tests
4. `./scripts/check_auth_tests.sh` — auth tree coverage
5. `bash scripts/check_resource_budgets.sh` — gas cost regression check
6. `stellar contract build` — WASM reproducibility check
7. Coverage and dependency audits

### Futurenet

Futurenet does not run the full Rust test suite (no local runtime). Instead:

1. **Build and deploy**: Deploy to Futurenet as above
2. **Binding smoke tests**: Run the TypeScript smoke test:
   ```bash
   cd bindings
   npm test
   ```
3. **Deployments smoke test**: The `testnet-bindings-smoke` workflow deploys to testnet;
   a similar workflow should be created for Futurenet once the network stabilizes.

## Recommended Workflow for Contributors

1. **Develop locally**: Run `cargo test --all` and `just check` to validate Rust changes
2. **Test bindings**: After generating bindings (`./scripts/generate-bindings.sh`), run `npm test --prefix bindings`
3. **Testnet validation**: Deploy to testnet and run `./scripts/demo.sh testnet` for an end-to-end smoke test
4. **Futurenet validation**: If testing a feature targeting Futurenet, deploy and run binding smoke tests
5. **Submit PR**: Ensure `cargo fmt --check` and `just ci` pass locally; CI will validate on both testnet and binding tests

## Network Differences Summary

- **Testnet** is the canonical integration test environment: full contract suite, end-to-end flows, and CI validation
- **Futurenet** is for validating changes against upcoming protocol features: lighter validation, focus on binding correctness and deployment smoke tests
- **Never commit Futurenet contract IDs** to the repository — they are per-deployment
- **Testnet IDs are committed** (`deployments/testnet.env`) and represent the official deployed suite
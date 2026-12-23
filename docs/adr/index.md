# Architecture decision records

This directory holds short ADRs (context, decision, consequences) for the
settled design choices of the Payflow contracts. Contributors should read
these before re-opening a decision, and add a new ADR whenever a design
choice changes. They are linked from [README.md](../../README.md).

| ADR | Title |
|-----|-------|
| [0001](./0001-vault-separate-from-billing.md) | Vault separate from billing |
| [0002](./0002-now-plus-period-scheduling.md) | `now + period` scheduling |
| [0003](./0003-constructors-not-initialize.md) | Constructors instead of `initialize` |
| [0004](./0004-per-position-indexes.md) | Per-position indexes |
| [0005](./0005-permissionless-charge.md) | Permissionless `charge` |
| [0006](./0006-prorated-upgrade-charging.md) | Prorated upgrade charging |
| [0007](./0007-ttl-refresh-on-access.md) | TTL refresh on access for hot keys |
| [0008](./0008-grace-period-cancellation.md) | Grace period cancellation for failed charges |

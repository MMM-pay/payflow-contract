# Vault security: same-transaction reserve manipulation (#443)

This is the threat model for one question: can a large deposit, a charge and a
withdrawal executed in a single transaction (the shape of a flash-loan attack)
manipulate the vault's reserve accounting? It covers what was analysed, the one
risk that was found, and the check that now closes it.

Stellar has no native flash loans, but nothing stops a caller from borrowing
from another contract (an AMM, a lending pool) and repaying it later in the
same transaction. So "flash-loan style" here means: assume an attacker controls
arbitrarily large capital for the duration of one transaction, and can call any
vault and subscription entry point any number of times within it.

## The accounting being defended

Per `(user, token)` the vault stores (see [vault-reserves.md](vault-reserves.md)):

- `balance`: what the user deposited, minus withdrawals and debits.
- `Reserved(user, token, mandate)`: per-mandate earmarks, listed in
  `ReservedMandates(user, token)`.
- `ReservedTotal(user, token)`: the running sum of those earmarks.

The vault holds every user's tokens in one pool. The property that matters to
anyone other than the user themselves is:

> **Payout invariant.** No sequence of calls lets a user receive more tokens
> from the vault than their own `balance`. Equivalently: the vault's token
> holdings always equal the sum of every user's `balance`, and no `balance`,
> `reserved_total` or reserve is negative.

Reserves themselves are not a guarantee to anyone. They are the subscriber's own
earmark (#295), and `set_reserve(.., 0)` releases one at any time. A merchant
cannot rely on a reserve staying put. So a manipulation that only moves a
user's *own* money between their own reserves and their own free balance is not
an attack; one that breaks the payout invariant is.

## Cycles analysed

| # | Same-transaction cycle | Outcome |
|---|---|---|
| 1 | Deposit a large amount, `charge` (debit) a mandate, withdraw. | **Safe.** This is just-in-time funding: the merchant is paid once, from funds that were really there, and the remainder is withdrawn. `spend` checks `balance - reserved_total + own_reserve >= amount` before writing anything. |
| 2 | Deposit a large amount, `set_reserve` up to the cap (90% of the inflated balance), withdraw the unreserved part. | **Not a risk.** `reserved_total` can end up equal to the remaining balance, above the 90% the cap aims for. Only the user's own funds are affected (other mandates of the same user cannot draw the reserved part), and the user could reach the same state by withdrawing. `reserved_total <= balance` still holds because withdrawals see only the unreserved balance. |
| 3 | Deposit dust to reopen the #430 cooldown, then withdraw the full balance. | **Not a risk.** The cooldown exit releases the user's own reserves and skips the minimum balance, but `withdraw_all` already ignores the minimum, and reserves are always releasable. The co-signer requirement (#433), the large-withdrawal threshold and the operation rate limit (#314) all still apply on this path. There is no withdrawal fee to dodge. |
| 4 | Deposit, `set_reserve`, debit the mandate partially, cooldown full exit. | **Safe** while every reserve is listed: the exit clears every listed reserve, zeroes the total and the balance, and pays out exactly the balance. Pinned by `deposit_reserve_charge_and_full_exit_in_one_ledger_keep_the_vault_solvent`. |
| 5 | A `delegated deposit` (`deposit_for`) by the user's operator, then any of the above. | **Same as 1–4.** An operator can only add to a subscriber's balance; it cannot reserve, withdraw or debit for them. |
| 6 | Re-entrancy through a malicious token's `transfer` during a deposit or withdrawal. | **Not possible.** Soroban forbids re-entering a contract that is already on the call stack. Deposits also verify that the vault's token balance grew by exactly the amount (`UnexpectedTransferAmount`), so a fee-on-transfer or lying token cannot inflate a balance. |
| 7 | Loop deposit/withdraw to churn state or events. | **Bounded** by the per-window operation limit (#314): 8 deposit/withdraw operations per `(user, token)` per 60 s. |

## The risk found: reserves the list does not know about

Cycles 3 and 4 depend on one assumption: the cooldown exit (`release_reserves`)
and `emergency_withdraw` can find every reserve through `ReservedMandates`. In
current code that holds, because `write_reserved` is the only writer of
`Reserved` and always maintains the list. But per-mandate reserves shipped on
**2026-11-19** (#295, PR #325) and the list only on **2026-11-25** (#396). A
vault that took reserves while running a build from that window, and was later
upgraded, can hold `Reserved` entries that no list names. Whether the testnet
vault did is recorded in its on-chain upgrade history, not in this repository,
so it cannot be ruled out here.

With one such reserve of `S` for mandate `m`, the cycle below drained other
users' deposits before this change. It needs no borrowed capital, though a flash
loan can supply the initial deposit:

1. Deposit (opens the cooldown), then `withdraw` the full balance. The exit
   zeroes `reserved_total` and the balance, but leaves `Reserved(m) = S`.
2. `set_reserve(m, 0)`. The total is recomputed as `(total - old) + amount =
   (0 - S) + 0 = -S`, and stored.
3. `unreserved_balance` is now `0 - (-S) = S`, so `withdraw(S)` passes its
   check, leaves the balance at `-S`, and transfers `S` of **other users'
   tokens** out of the pool.

The same stale entry also let a mandate debit spend `balance + S`
(`spendable = balance - 0 + S`), paying a merchant from the pool. Both paths
are reproduced by tests that failed before the fix:

- `an_unlisted_reserve_left_by_a_cooldown_exit_cannot_withdraw_other_users_funds`
- `an_unlisted_reserve_cannot_let_a_mandate_debit_beyond_the_balance`

## Mitigation

The vault cannot enumerate entries that no list names, so the fix makes the
payout path independent of the list being complete:

1. **A mandate's reserve never counts for more than the recorded total.** A
   single reserve cannot exceed the sum of all reserves, so anything above
   `reserved_total` is an entry the total does not account for.
   `counted_reserve(stored, total) = min(stored, total)` is used wherever a
   stored reserve feeds the arithmetic: `set_reserve`, `set_reserves`,
   `spendable` and `spend`. Releasing a stale reserve therefore no longer
   lowers the total, and a stale reserve adds nothing to what a debit may spend.
2. **`reserved_total` is never stored negative** (`write_reserved_total`
   clamps at zero), so `balance - reserved_total` can never exceed `balance`.
3. **Debits and withdrawals refuse to leave a negative balance**
   (`InsufficientBalance`), as a last line that holds even if a future change
   breaks 1 or 2.

Behaviour for every reserve the list does know about is unchanged: all
existing vault tests pass unmodified. A stale entry is left in storage, but it
is inert. It reads back through the `reserved` view, but it can no longer move
any money, and `set_reserve(.., 0)` removes it.

## Residual notes

- The reserve cap is a convenience for the subscriber, not an invariant anyone
  else relies on, and cycle 2 can exceed it with the subscriber's own funds.
  Enforcing it after withdrawals would block withdrawals, which the vault never
  does ("the vault never locks a balance").
- `emergency_withdraw` (admin-only) uses the same `release_reserves`, and is
  covered by the same guards.
- Tests: the cycle and solvency tests are at the end of
  `contracts/vault/src/test.rs` (`#443` section); `assert_solvent` checks the
  payout invariant directly against the token contract's balance for the vault.

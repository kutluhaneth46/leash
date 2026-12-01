# Leash

**An invoice paying agent that can only spend what its owner allowed, enforced on chain, on QDay Aevum testnet.**

Handing an agent a wallet is handing it everything in the wallet. I wanted the opposite: the agent reads
bills and pays them in tUSD8, but every payment passes through a contract that holds the money and knows the
owner's rules. The agent key is a leash, not a wallet. If the key leaks or the agent misreads an invoice, the
worst case is bounded by numbers the owner picked, and one transaction cuts it off.

Built for the QDay Aevum Builder Challenge 1, Invoice Payments track.

## What the contract enforces

The owner deposits tUSD8 into the Leash vault and creates a **mandate** for an agent address:

| Rule | What happens |
|---|---|
| Per payment cap | A single payment above it is refused |
| Daily budget | Payments in one UTC day can't add up past it, approvals included |
| Payee allowlist | Only addresses the owner listed can be paid |
| Expiry | The mandate stops working at a fixed time, at most a year out |
| Approval threshold | A payment above it is parked as pending until the owner approves or rejects it |
| Invoice deduplication | An invoice id can be paid once per owner, across all of that owner's agents |
| Revoke | One mandate, or every mandate of the owner at once with `revokeAll`, in one transaction |

A pending payment is checked again in full when the owner approves it, so a revoke, an expiry, a removed payee,
a used up budget or an emptied vault still wins. Pending payments lapse after 7 days.

Refusals don't revert. The contract emits `PaymentBlocked` with the reason, so the owner sees every attempt the
agent made, including the ones it wasn't allowed to make. Every decision is an event:
`PaymentExecuted`, `PaymentQueued`, `PaymentBlocked`, `PendingApproved`, `PendingRejected`, `PendingExpired`,
`MandateCreated`, `MandateUpdated`, `PayeeSet`, `MandateRevoked`, `AllMandatesRevoked`, `Deposited`, `Withdrawn`.

The owner can always withdraw, whatever the agent is doing.

### Gasless paths

* **Agent:** with `payBySig` the agent only signs an EIP-712 `PayIntent` (mandate, payee, amount, invoice,
  nonce, deadline). Anyone can relay it, so the agent key never needs to hold gas or anything else.
* **Owner:** `depositWithAuthorization` takes an EIP-3009 `ReceiveWithAuthorization` signed for tUSD8. A relayer
  can submit it, but the funds are always credited to the signer.

## Layout

```
contracts/   Foundry project: src/Leash.sol, tests, deploy script
agent/       TypeScript invoice agent (viem): reads an inbox, asks the contract, pays, follows up
tools/       Shanghai opcode check for the compiled bytecode
```

## The agent

`agent/` watches a folder of invoice files, one JSON per bill:

```json
{ "number": "HC-1042", "vendor": "Hosting Co", "payee": "0x7099...79C8", "amount": "12.50", "currency": "tUSD8" }
```

For each one it:

1. validates the file locally: amount as an exact decimal string, checksummed payee, currency, due date;
2. derives the invoice id from the payee and the vendor's invoice number, so the same bill sent twice is one bill;
3. calls `preview` on the contract to see what would happen;
4. sends the payment, directly or as a signed intent through a relayer;
5. reads the decision from the receipt's events and records it with an explorer link;
6. on later passes follows pending payments until the owner approves or rejects them, retries refusals that can
   clear up by themselves (daily budget, vault balance) once the contract says they would pass, and stands down
   when the mandate is revoked or expired.

Keys are read only from files with `chmod 600`, never from arguments, and never printed.

```bash
cd agent
cp .env.example .env            # fill in LEASH_ADDRESS, MANDATE_ID and the key file paths
set -a; . ./.env; set +a
node src/cli.ts status
node src/cli.ts once            # or: node src/cli.ts run
```

`node src/owner.ts` has the owner side from a terminal: deposit, mandate, approve, reject, revoke, revoke-all,
withdraw.

## Tests

```bash
make install
make check        # build, opcode check, contract tests, agent unit tests, agent end to end
make test-fork    # contract flow against the real tUSD8 on a fork of Aevum testnet
```

* **Unit tests:** every rule, every refusal reason, every revert path, approvals, lapses, signatures,
  deposits by authorization.
* **Fuzz tests:** `preview` always predicts `pay`, the daily budget holds however spending is split, no other
  caller or key can move funds.
* **Invariant test:** random owners, agents, payees, deposits, withdrawals, payments, approvals, rejections,
  revokes and time jumps. The vault always matches the token balance, payees receive exactly what the
  mandates recorded, a payee that was never listed never receives anything, and no payment ever broke a rule.
* **Reentrancy test:** a hostile token that calls back during transfers can't make a second payment.
* **Fork tests:** the real tUSD8 on a fork of Aevum testnet, for the contract and for the agent.
* **Agent end to end:** a local chain, eleven invoices covering every path, a day passing, owner approval and
  rejection, the kill switch, and the gasless mode with an agent key that holds no gas.

Line coverage of `Leash.sol` is above 98%.

## Network

| | |
|---|---|
| Chain | QDay Aevum testnet, chain id `44005` |
| RPC | `https://rpc-test.qday.info` |
| Explorer | https://explorer-test.qday.info |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals |
| EVM | Shanghai. `tools/check-shanghai.mjs` fails the build if Cancun opcodes appear |

## Deployment

Not deployed yet. The contract address, the deploy commit and transaction links will be listed here.
The explorer's source verifier is not working yet, so the source for a deployment is this repository at the
listed commit.

```bash
cd contracts
forge script script/Deploy.s.sol --rpc-url aevum --broadcast --private-key "$(cat /path/outside/repo/deployer.key)"
```

## Security notes

* Amounts are held per owner inside the contract; tUSD8 sent to the contract without `deposit` is not credited.
* `nonReentrant` on every function that moves tokens, checks and effects before the transfer.
* Signed intents are bound to the chain, the contract, the mandate and a nonce, and expire.
* Limits are validated on creation and update: cap above zero, cap not above the daily budget, threshold not
  above the cap, expiry in the future and within a year.
* Policy is evaluated in one place (`_policy`) for both the agent's request and the owner's approval.
* Slither 0.11.6 reports two findings on `Leash.sol`, both reviewed and intended: the strict equality on the
  day index that resets the daily budget, and a state write after `receiveWithAuthorization`, which sits behind
  `nonReentrant` and has to follow the call because it credits the measured balance change.

## License

MIT, see [LICENSE](LICENSE). Third party notices in [NOTICE.md](NOTICE.md).

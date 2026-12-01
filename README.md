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

Leash is live on QDay Aevum testnet.

| | |
|---|---|
| Leash | [`0xECb67491f71c791f44CC7240596D94DfF875EaEe`](https://explorer-test.qday.info/address/0xECb67491f71c791f44CC7240596D94DfF875EaEe) |
| Token | tUSD8 [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |
| Deployed source | commit [`fea5c16`](https://github.com/kutluhaneth46/leash/tree/fea5c1618fc7585e75a33b342c623ae946f82f0f) |
| Deploy transaction | [`0x7a939051…`](https://explorer-test.qday.info/tx/0x7a939051f26d9a36e86f6d82b3a08bc862599175d54be106509ed5fa5a747533), block 4604397 |

The explorer's source verifier is not working yet, so the source for this deployment is this repository at the
commit above. The broadcast record is in `contracts/broadcast/Deploy.s.sol/44005/`.

### Live run on testnet, 1 December 2026

I ran the whole flow on Aevum with small amounts. The agent ran in gasless mode: its key only signed
`PayIntent`s and holds no tQDAY at all, while my owner wallet relayed them.

| Step | What happened | Transaction |
|---|---|---|
| Deposit | Approved and deposited 1 tUSD8 into my vault | [`0x20b44b51…`](https://explorer-test.qday.info/tx/0x20b44b51648490d756c5d04981c24ef9d6af256eca70447718d25db70b05c4ba), [`0x851beba6…`](https://explorer-test.qday.info/tx/0x851beba63c6e73073ca339ab7260610dfcf0a5626a4d7665b790993250dbf470) |
| Mandate #1 | Agent `0xFd32…Cc20`, cap 0.5, daily budget 1, approval above 0.2, two payees, 30 days | [`0x1bc61b25…`](https://explorer-test.qday.info/tx/0x1bc61b2537d9e18563c3b140a4378972e0a5bf2f95b38357b52546d1951ab6a4) |
| LIVE-1, paid | 0.10 tUSD8 to Hosting Co, under the threshold, paid at once | [`0x7b1bd1c7…`](https://explorer-test.qday.info/tx/0x7b1bd1c7cb530b72a88e82d1f2916d623538a3d706eb23ac6c9046259c169cef) |
| LIVE-2, queued | 0.30 tUSD8 to Design Studio, above the threshold, parked as pending #1 | [`0x975e7c96…`](https://explorer-test.qday.info/tx/0x975e7c96d7859cf9d1716a036103cb78d99d991369d9f0806ced057f730c94e6) |
| LIVE-3, refused | 0.05 tUSD8 to an address not on the allowlist, recorded as `PaymentBlocked` with `PayeeNotAllowed` | [`0x04a15c26…`](https://explorer-test.qday.info/tx/0x04a15c262ce8df1aa6a0256e724ac22680c876eb885646c4a4472e3a89c4c709) |
| Approve | I approved pending #1, the policy was checked again and 0.30 tUSD8 was paid | [`0x4db77cd9…`](https://explorer-test.qday.info/tx/0x4db77cd9f6b398281321cfd6b536707a8043812eac50156201b0d1f6c0fded88) |
| Revoke | I revoked mandate #1; on its next pass the agent stood down | [`0x6b1805c0…`](https://explorer-test.qday.info/tx/0x6b1805c0b74282f41d0b9c52764f9db0b0454d5edb32cca326c4e276e19f5a08) |

After the run the payees hold 0.10 and 0.30 tUSD8, the address that was not allowed holds nothing, and 0.60
tUSD8 stays in my vault, matching the contract's token balance.

To deploy another copy:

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

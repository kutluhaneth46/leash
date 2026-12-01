# Leash

**Give your agent the invoices, not the wallet.**

Leash is an onchain spending mandate for payment agents on QDay Aevum testnet. The owner keeps tUSD8 in a vault
contract and gives an agent a narrow, expiring permission: a per payment cap, a daily budget, a payee allowlist,
an approval threshold and an expiry. The agent reads bills and asks to pay them. The contract decides every
request, records every decision as an event, and one transaction cuts the agent off.

Vendors can also sign their invoices with **ML-DSA-65**, the NIST post quantum signature scheme that QDay is
built around. A mandate can require that, so an edited or forged invoice never gets paid, and the proof of every
signed invoice is anchored onchain next to the payment.

| | |
|---|---|
| Live app | **https://leash.kutluhaneth.com** |
| Contract | Leash v2 [`0x368F6FC3c8f918EBA24e600267781E77399f5348`](https://explorer-test.qday.info/address/0x368F6FC3c8f918EBA24e600267781E77399f5348), source verified on Blockscout |
| Network | QDay Aevum testnet, chain id `44005`, tUSD8 |
| Tracks | Invoice Payments, Native AI Assistants |
| Demo video | **https://youtu.be/Tia4y-_3VKo** (2:39, English voice and subtitles) |


## Contents

1. [The problem](#the-problem)
2. [How Leash works](#how-leash-works)
3. [Architecture](#architecture)
4. [Core flows](#core-flows)
5. [The post quantum angle](#the-post-quantum-angle)
6. [Try it in two minutes](#try-it-in-two-minutes)
7. [Run it yourself](#run-it-yourself)
8. [Environment variables](#environment-variables)
9. [API](#api)
10. [Deployments and live transactions](#deployments-and-live-transactions)
11. [Security and threat model](#security-and-threat-model)
12. [Tests](#tests)
13. [Known constraints](#known-constraints)
14. [Roadmap and business model](#roadmap-and-business-model)
15. [Repository layout](#repository-layout)
16. [License and credits](#license-and-credits)

## The problem

Agents are starting to pay for things: hosting, APIs, contractors, subscriptions. Today the choice is bad
either way. Give the agent a funded key and a prompt injection, a misread PDF or a leaked key can drain it. Make
a human click every payment and the agent is pointless.

What a finance team actually wants is what they already give a junior employee with a company card: a limit per
purchase, a monthly budget, approved suppliers, a manager sign off above some amount, and a way to cancel the
card instantly. Leash is that card, written as a contract, for agents.

## How Leash works

The owner deposits tUSD8 into the Leash vault and creates a **mandate** for an agent address.

| Rule | What the contract does |
|---|---|
| Per payment cap | A single payment above it is refused |
| Daily budget | Payments in one UTC day can't add up past it, approvals included |
| Payee allowlist | Only addresses the owner listed can be paid |
| Approval threshold | A payment above it is parked as pending until the owner approves or rejects it |
| Expiry | The mandate stops working at a fixed time, at most a year out |
| Signed invoices only | Optional: the payee must attach a valid ML-DSA-65 signature over the exact invoice |
| Invoice deduplication | An invoice id can be paid once per owner, across all of that owner's agents |
| Revoke | One mandate, or every mandate of the owner with `revokeAll`, in one transaction |

Three things make it more than a spending limit:

* **Refusals are recorded, not reverted.** A refused request emits `PaymentBlocked` with a reason, so the owner
  sees what the agent tried, not only what it managed.
* **Approval checks everything again.** A pending payment is evaluated in full at approval time, so a revoke, an
  expiry, a removed payee, a used up budget or an empty vault still wins. Pending payments lapse after 7 days.
* **The agent needs no gas and holds no money.** It signs an EIP-712 `PayIntent`; any relayer can submit it.
  The agent key is only a permission, so a leaked key is worth exactly what the mandate allows, until revoked.

The owner can always withdraw, whatever the agent is doing.

## Architecture

```mermaid
flowchart LR
  subgraph Owner
    O[Owner wallet]
  end
  subgraph Vendors
    V[Vendor<br/>ML-DSA-65 key]
  end
  subgraph Agent
    A[Invoice agent<br/>CLI or browser console]
  end
  R[Gas only relayer<br/>/api/relay]
  subgraph chain ["Aevum testnet 44005"]
    L[(Leash v2<br/>vault + mandates)]
    T[(tUSD8)]
    P[ML-DSA-65 verifier<br/>precompile when live]
  end
  D[Dashboard<br/>leash.kutluhaneth.com]
  X[Blockscout explorer]

  O -- deposit, mandate, approve, revoke --> L
  V -- registerPqKey --> L
  V -- signed invoice --> A
  A -- preview --> L
  A -- EIP-712 PayIntent + proof --> R
  R -- payBySig --> L
  L -- transfer --> T
  L -. staticcall when set .-> P
  L -- events --> X
  X -- history --> D
  L -- newest blocks --> D
```

| Part | What it is |
|---|---|
| `contracts/` | Foundry project. `Leash.sol` is the vault, the mandates, the policy engine, approvals, the EIP-712 relay path, EIP-3009 deposits and the ML-DSA invoice attestation |
| `agent/` | TypeScript invoice agent on viem. Reads an inbox of invoice files, verifies vendor signatures, calls `preview`, pays directly or through a relayer, follows pending payments and stands down when revoked. Also an owner CLI and a vendor CLI |
| `web/` | Next.js dashboard. Live activity from the chain, owner controls, an in browser agent console, a vendor signing page, a proof checker, and a rate limited gas only relayer |

More detail in [docs/architecture.md](docs/architecture.md).

## Core flows

### 1. Owner sets the leash

```mermaid
sequenceDiagram
  participant O as Owner
  participant L as Leash
  O->>L: approve + deposit(tUSD8)  or depositWithAuthorization (EIP-3009)
  O->>L: createMandate(agent, cap, daily budget, threshold, expiry, signed only?, payees)
  L-->>O: MandateCreated, PayeeSet
```

### 2. Agent pays an invoice

```mermaid
sequenceDiagram
  participant V as Vendor
  participant A as Agent
  participant R as Relayer
  participant L as Leash
  V->>A: invoice + ML-DSA-65 signature
  A->>A: validate file, verify signature locally
  A->>L: preview(mandate, payee, amount, invoice, keyHash)
  L-->>A: would pay / would queue / would refuse + reason
  A->>R: PayIntent signed with EIP-712 + proof
  R->>L: payBySig(intent, sig, proof)
  alt inside every rule
    L-->>A: PaymentExecuted (+ InvoiceAttested)
  else above approval threshold
    L-->>A: PaymentQueued, pending id
  else breaks a rule
    L-->>A: PaymentBlocked(reason)
  end
```

### 3. Owner reviews and pulls the leash

```mermaid
sequenceDiagram
  participant O as Owner
  participant L as Leash
  participant A as Agent
  O->>L: approvePending(id)  or rejectPending(id)
  L->>L: full policy check again
  L-->>O: PendingApproved + PaymentExecuted
  O->>L: revoke(mandate)  or revokeAll()
  A->>L: next pass: isActive?
  L-->>A: false, agent stands down
```

## The post quantum angle

QDay is a post quantum network. Payments on it should not depend on an invoice that anyone with a laptop can
edit. Leash adds **post quantum invoice attestation**:

1. A vendor generates an ML-DSA-65 key pair (FIPS 204) on the Vendor page or with `npm run vendor`, and
   registers the keccak hash of the 1952 byte public key onchain with `registerPqKey`.
2. For each bill the vendor signs `invoiceDigest(billTo, payee, amount, invoiceId)`. The digest is domain
   separated with a tag, the chain id, the token and the payer, so a signature can't be replayed for another
   payer, amount, chain or invoice.
3. The agent verifies the 3309 byte signature before it signs anything. A forged or edited invoice is refused
   locally and costs nothing.
4. The `PayIntent` carries `pqSigHash`, the hash of the signature. The agent's EIP-712 signature therefore binds
   the exact post quantum proof, and a relayer can't swap it.
5. The contract checks the key against the registered hash and the sizes, calls the verifier when one is set,
   and emits `InvoiceAttested` with the digest, the key hash, the signature hash and whether it was verified
   onchain.
6. Anyone can check a payment later on the **Proof** page: paste the invoice, the key and the signature, and the
   browser rebuilds the digest, verifies ML-DSA-65 and matches all hashes against the onchain event.

A mandate with **signed invoices only** refuses any payment without a valid proof (`MissingPqProof`,
`PqKeyMismatch`, `BadPqSignature`).

Aevum's ML-DSA precompile is not live on testnet yet, so this deployment has `pqVerifier = 0`: the signature is
verified by the agent and by anyone with the proof page, and anchored onchain by hash. The contract already has
the code path. When the precompile ships, a new deployment with its address verifies every signature inside the
transaction, with no change to agents, vendors or the dashboard. The test suite runs that path against a mock
verifier.

## Try it in two minutes

On **https://leash.kutluhaneth.com** with any EIP-1193 wallet:

1. **Connect wallet.** The app adds or switches to Aevum testnet (44005). Get tQDAY and tUSD8 from
   https://faucet.qday.info.
2. **Vault.** Deposit a small amount, for example 0.2 tUSD8.
3. **Agent console.** The page makes a fresh agent key in your browser. Click *Create a mandate for this agent*,
   keep the suggested limits, confirm.
4. **Run the agent** on the sample inbox. You will see payments made, one waiting for approval and refusals for
   a stranger payee and an amount over the cap, each with an explorer link.
5. **Vendor.** Register a post quantum key and sign an invoice. The console also gets a tampered copy.
6. **Run the agent** again. The signed invoice pays with its proof anchored; the tampered one is refused.
7. **Approvals.** Approve the waiting payment.
8. **Proof check.** Verify a paid invoice against the chain.
9. **Mandates.** Revoke. Run the agent once more: it stands down and sends nothing.

The **Live** page shows every mandate, payment, refusal and approval on the contract as it happens. A step by
step demo script is in [docs/demo-script.md](docs/demo-script.md).

## Run it yourself

Requirements: Foundry, Node 22.18 or newer, git.

```bash
git clone --recursive https://github.com/kutluhaneth46/leash && cd leash
make install
make check          # build, Shanghai opcode check, contract tests, agent tests, agent end to end, dashboard build
make test-fork      # contract flow against the real tUSD8 on a fork of Aevum testnet
```

Dashboard locally:

```bash
cd web
cp .env.example .env.local     # optional: a throwaway relayer key with a little tQDAY
npm run dev                    # http://localhost:3000
```

Agent from a terminal:

```bash
cd agent
cp .env.example .env           # LEASH_ADDRESS, MANDATE_ID and the key file paths
set -a; . ./.env; set +a
node src/cli.ts status
node src/cli.ts once           # one pass over the inbox, or: node src/cli.ts run
node src/owner.ts deposit 0.5  # also: withdraw, mandate, approve, reject, revoke, require-pq, revoke-all
node src/vendor.ts keygen vendor.json   # also: register, sign
```

Deploy your own copy:

```bash
cd contracts
forge script script/Deploy.s.sol --rpc-url aevum --broadcast --private-key "$(cat /path/outside/repo/deployer.key)"
```

Keys are only read from files with `chmod 600` outside the repo, never from arguments, and never printed.

## Environment variables

**Dashboard (`web/`)**

| Name | Required | Meaning |
|---|---|---|
| `RELAYER_PRIVATE_KEY` | no | Throwaway key that pays gas for `/api/relay`. It never holds tUSD8 and can't change what an agent signed. Empty turns the relayer off |

Contract, token, chain and explorer addresses are constants in `web/lib/config.ts`.

**Agent (`agent/`)**

| Name | Required | Meaning |
|---|---|---|
| `LEASH_ADDRESS` | yes | Leash contract |
| `MANDATE_ID` | yes | The mandate this agent works under |
| `AGENT_KEY_FILE` | yes | File with the agent key, `chmod 600` |
| `RELAYER_KEY_FILE` | no | Gasless mode: the agent only signs, this key relays |
| `INBOX_DIR` | no | Folder of invoice JSON files, default `./examples/inbox` |
| `STATE_FILE` | no | Where the agent remembers what it did |
| `INTERVAL_SEC` | no | Loop interval for `run`, default 30 |
| `RECORD_REFUSALS` | no | `false` skips sending requests the contract would refuse |
| `RPC_URL`, `CHAIN_ID` | no | Only for a local chain; Aevum testnet is the default |

## API

The dashboard exposes three small routes. All return JSON.

**`GET /api/health`**

```bash
curl https://leash.kutluhaneth.com/api/health
# {"ok":true,"chainId":44005,"block":4608289,"contract":"0x368F...5348","mandates":6}
```

**`GET /api/activity`** returns every Leash event, decoded: Blockscout for history plus the RPC node for the
newest blocks, so a payment shows up seconds after it lands.

```bash
curl https://leash.kutluhaneth.com/api/activity
# {"items":[{"kind":"paid","version":2,"mandateId":"6","pendingId":"4","payee":"0x5820...3f90",
#   "amount":"350000","invoiceId":"0x6ca0...","tx":"0x7189...","block":4608489,"time":1796136646}, ...]}
```

**`POST /api/relay`** submits a signed `PayIntent` and pays only the gas.

```bash
curl -X POST https://leash.kutluhaneth.com/api/relay -H 'content-type: application/json' -d '{
  "intent": { "mandateId": "6", "payee": "0x5820...3f90", "amount": "150000",
              "invoiceId": "0x...", "pqSigHash": "0x...", "nonce": "1", "deadline": "1796140000" },
  "signature": "0x...65 bytes...",
  "proof": { "publicKey": "0x...1952 bytes...", "signature": "0x...3309 bytes..." }
}'
# {"ok":true,"hash":"0x...","outcome":"Paid","attested":true,"block":4608484}
# or {"ok":true,"outcome":"Refused","reason":"PayeeNotAllowed",...}  or  {"ok":true,"outcome":"Queued","pendingId":"3",...}
```

Before sending, the relayer checks the shape and sizes, recovers the EIP-712 signer and requires it to be the
mandate's agent, rate limits by IP, by agent and globally, keeps a gas floor, and simulates the call. The
contract checks everything again, so the relayer is a convenience, not a trust point.

**Contract** (selected; full ABI in `web/lib/leash-abi.ts`)

```solidity
function deposit(uint256 amount);
function depositWithAuthorization(address from, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s);
function createMandate(Terms t, address[] payees) returns (uint256 mandateId);
function preview(uint256 mandateId, address payee, uint256 amount, bytes32 invoiceId, bytes32 pqKey) view returns (Outcome, Reason);
function pay(uint256 mandateId, address payee, uint256 amount, bytes32 invoiceId);
function payAttested(uint256 mandateId, address payee, uint256 amount, bytes32 invoiceId, bytes pqPublicKey, bytes pqSignature);
function payBySig(PayIntent intent, bytes signature, PqProof proof);
function approvePending(uint256 pendingId);
function rejectPending(uint256 pendingId);
function revoke(uint256 mandateId);
function revokeAll();
function registerPqKey(bytes publicKey);
function invoiceDigest(address billTo, address payee, uint256 amount, bytes32 invoiceId) view returns (bytes32);
```

Events: `Deposited`, `Withdrawn`, `MandateCreated`, `MandateUpdated`, `PayeeSet`, `MandateRevoked`,
`AllMandatesRevoked`, `PaymentExecuted`, `PaymentQueued`, `PaymentBlocked`, `PendingApproved`,
`PendingRejected`, `PendingExpired`, `InvoiceReset`, `PqKeyRegistered`, `MandatePqRequirementSet`,
`InvoiceAttested`.

## Deployments and live transactions

| | |
|---|---|
| Leash v2 | [`0x368F6FC3c8f918EBA24e600267781E77399f5348`](https://explorer-test.qday.info/address/0x368F6FC3c8f918EBA24e600267781E77399f5348), verified source on Blockscout |
| Deployed source | commit [`317b007`](https://github.com/kutluhaneth46/leash/tree/317b007ae099c08776ba95a499bb21ed507bd007) |
| Deploy transaction | [`0xdc32d0eb…2513`](https://explorer-test.qday.info/tx/0xdc32d0ebbc301e01af6e523d5714c3e1c219f1cee3141addd38830d238a72513), block 4605917 |
| tUSD8 | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483), 6 decimals |
| Leash v1 | [`0xECb67491f71c791f44CC7240596D94DfF875EaEe`](https://explorer-test.qday.info/address/0xECb67491f71c791f44CC7240596D94DfF875EaEe), first version without invoice attestation, its history is still on the Live page |
| Broadcast record | `contracts/broadcast/Deploy.s.sol/44005/` |

### A full run through the live dashboard

Mandate #6, created and driven entirely from https://leash.kutluhaneth.com. The agent key held no gas; the
dashboard relayer paid it.

| Step | What happened | Transaction |
|---|---|---|
| Deposit | 0.2 tUSD8 into the vault | [`0x08038e01…`](https://explorer-test.qday.info/tx/0x08038e01188d89d272793be50e9ab57393e9bcaa72ff28278f945a498fe7b062) |
| Mandate | Agent key from the browser, cap 0.5, daily budget 1, approval above 0.2, two payees | [`0x886de0d9…`](https://explorer-test.qday.info/tx/0x886de0d9ceea7835a3cd292837ef2f6091faf5c4dfd05d2994245ef23e5c0fc4) |
| Paid | Under the threshold, paid at once | [`0x8f695744…`](https://explorer-test.qday.info/tx/0x8f6957441f5b168dbf96b95a8e635de574f24271a35f354844bca90ecc1a6cb8), [`0xe943f3c3…`](https://explorer-test.qday.info/tx/0xe943f3c3aef75115fe1c88fdb7b6ff084846a9a8cf48fd60386bdb0a61389f72) |
| Queued | Above the threshold, waiting for me | [`0x7ef00357…`](https://explorer-test.qday.info/tx/0x7ef0035797f75fabf54902349c5fc05b17d2811f159d90c17cb216381e5ff125) |
| Refused | Payee not on the allowlist, recorded as `PaymentBlocked` | [`0x68b3fa8a…`](https://explorer-test.qday.info/tx/0x68b3fa8a5de32279be98fa9fedc27bbe2ef0db29c72e544ba83c5d6cb40e105b) |
| Refused | Over the per payment cap | [`0x1847b66c…`](https://explorer-test.qday.info/tx/0x1847b66cb4f43cbaa3d38479b5a5ce158bb507de609bfadf3829c31f20bbe7a2) |
| Signed invoice paid | ML-DSA-65 invoice, `InvoiceAttested` and `PaymentExecuted` in one transaction. The tampered copy was refused by the agent before signing | [`0xb0b780fc…`](https://explorer-test.qday.info/tx/0xb0b780fc3df1add44779389379c2909eada027c53a8a1d00454f83693344d3f8) |
| Approved | Policy checked again, then paid | [`0x7189f179…`](https://explorer-test.qday.info/tx/0x7189f179ff73cfa479291e3c2e10feb13331e467823711a008616616ebac2474) |
| Revoked | One transaction; the next agent pass sent nothing | [`0x2222da30…`](https://explorer-test.qday.info/tx/0x2222da302c58cf45e9751023dcb9d996c6bf4973c6eea2e49f1314acd8a97e5b) |

### The terminal agent on the same contract

| Invoice | Result | Transaction |
|---|---|---|
| Vendor keys | Two vendors registered ML-DSA-65 keys | [`0xebbb6bff…`](https://explorer-test.qday.info/tx/0xebbb6bff2d5c3057f43cd1eae670f8369085f3b5e3d35980289a124e28bce596), [`0xc268b637…`](https://explorer-test.qday.info/tx/0xc268b6377ac58d0bcfb93aa359241e1f676d4922e004e59c851059d29ce6f0bb) |
| LIVE2-001 | Paid 0.10, proof anchored | [`0x5f3b7dc9…`](https://explorer-test.qday.info/tx/0x5f3b7dc93aa9b21f8b167598f915fe229e4ad6b6ba0ed0d35b5108b19618888a) |
| LIVE2-002 | Paid 0.15 | [`0x0a788f35…`](https://explorer-test.qday.info/tx/0x0a788f35f561363f024c5aee0b32b69679630057513b8cfa925c8c773390d286) |
| LIVE2-003 | Above threshold, pending #1 | [`0x98df2cea…`](https://explorer-test.qday.info/tx/0x98df2cea7dd981b79d3e762fac83c6804808a6fb493666f1d5a486e774466b71) |
| LIVE2-004 | Refused, `PayeeNotAllowed` | [`0xb4f8d4a0…`](https://explorer-test.qday.info/tx/0xb4f8d4a021a27e240f5de6f225f7e2ab8cd21128d8de5628a7e4b5ec177f0e28) |
| LIVE2-005 | Refused, `OverPerTxCap` | [`0xbad07205…`](https://explorer-test.qday.info/tx/0xbad072057c97ea21633127a07b3afcb907caa1cdd7b7e718ac992ef596751ffb) |
| LIVE2-006 | Edited invoice, signature fails, refused by the agent, nothing sent | none |
| LIVE2-007 | Signed only mandate, no proof, refused `MissingPqProof` | [`0x673ec3ad…`](https://explorer-test.qday.info/tx/0x673ec3adc6f29cb3409dc3cd62182e1541f28d648f2872fefaec283bc17508b7) |
| LIVE2-008 | Signed only mandate, valid proof, paid | [`0xae6d5f9a…`](https://explorer-test.qday.info/tx/0xae6d5f9aa21ff67ba3669de7596410055e7fa44d0396aa61cfaa2852759a7e2b) |
| Approve pending #1 | Paid after the second check | [`0x2396802b…`](https://explorer-test.qday.info/tx/0x2396802b9f420e32c20d1d9087f13888a80c4523317723ab95089ee21eed450e) |
| Revoke mandate #2 | Agent stood down | [`0xc637d5e5…`](https://explorer-test.qday.info/tx/0xc637d5e5d4c1cf9ad18cd79736f1f2385e375fbf66001c4457c61e4fbf6c373e) |

## Security and threat model

The full threat model is in [docs/threat-model.md](docs/threat-model.md). In short:

| Threat | What stops it |
|---|---|
| Agent key leaks | It holds nothing. It can only request payments inside the mandate, to listed payees, until expiry or revoke |
| Prompt injection or a misread invoice | Amount, payee and budget limits are onchain, not in the prompt. Large amounts wait for the owner |
| Forged or edited invoice | Signed only mandates need a valid ML-DSA-65 signature from the payee's registered key |
| Invoice paid twice | Invoice ids are single use per owner, across all agents |
| Relayer tampers or replays | EIP-712 binds chain, contract, mandate, payee, amount, invoice, proof hash, nonce and deadline |
| Stale approval | Approval runs the full policy again; pendings lapse after 7 days |
| Reentrancy through the token | `nonReentrant` on every function that moves tokens, tested with a hostile token |
| Owner locked out | Withdraw always works for the owner |
| Relayer abuse | Signer must be the mandate's agent, rate limits per IP, per agent and global, gas floor, simulation first |

Slither 0.11.6 reports two findings on `Leash.sol`, both reviewed and intended: the strict equality on the day
index that resets the daily budget, and a state write after `receiveWithAuthorization`, which sits behind
`nonReentrant` and has to follow the call because it credits the measured balance change.

Privacy: the dashboard has no accounts, no analytics and no database. It reads public chain data. The browser
agent key and vendor keys stay in the browser's local storage.

## Tests

```
83 contract tests passing (unit, fuzz, invariant, reentrancy, post quantum, fork), line coverage above 98%
agent unit tests and an end to end suite on a local chain and on an Aevum fork
dashboard typecheck and production build in CI
a 22 step browser check of the live site, run against production before every release
```

* **Unit:** every rule, every refusal reason, every revert path, approvals, lapses, signatures, EIP-3009 deposits,
  attestation with and without a verifier.
* **Fuzz:** `preview` always predicts `pay`, the daily budget holds however spending is split, no other caller or
  key can move funds.
* **Invariant:** random owners, agents, payees, deposits, withdrawals, payments, approvals, rejections, revokes and
  time jumps. The vault always matches the token balance and no payment ever broke a rule.
* **Agent end to end:** eleven invoices covering every path, a day passing, approval and rejection, the kill
  switch, gasless mode, and signed, edited and missing proofs.
* **Live check:** a Playwright run with an injected test wallet over every page, wallet connect, deposit, mandate, agent run, vendor
  signing with a tampered copy, approval, proof check, revoke, mobile layout and page errors, on
  https://leash.kutluhaneth.com.

CI runs all of it on every push, plus a check that the dashboard uses exactly the ABI the contract build produces.

## Known constraints

* **ML-DSA precompile.** Not live on Aevum testnet yet, so `pqVerifier` is zero and signatures are verified off
  chain by the agent and the proof page and anchored onchain by hash. A redeploy with the precompile address
  turns on onchain verification.
* **Daily budget** resets at 00:00 UTC.
* **One token.** The vault holds tUSD8 only.
* **Relayer.** The hosted relayer is one throwaway gas key with rate limits. Anyone can run their own; the
  contract does not trust it.
* **Browser agent key.** The agent console keeps its key in local storage. That is fine for a demo; a production
  agent uses the terminal agent with a key file or a smart account session key.
* **Payee lists** are set in batches of up to 50 per call.

## Roadmap and business model

**Roadmap**

1. ML-DSA precompile verifier the day Aevum ships it, so attestation is enforced inside the transaction.
2. Agent identity with ERC-8004: mandates that point to a registered agent identity and its reputation.
3. Leash as a smart account module: the same policy engine as a session key validator, so the owner's funds stay
   in their own account.
4. Team owners: approvals by a multisig, roles for finance and engineering.
5. Vendor network: invoice signing for vendors through a hosted API and a plugin for invoicing tools.
6. Mainnet in February with QDay, starting with a small group of agent builders.

**Who pays and why**

* **Agent platforms and teams running agents** need a safe way to let them pay. Leash is an SDK plus a hosted
  dashboard and relayer. Free for testnet and small volume; a small fee per executed payment, capped, on mainnet.
* **Vendors** want to be paid by agents without disputes. Signed invoices are free to issue; a paid tier adds
  hosted keys, invoice APIs and payment reconciliation.
* **Distribution:** an MCP tool and npm package so any agent framework can call `preview` and pay through a
  mandate, the QDay mainnet builder program, and finance teams that already pay SaaS and API bills monthly.

## Repository layout

```
contracts/   Foundry: src/Leash.sol, tests (unit, fuzz, invariant, reentrancy, post quantum, fork), deploy script
agent/       TypeScript agent, owner CLI and vendor CLI on viem and @noble/post-quantum
web/         Next.js dashboard and API routes, deployed on Vercel
docs/        architecture, threat model, demo script
tools/       Shanghai opcode check for the compiled bytecode
```

## License and credits

MIT, see [LICENSE](LICENSE). Written from scratch for the QDay Aevum Builder Challenge 1, starting on 1 December
2026. Network details come from the MIT licensed QDay Aevum Starter Kit; no contract, test or app code is copied.
Libraries and their licenses are listed in [NOTICE.md](NOTICE.md).

Built by [KutluhanEth](https://x.com/kutluhaneth).

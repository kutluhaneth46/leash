# Architecture

Leash has three parts: one contract, an agent that can run in a terminal or in the browser, and a dashboard
with a small API.

```mermaid
flowchart TB
  subgraph Browser
    UI[Dashboard pages<br/>Live, Mandates, Approvals, Vault]
    AC[Agent console<br/>agent key in local storage]
    VP[Vendor page<br/>ML-DSA-65 keys in local storage]
    PC[Proof check]
  end
  subgraph Vercel
    ACT[/api/activity/]
    REL[/api/relay/]
    H[/api/health/]
  end
  subgraph chain ["Aevum testnet"]
    L[(Leash v2)]
    T[(tUSD8)]
  end
  BS[Blockscout API]
  CLI[Terminal agent, owner CLI, vendor CLI]

  UI -- wallet transactions --> L
  VP -- registerPqKey --> L
  AC -- preview, read --> L
  AC -- signed PayIntent --> REL
  REL -- payBySig --> L
  CLI -- pay or payBySig --> L
  L --> T
  ACT -- history --> BS
  ACT -- newest 900 blocks --> L
  UI --> ACT
  PC -- read InvoiceAttested --> ACT
```

## Contract: `contracts/src/Leash.sol`

* **Vault.** `deposit`, `depositWithAuthorization` (EIP-3009, credited to the signer whoever relays it) and
  `withdraw`. Balances are per owner; tokens sent without `deposit` are not credited.
* **Mandates.** `Terms { agent, perTxCap, dailyBudget, approvalThreshold, expiry, requirePqInvoice, label }` plus
  a payee allowlist. Limits are validated on create and update. Owners can update, change payees, toggle
  signed invoices only, revoke one mandate or all of them with an epoch bump.
* **Policy.** One internal function, `_policy`, answers for every request and every approval: mandate active,
  payee listed, under the cap, inside the daily budget, vault funded. `_requestReason` adds invoice
  deduplication. Refusals return a `Reason` and emit `PaymentBlocked` instead of reverting.
* **Three ways to pay.** `pay` from the agent key, `payAttested` with an ML-DSA proof, and `payBySig` where the
  agent signs an EIP-712 `PayIntent` and anyone relays it. Nonces are per agent, intents expire.
* **Approvals.** Above the threshold a request becomes a `Pending` with a 7 day life. `approvePending` runs the
  full policy again, `rejectPending` marks the invoice rejected until the owner resets it, and anyone can call `expirePending` after 7 days to make the invoice payable again.
* **Attestation.** `registerPqKey` stores the keccak hash of a 1952 byte ML-DSA-65 public key per payee.
  `invoiceDigest` is the message vendors sign. `_attest` checks key and sizes, calls `pqVerifier` when set,
  and emits `InvoiceAttested`.
* **Preview.** `preview(mandate, payee, amount, invoice, pqKey)` returns the outcome and reason the call
  would produce, so the agent never spends gas on a request it can predict.

## Agent: `agent/` and `web/app/agent`

The same loop runs in Node and in the browser:

1. Load invoices from an inbox (files in Node, a JSON box in the browser).
2. Validate locally: decimal amount, checksummed payee, currency, number.
3. Derive the invoice id from the payee and the vendor's invoice number.
4. If the invoice carries an ML-DSA-65 proof, verify it. A bad proof stops here, before anything is signed.
5. `preview` on the contract.
6. Pay: directly, or sign a `PayIntent` whose `pqSigHash` binds the proof, and hand it to a relayer.
7. Read the outcome from the receipt's events.
8. On later passes: follow pendings, retry refusals that can clear by themselves (budget, balance) once
   `preview` says they would pass, and stand down when the mandate is revoked or expired.

State is kept per mandate, so a restart never pays twice; the contract's invoice deduplication is the backstop.

## Dashboard: `web/`

Next.js 16 on Vercel. No database, no accounts, no analytics.

| Page | What it does |
|---|---|
| `/` | Intro and live totals |
| `/dashboard` | Live feed of every decision, with explorer links, v1 history toggle |
| `/mandates` | Create, inspect and revoke mandates, revoke all |
| `/approvals` | Approve or reject waiting payments |
| `/vault` | Deposit and withdraw tUSD8 |
| `/agent` | Browser agent with its own key, sample inbox, signed invoices, live log |
| `/vendor` | ML-DSA-65 keys, registration, signing, tampered copy for testing |
| `/proof` | Verify any attested payment against the chain |
| `/docs` | How it works, in short |

Wallets are found through EIP-6963. Every transaction is simulated first, so errors show up in plain language
before the wallet opens. `lib/reasons.ts` maps every contract reason and error to a sentence.

`/api/activity` merges the Blockscout log index with the newest blocks from the RPC node, caches for three
seconds, and decodes v1 and v2 events into one feed.

`/api/relay` accepts a signed `PayIntent`, checks it (shape, sizes, signer is the mandate's agent, rate limits,
gas floor, simulation) and submits `payBySig`. It holds a gas only key and can't change what was signed.

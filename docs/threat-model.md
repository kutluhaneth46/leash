# Threat model

## What Leash protects

The owner's tUSD8 in the vault, against the agent that is allowed to spend it, anyone who steals the agent's key,
anyone who feeds the agent bad input, and the relayer that carries its requests.

## Trust assumptions

* The owner's wallet is safe. It can withdraw, change and revoke everything.
* The Leash contract and tUSD8 behave as written.
* Vendors keep their ML-DSA-65 secret keys safe, the same way they would keep a signing key for their bank.
* Nothing is trusted from the agent, the relayer, the dashboard server or the invoice files.

## Threats and controls

| # | Threat | Control | Where |
|---|---|---|---|
| 1 | Agent key stolen | Key holds no funds or gas. It can only request payments inside the mandate. Owner revokes in one transaction | `createMandate`, `revoke`, `revokeAll` |
| 2 | Prompt injection makes the agent pay an attacker | Payee allowlist is onchain; an unknown address is refused and recorded | `_policy`, `PayeeNotAllowed` |
| 3 | Agent misreads an amount | Per payment cap, daily budget, approval threshold | `_policy`, `PaymentQueued` |
| 4 | Runaway loop | Daily budget across all payments of the mandate, including approvals; mandate expiry | `spentToday`, `expiry` |
| 5 | Same invoice paid twice, by one agent or two | Invoice id is single use per owner; a rejected one can be reset by the owner | `invoiceState`, `resetInvoice` |
| 6 | Forged or edited invoice | ML-DSA-65 signature over the exact payer, payee, amount and invoice, from the payee's registered key; mandates can require it | `invoiceDigest`, `_attest`, `requirePqInvoice` |
| 7 | Relayer swaps the proof or edits the request | EIP-712 binds chain, contract, mandate, payee, amount, invoice, proof hash, nonce, deadline | `payBySig`, `PayIntent` |
| 8 | Replay of an old signed request | Per agent nonces, deadline, domain separator | `payBySig` |
| 9 | Owner approves something stale | Approval runs the full policy again; pendings lapse after 7 days | `approvePending`, `PENDING_TTL` |
| 10 | Revoke ignored by a pending payment | Revoked mandates fail the policy at approval | `_isRevoked` |
| 11 | Reentrancy through a token callback | `nonReentrant` on every function that moves tokens, checks and effects first; tested with a hostile token | `LeashReentrancy.t.sol` |
| 12 | Owner locked out of funds | `withdraw` works whatever the agent does | `withdraw` |
| 13 | Relayer drained or spammed | Signer must be the mandate's agent; limits of 12 per minute per IP, 20 per agent, 90 overall; gas floor; simulation before sending | `web/app/api/relay` |
| 14 | Gasless deposit redirected | EIP-3009 deposit is always credited to the signer | `depositWithAuthorization` |
| 15 | Quantum adversary forges a classical invoice signature | Invoices are signed with ML-DSA-65 (FIPS 204), not ECDSA | `web/lib/pq.ts`, `agent/src/pq.ts` |
| 16 | Private data leak | No accounts, no analytics, no database. Agent and vendor keys stay in the browser or in `chmod 600` files | dashboard, agent |

## Residual risks

* Until Aevum's ML-DSA precompile is live, the contract checks the proof's key and sizes and anchors its hash,
  while the signature itself is verified by the agent and by anyone with the proof page. A malicious agent
  could submit a wrong signature for a listed payee; it would still be bound by every limit, and the proof
  page would show it as failing. A deployment with the precompile closes this.
* The owner's wallet is the root of trust. A smart account owner with its own recovery is on the roadmap.
* The browser agent console stores its key in local storage, which suits a demo, not production.
* The daily budget uses UTC days, so two days' budgets can be spent around midnight UTC.

## Review

Unit, fuzz, invariant and reentrancy tests cover every rule and reason, with line coverage above 98%.
Slither 0.11.6 reports two findings, both reviewed and intended (see the README).

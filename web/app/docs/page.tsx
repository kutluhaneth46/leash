import type { Metadata } from "next";
import Link from "next/link";
import { Diagram } from "@/components/Diagram";
import { LEASH, LEASH_V1, REPO, TUSD8, addrUrl } from "@/lib/config";

export const metadata: Metadata = { title: "How it works" };

const THREATS = [
  ["The agent is tricked by a prompt injection", "Invoice text is data, never instructions. Even a fully hijacked agent can only ask; the contract still enforces the cap, the budget, the payee list and the expiry."],
  ["The agent key leaks", "The key holds no money and no gas. The thief gets exactly the mandate: capped, budgeted, limited to known payees. One click revokes it."],
  ["A vendor invoice is forged or edited", "With PQ invoices on, the agent verifies the ML-DSA-65 signature over a digest that binds chain, token, owner, payee, amount and invoice id. The contract checks the key against the payee's own registration."],
  ["The relayer misbehaves", "It can only submit what the agent signed. The intent covers the proof hash, a nonce and a deadline, so it can't swap the proof, replay or delay forever."],
  ["The same bill is paid twice", "Invoice ids are bound to payee and number and tracked per owner. A second request is refused and recorded."],
  ["The owner is away", "Big payments wait. Unanswered requests lapse after 7 days, and approval rechecks every rule at that moment."],
  ["A quantum attacker forges vendor signatures", "ML-DSA-65 is a NIST post quantum standard. Proofs are anchored now and become verifiable onchain the day Aevum's ML-DSA precompile is live, with no contract change: the verifier address is set at deploy."],
] as const;

export default function Docs() {
  return (
    <div className="wrap">
      <div className="page-head">
        <div className="eyebrow">How it works</div>
        <h1 className="display">An agent that can pay, and can&apos;t go rogue.</h1>
        <p>
          Leash is a Solidity contract plus a small agent. The owner keeps the money and the rules; the agent only asks. Here is
          the whole system on one page.
        </p>
      </div>
      <div className="card">
        <Diagram />
      </div>

      <div className="grid g2" style={{ marginTop: 18 }}>
        <div className="card">
          <h3 className="display">The flow</h3>
          <ol className="muted" style={{ paddingLeft: 20, margin: 0 }}>
            <li>The owner deposits tUSD8 into the vault and creates a mandate for an agent key.</li>
            <li>An invoice arrives. The agent checks its shape, who it is billed to and, if signed, its ML-DSA-65 signature.</li>
            <li>The agent asks Leash for a preview, signs an EIP-712 PayIntent and hands it to the relayer.</li>
            <li>Leash decides: pay now, queue for approval above the line, or refuse with a reason. All three are events.</li>
            <li>The owner approves or rejects queued payments, changes limits, or revokes. Revoke takes effect on the next block.</li>
          </ol>
        </div>
        <div className="card pq">
          <h3 className="display">The QDay angle</h3>
          <p className="muted">
            Aevum is building toward a world where elliptic curve signatures can be broken. Leash brings that to payments: each
            vendor links an ML-DSA-65 key to its payout address, invoices are signed over a digest the contract defines, and the
            proof is anchored with the payment. An owner can make signed invoices mandatory.
          </p>
          <p className="muted" style={{ marginBottom: 0 }}>
            Today the agent and this site verify signatures (the Aevum precompile is not live on testnet yet). The contract
            already calls a verifier address with the precompile&apos;s documented input, so a redeploy pointed at it makes every
            check onchain.
          </p>
        </div>
      </div>

      <h2 className="display" style={{ fontSize: 28, marginTop: 40 }}>
        Threat model
      </h2>
      <div className="grid g2">
        {THREATS.map(([t, d]) => (
          <div className="card" key={t}>
            <h3>{t}</h3>
            <p className="muted" style={{ margin: 0 }}>
              {d}
            </p>
          </div>
        ))}
      </div>

      <h2 className="display" style={{ fontSize: 28, marginTop: 40 }}>
        Try it in two minutes
      </h2>
      <div className="grid g3">
        <div className="card step">
          <div className="n">1</div>
          <h3>Get testnet tokens</h3>
          <p className="muted">Add Aevum testnet with the Connect button, then get tQDAY and tUSD8 from the faucet.</p>
        </div>
        <div className="card step">
          <div className="n">2</div>
          <h3>Fund and set a leash</h3>
          <p className="muted">
            Deposit in <Link href="/vault">Vault</Link>, then open the <Link href="/agent">Agent console</Link> and create a mandate for its key.
          </p>
        </div>
        <div className="card step">
          <div className="n">3</div>
          <h3>Run the agent</h3>
          <p className="muted">
            Press Run. Watch it pay, queue and get refused. Approve in <Link href="/approvals">Approvals</Link>, then revoke.
          </p>
        </div>
      </div>

      <div className="card" style={{ marginTop: 18 }}>
        <h3 className="display">Addresses (Aevum testnet, chain 44005)</h3>
        <dl className="kv mono" style={{ fontSize: 13.5 }}>
          <dt>Leash v2</dt>
          <dd>
            <a href={addrUrl(LEASH)} target="_blank" rel="noreferrer">
              {LEASH}
            </a>
          </dd>
          <dt>Leash v1</dt>
          <dd>
            <a href={addrUrl(LEASH_V1)} target="_blank" rel="noreferrer">
              {LEASH_V1}
            </a>
          </dd>
          <dt>tUSD8</dt>
          <dd>
            <a href={addrUrl(TUSD8)} target="_blank" rel="noreferrer">
              {TUSD8}
            </a>
          </dd>
        </dl>
        <p className="muted" style={{ marginBottom: 0 }}>
          Full docs, tests, the agent CLI and the security notes are in the{" "}
          <a href={REPO} target="_blank" rel="noreferrer">
            GitHub repository
          </a>
          .
        </p>
      </div>
    </div>
  );
}

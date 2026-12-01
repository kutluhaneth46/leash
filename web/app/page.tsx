import Link from "next/link";
import { LiveStats } from "@/components/LiveStats";
import { LEASH, addrUrl, REPO } from "@/lib/config";

const RULES = [
  ["$", "Per payment cap", "No single payment can go above the cap you set."],
  ["24", "Daily budget", "A hard ceiling for each day. The agent cannot borrow from tomorrow."],
  ["✋", "Approval line", "Anything above it waits for your click. Nothing moves until you approve."],
  ["✓", "Payee allow list", "Only vendors you named can be paid. A stranger's invoice is refused."],
  ["⏱", "Expiry", "Every mandate ends on a date you choose, at most a year out."],
  ["✕", "Instant revoke", "Cut one leash, or all of them in one transaction with the kill switch."],
] as const;

const TILES = [
  ["/dashboard", "Live activity", "Every payment, approval and refusal, read from the contract as it happens."],
  ["/mandates", "Mandates", "Give an agent a budget, a payee list and an end date. Revoke it any time."],
  ["/approvals", "Approvals", "Payments above your line wait here for a yes or a no."],
  ["/vault", "Vault", "The money agents can draw from. Top it up or take it back."],
  ["/agent", "Agent console", "Run a gasless agent in your browser and watch the contract decide."],
  ["/vendor", "Vendor tools", "Make a post quantum key, register it and sign invoices with ML-DSA-65."],
] as const;

export default function Home() {
  return (
    <>
      <section className="hero wrap">
        <div className="eyebrow">
          <span className="live-dot" style={{ marginRight: 10 }} />
          Live on Aevum testnet · post quantum ready
        </div>
        <h1 className="display">
          Put your payment agent on a <em>leash</em>.
        </h1>
        <p className="lead">
          Leash lets an agent pay your invoices from a vault on Aevum, but only inside limits you write onchain. It can never
          spend more than you allow, pay someone you did not approve, or keep going after you say stop. Every decision it asks
          for, even a refusal, is recorded on the chain.
        </p>
        <div className="row">
          <Link href="/dashboard" className="btn primary big">
            Open the live dashboard
          </Link>
          <Link href="/agent" className="btn ghost big">
            Try the agent
          </Link>
          <Link href="/docs" className="btn ghost big hide-sm">
            How it works
          </Link>
        </div>
      </section>

      <section className="wrap">
        <LiveStats />
      </section>

      <section className="wrap" style={{ marginTop: 70 }}>
        <div className="eyebrow">Three steps</div>
        <h2 className="display" style={{ fontSize: 36, margin: "0 0 30px" }}>
          You set the rules. The contract enforces them.
        </h2>
        <div className="grid g3">
          <div className="card step">
            <div className="n">1</div>
            <h3>You write a mandate</h3>
            <p className="muted">
              Pick the agent, a cap per payment, a daily budget, an approval line, the vendors it may pay and an end date. It is
              one transaction from your wallet.
            </p>
          </div>
          <div className="card step">
            <div className="n">2</div>
            <h3>The agent asks, Leash decides</h3>
            <p className="muted">
              The agent reads invoices and asks to pay. The contract pays, sends it to you for approval, or refuses with a
              reason. The agent key holds no gas and no money.
            </p>
          </div>
          <div className="card step">
            <div className="n">3</div>
            <h3>You stay in charge</h3>
            <p className="muted">
              Approve or reject big payments, change limits, or revoke in one click. A revoke works on the very next block, even
              for payments already waiting.
            </p>
          </div>
        </div>
      </section>

      <section className="wrap" style={{ marginTop: 70 }}>
        <div className="grid g2" style={{ alignItems: "start" }}>
          <div>
            <div className="eyebrow">The leash, rule by rule</div>
            <h2 className="display" style={{ fontSize: 36, margin: "0 0 24px" }}>
              Least privilege, enforced in Solidity.
            </h2>
            <div className="grid" style={{ gap: 18 }}>
              {RULES.map(([ic, t, d]) => (
                <div className="rule" key={t}>
                  <div className="ic">{ic}</div>
                  <div>
                    <b>{t}</b>
                    <div className="muted">{d}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="card pq" style={{ marginTop: 8 }}>
            <div className="eyebrow" style={{ color: "var(--pq)" }}>
              Ready for QDay
            </div>
            <h2 className="display" style={{ fontSize: 30, margin: "0 0 12px" }}>
              Invoices signed with post quantum keys.
            </h2>
            <p className="muted">
              A quantum computer could one day forge the signatures most wallets use today. Leash lets each vendor register an
              ML-DSA-65 key (FIPS 204) and sign its invoices with it. An owner can require signed invoices for a mandate.
            </p>
            <p className="muted">
              The agent checks every signature before it spends. The contract checks the key, binds the proof to the payment
              and anchors it onchain, and it calls Aevum&apos;s ML-DSA precompile as soon as that ships. Anyone can verify a
              proof in the browser.
            </p>
            <div className="row" style={{ marginTop: 14 }}>
              <Link href="/vendor" className="btn primary">
                Sign an invoice
              </Link>
              <Link href="/proof" className="btn ghost">
                Check a proof
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="wrap" style={{ marginTop: 70 }}>
        <div className="eyebrow">Explore</div>
        <div className="grid g3">
          {TILES.map(([href, t, d]) => (
            <Link href={href} className="card tile" key={href}>
              <h3 className="display">{t}</h3>
              <div className="muted">{d}</div>
              <span className="go">Open →</span>
            </Link>
          ))}
        </div>
        <p className="dim" style={{ marginTop: 26, fontSize: 14 }}>
          Contract{" "}
          <a href={addrUrl(LEASH)} target="_blank" rel="noreferrer" className="mono">
            {LEASH}
          </a>{" "}
          on Aevum testnet, verified source on the explorer. Code on{" "}
          <a href={REPO} target="_blank" rel="noreferrer">
            GitHub
          </a>
          .
        </p>
      </section>
    </>
  );
}

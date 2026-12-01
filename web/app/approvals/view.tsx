"use client";
import { useActivity, useLeashState, type PendingView } from "@/lib/hooks";
import { useWallet } from "@/lib/wallet";
import { LEASH, addrUrl } from "@/lib/config";
import { leashAbi } from "@/lib/leash-abi";
import { ago, labelText, same, short, usd } from "@/lib/format";
import { Connect } from "@/components/Header";

const TTL = 7 * 86400;

export function ApprovalsView() {
  const { data } = useActivity();
  const { mandates, pendings } = useLeashState(data?.items);
  const w = useWallet();
  const ownerOf = (p: PendingView) => mandates?.find((m) => m.id === p.mandateId)?.owner;
  const labelOf = (p: PendingView) => labelText(mandates?.find((m) => m.id === p.mandateId)?.label);
  const waiting = (pendings ?? []).filter((p) => p.status === "Waiting");
  const done = (pendings ?? []).filter((p) => p.status !== "Waiting");
  // which invoice does a request belong to? the queued event carries the same invoice id
  const attested = new Set((data?.items ?? []).filter((x) => x.kind === "attested").map((x) => x.invoiceId));

  return (
    <div className="wrap">
      <div className="page-head">
        <div className="eyebrow">Approvals</div>
        <h1 className="display">Big payments wait for you.</h1>
        <p>
          When an agent asks for more than a mandate&apos;s approval line, the money stays in your vault and the request lands
          here. Approve it and Leash checks every rule again before paying. Reject it and that invoice can&apos;t be paid again.
        </p>
      </div>
      {!w.address && (
        <div className="notice spread" style={{ marginBottom: 18 }}>
          <span>Connect the owner wallet to approve or reject. Anyone can see the queue.</span>
          <Connect />
        </div>
      )}
      <h2 className="display" style={{ fontSize: 24 }}>
        Waiting <span className="t-queued">({pendings ? waiting.length : "…"})</span>
      </h2>
      {!pendings ? (
        <div className="card">
          <div className="skeleton" />
        </div>
      ) : waiting.length === 0 ? (
        <div className="card empty">Nothing is waiting. Agents are inside their limits.</div>
      ) : (
        <div className="grid g2">
          {waiting.map((p) => {
            const mine = same(ownerOf(p), w.address);
            const left = p.createdAt + TTL - Date.now() / 1000;
            return (
              <div className="card hot" key={p.id.toString()} data-testid={`pending-${p.id}`}>
                <div className="spread">
                  <span className="pill t-queued">Request #{p.id.toString()}</span>
                  {attested.has(p.invoiceId) && <span className="pill t-pq">PQ signed invoice</span>}
                </div>
                <div className="display" style={{ fontSize: 40, fontWeight: 800, margin: "10px 0 0" }}>
                  {usd(p.amount)} <span style={{ fontSize: 18 }} className="muted">tUSD8</span>
                </div>
                <dl className="kv" style={{ marginTop: 10 }}>
                  <dt>To</dt>
                  <dd>
                    <a className="mono" href={addrUrl(p.payee)} target="_blank" rel="noreferrer">
                      {short(p.payee)}
                    </a>
                  </dd>
                  <dt>Mandate</dt>
                  <dd>
                    #{p.mandateId.toString()} {labelOf(p)}
                  </dd>
                  <dt>Asked</dt>
                  <dd>{ago(p.createdAt)}</dd>
                  <dt>Lapses in</dt>
                  <dd>{left > 0 ? `${Math.ceil(left / 86400)} days` : "lapsed"}</dd>
                </dl>
                {mine ? (
                  <div className="row" style={{ marginTop: 16 }}>
                    <button
                      className="btn ok"
                      disabled={!!w.busy}
                      data-testid={`approve-${p.id}`}
                      onClick={() =>
                        w.send({ address: LEASH, abi: leashAbi, functionName: "approvePending", args: [p.id], label: `Approve #${p.id}`, done: `Approved. ${usd(p.amount)} tUSD8 paid.` })
                      }
                    >
                      Approve and pay
                    </button>
                    <button
                      className="btn danger"
                      disabled={!!w.busy}
                      data-testid={`reject-${p.id}`}
                      onClick={() => w.send({ address: LEASH, abi: leashAbi, functionName: "rejectPending", args: [p.id], label: `Reject #${p.id}`, done: "Rejected. Nothing was paid." })}
                    >
                      Reject
                    </button>
                  </div>
                ) : (
                  <p className="dim" style={{ fontSize: 13.5, marginBottom: 0 }}>
                    Only the owner {short(ownerOf(p))} can decide.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <h2 className="display" style={{ fontSize: 24, marginTop: 40 }}>
        Decided
      </h2>
      <div className="card">
        {done.length === 0 ? (
          <div className="empty">No decisions yet.</div>
        ) : (
          <ul className="feed">
            {done.map((p) => (
              <li key={p.id.toString()}>
                <span>
                  <span className={`pill ${p.status === "Approved" ? "t-paid" : p.status === "Rejected" ? "t-refused" : "t-off"}`}>{p.status}</span>
                </span>
                <div>
                  <div className="what">
                    Request #{p.id.toString()} to {short(p.payee)}
                  </div>
                  <div className="meta">
                    mandate #{p.mandateId.toString()} · asked {ago(p.createdAt)}
                  </div>
                </div>
                <div className="amt">{usd(p.amount)}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

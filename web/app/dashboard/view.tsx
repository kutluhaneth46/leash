"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useActivity, useLeashState } from "@/lib/hooks";
import { Feed } from "@/components/Feed";
import { summarize } from "@/components/LiveStats";
import { labelText, short, until, usd } from "@/lib/format";
import { addrUrl, LEASH, LEASH_V1 } from "@/lib/config";

const FILTERS = [
  ["all", "Everything"],
  ["paid", "Paid"],
  ["queued", "Waiting"],
  ["refused", "Refused"],
  ["attested", "PQ proofs"],
  ["control", "Owner actions"],
] as const;
const CONTROL = new Set(["mandate", "updated", "revoked", "revokedAll", "payee", "pqRequired", "approved", "rejected", "deposit", "withdraw", "pqKey", "reset", "lapsed"]);

export function DashboardView() {
  const [v1, setV1] = useState(false);
  const [f, setF] = useState<(typeof FILTERS)[number][0]>("all");
  const { data, error } = useActivity(v1);
  const { mandates, pendings } = useLeashState(data?.items);
  const items = useMemo(() => {
    const xs = data?.items ?? [];
    if (f === "all") return xs;
    if (f === "control") return xs.filter((x) => CONTROL.has(x.kind));
    return xs.filter((x) => x.kind === f);
  }, [data, f]);
  const s = data ? summarize(data.items) : null;
  const waiting = pendings?.filter((p) => p.status === "Waiting") ?? [];
  const active = mandates?.filter((m) => m.active) ?? [];

  return (
    <div className="wrap">
      <div className="page-head spread" style={{ alignItems: "flex-end" }}>
        <div>
          <div className="eyebrow">
            <span className="live-dot" style={{ marginRight: 10 }} />
            Live from Aevum
          </div>
          <h1 className="display">Everything the agents asked for.</h1>
          <p>
            Read straight from the Leash contract every few seconds. Paid, waiting and refused requests all leave a record, so
            nothing an agent does is hidden from you.
          </p>
        </div>
        <div className="dim" style={{ fontSize: 13.5, textAlign: "right" }}>
          {data ? (
            <>
              Block {data.head.toLocaleString("en-US")} · source {data.source}
            </>
          ) : error ? (
            <span className="t-refused">{error}</span>
          ) : (
            "Loading…"
          )}
        </div>
      </div>

      <div className="grid g4">
        <div className="card stat">
          <div className="k">Paid</div>
          <div className="v t-paid">{s ? usd(s.total) : "…"}</div>
          <div className="s">tUSD8 in {s?.paid ?? "…"} payments</div>
        </div>
        <div className="card stat">
          <div className="k">Waiting for you</div>
          <div className="v t-queued">{pendings ? waiting.length : "…"}</div>
          <div className="s">
            <Link href="/approvals">Open approvals</Link>
          </div>
        </div>
        <div className="card stat">
          <div className="k">Refused</div>
          <div className="v t-refused">{s?.refused ?? "…"}</div>
          <div className="s">blocked by the contract</div>
        </div>
        <div className="card stat">
          <div className="k">PQ proofs anchored</div>
          <div className="v t-pq">{s?.attested ?? "…"}</div>
          <div className="s">ML-DSA-65 signed invoices</div>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr)", marginTop: 18, gap: 18 }} id="dash-grid">
        <div className="card">
          <div className="spread" style={{ marginBottom: 10 }}>
            <div className="chips">
              {FILTERS.map(([k, label]) => (
                <button key={k} className={`chip ${f === k ? "on" : ""}`} onClick={() => setF(k)}>
                  {label}
                </button>
              ))}
            </div>
            <label className="check" style={{ fontSize: 13.5 }}>
              <input type="checkbox" checked={v1} onChange={(e) => setV1(e.target.checked)} />
              Include v1 history
            </label>
          </div>
          {!data && !error ? (
            <div className="stack">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="skeleton" />
              ))}
            </div>
          ) : (
            <Feed items={items} empty="No events match this filter yet." />
          )}
        </div>
        <div className="stack">
          <div className="card">
            <h3 className="display">Active mandates</h3>
            {!mandates ? (
              <div className="skeleton" />
            ) : active.length === 0 ? (
              <p className="muted">No active mandates.</p>
            ) : (
              active.slice(0, 5).map((m) => {
                const pct = m.dailyBudget ? Number((m.spentToday * 100n) / m.dailyBudget) : 0;
                return (
                  <div key={m.id.toString()} style={{ padding: "12px 0", borderBottom: "1px solid var(--line)" }}>
                    <div className="spread">
                      <b>
                        #{m.id.toString()} {labelText(m.label) || "Mandate"}
                      </b>
                      {m.requirePqInvoice && <span className="pill t-pq">PQ only</span>}
                    </div>
                    <div className="dim" style={{ fontSize: 13 }}>
                      agent {short(m.agent)} · {until(m.expiry)}
                    </div>
                    <div className="meter" style={{ margin: "8px 0 4px" }}>
                      <i style={{ width: `${Math.min(100, pct)}%` }} />
                    </div>
                    <div className="dim" style={{ fontSize: 13 }}>
                      {usd(m.spentToday)} of {usd(m.dailyBudget)} tUSD8 spent today
                    </div>
                  </div>
                );
              })
            )}
            <Link href="/mandates" className="btn ghost small" style={{ marginTop: 12 }}>
              Manage mandates
            </Link>
          </div>
          <div className="card">
            <h3 className="display">Contracts</h3>
            <dl className="kv">
              <dt>Leash v2</dt>
              <dd>
                <a className="mono" href={addrUrl(LEASH)} target="_blank" rel="noreferrer">
                  {short(LEASH)}
                </a>
              </dd>
              <dt>Leash v1</dt>
              <dd>
                <a className="mono" href={addrUrl(LEASH_V1)} target="_blank" rel="noreferrer">
                  {short(LEASH_V1)}
                </a>
              </dd>
              <dt>Network</dt>
              <dd>Aevum testnet · 44005</dd>
            </dl>
            <p className="dim" style={{ fontSize: 13, marginBottom: 0 }}>
              v1 ran the first live payments. v2 adds post quantum invoices and is the one this site writes to.
            </p>
          </div>
        </div>
      </div>
      <style>{`@media (max-width: 900px) { #dash-grid { grid-template-columns: 1fr !important; } }`}</style>
    </div>
  );
}

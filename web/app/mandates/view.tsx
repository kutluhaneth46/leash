"use client";
import { useEffect, useState } from "react";
import { getAddress, isAddress, stringToHex, type Address } from "viem";
import { useActivity, useLeashState, type MandateView } from "@/lib/hooks";
import { useWallet } from "@/lib/wallet";
import { LEASH, addrUrl, publicClient } from "@/lib/config";
import { leashAbi } from "@/lib/leash-abi";
import { labelText, parseUsd, same, short, until, usd } from "@/lib/format";
import { Gate } from "@/components/Gate";

export function MandatesView() {
  const { data } = useActivity();
  const { mandates, error } = useLeashState(data?.items);
  const w = useWallet();
  const [mine, setMine] = useState(false);
  const list = (mandates ?? []).filter((m) => !mine || same(m.owner, w.address));
  const ownsAny = (mandates ?? []).some((m) => same(m.owner, w.address) && m.active);

  return (
    <div className="wrap">
      <div className="page-head">
        <div className="eyebrow">Mandates</div>
        <h1 className="display">Each agent gets a leash, not your keys.</h1>
        <p>
          A mandate says which agent may spend, how much per payment and per day, when you want to approve, who it may pay and
          until when. The contract checks all of it on every request.
        </p>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1.25fr) minmax(0, 1fr)", gap: 18 }} id="m-grid">
        <div className="stack">
          <div className="spread">
            <h2 className="display" style={{ margin: 0, fontSize: 24 }}>
              All mandates
            </h2>
            <div className="row">
              {w.address && (
                <label className="check" style={{ fontSize: 14 }}>
                  <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine
                </label>
              )}
              {ownsAny && (
                <button
                  className="btn danger small"
                  disabled={!!w.busy}
                  data-testid="revoke-all"
                  onClick={() => {
                    if (confirm("Revoke every mandate you own in one transaction? This can't be undone."))
                      w.send({ address: LEASH, abi: leashAbi, functionName: "revokeAll", label: "Kill switch", done: "Every mandate you own is revoked" });
                  }}
                >
                  Kill switch: revoke all
                </button>
              )}
            </div>
          </div>
          {error && <div className="notice bad">Could not read mandates: {error}</div>}
          {!mandates ? (
            <div className="card">
              <div className="skeleton" />
            </div>
          ) : list.length === 0 ? (
            <div className="card empty">No mandates yet. Create the first one.</div>
          ) : (
            list.map((m) => <MandateCard key={m.id.toString()} m={m} />)
          )}
        </div>
        <div>
          <CreateMandate />
        </div>
      </div>
      <style>{`@media (max-width: 900px) { #m-grid { grid-template-columns: 1fr !important; } }`}</style>
    </div>
  );
}

function MandateCard({ m }: { m: MandateView }) {
  const w = useWallet();
  const owner = same(m.owner, w.address);
  const [payee, setPayee] = useState("");
  const pct = m.dailyBudget ? Number((m.spentToday * 100n) / m.dailyBudget) : 0;
  const status = m.active ? ["Active", "t-paid"] : m.revoked ? ["Revoked", "t-refused"] : m.expiry * 1000 < Date.now() ? ["Expired", "t-off"] : ["Revoked by kill switch", "t-refused"];
  return (
    <div className={`card ${m.active ? "" : ""}`} data-testid={`mandate-${m.id}`} style={{ opacity: m.active ? 1 : 0.72 }}>
      <div className="spread">
        <div>
          <h3 className="display" style={{ fontSize: 21 }}>
            #{m.id.toString()} {labelText(m.label) || "Mandate"}
          </h3>
          <div className="dim" style={{ fontSize: 13.5 }}>
            owner{" "}
            <a className="mono" href={addrUrl(m.owner)} target="_blank" rel="noreferrer">
              {short(m.owner)}
            </a>
            {owner && " (you)"} · agent{" "}
            <a className="mono" href={addrUrl(m.agent)} target="_blank" rel="noreferrer">
              {short(m.agent)}
            </a>
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {m.requirePqInvoice && <span className="pill t-pq">Signed invoices only</span>}
          <span className={`pill ${status[1]}`}>{status[0]}</span>
        </div>
      </div>
      <div className="grid g4" style={{ marginTop: 14, gap: 10 }}>
        <Mini k="Per payment" v={usd(m.perTxCap)} />
        <Mini k="Per day" v={usd(m.dailyBudget)} />
        <Mini k="Approve above" v={usd(m.approvalThreshold)} />
        <Mini k="Ends" v={m.active ? until(m.expiry) : new Date(m.expiry * 1000).toLocaleDateString("en-GB")} />
      </div>
      <div className="meter" style={{ margin: "14px 0 6px" }}>
        <i style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <div className="spread dim" style={{ fontSize: 13.5 }}>
        <span>
          {usd(m.spentToday)} of {usd(m.dailyBudget)} tUSD8 spent today
        </span>
        <span>{usd(m.totalSpent)} tUSD8 all time</span>
      </div>
      <div style={{ marginTop: 12, fontSize: 14 }}>
        <span className="dim">May pay: </span>
        {m.payees.length ? m.payees.map((p) => (
          <span key={p} className="mono" style={{ marginRight: 10 }}>
            {short(p)}
          </span>
        )) : <span className="dim">loading payees…</span>}
      </div>
      {owner && m.active && (
        <div className="row" style={{ marginTop: 16, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
          <button
            className="btn danger small"
            disabled={!!w.busy}
            data-testid={`revoke-${m.id}`}
            onClick={() =>
              w.send({ address: LEASH, abi: leashAbi, functionName: "revoke", args: [m.id], label: `Revoke #${m.id}`, done: `Mandate #${m.id} is revoked. The agent can no longer spend.` })
            }
          >
            Revoke now
          </button>
          <button
            className="btn ghost small"
            disabled={!!w.busy}
            onClick={() =>
              w.send({
                address: LEASH,
                abi: leashAbi,
                functionName: "setRequirePqInvoice",
                args: [m.id, !m.requirePqInvoice],
                label: m.requirePqInvoice ? "Allow unsigned invoices" : "Require signed invoices",
              })
            }
          >
            {m.requirePqInvoice ? "Allow unsigned invoices" : "Require PQ signed invoices"}
          </button>
          <input className="i" style={{ width: 210, marginTop: 0, padding: "8px 10px", fontSize: 13.5 }} placeholder="0x… payee to add" value={payee} onChange={(e) => setPayee(e.target.value.trim())} />
          <button
            className="btn ghost small"
            disabled={!!w.busy || !isAddress(payee)}
            onClick={async () => {
              const r = await w.send({ address: LEASH, abi: leashAbi, functionName: "setPayees", args: [m.id, [getAddress(payee)], true], label: "Add payee" });
              if (r) setPayee("");
            }}
          >
            Add payee
          </button>
        </div>
      )}
    </div>
  );
}

function Mini({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ background: "rgba(255,255,255,0.03)", borderRadius: 12, padding: "10px 12px", border: "1px solid var(--line)" }}>
      <div className="dim" style={{ fontSize: 12 }}>
        {k}
      </div>
      <div style={{ fontWeight: 800 }}>{v}</div>
    </div>
  );
}

function CreateMandate() {
  const w = useWallet();
  const [agent, setAgent] = useState("");
  const [label, setLabel] = useState("Cloud bills agent");
  const [cap, setCap] = useState("0.5");
  const [budget, setBudget] = useState("1");
  const [line, setLine] = useState("0.2");
  const [days, setDays] = useState("7");
  const [payees, setPayees] = useState("");
  const [pq, setPq] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const a = q.get("agent");
    if (a && isAddress(a)) setAgent(a);
    const p = q.get("payees");
    if (p) setPayees(p.split(",").join("\n"));
  }, []);

  async function submit() {
    setErr(null);
    if (!isAddress(agent)) return setErr("The agent address is not valid.");
    const c = parseUsd(cap), b = parseUsd(budget), l = parseUsd(line);
    if (c === null || b === null || l === null) return setErr("Amounts must be numbers like 0.5, with at most 6 decimals.");
    if (c === 0n) return setErr("The per payment cap must be above zero.");
    if (b < c) return setErr("The daily budget must be at least the per payment cap.");
    if (l > c) return setErr("The approval line can't be above the per payment cap. Set it equal to the cap to never ask.");
    const d = Number(days);
    if (!(d > 0 && d <= 365)) return setErr("Pick between 1 and 365 days.");
    const list = payees.split(/[\s,]+/).filter(Boolean);
    if (!list.length) return setErr("Add at least one payee the agent may pay.");
    const bad = list.find((p) => !isAddress(p));
    if (bad) return setErr(`${bad} is not an address.`);
    if (same(agent, w.address)) return setErr("Use a separate key for the agent, not your own wallet.");
    const head = await publicClient.getBlock();
    const r = await w.send({
      address: LEASH,
      abi: leashAbi,
      functionName: "createMandate",
      args: [
        {
          agent: getAddress(agent),
          perTxCap: c,
          dailyBudget: b,
          approvalThreshold: l,
          expiry: head.timestamp + BigInt(Math.round(d * 86400)),
          requirePqInvoice: pq,
          label: stringToHex(label.slice(0, 31), { size: 32 }),
        },
        list.map((p) => getAddress(p) as Address),
      ],
      label: "Create mandate",
      done: "Mandate created. The agent can now spend inside it.",
    });
    if (r) setPayees("");
  }

  return (
    <div className="card hot" style={{ position: "sticky", top: 90 }}>
      <h2 className="display" style={{ margin: "0 0 4px", fontSize: 24 }}>
        New mandate
      </h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Amounts are in tUSD8. Payments come out of your vault.
      </p>
      <Gate why="You sign the mandate with your own wallet, so you are its owner and the only one who can change or revoke it.">
        <div className="stack">
          <label className="f">
            Agent address
            <span className="hint">The key your agent signs with. The Agent console shows one you can use.</span>
            <input className="i mono" value={agent} onChange={(e) => setAgent(e.target.value.trim())} placeholder="0x…" data-testid="m-agent" />
          </label>
          <label className="f">
            Name
            <input className="i" value={label} maxLength={31} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <div className="grid g3" style={{ gap: 10 }}>
            <label className="f">
              Per payment
              <input className="i" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} data-testid="m-cap" />
            </label>
            <label className="f">
              Per day
              <input className="i" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} data-testid="m-budget" />
            </label>
            <label className="f">
              Approve above
              <input className="i" inputMode="decimal" value={line} onChange={(e) => setLine(e.target.value)} data-testid="m-line" />
            </label>
          </div>
          <label className="f">
            Lasts for (days)
            <input className="i" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
          <label className="f">
            Payees it may pay
            <span className="hint">One address per line.</span>
            <textarea className="i" value={payees} onChange={(e) => setPayees(e.target.value)} placeholder="0x…" style={{ minHeight: 90 }} data-testid="m-payees" />
          </label>
          <label className="check">
            <input type="checkbox" checked={pq} onChange={(e) => setPq(e.target.checked)} />
            <span>
              Only pay invoices signed with ML-DSA-65
              <span className="dim" style={{ display: "block", fontWeight: 500, fontSize: 13 }}>
                Each payee must register a post quantum key first.
              </span>
            </span>
          </label>
          {err && <div className="notice bad">{err}</div>}
          <button className="btn primary" style={{ width: "100%" }} disabled={!!w.busy} onClick={submit} data-testid="m-create">
            {w.busy === "Create mandate" ? "Creating…" : "Create mandate"}
          </button>
        </div>
      </Gate>
    </div>
  );
}

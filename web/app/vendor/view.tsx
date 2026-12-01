"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { useWallet } from "@/lib/wallet";
import { useActivity, useLeashState, useLocal } from "@/lib/hooks";
import { LEASH, publicClient } from "@/lib/config";
import { leashAbi } from "@/lib/leash-abi";
import { pqKeygen, pqKeyHash, pqSign, pqVerify, type PqKeys } from "@/lib/pq";
import { parseInvoice } from "@/lib/invoice";
import { parseUsd, same, short } from "@/lib/format";
import { Connect } from "@/components/Header";

export function VendorView() {
  const w = useWallet();
  const [keys, setKeys] = useLocal<PqKeys | null>("leash.pqKeys", null);
  const [registered, setRegistered] = useState<Hex | null>(null);
  const [making, setMaking] = useState(false);
  const { data } = useActivity();
  const { mandates } = useLeashState(data?.items);

  const [payee, setPayee] = useState("");
  const [billTo, setBillTo] = useState("");
  const [number, setNumber] = useState("");
  const [vendor, setVendor] = useState("Northwind Hosting");
  const [amount, setAmount] = useState("0.15");
  const [memo, setMemo] = useState("Managed database, December");
  const [out, setOut] = useState<object | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [, setInbox] = useLocal<object[]>("leash.signedInvoices", []);

  useEffect(() => {
    if (w.address && !payee) setPayee(w.address);
  }, [w.address, payee]);
  useEffect(() => setNumber(`NW-${Date.now().toString(36).toUpperCase()}`), []);

  const myHash = useMemo(() => (keys ? pqKeyHash(keys.publicKey) : null), [keys]);
  const who = isAddress(payee) ? (getAddress(payee) as Address) : undefined;

  useEffect(() => {
    if (!who) return setRegistered(null);
    let live = true;
    const load = () =>
      publicClient
        .readContract({ address: LEASH, abi: leashAbi, functionName: "pqKeyHash", args: [who] })
        .then((h) => live && setRegistered(h as Hex))
        .catch(() => {});
    load();
    window.addEventListener("leash:refresh", load);
    return () => {
      live = false;
      window.removeEventListener("leash:refresh", load);
    };
  }, [who]);

  // owners whose mandates may pay this payee, to pick who the invoice is for
  const owners = useMemo(() => {
    const s = new Set<string>();
    for (const m of mandates ?? []) if (m.active && m.payees.some((p) => same(p, who))) s.add(m.owner);
    return [...s];
  }, [mandates, who]);
  const billToFinal = billTo || owners[0] || "";

  const isRegistered = registered && myHash && registered.toLowerCase() === myHash.toLowerCase();
  const otherKey = registered && !/^0x0+$/.test(registered) && !isRegistered;

  function makeKey() {
    if (keys && !confirm("Replace your current post quantum key in this browser?")) return;
    setMaking(true);
    setTimeout(() => {
      setKeys(pqKeygen());
      setMaking(false);
    }, 30);
  }

  async function register() {
    if (!keys) return;
    if (!same(w.address, who)) {
      w.toast({ tone: "bad", title: "Connect the payout wallet", body: "The key is registered for the wallet that sends this transaction, so use the address invoices are paid to." });
      return;
    }
    await w.send({ address: LEASH, abi: leashAbi, functionName: "registerPqKey", args: [keys.publicKey], label: "Register ML-DSA key", done: "Your post quantum key is registered onchain" });
  }

  async function sign(tamper = false) {
    setErr(null);
    setOut(null);
    if (!keys) return setErr("Make a key first.");
    if (!who) return setErr("Payee is not an address.");
    if (!isAddress(billToFinal)) return setErr("Pick who the invoice is for (the mandate owner's address).");
    if (!parseUsd(amount)) return setErr("Amount must be a number like 0.15.");
    const raw = { number: number.trim(), vendor: vendor.trim(), payee: who, amount: amount.trim(), currency: "tUSD8", memo, billTo: getAddress(billToFinal) };
    const p = parseInvoice(raw);
    if (!p.ok) return setErr(p.error);
    const digest = (await publicClient.readContract({
      address: LEASH,
      abi: leashAbi,
      functionName: "invoiceDigest",
      args: [p.invoice.billTo!, p.invoice.payee, p.invoice.amount, p.invoice.invoiceId],
    })) as Hex;
    const signature = pqSign(digest, keys.secretKey);
    if (!pqVerify(digest, { publicKey: keys.publicKey, signature })) return setErr("Self check failed. Try again.");
    const signed = { ...raw, pq: { publicKey: keys.publicKey, signature } };
    const final = tamper ? { ...signed, number: `${raw.number}-EDITED`, amount: (Number(raw.amount) * 3).toFixed(2), memo: "amount changed after signing" } : signed;
    setOut(final);
    setNumber(`NW-${Date.now().toString(36).toUpperCase()}`);
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <div className="eyebrow" style={{ color: "var(--pq)" }}>
          Vendor tools · post quantum
        </div>
        <h1 className="display">Sign your invoices with ML-DSA-65.</h1>
        <p>
          ML-DSA is the NIST post quantum signature standard (FIPS 204). Make a key in your browser, link it to your payout
          address onchain, and sign each invoice. Agents check the signature before they pay, and Leash anchors the proof with
          the payment.
        </p>
      </div>

      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="stack">
          <div className="card pq">
            <h3 className="display">1 · Your post quantum key</h3>
            {keys ? (
              <>
                <dl className="kv">
                  <dt>Algorithm</dt>
                  <dd>ML-DSA-65</dd>
                  <dt>Public key</dt>
                  <dd>1,952 bytes</dd>
                  <dt>Key hash</dt>
                  <dd className="mono">{short(myHash!, 8)}</dd>
                </dl>
                <p className="dim" style={{ fontSize: 13 }}>
                  The secret key stays in this browser. This is a testnet demo, so keep real keys somewhere safer.
                </p>
              </>
            ) : (
              <p className="muted">No key in this browser yet. Making one takes a moment.</p>
            )}
            <button className={`btn ${keys ? "ghost" : "primary"}`} onClick={makeKey} disabled={making} data-testid="pq-keygen">
              {making ? "Making key…" : keys ? "Make a new key" : "Make my ML-DSA key"}
            </button>
          </div>

          <div className="card pq">
            <h3 className="display">2 · Link it to your payout address</h3>
            <label className="f">
              Payout address
              <span className="hint">Where Leash pays your invoices. Registration is sent from this wallet.</span>
              <input className="i mono" value={payee} onChange={(e) => setPayee(e.target.value.trim())} placeholder="0x…" />
            </label>
            <div style={{ margin: "12px 0" }}>
              {!who ? null : isRegistered ? (
                <div className="notice good">This key is registered for {short(who)}. Signed invoices will pass the key check.</div>
              ) : otherKey ? (
                <div className="notice warn">A different key is registered for {short(who)}. Register this one to rotate.</div>
              ) : (
                <div className="notice">No post quantum key is registered for {short(who)} yet.</div>
              )}
            </div>
            {w.address ? (
              <button className="btn primary" onClick={register} disabled={!keys || !!w.busy || !!isRegistered} data-testid="pq-register">
                {isRegistered ? "Registered" : "Register key onchain"}
              </button>
            ) : (
              <Connect />
            )}
          </div>
        </div>

        <div className="stack">
          <div className="card hot">
            <h3 className="display">3 · Sign an invoice</h3>
            <div className="grid g2" style={{ gap: 10 }}>
              <label className="f">
                Invoice number
                <input className="i" value={number} onChange={(e) => setNumber(e.target.value)} />
              </label>
              <label className="f">
                Amount (tUSD8)
                <input className="i" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="pq-amount" />
              </label>
            </div>
            <label className="f" style={{ marginTop: 10 }}>
              Your business name
              <input className="i" value={vendor} onChange={(e) => setVendor(e.target.value)} />
            </label>
            <label className="f" style={{ marginTop: 10 }}>
              Bill to
              <span className="hint">The mandate owner. The signature binds to them, so it can't be replayed on someone else.</span>
              {!mandates ? (
                <div className="skeleton" style={{ marginTop: 8, height: 44 }} />
              ) : owners.length > 0 ? (
                <select className="i mono" value={billToFinal} onChange={(e) => setBillTo(e.target.value)}>
                  {owners.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : (
                <input className="i mono" value={billTo} onChange={(e) => setBillTo(e.target.value.trim())} placeholder="0x…" />
              )}
            </label>
            <label className="f" style={{ marginTop: 10 }}>
              Note
              <input className="i" value={memo} onChange={(e) => setMemo(e.target.value)} />
            </label>
            {err && (
              <div className="notice bad" style={{ marginTop: 12 }}>
                {err}
              </div>
            )}
            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn primary" onClick={() => sign(false)} disabled={!keys} data-testid="pq-sign">
                Sign with ML-DSA-65
              </button>
              <button className="btn ghost" onClick={() => sign(true)} disabled={!keys} title="Signs, then edits the amount, to show the agent catches it">
                Make a tampered copy
              </button>
            </div>
          </div>
          {out && (
            <div className="card">
              <div className="spread">
                <h3 className="display">Signed invoice</h3>
                <span className={`pill ${(out as { number: string }).number.endsWith("EDITED") ? "t-refused" : "t-pq"}`}>
                  {(out as { number: string }).number.endsWith("EDITED") ? "Tampered after signing" : "3,309 byte signature"}
                </span>
              </div>
              <textarea className="i" readOnly value={JSON.stringify(out, null, 2)} style={{ minHeight: 140 }} />
              <div className="row" style={{ marginTop: 12 }}>
                <button
                  className="btn primary"
                  data-testid="pq-to-agent"
                  onClick={() => {
                    const cur = JSON.parse(localStorage.getItem("leash.signedInvoices") ?? "[]");
                    setInbox([...cur, out]);
                    w.toast({ tone: "ok", title: "Added to the agent inbox", body: "Open the Agent console and press Add PQ signed." });
                  }}
                >
                  Send to the agent inbox
                </button>
                <button className="btn ghost" onClick={() => navigator.clipboard.writeText(JSON.stringify(out, null, 2))}>
                  Copy JSON
                </button>
                <Link className="btn ghost" href="/agent">
                  Open Agent console
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

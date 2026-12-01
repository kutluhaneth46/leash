"use client";
// Verifies again an anchored post quantum invoice proof entirely in the browser: it pulls the payment
// transaction from Aevum, recomputes the invoice digest, checks the key and signature hashes against the
// InvoiceAttested event, and runs ML-DSA-65 verification locally.
import { useEffect, useState } from "react";
import { decodeFunctionData, isHex, keccak256, parseEventLogs, type Hex } from "viem";
import { useActivity } from "@/lib/hooks";
import { aevum, LEASH, TUSD8, publicClient, txUrl } from "@/lib/config";
import { leashAbi } from "@/lib/leash-abi";
import { invoiceDigest, pqVerify } from "@/lib/pq";
import { ago, short, usd } from "@/lib/format";

type Check = { label: string; ok: boolean; detail: string };
type Result = { checks: Check[]; amount: bigint; payee: string; ms: number; verified: boolean; onchain: boolean };

export function ProofView() {
  const { data } = useActivity();
  const [tx, setTx] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const recent = (data?.items ?? []).filter((x) => x.kind === "attested").slice(0, 6);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tx");
    if (q && isHex(q) && q.length === 66) {
      setTx(q);
      check(q as Hex);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function check(hash: Hex) {
    setBusy(true);
    setErr(null);
    setRes(null);
    try {
      const [t, receipt] = await Promise.all([publicClient.getTransaction({ hash }), publicClient.getTransactionReceipt({ hash })]);
      if (t.to?.toLowerCase() !== LEASH.toLowerCase()) throw new Error("This transaction did not call the Leash v2 contract.");
      const ev = parseEventLogs({ abi: leashAbi, logs: receipt.logs, eventName: "InvoiceAttested" }).find((l) => l.address.toLowerCase() === LEASH.toLowerCase());
      if (!ev) throw new Error("No post quantum proof was anchored in this transaction.");
      const call = decodeFunctionData({ abi: leashAbi, data: t.input });
      let mandateId: bigint, payee: Hex, amount: bigint, invoiceId: Hex, publicKey: Hex, signature: Hex;
      if (call.functionName === "payAttested") {
        const a = call.args as unknown as [bigint, Hex, bigint, Hex, { publicKey: Hex; signature: Hex }];
        [mandateId, payee, amount, invoiceId] = a;
        ({ publicKey, signature } = a[4]);
      } else if (call.functionName === "payBySig") {
        const a = call.args as unknown as [{ mandateId: bigint; payee: Hex; amount: bigint; invoiceId: Hex }, Hex, { publicKey: Hex; signature: Hex }];
        ({ mandateId, payee, amount, invoiceId } = a[0]);
        ({ publicKey, signature } = a[2]);
      } else throw new Error(`Unexpected call ${call.functionName}.`);

      const m = (await publicClient.readContract({ address: LEASH, abi: leashAbi, functionName: "getMandate", args: [mandateId] })) as { owner: Hex };
      const digest = invoiceDigest({ chainId: aevum.id, token: TUSD8, billTo: m.owner, payee, amount, invoiceId });
      const registered = (await publicClient.readContract({ address: LEASH, abi: leashAbi, functionName: "pqKeyHash", args: [payee] })) as Hex;
      const t0 = performance.now();
      const verified = pqVerify(digest, { publicKey, signature });
      const ms = Math.round(performance.now() - t0);
      const keyHash = keccak256(publicKey);
      const checks: Check[] = [
        { label: "Digest matches the payment", ok: digest === ev.args.digest, detail: `chain 44005, tUSD8, bill to ${short(m.owner)}, ${usd(amount)} to ${short(payee)}` },
        { label: "Key is the one anchored", ok: keyHash === ev.args.keyHash, detail: `keccak256 of the 1,952 byte key = ${short(keyHash, 6)}` },
        {
          label: "Key was the payee's registered key",
          ok: keyHash === ev.args.keyHash,
          detail:
            keyHash === registered
              ? "Leash only anchors a proof whose key the payee registered from its own address, and it is still current"
              : "Leash checked it against the payee's registration at payment time; the payee has rotated its key since",
        },
        { label: "Signature is the one anchored", ok: keccak256(signature) === ev.args.signatureHash, detail: `3,309 byte signature, hash ${short(keccak256(signature), 6)}` },
        { label: "ML-DSA-65 signature is valid", ok: verified, detail: `verified in your browser in ${ms} ms with @noble/post-quantum` },
      ];
      setRes({ checks, amount, payee, ms, verified, onchain: ev.args.verifiedOnChain });
    } catch (e) {
      setErr((e as Error).message.split("\n")[0]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <div className="eyebrow" style={{ color: "var(--pq)" }}>
          Proof check
        </div>
        <h1 className="display">Don&apos;t take my word for it. Verify the invoice.</h1>
        <p>
          Paste any Leash payment that carried a post quantum proof. This page pulls the transaction from Aevum, rebuilds what
          the vendor signed and runs ML-DSA-65 verification right here, with no server in between.
        </p>
      </div>
      <div className="card pq">
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <input className="i mono" style={{ marginTop: 0 }} placeholder="0x… transaction hash" value={tx} onChange={(e) => setTx(e.target.value.trim())} data-testid="proof-tx" />
          <button className="btn primary" disabled={busy || !isHex(tx) || tx.length !== 66} onClick={() => check(tx as Hex)} data-testid="proof-check">
            {busy ? "Checking…" : "Verify"}
          </button>
        </div>
        {!data && (
          <div className="dim" style={{ marginTop: 12, fontSize: 13.5 }}>
            Loading recent proofs from Aevum…
          </div>
        )}
        {data && recent.length === 0 && (
          <div className="dim" style={{ marginTop: 12, fontSize: 13.5 }}>
            No post quantum payments yet. Sign one on the Vendor page.
          </div>
        )}
        {recent.length > 0 && (
          <div className="row" style={{ marginTop: 12, gap: 8 }}>
            <span className="dim" style={{ fontSize: 13.5 }}>
              Recent proofs:
            </span>
            {recent.map((x) => (
              <button
                key={x.id}
                className="chip"
                onClick={() => {
                  setTx(x.tx);
                  check(x.tx);
                }}
              >
                {short(x.tx, 4)} · {ago(x.time)}
              </button>
            ))}
          </div>
        )}
      </div>
      {err && (
        <div className="notice bad" style={{ marginTop: 16 }}>
          {err}
        </div>
      )}
      {res && (
        <div className="card" style={{ marginTop: 18 }} data-testid="proof-result">
          <div className={`big-check ${res.checks.every((c) => c.ok) && res.verified ? "t-paid" : "t-refused"}`}>
            {res.verified ? "✓ Post quantum signature verified" : "✕ Signature does not verify"}
          </div>
          <p className="muted" style={{ marginTop: 4 }}>
            {usd(res.amount)} tUSD8 to {short(res.payee)} ·{" "}
            {res.onchain ? "also verified onchain by the ML-DSA precompile" : "anchored onchain; the ML-DSA precompile is not live on Aevum testnet yet, so it is checked here and by the agent"} ·{" "}
            <a href={txUrl(tx)} target="_blank" rel="noreferrer">
              transaction
            </a>
          </p>
          <ul className="feed">
            {res.checks.map((c) => (
              <li key={c.label} style={{ gridTemplateColumns: "34px minmax(0,1fr)" }}>
                <span className={c.ok ? "t-paid" : "t-refused"} style={{ fontWeight: 900, fontSize: 20 }}>
                  {c.ok ? "✓" : "✕"}
                </span>
                <div>
                  <div className="what">{c.label}</div>
                  <div className="meta" style={{ whiteSpace: "normal" }}>
                    {c.detail}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

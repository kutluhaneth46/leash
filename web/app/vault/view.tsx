"use client";
import { useState } from "react";
import { erc20Abi, formatEther } from "viem";
import { useBalances } from "@/lib/hooks";
import { useWallet } from "@/lib/wallet";
import { FAUCET, LEASH, TUSD8, addrUrl } from "@/lib/config";
import { leashAbi } from "@/lib/leash-abi";
import { parseUsd, usd } from "@/lib/format";
import { Gate } from "@/components/Gate";

export function VaultView() {
  const w = useWallet();
  const b = useBalances(w.address);
  const [dep, setDep] = useState("1");
  const [out, setOut] = useState("");
  const [err, setErr] = useState<string | null>(null);

  async function deposit() {
    setErr(null);
    const amount = parseUsd(dep);
    if (!amount) return setErr("Enter an amount above zero, like 1 or 0.5.");
    if (b && amount > b.wallet) return setErr(`Your wallet holds ${usd(b.wallet)} tUSD8.`);
    if (!b || b.allowance < amount) {
      const ok = await w.send({ address: TUSD8, abi: erc20Abi, functionName: "approve", args: [LEASH, amount], label: "Allow Leash to take tUSD8", done: "Allowance set" });
      if (!ok) return;
    }
    const r = await w.send({ address: LEASH, abi: leashAbi, functionName: "deposit", args: [amount], label: "Deposit", done: `${usd(amount)} tUSD8 is in your vault` });
    if (r) setDep("");
  }

  async function withdraw() {
    setErr(null);
    const amount = parseUsd(out);
    if (!amount) return setErr("Enter an amount above zero to withdraw.");
    if (b && amount > b.vault) return setErr(`Your vault holds ${usd(b.vault)} tUSD8.`);
    const r = await w.send({ address: LEASH, abi: leashAbi, functionName: "withdraw", args: [amount, w.address], label: "Withdraw", done: `${usd(amount)} tUSD8 is back in your wallet` });
    if (r) setOut("");
  }

  return (
    <div className="wrap">
      <div className="page-head">
        <div className="eyebrow">Vault</div>
        <h1 className="display">The money agents can draw from.</h1>
        <p>
          Your agents never hold funds. They spend from this vault, inside their mandates, and you can take everything back at
          any time. All mandates you own share one vault.
        </p>
      </div>
      <Gate why="Your vault belongs to your wallet address. Connect it to see your balance, top it up or withdraw.">
        <div className="grid g3">
          <div className="card stat">
            <div className="k">In your vault</div>
            <div className="v t-paid" data-testid="vault-balance">
              {b ? usd(b.vault) : "…"}
            </div>
            <div className="s">tUSD8 agents can spend under your mandates</div>
          </div>
          <div className="card stat">
            <div className="k">In your wallet</div>
            <div className="v">{b ? usd(b.wallet) : "…"}</div>
            <div className="s">
              tUSD8 ·{" "}
              <a href={addrUrl(TUSD8)} target="_blank" rel="noreferrer">
                token
              </a>
            </div>
          </div>
          <div className="card stat">
            <div className="k">Gas</div>
            <div className="v">{b ? Number(formatEther(b.gas)).toFixed(4) : "…"}</div>
            <div className="s">
              tQDAY ·{" "}
              <a href={FAUCET} target="_blank" rel="noreferrer">
                get testnet tokens
              </a>
            </div>
          </div>
        </div>
        <div className="grid g2" style={{ marginTop: 18 }}>
          <div className="card hot">
            <h3 className="display">Top up</h3>
            <p className="muted" style={{ marginTop: 0 }}>
              Two steps the first time: allow Leash to move the tUSD8, then deposit.
            </p>
            <label className="f">
              Amount
              <input className="i" inputMode="decimal" value={dep} onChange={(e) => setDep(e.target.value)} data-testid="deposit-amount" />
            </label>
            <button className="btn primary" style={{ marginTop: 14, width: "100%" }} disabled={!!w.busy} onClick={deposit} data-testid="deposit">
              Deposit
            </button>
          </div>
          <div className="card">
            <h3 className="display">Withdraw</h3>
            <p className="muted" style={{ marginTop: 0 }}>
              Goes straight back to your wallet. Payments already waiting for approval need the money to still be here.
            </p>
            <label className="f">
              Amount
              <input className="i" inputMode="decimal" value={out} onChange={(e) => setOut(e.target.value)} placeholder={b ? usd(b.vault) : ""} />
            </label>
            <button className="btn ghost" style={{ marginTop: 14, width: "100%" }} disabled={!!w.busy} onClick={withdraw}>
              Withdraw
            </button>
          </div>
        </div>
        {err && (
          <div className="notice bad" style={{ marginTop: 14 }}>
            {err}
          </div>
        )}
      </Gate>
    </div>
  );
}

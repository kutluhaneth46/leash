"use client";
import type { ReactNode } from "react";
import { useWallet } from "@/lib/wallet";
import { Connect } from "./Header";

/** Shows its children only to a connected wallet on Aevum, with a clear next step otherwise. */
export function Gate({ children, why }: { children: ReactNode; why: string }) {
  const w = useWallet();
  if (!w.address)
    return (
      <div className="card" style={{ textAlign: "center", padding: 36 }}>
        <h3 className="display" style={{ fontSize: 22 }}>Connect your wallet</h3>
        <p className="muted" style={{ maxWidth: 520, margin: "6px auto 18px" }}>{why}</p>
        <Connect big />
      </div>
    );
  if (!w.chainOk)
    return (
      <div className="notice warn spread">
        <span>Your wallet is on another network. Leash lives on Aevum testnet (chain 44005).</span>
        <button className="btn primary small" onClick={() => w.switchChain()}>
          Switch network
        </button>
      </div>
    );
  return <>{children}</>;
}

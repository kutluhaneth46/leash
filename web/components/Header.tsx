"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useWallet } from "@/lib/wallet";
import { short } from "@/lib/format";
import { Logo } from "./Logo";

const NAV = [
  ["/dashboard", "Live"],
  ["/mandates", "Mandates"],
  ["/approvals", "Approvals"],
  ["/vault", "Vault"],
  ["/agent", "Agent console"],
  ["/vendor", "Vendor"],
  ["/proof", "Proof check"],
  ["/docs", "How it works"],
] as const;

export function Header() {
  const path = usePathname();
  return (
    <header className="top">
      <div className="wrap">
        <Link href="/" className="brand display" aria-label="Leash home">
          <Logo />
          Leash
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} className={path?.startsWith(href) ? "on" : ""}>
              {label}
            </Link>
          ))}
        </nav>
        <Connect />
      </div>
    </header>
  );
}

export function Connect({ big = false }: { big?: boolean }) {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  if (w.address)
    return (
      <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
        {!w.chainOk && (
          <button className="btn danger small" onClick={() => w.switchChain()}>
            Switch to Aevum
          </button>
        )}
        <button className="btn ghost small mono" title="Disconnect" onClick={w.disconnect} data-testid="account">
          <span className="live-dot" /> {short(w.address)}
        </button>
      </div>
    );
  const many = w.wallets.length > 1;
  return (
    <div style={{ position: "relative" }}>
      <button
        className={`btn primary ${big ? "big" : "small"}`}
        disabled={w.connecting}
        onClick={() => (many ? setOpen(!open) : w.connect())}
        data-testid="connect"
      >
        {w.connecting ? "Connecting…" : "Connect wallet"}
      </button>
      {open && many && (
        <div className="card" style={{ position: "absolute", right: 0, top: "110%", zIndex: 50, minWidth: 220, padding: 10 }}>
          {w.wallets.map((d) => (
            <button
              key={d.info.uuid}
              className="btn ghost small"
              style={{ width: "100%", justifyContent: "flex-start", marginBottom: 6 }}
              onClick={() => {
                setOpen(false);
                w.connect(d);
              }}
            >
              {d.info.icon && <img src={d.info.icon} alt="" width={18} height={18} />}
              {d.info.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

"use client";
import Link from "next/link";
import type { FeedItem } from "@/lib/events";
import { ago, labelText, short, usd } from "@/lib/format";
import { REASON_TEXT, type Reason } from "@/lib/reasons";
import { txUrl } from "@/lib/config";

type Look = { tone: string; tag: string; what: string; amount?: string };

export function describe(x: FeedItem): Look {
  const m = x.mandateId ? `mandate #${x.mandateId}` : "";
  const to = x.payee ? short(x.payee) : "";
  switch (x.kind) {
    case "paid":
      return { tone: "t-paid", tag: "Paid", what: `Paid ${to}${x.pendingId ? ` after owner approval (#${x.pendingId})` : ""}`, amount: x.amount };
    case "queued":
      return { tone: "t-queued", tag: "Waiting", what: `Above the approval line, waiting for the owner as request #${x.pendingId}`, amount: x.amount };
    case "refused":
      return { tone: "t-refused", tag: "Refused", what: REASON_TEXT[(x.reason ?? "None") as Reason] ?? x.reason ?? "Refused", amount: x.amount };
    case "attested":
      return { tone: "t-pq", tag: "PQ proof", what: `ML-DSA-65 invoice signature anchored for ${to}${x.verifiedOnChain ? ", verified onchain" : ""}` };
    case "approved":
      return { tone: "t-paid", tag: "Approved", what: `Owner approved request #${x.pendingId}` };
    case "rejected":
      return { tone: "t-refused", tag: "Rejected", what: `Owner rejected request #${x.pendingId}` };
    case "lapsed":
      return { tone: "t-off", tag: "Lapsed", what: `Request #${x.pendingId} waited 7 days and lapsed` };
    case "mandate": {
      const label = labelText(x.label);
      return {
        tone: "t-info",
        tag: "Mandate",
        what: `New ${m}${label ? ` "${label}"` : ""}: cap ${usd(x.perTxCap)}, ${usd(x.dailyBudget)} a day${x.required ? ", signed invoices only" : ""}`,
      };
    }
    case "updated":
      return { tone: "t-info", tag: "Updated", what: `Limits of ${m} changed` };
    case "revoked":
      return { tone: "t-refused", tag: "Revoked", what: `Owner revoked ${m}` };
    case "revokedAll":
      return { tone: "t-refused", tag: "Kill switch", what: `Owner ${short(x.owner)} revoked every mandate at once` };
    case "payee":
      return { tone: "t-info", tag: x.allowed ? "Payee added" : "Payee removed", what: `${to} ${x.allowed ? "can now be paid under" : "removed from"} ${m}` };
    case "pqRequired":
      return { tone: "t-pq", tag: "PQ rule", what: `${m} ${x.required ? "now only pays signed invoices" : "accepts unsigned invoices again"}` };
    case "pqKey":
      return { tone: "t-pq", tag: "PQ key", what: `${to} registered an ML-DSA-65 key` };
    case "deposit":
      return { tone: "t-info", tag: "Deposit", what: `${short(x.owner)} topped up the vault`, amount: x.amount };
    case "withdraw":
      return { tone: "t-info", tag: "Withdraw", what: `${short(x.owner)} took money out of the vault`, amount: x.amount };
    case "reset":
      return { tone: "t-info", tag: "Reset", what: "Owner reopened a rejected invoice" };
  }
}

export function Feed({ items, limit, empty = "Nothing here yet." }: { items: FeedItem[]; limit?: number; empty?: string }) {
  const list = limit ? items.slice(0, limit) : items;
  if (!list.length) return <div className="empty">{empty}</div>;
  return (
    <ul className="feed">
      {list.map((x) => {
        const d = describe(x);
        return (
          <li key={x.id} data-kind={x.kind}>
            <span>
              <span className={`pill ${d.tone}`}>{d.tag}</span>
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="what">{d.what}</div>
              <div className="meta">
                {ago(x.time)} · block {x.block.toLocaleString("en-US")}
                {x.mandateId && x.kind !== "mandate" ? ` · mandate #${x.mandateId}` : ""}
                {x.version === 1 ? " · v1" : ""}
                {x.kind === "attested" && (
                  <>
                    {" · "}
                    <Link href={`/proof?tx=${x.tx}`} style={{ color: "var(--pq)" }}>
                      check the proof
                    </Link>
                  </>
                )}
              </div>
            </div>
            <div style={{ textAlign: "right" }}>
              {d.amount && <div className={`amt ${d.tone}`}>{usd(d.amount)} <span style={{ fontSize: 12 }}>tUSD8</span></div>}
              <a className="tx mono" href={txUrl(x.tx)} target="_blank" rel="noreferrer">
                {short(x.tx, 5)} ↗
              </a>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

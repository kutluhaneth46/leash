"use client";
import { useActivity } from "@/lib/hooks";
import { usd } from "@/lib/format";
import type { FeedItem } from "@/lib/events";

export function summarize(items: FeedItem[]) {
  const v2 = items;
  const paid = v2.filter((x) => x.kind === "paid");
  const total = paid.reduce((s, x) => s + BigInt(x.amount ?? "0"), 0n);
  const revoked = new Set(v2.filter((x) => x.kind === "revoked").map((x) => `${x.version}:${x.mandateId}`));
  return {
    total,
    paid: paid.length,
    queued: v2.filter((x) => x.kind === "queued").length,
    refused: v2.filter((x) => x.kind === "refused").length,
    attested: v2.filter((x) => x.kind === "attested").length,
    mandates: v2.filter((x) => x.kind === "mandate").length,
    revoked: revoked.size,
  };
}

export function LiveStats({ includeV1 = false }: { includeV1?: boolean }) {
  const { data, error } = useActivity(includeV1);
  const s = data ? summarize(data.items) : null;
  const cells: Array<[string, string, string, string]> = [
    ["Paid by agents", s ? `${usd(s.total)}` : "…", "tUSD8, onchain", "t-paid"],
    ["Payments made", s ? String(s.paid) : "…", s ? `${s.queued} sent for approval` : "", "t-paid"],
    ["Refused by the contract", s ? String(s.refused) : "…", "each one recorded", "t-refused"],
    ["Post quantum proofs", s ? String(s.attested) : "…", "ML-DSA-65 invoices", "t-pq"],
  ];
  return (
    <div className="grid g4" data-testid="live-stats">
      {cells.map(([k, v, sub, tone]) => (
        <div className="card stat" key={k}>
          <div className="k">{k}</div>
          <div className={`v ${tone}`}>{v}</div>
          <div className="s">{error && !data ? "Aevum is slow to answer, retrying" : sub}</div>
        </div>
      ))}
    </div>
  );
}

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Address } from "viem";
import { formatAmount, parseInvoice, type Invoice } from "./invoice.ts";
import { TRANSIENT_REASONS, type LeashClient } from "./leash.ts";
import { txLink } from "./chain.ts";
import { pqKeyHash, pqVerify } from "./pq.ts";
import { loadState, saveState, type AgentState, type Decision } from "./state.ts";

export type AgentOptions = {
  client: LeashClient;
  mandateId: bigint;
  inboxDir: string;
  statePath: string;
  /** Send refused requests anyway, so the refusal is written on chain. On by default. */
  recordRefusals?: boolean;
  log?: (line: string) => void;
};

export type TickSummary = { seen: number; sent: number; skipped: number; updated: number; standDown?: string };

const FINAL = new Set<Decision["status"]>(["paid", "approved", "rejected", "invalid"]);

export class InvoiceAgent {
  private readonly o: Required<Omit<AgentOptions, "log">> & { log: (line: string) => void };
  private owner?: Address;

  constructor(o: AgentOptions) {
    this.o = { recordRefusals: true, log: (l) => console.log(l), ...o };
  }

  get state(): AgentState {
    return loadState(this.o.statePath);
  }

  /** One full pass: follow up on queued payments, then work through the inbox. */
  async tick(): Promise<TickSummary> {
    const { client, mandateId } = this.o;
    const state = loadState(this.o.statePath);
    const summary: TickSummary = { seen: 0, sent: 0, skipped: 0, updated: 0 };

    const m = await client.mandate(mandateId);
    if (m.owner === "0x0000000000000000000000000000000000000000") throw new Error(`mandate ${mandateId} does not exist`);
    if (m.agent.toLowerCase() !== client.agent.address.toLowerCase())
      throw new Error(`this key is not the agent of mandate ${mandateId}`);
    this.owner = m.owner;

    summary.updated = await this.followUp(state);
    saveState(this.o.statePath, state);

    if (!(await client.isActive(mandateId))) {
      summary.standDown = "mandate is revoked or expired, standing down";
      this.o.log(`[leash] ${summary.standDown}`);
      return summary;
    }

    for (const file of this.inbox()) {
      summary.seen++;
      const did = await this.handle(file, state);
      saveState(this.o.statePath, state);
      if (did) summary.sent++;
      else summary.skipped++;
    }
    return summary;
  }

  private inbox(): string[] {
    return readdirSync(this.o.inboxDir)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => join(this.o.inboxDir, f));
  }

  private async followUp(state: AgentState): Promise<number> {
    let changed = 0;
    for (const [key, d] of Object.entries(state.decisions)) {
      if (d.status !== "queued" || !d.pendingId) continue;
      const s = await this.o.client.pendingStatus(BigInt(d.pendingId));
      if (s === "Approved") {
        d.status = "approved";
        d.at = new Date().toISOString();
        this.o.log(`[leash] ${d.number}: owner approved pending #${d.pendingId}, paid`);
        changed++;
      } else if (s === "Rejected") {
        d.status = "rejected";
        d.at = new Date().toISOString();
        this.o.log(`[leash] ${d.number}: owner rejected pending #${d.pendingId}`);
        changed++;
      } else if (s === "Expired") {
        // the contract freed the invoice again; forget it so the next pass resubmits
        delete state.decisions[key];
        this.o.log(`[leash] ${d.number}: pending #${d.pendingId} lapsed, will resubmit`);
        changed++;
      }
    }
    return changed;
  }

  /** Returns true when a transaction was sent. */
  private async handle(file: string, state: AgentState): Promise<boolean> {
    const name = basename(file);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return this.invalid(state, name, "file is not valid JSON");
    }
    const parsed = parseInvoice(raw);
    if (!parsed.ok) return this.invalid(state, name, parsed.error);
    const inv = parsed.invoice;

    const prior = state.decisions[inv.invoiceId];
    if (prior && (FINAL.has(prior.status) || prior.status === "queued")) return false;

    const { client, mandateId } = this.o;

    if (inv.billTo && inv.billTo !== this.owner)
      return this.refuse(state, inv, name, `invoice is billed to ${inv.billTo}, not to the mandate owner`);

    // A signed invoice is checked here before any money moves. The contract checks the key against the
    // payee's registration and anchors the proof; once the Aevum precompile is live it verifies it too.
    if (inv.pq) {
      const digest = await client.invoiceDigest(this.owner!, inv.payee, inv.amount, inv.invoiceId);
      if (!pqVerify(digest, inv.pq)) return this.refuse(state, inv, name, "ML-DSA-65 signature does not verify");
    }

    const pqKey = inv.pq ? pqKeyHash(inv.pq.publicKey) : undefined;
    const p = await client.preview(mandateId, inv.payee, inv.amount, inv.invoiceId, pqKey);

    if (prior?.status === "blocked" && p.outcome === "Blocked") return false; // nothing changed, don't spam

    if (p.outcome === "Blocked" && p.reason === "DuplicateInvoice") {
      const onChain = await client.invoiceState(this.owner!, inv.invoiceId);
      this.record(state, inv, name, {
        status: onChain === "Paid" ? "paid" : onChain === "Rejected" ? "rejected" : "queued",
        reason: `already ${onChain.toLowerCase()} on chain`,
      });
      this.o.log(`[leash] ${inv.number}: already ${onChain.toLowerCase()} on chain, skipping`);
      return false;
    }

    if (p.outcome === "Blocked" && !this.o.recordRefusals) {
      this.record(state, inv, name, { status: "blocked", reason: p.reason });
      this.o.log(`[leash] ${inv.number}: refused by policy (${p.reason}), not sent`);
      return false;
    }

    try {
      const r = await client.pay(mandateId, inv.payee, inv.amount, inv.invoiceId, inv.pq);
      const link = txLink(client.chain, r.txHash);
      const status = r.outcome === "Paid" ? "paid" : r.outcome === "Queued" ? "queued" : "blocked";
      this.record(state, inv, name, {
        status,
        reason: r.reason,
        pendingId: r.pendingId?.toString(),
        txHash: r.txHash,
        link,
        pq: r.attested ? "anchored" : undefined,
      });
      const what =
        status === "paid"
          ? `paid ${inv.amountText} tUSD8 to ${inv.vendor}${r.attested ? ", ML-DSA invoice proof anchored" : ""}`
          : status === "queued"
            ? `above approval threshold, waiting for owner as pending #${r.pendingId}`
            : `refused by the contract (${r.reason})${TRANSIENT_REASONS.has(r.reason ?? "") ? ", will retry when it clears" : ""}`;
      this.o.log(`[leash] ${inv.number}: ${what} ${link ?? r.txHash}`);
      return true;
    } catch (e) {
      this.record(state, inv, name, { status: "error", reason: (e as Error).message.split("\n")[0] });
      this.o.log(`[leash] ${inv.number}: send failed, will retry: ${(e as Error).message.split("\n")[0]}`);
      return false;
    }
  }

  /** Refused before sending: nothing on chain can tell this case apart, so the agent stops it itself. */
  private refuse(state: AgentState, inv: Invoice, name: string, why: string): boolean {
    if (state.decisions[inv.invoiceId]?.reason === why) return false;
    this.record(state, inv, name, { status: "blocked", reason: why });
    this.o.log(`[leash] ${inv.number}: refused, ${why}, not sent`);
    return false;
  }

  private invalid(state: AgentState, name: string, error: string): boolean {
    const key = `file:${name}`;
    if (!state.decisions[key]) {
      state.decisions[key] = { invoiceId: key, file: name, status: "invalid", reason: error, at: new Date().toISOString() };
      this.o.log(`[leash] ${name}: ignored, ${error}`);
    }
    return false;
  }

  private record(state: AgentState, inv: Invoice, file: string, d: Partial<Decision> & Pick<Decision, "status">) {
    state.decisions[inv.invoiceId] = {
      invoiceId: inv.invoiceId,
      file,
      number: inv.number,
      vendor: inv.vendor,
      payee: inv.payee,
      amount: formatAmount(inv.amount),
      at: new Date().toISOString(),
      ...d,
    };
  }
}

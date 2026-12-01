import { decodeEventLog, type Hex, type Log } from "viem";
import { leashAbi } from "./leash-abi";
import { leashV1Abi } from "./leash-v1-abi";
import { REASONS } from "./reasons";

export type FeedKind =
  | "paid"
  | "queued"
  | "refused"
  | "attested"
  | "approved"
  | "rejected"
  | "lapsed"
  | "mandate"
  | "updated"
  | "revoked"
  | "revokedAll"
  | "payee"
  | "pqRequired"
  | "pqKey"
  | "deposit"
  | "withdraw"
  | "reset";

/** One decoded Leash event. Amounts and ids are decimal strings so the item survives JSON. */
export type FeedItem = {
  id: string;
  version: 1 | 2;
  kind: FeedKind;
  block: number;
  time: number;
  tx: Hex;
  mandateId?: string;
  pendingId?: string;
  owner?: string;
  agent?: string;
  payee?: string;
  amount?: string;
  invoiceId?: string;
  reason?: string;
  allowed?: boolean;
  required?: boolean;
  keyHash?: string;
  digest?: string;
  signatureHash?: string;
  verifiedOnChain?: boolean;
  perTxCap?: string;
  dailyBudget?: string;
  approvalThreshold?: string;
  expiry?: number;
  label?: string;
};

type RawLog = { address: string; topics: Hex[]; data: Hex; blockNumber: number; logIndex: number; tx: Hex; time: number };

const s = (v: unknown) => (v === undefined || v === null ? undefined : String(v));

export function decodeLeashLog(l: RawLog, version: 1 | 2): FeedItem | null {
  let ev: { eventName: string; args: Record<string, unknown> };
  try {
    ev = decodeEventLog({ abi: version === 2 ? leashAbi : leashV1Abi, topics: l.topics as [Hex, ...Hex[]], data: l.data }) as never;
  } catch {
    return null;
  }
  const a = ev.args;
  const base = { id: `${l.tx}:${l.logIndex}`, version, block: l.blockNumber, time: l.time, tx: l.tx };
  const common = { mandateId: s(a.mandateId), pendingId: s(a.pendingId), payee: s(a.payee), amount: s(a.amount), invoiceId: s(a.invoiceId) };
  switch (ev.eventName) {
    case "PaymentExecuted":
      return { ...base, ...common, kind: "paid", pendingId: a.pendingId && a.pendingId !== 0n ? s(a.pendingId) : undefined };
    case "PaymentQueued":
      return { ...base, ...common, kind: "queued" };
    case "PaymentBlocked":
      return { ...base, ...common, kind: "refused", reason: REASONS[Number(a.reason)] };
    case "InvoiceAttested":
      return {
        ...base,
        ...common,
        kind: "attested",
        digest: s(a.digest),
        keyHash: s(a.keyHash),
        signatureHash: s(a.signatureHash),
        verifiedOnChain: Boolean(a.verifiedOnChain),
      };
    case "PendingApproved":
      return { ...base, ...common, kind: "approved" };
    case "PendingRejected":
      return { ...base, ...common, kind: "rejected" };
    case "PendingExpired":
      return { ...base, ...common, kind: "lapsed" };
    case "MandateCreated":
      return {
        ...base,
        kind: "mandate",
        mandateId: s(a.mandateId),
        owner: s(a.owner),
        agent: s(a.agent),
        perTxCap: s(a.perTxCap),
        dailyBudget: s(a.dailyBudget),
        approvalThreshold: s(a.approvalThreshold),
        expiry: Number(a.expiry),
        required: Boolean(a.requirePqInvoice),
        label: s(a.label),
      };
    case "MandateUpdated":
      return {
        ...base,
        kind: "updated",
        mandateId: s(a.mandateId),
        perTxCap: s(a.perTxCap),
        dailyBudget: s(a.dailyBudget),
        approvalThreshold: s(a.approvalThreshold),
        expiry: Number(a.expiry),
      };
    case "MandateRevoked":
      return { ...base, kind: "revoked", mandateId: s(a.mandateId), owner: s(a.owner) };
    case "AllMandatesRevoked":
      return { ...base, kind: "revokedAll", owner: s(a.owner) };
    case "PayeeSet":
      return { ...base, kind: "payee", mandateId: s(a.mandateId), payee: s(a.payee), allowed: Boolean(a.allowed) };
    case "MandatePqRequirementSet":
      return { ...base, kind: "pqRequired", mandateId: s(a.mandateId), required: Boolean(a.required) };
    case "PqKeyRegistered":
      return { ...base, kind: "pqKey", payee: s(a.payee), keyHash: s(a.keyHash) };
    case "Deposited":
      return { ...base, kind: "deposit", owner: s(a.owner), amount: s(a.amount) };
    case "Withdrawn":
      return { ...base, kind: "withdraw", owner: s(a.owner), amount: s(a.amount) };
    case "InvoiceReset":
      return { ...base, kind: "reset", owner: s(a.owner), invoiceId: s(a.invoiceId) };
    default:
      return null;
  }
}

export function fromViemLog(l: Log, time: number): RawLog {
  return {
    address: l.address,
    topics: l.topics as Hex[],
    data: l.data,
    blockNumber: Number(l.blockNumber),
    logIndex: Number(l.logIndex),
    tx: l.transactionHash as Hex,
    time,
  };
}

export type Activity = { items: FeedItem[]; head: number; source: string; updatedAt: number };

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type Decision = {
  invoiceId: string;
  file: string;
  number?: string;
  vendor?: string;
  payee?: string;
  amount?: string;
  status: "paid" | "queued" | "blocked" | "invalid" | "approved" | "rejected" | "expired" | "error";
  reason?: string;
  pendingId?: string;
  txHash?: string;
  link?: string;
  /** "anchored" when the vendor's ML-DSA-65 proof went on chain with the payment. */
  pq?: string;
  at: string;
};

export type AgentState = {
  version: 1;
  decisions: Record<string, Decision>; // keyed by invoiceId, or by file name for invalid invoices
  nonce: string; // next PayIntent nonce for relayed mode
};

export function loadState(path: string): AgentState {
  if (!existsSync(path)) return { version: 1, decisions: {}, nonce: "0" };
  const s = JSON.parse(readFileSync(path, "utf8")) as AgentState;
  if (s.version !== 1) throw new Error(`unknown state version in ${path}`);
  return s;
}

/** Write to a temp file and rename, so a crash never leaves half a state file behind. */
export function saveState(path: string, state: AgentState): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, path);
}

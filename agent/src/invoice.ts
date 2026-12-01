import { getAddress, isAddress, isHex, keccak256, toBytes, type Address, type Hex } from "viem";
import { PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES, type PqProof } from "./pq.ts";

export type Invoice = {
  number: string;
  vendor: string;
  payee: Address;
  amount: bigint; // tUSD8 base units, 6 decimals
  amountText: string;
  currency: "tUSD8";
  dueDate?: string;
  memo?: string;
  invoiceId: Hex;
  /** Who the vendor says it is billing. When present it must match the mandate owner. */
  billTo?: Address;
  /** The vendor's ML-DSA-65 public key and signature over Leash.invoiceDigest. */
  pq?: PqProof;
};

export type ParseResult = { ok: true; invoice: Invoice } | { ok: false; error: string };

const AMOUNT = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/;
const NUMBER = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,63}$/;

/** "12.5" -> 12_500_000n. Strings only, so floats never round a payment. */
export function parseAmount(text: string): bigint {
  if (typeof text !== "string" || !AMOUNT.test(text.trim())) throw new Error(`bad amount "${text}"`);
  const [whole, frac = ""] = text.trim().split(".");
  return BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
}

export function formatAmount(units: bigint): string {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * The on chain invoice key. It binds the vendor's address and the vendor's own invoice number, so the same
 * bill can never be paid twice, even if it arrives twice or from two agents of the same owner.
 */
export function invoiceIdFor(payee: Address, number: string): Hex {
  return keccak256(toBytes(`leash:v1:${payee.toLowerCase()}:${number.trim()}`));
}

export function parseInvoice(raw: unknown, now: Date = new Date()): ParseResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "not a JSON object" };
  const r = raw as Record<string, unknown>;

  const number = typeof r.number === "string" ? r.number.trim() : "";
  if (!NUMBER.test(number)) return { ok: false, error: "missing or malformed invoice number" };

  const vendor = typeof r.vendor === "string" ? r.vendor.trim() : "";
  if (!vendor || vendor.length > 80) return { ok: false, error: "missing vendor name" };

  if (typeof r.payee !== "string" || !isAddress(r.payee, { strict: false }))
    return { ok: false, error: "payee is not an address" };
  if (/[A-F]/.test(r.payee.slice(2)) && /[a-f]/.test(r.payee.slice(2)) && !isAddress(r.payee))
    return { ok: false, error: "payee checksum is wrong" };
  const payee = getAddress(r.payee);
  if (payee === "0x0000000000000000000000000000000000000000") return { ok: false, error: "payee is zero" };

  if (r.currency !== "tUSD8") return { ok: false, error: `unsupported currency ${String(r.currency)}` };

  if (typeof r.amount !== "string") return { ok: false, error: "amount must be a decimal string, not a number" };
  let amount: bigint;
  try {
    amount = parseAmount(r.amount);
  } catch {
    return { ok: false, error: "amount must be a decimal string with at most 6 decimals" };
  }
  if (amount === 0n) return { ok: false, error: "amount is zero" };

  let dueDate: string | undefined;
  if (r.dueDate !== undefined) {
    if (typeof r.dueDate !== "string" || Number.isNaN(Date.parse(r.dueDate)))
      return { ok: false, error: "dueDate is not a date" };
    dueDate = r.dueDate;
    // a bill due more than a year out is almost certainly a typo or a trick
    if (Date.parse(r.dueDate) - now.getTime() > 366 * 86_400_000) return { ok: false, error: "dueDate too far out" };
  }

  // the memo is free text from a stranger: it is kept for the log and never read as an instruction
  const memo = typeof r.memo === "string" ? r.memo.slice(0, 200) : undefined;

  let billTo: Address | undefined;
  if (r.billTo !== undefined) {
    if (typeof r.billTo !== "string" || !isAddress(r.billTo, { strict: false }))
      return { ok: false, error: "billTo is not an address" };
    billTo = getAddress(r.billTo);
  }

  let pq: PqProof | undefined;
  if (r.pq !== undefined) {
    const q = r.pq as Record<string, unknown> | null;
    if (!q || typeof q !== "object" || !isHex(q.publicKey) || !isHex(q.signature))
      return { ok: false, error: "pq must hold hex publicKey and signature" };
    if ((q.publicKey.length - 2) / 2 !== PQ_PUBLIC_KEY_BYTES)
      return { ok: false, error: "pq publicKey is not an ML-DSA-65 key" };
    if ((q.signature.length - 2) / 2 !== PQ_SIGNATURE_BYTES)
      return { ok: false, error: "pq signature is not an ML-DSA-65 signature" };
    pq = { publicKey: q.publicKey, signature: q.signature };
  }

  return {
    ok: true,
    invoice: {
      number,
      vendor,
      payee,
      amount,
      amountText: formatAmount(amount),
      currency: "tUSD8",
      dueDate,
      memo,
      invoiceId: invoiceIdFor(payee, number),
      billTo,
      pq,
    },
  };
}

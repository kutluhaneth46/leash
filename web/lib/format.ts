import type { Address } from "viem";

/** 12_500_000n -> "12.5". tUSD8 has 6 decimals. */
export function usd(units: bigint | string | undefined, digits = 6): string {
  if (units === undefined) return "0";
  const v = typeof units === "string" ? BigInt(units) : units;
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / 1_000_000n;
  let frac = (a % 1_000_000n).toString().padStart(6, "0").slice(0, digits).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

/** "12.5" -> 12_500_000n, or null when the text is not a clean amount. */
export function parseUsd(text: string): bigint | null {
  const t = text.trim();
  if (!/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  return BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, "0"));
}

export const short = (a?: string, n = 4) => (a ? `${a.slice(0, 2 + n)}…${a.slice(-n)}` : "");

export function ago(unixSeconds: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - unixSeconds));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function until(unixSeconds: number, now = Date.now() / 1000): string {
  const s = Math.round(unixSeconds - now);
  if (s <= 0) return "expired";
  if (s < 3600) return `${Math.ceil(s / 60)} min left`;
  if (s < 86400) return `${Math.round(s / 3600)} h left`;
  return `${Math.round(s / 86400)} days left`;
}

export function labelText(hex?: string): string {
  if (!hex || /^0x0*$/.test(hex)) return "";
  const bytes = hex.slice(2).match(/../g)!.map((b) => parseInt(b, 16)).filter((b) => b !== 0);
  try {
    return new TextDecoder().decode(new Uint8Array(bytes));
  } catch {
    return "";
  }
}

export const same = (a?: Address | string, b?: Address | string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

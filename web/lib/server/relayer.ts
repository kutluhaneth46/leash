import "server-only";
import { createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum } from "../config";

/** The relayer only pays gas for payBySig on the Leash contract. It holds no tUSD8 and no authority. */
export function relayer() {
  const key = process.env.RELAYER_PRIVATE_KEY?.trim();
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) return null;
  const account = privateKeyToAccount(key as Hex);
  const wallet = createWalletClient({ chain: aevum, account, transport: http(aevum.rpcUrls.default.http[0], { timeout: 20_000 }) });
  return { account, wallet };
}

const hits = new Map<string, number[]>();

/** Small sliding window limiter. Per instance, which is enough to stop a script from draining gas. */
export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    hits.set(key, list);
    return false;
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return true;
}

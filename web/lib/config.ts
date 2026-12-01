import { createPublicClient, defineChain, http, type Address } from "viem";

export const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
  blockExplorers: { default: { name: "Aevum Explorer", url: "https://explorer-test.qday.info" } },
  testnet: true,
});

export const EXPLORER = "https://explorer-test.qday.info";
export const EXPLORER_API = `${EXPLORER}/api`;

/** Leash v2, with post quantum invoice attestation. Everything you do on this site goes here. */
export const LEASH: Address = "0x368F6FC3c8f918EBA24e600267781E77399f5348";
export const LEASH_DEPLOY_BLOCK = 4605917n;
/** Leash v1, the first live run. Read only, kept for its history. */
export const LEASH_V1: Address = "0xECb67491f71c791f44CC7240596D94DfF875EaEe";
export const LEASH_V1_DEPLOY_BLOCK = 4604397n;
export const TUSD8: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";
export const TUSD8_DECIMALS = 6;

export const REPO = "https://github.com/kutluhaneth46/leash";
export const FAUCET = "https://faucet.qday.info";

export const LINKS = {
  x: "https://x.com/kutluhaneth",
  telegram: "https://t.me/kutluhaneth",
  github: "https://github.com/kutluhaneth46",
  site: "https://kutluhaneth.com",
};

export const publicClient = createPublicClient({
  chain: aevum,
  // Reads made in the same tick travel as one JSON-RPC batch, so a page with many mandates is one request.
  transport: http(aevum.rpcUrls.default.http[0], { retryCount: 2, timeout: 15_000, batch: { batchSize: 60, wait: 20 } }),
  batch: { multicall: false },
});

export const txUrl = (h: string) => `${EXPLORER}/tx/${h}`;
export const addrUrl = (a: string) => `${EXPLORER}/address/${a}`;

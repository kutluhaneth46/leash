// Every Leash event, decoded. Reads the Blockscout index for the full history and the RPC node for the
// newest blocks, so a payment shows up seconds after it lands even when the indexer lags.
import { NextResponse } from "next/server";
import type { Hex } from "viem";
import { decodeLeashLog, fromViemLog, type Activity, type FeedItem } from "@/lib/events";
import { EXPLORER_API, LEASH, LEASH_DEPLOY_BLOCK, LEASH_V1, LEASH_V1_DEPLOY_BLOCK, publicClient } from "@/lib/config";

export const dynamic = "force-dynamic";

type BsLog = { address: string; topics: (Hex | null)[]; data: Hex; blockNumber: Hex; logIndex: Hex; transactionHash: Hex; timeStamp: Hex };

const cache = new Map<string, { at: number; value: Activity }>();

async function fromExplorer(address: string, from: bigint, version: 1 | 2): Promise<FeedItem[]> {
  const out: FeedItem[] = [];
  let start = from;
  for (let page = 0; page < 10; page++) {
    const url = `${EXPLORER_API}?module=logs&action=getLogs&fromBlock=${start}&toBlock=latest&address=${address}`;
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`explorer ${res.status}`);
    const j = (await res.json()) as { status: string; result: BsLog[] | string };
    if (!Array.isArray(j.result)) break;
    for (const l of j.result) {
      const item = decodeLeashLog(
        {
          address: l.address,
          topics: l.topics.filter(Boolean) as Hex[],
          data: l.data,
          blockNumber: Number(l.blockNumber),
          logIndex: Number(l.logIndex),
          tx: l.transactionHash,
          time: Number(l.timeStamp),
        },
        version,
      );
      if (item) out.push(item);
    }
    if (j.result.length < 1000) break;
    start = BigInt(Number(j.result[j.result.length - 1].blockNumber));
  }
  return out;
}

async function fromRpc(address: `0x${string}`, from: bigint, head: bigint, version: 1 | 2): Promise<FeedItem[]> {
  const start = head - 900n > from ? head - 900n : from;
  const logs = await publicClient.getLogs({ address, fromBlock: start, toBlock: head });
  const blocks = [...new Set(logs.map((l) => l.blockNumber!))].slice(-40);
  const times = new Map<bigint, number>();
  const headBlock = await publicClient.getBlock({ blockNumber: head });
  await Promise.all(
    blocks.map(async (b) => {
      try {
        times.set(b, Number((await publicClient.getBlock({ blockNumber: b })).timestamp));
      } catch {
        /* estimated below */
      }
    }),
  );
  return logs
    .map((l) => {
      const t = times.get(l.blockNumber!) ?? Number(headBlock.timestamp) - Number(head - l.blockNumber!) * 4;
      return decodeLeashLog(fromViemLog(l, t), version);
    })
    .filter((x): x is FeedItem => !!x);
}

async function load(includeV1: boolean): Promise<Activity> {
  const head = await publicClient.getBlockNumber();
  const sources: string[] = [];
  const all = new Map<string, FeedItem>();
  const add = (xs: FeedItem[]) => xs.forEach((x) => all.set(x.id, x));

  const targets: Array<[`0x${string}`, bigint, 1 | 2]> = [[LEASH, LEASH_DEPLOY_BLOCK, 2]];
  if (includeV1) targets.push([LEASH_V1, LEASH_V1_DEPLOY_BLOCK, 1]);

  await Promise.all(
    targets.map(async ([address, from, v]) => {
      const [ex, rpc] = await Promise.allSettled([fromExplorer(address, from, v), fromRpc(address, from, head, v)]);
      if (ex.status === "fulfilled") {
        add(ex.value);
        sources.push("explorer");
      }
      if (rpc.status === "fulfilled") {
        add(rpc.value);
        sources.push("rpc");
      }
      if (ex.status === "rejected" && rpc.status === "rejected") throw new Error("Aevum is not answering right now");
    }),
  );

  const items = [...all.values()].sort((a, b) => b.block - a.block || Number(b.id.split(":")[1]) - Number(a.id.split(":")[1]));
  return { items, head: Number(head), source: [...new Set(sources)].join("+"), updatedAt: Date.now() };
}

export async function GET(req: Request) {
  const includeV1 = new URL(req.url).searchParams.get("v1") === "1";
  const key = includeV1 ? "all" : "v2";
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 3000) return NextResponse.json(hit.value);
  try {
    const value = await load(includeV1);
    cache.set(key, { at: Date.now(), value });
    return NextResponse.json(value, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (hit) return NextResponse.json({ ...hit.value, stale: true });
    return NextResponse.json({ error: (e as Error).message }, { status: 503 });
  }
}

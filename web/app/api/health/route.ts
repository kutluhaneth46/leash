import { NextResponse } from "next/server";
import { LEASH, publicClient } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [block, chainId, mandates] = await Promise.all([
      publicClient.getBlockNumber(),
      publicClient.getChainId(),
      publicClient.readContract({
        address: LEASH,
        abi: [{ type: "function", name: "mandateCount", inputs: [], outputs: [{ type: "uint256" }], stateMutability: "view" }],
        functionName: "mandateCount",
      }),
    ]);
    return NextResponse.json({ ok: true, chainId, block: Number(block), contract: LEASH, mandates: Number(mandates) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message.split("\n")[0] }, { status: 503 });
  }
}

// Gasless relay for agent payment requests. The agent key in the browser signs a PayIntent; this route
// checks it and submits Leash.payBySig, paying only the gas. It can't change what was signed: the contract
// checks the signature, the nonce, the deadline and the attached proof hash itself.
import { NextResponse } from "next/server";
import { isAddress, isHex, parseEventLogs, recoverTypedDataAddress, type Hex } from "viem";
import { aevum, LEASH, publicClient } from "@/lib/config";
import { leashAbi } from "@/lib/leash-abi";
import { REASONS } from "@/lib/reasons";
import { allow, relayer } from "@/lib/server/relayer";
import { plainError } from "@/lib/reasons";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY = 24_000;
const MIN_GAS_BALANCE = 2n * 10n ** 15n; // 0.002 tQDAY
const uint = (v: unknown) => typeof v === "string" && /^\d{1,78}$/.test(v);
const b32 = (v: unknown) => isHex(v) && (v as string).length === 66;

function bad(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function GET() {
  const r = relayer();
  if (!r) return NextResponse.json({ ok: false, error: "relayer is not configured" });
  const balance = await publicClient.getBalance({ address: r.account.address });
  return NextResponse.json({ ok: true, address: r.account.address, balance: balance.toString(), contract: LEASH });
}

export async function POST(req: Request) {
  const r = relayer();
  if (!r) return bad("The relayer is offline right now.", 503);

  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  if (!allow(`ip:${ip}`, 12, 60_000) || !allow("all", 90, 60_000))
    return bad("Too many requests. Wait a minute and try again.", 429);

  const raw = await req.text();
  if (raw.length > MAX_BODY) return bad("Request is too large.", 413);
  let body: { intent?: Record<string, unknown>; signature?: unknown; proof?: { publicKey?: unknown; signature?: unknown } };
  try {
    body = JSON.parse(raw);
  } catch {
    return bad("Request is not JSON.");
  }
  const i = body.intent ?? {};
  if (!uint(i.mandateId) || !uint(i.amount) || !uint(i.nonce) || !uint(i.deadline)) return bad("Intent numbers are malformed.");
  if (typeof i.payee !== "string" || !isAddress(i.payee)) return bad("Payee is not an address.");
  if (!b32(i.invoiceId) || !b32(i.pqSigHash)) return bad("Invoice id or proof hash is malformed.");
  if (!isHex(body.signature) || (body.signature as string).length !== 132) return bad("Signature is malformed.");
  const pk = (body.proof?.publicKey ?? "0x") as Hex;
  const ps = (body.proof?.signature ?? "0x") as Hex;
  if (!isHex(pk) || !isHex(ps)) return bad("Proof is malformed.");
  const sizes = [(pk.length - 2) / 2, (ps.length - 2) / 2];
  if (!((sizes[0] === 0 && sizes[1] === 0) || (sizes[0] === 1952 && sizes[1] === 3309)))
    return bad("Proof must be empty or an ML-DSA-65 key and signature.");

  const intent = {
    mandateId: BigInt(i.mandateId as string),
    payee: i.payee as Hex,
    amount: BigInt(i.amount as string),
    invoiceId: i.invoiceId as Hex,
    pqSigHash: i.pqSigHash as Hex,
    nonce: BigInt(i.nonce as string),
    deadline: BigInt(i.deadline as string),
  };
  const signature = body.signature as Hex;

  try {
    const m = await publicClient.readContract({ address: LEASH, abi: leashAbi, functionName: "getMandate", args: [intent.mandateId] });
    if (m.owner === "0x0000000000000000000000000000000000000000") return bad("That mandate does not exist.");
    const signer = await recoverTypedDataAddress({
      domain: { name: "Leash", version: "2", chainId: aevum.id, verifyingContract: LEASH },
      types: {
        PayIntent: [
          { name: "mandateId", type: "uint256" },
          { name: "payee", type: "address" },
          { name: "amount", type: "uint256" },
          { name: "invoiceId", type: "bytes32" },
          { name: "pqSigHash", type: "bytes32" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
      },
      primaryType: "PayIntent",
      message: intent,
      signature,
    });
    if (signer.toLowerCase() !== m.agent.toLowerCase()) return bad("The signature is not from this mandate's agent.", 403);
    if (!allow(`agent:${signer.toLowerCase()}`, 20, 60_000)) return bad("This agent is sending too fast. Slow down.", 429);

    const gas = await publicClient.getBalance({ address: r.account.address });
    if (gas < MIN_GAS_BALANCE) return bad("The relayer is out of gas. Please tell the builder.", 503);

    const { request } = await publicClient.simulateContract({
      account: r.account,
      address: LEASH,
      abi: leashAbi,
      functionName: "payBySig",
      args: [intent, signature, { publicKey: pk, signature: ps }],
    });
    const hash = await r.wallet.writeContract({ ...request, gas: 1_500_000n });
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 45_000, pollingInterval: 1000 });
    if (receipt.status !== "success") return NextResponse.json({ ok: false, hash, error: "The transaction reverted." });
    const logs = parseEventLogs({ abi: leashAbi, logs: receipt.logs }).filter((l) => l.address.toLowerCase() === LEASH.toLowerCase());
    let outcome = "Unknown";
    let reason: string | undefined;
    let pendingId: string | undefined;
    let attested = false;
    for (const l of logs) {
      if (l.eventName === "PaymentExecuted") outcome = "Paid";
      if (l.eventName === "PaymentQueued") {
        outcome = "Queued";
        pendingId = l.args.pendingId.toString();
      }
      if (l.eventName === "PaymentBlocked") {
        outcome = "Refused";
        reason = REASONS[Number(l.args.reason)];
      }
      if (l.eventName === "InvoiceAttested") attested = true;
    }
    return NextResponse.json({ ok: true, hash, outcome, reason, pendingId, attested, block: Number(receipt.blockNumber) });
  } catch (e) {
    return bad(plainError(e), 422);
  }
}

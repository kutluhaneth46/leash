#!/usr/bin/env node
// Owner side commands, for setting up a demo from a terminal before the dashboard exists.
//   node src/owner.ts deposit 50
//   node src/owner.ts mandate <agent> <perTxCap> <dailyBudget> <approvalAbove> <days> <payee,payee,...> [label] [pq]
//   node src/owner.ts approve <pendingId> | reject <pendingId> | revoke <mandateId> | revoke-all | withdraw <amount>
//   node src/owner.ts require-pq <mandateId> [off]
import { createPublicClient, createWalletClient, erc20Abi, getAddress, http, parseEventLogs, stringToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, localChain, txLink, TUSD8_AEVUM } from "./chain.ts";
import { readKeyFile } from "./config.ts";
import { parseAmount } from "./invoice.ts";
import { leashAbi } from "./leash-abi.ts";

const env = process.env;
const chainId = Number(env.CHAIN_ID ?? aevumTestnet.id);
const rpc = env.RPC_URL ?? aevumTestnet.rpcUrls.default.http[0];
const chain = chainId === aevumTestnet.id ? aevumTestnet : localChain(chainId, rpc);
if (!env.OWNER_KEY_FILE || !env.LEASH_ADDRESS) throw new Error("set OWNER_KEY_FILE and LEASH_ADDRESS");
const account = privateKeyToAccount(readKeyFile(env.OWNER_KEY_FILE));
const leash = getAddress(env.LEASH_ADDRESS);
const token = getAddress(env.TOKEN_ADDRESS ?? TUSD8_AEVUM);
const pub = createPublicClient({ chain, transport: http(rpc) });
const wallet = createWalletClient({ chain, transport: http(rpc), account });

async function call(address: `0x${string}`, abi: typeof leashAbi | typeof erc20Abi, functionName: string, args: unknown[]) {
  const { request } = await pub.simulateContract({ account, address, abi, functionName, args } as never);
  const hash = await wallet.writeContract(request as never);
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`${functionName}: ${r.status} ${txLink(chain, hash) ?? hash}`);
  if (r.status !== "success") process.exit(1);
  return r;
}

const [cmd, ...a] = process.argv.slice(2);
switch (cmd) {
  case "deposit": {
    const amount = parseAmount(a[0]);
    await call(token, erc20Abi, "approve", [leash, amount]);
    await call(leash, leashAbi, "deposit", [amount]);
    break;
  }
  case "withdraw":
    await call(leash, leashAbi, "withdraw", [parseAmount(a[0]), account.address]);
    break;
  case "mandate": {
    const [agent, cap, budget, above, days, payees, label = "leash", pq = "off"] = a;
    const head = await pub.getBlock();
    const r = await call(leash, leashAbi, "createMandate", [
      {
        agent: getAddress(agent),
        perTxCap: parseAmount(cap),
        dailyBudget: parseAmount(budget),
        approvalThreshold: parseAmount(above),
        expiry: head.timestamp + BigInt(Math.round(Number(days) * 86400)),
        requirePqInvoice: pq === "pq",
        label: stringToHex(label.slice(0, 31), { size: 32 }),
      },
      payees.split(",").map((p) => getAddress(p.trim())),
    ]);
    const ev = parseEventLogs({ abi: leashAbi, logs: r.logs, eventName: "MandateCreated" })[0];
    console.log(`mandate id ${ev.args.mandateId}`);
    break;
  }
  case "approve":
    await call(leash, leashAbi, "approvePending", [BigInt(a[0])]);
    break;
  case "reject":
    await call(leash, leashAbi, "rejectPending", [BigInt(a[0])]);
    break;
  case "revoke":
    await call(leash, leashAbi, "revoke", [BigInt(a[0])]);
    break;
  case "require-pq":
    await call(leash, leashAbi, "setRequirePqInvoice", [BigInt(a[0]), a[1] !== "off"]);
    break;
  case "revoke-all":
    await call(leash, leashAbi, "revokeAll", []);
    break;
  default:
    console.log("commands: deposit, withdraw, mandate, require-pq, approve, reject, revoke, revoke-all");
    process.exit(cmd ? 1 : 0);
}

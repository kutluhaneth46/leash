// Same agent, real tUSD8: a local fork of Aevum testnet on chain id 440050 so nothing signed here can be
// replayed on the real network. Skips itself when the Aevum RPC can't be reached.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, erc20Abi, getAddress, keccak256, pad, parseEventLogs, toHex, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { InvoiceAgent } from "../../src/agent.ts";
import { LeashClient } from "../../src/leash.ts";
import { leashAbi } from "../../src/leash-abi.ts";
import { TUSD8_AEVUM } from "../../src/chain.ts";
import { deploy, DEV_KEYS, freshKey, inbox, send, startAnvil, writeInvoice } from "./harness.ts";

const RPC = process.env.AEVUM_RPC ?? "https://rpc-test.qday.info";
let reachable = true;
try {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
  reachable = (await r.json()).result === "0xabe5";
} catch {
  reachable = false;
}

test("agent pays real tUSD8 on a fork of Aevum testnet", { skip: !reachable && "Aevum RPC unreachable", timeout: 240_000 }, async () => {
  const h = await startAnvil({ chainId: 440050, forkUrl: RPC });
  after(() => h.stop());
  const OWNER = DEV_KEYS[0];
  const owner = privateKeyToAccount(OWNER).address;
  const vendor = privateKeyToAccount(freshKey()).address;

  // tUSD8 keeps balances in a mapping at slot 11; give the owner 200 tUSD8 on the fork only
  const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [owner, 11n]));
  await h.pub.request({ method: "anvil_setStorageAt" as never, params: [TUSD8_AEVUM, slot, pad(toHex(200_000_000n))] as never });
  const bal = (a: Address) => h.pub.readContract({ address: TUSD8_AEVUM, abi: erc20Abi, functionName: "balanceOf", args: [a] });
  assert.equal(await bal(owner), 200_000_000n);

  const leash = await deploy(h, OWNER, "Leash.sol/Leash.json", [TUSD8_AEVUM, "0x0000000000000000000000000000000000000000"]);
  await send(h, OWNER, TUSD8_AEVUM, erc20Abi, "approve", [leash, 100_000_000n]);
  await send(h, OWNER, leash, leashAbi, "deposit", [100_000_000n]);

  const agentKey = freshKey();
  const agentAddr = privateKeyToAccount(agentKey).address;
  const now = (await h.pub.getBlock()).timestamp;
  const r = await send(h, OWNER, leash, leashAbi, "createMandate", [
    {
      agent: agentAddr, perTxCap: 30_000_000n, dailyBudget: 50_000_000n, approvalThreshold: 10_000_000n,
      expiry: now + 86400n, requirePqInvoice: false, label: "0x" + "00".repeat(32),
    },
    [vendor],
  ]);
  const id = parseEventLogs({ abi: leashAbi, logs: r.logs, eventName: "MandateCreated" })[0].args.mandateId;

  const dir = inbox(h);
  writeInvoice(dir, "1.json", { number: "AEV-1", vendor: "Cloud", payee: vendor, amount: "9.99", currency: "tUSD8" });
  writeInvoice(dir, "2.json", { number: "AEV-2", vendor: "Cloud", payee: vendor, amount: "25", currency: "tUSD8" });

  const client = new LeashClient({
    chain: h.chain, rpcUrl: h.rpc, leash, pollingInterval: 100, agent: privateKeyToAccount(agentKey), relayer: privateKeyToAccount(DEV_KEYS[1]),
  });
  const agent = new InvoiceAgent({ client, mandateId: id, inboxDir: dir, statePath: `${h.dir}/state.json`, log: () => {} });
  assert.equal((await agent.tick()).sent, 2);
  assert.equal(await bal(vendor), 9_990_000n);

  const pending = Object.values(agent.state.decisions).find((d) => d.status === "queued")!;
  await send(h, OWNER, leash, leashAbi, "approvePending", [BigInt(pending.pendingId!)]);
  assert.equal((await agent.tick()).updated, 1);
  assert.equal(await bal(vendor), 34_990_000n);
  assert.equal(await bal(leash), 65_010_000n);
});

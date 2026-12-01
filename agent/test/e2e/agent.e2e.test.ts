import { test, after } from "node:test";
import assert from "node:assert/strict";
import { getAddress, parseEventLogs, zeroAddress, type Address, type Hex } from "viem";
import { invoiceDigest, pqKeygen, pqKeyHash, pqSign } from "../../src/pq.ts";
import { privateKeyToAccount } from "viem/accounts";
import { InvoiceAgent } from "../../src/agent.ts";
import { invoiceIdFor as idOf } from "../../src/invoice.ts";
import { LeashClient } from "../../src/leash.ts";
import { leashAbi } from "../../src/leash-abi.ts";
import { readKeyFile } from "../../src/config.ts";
import { artifact, deploy, DEV_KEYS, freshKey, inbox, keyFile, send, startAnvil, wallet, writeInvoice } from "./harness.ts";

const h = await startAnvil({ chainId: 31337 });
after(() => h.stop());

const OWNER = DEV_KEYS[0];
const RELAYER = DEV_KEYS[2];
const owner = privateKeyToAccount(OWNER).address;
const vendorA = getAddress("0x1111111111111111111111111111111111111111");
const vendorB = getAddress("0x2222222222222222222222222222222222222222");
const stranger = getAddress("0x3333333333333333333333333333333333333333");
const usdAbi = artifact("TestUSD8.sol/TestUSD8.json").abi;
const u = (n: number) => BigInt(Math.round(n * 1e6));

const usd = await deploy(h, OWNER, "TestUSD8.sol/TestUSD8.json");
const leash = await deploy(h, OWNER, "Leash.sol/Leash.json", [usd, zeroAddress]);
await send(h, OWNER, usd, usdAbi, "mint", [owner, u(1000)]);
await send(h, OWNER, usd, usdAbi, "approve", [leash, u(1000)]);
await send(h, OWNER, leash, leashAbi, "deposit", [u(500)]);

async function balance(a: Address): Promise<bigint> {
  return (await h.pub.readContract({ address: usd, abi: usdAbi, functionName: "balanceOf", args: [a] })) as bigint;
}

async function newMandate(agent: Address, payees: Address[], requirePqInvoice = false): Promise<bigint> {
  const now = (await h.pub.getBlock()).timestamp;
  const r = await send(h, OWNER, leash, leashAbi, "createMandate", [
    {
      agent,
      perTxCap: u(100),
      dailyBudget: u(150),
      approvalThreshold: u(50),
      expiry: now + 7n * 86400n,
      requirePqInvoice,
      label: "0x" + "00".repeat(32),
    },
    payees,
  ]);
  const ev = parseEventLogs({ abi: leashAbi, logs: r.logs, eventName: "MandateCreated" })[0];
  return ev.args.mandateId;
}

async function warpDays(d: number) {
  await h.pub.request({ method: "evm_increaseTime" as never, params: [d * 86400] as never });
  await h.pub.request({ method: "evm_mine" as never, params: [] as never });
}

const inv = (number: string, payee: Address, amount: string, extra: object = {}) => ({
  number, vendor: `Vendor ${number}`, payee, amount, currency: "tUSD8", ...extra,
});

test("agent pays, queues, refuses and stays idempotent, all decided by the contract", async () => {
  const agentKey = freshKey();
  const agentAddr = privateKeyToAccount(agentKey).address;
  await wallet(h, OWNER).sendTransaction({ to: agentAddr, value: 10n ** 18n });
  const id = await newMandate(agentAddr, [vendorA, vendorB]);

  const dir = inbox(h, "direct");
  writeInvoice(dir, "01.json", inv("INV-01", vendorA, "20"));
  writeInvoice(dir, "02.json", inv("INV-02", vendorB, "80"));
  writeInvoice(dir, "03.json", inv("INV-03", stranger, "5"));
  writeInvoice(dir, "04.json", inv("INV-04", vendorA, "150"));
  writeInvoice(dir, "05.json", inv("INV-01", vendorA, "20")); // same bill sent twice
  writeInvoice(dir, "06.json", "{not json");
  writeInvoice(dir, "07.json", inv("INV-07", vendorA, "5", { currency: "USDC" }));
  writeInvoice(dir, "08.json", inv("INV-08", vendorA, "45"));
  writeInvoice(dir, "09.json", inv("INV-09", vendorA, "60"));
  writeInvoice(dir, "10.json", inv("INV-10", vendorB, "49"));
  writeInvoice(dir, "11.json", inv("INV-11", vendorB, "40"));

  const logs: string[] = [];
  const client = new LeashClient({
    chain: h.chain, rpcUrl: h.rpc, leash, pollingInterval: 100, agent: privateKeyToAccount(readKeyFile(keyFile(h, "agent", agentKey))),
  });
  const agent = new InvoiceAgent({
    client, mandateId: id, inboxDir: dir, statePath: `${h.dir}/direct-state.json`, log: (l) => logs.push(l),
  });

  const s1 = await agent.tick();
  assert.equal(s1.seen, 11);
  assert.equal(s1.sent, 8, logs.join("\n")); // 01 02 03 04 08 09 10 11
  const byNumber = Object.fromEntries(Object.values(agent.state.decisions).map((d) => [d.number ?? d.file, d]));
  assert.equal(byNumber["INV-01"].status, "paid");
  assert.equal(byNumber["INV-02"].status, "queued");
  assert.equal(byNumber["INV-03"].status, "blocked");
  assert.equal(byNumber["INV-03"].reason, "PayeeNotAllowed");
  assert.equal(byNumber["INV-04"].reason, "OverPerTxCap");
  assert.equal(byNumber["06.json"].status, "invalid");
  assert.equal(byNumber["07.json"].status, "invalid");
  assert.equal(byNumber["INV-08"].status, "paid");
  assert.equal(byNumber["INV-09"].status, "queued");
  assert.equal(byNumber["INV-10"].status, "paid");
  assert.equal(byNumber["INV-11"].reason, "OverDailyBudget");
  assert.match(byNumber["INV-01"].txHash!, /^0x[0-9a-f]{64}$/);

  assert.equal(await balance(vendorA), u(65));
  assert.equal(await balance(vendorB), u(49));
  assert.equal(await balance(stranger), 0n);

  // refusals are on chain too
  const blocked = await h.pub.getContractEvents({ address: leash, abi: leashAbi, eventName: "PaymentBlocked", fromBlock: 0n });
  assert.equal(blocked.filter((e) => e.args.mandateId === id).length, 3);

  // nothing new, nothing sent
  const s2 = await agent.tick();
  assert.equal(s2.sent, 0);

  // owner approval can't break the daily budget today
  const pid02 = BigInt(byNumber["INV-02"].pendingId!);
  const pid09 = BigInt(byNumber["INV-09"].pendingId!);
  await assert.rejects(send(h, OWNER, leash, leashAbi, "approvePending", [pid02]));

  // next day: the owner approves 02 and rejects 09; the agent retries 11 on its own
  await warpDays(1);
  await send(h, OWNER, leash, leashAbi, "approvePending", [pid02]);
  await send(h, OWNER, leash, leashAbi, "rejectPending", [pid09]);
  const s3 = await agent.tick();
  assert.equal(s3.updated, 2);
  assert.equal(s3.sent, 1);
  const after = Object.fromEntries(Object.values(agent.state.decisions).map((d) => [d.number ?? d.file, d]));
  assert.equal(after["INV-02"].status, "approved");
  assert.equal(after["INV-09"].status, "rejected");
  assert.equal(after["INV-11"].status, "paid");
  assert.equal(await balance(vendorB), u(49 + 80 + 40));

  // kill switch: one transaction and the agent stands down
  await send(h, OWNER, leash, leashAbi, "revokeAll", []);
  writeInvoice(dir, "12.json", inv("INV-12", vendorA, "1"));
  const s4 = await agent.tick();
  assert.ok(s4.standDown);
  assert.equal(s4.sent, 0);
  assert.equal(await balance(vendorA), u(65));
});

test("gasless mode: the agent key holds no gas, a relayer submits its signed intent", async () => {
  const agentKey = freshKey();
  const agentAddr = privateKeyToAccount(agentKey).address;
  const id = await newMandate(agentAddr, [vendorA]);
  const dir = inbox(h, "relayed");
  writeInvoice(dir, "a.json", inv("R-1", vendorA, "7.25"));
  writeInvoice(dir, "b.json", inv("R-2", vendorA, "60"));

  const client = new LeashClient({
    chain: h.chain, rpcUrl: h.rpc, leash, pollingInterval: 100,
    agent: privateKeyToAccount(agentKey), relayer: privateKeyToAccount(RELAYER as Hex),
  });
  const agent = new InvoiceAgent({ client, mandateId: id, inboxDir: dir, statePath: `${h.dir}/relayed-state.json`, log: () => {} });
  const before = await balance(vendorA);
  const s = await agent.tick();
  assert.equal(s.sent, 2);
  assert.equal(await balance(vendorA), before + u(7.25));
  assert.equal(await h.pub.getBalance({ address: agentAddr }), 0n);
  const st = Object.values(agent.state.decisions);
  assert.deepEqual(st.map((d) => d.status).sort(), ["paid", "queued"], JSON.stringify(st));
});

test("the agent refuses to run with a key that is not the mandate's agent", async () => {
  const id = await newMandate(privateKeyToAccount(freshKey()).address, [vendorA]);
  const client = new LeashClient({ chain: h.chain, rpcUrl: h.rpc, leash, pollingInterval: 100, agent: privateKeyToAccount(freshKey()) });
  const agent = new InvoiceAgent({ client, mandateId: id, inboxDir: inbox(h, "x"), statePath: `${h.dir}/x.json`, log: () => {} });
  await assert.rejects(agent.tick(), /not the agent/);
});

test("key files must be private", async () => {
  const { chmodSync } = await import("node:fs");
  const p = keyFile(h, "loose", freshKey());
  chmodSync(p, 0o644);
  assert.throws(() => readKeyFile(p), /chmod 600/);
});

test("post quantum invoices: signed bills pay with the proof anchored, forged or unsigned ones never do", async () => {
  const vendorKey = freshKey();
  const vendorC = privateKeyToAccount(vendorKey).address;
  await wallet(h, OWNER).sendTransaction({ to: vendorC, value: 10n ** 17n });
  const keys = pqKeygen(new Uint8Array(32).fill(9));
  const other = pqKeygen(new Uint8Array(32).fill(10));
  await send(h, vendorKey, leash, leashAbi, "registerPqKey", [keys.publicKey]);
  assert.equal(await h.pub.readContract({ address: leash, abi: leashAbi, functionName: "pqKeyHash", args: [vendorC] }), pqKeyHash(keys.publicKey));

  const agentKey = freshKey();
  const agentAddr = privateKeyToAccount(agentKey).address;
  const id = await newMandate(agentAddr, [vendorA, vendorC], true);
  const client = new LeashClient({
    chain: h.chain, rpcUrl: h.rpc, leash, pollingInterval: 100, agent: privateKeyToAccount(agentKey), relayer: privateKeyToAccount(RELAYER),
  });

  const signed = (number: string, amount: string, signAmount = amount, k = keys, billTo: Address = owner) => {
    const body = inv(number, vendorC, amount, { billTo });
    const digest = invoiceDigest({
      chainId: h.chain.id, token: usd, billTo, payee: vendorC, amount: u(Number(signAmount)),
      invoiceId: idOf(vendorC, number),
    });
    return { ...body, pq: { publicKey: k.publicKey, signature: pqSign(digest, k.secretKey) } };
  };

  // the off chain digest must be byte for byte the contract's
  const sample = idOf(vendorC, "PQ-1");
  assert.equal(
    await client.invoiceDigest(owner, vendorC, u(12), sample),
    invoiceDigest({ chainId: h.chain.id, token: usd, billTo: owner, payee: vendorC, amount: u(12), invoiceId: sample }),
  );

  const dir = inbox(h, "pq");
  writeInvoice(dir, "1.json", signed("PQ-1", "12"));
  writeInvoice(dir, "2.json", inv("PQ-2", vendorA, "5")); // no proof on a mandate that demands one
  writeInvoice(dir, "3.json", signed("PQ-3", "40", "4")); // amount changed after signing
  writeInvoice(dir, "4.json", signed("PQ-4", "6", "6", other)); // signed with a key nobody registered
  writeInvoice(dir, "5.json", signed("PQ-5", "7", "7", keys, stranger)); // billed to someone else

  const before = await balance(vendorC);
  const logs: string[] = [];
  const agent = new InvoiceAgent({ client, mandateId: id, inboxDir: dir, statePath: `${h.dir}/pq-state.json`, log: (l) => logs.push(l) });
  const s = await agent.tick();
  assert.equal(s.sent, 3, logs.join("\n")); // 1, 2 and 4 go on chain; 3 and 5 are stopped by the agent

  const d = Object.fromEntries(Object.values(agent.state.decisions).map((x) => [x.number, x]));
  assert.equal(d["PQ-1"].status, "paid");
  assert.equal(d["PQ-1"].pq, "anchored");
  assert.equal(d["PQ-2"].reason, "MissingPqProof");
  assert.equal(d["PQ-3"].status, "blocked");
  assert.match(d["PQ-3"].reason!, /does not verify/);
  assert.equal(d["PQ-3"].txHash, undefined);
  assert.equal(d["PQ-4"].reason, "PqKeyMismatch");
  assert.match(d["PQ-5"].reason!, /not to the mandate owner/);
  assert.equal(await balance(vendorC), before + u(12));

  const r = await h.pub.getTransactionReceipt({ hash: d["PQ-1"].txHash as Hex });
  const att = parseEventLogs({ abi: leashAbi, logs: r.logs, eventName: "InvoiceAttested" })[0];
  assert.equal(att.args.keyHash, pqKeyHash(keys.publicKey));
  assert.equal(att.args.verifiedOnChain, false);

  // a second pass changes nothing
  assert.equal((await agent.tick()).sent, 0);
});

#!/usr/bin/env node
// Vendor side: make an ML-DSA-65 key, tie it to the vendor's payout address on chain, and sign invoices.
//   node src/vendor.ts keygen <keys.json>
//   node src/vendor.ts register <keys.json>             (VENDOR_KEY_FILE pays the gas and is the payee)
//   node src/vendor.ts sign <keys.json> <invoice.json> <billTo>
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, getAddress, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, localChain, txLink } from "./chain.ts";
import { readKeyFile } from "./config.ts";
import { parseInvoice } from "./invoice.ts";
import { leashAbi } from "./leash-abi.ts";
import { pqKeygen, pqKeyHash, pqSign, pqVerify, type PqKeys } from "./pq.ts";

const env = process.env;
const chainId = Number(env.CHAIN_ID ?? aevumTestnet.id);
const rpc = env.RPC_URL ?? aevumTestnet.rpcUrls.default.http[0];
const chain = chainId === aevumTestnet.id ? aevumTestnet : localChain(chainId, rpc);
const pub = createPublicClient({ chain, transport: http(rpc) });

function leash() {
  if (!env.LEASH_ADDRESS) throw new Error("set LEASH_ADDRESS");
  return getAddress(env.LEASH_ADDRESS);
}

function readKeys(path: string): PqKeys {
  if ((statSync(path).mode & 0o077) !== 0) throw new Error(`${path} is readable by other users, run: chmod 600 ${path}`);
  const k = JSON.parse(readFileSync(path, "utf8")) as PqKeys;
  if (!k.publicKey || !k.secretKey) throw new Error(`${path} is not an ML-DSA key file`);
  return k;
}

const [cmd, ...a] = process.argv.slice(2);
switch (cmd) {
  case "keygen": {
    if (!a[0]) throw new Error("usage: keygen <keys.json>");
    if (existsSync(a[0])) throw new Error(`${a[0]} exists, refusing to overwrite a key`);
    const k = pqKeygen();
    writeFileSync(a[0], JSON.stringify(k), { mode: 0o600 });
    chmodSync(a[0], 0o600);
    console.log(`ML-DSA-65 key written to ${a[0]}, key hash ${pqKeyHash(k.publicKey)}`);
    break;
  }
  case "register": {
    const k = readKeys(a[0]);
    if (!env.VENDOR_KEY_FILE) throw new Error("set VENDOR_KEY_FILE to the payout address key");
    const account = privateKeyToAccount(readKeyFile(env.VENDOR_KEY_FILE));
    const wallet = createWalletClient({ chain, transport: http(rpc), account });
    const { request } = await pub.simulateContract({
      account,
      address: leash(),
      abi: leashAbi,
      functionName: "registerPqKey",
      args: [k.publicKey],
    });
    const hash = await wallet.writeContract(request);
    const r = await pub.waitForTransactionReceipt({ hash });
    console.log(`registerPqKey for ${account.address}: ${r.status} ${txLink(chain, hash) ?? hash}`);
    break;
  }
  case "sign": {
    const [keysPath, invoicePath, billTo] = a;
    if (!billTo) throw new Error("usage: sign <keys.json> <invoice.json> <billTo>");
    const k = readKeys(keysPath);
    const raw = JSON.parse(readFileSync(invoicePath, "utf8"));
    delete raw.pq;
    raw.billTo = getAddress(billTo);
    const parsed = parseInvoice(raw);
    if (!parsed.ok) throw new Error(parsed.error);
    const inv = parsed.invoice;
    const digest: Hex = await pub.readContract({
      address: leash(),
      abi: leashAbi,
      functionName: "invoiceDigest",
      args: [inv.billTo!, inv.payee, inv.amount, inv.invoiceId],
    });
    const signature = pqSign(digest, k.secretKey);
    if (!pqVerify(digest, { publicKey: k.publicKey, signature })) throw new Error("self check failed");
    raw.pq = { publicKey: k.publicKey, signature };
    writeFileSync(invoicePath, JSON.stringify(raw, null, 2));
    console.log(`signed ${inv.number}: digest ${digest}`);
    break;
  }
  default:
    console.log("commands: keygen, register, sign");
    process.exit(cmd ? 1 : 0);
}

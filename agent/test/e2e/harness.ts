// Starts a throwaway anvil chain and deploys Leash on it, so the agent can be tested end to end.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createWalletClient,
  http,
  type Abi,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { localChain } from "../../src/chain.ts";

const out = (p: string) => fileURLToPath(new URL(`../../../contracts/out/${p}`, import.meta.url));
export const artifact = (p: string) => JSON.parse(readFileSync(out(p), "utf8")) as { abi: Abi; bytecode: { object: Hex } };

// anvil's well known dev keys; only ever used on this local chain
export const DEV_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
] as const;

export type Harness = {
  chain: Chain;
  rpc: string;
  pub: PublicClient;
  anvil: ChildProcess;
  dir: string;
  stop: () => void;
};

export async function startAnvil(opts: { forkUrl?: string; chainId: number }): Promise<Harness> {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const args = ["--port", String(port), "--chain-id", String(opts.chainId), "--silent", "--hardfork", "shanghai"];
  if (opts.forkUrl) args.push("--fork-url", opts.forkUrl);
  const home = `${process.env.HOME}/.foundry/bin/anvil`;
  const bin = process.env.ANVIL_BIN ?? (existsSync(home) ? home : "anvil");
  const anvil = spawn(bin, args, { stdio: "ignore" });
  const rpc = `http://127.0.0.1:${port}`;
  const chain = localChain(opts.chainId, rpc);
  const pub = createPublicClient({ chain, transport: http(rpc), pollingInterval: 100 });
  for (let i = 0; i < 100; i++) {
    try {
      await pub.getChainId();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (i === 99) throw new Error("anvil did not start");
  }
  const dir = mkdtempSync(join(tmpdir(), "leash-e2e-"));
  return { chain, rpc, pub, anvil, dir, stop: () => anvil.kill("SIGTERM") };
}

export function wallet(h: Harness, key: Hex) {
  return createWalletClient({ chain: h.chain, transport: http(h.rpc), account: privateKeyToAccount(key), pollingInterval: 100 });
}

export async function deploy(h: Harness, key: Hex, file: string, args: unknown[] = []): Promise<Address> {
  const a = artifact(file);
  const w = wallet(h, key);
  const hash = await w.deployContract({ abi: a.abi, bytecode: a.bytecode.object, args });
  const r = await h.pub.waitForTransactionReceipt({ hash });
  if (!r.contractAddress) throw new Error(`deploy of ${file} failed`);
  return r.contractAddress;
}

export async function send(h: Harness, key: Hex, address: Address, abi: Abi, functionName: string, args: unknown[]) {
  const w = wallet(h, key);
  const { request } = await h.pub.simulateContract({
    account: w.account,
    address,
    abi,
    functionName,
    args,
  } as never);
  const hash = await w.writeContract(request as never);
  const r = await h.pub.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${functionName} reverted`);
  return r;
}

export function keyFile(h: Harness, name: string, key: Hex): string {
  const p = join(h.dir, `${name}.key`);
  writeFileSync(p, key);
  chmodSync(p, 0o600);
  return p;
}

export function inbox(h: Harness, name = "inbox"): string {
  const p = join(h.dir, name);
  mkdirSync(p, { recursive: true });
  return p;
}

export function writeInvoice(dir: string, file: string, body: unknown) {
  writeFileSync(join(dir, file), typeof body === "string" ? body : JSON.stringify(body));
}

export const freshKey = generatePrivateKey;

import { readFileSync, statSync } from "node:fs";
import { getAddress, type Address, type Chain, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { aevumTestnet, localChain } from "./chain.ts";

export type Config = {
  chain: Chain;
  rpcUrl: string;
  leash: Address;
  mandateId: bigint;
  agent: PrivateKeyAccount;
  relayer?: PrivateKeyAccount;
  inboxDir: string;
  statePath: string;
  intervalSec: number;
  recordRefusals: boolean;
};

/** Keys are read from files only, never from the command line or plain env values, and never printed. */
export function readKeyFile(path: string): Hex {
  const mode = statSync(path).mode & 0o077;
  if (mode !== 0) throw new Error(`${path} is readable by other users, run: chmod 600 ${path}`);
  const key = readFileSync(path, "utf8").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${path} does not hold a 32 byte hex private key`);
  return key as Hex;
}

function need(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const chainId = Number(env.CHAIN_ID ?? aevumTestnet.id);
  const rpcUrl = env.RPC_URL ?? aevumTestnet.rpcUrls.default.http[0];
  const chain = chainId === aevumTestnet.id ? aevumTestnet : localChain(chainId, rpcUrl);
  const agent = privateKeyToAccount(readKeyFile(need(env, "AGENT_KEY_FILE")));
  const relayer = env.RELAYER_KEY_FILE ? privateKeyToAccount(readKeyFile(env.RELAYER_KEY_FILE)) : undefined;
  if (relayer && relayer.address === agent.address) throw new Error("relayer and agent must be different keys");
  return {
    chain,
    rpcUrl,
    leash: getAddress(need(env, "LEASH_ADDRESS")),
    mandateId: BigInt(need(env, "MANDATE_ID")),
    agent,
    relayer,
    inboxDir: env.INBOX_DIR ?? "./inbox",
    statePath: env.STATE_FILE ?? "./.leash-state/state.json",
    intervalSec: Math.max(5, Number(env.INTERVAL_SEC ?? 30)),
    recordRefusals: env.RECORD_REFUSALS !== "false",
  };
}

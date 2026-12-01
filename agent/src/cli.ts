#!/usr/bin/env node
import { formatAmount } from "./invoice.ts";
import { InvoiceAgent } from "./agent.ts";
import { LeashClient } from "./leash.ts";
import { loadConfig } from "./config.ts";

const usage = `leash agent

  node src/cli.ts once     work through the inbox one time
  node src/cli.ts run      keep watching the inbox every INTERVAL_SEC seconds
  node src/cli.ts status   show the mandate, today's budget and the decisions so far

Environment: LEASH_ADDRESS, MANDATE_ID, AGENT_KEY_FILE, optional RELAYER_KEY_FILE, INBOX_DIR,
STATE_FILE, INTERVAL_SEC, RECORD_REFUSALS=false, RPC_URL and CHAIN_ID (default Aevum testnet 44005).`;

async function main() {
  const cmd = process.argv[2];
  if (!cmd || !["once", "run", "status"].includes(cmd)) {
    console.log(usage);
    process.exit(cmd ? 1 : 0);
  }
  const cfg = loadConfig();
  const client = new LeashClient({
    chain: cfg.chain,
    rpcUrl: cfg.rpcUrl,
    leash: cfg.leash,
    agent: cfg.agent,
    relayer: cfg.relayer,
  });
  const agent = new InvoiceAgent({
    client,
    mandateId: cfg.mandateId,
    inboxDir: cfg.inboxDir,
    statePath: cfg.statePath,
    recordRefusals: cfg.recordRefusals,
  });

  if (cmd === "status") {
    const m = await client.mandate(cfg.mandateId);
    const [active, left, vault] = await Promise.all([
      client.isActive(cfg.mandateId),
      client.remainingToday(cfg.mandateId),
      client.vaultBalance(m.owner),
    ]);
    console.log(`mandate #${cfg.mandateId} on chain ${cfg.chain.id}: ${active ? "active" : "inactive"}`);
    console.log(`  agent ${m.agent}, owner ${m.owner}`);
    console.log(
      `  per payment cap ${formatAmount(m.perTxCap)}, daily budget ${formatAmount(m.dailyBudget)}, ` +
        `approval above ${formatAmount(m.approvalThreshold)}, expires ${new Date(Number(m.expiry) * 1000).toISOString()}`,
    );
    console.log(`  left today ${formatAmount(left)} tUSD8, owner vault ${formatAmount(vault)} tUSD8`);
    console.log(`  mode: ${cfg.relayer ? `gasless, relayed by ${cfg.relayer.address}` : "agent sends its own transactions"}`);
    for (const d of Object.values(agent.state.decisions))
      console.log(`  ${d.status.padEnd(8)} ${d.number ?? d.file} ${d.amount ?? ""} ${d.reason ?? ""} ${d.link ?? ""}`.trimEnd());
    return;
  }

  if (cmd === "once") {
    const s = await agent.tick();
    console.log(`[leash] done: ${s.seen} invoices seen, ${s.sent} sent, ${s.updated} pending updates`);
    return;
  }

  let stop = false;
  process.on("SIGINT", () => (stop = true));
  process.on("SIGTERM", () => (stop = true));
  console.log(`[leash] watching ${cfg.inboxDir} every ${cfg.intervalSec}s for mandate #${cfg.mandateId}`);
  while (!stop) {
    try {
      await agent.tick();
    } catch (e) {
      console.error(`[leash] pass failed: ${(e as Error).message.split("\n")[0]}`);
    }
    for (let i = 0; i < cfg.intervalSec && !stop; i++) await new Promise((r) => setTimeout(r, 1000));
  }
}

main().catch((e) => {
  console.error(`[leash] ${(e as Error).message}`);
  process.exit(1);
});

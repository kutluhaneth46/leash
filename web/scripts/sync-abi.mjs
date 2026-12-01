// Copies the Leash ABI from the agent package so the dashboard always matches the deployed contract.
import { copyFileSync } from "node:fs";
copyFileSync(new URL("../../agent/src/leash-abi.ts", import.meta.url), new URL("../lib/leash-abi.ts", import.meta.url));
console.log("synced lib/leash-abi.ts");

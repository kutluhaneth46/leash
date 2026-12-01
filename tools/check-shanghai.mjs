#!/usr/bin/env node
// Aevum runs the Shanghai EVM. This walks the bytecode of every contract compiled from contracts/src and
// fails if it finds an opcode that only exists from Cancun on (TLOAD, TSTORE, MCOPY, BLOBHASH, BLOBBASEFEE).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const banned = new Map([[0x49, "BLOBHASH"], [0x4a, "BLOBBASEFEE"], [0x5c, "TLOAD"], [0x5d, "TSTORE"], [0x5e, "MCOPY"]]);
const root = process.argv[2] ?? "contracts/out";

const files = [];
(function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (entry.endsWith(".json")) files.push(full);
  }
})(root);

function scan(hex) {
  const code = Buffer.from(hex.replace(/^0x/, ""), "hex");
  if (!code.length) return [];
  // solc appends CBOR metadata whose length sits in the last two bytes; skip it
  const tail = code.length >= 2 ? code.readUInt16BE(code.length - 2) + 2 : 0;
  const stop = tail < code.length ? code.length - tail : code.length;
  const hits = [];
  for (let pc = 0; pc < stop; pc++) {
    const op = code[pc];
    if (banned.has(op)) hits.push(`${banned.get(op)}@${pc}`);
    if (op >= 0x60 && op <= 0x7f) pc += op - 0x5f; // jump over PUSH data
  }
  return hits;
}

let checked = 0;
let bad = 0;
for (const file of files) {
  const artifact = JSON.parse(readFileSync(file, "utf8"));
  const target = Object.keys(artifact.metadata?.settings?.compilationTarget ?? {})[0] ?? "";
  if (!target.startsWith("src/")) continue;
  for (const hex of [artifact.bytecode?.object, artifact.deployedBytecode?.object]) {
    if (!hex || hex === "0x") continue;
    checked++;
    const hits = scan(hex);
    if (hits.length) {
      bad++;
      console.error(`${target}: ${hits.join(", ")}`);
    }
  }
}
if (!checked) {
  console.error(`no artifacts from src/ found under ${root}, run forge build first`);
  process.exit(1);
}
console.log(bad ? `${bad} bytecode blobs use Cancun opcodes` : `ok: ${checked} bytecode blobs are Shanghai safe`);
process.exit(bad ? 1 : 0);

// ML-DSA-65 (FIPS 204) invoice signatures. A vendor signs the 32 byte digest that Leash.invoiceDigest returns,
// which binds the chain, the token, who is billed, who is paid, the amount and the invoice id. The agent checks
// the signature before it spends anything, and Leash anchors the proof on chain.
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { randomBytes } from "node:crypto";
import { bytesToHex, encodeAbiParameters, hexToBytes, keccak256, toBytes, type Address, type Hex } from "viem";

export const PQ_PUBLIC_KEY_BYTES = 1952;
export const PQ_SECRET_KEY_BYTES = 4032;
export const PQ_SIGNATURE_BYTES = 3309;
export const PQ_INVOICE_TAG = keccak256(toBytes("LEASH_PQ_INVOICE_V1"));

export type PqKeys = { publicKey: Hex; secretKey: Hex };
export type PqProof = { publicKey: Hex; signature: Hex };

/** New ML-DSA-65 key pair. Pass a 32 byte seed only in tests. */
export function pqKeygen(seed?: Uint8Array): PqKeys {
  const k = ml_dsa65.keygen(seed ?? new Uint8Array(randomBytes(32)));
  return { publicKey: bytesToHex(k.publicKey), secretKey: bytesToHex(k.secretKey) };
}

/** Same digest as Leash.invoiceDigest, computed off chain. */
export function invoiceDigest(
  p: { chainId: number; token: Address; billTo: Address; payee: Address; amount: bigint; invoiceId: Hex },
): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "address" },
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
      ],
      [PQ_INVOICE_TAG, BigInt(p.chainId), p.token, p.billTo, p.payee, p.amount, p.invoiceId],
    ),
  );
}

export function pqSign(digest: Hex, secretKey: Hex): Hex {
  return bytesToHex(ml_dsa65.sign(hexToBytes(digest), hexToBytes(secretKey)));
}

export function pqVerify(digest: Hex, proof: PqProof): boolean {
  try {
    const pk = hexToBytes(proof.publicKey);
    const sig = hexToBytes(proof.signature);
    if (pk.length !== PQ_PUBLIC_KEY_BYTES || sig.length !== PQ_SIGNATURE_BYTES) return false;
    return ml_dsa65.verify(sig, hexToBytes(digest), pk);
  } catch {
    return false;
  }
}

export const pqKeyHash = (publicKey: Hex): Hex => keccak256(publicKey);
export const pqSigHash = (signature: Hex): Hex => keccak256(signature);

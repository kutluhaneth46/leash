import {
  createPublicClient,
  createWalletClient,
  http,
  parseEventLogs,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { randomBytes } from "node:crypto";
import { leashAbi } from "./leash-abi.ts";
import { pqSigHash, type PqProof } from "./pq.ts";

export const OUTCOMES = ["Paid", "Queued", "Blocked"] as const;
export const REASONS = [
  "None",
  "Revoked",
  "Expired",
  "PayeeNotAllowed",
  "ZeroAmount",
  "OverPerTxCap",
  "OverDailyBudget",
  "InsufficientVault",
  "DuplicateInvoice",
  "MissingPqProof",
  "PqKeyMismatch",
  "BadPqSignature",
] as const;
export const PENDING_STATUS = ["None", "Waiting", "Approved", "Rejected", "Expired"] as const;
export const INVOICE_STATE = ["None", "Queued", "Paid", "Rejected"] as const;

/** Refusals that can clear up by themselves: a new day, or the owner topping up the vault. */
export const TRANSIENT_REASONS = new Set<string>(["OverDailyBudget", "InsufficientVault"]);

export type Outcome = (typeof OUTCOMES)[number];
export type Reason = (typeof REASONS)[number];

export type PayResult = {
  outcome: Outcome;
  /** True when the receipt holds an InvoiceAttested event for this invoice. */
  attested?: boolean;
  reason?: Reason;
  pendingId?: bigint;
  txHash: Hex;
};

export type LeashClientOptions = {
  chain: Chain;
  rpcUrl: string;
  leash: Address;
  agent: Account;
  /** When set, the agent only signs and this account sends the transaction (gasless agent). */
  relayer?: Account;
  /** How often to poll for receipts, in ms. */
  pollingInterval?: number;
};

export class LeashClient {
  readonly chain: Chain;
  readonly address: Address;
  readonly agent: Account;
  readonly relayer?: Account;
  readonly pub: PublicClient;
  private readonly agentWallet: WalletClient;
  private readonly relayerWallet?: WalletClient;

  constructor(o: LeashClientOptions) {
    this.chain = o.chain;
    this.address = o.leash;
    this.agent = o.agent;
    this.relayer = o.relayer;
    const transport = http(o.rpcUrl, { retryCount: 3, timeout: 20_000 });
    const pollingInterval = o.pollingInterval ?? 1_000;
    this.pub = createPublicClient({ chain: o.chain, transport, pollingInterval });
    this.agentWallet = createWalletClient({ chain: o.chain, transport, account: o.agent, pollingInterval });
    if (o.relayer)
      this.relayerWallet = createWalletClient({ chain: o.chain, transport, account: o.relayer, pollingInterval });
  }

  async mandate(id: bigint) {
    return this.pub.readContract({ address: this.address, abi: leashAbi, functionName: "getMandate", args: [id] });
  }

  async isActive(id: bigint): Promise<boolean> {
    return this.pub.readContract({ address: this.address, abi: leashAbi, functionName: "isActive", args: [id] });
  }

  async remainingToday(id: bigint): Promise<bigint> {
    return this.pub.readContract({
      address: this.address,
      abi: leashAbi,
      functionName: "remainingToday",
      args: [id],
    });
  }

  async vaultBalance(owner: Address): Promise<bigint> {
    return this.pub.readContract({
      address: this.address,
      abi: leashAbi,
      functionName: "vaultBalance",
      args: [owner],
    });
  }

  async invoiceState(owner: Address, invoiceId: Hex): Promise<(typeof INVOICE_STATE)[number]> {
    const s = await this.pub.readContract({
      address: this.address,
      abi: leashAbi,
      functionName: "invoiceState",
      args: [owner, invoiceId],
    });
    return INVOICE_STATE[s];
  }

  async preview(
    id: bigint,
    payee: Address,
    amount: bigint,
    invoiceId: Hex,
    /** keccak256 of the vendor's ML-DSA public key for a signed invoice, or nothing for an unsigned one. */
    pqKey: Hex = `0x${"0".repeat(64)}`,
  ): Promise<{ outcome: Outcome; reason: Reason }> {
    const [o, r] = await this.pub.readContract({
      address: this.address,
      abi: leashAbi,
      functionName: "preview",
      args: [id, payee, amount, invoiceId, pqKey],
    });
    return { outcome: OUTCOMES[o], reason: REASONS[r] };
  }

  /** The digest the payee signs with ML-DSA-65, straight from the contract. */
  async invoiceDigest(billTo: Address, payee: Address, amount: bigint, invoiceId: Hex): Promise<Hex> {
    return this.pub.readContract({
      address: this.address,
      abi: leashAbi,
      functionName: "invoiceDigest",
      args: [billTo, payee, amount, invoiceId],
    });
  }

  async pqKeyHash(payee: Address): Promise<Hex> {
    return this.pub.readContract({ address: this.address, abi: leashAbi, functionName: "pqKeyHash", args: [payee] });
  }

  async pqVerifier(): Promise<Address> {
    return this.pub.readContract({ address: this.address, abi: leashAbi, functionName: "pqVerifier" });
  }

  async pendingStatus(pendingId: bigint): Promise<(typeof PENDING_STATUS)[number]> {
    const p = await this.pub.readContract({
      address: this.address,
      abi: leashAbi,
      functionName: "getPending",
      args: [pendingId],
    });
    return PENDING_STATUS[p.status];
  }

  /** Sends the payment request. With `proof` it goes through payAttested, or payBySig with pqSigHash set. */
  async pay(id: bigint, payee: Address, amount: bigint, invoiceId: Hex, proof?: PqProof): Promise<PayResult> {
    let hash: Hex;
    const attached = proof ?? { publicKey: "0x" as Hex, signature: "0x" as Hex };
    if (this.relayerWallet && this.relayer) {
      // the deadline follows chain time, not the local clock, so a skewed machine can't produce dead intents
      const head = await this.pub.getBlock({ blockTag: "latest" });
      const intent = {
        mandateId: id,
        payee,
        amount,
        invoiceId,
        pqSigHash: proof ? pqSigHash(proof.signature) : (`0x${"0".repeat(64)}` as Hex),
        nonce: BigInt(`0x${randomBytes(32).toString("hex")}`),
        deadline: head.timestamp + 600n,
      };
      const signature = await this.agentWallet.signTypedData({
        account: this.agent,
        domain: { name: "Leash", version: "2", chainId: this.chain.id, verifyingContract: this.address },
        types: {
          PayIntent: [
            { name: "mandateId", type: "uint256" },
            { name: "payee", type: "address" },
            { name: "amount", type: "uint256" },
            { name: "invoiceId", type: "bytes32" },
            { name: "pqSigHash", type: "bytes32" },
            { name: "nonce", type: "uint256" },
            { name: "deadline", type: "uint256" },
          ],
        },
        primaryType: "PayIntent",
        message: intent,
      });
      const { request } = await this.pub.simulateContract({
        account: this.relayer,
        address: this.address,
        abi: leashAbi,
        functionName: "payBySig",
        args: [intent, signature, attached],
      });
      hash = await this.relayerWallet.writeContract(request);
    } else {
      if (proof) {
        const { request } = await this.pub.simulateContract({
          account: this.agent,
          address: this.address,
          abi: leashAbi,
          functionName: "payAttested",
          args: [id, payee, amount, invoiceId, proof],
        });
        hash = await this.agentWallet.writeContract(request);
      } else {
        const { request } = await this.pub.simulateContract({
          account: this.agent,
          address: this.address,
          abi: leashAbi,
          functionName: "pay",
          args: [id, payee, amount, invoiceId],
        });
        hash = await this.agentWallet.writeContract(request);
      }
    }
    const receipt = await this.pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
    return { ...this.decode(receipt, invoiceId), txHash: hash };
  }

  /** Reads what the contract decided straight from the receipt's events. */
  decode(receipt: TransactionReceipt, invoiceId: Hex): Omit<PayResult, "txHash"> {
    const logs = parseEventLogs({ abi: leashAbi, logs: receipt.logs }).filter(
      (l) => l.address.toLowerCase() === this.address.toLowerCase(),
    );
    const attested = logs.some((l) => l.eventName === "InvoiceAttested" && l.args.invoiceId === invoiceId);
    for (const l of logs) {
      if (l.eventName === "PaymentExecuted" && l.args.invoiceId === invoiceId) return { outcome: "Paid", attested };
      if (l.eventName === "PaymentQueued" && l.args.invoiceId === invoiceId)
        return { outcome: "Queued", pendingId: l.args.pendingId, attested };
      if (l.eventName === "PaymentBlocked" && l.args.invoiceId === invoiceId)
        return { outcome: "Blocked", reason: REASONS[l.args.reason] };
    }
    throw new Error(`no Leash decision event in ${receipt.transactionHash}`);
  }
}

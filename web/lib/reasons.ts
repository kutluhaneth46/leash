// Plain language for every refusal the contract can record, and for the errors a transaction can hit.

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
export type Reason = (typeof REASONS)[number];

export const REASON_TEXT: Record<Reason, string> = {
  None: "Allowed",
  Revoked: "The owner revoked this mandate",
  Expired: "The mandate has expired",
  PayeeNotAllowed: "Payee is not on the allow list",
  ZeroAmount: "Amount is zero",
  OverPerTxCap: "Above the per payment cap",
  OverDailyBudget: "Over today's budget",
  InsufficientVault: "Not enough money in the vault",
  DuplicateInvoice: "This invoice was already handled",
  MissingPqProof: "This mandate only pays invoices signed with ML-DSA-65",
  PqKeyMismatch: "Not signed with the payee's registered post quantum key",
  BadPqSignature: "The post quantum signature is not valid",
};

const ERRORS: Record<string, string> = {
  NotOwner: "Only the owner of this mandate can do that.",
  NotAgent: "Only the agent named in the mandate can ask for payments.",
  UnknownMandate: "That mandate does not exist.",
  InvalidLimits: "Check the limits: the cap must be above zero, the daily budget at least the cap, and the approval line at most the cap.",
  InvalidExpiry: "Pick an expiry in the future and at most 365 days away.",
  InvalidPayee: "One of the payees is not a valid address.",
  TooManyPayees: "Add at most 50 payees at a time.",
  MandateInactive: "This mandate is already revoked or expired.",
  InsufficientBalance: "Your vault does not hold that much.",
  ZeroValue: "Enter an amount above zero.",
  ZeroAddress: "An address is missing.",
  IntentExpired: "The signed request expired before it reached the chain. Try again.",
  NonceUsed: "This signed request was already used.",
  BadSignature: "The signature does not belong to the mandate's agent.",
  UnknownPending: "That approval request does not exist.",
  PendingNotWaiting: "This request was already decided.",
  PendingLapsed: "This request waited more than 7 days and lapsed.",
  PendingStillOpen: "This request is still open.",
  PolicyFailed: "The mandate no longer allows this payment, so it can't be approved.",
  InvoiceNotRejected: "Only a rejected invoice can be reset.",
  BadPqKey: "That is not an ML-DSA-65 public key (it must be 1952 bytes).",
  ProofMismatch: "The attached proof does not match the signed request.",
  InvalidInvoice: "The invoice id is missing.",
};

const FIX: Partial<Record<Reason, string>> = {
  InsufficientVault: "Deposit more on the Vault page, then approve again.",
  OverDailyBudget: "Approve it tomorrow, or raise the daily budget.",
  Revoked: "Reject it to close the request.",
  Expired: "Reject it to close the request.",
  PayeeNotAllowed: "Add the payee back to the mandate, or reject it.",
};

/** Why an approval was refused, and what to do about it. */
function policyFailed(code: number): string {
  const r = REASONS[code];
  if (!r || r === "None") return ERRORS.PolicyFailed;
  return `Can't approve yet: ${REASON_TEXT[r].toLowerCase()}. ${FIX[r] ?? ""}`.trim();
}

/** Turns a wallet or contract error into one short sentence a person can act on. */
export function plainError(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string; details?: string; cause?: unknown; code?: number; data?: { errorName?: string } };
  const text = [err?.shortMessage, err?.message, err?.details].filter(Boolean).join(" ");
  if (err?.code === 4001 || /rejected|denied|cancel/i.test(text)) return "You cancelled the request in your wallet.";
  let c: unknown = e;
  for (let i = 0; i < 6 && c; i++) {
    const data = (c as { data?: { errorName?: string; args?: readonly unknown[] } }).data;
    const name = data?.errorName;
    if (name === "PolicyFailed" && data?.args?.length) return policyFailed(Number(data.args[0]));
    if (name && ERRORS[name]) return ERRORS[name];
    c = (c as { cause?: unknown }).cause;
  }
  for (const [k, v] of Object.entries(ERRORS)) if (text.includes(k)) return v;
  if (/insufficient funds/i.test(text)) return "Your wallet needs a little tQDAY for gas. The faucet has some.";
  if (/exceeds allowance|ERC20InsufficientAllowance/i.test(text)) return "The token allowance is too low. Approve again.";
  if (/ERC20InsufficientBalance|transfer amount exceeds balance/i.test(text)) return "Your wallet does not hold that much tUSD8.";
  if (/chain|network/i.test(text) && /mismatch|switch|unrecognized/i.test(text)) return "Switch your wallet to Aevum testnet (chain 44005).";
  if (/timeout|fetch failed|network error/i.test(text)) return "The Aevum node did not answer in time. Please try again.";
  return (err?.shortMessage ?? err?.message ?? "Something went wrong.").split("\n")[0].slice(0, 180);
}

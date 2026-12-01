"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { LEASH, publicClient, TUSD8 } from "./config";
import type { Activity, FeedItem } from "./events";
import { leashAbi } from "./leash-abi";

const REFRESH_MS = 6000;

function useRefresh(fn: () => void, ms = REFRESH_MS) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    ref.current();
    const t = setInterval(() => document.visibilityState === "visible" && ref.current(), ms);
    const on = () => setTimeout(() => ref.current(), 800);
    window.addEventListener("leash:refresh", on);
    return () => {
      clearInterval(t);
      window.removeEventListener("leash:refresh", on);
    };
  }, [ms]);
}

export function useActivity(includeV1 = false) {
  const [data, setData] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/activity${includeV1 ? "?v1=1" : ""}`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "activity failed");
      setData(j);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [includeV1]);
  useRefresh(load);
  return { data, error, reload: load };
}

export type MandateView = {
  id: bigint;
  owner: Address;
  agent: Address;
  perTxCap: bigint;
  dailyBudget: bigint;
  approvalThreshold: bigint;
  expiry: number;
  revoked: boolean;
  active: boolean;
  requirePqInvoice: boolean;
  spentToday: bigint;
  totalSpent: bigint;
  label: string;
  payees: Address[];
};

export type PendingView = {
  id: bigint;
  mandateId: bigint;
  payee: Address;
  amount: bigint;
  invoiceId: `0x${string}`;
  createdAt: number;
  status: "None" | "Waiting" | "Approved" | "Rejected" | "Expired";
};

const PENDING = ["None", "Waiting", "Approved", "Rejected", "Expired"] as const;

/** Mandates and approval requests read straight from the contract, with labels and payees from its events. */
export function useLeashState(items?: FeedItem[]) {
  const [mandates, setMandates] = useState<MandateView[] | null>(null);
  const [pendings, setPendings] = useState<PendingView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const load = useCallback(async () => {
    try {
      const read = <T,>(functionName: string, args: unknown[] = []) =>
        publicClient.readContract({ address: LEASH, abi: leashAbi, functionName, args } as never) as Promise<T>;
      const [mc, pc] = await Promise.all([read<bigint>("mandateCount"), read<bigint>("pendingCount")]);
      const ev = (itemsRef.current ?? []).filter((x) => x.version === 2);
      const ms = await Promise.all(
        Array.from({ length: Number(mc) }, async (_, k) => {
          const id = BigInt(k + 1);
          const [m, active, spent] = await Promise.all([
            read<{
              owner: Address;
              expiry: bigint;
              revoked: boolean;
              requirePqInvoice: boolean;
              agent: Address;
              perTxCap: bigint;
              dailyBudget: bigint;
              approvalThreshold: bigint;
              totalSpent: bigint;
            }>("getMandate", [id]),
            read<boolean>("isActive", [id]),
            read<bigint>("spentToday", [id]),
          ]);
          const created = ev.find((x) => x.kind === "mandate" && x.mandateId === id.toString());
          const payees = new Map<string, boolean>();
          for (const x of [...ev].reverse()) if (x.kind === "payee" && x.mandateId === id.toString()) payees.set(x.payee!, !!x.allowed);
          return {
            id,
            owner: m.owner,
            agent: m.agent,
            perTxCap: m.perTxCap,
            dailyBudget: m.dailyBudget,
            approvalThreshold: m.approvalThreshold,
            expiry: Number(m.expiry),
            revoked: m.revoked,
            active,
            requirePqInvoice: m.requirePqInvoice,
            spentToday: spent,
            totalSpent: m.totalSpent,
            label: created?.label ?? "",
            payees: [...payees].filter(([, ok]) => ok).map(([a]) => a as Address),
          } satisfies MandateView;
        }),
      );
      const ps = await Promise.all(
        Array.from({ length: Number(pc) }, async (_, k) => {
          const id = BigInt(k + 1);
          const p = await read<{ mandateId: bigint; payee: Address; amount: bigint; invoiceId: `0x${string}`; createdAt: bigint; status: number }>(
            "getPending",
            [id],
          );
          return { id, mandateId: p.mandateId, payee: p.payee, amount: p.amount, invoiceId: p.invoiceId, createdAt: Number(p.createdAt), status: PENDING[p.status] };
        }),
      );
      setMandates(ms.reverse());
      setPendings(ps.reverse());
      setError(null);
    } catch (e) {
      setError((e as Error).message.split("\n")[0]);
    }
  }, []);
  useRefresh(load, 8000);
  // labels and payees arrive with the activity feed, so reload once it shows up or grows
  const n = items?.length ?? 0;
  useEffect(() => {
    if (n) load();
  }, [n, load]);
  return { mandates, pendings, error, reload: load };
}

const erc20 = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
] as const;

export function useBalances(address?: Address) {
  const [b, setB] = useState<{ wallet: bigint; vault: bigint; allowance: bigint; gas: bigint } | null>(null);
  const load = useCallback(async () => {
    if (!address) return setB(null);
    try {
      const [wallet, vault, allowance, gas] = await Promise.all([
        publicClient.readContract({ address: TUSD8, abi: erc20, functionName: "balanceOf", args: [address] }),
        publicClient.readContract({ address: LEASH, abi: leashAbi, functionName: "vaultBalance", args: [address] }),
        publicClient.readContract({ address: TUSD8, abi: erc20, functionName: "allowance", args: [address, LEASH] }),
        publicClient.getBalance({ address }),
      ]);
      setB({ wallet, vault, allowance, gas });
    } catch {
      /* keep the last good values */
    }
  }, [address]);
  useRefresh(load, 8000);
  useEffect(() => {
    load();
  }, [load]);
  return b;
}

export function useLocal<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(initial);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setV(JSON.parse(raw));
    } catch {
      /* ignore */
    }
    setLoaded(true);
  }, [key]);
  const set = useCallback(
    (next: T) => {
      setV(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* storage full or blocked */
      }
    },
    [key],
  );
  return [v, set, loaded] as const;
}

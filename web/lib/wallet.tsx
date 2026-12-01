"use client";
// Wallet connection without a framework: EIP-6963 discovery, an injected fallback, and a chain switch to
// Aevum testnet. Every write goes through `send`, which simulates first so errors come back in plain words.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createWalletClient, custom, type Abi, type Address, type EIP1193Provider, type Hash, type TransactionReceipt } from "viem";
import { aevum, publicClient, txUrl } from "./config";
import { plainError } from "./reasons";

type Info = { uuid: string; name: string; icon: string; rdns: string };
type Detail = { info: Info; provider: EIP1193Provider };

export type Toast = { id: number; tone: "info" | "ok" | "bad"; title: string; body?: string; link?: string };

type Ctx = {
  wallets: Detail[];
  address?: Address;
  chainOk: boolean;
  connecting: boolean;
  connect: (d?: Detail) => Promise<void>;
  disconnect: () => void;
  switchChain: () => Promise<void>;
  send: (o: SendOpts) => Promise<TransactionReceipt | null>;
  busy: string | null;
  toasts: Toast[];
  toast: (t: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
};

type SendOpts = { address: Address; abi: Abi; functionName: string; args?: unknown[]; label: string; done?: string };

const WalletCtx = createContext<Ctx | null>(null);
const CHAIN_HEX = `0x${aevum.id.toString(16)}`;

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallets, setWallets] = useState<Detail[]>([]);
  const [provider, setProvider] = useState<EIP1193Provider | null>(null);
  const [address, setAddress] = useState<Address>();
  const [chainId, setChainId] = useState<number>();
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = ++seq.current;
    setToasts((xs) => [...xs.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((xs) => xs.filter((x) => x.id !== id)), t.tone === "bad" ? 9000 : 7000);
  }, []);
  const dismiss = useCallback((id: number) => setToasts((xs) => xs.filter((x) => x.id !== id)), []);

  useEffect(() => {
    const found = new Map<string, Detail>();
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent<Detail>).detail;
      if (!d?.info?.uuid) return;
      found.set(d.info.uuid, d);
      setWallets([...found.values()]);
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const t = setTimeout(() => {
      const eth = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
      if (found.size === 0 && eth)
        setWallets([{ info: { uuid: "injected", name: "Browser wallet", icon: "", rdns: "injected" }, provider: eth }]);
    }, 400);
    return () => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    if (!provider) return;
    const onAccounts = (a: unknown) => setAddress(((a as string[])[0] as Address) ?? undefined);
    const onChain = (c: unknown) => setChainId(Number(c));
    provider.on?.("accountsChanged", onAccounts as never);
    provider.on?.("chainChanged", onChain as never);
    return () => {
      provider.removeListener?.("accountsChanged", onAccounts as never);
      provider.removeListener?.("chainChanged", onChain as never);
    };
  }, [provider]);

  const switchChain = useCallback(async () => {
    const p = provider;
    if (!p) return;
    try {
      await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
    } catch (e) {
      const code = (e as { code?: number; data?: { originalError?: { code?: number } } }).code;
      if (code === 4902 || code === -32603 || /unrecognized|not added|unknown chain/i.test(String((e as Error).message))) {
        await p.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: CHAIN_HEX,
              chainName: aevum.name,
              nativeCurrency: aevum.nativeCurrency,
              rpcUrls: aevum.rpcUrls.default.http as unknown as string[],
              blockExplorerUrls: [aevum.blockExplorers.default.url],
            },
          ],
        });
      } else throw e;
    }
    setChainId(Number(await p.request({ method: "eth_chainId" })));
  }, [provider]);

  const connect = useCallback(
    async (d?: Detail) => {
      const pick = d ?? wallets[0];
      if (!pick) {
        toast({ tone: "bad", title: "No wallet found", body: "Install a browser wallet such as MetaMask or Rabby, then reload." });
        return;
      }
      setConnecting(true);
      try {
        const accounts = (await pick.provider.request({ method: "eth_requestAccounts" })) as Address[];
        setProvider(pick.provider);
        setAddress(accounts[0]);
        const c = Number(await pick.provider.request({ method: "eth_chainId" }));
        setChainId(c);
        localStorage.setItem("leash.wallet", pick.info.rdns);
        if (c !== aevum.id) {
          try {
            await pick.provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
            setChainId(aevum.id);
          } catch (e) {
            const code = (e as { code?: number }).code;
            if (code === 4902 || /unrecognized|not added|unknown chain/i.test(String((e as Error).message))) {
              await pick.provider.request({
                method: "wallet_addEthereumChain",
                params: [
                  {
                    chainId: CHAIN_HEX,
                    chainName: aevum.name,
                    nativeCurrency: aevum.nativeCurrency,
                    rpcUrls: aevum.rpcUrls.default.http as unknown as string[],
                    blockExplorerUrls: [aevum.blockExplorers.default.url],
                  },
                ],
              });
              setChainId(Number(await pick.provider.request({ method: "eth_chainId" })));
            }
          }
        }
      } catch (e) {
        toast({ tone: "bad", title: "Could not connect", body: plainError(e) });
      } finally {
        setConnecting(false);
      }
    },
    [wallets, toast],
  );

  // reconnect silently to the wallet used last time, without a popup
  useEffect(() => {
    const last = localStorage.getItem("leash.wallet");
    if (!last || address) return;
    const d = wallets.find((w) => w.info.rdns === last);
    if (!d) return;
    d.provider
      .request({ method: "eth_accounts" })
      .then(async (a) => {
        const list = a as Address[];
        if (!list.length) return;
        setProvider(d.provider);
        setAddress(list[0]);
        setChainId(Number(await d.provider.request({ method: "eth_chainId" })));
      })
      .catch(() => {});
  }, [wallets, address]);

  const disconnect = useCallback(() => {
    localStorage.removeItem("leash.wallet");
    setProvider(null);
    setAddress(undefined);
  }, []);

  const send = useCallback(
    async (o: SendOpts): Promise<TransactionReceipt | null> => {
      if (!provider || !address) {
        toast({ tone: "bad", title: "Connect a wallet first" });
        return null;
      }
      setBusy(o.label);
      try {
        if (chainId !== aevum.id) await switchChain();
        const wallet = createWalletClient({ chain: aevum, account: address, transport: custom(provider) });
        const { request } = await publicClient.simulateContract({
          account: address,
          address: o.address,
          abi: o.abi,
          functionName: o.functionName,
          args: o.args ?? [],
        } as never);
        toast({ tone: "info", title: `${o.label}: confirm in your wallet` });
        const hash: Hash = await wallet.writeContract(request as never);
        toast({ tone: "info", title: `${o.label}: sent, waiting for Aevum`, link: txUrl(hash) });
        const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 90_000, pollingInterval: 1000 });
        if (receipt.status !== "success") throw new Error("The transaction reverted.");
        toast({ tone: "ok", title: o.done ?? `${o.label}: done`, link: txUrl(hash) });
        window.dispatchEvent(new Event("leash:refresh"));
        return receipt;
      } catch (e) {
        toast({ tone: "bad", title: `${o.label} failed`, body: plainError(e) });
        return null;
      } finally {
        setBusy(null);
      }
    },
    [provider, address, chainId, switchChain, toast],
  );

  const value = useMemo<Ctx>(
    () => ({
      wallets,
      address,
      chainOk: chainId === aevum.id,
      connecting,
      connect,
      disconnect,
      switchChain,
      send,
      busy,
      toasts,
      toast,
      dismiss,
    }),
    [wallets, address, chainId, connecting, connect, disconnect, switchChain, send, busy, toasts, toast, dismiss],
  );
  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function useWallet(): Ctx {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

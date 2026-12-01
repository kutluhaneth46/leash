"use client";
import { useWallet } from "@/lib/wallet";

export function Toasts() {
  const { toasts, dismiss } = useWallet();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`} onClick={() => dismiss(t.id)} role="status">
          <b>{t.title}</b>
          {t.body && <div className="muted">{t.body}</div>}
          {t.link && (
            <a href={t.link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              View on explorer
            </a>
          )}
        </div>
      ))}
    </div>
  );
}

/** The Leash flow as one picture: owner, agent, relayer, contract, vendor, token. */
export function Diagram() {
  const box = (x: number, y: number, w: number, h: number, title: string, sub: string, color: string) => (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="16" fill="#1a1236" stroke={color} strokeWidth="2" />
      <text x={x + w / 2} y={y + 30} textAnchor="middle" fill="#f6f2ff" fontSize="17" fontWeight="800">
        {title}
      </text>
      {sub.split("|").map((s, i) => (
        <text key={i} x={x + w / 2} y={y + 52 + i * 18} textAnchor="middle" fill="#b2a9d1" fontSize="13">
          {s}
        </text>
      ))}
    </g>
  );
  const arrow = (d: string, label: string, lx: number, ly: number, color = "#7d7499") => (
    <g>
      <path d={d} fill="none" stroke={color} strokeWidth="2" markerEnd="url(#ah)" />
      <text x={lx} y={ly} textAnchor="middle" fill="#d9d2f2" fontSize="12.5" fontWeight="600">
        {label}
      </text>
    </g>
  );
  return (
    <svg viewBox="0 0 980 470" role="img" aria-label="Leash architecture" style={{ width: "100%", height: "auto" }}>
      <defs>
        <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0,0 L10,5 L0,10 z" fill="#b2a9d1" />
        </marker>
      </defs>
      {box(20, 30, 220, 96, "Owner wallet", "deposits, sets mandates|approves, revokes", "#ff7a1a")}
      {box(20, 330, 220, 96, "Vendor", "ML-DSA-65 key|signs invoices", "#5ce1ff")}
      {box(330, 330, 220, 96, "Agent", "reads the inbox, checks PQ|signs PayIntents, no gas", "#b79cff")}
      {box(640, 330, 210, 96, "Relayer", "pays gas only|can't alter a request", "#7d7499")}
      <rect x="380" y="20" width="420" height="200" rx="22" fill="#21173f" stroke="#ff7a1a" strokeWidth="2.5" />
      <text x="590" y="54" textAnchor="middle" fill="#ff7a1a" fontSize="20" fontWeight="900">
        Leash contract on Aevum
      </text>
      {["cap per payment · daily budget · approval line", "payee allow list · expiry · revoke · kill switch", "invoice dedupe · EIP-712 intents · nonces", "PQ key registry · proof anchoring", "every decision emitted as an event"].map((t, i) => (
        <text key={t} x="590" y={86 + i * 24} textAnchor="middle" fill="#d9d2f2" fontSize="14">
          {t}
        </text>
      ))}
      {box(860, 60, 110, 120, "tUSD8", "vault|balance", "#2ee6a6")}
      {arrow("M240 78 L376 78", "mandate, deposit", 308, 68, "#ff7a1a")}
      {arrow("M240 378 L326 378", "signed invoice", 284, 368, "#5ce1ff")}
      {arrow("M550 378 L636 378", "PayIntent", 593, 368, "#b79cff")}
      {arrow("M745 330 L700 224", "payBySig", 750, 280)}
      {arrow("M800 120 L856 120", "pay", 828, 110, "#2ee6a6")}
      {arrow("M915 180 C 915 290, 900 300, 130 330", "", 0, 0, "#2ee6a6")}
      <text x="560" y="296" textAnchor="middle" fill="#2ee6a6" fontSize="12.5" fontWeight="700">
        tUSD8 to the vendor, only when every rule passes
      </text>
      {arrow("M390 200 L240 110", "Waiting: approve or reject", 300, 172, "#ffc53d")}
    </svg>
  );
}

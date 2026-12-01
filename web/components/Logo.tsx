/** A leash loop: a ring with the strap running out of it. */
export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff7a1a" />
          <stop offset="1" stopColor="#b79cff" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="38" height="38" rx="12" fill="#1f1640" stroke="url(#lg)" strokeWidth="2" />
      <circle cx="14" cy="14" r="6" fill="none" stroke="url(#lg)" strokeWidth="3.2" />
      <path d="M18.5 18.5 C 24 24, 22 30, 30 31" fill="none" stroke="url(#lg)" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="30.5" cy="31" r="2.6" fill="#ff7a1a" />
    </svg>
  );
}

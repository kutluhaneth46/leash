import Link from "next/link";

export default function NotFound() {
  return (
    <div className="wrap" style={{ padding: "100px 0", textAlign: "center" }}>
      <h1 className="display" style={{ fontSize: 48 }}>
        This page slipped the leash.
      </h1>
      <p className="muted">It does not exist. The rest of Leash does.</p>
      <Link href="/" className="btn primary">
        Back home
      </Link>
    </div>
  );
}

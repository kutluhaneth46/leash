import type { Metadata } from "next";
import { ProofView } from "./view";

export const metadata: Metadata = { title: "Proof check" };

export default function Page() {
  return <ProofView />;
}

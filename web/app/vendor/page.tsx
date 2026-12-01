import type { Metadata } from "next";
import { VendorView } from "./view";

export const metadata: Metadata = { title: "Vendor tools" };

export default function Page() {
  return <VendorView />;
}

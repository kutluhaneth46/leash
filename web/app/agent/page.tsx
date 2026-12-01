import type { Metadata } from "next";
import { AgentView } from "./view";

export const metadata: Metadata = { title: "Agent console" };

export default function Page() {
  return <AgentView />;
}

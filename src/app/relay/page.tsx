import type { Metadata } from "next";
import { RelayDesk } from "@/components/relay-desk";

export const metadata: Metadata = {
  title: "Forumer Relay",
  description: "The computer that delivers phone-signed Forumer comments to logos.dev.",
};

export default function Page() {
  return <RelayDesk />;
}

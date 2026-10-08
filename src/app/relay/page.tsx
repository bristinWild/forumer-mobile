import type { Metadata } from "next";
import { Suspense } from "react";
import { headers } from "next/headers";
import { connection } from "next/server";
import { RelayDesk } from "@/components/relay-desk";
import { phoneOriginsFromHost, readPublishedPhoneUrl } from "@/lib/lan-address";

export const metadata: Metadata = {
  title: "Forumer Relay",
  description: "The computer that delivers phone-signed Forumer comments to logos.dev.",
};

export default function Page() {
  return (
    <Suspense fallback={<RelayDesk pending />}>
      <RelayWithAddress />
    </Suspense>
  );
}

async function RelayWithAddress() {
  await connection();
  const host = (await headers()).get("host") ?? "";
  const port = host.match(/:(\d+)$/)?.[1] || "43123";
  return <RelayDesk initialOrigins={phoneOriginsFromHost(port)} initialPhoneUrl={readPublishedPhoneUrl()} />;
}

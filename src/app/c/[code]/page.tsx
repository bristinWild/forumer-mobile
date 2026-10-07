import { Suspense } from "react";
import { PhoneRoom } from "@/components/phone-room";

export default function Page({ params }: { params: Promise<{ code: string }> }) {
  return (
    <Suspense fallback={<p className="px-5 py-8 text-muted-foreground">Opening the room…</p>}>
      <Joined params={params} />
    </Suspense>
  );
}

async function Joined({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <PhoneRoom code={code} />;
}

import { Suspense } from "react";
import Link from "next/link";
import { StewardBoard } from "@/components/steward-board";

export default function Page({ params }: { params: Promise<{ code: string }> }) {
  return (
    <Suspense fallback={<p className="p-6 text-muted-foreground">Opening the board…</p>}>
      <Board params={params} />
    </Suspense>
  );
}

async function Board({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return (
    <>
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 pt-4 lg:px-8">
        <Link href="/" className="text-sm font-medium">
          ForumerMobile
        </Link>
        <Link href={`/c/${code.toUpperCase()}`} className="text-sm text-muted-foreground">
          Phone page
        </Link>
      </div>
      <StewardBoard code={code.toUpperCase()} />
    </>
  );
}

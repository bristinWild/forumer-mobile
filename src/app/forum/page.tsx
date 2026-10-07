import { Suspense } from "react";
import { ForumPhone } from "@/components/forum-phone";
import { getFeed } from "@/lib/forumer/network";

export default function Page() {
  return (
    <Suspense
      fallback={
        <p className="mx-auto max-w-lg px-5 py-8 text-sm leading-6 text-muted-foreground">
          Asking the logos.dev store nodes for the public Forumer…
        </p>
      }
    >
      <ForumLoader />
    </Suspense>
  );
}

async function ForumLoader() {
  const feed = await getFeed();
  return <ForumPhone initialFeed={feed} />;
}

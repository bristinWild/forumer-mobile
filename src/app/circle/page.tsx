import Link from "next/link";
import { StartRoom } from "@/components/start-room";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FORUMER_CATALOG, RLN_DOCS, RLN_REGISTRY } from "@/lib/constants";
import { cn } from "cn";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-5 py-8 sm:py-14">
      <header className="max-w-2xl">
        <p className="text-sm font-medium tracking-wide text-muted-foreground">
          <Link href="/" className="underline underline-offset-2">
            ForumerMobile
          </Link>
          {" · "}Circle night
        </p>
        <h1 className="mt-2 font-heading text-5xl leading-[0.95] tracking-tight sm:text-6xl">
          Fifty phones in the room. A few laptops on the relay.
        </h1>
        <p className="mt-5 text-lg leading-8 text-muted-foreground">
          RLN membership and the Forumer app run in Logos Basecamp on a computer. Phones can join this meetup, write notes the room can see, and line up for that computer. Those notes never become Forumer posts. A comment is a different path: the phone signs it, and this computer delivers the signed reply.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="font-heading text-2xl">Open a room</CardTitle>
            <CardDescription>
              One laptop runs this. Phones on the same Wi-Fi scan the QR. Software cost is zero. The testnet faucet pays the registration.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <StartRoom />
          </CardContent>
        </Card>

        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
          <Fact
            title="Phones are the edge"
            body="Everyone joins the room thread from a browser. No app store, no account, no Basecamp on the phone."
          />
          <Fact
            title="The laptop is the relay"
            body="Forumer and RLN Membership install once per computer from their catalogs. The credential never leaves that machine."
          />
          <Fact
            title="Five memberships, not fifty"
            body="A circle that posts through stewards needs a handful of Active memberships. Fifty memberships means fifty computers people keep."
          />
        </div>
      </div>

      <section className="max-w-3xl space-y-3">
        <h2 className="font-heading text-3xl">Comment on a Forumer post from a phone</h2>
        <p className="text-base leading-7 text-muted-foreground">
          The phone creates a persona, stamps 16 bits of work, and signs the reply. The laptop running this page checks the signature and light-pushes the bytes to the public forum on logos.dev. The key stays in the browser. logos.dev does not ask for an RLN membership. This page does not post to logos.test, which does.
        </p>
        <Link href="/" className={cn(buttonVariants({ size: "lg" }), "h-12 px-4 text-base")}>
          Open ForumerMobile
        </Link>
      </section>

      <section className="max-w-3xl space-y-4">
        <h2 className="font-heading text-3xl">How to clear a 50-person circle without a budget</h2>
        <ol className="list-decimal space-y-3 pl-5 text-base leading-7">
          <li>Borrow one or two laptops. Install Basecamp before people arrive. Add the Forumer catalog and the RLN registry once per machine.</li>
          <li>Put the QR on a slide. Readers tap through in a few seconds and stay in the room thread. They never queue.</li>
          <li>Publishers tap “I’m at the laptop” and follow the steps already on their phone. The wizard’s sync and faucet claim take a few minutes and do not need you watching.</li>
          <li>Two laptops finish about five registrations in a normal meeting. That is the useful target. Do not try to mint a membership per phone.</li>
          <li>Spend the circle stipend on the room and food. The sequencer is the public testnet faucet, so there is no gas line item.</li>
        </ol>
        <p className="text-sm leading-6 text-muted-foreground">
          Forumer catalog:{" "}
          <a className="break-all underline underline-offset-2" href={FORUMER_CATALOG}>
            {FORUMER_CATALOG}
          </a>
          . RLN registry:{" "}
          <a className="break-all underline underline-offset-2" href={RLN_REGISTRY}>
            {RLN_REGISTRY}
          </a>
          . Wizard details live in the{" "}
          <a className="underline underline-offset-2" href={RLN_DOCS}>
            Basecamp RLN guide
          </a>
          . Packages are macOS (Apple silicon) and Linux.
        </p>
      </section>

      <p className="text-sm text-muted-foreground">
        <Link href="https://circles.logos.co/readme/about-logos-circles/how-to-join-a-logos-circle" className="underline underline-offset-2">
          Logos Circles
        </Link>{" "}
        meet in person. This relay is for that room, not a hosted forum.
      </p>
    </main>
  );
}

function Fact({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-2xl bg-card px-4 py-4 ring-1 ring-foreground/10">
      <h2 className="font-heading text-xl">{title}</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{body}</p>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { CopyButton } from "@/components/copy-button";
import { JoinQr } from "@/components/join-qr";
import { Meter } from "@/components/meter";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { forumerLink, isActivated, laptopQueue } from "@/lib/activation";
import { getJson } from "@/lib/client";
import { FORUMER_CATALOG, RLN_DOCS, RLN_REGISTRY, SEQUENCER } from "@/lib/constants";
import type { PublicSession } from "@/lib/types";

export function StewardBoard({ code }: { code: string }) {
  const [session, setSession] = useState<PublicSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [origins, setOrigins] = useState<string[]>([]);
  const here = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );

  useEffect(() => {
    let stop = false;
    void getJson<{ origins: string[] }>("/api/host")
      .then((data) => {
        if (!stop) setOrigins(data.origins);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  useEffect(() => {
    let stop = false;
    async function tick() {
      if (document.hidden) return;
      try {
        const next = await getJson<PublicSession>(`/api/sessions/${code}`);
        if (!stop) {
          setSession(next);
          setError(null);
        }
      } catch (caught) {
        if (!stop) setError(caught instanceof Error ? caught.message : "Could not reach the room.");
      }
    }
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [code]);

  const joinOrigin = useMemo(() => {
    if (here && !/localhost|127\.0\.0\.1/.test(here)) return here;
    return origins[0] ?? here;
  }, [here, origins]);

  if (!session && !error) {
    return <p className="p-6 text-muted-foreground">Finding the room…</p>;
  }

  if (!session) {
    return (
      <p className="p-6 text-destructive" role="alert">
        {error}
      </p>
    );
  }

  const joinUrl = `${joinOrigin}/c/${session.code}`;
  const activated = session.participants.filter((person) => isActivated(person.steps)).length;
  const queue = laptopQueue(session.participants);
  const forum = forumerLink(session.circleName);
  const onLocalhost = /localhost|127\.0\.0\.1/.test(here);

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[minmax(0,22rem)_1fr] lg:px-8">
      <section className="space-y-5">
        <div>
          <p className="text-sm font-medium text-muted-foreground">Room relay</p>
          <h1 className="font-heading text-4xl tracking-tight">{session.circleName}</h1>
          <p className="mt-2 font-mono text-3xl tracking-[0.3em]">{session.code}</p>
        </div>
        {onLocalhost ? (
          <p className="rounded-xl bg-accent px-3 py-3 text-sm text-accent-foreground">
            This tab is on localhost. Phones on the same Wi-Fi cannot open that. The QR uses{" "}
            <span className="font-medium">{joinOrigin || "a LAN address"}</span>. Connect the
            laptop and the phones to the same network, then scan.
          </p>
        ) : null}
        <div className="flex flex-col items-start gap-3 rounded-2xl bg-card p-4 ring-1 ring-foreground/10">
          <JoinQr url={joinUrl} />
          <p className="break-all font-mono text-xs text-muted-foreground">{joinUrl}</p>
          <CopyButton value={joinUrl} label="Copy phone link" className="h-11" />
        </div>
        <Meter
          value={session.participants.length}
          target={session.roomTarget}
          label="Phones joined"
          hint="Everyone opens the link. Readers never touch the laptop."
        />
        <Meter
          value={activated}
          target={session.publisherTarget}
          label="Memberships active"
          hint="Only publishers need an RLN membership, and it stays on the computer that created it."
        />
        <div className="flex flex-wrap gap-2">
          <CopyButton value={FORUMER_CATALOG} label="Copy Forumer catalog" className="h-11" />
          <CopyButton value={RLN_REGISTRY} label="Copy RLN registry" className="h-11" />
          <a
            href={`/api/sessions/${session.code}/export`}
            className={buttonVariants({ variant: "outline", className: "h-11" })}
          >
            Download roster
          </a>
        </div>
      </section>

      <section className="space-y-5">
        <div className="rounded-2xl bg-card p-4 ring-1 ring-foreground/10">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-heading text-2xl">Laptop queue</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Call the next publisher. The wizard waits on its own for a few minutes, so one person can watch two machines.
              </p>
            </div>
            <Dialog>
              <DialogTrigger render={<Button variant="outline" className="h-11 shrink-0" />}>
                Read this aloud
              </DialogTrigger>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>What to say</DialogTitle>
                  <DialogDescription>
                    Phones join this meetup with the QR. Notes they write stay on this laptop. Comments on Forumer posts use the comment page: the phone signs, and this laptop delivers the reply. An RLN password still stays on the computer that registered it. The Forumer app and the membership app install from catalogs, once per computer.
                  </DialogDescription>
                </DialogHeader>
              </DialogContent>
            </Dialog>
          </div>
          {queue.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">Nobody is waiting at the laptop.</p>
          ) : (
            <ol className="mt-4 space-y-2">
              {queue.map((person, index) => (
                <li key={person.id} className="flex items-center justify-between rounded-xl bg-secondary px-3 py-3">
                  <span className="font-medium">
                    {index + 1}. {person.name}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {person.steps.length} steps marked
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="rounded-2xl bg-card p-4 ring-1 ring-foreground/10">
          <h2 className="font-heading text-2xl">After a membership is Active</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Paste this into Forumer search, or open it on a computer with Basecamp 0.3.1 or newer. A phone can copy it. A phone cannot open it.
          </p>
          <p className="mt-3 break-all font-mono text-xs">{forum.link}</p>
          <p className="mt-2 text-sm">
            Domain <span className="font-mono">#{forum.domain}</span>
          </p>
          <div className="mt-3">
            <CopyButton value={forum.link} label="Copy Forumer link" className="h-11" />
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            The wizard needs the testnet sequencer at {SEQUENCER}. Steps match the{" "}
            <a className="underline underline-offset-2" href={RLN_DOCS}>
              Basecamp RLN guide
            </a>
            .
          </p>
        </div>

        <div className="rounded-2xl bg-card p-4 ring-1 ring-foreground/10">
          <h2 className="font-heading text-2xl">Meetup notes</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Saved on this laptop only. Nothing here is a Forumer post.
          </p>
          {session.posts.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No notes yet. Phones write them from the Room tab.</p>
          ) : (
            <ul className="mt-3 max-h-80 space-y-3 overflow-auto">
              {session.posts.map((post) => (
                <li key={post.id}>
                  <p className="text-sm font-medium">
                    {post.name}{" "}
                    <span className="font-normal text-muted-foreground">{post.role}</span>
                  </p>
                  <p className="text-sm">{post.body}</p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl bg-card p-4 ring-1 ring-foreground/10">
          <h2 className="font-heading text-2xl">Roster</h2>
          {session.participants.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Waiting for the first phone.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {session.participants.map((person) => (
                <li key={person.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="font-medium">{person.name}</span>
                  <span className="text-muted-foreground">
                    {person.role === "reader"
                      ? "Reader"
                      : isActivated(person.steps)
                        ? "Active"
                        : person.atLaptop
                          ? "At the laptop"
                          : "Publisher"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    </div>
  );
}

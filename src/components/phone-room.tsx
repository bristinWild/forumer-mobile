"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState, useSyncExternalStore } from "react";
import { CopyButton } from "@/components/copy-button";
import { Meter } from "@/components/meter";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  PUBLISHER_STEPS,
  forumerLink,
  isActivated,
  nextIncompleteStep,
  type Role,
  type StepId,
} from "@/lib/activation";
import { getJson, postJson } from "@/lib/client";
import { FORUMER_CATALOG, RLN_REGISTRY } from "@/lib/constants";
import type { PublicSession } from "@/lib/types";

type Identity = {
  participantId: string;
  token: string;
  name: string;
  role: Role;
};

function storageKey(code: string) {
  return `circle-relay:${code}`;
}

const identityListeners = new Set<() => void>();

function emitIdentity() {
  identityListeners.forEach((listener) => listener());
}

function writeIdentity(code: string, identity: Identity | null) {
  const key = storageKey(code);
  if (identity) localStorage.setItem(key, JSON.stringify(identity));
  else localStorage.removeItem(key);
  emitIdentity();
}

function useMounted() {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

function useIdentity(code: string): Identity | null {
  const raw = useSyncExternalStore(
    (listener) => {
      identityListeners.add(listener);
      return () => identityListeners.delete(listener);
    },
    () => localStorage.getItem(storageKey(code)),
    () => null,
  );
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Identity;
  } catch {
    return null;
  }
}

export function PhoneRoom({ code }: { code: string }) {
  const roomCode = code.toUpperCase();
  const [session, setSession] = useState<PublicSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const mounted = useMounted();
  const identity = useIdentity(roomCode);

  useEffect(() => {
    let stop = false;
    async function tick() {
      if (document.hidden) return;
      try {
        const next = await getJson<PublicSession>(`/api/sessions/${roomCode}`);
        if (!stop) {
          setSession(next);
          setError(null);
          setMissing(false);
        }
      } catch (caught) {
        if (stop) return;
        const message = caught instanceof Error ? caught.message : "Could not reach the room.";
        if (message.includes("No room")) setMissing(true);
        setError(message);
      }
    }
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [roomCode]);

  if (!mounted || (!session && !missing)) {
    return <p className="px-5 py-8 text-muted-foreground">Finding the room…</p>;
  }

  if (missing || !session) {
    return (
      <div className="mx-auto max-w-lg px-5 py-10">
        <h1 className="font-heading text-4xl">That code is not open</h1>
        <p className="mt-3 text-muted-foreground" role="alert">
          {error ?? "Ask the steward for the QR again."}
        </p>
      </div>
    );
  }

  if (!identity) {
    return <JoinForm code={roomCode} session={session} />;
  }

  return (
    <Room
      session={session}
      identity={identity}
      banner={error}
      onSession={setSession}
      onLeave={() => writeIdentity(roomCode, null)}
    />
  );
}

function JoinForm({ code, session }: { code: string; session: PublicSession }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("reader");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await postJson<{ token: string; participantId: string }> (
        `/api/sessions/${code}/join`,
        { name, role },
      );
      writeIdentity(code, {
        participantId: result.participantId,
        token: result.token,
        name: name.trim(),
        role,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not join.");
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mx-auto flex min-h-dvh w-full max-w-lg flex-col px-5 py-8">
      <p className="text-sm font-medium text-muted-foreground">Phone relay · {session.code}</p>
      <h1 className="mt-2 font-heading text-4xl tracking-tight">{session.circleName}</h1>
      <p className="mt-3 text-base leading-7 text-muted-foreground">
        Your phone joins the room. It does not run Logos Relay, and it does not keep an RLN membership. Those stay on a computer.
      </p>
      <div className="mt-6 space-y-2">
        <Label htmlFor="your-name">Name the room can call</Label>
        <Input
          id="your-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="h-12 px-3 text-base md:text-base"
          autoComplete="nickname"
          required
        />
      </div>
      <fieldset className="mt-5 space-y-2">
        <legend className="text-sm font-medium">How you are here</legend>
        <RoleChoice
          selected={role === "reader"}
          title="Reader"
          detail="Stay on this phone. You count toward the room. You do not need a membership tonight."
          onSelect={() => setRole("reader")}
        />
        <RoleChoice
          selected={role === "publisher"}
          title="Publisher"
          detail="You will post on Logos. Line up for a laptop and register RLN Membership there. The credential never moves to this phone."
          onSelect={() => setRole("publisher")}
        />
      </fieldset>
      {error ? (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="mt-6 h-12 w-full text-base" disabled={pending}>
        {pending ? "Joining…" : "Join on this phone"}
      </Button>
      <p className="mt-4 text-sm text-muted-foreground">
        {session.participants.length} of {session.roomTarget} phones are in.
      </p>
    </form>
  );
}

function RoleChoice({
  selected,
  title,
  detail,
  onSelect,
}: {
  selected: boolean;
  title: string;
  detail: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`w-full rounded-2xl px-4 py-4 text-left ring-1 ${
        selected ? "bg-primary text-primary-foreground ring-primary" : "bg-card ring-foreground/10"
      }`}
    >
      <span className="block text-base font-medium">{title}</span>
      <span className={`mt-1 block text-sm leading-6 ${selected ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
        {detail}
      </span>
    </button>
  );
}

function Room({
  session,
  identity,
  banner,
  onSession,
  onLeave,
}: {
  session: PublicSession;
  identity: Identity;
  banner: string | null;
  onSession: (session: PublicSession) => void;
  onLeave: () => void;
}) {
  const [tab, setTab] = useState<"steps" | "room">(identity.role === "publisher" ? "steps" : "room");
  const me = session.participants.find((person) => person.id === identity.participantId);
  const activated = session.participants.filter((person) => isActivated(person.steps)).length;

  async function send(body: Record<string, unknown>, path: "steps" | "posts") {
    const next = await postJson<PublicSession>(`/api/sessions/${session.code}/${path}`, {
      participantId: identity.participantId,
      token: identity.token,
      ...body,
    });
    onSession(next);
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col">
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 px-5 py-4 backdrop-blur">
        <p className="text-sm text-muted-foreground">{session.code} · {identity.role}</p>
        <h1 className="font-heading text-3xl tracking-tight">{session.circleName}</h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          Notes on this phone stay on the laptop running the meetup. To comment on a Forumer post, open the{" "}
          <Link href="/forum" className="underline underline-offset-2">
            comment page
          </Link>
          . That path signs here and sends the reply.
        </p>
      </header>
      <div className="space-y-4 px-5 py-4">
        <Meter
          value={session.participants.length}
          target={session.roomTarget}
          label="Phones"
          hint={`${activated} of ${session.publisherTarget} memberships active`}
        />
        {banner ? (
          <p className="text-sm text-destructive" role="alert">
            {banner}
          </p>
        ) : null}
      </div>
      <div className="flex-1 px-5 pb-36">
        {tab === "steps" ? (
          <Steps meSteps={me?.steps ?? []} atLaptop={me?.atLaptop ?? false} role={identity.role} session={session} send={send} />
        ) : (
          <Thread session={session} identity={identity} send={send} />
        )}
        <button type="button" onClick={onLeave} className="mt-8 text-sm text-muted-foreground underline underline-offset-2">
          Leave this phone
        </button>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto grid max-w-lg grid-cols-2 gap-2 px-4 pt-3">
          <Button type="button" variant={tab === "steps" ? "default" : "outline"} className="h-12 text-base" onClick={() => setTab("steps")}>
            Steps
          </Button>
          <Button type="button" variant={tab === "room" ? "default" : "outline"} className="h-12 text-base" onClick={() => setTab("room")}>
            Room
          </Button>
        </div>
      </nav>
    </div>
  );
}

function Steps({
  meSteps,
  atLaptop,
  role,
  session,
  send,
}: {
  meSteps: StepId[];
  atLaptop: boolean;
  role: Role;
  session: PublicSession;
  send: (body: Record<string, unknown>, path: "steps" | "posts") => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const current = nextIncompleteStep(meSteps);
  const forum = forumerLink(session.circleName);

  async function run(body: Record<string, unknown>) {
    setPending(true);
    setError(null);
    try {
      await send(body, "steps");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update.");
    } finally {
      setPending(false);
    }
  }

  if (role === "reader") {
    return (
      <div className="space-y-3">
        <h2 className="font-heading text-2xl">You are in as a reader</h2>
        <p className="text-sm leading-6 text-muted-foreground">
          Stay on the Room tab. The laptop queue is for people who will publish. Five memberships on computers the circle keeps is enough for a low-budget night. Fifty memberships would mean fifty computers, because each credential stays on the machine that registered it.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-heading text-2xl">On the computer</h2>
        <Dialog>
          <DialogTrigger render={<Button variant="outline" className="h-11" />}>
            Why not here
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>The membership cannot hop to a phone</DialogTitle>
              <DialogDescription>
                RLN Membership runs in Logos Basecamp. The password and credential stay on that device. The full Forumer app installs from its catalog on macOS and Linux. Comments are the piece a phone can send: the comment page signs a reply in this browser, and the laptop delivers it.
              </DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      </div>
      <Button
        type="button"
        className="h-12 w-full text-base"
        variant={atLaptop ? "secondary" : "default"}
        disabled={pending || isActivated(meSteps)}
        onClick={() => void run({ atLaptop: !atLaptop })}
      >
        {isActivated(meSteps) ? "Membership is active" : atLaptop ? "Leave the laptop queue" : "I'm at the laptop"}
      </Button>
      <ul className="space-y-2">
        {PUBLISHER_STEPS.map((step) => {
          const done = meSteps.includes(step.id);
          const open = step.id === current;
          return (
            <li key={step.id} className="rounded-2xl bg-card px-4 py-3 ring-1 ring-foreground/10">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 text-left"
                disabled={pending}
                onClick={() => void run({ step: step.id, on: !done })}
              >
                <span className="text-base font-medium">{step.title}</span>
                <span className="text-sm text-muted-foreground">{done ? "Done" : "Mark"}</span>
              </button>
              {open || done ? <p className="mt-2 text-sm leading-6 text-muted-foreground">{step.detail}</p> : null}
            </li>
          );
        })}
      </ul>
      <div className="space-y-2">
        <CopyButton value={FORUMER_CATALOG} label="Copy Forumer catalog" className="h-11 w-full" />
        <CopyButton value={RLN_REGISTRY} label="Copy RLN registry" className="h-11 w-full" />
        <CopyButton value={forum.link} label={`Copy #${forum.domain} link`} className="h-11 w-full" />
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Thread({
  session,
  identity,
  send,
}: {
  session: PublicSession;
  identity: Identity;
  send: (body: Record<string, unknown>, path: "steps" | "posts") => Promise<void>;
}) {
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await send({ body }, "posts");
      setBody("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <h2 className="font-heading text-2xl">Meetup notes</h2>
      <p className="text-sm leading-6 text-muted-foreground">
        People in this room can read these. Forumer never sees them.
      </p>
      {session.posts.length === 0 ? (
        <p className="text-sm leading-6 text-muted-foreground">
          Quiet so far. Say which laptop you are walking to, or that you are staying on the phone.
        </p>
      ) : (
        <ul className="space-y-3">
          {session.posts.map((post) => (
            <li key={post.id} className={post.participantId === identity.participantId ? "text-right" : ""}>
              <p className="text-xs text-muted-foreground">
                {post.name} · {post.role}
              </p>
              <p className="mt-1 inline-block rounded-2xl bg-card px-3 py-2 text-left text-sm ring-1 ring-foreground/10">
                {post.body}
              </p>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={onSubmit} className="space-y-2">
        <Label htmlFor="note" className="sr-only">
          Note to the room
        </Label>
        <Input
          id="note"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder="At the left laptop"
          maxLength={280}
          className="h-12 px-3 text-base md:text-base"
        />
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <Button type="submit" className="h-12 w-full text-base" disabled={pending}>
          {pending ? "Sending…" : "Send to the room"}
        </Button>
      </form>
    </div>
  );
}

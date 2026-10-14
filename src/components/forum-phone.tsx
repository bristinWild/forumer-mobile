"use client";

import { FormEvent, useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, getJson, postJson } from "@/lib/client";
import { fingerprint, publicKeyFromSeed, signPersonaReply } from "@/lib/forumer/browser-codec";
import { bytesToBase64, fromHex, toHex } from "@/lib/forumer/bytes";
import type { FeedReply, FeedResponse, FeedTopic } from "@/lib/forumer/types";
import {
  parseSigningProfile,
  serializeSigningProfile,
  type SigningProfile,
} from "@/lib/forumer/profile";

const PERSONA_KEY = "forumer-persona-v1";
const personaListeners = new Set<() => void>();
let signingSnap: SigningProfile | null | undefined;

type FeedSnap = { feed: FeedResponse | null; error: string | null; loading: boolean };
const emptyFeed: FeedSnap = { feed: null, error: null, loading: true };
let feedSnap: FeedSnap = emptyFeed;
let feedRequest = 0;
let feedStarted = false;
let feedAbort: AbortController | null = null;
const feedListeners = new Set<() => void>();
const FEED_WAIT_MS = 25_000;

function publishFeed(next: FeedSnap) {
  feedSnap = next;
  feedListeners.forEach((listener) => listener());
}

function refreshFeed() {
  const id = ++feedRequest;
  feedAbort?.abort();
  const controller = new AbortController();
  feedAbort = controller;
  const timer = setTimeout(() => controller.abort(), FEED_WAIT_MS);
  publishFeed({ ...feedSnap, loading: true, error: null });
  getJson<FeedResponse>("/api/forumer/feed", controller.signal).then(
    (feed) => {
      clearTimeout(timer);
      if (id === feedRequest) publishFeed({ feed, error: null, loading: false });
    },
    (err: unknown) => {
      clearTimeout(timer);
      if (id !== feedRequest) return;
      const aborted = err instanceof DOMException && err.name === "AbortError";
      publishFeed({
        feed: feedSnap.feed,
        error: aborted
          ? "The laptop did not finish asking logos.dev. Leave Forumer Relay open, then try again."
          : err instanceof ApiError
            ? err.message
            : "Could not load the forum.",
        loading: false,
      });
    },
  );
}

function useFeed(): FeedSnap {
  return useSyncExternalStore(
    (listener) => {
      feedListeners.add(listener);
      if (!feedStarted) {
        feedStarted = true;
        queueMicrotask(refreshFeed);
      }
      return () => feedListeners.delete(listener);
    },
    () => feedSnap,
    () => emptyFeed,
  );
}

function emitPersona() {
  personaListeners.forEach((listener) => listener());
}

function currentSigning(): SigningProfile | null {
  if (signingSnap === undefined) signingSnap = parseSigningProfile(localStorage.getItem(PERSONA_KEY));
  return signingSnap;
}

function useSigning(): SigningProfile | null {
  return useSyncExternalStore(
    (listener) => {
      personaListeners.add(listener);
      return () => personaListeners.delete(listener);
    },
    currentSigning,
    () => null,
  );
}

function writeSigning(profile: SigningProfile) {
  signingSnap = profile;
  localStorage.setItem(PERSONA_KEY, serializeSigningProfile(profile));
  emitPersona();
}

function freshSeed(): string {
  const seed = new Uint8Array(32);
  crypto.getRandomValues(seed);
  return toHex(seed);
}

function createPersona() {
  writeSigning({ seed: freshSeed(), disclosure: "persona", alias: "", showFingerprint: true });
}

function replaceKey(current: SigningProfile) {
  writeSigning({ ...current, seed: freshSeed() });
}

function nowMs() {
  return Date.now();
}

function formatWhen(ms: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(ms);
}

export function ForumPhone() {
  const live = useFeed();
  const [extra, setExtra] = useState<FeedReply[]>([]);
  const [topicId, setTopicId] = useState<string | null>(null);
  const [parentId, setParentId] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [pasted, setPasted] = useState("");
  const [pending, setPending] = useState<"sign" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [persona, setPersona] = useState<{ seed: string; label: string } | null>(null);
  const [engineFor, setEngineFor] = useState<{ seed: string; note: string } | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);
  const signing = useSigning();
  const shown = live.feed
    ? {
        ...live.feed,
        replies: [
          ...live.feed.replies,
          ...extra.filter((item) => !live.feed?.replies.some((reply) => reply.id === item.id)),
        ],
      }
    : null;

  const topic = topicId && shown ? topicFrom(shown, topicId) : null;
  const seed = signing?.seed ?? null;
  useEffect(() => {
    if (!seed) return;
    let current = true;
    publicKeyFromSeed(fromHex(seed))
      .then((key) => fingerprint(key))
      .then((label) => {
        if (current) setPersona({ seed, label });
      })
      .catch((err: unknown) => {
        if (current) {
          setEngineFor({
            seed,
            note: err instanceof Error ? err.message : "The Forumer engine did not start.",
          });
        }
      });
    return () => {
      current = false;
    };
  }, [seed]);
  const personaLabel = seed && persona?.seed === seed ? persona.label : null;
  const engineNote = seed && engineFor?.seed === seed ? engineFor.note : null;
  const signingLabel = signing ? signingLabelFor(signing, personaLabel ?? "") : null;
  const aliasBytes = signing ? new TextEncoder().encode(signing.alias.trim()).length : 0;
  const canSend = Boolean(
    signing && (signing.disclosure !== "alias" || (signing.alias.trim().length > 0 && aliasBytes <= 32)),
  );

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!topic || !signing || !canSend) return;
    const text = body.trim();
    const root = topic.id;
    const parent = parentId ?? topic.id;
    setError(null);
    setSentId(null);
    setPending("sign");
    try {
      const signed = await signPersonaReply({
        body: text,
        root,
        parent,
        timestampMs: nowMs(),
        seed: fromHex(signing.seed),
        disclosure: signing.disclosure,
        alias: signing.alias,
        showFingerprint: signing.showFingerprint,
      });
      setPending("send");
      const result = await postJson<{ id: string; author: string }>("/api/forumer/reply", {
        wire: bytesToBase64(signed.wire),
      });
      setExtra((current) => [
        ...current,
        { id: result.id, root, parent, body: text, author: result.author, timestampMs: nowMs() },
      ]);
      setBody("");
      setParentId(null);
      setSentId(result.id);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "The comment did not send.");
    } finally {
      setPending(null);
    }
  }

  function openPasted(event: FormEvent) {
    event.preventDefault();
    const id = pasted.trim().toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(id)) {
      setError("A topic id is 32 hex characters, the same id Forumer shows.");
      return;
    }
    setError(null);
    setParentId(null);
    setTopicId(id);
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col">
      <header className="sticky top-0 z-10 border-b border-border bg-background/95 px-5 py-4 backdrop-blur">
        <p className="text-sm text-muted-foreground">ForumerMobile</p>
        <h1 className="font-heading text-3xl tracking-tight">
          {topic ? "Comment" : "Public forum"}
        </h1>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          {topic
            ? "This phone signs the reply. The computer running ForumerMobile only delivers the signed bytes to logos.dev."
            : "The public forum on logos.dev. This browser holds the signing key and signs what you send."}
        </p>
      </header>

      <div className="flex flex-1 flex-col gap-4 px-5 py-4 pb-28">
        <PersonaBar
          signing={signing}
          label={signingLabel}
          fingerprintLabel={personaLabel}
          engineNote={engineNote}
          onCreate={createPersona}
          onChange={writeSigning}
          onReplace={() => {
            if (signing) replaceKey(signing);
          }}
        />

        {live.error && !error ? (
          <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
            {live.error}
          </p>
        ) : null}
        {error ? (
          <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        {sentId ? (
          <p className="rounded-2xl bg-accent px-4 py-3 text-sm text-accent-foreground">
            Sent as <span className="font-mono">{sentId}</span>. Forumer peers and the store pick up the same bytes.
          </p>
        ) : null}

        {shown && topic ? (
          <Thread
            topic={topic}
            replies={shown.replies.filter((reply) => reply.root === topic.id)}
            parentId={parentId}
            onBack={() => {
              setTopicId(null);
              setParentId(null);
              setSentId(null);
            }}
            onAnswer={(id) => {
              setParentId(id);
              setSentId(null);
            }}
          />
        ) : shown ? (
          <TopicList
            feed={shown}
            refreshing={live.loading}
            pasted={pasted}
            onPasted={setPasted}
            onOpenPasted={openPasted}
            onOpen={(id) => {
              setTopicId(id);
              setParentId(null);
              setSentId(null);
              setError(null);
            }}
            onRefresh={refreshFeed}
          />
        ) : (
          <div>
            <p className="text-sm leading-6 text-muted-foreground">
              {live.loading
                ? "Asking logos.dev for the public forum. The first load can take a few seconds."
                : "The forum did not load."}
            </p>
            {live.loading ? null : (
              <Button type="button" className="mt-3 h-11" onClick={refreshFeed}>
                Try again
              </Button>
            )}
          </div>
        )}
      </div>

      {topic ? (
        <form
          onSubmit={(event) => void send(event)}
          className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-background/95 px-5 pt-3 backdrop-blur"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
        >
          <div className="mx-auto flex w-full max-w-lg flex-col gap-2">
            <Label htmlFor="comment">
              {parentId && parentId !== topic.id ? "Reply to that comment" : "Comment on this topic"}
            </Label>
            <textarea
              id="comment"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="A reply the public forum can verify."
              className="w-full resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <Button type="submit" className="h-12 w-full text-base" disabled={!canSend || pending !== null || body.trim().length === 0}>
              {pending === "sign"
                ? "Stamping on this phone…"
                : pending === "send"
                  ? "Sending the signed comment…"
                  : !signing
                    ? "Create a signing key first"
                    : signing.disclosure === "alias" && signing.alias.trim().length === 0
                      ? "Type a name first"
                      : signing.disclosure === "anonymous"
                        ? "Send anonymous comment"
                        : "Send comment"}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

function signingLabelFor(signing: SigningProfile, fingerprintLabel: string): string {
  if (signing.disclosure === "anonymous") return "Anonymous";
  if (signing.disclosure === "alias") {
    const name = signing.alias.trim();
    if (!name) return "A name";
    return signing.showFingerprint ? `${name} · ${fingerprintLabel}` : name;
  }
  return fingerprintLabel;
}

function PersonaBar({
  signing,
  label,
  fingerprintLabel,
  engineNote,
  onCreate,
  onChange,
  onReplace,
}: {
  signing: SigningProfile | null;
  label: string | null;
  fingerprintLabel: string | null;
  engineNote: string | null;
  onCreate: () => void;
  onChange: (profile: SigningProfile) => void;
  onReplace: () => void;
}) {
  if (signing && !fingerprintLabel) {
    return (
      <div className="rounded-2xl bg-card px-4 py-4 ring-1 ring-foreground/10">
        <p className="text-sm leading-6 text-muted-foreground">{engineNote ?? "Opening the Forumer engine…"}</p>
      </div>
    );
  }
  if (!signing || !label || !fingerprintLabel) {
    return (
      <div className="rounded-2xl bg-card px-4 py-4 ring-1 ring-foreground/10">
        <p className="text-sm leading-6 text-muted-foreground">
          This browser has no Forumer signing key yet. The key is created here and stays on this phone for the next time you open it. It is not the persona inside Basecamp.
        </p>
        <Button type="button" className="mt-3 h-11" onClick={onCreate}>
          Create a signing key
        </Button>
      </div>
    );
  }

  const nameTooLong = new TextEncoder().encode(signing.alias.trim()).length > 32;

  return (
    <div className="rounded-2xl bg-card px-4 py-4 ring-1 ring-foreground/10">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">Signing as</p>
          <p className="font-mono text-sm">{label}</p>
        </div>
        <Dialog>
          <DialogTrigger render={<Button variant="outline" className="h-11 shrink-0" />}>
            New key
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Replace the key on this phone</DialogTitle>
              <DialogDescription>
                Comments already sent stay under the old key. The next comment uses a new one. The choice of persona, name, or anonymous stays. Clearing this site’s data deletes the key, and there is no recovery phrase.
              </DialogDescription>
            </DialogHeader>
            <DialogClose render={<Button type="button" className="h-11" onClick={onReplace} />}>
              Create a new key
            </DialogClose>
          </DialogContent>
        </Dialog>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="How this comment is signed">
        <SignChoice
          pressed={signing.disclosure === "persona"}
          onClick={() => onChange({ ...signing, disclosure: "persona" })}
        >
          Persona
        </SignChoice>
        <SignChoice
          pressed={signing.disclosure === "alias"}
          onClick={() => onChange({ ...signing, disclosure: "alias" })}
        >
          Name
        </SignChoice>
        <SignChoice
          pressed={signing.disclosure === "anonymous"}
          onClick={() => onChange({ ...signing, disclosure: "anonymous" })}
        >
          Anonymous
        </SignChoice>
      </div>
      {signing.disclosure === "alias" ? (
        <div className="mt-3">
          <Label htmlFor="signing-name">Name on the comment</Label>
          <Input
            id="signing-name"
            value={signing.alias}
            onChange={(event) => onChange({ ...signing, alias: event.target.value })}
            placeholder="Ada"
            className="mt-2 h-11 text-base"
            autoComplete="nickname"
          />
          {nameTooLong ? (
            <p className="mt-2 text-sm text-destructive" role="alert">
              That name is longer than Forumer allows.
            </p>
          ) : null}
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={signing.showFingerprint}
              onChange={(event) => onChange({ ...signing, showFingerprint: event.target.checked })}
            />
            Show {fingerprintLabel} next to the name
          </label>
        </div>
      ) : null}
      <p className="mt-3 text-sm leading-6 text-muted-foreground">
        {signing.disclosure === "anonymous"
          ? "The comment shows Anonymous. Stamping it takes longer. "
          : signing.disclosure === "persona"
            ? `Comments show ${fingerprintLabel}. `
            : "Comments show the name you type. "}
        This choice and the key are saved on this phone.
      </p>
    </div>
  );
}

function SignChoice({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <Button type="button" variant={pressed ? "default" : "outline"} className="h-11" aria-pressed={pressed} onClick={onClick}>
      {children}
    </Button>
  );
}

function TopicList({
  feed,
  refreshing,
  pasted,
  onPasted,
  onOpenPasted,
  onOpen,
  onRefresh,
}: {
  feed: FeedResponse;
  refreshing: boolean;
  pasted: string;
  onPasted: (value: string) => void;
  onOpenPasted: (event: FormEvent) => void;
  onOpen: (id: string) => void;
  onRefresh: () => void;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {feed.status === "unreachable"
            ? "The store query did not finish."
            : feed.topics.length === 0
              ? "No topics yet."
              : `${feed.topics.length} topics`}
        </p>
        <Button type="button" variant="outline" className="h-11" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? "Asking logos.dev…" : "Refresh"}
        </Button>
      </div>
      {feed.status === "unreachable" ? (
        <p className="text-sm leading-6 text-muted-foreground">{feed.error}</p>
      ) : null}
      {feed.status === "empty" ? (
        <p className="text-sm leading-6 text-muted-foreground">
          Nothing has arrived from logos.dev yet. You can still open a topic id copied from Basecamp.
        </p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {feed.topics.map((topic) => {
          const replies = feed.replies.filter((reply) => reply.root === topic.id).length;
          return (
            <li key={topic.id}>
              <button
                type="button"
                onClick={() => onOpen(topic.id)}
                className="w-full rounded-2xl bg-card px-4 py-4 text-left ring-1 ring-foreground/10"
              >
                <span className="block font-heading text-xl leading-tight">{topic.title}</span>
                <span className="mt-2 block text-sm leading-6 text-muted-foreground">
                  {topic.author} · {formatWhen(topic.timestampMs)}
                  {replies > 0 ? ` · ${replies} ${replies === 1 ? "comment" : "comments"}` : ""}
                </span>
                {topic.domains.length > 0 ? (
                  <span className="mt-2 flex flex-wrap gap-1">
                    {topic.domains.map((domain) => (
                      <span key={domain} className="rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
                        {domain}
                      </span>
                    ))}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      <form onSubmit={onOpenPasted} className="rounded-2xl bg-card px-4 py-4 ring-1 ring-foreground/10">
        <Label htmlFor="topic-id">Older topic</Label>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          Store nodes often keep about a day. Paste the 32-character topic id to comment on something older.
        </p>
        <Input
          id="topic-id"
          value={pasted}
          onChange={(event) => onPasted(event.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="32 hex characters"
          className="mt-3 h-11 font-mono"
        />
        <Button type="submit" variant="secondary" className="mt-3 h-11">
          Open that topic
        </Button>
      </form>
    </>
  );
}

function Thread({
  topic,
  replies,
  parentId,
  onBack,
  onAnswer,
}: {
  topic: FeedTopic & { missing?: boolean };
  replies: FeedReply[];
  parentId: string | null;
  onBack: () => void;
  onAnswer: (id: string | null) => void;
}) {
  const tops = replies.filter((reply) => reply.parent === topic.id).sort((a, b) => a.timestampMs - b.timestampMs);
  return (
    <div className="flex flex-col gap-4">
      <Button type="button" variant="outline" className="h-11 w-fit" onClick={onBack}>
        All topics
      </Button>
      <article className="rounded-2xl bg-card px-4 py-4 ring-1 ring-foreground/10">
        <h2 className="font-heading text-2xl leading-tight">{topic.title}</h2>
        {topic.missing ? (
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            This id is not in the last day of store history. A comment still addresses it. Forumer shows the comment under the topic once both are on the network.
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              {topic.author} · {formatWhen(topic.timestampMs)}
            </p>
            {topic.body ? <p className="mt-3 whitespace-pre-wrap text-base leading-7">{topic.body}</p> : null}
          </>
        )}
        <p className="mt-3 break-all font-mono text-xs text-muted-foreground">{topic.id}</p>
      </article>
      {tops.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments in this window yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {tops.map((reply) => {
            const nested = replies.filter((item) => item.parent === reply.id);
            const selected = parentId === reply.id;
            return (
              <li key={reply.id} className="rounded-2xl bg-card px-4 py-3 ring-1 ring-foreground/10">
                <p className="text-xs text-muted-foreground">
                  {reply.author} · {formatWhen(reply.timestampMs)}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-base leading-7">{reply.body}</p>
                <button
                  type="button"
                  className="mt-2 text-sm underline underline-offset-2"
                  onClick={() => onAnswer(selected ? null : reply.id)}
                >
                  {selected ? "Commenting on the topic instead" : "Reply to this"}
                </button>
                {nested.length > 0 ? (
                  <ul className="mt-3 flex flex-col gap-3 border-l border-border pl-3">
                    {nested.map((child) => (
                      <li key={child.id}>
                        <p className="text-xs text-muted-foreground">
                          {child.author} · {formatWhen(child.timestampMs)}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap text-base leading-7">{child.body}</p>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function topicFrom(feed: FeedResponse, id: string): (FeedTopic & { missing?: boolean }) | null {
  return (
    feed.topics.find((topic) => topic.id === id) ?? {
      id,
      title: "Topic outside this window",
      body: "",
      author: "",
      domains: [],
      timestampMs: 0,
      missing: true,
    }
  );
}


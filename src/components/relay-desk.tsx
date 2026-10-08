"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CopyButton } from "@/components/copy-button";
import { JoinQr } from "@/components/join-qr";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ApiError, getJson } from "@/lib/client";
import { phoneLinkFromInput, publishedPhoneLink } from "@/lib/host";

const PHONE_URL_KEY = "forumer-phone-url";
let savedPhoneUrl: string | undefined;
const phoneUrlListeners = new Set<() => void>();

type HostInfo = { localhost: boolean; origins: string[] };

type RelayStatus = {
  state: "ready" | "limited" | "down";
  detail: string;
  peers: number;
  store: boolean;
  lightPush: boolean;
};

function currentSavedPhoneUrl(): string {
  if (savedPhoneUrl === undefined) savedPhoneUrl = localStorage.getItem(PHONE_URL_KEY) ?? "";
  return savedPhoneUrl;
}

function writeSavedPhoneUrl(value: string) {
  savedPhoneUrl = value;
  localStorage.setItem(PHONE_URL_KEY, value);
  phoneUrlListeners.forEach((listener) => listener());
}

function useSavedPhoneUrl(): string {
  return useSyncExternalStore(
    (listener) => {
      phoneUrlListeners.add(listener);
      return () => phoneUrlListeners.delete(listener);
    },
    currentSavedPhoneUrl,
    () => "",
  );
}

function useOpenedAsLocalhost(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1",
    () => false,
  );
}

export function RelayDesk({
  initialOrigins = [],
  initialPhoneUrl = null,
  pending = false,
}: {
  initialOrigins?: string[];
  initialPhoneUrl?: string | null;
  pending?: boolean;
}) {
  const [host, setHost] = useState<HostInfo | null>(() =>
    initialOrigins.length > 0 ? { localhost: false, origins: initialOrigins } : null,
  );
  const [published, setPublished] = useState<string | null>(initialPhoneUrl);
  const [gaveUp, setGaveUp] = useState(false);
  const [hostError, setHostError] = useState<string | null>(null);
  const [status, setStatus] = useState<RelayStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [tick, setTick] = useState(0);
  const openedAsLocalhost = useOpenedAsLocalhost();
  const savedPhoneUrl = useSavedPhoneUrl();

  useEffect(() => {
    if (pending || published) return;
    const timer = setTimeout(() => setGaveUp(true), 20000);
    return () => clearTimeout(timer);
  }, [pending, published]);

  useEffect(() => {
    if (pending || published) return;
    let cancel = false;
    const load = () => {
      fetch(`/phone.json?t=${Date.now()}`, { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data: { url?: string } | null) => {
          if (cancel || !data?.url) return;
          const link = publishedPhoneLink(data.url);
          if (link) setPublished(link);
        })
        .catch(() => undefined);
    };
    load();
    const timer = setInterval(load, 1000);
    return () => {
      cancel = true;
      clearInterval(timer);
    };
  }, [pending, published]);

  useEffect(() => {
    if (pending) return;
    let cancel = false;
    getJson<HostInfo>("/api/host").then(
      (info) => {
        if (cancel) return;
        setHost((current) => (info.origins.length === 0 && current && current.origins.length > 0 ? current : info));
      },
      (error: unknown) => {
        if (!cancel) {
          setHostError(error instanceof ApiError ? error.message : "This computer did not report a network address.");
        }
      },
    );
    return () => {
      cancel = true;
    };
  }, [pending]);

  useEffect(() => {
    let cancel = false;
    getJson<RelayStatus>("/api/forumer/status").then(
      (next) => {
        if (cancel) return;
        setStatus(next);
        setStatusError(null);
        setChecking(false);
      },
      (error: unknown) => {
        if (cancel) return;
        setStatusError(error instanceof ApiError ? error.message : "Could not check logos.dev.");
        setChecking(false);
      },
    );
    return () => {
      cancel = true;
    };
  }, [tick]);

  const discovered = host?.origins[0] ? `${host.origins[0]}/` : null;
  const phoneUrl = phoneLinkFromInput(savedPhoneUrl) ?? published ?? discovered;
  const waiting = !phoneUrl && !gaveUp;
  const extraOrigins = (host?.origins.slice(1) ?? []).filter((origin) => `${origin}/` !== phoneUrl);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-8 px-5 py-8 sm:py-12">
      <header className="max-w-xl">
        <p className="text-sm font-medium tracking-wide text-muted-foreground">Forumer Relay</p>
        <h1 className="mt-2 font-heading text-4xl leading-none tracking-tight sm:text-5xl">
          Leave this computer open.
        </h1>
        <p className="mt-4 text-base leading-7 text-muted-foreground">
          Phones sign comments in ForumerMobile. This computer is the only one that connects to logos.dev and delivers those comments.
        </p>
      </header>

      <div className="grid items-start gap-6 md:grid-cols-[16rem_1fr]">
        <section className="rounded-2xl bg-card p-4 ring-1 ring-foreground/10">
          <h2 className="font-heading text-2xl">ForumerMobile</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Everyone else opens this on a phone. They need the same Wi-Fi or hotspot as this computer.
          </p>
          <div className="mt-4">
            {phoneUrl ? (
              <JoinQr url={phoneUrl} />
            ) : (
              <div className="flex size-52 items-center rounded-xl bg-muted px-4 text-sm text-muted-foreground">
                {hostError ? "No link yet." : waiting || pending ? "Finding a link for phones…" : "No link for phones yet."}
              </div>
            )}
          </div>
          {phoneUrl ? (
            <>
              <p className="mt-4 break-all font-mono text-sm">{phoneUrl}</p>
              <CopyButton value={phoneUrl} label="Copy phone link" className="mt-3 h-11 w-full" />
            </>
          ) : null}
          {phoneUrl || pending || waiting ? null : (
            <div className="mt-4">
              <Label htmlFor="phone-address">Wi-Fi address</Label>
              <input
                id="phone-address"
                value={savedPhoneUrl}
                onChange={(event) => writeSavedPhoneUrl(event.target.value)}
                inputMode="decimal"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="mt-2 h-11 w-full rounded-lg border border-input bg-transparent px-2.5 font-mono text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                The terminal prints Phone: with the link when you start the app on the Mac.
              </p>
            </div>
          )}
          {phoneUrl?.startsWith("https://") ? (
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              Phones can open this on mobile data. It stays up while this computer is running.
            </p>
          ) : openedAsLocalhost && phoneUrl ? (
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              The address in this browser bar is only for this computer. Phones use the link above.
            </p>
          ) : null}
          {extraOrigins.length > 0 ? (
            <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
              {extraOrigins.map((origin) => (
                <li key={origin} className="break-all font-mono">
                  {origin}/
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section className="rounded-2xl bg-card p-4 ring-1 ring-foreground/10">
          <h2 className="font-heading text-2xl">logos.dev</h2>
          <p className="mt-2 text-sm leading-6" role="status">
            {checking && !status ? "Reaching logos.dev…" : null}
            {status ? status.detail : null}
            {statusError ? statusError : null}
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <Stat label="Read forum" value={status ? (status.store ? "Ready" : "Not yet") : "…"} />
            <Stat label="Send comments" value={status ? (status.lightPush ? "Ready" : "Not yet") : "…"} />
            <Stat label="Peers" value={status ? String(status.peers) : "…"} />
            <Stat
              label="Relay"
              value={status ? (status.state === "ready" ? "Up" : status.state === "limited" ? "Partial" : "Down") : "…"}
            />
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              type="button"
              className="h-11"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                setTick((value) => value + 1);
              }}
            >
              {checking ? "Checking…" : "Check again"}
            </Button>
            <Link
              href="/"
              className="inline-flex h-11 items-center rounded-lg border border-border px-3 text-sm font-medium"
            >
              Open ForumerMobile here
            </Link>
          </div>
          <p className="mt-4 text-sm leading-6 text-muted-foreground">
            Guest Wi-Fi that hides devices from each other will not open the phone link. A phone hotspot works: this computer joins it, and the other phones join it too. Sleep or a dropped connection stops reading and sending until this page is open again.
          </p>
        </section>
      </div>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-muted px-3 py-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-medium">{value}</dd>
    </div>
  );
}

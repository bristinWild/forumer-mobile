"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CopyButton } from "@/components/copy-button";
import { JoinQr } from "@/components/join-qr";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, getJson } from "@/lib/client";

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

function phoneLink(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname)) return null;
    if (url.hostname.startsWith("172.30.")) return null;
    if (!url.port) url.port = "43123";
    return `${url.origin}/`;
  } catch {
    return null;
  }
}

function useOpenedAsLocalhost(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1",
    () => false,
  );
}

export function RelayDesk() {
  const [host, setHost] = useState<HostInfo | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);
  const [status, setStatus] = useState<RelayStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [tick, setTick] = useState(0);
  const openedAsLocalhost = useOpenedAsLocalhost();
  const savedPhoneUrl = useSavedPhoneUrl();

  useEffect(() => {
    let cancel = false;
    getJson<HostInfo>("/api/host").then(
      (info) => {
        if (!cancel) setHost(info);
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
  }, []);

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
  const phoneUrl = phoneLink(savedPhoneUrl) ?? discovered;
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
                {hostError ? "No link yet." : host ? "Enter the Wi-Fi address." : "Finding this computer’s address…"}
              </div>
            )}
          </div>
          {phoneUrl ? (
            <>
              <p className="mt-4 break-all font-mono text-sm">{phoneUrl}</p>
              <CopyButton value={phoneUrl} label="Copy phone link" className="mt-3 h-11 w-full" />
            </>
          ) : null}
          <div className="mt-4">
            <Label htmlFor="phone-address">Wi-Fi address</Label>
            <Input
              id="phone-address"
              value={savedPhoneUrl}
              onChange={(event) => writeSavedPhoneUrl(event.target.value)}
              placeholder="192.168.1.42"
              inputMode="decimal"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="mt-2 h-11 font-mono"
            />
          </div>
          {host && !discovered ? (
            <p className="mt-3 text-sm leading-6 text-destructive" role="alert">
              172.30.0.2 is not your Wi-Fi. Enter the number from ipconfig getifaddr en0 on the Mac. The QR uses that.
            </p>
          ) : null}
          {openedAsLocalhost && phoneUrl ? (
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

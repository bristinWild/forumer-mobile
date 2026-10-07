"use client";

import { useEffect, useState } from "react";

export function JoinQr({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    void import("qrcode").then((QR) =>
      QR.toDataURL(url, {
        margin: 1,
        width: 360,
        color: { dark: "#243528", light: "#f7f3ea" },
      }).then((data) => {
        if (!cancel) setSrc(data);
      }),
    );
    return () => {
      cancel = true;
    };
  }, [url]);

  if (!src) {
    return <div className="size-52 animate-pulse rounded-xl bg-muted" aria-hidden />;
  }

  return (
    // Data URLs are generated locally for the room code; next/image does not accept them.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={208} height={208} className="size-52 rounded-xl" />
  );
}

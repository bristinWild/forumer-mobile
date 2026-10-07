"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_PUBLISHER_TARGET, DEFAULT_ROOM_TARGET } from "@/lib/constants";
import { postJson } from "@/lib/client";
import type { PublicSession } from "@/lib/types";

export function StartRoom() {
  const router = useRouter();
  const [circleName, setCircleName] = useState("");
  const [roomTarget, setRoomTarget] = useState(String(DEFAULT_ROOM_TARGET));
  const [publisherTarget, setPublisherTarget] = useState(String(DEFAULT_PUBLISHER_TARGET));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const session = await postJson<PublicSession>("/api/sessions", {
        circleName,
        roomTarget: Number(roomTarget),
        publisherTarget: Number(publisherTarget),
      });
      router.push(`/s/${session.code}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not open the room.");
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="circle-name">Circle name</Label>
        <Input
          id="circle-name"
          value={circleName}
          onChange={(event) => setCircleName(event.target.value)}
          placeholder="Lisbon Tuesday circle"
          className="h-12 px-3 text-base md:text-base"
          autoComplete="off"
          required
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <Label htmlFor="room-target">Phones in the room</Label>
          <Input
            id="room-target"
            inputMode="numeric"
            value={roomTarget}
            onChange={(event) => setRoomTarget(event.target.value)}
            className="h-12 px-3 text-base md:text-base"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="publisher-target">RLN memberships</Label>
          <Input
            id="publisher-target"
            inputMode="numeric"
            value={publisherTarget}
            onChange={(event) => setPublisherTarget(event.target.value)}
            className="h-12 px-3 text-base md:text-base"
          />
        </div>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="h-12 w-full text-base" disabled={pending}>
        {pending ? "Opening the room…" : "Open the room relay"}
      </Button>
    </form>
  );
}

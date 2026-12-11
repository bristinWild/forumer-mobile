import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { callAsync } from "../src/lib/forumer/engine-node.ts";
import { decodePayload, fingerprint, fromHex, verifyPost } from "../src/lib/forumer/codec.ts";
import { base64ToBytes } from "../src/lib/forumer/bytes.ts";

// The engine keeps one session per process, as on the phone. These run in order.
const dir = mkdtempSync(join(tmpdir(), "forumer-accounts-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

type Me = { id: string; persona: string; personaKeyHex: string; policy: string; forums: { id: string; name: string; topic: string }[] };
let phrase = "";
let me: Me;

test("creates a Forumer account with a 24-word phrase and keeps it encrypted on disk", async () => {
  const opened = await callAsync("session.open", { dir });
  assert.deepEqual(opened.accounts, []);
  const created = await callAsync("session.create", { label: "Phone", password: "correct horse battery" });
  phrase = String(created.phrase);
  me = created.me as Me;
  assert.equal(phrase.split(" ").length, 24);
  assert.match(me.persona, /^fr:[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  assert.equal(me.policy, "manual");

  const files = readdirSync(join(dir, me.id)).sort();
  assert.ok(files.includes("vault.json") && files.includes("state.enc"));
  const onDisk = readFileSync(join(dir, me.id, "state.enc"), "utf8") + readFileSync(join(dir, me.id, "vault.json"), "utf8");
  assert.ok(!onDisk.includes(me.personaKeyHex), "the persona key is not in clear on disk");
  assert.equal(statSync(join(dir, me.id, "vault.json")).mode & 0o777, 0o600);
});

test("signs as the account's persona, and anonymous with a one-time key", async () => {
  const signed = await callAsync("session.sign", { kind: "post", title: "hello", body: "from the phone", domains: ["Phone Test"], timestampMs: Date.now(), disclosure: "persona", knownKeys: [] });
  const post = decodePayload(base64ToBytes(String(signed.wireBase64)));
  assert.ok(post && post.type === "post");
  verifyPost(post.post);
  assert.equal(fingerprint(post.post.publicKey), me.persona);
  assert.deepEqual(post.post.domains, ["phone-test"]);
  assert.ok(post.post.powBits >= 18, "a key's first post is mined for the priority lane");

  const again = await callAsync("session.sign", { kind: "post", title: "again", body: "", timestampMs: Date.now(), disclosure: "persona", knownKeys: [me.personaKeyHex] });
  const second = decodePayload(base64ToBytes(String(again.wireBase64)));
  assert.ok(second && second.type === "post");
  assert.ok(second.post.powBits >= 16 && second.post.powBits < 18 + 4);

  const anon = await callAsync("session.sign", { kind: "post", title: "who", body: "", timestampMs: Date.now(), disclosure: "anonymous", knownKeys: [] });
  const hidden = decodePayload(base64ToBytes(String(anon.wireBase64)));
  assert.ok(hidden && hidden.type === "post");
  assert.notEqual(fingerprint(hidden.post.publicKey), me.persona);
  assert.equal(hidden.post.disclosure, "anonymous");
});

test("an alias must not imitate a fingerprint", async () => {
  await assert.rejects(callAsync("session.settings", { alias: "fr:ABCD-EFGH" }));
  const named = await callAsync("session.settings", { alias: "night owl", policy: "keep" });
  assert.equal((named.me as Me).policy, "keep");
});

test("a private forum: invite link, sealed wire, and nothing readable without it", async () => {
  const made = await callAsync("session.forumCreate", { name: "Résumé club", nowMs: Date.now() });
  const forum = made.forum as { id: string; topic: string };
  assert.match(forum.id, /^[0-9a-f]{16}$/);
  assert.equal(forum.topic, `/forumer/3/pf-${forum.id}/proto`);
  const invite = await callAsync("session.forumInvite", { id: forum.id });
  const link = String(invite.link);
  assert.ok(link.startsWith("basecamp://intent/forumer.open?p="));
  const payload = JSON.parse(Buffer.from(link.split("p=")[1], "base64url").toString("latin1"));
  assert.match(payload.invite, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(/^[\x00-\x7f]*$/.test(Buffer.from(link.split("p=")[1], "base64url").toString("latin1")), "non-ASCII is escaped, as on desktop");

  const signed = await callAsync("session.sign", { kind: "post", forum: forum.id, title: "inside", body: "secret", timestampMs: Date.now(), disclosure: "persona", knownKeys: [me.personaKeyHex] });
  const sealed = base64ToBytes(String(signed.wireBase64));
  assert.equal(decodePayload(sealed), null, "sealed bytes don't parse as a post");
  assert.ok(!Buffer.from(sealed).toString("latin1").includes("secret"));
  const opened = await callAsync("session.forumOpen", { id: forum.id, wireBase64: signed.wireBase64 });
  const inside = decodePayload(base64ToBytes(String(opened.wireBase64)));
  assert.ok(inside && inside.type === "post");
  assert.equal(inside.post.forum, forum.id);
  assert.equal(inside.post.body, "secret");

  await callAsync("session.forumLeave", { id: forum.id });
  await assert.rejects(callAsync("session.forumOpen", { id: forum.id, wireBase64: signed.wireBase64 }), /not in that private forum/);
  const back = await callAsync("session.forumJoin", { key: payload.invite, name: payload.name, nowMs: Date.now() });
  assert.equal((back.forum as { id: string }).id, forum.id);
  assert.equal((back.forum as { name: string }).name, "Résumé club");
});

test("locks, refuses a wrong password, and unlocks again", async () => {
  await callAsync("session.lock");
  await assert.rejects(callAsync("session.sign", { kind: "post", title: "x", timestampMs: Date.now() }), /Unlock/);
  await assert.rejects(callAsync("session.unlock", { id: me.id, password: "wrong password" }));
  const unlocked = await callAsync("session.unlock", { id: me.id, password: "correct horse battery" });
  assert.equal((unlocked.me as Me).persona, me.persona);
  assert.equal((unlocked.me as Me).forums.length, 1);
});

test("the recovery phrase restores the same personas on another device", async () => {
  const other = mkdtempSync(join(tmpdir(), "forumer-other-"));
  try {
    // A fresh process would open another folder; reuse this one's session by
    // restoring into the same store under a new password.
    await callAsync("session.lock");
    const restored = await callAsync("session.restore", { phrase, label: "Restored", password: "another password", knownKeys: [me.personaKeyHex] });
    const again = restored.me as Me;
    assert.equal(again.id, me.id);
    assert.equal(again.persona, me.persona);
    const keys = await callAsync("session.ownKeys");
    assert.ok((keys.keys as string[]).includes(me.personaKeyHex));
    assert.deepEqual(fromHex(me.personaKeyHex).length, 32);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

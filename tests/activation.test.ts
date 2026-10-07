import assert from "node:assert/strict";
import test from "node:test";
import {
  circleNameError,
  domainSlug,
  forumerLink,
  isActivated,
  laptopQueue,
  nameError,
  nextIncompleteStep,
} from "../src/lib/activation.ts";

test("rejects an empty call-out name and a long one", () => {
  assert.equal(nameError("  "), "Enter a name the room can call out.");
  assert.equal(nameError("a".repeat(25)), "Use 24 characters or fewer.");
  assert.equal(nameError("Ada"), null);
});

test("names a circle before opening a room", () => {
  assert.match(circleNameError("a") ?? "", /Name the circle/);
  assert.equal(circleNameError("Lisbon Tuesday"), null);
});

test("queues publishers who are at the laptop and not yet active", () => {
  const queue = laptopQueue([
    { id: "b", name: "Bo", role: "publisher", atLaptop: true, laptopAt: 20, steps: [] },
    { id: "a", name: "Ada", role: "publisher", atLaptop: true, laptopAt: 10, steps: [] },
    { id: "c", name: "Cy", role: "reader", atLaptop: true, laptopAt: 5, steps: [] },
    { id: "d", name: "Di", role: "publisher", atLaptop: true, laptopAt: 1, steps: ["active"] },
    { id: "e", name: "Ed", role: "publisher", atLaptop: false, laptopAt: null, steps: [] },
  ]);
  assert.deepEqual(
    queue.map((person) => person.name),
    ["Ada", "Bo"],
  );
  assert.equal(isActivated(["password", "active"]), true);
  assert.equal(nextIncompleteStep(["catalog"]), "forumer");
});

test("builds a Forumer domain link the phone can copy", () => {
  const link = forumerLink("Lisbon Tuesday");
  assert.equal(link.domain, domainSlug("Lisbon Tuesday"));
  assert.match(link.link, /^basecamp:\/\/intent\/forumer.open\?p=/);
  const payload = JSON.parse(Buffer.from(link.link.split("p=")[1], "base64url").toString());
  assert.equal(payload.domain, "lisbontuesday");
});

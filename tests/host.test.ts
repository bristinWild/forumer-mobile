import assert from "node:assert/strict";
import test from "node:test";
import { phoneLinkFromInput, phoneOrigins, publishedPhoneLink, readWifiAddress } from "../src/lib/host.ts";

test("the phone link prefers the Mac Wi-Fi address over a VPN address", () => {
  const origins = phoneOrigins(
    [
      { iface: "utun0", address: "10.8.0.2" },
      { iface: "en0", address: "192.168.1.42" },
      { iface: "bridge0", address: "192.168.64.1" },
      { iface: "lo0", address: "127.0.0.1" },
    ],
    "43123",
  );
  assert.equal(origins[0], "http://192.168.1.42:43123");
  assert.equal(origins.includes("http://127.0.0.1:43123"), false);
  assert.ok(origins.indexOf("http://192.168.1.42:43123") < origins.indexOf("http://10.8.0.2:43123"));
});

test("a 172.30 address is not offered to phones", () => {
  const alone = phoneOrigins([{ iface: "eth0", address: "172.30.0.2" }], "43123");
  assert.deepEqual(alone, []);
  const withWifi = phoneOrigins(
    [
      { iface: "eth0", address: "172.30.0.2" },
      { iface: "en0", address: "192.168.1.42" },
    ],
    "43123",
  );
  assert.equal(withWifi[0], "http://192.168.1.42:43123");
  assert.equal(withWifi.includes("http://172.30.0.2:43123"), false);
});

test("a preferred cloud address is not the phone link", () => {
  const origins = phoneOrigins([{ iface: "en0", address: "192.168.1.42" }], "43123", "172.30.0.2");
  assert.equal(origins[0], "http://192.168.1.42:43123");
  assert.equal(origins.includes("http://172.30.0.2:43123"), false);
});

test("the Mac Wi-Fi service address is the phone link", () => {
  const address = readWifiAddress((command, args) => {
    if (command === "networksetup" && args[1] === "Wi-Fi") return "IP address: 192.168.0.24\n";
    if (command === "ipconfig") return "10.0.0.8\n";
    return null;
  });
  assert.equal(address, "192.168.0.24");
});

test("ipconfig supplies the phone link when the Wi-Fi service has no address", () => {
  const address = readWifiAddress((command) => {
    if (command === "networksetup") return "IP address: 172.30.0.2\n";
    if (command === "ipconfig") return "10.0.0.8\n";
    return null;
  });
  assert.equal(address, "10.0.0.8");
});

test("a published phone link can be a Wi-Fi address or a public tunnel", () => {
  assert.equal(publishedPhoneLink("http://192.168.1.42:43123"), "http://192.168.1.42:43123/");
  assert.equal(publishedPhoneLink("https://abc.lhr.life"), "https://abc.lhr.life/");
  assert.equal(publishedPhoneLink("http://172.30.0.2:43123/"), null);
  assert.equal(publishedPhoneLink("http://127.0.0.1:43123/"), null);
});

test("a typed Wi-Fi number becomes the phone link", () => {
  assert.equal(phoneLinkFromInput("192.168.1.42"), "http://192.168.1.42:43123/");
  assert.equal(phoneLinkFromInput("192.168.1.42 "), "http://192.168.1.42:43123/");
  assert.equal(phoneLinkFromInput("172.30.0.2"), null);
  assert.equal(phoneLinkFromInput(""), null);
});

test("the address ipconfig returns is the phone link", () => {
  const origins = phoneOrigins(
    [
      { iface: "en5", address: "192.168.64.1" },
      { iface: "en0", address: "10.0.0.8" },
    ],
    "43123",
    "10.0.0.8",
  );
  assert.equal(origins[0], "http://10.0.0.8:43123");
});

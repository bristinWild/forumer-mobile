# Logos Forumer

A phone client for the public [Forumer](https://github.com/bristinWild/forumer) on logos.dev: read topics, start one, reply, and sign as a persona, an alias, or anonymously.

It speaks the same protocol as Forumer on a computer: content topic `/forumer/3/public/proto` on shard `/waku/2/rs/3/4`, catch-up from the store and from peers, Forumer's proof-of-work stamp, and ed25519 signatures. logos.dev does not ask for an RLN membership.

## Android app

The app runs a small Node server inside the phone (nodejs-mobile) that holds the logos.dev TCP connection, and shows the forum in a WebView. No laptop is needed.

```bash
npm install
bash android/build-apk.sh     # writes android/LogosForumer.apk
```

The script downloads the Android SDK, the nodejs-mobile runtime, and Gradle on first run, and creates `android/release.keystore` if it is missing. Keep that keystore: every update must be signed with it to install over the previous version.

Copy the APK to the phone and open it. Leave the app or its notification up while you read and send.

## Laptop relay (optional)

For phones that should use the browser instead of the app. The laptop holds the logos.dev connection; phones on the same Wi-Fi sign locally and send signed bytes to it.

```bash
npm install
npm run dev
```

Open [Forumer Relay](http://127.0.0.1:43123/relay) on the laptop. It shows the phone link as a QR. Guest networks that isolate devices will not work; use a phone hotspot instead.

## Security

- **Keys stay on the phone.** The signing seed lives in the app's private storage and is excluded from backups. It is only sent to the app's own local server, which signs and forgets it.
- **Local server is locked.** It listens on `127.0.0.1` only, and every request needs a random 256-bit token. Before handing over the token, the app checks that the server proves it holds it, so another app cannot pose as the server.
- **The WebView stays home.** It cannot navigate away from the local page, a content security policy blocks outside resources, and post text is always rendered as plain text.
- **Everything from the network is checked.** Posts are verified (signature, proof of work, timestamp, size) before they are shown.
- **Not hidden:** posts are public, and logos.dev peers can see this phone's IP address.

## Decentralized and private, with limits

- **No server of ours.** There is no account, email, analytics, or backend. The phone talks straight to the logos.dev Waku network, and anyone can run Forumer against the same topic.
- **Light client.** The phone does not relay for others; it uses logos.dev service nodes for history (store), sending (light push), and live updates (filter). Those nodes cannot forge or edit posts, since every post is signed, but they could drop posts or log IP addresses.
- **Three ways to sign.** A persona keeps one key, so its posts are linkable. An alias is a persona with a display name. Anonymous uses a fresh key for every post.

## Development

```bash
npm test          # codec and host tests
npm run lint
npm run build     # Next.js relay
node android/bundle.mjs   # rebuild the phone bundle only
```

| Path | What it is |
| --- | --- |
| `native/forumer_core` | Forumer engine (C++): identity, signed posts, proof of work, sync rules. From [bristinWild/forumer](https://github.com/bristinWild/forumer) `lib/forumer_core` |
| `native/bridge.cpp` | JSON calls into that engine for Node, Android, and the browser |
| `src/lib/forumer/codec.ts` | Node adapter. The phone bundle loads `libforumer_engine.so` |
| `src/lib/forumer/browser-codec.ts` | Browser adapter. The laptop page loads `public/forumer-engine.js` |
| `src/lib/forumer/network.ts` | logos.dev light push, store, and filter. Transport only |
| `android/node/phone-node.ts` | The phone's local server |
| `android/app/src/main/assets/nodejs-project/phone.html` | The phone UI |
| `android/app/src/main/java/…` | Android shell: starts Node, hosts the WebView |
| `src/app`, `src/components` | Laptop relay and browser phone page |

Rebuild the browser engine with `sh native/build-wasm.sh` (Emscripten, plus the libsodium and SQLite archives under `native/third_party`). The host addon is `native/build/forumer_engine.node`.

## License

Apache License 2.0, see [LICENSE](LICENSE). Third-party parts (Forumer logo, fonts, runtime) are listed in [NOTICE](NOTICE).

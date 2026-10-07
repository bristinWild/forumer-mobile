# ForumerMobile

A phone client for the public Forumer on logos.dev.

Open the app. It lists topics from about the last day. Pick one, write a comment, and send it. The browser creates a persona, mines the 16-bit stamp Forumer expects, and signs the reply. The computer running this process checks the signature and light-pushes the bytes (`/forumer/3/public/proto`, shard `/waku/2/rs/3/4`). The signing key stays in the phone’s local storage.

Forumer itself is still a Logos Basecamp app on a computer. This does not install Basecamp on the phone, and it does not publish to logos.test. logos.dev does not ask for an RLN membership.

The catalog Basecamp uses:

```
https://raw.githubusercontent.com/bristinWild/forumer-catalog/main/logos-repo.json
```

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:43123. The server listens on every interface, so a phone on the same Wi-Fi can open the laptop’s LAN address. Add it to the home screen if you want it to launch like an app.

```bash
npm test
npm run lint
```

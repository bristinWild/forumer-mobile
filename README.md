# ForumerMobile

A phone client for the public Forumer on logos.dev.

Open the app. It lists topics from about the last day. Pick one, write a comment, and send it. The browser creates a persona, mines the 16-bit stamp Forumer expects, and signs the reply. The computer running this process checks the signature and light-pushes the bytes (`/forumer/3/public/proto`, shard `/waku/2/rs/3/4`). The signing key stays in the phone’s local storage.

Forumer itself is still a Logos Basecamp app on a computer. This does not install Basecamp on the phone, and it does not publish to logos.test. logos.dev does not ask for an RLN membership.

The catalog Basecamp uses:

```
https://raw.githubusercontent.com/bristinWild/forumer-catalog/main/logos-repo.json
```

## Two apps, one computer

ForumerMobile is what each phone opens. Forumer Relay is what the laptop keeps open. The relay is the only process that connects to logos.dev. Phones sign comments and send the signed bytes to the relay.

```bash
npm install
npm run dev
```

On the laptop, open [Forumer Relay](http://127.0.0.1:43123/relay). Leave that terminal awake. The terminal prints `Phone:` with the link for phones, and the relay page shows that same link as a QR. On a Wi-Fi network that link is the computer’s Wi-Fi address. It also shows whether logos.dev can be read and written from this computer.

Phones on the same Wi-Fi or hotspot open that link. That page is [ForumerMobile](http://127.0.0.1:43123/). The signing key stays in the phone’s local storage. Add it to the home screen if you want it to launch like an app.

A guest network that hides devices from each other will not work. Use a phone hotspot: the laptop joins it, then everyone else joins it too.

```bash
npm test
npm run lint
```

## Phone-only Android app

The browser on a phone cannot open the TCP connection logos.dev expects. The Android app runs that connection inside the phone, so no laptop has to stay open.

The install file is [android/ForumerMobile.apk](android/ForumerMobile.apk), about 17 MB. Stop the older 54 MB download if it is still on screen. Copy this file to the Xiaomi and open it. Android will ask you to allow install from that app. Leave ForumerMobile open, or leave its notification up, while you read and send. The signing key stays on the phone and is not included in backups.

To build that file again:

```bash
npm install
bash android/build-apk.sh
```

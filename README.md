# Circle Relay

A phone relay for a Logos Circle RLN activation night.

Fifty people join from their phones. A borrowed laptop runs this page and, separately, Logos Basecamp. Phones get a meetup thread and a checklist. Those notes stay on the laptop. They are not Forumer posts. RLN memberships are registered on the computer, because the credential never leaves the device that created it.

Comments are separate. Open `/forum` on a phone. The browser creates a persona, mines the 16-bit stamp Forumer expects, and signs the reply. This process checks the signature and light-pushes the bytes to the public forum on logos.dev (`/forumer/3/public/proto`, shard `/waku/2/rs/3/4`). The signing key stays in the phone’s local storage. logos.dev does not require an RLN membership. This app does not publish to logos.test.

Forumer itself stays a Basecamp app. Add its catalog in Basecamp, not on a phone:

```
https://raw.githubusercontent.com/bristinWild/forumer-catalog/main/logos-repo.json
```

The RLN Membership registry is:

```
https://github.com/logos-co/logos-rln-modules/releases/download/index/logos-repo.json
```

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:43123 on the laptop. The dev server listens on every interface, so phones on the same Wi-Fi can open the QR link. If you opened the board as `localhost`, the QR switches to this machine’s LAN address.

```bash
npm test
npm run lint
```

Room state is stored in `data/sessions.json` on the machine running the app. Meetup notes stay there. Comments sent from `/forum` are Forumer replies on logos.dev.

## What a low-budget night looks like

The testnet faucet covers registration, so the spend is the room, not gas. Readers only need the phone page. Plan on about five publisher memberships, on one or two borrowed laptops, rather than one membership per person. Each membership stays on the computer that ran the wizard. Forumer packages are macOS (Apple silicon) and Linux.

The steps on the phone follow the [Basecamp RLN guide](https://docs.logos.co/lez/rln/register-rln-membership-from-basecamp): add the registry, install the app, set a password, wait through sync and the faucet claim, then confirm the pill says Active with a leaf index and rate limit 300.

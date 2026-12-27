<p align="center"><img src="docs/icon.png" width="104" alt=""></p>

<h1 align="center">Doorbell HomeKit</h1>

<p align="center">
  <b>Your UniFi doorbell and cameras in Apple Home.</b><br>
  Self-hosted in one small Docker container. Made for iPhone and iPad.
</p>

<p align="center">
  <a href="https://github.com/TRENX-TB/Unifi-apple-home/actions/workflows/ci.yml"><img src="https://github.com/TRENX-TB/Unifi-apple-home/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/TRENX-TB/Unifi-apple-home/actions/workflows/codeql.yml"><img src="https://github.com/TRENX-TB/Unifi-apple-home/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue.svg" alt="Licence: MIT"></a>
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> · <a href="#quick-start">Quick start</a> · <a href="#settings">Settings</a> ·
  <a href="#security">Security</a> · <a href="#updating">Updating</a> · <a href="#if-something-doesnt-work">Help</a>
</p>

<p align="center"><img src="docs/hero.webp" width="100%" alt="The doorbell's live picture on an iPad and an iPhone: a courier with a parcel is at the door"></p>

Shows a UniFi Protect doorbell and your other UniFi cameras on Apple TV, iPhone, iPad and Apple Watch through Apple Home. When somebody rings,
the doorbell's picture pops up, live and with sound. The app talks to your UniFi console directly, through UniFi's official local API: no cloud,
no Home Assistant, no Homebridge.

**Works with:** UniFi Protect 7 or later, with its doorbells and cameras · Apple Home on Apple TV, iPhone, iPad and Apple Watch · Intel Quick
Sync · Docker, Docker Compose and Unraid

> An independent hobby project. It isn't made, approved or supported by Apple or Ubiquiti. HomeKit, Apple Home and Apple TV are trademarks of
> Apple Inc.; UniFi is a trademark of Ubiquiti Inc. The Liquid Glass look is recreated here in CSS and JavaScript.

## What it does

- **A real HomeKit doorbell:** ring notifications, live picture, two-way sound, and pictures in the doorbell's own shape.
- **All your other cameras** as ordinary cameras, each one paired directly, so they start quickly.
- **Smooth and in full quality:** the camera's H.264 is handed on as it is. Only views from away, an Apple Watch and H.265 cameras need
  converting, with Intel Quick Sync if there is one.
- **A web page** with the live picture, your cameras, and a Debug tab that says what's wrong and what to do.
- **A small, locked-down container:** no root, no capabilities, three npm packages.
- **A setup page** on the first start: the console's address and a key, and your doorbell and cameras are found.
- **Made for iPhone and iPad:** a floating tab bar at the bottom on a phone; tabs along the top and two columns on an iPad or computer. Add it
  to your Home Screen and it opens like an app.
- **Liquid Glass:** see-through bars, buttons and menus in the style of iOS 27, in Light, Dark and Colourful, with ten accent colours. Under
  **Appearance** you choose how clear the glass is, simpler glass for older devices, coloured or monochrome icons, and the size.
- **Reset:** run the setup again with everything kept, or erase everything.
- **Tells you about new versions** (and can be told not to). It never updates itself.
- **Demo Mode** with a pretend doorbell and cameras, no console needed.

Not included: HomeKit Secure Video. Protect already records.

## Screenshots

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/iphone-small.webp">
    <img src="docs/iphone.webp" width="100%" alt="Four iPhones: the cameras, the Debug tab, the settings, and the setup code for Apple Home">
  </picture><br>
  <sub>On an iPhone: Cameras, Debug, Settings, and the code for Apple Home</sub>
</p>

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/ipad-small.webp">
    <img src="docs/ipad.webp" width="100%" alt="Two iPads: the cameras in the dark theme and the Debug tab in the light theme">
  </picture><br>
  <sub>On an iPad: Cameras and Debug</sub>
</p>

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/details-small.webp">
    <img src="docs/details.webp" width="100%" alt="Four iPhones: a camera's own page; all checks passed; what one check found; the details of a live view">
  </picture><br>
  <sub>Up close: a camera's own page, all checks, one check, and what is known about a live view</sub>
</p>

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/themes-small.webp">
    <img src="docs/themes.webp" width="100%" alt="The doorbell in four looks: Light, Dark, and Colourful in its dark and its light style">
  </picture><br>
  <sub>Light, Dark and Colourful, which takes your accent colour</sub>
</p>

<p align="center"><sub>All pictures show made-up data.</sub></p>

## What you need

- **A Linux server** with Docker and Compose v2, in the same network as your Apple devices. Docker Desktop on a Mac or PC doesn't work: Apple Home
  finds the app by mDNS, which doesn't leave Docker Desktop's virtual machine. x86-64 is tested; arm64 is built the same way but untested.
- **A UniFi console** with UniFi Protect 7 or later, and a doorbell on it
- **An API key**: open the console in a browser as an administrator → UniFi Protect → Integrations → Create API Key
  (on some versions: Settings → Control Plane → Integrations)
- **An Apple TV or HomePod** as home hub, for notifications and views from away

Just looking? Demo Mode needs only the server.

## Quick start

### Docker Compose

```bash
git clone https://github.com/TRENX-TB/Unifi-apple-home.git
cd Unifi-apple-home
cp .env.example .env          # then open .env and set at least WEB_PASSWORD
docker compose up -d --build
```

Open `http://YOUR-SERVER:8480`, and type any user name and your password.

### Docker without Compose

```bash
docker build -t doorbell-homekit .
docker run -d --name doorbell-homekit --network host --restart unless-stopped --init \
  --env-file .env -v doorbell-homekit:/config \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  doorbell-homekit
```

### Unraid

**From Apps**, once it's listed there: search for *doorbell-homekit* and install it. Set a password, and if your server has `/dev/dri`, enter that
under Intel Graphics. Updates then come through the Docker tab like any other container's.

**Or build it yourself**, in the Unraid terminal:

```bash
mkdir -p /mnt/user/appdata/doorbell-homekit/app
cd /mnt/user/appdata/doorbell-homekit
curl -fL https://github.com/TRENX-TB/Unifi-apple-home/archive/refs/heads/main.tar.gz | tar xz --strip-components=1 -C app
WEB_PASSWORD='choose one' bash app/unraid/app.sh install
```

It builds the image, starts the container with Quick Sync if there is any, and writes a template, so that Edit works in the Docker tab.

| Later, in the same folder | |
|---|---|
| Update | the same `curl` line, then `bash app/unraid/app.sh install`, then Docker tab → doorbell-homekit → Edit → Apply. It makes a backup first |
| Back up | `bash app/unraid/app.sh backup` |
| Back to the version before | `bash app/unraid/app.sh rollback`, then Edit → Apply |
| Put the newest backup back | `bash app/unraid/app.sh restore` |
| Take it off the server | `bash app/unraid/app.sh remove`, and remove the accessories in the Home app |

No `/dev/dri/renderD128` although the processor has graphics? `touch /boot/config/modprobe.d/i915.conf` and restart; that empty file unblocks
Unraid's Intel driver. If the app was installed before, add `/dev/dri` as a Device under Edit.

**On br0 (a custom network)** the container has an address of its own. Choose the network under Edit, give it a fixed IP address outside your
router's DHCP range, and open `http://THAT-IP:8480`; the container's log shows it. Unraid itself usually can't reach br0 containers, so use
`https://raw.githubusercontent.com/TRENX-TB/Unifi-apple-home/main/public/icon-512.png` as the Icon URL.

### Quick Sync

If the server has `/dev/dri/renderD128`, its Intel graphics can do the converting. On Unraid that is set up by itself.

With Compose, put the number that `stat -c %g /dev/dri/renderD128` shows into `.env` as `RENDER_GID`, and use both files, now and for every
update:

```bash
docker compose -f compose.yaml -f compose.quicksync.yaml up -d --build
```

Without Compose, add `--device /dev/dri --group-add "$(stat -c %g /dev/dri/renderD128)"` to `docker run`.

### The first start

A setup page asks for the console's address and the API key, finds the doorbell and cameras, and lets you choose which ones to show. Or it
starts the demo. Everything can be changed later.

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/setup-small.webp">
    <img src="docs/setup.webp" width="100%" alt="Four steps of the setup on an iPhone: Welcome, UniFi Console, Cameras, and Theme">
  </picture><br>
  <sub>The setup page: Welcome, your UniFi console, your cameras, and the theme</sub>
</p>

### On your iPhone and iPad

Open the app in Safari and choose **Share → Add to Home Screen**. On Android it's **Install app** in the browser's menu.

## Adding it to Apple Home

1. **Show Setup Code**: in the Home app, + → Add Accessory, and scan it. "Uncertified accessory" is normal: tap Add Anyway.
2. **Debug → Run All**, then **Test Ring**. The picture should pop up on the Apple TV.
3. **Cameras → Start Adding**, for the others: one code after another. Skip those you don't want.

## Settings

All of them are optional except `WEB_PASSWORD`, which Compose insists on. They're explained in [`.env.example`](.env.example) too.

| Variable | Default | What it does |
|---|---|---|
| `WEB_PASSWORD` | none | Password for the web page. The user name doesn't matter. Empty: everybody in your network can use it |
| `WEB_PORT` | `8480` | Port of the web page |
| `WEB_HOST` | every address | Listen on this address only, for example `127.0.0.1` behind a reverse proxy |
| `ALLOWED_HOSTS` | none | Your own domain names for the page, separated by commas. IP addresses, plain names, `.local`, `.lan`, `.home`, `.internal` and `.home.arpa` always work. `*` allows any name |
| `TRUST_PROXY` | `0` | How many reverse proxies stand in front of the page |
| `UNIFI_HOST` | none | Address of the console. Can be entered on the web page instead, and what's saved there counts |
| `UNIFI_API_KEY` | none | API key. The same goes for it |
| `UNIFI_CERT_SHA256` | none | Only talk to the console with this certificate, see [Security](#security) |
| `HAP_PORT` | `47180` | HomeKit port of the doorbell. The other cameras use the ones after it |
| `TZ` | `UTC` | Time zone |
| `RENDER_GID` | none | Compose with Quick Sync only: group of `/dev/dri/renderD128` |

Set in the image, so there's normally no need to touch them: `DATA_DIR` (`/config`, where the settings are), and `PUID` and `PGID` (who the app
runs as if the container is started as root, as on Unraid).

## Security

The app is made for a home network. Without a password **anyone on that network can use it**, and the page shows your cameras and the HomeKit
setup codes.

- **Ask for a password:** set `WEB_PASSWORD`. The browser then asks for it; the user name doesn't matter.
- **From outside your home**, Apple Home already shows your cameras. For the web page, use a VPN. Don't forward the port to the internet.
- **Behind a reverse proxy** with HTTPS, set `WEB_HOST=127.0.0.1`, add the domain to `ALLOWED_HOSTS`, set `TRUST_PROXY=1`, and have the proxy
  pass on `Host` and WebSockets, set `X-Forwarded-Proto` and add `Strict-Transport-Security`. The app itself doesn't send that header, because
  over plain HTTP it means nothing.
- **Tie the API key to your console.** This shows its certificate's fingerprint, for `UNIFI_CERT_SHA256`. Compare it with the one your browser
  shows. After an update of the console it can change, and the app then says so.

  ```bash
  openssl s_client -connect 192.168.1.1:443 </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256
  ```

[SECURITY.md](SECURITY.md) has the details, and how to report a problem.

## Your data

What you set on the web page is kept in `/config`, together with the API key and the HomeKit pairings. **If that's lost, everything
has to be added to Apple Home again.** So back it up, and keep the backup to yourself:

```bash
docker compose stop
docker compose run --rm --no-deps -T --entrypoint tar doorbell-homekit -cz -C /config . > doorbell-backup.tgz && chmod 600 doorbell-backup.tgz
docker compose start
```

And back again, with the app stopped:

```bash
docker compose run --rm --no-deps -T --entrypoint tar doorbell-homekit -xz -C /config < doorbell-backup.tgz
```

**Settings → Reset** starts the setup again with everything kept, or erases everything.

The app runs as the user `1000:1000`, not as root. A volume needs nothing. **A folder of your own must belong to that user:**

```bash
sudo chown -R 1000:1000 /path/to/folder
```

## Updating

**Settings → Software Update** shows whether there's a newer version and what's new in it. The app can't update itself, on purpose: it has no rights
over Docker. [CHANGELOG.md](CHANGELOG.md) has all versions.

```bash
git pull
docker compose build --pull --no-cache
docker compose up -d
```

This also fetches the newest Node 24 and Debian fixes, so it's worth running once a month even if nothing changed here.

On Unraid: the same `curl` line as above, then `bash app/unraid/app.sh install`, then the container's **Edit → Apply**.

**Its dependencies:** Dependabot opens a pull request every week for what's outdated, and CI builds, tests and scans each one. By hand:

- **npm packages**: `npm outdated`, `npm update`, `npm audit`, `npm test`, then commit `package.json` and `package-lock.json`.
- **Base image**: the two `FROM` lines in the `Dockerfile`, always the same one.
- **ffmpeg** isn't covered by Dependabot. Take a version from [Jellyfin's releases](https://github.com/jellyfin/jellyfin-ffmpeg/releases) whose
  files end in `-trixie_amd64.deb` and `-trixie_arm64.deb`, and change `FF_VERSION` and both `FF_SHA256_…` in the `Dockerfile` (`sha256sum` on the
  downloaded files).

## If something doesn't work

**Debug → Run All** says what works, what doesn't and what to do. **Copy Report** gives you everything in one text, without keys, setup codes and
stream links. Camera names and local addresses are in it, so read it before you post it.

- **The page doesn't open.** The container's log says which address to open. On br0 that is the container's own address, not your server's.
- **Home can't find it.** The container has to be in your home network itself: host networking, or a macvlan address. Devices on another VLAN need
  mDNS passed on to them. Or try the other Announcer under Debug → Network. A firewall on the server has to let in UDP 5353 and TCP 47180 and up.
- **"This app doesn't know the address …"** Add the name you typed to `ALLOWED_HOSTS`.
- **"The settings folder can't be used by user …"** The message says which command puts it right.
- **"No Response".** On a server with several networks: Debug → Network, choose the one your Apple TV is on. For another camera, Debug → Other
  Cameras says why.
- **The picture stutters.** Debug → Video → the row "To …" while it plays. *Off the Beat* below 10 ms means it leaves the server evenly. *Lost on
  the Way* above 0 % means the network drops data between server and Apple TV: use a cable or move the access point.
- **The Apple TV stays black.** Debug → If the Picture Is Wrong → Converted.
- **UniFi on another VLAN.** The server has to reach the console on ports 443, 7447 and 7441.
- **High load.** Converting H.265 without Quick Sync is hard work. Turn Enhanced Encoding off for that camera in Protect, and nothing has to be
  converted.
- **Something else?** [Open an issue](https://github.com/TRENX-TB/Unifi-apple-home/issues) with your version, what you did and what happened.

## API

Scripts can use what the page uses. Send the password as HTTP Basic (`curl -u me:PASSWORD`; the name doesn't matter). The first one needs
none.

| Method | Path | |
|---|---|---|
| GET | `/healthz` | `{"ok": true}` and the version, while the app is up |
| GET | `/api/state` | everything the page shows: console, doorbell, cameras with their ids, live views |
| GET | `/api/events` | the last rings and views |
| GET | `/api/snapshot.jpg` | a picture from the doorbell, not older than 10 seconds; `?cam=ID` from another camera, `?fresh` a new one |
| POST | `/api/test/ring` | what **Test Ring** does |
| GET | `/api/report` | what **Copy Report** copies |

## How it is put together

```
server/                 Node: UniFi Protect, the video streams, HomeKit, and the web page's API
web-src/                the page's source and its build script; public/index.html is built from it
test/                   npm test
docker/                 what the container runs first
unraid/                 the script for Unraid
templates/, ca_profile.xml   for Unraid's Apps
Dockerfile, compose.yaml, compose.quicksync.yaml, .env.example
```

`npm ci && DATA_DIR=./data npm start` starts it on `http://localhost:8480`, and `npm test` runs the tests.

## Sources and dependencies

**Libraries the app uses** (exact versions are in `package-lock.json`)

| | For | Licence |
|---|---|---|
| [HAP-NodeJS](https://github.com/homebridge/HAP-NodeJS) | HomeKit | Apache-2.0 |
| [ws](https://github.com/websockets/ws) | live updates and the live picture on the page | MIT |
| [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | the setup code to scan | MIT |

**In the image:** [Node.js](https://github.com/nodejs/docker-node) on [Debian](https://www.debian.org), and
[Jellyfin's ffmpeg](https://github.com/jellyfin/jellyfin-ffmpeg) (GPL-3.0), which is included unchanged: its source is on that page, under the version
named in the `Dockerfile`. The finished image is `ghcr.io/trenx-tb/doorbell-homekit` (x86-64).

**Projects it builds on**

- [liquid_prism](https://github.com/rehmatsg/liquid_prism), [liquid_glass_widgets](https://github.com/sdegenaar/liquid_glass_widgets)
  and [liquidum](https://github.com/mohamedalsamrai/liquidum): the glass effect

## Contributing

Bug reports and small, focused pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) says how, and how to run it without a console.
[CHANGELOG.md](CHANGELOG.md) has all the changes.

## Licence

[MIT](LICENSE). The glass effect builds on three open-source projects, credited in [THIRD_PARTY.md](THIRD_PARTY.md): keep that file
with the app.

# Doorbell HomeKit

Shows a UniFi Protect doorbell and your other UniFi cameras on Apple TV, iPhone, iPad and Apple Watch through Apple Home. When somebody rings,
the doorbell's picture pops up, live and with sound. It talks to your UniFi console directly, through UniFi's official local API: no cloud, no
Home Assistant, no Homebridge.

<p>
  <img src="docs/doorbell.webp" width="24%" alt="The doorbell's live picture on a phone">
  <img src="docs/cameras.webp" width="24%" alt="All other cameras">
  <img src="docs/debug.webp" width="24%" alt="The Debug tab with its checks">
  <img src="docs/setup.webp" width="24%" alt="The setup page on the first start">
</p>
<p>
  <img src="docs/ipad.webp" width="36%" alt="On an iPad">
  <img src="docs/desktop.webp" width="60%" alt="On a computer, in the Colourful theme">
</p>

- **A real HomeKit doorbell**: ring notifications, live picture, two-way sound, and pictures in the doorbell's own shape
- **All your other cameras** as ordinary cameras, each one paired directly, so they start quickly
- **Smooth and in full quality**: the camera's H.264 is handed on as it is. Only views from away, an Apple Watch and H.265 cameras need
  converting, with Intel Quick Sync if there is one
- **A setup page** on the first start: the console's address and a key, and your doorbell and cameras are found
- **A web page** with the live picture, your cameras, and a Debug tab that says what's wrong and what to do
- **A small, locked-down container**: no root, no capabilities, three npm packages

Not included: HomeKit Secure Video. Protect already records.

> Not made or approved by Apple or Ubiquiti. HomeKit, Apple Home and Apple TV are trademarks of Apple Inc.; UniFi is a trademark of Ubiquiti Inc.

## What you need

- **A Linux server** with Docker and Compose v2, in the same network as your Apple devices. Docker Desktop on a Mac or PC doesn't work: Apple Home
  finds the app by mDNS, which doesn't leave Docker Desktop's virtual machine. x86-64 is tested; arm64 is built the same way but untested.
- **A UniFi console** with UniFi Protect 7 or later, and a doorbell on it
- **An API key**: open the console in a browser as an administrator → UniFi Protect → Integrations → Create API Key
  (on some versions: Settings → Control Plane → Integrations)
- **An Apple TV or HomePod** as home hub, for notifications and views from away

## Quick start with Docker Compose

```bash
git clone https://github.com/TRENX-TB/Unifi-apple-home.git
cd Unifi-apple-home
cp .env.example .env          # then open .env and set at least WEB_PASSWORD
docker compose up -d --build
```

Open `http://<server>:8480`, type any user name and your password. Then:

1. **The setup page** asks for the console's address and the API key, finds the doorbell and cameras, and lets you choose which ones to show.
   Just looking? Turn on Demo Mode there: a pretend doorbell, no console needed.
2. **Show Setup Code**: in the Home app, + → Add Accessory, and scan it. "Uncertified accessory" is normal: tap Add Anyway.
3. **Debug → Run All**, then **Test Ring**. The picture should pop up on the Apple TV.
4. **Cameras → Start Adding**, for the others: one code after another. Skip those you don't want.

**With Intel Quick Sync**, if the server has `/dev/dri/renderD128`: put the number that `stat -c %g /dev/dri/renderD128` shows into `.env` as
`RENDER_GID`, and use both files, now and for every update:

```bash
docker compose -f compose.yaml -f compose.quicksync.yaml up -d --build
```

## With Docker alone

```bash
docker build -t doorbell-homekit .
docker run -d --name doorbell-homekit --network host --restart unless-stopped --init \
  --env-file .env -v doorbell-homekit:/config \
  --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  doorbell-homekit
```

For Quick Sync, add `--device /dev/dri --group-add "$(stat -c %g /dev/dri/renderD128)"`.

The app runs as user 1000. If you mount a folder instead of a volume, that user needs it: `sudo chown -R 1000:1000 <folder>`.

## On Unraid

In the Unraid terminal:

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

## Settings

All of them are optional except `WEB_PASSWORD`, which Compose insists on. They're explained in [`.env.example`](.env.example) too.

| Variable | Default | What for |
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

Everything else is on the web page and is kept in `/config`, together with the API key and the HomeKit pairings. **If that's lost, everything has
to be added to Apple Home again.** So back it up, and keep the backup to yourself:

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

## Security

- **Keep it in your home network.** Don't forward its port. For views from outside, Apple Home already does the job; for the web page, use a VPN.
- **HTTPS**: put a reverse proxy in front, set `WEB_HOST=127.0.0.1`, add the domain to `ALLOWED_HOSTS`, set `TRUST_PROXY=1`, and have the proxy pass on `Host` and
  WebSockets, set `X-Forwarded-Proto` and add `Strict-Transport-Security`. The app itself doesn't send that header, because over plain HTTP it
  means nothing.
- **Tie the API key to your console.** This shows its certificate's fingerprint, for `UNIFI_CERT_SHA256`. Compare it with the one your browser
  shows. After an update of the console it can change, and the app then says so.

  ```bash
  openssl s_client -connect 192.168.1.1:443 </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256
  ```

What's protected how, what isn't, and where to report a hole: [SECURITY.md](SECURITY.md).

## Updating

**Settings → Software Update** shows whether there's a newer version and what's new in it. The app can't update itself, on purpose: it has no rights
over Docker. [CHANGELOG.md](CHANGELOG.md) has all versions.

```bash
git pull
docker compose build --pull --no-cache
docker compose up -d
```

This also fetches the newest Node 24 and Debian fixes, so it's worth running once a month even if nothing changed here.

For maintainers: Dependabot opens a pull request every week for what's outdated, and CI builds and scans each one.

- **npm packages**: `npm outdated`, `npm update`, `npm audit`, `npm test`, then commit `package.json` and `package-lock.json`.
- **Base image**: the two `FROM` lines in the `Dockerfile`, always the same one.
- **ffmpeg** isn't covered by Dependabot. Take a version from [Jellyfin's releases](https://github.com/jellyfin/jellyfin-ffmpeg/releases) whose
  files end in `-trixie_amd64.deb` and `-trixie_arm64.deb`, and change `FF_VERSION` and both `FF_SHA256_…` in the `Dockerfile` (`sha256sum` on the
  downloaded files).

## If something's wrong

**Debug → Run All** says what works, what doesn't and what to do. **Copy Report** gives you everything in one text, without keys, setup codes and
stream links. Camera names and local addresses are in it, so read it before you post it.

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

## Contributing and licence

See [CONTRIBUTING.md](CONTRIBUTING.md). The code is under the [MIT License](LICENSE); what others contributed to it is in
[THIRD_PARTY.md](THIRD_PARTY.md). The image downloads Jellyfin's ffmpeg (GPL-3.0) while it's built. This project doesn't offer finished images; if
you do, look at the licences of ffmpeg and its codecs first.

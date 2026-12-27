# Changelog

## 2.4.0

- **Colourful follows your accent colour.** The page takes a soft shade of it, in any of the ten colours, instead of always blue. Buttons and icons are
  toned down to match.
- On a fault, or without the server, the Colourful page turns grey instead of red, and fades there and back.
- Colourful Style, Light or Dark, has a row of its own in the settings, and is in the setup too.
- Fixed: Reset Appearance left Colourful on.

## 2.3.4

- Removed the theme button at the top of the page. The theme is under Settings → Appearance, and in the setup.
- Removed haptics, and their switch in the settings.

## 2.3.3

- Ready for Unraid's Apps: a template, and a finished image at `ghcr.io/trenx-tb/doorbell-homekit`. The app itself is the same as 2.3.2.

## 2.3.2

- Tidied what GitHub's code scanning pointed out: how the password is compared, how saved settings are read, and which messages the page listens to.

## 2.3.1

- Software Update and the GitHub link lead to the project's own repository, Unifi-apple-home.

## 2.3.0

- **A setup page on the first start.** Enter the console's address and an API key, and your doorbell and cameras are found. If the app is connected
  already, you never see it.
- **Demo Mode** (in the setup, or Settings): a pretend doorbell and cameras on the page. Your real doorbell goes on ringing meanwhile.
- **Software Update** (Settings → About): shows whether there is a newer version and what is new. Your server looks once a day; you can turn that off.
- **Reset** (Settings): start the setup again with everything kept, or erase everything, including the API key and the pairings.
- **Connecting isn't Offline any more.** A short hiccup of the console shows Connecting…, and only after 45 seconds a fault. The Colourful theme no
  longer flashes red each time.
- Fixed: cameras looked fine while the console couldn't be reached. They now say so, and are looked up again the moment it is back.
- Fixed: a late answer from the console before could bring back its cameras after another address was entered.
- `TRUST_PROXY` for the limits behind a reverse proxy, and `ALLOWED_HOSTS=*`. The log shows the address to open.

## 2.2.0

- **Safer:** the saved API key is never sent to a new address, websites can't reach the app by pointing their own name at it, a Content Security
  Policy, limits on requests, an optional password (`WEB_PASSWORD`), and an optional check of the console's certificate (`UNIFI_CERT_SHA256`).
- The container no longer runs as root. Settings and pairings can't be read by other users.
- **Opened by a domain name?** Add it to `ALLOWED_HOSTS`.
- Docker Compose, automatic tests, and the first version made for publishing.

## 2.1.0

- **Your other UniFi cameras** in Apple Home, as ordinary cameras, with a Cameras tab on the page.
- Smooth in 4K, and views from away start at once.

## 2.0.0

- The doorbell's picture in its own shape and in full quality on Apple TV. A Debug tab with checks and a test ring.

## 1.0.0

- The first version: a UniFi doorbell as a HomeKit doorbell, with live picture and two-way sound.

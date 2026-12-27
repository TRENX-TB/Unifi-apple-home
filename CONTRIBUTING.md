# Contributing

Bug reports and small, focused pull requests are welcome. For something bigger, open an issue first, so that no work is wasted.
Security holes go to the maintainer privately, see [SECURITY.md](SECURITY.md).

## Set up

You need Node 24, Python 3 and OpenSSL, and ffmpeg with `libfdk_aac` if you want sound in Apple Home (the Docker image brings its own).

```bash
npm ci
npm run check                                   # every file can be read by Node
npm test                                        # starts the real app against a stand-in console
DATA_DIR=./data node server/index.js            # http://localhost:8480, starts with the setup page. No console? Turn Demo Mode on there
python3 web-src/build.py                        # after a change in web-src/, and commit public/index.html with it
python3 web-src/build.py --demo preview.html    # the page on made-up data, without a server
```

CI runs the same, builds the image, starts it without root and scans it with Trivy.

## What is where

| | |
|---|---|
| `server/camera.js` | one camera: stream, still picture, live views and its accessory. The doorbell is one too |
| `server/hub.js` | a camera's stream: always open for the doorbell, on demand for the others; and conversion for those who need it |
| `server/flow.js` | puts packets together to pictures and decides when each is due |
| `server/srtp.js`, `server/stream.js` | the encrypted way to Apple devices, and HomeKit's live views |
| `server/rtsp.js` | hands packets from ffmpeg to the app and back, on 127.0.0.1 only |
| `server/protect.js`, `homekit.js`, `bridge.js` | UniFi, the accessories, and what's in the middle |
| `server/guard.js`, `web.js` | who may use the web page; the page's API |
| `server/setup.js`, `updates.js`, `reach.js` | the setup page and resetting; the update checker; connecting, online or offline |
| `server/checks.js` | the checks on the Debug tab |
| `web-src/` | the page: the UI kit's `template.html` as it came, plus `src/`: `body.html`, `app.css` and `app.js`; `wizard.js` (runs a setup), `setup-steps.js` (what this app asks) and `setup.css`; `settings-extras.js` (updates, demo, reset); `demo.js` (Demo Mode); `preview.js` (a pretend server, for the preview file only) |
| `public/` | what's served. `index.html` is built, so don't edit it |

## Rules that aren't obvious

- `web-src/template.html` stays untouched. This app only has what the kit doesn't.
- Never log or show the API key, a setup code or a stream link (`addSecret` in `log.js`).
- Everything from the console, a camera or a visitor goes through `esc()` before it's put on the page.
- One shape in the list of video sizes, and no more than fifteen of them: Apple devices read no further.
- One accessory per camera, never behind a bridge. A bridge sends every camera through the home hub.
- ffmpeg must never see a first picture at time 0, and needs `-copyts`, or it skips the first five seconds (`feed` in `flow.js`).
- HomeKit stays on IPv4, and video in the classic (pre-iOS 27) form, so older Apple devices work too.
- New packages only if there's really no other way. There are three.

For a release, raise `version` in `package.json` and `package-lock.json` and add a `## 1.2.3` entry to `CHANGELOG.md`: that's what the update checker reads, and once it's on `main`, the image is published by itself.

By contributing you agree that your work is published under the [MIT License](LICENSE).

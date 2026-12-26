# Security

## Report a hole

Please don't open a public issue. Use **Security → Report a vulnerability** on this repository's GitHub page; only the maintainer sees it.
Say which version you use and how it can be repeated. You'll normally hear back within a week.

Only the newest version gets fixes.

## What the app protects, and how

| | |
|---|---|
| UniFi API key, HomeKit codes and pairings | in `/config`, readable only by the app's user (0600). Never in the log or the report, and the key is never sent to the web page |
| The API key and the console | a saved key only goes to the address it was saved for. `UNIFI_CERT_SHA256` ties it to one certificate |
| The web page | optional password (`WEB_PASSWORD`), at most ten wrong ones in 15 minutes per address |
| Other websites | unknown host names (DNS rebinding), foreign origins and cross-site requests are refused. There are no CORS headers |
| What the page runs | a Content Security Policy that allows this page's own scripts by their hashes and nothing else |
| Too many requests | limits per address (`TRUST_PROXY` for the one behind a proxy), and on open pages and live pictures |
| The setup page | nothing is kept until every answer has been checked, and it only works until the app is set up, or after **Start Setup Again** |
| Erasing | **Settings → Reset → Erase Everything** overwrites the API key, codes and pairings before deleting them. On an SSD or a copy-on-write disk older copies can survive underneath, and your own backups aren't touched: make a new API key if it matters |
| The check for updates | your server reads two public files of this repository, at one fixed address, once a day (**Settings → Software Update** turns it off). Nothing about your home is sent, the answer is only shown as text, and nothing is ever installed |
| The container | runs as an ordinary user without any Linux capabilities; with Compose the file system is read-only too |

## What it can't do

- **The web page speaks plain HTTP.** In your own network that means somebody listening there could read along, the password included. If you
  don't trust the network, put a reverse proxy with HTTPS in front (README.md, "Security"). Never forward the port to the internet.
- **Consoles sign their own certificate.** Without `UNIFI_CERT_SHA256`, the app accepts any certificate, like every UniFi client in a local
  network. With it, API calls and ring events are safe from impostors. The pictures come over RTSP, which the setting doesn't cover.
- **Host networking.** HomeKit needs it, so the container isn't separated from your network.
- **It talks to the address you give it.** That's its job, so whoever may use the page can point it at another machine in your network.

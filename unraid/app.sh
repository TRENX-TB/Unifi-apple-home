#!/bin/bash
# Doorbell HomeKit on Unraid. Run it from the app's folder:
#   bash unraid/app.sh install     build the image and start the container (or prepare an update)
#   bash unraid/app.sh backup      keep a copy of the settings and the HomeKit pairing
#   bash unraid/app.sh restore     put the newest copy back (or: restore <file>)
#   bash unraid/app.sh rollback    go back to the version before the last update
#   bash unraid/app.sh remove      take the app off the server again; settings and copies stay
# It only ever touches its own container, image, template and folder.
set -euo pipefail

NAME=doorbell-homekit
ROOT=${ROOT:-/mnt/user/appdata/$NAME}
WEB_PORT=${WEB_PORT:-8480}
HAP_PORT=${HAP_PORT:-47180}
WEB_PASSWORD=${WEB_PASSWORD:-}                          # optional, for a new install: WEB_PASSWORD='…' bash unraid/app.sh install
TEMPLATES=${TEMPLATES:-/boot/config/plugins/dockerMan/templates-user}
HERE=$(cd "$(dirname "$0")/.." && pwd)
VER=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$HERE/package.json")

say() { echo "▸ $*"; }
die() { echo "✗ $*" >&2; exit 1; }
have() { docker container inspect "$NAME" >/dev/null 2>&1; }
image() { docker image inspect "$1" >/dev/null 2>&1; }

backup() {
  [ -d "$ROOT/config" ] || { say "No settings yet, so nothing to back up."; return 0; }
  mkdir -p "$ROOT/backups"
  local f; f="$ROOT/backups/config-$(date +%Y%m%d-%H%M%S).tgz"
  ( umask 077; tar -czf "$f" -C "$ROOT" config )          # it holds the API key, so only root can read it
  say "Settings and HomeKit pairing saved: $f"
}

restore() {
  local f=${1:-} c; [ -n "$f" ] || for c in "$ROOT"/backups/config-*.tgz; do f=$c; done          # the date is in the name, so the last one is the newest
  [ -n "$f" ] && [ -f "$f" ] || die "No copy found in $ROOT/backups"
  tar -tzf "$f" >/dev/null || die "That file is damaged: $f"
  have && docker stop -t 10 "$NAME" >/dev/null
  [ -d "$ROOT/config" ] && mv "$ROOT/config" "$ROOT/config.before-restore-$(date +%Y%m%d-%H%M%S)"
  tar -xzf "$f" -C "$ROOT"
  have && docker start "$NAME" >/dev/null
  say "Restored from $f"
}

lan_ip() {
  local a; a=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1 || true)
  echo "${a:-$(hostname -I 2>/dev/null | cut -d' ' -f1)}"
}

xml() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g; s/"/\&quot;/g'; }

template() {
  [ -d "$TEMPLATES" ] || return 0
  local dri=""; [ -e /dev/dri ] && dri='  <Config Name="Intel Graphics" Target="/dev/dri" Default="/dev/dri" Mode="" Description="For Quick Sync" Type="Device" Display="always" Required="false" Mask="false">/dev/dri</Config>'
  cat > "$TEMPLATES/my-$NAME.xml" <<X
<?xml version="1.0"?>
<Container version="2">
  <Name>$NAME</Name>
  <Repository>$NAME:latest</Repository>
  <Network>host</Network>
  <Privileged>false</Privileged>
  <Shell>bash</Shell>
  <Overview>Shows your UniFi Protect doorbell and your other UniFi cameras on Apple TV, iPhone and iPad through Apple Home, with a web page for the pictures and for finding faults.</Overview>
  <Category>HomeAutomation:</Category>
  <WebUI>http://[IP]:[PORT:$WEB_PORT]/</WebUI>
  <Icon>http://$(lan_ip):$WEB_PORT/icon-192.png</Icon>
  <ExtraParams>--restart unless-stopped --stop-timeout 10 --cpu-shares=2048</ExtraParams>
  <Config Name="Settings" Target="/config" Default="$ROOT/config" Mode="rw" Description="Settings and the HomeKit pairing" Type="Path" Display="always" Required="true" Mask="false">$ROOT/config</Config>
  <Config Name="Web Page Port" Target="WEB_PORT" Default="8480" Mode="" Description="" Type="Variable" Display="always" Required="true" Mask="false">$WEB_PORT</Config>
  <Config Name="HomeKit Port" Target="HAP_PORT" Default="47180" Mode="" Description="" Type="Variable" Display="always" Required="true" Mask="false">$HAP_PORT</Config>
  <Config Name="Web Page Password" Target="WEB_PASSWORD" Default="" Mode="" Description="Empty: everybody in your network can open the page" Type="Variable" Display="always" Required="false" Mask="true">$(xml "$WEB_PASSWORD")</Config>
$dri
</Container>
X
  say "Template written, so Edit works in the Docker tab"
}

timezone() {
  local z; z=$(sed -n 's/^timeZone="\(.*\)"/\1/p' /var/local/emhttp/var.ini 2>/dev/null || true)
  [ -n "$z" ] || z=$(cat /etc/timezone 2>/dev/null || true)
  [ -n "$z" ] || z=$(readlink /etc/localtime 2>/dev/null | sed -n 's#.*/zoneinfo/##p' || true)
  echo "${z:-UTC}"
}

free_port() { ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

run() {
  local dri=(); [ -e /dev/dri ] && dri=(--device /dev/dri)
  mkdir -p "$ROOT/config"
  docker run -d --name "$NAME" --net host --restart unless-stopped --stop-timeout 10 --cpu-shares=2048 \
    -e TZ="$(timezone)" -e WEB_PORT="$WEB_PORT" -e HAP_PORT="$HAP_PORT" -e WEB_PASSWORD="$WEB_PASSWORD" \
    -l net.unraid.docker.managed=dockerman -l net.unraid.docker.webui="http://[IP]:[PORT:$WEB_PORT]/" -l net.unraid.docker.icon="http://$(lan_ip):$WEB_PORT/icon-192.png" \
    -v "$ROOT/config":/config "${dri[@]}" "$NAME:latest" >/dev/null
}

install() {
  command -v docker >/dev/null || die "Docker isn't running. Turn it on under Settings → Docker"
  if ! have; then
    free_port "$WEB_PORT" || die "Port $WEB_PORT is in use. Choose another: WEB_PORT=8490 bash unraid/app.sh install"
    free_port "$HAP_PORT" || die "Port $HAP_PORT is in use. Choose another: HAP_PORT=47190 bash unraid/app.sh install"
  fi
  backup
  say "Building version $VER (the first time takes a few minutes)"
  # 99:100 is Unraid's own "nobody:users". RUN_AS=root is for starting only, see docker/entrypoint.sh: the app itself runs as nobody
  docker build --build-arg RUN_AS=root --build-arg PUID=99 --build-arg PGID=100 -t "$NAME:$VER" "$HERE"
  if image "$NAME:latest" && [ "$(docker image inspect -f '{{.Id}}' "$NAME:latest")" != "$(docker image inspect -f '{{.Id}}' "$NAME:$VER")" ]; then docker tag "$NAME:latest" "$NAME:previous"; fi
  docker tag "$NAME:$VER" "$NAME:latest"
  if have; then
    say "Version $VER is built. Your container keeps its own settings, so finish in Unraid:"
    echo "    Docker tab → $NAME → Edit → Apply"
    return
  fi
  template; run
  for _ in $(seq 30); do curl -fs -m 3 "http://127.0.0.1:$WEB_PORT/healthz" >/dev/null 2>&1 && break; sleep 1; done
  curl -fs -m 3 "http://127.0.0.1:$WEB_PORT/healthz" >/dev/null 2>&1 || { docker logs --tail 30 "$NAME"; die "It didn't start. The lines above say why"; }
  if [ -e /dev/dri ]; then say "Quick Sync: /dev/dri was passed on"; else say "Quick Sync: no /dev/dri on this server, so the processor does the converting. See README.md"; fi
  [ -n "$WEB_PASSWORD" ] || say "The web page has no password. To set one: Docker tab → $NAME → Edit → Web Page Password"
  say "Running. Open http://$(lan_ip):$WEB_PORT"
}

rollback() {
  image "$NAME:previous" || die "There is no earlier version. To take the app off: bash unraid/app.sh remove"
  docker tag "$NAME:previous" "$NAME:latest"
  say "The earlier version is back in place. Finish in Unraid: Docker tab → $NAME → Edit → Apply"
  say "If its settings need to go back too: bash unraid/app.sh restore"
}

remove() {
  have && docker rm -f "$NAME" >/dev/null && say "Container removed"
  local t; for t in $(docker images "$NAME" --format '{{.Repository}}:{{.Tag}}'); do docker rmi "$t" >/dev/null && say "Image $t removed"; done
  rm -f "$TEMPLATES/my-$NAME.xml"
  say "Done. Settings and copies are still in $ROOT. Remove the doorbell and cameras in the Home app as well"
}

case "${1:-}" in
  install|backup|rollback|remove) "$1" ;;
  restore) restore "${2:-}" ;;
  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

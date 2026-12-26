# Doorbell HomeKit: a UniFi Protect doorbell and your other UniFi cameras in Apple Home.
#   docker build -t doorbell-homekit .

# ---- the app's packages, exactly as in package-lock.json
FROM node:24-trixie-slim AS packages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# ---- what runs
FROM node:24-trixie-slim
LABEL org.opencontainers.image.title="Doorbell HomeKit" \
      org.opencontainers.image.description="Shows a UniFi Protect doorbell and your other UniFi cameras in Apple Home" \
      org.opencontainers.image.source="https://github.com/TRENX-TB/Unifi-apple-home" \
      org.opencontainers.image.licenses="MIT"

# Jellyfin's ffmpeg: it has Intel Quick Sync with its driver inside, and the low-delay sound format (AAC-ELD) Apple Home needs.
# One fixed version, checked against its checksum. How to change it is in README.md under "Updating".
ARG FF_VERSION=7.1.4-3
ARG FF_DIST=trixie
ARG FF_SHA256_AMD64=8e30f9f7f3958c524bec8334540e4241145ad4300b328a08a55783c619187225
ARG FF_SHA256_ARM64=a8fa3ec7cf8fbaf06bb4fdb768d4dd7798277fe4c4b66884c777dc7d575877fb
RUN set -eu; arch="$(dpkg --print-architecture)"; \
    case "$arch" in amd64) sum="$FF_SHA256_AMD64" ;; arm64) sum="$FF_SHA256_ARM64" ;; *) echo "No ffmpeg for $arch" >&2; exit 1 ;; esac; \
    node -e "fetch(process.argv[1]).then(async r=>{if(!r.ok)throw Error('download failed: '+r.status);require('fs').writeFileSync('/tmp/ffmpeg.deb',Buffer.from(await r.arrayBuffer()))})" \
      "https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v${FF_VERSION}/jellyfin-ffmpeg7_${FF_VERSION}-${FF_DIST}_${arch}.deb"; \
    echo "$sum  /tmp/ffmpeg.deb" | sha256sum -c -; \
    export DEBIAN_FRONTEND=noninteractive; apt-get update; apt-get upgrade -y; apt-get install -y --no-install-recommends /tmp/ffmpeg.deb tzdata; \
    rm -rf /tmp/ffmpeg.deb /var/lib/apt/lists/*; \
    rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*; \
    mkdir -p /config; chown node:node /config

WORKDIR /app
COPY --from=packages /app/node_modules ./node_modules
COPY package.json LICENSE THIRD_PARTY.md ./
COPY docker/entrypoint.sh /usr/local/bin/entrypoint
RUN chmod 755 /usr/local/bin/entrypoint
COPY public ./public
COPY server ./server

ENV NODE_ENV=production HOME=/tmp DATA_DIR=/config WEB_PORT=8480 HAP_PORT=47180
VOLUME /config
EXPOSE 8480/tcp 47180/tcp
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s CMD ["node", "-e", "fetch('http://'+(process.env.WEB_HOST||'127.0.0.1')+':'+(process.env.WEB_PORT||8480)+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["entrypoint"]
CMD ["node", "server/index.js"]

# The app never runs as root. unraid/app.sh sets RUN_AS=root for the moment of starting only: docker/entrypoint.sh then hands the
# settings to PUID:PGID, gives that user the graphics chip and drops every privilege before the app starts.
ARG PUID=1000
ARG PGID=1000
ENV PUID=${PUID} PGID=${PGID}
ARG RUN_AS=node
USER ${RUN_AS}

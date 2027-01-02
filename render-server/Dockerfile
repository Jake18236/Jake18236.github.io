FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY source.part* source.sha256 /tmp/
COPY prepare.cjs /tmp/render-prepare.cjs
COPY type-cycle.cjs /tmp/type-cycle.cjs
COPY type-cycle-test.cjs /tmp/type-cycle-test.cjs
COPY server-hacks.cjs server-sandbox.cjs lobby-auth.cjs /tmp/hack-update/
COPY champions-sharedpower ./src/champions-sharedpower
COPY champions-sharedpower.cjs natdex-champions-formats.cjs lobby-history.cjs lobby-store.cjs render-start.cjs replays.cjs server-config.cjs /tmp/lobby-update/
RUN cat /tmp/source.part* > /tmp/source.tar.gz && sha256sum -c /tmp/source.sha256 && tar --exclude='._*' --exclude='*/._*' -xzf /tmp/source.tar.gz -C /app && rm /tmp/source.* && npm ci --omit=dev && cp /tmp/lobby-update/lobby-history.cjs /tmp/lobby-update/lobby-store.cjs /tmp/lobby-update/replays.cjs /tmp/lobby-update/server-config.cjs src/ && cp /tmp/lobby-update/champions-sharedpower.cjs /tmp/lobby-update/natdex-champions-formats.cjs src/ && cp /tmp/lobby-update/render-start.cjs tools/ && cp /tmp/type-cycle.cjs src/type-cycle.cjs && cp /tmp/render-prepare.cjs tools/render-prepare.cjs && cp /tmp/hack-update/server-hacks.cjs /tmp/hack-update/server-sandbox.cjs src/ && node tools/render-prepare.cjs && node vendor/server/build && node tools/render-prepare.cjs --levels && node /tmp/type-cycle-test.cjs
RUN cp /tmp/hack-update/lobby-auth.cjs src/ && chmod 755 /app && mkdir -p public/generated vendor/server/logs Data .cache/web-assets && chown -R node:node vendor/server/config vendor/server/logs Data .cache public
ENV NODE_OPTIONS=--max-old-space-size=256 CUSTOM_SERVER_LIGHTWEIGHT=1 HOST=0.0.0.0 PORT=10000 NODE_ENV=production CUSTOM_SERVER_CLIENT_URL=https://jake18236.github.io/ CUSTOM_SERVER_DATA_DIR=/app/Data
EXPOSE 10000
USER node
CMD ["node", "tools/render-start.cjs"]

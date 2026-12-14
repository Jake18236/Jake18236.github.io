# Render deployment

The free Docker service uses the existing GitHub Pages client. Teams stay in the browser at that same website origin. Custom rules are bundled with the simulator snapshot; no Mac or tunnel is needed.

Deploy the repository's `render.yaml` Blueprint, keeping the **Free** plan. Once Render assigns its `https://….onrender.com` address, use it as the website's `customDefaultBattleOrigin`. The client shows a startup status, wakes `/health`, and reconnects automatically. It does not send background keepalive requests while connected.

Replay logs are stored in free Upstash Redis when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set as private Render environment variables. The website shares short replay ID links; saved logs survive Render sleeps and restarts. Existing self-contained links and the GitHub replay archive continue to work. The viewer wakes Render and retries automatically when necessary. Battles in progress cannot survive a service restart.

Cloud lobby history is optional and disabled by default. Set `CUSTOM_SERVER_PERSIST_CHAT=1` to retain the last 500 public lobby messages too. Private messages and battle requests are excluded.

Automatic backend redeploys are disabled so unrelated website changes do not interrupt battles. Use a manual deploy after updating `render-server/source.tar.gz`.

The source snapshot excludes local teams, chat logs, runtime state, tunnel credentials and private configuration. `tools/package-render.cjs` generates it from the tested bundled simulator and custom mechanics.

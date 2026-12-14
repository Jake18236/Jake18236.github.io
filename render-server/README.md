# Render deployment

The free Docker service uses the existing GitHub Pages client. Teams stay in the browser at that same website origin. Custom rules are bundled with the simulator snapshot; no Mac or tunnel is needed.

Deploy the repository's `render.yaml` Blueprint, keeping the **Free** plan. Once Render assigns its `https://….onrender.com` address, use it as the website's `customDefaultBattleOrigin`. The client shows a startup status, wakes `/health`, and reconnects automatically. It does not send background keepalive requests while connected.

Lobby history is persisted to a free Upstash Redis database when UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set as private Render environment variables. The last 500 public lobby messages are restored before the battle server starts; /clear also clears durable history. Writes happen asynchronously, retry failures and cannot resurrect messages from before a clear. Only public lobby lines are stored; private messages and battle requests are excluded.

Free Render instances have temporary files: server-side replay files reset when the instance sleeps or restarts. Self-contained replay links and the existing GitHub replay archive remain accessible. Battles in progress cannot survive a service restart.

Automatic backend redeploys are disabled so unrelated website changes do not interrupt battles. Use a manual deploy after updating `render-server/source.tar.gz`.

The source snapshot excludes local teams, chat logs, runtime state, tunnel credentials and private configuration. `tools/package-render.cjs` generates it from the tested bundled simulator and custom mechanics.

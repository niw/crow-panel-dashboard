# Your own server

The server runs on Node.js 24.20 or later on any computer that the devices can reach, such as a small server in the LAN,
with everything in one SQLite file and a directory of firmware images.

## Run it

```sh
cd web
npm install
npm run build      # Into dist/node
npm start          # Serves dist/node on port 8080 on the LAN
```

`npm start` runs `node dist/node/server/main.js`, which keeps its data next to it in `web/data/`. These variables
change where it listens and what it keeps ([The web app](web-app.md#data-and-settings)):

```sh
PORT=8080 HOST=0.0.0.0 \
DATABASE_PATH=/var/lib/crow-panel/crow-panel-dashboard.sqlite \
FIRMWARE_DIRECTORY=/var/lib/crow-panel/firmware \
npm start
```

The server applies the migrations in `web/migrations/` as it starts. Run it with a service manager such as systemd or
launchd to keep it running.

## Publish firmware to it

Build the firmware on a computer with ESP-IDF, and publish it to the server by its URL:

```sh
cd web
npm run release:firmware -- --server http://192.168.1.10:8080
```

## HTTPS

The browser talks to devices over USB and Bluetooth only on HTTPS or localhost, so **Add device**, **Install**, and
**Ad hoc update** are not available on `http://192.168.1.10:8080`. To use them from another computer, either:

- Put the server behind a reverse proxy with a certificate that the browser trusts, such as Caddy or nginx. The proxy
  passes WebSockets, which the agent uses, through to the server.
- Open the web app at `http://localhost:8080` on the server's own computer.
- In Chrome, add the server's URL to `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, for a server in a LAN
  that you trust.

Devices can still reach the server over HTTP in the LAN, such as at `http://192.168.1.10:8080`, which is the server URL
to give them when they are added. The firmware also takes HTTPS, with the common certificate authorities.

## The agent

The server serves the agent's Linux image from `agent/linux/build/linux.erofs`, or from the file that
`AGENT_LINUX_IMAGE` names. Build it once, on the server or on another computer and copy it there ([Agent](agent.md)).

## Access control

There are no user accounts. Anyone who can open the web app can change every device and publish or delete firmware.
Keep the server in a LAN that you trust, or put it behind an access control, such as the reverse proxy's
authentication.

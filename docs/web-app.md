# The web app

`web/` has the web app and its server. The server runs on Node.js with everything in one SQLite file, or on Cloudflare
Workers ([Cloudflare](cloudflare.md)). The web app needs Node.js 24.20 or later. The Cloudflare CLI used for
Workers and type checks requires Node.js 24.22 or later on the 24.x line or 26.12 or later on the 26.x line.

```sh
cd web
npm install
npm run dev        # Serves on port 5183 on the LAN, and takes changes to the web app and the server as they come
npm run build      # Into dist/node
npm start          # Serves what npm run build made on port 8080 on the LAN
npm test           # The API's tests run on both Node.js and Cloudflare
npm run check      # Biome
npm run typecheck
npm run release:firmware   # Publishes firmware/build as a release (see Firmware)
```

## Pages

- **Devices**: Add a device over USB or Bluetooth ([Devices](devices.md)), or pair one by its code. Choose each device's
  orientation, layout, time zone, and the widget and settings of each slot, with a preview.
- **Widgets**: Create a widget from a template, such as the clock or the weather, or import one that a widget's Export
  saved. Each widget has a script editor with previews in every size of slot, the agent, and its own images, such as
  icons, which its script draws by name.
- **Images**: Images converted to 1-bit, which a slot can choose, such as for a widget made from the Image template.
- **Firmware**: The published releases of the firmware, and an ad hoc update with a build that is not published
  ([Firmware](firmware.md)).
- **Settings**: The theme, and the sign-in of the agent.

In a device's display settings, choose **Landscape (0°)**, **Portrait (90°)**, **Landscape (180°)**, or
**Portrait (270°)**, measured clockwise from the standard landscape position. Both portrait orientations stack
full-width slots on a 272 × 792 canvas, including four- and six-row layouts. Press **Menu** on the device to fetch a
saved change immediately. The device performs a full refresh when the orientation changes.

There are no user accounts. Anyone who can open the web app can change every device and publish firmware, so keep the
server in a LAN, or put it behind an access control such as Cloudflare Access.

## Data and settings

The Node.js servers listen on the LAN so that devices can reach them, such as at `http://<this computer's IP>:5183`.
The development servers also take this computer's name on the LAN, such as `http://my-mac.local:5183`, but no other
host name.
They keep everything in `web/data/crow-panel-dashboard.sqlite`, and the images of the firmware releases in
`web/data/firmware/`. They apply the migrations in `web/migrations/` as they start, and serve the agent's Linux image
straight from `agent/linux/build/linux.erofs` ([Agent](agent.md)). These variables change that:

- `PORT` and `HOST`: Where `npm start` listens, `8080` on `0.0.0.0` by default.
- `DATABASE_PATH`: The SQLite file.
- `FIRMWARE_DIRECTORY`: The images of the firmware releases.
- `AGENT_LINUX_IMAGE`: The agent's Linux image.
- `WIDGET_DATA_PROXY_ORIGINS` and `WIDGET_DATA_PROXY_ALLOW_ANY_ORIGIN`: The origins of the widget data proxy
  ([Widgets](widgets.md#the-data-proxy)).

`VITE_DEVICE_SERVER_URL` is the server URL that adding a device offers first, such as
`http://192.168.1.10:5183`. After that, the browser offers the URL that the last device was added with.

`npm run dev` and `npm run dev:cf` keep their data apart: `npm run dev` in `web/data/`, and `npm run dev:cf` in a
local D1 and R2 under `web/.cloudflare/`.

`npm run dev` loads the API again for each request, but makes the database and the agents once, as it starts, so a
change to them, such as to `web/src/server/agent-conversation.ts` or `web/src/server/node/`, takes a restart.

## Code

`web/src/server/platform.ts` is what the server needs from where it runs. `cloudflare/` next to it gives it with D1,
R2, and a Durable Object for each agent, and `node/` gives it with SQLite, files, and the agents in the process.
`web/shared/` has code that the server, the web app, and the agent's Linux share, such as the layouts, the widget
templates, and the Lua runtime that draws widgets as the device does.

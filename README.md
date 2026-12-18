# CrowPanel Dashboard

A desk dashboard for the CrowPanel ESP32-S3 5.79" e-paper display (792 x 272, black and white), set up from a web
app.

The display is split into slots by a layout, and each slot shows a widget, such as a clock, the weather, text, or an
image. Widgets are small Lua scripts. The device runs them itself, so a clock keeps ticking without the server, and
the web app runs the same scripts to preview them. A widget starts from a template, and can be written by hand or by an
agent, Claude Code or Codex running in a Linux in the browser, that keeps a conversation about each widget.

The web app also installs the firmware and sets devices up, over USB or Bluetooth, from Chrome or Edge.

- `firmware/`: The firmware, for ESP-IDF, with Lua 5.4 in `firmware/components/lua/`, which it runs widgets with.
- `web/`: The server and the web app, on Cloudflare Workers, or on Node.js with SQLite.
- `web/shared/`: Code that the server, the web app, and the agent's Linux share, such as layouts, the widget
  templates, and the Lua runtime that draws widgets as the device does.
- `agent/`: The agent's Linux image, and its server.
- `tools/`: The command that sets devices up and writes their firmware, and the font generator.
- `docs/`: The guides.

## Quick start

With ESP-IDF v6.1 and Node.js 24.20 or later, serve the web app at <http://localhost:5183>:

```sh
cd web
npm install
npm run dev
```

In another shell, build the firmware, and publish it to the web app:

```sh
cd firmware
idf.py set-target esp32s3
idf.py build
cd ../web
npm run release:firmware
```

Then connect the CrowPanel over USB, and choose **Add device** on the Devices page.
[Getting started](docs/getting-started.md) goes through each step.

## How it works

1. The web app gives the device Wi-Fi and the server's URL over USB or Bluetooth LE.
2. The device fetches `GET /api/device/<device ID>/screen`. A device that the server has not seen gets a six-digit
   pairing code to show, which pairs it with the web app.
3. Once paired, the screen is JSON with the layout, the script and settings of each slot's widget, and the UTC
   offsets of its time zone. The server answers with an ETag and `304 Not Modified` while the screen does not change,
   and `X-Refresh-After` tells the device when to fetch it again (every 15 minutes).
4. The device runs each widget's `render`, and draws it again at the boundaries of the local time that the widget
   asks for, such as every minute for a clock.
5. Widgets that need data, such as the weather, declare URLs. The device fetches JSON or XML from them itself, each at
   its own interval, and keeps it with the screen and the images in flash.
6. Between renders and fetches the device sleeps deeply, and Wi-Fi is on only while it fetches. When the server or
   Wi-Fi is down, it keeps drawing what it has, with a bar at the bottom that says why.

## Documentation

- [Getting started](docs/getting-started.md): Run everything on localhost, and then on your own server or Cloudflare.
- [ESP-IDF](docs/esp-idf.md): Install ESP-IDF, and find the device's serial port.
- [The web app](docs/web-app.md): Its pages, commands, data, and settings.
- [Firmware](docs/firmware.md): Build it, publish releases, ad hoc updates, the buttons, and the test mode.
- [Devices](docs/devices.md): Set devices up and pair them.
- [Your own server](docs/self-hosting.md): Run the server on Node.js, with HTTPS and access control.
- [Cloudflare](docs/cloudflare.md): Run the server on Cloudflare Workers, and Cloudflare Access.
- [Widgets](docs/widgets.md): Write a widget's Lua script, and read RSS and Atom.
- [Agent](docs/agent.md): Build the agent's Linux image, and sign the agents in.
- [Fonts](docs/fonts.md): The fonts, and how to generate them.

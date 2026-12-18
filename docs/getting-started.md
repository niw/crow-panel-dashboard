# Getting started

This guide runs everything on one computer: the server and the web app on localhost, and a CrowPanel connected to the
same network. At the end, it shows what changes to run the server on [your own server](#run-it-on-your-own-server) or
on [Cloudflare](#run-it-on-cloudflare).

You need:

- A CrowPanel ESP32-S3 5.79" e-paper display, and a USB-C cable that carries data.
- A Mac or a Linux computer on the same Wi-Fi network as the CrowPanel, which needs 2.4 GHz Wi-Fi.
- Chrome or Edge, which can talk to the device over USB (Web Serial) and Bluetooth (Web Bluetooth).

## 1. Prepare ESP-IDF

The firmware is built with ESP-IDF v6.1 or later. Install it as [ESP-IDF](esp-idf.md) describes, and load it into
the shell that builds the firmware:

```sh
. ~/esp/esp-idf/export.sh
idf.py --version
```

## 2. Prepare the web app

The web app and its server need Node.js 24.20 or later.

```sh
cd web
npm install
npm run dev
```

The server listens on port 5183 on the LAN. Open <http://localhost:5183> in Chrome. Vite also prints the address on the
network, such as `http://192.168.1.10:5183`, which the device uses to reach the server, since it cannot reach
localhost. [The web app](web-app.md) describes its pages, its data, and its settings.

## 3. Build and publish the firmware

Build the firmware:

```sh
cd firmware
idf.py set-target esp32s3
idf.py build
```

Then publish the build as a release, which sends the images in `firmware/build` to the server of `npm run dev`:

```sh
cd web
npm run release:firmware
```

The release appears on the Firmware page. Publish each build that devices should get, after building it again.
[Firmware](firmware.md) describes the releases, and writing a build without publishing it.

## 4. Add a device

1. Connect the CrowPanel to the computer with the USB-C cable.
2. On the Devices page, choose **Add device**, then **Connect over USB**, and choose the CrowPanel's USB serial port,
   a CH340, when the browser asks.
3. A new CrowPanel does not answer, since it has no firmware yet. Choose **Install** with the release. A CrowPanel that
   answers is offered the release when it runs another build.
4. Once the firmware is written, the device restarts in setup mode. Enter the Wi-Fi network and its password, and the
   server URL with the address on the network, such as `http://192.168.1.10:5183`.
5. The device connects to Wi-Fi, and the web app pairs it. Open the device to choose its layout and widgets.

A device that already has the firmware can also be added over Bluetooth. [Devices](devices.md) describes the setup,
and the other ways to set a device up.

## Run it on your own server

The server runs on Node.js on any computer that the devices can reach, with its data in one SQLite file:

```sh
cd web
npm run build
npm start
```

It listens on port 8080. Publish releases to it with `npm run release:firmware -- --server http://<server>:8080`,
and give devices its URL when they are added. The browser talks to devices only on HTTPS or localhost, so put the server
behind HTTPS to add devices from another computer. [Your own server](self-hosting.md) describes its settings, HTTPS,
and access control.

## Run it on Cloudflare

The same server runs on Cloudflare Workers, with D1, R2, and Durable Objects:

```sh
cd web
npm run dev:cf      # The same on localhost, with a local D1 and R2
npm run deploy:cf   # To Cloudflare, once its database and buckets exist
```

Publish releases to it with `npm run release:firmware -- --server https://<worker>.workers.dev`, and give devices
that URL when they are added. [Cloudflare](cloudflare.md) describes creating the database and the buckets, deploying,
and Cloudflare Access.

## Next

- [Widgets](widgets.md): Write a widget's Lua script.
- [Agent](agent.md): Let Claude Code or Codex write widgets, which needs the agent's Linux image.

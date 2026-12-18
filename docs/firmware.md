# Firmware

`firmware/` has the firmware, for ESP-IDF ([ESP-IDF](esp-idf.md)), with Lua 5.4 in `firmware/components/lua/`, which
it runs widgets with.

## Build and write it

```sh
cd firmware
idf.py set-target esp32s3
idf.py build              # Into firmware/build
idf.py flash monitor      # Writes it over USB, and shows the log
```

The web app writes the firmware over USB too, with Web Serial in Chrome or Edge, on HTTPS or localhost: a published
release, from the Firmware page or while it adds a device, or any build with an ad hoc update. So does
`tools/device.py flash` from a terminal ([Devices](devices.md#set-it-up-from-a-terminal)).

## Releases

A release is a build that the server keeps, which the web app installs on devices. Publish the build in
`firmware/build` with:

```sh
cd web
npm run release:firmware                                          # To the server of npm run dev or npm run dev:cf
npm run release:firmware -- --version v1.2 --notes "What changed"
npm run release:firmware -- --server http://192.168.1.10:8080     # To your own server
npm run release:firmware -- --server https://example.workers.dev --access   # Behind Cloudflare Access
```

`web/scripts/release-firmware.ts` reads `firmware/build/flasher_args.json` for the images and their offsets: the
bootloader at `0x0`, the partition table at `0x8000`, and the app at `0x10000`. It reads the app's version and the
SHA-256 of its ELF from the app's description, which ESP-IDF puts in the image, and sends them with the images to
`POST /api/firmware`. The version comes from `git describe`, unless `--version` gives another. The SHA-256 names the
build, so a build is published once, and the web app tells whether a device runs it.

`--access` signs the request in to Cloudflare Access with `cloudflared`, which opens the browser to sign in when no one
is ([Cloudflare](cloudflare.md#cloudflare-access)).

The server keeps the images apart from the build, so building again does not change a published release. On Node.js,
they are in `web/data/firmware/`, and on Cloudflare in the R2 bucket `crow-panel-firmware`.

On the Firmware page, each release has a page with its images. **Install** writes it to a device connected over USB.
The device keeps its Wi-Fi, its server URL, and its pairing. Delete removes a release that no device should get.

A device sends its firmware's version and the SHA-256 of its app's ELF with each fetch of its screen, in the
`X-Firmware-Version` and `X-Firmware-Sha256` headers. The Devices page marks a device that runs another build than the
latest release, and **Update firmware** in its menu, or **Update over USB** on its page, writes the latest release
over USB. It writes only to that device: it compares the MAC address of the connected chip with the device's ID first.

## Ad hoc update

**Ad hoc update** on the Firmware page writes a build that is not published, such as the `.bin` files of
`firmware/build` on this computer. The offsets come from the names of the files: `0x0` for the bootloader and a merged
image, `0x8000` for the partition table, and `0x10000` for the app. The app alone updates the firmware, and the
bootloader and the partition table go with it when they changed.

## The display

The display changes with a partial refresh, which drives only the pixels that changed without flashing. It can also
drive every pixel again toward its color to clear what is left of the previous image, which it does not by default.
Ghosting builds up, so a fast refresh, which flashes briefly, follows every 10 partial ones, and a full refresh comes
every 60 minutes and after each start. The counts, the times to drive every pixel again, and a fast refresh in place of
every partial one, are under Dashboard in `idf.py menuconfig`.

## Buttons

- **Menu**: Fetches the screen and the data again now, and redraws them.
- **Hold Exit for 2 seconds**: Enters the setup ([Devices](devices.md)).
- **Reset with Menu held**: Enters the test mode.

## Test mode

The device enters the test mode when it starts with Menu held, such as when it is reset with Menu held. It shows a test
pattern without the network, and the time of the last refresh, which the serial log also prints with the time of
each of its stages.

Up and Down select an item of the menu at the bottom, with a partial refresh, and OK runs it:

- **Partial**: Changes the pattern with a partial refresh.
- **Partial x10**: Does 10 partial refreshes in a row.
- **Full**: Does a full refresh.
- **Pattern**: Switches to the next pattern: a counter, halves that swap, or a checkerboard.
- **Again**: Changes the times that a partial refresh drives the pixels again, from 0 to 4, until the device restarts.
- **Again on**: Switches which pixels a partial refresh drives again, until the device restarts: all of them, which
  also clears the ghosting that earlier partial refreshes left where the display did not change, or only the ones
  that changed.
- **Leave**: Leaves the test mode by restarting.

## Hardware notes

| Function | GPIO |
| --- | --- |
| E-paper power | 7 |
| E-paper SCK / MOSI / CS / DC / RST / BUSY | 12 / 11 / 45 / 46 / 47 / 48 |
| Menu / Exit buttons | 2 / 1 |
| Rotary switch up / down / press | 6 / 4 / 5 |

The panel is driven by two SSD1683 controllers, each for 396 columns. The 8 columns between them are unused, so
`firmware/main/epd.c` offsets the image around them.

The USB-C port reaches UART0 through a CH340, which writes the firmware, carries the log, and takes the setup over USB.
